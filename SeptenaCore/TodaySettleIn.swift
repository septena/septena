import Foundation

/// The once-a-day Today settle-in (`docs/TODAY_SETTLE_IN_SPEC.md`): the first
/// time the app opens on a calendar day, the Today rows rise and fade into
/// place one after another. Numbers come from `registry/tokens.json`
/// `motion.todaySettleIn`.
///
/// Foundation-only, so the SwiftUI shell (`TaskListView`) and the AppKit
/// shell (`SeptenaKitTaskListController`) share the budget and the gate.
enum TodaySettleIn {
  /// Device-local `UserDefaults` key with the YYYY-MM-DD day on which the
  /// settle-in last played. Not synced: every device plays it once.
  static let lastPlayedDayKey = "septena.ui.todaySettleInLastDay"

  static let stagger: TimeInterval = Double(RegistryTokens.TodaySettleInMotion.staggerMs) / 1000
  static let duration: TimeInterval = Double(RegistryTokens.TodaySettleInMotion.durationMs) / 1000
  static let maxRows: Int = RegistryTokens.TodaySettleInMotion.maxRows
  /// How far below its place a row starts, in points.
  static let riseDistance: Double = Double(RegistryTokens.TodaySettleInMotion.riseDistance)
  /// How long after the app opens the rows may still arrive and play.
  static let armWindow: TimeInterval = Double(RegistryTokens.TodaySettleInMotion.armMs) / 1000

  /// The start delay of the row at `index` in display order. The first
  /// `maxRows` rows step by `stagger`; every later row starts with them at once.
  static func delay(forIndex index: Int) -> TimeInterval {
    Double(min(max(index, 0), maxRows)) * stagger
  }

  /// The whole run, from the first row's start to the last row's end.
  static var totalDuration: TimeInterval { delay(forIndex: maxRows) + duration }

  static func hasPlayed(today: String, in defaults: UserDefaults = .standard) -> Bool {
    defaults.string(forKey: lastPlayedDayKey) == today
  }

  static func markPlayed(today: String, in defaults: UserDefaults = .standard) {
    defaults.set(today, forKey: lastPlayedDayKey)
  }
}

/// Arm on app open, consume when the Today rows are ready. Only an open arms
/// it, so a list switch never plays the motion.
struct TodaySettleInGate {
  private(set) var armedAt: Date?

  /// The app opened (launch or return to the foreground).
  mutating func arm(at now: Date) { armedAt = now }

  mutating func disarm() { armedAt = nil }

  /// True when the settle-in plays now. It spends the day's budget when it
  /// returns true. A list other than Today, Reduce Motion or an expired arm
  /// disarms. An empty Today keeps the arm: the rows can still be loading.
  mutating func consume(now: Date,
                        isToday: Bool,
                        rowCount: Int,
                        reduceMotion: Bool,
                        today: String,
                        defaults: UserDefaults = .standard) -> Bool {
    guard let armedAt else { return false }
    guard isToday, !reduceMotion, now.timeIntervalSince(armedAt) <= TodaySettleIn.armWindow else {
      self.armedAt = nil
      return false
    }
    guard rowCount > 0 else { return false }
    self.armedAt = nil
    guard !TodaySettleIn.hasPlayed(today: today, in: defaults) else { return false }
    TodaySettleIn.markPlayed(today: today, in: defaults)
    return true
  }
}
