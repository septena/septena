import os
import SwiftUI

// The task checkbox, the highest-frequency control in the app, and the one
// place the row's completion motion is defined: the stamp. The fill pops,
// the check lands, and one ring leaves the box (`registry/tokens.json`
// `motion.completion`). Checkable rows celebrate at the box, never on the
// canvas. Split out of TaskComponents.swift.

// MARK: - Task row language flag

/// Feature flag for the revised task-row visual language
/// (docs/TASK_ROW_LANGUAGE_SPEC.md): form-driven readiness on the left box
/// (dashed = unratified proposal, a haloed corner accent dot = unread context),
/// the agent cue lifted off the right edge, and Today as a small sun inside the
/// empty box (ADR 0068, `RegistryTaskRow.boxMarks`). On by default; set the `taskRowLanguageV2`
/// UserDefaults key to false to restore the legacy row.
enum TaskRowFlags {
  private struct Cache {
    var languageV2: Bool?
    var filingSuggestionsEnabled: Bool?
    var observing = false
  }
  private static let cache = OSAllocatedUnfairLock(initialState: Cache())

  private static func ensureObserverLocked(_ state: inout Cache) {
    guard !state.observing else { return }
    state.observing = true
    NotificationCenter.default.addObserver(
      forName: UserDefaults.didChangeNotification,
      object: UserDefaults.standard,
      queue: nil
    ) { _ in
      cache.withLock {
        $0.languageV2 = nil
        $0.filingSuggestionsEnabled = nil
      }
    }
  }

  static var languageV2: Bool {
    cache.withLock { state in
      ensureObserverLocked(&state)
      if let v = state.languageV2 { return v }
      let v = UserDefaults.standard.object(forKey: "taskRowLanguageV2") as? Bool ?? true
      state.languageV2 = v
      return v
    }
  }
  /// Settings ▸ Tasks ▸ "Suggest filing destinations". Absent → on.
  static var filingSuggestionsEnabled: Bool {
    cache.withLock { state in
      ensureObserverLocked(&state)
      if let v = state.filingSuggestionsEnabled { return v }
      let v = UserDefaults.standard.object(forKey: SettingsKey.tasksFilingSuggestions) as? Bool ?? true
      state.filingSuggestionsEnabled = v
      return v
    }
  }
}

/// Small memoized decoder for `@AppStorage` `Data` holding JSON-encoded `Set<String>`
/// (e.g. `collapsedAreas`, `scopeLoggedExpandedIds`, `scopeFadedCollapsedIds`) so
/// SwiftUI `body` evaluations never allocate `JSONDecoder()` on every render.
enum AppStorageStringSetCache {
  private struct State {
    let decoder = JSONDecoder()
    var entries: [Data: Set<String>] = [:]
  }
  private static let state = OSAllocatedUnfairLock(initialState: State())

  static func decode(_ data: Data) -> Set<String> {
    guard !data.isEmpty else { return [] }
    return state.withLock { s in
      if let hit = s.entries[data] { return hit }
      let decoded = (try? s.decoder.decode(Set<String>.self, from: data)) ?? []
      if s.entries.count >= 32 { s.entries.removeAll(keepingCapacity: true) }
      s.entries[data] = decoded
      return decoded
    }
  }
}

// MARK: - Checkbox

struct TaskCheckbox: View {
  /// Optional override — used by non-task items (habits/supplements/chores)
  /// to tint the celebration pulse ring with their section accent.
  var tint: Color? = nil
  let isDone: Bool
  /// Readiness form (language v2): when true the open box is drawn dashed to
  /// mark an unratified *proposal* — not completable until ratified.
  var dashed: Bool = false
  /// When the accept close started (`ProposalAcceptMotion`), while it plays:
  /// the box was dashed a moment ago and the dashes now close into a solid
  /// line. `nil` draws the box as `dashed` says.
  var acceptCloseStart: Date? = nil
  /// Readiness form (language v2): a small haloed corner dot in this color marks
  /// a committed task carrying *unread context*. `nil` → no dot.
  var cornerDot: Color? = nil
  /// The Today sun (`taskRow.box.today`, ADR 0068): when true, an open,
  /// not-dashed box draws a small sun at its center, about half the box size.
  /// The caller decides the rule (`TaskRowMarks.showsTodaySun`). The box tap
  /// still completes the task.
  var isToday: Bool = false
  /// The faded mark (`taskRow.box.faded`): the box outline of an open,
  /// not-dashed box drops to the mark's `boxOpacity`, with nothing inside.
  /// The caller decides the rule (`TaskRowMarks.showsFadedMark`); it wins
  /// over the sun.
  var isFadedMark: Bool = false
  /// Days carried on Today as 0…1 (`SeptenaTask.todayTenureFill`), nil when
  /// not carried. The box draws nothing for it: the row fades instead
  /// (`TaskFade`). Kept here for the VoiceOver hint only.
  var tenureFill: Double? = nil
  /// Rising-edge counter from `PromoteFlashStore.dotPopTrigger`: the corner
  /// dot pops in when an agent replies (`motion.remoteMoment`).
  var dotPopTrigger: Int = 0
  let onToggle: () -> Void

  // Smaller rounded square than the old circle glyph — reads as a checkbox,
  // not a progress dot. Sizes are the visible box, not the tap area.
  #if os(macOS)
  private static let boxSize: CGFloat = 14
  private static let boxCorner: CGFloat = 3.5
  private static let boxStroke: CGFloat = 1.2
  private static let checkSize: CGFloat = 9
  #else
  private static let boxSize: CGFloat = 18
  private static let boxCorner: CGFloat = 4.5
  private static let boxStroke: CGFloat = 1.4
  private static let checkSize: CGFloat = 12
  #endif
  /// Checkbox chrome stays neutral gray. Today is the sun inside the box
  /// (`todayMark`), never a yellow box stroke.
  private var boxStrokeColor: Color {
    Theme.checkboxStroke
  }
  private var boxFillColor: Color {
    Theme.checkboxFill
  }

  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  // One-shot ring state, driven imperatively from onChange. It rests at
  // "invisible"; `resetRing()` snaps it back on uncheck so a mid-animation
  // undo can't strand it.
  @State private var ringScale: CGFloat = 1
  @State private var ringOpacity: Double = 0
  @State private var ringStroke: Color? = nil
  /// The accept close: 0 is the dashed box, 1 the solid one. Rests at 1.
  @State private var closeProgress: CGFloat = 1

  /// On macOS, use the native system checkbox control for standard states in
  /// `Colorful` mode. Fall back to custom drawing for dashed proposals and
  /// done checkboxes under a custom fruit accent (ADR 0019) so the fruit fill
  /// and dark-mode check ink render faithfully.
  private var usesStandardCheckbox: Bool {
    #if os(macOS)
    if isDone && !AppearancePreferences.shared.isColorful { return false }
    return (!dashed && closeProgress >= 1) || isDone
    #else
    return false
    #endif
  }

  @ViewBuilder private var pulseRings: some View {
    // The stamp's one pulse ring. Local and brief on purpose: checkable
    // rows celebrate at the box, never on the canvas.
    RoundedRectangle(cornerRadius: Self.boxCorner, style: .continuous)
      .strokeBorder((ringStroke ?? tint ?? boxFillColor).opacity(ringOpacity), lineWidth: 1.5)
      .frame(width: Self.boxSize, height: Self.boxSize)
      .scaleEffect(ringScale)
  }

  /// True when the faded mark shows: an open, not-dashed box.
  private var showsFadedMark: Bool {
    isFadedMark && !isDone && !(dashed && TaskRowFlags.languageV2)
  }

  /// Alpha of the open box outline: the faded mark's `boxOpacity`, else 1.
  private var boxOutlineOpacity: Double {
    showsFadedMark ? RegistryTaskRow.item(.taskRowBoxFaded).boxOpacity : 1
  }

  /// The box mark inside the empty box: the faded mark, else the Today sun.
  /// Never on a done or dashed box.
  // row-mark: taskRow.box.today, taskRow.box.faded
  @ViewBuilder private var todayMark: some View {
    if showsFadedMark {
      let mark = RegistryTaskRow.item(.taskRowBoxFaded)
      if let symbol = mark.sfSymbol {
        Image(systemName: symbol)
          .font(.system(size: Self.boxSize * 0.5, weight: .semibold))
          .foregroundStyle(Theme.taskRowColor(mark.color) ?? Theme.inkSecondary)
          .opacity(mark.opacity)
          .allowsHitTesting(false)
          .accessibilityHidden(true)
      }
    } else if isToday && !isDone && !(dashed && TaskRowFlags.languageV2) {
      let mark = RegistryTaskRow.item(.taskRowBoxToday)
      Image(systemName: mark.sfSymbol ?? "sun.max.fill")
        .font(.system(size: Self.boxSize * 0.5, weight: .semibold))
        .foregroundStyle(Theme.taskRowColor(mark.color) ?? Theme.todayAccent)
        .opacity(mark.opacity)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
  }

  // row-mark: taskRow.box.unread
  @ViewBuilder private var cornerDotOverlay: some View {
    // Unread-context corner dot (language v2): a haloed accent dot pinned to
    // the box's top-right, reading as an "unread" marker on a committed task.
    // The dot stays in the tree while hidden, so a reply that brings the dot
    // and its pop in one read still finds a live animator to play.
    if TaskRowFlags.languageV2 {
      Circle()
        .fill(cornerDot ?? .clear)
        .frame(width: 7, height: 7)
        .overlay(Circle().stroke(Theme.paperBackground, lineWidth: 1.5))
        .opacity(cornerDot == nil ? 0 : 1)
        // An agent replied: the dot pops in from small, overshoots and
        // settles. Reduce Motion and the flourish opt-out keep the trigger
        // still, so the dot just appears.
        .keyframeAnimator(initialValue: DotPop(),
                          trigger: reduceMotion ? 0 : dotPopTrigger) { dot, value in
          dot.scaleEffect(value.scale).opacity(value.opacity)
        } keyframes: { _ in
          let total = Double(RegistryTokens.RemoteMomentMotion.dotPopMs) / 1000
          KeyframeTrack(\.scale) {
            MoveKeyframe(RegistryTokens.RemoteMomentMotion.dotFromScale)
            CubicKeyframe(RegistryTokens.RemoteMomentMotion.dotPeakScale, duration: total * 0.45)
            SpringKeyframe(1, duration: total * 0.55, spring: .snappy)
          }
          KeyframeTrack(\.opacity) {
            MoveKeyframe(0)
            LinearKeyframe(1, duration: total * 0.3)
          }
        }
        .offset(x: Self.boxSize / 2, y: -Self.boxSize / 2)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
  }

  /// The animated values of the corner dot pop. At rest: full size, opaque.
  private struct DotPop {
    var scale: Double = 1
    var opacity: Double = 1
  }

  #if os(macOS)
  private var standardMacCheckbox: some View {
    ZStack {
      pulseRings
      Toggle("", isOn: Binding(get: { isDone }, set: { _ in onToggle() }))
        .toggleStyle(.checkbox)
        .labelsHidden()
        .opacity(boxOutlineOpacity)
      todayMark
      cornerDotOverlay
    }
    .frame(width: Theme.checkboxTap, height: Theme.checkboxTap)
    .accessibilityLabel(TaskA11y.checkboxLabel())
    .accessibilityValue(TaskA11y.checkboxValue(isDone: isDone))
  }
  #endif

  private var checkboxButton: some View {
    Button(action: onToggle) {
      ZStack {
        // No tenure tint on the box: the row fades instead (`TaskFade`,
        // applied by `CheckableRow`), so the checkbox stays a plain target.
        pulseRings
        // row-mark: taskRow.box.open, taskRow.box.proposal
        // Open chrome — fades out under the arriving fill. Language v2 draws it
        // dashed for an unratified proposal (a provisional, not-yet task).
        openOutline
          .frame(width: Self.boxSize, height: Self.boxSize)
          .opacity(isDone ? 0 : boxOutlineOpacity)
          .a11yAnimation(Theme.Motion.quick, value: isDone)
          .a11yAnimation(Theme.Motion.quick, value: isToday)

        // row-mark: taskRow.box.done
        // Fill + check. The fill pops with a touch of overshoot;
        // the check stamps in from smaller, reading as follow-through.
        // Uncheck shrinks away quietly (undo is a correction, not a moment).
        ZStack {
          RoundedRectangle(cornerRadius: Self.boxCorner, style: .continuous)
            .fill(boxFillColor)
            .frame(width: Self.boxSize, height: Self.boxSize)
            .scaleEffect(isDone ? 1 : CGFloat(RegistryTokens.CompletionMotion.popFromScale))
            .opacity(isDone ? 1 : 0)
            .a11yAnimation(isDone ? Theme.Motion.check : Theme.Motion.quick, value: isDone)
          Image(systemName: "checkmark")
            .scaledFont(size: Self.checkSize, weight: .bold)
            .foregroundStyle(Theme.checkboxCheck)
            .scaleEffect(isDone ? 1 : CGFloat(RegistryTokens.CompletionMotion.markFromScale))
            .opacity(isDone ? 1 : 0)
            .a11yAnimation(isDone ? Theme.Motion.check : Theme.Motion.quick, value: isDone)
        }

        todayMark
        cornerDotOverlay
      }
      .frame(width: Theme.checkboxTap, height: Theme.checkboxTap)
      #if os(iOS)
      // 44pt touch target (the HIG minimum) around the 28pt column, without
      // changing the drawn size or the row layout: the hit shape reaches past
      // the frame by 8pt on every side.
      .contentShape(Rectangle().inset(by: -(44 - Theme.checkboxTap) / 2))
      #else
      .contentShape(Rectangle())
      #endif
    }
    .buttonStyle(.plain)
    // VoiceOver: a toggle named "Task" whose value says done or not, from the
    // shared task vocabulary (`TaskA11y`), instead of an unlabeled button.
    .accessibilityLabel(TaskA11y.checkboxLabel())
    .accessibilityValue(TaskA11y.checkboxValue(isDone: isDone))
    .accessibilityAddTraits(.isToggle)
  }

  /// The open box outline: solid, dashed for a proposal, or closing from
  /// dashed to solid after an accept (`closeProgress`).
  @ViewBuilder private var openOutline: some View {
    let isDashed = dashed && TaskRowFlags.languageV2
    if isDashed || closeProgress < 1 {
      ProposalBoxOutline(progress: isDashed ? 0 : closeProgress,
                         corner: Self.boxCorner, lineWidth: Self.boxStroke)
        .fill(boxStrokeColor)
    } else {
      RoundedRectangle(cornerRadius: Self.boxCorner, style: .continuous)
        .strokeBorder(boxStrokeColor, lineWidth: Self.boxStroke)
    }
  }

  @ViewBuilder private var checkboxControl: some View {
    #if os(macOS)
    if usesStandardCheckbox {
      standardMacCheckbox
    } else {
      checkboxButton
    }
    #else
    checkboxButton
    #endif
  }

  var body: some View {
    checkboxControl
      .offset(x: -Theme.checkboxLeadingNudge)
    // Keep the checkbox OUT of the keyboard focus ring. On macOS a focusable
    // button inside a selected List row gets activated by Space — which silently
    // completed tasks. Completion is the checkbox-click or ⌘K; never a stray
    // Space. (Mouse clicks are unaffected — this only governs keyboard focus.)
    .focusable(false)
    .onChange(of: isDone) { _, done in
      // Celebrate only on a live check. `onChange` skips first render, so a
      // list of already-done rows (Logbook) never fires a wall of ripples.
      guard done else { resetRing(); return }
      guard !reduceMotion else { return }
      pulse()
    }
    .onAppear { playAcceptClose() }
    .onChange(of: acceptCloseStart) { _, _ in playAcceptClose() }
    .onChange(of: dashed) { _, isDashed in
      // Dashed again (an undo): the box is a proposal, not a closing one.
      if isDashed { closeProgress = 1 }
    }
  }

  /// One ring pulse from the box outward. `reach` tunes how far it travels.
  private func pulse(color: Color? = nil,
                     reach: CGFloat = CGFloat(RegistryTokens.CompletionMotion.ringToScale)) {
    ringStroke = color
    ringScale = CGFloat(RegistryTokens.CompletionMotion.ringFromScale)
    ringOpacity = RegistryTokens.CompletionMotion.ringOpacity
    a11yAnimate(.easeOut(duration: Double(RegistryTokens.CompletionMotion.pulseRingMs) / 1000.0)) {
      ringScale = reach
      ringOpacity = 0
    }
  }

  /// The accept close: the dashes close into a solid line from where the
  /// close is by now (a row drawn again mid-close picks it up), on the
  /// registry curve. Reduce Motion draws the solid box at once.
  private func playAcceptClose() {
    guard let start = acceptCloseStart, !dashed, !isDone, !reduceMotion else { return }
    let elapsed = ProposalAcceptMotion.elapsedFraction(since: start)
    guard elapsed < 1 else { return }
    var snap = Transaction()
    snap.disablesAnimations = true
    withTransaction(snap) { closeProgress = CGFloat(elapsed) }
    let c = ProposalAcceptMotion.curve
    a11yAnimate(.timingCurve(c.x1, c.y1, c.x2, c.y2,
                             duration: ProposalAcceptMotion.duration * (1 - elapsed))) {
      closeProgress = 1
    }
  }

  /// Snap the ring back to rest, unanimated. Called on uncheck so an undo
  /// mid-stamp can't strand a half-played ring.
  private func resetRing() {
    ringScale = 1
    ringOpacity = 0
    ringStroke = nil
  }
}

// MARK: - Proposal box outline

/// The open box outline as a filled stroke, so the dash pattern can animate:
/// `progress` 0 is the proposal's dashes (`tokens.json` `checkbox`), 1 a solid
/// line. In between the gap shrinks to 0 (`ProposalAcceptMotion.dash`). Drawn
/// inside the rect, like `strokeBorder`.
struct ProposalBoxOutline: Shape {
  var progress: CGFloat
  let corner: CGFloat
  let lineWidth: CGFloat

  var animatableData: CGFloat {
    get { progress }
    set { progress = newValue }
  }

  func path(in rect: CGRect) -> Path {
    let inset = rect.insetBy(dx: lineWidth / 2, dy: lineWidth / 2)
    let box = RoundedRectangle(cornerRadius: max(corner - lineWidth / 2, 0), style: .continuous)
      .path(in: inset)
    let style = progress >= 1
      ? StrokeStyle(lineWidth: lineWidth)
      : StrokeStyle(lineWidth: lineWidth, dash: ProposalAcceptMotion.dash(progress: Double(progress)))
    return box.strokedPath(style)
  }
}

// MARK: - Completion celebration
//
// Tasks celebrate at the checkbox (the stamp above), with ONE exception that
// earns the canvas. The celebration-budget rule: if a moment can fire twice
// in an hour, it never gets the screen. Clearing the last open Today task
// fires at most once a day, and only on a day with at least
// `motion.cleared.minDoneToday` tasks done, so it plays `.burst`. Everything else scales the haptic only. The haptics are the
// registry's completion patterns (`registry/tokens.json` `haptics.patterns`),
// so Android plays the same rhythm:
//
//   • ordinary task          → `taskDone`: the plain stamp, crisp and quiet
//   • Today task             → `taskDoneToday`: the stamp + a soft "filed" beat
//   • the LAST Today task    → `dayCleared` + the `.burst` flourish
//     (only when the day's done count reaches `minDoneToday`)
//
// Owned by the toggle call sites: only they know their list context, so
// they pass `clearedToday`. `logCommit` is nil-safe: hosts outside the root
// env keep the haptic and skip the visual.

@MainActor
enum TaskCelebration {
  static func completed(isToday: Bool,
                        clearedToday: Bool,
                        accent: Color,
                        logCommit: LogCommitCenter?) {
    if clearedToday {
      Haptics.play(RegistryTokens.HapticPatterns.dayCleared)
      logCommit?.fire(.flourish(motion: .burst, accent: accent, intensity: 1))
    } else if isToday {
      Haptics.play(RegistryTokens.HapticPatterns.taskDoneToday)
    } else {
      Haptics.play(RegistryTokens.HapticPatterns.taskDone)
    }
  }
}

// MARK: - Registry haptic patterns

extension Haptics {
  /// Play a registry pattern (`registry/tokens.json` `haptics.patterns`).
  /// The pattern's `fallback` names a vocabulary event; the CoreHaptics
  /// fallback supports press, selection, commit and success, and maps the rest
  /// to commit.
  static func play(_ pattern: RegistryHapticPattern) {
    let fallback: HapticPatternSpec.Fallback
    switch pattern.fallback {
    case "press": fallback = .press
    case "selection": fallback = .selection
    case "success": fallback = .success
    default: fallback = .commit
    }
    play(HapticPatternSpec(beats: pattern.beats.map { beat in
      HapticBeat(kind: beat.continuous ? .continuous : .transient,
                 time: Double(beat.atMs) / 1000,
                 duration: Double(beat.durationMs) / 1000,
                 intensity: beat.intensity,
                 sharpness: beat.sharpness)
    }, fallback: fallback))
  }
}
