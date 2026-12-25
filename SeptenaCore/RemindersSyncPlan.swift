import CryptoKit
import Foundation

// Two-way sync with Apple Reminders lists (#1352, docs/REMINDERS_SYNC_SPEC.md).
//
// This file is the pure part: the field mapping, the repeat-rule mapping, the
// per-field merge and the planner that decides what each pass does. It
// imports no EventKit, so SeptenaCoreTests runs it with plain values. `RemindersSync.swift` reads EventKit and the local store,
// calls `RemindersSyncPlanner.plan`, and runs each action through the task
// mutators.
//
// Apple platforms only: Reminders has no API outside EventKit. The other
// platforms get the Google Tasks connector (AGENTS.md "Same behavior on every
// platform", platform API exception).

// MARK: - Repeat rules

/// A repeat rule in the shape Septena can hold (`Recurrence`, fixed schedule).
struct RemindersRepeat: Codable, Hashable, Sendable {
  enum Unit: String, Codable, Hashable, Sendable { case day, week, month, year }
  var unit: Unit
  var interval: Int
  /// 1 = Sunday ... 7 = Saturday. EventKit and Septena number days the same way.
  var weekdays: [Int]? = nil
  /// 1...31, or -1 for the last day of the month.
  var monthDay: Int? = nil
  /// With `ordinalWeekday`: 1...4, or -1 for the last one ("last Friday").
  var ordinal: Int? = nil
  var ordinalWeekday: Int? = nil

  init(unit: Unit, interval: Int = 1, weekdays: [Int]? = nil, monthDay: Int? = nil,
       ordinal: Int? = nil, ordinalWeekday: Int? = nil) {
    self.unit = unit
    self.interval = max(1, interval)
    let days = weekdays.map { Array(Set($0.filter { (1...7).contains($0) })).sorted() }
    self.weekdays = (days?.isEmpty ?? true) ? nil : days
    self.monthDay = monthDay
    if let ordinal, let ordinalWeekday {
      self.ordinal = ordinal
      self.ordinalWeekday = ordinalWeekday
    } else {
      self.ordinal = nil
      self.ordinalWeekday = nil
    }
  }
}

/// An EventKit recurrence rule as plain values (`EKRecurrenceRule`).
struct RemindersRuleValue: Codable, Hashable, Sendable {
  enum Frequency: String, Codable, Hashable, Sendable { case daily, weekly, monthly, yearly }
  struct DayOfWeek: Codable, Hashable, Sendable {
    /// 1 = Sunday ... 7 = Saturday.
    var weekday: Int
    /// 0 = every week; 1...5 or -1...-5 = that week of the month.
    var weekNumber: Int = 0
  }
  var frequency: Frequency
  var interval: Int = 1
  var daysOfWeek: [DayOfWeek]? = nil
  var daysOfMonth: [Int]? = nil
  var monthsOfYear: [Int]? = nil
  var weeksOfYear: [Int]? = nil
  var daysOfYear: [Int]? = nil
  var setPositions: [Int]? = nil
  /// True when the rule stops on a date or after a count. Septena has no end.
  var hasEnd: Bool = false
}

enum RemindersRepeatMapping {
  /// Reminders rules in Septena's shape. `kept` is true when Septena cannot
  /// hold the rules exactly (interop rule `recurrence-kept`): the task then
  /// repeats with the nearest rule Septena has, and the sync leaves the rule
  /// in Reminders as written until the person changes the repeat in Septena.
  static func septena(from rules: [RemindersRuleValue]) -> (rule: RemindersRepeat?, kept: Bool) {
    guard let first = rules.first else { return (nil, false) }
    let exact = rules.count == 1 ? exactRule(first) : nil
    if let exact { return (exact, false) }
    return (nearest(first), true)
  }

  /// The EventKit rule for a Septena repeat. Every `RemindersRepeat` has one.
  static func rule(from repeatRule: RemindersRepeat) -> RemindersRuleValue {
    var value = RemindersRuleValue(frequency: frequency(repeatRule.unit), interval: repeatRule.interval)
    switch repeatRule.unit {
    case .day:
      break
    case .week:
      value.daysOfWeek = repeatRule.weekdays?.map { .init(weekday: $0) }
    case .month, .year:
      if let ordinal = repeatRule.ordinal, let weekday = repeatRule.ordinalWeekday {
        value.daysOfWeek = [.init(weekday: weekday, weekNumber: ordinal)]
      } else if let day = repeatRule.monthDay, repeatRule.unit == .month {
        value.daysOfMonth = [day]
      }
    }
    return value
  }

  private static func exactRule(_ r: RemindersRuleValue) -> RemindersRepeat? {
    guard !r.hasEnd, r.interval >= 1,
          r.weeksOfYear?.isEmpty ?? true, r.daysOfYear?.isEmpty ?? true,
          r.setPositions?.isEmpty ?? true else { return nil }
    let days = r.daysOfWeek ?? []
    let monthDays = r.daysOfMonth ?? []
    let months = r.monthsOfYear ?? []
    switch r.frequency {
    case .daily:
      guard days.isEmpty, monthDays.isEmpty, months.isEmpty else { return nil }
      return RemindersRepeat(unit: .day, interval: r.interval)
    case .weekly:
      guard monthDays.isEmpty, months.isEmpty,
            days.allSatisfy({ $0.weekNumber == 0 && (1...7).contains($0.weekday) }) else { return nil }
      return RemindersRepeat(unit: .week, interval: r.interval,
                             weekdays: days.isEmpty ? nil : days.map(\.weekday))
    case .monthly:
      guard months.isEmpty else { return nil }
      return monthShape(unit: .month, interval: r.interval, days: days, monthDays: monthDays)
    case .yearly:
      // A yearly rule repeats on the start date's month. One named month is
      // that month; Septena reads it from the date, so it holds the rule.
      // A day inside the month (monthDay) has no yearly form in Septena.
      guard months.count <= 1, monthDays.isEmpty else { return nil }
      return monthShape(unit: .year, interval: r.interval, days: days, monthDays: [])
    }
  }

  private static func monthShape(unit: RemindersRepeat.Unit, interval: Int,
                                 days: [RemindersRuleValue.DayOfWeek],
                                 monthDays: [Int]) -> RemindersRepeat? {
    switch (days.count, monthDays.count) {
    case (0, 0):
      return RemindersRepeat(unit: unit, interval: interval)
    case (0, 1):
      let day = monthDays[0]
      guard day == -1 || (1...31).contains(day) else { return nil }
      return RemindersRepeat(unit: unit, interval: interval, monthDay: day)
    case (1, 0):
      let d = days[0]
      guard (1...7).contains(d.weekday), d.weekNumber == -1 || (1...4).contains(d.weekNumber) else { return nil }
      return RemindersRepeat(unit: unit, interval: interval, ordinal: d.weekNumber, ordinalWeekday: d.weekday)
    default:
      return nil
    }
  }

  private static func nearest(_ r: RemindersRuleValue) -> RemindersRepeat {
    let unit: RemindersRepeat.Unit
    switch r.frequency {
    case .daily: unit = .day
    case .weekly: unit = .week
    case .monthly: unit = .month
    case .yearly: unit = .year
    }
    return RemindersRepeat(unit: unit, interval: r.interval)
  }

  private static func frequency(_ unit: RemindersRepeat.Unit) -> RemindersRuleValue.Frequency {
    switch unit {
    case .day: return .daily
    case .week: return .weekly
    case .month: return .monthly
    case .year: return .yearly
    }
  }
}

// MARK: - Fields

/// The values the sync keeps in step, in one shape for both sides. The
/// mapping follows `registry/interop.json` (the VTODO column: EventKit is
/// VTODO underneath). Tags, checklists, headings, alarms and duration have no
/// EventKit home here and are not synced.
struct RemindersSyncFields: Codable, Hashable, Sendable {
  enum Field: String, Codable, CaseIterable, Hashable, Sendable {
    case title, notes, day, time, done, starred, repeatRule, link
  }

  var title: String
  /// nil for empty or blank notes.
  var notes: String?
  /// `YYYY-MM-DD`: the reminder's due day, the task's `scheduled` day.
  var day: String?
  /// `HH:mm`: the due time, the task's `startTime`. nil without a day.
  var time: String?
  /// Reminder completed; task done, cancelled or otherwise closed.
  var done: Bool
  /// Reminder priority high (1...4); task starred.
  var starred: Bool
  var repeatRule: RemindersRepeat?
  /// The reference key of the reminder's URL (`url:…`, `issue:…`); the
  /// task's first `about` reference that has a web address.
  var link: String?

  init(title: String, notes: String? = nil, day: String? = nil, time: String? = nil,
       done: Bool = false, starred: Bool = false, repeatRule: RemindersRepeat? = nil,
       link: String? = nil) {
    self.title = title
    let trimmed = notes?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    self.notes = trimmed.isEmpty ? nil : notes
    self.day = day
    self.time = day == nil ? nil : time
    self.done = done
    self.starred = starred
    self.repeatRule = repeatRule
    self.link = link
  }

  func differs(from other: RemindersSyncFields, in field: Field) -> Bool {
    switch field {
    case .title: return title != other.title
    case .notes: return notes != other.notes
    case .day: return day != other.day
    case .time: return time != other.time
    case .done: return done != other.done
    case .starred: return starred != other.starred
    case .repeatRule: return repeatRule != other.repeatRule
    case .link: return link != other.link
    }
  }

  mutating func copy(_ field: Field, from other: RemindersSyncFields) {
    switch field {
    case .title: title = other.title
    case .notes: notes = other.notes
    case .day: day = other.day
    case .time: time = other.time
    case .done: done = other.done
    case .starred: starred = other.starred
    case .repeatRule: repeatRule = other.repeatRule
    case .link: link = other.link
    }
  }
}

/// EventKit priority: 0 none, 1...4 high, 5 medium, 6...9 low.
enum RemindersPriority {
  static func isStarred(_ priority: Int) -> Bool { (1...4).contains(priority) }

  /// The priority to write. Starring sets high (1). Unstarring clears a high
  /// priority and keeps a medium or low one the person set in Reminders.
  static func priority(starred: Bool, current: Int) -> Int {
    if starred { return isStarred(current) ? current : 1 }
    return isStarred(current) ? 0 : current
  }
}

// MARK: - Merge

/// Last writer wins, per field. `base` is what both sides held after the
/// last pass. A field that changed on one side only goes to the other side.
/// A field that changed on both sides takes the newer side: the reminder's
/// `lastModifiedDate` against the task's last change (`touchedAt`, or the
/// server stamp when newer). A tie goes to Septena. With no base (a link
/// made by the identity key) every differing field is a both-sides change.
enum RemindersFieldMerge {
  struct Result: Equatable {
    var toTask: [RemindersSyncFields.Field] = []
    var toReminder: [RemindersSyncFields.Field] = []
    var merged: RemindersSyncFields
  }

  static func merge(base: RemindersSyncFields?,
                    reminder: RemindersSyncFields,
                    task: RemindersSyncFields,
                    reminderModified: Date?,
                    taskModified: Date?) -> Result {
    var result = Result(merged: task)
    let reminderNewer = (reminderModified ?? .distantPast) > (taskModified ?? .distantPast)
    for field in RemindersSyncFields.Field.allCases where reminder.differs(from: task, in: field) {
      let reminderChanged = base.map { reminder.differs(from: $0, in: field) } ?? true
      let taskChanged = base.map { task.differs(from: $0, in: field) } ?? true
      let takeReminder: Bool
      switch (reminderChanged, taskChanged) {
      case (true, false): takeReminder = true
      case (false, true): takeReminder = false
      default: takeReminder = reminderNewer
      }
      if takeReminder {
        result.merged.copy(field, from: reminder)
        result.toTask.append(field)
      } else {
        result.toReminder.append(field)
      }
    }
    return result
  }
}

// MARK: - Plan

/// One Reminders list kept in step with one Septena place.
struct RemindersPairing: Codable, Hashable, Sendable {
  /// `EKCalendar.calendarIdentifier`. Per device.
  var listID: String
  /// The project, or nil for the Inbox (the "no project" pairing).
  var projectID: String?
  /// The list's name when it was paired, for the reference snapshot and the
  /// paused note.
  var listTitle: String
}

/// One reminder linked to one task, with what both held after the last pass.
struct RemindersSyncRecord: Codable, Hashable, Sendable {
  var taskID: String
  /// `calendarItemIdentifier`: stable on this device.
  var reminderID: String
  /// `calendarItemExternalIdentifier`: the same on every device. The task's
  /// identity key is `reminders:<externalID>`.
  var externalID: String?
  var listID: String
  var base: RemindersSyncFields
}

enum RemindersSyncPlanner {
  static let keyPrefix = "reminders:"

  static func key(externalID: String) -> String { keyPrefix + externalID }

  /// The id of the task a reminder becomes. Every device makes the same id
  /// from the same reminder, so two devices that import it before either has
  /// the other's task write one row, not two (#1856). The same idea as
  /// `Recurrence.occurrenceID`.
  static func taskID(externalID: String) -> String {
    let digest = SHA256.hash(data: Data(key(externalID: externalID).utf8))
    return "rem-" + digest.prefix(8).map { String(format: "%02x", $0) }.joined()
  }

  struct ReminderItem: Hashable, Sendable {
    var id: String
    var externalID: String?
    var listID: String
    var fields: RemindersSyncFields
    var modified: Date?
  }

  struct TaskItem: Hashable, Sendable {
    enum State: Hashable, Sendable { case open, closed, trashed }
    var id: String
    var projectID: String?
    var fields: RemindersSyncFields
    var modified: Date?
    var state: State
    /// The repeat series. A completed repeating task hands its link to the
    /// next open task of its series.
    var seriesID: String?
    var repeating: Bool
    /// `reminders:` keys among the task's references.
    var reminderKeys: Set<String> = []
    /// Creation order, to pick the next task of a series.
    var created: Date = .distantPast
  }

  /// Where a linked reminder went when the paired lists no longer hold it.
  enum Whereabouts: Hashable, Sendable {
    /// EventKit has no reminder with this id: deleted in Reminders.
    case gone
    /// In a list that is not paired: moved out of the list.
    case elsewhere
    /// Not known this pass (a read failed). Nothing happens.
    case unknown
  }

  struct Input {
    /// Active pairings only. A paused pairing (its list or project is gone)
    /// is left out, with its records.
    var pairings: [RemindersPairing]
    var records: [RemindersSyncRecord]
    /// Every reminder in the paired lists.
    var reminders: [ReminderItem]
    /// The tasks in paired places, the linked tasks and their series.
    var tasks: [TaskItem]
    /// For each record whose reminder is not in `reminders`.
    var whereabouts: [String: Whereabouts] = [:]
    /// Reminders the one-way Inbox import already took or the person ignored.
    /// They are never imported again.
    var skippedReminderIDs: Set<String> = []
  }

  enum Action: Equatable {
    /// A new reminder: make its task in `projectID` (nil = Inbox).
    case createTask(reminderID: String, listID: String, projectID: String?)
    /// A new task in a paired project: make its reminder in `listID`.
    case createReminder(taskID: String, listID: String)
    /// Write `toTask` fields to the task and `toReminder` fields to the
    /// reminder (values from `record.base`), move what moved, then keep
    /// `record` in place of `replacing` (nil for a new link).
    case update(record: RemindersSyncRecord,
                toTask: [RemindersSyncFields.Field],
                toReminder: [RemindersSyncFields.Field],
                moveTaskTo: String??,
                moveReminderTo: String?,
                replacing: RemindersSyncRecord?)
    /// Deleted in Reminders: the task goes to the trash (interop rule
    /// `delete-is-trash`). The record goes.
    case trashTask(taskID: String, record: RemindersSyncRecord)
    /// Deleted in Septena, or moved out of the paired places: the reminder
    /// goes. The record goes.
    case deleteReminder(reminderID: String, record: RemindersSyncRecord)
    /// The link ends and both items stay as they are.
    case unlink(RemindersSyncRecord)
  }

  static func plan(_ input: Input) -> [Action] {
    let pairingByList = Dictionary(input.pairings.map { ($0.listID, $0) }, uniquingKeysWith: { a, _ in a })
    let pairingByPlace = Dictionary(input.pairings.map { (place($0.projectID), $0) }, uniquingKeysWith: { a, _ in a })
    let remindersByID = Dictionary(input.reminders.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    var remindersByExternal: [String: ReminderItem] = [:]
    for r in input.reminders { if let ext = r.externalID, remindersByExternal[ext] == nil { remindersByExternal[ext] = r } }
    let tasksByID = Dictionary(input.tasks.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })

    var claimedReminders = Set<String>()
    var claimedTasks = Set(input.records.map(\.taskID))
    var actions: [Action] = []

    for record in input.records where pairingByList[record.listID] != nil {
      var current = record
      var task = tasksByID[record.taskID]

      // A completed repeating task hands the link to the next open task of
      // its series, so the reminder moves to the next date instead of a
      // second reminder being made for the new task.
      if let t = task, t.state == .closed, t.repeating, let series = t.seriesID,
         let next = input.tasks
           .filter({ $0.seriesID == series && $0.state == .open && $0.id != t.id && !claimedTasks.contains($0.id) })
           .min(by: { $0.created < $1.created }) {
        claimedTasks.insert(next.id)
        current.taskID = next.id
        task = next
      }

      let reminder = remindersByID[record.reminderID]
        ?? record.externalID.flatMap { remindersByExternal[$0] }

      guard let reminder else {
        switch input.whereabouts[record.reminderID] ?? .unknown {
        case .unknown:
          break
        case .elsewhere:
          actions.append(.unlink(record))
        case .gone:
          if let task, task.state == .open {
            actions.append(.trashTask(taskID: task.id, record: record))
          } else if task != nil {
            // A completed or trashed task stays where it is: clearing
            // completed reminders must not empty the Logbook.
            actions.append(.unlink(record))
          }
          // A missing task row is not evidence of anything (a sign-out, a
          // read that came back short): keep the record and wait.
        }
        continue
      }
      claimedReminders.insert(reminder.id)
      current.reminderID = reminder.id
      if current.externalID == nil { current.externalID = reminder.externalID }

      // Fail closed: no task row is never read as a delete.
      guard let task else { continue }
      if task.state == .trashed {
        actions.append(.deleteReminder(reminderID: reminder.id, record: record))
        continue
      }

      var moveTaskTo: String?? = nil
      var moveReminderTo: String? = nil
      if reminder.listID != record.listID, let target = pairingByList[reminder.listID] {
        // Moved between paired lists in Reminders.
        if task.projectID != target.projectID { moveTaskTo = .some(target.projectID) }
        current.listID = reminder.listID
      } else if let target = pairingByPlace[place(task.projectID)] {
        if target.listID != reminder.listID {
          // Moved between paired projects in Septena.
          moveReminderTo = target.listID
          current.listID = target.listID
        }
      } else {
        // Moved out of every paired place in Septena: the task lives on, the
        // reminder leaves the list.
        actions.append(.deleteReminder(reminderID: reminder.id, record: record))
        continue
      }

      let merge = RemindersFieldMerge.merge(base: record.base, reminder: reminder.fields,
                                            task: task.fields,
                                            reminderModified: reminder.modified,
                                            taskModified: task.modified)
      current.base = merge.merged
      if current != record || !merge.toTask.isEmpty || !merge.toReminder.isEmpty
          || moveTaskTo != nil || moveReminderTo != nil {
        actions.append(.update(record: current, toTask: merge.toTask, toReminder: merge.toReminder,
                               moveTaskTo: moveTaskTo, moveReminderTo: moveReminderTo,
                               replacing: record))
      }
    }

    // Reminders with no record: link by the identity key, or import.
    var keyed: [String: TaskItem] = [:]
    for t in input.tasks where t.state != .trashed {
      for key in t.reminderKeys where keyed[key] == nil || t.state == .open { keyed[key] = t }
    }
    for reminder in input.reminders where !claimedReminders.contains(reminder.id) {
      guard let pairing = pairingByList[reminder.listID],
            !input.skippedReminderIDs.contains(reminder.id),
            let ext = reminder.externalID else { continue }
      if let task = keyed[key(externalID: ext)], !claimedTasks.contains(task.id) {
        // Another device made the link (duplicate check, ADR 0031).
        claimedTasks.insert(task.id)
        claimedReminders.insert(reminder.id)
        let merge = RemindersFieldMerge.merge(base: nil, reminder: reminder.fields, task: task.fields,
                                              reminderModified: reminder.modified,
                                              taskModified: task.modified)
        let record = RemindersSyncRecord(taskID: task.id, reminderID: reminder.id, externalID: ext,
                                         listID: reminder.listID, base: merge.merged)
        let moveTaskTo: String?? = task.projectID == pairing.projectID ? nil : .some(pairing.projectID)
        actions.append(.update(record: record, toTask: merge.toTask, toReminder: merge.toReminder,
                               moveTaskTo: moveTaskTo, moveReminderTo: nil, replacing: nil))
        continue
      }
      // A completed reminder with no task stays in Reminders only: pairing a
      // list does not fill the Logbook with its history.
      guard !reminder.fields.done else { continue }
      claimedReminders.insert(reminder.id)
      actions.append(.createTask(reminderID: reminder.id, listID: reminder.listID, projectID: pairing.projectID))
    }

    // Open tasks in a paired project with no reminder. The Inbox pairing
    // sends nothing new to Reminders: it is a capture path into Septena.
    // A task with a `reminders:` key has a reminder on another device or had
    // one; making a second one would duplicate it.
    for task in input.tasks where task.state == .open && !claimedTasks.contains(task.id) && task.reminderKeys.isEmpty {
      guard let projectID = task.projectID, let pairing = pairingByPlace[place(projectID)] else { continue }
      claimedTasks.insert(task.id)
      actions.append(.createReminder(taskID: task.id, listID: pairing.listID))
    }
    return actions
  }

  /// A dictionary key for a place: the project id, or "" for the Inbox.
  private static func place(_ projectID: String?) -> String { projectID ?? "" }
}
