import Foundation

/// The order of the local wipe that removes an account's task data from this
/// device: on a sign-in that replaces another account, and after account
/// deletion (#825).
///
/// The rules:
/// 1. The rows are deleted in one context save. A failed save rolls back
///    (`StoreHealth.save`), so every row is still there, and nothing else
///    happens: no file is removed, the outbox stays, the caches stay.
/// 2. Attachment files are removed only after that save committed. Before it,
///    a rolled-back save would leave rows that point at deleted files.
/// 3. The outbox and the shadows go next. When that save fails, the queued
///    edits stay, and they still belong to the account that made them.
/// 4. Account-scoped state (cursors, caches, snapshots) is cleared whenever
///    the rows went, also when the outbox stayed: the rows are gone, so the
///    next sign-in must pull from rev 0.
///
/// Only `.wiped` lets a sign-in adopt the new account. The steps are closures
/// so the order can be tested without SwiftData (`AccountWipePlanTests`).
struct AccountWipePlan {
  /// Stages the delete of every local task-data row in the context and
  /// returns the attachment files those rows own. Writes nothing to disk.
  var stageRowDeletes: () -> [URL]
  /// Saves the staged deletes. False: the save rolled back and every row is
  /// still there.
  var saveRows: () -> Bool
  /// Removes one attachment file.
  var removeFile: (URL) -> Void
  /// Deletes the outbox and the shadows. False: the save failed and they are
  /// still there.
  var clearOutbox: () -> Bool
  /// Clears the account-scoped cursors, caches and snapshots.
  var clearAccountState: () -> Void

  enum Outcome: Equatable {
    /// Rows, files, outbox and account state are gone.
    case wiped
    /// The row save rolled back. Nothing on this device changed.
    case rowsKept
    /// The rows and files are gone, the outbox and shadows are not.
    case outboxKept
  }

  func run() -> Outcome {
    let files = stageRowDeletes()
    guard saveRows() else { return .rowsKept }
    files.forEach(removeFile)
    let outboxCleared = clearOutbox()
    clearAccountState()
    return outboxCleared ? .wiped : .outboxKept
  }
}
