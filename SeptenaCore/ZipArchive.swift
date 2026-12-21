import Compression
import Foundation
import zlib

/// A small ZIP reader for restoring an Export bundle (docs/DATA_EXPORT_SPEC.md
/// §3.2). iOS has no system unzip. Reads the central directory and holds stored
/// and deflate entries. It never writes to disk, and it refuses the whole
/// archive on any unsafe entry path.
struct ZipArchive {
  struct Entry {
    let method: Int
    let crc: UInt32
    let compressedSize: Int
    let size: Int
    let localOffset: Int
  }

  enum Failure: LocalizedError {
    case damaged, unsafePath, tooLarge, noTasksFile, badRow

    var errorDescription: String? {
      let id = switch self {
      case .damaged: "zipDamaged"
      case .unsafePath: "zipUnsafePath"
      case .tooLarge: "zipTooLarge"
      case .noTasksFile: "noTasksFile"
      case .badRow: "zipBadRow"
      }
      return RegistrySettings.copy("backup_import", id)
    }
  }

  static let maxEntries = 20_000
  static let maxTotalBytes = 4 * 1_024 * 1_024 * 1_024

  private let data: Data
  /// Keyed by the NFC form of the entry name.
  private(set) var entries: [String: Entry] = [:]

  static func looksLikeZip(_ data: Data) -> Bool { data.starts(with: [0x50, 0x4B]) }

  static func isSafePath(_ path: String) -> Bool {
    !path.isEmpty && !path.hasPrefix("/") && !path.contains("\\") && !path.contains("\0")
      && !path.split(separator: "/").contains("..")
      && !(path.count > 1 && Array(path)[1] == ":")
  }

  init(data: Data) throws {
    self.data = data
    // End of central directory: the last signature within 22 + 65535 bytes.
    guard data.count >= 22 else { throw Failure.damaged }
    var end = data.count - 22
    let floor = max(0, end - 65_535)
    while try number(end, 4) != 0x0605_4B50 {
      end -= 1
      guard end >= floor else { throw Failure.damaged }
    }
    let count = try number(end + 10, 2)
    var at = try number(end + 16, 4)
    // 0xFFFF / 0xFFFFFFFF mean ZIP64, which an Export below 4 GB never writes.
    guard count != 0xFFFF, at != 0xFFFF_FFFF else { throw Failure.tooLarge }
    guard count <= Self.maxEntries else { throw Failure.tooLarge }

    var total = 0
    for _ in 0..<count {
      guard try number(at, 4) == 0x0201_4B50 else { throw Failure.damaged }
      let flags = try number(at + 8, 2)
      let method = try number(at + 10, 2)
      let crc = UInt32(try number(at + 16, 4))
      let compressedSize = try number(at + 20, 4)
      let size = try number(at + 24, 4)
      let nameLength = try number(at + 28, 2)
      let extraLength = try number(at + 30, 2)
      let commentLength = try number(at + 32, 2)
      let localOffset = try number(at + 42, 4)
      guard let name = String(data: try slice(at + 46, nameLength), encoding: .utf8) else {
        throw Failure.damaged
      }
      guard Self.isSafePath(name) else { throw Failure.unsafePath }
      at += 46 + nameLength + extraLength + commentLength
      if name.hasSuffix("/") { continue }
      guard flags & 1 == 0, method == 0 || method == 8 else { throw Failure.damaged }
      total += size
      guard total <= Self.maxTotalBytes else { throw Failure.tooLarge }
      let key = name.precomposedStringWithCanonicalMapping
      guard entries[key] == nil else { throw Failure.damaged }
      entries[key] = Entry(method: method, crc: crc, compressedSize: compressedSize,
                           size: size, localOffset: localOffset)
    }
  }

  func entry(_ path: String) -> Entry? { entries[path.precomposedStringWithCanonicalMapping] }

  /// The bytes of one entry, checked against its declared size and CRC.
  func contents(_ entry: Entry, limit: Int) throws -> Data {
    guard entry.size <= limit else { throw Failure.tooLarge }
    let header = entry.localOffset
    guard try number(header, 4) == 0x0403_4B50 else { throw Failure.damaged }
    let start = header + 30 + (try number(header + 26, 2)) + (try number(header + 28, 2))
    let packed = try slice(start, entry.compressedSize)

    let out: Data
    if entry.method == 0 {
      out = Data(packed)
    } else if entry.size == 0 {
      out = Data()
    } else {
      // One spare byte shows an entry that inflates past its declared size.
      var buffer = Data(count: entry.size + 1)
      let written = buffer.withUnsafeMutableBytes { target in
        packed.withUnsafeBytes { source -> Int in
          guard let to = target.bindMemory(to: UInt8.self).baseAddress,
                let from = source.bindMemory(to: UInt8.self).baseAddress else { return 0 }
          return compression_decode_buffer(to, entry.size + 1, from, source.count,
                                           nil, COMPRESSION_ZLIB)
        }
      }
      guard written == entry.size else { throw Failure.damaged }
      out = buffer.prefix(written)
    }
    let crc = out.withUnsafeBytes { bytes in
      crc32(0, bytes.bindMemory(to: Bytef.self).baseAddress, uInt(bytes.count))
    }
    guard out.count == entry.size, UInt32(crc) == entry.crc else { throw Failure.damaged }
    return out
  }

  private func slice(_ offset: Int, _ length: Int) throws -> Data {
    guard offset >= 0, length >= 0, offset <= data.count - length else { throw Failure.damaged }
    let from = data.startIndex + offset
    return data[from..<(from + length)]
  }

  /// A little-endian unsigned number of `width` bytes.
  private func number(_ offset: Int, _ width: Int) throws -> Int {
    try slice(offset, width).reversed().reduce(0) { $0 << 8 | Int($1) }
  }
}

// MARK: - Export bundle

extension ZipArchive {
  /// Largest `septena-tasks.json` a .zip may hold.
  static let maxJSONBytes = 256 * 1_024 * 1_024

  /// An attachment id names a file on disk, so it may not hold a path.
  static func isSafeID(_ raw: Any?) -> Bool {
    guard let id = raw as? String else { return false }
    return id.range(of: "^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$", options: .regularExpression) != nil
  }

  /// The JSON of an Export .zip and its `attachment_files` rows, each with the
  /// `zipPath` of its bytes. Every file is read and checked here.
  func exportBundle(maxAttachmentBytes: Int) throws -> (json: Data, attachmentRows: [[String: Any]]) {
    let json = "septena-tasks.json"
    // Export puts one folder around the bundle; a re-zipped folder may not.
    let names = entries.keys.filter {
      let parts = $0.split(separator: "/")
      return parts.last.map(String.init) == json && parts.count <= 2 && parts.first != "__MACOSX"
    }
    guard names.count == 1, let name = names.first, let found = entry(name) else {
      throw Failure.noTasksFile
    }
    let prefix = String(name.dropLast(json.count))
    let bytes = try contents(found, limit: Self.maxJSONBytes)
    // Not an object: the envelope parser reports it.
    let root = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any]
    guard let manifest = root?["attachment_files"] else { return (bytes, []) }
    guard let files = manifest as? [[String: Any]] else { throw Failure.badRow }
    let rows = try files.map { file in
      let text = { (key: String) in !((file[key] as? String) ?? "").isEmpty }
      guard Self.isSafeID(file["id"]), text("taskID"), text("filename"), text("contentType"),
            let path = file["path"] as? String, path.hasPrefix("attachments/"),
            Self.isSafePath(path), let stored = entry(prefix + path)
      else { throw Failure.badRow }
      try autoreleasepool { _ = try contents(stored, limit: maxAttachmentBytes) }
      var row = file
      row["zipPath"] = prefix + path
      return row
    }
    return (bytes, rows)
  }
}
