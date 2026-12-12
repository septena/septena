import Foundation
import Testing

/// The request id memory behind Get help (docs/SUPPORT_SPEC.md §12): the id of
/// the last answer with status 400 or higher, kept for 10 minutes.
@Suite struct SupportRequestIdTests {
  private let start = Date(timeIntervalSince1970: 1_800_000_000)

  @Test func keepsTheIdOfAFailedAnswer() {
    let memory = SupportRequestIdMemory()
    memory.note(status: 500, requestId: "req_abcdefghijklmnop", now: start)
    #expect(memory.current(now: start.addingTimeInterval(60)) == "req_abcdefghijklmnop")
  }

  @Test func ignoresSuccessfulAnswers() {
    let memory = SupportRequestIdMemory()
    memory.note(status: 200, requestId: "req_abcdefghijklmnop", now: start)
    memory.note(status: 399, requestId: "req_abcdefghijklmnop", now: start)
    #expect(memory.current(now: start) == nil)
  }

  @Test func forgetsTheIdAfterTenMinutes() {
    let memory = SupportRequestIdMemory()
    memory.note(status: 400, requestId: "req_abcdefghijklmnop", now: start)
    #expect(memory.current(now: start.addingTimeInterval(600)) == "req_abcdefghijklmnop")
    #expect(memory.current(now: start.addingTimeInterval(601)) == nil)
  }

  @Test func theLastFailureWins() {
    let memory = SupportRequestIdMemory()
    memory.note(status: 500, requestId: "req_firstfirstfirst", now: start)
    memory.note(status: 401, requestId: "req_secondsecondsec", now: start.addingTimeInterval(5))
    #expect(memory.current(now: start.addingTimeInterval(10)) == "req_secondsecondsec")
  }

  @Test func rejectsAMalformedId() {
    let memory = SupportRequestIdMemory()
    memory.note(status: 500, requestId: "nope", now: start)
    memory.note(status: 500, requestId: nil, now: start)
    memory.note(status: 500, requestId: "req_has space here!", now: start)
    #expect(memory.current(now: start) == nil)
  }
}
