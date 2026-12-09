import Foundation

// Today grouped by list, as the phone draws it when Group Today by List is on
// (`TaskListView.groupedOpenItems`, `TaskListOrder.byList`): the Inbox section
// takes the Inbox rows and the loose ones (no area, no project), then each
// area (its own tasks, then its projects, in sidebar order), then projects
// that belong to no area. Rows keep Today's order inside each group.
//
// The wire carries list names, not ids, so a row joins its group by name.
// `structure` (GET /v1/tasks/lists) gives the sidebar order and each
// project's area. Without it yet, groups appear in Today's order.
struct TodayGroup: Identifiable, Equatable {
  enum Kind: Equatable { case area, project }
  let kind: Kind
  let title: String
  var emoji: String?
  var tasks: [WatchTask]
  var id: String { "\(kind):\(title)" }
}

enum TodayGroups {
  static func split(_ rows: [WatchTask], structure: WatchStructure?)
    -> (inbox: [WatchTask], groups: [TodayGroup]) {
    var inbox: [WatchTask] = []
    var byKey: [String: TodayGroup] = [:]
    var seen: [String] = []
    for row in rows {
      let group: TodayGroup
      if row.isInbox {
        inbox.append(row); continue
      } else if let project = row.project {
        group = TodayGroup(kind: .project, title: project, tasks: [])
      } else if let area = row.area {
        group = TodayGroup(kind: .area, title: area, tasks: [])
      } else {
        inbox.append(row); continue
      }
      if byKey[group.id] == nil { byKey[group.id] = group; seen.append(group.id) }
      byKey[group.id]?.tasks.append(row)
    }

    var ordered: [TodayGroup] = []
    func take(_ kind: TodayGroup.Kind, _ title: String, emoji: String? = nil) {
      let key = "\(kind):\(title)"
      guard var group = byKey.removeValue(forKey: key) else { return }
      group.emoji = emoji
      ordered.append(group)
    }
    if let structure {
      let areaIDs = Set(structure.areas.map(\.id))
      for area in structure.areas {
        take(.area, area.title, emoji: area.emoji)
        for project in structure.projects where project.area == area.id {
          take(.project, project.title)
        }
      }
      for project in structure.projects where project.area.map({ !areaIDs.contains($0) }) ?? true {
        take(.project, project.title)
      }
    }
    // Lists the structure does not know yet (not fetched, or just made).
    for key in seen { if let group = byKey.removeValue(forKey: key) { ordered.append(group) } }
    return (inbox, ordered)
  }
}
