import Foundation
import SeptenaSharedCore
import Testing

/// The editor's unsaved When, Today pin and deadline (`WhenDraft`), with the
/// real core as the judge of Clear and of the saved fields (#1666).
@Suite struct WhenDraftTests {
  private let today = Calendar.current.startOfDay(for: Date())

  private func day(_ offset: Int) -> Date {
    Calendar.current.date(byAdding: .day, value: offset, to: today)!
  }

  private func text(_ date: Date?) -> String? {
    guard let date else { return nil }
    let c = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
  }

  private func snapshot(_ d: WhenDraft, deferred: String? = nil) -> SeptenaSharedCore.TaskSnapshot {
    SeptenaSharedCore.TaskSnapshot(
      id: "t1", title: "Task", status: "open", kind: nil, area: "work", project: nil,
      created: text(day(-30)), createdAt: nil, scheduled: text(d.scheduled), deadline: text(d.deadline),
      deferredDeadline: deferred, today: d.onToday, todaySetOn: d.onToday ? text(day(-1)) : nil,
      source: "app", acknowledgedAt: nil, starred: false, recurrenceUnit: nil,
      deletedAt: nil, fadedAt: nil, startTime: nil, durationMinutes: nil, timeZone: nil,
      reminderAt: nil, reminderSnoozedUntil: nil, reminderDismissedAt: nil,
      recurrenceAfterCompletion: nil, recurrenceAnchorDate: nil,
      assignedToOther: false, endState: nil)
  }

  private func patch(_ action: SeptenaSharedCore.DateAction,
                     on task: SeptenaSharedCore.TaskSnapshot) throws -> SeptenaSharedCore.TaskDatePatch {
    try SeptenaSharedCore.applyDateAction(task: task, action: action, today: text(today)!,
                                          now: SharedCoreValues.instant(Date()))
  }

  /// Clear in the When picker, as `TaskDraft.clearWhen(editing:)` runs it.
  private func clear(_ draft: inout WhenDraft) throws {
    let takes = try patch(.clearWhenDate, on: snapshot(draft)).changed.contains("deadline")
    draft.clear(takesDeadline: takes)
  }

  /// The task after the save's actions ran on `stored`.
  private func save(_ draft: WhenDraft, from prior: WhenDraft,
                    onto stored: SeptenaSharedCore.TaskSnapshot? = nil) throws -> SeptenaSharedCore.TaskSnapshot {
    var task = stored ?? snapshot(prior)
    for action in draft.dateActions(from: prior) {
      let core: SeptenaSharedCore.DateAction
      switch action {
      case .putOnToday: core = .putOnToday(mode: .makeException)
      case .scheduleFor(let date): core = .scheduleFor(day: text(date)!, mode: .makeException)
      case .clearWhenDate: core = .clearWhenDate
      case .setDeadline(let date): core = .setDeadline(day: text(date))
      default:
        Issue.record("a draft never runs \(action)")
        continue
      }
      let fields = try patch(core, on: task).fields
      task.scheduled = fields.scheduled
      task.deadline = fields.deadline
      task.deferredDeadline = fields.deferredDeadline
      task.today = fields.today
      task.todaySetOn = fields.todaySetOn
    }
    return task
  }

  @Test func clearTakesAnArrivedDeadline() throws {
    for offset in [0, -2] {
      let prior = WhenDraft(deadline: day(offset))
      var draft = prior
      try clear(&draft)
      #expect(draft.deadline == nil)
      let saved = try save(draft, from: prior)
      #expect(saved.deadline == nil)
      #expect(saved.scheduled == nil)
      #expect(!saved.today)
    }
  }

  @Test func clearThenNewDayKeepsTheDeadline() throws {
    let prior = WhenDraft(deadline: day(-2))
    var draft = prior
    try clear(&draft)
    #expect(draft.deadline == nil)
    draft.setScheduled(day(3))
    #expect(draft.deadline == day(-2))
    let saved = try save(draft, from: prior)
    #expect(saved.scheduled == text(day(3)))
    #expect(saved.deadline == text(day(-2)))
    // Planned past the deadline, so it does not hold the task on Today (Q8).
    #expect(saved.deferredDeadline == text(day(-2)))
    #expect(!saved.today)
  }

  @Test func clearThenTodayKeepsTheDeadline() throws {
    for pickToday in [{ (d: inout WhenDraft) in d.setToday() },
                      { (d: inout WhenDraft) in d.setScheduled(Date()) }] {
      let prior = WhenDraft(deadline: day(-2))
      var draft = prior
      try clear(&draft)
      pickToday(&draft)
      let saved = try save(draft, from: prior)
      #expect(saved.today)
      #expect(saved.deadline == text(day(-2)))
    }
  }

  @Test func pinnedTask() throws {
    let prior = WhenDraft(onToday: true, deadline: day(-1))
    var draft = prior
    try clear(&draft)
    let cleared = try save(draft, from: prior)
    #expect(!cleared.today)
    #expect(cleared.deadline == nil)

    draft.setToday()
    let repinned = try save(draft, from: prior)
    #expect(repinned.today)
    #expect(repinned.deadline == text(day(-1)))
  }

  @Test func arrivedWhenDate() throws {
    let prior = WhenDraft(scheduled: day(-1), deadline: day(-2))
    var draft = prior
    try clear(&draft)
    let cleared = try save(draft, from: prior)
    #expect(cleared.scheduled == nil)
    #expect(cleared.deadline == nil)

    draft.setScheduled(day(1))
    let moved = try save(draft, from: prior)
    #expect(moved.scheduled == text(day(1)))
    #expect(moved.deadline == text(day(-2)))
  }

  @Test func laterDeadlineStays() throws {
    let prior = WhenDraft(scheduled: day(-1), deadline: day(5))
    var draft = prior
    try clear(&draft)
    #expect(draft.deadline == day(5))
    #expect(draft.dateActions(from: prior) == [.clearWhenDate])
    #expect(try save(draft, from: prior).deadline == text(day(5)))
  }

  /// The editor can save, stay open and save again against the same prior.
  @Test func newDayAfterASavedClearKeepsTheDeadline() throws {
    let prior = WhenDraft(deadline: day(-2))
    var draft = prior
    try clear(&draft)
    let stored = try save(draft, from: prior)
    draft.setScheduled(day(3))
    let saved = try save(draft, from: prior, onto: stored)
    #expect(saved.scheduled == text(day(3)))
    #expect(saved.deadline == text(day(-2)))
    #expect(!saved.today)
  }

  @Test func aDeadlineChosenAfterClearWins() throws {
    let prior = WhenDraft(deadline: day(-2))
    var same = prior
    try clear(&same)
    same.deadline = day(-2)
    #expect(try save(same, from: prior).deadline == text(day(-2)))

    var other = prior
    try clear(&other)
    other.deadline = day(4)
    other.setScheduled(day(1))
    #expect(try save(other, from: prior).deadline == text(day(4)))
  }

  @Test func anUntouchedDraftRunsNothing() {
    let prior = WhenDraft(onToday: true, scheduled: nil, deadline: day(-1))
    #expect(prior.dateActions(from: prior).isEmpty)
  }
}
