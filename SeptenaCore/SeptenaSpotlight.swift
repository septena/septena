#if !WIDGET_EXTENSION
import AppIntents
import CoreSpotlight
import CryptoKit
import Foundation
import SwiftData

// System search for tasks, projects and areas (docs/SPOTLIGHT_SPEC.md).
//
// The indexer reads the local mirror after each change notification and
// writes only the difference to Core Spotlight. It never hooks a mutator:
// a change from sync and a change from a gesture look the same to it.
// Task conversations and project or area briefs never enter the index.

// MARK: - Indexed entities

extension SeptenaTaskEntity: IndexedEntity {
  public var attributeSet: CSSearchableItemAttributeSet {
    let set = defaultAttributeSet
    set.title = title
    let body = ([notes].compactMap { $0 } + searchSteps)
      .filter { !$0.isEmpty }
      .joined(separator: "\n")
    if !body.isEmpty {
      set.textContent = body
      set.contentDescription = body
    }
    set.keywords = searchKeywords
    set.dueDate = searchDueDate
    return set
  }
}

extension SeptenaProjectEntity: IndexedEntity {}
extension SeptenaAreaEntity: IndexedEntity {}

// The OS 27 SDK holds `IndexedEntityQuery`. CI and the release machine build
// with an Xcode that may not have it.
#if compiler(>=6.4)
/// macOS 27 asks the app to rebuild its entries after an index loss.
@available(iOS 27.0, macOS 27.0, *)
extension SeptenaTaskEntityQuery: IndexedEntityQuery {
  public func reindexEntities(for identifiers: [String],
                              indexDescription: CSSearchableIndexDescription) async throws {
    await SeptenaSpotlightIndexer.shared.rebuild(forgetting: identifiers.map { "task:\($0)" })
  }

  public func reindexAllEntities(indexDescription: CSSearchableIndexDescription) async throws {
    await SeptenaSpotlightIndexer.shared.rebuild(forgetting: nil)
  }
}
#endif

// MARK: - Indexer

@MainActor
final class SeptenaSpotlightIndexer {
  static let shared = SeptenaSpotlightIndexer()

  /// `registry/settings.json` `spotlightEnabled`. On unless turned off.
  nonisolated static let enabledKey = RegistrySettings.StorageKey.spotlightEnabled
  /// Raise this when the indexed attributes change: every entry is written again.
  private static let schema = 1
  private static let batchSize = 200
  private static let indexName = "septena.tasks"

  private var started = false
  private var pending: Task<Void, Never>?
  /// The last queued index operation. Operations run one after another, so a
  /// removal can never be overtaken by an older write.
  private var tail: Task<Void, Never>?

  private init() {}

  private var isEnabled: Bool {
    UserDefaults.standard.object(forKey: Self.enabledKey) as? Bool ?? true
  }

  func start() {
    guard !started, !DemoSeedMode.isOn, CSSearchableIndex.isIndexingAvailable() else { return }
    started = true
    for name in [Notification.Name.septenaTasksChanged, .septenaStructureChanged,
                 .septenaDataChanged, .NSCalendarDayChanged] {
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
        Task { @MainActor in SeptenaSpotlightIndexer.shared.schedule() }
      }
    }
    schedule()
  }

  func enabledChanged(_ on: Bool) {
    if on { schedule() } else { removeAll() }
  }

  /// Takes every Septena entry out of the system index.
  func removeAll() {
    pending?.cancel()
    enqueue {
      do {
        try await CSSearchableIndex(name: Self.indexName).deleteAllSearchableItems()
        Self.writeManifest([:])
      } catch {
        SeptenaLog.error("[Spotlight] remove all failed", error)
      }
    }
  }

  /// Writes entries again. `nil` rewrites all of them.
  func rebuild(forgetting keys: [String]?) async {
    enqueue { [weak self] in
      var manifest = Self.readManifest()
      for key in keys ?? Array(manifest.keys) where manifest[key] != nil { manifest[key] = "" }
      Self.writeManifest(manifest)
      await self?.reconcile()
    }
    await tail?.value
  }

  private func schedule() {
    pending?.cancel()
    pending = Task { @MainActor [weak self] in
      try? await Task.sleep(for: .seconds(2))
      guard !Task.isCancelled else { return }
      self?.enqueue { [weak self] in await self?.reconcile() }
    }
  }

  private func enqueue(_ operation: @escaping @MainActor () async -> Void) {
    let previous = tail
    tail = Task { @MainActor in
      await previous?.value
      await operation()
    }
  }

  // MARK: Reconcile

  private func reconcile() async {
    guard isEnabled, !DemoSeedMode.isOn else { return }
    let context = LocalStore.shared.container.mainContext
    let token = StoreHealth.readToken()
    let structure = StructureCache.snapshot(in: context)
    let shares = StructureCache.projectShares(in: context)
    // A failed read looks like an empty store. Pruning on it would empty
    // the index.
    guard !StoreHealth.readsFailed(since: token) else { return }
    let dead = DeletedContainerLedger.snapshot()
    let today = SeptenaDate.today
    let now = Date()
    let container = LocalStore.shared.container

    let loadedSnapshot = await Task.detached(priority: .utility) {
      Snapshot.read(
        container: container,
        structure: structure,
        shares: shares,
        dead: dead,
        today: today,
        now: now)
    }.value
    guard let snapshot = loadedSnapshot else { return }

    let index = CSSearchableIndex(name: Self.indexName)
    await Self.dropLegacyIndexIfNeeded(index)
    var manifest = Self.readManifest()
    do {
      let gone = manifest.keys.filter { snapshot.fingerprints[$0] == nil }
      if !gone.isEmpty {
        try await index.deleteAppEntities(identifiedBy: Self.ids("task:", in: gone),
                                          ofType: SeptenaTaskEntity.self)
        try await index.deleteAppEntities(identifiedBy: Self.ids("project:", in: gone),
                                          ofType: SeptenaProjectEntity.self)
        try await index.deleteAppEntities(identifiedBy: Self.ids("area:", in: gone),
                                          ofType: SeptenaAreaEntity.self)
        for key in gone { manifest[key] = nil }
        Self.writeManifest(manifest)
      }

      let changed = snapshot.fingerprints.filter { manifest[$0.key] != $0.value }
      guard !changed.isEmpty else { return }

      let taskIDs = Self.ids("task:", in: Array(changed.keys))
      for start in stride(from: 0, to: taskIDs.count, by: Self.batchSize) {
        let batch = Array(taskIDs[start..<min(start + Self.batchSize, taskIDs.count)])
        let entities = snapshot.taskEntities(ids: batch, in: context)
        try await index.indexAppEntities(entities)
        for entity in entities { manifest["task:\(entity.id)"] = changed["task:\(entity.id)"] }
        Self.writeManifest(manifest)
      }

      let projects = snapshot.projects.filter { changed["project:\($0.id)"] != nil }
      if !projects.isEmpty {
        try await index.indexAppEntities(
          projects.map { SeptenaProjectEntity($0, areaTitles: snapshot.areaTitles) })
        for project in projects { manifest["project:\(project.id)"] = changed["project:\(project.id)"] }
      }
      let areas = snapshot.areas.filter { changed["area:\($0.id)"] != nil }
      if !areas.isEmpty {
        try await index.indexAppEntities(areas.map { SeptenaAreaEntity($0) })
        for area in areas { manifest["area:\(area.id)"] = changed["area:\(area.id)"] }
      }
      Self.writeManifest(manifest)
    } catch {
      // The manifest holds only what was written, so the next change retries.
      SeptenaLog.error("[Spotlight] index failed", error)
    }
  }

  /// What the index should hold now, with one fingerprint per entry.
  private struct Snapshot: Sendable {
    var fingerprints: [String: String] = [:]
    var areas: [Area] = []
    var projects: [Project] = []
    var areaTitles: [String: String] = [:]
    var projectTitles: [String: String] = [:]
    var steps: [String: [String]] = [:]
    var keywords: [String: [String]] = [:]

    nonisolated static func read(
      container: ModelContainer,
      structure: (areas: [Area], projects: [Project]),
      shares: [String: ProjectShare],
      dead: (areas: Set<String>, projects: Set<String>),
      today: String,
      now: Date
    ) -> Snapshot? {
      let bg = ModelContext(container)
      bg.autosaveEnabled = false
      var out = Snapshot()
      let cutoffDate = Calendar.current.date(
        byAdding: .day, value: -RegistryRules.spotlightCompletedDays, to: now) ?? now
      let cutoff = SeptenaDate.format(cutoffDate) ?? ""
      func isRecent(_ stamp: String?) -> Bool {
        guard let stamp else { return false }
        return String(stamp.prefix(10)) >= cutoff
      }

      out.areas = structure.areas
      out.areaTitles = Dictionary(structure.areas.map { ($0.id, $0.title) },
                                  uniquingKeysWith: { first, _ in first })
      out.projects = structure.projects.filter {
        $0.deletedAt == nil && ($0.completedAt == nil || isRecent($0.completedAt))
      }
      out.projectTitles = Dictionary(structure.projects.map { ($0.id, $0.title) },
                                     uniquingKeysWith: { first, _ in first })
      for area in out.areas {
        out.fingerprints["area:\(area.id)"] = fingerprint([area.title, area.emoji])
      }
      for project in out.projects {
        out.fingerprints["project:\(project.id)"] = fingerprint(
          [project.title, project.area.flatMap { out.areaTitles[$0] }])
      }

      let rows: [TaskChecklistItemEntity]
      let tagRows: [TagEntity]
      let openRows: [TaskEntity]
      var recentFinished: [TaskEntity] = []
      do {
        rows = try bg.fetch(FetchDescriptor<TaskChecklistItemEntity>(
          sortBy: [SortDescriptor(\.position), SortDescriptor(\.id)]))
        tagRows = try bg.fetch(FetchDescriptor<TagEntity>())
        openRows = try bg.fetch(LocalCache.openTasksDescriptor())
        // Only recent logbook tasks are indexed; page newest-first instead of
        // materializing the full completed archive.
        var limit = 64
        while true {
          var desc = FetchDescriptor<TaskEntity>(
            predicate: #Predicate { e in
              e.deletedAt == nil && !e.pendingDeletion &&
              (e.statusRaw == "done" || e.statusRaw == "cancelled")
            },
            sortBy: [SortDescriptor(\.completedAt, order: .reverse)]
          )
          desc.fetchLimit = limit
          let page = try bg.fetch(desc)
          let reachedOlder = page.last.map { !isRecent($0.completedAt) } ?? true
          if reachedOlder || page.count < limit {
            recentFinished = page.filter { isRecent($0.completedAt) }
            break
          }
          limit *= 4
        }
      } catch {
        return nil
      }

      for row in rows { out.steps[row.taskID, default: []].append(row.title) }
      let tagNames = Dictionary(tagRows.map { ($0.id, $0.name) },
                                uniquingKeysWith: { first, _ in first })
      let nowInstant = SharedCoreValues.instant(now)

      for entity in (openRows + recentFinished) {
        guard !entity.isHeading,
              !DeletedContainerLedger.hides(area: entity.area, project: entity.project, in: dead) else { continue }
        let tags = entity.tagIDs
        let words = tags.compactMap { tagNames[$0] }
          + [entity.project.flatMap { out.projectTitles[$0] },
             entity.area.flatMap { out.areaTitles[$0] }].compactMap { $0 }
        out.keywords[entity.id] = words
        let onToday = entity.status == .open && entity.fadedAt == nil
          && (entity.listMembership(today: today, now: now, nowInstant: nowInstant, projectShares: shares)?.isOnToday == true)
        var parts: [String?] = [
          entity.title, entity.notes, entity.statusRaw, entity.scheduled,
          entity.deadline, onToday ? "today" : "",
        ]
        parts += words
        parts += out.steps[entity.id] ?? []
        out.fingerprints["task:\(entity.id)"] = fingerprint(parts)
      }
      return out
    }

    @MainActor
    func taskEntities(ids: [String], in context: ModelContext) -> [SeptenaTaskEntity] {
      LocalCache.liveTasks(ids: ids, in: context).map { task in
        var entity = SeptenaTaskEntity(task: task, areaTitles: areaTitles,
                                       projectTitles: projectTitles)
        entity.searchSteps = steps[task.id] ?? []
        entity.searchKeywords = keywords[task.id] ?? []
        entity.searchDueDate = SeptenaDate.parse(task.deadline)
        return entity
      }
    }

    private static func fingerprint(_ parts: [String?]) -> String {
      let joined = (["\(SeptenaSpotlightIndexer.schema)"] + parts.map { $0 ?? "" })
        .joined(separator: "\u{1F}")
      return SHA256.hash(data: Data(joined.utf8)).prefix(12)
        .map { String(format: "%02x", $0) }.joined()
    }
  }

  // MARK: Manifest (what the index holds, kept across launches)

  private static func ids(_ prefix: String, in keys: [String]) -> [String] {
    keys.filter { $0.hasPrefix(prefix) }.map { String($0.dropFirst(prefix.count)) }
  }

  private static var manifestURL: URL? {
    guard let support = FileManager.default
      .urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return nil }
    let name = Bundle.main.bundleIdentifier ?? "septena"
    return support.appendingPathComponent(name, isDirectory: true)
      .appendingPathComponent("spotlight-index-v2.json")
  }

  /// The manifest before the entity types were renamed to `Septena*` (#1450).
  /// Entries written then carry the old types, which no query or delete reaches.
  private static var legacyManifestURL: URL? {
    manifestURL?.deletingLastPathComponent().appendingPathComponent("spotlight-index.json")
  }

  /// Clears the index once when the old manifest exists, so every entry is
  /// written again under the new entity types.
  private static func dropLegacyIndexIfNeeded(_ index: CSSearchableIndex) async {
    guard let legacy = legacyManifestURL,
          FileManager.default.fileExists(atPath: legacy.path) else { return }
    do {
      try await index.deleteAllSearchableItems()
      try? FileManager.default.removeItem(at: legacy)
      writeManifest([:])
    } catch {
      SeptenaLog.error("[Spotlight] clearing the old index failed", error)
    }
  }

  private static func readManifest() -> [String: String] {
    guard let url = manifestURL, let data = try? Data(contentsOf: url) else { return [:] }
    return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
  }

  private static func writeManifest(_ manifest: [String: String]) {
    guard let url = manifestURL, let data = try? JSONEncoder().encode(manifest) else { return }
    try? FileManager.default.createDirectory(
      at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? data.write(to: url, options: .atomic)
  }
}
#endif
