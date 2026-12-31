import SwiftUI
import WidgetKit

// The widget's design language (docs/WIDGETS_V2_SPEC.md §6.1, #1109): colors
// from `registry/tokens.json`, the task row's box at the app's size, spacing
// and radii from tokens, text size from the app's setting.
//
// The extension does not import app SwiftUI code. The box metrics below are
// the ones in `Septena/Shell/Tasks/TaskCheckbox.swift` (boxSize, boxCorner,
// boxStroke, checkSize); the Android widget draws the same box
// (`WidgetBitmaps.box`). Change one, change all three.

// MARK: - Colors

/// The colors of one widget render: the user's accent with its light and dark
/// faces (`RegistryTokens.fruitAccents`), the header glyph rule
/// (`multicolorGlyphs`), the one soft red (`OverdueRed`), and the ink tones.
/// In `vibrant` mode (Lock Screen) every color is an ink tone.
struct WidgetPalette {
  let accentId: String?
  let scheme: ColorScheme
  let mode: WidgetRenderingMode

  init(accentId: String?, scheme: ColorScheme, mode: WidgetRenderingMode) {
    self.accentId = accentId
    self.scheme = scheme
    self.mode = mode
  }

  private var isVibrant: Bool { mode == .vibrant }

  /// The user's fruit. A nil or unknown id is the Colorful default.
  private var fruit: RegistryFruitAccent {
    RegistryTokens.fruitAccents.first { $0.id == accentId }
      ?? RegistryTokens.fruitAccents.first { $0.multicolor }
      ?? RegistryTokens.fruitAccents[0]
  }

  /// The accent: the fill of a done box, the ring.
  var accent: Color {
    isVibrant ? .primary : Self.color(hex: scheme == .dark ? fruit.darkHex : fruit.lightHex)
  }

  /// The ink of the check inside a done box: dark ink on a light accent
  /// (Yuzu, Carambola, Jabuticaba in dark mode), white on the others.
  var checkInk: Color {
    Self.color(hex: scheme == .dark ? fruit.checkDarkHex : fruit.checkLightHex)
  }

  /// A glyph that carries meaning (`icons.json` id): its semantic color
  /// while the multicolor fruit (Colorful) is the accent, the accent under
  /// every other fruit (`tokens.json` `multicolorGlyphs`).
  func glyph(_ iconID: String) -> Color {
    if isVibrant { return .primary }
    if fruit.multicolor, let hex = RegistryTokens.multicolorGlyphHex[iconID] { return Self.color(hex: hex) }
    return accent
  }

  /// `todayAccent`: the Today sun in a box and the star. The same gold in
  /// every mode (`tokens.json` `colors.todayAccent`).
  var todayAccent: Color {
    if isVibrant { return .primary }
    return RegistryTokens.multicolorGlyphHex["list.today"].map(Self.color(hex:)) ?? .primary
  }

  /// The one soft red, for a deadline that is late or due today.
  var overdueRed: Color { isVibrant ? .primary : OverdueRed.color }

  static func color(hex: String) -> Color {
    let cleaned = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
    guard cleaned.count == 6, let n = UInt32(cleaned, radix: 16) else { return .primary }
    return Color(
      .sRGB,
      red: Double((n >> 16) & 0xFF) / 255,
      green: Double((n >> 8) & 0xFF) / 255,
      blue: Double(n & 0xFF) / 255,
      opacity: 1)
  }
}

// MARK: - Text size

/// The app's text size step (`registry/settings.json` `textSizeStep`) in a
/// widget. iOS shifts Dynamic Type by the step; macOS scales the base font
/// sizes by the `textScale` factor (spec §6.1).
struct WidgetTextSize: ViewModifier {
  let step: Int
  @Environment(\.dynamicTypeSize) private var size

  func body(content: Content) -> some View {
    #if os(macOS)
    content.environment(\.widgetTextFactor, CGFloat(RegistryTokens.textScaleFactors[min(max(step, -2), 2)] ?? 1))
    #else
    let all = DynamicTypeSize.allCases
    let index = all.firstIndex(of: size) ?? 0
    content.dynamicTypeSize(all[min(max(index + step, 0), all.count - 1)])
    #endif
  }
}

private struct WidgetTextFactorKey: EnvironmentKey {
  static let defaultValue: CGFloat = 1
}

extension EnvironmentValues {
  /// macOS only: the factor for the base font sizes.
  var widgetTextFactor: CGFloat {
    get { self[WidgetTextFactorKey.self] }
    set { self[WidgetTextFactorKey.self] = newValue }
  }
}

/// The type roles of a widget row. iOS reads the text style; macOS reads the
/// base size times the text factor.
enum WidgetFontRole {
  case header, count, row, meta, band, body

  fileprivate var style: Font.TextStyle {
    switch self {
    case .header: return .headline
    case .count, .meta, .band: return .caption2
    case .row: return .callout
    case .body: return .subheadline
    }
  }

  fileprivate var macSize: CGFloat {
    switch self {
    case .header: return 13
    case .count, .meta, .band: return 10
    case .row: return 12
    case .body: return 11
    }
  }
}

private struct WidgetFontModifier: ViewModifier {
  let role: WidgetFontRole
  let weight: Font.Weight?
  let mono: Bool
  @Environment(\.widgetTextFactor) private var factor

  func body(content: Content) -> some View {
    #if os(macOS)
    content.font(.system(size: role.macSize * factor, weight: weight ?? .regular, design: mono ? .monospaced : .default))
    #else
    content.font(.system(role.style, design: mono ? .monospaced : .default, weight: weight))
    #endif
  }
}

extension View {
  func widgetFont(_ role: WidgetFontRole, weight: Font.Weight? = nil, mono: Bool = false) -> some View {
    modifier(WidgetFontModifier(role: role, weight: weight, mono: mono))
  }

  func widgetTextSize(step: Int) -> some View {
    modifier(WidgetTextSize(step: step))
  }
}

// MARK: - Spacing

enum WidgetSpacing {
  /// The row spacing of a density: `tokens.spacing.<density.rowSpacing>`.
  static func row(_ density: RegistryWidgetDensity) -> CGFloat {
    switch density.rowSpacing {
    case "xs": return CGFloat(RegistryTokens.Spacing.xs)
    case "sm": return CGFloat(RegistryTokens.Spacing.sm)
    case "md": return CGFloat(RegistryTokens.Spacing.md)
    case "lg": return CGFloat(RegistryTokens.Spacing.lg)
    default: return CGFloat(RegistryTokens.Spacing.sm)
    }
  }

  /// The top and bottom margin of a small or medium iPhone or iPad widget.
  static let shortMargin: CGFloat = 10

  /// Inner shapes (`tokens.radii.small`).
  static let radius = CGFloat(RegistryTokens.Radii.small)
}

// MARK: - The task box

/// The task row's box, drawn as the app draws it (`TaskCheckbox`): a rounded
/// square outline, the dashed outline of a proposal, the faded outline with
/// nothing inside, the Today sun in an empty box, and the filled square with
/// the check once done. Never a circle.
struct WidgetBox: View {
  enum Kind { case open, proposal, done }

  // The app's metrics, `Septena/Shell/Tasks/TaskCheckbox.swift`.
  #if os(macOS)
  static let size: CGFloat = 14
  static let corner: CGFloat = 3.5
  static let stroke: CGFloat = 1.2
  static let checkSize: CGFloat = 9
  #else
  static let size: CGFloat = 18
  static let corner: CGFloat = 4.5
  static let stroke: CGFloat = 1.4
  static let checkSize: CGFloat = 12
  #endif

  let kind: Kind
  /// `taskRow.box.faded`: the outline drops to the mark's `boxOpacity`.
  var faded = false
  /// `taskRow.box.today`: the sun inside the empty box.
  var sun = false
  let palette: WidgetPalette

  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    ZStack {
      outline
        .frame(width: Self.size, height: Self.size)
        .opacity(kind == .done ? 0 : outlineOpacity)
      if kind == .done {
        doneMark
      }
      if sun && kind == .open && !faded {
        mark(RegistryTaskRow.item(.taskRowBoxToday), color: palette.todayAccent)
      }
    }
    .frame(width: Self.size, height: Self.size)
  }

  private var outlineOpacity: Double {
    faded && kind == .open ? RegistryTaskRow.item(.taskRowBoxFaded).boxOpacity : 1
  }

  // row-mark: taskRow.box.open, taskRow.box.proposal
  @ViewBuilder private var outline: some View {
    if kind == .proposal {
      // The proposal's dashes (`tokens.checkbox`): the outline as a filled
      // stroke, inside the rect, like the app's `ProposalBoxOutline`.
      WidgetProposalOutline(corner: Self.corner, lineWidth: Self.stroke)
        .fill(Color.secondary)
    } else {
      RoundedRectangle(cornerRadius: Self.corner, style: .continuous)
        .strokeBorder(Color.secondary, lineWidth: Self.stroke)
    }
  }

  // row-mark: taskRow.box.done
  @ViewBuilder private var doneMark: some View {
    ZStack {
      if palette.mode == .vibrant {
        // Ink tones only: an outline with the check, no fill.
        RoundedRectangle(cornerRadius: Self.corner, style: .continuous)
          .strokeBorder(Color.primary, lineWidth: Self.stroke)
        check(color: .primary)
      } else {
        RoundedRectangle(cornerRadius: Self.corner, style: .continuous)
          .fill(palette.accent)
          .widgetAccentable()
        check(color: palette.checkInk)
      }
    }
    .frame(width: Self.size, height: Self.size)
  }

  private func check(color: Color) -> some View {
    Image(systemName: "checkmark")
      .font(.system(size: Self.checkSize, weight: .bold))
      .foregroundStyle(color)
      .contentTransition(reduceMotion ? .identity : .symbolEffect(.replace))
  }

  // row-mark: taskRow.box.today, taskRow.box.faded
  /// The Today sun: the registry item's symbol at half the box, at its opacity.
  @ViewBuilder private func mark(_ item: RegistryTaskRowItem, color: Color) -> some View {
    if let symbol = item.sfSymbol {
      Image(systemName: symbol)
        .font(.system(size: Self.size * 0.5, weight: .semibold))
        .foregroundStyle(color)
        .opacity(item.opacity)
        .contentTransition(reduceMotion ? .identity : .symbolEffect(.replace))
    }
  }
}

/// The proposal box outline: the rounded square as a stroked path with the
/// registry's dash pattern (`tokens.checkbox.proposalDash`, `proposalGap`),
/// drawn inside the rect.
struct WidgetProposalOutline: Shape {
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

// MARK: - Labels

enum WidgetLabels {
  /// A day as the app's rows show it: Today, Tomorrow, else month and day.
  static func day(_ ymd: String, today: String) -> String {
    if ymd == today { return RegistryDestinations.byId[.today]?.title ?? ymd }
    if let tomorrow = shift(today, by: 1), ymd == tomorrow { return RegistrySurfaces.tomorrowLabel }
    guard let date = parse(ymd) else { return ymd }
    return shortFormatter.string(from: date)
  }

  /// The deadline label: Overdue and Today are the registry's words.
  static func deadline(_ state: TasksWidgetRowRules.Deadline, today: String) -> String {
    switch state {
    case .overdue: return RegistrySurfaces.taskDateBoardOverdueLabel
    case .today: return RegistryDestinations.byId[.today]?.title ?? today
    case .later(let ymd): return day(ymd, today: today)
    }
  }

  private static let shortFormatter: DateFormatter = {
    let f = DateFormatter()
    f.locale = .autoupdatingCurrent
    f.setLocalizedDateFormatFromTemplate("MMMd")
    return f
  }()

  private static func parse(_ ymd: String) -> Date? {
    let parts = ymd.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3 else { return nil }
    return Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
  }

  private static func shift(_ ymd: String, by days: Int) -> String? {
    guard let date = parse(ymd), let next = Calendar.current.date(byAdding: .day, value: days, to: date) else { return nil }
    let c = Calendar.current.dateComponents([.year, .month, .day], from: next)
    guard let y = c.year, let m = c.month, let d = c.day else { return nil }
    return String(format: "%04d-%02d-%02d", y, m, d)
  }
}
