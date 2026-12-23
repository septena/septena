import Foundation
import Testing

/// Runs `registry/shell-conformance/leave-cause.json` against `TaskLeaveRule`
/// (docs/TASK_LEAVE_MOTION_SPEC.md §3). Android and web run the same file.
@Suite struct TaskLeaveTests {
  private struct Fixture: Decodable {
    struct Facts: Decodable {
      let status: String
      let today: Bool
      let scheduled: String?
      let areaId: String?
      let projectId: String?
      let deleted: Bool
      let fadedAt: String?
      let dropReason: String?
      let proposal: Bool?
      let deadline: String?
      let deferredDeadline: String?
      let assignedToOther: Bool?

      var facts: TaskLeaveFacts? {
        guard let status = TaskLeaveFacts.Status(rawValue: status) else { return nil }
        return TaskLeaveFacts(status: status, today: today, scheduled: scheduled,
                              areaId: areaId, projectId: projectId, deleted: deleted,
                              faded: fadedAt != nil, dropReason: dropReason,
                              proposal: proposal ?? false,
                              deadline: deadline, deferredDeadline: deferredDeadline,
                              assignedToOther: assignedToOther ?? false)
      }
    }
    struct Destination: Decodable {
      let kind: String
      let date: String?
      let areaId: String?
      let projectId: String?
    }
    struct Expected: Decodable {
      let cause: String
      let destination: Destination?
    }
    struct Case: Decodable {
      let name: String
      let before: Facts
      let after: Facts?
      let expected: Expected
    }
    let today: String
    let cases: [Case]
  }

  private static func fixture() throws -> Fixture {
    let url = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .appendingPathComponent("registry/shell-conformance/leave-cause.json")
    return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
  }

  private static func destination(_ d: Fixture.Destination?) -> TaskLeaveDestination? {
    guard let d else { return nil }
    switch d.kind {
    case "today": return .today
    case "anytime": return .anytime
    case "day": return d.date.map(TaskLeaveDestination.day)
    case "place": return .place(areaId: d.areaId, projectId: d.projectId)
    default: return nil
    }
  }

  @Test func conformance() throws {
    let fixture = try Self.fixture()
    #expect(!fixture.cases.isEmpty)
    for c in fixture.cases {
      let before = try #require(c.before.facts, "\(c.name): before status")
      let after = c.after.flatMap(\.facts)
      if c.after != nil { #expect(after != nil, "\(c.name): after status") }
      let leave = TaskLeaveRule.leaveCause(before: before, after: after, today: fixture.today)
      #expect(leave.cause.rawValue == c.expected.cause, "\(c.name): cause")
      #expect(leave.destination == Self.destination(c.expected.destination), "\(c.name): destination")
    }
  }

  @Test func exitsFollowTheSpecTable() {
    #expect(TaskLeave(.later, .day("2026-12-02")).exit == .forward)
    #expect(TaskLeave(.anytime, .anytime).exit == .forward)
    #expect(TaskLeave(.today, .today).exit == .back)
    #expect(TaskLeave(.moved, .place(areaId: nil, projectId: nil)).exit == .lift)
    #expect(TaskLeave(.deleted).exit == .delete)
    #expect(TaskLeave(.faded).exit == .dissolve)
    #expect(TaskLeave(.none).exit == .plain)
    #expect(TaskLeave(.done).exit == .settle)
    #expect(!TaskLeave(.deleted).showsChip)
    #expect(TaskLeave(.moved, .place(areaId: "a", projectId: nil)).showsChip)
  }

  @Test func tokensComeFromTheRegistry() {
    #expect(RegistryTokens.LeaveMotion.batchCap == 4)
    #expect(RegistryTokens.LeaveMotion.holdMs == 700)
  }
}
