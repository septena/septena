import Foundation
import SwiftData

/// Host-app consumer of items queued by `ShareExtension`, and publisher of the
/// App Group indices (`links.json` and `places.json`) the extension reads.
///
/// Every App Group read/write is gated on `#if os(iOS)` so non-sandboxed
/// `SeptenaMac` never touches the group container (avoiding the macOS App Data
/// TCC prompt documented in `SeptenaAppGroup.swift`).
@MainActor
enum SharedTaskCaptureImporter {
  static func importPending(
    using mutator: TaskMutator,
    attachmentStore: TaskAttachmentStore? = nil
  ) {
    #if os(macOS)
    return
    #else
    let destination = SharedTaskCaptureDestination.current
    for (claimedURL, capture) in SharedTaskCaptureQueue.claimAll(for: destination) {
      let trimmedTitle = capture.title.trimmingCharacters(in: .whitespacesAndNewlines)
      let title = !trimmedTitle.isEmpty
        ? trimmedTitle
        : (capture.reference?.title
          ?? capture.sourceURL.map { ShareCaptureParser.displayHost(for: $0) }
          ?? capture.attachments.first.map {
            ShareCaptureParser.defaultTitle(forFilename: $0.filename, isImage: false)
          }
          ?? "")
      guard !title.isEmpty else {
        SharedTaskCaptureQueue.cleanupAttachments(for: destination, captureID: capture.id)
        SharedTaskCaptureQueue.finish(claimedURL)
        continue
      }

      let notes = capture.notes.trimmingCharacters(in: .whitespacesAndNewlines)
      let (resolvedArea, resolvedProject) = resolvePlace(
        areaID: capture.areaID,
        projectID: capture.projectID
      )
      let scheduledDate: Date? = capture.today
        ? nil
        : capture.scheduled.flatMap { ShareCaptureParser.parseDay($0) }

      let task = mutator.create(
        title: title,
        area: resolvedArea,
        project: resolvedProject,
        scheduled: scheduledDate,
        today: capture.today,
        notes: notes.isEmpty ? nil : notes,
        source: "share_extension",
        addedVia: .share
      )

      if let ref = capture.reference {
        let subtitle = ref.sourceApp
          ?? URL(string: ref.url).map { ShareCaptureParser.displayHost(for: $0) }
        let snapshot = TaskRefSnapshot(title: ref.title, subtitle: subtitle, url: ref.url)
        _ = mutator.addTaskRef(taskID: task.id, input: ref.url, role: .from, snapshot: snapshot)
      } else if let url = capture.sourceURL {
        let snapshot = TaskRefSnapshot(
          subtitle: ShareCaptureParser.displayHost(for: url),
          url: url.absoluteString
        )
        _ = mutator.addTaskRef(taskID: task.id, input: url.absoluteString, role: .from, snapshot: snapshot)
      }

      if !capture.attachments.isEmpty {
        let store = attachmentStore ?? SeptenaServices.shared.taskAttachmentStore
        for staged in capture.attachments {
          guard let fileURL = SharedTaskCaptureQueue.attachmentURL(
            for: destination,
            relativePath: staged.relativePath
          ), FileManager.default.fileExists(atPath: fileURL.path) else { continue }
          do {
            try store.add(taskID: task.id, sourceURL: fileURL)
          } catch is TaskAttachmentNotInPlan {
            SeptenaLog.info("[ShareImport] skipped attachment (not in plan) task=\(task.id)")
          } catch {
            SeptenaLog.error("[ShareImport] failed to attach \(staged.filename) task=\(task.id)", error)
          }
        }
      }

      SharedTaskCaptureQueue.cleanupAttachments(for: destination, captureID: capture.id)
      SharedTaskCaptureQueue.finish(claimedURL)
    }
    #endif
  }

  /// Validates the extension's chosen area/project against live local structure,
  /// falling back to the project's parent area or Inbox if deleted since snapshotting.
  private static func resolvePlace(areaID: String?, projectID: String?) -> (area: String?, project: String?) {
    if let projectID,
       let project = StructureCache.project(id: projectID),
       project.deletedAt == nil,
       project.status == .active {
      return (nil, project.id)
    }
    if let areaID,
       let area = StructureCache.area(id: areaID) {
      return (area.id, nil)
    }
    return (nil, nil)
  }

  /// What the Share extension reads, written when the app leaves the
  /// foreground. Nothing while App Lock hides the tasks.
  static func publishLinkIndex(in context: ModelContext) {
    #if os(iOS)
    SharedTaskCaptureQueue.saveLinkIndex(
      TasksWidgetBuilder.isAppLockRedacted() ? nil : TaskRefLookup.shareIndex(in: context),
      for: .current
    )
    publishPlaceSnapshot(in: context)
    #endif
  }

  /// Publishes ordered areas, active projects and attachment plan limits for
  /// the Share extension's Place picker and plan gate.
  static func publishPlaceSnapshot(in context: ModelContext) {
    #if os(iOS)
    let blocksNewFiles = PlanStatus.shared.blocksNewFiles
    if TasksWidgetBuilder.isAppLockRedacted() {
      SharedTaskCaptureQueue.savePlaceSnapshot(
        SharedTaskPlaceSnapshot(areas: [], projects: [], blocksNewFiles: blocksNewFiles),
        for: .current
      )
      return
    }
    let (areas, projects) = StructureCache.snapshot(in: context)
    let areaOptions = areas
      .map { SharedTaskPlaceSnapshot.AreaOption(id: $0.id, title: $0.title, emoji: $0.emoji) }
    let projectOptions = projects
      .filter { $0.deletedAt == nil && $0.status == .active }
      .map { SharedTaskPlaceSnapshot.ProjectOption(id: $0.id, title: $0.title, areaID: $0.area) }
    SharedTaskCaptureQueue.savePlaceSnapshot(
      SharedTaskPlaceSnapshot(
        areas: areaOptions,
        projects: projectOptions,
        blocksNewFiles: blocksNewFiles
      ),
      for: .current
    )
    #endif
  }

  /// Account switch, sign-out or delete: clear the cached extension indices.
  static func clearLinkIndex() {
    #if os(iOS)
    SharedTaskCaptureQueue.saveLinkIndex(nil, for: .current)
    SharedTaskCaptureQueue.savePlaceSnapshot(nil, for: .current)
    #endif
  }
}
