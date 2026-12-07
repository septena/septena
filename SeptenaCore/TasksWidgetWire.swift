import Foundation

// Wire shapes and deep-link routing shared between the host app (Septena /
// SeptenaMac) and its WidgetKit extensions (docs/TASK_WIDGETS_SPEC.md, #160).
// Snapshot wire v2: docs/WIDGETS_V2_SPEC.md §6.2. Every v2 field decodes with a
// default, so a snapshot that lacks one still decodes. The golden file is
// `registry/shell-conformance/widget-snapshot.json`.
// Pure Foundation — no SwiftData, no SwiftUI — so widget extensions stay tiny
// and under WidgetKit's memory ceiling, and SeptenaCoreTests can test it
// hermetically.

public enum TasksWidgetKind {
  public static let tasks = "SeptenaTasksWidget"
  public static let todayProgress = "SeptenaTodayProgressWidget"
  public static let pendingCompletionDarwinNotification = "com.septena.widget.pendingCompletion"
}

public enum TasksWidgetListKind: String, Codable, Equatable, Hashable, Sendable {
  case today
  case upcoming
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
  /// Raw `YYYY-MM-DD` When day (`taskRow.scheduled`, #1137). The view shows it
  /// for a day after today when the row has no deadline.
  public var scheduled: String?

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
    startTime: String? = nil,
    scheduled: String? = nil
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
    self.scheduled = scheduled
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
    scheduled = try c.decodeIfPresent(String.self, forKey: .scheduled)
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

  /// The registry's title and symbol of a smart list (`destinations.json`).
  /// Internal, because the registry types are.
  static func registryTitle(_ id: RegistryDestinationID) -> String { RegistryDestinations.byId[id]?.title ?? id.rawValue }
  static func registrySymbol(_ id: RegistryDestinationID) -> String { RegistryDestinations.byId[id]?.sfSymbol ?? "" }

  /// An empty list of a smart kind, for a snapshot that has none yet.
  static func empty(_ id: RegistryDestinationID) -> TasksWidgetListSummary {
    let kind: TasksWidgetListKind = {
      switch id {
      case .upcoming: return .upcoming
      case .anytime: return .anytime
      case .starred: return .starred
      default: return .today
      }
    }()
    return TasksWidgetListSummary(
      id: "smart:\(id.rawValue)", kind: kind, title: registryTitle(id), symbol: registrySymbol(id), count: 0, items: [])
  }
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
    list(for: TasksWidgetListSummary.todayID) ?? TasksWidgetListSummary.empty(.today)
  }

  /// The list with this id. A list filtered by a tag shares its id with the
  /// base list, so the base list (key == id) wins.
  public func list(for id: String) -> TasksWidgetListSummary? {
    lists.first { $0.key == id } ?? lists.first { $0.id == id }
  }

  /// The list a widget shows for its configuration (spec §6.2, §7.1). With a
  /// tag it takes the list the builder or the server made for that pair
  /// (`<id>#tag:<tagId>`, whole set). When no such list exists yet (the widget
  /// was just configured), it filters the base list's rows by their `tagIds`,
  /// so the choice shows at once.
  public func resolveList(id: String, tagID: String?) -> TasksWidgetListSummary? {
    guard let tagID, !tagID.isEmpty else { return list(for: id) }
    let key = TasksWidgetListSummary.key(listID: id, tagID: tagID)
    if let exact = lists.first(where: { $0.key == key }) { return exact }
    guard var base = list(for: id) else { return nil }
    base.items = base.items.filter { $0.tagIds.contains(tagID) }
    base.doneItems = base.doneItems.filter { $0.tagIds.contains(tagID) }
    base.count = base.items.count
    base.inboxCount = base.items.filter(\.inInbox).count
    base.key = key
    return base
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
    // A done task ends its Do (DO_SPEC §2.1 rule 5).
    if doing?.taskId == taskID { copy.doing = nil }
    copy.lists = lists.map { summary in
      var next = summary
      let before = next.items.count
      next.items.removeAll { $0.id == taskID }
      if next.items.count < before {
        next.count = max(0, next.count - (before - next.items.count))
        next.inboxCount = min(next.inboxCount, next.items.filter(\.inInbox).count)
      }
      return next
    }
    return copy
  }

  /// The optimistic answer to Stop for now: the Do leaves the snapshot. The
  /// task stays where it is.
  public func stoppingDo(sessionID: String) -> TasksWidgetSnapshot {
    guard doing?.sessionId == sessionID else { return self }
    var copy = self
    copy.updatedAt = Date()
    copy.doing = nil
    return copy
  }

  /// The optimistic answer to a tap on a done row: the row leaves the done
  /// section and sits open at the end of its list, until the app or the server
  /// publishes the authoritative snapshot.
  public func reopeningTask(id taskID: String) -> TasksWidgetSnapshot {
    var copy = self
    copy.updatedAt = Date()
    guard lists.contains(where: { $0.doneItems.contains { $0.id == taskID } }) else { return copy }
    if let done = doneToday, done > 0 { copy.doneToday = done - 1 }
    copy.lists = lists.map { summary in
      var next = summary
      guard let index = next.doneItems.firstIndex(where: { $0.id == taskID }) else { return next }
      var item = next.doneItems.remove(at: index)
      item.box = .open
      next.items.append(item)
      next.count += 1
      return next
    }
    return copy
  }

  public static var sample: TasksWidgetSnapshot {
    let place = TasksWidgetPlaceKind.area
    let today = TasksWidgetListSummary(
      id: TasksWidgetListSummary.todayID,
      kind: .today,
      title: TasksWidgetListSummary.registryTitle(.today),
      symbol: TasksWidgetListSummary.registrySymbol(.today),
      count: 4,
      items: [
        TasksWidgetTaskItem(id: "sample-1", title: "Review quarterly roadmap", isOverdue: true, subtitle: "Work", onToday: true, placeKind: place, placeEmoji: "💼", deadline: "2026-11-22"),
        TasksWidgetTaskItem(id: "sample-2", title: "Dentist appointment", subtitle: "Health", timeBadge: "14:00–15:00", onToday: true, placeKind: place, placeEmoji: "🌿", startTime: "14:00"),
        TasksWidgetTaskItem(id: "sample-3", title: "Pick up coffee beans", subtitle: "Errands", onToday: true, placeKind: place),
        TasksWidgetTaskItem(id: "sample-4", title: "Send project update", isStarred: true, subtitle: "Work", onToday: true, placeKind: place, placeEmoji: "💼"),
      ],
      inboxCount: 0,
      doneItems: [
        TasksWidgetTaskItem(id: "sample-done", title: "Water the plants", box: .done, onToday: true),
      ]
    )
    let upcoming = TasksWidgetListSummary(
      id: TasksWidgetListSummary.upcomingID,
      kind: .upcoming,
      title: TasksWidgetListSummary.registryTitle(.upcoming),
      symbol: TasksWidgetListSummary.registrySymbol(.upcoming),
      count: 2,
      items: [
        TasksWidgetTaskItem(id: "sample-5", title: "Renew passport", subtitle: "Admin", placeKind: place, scheduled: "2026-11-23"),
        TasksWidgetTaskItem(id: "sample-6", title: "Team offsite prep", subtitle: "Work", placeKind: place, placeEmoji: "💼", scheduled: "2026-11-25"),
      ]
    )
    let anytime = TasksWidgetListSummary(
      id: TasksWidgetListSummary.anytimeID,
      kind: .anytime,
      title: TasksWidgetListSummary.registryTitle(.anytime),
      symbol: TasksWidgetListSummary.registrySymbol(.anytime),
      count: 1,
      items: [TasksWidgetTaskItem(id: "sample-7", title: "Book train tickets")]
    )
    let starred = TasksWidgetListSummary(
      id: TasksWidgetListSummary.starredID,
      kind: .starred,
      title: TasksWidgetListSummary.registryTitle(.starred),
      symbol: TasksWidgetListSummary.registrySymbol(.starred),
      count: 1,
      items: [
        TasksWidgetTaskItem(id: "sample-4", title: "Send project update", isStarred: true, subtitle: "Work", onToday: true, placeKind: place, placeEmoji: "💼"),
      ]
    )
    return TasksWidgetSnapshot(
      day: "2026-11-22",
      updatedAt: Date(),
      isRedacted: false,
      lists: [today, upcoming, anytime, starred],
      doneToday: 3
    )
  }
}

// MARK: - Row rules

/// The rules that decide which marks a widget row draws (docs/WIDGETS_V2_SPEC.md
/// §6.1, ADR 0068). They are the app's task row rules on wire fields. Pure, so
/// `SeptenaCoreTests` can test them and every widget view reads the same ones.
public enum TasksWidgetRowRules {
  public enum Deadline: Equatable, Sendable {
    case overdue
    case today
    /// A later day, `YYYY-MM-DD`.
    case later(String)

    /// Late and due today are both the one soft red (`taskRow.deadline`
    /// `alertColor`, docs/TASK_DATES_SPEC.md R3 / R4).
    public var isAlert: Bool {
      if case .later = self { return false }
      return true
    }
  }

  /// How a raw deadline stands against `day`. Both are `YYYY-MM-DD`, so the
  /// text order is the day order.
  public static func deadline(_ ymd: String?, day: String) -> Deadline? {
    guard let ymd, !ymd.isEmpty else { return nil }
    if ymd < day { return .overdue }
    if ymd == day { return .today }
    return .later(ymd)
  }

  /// `taskRow.box.today`: the sun inside the empty box. The row is on Today,
  /// the list is not Today, and the box is open, committed and not faded. A
  /// deadline of today already says "Today" in red, so the sun stays off.
  public static func showsTodaySun(_ item: TasksWidgetTaskItem, listKind: TasksWidgetListKind, day: String) -> Bool {
    listKind != .today && item.onToday && item.box == .open && !item.faded && item.deadline != day
  }

  /// `taskRow.box.faded`: an open, committed box of a faded task.
  public static func showsFaded(_ item: TasksWidgetTaskItem) -> Bool {
    item.faded && item.box == .open
  }

  /// `taskRow.scheduled`, the When day (#1137), by the app's rule: a row with a
  /// deadline shows the deadline; the sun already says "today"; on Today only
  /// a day after today is news. Nil shows no day.
  public static func scheduledDay(_ item: TasksWidgetTaskItem, listKind: TasksWidgetListKind, day: String) -> String? {
    guard let scheduled = item.scheduled, !scheduled.isEmpty, item.deadline == nil else { return nil }
    if showsTodaySun(item, listKind: listKind, day: day), scheduled <= day { return nil }
    return (listKind != .today || scheduled > day) ? scheduled : nil
  }
}

// MARK: - Relevance

/// A time window in which a widget is relevant for its list (spec §7.4).
struct TasksWidgetRelevanceWindow: Equatable, Sendable {
  var ruleID: String
  var start: Date
  var end: Date
  var score: Double
}

/// `registry/widgets.json` `relevance`, evaluated on a snapshot. Pure: the
/// providers turn the windows into `WidgetRelevance`.
enum TasksWidgetRelevanceRules {
  /// Windows that have not ended at `now`, soonest first. `listID` is the
  /// widget's list (`smart:today`...), nil for a widget without a list.
  static func windows(
    kind: RegistryWidgetKindID,
    listID: String?,
    snapshot: TasksWidgetSnapshot,
    now: Date,
    calendar: Calendar = .current
  ) -> [TasksWidgetRelevanceWindow] {
    var out: [TasksWidgetRelevanceWindow] = []
    for rule in RegistryWidgets.relevance where rule.kinds.contains(kind) {
      if let list = rule.list, listID != "smart:\(list)" { continue }
      if rule.when == "doOpen" {
        // From the start of the Do to the hour it goes stale.
        guard let doing = snapshot.doing else { continue }
        let end = doing.startedAt.addingTimeInterval(TimeInterval(RegistryRules.doStaleHours * 3600))
        guard end > now else { continue }
        out.append(TasksWidgetRelevanceWindow(ruleID: rule.id.rawValue, start: min(doing.startedAt, now), end: end, score: rule.score))
      } else if rule.when == "timedTask" {
        guard let listID, let summary = snapshot.list(for: listID),
              let dayStart = date(ymd: snapshot.day, calendar: calendar) else { continue }
        let lead = TimeInterval((rule.leadMinutes ?? 0) * 60)
        for item in summary.items where item.box == .open {
          guard let start = time(item.startTime, on: dayStart, calendar: calendar) else { continue }
          let end = rangeEnd(item.timeBadge, on: dayStart, calendar: calendar) ?? start.addingTimeInterval(lead)
          guard end > now else { continue }
          out.append(TasksWidgetRelevanceWindow(ruleID: rule.id.rawValue, start: start.addingTimeInterval(-lead), end: end, score: rule.score))
        }
      } else if let from = rule.from, let to = rule.to {
        let startOfToday = calendar.startOfDay(for: now)
        guard let start = time(from, on: startOfToday, calendar: calendar),
              let end = time(to, on: startOfToday, calendar: calendar) else { continue }
        if end > now {
          out.append(TasksWidgetRelevanceWindow(ruleID: rule.id.rawValue, start: start, end: end, score: rule.score))
        } else if let tomorrow = calendar.date(byAdding: .day, value: 1, to: startOfToday),
                  let nextStart = time(from, on: tomorrow, calendar: calendar),
                  let nextEnd = time(to, on: tomorrow, calendar: calendar) {
          out.append(TasksWidgetRelevanceWindow(ruleID: rule.id.rawValue, start: nextStart, end: nextEnd, score: rule.score))
        }
      }
    }
    return out.sorted { $0.start < $1.start }
  }

  private static func date(ymd: String, calendar: Calendar) -> Date? {
    let parts = ymd.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3 else { return nil }
    return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
  }

  /// `HH:mm` on the day that starts at `dayStart`.
  private static func time(_ hhmm: String?, on dayStart: Date, calendar: Calendar) -> Date? {
    guard let hhmm else { return nil }
    let parts = hhmm.split(separator: ":").compactMap { Int($0) }
    guard parts.count == 2 else { return nil }
    return calendar.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: dayStart)
  }

  /// The end of a `HH:mm–HH:mm` badge.
  private static func rangeEnd(_ badge: String?, on dayStart: Date, calendar: Calendar) -> Date? {
    guard let badge, let dash = badge.firstIndex(of: "–") else { return nil }
    return time(String(badge[badge.index(after: dash)...]), on: dayStart, calendar: calendar)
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

  /// The schemes a deep link may use. The apps emit `septask://`; they also
  /// accept `septena://`, the scheme they move to (issue #856).
  public static let acceptedSchemes: Set<String> = ["septask", "septena"]

  /// The host of invite links. A tap on `https://api.septena.app/join/<token>`
  /// opens the app through a universal link (iOS, iPadOS, macOS) or a
  /// verified app link (Android), issue #560. The backend serves the
  /// association files.
  public static let appLinkHost = "api.septena.app"

  public static func parse(_ url: URL) -> TasksWidgetDeepLink? {
    if url.scheme?.lowercased() == "https" {
      return parseAppLink(url)
    }
    guard let scheme = url.scheme?.lowercased(), acceptedSchemes.contains(scheme) else { return nil }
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

  /// `https://api.septena.app/join/<token>`: only the join path opens the
  /// app; every other https URL is refused.
  private static func parseAppLink(_ url: URL) -> TasksWidgetDeepLink? {
    guard url.host?.lowercased() == appLinkHost else { return nil }
    let pathParts = url.pathComponents.filter { $0 != "/" }
    guard pathParts.count == 2, pathParts[0] == "join", !pathParts[1].isEmpty else { return nil }
    return .join(token: pathParts[1])
  }
}
