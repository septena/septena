import Foundation

/// The length ceilings of ADR 0092 (`registry/entities.json` `limits`): a
/// task, project, area or checklist title holds at most `titleMax` characters,
/// notes at most `notesMax`. The backend refuses a longer value, so the write
/// boundary (the mutators) cuts it before the op is queued, and the push
/// mapping cuts a row written before the ceiling existed. The backend counts
/// UTF-16 units (JS `string.length`), so the cut does too, and it never splits
/// a character. Foundation only, so the watch compiles it too.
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
