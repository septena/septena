import Foundation
import SwiftData

/// One local repair pass for old rows the backend refuses (#547). The rows come
/// from the CloudKit era, before the backend ID and stamp rules existed. The
/// pass keeps every field and every child row. The backend never saw these IDs,
/// so nothing is queued for it.
enum TaskSyncRepair {
  struct Repair: Equatable {
    enum Field: String { case id, createdAt }
    let field: Field
    let oldID: String
    let newID: String
  }

  /// Fixes the rows in `context` and saves once when anything changed.
  /// Returns what it changed, in order.
  @discardableResult
  static func run(in context: ModelContext, newID: () -> String = defaultNewID) -> [Repair] {
    guard let tasks = try? context.fetch(FetchDescriptor<TaskEntity>()) else { return [] }
    var repairs: [Repair] = []
    var taken = Set(tasks.map(\.id))
    var renamed: [String: String] = [:]

    for t in tasks where t.createdAt != .distantPast
      && !TaskBackendMapping.hasValidStampPrefix(TaskBackendMapping.stamp(t.createdAt)) {
      t.createdAt = .distantPast
      repairs.append(Repair(field: .createdAt, oldID: t.id, newID: t.id))
    }

    for t in tasks where !TaskBackendMapping.isValidID(t.id) {
      let old = t.id
      var fresh = newID()
      while taken.contains(fresh) || !TaskBackendMapping.isValidID(fresh) { fresh = newID() }
      taken.insert(fresh)
      renamed[old] = fresh
      t.id = fresh
      repairs.append(Repair(field: .id, oldID: old, newID: fresh))
    }

    if !renamed.isEmpty {
      for t in tasks {
        if let h = t.heading, let to = renamed[h] { t.heading = to }
        var convo = t.conversation
        if convo.subtasks.contains(where: { renamed[$0] != nil }) {
          convo.subtasks = convo.subtasks.map { renamed[$0] ?? $0 }
          t.conversation = convo
        }
      }
      for row in (try? context.fetch(FetchDescriptor<TaskChecklistItemEntity>())) ?? [] {
        if let to = renamed[row.taskID] { row.taskID = to }
        if !TaskBackendMapping.isValidID(row.id) { row.id = fresh(&taken, newID) }
      }
      for row in (try? context.fetch(FetchDescriptor<TaskAttachmentEntity>())) ?? [] {
        if let to = renamed[row.taskID] { row.taskID = to }
        if !TaskBackendMapping.isValidID(row.id) { row.id = fresh(&taken, newID) }
      }
      for row in (try? context.fetch(FetchDescriptor<TaskRefEntity>())) ?? [] {
        if let to = renamed[row.taskID] { row.taskID = to }
        if !TaskBackendMapping.isValidID(row.id) { row.id = fresh(&taken, newID) }
      }
      for row in (try? context.fetch(FetchDescriptor<DoSessionEntity>())) ?? [] {
        if let to = renamed[row.taskID] { row.taskID = to }
        if !TaskBackendMapping.isValidID(row.id) { row.id = fresh(&taken, newID) }
      }
    }

    if !repairs.isEmpty { StoreHealth.save(context, op: "taskSyncRepair") }
    return repairs
  }

  static func defaultNewID() -> String { IDShortcode.generate(length: 8) }

  private static func fresh(_ taken: inout Set<String>, _ newID: () -> String) -> String {
    var id = newID()
    while taken.contains(id) || !TaskBackendMapping.isValidID(id) { id = newID() }
    taken.insert(id)
    return id
  }
}
