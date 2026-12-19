import Foundation
import Testing

/// Pacing tests for the unfiltered native rating prompt (`standards/ratings.md` §5).
@Suite struct RatingPromptTests {
  private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

  private var utcCalendar: Calendar {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = TimeZone(secondsFromGMT: 0)!
    return cal
  }

  private func makeController(
    store: InMemoryRatingPromptStore = InMemoryRatingPromptStore(),
    config: RatingPromptConfig = .houseDefault,
    onRequest: @escaping @Sendable () -> Void = {}
  ) -> RatingPromptController {
    RatingPromptController(
      store: store,
      config: config,
      calendar: utcCalendar,
      requestHandler: onRequest
    )
  }

  @Test func doesNotPromptBeforeInstallAgeAndActiveDays() {
    let store = InMemoryRatingPromptStore()
    let controller = makeController(store: store)
    controller.noteLaunch(now: t0)

    // 5 completions on day 0: fails both minInstallDays (3) and minActiveDays (2).
    for i in 0..<5 {
      #expect(!controller.recordSatisfaction(now: t0.addingTimeInterval(TimeInterval(i * 60)), suppressed: false))
    }

    // Day 2: still under minInstallDays (3).
    #expect(!controller.recordSatisfaction(now: t0.addingTimeInterval(2 * 86_400), suppressed: false))

    // Day 3: now meets install age (3d), events (>= 5), and active days (>= 2).
    #expect(controller.recordSatisfaction(now: t0.addingTimeInterval(3 * 86_400), suppressed: false))
  }

  @Test func requiresMinimumEventsAndDistinctActiveDays() {
    let store = InMemoryRatingPromptStore()
    let controller = makeController(store: store)
    controller.noteLaunch(now: t0)

    // 4 events on day 4: under minEvents (5) and only 1 active day.
    let day4 = t0.addingTimeInterval(4 * 86_400)
    for i in 0..<4 {
      #expect(!controller.recordSatisfaction(now: day4.addingTimeInterval(TimeInterval(i * 60)), suppressed: false))
    }
    // 5th event on the same day: still only 1 active day.
    #expect(!controller.recordSatisfaction(now: day4.addingTimeInterval(600), suppressed: false))

    // Event on day 5: now 2 distinct active days -> triggers.
    let day5 = t0.addingTimeInterval(5 * 86_400)
    #expect(controller.recordSatisfaction(now: day5, suppressed: false))
  }

  @Test func respectsCooldownWindow() {
    let store = InMemoryRatingPromptStore()
    let controller = makeController(store: store)
    controller.noteLaunch(now: t0)

    for i in 0..<4 {
      controller.recordSatisfaction(now: t0.addingTimeInterval(TimeInterval(i * 60)), suppressed: false)
    }
    let firstTrigger = t0.addingTimeInterval(3 * 86_400)
    #expect(controller.recordSatisfaction(now: firstTrigger, suppressed: false))

    // 59 days later: still inside 60-day cooldown.
    #expect(!controller.recordSatisfaction(now: firstTrigger.addingTimeInterval(59 * 86_400), suppressed: false))

    // 60 days later: eligible again.
    #expect(controller.recordSatisfaction(now: firstTrigger.addingTimeInterval(60 * 86_400), suppressed: false))
  }

  @Test func respectsErrorQuietWindow() {
    let store = InMemoryRatingPromptStore()
    let controller = makeController(store: store)
    controller.noteLaunch(now: t0)

    for i in 0..<4 {
      controller.recordSatisfaction(now: t0.addingTimeInterval(TimeInterval(i * 60)), suppressed: false)
    }
    let day4 = t0.addingTimeInterval(4 * 86_400)
    controller.recordError(now: day4)

    // 23 hours after an error: quiet window blocks prompt.
    #expect(!controller.recordSatisfaction(now: day4.addingTimeInterval(23 * 3_600), suppressed: false))

    // 24 hours after the error: eligible again.
    #expect(controller.recordSatisfaction(now: day4.addingTimeInterval(24 * 3_600), suppressed: false))
  }

  @Test func suppressedModeNeverPromptsOrConsumesCooldown() {
    let store = InMemoryRatingPromptStore()
    let controller = makeController(store: store)
    controller.noteLaunch(now: t0)

    for i in 0..<4 {
      controller.recordSatisfaction(now: t0.addingTimeInterval(TimeInterval(i * 60)), suppressed: true)
    }
    let day4 = t0.addingTimeInterval(4 * 86_400)
    #expect(!controller.recordSatisfaction(now: day4, suppressed: true))
    #expect(store.lastPromptAt == nil)

    // Once unsuppressed, it can still prompt immediately.
    #expect(controller.recordSatisfaction(now: day4.addingTimeInterval(60), suppressed: false))
  }
}
