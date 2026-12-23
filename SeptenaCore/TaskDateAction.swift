import Foundation

/// A date action from `docs/TASK_DATES_SPEC.md` §4. The comment on each case
/// names the spec ID.
enum TaskDateAction: Equatable {
  /// A1. Put the task on Today. Replaces its When date (invariant I1).
  case putOnToday
  /// A2. Plan the task for a day. A day on or before today is A1.
  case scheduleFor(Date)
  /// A3. Take the task off Today: unpin, and clear a When date or deadline
  /// that has arrived (decision Q2), so it cannot bounce straight back.
  case removeFromToday
  /// A5. Clear the When date. The deadline stays (invariant I5), unless it has
  /// arrived and holds the task on Today: then it goes too (decision Q9).
  case clearWhenDate
  /// A6. "Clear When" (`task.clearSchedule`): When date, deadline, Today pin
  /// and time slot all go. The task lands in Anytime.
  case clearWhen
  /// A7 / A8. Set or clear the deadline.
  case setDeadline(Date?)
  /// A9. Set or clear the time slot. A time with no day pins to Today.
  case setTimeSlot(startTime: String?, durationMinutes: Int?, timeZone: String?)
}
