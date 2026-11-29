import SwiftUI
import SwiftData

// The app-root canvas overlay.
//
// One overlay, mounted once at the app root, that any surface can fire
// through `LogCommitCenter`. Today it plays one moment: the `.arc` comet
// when the last open Today task is done (`TaskCelebration`).
//
// Reduce Motion and the "Logging animations" setting are honored centrally
// in `LogCommitOverlay`: the visual is skipped and only the call site's
// haptic carries the confirmation.

// MARK: - Style catalog

/// The choreography to play.
enum LogCommitStyle: Equatable {
  /// A canvas flourish (see `CommitMotion`). `accent` makes it read as native
  /// to the surface; `intensity` scales its loudness.
  case flourish(motion: CommitMotion, accent: Color, intensity: Double)
}

// MARK: - Center (the fire API)

/// The hero day dial's circle in *global* coordinates, published by
/// `DayDialHero` while it's on screen. The `.arc` flourish orbits this circle
/// when it can — clearing the last Today task then visibly completes the
/// ring the dial draws all day — and falls back to its screen-wide sweep
/// when the dial isn't visible (other tabs, hero hidden, scrolled away).
struct DayDialAnchor: Equatable {
  var center: CGPoint
  var radius: CGFloat
}

/// Injected into the environment at the app root. Any user-log action calls
/// `fire(_:)`; the single `LogCommitOverlay` watches `trigger` and replays.
@MainActor
@Observable
final class LogCommitCenter {
  /// The style to play on the next trigger bump.
  private(set) var style: LogCommitStyle?
  /// Replay counter — same contract as `CommitFlourish`'s `trigger`.
  private(set) var trigger: Int = 0
  /// Where the hero day dial currently sits (global coords), or nil when it
  /// isn't on screen. Written by `DayDialHero`; read by the overlay only
  /// while an `.arc` flourish renders, so routine scroll updates don't
  /// invalidate anything.
  var dayDialAnchor: DayDialAnchor?

  /// Fire a celebration. Safe to call from any foreground user-log site;
  /// the overlay itself no-ops under Reduce Motion. Pair it with a haptic
  /// and (ideally) an `A11y.announce(...)` at the call site so the
  /// confirmation survives when the visual is suppressed.
  func fire(_ style: LogCommitStyle) {
    self.style = style
    trigger &+= 1
  }
}

// MARK: - Overlay (mounted once at the app root)

/// Full-canvas, non-interactive overlay. Mount once above the app shell;
/// presented sheets render above it (call sites that log inside a sheet
/// fire after the sheet dismisses).
struct LogCommitOverlay: View {
  @Environment(LogCommitCenter.self) private var center
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  /// User opt-out for logging animations (Settings ▸ Customize). Absent → on.
  @AppStorage(SettingsKey.loggingAnimationsEnabled) private var animationsEnabled = true

  var body: some View {
    ZStack {
      if !reduceMotion, animationsEnabled, let style = center.style {
        LogCommitStyleView(style: style, trigger: center.trigger,
                           dialAnchor: center.dayDialAnchor)
      }
    }
    .allowsHitTesting(false)
  }
}

/// The style → renderer switch. Does NOT gate on Reduce Motion or the
/// animations setting: the host decides that (the root overlay gates).
struct LogCommitStyleView: View {
  let style: LogCommitStyle
  let trigger: Int
  /// Only the root overlay knows the hero dial position; pass nil elsewhere.
  var dialAnchor: DayDialAnchor? = nil

  var body: some View {
    switch style {
    case .flourish(let motion, let accent, let intensity):
      CommitFlourish(motion: motion, accent: accent,
                     intensity: intensity, trigger: trigger,
                     dialAnchor: motion == .arc ? dialAnchor : nil)
    }
  }
}
