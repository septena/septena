import Foundation

// Microsoft To Do → ImportBundle (docs/MOVING_IN_SPEC.md §3, #52). Reads the
// signed-in account through Microsoft Graph v1.0 (`/me/todo`, read-only,
// delegated `Tasks.Read`). The app signs the user in (PKCE, see
// `MicrosoftToDoSignIn`) and hands this adapter the access token in
// `ImportReadRequest.token`. The token lives only in this read.
//
// Shape mapping (To Do has no areas):
// - The default list ("Tasks") is not created. Its tasks go to the Inbox.
// - Every other list, shared lists and "Flagged email" included, is a project.
// - A step (checklistItem) is a checklist item. One level, as in To Do.
// - Graph does not expose list groups, My Day or the order set by hand. The
//   bundle declares each as unsupported.

struct MicrosoftToDoImportSource: ImportSource {
  static let id = "microsoft-todo" // septena-lint:allow vocab-task-not-todo — Microsoft product and API names
  static let graphBase = URL(string: "https://graph.microsoft.com/v1.0")!
  /// How many requests run at once. Graph allows 4 per app and mailbox.
  static let concurrency = 4
  static let maxAttempts = 6

  var id: String { Self.id }

  /// Beta until a real account has been read (#1355). Shown when this build
  /// has a client id, and in debug builds so the screen can explain the gap.
  var opensWhilePlanned: Bool {
    #if DEBUG
    true
    #else
    MicrosoftToDoConfig.isConfigured
    #endif
  }

  let coverage: [ImportCoverage] = [
    ImportCoverage("lists", .mapped, "Each list becomes a project. The default Tasks list goes to the Inbox."),
    ImportCoverage("tasks", .mapped),
    ImportCoverage("steps", .mapped, "Steps become checklist items."),
    ImportCoverage("body", .mapped, "The note becomes the task notes. HTML is turned into plain text."),
    ImportCoverage("dueDateTime", .mapped, "The due date becomes the deadline."),
    ImportCoverage("startDateTime", .mapped, "The start date becomes the scheduled day."),
    ImportCoverage("reminderDateTime", .mapped),
    ImportCoverage("recurrence", .mapped, "Daily, weekly, monthly and yearly repeats Septena can hold."),
    ImportCoverage("importance", .mapped, "High importance tasks are starred."),
    ImportCoverage("categories", .mapped, "Categories become tags."),
    ImportCoverage("status", .mapped, "Completed tasks keep their completion time."),
    ImportCoverage("linkedResources", .preserved, "Links to emails and other apps are kept as references."),
    ImportCoverage("attachments", .unsupported, "Files stay in To Do."),
    ImportCoverage("listGroups", .unsupported, "Microsoft does not give apps the list groups."),
    ImportCoverage("myDay", .unsupported, "Microsoft does not give apps My Day."),
    ImportCoverage("order", .unsupported, "Microsoft does not give apps the order you set by hand."),
    ImportCoverage("collaborators", .unsupported, "Members of shared lists and assignees are not available."),
  ]

  func read(_ request: ImportReadRequest) async throws -> ImportBundle {
    let token = request.token?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard !token.isEmpty else { throw MicrosoftToDoImportError.missingToken }
    let client = MicrosoftToDoGraphClient(token: token)

    let lists = try await client.pages(path: "/me/todo/lists") // septena-lint:allow vocab-task-not-todo — Microsoft product and API names
    var read: [MicrosoftToDoListRead] = []
    for list in lists {
      guard let listID = list.msString("id") else { continue }
      let encoded = listID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? listID
      let tasks = try await client.tasks(listPath: "/me/todo/lists/\(encoded)/tasks") // septena-lint:allow vocab-task-not-todo — Microsoft product and API names
      read.append(MicrosoftToDoListRead(list: list, tasks: tasks))
    }
    return MicrosoftToDoMapping.bundle(from: read)
  }
}

// MARK: - Graph client

/// Read-only GETs against Graph. Follows `@odata.nextLink`, waits out 429 and
/// 503 by `Retry-After`, and runs at most four requests at once.
struct MicrosoftToDoGraphClient: Sendable {
  let token: String
  var session: URLSession = .shared

  /// Every item of a collection, page by page.
  func pages(path: String, query: [URLQueryItem] = []) async throws -> [[String: ImportJSON]] {
    var components = URLComponents()
    components.scheme = "https"
    components.host = MicrosoftToDoImportSource.graphBase.host
    components.percentEncodedPath = MicrosoftToDoImportSource.graphBase.path + path
    components.queryItems = query.isEmpty ? nil : query
    guard var next = components.url else { throw MicrosoftToDoImportError.badResponse }
    var items: [[String: ImportJSON]] = []
    var seen: Set<String> = []
    while true {
      guard MicrosoftToDoGraph.isGraphURL(next), seen.insert(next.absoluteString).inserted else {
        throw MicrosoftToDoImportError.badResponse
      }
      let data = try await get(next)
      guard let page = try? JSONDecoder().decode([String: ImportJSON].self, from: data) else {
        throw MicrosoftToDoImportError.badResponse
      }
      items += (page["value"]?.arrayValue ?? []).compactMap(\.objectValue)
      guard let link = page["@odata.nextLink"]?.stringValue, let url = URL(string: link) else { break }
      next = url
    }
    return items
  }

  /// The tasks of one list with their steps and linked resources. Asks Graph
  /// to expand both in the list call; a task that comes back without them is
  /// asked again by itself.
  func tasks(listPath: String) async throws -> [MicrosoftToDoTaskRead] {
    let rows: [[String: ImportJSON]]
    do {
      rows = try await pages(path: listPath, query: [URLQueryItem(name: "$expand", value: "checklistItems,linkedResources")])
    } catch MicrosoftToDoImportError.http(400) {
      rows = try await pages(path: listPath)
    }
    return try await boundedMap(rows) { row in
      var read = MicrosoftToDoTaskRead(task: row)
      guard let id = row.msString("id") else { return read }
      let base = listPath + "/" + (id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)
      if let steps = row["checklistItems"]?.arrayValue {
        read.checklist = steps.compactMap(\.objectValue)
      } else {
        read.checklist = try await pages(path: base + "/checklistItems")
      }
      if let links = row["linkedResources"]?.arrayValue {
        read.linked = links.compactMap(\.objectValue)
      } else {
        read.linked = try await pages(path: base + "/linkedResources")
      }
      read.task["checklistItems"] = nil
      read.task["linkedResources"] = nil
      return read
    }
  }

  /// `transform` over `items`, four at a time, results in input order.
  private func boundedMap<T: Sendable, R: Sendable>(
    _ items: [T], _ transform: @escaping @Sendable (T) async throws -> R
  ) async throws -> [R] {
    try await withThrowingTaskGroup(of: (Int, R).self) { group in
      var results: [R?] = Array(repeating: nil, count: items.count)
      var nextIndex = 0
      func launch() {
        guard nextIndex < items.count else { return }
        let index = nextIndex
        let item = items[index]
        nextIndex += 1
        group.addTask { (index, try await transform(item)) }
      }
      for _ in 0..<MicrosoftToDoImportSource.concurrency { launch() }
      while let (index, value) = try await group.next() {
        results[index] = value
        launch()
      }
      return results.compactMap { $0 }
    }
  }

  private func get(_ url: URL) async throws -> Data {
    var request = URLRequest(url: url)
    request.timeoutInterval = 60
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    // Ask for times in the zone of this device, so a due date set without a
    // time keeps the day the user chose.
    request.setValue("outlook.timezone=\"\(TimeZone.current.identifier)\"", forHTTPHeaderField: "Prefer")
    var attempt = 0
    while true {
      let (data, response) = try await session.data(for: request)
      let http = response as? HTTPURLResponse
      let status = http?.statusCode ?? 0
      switch status {
      case 200: return data
      case 401, 403: throw MicrosoftToDoImportError.tokenRefused
      case 429, 502, 503, 504:
        attempt += 1
        guard attempt < MicrosoftToDoImportSource.maxAttempts else { throw MicrosoftToDoImportError.rateLimited }
        let wait = MicrosoftToDoGraph.retryDelay(retryAfter: http?.value(forHTTPHeaderField: "Retry-After"), attempt: attempt)
        try await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
      default: throw MicrosoftToDoImportError.http(status)
      }
    }
  }
}

enum MicrosoftToDoImportError: LocalizedError, Equatable {
  case missingToken
  case tokenRefused
  case rateLimited
  case badResponse
  case http(Int)

  var errorDescription: String? {
    switch self {
    case .missingToken:
      return String(localized: "Sign in to Microsoft first.")
    case .tokenRefused:
      return String(localized: "Microsoft did not accept the sign-in. Sign in again and try again.")
    case .rateLimited:
      return String(localized: "Microsoft asked Septena to wait. Try again in a minute.")
    case .badResponse:
      return String(localized: "Microsoft sent an answer Septena could not read. Try again later.")
    case .http(let status):
      return String(localized: "Microsoft To Do could not be read (error \(status)). Try again later.")
    }
  }
}

/// Where the sign-in gets its Microsoft app registration. The client id is
/// public, not a secret. It comes from the build setting
/// `MICROSOFT_IMPORT_CLIENT_ID` (Config/Secrets.xcconfig), through Info.plist.
/// Empty means the importer is not configured in this build.
enum MicrosoftToDoConfig {
  static let infoKey = "SeptenaMicrosoftImportClientID"
  /// A custom-scheme redirect, registered as a "Mobile and desktop" redirect
  /// URI on the Microsoft app registration.
  static let redirectScheme = "septena-msimport"
  static let redirectURI = "septena-msimport://auth"

  static var clientID: String? {
    let value = (Bundle.main.object(forInfoDictionaryKey: infoKey) as? String)?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    // An unexpanded build setting reads as `$(NAME)`.
    return value.isEmpty || value.hasPrefix("$(") ? nil : value
  }

  static var isConfigured: Bool { clientID != nil }
}
