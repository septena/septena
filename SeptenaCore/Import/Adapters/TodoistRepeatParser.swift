import Foundation

// Todoist keeps a repeating task's rule only as the words the user typed
// (`due.string`, e.g. "every! 2 weeks"); the API gives no structured rule.
// This reads the English forms Todoist documents into a Septena repeat. A
// rule it does not understand returns nil: the task imports once and the
// report counts it under Repeats. Foundation only, so SeptenaCoreTests
// compiles it directly.

struct TodoistRepeat: Equatable, Sendable {
  enum Unit: String, Sendable { case day, week, month, year }
  var unit: Unit
  var interval: Int = 1
  /// Todoist "every!": the next date counts from the completion day.
  var afterCompletion: Bool = false
  /// 1 = Sunday ... 7 = Saturday.
  var weekdays: [Int]?
  /// 1...31, or -1 for the last day of the month.
  var monthDay: Int?
  /// (1...4 or -1, weekday 1...7), e.g. "every last friday".
  var ordinal: Int?
  var ordinalWeekday: Int?
}

enum TodoistRepeatParser {
  static func parse(_ raw: String) -> TodoistRepeat? {
    var text = raw.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
    // Drop the time and range parts: the due time becomes the reminder, and
    // Septena repeats have no end date.
    for marker in [" at ", " @ ", " starting ", " from ", " until ", " ending ", " for "] {
      if let range = text.range(of: marker) { text = String(text[..<range.lowerBound]) }
    }
    text = text.trimmingCharacters(in: .whitespaces)

    switch text {
    case "daily": return TodoistRepeat(unit: .day)
    case "weekly": return TodoistRepeat(unit: .week)
    case "monthly": return TodoistRepeat(unit: .month)
    case "yearly", "annually": return TodoistRepeat(unit: .year)
    default: break
    }

    var afterCompletion = false
    if text.hasPrefix("every!") {
      afterCompletion = true
      text = String(text.dropFirst(6))
    } else if text.hasPrefix("every") {
      text = String(text.dropFirst(5))
    } else if text.hasPrefix("ev!") {
      afterCompletion = true
      text = String(text.dropFirst(3))
    } else if text.hasPrefix("ev ") {
      text = String(text.dropFirst(2))
    } else {
      return nil
    }
    text = text.trimmingCharacters(in: .whitespaces)
    guard var rule = rule(text) else { return nil }
    rule.afterCompletion = afterCompletion
    // A fixed-day rule cannot count from completion in Septena.
    if afterCompletion { rule.weekdays = nil; rule.monthDay = nil; rule.ordinal = nil; rule.ordinalWeekday = nil }
    return rule
  }

  private static func rule(_ text: String) -> TodoistRepeat? {
    let words = text.split(whereSeparator: { $0 == " " || $0 == "," }).map(String.init).filter { $0 != "and" }
    guard let first = words.first else { return nil }

    // "day", "week", "month", "year" (optionally plural).
    if words.count == 1, let unit = unit(first) { return TodoistRepeat(unit: unit) }
    if words == ["workday"] || words == ["weekday"] || words == ["workdays"] || words == ["weekdays"] {
      return TodoistRepeat(unit: .week, weekdays: [2, 3, 4, 5, 6])
    }
    if words == ["weekend"] || words == ["weekends"] { return TodoistRepeat(unit: .week, weekdays: [1, 7]) }
    // "other day", "other week", ...
    if words.count == 2, first == "other", let unit = unit(words[1]) { return TodoistRepeat(unit: unit, interval: 2) }
    // "3 days", "2 weeks".
    if words.count == 2, let n = Int(first), n > 0, let unit = unit(words[1]) { return TodoistRepeat(unit: unit, interval: n) }

    // "monday", "mon, fri", "tue and thu".
    let days = words.compactMap(weekday)
    if !days.isEmpty, days.count == words.count {
      return TodoistRepeat(unit: .week, weekdays: Array(Set(days)).sorted())
    }
    // "other monday", "2 weeks on monday" is rare; "other monday" is two weeks.
    if words.count == 2, first == "other", let day = weekday(words[1]) {
      return TodoistRepeat(unit: .week, interval: 2, weekdays: [day])
    }
    // "last day" (of the month).
    if words == ["last", "day"] { return TodoistRepeat(unit: .month, monthDay: -1) }
    // "15th", "1st" (of the month), "15".
    if words.count == 1, let day = dayOfMonth(first) { return TodoistRepeat(unit: .month, monthDay: day) }
    // "3rd friday", "last friday", "1st monday".
    if words.count == 2, let ordinal = ordinal(first), let day = weekday(words[1]) {
      return TodoistRepeat(unit: .month, ordinal: ordinal, ordinalWeekday: day)
    }
    // "jan 1", "1 jan", "january 1st": a yearly date. Septena keeps the day of
    // month; the scheduled date carries the month.
    if words.count == 2 {
      if month(first) != nil, let day = dayOfMonth(words[1]) { return TodoistRepeat(unit: .year, monthDay: day) }
      if let day = dayOfMonth(first), month(words[1]) != nil { return TodoistRepeat(unit: .year, monthDay: day) }
    }
    return nil
  }

  private static func unit(_ word: String) -> TodoistRepeat.Unit? {
    switch word {
    case "day", "days": .day
    case "week", "weeks": .week
    case "month", "months": .month
    case "year", "years": .year
    default: nil
    }
  }

  private static func weekday(_ word: String) -> Int? {
    let names = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]
    for (index, name) in names.enumerated() where word.hasPrefix(name) {
      return index + 1
    }
    return nil
  }

  private static func month(_ word: String) -> Int? {
    let names = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
    return names.firstIndex { word.hasPrefix($0) }.map { $0 + 1 }
  }

  private static func ordinal(_ word: String) -> Int? {
    switch word {
    case "1st", "first": 1
    case "2nd", "second": 2
    case "3rd", "third": 3
    case "4th", "fourth": 4
    case "last": -1
    default: nil
    }
  }

  private static func dayOfMonth(_ word: String) -> Int? {
    let digits = word.prefix { $0.isNumber }
    guard !digits.isEmpty, let n = Int(digits), (1...31).contains(n) else { return nil }
    let rest = word.dropFirst(digits.count)
    return rest.isEmpty || ["st", "nd", "rd", "th"].contains(String(rest)) ? n : nil
  }
}
