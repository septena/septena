import XCTest

final class TasksWidgetWireTests: XCTestCase {
  func testSnapshotRoundTripAndOptimisticCompletion() throws {
    let snap = TasksWidgetSnapshot.sample
    let encoder = JSONEncoder()
    encoder.dateEncodingStrategy = .iso8601
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .iso8601

    let data = try encoder.encode(snap)
    let decoded = try decoder.decode(TasksWidgetSnapshot.self, from: data)
    XCTAssertEqual(decoded.day, snap.day)
    XCTAssertEqual(decoded.todayList.count, 4)
    XCTAssertEqual(decoded.todayList.items.count, 4)

    // Removing "sample-4" removes it from both Today and Starred and decrements counts.
    let after = decoded.removingTask(id: "sample-4")
    XCTAssertEqual(after.todayList.count, 3)
    XCTAssertEqual(after.todayList.items.map(\.id), ["sample-1", "sample-2", "sample-3"])
    XCTAssertEqual(after.list(for: TasksWidgetListSummary.starredID)?.count, 0)
    XCTAssertTrue(after.list(for: TasksWidgetListSummary.starredID)?.items.isEmpty == true)
  }

  func testDeepLinkRoundTrip() {
    let quickAdd = TasksWidgetDeepLink.quickAdd
    XCTAssertEqual(TasksWidgetDeepLink.parse(quickAdd.url), .quickAdd)

    let listLink = TasksWidgetDeepLink.list(id: "project:abc-123")
    XCTAssertEqual(TasksWidgetDeepLink.parse(listLink.url), .list(id: "project:abc-123"))

    let taskLink = TasksWidgetDeepLink.task(id: "t-42")
    XCTAssertEqual(TasksWidgetDeepLink.parse(taskLink.url), .task(id: "t-42"))

    XCTAssertNil(TasksWidgetDeepLink.parse(URL(string: "https://septena.app")!))
  }

  func testDoScreenDeepLink() {
    XCTAssertEqual(TasksWidgetDeepLink.doScreen.url.absoluteString, "septask://do")
    XCTAssertEqual(TasksWidgetDeepLink.parse(URL(string: "septask://do")!), .doScreen)
    XCTAssertEqual(TasksWidgetDeepLink.parse(TasksWidgetDeepLink.doScreen.url), .doScreen)
  }

  /// The apps accept `septena://` next to `septask://` (issue #856); they
  /// still emit `septask://`.
  func testSeptenaSchemeDeepLinks() {
    XCTAssertEqual(TasksWidgetDeepLink.parse(URL(string: "septena://do")!), .doScreen)
    XCTAssertEqual(TasksWidgetDeepLink.parse(URL(string: "SEPTENA://quick-add")!), .quickAdd)
    XCTAssertEqual(TasksWidgetDeepLink.parse(URL(string: "septena://task/t-42")!), .task(id: "t-42"))
    XCTAssertEqual(TasksWidgetDeepLink.parse(URL(string: "septena://list/project%3Aabc")!), .list(id: "project:abc"))
    XCTAssertEqual(TasksWidgetDeepLink.parse(URL(string: "septena://join/sp_tok")!), .join(token: "sp_tok"))
    XCTAssertNil(TasksWidgetDeepLink.parse(URL(string: "septenax://do")!))
    XCTAssertEqual(TasksWidgetDeepLink.doScreen.url.scheme, "septask")
  }

  /// An invite link opens the app as a universal link (issue #560).
  func testHTTPSInviteLink() {
    XCTAssertEqual(TasksWidgetDeepLink.parse(URL(string: "https://api.septena.app/join/sp_tok")!), .join(token: "sp_tok"))
    XCTAssertEqual(TasksWidgetDeepLink.parse(URL(string: "https://API.Septena.app/join/sp_tok")!), .join(token: "sp_tok"))
    XCTAssertNil(TasksWidgetDeepLink.parse(URL(string: "https://api.septena.app/join/")!))
    XCTAssertNil(TasksWidgetDeepLink.parse(URL(string: "https://api.septena.app/join/a/b")!))
    XCTAssertNil(TasksWidgetDeepLink.parse(URL(string: "https://api.septena.app/plus/tok")!))
    XCTAssertNil(TasksWidgetDeepLink.parse(URL(string: "https://septena.app/join/sp_tok")!))
    XCTAssertNil(TasksWidgetDeepLink.parse(URL(string: "http://api.septena.app/join/sp_tok")!))
  }

  // MARK: - Wire v2

  private func decoder() -> JSONDecoder {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .iso8601
    return d
  }

  private func goldenSnapshot() throws -> TasksWidgetSnapshot {
    struct Case: Decodable { let snapshot: TasksWidgetSnapshot }
    struct Golden: Decodable { let cases: [Case] }
    let url = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent() // SeptenaCoreTests
      .deletingLastPathComponent() // repo root
      .appendingPathComponent("registry/shell-conformance/widget-snapshot.json")
    return try XCTUnwrap(decoder().decode(Golden.self, from: Data(contentsOf: url)).cases.first).snapshot
  }

  func testGoldenSnapshotDecodes() throws {
    let snap = try goldenSnapshot()
    XCTAssertEqual(snap.version, TasksWidgetSnapshot.currentVersion)
    XCTAssertEqual(snap.source, .server)
    XCTAssertEqual(snap.accentId, "tamarillo")
    XCTAssertEqual(snap.textSizeStep, 1)
    XCTAssertEqual(snap.doneToday, 1)
    XCTAssertEqual(snap.doing?.sessionId, "do-1")
    XCTAssertEqual(snap.doing?.plannedMinutes, 45)
    XCTAssertEqual(snap.tags.map(\.id), ["tag-deep", "tag-calls"])
    XCTAssertNil(snap.tags[1].color)

    let today = try XCTUnwrap(snap.list(for: TasksWidgetListSummary.todayID))
    XCTAssertEqual(today.key, "smart:today")
    XCTAssertEqual(today.inboxCount, 2)
    XCTAssertEqual(today.items.filter(\.inInbox).map(\.id), ["t-inbox", "t-proposal"])
    XCTAssertEqual(today.items.first { $0.id == "t-proposal" }?.box, .proposal)
    XCTAssertEqual(today.doneItems.map(\.id), ["t-done"])
    XCTAssertEqual(today.doneItems.first?.box, .done)

    let late = try XCTUnwrap(today.items.first { $0.id == "t-late" })
    XCTAssertTrue(late.repeats)
    XCTAssertEqual(late.placeKind, .project)
    XCTAssertEqual(late.deadline, "2026-11-28")
    let focus = try XCTUnwrap(today.items.first { $0.id == "t-do" })
    XCTAssertEqual(focus.placeEmoji, "💼")
    XCTAssertEqual(focus.startTime, "09:00")
    XCTAssertEqual(focus.tagIds, ["tag-deep"])

    let tagKey = TasksWidgetListSummary.key(listID: TasksWidgetListSummary.todayID, tagID: "tag-deep")
    XCTAssertEqual(tagKey, "smart:today#tag:tag-deep")
    let tagged = try XCTUnwrap(snap.lists.first { $0.key == tagKey })
    XCTAssertEqual(tagged.id, TasksWidgetListSummary.todayID)
    XCTAssertEqual(tagged.items.map(\.id), ["t-do"])

    let anytime = try XCTUnwrap(snap.lists.first { $0.kind == .anytime })
    XCTAssertEqual(anytime.id, TasksWidgetListSummary.anytimeID)
    XCTAssertEqual(anytime.items.first?.faded, true)
  }

  func testGoldenSnapshotRoundTrips() throws {
    let snap = try goldenSnapshot()
    let encoder = JSONEncoder()
    encoder.dateEncodingStrategy = .iso8601
    let again = try decoder().decode(TasksWidgetSnapshot.self, from: encoder.encode(snap))
    XCTAssertEqual(again, snap)
  }

  func testV1SnapshotDecodesWithDefaultsButFailsTheVersionCheck() throws {
    let v1 = """
    {"version":1,"day":"2026-11-22","updatedAt":"2026-11-22T08:00:00Z","isRedacted":false,
     "accentHex":"#007AFF","doneToday":3,
     "lists":[{"id":"smart:today","kind":"today","title":"Today","symbol":"star.fill","count":1,
       "items":[{"id":"a","title":"A","isOverdue":false,"isStarred":true}]}]}
    """
    let snap = try decoder().decode(TasksWidgetSnapshot.self, from: Data(v1.utf8))
    // The store's `load` returns nil unless `version == currentVersion`.
    XCTAssertNotEqual(snap.version, TasksWidgetSnapshot.currentVersion)
    // The v2 fields take their defaults.
    XCTAssertEqual(snap.source, .app)
    XCTAssertEqual(snap.textSizeStep, 0)
    XCTAssertNil(snap.doing)
    XCTAssertTrue(snap.tags.isEmpty)
    let list = try XCTUnwrap(snap.lists.first)
    XCTAssertEqual(list.key, "smart:today")
    XCTAssertEqual(list.inboxCount, 0)
    XCTAssertTrue(list.doneItems.isEmpty)
    XCTAssertEqual(list.items.first?.box, .open)
    XCTAssertEqual(list.items.first?.tagIds, [])
  }

  // MARK: - Design language (#1109, #1137)

  func testSampleHasNoInboxListAndNoLegacyAccent() throws {
    let snap = TasksWidgetSnapshot.sample
    XCTAssertEqual(
      snap.lists.map(\.id),
      [TasksWidgetListSummary.todayID, TasksWidgetListSummary.upcomingID, TasksWidgetListSummary.anytimeID, TasksWidgetListSummary.starredID])
    XCTAssertFalse(snap.lists.contains { $0.id == TasksWidgetListSummary.inboxID })
    // The list titles and symbols are the registry's, never literals.
    XCTAssertEqual(snap.todayList.title, RegistryDestinations.byId[.today]?.title)
    XCTAssertEqual(snap.todayList.symbol, RegistryIcons.sfSymbol(for: "list.today"))
    // A written snapshot carries no `accentHex` any more.
    let encoder = JSONEncoder()
    encoder.dateEncodingStrategy = .iso8601
    let json = try XCTUnwrap(String(data: encoder.encode(snap), encoding: .utf8))
    XCTAssertFalse(json.contains("accentHex"))
  }

  func testWidgetListChoicesAreTheRegistryOnesAndNeverInbox() {
    XCTAssertEqual(RegistryWidgets.listDestinations, ["today", "upcoming", "anytime", "starred"])
    XCTAssertEqual(RegistryWidgets.defaultListDestination, "today")
    XCTAssertFalse(RegistryWidgets.listDestinations.contains(RegistryDestinationID.inbox.rawValue))
    // Every choice has a registry title and symbol for the picker's fallback entities.
    for id in RegistryWidgets.listDestinations {
      let destination = RegistryDestinationID(rawValue: id)
      XCTAssertNotNil(destination, id)
      XCTAssertFalse(TasksWidgetListSummary.registryTitle(destination!).isEmpty, id)
      XCTAssertFalse(TasksWidgetListSummary.registrySymbol(destination!).isEmpty, id)
    }
  }

  func testDensityRowItemsCarryTheWhenDay() {
    for density in RegistryWidgets.densities {
      XCTAssertTrue(density.rowItems.contains(RegistryTaskRowItemID.taskRowScheduled.rawValue), "\(density.id)")
    }
  }

  func testGoldenUpcomingRowHasAFutureDay() throws {
    let snap = try goldenSnapshot()
    let upcoming = try XCTUnwrap(snap.list(for: TasksWidgetListSummary.upcomingID))
    let hotel = try XCTUnwrap(upcoming.items.first)
    XCTAssertEqual(hotel.scheduled, "2026-12-04")
    XCTAssertEqual(
      TasksWidgetRowRules.scheduledDay(hotel, listKind: .upcoming, day: snap.day), "2026-12-04")
  }

  func testScheduledDayFollowsTheAppRule() {
    let day = "2026-12-01"
    func item(scheduled: String?, deadline: String? = nil, onToday: Bool = false, faded: Bool = false) -> TasksWidgetTaskItem {
      TasksWidgetTaskItem(id: "t", title: "T", onToday: onToday, faded: faded, deadline: deadline, scheduled: scheduled)
    }
    // A future day shows on any list.
    XCTAssertEqual(TasksWidgetRowRules.scheduledDay(item(scheduled: "2026-12-05"), listKind: .upcoming, day: day), "2026-12-05")
    XCTAssertEqual(TasksWidgetRowRules.scheduledDay(item(scheduled: "2026-12-05"), listKind: .today, day: day), "2026-12-05")
    // A deadline replaces it.
    XCTAssertNil(TasksWidgetRowRules.scheduledDay(item(scheduled: "2026-12-05", deadline: "2026-12-09"), listKind: .upcoming, day: day))
    // On Today only a day after today is news.
    XCTAssertNil(TasksWidgetRowRules.scheduledDay(item(scheduled: "2026-12-01"), listKind: .today, day: day))
    // The Today sun already says "today" on another list; a faded row has no sun, so the day shows.
    XCTAssertNil(TasksWidgetRowRules.scheduledDay(item(scheduled: "2026-12-01", onToday: true), listKind: .anytime, day: day))
    XCTAssertEqual(
      TasksWidgetRowRules.scheduledDay(item(scheduled: "2026-12-01", onToday: true, faded: true), listKind: .anytime, day: day),
      "2026-12-01")
    XCTAssertNil(TasksWidgetRowRules.scheduledDay(item(scheduled: nil), listKind: .upcoming, day: day))
  }

  func testBoxMarksFollowTheAppRules() {
    let day = "2026-12-01"
    let open = TasksWidgetTaskItem(id: "a", title: "A", onToday: true)
    XCTAssertTrue(TasksWidgetRowRules.showsTodaySun(open, listKind: .project, day: day))
    // No sun on Today itself, on a faded, proposal or done box, or when the deadline is today.
    XCTAssertFalse(TasksWidgetRowRules.showsTodaySun(open, listKind: .today, day: day))
    XCTAssertFalse(TasksWidgetRowRules.showsTodaySun(TasksWidgetTaskItem(id: "b", title: "B", onToday: true, faded: true), listKind: .area, day: day))
    XCTAssertFalse(TasksWidgetRowRules.showsTodaySun(TasksWidgetTaskItem(id: "c", title: "C", box: .proposal, onToday: true), listKind: .area, day: day))
    XCTAssertFalse(TasksWidgetRowRules.showsTodaySun(TasksWidgetTaskItem(id: "d", title: "D", onToday: true, deadline: day), listKind: .area, day: day))
    XCTAssertTrue(TasksWidgetRowRules.showsFaded(TasksWidgetTaskItem(id: "e", title: "E", faded: true)))
    XCTAssertFalse(TasksWidgetRowRules.showsFaded(TasksWidgetTaskItem(id: "f", title: "F", box: .proposal, faded: true)))
  }

  func testDeadlineStates() {
    XCTAssertEqual(TasksWidgetRowRules.deadline("2026-11-30", day: "2026-12-01"), .overdue)
    XCTAssertEqual(TasksWidgetRowRules.deadline("2026-12-01", day: "2026-12-01"), .today)
    XCTAssertEqual(TasksWidgetRowRules.deadline("2026-12-02", day: "2026-12-01"), .later("2026-12-02"))
    XCTAssertNil(TasksWidgetRowRules.deadline(nil, day: "2026-12-01"))
    XCTAssertTrue(TasksWidgetRowRules.Deadline.overdue.isAlert)
    XCTAssertTrue(TasksWidgetRowRules.Deadline.today.isAlert)
    XCTAssertFalse(TasksWidgetRowRules.Deadline.later("2026-12-02").isAlert)
  }

  func testResolveListFiltersByTagWhenTheBuilderMadeNoListForIt() throws {
    let snap = try goldenSnapshot()
    // The golden file carries `smart:today#tag:tag-deep`: it wins.
    let made = try XCTUnwrap(snap.resolveList(id: TasksWidgetListSummary.todayID, tagID: "tag-deep"))
    XCTAssertEqual(made.items.map(\.id), ["t-do"])
    // A tag with no made list: the base list is filtered by `tagIds`.
    let filtered = try XCTUnwrap(snap.resolveList(id: TasksWidgetListSummary.todayID, tagID: "tag-calls"))
    XCTAssertEqual(filtered.items.map(\.id), ["t-late"])
    XCTAssertEqual(filtered.count, 1)
    XCTAssertEqual(filtered.key, "smart:today#tag:tag-calls")
    // No tag: the base list, never a tag list that shares its id.
    XCTAssertEqual(snap.resolveList(id: TasksWidgetListSummary.todayID, tagID: nil)?.items.count, 4)
    XCTAssertEqual(snap.list(for: TasksWidgetListSummary.todayID)?.key, "smart:today")
  }

  func testReopeningMovesTheDoneRowBackIntoItsList() throws {
    let snap = try goldenSnapshot()
    let after = snap.reopeningTask(id: "t-done")
    let today = try XCTUnwrap(after.list(for: TasksWidgetListSummary.todayID))
    XCTAssertTrue(today.doneItems.isEmpty)
    XCTAssertEqual(today.items.last?.id, "t-done")
    XCTAssertEqual(today.items.last?.box, .open)
    XCTAssertEqual(today.count, 5)
    XCTAssertEqual(after.doneToday, 0)
    // An id that is not a done row changes nothing but the stamp.
    XCTAssertEqual(snap.reopeningTask(id: "nope").lists, snap.lists)
  }

  func testRelevanceWindowsComeFromTheRegistry() throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC")!
    let snap = try goldenSnapshot()
    let at = { (h: Int, m: Int) in calendar.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: h, minute: m))! }

    // 07:00: the morning window is open for Today; the 09:00 task opens its window 30 minutes early.
    let morning = TasksWidgetRelevanceRules.windows(
      kind: .tasks, listID: TasksWidgetListSummary.todayID, snapshot: snap, now: at(7, 0), calendar: calendar)
    XCTAssertEqual(morning.map(\.ruleID), ["morning", "timedTaskSoon"])
    XCTAssertEqual(morning[0].start, at(6, 0))
    XCTAssertEqual(morning[0].end, at(10, 0))
    XCTAssertEqual(morning[1].start, at(8, 30))
    XCTAssertEqual(morning[1].score, 0.8)

    // Another list has no morning window.
    let upcoming = TasksWidgetRelevanceRules.windows(
      kind: .tasks, listID: TasksWidgetListSummary.upcomingID, snapshot: snap, now: at(7, 0), calendar: calendar)
    XCTAssertTrue(upcoming.isEmpty)

    // After 22:00 the evening window of Today Progress moves to tomorrow.
    let late = TasksWidgetRelevanceRules.windows(
      kind: .todayProgress, listID: nil, snapshot: snap, now: at(23, 0), calendar: calendar)
    XCTAssertEqual(late.map(\.ruleID), ["evening"])
    XCTAssertEqual(late[0].start, calendar.date(from: DateComponents(year: 2026, month: 12, day: 2, hour: 17))!)
  }
}
