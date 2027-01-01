#if !WIDGET_EXTENSION
import Foundation
import SeptenaSharedCore
import SwiftData
import WidgetKit
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

// Builds and publishes `TasksWidgetSnapshot` from the local SwiftData mirror
// whenever tasks, structure, settings, or the calendar day change
// (docs/TASK_WIDGETS_SPEC.md §2, #160).

/// What the placed Tasks widgets ask of the snapshot (spec §6.2): one extra
/// list per `(list, tag)` pair, and the done-today rows when any widget shows
/// completed. Read from `WidgetCenter.getCurrentConfigurations` by the
/// publisher.
struct PlacedWidgetConfiguration: Equatable, Sendable {
  struct ListTag: Hashable, Sendable {
    let listID: String
    let tagID: String
  }

  var listTags: Set<ListTag> = []
  var showsCompleted = false

  static let none = PlacedWidgetConfiguration()
}

@MainActor
enum TasksWidgetBuilder {
  nonisolated static func isAppLockRedacted() -> Bool {
    UserDefaults.standard.bool(forKey: SettingsKey.appLockEnabled)
      || SeptenaAppGroup.defaults.bool(forKey: SettingsKey.appLockEnabled)
  }

  /// The text size step the snapshot carries (`registry/settings.json`
  /// `textSizeStep`), so a widget grows with the app.
  nonisolated static func currentTextSizeStep() -> Int {
    min(max(UserDefaults.standard.integer(forKey: SettingsKey.textSizeStep), -2), 2)
  }

  /// One list before it is cut into rows: the tasks in order, and where it
  /// sits in the snapshot.
  private struct ListSource {
    let id: String
    let kind: TasksWidgetListKind
    let title: String
    let symbol: String
    let entries: [(task: SeptenaTask, membership: SeptenaSharedCore.TaskViewMembership?)]
  }

  static func build(
    in context: ModelContext,
    today: String = SeptenaDate.today,
    isRedacted: Bool? = nil,
    placed: PlacedWidgetConfiguration = .none
  ) -> TasksWidgetSnapshot {
    let redacted = isRedacted ?? isAppLockRedacted()
    let structure = StructureCache.snapshot(in: context)
    let shares = StructureCache.projectShares(in: context)
    let dead = DeletedContainerLedger.snapshot()
    let now = Date()
    let openRows = StoreHealth.fetch(context, LocalCache.openTasksDescriptor())
    let doneRows: [SeptenaTask] = (placed.showsCompleted && !redacted) ? doneToday(in: context, today: today) : []
    let prefs = AppearancePreferences.shared
    let accentID = prefs.isColorful ? nil : prefs.accentColorID
    let doing = currentDoingSnapshot()
    let tags = LocalCache.allTags(in: context).map { TasksWidgetTag(id: $0.id, title: $0.name, color: $0.color) }
    let doneCount = LocalCache.doneTodayCount(in: context, today: today)
    return buildSnapshot(
      openRows: openRows,
      doneRows: doneRows,
      doneTodayCount: doneCount,
      tags: tags,
      today: today,
      now: now,
      isRedacted: redacted,
      textSizeStep: currentTextSizeStep(),
      accentID: accentID,
      doing: doing,
      placed: placed,
      structure: structure,
      shares: shares,
      dead: dead
    )
  }

  /// Background-safe snapshot build from a detached `ModelContext`.
  nonisolated static func build(
    container: ModelContainer,
    today: String,
    now: Date,
    isRedacted: Bool,
    textSizeStep: Int,
    accentID: String?,
    doing: TasksWidgetDoing?,
    placed: PlacedWidgetConfiguration,
    structure: (areas: [Area], projects: [Project]),
    shares: [String: ProjectShare],
    dead: (areas: Set<String>, projects: Set<String>)
  ) -> TasksWidgetSnapshot? {
    let bg = ModelContext(container)
    bg.autosaveEnabled = false
    do {
      let openRows = try bg.fetch(LocalCache.openTasksDescriptor())
      let done = TaskStatus.done.rawValue
      var doneCountDesc = FetchDescriptor<TaskEntity>(predicate: #Predicate { e in
        e.deletedAt == nil && e.statusRaw == done && e.completedAt?.starts(with: today) == true
      })
      doneCountDesc.propertiesToFetch = [\.id]
      let doneCount = try bg.fetch(doneCountDesc).count

      let doneRows: [SeptenaTask]
      if placed.showsCompleted && !isRedacted {
        var logDesc = FetchDescriptor<TaskEntity>(
          predicate: #Predicate { e in
            e.deletedAt == nil && !e.pendingDeletion && e.statusRaw == done
          },
          sortBy: [SortDescriptor(\.completedAt, order: .reverse)]
        )
        logDesc.fetchLimit = RegistryWidgets.maxItemsPerList * 4
        let rawDone = try bg.fetch(logDesc)
        doneRows = rawDone
          .filter { !$0.isHeading && $0.completedAt?.hasPrefix(today) == true
            && !DeletedContainerLedger.hides(area: $0.area, project: $0.project, in: dead) }
          .prefix(RegistryWidgets.maxItemsPerList)
          .map { SeptenaTask($0, projectShares: shares) }
      } else {
        doneRows = []
      }

      let rawTags = try bg.fetch(FetchDescriptor<TagEntity>())
      let tags = LocalCache.sortTags(rawTags.map(TaskTag.init))
        .map { TasksWidgetTag(id: $0.id, title: $0.name, color: $0.color) }

      return buildSnapshot(
        openRows: openRows,
        doneRows: doneRows,
        doneTodayCount: doneCount,
        tags: tags,
        today: today,
        now: now,
        isRedacted: isRedacted,
        textSizeStep: textSizeStep,
        accentID: accentID,
        doing: doing,
        placed: placed,
        structure: structure,
        shares: shares,
        dead: dead
      )
    } catch {
      return nil
    }
  }

  static func currentDoingSnapshot() -> TasksWidgetDoing? {
    DoStore.shared.current.flatMap { state in
      state.isStale ? nil : TasksWidgetDoing(
        sessionId: state.sessionID, taskId: state.taskID, title: state.title,
        startedAt: state.startedAt, plannedMinutes: state.plannedMinutes)
    }
  }

  nonisolated private static func buildSnapshot(
    openRows: [TaskEntity],
    doneRows: [SeptenaTask],
    doneTodayCount: Int,
    tags: [TasksWidgetTag],
    today: String,
    now: Date,
    isRedacted: Bool,
    textSizeStep: Int,
    accentID: String?,
    doing: TasksWidgetDoing?,
    placed: PlacedWidgetConfiguration,
    structure: (areas: [Area], projects: [Project]),
    shares: [String: ProjectShare],
    dead: (areas: Set<String>, projects: Set<String>)
  ) -> TasksWidgetSnapshot {
    let areaByID = Dictionary(uniqueKeysWithValues: structure.areas.map { ($0.id, $0) })
    let projectByID = Dictionary(uniqueKeysWithValues: structure.projects.map { ($0.id, $0) })
    let places = Places(areaByID: areaByID, projectByID: projectByID)

    let activeProjects = structure.projects.filter { $0.status == .active }
    let activeProjectIDs = Set(activeProjects.map(\.id))
    let areaIDSet = Set(structure.areas.map(\.id))
    let nowInstant = SharedCoreValues.instant(now)

    struct Entry {
      let todayKey: Double
      let orderKey: Double
      let id: String
      let task: SeptenaTask
      let membership: SeptenaSharedCore.TaskViewMembership?
    }

    var todayEntries: [Entry] = []
    var upcomingEntries: [Entry] = []
    var anytimeEntries: [Entry] = []
    var starredEntries: [Entry] = []
    var byProject: [String: [Entry]] = [:]
    var byArea: [String: [Entry]] = [:]

    for e in openRows {
      guard !e.isHeading, e.fadedAt == nil,
            !DeletedContainerLedger.hides(area: e.area, project: e.project, in: dead) else { continue }
      let m = e.listMembership(today: today, now: now, nowInstant: nowInstant, projectShares: shares)
      let inToday = (m?.isOnToday == true) && (m?.inTriageBand != true)
      let inUpcoming = m?.matchesUpcoming == true
      let inAnytime = m?.matchesAnytime == true
      let inStarred = e.starred
      let tracked = m?.isTracked == true
      let projectID: String? = (!tracked && e.project.map { activeProjectIDs.contains($0) } == true) ? e.project : nil
      let areaID: String? = (!tracked && e.area.map { areaIDSet.contains($0) } == true) ? e.area : nil
      guard inToday || inUpcoming || inAnytime || inStarred || projectID != nil || areaID != nil else { continue }
      let task = SeptenaTask(e, projectShares: shares)
      let entry = Entry(todayKey: TaskOrder.todayKey(e), orderKey: TaskOrder.key(e),
                        id: e.id, task: task, membership: m)
      if inToday { todayEntries.append(entry) }
      if inUpcoming { upcomingEntries.append(entry) }
      if inAnytime { anytimeEntries.append(entry) }
      if inStarred { starredEntries.append(entry) }
      if let projectID { byProject[projectID, default: []].append(entry) }
      if let areaID { byArea[areaID, default: []].append(entry) }
    }

    func orderedByPosition(_ entries: [Entry]) -> [(task: SeptenaTask, membership: SeptenaSharedCore.TaskViewMembership?)] {
      entries
        .sorted { a, b in a.orderKey != b.orderKey ? a.orderKey < b.orderKey : a.id < b.id }
        .map { ($0.task, $0.membership) }
    }

    let orderedToday = todayEntries
      .sorted { a, b in a.todayKey != b.todayKey ? a.todayKey < b.todayKey : a.id < b.id }
      .map { ($0.task, $0.membership) }

    func smart(_ id: RegistryDestinationID, _ kind: TasksWidgetListKind,
               _ rows: [(task: SeptenaTask, membership: SeptenaSharedCore.TaskViewMembership?)]) -> ListSource {
      ListSource(
        id: "smart:\(id.rawValue)", kind: kind,
        title: TasksWidgetListSummary.registryTitle(id), symbol: TasksWidgetListSummary.registrySymbol(id),
        entries: rows)
    }

    var sources: [ListSource] = [
      smart(.today, .today, orderedToday),
      smart(.upcoming, .upcoming, orderedByPosition(upcomingEntries)),
      smart(.anytime, .anytime, orderedByPosition(anytimeEntries)),
      smart(.starred, .starred, orderedByPosition(starredEntries)),
    ]

    for project in activeProjects {
      sources.append(ListSource(
        id: TasksWidgetListSummary.projectID(project.id), kind: .project, title: project.title,
        symbol: RegistryIcons.sfSymbol(for: "place.project"),
        entries: orderedByPosition(byProject[project.id] ?? [])))
    }

    for area in structure.areas {
      sources.append(ListSource(
        id: TasksWidgetListSummary.areaID(area.id), kind: .area, title: area.title,
        symbol: RegistryIcons.sfSymbol(for: "place.area"),
        entries: orderedByPosition(byArea[area.id] ?? [])))
    }

    var lists: [TasksWidgetListSummary] = sources.map { source in
      makeSummary(
        source, key: source.id, entries: source.entries, today: today, redacted: isRedacted, places: places,
        doneRows: source.kind == .today ? doneRows : [])
    }
    // One extra list per placed `(list, tag)` pair.
    for pair in placed.listTags.sorted(by: { ($0.listID, $0.tagID) < ($1.listID, $1.tagID) }) {
      guard let source = sources.first(where: { $0.id == pair.listID }) else { continue }
      lists.append(makeSummary(
        source, key: TasksWidgetListSummary.key(listID: source.id, tagID: pair.tagID),
        entries: source.entries.filter { $0.task.tags.contains(pair.tagID) }, today: today, redacted: isRedacted,
        places: places,
        doneRows: source.kind == .today ? doneRows.filter { $0.tags.contains(pair.tagID) } : []))
    }

    return TasksWidgetSnapshot(
      day: today,
      updatedAt: Date(),
      isRedacted: isRedacted,
      lists: lists,
      doneToday: doneTodayCount,
      source: .app,
      accentId: accentID,
      textSizeStep: textSizeStep,
      doing: isRedacted ? nil : doing,
      tags: isRedacted ? [] : tags
    )
  }

  /// Where a task lives, for the row's place line.
  private struct Places {
    let areaByID: [String: Area]
    let projectByID: [String: Project]
  }

  /// Tasks done on `today`, newest first, at most what a list can show.
  private static func doneToday(in context: ModelContext, today: String) -> [SeptenaTask] {
    LocalCache.tasks(in: context, filter: .logbook, limit: RegistryWidgets.maxItemsPerList * 4)
      .filter { $0.status == .done && $0.completedAt?.hasPrefix(today) == true }
      .prefix(RegistryWidgets.maxItemsPerList)
      .map { $0 }
  }

  nonisolated private static func makeSummary(
    _ source: ListSource,
    key: String,
    entries: [(task: SeptenaTask, membership: SeptenaSharedCore.TaskViewMembership?)],
    today: String,
    redacted: Bool,
    places: Places,
    doneRows: [SeptenaTask]
  ) -> TasksWidgetListSummary {
    let items: [TasksWidgetTaskItem] = redacted
      ? []
      : entries.prefix(RegistryWidgets.maxItemsPerList).map {
          makeItem($0.task, membership: $0.membership, today: today, places: places, box: nil)
        }
    let doneItems: [TasksWidgetTaskItem] = redacted
      ? []
      : doneRows.map { makeItem($0, membership: nil, today: today, places: places, box: .done) }
    return TasksWidgetListSummary(
      id: source.id,
      kind: source.kind,
      title: source.title,
      symbol: source.symbol,
      count: entries.count,
      items: items,
      key: key,
      inboxCount: 0,
      doneItems: doneItems
    )
  }

  /// One row: the wire fields of spec §6.2. The view draws the marks from them
  /// by `TasksWidgetRowRules`, as the app draws its own rows.
  nonisolated private static func makeItem(
    _ task: SeptenaTask,
    membership: SeptenaSharedCore.TaskViewMembership?,
    today: String,
    places: Places,
    box: TasksWidgetBox?
  ) -> TasksWidgetTaskItem {
    let project = task.project.flatMap { places.projectByID[$0] }
    let areaID = task.area ?? project?.area
    let area = areaID.flatMap { places.areaByID[$0] }
    let state = membership.map {
      TaskListRules.deadlineState($0, hasDeadline: !(task.deadline ?? "").isEmpty)
    } ?? task.deadlineState(today: today)
    let onToday = (membership?.isOnToday ?? task.isOnToday) || (box == .done && task.today)
    let placeTitle = project?.title ?? area?.title
    return TasksWidgetTaskItem(
      id: task.id,
      title: task.title,
      isOverdue: state == .dueToday || state == .overdue,
      isStarred: task.starred,
      subtitle: placeTitle,
      timeBadge: formatTimeBadge(startTime: task.startTime, durationMinutes: task.durationMinutes),
      box: box ?? (task.isProposalBox ? .proposal : .open),
      onToday: onToday,
      faded: task.isFaded,
      repeats: task.recurrence != nil,
      inInbox: false,
      placeKind: placeTitle == nil ? nil : (project != nil ? .project : .area),
      placeEmoji: placeTitle == nil ? nil : area?.emoji,
      tagIds: task.tags,
      deadline: task.deadline,
      startTime: task.startTime,
      scheduled: task.scheduled
    )
  }

  nonisolated private static func formatTimeBadge(startTime: String?, durationMinutes: Int?) -> String? {
    guard let start = startTime, !start.isEmpty else { return nil }
    guard let duration = durationMinutes, duration > 0 else { return start }
    let parts = start.split(separator: ":").compactMap { Int($0) }
    guard parts.count == 2 else { return start }
    let total = (parts[0] * 60 + parts[1] + duration) % 1440
    let end = String(format: "%02d:%02d", total / 60, total % 60)
    return "\(start)–\(end)"
  }
}

/// Observes task/structure/sync/day-rollover changes and keeps
/// `TasksWidgetSnapshotStore` fresh for Home Screen, Lock Screen, and macOS
/// Desktop widgets.
@MainActor
final class TasksWidgetSnapshotPublisher {
  static let shared = TasksWidgetSnapshotPublisher()

  private static let debounce: Duration = .milliseconds(300)

  private var started = false
  private var pendingTask: Task<Void, Never>?
  private var observers: [NSObjectProtocol] = []
  private var darwinRegistered = false
  /// The only setting the snapshot reads. `UserDefaults.didChangeNotification`
  /// fires for every defaults write in the process, the snapshot's own save
  /// included, so a bare observer rebuilt the snapshot every debounce forever
  /// (a full store read on the main actor, ~3 times a second).
  private var lastAppLockRedacted = TasksWidgetBuilder.isAppLockRedacted()
  /// The other setting the snapshot reads: the text size step, so a widget
  /// grows with the app.
  private var lastTextSizeStep = TasksWidgetBuilder.currentTextSizeStep()
  /// What the placed widgets ask of the snapshot (a tag per list, show
  /// completed). Read from `WidgetCenter` and cached: the read is async.
  private var placed = PlacedWidgetConfiguration.none
  private var lastPlacedRead = Date.distantPast
  private var publishGeneration = 0

  private init() {}

  func start() {
    guard !started else { return }
    started = true
    let names: [Notification.Name] = [
      .septenaTasksChanged,
      .septenaStructureChanged,
      .septenaSettingsPulled,
      .septenaAppearanceChanged,
      .NSCalendarDayChanged,
    ]
    for name in names {
      observers.append(NotificationCenter.default.addObserver(
        forName: name, object: nil, queue: .main
      ) { _ in
        MainActor.assumeIsolated {
          TasksWidgetSnapshotPublisher.shared.schedulePublish()
        }
      })
    }
    observers.append(NotificationCenter.default.addObserver(
      forName: UserDefaults.didChangeNotification, object: nil, queue: .main
    ) { _ in
      MainActor.assumeIsolated {
        TasksWidgetSnapshotPublisher.shared.appLockSettingMayHaveChanged()
      }
    })
    // The configuration of a placed widget changes while the app is in the
    // background: read it again when the app comes forward.
    #if canImport(UIKit)
    let foreground = UIApplication.didBecomeActiveNotification
    #else
    let foreground = NSApplication.didBecomeActiveNotification
    #endif
    observers.append(NotificationCenter.default.addObserver(
      forName: foreground, object: nil, queue: .main
    ) { _ in
      MainActor.assumeIsolated {
        TasksWidgetSnapshotPublisher.shared.refreshPlacedConfigurations()
      }
    })
    registerDarwinObserver()
    publishNow()
  }

  private func appLockSettingMayHaveChanged() {
    let redacted = TasksWidgetBuilder.isAppLockRedacted()
    let step = TasksWidgetBuilder.currentTextSizeStep()
    guard redacted != lastAppLockRedacted || step != lastTextSizeStep else { return }
    lastAppLockRedacted = redacted
    lastTextSizeStep = step
    schedulePublish()
  }

  /// Reads the placed Tasks widgets' configurations (`WidgetCenter`) and
  /// publishes again when the set of `(list, tag)` pairs or `showCompleted`
  /// changed. Spec §6.2: the builder makes one list per pair.
  func refreshPlacedConfigurations() {
    // `publishNow` runs on every task change; the read is an IPC call.
    guard Date().timeIntervalSince(lastPlacedRead) > 5 else { return }
    lastPlacedRead = Date()
    Task { @MainActor in
      guard let infos = try? await WidgetCenter.shared.currentConfigurations() else { return }
      var next = PlacedWidgetConfiguration.none
      for info in infos where info.kind == TasksWidgetKind.tasks {
        guard let intent = info.widgetConfigurationIntent(of: SeptenaWidgetConfigurationIntent.self) else { continue }
        if let tagID = intent.resolvedTagID {
          next.listTags.insert(.init(listID: intent.resolvedListID, tagID: tagID))
        }
        if intent.showCompleted { next.showsCompleted = true }
      }
      guard next != placed else { return }
      placed = next
      schedulePublish()
    }
  }

  func schedulePublish() {
    pendingTask?.cancel()
    pendingTask = Task { @MainActor in
      try? await Task.sleep(for: Self.debounce)
      guard !Task.isCancelled else { return }
      self.publishNow()
    }
  }

  func publishNow() {
    pendingTask?.cancel()
    pendingTask = nil
    publishGeneration &+= 1
    let gen = publishGeneration
    let context = LocalStore.shared.container.mainContext
    #if os(iOS)
    SharedTaskCaptureImporter.publishPlaceSnapshot(in: context)
    #endif
    let container = LocalStore.shared.container
    let structure = StructureCache.snapshot(in: context)
    let shares = StructureCache.projectShares(in: context)
    let dead = DeletedContainerLedger.snapshot()
    let today = SeptenaDate.today
    let now = Date()
    let isRedacted = TasksWidgetBuilder.isAppLockRedacted()
    let textSizeStep = TasksWidgetBuilder.currentTextSizeStep()
    let prefs = AppearancePreferences.shared
    let accentID = prefs.isColorful ? nil : prefs.accentColorID
    let doing = TasksWidgetBuilder.currentDoingSnapshot()
    let currentPlaced = placed
    refreshPlacedConfigurations()

    Task.detached(priority: .utility) {
      guard let snapshot = TasksWidgetBuilder.build(
        container: container,
        today: today,
        now: now,
        isRedacted: isRedacted,
        textSizeStep: textSizeStep,
        accentID: accentID,
        doing: doing,
        placed: currentPlaced,
        structure: structure,
        shares: shares,
        dead: dead
      ) else { return }
      await MainActor.run {
        guard TasksWidgetSnapshotPublisher.shared.publishGeneration == gen else { return }
        TasksWidgetSnapshotStore.save(snapshot, reloadTimelines: true)
      }
    }
  }

  /// Drains the writes a widget could not send, routing every one through
  /// `TaskMutator` (the canonical write boundary). `take()` removes them under
  /// a file lock, so this process owns what it takes: the extension does not
  /// also send it, and a write that reached the server is never in the queue
  /// (docs/WIDGETS_V2_SPEC.md §4.4). A task already closed here is skipped by
  /// `TaskMutator.complete` (a repeating task never spawns a second copy).
  func drainPendingCompletions(using mutator: TaskMutator) {
    let writes = WidgetWriteQueue.shared.take()
    guard !writes.isEmpty else { return }
    var rejected: [WidgetWrite] = []
    for write in writes {
      switch write.op {
      case .complete: mutator.complete(id: write.taskID)
      case .reopen: mutator.uncomplete(id: write.taskID)
      case .stopDo:
        // A Do ends through its own session verb, which only the extension
        // sends. Keep it queued for the extension.
        rejected.append(write)
      }
    }
    WidgetWriteQueue.shared.restore(rejected)
    publishNow()
  }

  private func registerDarwinObserver() {
    guard !darwinRegistered else { return }
    darwinRegistered = true
    let center = CFNotificationCenterGetDarwinNotifyCenter()
    let name = CFNotificationName(TasksWidgetKind.pendingCompletionDarwinNotification as CFString)
    let observer = Unmanaged.passUnretained(self).toOpaque()
    CFNotificationCenterAddObserver(
      center,
      observer,
      { _, _, _, _, _ in
        Task { @MainActor in
          let services = SeptenaServices.shared
          services.bindWriteBoundary()
          TasksWidgetSnapshotPublisher.shared.drainPendingCompletions(using: services.taskMutator)
        }
      },
      name.rawValue,
      nil,
      .deliverImmediately
    )
    // A widget write reached the server: pull it. This never calls the
    // mutator, so the write is not applied a second time.
    let remote = CFNotificationName(TasksWidgetSnapshotStore.remoteWriteDarwinNotification as CFString)
    CFNotificationCenterAddObserver(
      center,
      observer,
      { _, _, _, _, _ in
        Task { @MainActor in
          TaskSyncEngine.shared.scheduleSync(after: 0)
        }
      },
      remote.rawValue,
      nil,
      .deliverImmediately
    )
  }
}
#endif
