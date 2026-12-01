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
}
