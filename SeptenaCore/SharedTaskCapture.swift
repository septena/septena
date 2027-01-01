import Foundation

/// A shared link captured by the Share extension, materialized as a `from`
/// reference when the app imports the queued item (`docs/TASK_REFERENCES_SPEC.md` §6.1).
struct SharedTaskReference: Codable, Equatable, Hashable, Sendable {
  /// Raw web URL or ref key input (`http`, `https`, or `message`).
  var url: String
  /// Page title when available.
  var title: String?
  /// Source app name when available.
  var sourceApp: String?

  init(url: String, title: String? = nil, sourceApp: String? = nil) {
    self.url = url
    self.title = title
    self.sourceApp = sourceApp
  }
}

/// Metadata for a file or image staged inside the App Group container by the
/// Share extension, waiting for the host app to ingest through `TaskAttachmentStore`.
struct SharedTaskStagedAttachment: Codable, Equatable, Hashable, Sendable, Identifiable {
  let id: String
  /// Path relative to the destination's `attachments/` directory (`<captureID>/<id>/<filename>`).
  let relativePath: String
  let filename: String
  let contentType: String
  let byteCount: Int64

  init(id: String, relativePath: String, filename: String, contentType: String, byteCount: Int64) {
    self.id = id
    self.relativePath = relativePath
    self.filename = filename
    self.contentType = contentType
    self.byteCount = byteCount
  }
}

/// Versioned hand-off written by a Share extension and consumed by its app.
/// Pure Foundation so both `SeptenaShare` and `SeptenaCoreTests` compile it
/// without SwiftData.
struct SharedTaskCapture: Codable, Equatable, Identifiable, Sendable {
  static let currentSchemaVersion = 2
  let schemaVersion: Int
  let id: UUID
  let createdAt: Date
  var title: String
  var notes: String
  var today: Bool
  /// Canonical `YYYY-MM-DD` When date (nil when `today == true` or unset).
  var scheduled: String?
  var areaID: String?
  var projectID: String?
  /// Kept for backward compatibility with schema v1 and link-index lookups.
  var sourceURL: URL?
  var reference: SharedTaskReference?
  var attachments: [SharedTaskStagedAttachment]

  init(
    id: UUID = UUID(),
    createdAt: Date = .now,
    title: String,
    notes: String = "",
    today: Bool = false,
    scheduled: String? = nil,
    areaID: String? = nil,
    projectID: String? = nil,
    sourceURL: URL? = nil,
    reference: SharedTaskReference? = nil,
    attachments: [SharedTaskStagedAttachment] = []
  ) {
    schemaVersion = Self.currentSchemaVersion
    self.id = id
    self.createdAt = createdAt
    self.title = title
    self.notes = notes
    self.today = today
    self.scheduled = today ? nil : scheduled
    self.areaID = areaID
    self.projectID = projectID
    self.sourceURL = sourceURL ?? reference.flatMap { URL(string: $0.url) }
    self.reference = reference
    self.attachments = attachments
  }

  private enum CodingKeys: String, CodingKey {
    case schemaVersion
    case id
    case createdAt
    case title
    case notes
    case today
    case scheduled
    case areaID
    case projectID
    case sourceURL
    case reference
    case attachments
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    schemaVersion = try c.decode(Int.self, forKey: .schemaVersion)
    id = try c.decode(UUID.self, forKey: .id)
    createdAt = try c.decode(Date.self, forKey: .createdAt)
    title = try c.decode(String.self, forKey: .title)
    notes = try c.decode(String.self, forKey: .notes)
    today = try c.decode(Bool.self, forKey: .today)
    scheduled = try c.decodeIfPresent(String.self, forKey: .scheduled)
    areaID = try c.decodeIfPresent(String.self, forKey: .areaID)
    projectID = try c.decodeIfPresent(String.self, forKey: .projectID)
    sourceURL = try c.decodeIfPresent(URL.self, forKey: .sourceURL)
    reference = try c.decodeIfPresent(SharedTaskReference.self, forKey: .reference)
    attachments = try c.decodeIfPresent([SharedTaskStagedAttachment].self, forKey: .attachments) ?? []
  }
}

/// The links of the open tasks, written by the app and read by the Share
/// extension, which cannot open the store (`docs/TASK_REFERENCES_SPEC.md` §6.4).
struct SharedTaskLinkIndex: Codable, Equatable, Sendable {
  struct Entry: Codable, Equatable, Sendable {
    let title: String
    let keys: [String]
  }

  /// "Already a task", in the app's language.
  let heading: String
  let entries: [Entry]
}

/// Ordered areas, active projects and attachment plan state written by the
/// main app so the Share extension can offer Place picking and respect plan
/// attachment limits without opening SwiftData.
struct SharedTaskPlaceSnapshot: Codable, Equatable, Sendable {
  struct AreaOption: Codable, Equatable, Hashable, Sendable, Identifiable {
    let id: String
    let title: String
    let emoji: String?
  }

  struct ProjectOption: Codable, Equatable, Hashable, Sendable, Identifiable {
    let id: String
    let title: String
    let areaID: String?
  }

  let areas: [AreaOption]
  let projects: [ProjectOption]
  /// Mirrors `PlanStatus.shared.blocksNewFiles` (ADR 0092 §1).
  let blocksNewFiles: Bool

  init(areas: [AreaOption], projects: [ProjectOption], blocksNewFiles: Bool = false) {
    self.areas = areas
    self.projects = projects
    self.blocksNewFiles = blocksNewFiles
  }

  var topLevelProjects: [ProjectOption] {
    projects.filter { $0.areaID == nil }
  }

  func projects(inArea areaID: String) -> [ProjectOption] {
    projects.filter { $0.areaID == areaID }
  }

  func placeTitle(areaID: String?, projectID: String?) -> String? {
    if let projectID, let project = projects.first(where: { $0.id == projectID }) {
      return project.title
    }
    if let areaID, let area = areas.first(where: { $0.id == areaID }) {
      return area.title
    }
    return nil
  }

  func areaEmoji(areaID: String?) -> String? {
    guard let areaID else { return nil }
    let emoji = areas.first(where: { $0.id == areaID })?.emoji?.trimmingCharacters(in: .whitespacesAndNewlines)
    return (emoji?.isEmpty == false) ? emoji : nil
  }
}

/// The raw value is a folder name in the app group, so it stays `septask`.
enum SharedTaskCaptureDestination: String, Sendable {
  case septask
  /// Canonical destination for the app's App Group capture queue.
  static let current: SharedTaskCaptureDestination = .septask
}

enum SharedTaskCaptureQueue {
  private static let appGroup = "group.com.septena.cloud"

  static func enqueue(
    _ capture: SharedTaskCapture,
    for destination: SharedTaskCaptureDestination,
    baseURL: URL? = nil
  ) throws {
    let directory = try directory(for: destination, leaf: "pending", baseURL: baseURL)
    let finalURL = directory.appendingPathComponent("\(capture.id.uuidString).json")
    let temporaryURL = directory.appendingPathComponent(".\(capture.id.uuidString).tmp")
    let encoder = JSONEncoder()
    encoder.dateEncodingStrategy = .iso8601
    try encoder.encode(capture).write(to: temporaryURL, options: .atomic)
    try FileManager.default.moveItem(at: temporaryURL, to: finalURL)
  }

  /// Moving before decoding claims the item against overlapping scene wakes.
  static func claimAll(
    for destination: SharedTaskCaptureDestination,
    baseURL: URL? = nil
  ) -> [(URL, SharedTaskCapture)] {
    guard let pending = try? directory(for: destination, leaf: "pending", baseURL: baseURL),
          let claimed = try? directory(for: destination, leaf: "claimed", baseURL: baseURL) else { return [] }
    let files = (try? FileManager.default.contentsOfDirectory(
      at: pending, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? []
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .iso8601
    return files.compactMap { source in
      guard source.pathExtension == "json" else { return nil }
      let target = claimed.appendingPathComponent(source.lastPathComponent)
      do {
        try FileManager.default.moveItem(at: source, to: target)
        let capture = try decoder.decode(SharedTaskCapture.self, from: Data(contentsOf: target))
        guard capture.schemaVersion <= SharedTaskCapture.currentSchemaVersion else { return nil }
        return (target, capture)
      } catch { return nil }
    }
  }

  // MARK: Staged attachments

  /// Copies a file from `sourceURL` into the App Group staging directory under
  /// `attachments/<captureID>/<id>/<safeFilename>` so `lastPathComponent` stays
  /// the clean user-facing filename for `TaskAttachmentStore.add(taskID:sourceURL:)`.
  static func stageAttachment(
    from sourceURL: URL,
    id: String = UUID().uuidString.lowercased(),
    captureID: UUID,
    filename: String,
    contentType: String,
    for destination: SharedTaskCaptureDestination,
    baseURL: URL? = nil
  ) throws -> SharedTaskStagedAttachment {
    let safeName = sanitizedFilename(filename, fallback: "attachment")
    let root = try directory(for: destination, leaf: "attachments", baseURL: baseURL)
    let folder = root
      .appendingPathComponent(captureID.uuidString, isDirectory: true)
      .appendingPathComponent(id, isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let target = folder.appendingPathComponent(safeName)
    if FileManager.default.fileExists(atPath: target.path) {
      try FileManager.default.removeItem(at: target)
    }
    try FileManager.default.copyItem(at: sourceURL, to: target)
    let attrs = try FileManager.default.attributesOfItem(atPath: target.path)
    let byteCount = (attrs[.size] as? NSNumber)?.int64Value ?? 0
    guard byteCount <= RegistryEntityLimits.maxAttachmentBytes else {
      try? FileManager.default.removeItem(at: folder)
      throw CocoaError(.fileReadTooLarge)
    }
    let relativePath = "\(captureID.uuidString)/\(id)/\(safeName)"
    return SharedTaskStagedAttachment(
      id: id,
      relativePath: relativePath,
      filename: safeName,
      contentType: contentType,
      byteCount: byteCount
    )
  }

  /// Writes raw attachment bytes into the App Group staging directory.
  static func stageAttachment(
    data: Data,
    id: String = UUID().uuidString.lowercased(),
    captureID: UUID,
    filename: String,
    contentType: String,
    for destination: SharedTaskCaptureDestination,
    baseURL: URL? = nil
  ) throws -> SharedTaskStagedAttachment {
    guard Int64(data.count) <= RegistryEntityLimits.maxAttachmentBytes else {
      throw CocoaError(.fileReadTooLarge)
    }
    let safeName = sanitizedFilename(filename, fallback: "attachment")
    let root = try directory(for: destination, leaf: "attachments", baseURL: baseURL)
    let folder = root
      .appendingPathComponent(captureID.uuidString, isDirectory: true)
      .appendingPathComponent(id, isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let target = folder.appendingPathComponent(safeName)
    try data.write(to: target, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    let relativePath = "\(captureID.uuidString)/\(id)/\(safeName)"
    return SharedTaskStagedAttachment(
      id: id,
      relativePath: relativePath,
      filename: safeName,
      contentType: contentType,
      byteCount: Int64(data.count)
    )
  }

  /// Resolves a staged attachment path safely within the destination's
  /// `attachments/` directory. Returns nil if the path attempts traversal.
  static func attachmentURL(
    for destination: SharedTaskCaptureDestination,
    relativePath: String,
    baseURL: URL? = nil
  ) -> URL? {
    guard !relativePath.isEmpty, !relativePath.hasPrefix("/") else { return nil }
    let components = relativePath.split(separator: "/").map(String.init)
    guard !components.isEmpty, !components.contains("."), !components.contains("..") else { return nil }
    guard let root = try? directory(for: destination, leaf: "attachments", baseURL: baseURL) else { return nil }
    let resolved = root.appendingPathComponent(relativePath).standardizedFileURL
    let standardizedRoot = root.standardizedFileURL
    guard resolved.path.hasPrefix(standardizedRoot.path + "/") else { return nil }
    return resolved
  }

  static func cleanupAttachments(
    for destination: SharedTaskCaptureDestination,
    captureID: UUID,
    baseURL: URL? = nil
  ) {
    guard let root = try? directory(for: destination, leaf: "attachments", baseURL: baseURL) else { return }
    let folder = root.appendingPathComponent(captureID.uuidString, isDirectory: true)
    try? FileManager.default.removeItem(at: folder)
  }

  static func sanitizedFilename(_ raw: String, fallback: String) -> String {
    let base = URL(fileURLWithPath: raw).lastPathComponent
    let cleaned = base
      .replacingOccurrences(of: "/", with: "-")
      .replacingOccurrences(of: ":", with: "-")
      .components(separatedBy: .controlCharacters)
      .joined()
      .trimmingCharacters(in: .whitespacesAndNewlines)
    if cleaned.isEmpty || cleaned == "." || cleaned == ".." {
      return fallback
    }
    return cleaned
  }

  // MARK: Links of the open tasks

  private static let linkIndexName = "links.json"

  static func linkIndex(
    for destination: SharedTaskCaptureDestination,
    baseURL: URL? = nil
  ) -> SharedTaskLinkIndex? {
    guard let url = try? directory(for: destination, leaf: "index", baseURL: baseURL)
      .appendingPathComponent(linkIndexName),
      let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(SharedTaskLinkIndex.self, from: data)
  }

  /// Nil removes the index.
  static func saveLinkIndex(
    _ index: SharedTaskLinkIndex?,
    for destination: SharedTaskCaptureDestination,
    baseURL: URL? = nil
  ) {
    guard let url = try? directory(for: destination, leaf: "index", baseURL: baseURL)
      .appendingPathComponent(linkIndexName) else { return }
    guard let index, let data = try? JSONEncoder().encode(index) else {
      try? FileManager.default.removeItem(at: url)
      return
    }
    try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  // MARK: Place & plan snapshot

  private static let placeSnapshotName = "places.json"

  static func placeSnapshot(
    for destination: SharedTaskCaptureDestination,
    baseURL: URL? = nil
  ) -> SharedTaskPlaceSnapshot? {
    guard let url = try? directory(for: destination, leaf: "index", baseURL: baseURL)
      .appendingPathComponent(placeSnapshotName),
      let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(SharedTaskPlaceSnapshot.self, from: data)
  }

  /// Nil removes the snapshot.
  static func savePlaceSnapshot(
    _ snapshot: SharedTaskPlaceSnapshot?,
    for destination: SharedTaskCaptureDestination,
    baseURL: URL? = nil
  ) {
    guard let url = try? directory(for: destination, leaf: "index", baseURL: baseURL)
      .appendingPathComponent(placeSnapshotName) else { return }
    guard let snapshot, let data = try? JSONEncoder().encode(snapshot) else {
      try? FileManager.default.removeItem(at: url)
      return
    }
    try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  static func finish(_ claimedURL: URL) { try? FileManager.default.removeItem(at: claimedURL) }

  private static func directory(
    for destination: SharedTaskCaptureDestination,
    leaf: String,
    baseURL: URL? = nil
  ) throws -> URL {
    let root: URL
    if let baseURL {
      root = baseURL
    } else if let container = FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: appGroup
    ) {
      root = container
    } else {
      throw CocoaError(.fileNoSuchFile)
    }
    let url = root.appendingPathComponent("SharedTaskCaptures", isDirectory: true)
      .appendingPathComponent(destination.rawValue, isDirectory: true)
      .appendingPathComponent(leaf, isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
  }
}
