import Foundation
import Testing

/// Old rows the backend refuses are repaired locally (#547). The SwiftData
/// pass (`TaskSyncRepair`) uses these two pure pieces.
@Suite struct TaskSyncRepairTests {
  @Test func badTaskIDGetsAValidIDAndItsItemsFollow() {
    let ids = ["bad id/1", "good1"]
    var made = ["good1", "fresh77x"]
    let renames = TaskIDRepairPlan.renames(ids: ids) { made.removeFirst() }

    #expect(renames.count == 1)
    let newID = renames["bad id/1"]
    #expect(newID == "fresh77x")
    #expect(newID.map(BackendRules.isValidID) == true)

    let items = [("item1", "bad id/1"), ("item2", "bad id/1"), ("item3", "good1")]
    let followed = items.map { TaskIDRepairPlan.follow($0.1, renames) }
    #expect(followed == ["fresh77x", "fresh77x", "good1"])
  }

  @Test func validIDsAreLeftAlone() {
    #expect(TaskIDRepairPlan.renames(ids: ["a1", "b_2", "c:3"]) { "zzzz" }.isEmpty)
  }

  @Test func yearTenThousandCreatedDateMapsToNull() {
    let date = Date(timeIntervalSince1970: 253_402_300_800 + 86_400)
    #expect(!BackendRules.hasValidStampPrefix(BackendRules.stamp(date)))
    #expect(BackendRules.createdAtField(date) == .null)
    #expect(BackendRules.createdAtField(.distantPast) == .null)
    #expect(BackendRules.createdAtField(Date(timeIntervalSince1970: 1_700_000_000)) != .null)
  }
}
