import Foundation

/// The When date, Today pin and deadline of a task editor's unsaved draft, and
/// the date actions its save runs (docs/TASK_DATES_SPEC.md §4). Clear can take
/// the deadline too (A5, Q9). Nothing is written before the save, so a day
/// picked after Clear puts that deadline back.
struct WhenDraft: Equatable {
  var onToday: Bool
  var scheduled: Date?
  /// A deadline the user picks or removes replaces the one Clear took.
  var deadline: Date? {
    didSet { heldDeadline = nil }
  }
  /// The deadline that Clear took from the draft, until a day is picked.
  private(set) var heldDeadline: Date? = nil
  /// Clear took a deadline at some point in this edit. An autosave can have
  /// written that, so the save writes both When and the deadline again.
  private(set) var clearTookDeadline = false

  init(onToday: Bool = false, scheduled: Date? = nil, deadline: Date? = nil) {
    self.onToday = onToday
    self.scheduled = scheduled
    self.deadline = deadline
  }

  mutating func setToday() {
    onToday = true
    scheduled = nil
    restoreDeadline()
  }

  mutating func setScheduled(_ date: Date) {
    let day = Calendar.current.startOfDay(for: date)
    if Calendar.current.isDateInToday(day) { return setToday() }
    onToday = false
    scheduled = day
    restoreDeadline()
  }

  /// `takesDeadline` is the core's answer: the deadline has arrived and holds
  /// the task on Today.
  mutating func clear(takesDeadline: Bool) {
    onToday = false
    scheduled = nil
    guard takesDeadline, let taken = deadline else { return }
    deadline = nil
    heldDeadline = taken
    clearTookDeadline = true
  }

  private mutating func restoreDeadline() {
    if let heldDeadline { deadline = heldDeadline }
  }

  // MARK: - Save

  /// Scheduling for *today* (or the explicit Today toggle) pins the `today`
  /// flag and clears the stored date; another day stores the date.
  private var isScheduledToday: Bool {
    scheduled.map { Calendar.current.isDateInToday($0) } ?? false
  }
  var pinToday: Bool { onToday || isScheduledToday }
  var storedScheduled: Date? { isScheduledToday ? nil : scheduled }

  /// The actions that take the task from `prior` to this draft, in the order
  /// to run them. Each sees the fields the one before it wrote.
  func dateActions(from prior: WhenDraft) -> [TaskDateAction] {
    let when: TaskDateAction
    if pinToday {
      when = .putOnToday
    } else if let storedScheduled {
      when = .scheduleFor(storedScheduled)
    } else {
      when = .clearWhenDate
    }
    if clearTookDeadline {
      // With a day, the deadline goes first: the day then decides if that
      // deadline still holds the task on Today (Q8). Without one, A5 goes
      // first, so it cannot delete a deadline picked after Clear.
      return when == .clearWhenDate ? [when, .setDeadline(deadline)] : [.setDeadline(deadline), when]
    }
    var actions: [TaskDateAction] = []
    if storedScheduled != prior.storedScheduled || pinToday != prior.pinToday { actions.append(when) }
    if deadline != prior.deadline { actions.append(.setDeadline(deadline)) }
    return actions
  }
}
