import SwiftUI
import WidgetKit

// The Today Progress ring and its text, shared by the iOS / Mac widget
// (`SeptenaTodayProgressWidget`) and the watch complication
// (`TasksTodayProgressComplication`). Compiled into both extensions.

enum TodayProgressMetrics {
  /// Ring stroke on Lock Screen and watch face slots. A little wider than
  /// the system capacity gauge (mz, 2026-12-01).
  static let accessoryLineWidth: CGFloat = 6
  /// Ring stroke in the Home Screen / desktop widget.
  static let systemLineWidth: CGFloat = 10
  /// Height of the north glyph above the number.
  static let accessoryGlyphHeight: CGFloat = 5
  static let systemGlyphHeight: CGFloat = 9
}

/// The north pointer of the Septena compass mark (the same points as
/// `SeptenaCompassMark` in the watch complication: tip at r 342, wings at
/// r 238 ±12°, notch at r 260 on the 720-unit dial), fitted to its rect.
struct SeptenaNorthGlyph: Shape {
  static let aspect: CGFloat = 99 / 109.2

  func path(in rect: CGRect) -> Path {
    func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
      CGPoint(x: rect.minX + x / 99 * rect.width, y: rect.minY + y / 109.2 * rect.height)
    }
    var p = Path()
    p.move(to: pt(49.5, 0))
    p.addLine(to: pt(99, 109.2))
    p.addLine(to: pt(49.5, 82))
    p.addLine(to: pt(0, 109.2))
    p.closeSubpath()
    return p
  }
}

enum TodayProgressText {
  /// "3 of 7 done", "All clear", "Nothing on Today", or "Open Septena"
  /// before the app has written any data.
  static func caption(done: Int, left: Int, hasData: Bool) -> String {
    if !hasData { return RegistryTaskChrome.widgetsOpenSeptena }
    if left == 0 { return done > 0 ? RegistryTaskChrome.watchAllClear : (RegistryDestinations.byId[.today]?.emptyTitle ?? "") }
    return String(localized: "\(done) of \(done + left) done")
  }

  static func fraction(done: Int, left: Int) -> Double {
    done + left > 0 ? Double(done) / Double(done + left) : 0
  }
}

/// One ring of done / (done + left). Only the arc and the north glyph are
/// accentable: the number stays white (primary) on tinted faces.
struct TodayProgressRing: View {
  let done: Int
  let left: Int
  let hasData: Bool
  var lineWidth: CGFloat = TodayProgressMetrics.accessoryLineWidth
  /// Arc color. Nil uses the tint (the watch face or Lock Screen color).
  var color: Color? = nil
  var centerFont: Font = .body.weight(.semibold)
  var glyphHeight: CGFloat = TodayProgressMetrics.accessoryGlyphHeight

  private var glyphSpacing: CGFloat { glyphHeight * 0.3 }

  var body: some View {
    ZStack {
      Circle()
        .stroke(Color.secondary.opacity(0.3), lineWidth: lineWidth)
      Circle()
        .trim(from: 0, to: TodayProgressText.fraction(done: done, left: left))
        .stroke(arcStyle, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
        .rotationEffect(.degrees(-90))
        .widgetAccentable()
      // The north glyph sits above the number. A clear block of the same
      // height below keeps the number at the true center of the ring.
      VStack(spacing: glyphSpacing) {
        SeptenaNorthGlyph()
          .fill(arcStyle)
          .frame(width: glyphHeight * SeptenaNorthGlyph.aspect, height: glyphHeight)
          .widgetAccentable()
        // Default (primary) style: white on the watch face and Lock Screen,
        // and never accent-tinted, because only the arc and glyph are
        // widgetAccentable (mz, 2026-12-01).
        center
          .font(centerFont.monospacedDigit())
          .minimumScaleFactor(0.85)
          .lineLimit(1)
        Color.clear
          .frame(width: 1, height: glyphHeight)
      }
    }
    .padding(lineWidth / 2)
  }

  private var arcStyle: AnyShapeStyle {
    if let color { return AnyShapeStyle(color) }
    return AnyShapeStyle(.tint)
  }

  @ViewBuilder
  private var center: some View {
    if !hasData {
      Image(systemName: RegistryIcons.sfSymbol(for: "action.checklist"))
    } else if left > 0 {
      Text("\(left)")
    } else {
      Image(systemName: RegistryIcons.sfSymbol(for: "selection.checked"))
    }
  }
}

/// "Today", "3 of 7 done" and a bar: the rectangular Lock Screen and watch slot.
struct TodayProgressRectangular: View {
  let done: Int
  let left: Int
  let hasData: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      Text(RegistryDestinations.byId[.today]?.title ?? "")
        .font(.headline)
        .widgetAccentable()
      Text(TodayProgressText.caption(done: done, left: left, hasData: hasData))
        .font(.caption)
        .foregroundStyle(.secondary)
      Gauge(value: TodayProgressText.fraction(done: done, left: left)) { EmptyView() }
        .gaugeStyle(.accessoryLinearCapacity)
        .widgetAccentable()
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// One line: the inline Lock Screen and watch slot.
struct TodayProgressInline: View {
  let done: Int
  let left: Int
  let hasData: Bool

  var body: some View {
    Label(
      TodayProgressText.caption(done: done, left: left, hasData: hasData),
      systemImage: left == 0 && hasData ? "checkmark.circle" : "circle.dashed")
  }
}
