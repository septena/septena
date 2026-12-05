import Foundation

// "Fill in" rules (docs/MOVING_IN_SPEC.md I5). Foundation only, so the
// hermetic SeptenaCoreTests bundle can run them. `ImportApplier` reads the
// store and the ledger, then asks `ImportFill.decide` what to write.

/// One "Fill in" run on a batch: how many tasks got each field.
struct ImportFillRecord: Codable, Sendable, Hashable {
  var date: Date
  var checklists = 0
  var tags = 0
  var stars = 0

  var isEmpty: Bool { checklists == 0 && tags == 0 && stars == 0 }
}

enum ImportFill {
  /// The fields a task carries since I5 (checklist, tags, star). The planner
  /// reports exactly these as `mapped`.
  static let mappedFields: Set<String> = ["checklist", "tags", "starred"]

  /// What the bundle holds for one task.
  struct Source: Sendable, Hashable {
    var checklistCount = 0
    var tagCount = 0
    var starred = false
  }

  /// What the task holds now. Nil state means the task is gone, or in
  /// Recently Deleted.
  struct Current: Sendable, Hashable {
    var hasChecklist = false
    var hasTags = false
    var starred = false
  }

  struct Decision: Sendable, Hashable {
    var checklist = false
    var tags = false
    var star = false
    var any: Bool { checklist || tags || star }
  }

  /// A field is set only when the bundle has a value, the batch did not
  /// already write it (`alreadyWritten`), and the task has nothing there now.
  static func decide(
    source: Source, current: Current?, alreadyWritten: Set<String>
  ) -> Decision {
    guard let current else { return Decision() }
    return Decision(
      checklist: source.checklistCount > 0 && !current.hasChecklist && !alreadyWritten.contains("checklist"),
      tags: source.tagCount > 0 && !current.hasTags && !alreadyWritten.contains("tags"),
      star: source.starred && !current.starred && !alreadyWritten.contains("starred"))
  }
}
