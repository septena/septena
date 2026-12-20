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
    config: RatingPromptConfig = RatingPromptConfig(settleDelay: 0),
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

  private final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var n = 0
    func bump() { lock.withLock { n += 1 } }
    var value: Int { lock.withLock { n } }
  }

  /// Primes a controller one event short of eligibility on day 4.
  private func primed(_ counter: Counter, settle: TimeInterval) -> (RatingPromptController, Date) {
    let controller = makeController(
      config: RatingPromptConfig(settleDelay: settle), onRequest: { counter.bump() })
    controller.noteLaunch(now: t0)
    for i in 0..<4 {
      controller.recordSatisfaction(now: t0.addingTimeInterval(TimeInterval(i * 60)), suppressed: false)
    }
    return (controller, t0.addingTimeInterval(4 * 86_400))
  }

  @Test func settleDelayWaitsThenAsksOnce() async throws {
    let counter = Counter()
    let (controller, day4) = primed(counter, settle: 0.15)
    #expect(controller.recordSatisfaction(now: day4, suppressed: false))
    #expect(counter.value == 0)
    try await Task.sleep(nanoseconds: 450_000_000)
    #expect(counter.value == 1)
  }

  @Test func newEventInsideSettleWindowRestartsTheWait() async throws {
    let counter = Counter()
    let (controller, day4) = primed(counter, settle: 1.0)
    #expect(controller.recordSatisfaction(now: day4, suppressed: false))
    try await Task.sleep(nanoseconds: 600_000_000)
    // Second tap inside the window: not eligible itself, but it restarts the wait.
    #expect(!controller.recordSatisfaction(now: day4.addingTimeInterval(1), suppressed: false))
    // 1.2 s after the first event, 0.6 s after the second: a restart means nothing fired yet.
    try await Task.sleep(nanoseconds: 600_000_000)
    #expect(counter.value == 0)
    try await Task.sleep(nanoseconds: 1_200_000_000)
    #expect(counter.value == 1)
  }

  @Test func errorOrCancelDuringSettleDropsTheRequest() async throws {
    let counter = Counter()
    let (controller, day4) = primed(counter, settle: 0.2)
    #expect(controller.recordSatisfaction(now: day4, suppressed: false))
    controller.recordError(now: day4)
    try await Task.sleep(nanoseconds: 450_000_000)
    #expect(counter.value == 0)
  }
}
