import SwiftUI

/// Where the once-a-day Today settle-in is (docs/TODAY_SETTLE_IN_SPEC.md).
enum TodaySettleInPhase: Equatable {
  /// No motion: rows sit in place.
  case idle
  /// One frame before the run: rows wait below their place, invisible.
  case hidden
  /// Rows rise and fade in, each after its own delay.
  case settling
}

/// One row of the Today settle-in: it waits `riseDistance` below its place,
/// then rises and fades in after `TodaySettleIn.delay(forIndex:)`. Idle costs
/// nothing: no offset, full opacity, no animation.
struct TodaySettleInRow: ViewModifier {
  let index: Int
  let phase: TodaySettleInPhase

  func body(content: Content) -> some View {
    let hidden = phase == .hidden
    content
      .opacity(hidden ? 0 : 1)
      .offset(y: hidden ? TodaySettleIn.riseDistance : 0)
      .animation(phase == .settling
                 ? .timingCurve(0.2, 0.8, 0.2, 1, duration: TodaySettleIn.duration)
                   .delay(TodaySettleIn.delay(forIndex: index))
                 : nil,
                 value: phase)
  }
}
