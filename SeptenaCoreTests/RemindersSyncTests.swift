import Foundation
import Testing

/// The two-way Reminders sync's pure part (`SeptenaCore/RemindersSyncPlan.swift`,
/// #1352): the golden vectors in `SeptenaCoreTests/Fixtures/apple-reminders-sync.json`
/// and the planner's rules against fakes. No EventKit here.
@Suite struct RemindersSyncTests {
  // MARK: - Fixture

  private struct Fixture: Decodable {
    struct Day: Decodable { let weekday: Int; let weekNumber: Int? }
    struct Rule: Decodable {
      let frequency: String
      let interval: Int?
      let daysOfWeek: [Day]?
      let daysOfMonth: [Int]?
      let monthsOfYear: [Int]?
      let setPositions: [Int]?
      let hasEnd: Bool?
      var value: RemindersRuleValue {
        RemindersRuleValue(frequency: .init(rawValue: frequency)!, interval: interval ?? 1,
                           daysOfWeek: daysOfWeek?.map { .init(weekday: $0.weekday, weekNumber: $0.weekNumber ?? 0) },
                           daysOfMonth: daysOfMonth, monthsOfYear: monthsOfYear,
                           setPositions: setPositions, hasEnd: hasEnd ?? false)
      }
    }
    struct Repeat: Decodable {
      let unit: String
      let interval: Int
      let weekdays: [Int]?
      let monthDay: Int?
      let ordinal: Int?
      let ordinalWeekday: Int?
      var value: RemindersRepeat {
        RemindersRepeat(unit: .init(rawValue: unit)!, interval: interval, weekdays: weekdays,
                        monthDay: monthDay, ordinal: ordinal, ordinalWeekday: ordinalWeekday)
      }
    }
    struct Fields: Decodable {
      let title: String
      let notes: String?
      let day: String?
      let time: String?
      let done: Bool?
      let starred: Bool?
      var value: RemindersSyncFields {
        RemindersSyncFields(title: title, notes: notes, day: day, time: time,
                            done: done ?? false, starred: starred ?? false)
      }
    }
    struct RepeatFrom: Decodable { let name: String; let rules: [Rule]; let expected: Repeat?; let kept: Bool }
    struct RepeatTo: Decodable { let name: String; let `repeat`: Repeat; let expected: Rule }
    struct Priority: Decodable { let name: String; let priority: Int; let starred: Bool }
    struct PriorityWrite: Decodable { let name: String; let starred: Bool; let current: Int; let expected: Int }
    struct Merge: Decodable {
      let name: String
      let base: Fields?
      let reminder: Fields
      let task: Fields
      let reminderModified: Date
      let taskModified: Date
      let toTask: [String]
      let toReminder: [String]
      let merged: Fields
    }
    let repeatFromReminders: [RepeatFrom]
    let repeatToReminders: [RepeatTo]
    let priority: [Priority]
    let priorityWrite: [PriorityWrite]
    let merge: [Merge]
  }

  private static func fixture() throws -> Fixture {
    let url = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .appendingPathComponent("Fixtures/apple-reminders-sync.json")
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .iso8601
    return try decoder.decode(Fixture.self, from: Data(contentsOf: url))
  }

  // MARK: - Vectors

  @Test func repeatFromReminders() throws {
    for c in try Self.fixture().repeatFromReminders {
      let actual = RemindersRepeatMapping.septena(from: c.rules.map(\.value))
      #expect(actual.rule == c.expected?.value, "\(c.name)")
      #expect(actual.kept == c.kept, "\(c.name)")
    }
  }

  @Test func repeatToReminders() throws {
    for c in try Self.fixture().repeatToReminders {
      #expect(RemindersRepeatMapping.rule(from: c.repeat.value) == c.expected.value, "\(c.name)")
      // Every rule Septena writes reads back as the same rule, not kept.
      let back = RemindersRepeatMapping.septena(from: [c.expected.value])
      #expect(back.rule == c.repeat.value && !back.kept, "\(c.name) round trip")
    }
  }

  @Test func priority() throws {
    let f = try Self.fixture()
    for c in f.priority { #expect(RemindersPriority.isStarred(c.priority) == c.starred, "\(c.name)") }
    for c in f.priorityWrite {
      #expect(RemindersPriority.priority(starred: c.starred, current: c.current) == c.expected, "\(c.name)")
    }
  }

  @Test func merge() throws {
    for c in try Self.fixture().merge {
      let r = RemindersFieldMerge.merge(base: c.base?.value, reminder: c.reminder.value, task: c.task.value,
                                        reminderModified: c.reminderModified, taskModified: c.taskModified)
      #expect(r.toTask.map(\.rawValue) == c.toTask, "\(c.name) toTask")
      #expect(r.toReminder.map(\.rawValue) == c.toReminder, "\(c.name) toReminder")
      #expect(r.merged == c.merged.value, "\(c.name) merged")
    }
  }

  // MARK: - Planner

  private typealias P = RemindersSyncPlanner
  private let list = RemindersPairing(listID: "L1", projectID: "P1", listTitle: "Groceries")
  private let inbox = RemindersPairing(listID: "L0", projectID: nil, listTitle: "Inbox")

  private func reminder(_ id: String, list: String = "L1", title: String = "Milk", done: Bool = false,
                        modified: Date? = nil) -> P.ReminderItem {
    P.ReminderItem(id: id, externalID: "X" + id, listID: list,
                   fields: RemindersSyncFields(title: title, done: done), modified: modified)
  }

  private func task(_ id: String, project: String? = "P1", title: String = "Milk",
                    state: P.TaskItem.State = .open, series: String? = nil, keys: Set<String> = [],
                    created: Date = .distantPast) -> P.TaskItem {
    P.TaskItem(id: id, projectID: project, fields: RemindersSyncFields(title: title, done: state == .closed),
               modified: nil, state: state, seriesID: series, repeating: series != nil,
               reminderKeys: keys, created: created)
  }

  private func record(task: String, reminder: String, list: String = "L1", title: String = "Milk") -> RemindersSyncRecord {
    RemindersSyncRecord(taskID: task, reminderID: reminder, externalID: "X" + reminder, listID: list,
                        base: RemindersSyncFields(title: title))
  }

  @Test func newReminderMakesATaskInThePairedProject() {
    let actions = P.plan(.init(pairings: [list], records: [], reminders: [reminder("r1")], tasks: []))
    #expect(actions == [.createTask(reminderID: "r1", listID: "L1", projectID: "P1")])
  }

  @Test func completedReminderWithNoTaskIsNotImported() {
    let actions = P.plan(.init(pairings: [list], records: [], reminders: [reminder("r1", done: true)], tasks: []))
    #expect(actions.isEmpty)
  }

  @Test func earlierInboxImportIsNeverImportedAgain() {
    var input = P.Input(pairings: [inbox], records: [], reminders: [reminder("r1", list: "L0")], tasks: [])
    input.skippedReminderIDs = ["r1"]
    #expect(P.plan(input).isEmpty)
  }

  @Test func everyDeviceMakesTheSameTaskID() {
    // Two devices that import one reminder write one row (#1856). The value is
    // fixed: a new one would import every kept reminder a second time.
    let id = P.taskID(externalID: "7A1F0C52-1C1B-4B0E-9B63-0D5B8E6F2A11")
    #expect(id == "rem-f8d65589f26f268a")
    #expect(P.taskID(externalID: "7A1F0C52-1C1B-4B0E-9B63-0D5B8E6F2A12") != id)
  }

  @Test func identityKeyLinksInsteadOfDuplicating() {
    // Another device made the task; its `reminders:` key arrived by sync.
    let t = task("t1", keys: [P.key(externalID: "Xr1")])
    let actions = P.plan(.init(pairings: [list], records: [], reminders: [reminder("r1")], tasks: [t]))
    #expect(actions.count == 1)
    guard case .update(let rec, let toTask, let toReminder, let moveTaskTo, _, _) = actions.first else {
      Issue.record("expected a link"); return
    }
    #expect(rec.taskID == "t1" && rec.reminderID == "r1")
    #expect(toTask.isEmpty && toReminder.isEmpty && moveTaskTo == nil)
  }

  @Test func newTaskInPairedProjectMakesAReminder() {
    let actions = P.plan(.init(pairings: [list], records: [], reminders: [], tasks: [task("t1")]))
    #expect(actions == [.createReminder(taskID: "t1", listID: "L1")])
  }

  @Test func inboxPairingSendsNoNewTasksToReminders() {
    let actions = P.plan(.init(pairings: [inbox], records: [], reminders: [], tasks: [task("t1", project: nil)]))
    #expect(actions.isEmpty)
  }

  @Test func taskWithAReminderKeyIsNotExportedAgain() {
    let t = task("t1", keys: [P.key(externalID: "Xgone")])
    #expect(P.plan(.init(pairings: [list], records: [], reminders: [], tasks: [t])).isEmpty)
  }

  @Test func deletedInRemindersTrashesAnOpenTask() {
    var input = P.Input(pairings: [list], records: [record(task: "t1", reminder: "r1")], reminders: [], tasks: [task("t1")])
    input.whereabouts = ["r1": .gone]
    #expect(P.plan(input) == [.trashTask(taskID: "t1", record: input.records[0])])
  }

  @Test func deletedInRemindersKeepsADoneTask() {
    var input = P.Input(pairings: [list], records: [record(task: "t1", reminder: "r1")], reminders: [],
                        tasks: [task("t1", state: .closed)])
    input.whereabouts = ["r1": .gone]
    #expect(P.plan(input) == [.unlink(input.records[0])])
  }

  @Test func unknownWhereaboutsDoNothing() {
    let input = P.Input(pairings: [list], records: [record(task: "t1", reminder: "r1")], reminders: [], tasks: [task("t1")])
    #expect(P.plan(input).isEmpty)
  }

  @Test func missingTaskRowIsNeverADelete() {
    // A sign-out or a short read empties the store: the reminder must stay.
    let input = P.Input(pairings: [list], records: [record(task: "t1", reminder: "r1")],
                        reminders: [reminder("r1")], tasks: [])
    #expect(P.plan(input).isEmpty)
  }

  @Test func trashedInSeptenaDeletesTheReminder() {
    let input = P.Input(pairings: [list], records: [record(task: "t1", reminder: "r1")],
                        reminders: [reminder("r1")], tasks: [task("t1", state: .trashed)])
    #expect(P.plan(input) == [.deleteReminder(reminderID: "r1", record: input.records[0])])
  }

  @Test func movedOutOfPairedProjectsRemovesTheReminder() {
    let input = P.Input(pairings: [list], records: [record(task: "t1", reminder: "r1")],
                        reminders: [reminder("r1")], tasks: [task("t1", project: "P9")])
    #expect(P.plan(input) == [.deleteReminder(reminderID: "r1", record: input.records[0])])
  }

  @Test func movedBetweenPairedProjectsMovesTheReminder() {
    let other = RemindersPairing(listID: "L2", projectID: "P2", listTitle: "Work")
    let input = P.Input(pairings: [list, other], records: [record(task: "t1", reminder: "r1")],
                        reminders: [reminder("r1")], tasks: [task("t1", project: "P2")])
    guard case .update(let rec, _, _, let moveTaskTo, let moveReminderTo, _) = P.plan(input).first else {
      Issue.record("expected a move"); return
    }
    #expect(moveReminderTo == "L2" && moveTaskTo == nil && rec.listID == "L2")
  }

  @Test func movedBetweenPairedListsMovesTheTask() {
    let other = RemindersPairing(listID: "L2", projectID: "P2", listTitle: "Work")
    let input = P.Input(pairings: [list, other], records: [record(task: "t1", reminder: "r1")],
                        reminders: [reminder("r1", list: "L2")], tasks: [task("t1")])
    guard case .update(let rec, _, _, let moveTaskTo, let moveReminderTo, _) = P.plan(input).first else {
      Issue.record("expected a move"); return
    }
    #expect(moveTaskTo == .some("P2") && moveReminderTo == nil && rec.listID == "L2")
  }

  @Test func completedRepeatingTaskHandsTheLinkToTheNextOne() {
    let done = task("t1", state: .closed, series: "s1")
    let next = task("t2", series: "s1", created: Date(timeIntervalSince1970: 1))
    var nextWithDay = next
    nextWithDay.fields.day = "2026-12-12"
    var base = RemindersSyncFields(title: "Milk", day: "2026-12-05")
    base.repeatRule = nil
    var rec = record(task: "t1", reminder: "r1")
    rec.base = base
    var r = reminder("r1")
    r.fields.day = "2026-12-05"
    let actions = P.plan(.init(pairings: [list], records: [rec], reminders: [r], tasks: [done, nextWithDay]))
    #expect(actions.count == 1, "no second reminder for the next task")
    guard case .update(let out, let toTask, let toReminder, _, _, _) = actions.first else {
      Issue.record("expected an update"); return
    }
    #expect(out.taskID == "t2")
    #expect(toTask.isEmpty && toReminder == [.day])
  }

  @Test func unchangedPairDoesNothing() {
    let input = P.Input(pairings: [list], records: [record(task: "t1", reminder: "r1")],
                        reminders: [reminder("r1")], tasks: [task("t1")])
    #expect(P.plan(input).isEmpty)
  }

  @Test func pausedPairingIsLeftAlone() {
    // The pairing is not passed in: its list or project is gone.
    var input = P.Input(pairings: [], records: [record(task: "t1", reminder: "r1")], reminders: [], tasks: [task("t1")])
    input.whereabouts = ["r1": .gone]
    #expect(P.plan(input).isEmpty)
  }
}
