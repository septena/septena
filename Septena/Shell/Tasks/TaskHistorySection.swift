import SwiftData
import SwiftUI

// The History panel of the task page (edit mode): who changed this task and
// what, newest first, from the task backend's change log (`TaskHistory`,
// SeptenaCore). The History pill on the attribute rail opens it, like the
// Attachments panel (registry `taskAttributes` `history`). It mounts only
// when the pill opens, so opening a task never waits on the network, and
// each open reads the log again. The pill shows only where the backend owns
// tasks (`TaskHistory.isAvailable`).
//
// The task's Do sessions (docs/DO_SPEC.md §8) come first. They are local rows,
// so the page block shows them without an account too.
struct TaskHistoryPanel: View {
  let taskID: String
  /// The page block's heading, drawn only when there is something under it.
  var title: String? = nil

  @Environment(\.modelContext) private var modelContext
  @State private var rows: [TaskHistoryRow] = []
  @State private var sessions: [DoSession] = []
  @State private var loadedFor: String?
  @State private var failed = false

  var body: some View {
    // A VStack, not a Group: `.task` needs a child that always exists
    // (CLAUDE.md Group-modifier trap).
    VStack(alignment: .leading, spacing: 8) {
      if let title, TaskHistory.isAvailable || !sessions.isEmpty {
        Text(title)
          .font(.septenaLabel)
          .foregroundStyle(Theme.inkSecondary)
      }
      ForEach(sessions) { DoSessionRowView(session: $0) }
      if TaskHistory.isAvailable { content }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .task(id: taskID) {
      sessions = DoStore.shared.history(taskID: taskID)
      if TaskHistory.isAvailable { await load() }
    }
    .onChange(of: DoStore.shared.current) { _, _ in
      sessions = DoStore.shared.history(taskID: taskID)
    }
  }

  @ViewBuilder private var content: some View {
    if loadedFor != taskID {
      ProgressView().controlSize(.small)
    } else if failed {
      Text(RegistryTaskChrome.historyLoadFailed).font(.caption).foregroundStyle(.secondary)
    } else if rows.isEmpty, sessions.isEmpty {
      Text(RegistryTaskChrome.historyEmpty).font(.caption).foregroundStyle(.secondary)
    } else {
      ForEach(rows) { TaskHistoryRowView(row: $0) }
    }
  }

  private func load() async {
    guard loadedFor != taskID else { return }
    let id = taskID
    do {
      let page = try await TaskBackendClient.shared.history(taskID: id)
      let lists = StructureCache.snapshot(in: modelContext)
      rows = TaskHistory.rows(page.changes) { listID in
        lists.projects.first { $0.id == listID }?.title ?? lists.areas.first { $0.id == listID }?.title
      }
      failed = false
    } catch is CancellationError {
      return
    } catch TaskBackendError.limitReached(let limit) {
      PlanStatus.shared.noteLimitReached(limit)
      rows = []
      failed = true
    } catch {
      rows = []
      failed = true
    }
    loadedFor = id
  }
}

/// One Do of this task: how it ended and how long it was, where the user
/// stopped, and the day. A lapsed or open Do shows no length.
private struct DoSessionRowView: View {
  let session: DoSession

  private var exitLabel: String {
    session.exit.flatMap { RegistryDoing.exitLabels[$0.rawValue] } ?? RegistryDoing.openExitLabel
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(verbatim: [exitLabel, session.length.map(DoState.lengthText)]
        .compactMap { $0 }.joined(separator: " · "))
        .font(.caption)
      if let note = session.note, !note.isEmpty {
        Text(note).font(.caption).fixedSize(horizontal: false, vertical: true)
      }
      Text(TaskAttributeBar.dateLabel(session.startedAt))
        .font(.caption2)
        .foregroundStyle(.secondary)
    }
    .accessibilityElement(children: .combine)
  }
}

/// One compact history row: what changed, then who and when.
private struct TaskHistoryRowView: View {
  let row: TaskHistoryRow

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      ForEach(row.lines, id: \.self) { Text($0).font(.caption).lineLimit(2) }
      Text("\(row.who) · \(TaskHistory.relative(row.date, now: DayClock.appNow))")
        .font(.caption2)
        // Claude's changes carry a heavier label, not a second color.
        .fontWeight(row.byClaude ? .semibold : .regular)
        .foregroundStyle(.secondary)
    }
  }
}
