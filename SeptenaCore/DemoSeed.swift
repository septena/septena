#if DEBUG
import Foundation
import SwiftData

/// DEBUG-only curated dataset for App Store / marketing screenshots and UI
/// keyboard-contract tests. Reads one cast person's moment from `registry/cast`
/// (ADR 0030, generated into `DemoCastFixtures` for DEBUG builds) and inserts
/// directly into the `ModelContext` (NOT mutators — no sync, no notifications).
/// Only runs when `DemoSeedMode.isOn`, against the in-memory store, so it never
/// touches real data.
public enum DemoSeed {
  @MainActor
  public static func populate(
    context ctx: ModelContext,
    today: String,
    personID: String? = DemoSeedMode.castPersonID()
  ) {
    guard (try? ctx.fetchCount(FetchDescriptor<TaskEntity>())) == 0 else { return }

    if let plan = DemoCastSeed.makePlan(personID: personID, today: today) {
      apply(plan, to: ctx)
    }
    if ProcessInfo.processInfo.arguments.contains("-SeptenaTaskContractSeed") {
      seedTaskKeyboardContract(ctx, today: today)
    }
    StoreHealth.save(ctx, op: "DemoSeed.populate")
  }

  // MARK: - Cast plan insertion

  @MainActor
  private static func apply(_ plan: DemoSeedPlan, to ctx: ModelContext) {
    for area in plan.areas {
      ctx.insert(AreaEntity(
        id: area.id,
        title: area.title,
        emoji: area.emoji,
        position: area.position
      ))
    }
    for project in plan.projects {
      ctx.insert(ProjectEntity(
        id: project.id,
        title: project.title,
        area: project.area,
        created: project.created,
        position: project.position
      ))
    }
    for task in plan.tasks {
      let entity = TaskEntity(
        id: task.id,
        title: task.title,
        statusRaw: task.statusRaw,
        created: task.created,
        scheduled: task.scheduled,
        deadline: task.deadline,
        today: task.today,
        todaySetOn: task.todaySetOn,
        completedAt: task.completedAt,
        area: task.area,
        project: task.project,
        notes: task.notes,
        conversationJSON: task.conversationJSON,
        position: task.position,
        source: task.source,
        sourceClient: task.sourceClient,
        addedVia: task.addedVia,
        acknowledgedAt: task.acknowledgedAt,
        createdAt: task.createdAt
      )
      entity.touchedAt = task.touchedAt
      entity.fadedAt = task.fadedAt
      entity.recurrence = task.recurrence
      ctx.insert(entity)
    }
  }

  /// Dense Today list used only by executable keyboard-contract UI tests.
  private static func seedTaskKeyboardContract(_ ctx: ModelContext, today: String) {
    for index in 0..<48 {
      let ordinal = String(format: "%02d", index + 1)
      ctx.insert(TaskEntity(
        id: "demo-keyboard-task-\(index)",
        title: "Keyboard Contract \(ordinal)",
        today: true,
        position: 1_000_000 + Double(index) * 1_024
      ))
    }
    ctx.insert(TaskEntity(
      id: "demo-keyboard-hidden-completed",
      title: "Hidden keyboard-contract completion",
      statusRaw: TaskStatus.done.rawValue,
      today: true,
      completedAt: today,
      position: 1_000_000 + 2_560
    ))
  }
}
#endif
