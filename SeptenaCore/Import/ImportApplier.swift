import Foundation
import SwiftData

// Apply and undo (docs/MOVING_IN_SPEC.md §4.3, §4.5). Every write goes through
// the mutators, so imported rows sync, notify and order like any other edit.
// The ledger is written before the first row and after every few, so a crash
// mid-import leaves a `partial` batch whose lineage makes a re-run resume
// instead of duplicating.

struct ImportUndoResult: Sendable, Hashable {
  var deleted = 0
  /// Created rows left in place because the user changed them since.
  var keptEdited = 0
  /// Imported areas/projects left because they now hold the user's own tasks.
  var keptNonEmpty = 0
}

@MainActor
enum ImportApplier {

  /// The snapshot `ImportPlanner.plan` needs.
  static func existing(context: ModelContext) -> ImportExisting {
    // Earlier Things imports must be in the lineage before any plan reads it.
    ImportLegacyThingsLineage.migrateIfNeeded(context: context)
    let areas = (try? context.fetch(FetchDescriptor<AreaEntity>())) ?? []
    let projects = ((try? context.fetch(FetchDescriptor<ProjectEntity>())) ?? []).filter { $0.deletedAt == nil }
    let tasks = (try? context.fetch(FetchDescriptor<TaskEntity>(
      predicate: #Predicate { $0.deletedAt == nil }))) ?? []
    return ImportExisting(
      areas: areas.map { ($0.id, $0.title) },
      projects: projects.map { ($0.id, $0.title, $0.area) },
      liveTaskIDs: Set(tasks.map(\.id)),
      liveAreaIDs: Set(areas.map(\.id)),
      liveProjectIDs: Set(projects.map(\.id)),
      lineage: ImportLedger.lineage())
  }

  static func apply(
    plan: ImportPlan,
    context: ModelContext,
    taskMutator: TaskMutator,
    areasMutator: AreasMutator,
    projectsMutator: ProjectsMutator,
    onProgress: ((Double) -> Void)? = nil
  ) async throws -> ImportLedgerBatch {
    let source = "import:\(plan.source.app)"
    var batch = ImportLedgerBatch(
      id: plan.batchID, source: plan.source, options: plan.options, state: .applying,
      startedAt: Date(), report: plan.report, items: [], bundle: plan.bundle)
    try ImportLedger.save(batch)

    let total = Double(plan.areas.count + plan.projects.count + plan.headings.count + plan.tasks.count)
    var done = 0.0
    func record(_ item: ImportLedgerItem) throws {
      batch.items.append(item)
      done += 1
      if total > 0 { onProgress?(done / total) }
      if batch.items.count % 50 == 0 { try ImportLedger.save(batch) }
    }

    do {
      for area in plan.areas {
        if area.action == .create {
          _ = try await areasMutator.createWithExplicitID(id: area.septenaID, title: area.title, context: area.notes)
          if let emoji = area.emoji { try await areasMutator.setEmoji(id: area.septenaID, emoji: emoji) }
        }
        try record(ImportLedgerItem(entity: .area, sourceId: area.sourceId, septenaID: area.septenaID,
                                    action: area.action, fingerprint: area.action == .create ? area.title : nil))
      }

      for project in plan.projects {
        if project.action == .create {
          _ = try await projectsMutator.createWithExplicitID(
            id: project.septenaID, title: project.title, area: project.areaSeptenaID)
          if let notes = project.notes { try await projectsMutator.setNotes(id: project.septenaID, notes: notes) }
          switch project.status {
          case .active: break
          case .done: try await projectsMutator.setStatus(id: project.septenaID, status: .done)
          case .cancelled: try await projectsMutator.setStatus(id: project.septenaID, status: .cancelled)
          }
        }
        try record(ImportLedgerItem(entity: .project, sourceId: project.sourceId, septenaID: project.septenaID,
                                    action: project.action, fingerprint: project.action == .create ? project.title : nil))
      }

      // Headings before their member tasks so the link resolves.
      var headingIDBySource: [String: String] = [:]
      for heading in plan.headings {
        guard let created = taskMutator.createHeading(title: heading.title, project: heading.projectSeptenaID)
        else { continue }
        taskMutator.reorder(id: created.id, toPosition: heading.position)
        headingIDBySource[heading.sourceId] = created.id
        try record(ImportLedgerItem(entity: .heading, sourceId: heading.sourceId, septenaID: created.id,
                                    action: .create, fingerprint: fingerprint(taskID: created.id, context: context)))
      }

      for task in plan.tasks {
        let created = taskMutator.create(
          title: task.title,
          area: task.areaSeptenaID,
          project: task.projectSeptenaID,
          scheduled: task.scheduled,
          deadline: task.deadline,
          today: task.today,
          notes: task.notes,
          source: source,
          addedVia: .import)
        taskMutator.reorder(id: created.id, toPosition: task.position)
        if let heading = task.headingSourceId.flatMap({ headingIDBySource[$0] }) ?? task.existingHeadingID {
          taskMutator.setHeading(id: created.id, heading: heading)
        }
        if let reminder = task.reminder {
          taskMutator.setReminder(id: created.id, reminder: TaskReminder(fireAt: reminder.fireAt, mode: reminder.mode))
        }
        if let recurrence = task.recurrence {
          taskMutator.setRecurrence(id: created.id, recurrence: recurrence.recurrence)
        }
        for ref in task.refs {
          taskMutator.addTaskRef(taskID: created.id, input: ref.key, role: ref.role ?? .about,
                                 snapshot: ref.snapshot ?? TaskRefSnapshot())
        }
        writeMapped(taskID: created.id, checklist: task.checklist, tags: task.tags,
                    starred: task.starred, context: context, taskMutator: taskMutator)
        switch task.status {
        case .open: break
        case .done: taskMutator.complete(id: created.id)
        case .cancelled: taskMutator.cancel(id: created.id)
        }
        if task.trashed { taskMutator.delete(id: created.id) }
        try record(ImportLedgerItem(entity: .task, sourceId: task.sourceId, septenaID: created.id,
                                    action: .create, fingerprint: fingerprint(taskID: created.id, context: context)))
        // Task creation is synchronous; yield now and then so the progress
        // bar can draw during a large import.
        if batch.items.count % 25 == 0 { await Task.yield() }
      }
    } catch {
      batch.state = .partial
      batch.finishedAt = Date()
      batch.lastError = error.localizedDescription
      try? ImportLedger.save(batch)
      throw error
    }

    batch.state = .applied
    batch.finishedAt = Date()
    try ImportLedger.save(batch)
    return batch
  }

  // MARK: - Mapped fields and Fill in (I5)

  /// Writes checklist, tags and star onto a task: checklist items in order
  /// (a done item is then checked), tags matched by name (case-insensitive,
  /// trimmed) or created, the star when set.
  static func writeMapped(
    taskID: String, checklist: [ImportChecklistItem]?, tags: [String]?, starred: Bool,
    context: ModelContext, taskMutator: TaskMutator
  ) {
    for (index, item) in (checklist ?? []).enumerated() {
      guard let added = taskMutator.addChecklistItem(taskID: taskID, title: item.title, position: Double(index))
      else { continue }
      if item.done { taskMutator.updateChecklistItem(id: added.id, checked: true) }
    }
    var tagIDs: [String] = []
    for name in tags ?? [] {
      let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !trimmed.isEmpty else { continue }
      let tag = LocalCache.tag(named: trimmed, in: context) ?? taskMutator.createTag(name: trimmed)
      if let tag, !tagIDs.contains(tag.id) { tagIDs.append(tag.id) }
    }
    if !tagIDs.isEmpty { taskMutator.setTaskTags(id: taskID, tagIDs: tagIDs) }
    if starred { taskMutator.setStarred(id: taskID, starred: true) }
  }

  /// What a fill would set, per task. A field is a candidate only when the
  /// bundle has a value, the batch did not already write it (`mapped` in its
  /// report), and the task has nothing there now. Tasks that are gone or in
  /// Recently Deleted are skipped.
  struct FillTarget: Sendable, Hashable {
    var taskID: String
    var checklist: [ImportChecklistItem] = []
    var tags: [String] = []
    var starred = false
  }

  static func fillTargets(batch: ImportLedgerBatch, context: ModelContext) -> [FillTarget] {
    guard !batch.isLegacy, batch.state == .applied || batch.state == .partial,
          batch.fills?.isEmpty != false else { return [] }
    let written = Set(batch.report.fields.filter { $0.disposition == .mapped }.map(\.field))
    let bundleTasks = Dictionary(batch.bundle.tasks.map { ($0.sourceId, $0) }, uniquingKeysWith: { a, _ in a })
    let checklistCounts = LocalCache.checklistSummaryByTask(in: context)
    var out: [FillTarget] = []
    for item in batch.items where item.entity == .task && item.action == .create {
      guard let source = bundleTasks[item.sourceId] else { continue }
      let id = item.septenaID
      let rows = (try? context.fetch(FetchDescriptor<TaskEntity>(predicate: #Predicate { $0.id == id }))) ?? []
      var current: ImportFill.Current?
      if let row = rows.first, row.deletedAt == nil, !row.pendingDeletion {
        current = ImportFill.Current(
          hasChecklist: checklistCounts[id] != nil, hasTags: !row.tagIDs.isEmpty, starred: row.starred)
      }
      let decision = ImportFill.decide(
        source: ImportFill.Source(
          checklistCount: source.checklist?.count ?? 0, tagCount: source.tags?.count ?? 0,
          starred: source.starred == true),
        current: current, alreadyWritten: written)
      guard decision.any else { continue }
      out.append(FillTarget(
        taskID: id,
        checklist: decision.checklist ? source.checklist ?? [] : [],
        tags: decision.tags ? source.tags ?? [] : [],
        starred: decision.star))
    }
    return out
  }

  /// Counts the fill would change, for the "Fill in" button. Zero everywhere
  /// means no button.
  static func fillPreview(batch: ImportLedgerBatch, context: ModelContext) -> ImportFillRecord {
    count(fillTargets(batch: batch, context: context), date: Date())
  }

  private static func count(_ targets: [FillTarget], date: Date) -> ImportFillRecord {
    ImportFillRecord(
      date: date,
      checklists: targets.filter { !$0.checklist.isEmpty }.count,
      tags: targets.filter { !$0.tags.isEmpty }.count,
      stars: targets.filter(\.starred).count)
  }

  /// "Fill in": writes the kept bundle values onto the batch's tasks that
  /// still have that field empty, records what it did on the batch and saves
  /// the ledger. A field the user set stays as the user set it.
  @discardableResult
  static func fillMapped(
    batchID: String, context: ModelContext, taskMutator: TaskMutator
  ) throws -> ImportFillRecord {
    var batch: ImportLedgerBatch
    do { batch = try ImportLedger.load(batchID) } catch { throw ImportError.batchNotFound }
    let targets = fillTargets(batch: batch, context: context)
    for target in targets {
      writeMapped(taskID: target.taskID, checklist: target.checklist, tags: target.tags,
                  starred: target.starred, context: context, taskMutator: taskMutator)
    }
    let record = count(targets, date: Date())
    if !record.isEmpty {
      batch.fills = (batch.fills ?? []) + [record]
      try ImportLedger.save(batch)
    }
    return record
  }

  /// Deletes (to Recently Deleted) what the batch created and the user has
  /// not touched. Never purges, never deletes a merged container, never
  /// deletes a container that now holds the user's own rows.
  static func undo(
    batchID: String,
    context: ModelContext,
    taskMutator: TaskMutator,
    areasMutator: AreasMutator,
    projectsMutator: ProjectsMutator
  ) async throws -> ImportUndoResult {
    var batch: ImportLedgerBatch
    do { batch = try ImportLedger.load(batchID) } catch { throw ImportError.batchNotFound }
    guard !batch.isLegacy else { throw ImportError.legacyBatchNotUndoable }
    guard batch.state != .undone else { return ImportUndoResult() }

    var result = ImportUndoResult()
    var kept: [String] = []
    let created = batch.items.filter { $0.action == .create }
    let createdIDs = Set(created.map(\.septenaID))

    // Tasks first, headings after (deleting a heading dissolves its members).
    for entity in [ImportEntity.task, .heading] {
      for item in created where item.entity == entity {
        guard let fp = fingerprint(taskID: item.septenaID, context: context) else { continue }
        if fp == item.fingerprint {
          taskMutator.delete(id: item.septenaID)
          result.deleted += 1
        } else {
          result.keptEdited += 1
          kept.append(item.septenaID)
        }
      }
    }

    let liveTasks = (try? context.fetch(FetchDescriptor<TaskEntity>(
      predicate: #Predicate { $0.deletedAt == nil }))) ?? []
    let projects = (try? context.fetch(FetchDescriptor<ProjectEntity>())) ?? []
    let areas = (try? context.fetch(FetchDescriptor<AreaEntity>())) ?? []

    for item in created where item.entity == .project {
      guard let project = projects.first(where: { $0.id == item.septenaID }), project.deletedAt == nil else { continue }
      if liveTasks.contains(where: { $0.project == item.septenaID && !createdIDs.contains($0.id) }) {
        result.keptNonEmpty += 1; kept.append(item.septenaID); continue
      }
      if project.title != item.fingerprint {
        result.keptEdited += 1; kept.append(item.septenaID); continue
      }
      try await projectsMutator.delete(id: item.septenaID)
      result.deleted += 1
    }

    for item in created where item.entity == .area {
      guard let area = areas.first(where: { $0.id == item.septenaID }) else { continue }
      let holdsTasks = liveTasks.contains { $0.area == item.septenaID && !createdIDs.contains($0.id) }
      // A project in the area survives undo when the user made it, or when
      // undo kept it above.
      let holdsProjects = projects.contains {
        $0.deletedAt == nil && $0.area == item.septenaID
          && (!createdIDs.contains($0.id) || kept.contains($0.id))
      }
      if holdsTasks || holdsProjects {
        result.keptNonEmpty += 1; kept.append(item.septenaID); continue
      }
      if area.title != item.fingerprint {
        result.keptEdited += 1; kept.append(item.septenaID); continue
      }
      try await areasMutator.delete(id: item.septenaID)
      result.deleted += 1
    }

    batch.state = .undone
    batch.keptOnUndo = kept
    try ImportLedger.save(batch)
    return result
  }

  /// The fields a user edit would change, as the store holds them now. Nil
  /// when the row is gone or already deleted.
  static func fingerprint(taskID: String, context: ModelContext) -> String? {
    let rows = (try? context.fetch(FetchDescriptor<TaskEntity>(predicate: #Predicate { $0.id == taskID }))) ?? []
    guard let row = rows.first, row.deletedAt == nil else { return nil }
    return [
      row.title, row.notes ?? "", row.statusRaw, row.scheduled ?? "", row.deadline ?? "",
      row.today ? "1" : "0", row.area ?? "", row.project ?? "", row.heading ?? "",
    ].joined(separator: "\u{1F}")
  }
}
