import Testing
import Foundation

// Fixtures are doc-derived (MicrosoftToDoFixtures.swift), not from a real
// account. Real-account fixtures follow in #1355.
@Suite struct MicrosoftToDoTimeTests {

  private func row(_ id: String) throws -> [String: Any] {
    try #require(try MicrosoftToDoFixtures.rows(MicrosoftToDoFixtures.homeTasks).first { $0["id"] as? String == id })
  }

  @Test func fixtureRowsReadThroughTheTimeAndRepeatRules() throws {
    let rent = try row("T_RICH")
    #expect(MicrosoftToDoFixtures.dateTime(rent, "dueDateTime")?.day == "2026-12-10")
    #expect(MicrosoftToDoFixtures.dateTime(rent, "startDateTime")?.day == "2026-12-09")
    // 08:30 in Amsterdam (UTC+1 in December) is 07:30 UTC.
    #expect(MicrosoftToDoFixtures.dateTime(rent, "reminderDateTime")?.reminder?.fireAt == "2026-12-10T07:30:00Z")
    #expect(MicrosoftToDoFixtures.repeatRule(rent) == MicrosoftToDoRepeat(unit: .month, monthDay: 10))

    let tap = try row("T_DONE")
    #expect(MicrosoftToDoFixtures.dateTime(tap, "completedDateTime")?.instant
            == ISO8601DateFormatter().date(from: "2026-09-05T18:15:00Z"))

    let plants = MicrosoftToDoFixtures.repeatRule(try row("T_WAIT"))
    #expect(plants == MicrosoftToDoRepeat(unit: .month, interval: 2, ordinal: -1, ordinalWeekday: 6, hasEnd: true))

    let passport = try row("T_ODD")
    #expect(MicrosoftToDoFixtures.repeatRule(passport) == nil)
    let odd = MicrosoftToDoFixtures.dateTime(passport, "reminderDateTime")?.reminder
    #expect(odd?.fireAt == "2026-12-20T09:00")
    #expect(odd?.fixed == false)
    #expect(odd?.exact == false)
  }

  // MARK: Time zones and repeats

  @Test func dateTimeValues() {
    let utc = MicrosoftToDoDateTime(dateTime: "2026-12-10T00:00:00.0000000", timeZone: "UTC")
    #expect(utc.day == "2026-12-10")
    #expect(utc.reminder?.fireAt == "2026-12-10T00:00:00Z")
    let ny = MicrosoftToDoDateTime(dateTime: "2026-07-01T09:00:00.0000000", timeZone: "America/New_York")
    #expect(ny.reminder?.fireAt == "2026-07-01T13:00:00Z")
    let windows = MicrosoftToDoDateTime(dateTime: "2026-07-01T09:00:00.0000000", timeZone: "Pacific Standard Time")
    #expect(windows.reminder?.fixed == false)
    #expect(windows.reminder?.fireAt == "2026-07-01T09:00")
    #expect(MicrosoftToDoDateTime(dateTime: "garbage", timeZone: "UTC").day == nil)
  }

  @Test func repeatPatterns() {
    func read(_ type: String, interval: Int = 1, days: [String] = [], dom: Int? = nil, month: Int? = nil,
              index: String? = nil, range: String = "noEnd", anchor: String? = nil) -> MicrosoftToDoRepeat? {
      MicrosoftToDoRepeatReader.read(type: type, interval: interval, daysOfWeek: days, dayOfMonth: dom,
                                     month: month, index: index, rangeType: range, anchor: anchor)
    }
    #expect(read("daily", interval: 3) == MicrosoftToDoRepeat(unit: .day, interval: 3))
    #expect(read("weekly", days: ["friday", "monday"]) == MicrosoftToDoRepeat(unit: .week, weekdays: [2, 6]))
    #expect(read("absoluteMonthly", dom: 31)?.monthDay == 31)
    #expect(read("relativeMonthly", days: ["monday"], index: "first")?.ordinal == 1)
    #expect(read("relativeMonthly", days: ["monday", "tuesday"], index: "first") == nil)
    #expect(read("absoluteYearly", dom: 24, month: 12, anchor: "2026-12-24")?.unit == .year)
    #expect(read("absoluteYearly", dom: 24, month: 12, anchor: "2026-11-24") == nil)
    #expect(read("absoluteYearly", dom: 24, month: 12) == nil)
    #expect(read("relativeYearly", days: ["tuesday"], month: 5, index: "second") == nil)
    #expect(read("daily", range: "numbered")?.hasEnd == true)
  }

  // MARK: Graph client rules

  @Test func retryDelay() {
    #expect(MicrosoftToDoGraph.retryDelay(retryAfter: "7", attempt: 1) == 7)
    #expect(MicrosoftToDoGraph.retryDelay(retryAfter: "9999", attempt: 1) == 120)
    #expect(MicrosoftToDoGraph.retryDelay(retryAfter: nil, attempt: 3) == 8)
    #expect(MicrosoftToDoGraph.retryDelay(retryAfter: "Wed, 21 Oct 2026 07:28:00 GMT", attempt: 2) == 4)
  }

  @Test func nextLinkMustStayOnGraph() throws {
    #expect(MicrosoftToDoGraph.isGraphURL(try #require(URL(string: "https://graph.microsoft.com/v1.0/me/todo/lists?$skip=10"))))
    #expect(!MicrosoftToDoGraph.isGraphURL(try #require(URL(string: "https://evil.example/v1.0/me/todo/lists"))))
    #expect(!MicrosoftToDoGraph.isGraphURL(try #require(URL(string: "http://graph.microsoft.com/v1.0/me/todo/lists"))))
  }

  @Test func plainTextFromBodies() {
    #expect(MicrosoftToDoGraph.plainText(content: "a\r\nb", contentType: "text") == "a\nb")
    #expect(MicrosoftToDoGraph.plainText(content: "<p>One</p><p>Two<br>three</p>", contentType: "html") == "One\nTwo\nthree")
    #expect(MicrosoftToDoGraph.plainText(content: "  ", contentType: "text") == nil)
  }
}
