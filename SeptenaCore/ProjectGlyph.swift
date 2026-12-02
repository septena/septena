import Foundation
import SwiftData

/// The one glyph rule for a project (#1061, docs/PROJECT_CHECKLIST_SPEC.md).
/// A Checklist project (`checklistMode != nil`) draws the dashed checklist
/// ring; every other project draws its progress ring. Every surface that
/// draws a project glyph reads this value, so no call site checks
/// `checklistMode` itself. The renderers are `ProjectGlyphIcon` (SwiftUI)
/// and `KitGlyph.project` (AppKit).
enum ProjectGlyph: Hashable {
  /// A regular project: the share of its tasks done (0...1).
  case progress(Double)
  /// A Checklist project: it has no progress, so its ring never fills.
  case checklist

  init(_ project: Project?, progress: Double) {
    self = ProjectChecklist.isChecklist(project) ? .checklist : .progress(progress)
  }

  /// `ratios` is `LocalCache.projectCompletionRatios`.
  init(_ project: Project?, ratios: [String: Double]) {
    self.init(project, progress: project.flatMap { ratios[$0.id] } ?? 0)
  }

  /// For a surface that holds only the project's id: looks the project up in
  /// `projects` (a structure snapshot the caller already has).
  init(projectId: String, projects: [Project], ratios: [String: Double]) {
    self.init(projects.first { $0.id == projectId }, progress: ratios[projectId] ?? 0)
  }

  /// For a surface with only the project's id and a context: both reads are
  /// memoized (`StructureCache`, `projectCompletionRatios`).
  @MainActor
  static func forProject(id: String, in context: ModelContext) -> ProjectGlyph {
    ProjectGlyph(projectId: id, projects: StructureCache.snapshot(in: context).projects,
                 ratios: LocalCache.projectCompletionRatios(in: context))
  }
}
