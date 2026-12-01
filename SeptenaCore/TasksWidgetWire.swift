import Foundation

// Wire shapes and deep-link routing shared between the host app (Septask /
// SeptaskMac) and its WidgetKit extensions (docs/TASK_WIDGETS_SPEC.md, #160).
// Snapshot wire v2: docs/WIDGETS_V2_SPEC.md §6.2. Every v2 field decodes with a
// default, so a snapshot that lacks one still decodes. The golden file is
// `registry/shell-conformance/widget-snapshot.json`.
// Pure Foundation — no SwiftData, no SwiftUI — so widget extensions stay tiny
// and under WidgetKit's memory ceiling, and SeptenaCoreTests can test it
// hermetically.

public enum TasksWidgetKind {
  public static let tasks = "SeptaskTasksWidget"
  public static let todayProgress = "SeptaskTodayProgressWidget"
  public static let pendingCompletionDarwinNotification = "com.septena.widget.pendingCompletion"
}

public enum TasksWidgetListKind: String, Codable, Equatable, Hashable, Sendable {
  case today
  case upcoming
  /// `inbox` stays until WV4 (#1109) drops it: Inbox is a band on Today in v2.
  case inbox
  case anytime
  case starred
  case project
  case area
}

/// Where a snapshot came from (spec §6.2): the app's builder or `GET /v1/tasks/widget`.
public enum TasksWidgetSource: String, Codable, Equatable, Hashable, Sendable {
  case app
  case server
}

/// The state of a row's box (spec §6.2).
public enum TasksWidgetBox: String, Codable, Equatable, Hashable, Sendable {
  case open
  case proposal
  case done
}

/// Whether a row's place is an area or a project (spec §6.2).
public enum TasksWidgetPlaceKind: String, Codable, Equatable, Hashable, Sendable {
  case area
  case project
}

/// The Do the user has open now, for the Do widget and control.
public struct TasksWidgetDoing: Codable, Equatable, Hashable, Sendable {
  public var sessionId: String
  public var taskId: String
  public var title: String
  public var startedAt: Date
  public var plannedMinutes: Int?

  public init(sessionId: String, taskId: String, title: String, startedAt: Date, plannedMinutes: Int? = nil) {
    self.sessionId = sessionId
    self.taskId = taskId
    self.title = title
    self.startedAt = startedAt
    self.plannedMinutes = plannedMinutes
  }
}

/// A tag a widget can filter by.
public struct TasksWidgetTag: Codable, Equatable, Hashable, Sendable, Identifiable {
  public var id: String
  public var title: String
  public var color: String?

  public init(id: String, title: String, color: String? = nil) {
    self.id = id
    self.title = title
    self.color = color
  }
}

public struct TasksWidgetTaskItem: Codable, Equatable, Hashable, Sendable, Identifiable {
  public var id: String
  public var title: String
  public var isOverdue: Bool
  public var isStarred: Bool
  public var subtitle: String?
  public var timeBadge: String?
  public var deadlineBadge: String?
  // v2 (spec §6.2)
  public var box: TasksWidgetBox
  public var onToday: Bool
  public var faded: Bool
  public var repeats: Bool
  /// Band membership on Today: the item sits in the Inbox band.
  public var inInbox: Bool
  public var placeKind: TasksWidgetPlaceKind?
  public var placeEmoji: String?
  public var tagIds: [String]
  /// Raw `YYYY-MM-DD`; the view formats it.
  public var deadline: String?
  /// Raw `HH:mm`; the view formats it.
  public var startTime: String?

  public init(
    id: String,
    title: String,
    isOverdue: Bool = false,
    isStarred: Bool = false,
    subtitle: String? = nil,
    timeBadge: String? = nil,
    deadlineBadge: String? = nil,
    box: TasksWidgetBox = .open,
    onToday: Bool = false,
    faded: Bool = false,
    repeats: Bool = false,
    inInbox: Bool = false,
    placeKind: TasksWidgetPlaceKind? = nil,
    placeEmoji: String? = nil,
    tagIds: [String] = [],
    deadline: String? = nil,
    startTime: String? = nil
  ) {
    self.id = id
    self.title = title
    self.isOverdue = isOverdue
    self.isStarred = isStarred
    self.subtitle = subtitle
    self.timeBadge = timeBadge
    self.deadlineBadge = deadlineBadge
    self.box = box
    self.onToday = onToday
    self.faded = faded
    self.repeats = repeats
    self.inInbox = inInbox
    self.placeKind = placeKind
    self.placeEmoji = placeEmoji
    self.tagIds = tagIds
    self.deadline = deadline
    self.startTime = startTime
  }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    title = try c.decode(String.self, forKey: .title)
    isOverdue = try c.decodeIfPresent(Bool.self, forKey: .isOverdue) ?? false
    isStarred = try c.decodeIfPresent(Bool.self, forKey: .isStarred) ?? false
    subtitle = try c.decodeIfPresent(String.self, forKey: .subtitle)
    timeBadge = try c.decodeIfPresent(String.self, forKey: .timeBadge)
    deadlineBadge = try c.decodeIfPresent(String.self, forKey: .deadlineBadge)
    box = (try? c.decodeIfPresent(TasksWidgetBox.self, forKey: .box)) ?? .open
    onToday = try c.decodeIfPresent(Bool.self, forKey: .onToday) ?? false
    faded = try c.decodeIfPresent(Bool.self, forKey: .faded) ?? false
    repeats = try c.decodeIfPresent(Bool.self, forKey: .repeats) ?? false
    inInbox = try c.decodeIfPresent(Bool.self, forKey: .inInbox) ?? false
    placeKind = (try? c.decodeIfPresent(TasksWidgetPlaceKind.self, forKey: .placeKind)) ?? nil
    placeEmoji = try c.decodeIfPresent(String.self, forKey: .placeEmoji)
    tagIds = try c.decodeIfPresent([String].self, forKey: .tagIds) ?? []
    deadline = try c.decodeIfPresent(String.self, forKey: .deadline)
    startTime = try c.decodeIfPresent(String.self, forKey: .startTime)
  }
}

public struct TasksWidgetListSummary: Codable, Equatable, Hashable, Sendable, Identifiable {
  public static let todayID = "smart:today"
  public static let upcomingID = "smart:upcoming"
  public static let inboxID = "smart:inbox"
  public static let anytimeID = "smart:anytime"
  public static let starredID = "smart:starred"

  public var id: String
  public var kind: TasksWidgetListKind
  public var title: String
  public var symbol: String
  public var count: Int
  public var items: [TasksWidgetTaskItem]
  // v2 (spec §6.2)
  /// `<listId>` or `<listId>#tag:<tagId>`. A v1 list has no key: it is the id.
  public var key: String
  /// Inbox items in the Today band. Today only.
  public var inboxCount: Int
  /// Done-today items (`box = done`), only when a widget shows completed.
  public var doneItems: [TasksWidgetTaskItem]

  public init(
    id: String,
    kind: TasksWidgetListKind,
    title: String,
    symbol: String,
    count: Int,
    items: [TasksWidgetTaskItem],
    key: String? = nil,
    inboxCount: Int = 0,
    doneItems: [TasksWidgetTaskItem] = []
  ) {
    self.id = id
    self.kind = kind
    self.title = title
    self.symbol = symbol
    self.count = count
    self.items = items
    self.key = key ?? id
    self.inboxCount = inboxCount
    self.doneItems = doneItems
  }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    kind = try c.decode(TasksWidgetListKind.self, forKey: .kind)
    title = try c.decode(String.self, forKey: .title)
    symbol = try c.decode(String.self, forKey: .symbol)
    count = try c.decode(Int.self, forKey: .count)
    items = try c.decode([TasksWidgetTaskItem].self, forKey: .items)
    key = try c.decodeIfPresent(String.self, forKey: .key) ?? id
    inboxCount = try c.decodeIfPresent(Int.self, forKey: .inboxCount) ?? 0
    doneItems = try c.decodeIfPresent([TasksWidgetTaskItem].self, forKey: .doneItems) ?? []
  }

  /// The snapshot key of a list, or of a list filtered by a tag.
  public static func key(listID: String, tagID: String? = nil) -> String {
    guard let tagID, !tagID.isEmpty else { return listID }
    return "\(listID)#tag:\(tagID)"
  }

  public static func projectID(_ rawID: String) -> String { "project:\(rawID)" }
  public static func areaID(_ rawID: String) -> String { "area:\(rawID)" }
}

public struct TasksWidgetSnapshot: Codable, Equatable, Sendable {
  /// 2 since WV0 (#1105). A stored v1 snapshot fails the version check in
  /// `TasksWidgetSnapshotStore.load` and is ignored until the app publishes v2.
  public static let currentVersion = 2
  public static let maxItemsPerList = 12

  public var version: Int
  public var day: String
  public var updatedAt: Date
  public var isRedacted: Bool
  /// Removed by WV4 (#1109); the views read `accentId` from then on.
  public var accentHex: String?
  public var lists: [TasksWidgetListSummary]
  /// Tasks completed on `day`. Nil in a snapshot written before the Today
  /// Progress widget.
  public var doneToday: Int?
  // v2 (spec §6.2)
  public var source: TasksWidgetSource
  /// A fruit id from `RegistryTokens.fruitAccents`; nil is the Colorful accent.
  public var accentId: String?
  /// `registry/settings.json` `textSizeStep`, -2...2.
  public var textSizeStep: Int
  public var doing: TasksWidgetDoing?
  public var tags: [TasksWidgetTag]

  public init(
    version: Int = currentVersion,
    day: String,
    updatedAt: Date = Date(),
    isRedacted: Bool = false,
    accentHex: String? = nil,
    lists: [TasksWidgetListSummary],
    doneToday: Int? = nil,
    source: TasksWidgetSource = .app,
    accentId: String? = nil,
    textSizeStep: Int = 0,
    doing: TasksWidgetDoing? = nil,
    tags: [TasksWidgetTag] = []
  ) {
    self.version = version
    self.day = day
    self.updatedAt = updatedAt
    self.isRedacted = isRedacted
    self.accentHex = accentHex
    self.lists = lists
    self.doneToday = doneToday
    self.source = source
    self.accentId = accentId
    self.textSizeStep = textSizeStep
    self.doing = doing
    self.tags = tags
  }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    version = try c.decode(Int.self, forKey: .version)
    day = try c.decode(String.self, forKey: .day)
    updatedAt = try c.decode(Date.self, forKey: .updatedAt)
    isRedacted = try c.decodeIfPresent(Bool.self, forKey: .isRedacted) ?? false
    accentHex = try c.decodeIfPresent(String.self, forKey: .accentHex)
    lists = try c.decode([TasksWidgetListSummary].self, forKey: .lists)
    doneToday = try c.decodeIfPresent(Int.self, forKey: .doneToday)
    source = (try? c.decodeIfPresent(TasksWidgetSource.self, forKey: .source)) ?? .app
    accentId = try c.decodeIfPresent(String.self, forKey: .accentId)
    textSizeStep = try c.decodeIfPresent(Int.self, forKey: .textSizeStep) ?? 0
    doing = try c.decodeIfPresent(TasksWidgetDoing.self, forKey: .doing)
    tags = try c.decodeIfPresent([TasksWidgetTag].self, forKey: .tags) ?? []
  }

  /// Today's progress: done / (done + left), 0 when Today is empty.
  public var todayProgress: (done: Int, left: Int, fraction: Double) {
    let done = doneToday ?? 0
    let left = todayList.count
    let total = done + left
    return (done, left, total > 0 ? Double(done) / Double(total) : 0)
  }

  public var todayList: TasksWidgetListSummary {
    list(for: TasksWidgetListSummary.todayID)
      ?? TasksWidgetListSummary(
        id: TasksWidgetListSummary.todayID,
        kind: .today,
        title: String(localized: "Today"),
        symbol: "star.fill",
        count: 0,
        items: []
      )
  }

  public func list(for id: String) -> TasksWidgetListSummary? {
    lists.first { $0.id == id }
  }

  /// Optimistically removes a task ID from every list summary when checked off
  /// directly inside a widget, keeping counts truthful until the host app
  /// commits and publishes the authoritative snapshot.
  public func removingTask(id taskID: String) -> TasksWidgetSnapshot {
    var copy = self
    copy.updatedAt = Date()
    if todayList.items.contains(where: { $0.id == taskID }) {
      copy.doneToday = (doneToday ?? 0) + 1
    }
    copy.lists = lists.map { summary in
      var next = summary
      let before = next.items.count
      next.items.removeAll { $0.id == taskID }
      if next.items.count < before {
        next.count = max(0, next.count - (before - next.items.count))
      }
      return next
    }
    return copy
  }

  public static var sample: TasksWidgetSnapshot {
    TasksWidgetSnapshot(
      day: "2026-11-22",
      updatedAt: Date(),
      isRedacted: false,
      accentHex: nil,
      lists: [
        TasksWidgetListSummary(
          id: TasksWidgetListSummary.todayID,
          kind: .today,
          title: String(localized: "Today"),
          symbol: "star.fill",
          count: 4,
          items: [
            TasksWidgetTaskItem(id: "sample-1", title: "Review quarterly roadmap", isOverdue: true, subtitle: "Work", deadlineBadge: String(localized: "Today")),
            TasksWidgetTaskItem(id: "sample-2", title: "Dentist appointment", subtitle: "Health", timeBadge: "14:00–15:00"),
            TasksWidgetTaskItem(id: "sample-3", title: "Pick up coffee beans", subtitle: "Errands"),
            TasksWidgetTaskItem(id: "sample-4", title: "Send project update", isStarred: true, subtitle: "Work"),
          ]
        ),
        TasksWidgetListSummary(
          id: TasksWidgetListSummary.upcomingID,
          kind: .upcoming,
          title: String(localized: "Upcoming"),
          symbol: "calendar",
          count: 2,
          items: [
            TasksWidgetTaskItem(id: "sample-5", title: "Renew passport", subtitle: String(localized: "Tomorrow")),
            TasksWidgetTaskItem(id: "sample-6", title: "Team offsite prep", subtitle: "Nov 25"),
          ]
        ),
        TasksWidgetListSummary(
          id: TasksWidgetListSummary.inboxID,
          kind: .inbox,
          title: String(localized: "Inbox"),
          symbol: "tray.fill",
          count: 1,
          items: [
            TasksWidgetTaskItem(id: "sample-7", title: "Book train tickets", subtitle: String(localized: "Inbox")),
          ]
        ),
        TasksWidgetListSummary(
          id: TasksWidgetListSummary.starredID,
          kind: .starred,
          title: String(localized: "Starred"),
          symbol: "star",
          count: 1,
          items: [
            TasksWidgetTaskItem(id: "sample-4", title: "Send project update", isStarred: true, subtitle: "Work"),
          ]
        ),
      ],
      doneToday: 3
    )
  }
}

/// Deep links shared between widgets, iCal events, and the app targets.
public enum TasksWidgetDeepLink: Equatable, Sendable {
  case quickAdd
  /// The Do screen (spec §8.3).
  case doScreen
  case list(id: String)
  case task(id: String)
  /// An invite to a shared project.
  case join(token: String)

  public var url: URL {
    switch self {
    case .quickAdd:
      return URL(string: "septask://quick-add")!
    case .doScreen:
      return URL(string: "septask://do")!
    case .list(let id):
      let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
      return URL(string: "septask://list/\(encoded)")!
    case .task(let id):
      let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
      return URL(string: "septask://task/\(encoded)")!
    case .join(let token):
      return URL(string: "septask://join/\(token)")!
    }
  }

  public static func parse(_ url: URL) -> TasksWidgetDeepLink? {
    guard url.scheme?.lowercased() == "septask" else { return nil }
    let host = url.host?.lowercased() ?? ""
    let pathParts = url.pathComponents.filter { $0 != "/" }
    switch host {
    case "quick-add":
      return .quickAdd
    case "do":
      return .doScreen
    case "list":
      guard let raw = pathParts.first, !raw.isEmpty else { return .list(id: TasksWidgetListSummary.todayID) }
      return .list(id: raw.removingPercentEncoding ?? raw)
    case "task":
      guard let raw = pathParts.first, !raw.isEmpty else { return nil }
      return .task(id: raw.removingPercentEncoding ?? raw)
    case "join":
      guard let token = pathParts.first, !token.isEmpty else { return nil }
      return .join(token: token)
    default:
      return nil
    }
  }
}
