import Foundation
import EventKit
import SwiftData

// Two-way sync with Apple Reminders lists (#1352, docs/REMINDERS_SYNC_SPEC.md).
//
// Each Reminders list the person turns on pairs with one Septena project, or
// with the Inbox (the "no project" pairing). A pass reads the paired lists
// and the paired tasks, asks `RemindersSyncPlanner` (pure, unit-tested) what
// to do, and runs every Septena write through `TaskMutator`. Passes run at
// launch (a full reconcile), on `.EKEventStoreChanged` and on
// `.septenaTasksChanged`, debounced. Sync writes never record undo: undo is
// recorded at the user gesture only (AGENTS.md), and these are not gestures.
//
// Apple platforms only, and the one platform branch is this whole file:
// Reminders has no API outside EventKit (AGENTS.md "Same behavior on every
// platform", platform API exception). Other platforms get the Google Tasks
// connector.
//
// Pairings and records are per device (UserDefaults): a list identifier is a
// per-device EventKit id. A second device that turns on the same list finds
// the tasks by their `reminders:<calendarItemExternalIdentifier>` reference
// and links them instead of importing again (ADR 0031 duplicate check).

@MainActor
@Observable
final class RemindersSync {
  static let shared = RemindersSync()

  private typealias P = RemindersSyncPlanner

  private let bridge = RemindersBridge.shared
  private var store: EKEventStore { bridge.store }

  private static let pairingsKey = "septena.reminders.sync.pairings"
  private static let recordsKey = "septena.reminders.sync.records"

  private(set) var pairings: [RemindersPairing]
  /// Lists whose pairing waits: the list or the project is gone, or the list
  /// is read-only. Their records stay; nothing is deleted.
  private(set) var pausedListIDs: Set<String> = []
  @ObservationIgnored private var records: [RemindersSyncRecord]

  @ObservationIgnored private var started = false
  @ObservationIgnored private var observers: [NSObjectProtocol] = []
  @ObservationIgnored private var pending: Task<Void, Never>?
  @ObservationIgnored private var running = false
  @ObservationIgnored private var rerun = false
  /// Passes in a row that wrote something. Our own writes post the change
  /// notifications, so a pass that writes is followed by one that should
  /// write nothing. Several writing passes in a row mean the two sides do not
  /// settle on one value: stop until the next launch rather than loop.
  @ObservationIgnored private var writingPasses = 0
  private static let maxWritingPasses = 6

  private init() {
    let defaults = UserDefaults.standard
    pairings = defaults.data(forKey: Self.pairingsKey)
      .flatMap { try? JSONDecoder().decode([RemindersPairing].self, from: $0) } ?? []
    records = defaults.data(forKey: Self.recordsKey)
      .flatMap { try? JSONDecoder().decode([RemindersSyncRecord].self, from: $0) } ?? []
  }

  // MARK: - Pairings

  func pairing(forList listID: String) -> RemindersPairing? {
    pairings.first { $0.listID == listID }
  }

  func isSynced(listID: String) -> Bool { pairing(forList: listID) != nil }

  /// Projects that already sync with a list. One project, one list: a new
  /// task in the project must have one place to go.
  var pairedProjectIDs: Set<String> { Set(pairings.compactMap(\.projectID)) }
  var inboxIsPaired: Bool { pairings.contains { $0.projectID == nil } }

  /// Pair `calendar` with `projectID` (nil = Inbox), or move the pairing to
  /// another place. The first pass imports the list and sends the project's
  /// open tasks to Reminders.
  func pair(_ calendar: EKCalendar, projectID: String?) {
    pairings.removeAll { $0.listID == calendar.calendarIdentifier }
    pairings.append(RemindersPairing(listID: calendar.calendarIdentifier, projectID: projectID,
                                     listTitle: calendar.title))
    savePairings()
    start()
    schedulePass(after: .zero)
  }

  /// Pair with a new project named like the list.
  func pairWithNewProject(_ calendar: EKCalendar) async -> Bool {
    do {
      await SeptenaServices.shared.start()
      let project = try await SeptenaServices.shared.projectsMutator.create(title: calendar.title)
      pair(calendar, projectID: project.id)
      return true
    } catch {
      SeptenaLog.error("Reminders sync: new project", error)
      return false
    }
  }

  /// Stop syncing a list. Nothing is deleted on either side; the links end.
  func unpair(listID: String) {
    pairings.removeAll { $0.listID == listID }
    records.removeAll { $0.listID == listID }
    pausedListIDs.remove(listID)
    savePairings()
    saveRecords()
  }

  private func savePairings() {
    UserDefaults.standard.set(try? JSONEncoder().encode(pairings), forKey: Self.pairingsKey)
  }

  private func saveRecords() {
    UserDefaults.standard.set(try? JSONEncoder().encode(records), forKey: Self.recordsKey)
  }

  // MARK: - Run

  /// Called once the store has pulled at launch, so a new reminder finds a
  /// task another device linked before this device imports it again.
  func start() {
    guard !started, !pairings.isEmpty else { return }
    started = true
    let center = NotificationCenter.default
    for name in [Notification.Name.EKEventStoreChanged, .septenaTasksChanged] {
      observers.append(center.addObserver(forName: name, object: nil, queue: .main) { _ in
        MainActor.assumeIsolated { RemindersSync.shared.schedulePass() }
      })
    }
    schedulePass(after: .zero)
  }

  func schedulePass(after delay: Duration = .milliseconds(1500)) {
    guard !pairings.isEmpty, writingPasses < Self.maxWritingPasses else { return }
    pending?.cancel()
    pending = Task { @MainActor [weak self] in
      try? await Task.sleep(for: delay)
      guard !Task.isCancelled else { return }
      await self?.runPass()
    }
  }

  private func runPass() async {
    if running { rerun = true; return }
    guard !pairings.isEmpty, bridge.access == .granted, !DemoSeedMode.isOn else { return }
    running = true
    defer {
      running = false
      if rerun { rerun = false; schedulePass() }
    }
    let services = SeptenaServices.shared
    await services.start()
    let mutator = services.taskMutator
    guard mutator.cloudBackend != nil else { return }
    let context = LocalStore.shared.container.mainContext
    let token = StoreHealth.readToken()

    // Active pairings: the list exists and takes writes, the project exists.
    let deletedProjects = DeletedContainerLedger.snapshot().projects
    let projects = Set(LocalCache.projects(in: context).map(\.id)).subtracting(deletedProjects)
    var active: [RemindersPairing] = []
    var calendars: [EKCalendar] = []
    var paused: Set<String> = []
    for p in pairings {
      guard let cal = store.calendar(withIdentifier: p.listID), cal.allowsContentModifications,
            p.projectID.map(projects.contains) ?? true else {
        paused.insert(p.listID)
        continue
      }
      active.append(p)
      calendars.append(cal)
    }
    if paused != pausedListIDs { pausedListIDs = paused }
    guard !active.isEmpty, !StoreHealth.readsFailed(since: token) else { return }
    let activeLists = Set(active.map(\.listID))
    let activeRecords = records.filter { activeLists.contains($0.listID) }

    // Reminders. A failed fetch ends the pass: an empty answer is only
    // trusted when no record expects a reminder.
    let fetched = await bridge.allReminders(in: calendars)
    guard let ekReminders = fetched ?? (activeRecords.isEmpty ? [] : nil) else { return }
    var ekByID: [String: EKReminder] = [:]
    for r in ekReminders { ekByID[r.calendarItemIdentifier] = r }

    // Tasks: the paired projects, the linked tasks, the tasks that carry a
    // `reminders:` key, and the series of linked repeating tasks.
    let refRows = StoreHealth.fetch(context, FetchDescriptor<TaskRefEntity>()).map { TaskRef($0) }
    let refsByTask = Dictionary(grouping: refRows, by: \.taskId)
    let keyedTaskIDs = Set(refRows.filter { $0.key.hasPrefix(P.keyPrefix) }.map(\.taskId))
    var entities: [String: TaskEntity] = [:]
    for pid in active.compactMap(\.projectID) {
      for e in StoreHealth.fetch(context, FetchDescriptor<TaskEntity>(predicate: #Predicate { $0.project == pid })) {
        entities[e.id] = e
      }
    }
    let wantedIDs = Array(Set(activeRecords.map(\.taskID)).union(keyedTaskIDs))
    for e in StoreHealth.fetch(context, FetchDescriptor<TaskEntity>(predicate: #Predicate { wantedIDs.contains($0.id) })) {
      entities[e.id] = e
    }
    for series in Set(activeRecords.compactMap { entities[$0.taskID]?.recurrenceSeriesID }) {
      for e in StoreHealth.fetch(context, FetchDescriptor<TaskEntity>(
        predicate: #Predicate { $0.recurrenceSeriesID == series })) {
        entities[e.id] = e
      }
    }
    guard !StoreHealth.readsFailed(since: token) else { return }

    var taskItems: [String: P.TaskItem] = [:]
    for e in entities.values where !e.isHeading {
      taskItems[e.id] = Self.item(e, refs: refsByTask[e.id] ?? [])
    }

    // Where the linked reminders that left the paired lists went.
    let fetchedIDs = Set(ekByID.keys)
    let fetchedExternal = Set(ekReminders.compactMap(\.calendarItemExternalIdentifier))
    var whereabouts: [String: P.Whereabouts] = [:]
    for rec in activeRecords where !fetchedIDs.contains(rec.reminderID)
      && !(rec.externalID.map(fetchedExternal.contains) ?? false) {
      if store.calendarItem(withIdentifier: rec.reminderID) != nil {
        whereabouts[rec.reminderID] = .elsewhere
      } else if let ext = rec.externalID, !store.calendarItems(withExternalIdentifier: ext).isEmpty {
        whereabouts[rec.reminderID] = .elsewhere
      } else {
        whereabouts[rec.reminderID] = .gone
      }
    }

    let input = P.Input(
      pairings: active,
      records: activeRecords,
      reminders: ekReminders.map(Self.item),
      tasks: Array(taskItems.values),
      whereabouts: whereabouts,
      skippedReminderIDs: Set(ekReminders.map(\.calendarItemIdentifier).filter(bridge.wasImportedOrIgnored)))
    let actions = P.plan(input)
    guard !actions.isEmpty else { writingPasses = 0; return }

    var run = Runner(mutator: mutator, store: store, ekByID: ekByID, tasks: taskItems, refs: refsByTask,
                     entities: entities, calendars: Dictionary(calendars.map { ($0.calendarIdentifier, $0) },
                                                               uniquingKeysWith: { a, _ in a }),
                     pairings: active, records: records)
    for action in actions { run.apply(action) }
    records = run.records
    saveRecords()
    writingPasses = run.wrote ? writingPasses + 1 : 0
    if writingPasses >= Self.maxWritingPasses {
      SeptenaLog.error("Reminders sync: the two sides do not settle; stopping until next launch", nil)
    }
    SeptenaLog.info("Reminders sync: \(actions.count) actions over \(active.count) lists")
  }

  // MARK: - Reading

  private static let stampFormatter: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
  }()

  private static func stamp(_ text: String?) -> Date? {
    guard let text else { return nil }
    return stampFormatter.date(from: text) ?? ISO8601DateFormatter().date(from: text)
  }

  private static func item(_ e: TaskEntity, refs: [TaskRef]) -> P.TaskItem {
    let t = SeptenaTask(e)
    let state: P.TaskItem.State = (e.deletedAt != nil || e.pendingDeletion) ? .trashed
      : (t.status == .open ? .open : .closed)
    let modified = [e.touchedAt, stamp(e.updatedAt)].compactMap { $0 }.max()
    let fields = RemindersSyncFields(title: t.title, notes: t.notes, day: t.scheduled, time: t.startTime,
                                     done: state != .open, starred: t.starred,
                                     repeatRule: t.recurrence.map(repeatRule), link: linkRef(refs)?.key)
    return P.TaskItem(id: e.id, projectID: e.project, fields: fields, modified: modified, state: state,
                      seriesID: e.recurrenceSeriesID, repeating: t.recurrence != nil,
                      reminderKeys: Set(refs.map(\.key).filter { $0.hasPrefix(P.keyPrefix) }),
                      created: e.createdAt)
  }

  /// The task's link to the web: its first `about` reference with a web
  /// address.
  fileprivate static func linkRef(_ refs: [TaskRef]) -> TaskRef? {
    refs.filter { $0.role == TaskRefRole.about.rawValue && $0.webURL != nil }
      .sorted { ($0.position ?? 0, $0.createdAt ?? .distantPast) < ($1.position ?? 0, $1.createdAt ?? .distantPast) }
      .first
  }

  /// A Septena repeat as the sync compares it. Only the fixed-schedule parts
  /// have an EventKit home; "after completion" stays in Septena. A yearly
  /// rule repeats on its date's day in Reminders, so its day of month is not
  /// compared.
  private static func repeatRule(_ r: Recurrence) -> RemindersRepeat {
    let unit: RemindersRepeat.Unit
    switch r.unit {
    case .day: unit = .day
    case .week: unit = .week
    case .month: unit = .month
    case .year: unit = .year
    }
    return RemindersRepeat(unit: unit, interval: r.interval, weekdays: r.weekdays,
                           monthDay: unit == .year ? nil : r.monthDay,
                           ordinal: r.ordinalWeekday?.ordinal, ordinalWeekday: r.ordinalWeekday?.weekday)
  }

  fileprivate static func recurrence(_ rule: RemindersRepeat, keeping old: Recurrence?) -> Recurrence {
    let unit: Recurrence.Unit
    switch rule.unit {
    case .day: unit = .day
    case .week: unit = .week
    case .month: unit = .month
    case .year: unit = .year
    }
    let plain = rule.weekdays == nil && rule.monthDay == nil && rule.ordinal == nil
    let afterCompletion = plain && (old?.afterCompletion ?? false)
    let ordinal = rule.ordinal.flatMap { o in rule.ordinalWeekday.map { RecurrenceOrdinalWeekday(ordinal: o, weekday: $0) } }
    return Recurrence(unit: unit, interval: rule.interval, afterCompletion: afterCompletion,
                      missed: old?.missed, weekdays: rule.weekdays,
                      monthDay: rule.monthDay ?? (unit == .year ? old?.monthDay : nil),
                      ordinalWeekday: ordinal)
  }

  private static func item(_ r: EKReminder) -> P.ReminderItem {
    let (day, time) = dayAndTime(r.dueDateComponents)
    let rules = (r.recurrenceRules ?? []).map(ruleValue)
    let fields = RemindersSyncFields(
      title: r.title ?? "", notes: r.notes, day: day, time: time, done: r.isCompleted,
      starred: RemindersPriority.isStarred(r.priority),
      repeatRule: RemindersRepeatMapping.septena(from: rules).rule,
      link: r.url.flatMap { TaskRefCore.parse($0.absoluteString)?.key })
    return P.ReminderItem(id: r.calendarItemIdentifier, externalID: r.calendarItemExternalIdentifier,
                          listID: r.calendar.calendarIdentifier, fields: fields, modified: r.lastModifiedDate)
  }

  private static func dayAndTime(_ c: DateComponents?) -> (String?, String?) {
    guard let c, c.year != nil, c.month != nil, c.day != nil else { return (nil, nil) }
    let calendar = Calendar.current
    if c.hour != nil, let date = calendar.date(from: c) {
      // `date(from:)` honours the components' own time zone; the day and
      // the time are then read in this device's zone, like `startTime`.
      return (SeptenaDate.format(date), TaskTimeSlot.hhmm(from: date, calendar: calendar))
    }
    return (String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!), nil)
  }

  fileprivate static func dueComponents(day: String?, time: String?) -> DateComponents? {
    guard let date = SeptenaDate.parse(day) else { return nil }
    var c = Calendar.current.dateComponents([.year, .month, .day], from: date)
    if let (h, m) = TaskTimeSlot.parse(time) {
      c.hour = h
      c.minute = m
    }
    return c
  }

  private static func ruleValue(_ r: EKRecurrenceRule) -> RemindersRuleValue {
    let frequency: RemindersRuleValue.Frequency
    switch r.frequency {
    case .daily: frequency = .daily
    case .weekly: frequency = .weekly
    case .monthly: frequency = .monthly
    case .yearly: frequency = .yearly
    @unknown default: frequency = .daily
    }
    let ints: ([NSNumber]?) -> [Int]? = { $0?.map(\.intValue) }
    return RemindersRuleValue(
      frequency: frequency, interval: r.interval,
      daysOfWeek: r.daysOfTheWeek?.map { .init(weekday: $0.dayOfTheWeek.rawValue, weekNumber: $0.weekNumber) },
      daysOfMonth: ints(r.daysOfTheMonth), monthsOfYear: ints(r.monthsOfTheYear),
      weeksOfYear: ints(r.weeksOfTheYear), daysOfYear: ints(r.daysOfTheYear),
      setPositions: ints(r.setPositions), hasEnd: r.recurrenceEnd != nil)
  }

  fileprivate static func ekRule(_ v: RemindersRuleValue) -> EKRecurrenceRule {
    let frequency: EKRecurrenceFrequency
    switch v.frequency {
    case .daily: frequency = .daily
    case .weekly: frequency = .weekly
    case .monthly: frequency = .monthly
    case .yearly: frequency = .yearly
    }
    let days = v.daysOfWeek?.compactMap { d in
      EKWeekday(rawValue: d.weekday).map { EKRecurrenceDayOfWeek($0, weekNumber: d.weekNumber) }
    }
    return EKRecurrenceRule(recurrenceWith: frequency, interval: v.interval,
                            daysOfTheWeek: days, daysOfTheMonth: v.daysOfMonth?.map { NSNumber(value: $0) },
                            monthsOfTheYear: nil, weeksOfTheYear: nil, daysOfTheYear: nil,
                            setPositions: nil, end: nil)
  }
}

// MARK: - Running a plan

/// Runs the planner's actions. Every task write goes through `TaskMutator`.
/// A write that did not land leaves its field at the side's current value
/// in the record, so the next pass tries again instead of reading the gap
/// as a change on the other side.
@MainActor
private struct Runner {
  typealias P = RemindersSyncPlanner
  let mutator: TaskMutator
  let store: EKEventStore
  var ekByID: [String: EKReminder]
  let tasks: [String: P.TaskItem]
  let refs: [String: [TaskRef]]
  let entities: [String: TaskEntity]
  let calendars: [String: EKCalendar]
  let pairings: [RemindersPairing]
  var records: [RemindersSyncRecord]
  /// True once anything reached either side this pass.
  var wrote = false

  mutating func apply(_ action: P.Action) {
    switch action {
    case .createTask(let reminderID, let listID, let projectID):
      createTask(reminderID: reminderID, listID: listID, projectID: projectID)
    case .createReminder(let taskID, let listID):
      createReminder(taskID: taskID, listID: listID)
    case .update(let record, let toTask, let toReminder, let moveTaskTo, let moveReminderTo, let replacing):
      update(record, toTask: toTask, toReminder: toReminder, moveTaskTo: moveTaskTo,
             moveReminderTo: moveReminderTo, replacing: replacing)
    case .trashTask(let taskID, let record):
      // Take the key off first, so a restore from the trash sends the task
      // back to Reminders as a new reminder.
      removeKey(taskID: taskID, externalID: record.externalID)
      mutator.delete(id: taskID)
      wrote = true
      drop(record)
    case .deleteReminder(let reminderID, let record):
      guard let reminder = ekByID[reminderID] else { return }
      do {
        try store.remove(reminder, commit: true)
        wrote = true
        removeKey(taskID: record.taskID, externalID: record.externalID)
        drop(record)
      } catch {
        SeptenaLog.error("Reminders sync: remove reminder", error)
      }
    case .unlink(let record):
      drop(record)
    }
  }

  private mutating func drop(_ record: RemindersSyncRecord) {
    records.removeAll { $0 == record }
  }

  private func listTitle(_ listID: String) -> String? {
    pairings.first { $0.listID == listID }?.listTitle
  }

  private func addKey(taskID: String, externalID: String?, listID: String) {
    guard let externalID else { return }
    var snapshot = TaskRefSnapshot()
    snapshot.title = listTitle(listID)
    mutator.addTaskRef(taskID: taskID, input: P.key(externalID: externalID), role: .from, snapshot: snapshot)
  }

  private func removeKey(taskID: String, externalID: String?) {
    guard let externalID else { return }
    let key = P.key(externalID: externalID)
    for ref in refs[taskID] ?? [] where ref.key == key { mutator.removeTaskRef(id: ref.id) }
  }

  // MARK: Create

  private mutating func createTask(reminderID: String, listID: String, projectID: String?) {
    guard let reminder = ekByID[reminderID], let externalID = reminder.calendarItemExternalIdentifier else { return }
    let reminderItem = RemindersSync.itemForRunner(reminder)
    let f = reminderItem.fields
    let task: SeptenaTask
    switch mutator.importReminder(externalID: externalID, title: f.title, project: projectID,
                                  scheduled: SeptenaDate.parse(f.day), notes: f.notes) {
    case .created(let new):
      task = new
    case .existing(let old) where old.deletedAt == nil:
      // Another device imported it. Link to that task; the next pass merges
      // what differs.
      wrote = true
      addKey(taskID: old.id, externalID: externalID, listID: listID)
      records.append(RemindersSyncRecord(taskID: old.id, reminderID: reminderID, externalID: externalID,
                                         listID: listID, base: f))
      return
    case .existing, .gone:
      task = mutator.create(title: f.title, project: projectID, scheduled: SeptenaDate.parse(f.day),
                            notes: f.notes, addedVia: .import)
    }
    wrote = true
    var base = f
    if f.time != nil { mutator.setTimeSlot(id: task.id, startTime: f.time, durationMinutes: nil) }
    if f.starred { mutator.setStarred(id: task.id, starred: true) }
    if let rule = f.repeatRule {
      mutator.setRecurrence(id: task.id, recurrence: RemindersSync.recurrence(rule, keeping: nil))
    }
    if f.link != nil, let url = reminder.url {
      switch mutator.addTaskRef(taskID: task.id, input: url.absoluteString, role: .about) {
      case .added, .existing: break
      default: base.link = nil
      }
    }
    addKey(taskID: task.id, externalID: externalID, listID: listID)
    records.append(RemindersSyncRecord(taskID: task.id, reminderID: reminderID, externalID: externalID,
                                       listID: listID, base: base))
  }

  private mutating func createReminder(taskID: String, listID: String) {
    guard let task = tasks[taskID], let calendar = calendars[listID] else { return }
    let reminder = EKReminder(eventStore: store)
    reminder.calendar = calendar
    var base = task.fields
    for field in RemindersSyncFields.Field.allCases {
      if !write(field, of: task.fields, to: reminder, taskID: taskID) { base.copy(field, from: RemindersSyncFields(title: "")) }
    }
    do {
      try store.save(reminder, commit: true)
    } catch {
      SeptenaLog.error("Reminders sync: new reminder", error)
      return
    }
    wrote = true
    ekByID[reminder.calendarItemIdentifier] = reminder
    let externalID = reminder.calendarItemExternalIdentifier
    addKey(taskID: taskID, externalID: externalID, listID: listID)
    records.append(RemindersSyncRecord(taskID: taskID, reminderID: reminder.calendarItemIdentifier,
                                       externalID: externalID, listID: listID, base: base))
  }

  // MARK: Update

  private mutating func update(_ record: RemindersSyncRecord, toTask: [RemindersSyncFields.Field],
                               toReminder: [RemindersSyncFields.Field], moveTaskTo: String??,
                               moveReminderTo: String?, replacing: RemindersSyncRecord?) {
    guard let reminder = ekByID[record.reminderID], let task = tasks[record.taskID] else { return }
    var out = record
    let target = record.base

    if case .some(let project) = moveTaskTo {
      mutator.moveToProject(id: task.id, project: project)
      wrote = true
    }
    for field in toTask {
      if write(field, of: target, toTask: task, from: reminder) {
        wrote = true
      } else {
        out.base.copy(field, from: task.fields)
      }
    }

    var reminderChanged = false
    for field in toReminder {
      if write(field, of: target, to: reminder, taskID: task.id) {
        reminderChanged = true
      } else {
        out.base.copy(field, from: RemindersSync.itemForRunner(reminder).fields)
      }
    }
    if let listID = moveReminderTo, let calendar = calendars[listID] {
      reminder.calendar = calendar
      reminderChanged = true
    }
    if reminderChanged {
      do {
        try store.save(reminder, commit: true)
        wrote = true
      } catch {
        // Nothing reached Reminders: keep its fields as they are, so the
        // next pass sends them again.
        SeptenaLog.error("Reminders sync: save reminder", error)
        for field in toReminder { out.base.copy(field, from: RemindersSync.itemForRunner(reminder).fields) }
        if moveReminderTo != nil, let old = replacing { out.listID = old.listID }
      }
    }

    // A link made by key, or handed to the next task of a series, carries
    // the identity key on the task.
    if let ext = out.externalID, !task.reminderKeys.contains(P.key(externalID: ext)) {
      addKey(taskID: task.id, externalID: ext, listID: out.listID)
    }

    if let replacing, let index = records.firstIndex(of: replacing) {
      records[index] = out
    } else {
      records.append(out)
    }
  }

  /// One field into a reminder. False when the field cannot be written.
  private func write(_ field: RemindersSyncFields.Field, of f: RemindersSyncFields,
                     to reminder: EKReminder, taskID: String) -> Bool {
    switch field {
    case .title:
      reminder.title = f.title
    case .notes:
      reminder.notes = f.notes
    case .day, .time:
      reminder.dueDateComponents = RemindersSync.dueComponents(day: f.day, time: f.time)
    case .done:
      reminder.isCompleted = f.done
    case .starred:
      reminder.priority = RemindersPriority.priority(starred: f.starred, current: reminder.priority)
    case .repeatRule:
      // EventKit refuses a repeating reminder with no due date.
      if f.repeatRule != nil && f.day == nil { return false }
      for rule in reminder.recurrenceRules ?? [] { reminder.removeRecurrenceRule(rule) }
      if let rule = f.repeatRule { reminder.addRecurrenceRule(RemindersSync.ekRule(RemindersRepeatMapping.rule(from: rule))) }
    case .link:
      guard let key = f.link else { reminder.url = nil; return true }
      guard let url = (refs[taskID] ?? []).first(where: { $0.key == key })?.webURL else { return false }
      reminder.url = url
    }
    return true
  }

  /// One field into a task, through the mutator. False when it did not land.
  private func write(_ field: RemindersSyncFields.Field, of f: RemindersSyncFields,
                     toTask task: P.TaskItem, from reminder: EKReminder) -> Bool {
    let id = task.id
    switch field {
    case .title:
      return mutator.update(id: id, title: f.title)
    case .notes:
      return mutator.update(id: id, notes: f.notes ?? "", notesFrom: task.fields.notes ?? "")
    case .day:
      mutator.schedule(id: id, date: SeptenaDate.parse(f.day))
    case .time:
      mutator.setTimeSlot(id: id, startTime: f.time,
                          durationMinutes: f.time == nil ? nil : entities[id]?.durationMinutes)
    case .done:
      return f.done ? mutator.complete(id: id) : mutator.uncomplete(id: id)
    case .starred:
      mutator.setStarred(id: id, starred: f.starred)
    case .repeatRule:
      let old = entities[id].map { SeptenaTask($0).recurrence } ?? nil
      mutator.setRecurrence(id: id, recurrence: f.repeatRule.map { RemindersSync.recurrence($0, keeping: old) })
    case .link:
      if let old = RemindersSync.linkRef(refs[id] ?? []) { mutator.removeTaskRef(id: old.id) }
      guard f.link != nil, let url = reminder.url else { return f.link == nil }
      switch mutator.addTaskRef(taskID: id, input: url.absoluteString, role: .about) {
      case .added, .existing: return true
      default: return false
      }
    }
    return true
  }
}

extension RemindersSync {
  fileprivate static func itemForRunner(_ r: EKReminder) -> RemindersSyncPlanner.ReminderItem { item(r) }
}
