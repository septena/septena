import Foundation

/// Splits spoken or multi-line Shortcut input into a single-line task title
/// and notes so a long voice transcript keeps a readable row title without
/// dropping any spoken words.
enum IntentTaskText {
  /// Matches `TaskTitleText.pasteTitleMaxLength` (`SeptenaCore/Outbox.swift`).
  static let maxTitleLength = 120
  static let minSentenceTitleLength = 12

  static func split(rawTitle: String, rawNotes: String?) -> (title: String, notes: String?)? {
    var lines = rawTitle.components(separatedBy: .newlines)
    while let first = lines.first, first.trimmingCharacters(in: .whitespaces).isEmpty {
      lines.removeFirst()
    }
    guard let rawFirst = lines.first else { return nil }

    let firstLine = rawFirst.trimmingCharacters(in: .whitespaces)
    let trailingLines = lines.dropFirst()
      .joined(separator: "\n")
      .trimmingCharacters(in: .whitespacesAndNewlines)

    let title: String
    let overflow: String
    if firstLine.count <= maxTitleLength {
      title = firstLine
      overflow = trailingLines
    } else {
      title = conciseTitle(from: firstLine)
      overflow = trailingLines.isEmpty ? firstLine : firstLine + "\n\n" + trailingLines
    }

    let explicitNotes = rawNotes?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let mergedNotes: String?
    switch (overflow.isEmpty, explicitNotes.isEmpty) {
    case (true, true): mergedNotes = nil
    case (false, true): mergedNotes = overflow
    case (true, false): mergedNotes = explicitNotes
    case (false, false): mergedNotes = overflow + "\n\n" + explicitNotes
    }

    return (title, mergedNotes)
  }

  private static func conciseTitle(from line: String) -> String {
    if let sentence = firstSentenceTitle(in: line) {
      return sentence
    }
    let cut = line.prefix(maxTitleLength)
    let atWord = cut.lastIndex(where: { $0.isWhitespace }).map { cut[..<$0] } ?? cut
    return atWord.trimmingCharacters(in: .whitespaces) + "…"
  }

  private static func firstSentenceTitle(in line: String) -> String? {
    var index = line.startIndex
    while index < line.endIndex {
      let ch = line[index]
      let next = line.index(after: index)
      if (ch == "." || ch == "?" || ch == "!"), next < line.endIndex, line[next].isWhitespace {
        let prefix = String(line[...index]).trimmingCharacters(in: .whitespaces)
        if prefix.count >= minSentenceTitleLength, prefix.count <= maxTitleLength {
          return prefix
        }
        if prefix.count > maxTitleLength {
          return nil
        }
      }
      index = next
    }
    return nil
  }
}
