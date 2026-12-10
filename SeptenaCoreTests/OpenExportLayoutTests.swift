import Foundation
import Testing

/// The pure parts of the open-format export (`SeptenaCore/OpenExportLayout.swift`):
/// list grouping, RFC 5545 folding, VTODO extraction, file names. The golden VTODO text
/// is read from `registry/conformance/interop.json`, the file the web export reads too.
@Suite struct OpenExportLayoutTests {
  private struct Row { let id: String; let project: String?; let area: String? }

  private func group(_ rows: [Row], projects: [(String, String)] = [("p1", "Alpha"), ("p2", "Beta")],
                     areas: [(String, String)] = [("a1", "Home")]) -> [OpenExportGroup<Row>] {
    OpenExportLayout.group(
      items: rows,
      projects: projects.map { (id: $0.0, title: $0.1) },
      areas: areas.map { (id: $0.0, title: $0.1) },
      noListTitle: "No project",
      project: { $0.project }, area: { $0.area })
  }

  // MARK: - Grouping

  @Test func groupsFollowProjectsThenAreasThenNoList() {
    let out = group([
      Row(id: "t1", project: nil, area: nil),
      Row(id: "t2", project: nil, area: "a1"),
      Row(id: "t3", project: "p2", area: "a1"),
      Row(id: "t4", project: "p1", area: nil),
    ])
    #expect(out.map(\.key) == ["project-p1", "project-p2", "area-a1", "none"])
    #expect(out.map(\.title) == ["Alpha", "Beta", "Home", "No project"])
  }

  @Test func projectWinsOverAreaAndEmptyListsAreLeftOut() {
    let out = group([Row(id: "t1", project: "p2", area: "a1")])
    #expect(out.map(\.key) == ["project-p2"])
  }

  @Test func tasksKeepTheirManualOrderInsideAGroup() {
    let out = group([
      Row(id: "c", project: "p1", area: nil),
      Row(id: "a", project: "p1", area: nil),
      Row(id: "b", project: "p1", area: nil),
    ])
    #expect(out[0].items.map(\.id) == ["c", "a", "b"])
  }

  @Test func unknownProjectFallsToAreaThenNoList() {
    let out = group([
      Row(id: "t1", project: "gone", area: "a1"),
      Row(id: "t2", project: "gone", area: "gone"),
    ])
    #expect(out.map(\.key) == ["area-a1", "none"])
  }

  @Test func noTasksNoGroups() {
    #expect(group([]).isEmpty)
  }

  // MARK: - Folding (RFC 5545 §3.1)

  @Test func shortLineOnlyGetsItsCRLF() {
    #expect(OpenExportLayout.foldLine("SUMMARY:Buy milk") == "SUMMARY:Buy milk\r\n")
  }

  @Test func longLineFoldsAt75OctetsAndUnfoldsToTheOriginal() {
    let line = "SUMMARY:" + String(repeating: "a", count: 200)
    let folded = OpenExportLayout.foldLine(line)
    let physical = folded.components(separatedBy: "\r\n").dropLast()
    #expect(physical.count == 3)
    for part in physical { #expect(part.utf8.count <= 75) }
    #expect(physical.dropFirst().allSatisfy { $0.hasPrefix(" ") })
    let unfolded = folded.replacingOccurrences(of: "\r\n ", with: "").replacingOccurrences(of: "\r\n", with: "")
    #expect(unfolded == line)
  }

  @Test func foldNeverSplitsAMultiByteCharacter() {
    let line = "SUMMARY:" + String(repeating: "é", count: 100) + "😀" + String(repeating: "日", count: 40)
    let folded = OpenExportLayout.foldLine(line)
    let physical = folded.components(separatedBy: "\r\n").dropLast()
    for part in physical { #expect(part.utf8.count <= 75) }
    let unfolded = folded.replacingOccurrences(of: "\r\n ", with: "").replacingOccurrences(of: "\r\n", with: "")
    #expect(unfolded == line)
  }

  @Test func escapeTextFollowsRFC5545() {
    #expect(OpenExportLayout.escapeText("a,b;c\\d\ne\r\nf") == "a\\,b\\;c\\\\d\\ne\\nf")
  }

  // MARK: - VTODO extraction

  private struct Interop: Decodable {
    struct Case: Decodable {
      struct Expected: Decodable { let vtodo: String? }
      let name: String
      let expected: Expected
    }
    let toVtodo: [Case]
  }

  private func vtodoCases() throws -> [String] {
    let url = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("registry/conformance/interop.json")
    let data = try Data(contentsOf: url)
    return try JSONDecoder().decode(Interop.self, from: data).toVtodo.compactMap(\.expected.vtodo)
  }

  @Test func extractsTheVtodoBlockFromEveryGoldenVtodo() throws {
    let texts = try vtodoCases()
    #expect(!texts.isEmpty)
    for text in texts {
      let block = try #require(OpenExportLayout.vtodoBlock(text))
      #expect(block.hasPrefix("BEGIN:VTODO\r\n"))
      #expect(block.hasSuffix("END:VTODO\r\n"))
      #expect(!block.contains("BEGIN:VCALENDAR"))
      #expect(!block.contains("PRODID"))
      // The block is the golden text between its envelope lines, CRLF included.
      #expect(text.contains(block))
    }
  }

  @Test func noVtodoNoBlock() {
    #expect(OpenExportLayout.vtodoBlock("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n") == nil)
    #expect(OpenExportLayout.vtodoBlock("END:VTODO BEGIN:VTODO") == nil)
  }

  // MARK: - File names

  @Test func slugKeepsLettersAndDigitsAndJoinsWithDashes() {
    #expect(OpenExportLayout.slug("Home & Garden!") == "home-garden")
    #expect(OpenExportLayout.slug("  --Q4  2026--  ") == "q4-2026")
    #expect(OpenExportLayout.slug("Café Über") == "café-über")
  }

  @Test func slugFallsBackAndCapsAt60() {
    #expect(OpenExportLayout.slug("???") == "list")
    #expect(OpenExportLayout.slug("") == "list")
    #expect(OpenExportLayout.slug(String(repeating: "a", count: 100)).count == 60)
  }

  @Test func repeatedTitlesGetNumberedFileNames() {
    let names = OpenExportLayout.uniqueNames(["Home", "home", "Work", "HOME!"], ext: "ics")
    #expect(names == ["home.ics", "home-2.ics", "work.ics", "home-3.ics"])
  }
}
