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

  private struct Group {
    let key: String
    let title: String
    var tasks: [TaskEntity]
  }

  private static let uidSuffix = "@septena.app"
  private static let prodID = "-//Septena//Tasks//EN"

  /// Writes the export into `work` and returns the file (a .zip when several .ics lists go out).
  static func build(format: OpenExportFormat,
                    includeCompleted: Bool,
                    context: ModelContext,
                    into work: URL,
                    now: Date = .now) throws -> Result {
    let areas = try context.fetch(FetchDescriptor<AreaEntity>(sortBy: [SortDescriptor(\.position), SortDescriptor(\.id)]))
    let projects = try context.fetch(FetchDescriptor<ProjectEntity>(sortBy: [SortDescriptor(\.position), SortDescriptor(\.id)]))
      .filter { $0.deletedAt == nil }
    let all = try context.fetch(FetchDescriptor<TaskEntity>(sortBy: [SortDescriptor(\.position), SortDescriptor(\.id)]))
      .filter { $0.deletedAt == nil && !$0.pendingDeletion }
    let titleOf = Dictionary(all.map { ($0.id, $0.title) }, uniquingKeysWith: { first, _ in first })
    let tasks = all.filter { !$0.isHeading && (includeCompleted || $0.status == .open) }
    let items = try context.fetch(FetchDescriptor<TaskChecklistItemEntity>(sortBy: [SortDescriptor(\.position), SortDescriptor(\.id)]))
    var checklists: [String: [TaskChecklistItemEntity]] = [:]
    for item in items { checklists[item.taskID, default: []].append(item) }

    let noListTitle = RegistrySettings.copy("export_formats", "openExportNoList")
    let groups = groupByList(tasks: tasks, projects: projects, areas: areas, noListTitle: noListTitle)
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
        let entries = group.tasks.compactMap { convert($0)?["jscalendar"] }
        out.append(["@type": "Group", "uid": group.key + uidSuffix, "title": group.title, "entries": entries])
      }
      var data = try JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
      data.append(Data("\n".utf8))
      let url = work.appendingPathComponent("septena-jscalendar-\(stamp).json")
      try data.write(to: url, options: .atomic)
      return try finish(url, .json)

    case .ics:
      let lists = groups.isEmpty ? [Group(key: "none", title: noListTitle, tasks: [])] : groups
      var calendars: [(title: String, text: String)] = []
      for group in lists {
        var text = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:\(prodID)\r\n"
        text += foldLine("X-WR-CALNAME:\(escapeText(group.title))")
        for task in group.tasks {
          if let out = convert(task), let vcalendar = out["vtodo"] as? String, let block = vtodoBlock(vcalendar) {
            text += block
          }
        }
        calendars.append((group.title, text + "END:VCALENDAR\r\n"))
      }
      let icsType = UTType(filenameExtension: "ics") ?? .calendarEvent
      if calendars.count == 1 {
        let url = work.appendingPathComponent("septena-\(slug(calendars[0].title))-\(stamp).ics")
        try Data(calendars[0].text.utf8).write(to: url, options: .atomic)
        return try finish(url, icsType)
      }
      let bundleName = "septena-ics-\(stamp)"
      let stage = work.appendingPathComponent(bundleName, isDirectory: true)
      try FileManager.default.createDirectory(at: stage, withIntermediateDirectories: true)
      let names = uniqueNames(calendars.map(\.title), ext: "ics")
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
        for task in group.tasks {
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

  // MARK: - Grouping

  /// One group per list: a task goes in its project, else in its area's list, else in the list
  /// for tasks with neither. Empty lists are left out.
  private static func groupByList(tasks: [TaskEntity], projects: [ProjectEntity], areas: [AreaEntity],
                                  noListTitle: String) -> [Group] {
    let projectByID = Dictionary(projects.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let areaByID = Dictionary(areas.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    var groups: [String: Group] = [:]
    func put(_ key: String, _ title: String, _ task: TaskEntity) {
      var group = groups[key] ?? Group(key: key, title: title, tasks: [])
      group.tasks.append(task)
      groups[key] = group
    }
    for task in tasks {
      if let project = task.project.flatMap({ projectByID[$0] }) {
        put("project-\(project.id)", project.title, task)
      } else if let area = task.area.flatMap({ areaByID[$0] }) {
        put("area-\(area.id)", area.title, task)
      } else {
        put("none", noListTitle, task)
      }
    }
    var order: [Group] = []
    for project in projects.sorted(by: { ($0.position, $0.title) < ($1.position, $1.title) }) {
      if let group = groups["project-\(project.id)"] { order.append(group) }
    }
    for area in areas.sorted(by: { ($0.position, $0.title) < ($1.position, $1.title) }) {
      if let group = groups["area-\(area.id)"] { order.append(group) }
    }
    if let group = groups["none"] { order.append(group) }
    return order.map { group in
      var sorted = group
      sorted.tasks.sort { ($0.position, $0.title) < ($1.position, $1.title) }
      return sorted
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

  private static func escapeText(_ s: String) -> String {
    s.replacingOccurrences(of: "\\", with: "\\\\")
      .replacingOccurrences(of: ";", with: "\\;")
      .replacingOccurrences(of: ",", with: "\\,")
      .replacingOccurrences(of: "\r\n", with: "\\n")
      .replacingOccurrences(of: "\n", with: "\\n")
  }

  /// Folds one content line at 75 octets, on a character boundary (RFC 5545 §3.1).
  static func foldLine(_ line: String) -> String {
    var out = ""
    var used = 0
    var limit = 75
    for ch in line {
      let size = String(ch).utf8.count
      if used + size > limit {
        out += "\r\n "
        used = 0
        limit = 74
      }
      out.append(ch)
      used += size
    }
    return out + "\r\n"
  }

  private static func vtodoBlock(_ vcalendar: String) -> String? {
    guard let start = vcalendar.range(of: "BEGIN:VTODO"),
          let end = vcalendar.range(of: "END:VTODO"),
          start.lowerBound < end.upperBound else { return nil }
    return String(vcalendar[start.lowerBound..<end.upperBound]) + "\r\n"
  }

  private static func slug(_ title: String) -> String {
    var out = ""
    var pendingDash = false
    for ch in title.lowercased() {
      if ch.isLetter || ch.isNumber {
        if pendingDash && !out.isEmpty { out.append("-") }
        pendingDash = false
        out.append(ch)
      } else {
        pendingDash = true
      }
    }
    let trimmed = String(out.prefix(60))
    return trimmed.isEmpty ? "list" : trimmed
  }

  private static func uniqueNames(_ titles: [String], ext: String) -> [String] {
    var seen: [String: Int] = [:]
    return titles.map { title in
      let base = slug(title)
      let n = (seen[base] ?? 0) + 1
      seen[base] = n
      return "\(n == 1 ? base : "\(base)-\(n)").\(ext)"
    }
  }
}
