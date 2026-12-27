import Foundation
import SwiftData
import Testing

/// #828: checking a scheduled Checklist row goes through the same path the
/// list uses (`TaskUndo.completeOne`), and Undo puts back the original date
/// and Today flag. A check never writes a completion, so the Logbook (done
/// rows with a `completedAt`) has no entry before, after or after Undo.
@MainActor
@Suite(.serialized) struct ChecklistCheckUndoTests {
  private func makeMutator() throws -> (TaskMutator, ModelContext) {
    let schema = Schema([TaskEntity.self, TaskAttachmentEntity.self, TaskChecklistItemEntity.self,
                         TaskRefEntity.self, DoSessionEntity.self, StatDayEntity.self, TagEntity.self,
                         ProjectEntity.self, AreaEntity.self, SettingsEntity.self, SectionEntity.self])
    let config = ModelConfiguration(schema: schema, isStoredInMemoryOnly: true, cloudKitDatabase: .none)
    let container = try ModelContainer(for: schema, configurations: [config])
    let context = ModelContext(container)
    return (TaskMutator(context: context, ckEngine: CKEngine()), context)
  }

  private func logbookEntries(_ context: ModelContext) throws -> [TaskEntity] {
    try context.fetch(FetchDescriptor<TaskEntity>()).filter {
      $0.status == .done || $0.completedAt != nil
    }
  }

  @Test func checkThenUndoRestoresDateAndTodayAndLeavesNoLogbookEntry() throws {
    let (mutator, context) = try makeMutator()
    context.insert(ProjectEntity(id: "groceries", title: "Groceries", checklistModeRaw: "groceries"))
    context.insert(TaskEntity(id: "milk", title: "Milk", scheduled: "2026-11-27", today: true,
                              project: "groceries"))
    try context.save()
    TaskUndo.manager.groupsByEvent = false
    defer { TaskUndo.manager.groupsByEvent = true; TaskUndo.removeAll() }
    TaskUndo.removeAll()

    TaskUndo.manager.beginUndoGrouping()
    #expect(TaskUndo.completeOne(id: "milk", mutator: mutator))
    TaskUndo.manager.endUndoGrouping()

    let checked = try #require(context.fetch(FetchDescriptor<TaskEntity>()).first { $0.id == "milk" })
    #expect(checked.status == .checklistChecked)
    #expect(checked.scheduled == nil)
    #expect(checked.today == false)
    #expect(checked.completedAt == nil)
    #expect(checked.project == "groceries")
    #expect(try logbookEntries(context).isEmpty)

    TaskUndo.undo()

    let restored = try #require(context.fetch(FetchDescriptor<TaskEntity>()).first { $0.id == "milk" })
    #expect(restored.status == .open)
    #expect(restored.scheduled == "2026-11-27")
    #expect(restored.today == true)
    #expect(restored.completedAt == nil)
    #expect(try logbookEntries(context).isEmpty)
  }
}
