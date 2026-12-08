import AppIntents
import Foundation

// Widget configuration and interactive task completion AppIntents
// (docs/TASK_WIDGETS_SPEC.md §2 & §5, #160).
//
// Compiled into both the host apps (Septena / SeptenaMac) and the WidgetKit
// extensions (`WIDGET_EXTENSION`). Progressive disclosure: the default
// configuration has `list == nil` -> Today; long-pressing "Edit Widget" lets
// the user choose Today, Upcoming, Anytime, Starred, or any Project / Area.

public struct SeptenaWidgetListEntity: AppEntity, Identifiable, Hashable, Sendable {
  public static var typeDisplayRepresentation: TypeDisplayRepresentation {
    TypeDisplayRepresentation(name: "Task List")
  }

  public static var defaultQuery = SeptenaWidgetListQuery()

  public let id: String
  public let title: String
  public let symbol: String

  public var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(
      title: "\(title)",
      image: .init(systemName: symbol)
    )
  }

  public init(id: String, title: String, symbol: String) {
    self.id = id
    self.title = title
    self.symbol = symbol
  }

  /// A smart list choice from the registry: its title (`destinations.json`)
  /// and symbol, never a literal.
  static func smart(_ destination: RegistryDestinationID) -> SeptenaWidgetListEntity {
    SeptenaWidgetListEntity(
      id: "smart:\(destination.rawValue)",
      title: TasksWidgetListSummary.registryTitle(destination),
      symbol: TasksWidgetListSummary.registrySymbol(destination)
    )
  }

  public static var todayDefault: SeptenaWidgetListEntity {
    smart(RegistryDestinationID(rawValue: RegistryWidgets.defaultListDestination) ?? .today)
  }

  /// The choices before the app has published a snapshot: the registry's
  /// smart lists (`widgets.json` `lists.destinations`). Never Inbox: it is a
  /// band on Today (docs/WIDGETS_V2_SPEC.md §7.2).
  static var builtInDefaults: [SeptenaWidgetListEntity] {
    RegistryWidgets.listDestinations.compactMap { RegistryDestinationID(rawValue: $0).map(smart) }
  }
}

public struct SeptenaWidgetListQuery: EntityQuery {
  public init() {}

  public func entities(for identifiers: [String]) async throws -> [SeptenaWidgetListEntity] {
    let all = allOptions()
    return identifiers.compactMap { id in all.first(where: { $0.id == id }) }
  }

  public func suggestedEntities() async throws -> [SeptenaWidgetListEntity] {
    allOptions()
  }

  public func defaultResult() async -> SeptenaWidgetListEntity? {
    .todayDefault
  }

  /// Only the lists `RegistryWidgets` offers: the smart lists of
  /// `lists.destinations`, every project, every area. A list the snapshot
  /// carries for a tag is the same choice as its base list.
  private func allOptions() -> [SeptenaWidgetListEntity] {
    guard let snapshot = TasksWidgetSnapshotStore.load(), !snapshot.lists.isEmpty else {
      return SeptenaWidgetListEntity.builtInDefaults
    }
    var seen = Set<String>()
    let offered = snapshot.lists.filter { list in
      guard seen.insert(list.id).inserted else { return false }
      switch list.kind {
      case .today, .upcoming, .anytime, .starred:
        return RegistryWidgets.listDestinations.contains(String(list.id.dropFirst("smart:".count)))
      case .project: return RegistryWidgets.listPlaces.contains("project")
      case .area: return RegistryWidgets.listPlaces.contains("area")
      }
    }
    guard !offered.isEmpty else { return SeptenaWidgetListEntity.builtInDefaults }
    return offered.map { SeptenaWidgetListEntity(id: $0.id, title: $0.title, symbol: $0.symbol) }
  }
}

/// A tag a widget can filter by (`snapshot.tags`, spec §7.1).
public struct SeptenaWidgetTagEntity: AppEntity, Identifiable, Hashable, Sendable {
  public static var typeDisplayRepresentation: TypeDisplayRepresentation {
    TypeDisplayRepresentation(name: "Tag")
  }

  public static var defaultQuery = SeptenaWidgetTagQuery()

  public let id: String
  public let title: String

  public var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(title)")
  }

  public init(id: String, title: String) {
    self.id = id
    self.title = title
  }
}

public struct SeptenaWidgetTagQuery: EntityQuery {
  public init() {}

  public func entities(for identifiers: [String]) async throws -> [SeptenaWidgetTagEntity] {
    let all = allTags()
    return identifiers.compactMap { id in all.first(where: { $0.id == id }) }
  }

  public func suggestedEntities() async throws -> [SeptenaWidgetTagEntity] {
    allTags()
  }

  private func allTags() -> [SeptenaWidgetTagEntity] {
    (TasksWidgetSnapshotStore.load()?.tags ?? []).map { SeptenaWidgetTagEntity(id: $0.id, title: $0.title) }
  }
}

/// The density choices are the ids of `registry/widgets.json` `density`.
public enum SeptenaWidgetDensity: String, AppEnum, Sendable {
  case compact
  case roomy

  public static var typeDisplayRepresentation: TypeDisplayRepresentation {
    TypeDisplayRepresentation(name: "Density")
  }

  // AppIntents reads these at build time, so they are literals. They equal
  // the `density.values` titles of `registry/widgets.json`.
  public static var caseDisplayRepresentations: [SeptenaWidgetDensity: DisplayRepresentation] {
    [
      .compact: DisplayRepresentation(title: "Compact"),
      .roomy: DisplayRepresentation(title: "Roomy"),
    ]
  }

  var registryID: RegistryWidgetDensityID { RegistryWidgetDensityID(rawValue: rawValue) ?? .roomy }
}

public struct SeptenaWidgetConfigurationIntent: WidgetConfigurationIntent {
  public static var title: LocalizedStringResource = "Septena Tasks"
  public static var description = IntentDescription("Choose which list to show in the widget. Defaults to Today.")

  // The five options of `registry/widgets.json` `options`. AppIntents reads
  // parameter titles at build time, so they are literals that equal the
  // registry titles (`RegistryWidgets.option(_:).title`).
  @Parameter(title: "List")
  public var list: SeptenaWidgetListEntity?

  @Parameter(title: "Tag")
  public var tag: SeptenaWidgetTagEntity?

  @Parameter(title: "Density", default: .roomy)
  public var density: SeptenaWidgetDensity

  @Parameter(title: "Show completed today", default: false)
  public var showCompleted: Bool

  @Parameter(title: "Hide area and project", default: true)
  public var hideSubtitle: Bool

  public init() {}

  public init(
    list: SeptenaWidgetListEntity?,
    tag: SeptenaWidgetTagEntity? = nil,
    density: SeptenaWidgetDensity = .roomy,
    showCompleted: Bool = false,
    hideSubtitle: Bool = true
  ) {
    self.list = list
    self.tag = tag
    self.density = density
    self.showCompleted = showCompleted
    self.hideSubtitle = hideSubtitle
  }

  public var resolvedListID: String {
    list?.id ?? TasksWidgetListSummary.todayID
  }

  public var resolvedTagID: String? { tag?.id }
}

public struct CompleteTaskWidgetIntent: AppIntent {
  public static var title: LocalizedStringResource = "Complete Task"
  public static var description = IntentDescription("Marks a task done from a Septena widget.")
  public static var openAppWhenRun: Bool = false
  public static var isDiscoverable: Bool = false

  @Parameter(title: "Task ID")
  public var taskID: String

  public init() {
    self.taskID = ""
  }

  public init(taskID: String) {
    self.taskID = taskID
  }

  @MainActor
  public func perform() async throws -> some IntentResult {
    let trimmed = taskID.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return .result() }
    #if WIDGET_EXTENSION
    await WidgetCheckOff.run(.complete, taskID: trimmed)
    #else
    await SeptenaServices.shared.start()
    SeptenaServices.shared.taskMutator.complete(id: trimmed)
    TasksWidgetSnapshotPublisher.shared.publishNow()
    #endif
    return .result()
  }
}

/// The tap on a done row (`showCompleted`): the task opens again. Same
/// write-through shape as `CompleteTaskWidgetIntent`, with the `reopen` verb.
public struct ReopenTaskWidgetIntent: AppIntent {
  public static var title: LocalizedStringResource = "Reopen Task"
  public static var description = IntentDescription("Opens a task again from a Septena widget.")
  public static var openAppWhenRun: Bool = false
  public static var isDiscoverable: Bool = false

  @Parameter(title: "Task ID")
  public var taskID: String

  public init() {
    self.taskID = ""
  }

  public init(taskID: String) {
    self.taskID = taskID
  }

  @MainActor
  public func perform() async throws -> some IntentResult {
    let trimmed = taskID.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return .result() }
    #if WIDGET_EXTENSION
    await WidgetCheckOff.run(.reopen, taskID: trimmed)
    #else
    await SeptenaServices.shared.start()
    SeptenaServices.shared.taskMutator.uncomplete(id: trimmed)
    TasksWidgetSnapshotPublisher.shared.publishNow()
    #endif
    return .result()
  }
}

#if WIDGET_EXTENSION
/// The extension's check-off and reopen (docs/WIDGETS_V2_SPEC.md §4.2). One
/// write, one path: a write that reached the server is never queued, and a
/// queued write is sent by whoever takes it from the queue, never by both the
/// verb and `TaskMutator`.
enum WidgetCheckOff {
  static func run(_ op: WidgetWrite.Op, taskID: String) async {
    let queue = WidgetWriteQueue.shared
    let client = WidgetSession.makeClient()

    // The queue first: the extension takes what an earlier tap left.
    var reached = false
    var offline = client == nil
    var sent = Set<String>()
    if let client {
      let taken = queue.take()
      var failed: [WidgetWrite] = []
      for write in taken {
        if offline { failed.append(write); continue }
        do {
          try await send(write, with: client)
          reached = true
          sent.insert("\(write.op.rawValue)|\(write.taskID)")
        } catch let error as WidgetBackendError where !error.isRetryable {
          // Refused for good, or the task is gone: nothing to retry.
        } catch {
          failed.append(write)
          offline = true
        }
      }
      queue.restore(failed)
    }

    // The snapshot answers the tap at once.
    switch op {
    case .reopen: TasksWidgetSnapshotStore.markReopenedOptimistically(taskID: taskID)
    case .stopDo: TasksWidgetSnapshotStore.markDoStoppedOptimistically(sessionID: taskID)
    default: TasksWidgetSnapshotStore.markCompletedOptimistically(taskID: taskID)
    }

    // An earlier tap on this task was just sent: do not send it again.
    guard !sent.contains("\(op.rawValue)|\(taskID)") else {
      finish(reached: reached, queued: false)
      return
    }
    let write = WidgetWrite(op: op, taskID: taskID)
    if let client, !offline {
      do {
        try await send(write, with: client)
        finish(reached: true, queued: false)
        return
      } catch let error as WidgetBackendError where !error.isRetryable {
        finish(reached: reached, queued: false)
        return
      } catch {}
    }
    queue.append(write)
    finish(reached: reached, queued: true)
  }

  private static func send(_ write: WidgetWrite, with client: WidgetBackendClient) async throws {
    switch write.op {
    case .complete: try await client.complete(taskID: write.taskID, key: write.key)
    case .reopen: try await client.reopen(taskID: write.taskID, key: write.key)
    case .stopDo: try await client.stopDo(sessionID: write.taskID, key: write.key)
    }
  }

  private static func finish(reached: Bool, queued: Bool) {
    if reached { TasksWidgetSnapshotStore.postRemoteWriteDarwinNotification() }
    if queued { TasksWidgetSnapshotStore.postPendingCompletionDarwinNotification() }
  }
}
#endif
