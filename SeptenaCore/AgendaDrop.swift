import Foundation

/// Pure representation of one Agenda row for computing a drop start time
/// (`docs/AGENDA_SCHEDULING_SPEC.md` §5). Foundation-only so `SeptenaCoreTests`
/// runs the exact production rule against `registry/shell-conformance/agenda-drop.json`.
enum AgendaDropRow: Equatable, Sendable {
  case allDay
  case event(startMinute: Int, endMinute: Int)
  case task(startMinute: Int, durationMinutes: Int?)

  var isAllDay: Bool {
    if case .allDay = self { return true }
    return false
  }

  var startMinute: Int? {
    switch self {
    case .allDay: return nil
    case .event(let start, _): return start
    case .task(let start, _): return start
    }
  }
}

/// The one Agenda order and drop-time rule on Apple platforms, shared by the
/// SwiftUI list and the AppKit table. Android holds the same rule in
/// `AgendaOrder.kt`.
enum AgendaOrder {
  /// Default duration (minutes) when a dropped task or preceding timed task has none.
  static let defaultDurationMinutes = 30
  /// Fallback start minute (`09:00`) when the Agenda has no timed rows.
  static let fallbackStartMinute = 9 * 60
  /// Latest start minute a drop can assign (`23:55`).
  static let maxDropMinute = 23 * 60 + 55

  /// Start minute of the day for a task dropped in the gap between `above`
  /// and `below` (either may be nil).
  ///
  /// Rules (`docs/AGENDA_SCHEDULING_SPEC.md` §5):
  /// - All-day events count as no row.
  /// - Row above is an event: its end minute. Row above is a timed task:
  ///   its start plus its duration (30 when it has none).
  /// - Round up to the next multiple of 5.
  /// - No timed row above: the timed row below's start minus 30, floored at 0
  ///   (rounded up to 5), or `09:00` when there is no timed row below.
  /// - Clamp the result to `23:55`.
  static func dropStart(above: AgendaDropRow?, below: AgendaDropRow?) -> Int {
    let timedAbove = above.flatMap { $0.isAllDay ? nil : $0 }
    let timedBelow = below.flatMap { $0.isAllDay ? nil : $0 }

    let raw: Int
    if let timedAbove {
      switch timedAbove {
      case .allDay:
        return fallbackStartMinute
      case .event(_, let endMinute):
        raw = endMinute
      case .task(let startMinute, let durationMinutes):
        let dur = durationMinutes.flatMap { $0 > 0 ? $0 : nil } ?? defaultDurationMinutes
        raw = startMinute + dur
      }
    } else if let start = timedBelow?.startMinute {
      raw = max(0, start - defaultDurationMinutes)
    } else {
      return fallbackStartMinute
    }

    let nonNegative = max(0, raw)
    let rounded = ((nonNegative + 4) / 5) * 5
    return min(rounded, maxDropMinute)
  }

  /// Format a minute of the day (`0...1439`) as canonical 24-hour `"HH:MM"`.
  static func hhmm(minute: Int) -> String {
    let clamped = max(0, min(23 * 60 + 59, minute))
    return String(format: "%02d:%02d", clamped / 60, clamped % 60)
  }

  /// Compute sequential start minutes for a batch of dropped tasks with their
  /// existing durations (`nil` = default 30m). The first task starts at
  /// `dropStart(above:below:)`; each following task starts at the end of the
  /// previous one (rounded up to 5 and clamped to `23:55`).
  static func dropStarts(above: AgendaDropRow?, below: AgendaDropRow?,
                         durations: [Int?]) -> [Int] {
    guard !durations.isEmpty else { return [] }
    var starts: [Int] = []
    starts.reserveCapacity(durations.count)
    var current = dropStart(above: above, below: below)
    for dur in durations {
      starts.append(current)
      let effective = dur.flatMap { $0 > 0 ? $0 : nil } ?? defaultDurationMinutes
      current = dropStart(above: .task(startMinute: current, durationMinutes: effective),
                          below: nil)
    }
    return starts
  }
}
