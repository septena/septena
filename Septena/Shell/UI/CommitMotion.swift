import SwiftUI

// CommitMotion — the one canvas moment the task app plays.
//
// Tasks celebrate at the checkbox (the stamp, `TaskCheckbox`). The canvas is
// kept for one moment that fires at most once a day: clearing the last open
// Today task plays `.arc`, a comet round the day dial or over the screen.
// Its numbers come from `registry/tokens.json` `motion.cleared`; its haptic
// is `RegistryTokens.HapticPatterns.dayCleared`. The Mac (AppKit), Android,
// web, the site and the orb draw the same comet from the same tokens
// (docs/DesignSpec.md §9).
//
// The other full-screen flourishes (burst, snap, bloom, sink, ripple, fill)
// came from the life OS and had no caller in the task app. They were
// deleted on 2026-11-29; git history keeps them.

/// The choreography to play when a moment earns the canvas.
enum CommitMotion: Equatable {
  /// A glowing comet that completes an arc. Tasks' one canvas moment:
  /// clearing the last open Today task.
  case arc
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
  /// comet then orbits the dial instead of sweeping the screen. Passed only
  /// by the root `LogCommitOverlay`.
  var dialAnchor: DayDialAnchor? = nil

  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  /// User opt-out for logging animations (Settings ▸ Customize). Absent → on.
  @AppStorage(SettingsKey.loggingAnimationsEnabled) private var animationsEnabled = true

  var body: some View {
    ZStack {
      if !reduceMotion && (animationsEnabled || ignoresUserPreference) {
        switch motion {
        case .arc:
          ArcFlourish(color: accent, intensity: intensity, trigger: trigger,
                      dialAnchor: dialAnchor)
        }
      }
    }
    .allowsHitTesting(false)
  }
}

// MARK: - arc — a large glowing comet arcing across the screen (toward a target)
//
// Two geometries, one comet. Default: the screen-wide sweep (left → over the
// top → right). When the hero day dial is on screen (`dialAnchor`), the comet
// instead orbits the dial's own ring — one full clockwise revolution from
// midnight back to midnight — so clearing the last Today task visibly
// completes the circle the dial draws all day. Same envelope, same haptic.

private struct ArcFlourish: View {
  let color: Color
  var intensity: Double = 1
  let trigger: Int
  /// The hero dial's circle in global coordinates, when visible. See above.
  var dialAnchor: DayDialAnchor? = nil

  @State private var t: CGFloat = 0
  @State private var opacity: Double = 0

  /// Point on the top arc (left → over the top → right) at progress `t`.
  private func point(_ t: CGFloat, _ radius: CGFloat) -> CGSize {
    let theta = Double.pi * (1 - Double(t))   // pi → 0
    return CGSize(width: CGFloat(cos(theta)) * radius,
                  height: -CGFloat(sin(theta)) * radius)
  }

  /// Point on the dial orbit at progress `t` — full clockwise revolution,
  /// midnight (top) → midnight, matching the wheel's angle convention.
  private func orbitPoint(_ t: CGFloat, center: CGPoint, radius: CGFloat) -> CGPoint {
    let a = Double(t) * 2 * .pi
    return CGPoint(x: center.x + radius * CGFloat(sin(a)),
                   y: center.y - radius * CGFloat(cos(a)))
  }

  var body: some View {
    GeometryReader { geo in
      if let orbit = resolvedOrbit(in: geo) {
        // Orbit the dial: glow underlay + crisp trail + a head sized to the
        // dial's scale (16pt vs the screen sweep's 22).
        ZStack {
          OrbitTrail(progress: t, center: orbit.center, radius: orbit.radius)
            .stroke(color.opacity(opacity * 0.5),
                    style: StrokeStyle(lineWidth: 6, lineCap: .round))
            .blur(radius: 4)
          OrbitTrail(progress: t, center: orbit.center, radius: orbit.radius)
            .stroke(color.opacity(opacity * 0.9),
                    style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
          Circle()
            .fill(color.opacity(opacity))
            .frame(width: 16, height: 16)
            .blur(radius: 0.5)
            .position(orbitPoint(t, center: orbit.center, radius: orbit.radius))
        }
        .frame(width: geo.size.width, height: geo.size.height)
      } else {
        // Span most of the screen width.
        let radius = min(geo.size.width, geo.size.height) * CGFloat(RegistryTokens.ClearedMotion.sweepRadiusFraction)
        ZStack {
          // Soft glow underlay + crisp trail on top.
          ArcTrail(progress: t, radius: radius)
            .stroke(color.opacity(opacity * 0.5),
                    style: StrokeStyle(lineWidth: 7, lineCap: .round))
            .blur(radius: 5)
          ArcTrail(progress: t, radius: radius)
            .stroke(color.opacity(opacity * 0.9),
                    style: StrokeStyle(lineWidth: 3, lineCap: .round))
          Circle()
            .fill(color.opacity(opacity))
            .frame(width: 22, height: 22)
            .blur(radius: 0.5)
            .offset(point(t, radius))
        }
        .frame(width: geo.size.width, height: geo.size.height)
      }
    }
    .ignoresSafeArea()
    .task(id: trigger) {
      guard trigger > 0 else { return }
      t = 0; opacity = 0
      // The full revolution gets a touch more time than the half-screen
      // sweep so its perceived speed matches.
      // Timings are the canonical day-cleared comet (`tokens.json` `motion.cleared`),
      // shared with Android, web, septena.app/beta and the orb.
      let travel = Double(dialAnchor != nil ? RegistryTokens.ClearedMotion.orbitTravelMs : RegistryTokens.ClearedMotion.sweepTravelMs) / 1000
      withAnimation(.easeIn(duration: Double(RegistryTokens.ClearedMotion.fadeInMs) / 1000)) { opacity = 1 }
      withAnimation(.easeInOut(duration: travel)) { t = 1 }
      withAnimation(.easeOut(duration: Double(RegistryTokens.ClearedMotion.fadeOutMs) / 1000)
        .delay(travel - Double(RegistryTokens.ClearedMotion.fadeOutLeadMs) / 1000)) { opacity = 0 }
    }
  }

  /// The anchor converted into this view's coordinates — or nil when there
  /// is no anchor or its circle isn't actually within the visible canvas
  /// (scrolled away / stale frame), which falls back to the screen sweep.
  private func resolvedOrbit(in geo: GeometryProxy) -> DayDialAnchor? {
    guard let dialAnchor else { return nil }
    let frame = geo.frame(in: .global)
    let local = CGPoint(x: dialAnchor.center.x - frame.minX,
                        y: dialAnchor.center.y - frame.minY)
    let circle = CGRect(x: local.x - dialAnchor.radius,
                        y: local.y - dialAnchor.radius,
                        width: dialAnchor.radius * 2,
                        height: dialAnchor.radius * 2)
    let canvas = CGRect(origin: .zero, size: geo.size).insetBy(dx: -24, dy: -24)
    guard canvas.intersects(circle) else { return nil }
    return DayDialAnchor(center: local, radius: dialAnchor.radius)
  }
}

/// Trailing segment of the dial orbit — same point math as `orbitPoint` so
/// the comet and its tail always align. The tail spans the last ~22% of the
/// revolution, shorter than the screen arc's (a tight circle reads cleaner
/// with less smear).
private struct OrbitTrail: Shape {
  var progress: CGFloat
  let center: CGPoint
  let radius: CGFloat
  var animatableData: CGFloat {
    get { progress }
    set { progress = newValue }
  }
  func path(in rect: CGRect) -> Path {
    var p = Path()
    let start = max(0, progress - CGFloat(RegistryTokens.ClearedMotion.orbitTail))
    let steps = 32
    for k in 0...steps {
      let s = start + (progress - start) * CGFloat(k) / CGFloat(steps)
      let a = Double(s) * 2 * .pi
      let pt = CGPoint(x: center.x + radius * CGFloat(sin(a)),
                       y: center.y - radius * CGFloat(cos(a)))
      if k == 0 { p.move(to: pt) } else { p.addLine(to: pt) }
    }
    return p
  }
}

/// Trailing segment of the arc, built from the same point math as the dot
/// so the comet and its tail always align.
private struct ArcTrail: Shape {
  var progress: CGFloat
  let radius: CGFloat
  var animatableData: CGFloat {
    get { progress }
    set { progress = newValue }
  }
  func path(in rect: CGRect) -> Path {
    var p = Path()
    let center = CGPoint(x: rect.midX, y: rect.midY)
    let start = max(0, progress - CGFloat(RegistryTokens.ClearedMotion.sweepTail))
    let steps = 24
    for k in 0...steps {
      let s = start + (progress - start) * CGFloat(k) / CGFloat(steps)
      let theta = Double.pi * (1 - Double(s))
      let pt = CGPoint(x: center.x + CGFloat(cos(theta)) * radius,
                       y: center.y - CGFloat(sin(theta)) * radius)
      if k == 0 { p.move(to: pt) } else { p.addLine(to: pt) }
    }
    return p
  }
}
