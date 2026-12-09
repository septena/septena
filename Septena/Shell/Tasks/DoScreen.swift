import SwiftData
import SwiftUI

// The Do screen (docs/DO_SPEC.md §4, the new design of #604): one task and
// nothing else. The window root shows it in place of the lists while
// `DoStore.isFullHere`. Top to bottom: where the user stopped (or how many
// times they were on it), the title, the first step, the time in a thin ring
// with the lengths, a capture field to the Inbox, and the exits. The reads
// and writes of each part are `DoFlow`'s, shared with the Mac screen.

struct DoScreen: View {
  let doing: DoState

  @Environment(NavigationState.self) private var nav
  @Environment(SectionTheme.self) private var theme
  @Environment(TaskMutator.self) private var mutator
  @Environment(LogCommitCenter.self) private var logCommit
  @Environment(\.modelContext) private var modelContext

  @State private var task: SeptenaTask?
  /// Where the user stopped the last time. Read once: it does not change
  /// during this Do.
  @State private var lastNote: String?
  /// Which Do of this task this is. Read once, like the note.
  @State private var count = 0
  @State private var step: ChecklistItem?
  @State private var hasChecklist = false
  @State private var stepDraft = ""
  @State private var captureDraft = ""
  /// The length chips show until one is picked; a tap on the time shows them
  /// again.
  @State private var lengthsOpen = false

  /// A readable column on iPad.
  private static let columnWidth: CGFloat = 560
  private static let ringSize: CGFloat = 192

  private var accent: Color { theme.color(for: "tasks") }

  var body: some View {
    NavigationStack {
      GeometryReader { proxy in
        ScrollView {
          VStack(alignment: .leading, spacing: 24) {
            lead
            // surface-part: doing.title
            Text(doing.title)
              .font(.septenaScreenTitle)
              .foregroundStyle(Theme.inkPrimary)
              .fixedSize(horizontal: false, vertical: true)
              .accessibilityAddTraits(.isHeader)
            firstStep
            time
            Spacer(minLength: 0)
            controls
          }
          .padding(.horizontal, 20)
          .padding(.vertical, 16)
          .frame(maxWidth: Self.columnWidth, alignment: .leading)
          .frame(maxWidth: .infinity, minHeight: proxy.size.height, alignment: .top)
        }
        .scrollDismissesKeyboard(.interactively)
      }
      .background(Theme.paperBackground.ignoresSafeArea())
      .septenaInlineTitle()
      .toolbar {
        // surface-part: doing.showList
        ToolbarItem(placement: .cancellationAction) {
          Button { DoStore.shared.showList() } label: {
            DoActionLabel(.doShowList).labelStyle(.titleAndIcon)
          }
          .keyboardShortcut(.cancelAction) // Esc
        }
        ToolbarItem(placement: .primaryAction) {
          Button { nav.presentAddInfo() } label: { DoActionLabel(.appQuickAdd) }
        }
      }
    }
    .onAppear(perform: start)
    .onReceive(NotificationCenter.default.publisher(for: .septenaTasksChanged)) { _ in reload() }
    .onReceive(NotificationCenter.default.publisher(for: DoStore.plannedEndReached)) { _ in
      Haptics.success()
    }
    // A length picked on another device closes the chips here too.
    .onChange(of: doing.plannedMinutes) { _, minutes in
      if minutes != nil { a11yAnimate(.easeOut(duration: 0.2)) { lengthsOpen = false } }
    }
    .modifier(DoScreenRoutes())
  }

  // MARK: Parts

  /// "Where you stopped" when a Do of this task has a note; without one, from
  /// the second Do, how many times the user was on it.
  // surface-part: doing.lastTime
  @ViewBuilder
  private var lead: some View {
    if let lastNote {
      VStack(alignment: .leading, spacing: 4) {
        Text(RegistryDoing.lastTimeTitle)
          .font(.septenaLabel)
          .foregroundStyle(Theme.inkSecondary)
        Text(lastNote)
          .font(.septenaTaskTitle)
          .foregroundStyle(Theme.inkPrimary)
          .fixedSize(horizontal: false, vertical: true)
      }
      .accessibilityElement(children: .combine)
    } else if count >= 2 {
      Text(RegistryDoing.timesOnThis(count: count))
        .font(.septenaLabel)
        .foregroundStyle(Theme.inkSecondary)
    }
  }

  /// The first open step, large; a tap checks it. With no checklist, one line
  /// to type a first step. A checklist with every step checked shows nothing.
  // surface-part: doing.firstStep
  @ViewBuilder
  private var firstStep: some View {
    if let step {
      Button {
        DoFlow.checkStep(step, mutator: mutator)
        reload()
      } label: {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
          Image(systemName: "circle")
            .foregroundStyle(Theme.iconMuted)
            .accessibilityHidden(true)
          Text(step.title)
            .foregroundStyle(Theme.inkPrimary)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
        }
        .font(.septenaSectionTitle)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityAddTraits(.isToggle)
    } else if !hasChecklist {
      TextField(RegistryDoing.firstStepTitle, text: $stepDraft)
        .font(.septenaSectionTitle)
        .textFieldStyle(.plain)
        .submitLabel(.done)
        .onSubmit(addStep)
    }
  }

  /// The time in the center, in a thin accent ring that is never red. A tap
  /// shows the lengths.
  private var time: some View {
    VStack(spacing: 16) {
      // surface-part: doing.time
      DoTimeRing(doing: doing, accent: accent, size: Self.ringSize) {
        Haptics.selection()
        a11yAnimate(.easeOut(duration: 0.2)) { lengthsOpen.toggle() }
      }
      if lengthsOpen {
        // surface-part: doing.lengths
        DoLengthChips(doing: doing, ownMinutes: task?.durationMinutes, accent: accent) {
          a11yAnimate(.easeOut(duration: 0.2)) { lengthsOpen = false }
        }
        .transition(.opacity.combined(with: .move(edge: .top)))
      }
    }
    .frame(maxWidth: .infinity)
  }

  /// The capture field, then Done full width, then Stop for Now and Later.
  private var controls: some View {
    VStack(spacing: 12) {
      // surface-part: doing.capture
      TextField(RegistryDoing.capturePlaceholder, text: $captureDraft)
        .font(.septenaTaskTitle)
        .textFieldStyle(.plain)
        .submitLabel(.send)
        .onSubmit(capture)
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Theme.cardSurface, in: RoundedRectangle(cornerRadius: Theme.cornerRadius, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Theme.cornerRadius, style: .continuous)
          .strokeBorder(Theme.border, lineWidth: 1))
      // surface-part: doing.done
      Button(action: done) {
        Text(RegistryActions.title(.doDone))
          .font(.septenaButton)
          .frame(maxWidth: .infinity)
          .padding(.vertical, 6)
      }
      .buttonStyle(.borderedProminent)
      .controlSize(.large)
      // Side by side while the words fit, else one under the other.
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 12) { smallExits }
        VStack(spacing: 12) { smallExits }
      }
    }
  }

  @ViewBuilder
  private var smallExits: some View {
    // surface-part: doing.stop
    Button { DoFlow.stop(doing, nav: nav) } label: { smallExitLabel(.doStop) }
      .buttonStyle(.bordered)
    // surface-part: doing.later
    Button { DoFlow.openLater(doing, nav: nav) } label: { smallExitLabel(.doLater) }
      .buttonStyle(.bordered)
  }

  private func smallExitLabel(_ id: RegistryActionID) -> some View {
    Text(RegistryActions.title(id))
      .lineLimit(1)
      // Keeps its width, so `ViewThatFits` stacks the exits and never cuts one.
      .fixedSize()
      .frame(maxWidth: .infinity)
  }

  // MARK: Actions

  /// Done, then one line and the next task on Today (`DoSheet.afterDone`).
  /// The "N need you" line follows when that sheet closes.
  private func done() {
    let next = DoFlow.nextOnToday(after: doing.taskID, context: modelContext)
    nav.doExitSince = doing.startedAt
    DoFlow.complete(doing, mutator: mutator, accent: accent,
                    logCommit: logCommit, context: modelContext)
    nav.doSheet = .afterDone(nextTaskID: next)
  }

  private func addStep() {
    DoFlow.addStep(taskID: doing.taskID, title: stepDraft, mutator: mutator)
    stepDraft = ""
    reload()
  }

  private func capture() {
    DoFlow.capture(captureDraft, mutator: mutator)
    captureDraft = ""
  }

  // MARK: Load

  private func start() {
    // The list's own page and selection state left with the list.
    nav.isTaskEditorOpen = false
    nav.isTaskMultiSelectActive = false
    lastNote = DoStore.shared.lastNote(taskID: doing.taskID)
    count = DoFlow.doCount(taskID: doing.taskID)
    lengthsOpen = doing.plannedMinutes == nil
    reload()
  }

  private func reload() {
    if let fresh = LocalCache.liveTasks(ids: [doing.taskID], in: modelContext).first, fresh != task {
      task = fresh
    }
    let first = DoFlow.firstStep(taskID: doing.taskID, context: modelContext)
    if first.step != step { step = first.step }
    if first.hasChecklist != hasChecklist { hasChecklist = first.hasChecklist }
  }
}

/// The time of the Do in a thin ring of the accent color. Whole minutes; the
/// ring empties over a planned length or fills once an hour. Past the planned
/// end it counts on, in the same color (docs/DO_SPEC.md §4).
private struct DoTimeRing: View {
  let doing: DoState
  let accent: Color
  let size: CGFloat
  let action: () -> Void

  private static let lineWidth: CGFloat = 2

  var body: some View {
    TimelineView(.periodic(from: doing.startedAt, by: 10)) { timeline in
      let fill = doing.ringFill(at: timeline.date)
      Button(action: action) {
        ZStack {
          // The house ring, large and thin.
          ProjectProgressIcon(progress: fill, tint: accent,
                              diameter: size - Self.lineWidth, lineWidth: Self.lineWidth)
            .a11yAnimation(.linear(duration: 0.9), value: fill)
          Text(verbatim: doing.timeText(at: timeline.date))
            .font(.septenaHeroMetric(.largeTitle))
            .foregroundStyle(Theme.inkPrimary)
        }
        .frame(width: size, height: size)
        .contentShape(Circle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(Text(verbatim: doing.timeText(at: timeline.date)))
      .accessibilityHint(Text(RegistryDoing.lengthTitle))
    }
  }
}

/// The lengths as chips: the registry's, and the task's own duration. Once a
/// length is set, No Length joins them.
private struct DoLengthChips: View {
  let doing: DoState
  let ownMinutes: Int?
  let accent: Color
  let onPick: () -> Void

  private var lengths: [Int] {
    var all = Set(RegistryDoing.lengths)
    if let ownMinutes, (1...RegistryEntityLimits.doPlannedMinutesMax).contains(ownMinutes) {
      all.insert(ownMinutes)
    }
    // A length set on another device stays in the list, so it shows as chosen.
    if let planned = doing.plannedMinutes { all.insert(planned) }
    return all.sorted()
  }

  var body: some View {
    FlowLayout(spacing: 8) {
      ForEach(lengths, id: \.self) { minutes in
        SelectableChip(isSelected: doing.plannedMinutes == minutes, tint: accent, onCanvas: true) {
          pick(minutes)
        } label: {
          Text(RegistryDoing.lengthOption(count: minutes))
        }
      }
      if doing.plannedMinutes != nil {
        SelectableChip(isSelected: false, tint: accent, onCanvas: true) {
          pick(nil)
        } label: {
          Text(RegistryDoing.noLengthTitle)
        }
      }
    }
    .frame(maxWidth: .infinity)
    .accessibilityElement(children: .contain)
    .accessibilityLabel(Text(RegistryDoing.lengthTitle))
  }

  private func pick(_ minutes: Int?) {
    Haptics.selection()
    DoStore.shared.setLength(sessionID: doing.sessionID, minutes: minutes)
    // The alert at the end needs a permission. Only a length asks for it.
    if minutes != nil { Task { await DoEndAlert.requestAccess() } }
    onPick()
  }
}

/// What the rest of the app asks for while the Do screen is up. New Task is
/// Quick Add here, because there is no list to type in. A route from outside
/// (a notification, a widget, Quick Find) shows the list it names: that leaves
/// the screen, not the Do.
private struct DoScreenRoutes: ViewModifier {
  @Environment(NavigationState.self) private var nav

  func body(content: Content) -> some View {
    content
      .onChange(of: nav.shouldStartCreating) { _, want in
        guard want else { return }
        nav.shouldStartCreating = false
        nav.presentAddInfo()
      }
      .onChange(of: nav.path) { _, _ in DoStore.shared.showList() }
      .onChange(of: nav.pendingTaskReveal) { _, reveal in
        if reveal != nil { DoStore.shared.showList() }
      }
      .onChange(of: nav.shouldCreateProject) { _, want in
        guard want else { return }
        nav.shouldCreateProject = false
        DoStore.shared.showList()
      }
      .onChange(of: nav.shouldCreateArea) { _, want in
        guard want else { return }
        nav.shouldCreateArea = false
        DoStore.shared.showList()
      }
  }
}
