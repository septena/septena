import Foundation
import SwiftData
import SeptenaSharedCore
import UniformTypeIdentifiers

// Open-format export (ADR 0081, docs/OPEN_STANDARDS_SPEC.md §4, docs/DATA_EXPORT_SPEC.md).
// JSCalendar, iCalendar (.ics) and todo.txt. The shared core writes every task
// (`taskToJscalendar`, `taskToVtodo`, `taskToTodotxt`); this file only groups the
// tasks by list, the same way as web (`web/src/lib/openExport.ts`), and joins the
// core's output into files. No rule about a task lives here.

enum OpenExportFormat: String, CaseIterable {
  case jscalendar
  case ics
  case todotxt

  var coreFunction: String {
    switch self {
    case .jscalendar: return "taskToJscalendar"
    case .ics: return "taskToVtodo"
    case .todotxt: return "taskToTodotxt"
    }
  }
}

@MainActor
enum OpenExport {
  struct Result {
    let url: URL
    let contentType: UTType
    /// Tasks the core refused (for example a malformed date). They are left out, never half written.
    let skipped: Int
  }

  private typealias Group = OpenExportGroup<TaskEntity>

  private static let uidSuffix = "@septena.app"
  private static let prodID = "-//Septena//Tasks//EN"

  /// Writes the export into `work` and returns the file (a .zip when several .ics lists go out).
  static func build(format: OpenExportFormat,
                    includeCompleted: Bool,
                    context: ModelContext,
                    into work: URL,
                    now: Date = .now) throws -> Result {
    // Areas and projects in the shared list order (position 0 sinks), tasks in manual order.
    let areas = TaskStructureOrder.orderedAreas(LocalCache.areas(in: context))
    let liveProjectIDs = Set(try context.fetch(FetchDescriptor<ProjectEntity>())
      .filter { $0.deletedAt == nil }.map(\.id))
    let projects = TaskStructureOrder.orderedProjects(LocalCache.projects(in: context))
      .filter { liveProjectIDs.contains($0.id) }
    let all = try context.fetch(FetchDescriptor<TaskEntity>(
      sortBy: [SortDescriptor(\.position), SortDescriptor(\.createdAt), SortDescriptor(\.id)]))
      .filter { $0.deletedAt == nil && !$0.pendingDeletion }
    let titleOf = Dictionary(all.map { ($0.id, $0.title) }, uniquingKeysWith: { first, _ in first })
    let tasks = all.filter { !$0.isHeading && (includeCompleted || $0.status == .open) }
    let items = try context.fetch(FetchDescriptor<TaskChecklistItemEntity>(sortBy: [SortDescriptor(\.position), SortDescriptor(\.id)]))
    var checklists: [String: [TaskChecklistItemEntity]] = [:]
    for item in items { checklists[item.taskID, default: []].append(item) }

    let noListTitle = RegistrySettings.copy("export_formats", "openExportNoList")
    let groups = OpenExportLayout.group(
      items: tasks,
      projects: projects.map { ($0.id, $0.title) },
      areas: areas.map { ($0.id, $0.title) },
      noListTitle: noListTitle,
      project: { $0.project },
      area: { $0.area })
    let projectTitle = Dictionary(projects.map { ($0.id, $0.title) }, uniquingKeysWith: { first, _ in first })
    let areaTitle = Dictionary(areas.map { ($0.id, $0.title) }, uniquingKeysWith: { first, _ in first })
    let nowStamp = TaskBackendMapping.stamp(now)

    var skipped = 0
    var exported = 0
    var firstError: Error?

    /// The core's JSON output for one task, or nil when the core refuses it.
    func convert(_ task: TaskEntity) -> [String: Any]? {
      guard case .success(let plan) = TaskBackendMapping.task(task) else {
        skipped += 1
        return nil
      }
      var row = plan.fields
      row["id"] = .string(task.id)
      var input: [String: BackendJSON] = ["task": .object(present(row)), "now": .string(nowStamp)]
      let list = (checklists[task.id] ?? []).compactMap { item -> BackendJSON? in
        guard case .success(let p) = TaskBackendMapping.checklistItem(item) else { return nil }
        var fields = p.fields
        fields["id"] = .string(item.id)
        return .object(present(fields))
      }
      if !list.isEmpty { input["checklist"] = .array(list) }
      if format == .todotxt {
        input["names"] = .object(present([
          "project": task.project.flatMap { projectTitle[$0] }.map { .string($0) } ?? .null,
          "area": task.area.flatMap { areaTitle[$0] }.map { .string($0) } ?? .null,
          "heading": task.heading.flatMap { titleOf[$0] }.map { .string($0) } ?? .null,
        ]))
      }
      do {
        let data = try JSONEncoder().encode(BackendJSON.object(input))
        let out = try invokeJson(function: format.coreFunction, inputJson: String(decoding: data, as: UTF8.self))
        guard let object = try JSONSerialization.jsonObject(with: Data(out.utf8)) as? [String: Any] else {
          throw CocoaError(.coderReadCorrupt)
        }
        exported += 1
        return object
      } catch {
        skipped += 1
        if firstError == nil { firstError = error }
        return nil
      }
    }

    func finish(_ url: URL, _ type: UTType) throws -> Result {
      if exported == 0, skipped > 0, let firstError { throw firstError }
      return Result(url: url, contentType: type, skipped: skipped)
    }

    let stamp = TaskJSONTransfer.todayStamp

    switch format {
    case .jscalendar:
      var out: [[String: Any]] = []
      for group in groups {
        let entries = group.items.compactMap { convert($0)?["jscalendar"] }
        out.append(["@type": "Group", "uid": group.key + uidSuffix, "title": group.title, "entries": entries])
      }
      var data = try JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
      data.append(Data("\n".utf8))
      let url = work.appendingPathComponent("septena-jscalendar-\(stamp).json")
      try data.write(to: url, options: .atomic)
      return try finish(url, .json)

    case .ics:
      let lists = groups.isEmpty ? [Group(key: "none", title: noListTitle, items: [])] : groups
      var calendars: [(title: String, text: String)] = []
      for group in lists {
        var text = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:\(prodID)\r\n"
        text += OpenExportLayout.foldLine("X-WR-CALNAME:\(OpenExportLayout.escapeText(group.title))")
        for task in group.items {
          if let out = convert(task), let vcalendar = out["vtodo"] as? String, let block = OpenExportLayout.vtodoBlock(vcalendar) {
            text += block
          }
        }
        calendars.append((group.title, text + "END:VCALENDAR\r\n"))
      }
      let icsType = UTType(filenameExtension: "ics") ?? .calendarEvent
      if calendars.count == 1 {
        let url = work.appendingPathComponent("septena-\(OpenExportLayout.slug(calendars[0].title))-\(stamp).ics")
        try Data(calendars[0].text.utf8).write(to: url, options: .atomic)
        return try finish(url, icsType)
      }
      let bundleName = "septena-ics-\(stamp)"
      let stage = work.appendingPathComponent(bundleName, isDirectory: true)
      try FileManager.default.createDirectory(at: stage, withIntermediateDirectories: true)
      let names = OpenExportLayout.uniqueNames(calendars.map(\.title), ext: "ics")
      for (index, calendar) in calendars.enumerated() {
        try Data(calendar.text.utf8).write(to: stage.appendingPathComponent(names[index]), options: .atomic)
      }
      let zipURL = work.appendingPathComponent("\(bundleName).zip")
      try TaskExportBundle.zipDirectory(stage, to: zipURL)
      try? FileManager.default.removeItem(at: stage)
      return try finish(zipURL, .zip)

    case .todotxt:
      // Open tasks first, then done and cancelled, each in list order.
      var open: [String] = []
      var closed: [String] = []
      for group in groups {
        for task in group.items {
          guard let line = convert(task)?["todotxt"] as? String else { continue }
          if task.status == .open { open.append(line) } else { closed.append(line) }
        }
      }
      let lines = open + closed
      let text = lines.isEmpty ? "" : lines.joined(separator: "\n") + "\n"
      let url = work.appendingPathComponent("septena-\(stamp).todo.txt")
      try Data(text.utf8).write(to: url, options: .atomic)
      return try finish(url, .plainText)
    }
  }

  // MARK: - Text helpers

  /// Drops null and empty strings, so the core reads an absent value as absent.
  private static func present(_ row: [String: BackendJSON]) -> [String: BackendJSON] {
    row.filter { _, value in
      switch value {
      case .null: return false
      case .string(let s): return !s.isEmpty
      default: return true
      }
    }
  }
}
