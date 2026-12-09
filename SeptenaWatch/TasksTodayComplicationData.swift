import Foundation

/// What the watch complications draw. The watch app writes it after every
/// fetch and change; the widget extension only reads. Shared through the app
/// group (both targets' entitlements carry it).
struct TasksTodayComplicationData: Codable, Sendable {
  var remaining: Int
  /// Tasks completed today. Nil in data written before the progress ring.
  var done: Int?
  var firstTitle: String?
  var secondTitle: String?
  /// The day the count is for (YYYY-MM-DD). A count from yesterday is stale.
  var day: String?
  var connected: Bool = true
  var updatedAt: Date
  /// The user's fruit (`RegistryTokens.fruitAccents` id). Nil is Colorful.
  var accentId: String?
  /// The next timed task on Today whose window has not ended: the Smart Stack
  /// shows the complication before it (`relevance` `timedTaskSoon`).
  var nextTimedTitle: String?
  var nextTimedStart: Date?

  static let userDefaultsKey = "septask.complication.today"
  static let appGroupSuite = "group.com.septena.cloud"
  static let progressWidgetKind = "SeptenaTodayProgress"
  static let relevanceWidgetKind = "SeptenaTodayRelevance"
  /// The push token the complication registered with its session, in the
  /// app-group defaults. The watch app clears it when the session changes, so
  /// the complication registers its token with the new one.
  static let widgetPushRegisteredKey = "septena.watch.widgetPush.registered"

  static let placeholder = TasksTodayComplicationData(
    remaining: 4, done: 3, firstTitle: "Book dentist", secondTitle: "Send invoice", day: nil, updatedAt: .now)

  /// The lead of the `timedTaskSoon` rule (`registry/widgets.json`).
  static var timedLead: TimeInterval {
    TimeInterval((RegistryWidgets.relevance.first { $0.id == .timedTaskSoon }?.leadMinutes ?? 0) * 60)
  }

  /// The first task with a time (`HH:mm` on `day`, YYYY-MM-DD) whose window,
  /// from the lead before its start to the lead after it, has not ended at
  /// `now`. The watch app and the complication's own fetch both pick with it.
  static func nextTimed(
    _ tasks: [(title: String, startTime: String?)],
    day: String,
    now: Date = .now,
    calendar: Calendar = .current
  ) -> (title: String, start: Date)? {
    let ymd = day.split(separator: "-").compactMap { Int($0) }
    guard ymd.count == 3 else { return nil }
    var best: (title: String, start: Date)?
    for task in tasks {
      let hm = (task.startTime ?? "").split(separator: ":").compactMap { Int($0) }
      guard hm.count == 2,
            let start = calendar.date(from: DateComponents(
              year: ymd[0], month: ymd[1], day: ymd[2], hour: hm[0], minute: hm[1])),
            start.addingTimeInterval(timedLead) > now else { continue }
      if let current = best, current.start <= start { continue }
      best = (task.title, start)
    }
    return best
  }

  static func load() -> TasksTodayComplicationData {
    guard
      let defaults = UserDefaults(suiteName: appGroupSuite),
      let data = defaults.data(forKey: userDefaultsKey),
      let decoded = try? JSONDecoder().decode(TasksTodayComplicationData.self, from: data)
    else {
      return TasksTodayComplicationData(remaining: 0, firstTitle: nil, day: nil, connected: false, updatedAt: .distantPast)
    }
    return decoded
  }

  func save() {
    guard
      let defaults = UserDefaults(suiteName: Self.appGroupSuite),
      let data = try? JSONEncoder().encode(self)
    else { return }
    defaults.set(data, forKey: Self.userDefaultsKey)
  }
}
