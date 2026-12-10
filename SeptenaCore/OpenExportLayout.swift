import Foundation

// Pure parts of the open-format export (ADR 0081, docs/OPEN_STANDARDS_SPEC.md §4):
// the grouping of tasks into lists and the text helpers that join the shared core's
// output into files. Foundation only, so SeptenaCoreTests can reach it.
// `Septena/App/SeptenaOpenExport.swift` owns the SwiftData reads and the core calls.

/// One list in an export: a project, an area or the list for tasks with neither.
struct OpenExportGroup<Item> {
  let key: String
  let title: String
  var items: [Item]
}

enum OpenExportLayout {
  /// One group per list: a task goes in its project, else in its area's list, else in the
  /// list for tasks with neither. Empty lists are left out.
  ///
  /// `projects` and `areas` arrive in the shared list order (`TaskStructureOrder`, where
  /// position 0 sinks to the bottom) and `items` in manual task order. This function adds no
  /// order of its own: groups follow `projects`, then `areas`, then the no-list group, and
  /// the tasks of a group keep the order of `items`.
  static func group<Item>(
    items: [Item],
    projects: [(id: String, title: String)],
    areas: [(id: String, title: String)],
    noListTitle: String,
    project: (Item) -> String?,
    area: (Item) -> String?
  ) -> [OpenExportGroup<Item>] {
    let projectTitle = Dictionary(projects.map { ($0.id, $0.title) }, uniquingKeysWith: { first, _ in first })
    let areaTitle = Dictionary(areas.map { ($0.id, $0.title) }, uniquingKeysWith: { first, _ in first })
    var groups: [String: OpenExportGroup<Item>] = [:]
    func put(_ key: String, _ title: String, _ item: Item) {
      var group = groups[key] ?? OpenExportGroup(key: key, title: title, items: [])
      group.items.append(item)
      groups[key] = group
    }
    for item in items {
      if let id = project(item), let title = projectTitle[id] {
        put("project-\(id)", title, item)
      } else if let id = area(item), let title = areaTitle[id] {
        put("area-\(id)", title, item)
      } else {
        put("none", noListTitle, item)
      }
    }
    var order: [OpenExportGroup<Item>] = []
    for p in projects { if let g = groups["project-\(p.id)"] { order.append(g) } }
    for a in areas { if let g = groups["area-\(a.id)"] { order.append(g) } }
    if let g = groups["none"] { order.append(g) }
    return order
  }

  // MARK: - Text helpers

  /// Escapes a TEXT value for an iCalendar content line (RFC 5545 §3.3.11).
  static func escapeText(_ s: String) -> String {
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

  /// The BEGIN:VTODO ... END:VTODO block of a VCALENDAR text, with a closing CRLF.
  static func vtodoBlock(_ vcalendar: String) -> String? {
    guard let start = vcalendar.range(of: "BEGIN:VTODO"),
          let end = vcalendar.range(of: "END:VTODO"),
          start.lowerBound < end.upperBound else { return nil }
    return String(vcalendar[start.lowerBound..<end.upperBound]) + "\r\n"
  }

  /// A file-name part from a list title: lower case, letters and digits, dashes between, 60 characters at most.
  static func slug(_ title: String) -> String {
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

  /// One file name per title; a repeated slug gets `-2`, `-3`, and so on.
  static func uniqueNames(_ titles: [String], ext: String) -> [String] {
    var seen: [String: Int] = [:]
    return titles.map { title in
      let base = slug(title)
      let n = (seen[base] ?? 0) + 1
      seen[base] = n
      return "\(n == 1 ? base : "\(base)-\(n)").\(ext)"
    }
  }
}
