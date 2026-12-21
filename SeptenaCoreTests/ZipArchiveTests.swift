import Foundation
import Testing

/// Reads `web/test/fixtures/export-bundle.zip`, zipped the way Export zips it.
/// Web and Android read the same file (docs/DATA_EXPORT_SPEC.md §3.2).
@Suite struct ZipArchiveTests {
  private let file = "septena-tasks-2026-12-21/attachments/a1-note.txt"

  private func fixture() throws -> Data {
    let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
    return try Data(contentsOf: root.appendingPathComponent("web/test/fixtures/export-bundle.zip"))
  }

  /// The fixture with `bytes` written into the central directory record of `file`.
  private func patched(at offset: Int, _ bytes: [UInt8]) throws -> Data {
    var zip = try fixture()
    // The name is last in the central directory, 46 bytes into its record.
    let name = try #require(zip.range(of: Data(file.utf8), options: .backwards))
    let start = name.lowerBound - 46 + offset
    zip.replaceSubrange(start..<(start + bytes.count), with: bytes)
    return zip
  }

  private func bundle(_ data: Data) throws -> (json: Data, attachmentRows: [[String: Any]]) {
    try ZipArchive(data: data).exportBundle(maxAttachmentBytes: 1 << 20)
  }

  @Test func readsTheFolderedBundleAndItsAttachmentRows() throws {
    let found = try bundle(fixture())
    let row = try #require(found.attachmentRows.first)
    #expect(found.attachmentRows.count == 1)
    #expect(row["id"] as? String == "a1")
    #expect(row["taskID"] as? String == "t1")
    #expect(row["zipPath"] as? String == file)
    let zip = try ZipArchive(data: fixture())
    let bytes = try zip.contents(try #require(zip.entry(file)), limit: 1 << 20)
    #expect(bytes == Data(String(repeating: "septena\n", count: 50).utf8))
  }

  @Test(arguments: ["../", "/", "\\", "C:"])
  func refusesAnUnsafePath(start: String) throws {
    let zip = try patched(at: 46, Array(start.utf8))
    #expect(throws: ZipArchive.Failure.unsafePath) { try ZipArchive(data: zip) }
  }

  /// Offset 16 is the CRC, 24 the size.
  @Test(arguments: [16, 24])
  func refusesAWrongCRCOrSize(offset: Int) throws {
    let zip = try patched(at: offset, [1, 0, 0, 0])
    #expect(throws: ZipArchive.Failure.damaged) { try bundle(zip) }
  }
}
