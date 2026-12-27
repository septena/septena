import Foundation
import os
import SeptenaSharedCore

// List membership on Apple (C4 #250, D3 #290, ADR 0025/0027). Whether a task
// is on Today, in Upcoming, in the triage band, overdue or due today, and how
// many days it has carried over, are the shared core's answers
// (`taskViewMembership`, vectors `registry/conformance/task-views.json`): the
// same code Android and the backend run. `SeptenaTask` and `TaskEntity` read
// these properties; they hold no date rule of their own.

enum TaskListRules {

  /// The core's membership of one task on `today` at `now`. A task the core
  /// refuses (an invalid `today`) is in no list.
  static func membership(_ task: SeptenaSharedCore.TaskSnapshot, today: String,
                         now: Date) -> SeptenaSharedCore.TaskViewMembership? {
    membership(task, today: today, nowInstant: SharedCoreValues.instant(now))
  }

  /// Loop-friendly overload that reuses a preformatted `nowInstant`.
  static func membership(_ task: SeptenaSharedCore.TaskSnapshot, today: String,
                         nowInstant: String) -> SeptenaSharedCore.TaskViewMembership? {
    try? taskViewMembership(task: task, today: today, now: nowInstant)
  }

  static func deadlineState(_ m: SeptenaSharedCore.TaskViewMembership?, hasDeadline: Bool) -> DeadlineState {
    switch m?.dueState {
    case "overdue": return .overdue
    case "dueToday": return .dueToday
    default:
      // An active task with a deadline and no due state has it in the future.
      return hasDeadline && (m?.matchesUpcoming == true || m?.upcomingDay != nil) ? .later : .none
    }
  }

  /// The deadline day when it is the only reason the task is on Today: on
  /// Today, a due state, no Today pin and no When date that has arrived.
  /// nil otherwise. The When picker names it (#1862).
  static func deadlineReasonDay(_ m: SeptenaSharedCore.TaskViewMembership?, deadline: String?,
                                scheduled: String?, pinned: Bool,
                                today: String = SeptenaDate.today) -> String? {
    guard let m, m.isOnToday, m.dueState != nil, !pinned,
          let deadline, !deadline.isEmpty else { return nil }
    if let scheduled, !scheduled.isEmpty, scheduled <= today { return nil }
    return deadline
  }

  static func snapshot(id: String, title: String, status: String, kind: String, area: String?,
                       project: String?, created: String?, createdAt: Date, scheduled: String?,
                       deadline: String?, deferredDeadline: String?, today: Bool, todaySetOn: String?, source: String?,
                       acknowledgedAt: Date?, starred: Bool, recurrence: Recurrence?,
                       deletedAt: String?, fadedAt: Date?, assignedToOther: Bool = false,
                       endState: String? = nil) -> SeptenaSharedCore.TaskSnapshot {
    snapshot(
      id: id, title: title, status: status, kind: kind, area: area, project: project,
      created: created, createdAt: createdAt, scheduled: scheduled, deadline: deadline,
      deferredDeadline: deferredDeadline, today: today, todaySetOn: todaySetOn, source: source,
      acknowledgedAt: acknowledgedAt, starred: starred,
      recurrenceUnit: recurrence?.unit.rawValue,
      recurrenceAfterCompletion: recurrence?.afterCompletion,
      deletedAt: deletedAt, fadedAt: fadedAt,
      assignedToOther: assignedToOther, endState: endState)
  }

  static func snapshot(id: String, title: String, status: String, kind: String, area: String?,
                       project: String?, created: String?, createdAt: Date, scheduled: String?,
                       deadline: String?, deferredDeadline: String?, today: Bool, todaySetOn: String?, source: String?,
                       acknowledgedAt: Date?, starred: Bool, recurrenceUnit: String?,
                       recurrenceAfterCompletion: Bool?,
                       deletedAt: String?, fadedAt: Date?, assignedToOther: Bool = false,
                       endState: String? = nil) -> SeptenaSharedCore.TaskSnapshot {
    SeptenaSharedCore.TaskSnapshot(
      id: id, title: title, status: status,
      kind: kind.isEmpty ? nil : kind,
      area: area, project: project, created: created,
      createdAt: createdAt == .distantPast ? nil : SharedCoreValues.instant(createdAt),
      scheduled: scheduled, deadline: deadline, deferredDeadline: deferredDeadline,
      today: today, todaySetOn: todaySetOn,
      source: source, acknowledgedAt: acknowledgedAt.map(SharedCoreValues.instant),
      starred: starred, recurrenceUnit: recurrenceUnit,
      deletedAt: deletedAt, fadedAt: fadedAt.map(SharedCoreValues.instant),
      startTime: nil, durationMinutes: nil, timeZone: nil,
      reminderAt: nil, reminderSnoozedUntil: nil, reminderDismissedAt: nil,
      recurrenceAfterCompletion: recurrenceAfterCompletion, recurrenceAnchorDate: nil,
      assignedToOther: assignedToOther, endState: endState)
  }
}

extension SeptenaTask {
  /// The core's answer for an editor draft of this task: does "Clear the When
  /// date" (A5) also clear the draft's deadline, because it has arrived and
  /// holds the task on Today (decision Q9)?
  func clearWhenDateClearsDeadline(scheduled: String?, deadline: String?, pinned: Bool) -> Bool {
    let draft = TaskListRules.snapshot(
      id: id, title: title, status: status.rawValue, kind: kind, area: area, project: project,
      created: created, createdAt: createdAt, scheduled: scheduled, deadline: deadline,
      deferredDeadline: deferredDeadline, today: pinned, todaySetOn: todaySetOn, source: source,
      acknowledgedAt: acknowledgedAt, starred: starred, recurrence: recurrence,
      deletedAt: deletedAt, fadedAt: fadedAt,
      assignedToOther: isAssignedToOther, endState: conversationEndState)
    let patch = try? SeptenaSharedCore.applyDateAction(
      task: draft, action: .clearWhenDate, today: SeptenaDate.today,
      now: SharedCoreValues.instant(Date()))
    return patch?.changed.contains("deadline") ?? false
  }

  /// Memoized membership lookup for `SeptenaTask`. Every row render reads
  /// 4–8 derived properties (`isOnToday`, `isOverdue`, `deadlineState`,
  /// `todayTenureFill`, `daysOnToday`, `showsArrivedToday`, `isInTodayInbox`,
  /// `isUpcoming`); caching by exact input fields + `today` (plus minute-rounded
  /// `now` only for unacknowledged MCP tasks) turns calls 2..N into ~50ns hash
  /// hits instead of crossing UniFFI each time.
  private struct MembershipKey: Hashable {
    let id: String
    let status: String
    let kind: String
    let area: String?
    let project: String?
    let created: String?
    let createdAtSec: Int
    let scheduled: String?
    let deadline: String?
    let deferredDeadline: String?
    let todayFlag: Bool
    let todaySetOn: String?
    let source: String?
    let acknowledged: Bool
    let starred: Bool
    let recurrenceUnit: String?
    let recurrenceAfterCompletion: Bool?
    let deletedAt: String?
    let faded: Bool
    let assignedToOther: Bool
    let endState: String?
    let today: String
    /// Only populated for unacknowledged MCP rows where `AgentCue.decayWindow`
    /// depends on wall-clock `now`; 0 for all other tasks.
    let nowMinute: Int
  }

  private struct MembershipCacheState {
    var today: String = ""
    var entries: [MembershipKey: SeptenaSharedCore.TaskViewMembership] = [:]
  }

  private static let membershipCache = OSAllocatedUnfairLock(initialState: MembershipCacheState())

  func listMembership(today: String = SeptenaDate.today,
                      now: Date = Date()) -> SeptenaSharedCore.TaskViewMembership? {
    let needsWallClock = source == TaskSource.mcp && acknowledgedAt == nil && createdAt != .distantPast
    let key = MembershipKey(
      id: id,
      status: status.rawValue,
      kind: kind,
      area: area,
      project: project,
      created: created,
      createdAtSec: createdAt == .distantPast ? 0 : Int(createdAt.timeIntervalSince1970),
      scheduled: scheduled,
      deadline: deadline,
      deferredDeadline: deferredDeadline,
      todayFlag: self.today,
      todaySetOn: todaySetOn,
      source: source,
      acknowledged: acknowledgedAt != nil,
      starred: starred,
      recurrenceUnit: recurrence?.unit.rawValue,
      recurrenceAfterCompletion: recurrence?.afterCompletion,
      deletedAt: deletedAt,
      faded: fadedAt != nil,
      assignedToOther: isAssignedToOther,
      endState: conversationEndState,
      today: today,
      nowMinute: needsWallClock ? Int(now.timeIntervalSince1970 / 60) : 0
    )
    if let hit = Self.membershipCache.withLock({ state -> SeptenaSharedCore.TaskViewMembership? in
      guard state.today == today else { return nil }
      return state.entries[key]
    }) {
      return hit
    }
    guard let result = TaskListRules.membership(
      TaskListRules.snapshot(
        id: id, title: title, status: status.rawValue, kind: kind, area: area, project: project,
        created: created, createdAt: createdAt, scheduled: scheduled, deadline: deadline,
        deferredDeadline: deferredDeadline, today: self.today, todaySetOn: todaySetOn, source: source, acknowledgedAt: acknowledgedAt,
        starred: starred, recurrence: recurrence, deletedAt: deletedAt, fadedAt: fadedAt,
        assignedToOther: isAssignedToOther, endState: conversationEndState),
      today: today, now: now) else { return nil }
    Self.membershipCache.withLock { state in
      if state.today != today || state.entries.count >= 2048 {
        state.entries.removeAll(keepingCapacity: true)
        state.today = today
      }
      state.entries[key] = result
    }
    return result
  }
}

extension TaskEntity {
  func listMembership(today: String = SeptenaDate.today,
                      now: Date = Date()) -> SeptenaSharedCore.TaskViewMembership? {
    listMembership(today: today, now: now, nowInstant: nil, projectShares: nil)
  }

  func listMembership(today: String,
                      now: Date,
                      nowInstant: String?,
                      projectShares: [String: ProjectShare]?) -> SeptenaSharedCore.TaskViewMembership? {
    let assignedOther: Bool
    if let assignedTo, !assignedTo.isEmpty {
      let share = projectShares != nil ? project.flatMap { projectShares?[$0] } : projectShare
      assignedOther = share.map { assignedTo != $0.me } ?? false
    } else {
      assignedOther = false
    }
    let validUnit = recurrenceUnit.flatMap { Recurrence.Unit(rawValue: $0)?.rawValue }
    let snapshot = TaskListRules.snapshot(
      id: id, title: title, status: statusRaw, kind: kind, area: area, project: project,
      created: created, createdAt: createdAt, scheduled: scheduled, deadline: deadline,
      deferredDeadline: deferredDeadline, today: self.today, todaySetOn: todaySetOn, source: source,
      acknowledgedAt: acknowledgedAt, starred: starred,
      recurrenceUnit: validUnit,
      recurrenceAfterCompletion: validUnit == nil ? nil : recurrenceAfterCompletion,
      deletedAt: deletedAt, fadedAt: fadedAt,
      assignedToOther: assignedOther, endState: conversationEndState)
    return TaskListRules.membership(snapshot, today: today,
                                    nowInstant: nowInstant ?? SharedCoreValues.instant(now))
  }
}

extension TaskEntity {
  /// The conversation's end state as the core reads it (`decomposed` makes
  /// an open task tracked, ADR 0066). nil when the task has no conversation,
  /// so a row without one never decodes JSON.
  var conversationEndState: String? {
    conversationJSON == nil ? nil : conversation.endState?.rawValue
  }
}

extension SeptenaTask {
  /// The conversation's end state as the core reads it (ADR 0066).
  var conversationEndState: String? { conversation.endState?.rawValue }

  /// The core's answer: an open task whose work goes on elsewhere
  /// (`endState = decomposed`, ADR 0066). It is in Review > Tracked and in no
  /// area or project list.
  /// A task with no end state skips the core call; the answer is the core's.
  var isTracked: Bool {
    conversation.endState != nil && (listMembership()?.isTracked ?? false)
  }
}

extension TaskEntity {
  /// The core's answer: this open task is tracked (ADR 0066). A row with no
  /// conversation skips the core call.
  var isTracked: Bool {
    conversationJSON != nil && (listMembership()?.isTracked ?? false)
  }
}
