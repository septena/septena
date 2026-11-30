import SwiftUI

#if canImport(AppKit) && !targetEnvironment(macCatalyst)
import AppKit
#elseif canImport(UIKit)
import UIKit
#endif

// MARK: - Overdue red (registry/tokens.json `colors.overdueRed` / `overdueRedDark`)

/// The app's one red: late or due-today deadlines, past-due reminders,
/// destructive items, error text and warning washes. A softened red, not the
/// system red (mz, 2026-11-30): one cohesive red on every surface, the orb
/// and the site included. Lint rule `one-red` blocks the system red.
/// Light `#DE5B55` keeps at least the system red's contrast on white; dark
/// `#FF7A73` is lighter on the dark canvas. Android, web and Windows use the
/// same two values. Lives in its own file so the widget and watch targets
/// compile it without the app's `Theme`.
enum OverdueRed {
  static let lightHex: UInt32 = 0xDE5B55
  static let darkHex: UInt32 = 0xFF7A73

  private static func rgb(_ hex: UInt32) -> (Double, Double, Double) {
    (Double((hex >> 16) & 0xFF) / 255, Double((hex >> 8) & 0xFF) / 255, Double(hex & 0xFF) / 255)
  }

  #if canImport(AppKit) && !targetEnvironment(macCatalyst)
  static let nsColor = NSColor(name: nil) { appearance in
    let isDark = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
    let (r, g, b) = rgb(isDark ? darkHex : lightHex)
    return NSColor(srgbRed: r, green: g, blue: b, alpha: 1)
  }
  static let color = Color(nsColor: nsColor)
  #elseif os(watchOS)
  /// The watch is always dark.
  static let color: Color = {
    let (r, g, b) = rgb(darkHex)
    return Color(.sRGB, red: r, green: g, blue: b)
  }()
  #elseif canImport(UIKit)
  static let uiColor = UIColor { traits in
    let (r, g, b) = rgb(traits.userInterfaceStyle == .dark ? darkHex : lightHex)
    return UIColor(red: r, green: g, blue: b, alpha: 1)
  }
  static let color = Color(uiColor: uiColor)
  #endif
}
