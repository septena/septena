import Foundation
import Testing

/// Runs `registry/shell-conformance/agenda-drop.json` against `AgendaOrder.dropStart`
/// and `AgendaOrder.dropStarts` (docs/AGENDA_SCHEDULING_SPEC.md §5).
/// Android runs the same fixture in `AgendaDropConformanceTest`.
@Suite struct AgendaDropTests {
  private struct Fixture: Decodable {
    struct Row: Decodable {
      let kind: String
      let start: String?
      let end: String?
      let durationMinutes: Int?

      func toDropRow() throws -> AgendaDropRow {
        switch kind {
        case "allDay":
          return .allDay
        case "event":
          let s = try Self.parseMinute(start)
          let e = try Self.parseMinute(end)
          return .event(startMinute: s, endMinute: e)
        case "task":
          let s = try Self.parseMinute(start)
          return .task(startMinute: s, durationMinutes: durationMinutes)
        default:
          throw NSError(domain: "AgendaDropTests", code: 1,
                        userInfo: [NSLocalizedDescriptionKey: "Unknown kind: \(kind)"])
        }
      }

      private static func parseMinute(_ hhmm: String?) throws -> Int {
        guard let hhmm else {
          throw NSError(domain: "AgendaDropTests", code: 2,
                        userInfo: [NSLocalizedDescriptionKey: "Missing HH:MM"])
        }
        let parts = hhmm.split(separator: ":")
        guard parts.count == 2, let h = Int(parts[0]), let m = Int(parts[1]) else {
          throw NSError(domain: "AgendaDropTests", code: 3,
                        userInfo: [NSLocalizedDescriptionKey: "Bad HH:MM: \(hhmm)"])
        }
        return h * 60 + m
      }
    }

    struct SingleCase: Decodable {
      let name: String
      let above: Row?
      let below: Row?
      let expected: String
      let expectedMinute: Int
    }

    struct SequenceCase: Decodable {
      let name: String
      let above: Row?
      let below: Row?
      let durations: [Int?]
      let expected: [String]
    }

    let version: Int
    let cases: [SingleCase]
    let sequences: [SequenceCase]
  }

  private static func loadFixture() throws -> Fixture {
    let url = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .appendingPathComponent("registry/shell-conformance/agenda-drop.json")
    return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
  }

  @Test func singleDropConformance() throws {
    let fixture = try Self.loadFixture()
    #expect(fixture.version == 1)
    #expect(!fixture.cases.isEmpty)
    for c in fixture.cases {
      let above = try c.above?.toDropRow()
      let below = try c.below?.toDropRow()
      let actualMinute = AgendaOrder.dropStart(above: above, below: below)
      #expect(actualMinute == c.expectedMinute, "\(c.name): minute")
      #expect(AgendaOrder.hhmm(minute: actualMinute) == c.expected, "\(c.name): hhmm")
    }
  }

  @Test func sequentialDropConformance() throws {
    let fixture = try Self.loadFixture()
    #expect(!fixture.sequences.isEmpty)
    for s in fixture.sequences {
      let above = try s.above?.toDropRow()
      let below = try s.below?.toDropRow()
      let actual = AgendaOrder.dropStarts(above: above, below: below, durations: s.durations)
        .map { AgendaOrder.hhmm(minute: $0) }
      #expect(actual == s.expected, "\(s.name)")
    }
  }
}
