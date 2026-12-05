import Foundation
#if canImport(WidgetKit)
import WidgetKit
#endif

// Shared snapshot persistence (the write queue is `WidgetWriteQueue`) between the host app
// (Septask / SeptaskMac) and its WidgetKit extensions (docs/TASK_WIDGETS_SPEC.md).
//
// Uses `SeptenaAppGroup.defaults` (`group.com.septena.cloud` on iOS;
// `com.septena.shared` on macOS, avoiding the unsandboxed macOS App Data TCC
// prompt documented in `SeptenaAppGroup.swift`). Compiles into both the app
// targets and the lightweight widget extensions with zero SwiftData deps.

public enum TasksWidgetSnapshotStore {
  private static let snapshotKey = "septena.widget.tasksSnapshot.v1"
  /// Posted by the extension when a write reached the server. A running app
  /// answers with a sync, never with `TaskMutator` (docs/WIDGETS_V2_SPEC.md §4.4).
  public static let remoteWriteDarwinNotification = "com.septena.widget.remoteWrite"

  private static var defaults: UserDefaults { SeptenaAppGroup.defaults }

  private static var encoder: JSONEncoder {
    let e = JSONEncoder()
    e.dateEncodingStrategy = .iso8601
    return e
  }

  private static var decoder: JSONDecoder {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .iso8601
    return d
  }

  public static func load() -> TasksWidgetSnapshot? {
    guard let data = defaults.data(forKey: snapshotKey),
          let snapshot = try? decoder.decode(TasksWidgetSnapshot.self, from: data),
          snapshot.version == TasksWidgetSnapshot.currentVersion else {
      return nil
    }
    return snapshot
  }

  public static func save(_ snapshot: TasksWidgetSnapshot, reloadTimelines: Bool = true) {
    guard let data = try? encoder.encode(snapshot) else { return }
    // An unchanged snapshot needs no write and no timeline reload; WidgetKit
    // budgets reloads.
    guard defaults.data(forKey: snapshotKey) != data else { return }
    defaults.set(data, forKey: snapshotKey)
    if reloadTimelines {
      reloadWidgetTimelines()
    }
  }

  public static func invalidate() {
    defaults.removeObject(forKey: snapshotKey)
    // Queued writes belong to the account that left.
    WidgetWriteQueue.shared.clear()
    reloadWidgetTimelines()
  }

  /// Called by `CompleteTaskWidgetIntent` when running inside the lightweight
  /// widget extension process: removes the task from the cached snapshot so the
  /// widget updates in place at once. The write itself goes to the server or
  /// to `WidgetWriteQueue`; the intent decides, and posts the Darwin
  /// notification for its outcome.
  public static func markCompletedOptimistically(taskID: String) {
    if let current = load() {
      save(current.removingTask(id: taskID), reloadTimelines: true)
    } else {
      reloadWidgetTimelines()
    }
  }

  /// The tap on a done row: the row leaves the done section and opens in its
  /// list at once. The write goes the same way as a check-off.
  public static func markReopenedOptimistically(taskID: String) {
    if let current = load() {
      save(current.reopeningTask(id: taskID), reloadTimelines: true)
    } else {
      reloadWidgetTimelines()
    }
  }

  /// Stop for now from the Do widget: the Do leaves the cached snapshot at
  /// once. The write goes the same way as a check-off.
  public static func markDoStoppedOptimistically(sessionID: String) {
    if let current = load() {
      save(current.stoppingDo(sessionID: sessionID), reloadTimelines: true)
    } else {
      reloadWidgetTimelines()
    }
  }

  public static func reloadWidgetTimelines() {
    #if canImport(WidgetKit)
    WidgetCenter.shared.reloadTimelines(ofKind: TasksWidgetKind.tasks)
    WidgetCenter.shared.reloadTimelines(ofKind: TasksWidgetKind.todayProgress)
    #endif
  }

  /// A write is waiting in the queue: a running app drains it.
  public static func postPendingCompletionDarwinNotification() {
    postDarwin(TasksWidgetKind.pendingCompletionDarwinNotification)
  }

  /// A write reached the server: a running app syncs.
  public static func postRemoteWriteDarwinNotification() {
    postDarwin(remoteWriteDarwinNotification)
  }

  private static func postDarwin(_ name: String) {
    let center = CFNotificationCenterGetDarwinNotifyCenter()
    CFNotificationCenterPostNotification(center, CFNotificationName(name as CFString), nil, nil, true)
  }
}
