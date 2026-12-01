#if !WIDGET_EXTENSION
import Foundation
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
    let tasks: [SeptenaTask]
  }

  static func build(
    in context: ModelContext,
    today: String = SeptenaDate.today,
    isRedacted: Bool? = nil,
    placed: PlacedWidgetConfiguration = .none
  ) -> TasksWidgetSnapshot {
    let redacted = isRedacted ?? isAppLockRedacted()
    let structure = StructureCache.snapshot(in: context)
    let areaByID = Dictionary(uniqueKeysWithValues: structure.areas.map { ($0.id, $0) })
    let projectByID = Dictionary(uniqueKeysWithValues: structure.projects.map { ($0.id, $0) })
    let places = Places(areaByID: areaByID, projectByID: projectByID)

    let (todayTasks, triageTasks) = LocalCache.todayAndTriage(in: context)

    // Per docs/TASK_WIDGETS_SPEC.md §7: Inbox band items sit at the top of
    // Today (matching Today badge semantics), deduplicated by id. Inbox is a
    // band on Today, never a list of its own (spec §6.1).
    var seenToday = Set<String>()
    var combinedToday: [SeptenaTask] = []
    for t in triageTasks {
      if seenToday.insert(t.id).inserted { combinedToday.append(t) }
    }
    for t in todayTasks {
      if seenToday.insert(t.id).inserted { combinedToday.append(t) }
    }

    func smart(_ id: RegistryDestinationID, _ kind: TasksWidgetListKind, _ tasks: [SeptenaTask]) -> ListSource {
      ListSource(
        id: "smart:\(id.rawValue)", kind: kind,
        title: TasksWidgetListSummary.registryTitle(id), symbol: TasksWidgetListSummary.registrySymbol(id),
        tasks: tasks)
    }

    var sources: [ListSource] = [
      smart(.today, .today, combinedToday),
      smart(.upcoming, .upcoming, LocalCache.tasks(in: context, filter: .upcoming)),
      smart(.anytime, .anytime, LocalCache.tasks(in: context, filter: .unscheduled)),
      smart(.starred, .starred, LocalCache.tasks(in: context, filter: .starred)),
    ]

    for project in structure.projects where project.status == .active {
      let projectTasks = LocalCache.tasks(in: context, filter: .project(project.id))
        .filter { $0.status == .open && !$0.isHeading && $0.fadedAt == nil }
      sources.append(ListSource(
        id: TasksWidgetListSummary.projectID(project.id), kind: .project, title: project.title,
        symbol: RegistryIcons.sfSymbol(for: "place.project"), tasks: projectTasks))
    }

    for area in structure.areas {
      let areaTasks = LocalCache.tasks(in: context, filter: .area(area.id))
        .filter { $0.status == .open && !$0.isHeading && $0.fadedAt == nil }
      sources.append(ListSource(
        id: TasksWidgetListSummary.areaID(area.id), kind: .area, title: area.title,
        symbol: RegistryIcons.sfSymbol(for: "place.area"), tasks: areaTasks))
    }

    let doneRows: [SeptenaTask] = (placed.showsCompleted && !redacted) ? doneToday(in: context, today: today) : []

    var lists: [TasksWidgetListSummary] = sources.map { source in
      makeSummary(
        source, key: source.id, tasks: source.tasks, today: today, redacted: redacted, places: places,
        doneRows: source.kind == .today ? doneRows : [])
    }
    // One extra list per placed `(list, tag)` pair.
    for pair in placed.listTags.sorted(by: { ($0.listID, $0.tagID) < ($1.listID, $1.tagID) }) {
      guard let source = sources.first(where: { $0.id == pair.listID }) else { continue }
      lists.append(makeSummary(
        source, key: TasksWidgetListSummary.key(listID: source.id, tagID: pair.tagID),
        tasks: source.tasks.filter { $0.tags.contains(pair.tagID) }, today: today, redacted: redacted,
        places: places,
        doneRows: source.kind == .today ? doneRows.filter { $0.tags.contains(pair.tagID) } : []))
    }

    let prefs = AppearancePreferences.shared
    let doing: TasksWidgetDoing? = DoStore.shared.current.flatMap { state in
      state.isStale ? nil : TasksWidgetDoing(
        sessionId: state.sessionID, taskId: state.taskID, title: state.title,
        startedAt: state.startedAt, plannedMinutes: state.plannedMinutes)
    }
    let tags = LocalCache.allTags(in: context).map { TasksWidgetTag(id: $0.id, title: $0.name, color: $0.color) }

    return TasksWidgetSnapshot(
      day: today,
      updatedAt: Date(),
      isRedacted: redacted,
      lists: lists,
      doneToday: LocalCache.doneTodayCount(in: context, today: today),
      source: .app,
      accentId: prefs.isColorful ? nil : prefs.accentColorID,
      textSizeStep: currentTextSizeStep(),
      doing: redacted ? nil : doing,
      tags: redacted ? [] : tags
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

  private static func makeSummary(
    _ source: ListSource,
    key: String,
    tasks: [SeptenaTask],
    today: String,
    redacted: Bool,
    places: Places,
    doneRows: [SeptenaTask]
  ) -> TasksWidgetListSummary {
    let items: [TasksWidgetTaskItem] = redacted
      ? []
      : tasks.prefix(RegistryWidgets.maxItemsPerList).map { makeItem($0, today: today, places: places, box: nil) }
    let doneItems: [TasksWidgetTaskItem] = redacted
      ? []
      : doneRows.map { makeItem($0, today: today, places: places, box: .done) }
    return TasksWidgetListSummary(
      id: source.id,
      kind: source.kind,
      title: source.title,
      symbol: source.symbol,
      count: tasks.count,
      items: items,
      key: key,
      inboxCount: source.kind == .today ? tasks.filter(\.isInTriageBand).count : 0,
      doneItems: doneItems
    )
  }

  /// One row: the wire fields of spec §6.2. The view draws the marks from them
  /// by `TasksWidgetRowRules`, as the app draws its own rows.
  private static func makeItem(
    _ task: SeptenaTask,
    today: String,
    places: Places,
    box: TasksWidgetBox?
  ) -> TasksWidgetTaskItem {
    let project = task.project.flatMap { places.projectByID[$0] }
    let areaID = task.area ?? project?.area
    let area = areaID.flatMap { places.areaByID[$0] }
    let state = task.deadlineState(today: today)
    let placeTitle = project?.title ?? area?.title
    return TasksWidgetTaskItem(
      id: task.id,
      title: task.title,
      isOverdue: state == .dueToday || state == .overdue,
      isStarred: task.starred,
      subtitle: placeTitle,
      timeBadge: formatTimeBadge(startTime: task.startTime, durationMinutes: task.durationMinutes),
      box: box ?? (task.isProposalBox ? .proposal : .open),
      onToday: task.isOnToday || (box == .done && task.today),
      faded: task.isFaded,
      repeats: task.recurrence != nil,
      inInbox: box == .done ? false : task.isInTriageBand,
      placeKind: placeTitle == nil ? nil : (project != nil ? .project : .area),
      placeEmoji: placeTitle == nil ? nil : area?.emoji,
      tagIds: task.tags,
      deadline: task.deadline,
      startTime: task.startTime,
      scheduled: task.scheduled
    )
  }

  private static func formatTimeBadge(startTime: String?, durationMinutes: Int?) -> String? {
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

  private init() {}

  func start() {
    guard !started else { return }
    started = true
    let names: [Notification.Name] = [
      .septenaTasksChanged,
      .septenaStructureChanged,
      .septaskSettingsPulled,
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
        guard let intent = info.widgetConfigurationIntent(of: SeptaskWidgetConfigurationIntent.self) else { continue }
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
    let context = LocalStore.shared.container.mainContext
    let snapshot = TasksWidgetBuilder.build(in: context, placed: placed)
    TasksWidgetSnapshotStore.save(snapshot, reloadTimelines: true)
    refreshPlacedConfigurations()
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
