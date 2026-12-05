import Foundation

// Microsoft Graph To Do: the two value shapes the adapter has to translate,
// the `dateTimeTimeZone` pair and the `patternedRecurrence` rule (Graph v1.0,
// learn.microsoft.com/en-us/graph/api/resources/todotask). Foundation only, so
// SeptenaCoreTests compiles it directly.

/// One Graph `dateTimeTimeZone`: `dateTime` is a wall-clock string without an
/// offset (`2026-12-10T09:00:00.0000000`), `timeZone` names the zone it is in.
struct MicrosoftToDoDateTime: Equatable, Sendable {
  var dateTime: String
  var timeZone: String

  /// `YYYY-MM-DD` of the wall-clock value, in its own zone. A due date the
  /// user set without a time is midnight, so the day is the day they chose.
  var day: String? {
    guard dateTime.count >= 10, Self.isDay(String(dateTime.prefix(10))) else { return nil }
    return String(dateTime.prefix(10))
  }

  /// The zone as Foundation knows it. Graph answers in the zone the request's
  /// `Prefer: outlook.timezone` header names, or UTC; both resolve. A Windows
  /// zone name ("W. Europe Standard Time") does not, and returns nil.
  var zone: TimeZone? {
    let name = timeZone.trimmingCharacters(in: .whitespaces)
    if name.isEmpty || name.caseInsensitiveCompare("UTC") == .orderedSame { return TimeZone(identifier: "UTC") }
    return TimeZone(identifier: name)
  }

  /// The moment this value names, when the zone resolves.
  var instant: Date? {
    guard let zone, let parts = wallClock else { return nil }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    return calendar.date(from: parts)
  }

  /// A Septena reminder time. A zone Foundation knows gives a fixed moment
  /// (`...Z`). Any other zone keeps the clock time as a floating reminder, and
  /// `exact` is false so the report can say so.
  var reminder: (fireAt: String, fixed: Bool, exact: Bool)? {
    guard let parts = wallClock else { return nil }
    if let instant {
      let f = DateFormatter()
      f.calendar = Calendar(identifier: .gregorian)
      f.locale = Locale(identifier: "en_US_POSIX")
      f.timeZone = TimeZone(identifier: "UTC")
      f.dateFormat = "yyyy-MM-dd'T'HH:mm:ss'Z'"
      return (f.string(from: instant), true, true)
    }
    return (String(format: "%04d-%02d-%02dT%02d:%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0,
                   parts.hour ?? 0, parts.minute ?? 0), false, false)
  }

  private var wallClock: DateComponents? {
    let text = dateTime
    guard text.count >= 16, let day, text.dropFirst(10).first == "T" else { return nil }
    let ymd = day.split(separator: "-").compactMap { Int($0) }
    let hm = String(text.dropFirst(11).prefix(8)).split(separator: ":").compactMap { Int($0) }
    guard ymd.count == 3, hm.count >= 2 else { return nil }
    return DateComponents(year: ymd[0], month: ymd[1], day: ymd[2], hour: hm[0], minute: hm[1],
                          second: hm.count > 2 ? hm[2] : 0)
  }

  private static func isDay(_ s: String) -> Bool {
    let p = s.split(separator: "-")
    return s.count == 10 && p.count == 3 && p.allSatisfy { Int($0) != nil }
  }
}

/// A Graph `patternedRecurrence`, read into the parts Septena has.
struct MicrosoftToDoRepeat: Equatable, Sendable {
  enum Unit: String, Sendable { case day, week, month, year }
  var unit: Unit
  var interval: Int = 1
  /// 1 = Sunday ... 7 = Saturday.
  var weekdays: [Int]?
  /// 1...31.
  var monthDay: Int?
  /// (1...4 or -1 for last, weekday 1...7).
  var ordinal: Int?
  var ordinalWeekday: Int?
  /// The rule ends on a date or after a count. Septena repeats do not end.
  var hasEnd: Bool = false
}

enum MicrosoftToDoRepeatReader {
  /// Reads `pattern` and `range`. Returns nil for a rule that does not fit a
  /// Septena repeat: the task then imports once and the report counts it.
  /// `anchor` is the due day (`YYYY-MM-DD`); a yearly rule fits only when its
  /// month and day are the anchor's, because a Septena yearly repeat follows
  /// the task's own date.
  static func read(type: String?, interval: Int?, daysOfWeek: [String], dayOfMonth: Int?,
                   month: Int?, index: String?, rangeType: String?, anchor: String?) -> MicrosoftToDoRepeat? {
    let step = max(interval ?? 1, 1)
    let hasEnd = rangeType == "endDate" || rangeType == "numbered"
    let days = daysOfWeek.compactMap { weekday($0) }
    switch type {
    case "daily":
      return MicrosoftToDoRepeat(unit: .day, interval: step, hasEnd: hasEnd)
    case "weekly":
      return MicrosoftToDoRepeat(unit: .week, interval: step, weekdays: days.isEmpty ? nil : days.sorted(),
                                 hasEnd: hasEnd)
    case "absoluteMonthly":
      guard let dayOfMonth, (1...31).contains(dayOfMonth) else { return nil }
      return MicrosoftToDoRepeat(unit: .month, interval: step, monthDay: dayOfMonth, hasEnd: hasEnd)
    case "relativeMonthly":
      guard days.count == 1, let ordinal = ordinal(index) else { return nil }
      return MicrosoftToDoRepeat(unit: .month, interval: step, ordinal: ordinal, ordinalWeekday: days[0],
                                 hasEnd: hasEnd)
    case "absoluteYearly":
      guard let month, let dayOfMonth, let anchor else { return nil }
      let parts = anchor.split(separator: "-").compactMap { Int($0) }
      guard parts.count == 3, parts[1] == month, parts[2] == dayOfMonth else { return nil }
      return MicrosoftToDoRepeat(unit: .year, interval: step, hasEnd: hasEnd)
    default:
      // relativeYearly ("the second Tuesday of May") has no Septena form.
      return nil
    }
  }

  static func weekday(_ name: String) -> Int? {
    ["sunday": 1, "monday": 2, "tuesday": 3, "wednesday": 4, "thursday": 5, "friday": 6, "saturday": 7][name.lowercased()]
  }

  static func ordinal(_ index: String?) -> Int? {
    ["first": 1, "second": 2, "third": 3, "fourth": 4, "last": -1][index?.lowercased() ?? ""]
  }
}

enum MicrosoftToDoGraph {
  /// Seconds to wait before a retry. Graph's `Retry-After` is whole seconds;
  /// without it the wait doubles per attempt. Never longer than two minutes.
  static func retryDelay(retryAfter: String?, attempt: Int) -> TimeInterval {
    if let raw = retryAfter?.trimmingCharacters(in: .whitespaces), let seconds = Double(raw), seconds >= 0 {
      return min(seconds, 120)
    }
    return min(pow(2, Double(attempt)), 120)
  }

  /// A `@odata.nextLink` is followed only when it stays on Graph over HTTPS,
  /// so a bearer token never goes to another host.
  static func isGraphURL(_ url: URL) -> Bool {
    url.scheme == "https" && url.host?.lowercased() == "graph.microsoft.com"
  }

  /// Plain text from a Graph `itemBody`. `text` bodies pass through; `html`
  /// bodies lose their tags, keep line breaks, and decode the common entities.
  static func plainText(content: String, contentType: String?) -> String? {
    var text = content
    if contentType?.lowercased() == "html" {
      text = text.replacingOccurrences(of: "(?is)<(script|style|head)\\b.*?</\\1>", with: "", options: .regularExpression)
      text = text.replacingOccurrences(of: "(?i)<br\\s*/?>|</p>|</div>|</li>|</h[1-6]>", with: "\n", options: .regularExpression)
      text = text.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
      for (entity, value) in [("&nbsp;", " "), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&#39;", "'"), ("&amp;", "&")] {
        text = text.replacingOccurrences(of: entity, with: value)
      }
      text = text.replacingOccurrences(of: "\n{3,}", with: "\n\n", options: .regularExpression)
    }
    text = text.replacingOccurrences(of: "\r\n", with: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    return text.isEmpty ? nil : text
  }
}
