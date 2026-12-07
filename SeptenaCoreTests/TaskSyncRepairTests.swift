import Foundation
import SwiftData
import Testing

/// Old rows the backend refuses are repaired locally (#547).
@Suite struct TaskSyncRepairTests {
  @MainActor
  private func makeContext() throws -> ModelContext {
    let schema = Schema([TaskEntity.self, TaskChecklistItemEntity.self, TaskAttachmentEntity.self,
                         TaskRefEntity.self, DoSessionEntity.self])
    let config = ModelConfiguration(schema: schema, isStoredInMemoryOnly: true, cloudKitDatabase: .none)
    return ModelContext(try ModelContainer(for: schema, configurations: [config]))
  }

  @MainActor
  @Test func badTaskIDGetsAValidIDAndItsItemsFollow() throws {
    let context = try makeContext()
    context.insert(TaskEntity(id: "bad id/1", title: "Old"))
    context.insert(TaskChecklistItemEntity(id: "item1", taskID: "bad id/1", title: "a"))
    context.insert(TaskChecklistItemEntity(id: "item2", taskID: "bad id/1", title: "b"))
    try context.save()

    let repairs = TaskSyncRepair.run(in: context)

    #expect(repairs.count == 1)
    #expect(repairs[0].field == .id)
    #expect(repairs[0].oldID == "bad id/1")
    let newID = repairs[0].newID
    #expect(TaskBackendMapping.isValidID(newID))
    let tasks = try context.fetch(FetchDescriptor<TaskEntity>())
    #expect(tasks.map(\.id) == [newID])
    let items = try context.fetch(FetchDescriptor<TaskChecklistItemEntity>())
    #expect(items.count == 2)
    #expect(items.allSatisfy { $0.taskID == newID })
    #expect(TaskSyncRepair.run(in: context).isEmpty)
  }

  @Test func yearTenThousandCreatedDateMapsToNull() {
    let date = Date(timeIntervalSince1970: 253_402_300_800 + 86_400)
    #expect(!TaskBackendMapping.hasValidStampPrefix(TaskBackendMapping.stamp(date)))
    #expect(TaskBackendMapping.createdAtField(date) == .null)
    #expect(TaskBackendMapping.createdAtField(.distantPast) == .null)
    #expect(TaskBackendMapping.createdAtField(Date(timeIntervalSince1970: 1_700_000_000)) != .null)
  }
}
