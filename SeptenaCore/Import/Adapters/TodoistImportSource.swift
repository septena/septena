import Foundation

// Todoist → ImportBundle (docs/MOVING_IN_SPEC.md §3, #100). Reads the
// account through Todoist's API v1 sync endpoint (one full sync, read-only)
// with the user's personal API token. The token lives only in this read: the
// app never stores it and never sends it to Septena's server.
//
// Shape mapping (Todoist has no areas):
// - The Inbox project is not created; its tasks go to the Septena Inbox.
// - A top-level project with sub-projects becomes an area. When it also holds
//   tasks or sections of its own, a project with the same name in that area
//   takes them.
// - Every other project becomes a project. A sub-project deeper than one
//   level keeps its path in the title ("Clients / Acme").
// - Sections become sections (headings). Sub-tasks become tasks right after
//   their parent, in the same project and section.

struct TodoistImportSource: ImportSource {
  static let id = "todoist"
  static let syncURL = URL(string: "https://api.todoist.com/api/v1/sync")!
  static let tokenSettingsURL = URL(string: "https://app.todoist.com/app/settings/integrations/developer")!

  var id: String { Self.id }

  let coverage: [ImportCoverage] = [
    ImportCoverage("projects", .mapped, "A project with sub-projects becomes an area."),
    ImportCoverage("sections", .mapped),
    ImportCoverage("subtasks", .transformed, "Sub-tasks become tasks right after their parent."),
    ImportCoverage("description", .mapped),
    ImportCoverage("comments", .transformed, "Comments and their file links are added to the notes."),
    ImportCoverage("due", .mapped, "The due date becomes the scheduled day; a due time becomes a reminder."),
    ImportCoverage("deadline", .mapped),
    ImportCoverage("recurrence", .mapped, "Repeats Septena can read from the due text."),
    ImportCoverage("labels", .preserved),
    ImportCoverage("priority", .preserved, "Priority 1 tasks are starred."),
    ImportCoverage("order", .mapped),
    ImportCoverage("completedTasks", .unsupported, "Completed tasks stay in Todoist."),
    ImportCoverage("duration", .unsupported),
    ImportCoverage("assignee", .unsupported, "Shared-project assignees are not imported."),
  ]

  func read(_ request: ImportReadRequest) async throws -> ImportBundle {
    let token = request.token?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard !token.isEmpty else { throw TodoistImportError.missingToken }

    var http = URLRequest(url: Self.syncURL)
    http.httpMethod = "POST"
    http.timeoutInterval = 60
    http.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    http.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
    let resources = #"["user","projects","sections","items","notes","reminders"]"#
    var form = URLComponents()
    form.queryItems = [URLQueryItem(name: "sync_token", value: "*"),
                       URLQueryItem(name: "resource_types", value: resources)]
    http.httpBody = Data((form.percentEncodedQuery ?? "").utf8)

    let (data, response) = try await URLSession.shared.data(for: http)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    switch status {
    case 200: break
    case 401, 403: throw TodoistImportError.tokenRefused
    case 429: throw TodoistImportError.rateLimited
    default: throw TodoistImportError.http(status)
    }
    let payload = try ImportBundle.decoder.decode([String: ImportJSON].self, from: data)
    return Self.bundle(from: payload)
  }

  // MARK: Mapping

  /// Builds the bundle from a full-sync response. Pure, so a saved response
  /// replays the same bundle.
  static func bundle(from payload: [String: ImportJSON], now: Date = Date()) -> ImportBundle {
    let live: (String) -> [[String: ImportJSON]] = { key in
      (payload[key]?.arrayValue ?? []).compactMap(\.objectValue)
        .filter { $0["is_deleted"]?.boolValue != true && $0["is_archived"]?.boolValue != true }
    }
    let allProjects = live("projects")
    let sections = live("sections").sorted { order($0, "section_order") < order($1, "section_order") }
    let items = live("items")
    let comments = live("notes")
    let reminders = live("reminders")
    var unsupported: [ImportUnsupported] = []

    let byID = Dictionary(allProjects.compactMap { p in p.str("id").map { ($0, p) } }, uniquingKeysWith: { a, _ in a })
    let inboxIDs = Set(allProjects.filter { $0["inbox_project"]?.boolValue == true }.compactMap { $0.str("id") })
    let childrenOf = Dictionary(grouping: allProjects.filter { $0.str("parent_id").map { byID[$0] != nil } == true }) {
      $0.str("parent_id")!
    }.mapValues { $0.sorted { order($0, "child_order") < order($1, "child_order") } }
    // Depth first, siblings in Todoist order: a sub-project follows its parent.
    var projects: [[String: ImportJSON]] = []
    var placed: Set<String> = []
    func visit(_ project: [String: ImportJSON]) {
      guard let id = project.str("id"), placed.insert(id).inserted else { return }
      projects.append(project)
      childrenOf[id]?.forEach(visit)
    }
    allProjects.filter { $0.str("parent_id").map { byID[$0] == nil } ?? true }
      .sorted { order($0, "child_order") < order($1, "child_order") }
      .forEach(visit)
    let projectsWithTasks = Set(items.compactMap { $0.str("project_id") })
    let projectsWithSections = Set(sections.compactMap { $0.str("project_id") })

    func root(_ project: [String: ImportJSON]) -> [String: ImportJSON] {
      var current = project
      var seen: Set<String> = []
      while let parent = current.str("parent_id"), let next = byID[parent], seen.insert(parent).inserted {
        current = next
      }
      return current
    }
    /// Titles from just below the root down to this project.
    func path(_ project: [String: ImportJSON]) -> String {
      var names: [String] = []
      var current: [String: ImportJSON]? = project
      var seen: Set<String> = []
      while let p = current, let id = p.str("id"), seen.insert(id).inserted, p.str("parent_id") != nil {
        names.insert(p.str("name") ?? "", at: 0)
        current = p.str("parent_id").flatMap { byID[$0] }
      }
      return names.joined(separator: " / ")
    }

    // Containers.
    var areas: [ImportArea] = []
    var bundleProjects: [ImportProject] = []
    /// Todoist project id → (area sourceId?, project sourceId?).
    var placement: [String: (area: String?, project: String?)] = [:]

    for project in projects {
      guard let id = project.str("id"), !inboxIDs.contains(id) else { continue }
      let name = project.str("name") ?? ""
      if project.str("parent_id").flatMap({ byID[$0] }) == nil {
        if childrenOf[id]?.isEmpty == false {
          let areaID = "area:\(id)"
          areas.append(ImportArea(sourceId: areaID, title: name, position: Double(areas.count), original: project))
          if projectsWithTasks.contains(id) || projectsWithSections.contains(id) {
            bundleProjects.append(ImportProject(sourceId: id, title: name, area: areaID,
                                                position: Double(bundleProjects.count), original: project))
            placement[id] = (areaID, id)
          } else {
            placement[id] = (areaID, nil)
          }
        } else {
          bundleProjects.append(ImportProject(sourceId: id, title: name, position: Double(bundleProjects.count),
                                              original: project))
          placement[id] = (nil, id)
        }
      } else {
        let top = root(project)
        let areaID = top.str("id").flatMap { inboxIDs.contains($0) ? nil : "area:\($0)" }
        bundleProjects.append(ImportProject(sourceId: id, title: path(project), area: areaID,
                                            position: Double(bundleProjects.count), original: project))
        placement[id] = (areaID, id)
      }
    }

    // Sections.
    var headings: [ImportHeading] = []
    var inboxSections = 0
    for section in sections {
      guard let id = section.str("id"), let projectID = section.str("project_id") else { continue }
      guard let target = placement[projectID]?.project else {
        inboxSections += 1
        continue
      }
      headings.append(ImportHeading(sourceId: id, title: section.str("name") ?? "", project: target,
                                    position: order(section, "section_order"), original: section))
    }
    let headingIDs = Set(headings.map(\.sourceId))
    if inboxSections > 0 {
      unsupported.append(ImportUnsupported(entity: "heading", field: "inboxSections", count: inboxSections,
                                           note: "Septena leaves out sections in the Todoist Inbox. Their tasks go to the Inbox."))
    }

    // Comments, oldest first, per task.
    let commentsByTask = Dictionary(grouping: comments.filter { $0.str("item_id") != nil }) { $0.str("item_id")! }
      .mapValues { $0.sorted { ($0.str("posted_at") ?? "") < ($1.str("posted_at") ?? "") } }
    let absoluteReminder = Dictionary(
      reminders.filter { $0.str("type") == "absolute" && $0.str("item_id") != nil }.map { ($0.str("item_id")!, $0) },
      uniquingKeysWith: { a, _ in a })
    let otherReminders = reminders.filter { $0.str("type") != "absolute" }.count
    if otherReminders > 0 {
      unsupported.append(ImportUnsupported(entity: "task", field: "reminder", count: otherReminders,
                                           note: "Relative and location reminders are not imported."))
    }

    // Tasks: per container, top-level by child_order, each followed by its
    // sub-tasks (depth first).
    let itemIDs = Set(items.compactMap { $0.str("id") })
    let childItems = Dictionary(grouping: items.filter { $0.str("parent_id").map(itemIDs.contains) == true }) {
      $0.str("parent_id")!
    }
    let topItems = items.filter { $0.str("parent_id").map(itemIDs.contains) != true }
      .sorted { order($0, "child_order") < order($1, "child_order") }
    var ordered: [[String: ImportJSON]] = []
    var visited: Set<String> = []
    func walk(_ item: [String: ImportJSON]) {
      guard let id = item.str("id"), visited.insert(id).inserted else { return }
      ordered.append(item)
      for child in (childItems[id] ?? []).sorted(by: { order($0, "child_order") < order($1, "child_order") }) {
        walk(child)
      }
    }
    topItems.forEach(walk)

    var unreadRepeats = 0
    var tasks: [ImportTask] = []
    for (index, item) in ordered.enumerated() {
      guard let id = item.str("id") else { continue }
      let place = item.str("project_id").flatMap { placement[$0] }
      let due = item["due"]?.objectValue
      let dueDate = due?.str("date")
      var reminder = dueDate.flatMap(reminderFromDue)
      if reminder == nil, let alarm = absoluteReminder[id]?["due"]?.objectValue?.str("date") {
        reminder = reminderFromDue(alarm)
      }
      var recurrence: ImportRecurrence?
      if due?["is_recurring"]?.boolValue == true {
        if let rule = due?.str("string").flatMap(TodoistRepeatParser.parse) {
          recurrence = importRecurrence(rule)
        } else {
          unreadRepeats += 1
        }
      }
      let labels = (item["labels"]?.arrayValue ?? []).compactMap(\.stringValue)
      var original = item
      if let comments = commentsByTask[id] { original["comments"] = .array(comments.map(ImportJSON.object)) }

      tasks.append(ImportTask(
        sourceId: id,
        title: item.str("content") ?? "",
        notes: notes(description: item.str("description"), comments: commentsByTask[id] ?? []),
        area: place?.project == nil ? place?.area : nil,
        project: place?.project,
        heading: item.str("section_id").flatMap { headingIDs.contains($0) ? $0 : nil },
        status: item["checked"]?.boolValue == true ? .done : .open,
        scheduled: dueDate.map { String($0.prefix(10)) },
        deadline: item["deadline"]?.objectValue?.str("date").map { String($0.prefix(10)) },
        completedAt: item.str("completed_at").flatMap(parseDate),
        createdAt: item.str("added_at").flatMap(parseDate),
        position: Double(index),
        reminder: reminder,
        recurrence: recurrence,
        tags: labels.isEmpty ? nil : labels,
        starred: item["priority"]?.numberValue == 4 ? true : nil,
        sourceURL: "https://app.todoist.com/app/task/\(id)",
        original: original))
    }
    if unreadRepeats > 0 {
      unsupported.append(ImportUnsupported(entity: "task", field: "recurrence", count: unreadRepeats,
                                           note: "Septena could not read these repeat rules. The tasks import once, without repeating."))
    }

    let user = payload["user"]?.objectValue
    return ImportBundle(
      source: ImportBundleSource(app: id, adapter: "todoist-api-v1@1",
                                 account: user?.str("email") ?? user?.str("full_name"), exportedAt: now),
      areas: areas,
      projects: bundleProjects,
      headings: headings,
      tasks: tasks,
      unsupported: unsupported)
  }

  private static func order(_ row: [String: ImportJSON], _ key: String) -> Double {
    row[key]?.numberValue ?? 0
  }

  private static func notes(description: String?, comments: [[String: ImportJSON]]) -> String? {
    var parts: [String] = []
    if let description, !description.isEmpty { parts.append(description) }
    for comment in comments {
      var lines: [String] = []
      if let content = comment.str("content"), !content.isEmpty { lines.append(content) }
      if let file = comment["file_attachment"]?.objectValue, let url = file.str("file_url") {
        lines.append("\(file.str("file_name") ?? url): \(url)")
      }
      if !lines.isEmpty { parts.append(lines.joined(separator: "\n")) }
    }
    return parts.isEmpty ? nil : parts.joined(separator: "\n\n")
  }

  /// A due or reminder date with a time: `YYYY-MM-DDTHH:MM:SS` is floating,
  /// a trailing `Z` is a fixed moment. A date without a time has no reminder.
  static func reminderFromDue(_ date: String) -> ImportReminder? {
    guard date.count >= 16, date.dropFirst(10).first == "T" else { return nil }
    if date.hasSuffix("Z") {
      let seconds = date.count >= 19 ? String(date.prefix(19)) : String(date.prefix(16)) + ":00"
      return ImportReminder(fireAt: seconds + "Z", mode: .fixed)
    }
    return ImportReminder(fireAt: String(date.prefix(16)), mode: .floating)
  }

  private static func importRecurrence(_ rule: TodoistRepeat) -> ImportRecurrence {
    let unit: Recurrence.Unit = switch rule.unit {
    case .day: .day
    case .week: .week
    case .month: .month
    case .year: .year
    }
    return ImportRecurrence(
      unit: unit, interval: rule.interval, afterCompletion: rule.afterCompletion,
      weekdays: rule.weekdays, monthDay: rule.monthDay,
      ordinalWeekday: rule.ordinal.flatMap { o in
        rule.ordinalWeekday.map { RecurrenceOrdinalWeekday(ordinal: o, weekday: $0) }
      })
  }

  private static func parseDate(_ raw: String) -> Date? {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let d = f.date(from: raw) { return d }
    f.formatOptions = [.withInternetDateTime]
    return f.date(from: raw)
  }
}

enum TodoistImportError: LocalizedError, Equatable {
  case missingToken
  case tokenRefused
  case rateLimited
  case http(Int)

  var errorDescription: String? {
    switch self {
    case .missingToken:
      return String(localized: "Paste your Todoist API token first.")
    case .tokenRefused:
      return String(localized: "Todoist did not accept this token. Copy it again from Todoist and try again.")
    case .rateLimited:
      return String(localized: "Todoist asked Septena to wait. Try again in a minute.")
    case .http(let status):
      return String(localized: "Todoist could not be read (error \(status)). Try again later.")
    }
  }
}

private extension Dictionary where Key == String, Value == ImportJSON {
  /// A string field; Todoist ids are strings, but older rows can carry numbers.
  func str(_ key: String) -> String? {
    switch self[key] {
    case .string(let v): v
    case .number(let v): v.rounded() == v ? String(Int64(v)) : String(v)
    default: nil
    }
  }
}

extension ImportJSON {
  var stringValue: String? { if case .string(let v) = self { v } else { nil } }
  var numberValue: Double? { if case .number(let v) = self { v } else { nil } }
  var boolValue: Bool? { if case .bool(let v) = self { v } else { nil } }
  var arrayValue: [ImportJSON]? { if case .array(let v) = self { v } else { nil } }
  var objectValue: [String: ImportJSON]? { if case .object(let v) = self { v } else { nil } }
}
