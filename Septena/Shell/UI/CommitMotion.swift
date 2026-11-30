import SwiftUI

// CommitMotion — the one canvas moment the task app plays.
//
// Tasks celebrate at the checkbox (the stamp, `TaskCheckbox`). The canvas is
// kept for one moment: clearing the last open Today task on a day with at
// least `motion.cleared.minDoneToday` tasks done plays `.burst`, sparks and
// a ring that explode from the day dial (or the screen center). Its numbers
// come from `registry/tokens.json` `motion.cleared`; its haptic is
// `RegistryTokens.HapticPatterns.dayCleared`. The Mac (AppKit), Android, web,
// the site and the orb draw the same burst from the same tokens
// (docs/DesignSpec.md §9).
//
// The burst came back from the life OS on 2026-11-30 (mz: the comet that
// replaced it was "very meh"). The other life OS flourishes (snap, bloom,
// sink, ripple, fill) stay deleted; git history keeps them.

/// The choreography to play when a moment earns the canvas.
enum CommitMotion: Equatable {
  /// A radial explosion of sparks and a ring punching out from the center.
  /// Tasks' one canvas moment: clearing the last open Today task.
  case burst
}

/// Renders a `CommitMotion` as a full-canvas, non-interactive overlay.
/// The app-root `LogCommitOverlay` renders it.
///
/// Reduce Motion is honored here, centrally, so no caller can forget: the
/// whole flourish is skipped. The haptic and the data change already
/// confirm the moment, so nothing is lost beyond decoration.
struct CommitFlourish: View {
  let motion: CommitMotion
  let accent: Color
  /// Loudness multiplier; 1 is the standard strength.
  var intensity: Double = 1
  /// Increment to fire a fresh run. The renderer watches it and replays on
  /// each bump.
  let trigger: Int
  /// When true, ignore the user's "Logging animations" opt-out and always
  /// render (Reduce Motion is still honored).
  var ignoresUserPreference: Bool = false
  /// The hero day dial's circle (global coords), when it's on screen. The
  /// burst then explodes from the dial's center instead of the screen
  /// center. Passed only by the root `LogCommitOverlay`.
  var dialAnchor: DayDialAnchor? = nil

  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  /// User opt-out for logging animations (Settings ▸ Customize). Absent → on.
  @AppStorage(SettingsKey.loggingAnimationsEnabled) private var animationsEnabled = true

  var body: some View {
    ZStack {
      if !reduceMotion && (animationsEnabled || ignoresUserPreference) {
        switch motion {
        case .burst:
          BurstFlourish(color: accent, intensity: intensity, trigger: trigger,
                        dialAnchor: dialAnchor)
        }
      }
    }
    .allowsHitTesting(false)
  }
}

// MARK: - burst — a radial explosion of sparks + a ring punching out
//
// Sparks shoot out in every direction at varied speeds and sizes, spinning
// and drifting down under a touch of gravity, while a bright ring punches
// out from the center as the flash of the burst. Every number is the
// registry's `motion.cleared`; `intensity` scales spark count and reach.

private struct BurstFlourish: View {
  private typealias M = RegistryTokens.ClearedMotion

  let color: Color
  var intensity: Double = 1
  let trigger: Int
  /// The hero dial's circle in global coordinates, when visible.
  var dialAnchor: DayDialAnchor? = nil

  @State private var sparks: [Spark] = []
  @State private var coreScale: CGFloat = 0
  @State private var coreOpacity: Double = 0

  private var count: Int {
    max(12, Int((Double(M.sparkCount) * intensity).rounded()))
  }

  var body: some View {
    GeometryReader { geo in
      ZStack {
        Circle()
          .strokeBorder(color.opacity(coreOpacity), lineWidth: 4)
          .frame(width: CGFloat(M.coreDiameter), height: CGFloat(M.coreDiameter))
          .scaleEffect(coreScale)
        ForEach(sparks) { s in
          Group {
            if s.isRect {
              RoundedRectangle(cornerRadius: 1.5, style: .continuous)
                .fill(color.opacity(s.opacity))
            } else {
              Circle().fill(color.opacity(s.opacity))
            }
          }
          .frame(width: s.size, height: s.size)
          .rotationEffect(.degrees(s.rotation))
          .offset(s.offset)
        }
      }
      .position(origin(in: geo))
    }
    .ignoresSafeArea()
    .task(id: trigger) {
      guard trigger > 0 else { return }
      let pop = Double(M.corePopMs) / 1000
      let travel = Double(M.travelMs) / 1000
      coreScale = 0.2; coreOpacity = M.coreOpacity
      withAnimation(.easeOut(duration: pop)) { coreScale = CGFloat(M.corePeakScale); coreOpacity = 0 }

      let reach = 0.7 + 0.3 * intensity
      sparks = (0..<count).map { _ in
        let angle = Double.random(in: 0 ..< (2 * .pi))
        let distance = Double.random(in: Double(M.minDistance)...Double(M.maxDistance)) * reach
        return Spark(
          id: UUID(),
          size: .random(in: CGFloat(M.minSparkSize)...CGFloat(M.maxSparkSize)),
          end: CGSize(width: cos(angle) * distance,
                      height: sin(angle) * distance + Double(M.gravity)),
          endRotation: .random(in: -Double(M.spinDegrees)...Double(M.spinDegrees)),
          isRect: Bool.random()
        )
      }
      withAnimation(.easeOut(duration: travel)) {
        for i in sparks.indices {
          sparks[i].offset = sparks[i].end
          sparks[i].rotation = sparks[i].endRotation
          sparks[i].opacity = 0
        }
      }
      try? await Task.sleep(for: .milliseconds(M.travelMs + 50))
      sparks = []
    }
  }

  /// The dial's center in this view's coordinates when the dial is within
  /// the visible canvas; otherwise the canvas center.
  private func origin(in geo: GeometryProxy) -> CGPoint {
    let mid = CGPoint(x: geo.size.width / 2, y: geo.size.height / 2)
    guard let dialAnchor else { return mid }
    let frame = geo.frame(in: .global)
    let local = CGPoint(x: dialAnchor.center.x - frame.minX,
                        y: dialAnchor.center.y - frame.minY)
    let canvas = CGRect(origin: .zero, size: geo.size)
    return canvas.contains(local) ? local : mid
  }

  private struct Spark: Identifiable {
    let id: UUID
    let size: CGFloat
    let end: CGSize
    let endRotation: Double
    let isRect: Bool
    var opacity: Double = 1
    var offset: CGSize = .zero
    var rotation: Double = 0
  }
}
