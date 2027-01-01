import SwiftUI

// One task row, drawn from `registry/surfaces.json` `taskRow` (ADR 0068): the
// box (open, proposal, done, Today sun), then the title, then the mono meta
// line with its registry icons. Two targets, like Reminders: the checkbox
// completes, the rest of the row opens the task. Each label carries
// `.contentShape` so its whole frame is tappable, gaps included (AGENTS.md
// "row dead zone").
//
// Not drawn, by design: the unread dot (the watch wire carries no
// conversation state) and the faded box (the watch has no Faded list). Both
// are `notApplicable` in scripts/row-anatomy.json.

struct TaskRowView: View {
  let task: WatchTask
  let today: String
  /// True on the Today list: the box shows no Today sun there (`taskRow.box.today`).
  var inTodayList = false
  let onComplete: () -> Void
  let onOpen: () -> Void

  @State private var checked = false
  /// The 350 ms wait for the check to draw. Leaving the app ends it early.
  @State private var completing: Task<Void, Never>?
  @Environment(\.scenePhase) private var scenePhase
  private var store: WatchStore { .shared }

  // The app's box metrics, `Septena/Shell/Tasks/TaskCheckbox.swift`. The watch
  // draws the same box at the same size: it is already small.
  private static let boxSize: CGFloat = 18
  private static let boxCorner: CGFloat = 4.5
  private static let boxStroke: CGFloat = 1.4
  private static let checkSize: CGFloat = 11

  var body: some View {
    HStack(alignment: .top, spacing: 8) {
      Button {
        guard !checked else { return }
        withAnimation(.snappy(duration: 0.2)) { checked = true }
        // Let the check draw before the row leaves.
        completing = Task { @MainActor in
          try? await Task.sleep(for: .milliseconds(350))
          guard !Task.isCancelled else { return }
          finishCompleting()
        }
      } label: {
        ZStack {
          // row-mark: taskRow.box.open, taskRow.box.proposal
          outline
            .frame(width: Self.boxSize, height: Self.boxSize)
            .opacity(checked ? 0 : 1)
          // row-mark: taskRow.box.done
          ZStack {
            RoundedRectangle(cornerRadius: Self.boxCorner, style: .continuous)
              .fill(store.accentColor)
              .frame(width: Self.boxSize, height: Self.boxSize)
            Image(systemName: RegistryIcons.sfSymbol(for: "selection.checked"))
              .font(.system(size: Self.checkSize, weight: .bold))
              .foregroundStyle(store.accentInkColor)
          }
          .scaleEffect(checked ? 1 : 0.55)
          .opacity(checked ? 1 : 0)
          sun
        }
        .frame(width: 28, height: 28)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(RegistryTaskChrome.a11yCompleteTaskFormat(title: task.title))

      Button(action: onOpen) {
        VStack(alignment: .leading, spacing: 2) {
          HStack(alignment: .firstTextBaseline, spacing: 3) {
            Text(task.title)
              .font(.body)
              .lineLimit(2)
              .strikethrough(checked)
              .foregroundStyle(checked ? .secondary : .primary)
              .frame(maxWidth: .infinity, alignment: .leading)
            // row-mark: taskRow.starred
            if task.isStarred {
              Image(systemName: RegistryIcons.sfSymbol(for: "action.star", on: true))
                .font(.caption2)
                .foregroundStyle(WatchTaskStyle.todayAccent)
                .fixedSize()
                .accessibilityLabel(RegistryDestinations.byId[.starred]?.title ?? "")
            }
          }
          TaskMetaLine(task: task, today: today, inTodayList: inTodayList)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 2)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .contain)
    .onChange(of: scenePhase) { _, phase in
      // The wrist dropped while the check drew: complete now and send, so
      // the tap is not lost when watchOS suspends the app.
      guard phase != .active, let pending = completing else { return }
      pending.cancel()
      finishCompleting()
      store.commitPending()
    }
  }

  private func finishCompleting() {
    completing = nil
    onComplete()
    checked = false
  }

  /// The open box: solid, or dashed for an agent proposal (`tokens.checkbox`).
  @ViewBuilder private var outline: some View {
    if task.isProposal {
      WatchProposalOutline(corner: Self.boxCorner, lineWidth: Self.boxStroke)
        .fill(Color.secondary)
    } else {
      RoundedRectangle(cornerRadius: Self.boxCorner, style: .continuous)
        .strokeBorder(Color.secondary, lineWidth: Self.boxStroke)
    }
  }

  /// row-mark: taskRow.box.today
  /// The Today sun inside an open, committed box on a list that is not Today.
  @ViewBuilder private var sun: some View {
    let mark = RegistryTaskRow.item(.taskRowBoxToday)
    if task.isOnToday, !inTodayList, !task.isProposal, !checked, let symbol = mark.sfSymbol {
      Image(systemName: symbol)
        .font(.system(size: Self.boxSize * 0.5, weight: .semibold))
        .foregroundStyle(WatchTaskStyle.todayAccent)
        .opacity(mark.opacity)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
  }
}

/// The proposal box outline: the rounded square as a stroked path with the
/// registry's dash pattern (`tokens.checkbox.proposalDash`, `proposalGap`),
/// drawn inside the rect, like the app's `ProposalBoxOutline`.
private struct WatchProposalOutline: Shape {
  let corner: CGFloat
  let lineWidth: CGFloat

  func path(in rect: CGRect) -> Path {
    let inset = rect.insetBy(dx: lineWidth / 2, dy: lineWidth / 2)
    let box = RoundedRectangle(cornerRadius: max(corner - lineWidth / 2, 0), style: .continuous).path(in: inset)
    return box.strokedPath(StrokeStyle(
      lineWidth: lineWidth,
      dash: [CGFloat(RegistryTokens.Checkbox.proposalDash), CGFloat(RegistryTokens.Checkbox.proposalGap)]))
  }
}

/// Registry colors on the wrist. The watch is always dark.
enum WatchTaskStyle {
  /// `todayAccent` (`tokens.json` `multicolorGlyphs["list.today"]`): the Today sun.
  static var todayAccent: Color {
    RegistryTokens.multicolorGlyphHex["list.today"].flatMap { Color(watchHex: $0) } ?? .secondary
  }
}

/// The meta line, items in the registry's trailing order (`taskRow.deadline`,
/// `scheduled`, `time`, `checklist`, `repeat`). Dates, times and counts are
/// mono and carry their registry icon. The list name is not a registry item,
/// so the row does not show it.
struct TaskMetaLine: View {
  let task: WatchTask
  let today: String
  var inTodayList = false

  var body: some View {
    let parts = items
    if !parts.isEmpty {
      HStack(spacing: 6) {
        ForEach(parts.indices, id: \.self) { i in
          parts[i]
        }
      }
      .font(.system(.caption2, design: .monospaced))
      .lineLimit(1)
    }
  }

  private var items: [AnyView] {
    var out: [AnyView] = []
    if let deadline = task.deadline {
      let late = task.due(today: today) != .none
      out.append(item(.taskRowDeadline, text: Self.deadlineLabel(deadline, today: today), alert: late))
    } else if !inTodayList, let scheduled = task.scheduled {
      out.append(item(.taskRowScheduled, text: Self.day(scheduled, today: today)))
    }
    if let time = task.startTime {
      out.append(item(.taskRowTime, text: time))
    }
    if let total = task.checklistCount, total > 0 {
      out.append(item(.taskRowChecklist, text: "\(task.checklistDoneCount ?? 0)/\(total)"))
    }
    if task.isRepeating, let symbol = RegistryTaskRow.item(.taskRowRepeat).sfSymbol {
      out.append(AnyView(Image(systemName: symbol).foregroundStyle(.secondary).accessibilityLabel(RegistryTaskChrome.a11yRepeats)))
    }
    return out
  }

  /// An icon and a mono text. `alert` turns both to the registry's `alertColor`.
  private func item(_ id: RegistryTaskRowItemID, text: String, alert: Bool = false) -> AnyView {
    let mark = RegistryTaskRow.item(id)
    let color: Color = alert ? OverdueRed.color : .secondary
    return AnyView(
      HStack(spacing: 2) {
        if let symbol = mark.sfSymbol { Image(systemName: symbol) }
        Text(text)
      }
      .foregroundStyle(color))
  }

  /// A deadline due today or past says Today or Overdue (the registry's
  /// words); a later one says its day.
  static func deadlineLabel(_ ymd: String, today: String) -> String {
    if ymd < today { return RegistrySurfaces.taskDateBoardOverdueLabel }
    return day(ymd, today: today)
  }

  /// Today by its registry title, else month and day.
  static func day(_ ymd: String, today: String) -> String {
    if ymd == today { return RegistryDestinations.byId[.today]?.title ?? ymd }
    return short(ymd)
  }

  static func short(_ ymd: String) -> String {
    guard let date = WatchDay.date(from: ymd) else { return ymd }
    return date.formatted(.dateTime.month(.abbreviated).day())
  }
}
