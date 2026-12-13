import Foundation
import os

/// The backend's ID and stamp rules (`registry/entities.json`, `zId`, `zStamp`).
/// `TaskBackendMapping` forwards to these. They live apart so the repair logic
/// and its unit test need no SwiftData model.
enum BackendRules {
  private static let stampFormatter = OSAllocatedUnfairLock(uncheckedState: {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    return f
  }())

  static func isValidID(_ s: String) -> Bool {
    let bytes = s.utf8
    guard !bytes.isEmpty, bytes.count <= 128 else { return false }
    for b in bytes {
      let ok = (b >= 65 && b <= 90) || (b >= 97 && b <= 122) || (b >= 48 && b <= 57)
        || b == 46 || b == 95 || b == 58 || b == 45
      if !ok { return false }
    }
    return true
  }

  static func hasValidStampPrefix(_ s: String) -> Bool {
    let b = Array(s.utf8)
    guard b.count >= 19 else { return false }
    return isDigits(b, 0..<4) && b[4] == 45 && isDigits(b, 5..<7) && b[7] == 45 && isDigits(b, 8..<10)
      && b[10] == 84 && isDigits(b, 11..<13) && b[13] == 58 && isDigits(b, 14..<16) && b[16] == 58
      && isDigits(b, 17..<19)
  }

  static func isDigits(_ bytes: [UInt8], _ range: Range<Int>) -> Bool {
    for i in range where bytes[i] < 48 || bytes[i] > 57 { return false }
    return true
  }

  /// UTC ISO-8601 without fractions, e.g. `2026-11-19T10:00:00Z`.
  static func stamp(_ date: Date) -> String {
    stampFormatter.withLockUnchecked { $0.string(from: date) }
  }

  /// `.distantPast` marks a row from before the field existed: unknown. A date
  /// the stamp rule refuses (a year past 9999) also goes as null (#547).
  static func createdAtField(_ date: Date) -> BackendJSON {
    if date == .distantPast { return .null }
    let s = stamp(date)
    return hasValidStampPrefix(s) ? .string(s) : .null
  }
}

/// Which tasks the repair renames, and what their child rows then point at.
enum TaskIDRepairPlan {
  /// Old ID to new ID for every ID the backend refuses. `taken` holds the IDs
  /// in use; `newID` makes a candidate.
  static func renames(ids: [String], newID: () -> String) -> [String: String] {
    var taken = Set(ids)
    var out: [String: String] = [:]
    for id in ids where !BackendRules.isValidID(id) {
      var fresh = newID()
      while taken.contains(fresh) || !BackendRules.isValidID(fresh) { fresh = newID() }
      taken.insert(fresh)
      out[id] = fresh
    }
    return out
  }

  static func follow(_ id: String, _ renames: [String: String]) -> String { renames[id] ?? id }
}

/// The length ceilings of ADR 0092 (`registry/entities.json` `limits`): a
/// task, project, area or checklist title holds at most `titleMax` characters,
/// notes at most `notesMax`. The backend refuses a longer value, so the write
/// boundary (the mutators) cuts it before the op is queued, and the push
/// mapping cuts a row written before the ceiling existed. The backend counts
/// UTF-16 units (JS `string.length`), so the cut does too, and it never splits
/// a character.
enum EntityTextLimit {
  static func title(_ s: String) -> String { clamp(s, to: RegistryEntityLimits.titleMax) }
  static func title(_ s: String?) -> String? { s.map { clamp($0, to: RegistryEntityLimits.titleMax) } }
  static func notes(_ s: String) -> String { clamp(s, to: RegistryEntityLimits.notesMax) }
  static func notes(_ s: String?) -> String? { s.map { clamp($0, to: RegistryEntityLimits.notesMax) } }

  static func clamp(_ s: String, to max: Int) -> String {
    guard s.utf16.count > max else { return s }
    var units = 0
    var end = s.startIndex
    for (index, ch) in zip(s.indices, s) {
      units += ch.utf16.count
      if units > max { break }
      end = s.index(after: index)
    }
    return String(s[..<end])
  }
}
