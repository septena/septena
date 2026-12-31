import Foundation

// MARK: - Shared id helpers
//
// ⚠️  IDENTIFIER MODEL — applies to ALL label-style entities project-wide.
//     Read [IDENTIFIERS.md](docs/IDENTIFIERS.md) before adding a new entity type.
//     Do not invent a per-type id scheme.
//
//   • `id`   — frozen at creation, base32 shortid. Internal stable key,
//              CKRecord.recordName, FK target. Invisible to users.
//   • `title`— freely editable display string. The only user-facing name.

/// Generate opaque, immutable identifiers for new records. base32-style
/// alphabet (no `0/o/1/l/i` — characters that are easy to misread in
/// logs or hand-copy). 4 chars = 32^4 ≈ 1M combos — comfortable for the
/// dozens-of-records-per-type scale we're at. Collision handling lives
/// at the call site (try-once-then-retry).
enum IDShortcode {
  /// 32-character alphabet without ambiguous glyphs.
  static let alphabet: [Character] =
    Array("abcdefghjkmnpqrstuvwxyz23456789")

  /// 4-char shortid for label-style entities (areas, projects, and
  /// eventually chores/habits/sections etc).
  static func generate(length: Int = 4) -> String {
    String((0..<length).map { _ in alphabet.randomElement()! })
  }
}
