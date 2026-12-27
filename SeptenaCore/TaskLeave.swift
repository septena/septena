import Foundation

// Why a task left a visible list, and where it went
// (docs/TASK_LEAVE_MOTION_SPEC.md §3). Presentation state, not a task rule, so
// it lives in the shells and not in the shared core. Pure and Foundation-only:
// `SeptenaCoreTests/TaskLeaveTests.swift` runs the golden vectors in
// `registry/shell-conformance/leave-cause.json` against it, the same file
// Android and web run.

/// The cause of one leave. The raw values are the vector file's names.
enum TaskLeaveCause: String, Hashable, Sendable {
  case dismissed, deleted, done, cancelled, faded, today, later, anytime, moved, none
}

/// Where a leaving task went. Absent for dismissed, done, cancelled, faded,
/// deleted and none.
enum TaskLeaveDestination: Hashable, Sendable {
  /// Today (the pin, or a date on or before today).
  case today
  /// A day after today, `YYYY-MM-DD`.
  case day(String)
  /// No day: Anytime.
  case anytime
  /// A place: the project, else the area, else the Inbox (both nil).
  case place(areaId: String?, projectId: String?)
}

/// The exit a cause takes (spec §4).
enum TaskLeaveExit: Hashable, Sendable {
  /// The completion settle: stamp, hold, fade in place (unchanged).
  case settle
  /// Slide toward the trailing edge (Later, Anytime).
  case forward
  /// Slide toward the leading edge (Today).
  case back
  /// Scale down while fading (a move between places).
  case lift
  /// A short fade and collapse (delete).
  case delete
  /// A slow fade in place, then the collapse (faded, and a dismissed proposal).
  case dissolve
  /// Fade and collapse (a filter-only change).
  case plain
}

struct TaskLeave: Hashable, Sendable {
  var cause: TaskLeaveCause
  var destination: TaskLeaveDestination?

  init(_ cause: TaskLeaveCause, _ destination: TaskLeaveDestination? = nil) {
    self.cause = cause
    self.destination = destination
  }

  /// A leave with a destination shows the destination chip and holds.
  var showsChip: Bool { destination != nil }

  var exit: TaskLeaveExit {
    switch cause {
    case .done, .cancelled: return .settle
    case .later, .anytime: return .forward
    case .today: return .back
    case .moved: return .lift
    case .deleted: return .delete
    case .faded, .dismissed: return .dissolve
    case .none: return .plain
    }
  }
}

/// The fields of a task the rule reads. Built from a `SeptenaTask` in the app
/// (`TaskLeaveFacts.init(_:)`) and from the vector JSON in the tests.
struct TaskLeaveFacts: Hashable, Sendable {
  enum Status: String, Hashable, Sendable { case open, done, cancelled }

  var status: Status
  /// The Today pin.
  var today: Bool
  /// `YYYY-MM-DD` (a longer timestamp is cut to its day).
  var scheduled: String?
  var areaId: String?
  var projectId: String?
  var deleted: Bool
  /// `fadedAt` is set. The rule reads presence only.
  var faded: Bool
  var dropReason: String?
  /// The list drew the row as an agent proposal (a dashed box). Read from
  /// `before` only: a proposal that is dropped or deleted is `dismissed`.
  var proposal: Bool = false
  /// A deadline that has arrived holds the task on Today, unless the user
  /// planned past it (`deferredDeadline`) or another member has the task.
  var deadline: String? = nil
  var deferredDeadline: String? = nil
  var assignedToOther: Bool = false
}

enum TaskLeaveRule {
  /// The first matching row of spec §3 wins. `today` is the device's day,
  /// `YYYY-MM-DD` (`DayClock.today`).
  static func leaveCause(before: TaskLeaveFacts, after: TaskLeaveFacts?, today: String) -> TaskLeave {
    // Rule 0: a proposal the user turned down (dropped or deleted) dissolves.
    // A proposal let go by the fade stays `faded`.
    if before.proposal {
      if after == nil || after?.deleted == true { return TaskLeave(.dismissed) }
      if let after, after.status == .cancelled, after.dropReason != "faded" { return TaskLeave(.dismissed) }
    }
    guard let after, !after.deleted else { return TaskLeave(.deleted) }
    if after.status == .done { return TaskLeave(.done) }
    if after.status == .cancelled {
      return TaskLeave(after.dropReason == "faded" ? .faded : .cancelled)
    }
    if after.faded && !before.faded { return TaskLeave(.faded) }

    let dayBefore = day(of: before, today: today)
    let dayAfter = day(of: after, today: today)
    if dayBefore != dayAfter {
      switch dayAfter {
      case .today: return TaskLeave(.today, .today)
      case .date(let date): return TaskLeave(.later, .day(date))
      case .none: return TaskLeave(.anytime, .anytime)
      }
    }

    let placeChanged = before.areaId != after.areaId || before.projectId != after.projectId
    let keptFromFaded = before.faded && !after.faded
    // Spec §5.8: Restore from Deleted, or reopen from the Logbook, is a move to the task's list.
    let restored = before.deleted || (before.status != .open && after.status == .open)
    if placeChanged || keptFromFaded || restored {
      return TaskLeave(.moved, .place(areaId: after.areaId, projectId: after.projectId))
    }
    return TaskLeave(.none)
  }

  /// A cause a gesture named outright (`TaskLeaveLedger.tag`), read against
  /// the row as the list drew it: deleting a proposal is a dismissal, so it
  /// dissolves like a dropped one.
  static func tagged(_ leave: TaskLeave, before: TaskLeaveFacts) -> TaskLeave {
    before.proposal && leave.cause == .deleted ? TaskLeave(.dismissed) : leave
  }

  enum Day: Hashable { case today, date(String), none }

  /// "The day" of a task: today when the Today pin is set, `scheduled <=
  /// today` or an arrived deadline holds it there; else the earlier of the
  /// future `scheduled` date and the future deadline (the day Upcoming files
  /// it under); else nothing. `YYYY-MM-DD` strings compare as calendar days.
  static func day(of facts: TaskLeaveFacts, today: String) -> Day {
    if facts.today || isHeldByDeadline(facts, today: today) { return .today }
    let now = String(today.prefix(10))
    var dates: [String] = []
    if let raw = facts.scheduled, !raw.isEmpty {
      let scheduled = String(raw.prefix(10))
      if scheduled <= now { return .today }
      dates.append(scheduled)
    }
    if !facts.assignedToOther, let raw = facts.deadline, !raw.isEmpty {
      let deadline = String(raw.prefix(10))
      if deadline > now { dates.append(deadline) }
    }
    guard let first = dates.min() else { return .none }
    return .date(first)
  }

  private static func isHeldByDeadline(_ facts: TaskLeaveFacts, today: String) -> Bool {
    guard !facts.assignedToOther, let deadline = facts.deadline?.prefix(10), !deadline.isEmpty,
          deadline <= today.prefix(10) else { return false }
    let deferred = facts.scheduled?.isEmpty == false && facts.deferredDeadline?.prefix(10) == deadline
    return !deferred
  }
}
