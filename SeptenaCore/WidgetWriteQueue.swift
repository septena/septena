import Foundation

// The writes a widget could not send to the server (docs/WIDGETS_V2_SPEC.md §4.3,
// ADR 0073 §2). Pure Foundation: compiled into the app, the widget extensions
// and `SeptenaCoreTests`.
//
// One owner per write. `take()` removes every entry under a file lock, so the
// process that takes an entry owns it: the app sends it through `TaskMutator`,
// the extension sends it through the verb. A write that reached the server is
// never in the queue, so the app never sends it a second time. The reason:
// a repeating task completed twice spawns two next copies.

/// One queued widget write.
public struct WidgetWrite: Codable, Equatable, Hashable, Sendable {
  public enum Op: String, Codable, Sendable {
    case complete
    case reopen
    case stopDo
  }

  public var op: Op
  /// The task id. For `stopDo`, the Do session id.
  public var taskID: String
  /// The `Idempotency-Key` the write is sent with, made when the user tapped.
  public var key: String
  public var at: Date

  public init(op: Op, taskID: String, key: String = UUID().uuidString, at: Date = Date()) {
    self.op = op
    self.taskID = taskID
    self.key = key
    self.at = at
  }
}

public final class WidgetWriteQueue: @unchecked Sendable {
  /// Entries older than this are dropped on every read.
  public static let maxAge: TimeInterval = 7 * 24 * 60 * 60
  public static let fileName = "widget-writes.v1.json"
  /// The pre-WV3 queue: an array of task ids in the shared defaults.
  public static let legacyKey = "septena.widget.pendingCompletions.v1"

  /// Where the entries live. The Mac download has no app group container the
  /// extension and the app both reach, so there the queue stays in the shared
  /// preference domain.
  enum Storage {
    case file(URL)
    case defaults(UserDefaults, key: String)
  }

  private let storage: Storage
  private let legacyDefaults: UserDefaults?
  private let now: () -> Date

  /// The queue of this install: a file in the app group container, or the
  /// shared defaults where there is no container.
  public static let shared: WidgetWriteQueue = {
    #if os(macOS) && !MAC_APP_STORE
    // The Developer ID build has no app group (`SeptenaAppGroup`).
    return WidgetWriteQueue(defaults: SeptenaAppGroup.defaults, key: "septena.widget.writes.v1")
    #else
    if let dir = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: SeptenaAppGroup.suite) {
      return WidgetWriteQueue(fileURL: dir.appendingPathComponent(fileName),
                              legacyDefaults: SeptenaAppGroup.defaults)
    }
    return WidgetWriteQueue(defaults: SeptenaAppGroup.defaults, key: "septena.widget.writes.v1")
    #endif
  }()

  public init(fileURL: URL, legacyDefaults: UserDefaults? = nil, now: @escaping () -> Date = Date.init) {
    self.storage = .file(fileURL)
    self.legacyDefaults = legacyDefaults
    self.now = now
  }

  init(defaults: UserDefaults, key: String, now: @escaping () -> Date = Date.init) {
    self.storage = .defaults(defaults, key: key)
    self.legacyDefaults = defaults
    self.now = now
  }

  /// Adds a write. A write with the same op and task id, or the same key, is
  /// already queued: it is not added again.
  public func append(_ write: WidgetWrite) {
    mutate { entries in
      guard !entries.contains(where: { $0.key == write.key || ($0.op == write.op && $0.taskID == write.taskID) })
      else { return }
      entries.append(write)
    }
  }

  /// Puts writes back that a taker could not send. Same rule as `append`.
  public func restore(_ writes: [WidgetWrite]) {
    guard !writes.isEmpty else { return }
    mutate { entries in
      for write in writes
      where !entries.contains(where: { $0.key == write.key || ($0.op == write.op && $0.taskID == write.taskID) }) {
        entries.append(write)
      }
    }
  }

  /// Removes and returns every entry. The caller owns them.
  public func take() -> [WidgetWrite] {
    var taken: [WidgetWrite] = []
    mutate { entries in
      taken = entries
      entries = []
    }
    return taken
  }

  /// The entries now, without taking them.
  public func peek() -> [WidgetWrite] {
    var seen: [WidgetWrite] = []
    mutate { entries in seen = entries }
    return seen
  }

  /// Removes everything (sign-out, account switch).
  public func clear() {
    mutate { entries in entries = [] }
    legacyDefaults?.removeObject(forKey: Self.legacyKey)
  }

  // MARK: - Storage

  /// Runs `body` on the stored entries under the lock, after migrating the
  /// legacy array and dropping old entries, and writes the result back.
  private func mutate(_ body: (inout [WidgetWrite]) -> Void) {
    switch storage {
    case .file(let url):
      var error: NSError?
      NSFileCoordinator(filePresenter: nil).coordinate(
        writingItemAt: url, options: [], error: &error
      ) { coordinated in
        var entries = decode(try? Data(contentsOf: coordinated))
        migrateLegacy(into: &entries)
        prune(&entries)
        let before = entries
        body(&entries)
        if entries != before || !FileManager.default.fileExists(atPath: coordinated.path) {
          try? FileManager.default.createDirectory(
            at: coordinated.deletingLastPathComponent(), withIntermediateDirectories: true)
          try? encode(entries).write(to: coordinated, options: .atomic)
        }
      }
      if error != nil {
        // The coordinator refused. Run once without it rather than lose a tap.
        var entries = decode(try? Data(contentsOf: url))
        migrateLegacy(into: &entries)
        prune(&entries)
        body(&entries)
        try? encode(entries).write(to: url, options: .atomic)
      }
    case .defaults(let defaults, let key):
      var entries = decode(defaults.data(forKey: key))
      migrateLegacy(into: &entries)
      prune(&entries)
      body(&entries)
      defaults.set(encode(entries), forKey: key)
    }
  }

  private func migrateLegacy(into entries: inout [WidgetWrite]) {
    guard let defaults = legacyDefaults, let ids = defaults.stringArray(forKey: Self.legacyKey) else { return }
    defaults.removeObject(forKey: Self.legacyKey)
    for id in ids where !entries.contains(where: { $0.op == .complete && $0.taskID == id }) {
      entries.append(WidgetWrite(op: .complete, taskID: id, at: now()))
    }
  }

  private func prune(_ entries: inout [WidgetWrite]) {
    let cutoff = now().addingTimeInterval(-Self.maxAge)
    entries.removeAll { $0.at < cutoff }
  }

  private static let encoder: JSONEncoder = {
    let e = JSONEncoder()
    e.dateEncodingStrategy = .iso8601
    return e
  }()

  private static let decoder: JSONDecoder = {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .iso8601
    return d
  }()

  private func encode(_ entries: [WidgetWrite]) -> Data {
    (try? Self.encoder.encode(entries)) ?? Data("[]".utf8)
  }

  private func decode(_ data: Data?) -> [WidgetWrite] {
    guard let data, !data.isEmpty else { return [] }
    return (try? Self.decoder.decode([WidgetWrite].self, from: data)) ?? []
  }
}
