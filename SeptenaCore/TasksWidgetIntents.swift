import AppIntents
import Foundation

// Widget configuration and interactive task completion AppIntents
// (docs/TASK_WIDGETS_SPEC.md §2 & §5, #160).
//
// Compiled into both the host apps (Septask / SeptaskMac) and the WidgetKit
// extensions (`WIDGET_EXTENSION`). Progressive disclosure: the default
// configuration has `list == nil` -> Today; long-pressing "Edit Widget" lets
// the user choose Today, Upcoming, Inbox, Starred, or any Project / Area.

public struct SeptaskWidgetListEntity: AppEntity, Identifiable, Hashable, Sendable {
  public static var typeDisplayRepresentation: TypeDisplayRepresentation {
    TypeDisplayRepresentation(name: "Task List")
  }

  public static var defaultQuery = SeptaskWidgetListQuery()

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

  public static let todayDefault = SeptaskWidgetListEntity(
    id: TasksWidgetListSummary.todayID,
    title: "Today",
    symbol: "star.fill"
  )

  static let builtInDefaults: [SeptaskWidgetListEntity] = [
    todayDefault,
    SeptaskWidgetListEntity(id: TasksWidgetListSummary.upcomingID, title: "Upcoming", symbol: "calendar"),
    SeptaskWidgetListEntity(id: TasksWidgetListSummary.inboxID, title: "Inbox", symbol: "tray.fill"),
    SeptaskWidgetListEntity(id: TasksWidgetListSummary.starredID, title: "Starred", symbol: "star"),
  ]
}

public struct SeptaskWidgetListQuery: EntityQuery {
  public init() {}

  public func entities(for identifiers: [String]) async throws -> [SeptaskWidgetListEntity] {
    let all = allOptions()
    return identifiers.compactMap { id in all.first(where: { $0.id == id }) }
  }

  public func suggestedEntities() async throws -> [SeptaskWidgetListEntity] {
    allOptions()
  }

  public func defaultResult() async -> SeptaskWidgetListEntity? {
    .todayDefault
  }

  private func allOptions() -> [SeptaskWidgetListEntity] {
    guard let snapshot = TasksWidgetSnapshotStore.load(), !snapshot.lists.isEmpty else {
      return SeptaskWidgetListEntity.builtInDefaults
    }
    return snapshot.lists.map {
      SeptaskWidgetListEntity(id: $0.id, title: $0.title, symbol: $0.symbol)
    }
  }
}

public struct SeptaskWidgetConfigurationIntent: WidgetConfigurationIntent {
  public static var title: LocalizedStringResource = "Septena Tasks"
  public static var description = IntentDescription("Choose which list to show in the widget. Defaults to Today.")

  @Parameter(title: "List")
  public var list: SeptaskWidgetListEntity?

  public init() {}

  public init(list: SeptaskWidgetListEntity?) {
    self.list = list
  }

  public var resolvedListID: String {
    list?.id ?? TasksWidgetListSummary.todayID
  }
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
    await WidgetCheckOff.run(taskID: trimmed)
    #else
    await SeptenaServices.shared.start()
    SeptenaServices.shared.taskMutator.complete(id: trimmed)
    TasksWidgetSnapshotPublisher.shared.publishNow()
    #endif
    return .result()
  }
}

#if WIDGET_EXTENSION
/// The extension's check-off (docs/WIDGETS_V2_SPEC.md §4.2). One write, one
/// path: a write that reached the server is never queued, and a queued write is
/// sent by whoever takes it from the queue, never by both the verb and
/// `TaskMutator`.
enum WidgetCheckOff {
  static func run(taskID: String) async {
    let queue = WidgetWriteQueue.shared
    let client = WidgetSession.makeClient()

    // The queue first: the extension takes what an earlier tap left.
    var reached = false
    var offline = client == nil
    var sentIDs = Set<String>()
    if let client {
      let taken = queue.take()
      var failed: [WidgetWrite] = []
      for write in taken {
        if offline { failed.append(write); continue }
        do {
          try await send(write, with: client)
          reached = true
          if write.op == .complete { sentIDs.insert(write.taskID) }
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
    TasksWidgetSnapshotStore.markCompletedOptimistically(taskID: taskID)

    // An earlier tap on this task was just sent: do not send it again.
    guard !sentIDs.contains(taskID) else {
      finish(reached: reached, queued: false)
      return
    }
    let write = WidgetWrite(op: .complete, taskID: taskID)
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
