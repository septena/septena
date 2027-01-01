import Foundation

/// A fenced code block extracted from notes or conversation text.
struct FencedCodeBlock: Equatable, Hashable, Sendable {
  let language: String?
  let code: String

  var isCopyable: Bool {
    !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
}

/// Block-level segment produced by `CodeBlocks.parseBlocks(_:)`.
enum CodeBlockSegment: Equatable, Hashable, Sendable {
  case text(String)
  case fenced(FencedCodeBlock)
}

/// Inline-level segment produced by `CodeBlocks.parseInline(_:)`.
enum CodeInlineSegment: Equatable, Hashable, Sendable {
  case text(String)
  case code(String)
}

/// UTF-16 ranges of one fenced code block inside the original string (for
/// in-place `NSAttributedString` styling without mutating stored text).
struct FencedCodeBlockRange: Equatable, Sendable {
  let fullRange: NSRange
  let openingFenceRange: NSRange
  let codeRange: NSRange
  let closingFenceRange: NSRange
  let block: FencedCodeBlock
}

/// Shared code-extraction rule for notes and conversations (issue #1918).
/// Verified against `registry/shell-conformance/code-blocks.json` on Apple,
/// Web, Android, Windows, and Linux.
enum CodeBlocks {

  /// Splits `raw` into prose `.text` segments and `.fenced` code blocks.
  static func parseBlocks(_ raw: String) -> [CodeBlockSegment] {
    guard !raw.isEmpty else { return [] }
    let normalized = normalizeNewlines(raw)
    let lines = normalized.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)

    var segments: [CodeBlockSegment] = []
    var textLines: [String] = []

    func flushText() {
      guard !textLines.isEmpty else { return }
      segments.append(.text(textLines.joined(separator: "\n")))
      textLines.removeAll(keepingCapacity: true)
    }

    var i = 0
    while i < lines.count {
      if let opener = parseOpeningFence(lines[i]),
         let closeIndex = findClosingFence(in: lines, from: i + 1, minTicks: opener.ticks) {
        flushText()
        let content = lines[(i + 1)..<closeIndex].joined(separator: "\n")
        segments.append(.fenced(FencedCodeBlock(language: opener.language, code: content)))
        i = closeIndex + 1
      } else {
        textLines.append(lines[i])
        i += 1
      }
    }
    flushText()
    return segments
  }

  /// Splits a prose segment into `.text` and inline `.code` spans.
  /// Never crosses newlines; supports multi-backtick spans and `\`-escaped backticks.
  static func parseInline(_ raw: String) -> [CodeInlineSegment] {
    guard !raw.isEmpty else { return [] }
    let chars = Array(raw)
    let n = chars.count
    var segments: [CodeInlineSegment] = []
    var buffer = ""

    func flushText() {
      guard !buffer.isEmpty else { return }
      segments.append(.text(buffer))
      buffer.removeAll(keepingCapacity: true)
    }

    var i = 0
    while i < n {
      if chars[i] == "\\", i + 1 < n, chars[i + 1] == "`" {
        buffer.append("\\")
        buffer.append("`")
        i += 2
        continue
      }

      if chars[i] == "`" {
        var ticks = 0
        while i + ticks < n, chars[i + ticks] == "`" {
          ticks += 1
        }
        let searchStart = i + ticks
        if let closeStart = findClosingBackticks(in: chars, from: searchStart, ticks: ticks) {
          var content = String(chars[searchStart..<closeStart])
          if content.count >= 2,
             content.first == " ",
             content.last == " ",
             content.contains(where: { $0 != " " }) {
            content.removeFirst()
            content.removeLast()
          }
          if !content.isEmpty {
            flushText()
            segments.append(.code(content))
            i = closeStart + ticks
            continue
          }
        }
        for _ in 0..<ticks { buffer.append("`") }
        i += ticks
        continue
      }

      buffer.append(chars[i])
      i += 1
    }
    flushText()
    return segments
  }

  /// All fenced blocks that have non-whitespace code ready to copy.
  static func copyableFencedBlocks(in raw: String) -> [FencedCodeBlock] {
    parseBlocks(raw).compactMap { segment in
      if case .fenced(let block) = segment, block.isCopyable { return block }
      return nil
    }
  }

  /// All inline code strings in order across non-fenced text segments.
  static func inlineCodes(in raw: String) -> [String] {
    var out: [String] = []
    for segment in parseBlocks(raw) {
      guard case .text(let text) = segment else { continue }
      for part in parseInline(text) {
        if case .code(let code) = part {
          out.append(code)
        }
      }
    }
    return out
  }

  /// Deduplicated inline code strings preserving first-seen order (for context menus).
  static func uniqueInlineCodes(in raw: String) -> [String] {
    var seen = Set<String>()
    var out: [String] = []
    for code in inlineCodes(in: raw) where seen.insert(code).inserted {
      out.append(code)
    }
    return out
  }

  /// True when `raw` contains at least one fenced code block or inline code span.
  static func hasAnyCode(in raw: String) -> Bool {
    guard raw.contains("`") else { return false }
    for segment in parseBlocks(raw) {
      switch segment {
      case .fenced:
        return true
      case .text(let text):
        if parseInline(text).contains(where: { if case .code = $0 { return true }; return false }) {
          return true
        }
      }
    }
    return false
  }

  /// True when `raw` contains at least one fenced code block.
  static func hasFencedBlocks(in raw: String) -> Bool {
    guard raw.contains("```") else { return false }
    return parseBlocks(raw).contains { segment in
      if case .fenced = segment { return true }
      return false
    }
  }

  /// Computes UTF-16 `NSRange`s of every fenced code block in `raw` (in the
  /// original string's coordinates, preserving `\r\n` if present) for editor
  /// syntax highlighting without changing the stored string.
  static func fencedBlockRanges(in raw: String) -> [FencedCodeBlockRange] {
    guard raw.contains("```") else { return [] }
    struct LineSpan {
      let text: String
      let utf16Start: Int
      let utf16Length: Int
      let utf16LineEnd: Int
    }

    var spans: [LineSpan] = []
    let ns = raw as NSString
    let totalLen = ns.length
    var pos = 0
    while pos <= totalLen {
      let lineRange = ns.lineRange(for: NSRange(location: pos, length: 0))
      var contentLen = lineRange.length
      if contentLen > 0, ns.character(at: lineRange.location + contentLen - 1) == 0x0A {
        contentLen -= 1
      }
      if contentLen > 0, ns.character(at: lineRange.location + contentLen - 1) == 0x0D {
        contentLen -= 1
      }
      let text = ns.substring(with: NSRange(location: lineRange.location, length: contentLen))
      spans.append(LineSpan(
        text: text,
        utf16Start: lineRange.location,
        utf16Length: contentLen,
        utf16LineEnd: lineRange.location + lineRange.length
      ))
      let nextPos = lineRange.location + lineRange.length
      if nextPos <= pos || nextPos >= totalLen { break }
      pos = nextPos
    }

    let lines = spans.map(\.text)
    var results: [FencedCodeBlockRange] = []
    var i = 0
    while i < lines.count {
      if let opener = parseOpeningFence(lines[i]),
         let closeIndex = findClosingFence(in: lines, from: i + 1, minTicks: opener.ticks) {
        let openSpan = spans[i]
        let closeSpan = spans[closeIndex]
        let codeStart = openSpan.utf16LineEnd
        let codeEnd = closeSpan.utf16Start
        let codeLen = max(0, codeEnd - codeStart)
        let content = lines[(i + 1)..<closeIndex].joined(separator: "\n")
        results.append(FencedCodeBlockRange(
          fullRange: NSRange(location: openSpan.utf16Start,
                             length: closeSpan.utf16Start + closeSpan.utf16Length - openSpan.utf16Start),
          openingFenceRange: NSRange(location: openSpan.utf16Start, length: openSpan.utf16Length),
          codeRange: NSRange(location: codeStart, length: codeLen),
          closingFenceRange: NSRange(location: closeSpan.utf16Start, length: closeSpan.utf16Length),
          block: FencedCodeBlock(language: opener.language, code: content)
        ))
        i = closeIndex + 1
      } else {
        i += 1
      }
    }
    return results
  }

  /// Truncates a code string to a compact single-line label for context menus.
  static func menuSnippet(_ code: String, maxLength: Int = 36) -> String {
    let singleLine = code
      .replacingOccurrences(of: "\r\n", with: " ")
      .replacingOccurrences(of: "\n", with: " ")
      .trimmingCharacters(in: .whitespaces)
    guard singleLine.count > maxLength else { return singleLine }
    return String(singleLine.prefix(maxLength - 1)) + "…"
  }

  // MARK: - Internals

  private static func normalizeNewlines(_ raw: String) -> String {
    guard raw.unicodeScalars.contains("\r") else { return raw }
    return raw
      .replacingOccurrences(of: "\r\n", with: "\n")
      .replacingOccurrences(of: "\r", with: "\n")
  }

  private static func parseOpeningFence(_ line: String) -> (ticks: Int, language: String?)? {
    let chars = Array(line)
    var idx = 0
    while idx < chars.count, idx < 3, chars[idx] == " " {
      idx += 1
    }
    var ticks = 0
    while idx + ticks < chars.count, chars[idx + ticks] == "`" {
      ticks += 1
    }
    guard ticks >= 3 else { return nil }
    let infoChars = chars[(idx + ticks)...]
    if infoChars.contains("`") { return nil }
    let info = String(infoChars).trimmingCharacters(in: CharacterSet(charactersIn: " \t"))
    guard !info.isEmpty else { return (ticks, nil) }
    let lang = info.split(whereSeparator: { $0 == " " || $0 == "\t" }).first.map(String.init)
    return (ticks, lang)
  }

  private static func isClosingFence(_ line: String, minTicks: Int) -> Bool {
    let chars = Array(line)
    var idx = 0
    while idx < chars.count, idx < 3, chars[idx] == " " {
      idx += 1
    }
    var ticks = 0
    while idx + ticks < chars.count, chars[idx + ticks] == "`" {
      ticks += 1
    }
    guard ticks >= minTicks else { return false }
    var rest = idx + ticks
    while rest < chars.count {
      if chars[rest] != " " && chars[rest] != "\t" { return false }
      rest += 1
    }
    return true
  }

  private static func findClosingFence(in lines: [String], from start: Int, minTicks: Int) -> Int? {
    guard start < lines.count else { return nil }
    for j in start..<lines.count where isClosingFence(lines[j], minTicks: minTicks) {
      return j
    }
    return nil
  }

  private static func findClosingBackticks(in chars: [Character], from start: Int, ticks: Int) -> Int? {
    let n = chars.count
    var j = start
    while j < n {
      let ch = chars[j]
      if ch == "\n" { return nil }
      if ch == "`" {
        var run = 0
        while j + run < n, chars[j + run] == "`" {
          run += 1
        }
        if run == ticks {
          return j
        }
        j += run
        continue
      }
      j += 1
    }
    return nil
  }
}
