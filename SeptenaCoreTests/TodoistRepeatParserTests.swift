import Testing
import Foundation

@Suite struct TodoistRepeatParserTests {

  @Test func simpleUnits() {
    #expect(TodoistRepeatParser.parse("every day") == TodoistRepeat(unit: .day))
    #expect(TodoistRepeatParser.parse("Daily") == TodoistRepeat(unit: .day))
    #expect(TodoistRepeatParser.parse("every week") == TodoistRepeat(unit: .week))
    #expect(TodoistRepeatParser.parse("every month") == TodoistRepeat(unit: .month))
    #expect(TodoistRepeatParser.parse("every year") == TodoistRepeat(unit: .year))
  }

  @Test func intervals() {
    #expect(TodoistRepeatParser.parse("every 3 days") == TodoistRepeat(unit: .day, interval: 3))
    #expect(TodoistRepeatParser.parse("every other week") == TodoistRepeat(unit: .week, interval: 2))
    #expect(TodoistRepeatParser.parse("every 2 months at 9am") == TodoistRepeat(unit: .month, interval: 2))
  }

  @Test func afterCompletion() {
    #expect(TodoistRepeatParser.parse("every! 2 weeks") == TodoistRepeat(unit: .week, interval: 2, afterCompletion: true))
    // A fixed weekday cannot count from completion: the day is dropped.
    #expect(TodoistRepeatParser.parse("every! monday") == TodoistRepeat(unit: .week, afterCompletion: true))
  }

  @Test func weekdays() {
    #expect(TodoistRepeatParser.parse("every monday") == TodoistRepeat(unit: .week, weekdays: [2]))
    #expect(TodoistRepeatParser.parse("every mon, fri at 10:00") == TodoistRepeat(unit: .week, weekdays: [2, 6]))
    #expect(TodoistRepeatParser.parse("every tue and thu") == TodoistRepeat(unit: .week, weekdays: [3, 5]))
    #expect(TodoistRepeatParser.parse("every weekday") == TodoistRepeat(unit: .week, weekdays: [2, 3, 4, 5, 6]))
    #expect(TodoistRepeatParser.parse("every other friday") == TodoistRepeat(unit: .week, interval: 2, weekdays: [6]))
  }

  @Test func monthDays() {
    #expect(TodoistRepeatParser.parse("every 15th") == TodoistRepeat(unit: .month, monthDay: 15))
    #expect(TodoistRepeatParser.parse("every last day") == TodoistRepeat(unit: .month, monthDay: -1))
    #expect(TodoistRepeatParser.parse("every 3rd friday") == TodoistRepeat(unit: .month, ordinal: 3, ordinalWeekday: 6))
    #expect(TodoistRepeatParser.parse("every last monday") == TodoistRepeat(unit: .month, ordinal: -1, ordinalWeekday: 2))
    #expect(TodoistRepeatParser.parse("every jan 1st") == TodoistRepeat(unit: .year, monthDay: 1))
  }

  @Test func unknownRulesReturnNil() {
    #expect(TodoistRepeatParser.parse("tomorrow") == nil)
    #expect(TodoistRepeatParser.parse("every hour") == nil)
    #expect(TodoistRepeatParser.parse("cada lunes") == nil)
    #expect(TodoistRepeatParser.parse("every 3 weeks on monday and something") == nil)
  }
}
