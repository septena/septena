#if os(macOS)
import AppKit
import SwiftUI

// The inspector's History panel: the task's Do sessions (docs/DO_SPEC.md §8,
// from this device's rows), then who changed the task and what, newest first,
// from the task backend's change log (`TaskHistory`, SeptenaCore).
// The inspector's History button opens it (registry `taskAttributes`
// `history`, the same attribute as the SwiftUI History pill). Closed by
// default. The log loads only while the panel is open, and again for each
// task shown while it stays open, so selecting rows never waits on the
// network.
@MainActor
final class KitHistoryView: NSStackView {
  /// Names an area or project id for "Moved to …"; nil when unknown.
  var listTitle: (String) -> String? = { _ in nil }

  private let sessions = NSStackView()
  private let rows = NSStackView()
  private let status = NSTextField(wrappingLabelWithString: "")
  private var taskID: String?
  private var expanded = false
  private var loaded: String?
  private var loadTask: Task<Void, Never>?

  init() {
    super.init(frame: .zero)
    orientation = .vertical
    alignment = .leading
    spacing = 8

    for stack in [sessions, rows] {
      stack.orientation = .vertical
      stack.alignment = .leading
      stack.spacing = 10
    }
    status.font = SeptenaKitTheme.meta
    status.textColor = SeptenaKitTheme.inkSecondary

    addArrangedSubview(sessions)
    addArrangedSubview(status)
    addArrangedSubview(rows)
    // Full width, so the wrapping labels wrap at the pane edge.
    sessions.widthAnchor.constraint(equalTo: widthAnchor).isActive = true
    rows.widthAnchor.constraint(equalTo: widthAnchor).isActive = true
    status.widthAnchor.constraint(equalTo: widthAnchor).isActive = true
    isHidden = true
    render(nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  /// Points the panel at a task. Returns false where there is nothing to
  /// read, and the History button hides: the backend does not own tasks (no
  /// change log) and the task has no Do session.
  @discardableResult
  func configure(taskID: String) -> Bool {
    let doSessions = DoStore.shared.history(taskID: taskID)
    guard TaskHistory.isAvailable || !doSessions.isEmpty else {
      isHidden = true
      return false
    }
    isHidden = !expanded
    if expanded { renderSessions(doSessions) }
    if taskID != self.taskID {
      self.taskID = taskID
      loaded = nil
      loadTask?.cancel()
      render(nil)
    }
    if expanded { loadIfNeeded() }
    return true
  }

  /// Opens or closes the panel. Each open reads the log again: it may have
  /// grown since.
  func setExpanded(_ open: Bool) {
    expanded = open
    isHidden = !open
    loaded = nil
    loadTask?.cancel()
    render(nil)
    if open, let taskID { renderSessions(DoStore.shared.history(taskID: taskID)) }
    if open { loadIfNeeded() }
  }

  private func loadIfNeeded() {
    guard TaskHistory.isAvailable, let id = taskID, loaded != id else {
      if !TaskHistory.isAvailable { status.isHidden = true }
      return
    }
    loaded = id
    status.stringValue = String(localized: "Loading…", comment: "SeptenaKit: history loading")
    status.isHidden = false
    loadTask = Task { [weak self] in
      let result: Result<BackendChangesResponse, Error>
      do { result = .success(try await TaskBackendClient.shared.history(taskID: id)) } catch { result = .failure(error) }
      guard let self, !Task.isCancelled, self.taskID == id, self.expanded else { return }
      switch result {
      case .success(let page):
        self.render(TaskHistory.rows(page.changes, listTitle: self.listTitle))
      case .failure(let error):
        if case TaskBackendError.limitReached(let limit) = error {
          PlanStatus.shared.noteLimitReached(limit)
        }
        self.render([])
        self.status.stringValue = String(localized: "Couldn’t load history.", comment: "SeptenaKit: history error")
        self.status.isHidden = false
      }
    }
  }

  /// nil clears the rows (collapsed, or a load in flight).
  private func render(_ items: [TaskHistoryRow]?) {
    rows.arrangedSubviews.forEach { $0.removeFromSuperview() }
    status.isHidden = !expanded || items == nil
    rows.isHidden = !expanded
    guard let items else { return }
    if items.isEmpty {
      status.stringValue = String(localized: "No changes yet.", comment: "SeptenaKit: history empty")
      return
    }
    status.isHidden = true
    let now = DayClock.appNow
    for item in items {
      let row = Self.rowView(item, now: now)
      rows.addArrangedSubview(row)
      row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true
    }
  }

  /// One row per Do session: how it ended, the note, and "day · length". A
  /// lapsed session has no length.
  private func renderSessions(_ items: [DoSession]) {
    sessions.arrangedSubviews.forEach { $0.removeFromSuperview() }
    sessions.isHidden = items.isEmpty
    for item in items {
      let exit = item.exit.map { RegistryDoing.exitLabels[$0.rawValue] ?? $0.rawValue }
        ?? RegistryDoing.openExitLabel
      let day = item.startedAt.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
      let byline = [day, item.length.map(DoState.lengthText)].compactMap { $0 }.joined(separator: " · ")
      let row = Self.rowView(lines: [exit, item.note].compactMap { $0 }, byline: byline, strong: false)
      sessions.addArrangedSubview(row)
      row.widthAnchor.constraint(equalTo: sessions.widthAnchor).isActive = true
    }
  }

  private static func rowView(_ item: TaskHistoryRow, now: Date) -> NSView {
    // Claude's changes carry a heavier label, not a second color.
    rowView(lines: item.lines, byline: "\(item.who) · \(TaskHistory.relative(item.date, now: now))",
            strong: item.byClaude)
  }

  private static func rowView(lines: [String], byline text: String, strong: Bool) -> NSView {
    let stack = NSStackView()
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 2
    for line in lines {
      let label = NSTextField(wrappingLabelWithString: line)
      label.font = SeptenaKitTheme.meta
      label.textColor = SeptenaKitTheme.inkPrimary
      label.maximumNumberOfLines = 2
      label.cell?.truncatesLastVisibleLine = true
      stack.addArrangedSubview(label)
      label.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
    }
    let byline = NSTextField(labelWithString: text)
    byline.font = strong ? SeptenaKitTheme.metaStrong : SeptenaKitTheme.meta
    byline.textColor = SeptenaKitTheme.inkSecondary
    stack.addArrangedSubview(byline)
    return stack
  }
}
#endif
