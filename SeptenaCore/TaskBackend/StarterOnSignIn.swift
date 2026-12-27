import Foundation
import SwiftData

// The starter project on the first sign-in from local mode (#943, ADR 0077 §2).
// Port of the web reference `web/src/lib/sync/starterOnSignIn.ts`.
//
// Local mode seeds the "Welcome to Septena" project on the device before the
// device knows an account. Signing in sends every local row to the account.
// When that account already finished its first run (the synced `onboardedAt`
// is set), it already had its welcome: an untouched starter project is noise
// there, so the device drops it before the outbox drains. A starter project
// the person used (a task completed, edited, answered or added; the project
// renamed or filed) is their data and goes to the account like every other row.
//
// The device keeps a mark of the seeded project. The mark exists only between
// a local-mode seed and the first sync after sign-in; that sync settles it
// (drop or keep) and removes it.
//
// Tasks that need an account (connect an agent, open a second device) stay out
// of local mode. The mark holds their text, and a new account gets them then.

/// What local mode seeded: the project, its tasks, and the time the seed finished.
struct StarterMark: Codable, Equatable, Sendable {
  var projectID: String
  /// Seeded task id to the title it was seeded with.
  var tasks: [String: String]
  var title: String
  var notes: String?
  /// After the last seed write. A user gesture stamps `touchedAt` later than this.
  var seededAt: Date
  /// The tasks that wait for an account. Nil in a mark from an older version.
  var later: [LaterTask]? = nil

  struct LaterTask: Codable, Equatable, Sendable {
    var title: String
    var notes: String?
  }

  private static let key = "septena.starterProjectMark"

  static func read(_ defaults: UserDefaults = .standard) -> StarterMark? {
    guard let data = defaults.data(forKey: key) else { return nil }
    return try? JSONDecoder().decode(StarterMark.self, from: data)
  }

  func write(_ defaults: UserDefaults = .standard) {
    guard let data = try? JSONEncoder().encode(self) else { return }
    defaults.set(data, forKey: Self.key)
  }

  static func clear(_ defaults: UserDefaults = .standard) {
    defaults.removeObject(forKey: key)
  }
}

enum StarterOnSignIn {
  /// The starter tasks a new account still has to get. An account that finished
  /// its first run already had them, and a project the person deleted or closed
  /// gets nothing back.
  @MainActor
  static func tasksToAdd(_ mark: StarterMark, accountOnboarded: Bool,
                         context: ModelContext) -> [StarterMark.LaterTask] {
    guard !accountOnboarded, let later = mark.later else { return [] }
    let projectID = mark.projectID
    guard let project = try? context.fetch(FetchDescriptor<ProjectEntity>(
      predicate: #Predicate { $0.id == projectID })).first,
      project.deletedAt == nil, project.status == .active else { return [] }
    return later
  }

  /// True when the starter project goes: the account already finished its
  /// first run and the person never touched the project. Any doubt keeps it:
  /// a kept starter project is the old behavior, a dropped one the person
  /// used would be lost work.
  @MainActor
  static func shouldDrop(_ mark: StarterMark, accountOnboarded: Bool, context: ModelContext) -> Bool {
    guard accountOnboarded else { return false }
    let projectID = mark.projectID
    guard let project = try? context.fetch(FetchDescriptor<ProjectEntity>(
      predicate: #Predicate { $0.id == projectID })).first else { return false }
    guard project.deletedAt == nil, project.status == .active, project.area == nil,
          project.title == mark.title, project.notes == mark.notes else { return false }

    let seededIDs = Array(mark.tasks.keys)
    let inProject = (try? context.fetch(FetchDescriptor<TaskEntity>(
      predicate: #Predicate { $0.project == projectID }))) ?? []
    let seededRows = (try? context.fetch(FetchDescriptor<TaskEntity>(
      predicate: #Predicate { seededIDs.contains($0.id) }))) ?? []
    // A task added to the project is a touch.
    if inProject.contains(where: { mark.tasks[$0.id] == nil }) { return false }
    // A seeded task that is gone is a touch.
    guard seededRows.count == mark.tasks.count else { return false }
    for t in seededRows {
      // A seeded task sits in the project, or in the Inbox (the starter Inbox task, ADR 0087).
      let inPlace = t.project == projectID || (t.project == nil && t.area == nil)
      guard t.deletedAt == nil, t.status == .open, inPlace, t.title == mark.tasks[t.id] else { return false }
      if let touched = t.touchedAt, touched > mark.seededAt { return false }
      // Seeding writes only provider turns: a user turn is an answer.
      if t.conversation.thread.contains(where: { $0.role != .provider }) { return false }
    }
    // A checklist item, a link or a file on a starter task is a touch.
    if let n = try? context.fetchCount(FetchDescriptor<TaskChecklistItemEntity>(
      predicate: #Predicate { seededIDs.contains($0.taskID) })), n > 0 { return false }
    if let n = try? context.fetchCount(FetchDescriptor<TaskRefEntity>(
      predicate: #Predicate { seededIDs.contains($0.taskID) })), n > 0 { return false }
    if let n = try? context.fetchCount(FetchDescriptor<TaskAttachmentEntity>(
      predicate: #Predicate { seededIDs.contains($0.taskID) })), n > 0 { return false }
    return true
  }
}
