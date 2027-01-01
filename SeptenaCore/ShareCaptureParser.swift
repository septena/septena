import Foundation

/// A raw file or image extracted from an `NSExtensionItem` before staging.
struct ShareCaptureRawAttachment: Equatable, Hashable, Sendable {
  let filename: String
  let contentType: String
  let byteCount: Int64
  let isImage: Bool

  init(filename: String, contentType: String, byteCount: Int64, isImage: Bool) {
    self.filename = filename
    self.contentType = contentType
    self.byteCount = byteCount
    self.isImage = isImage
  }
}

/// Normalized inputs extracted from `NSExtensionItem` attachments in order:
/// URL, file URL / image, plain text.
struct ShareCaptureInput: Equatable, Sendable {
  var sharedURL: URL?
  var pageTitle: String?
  var sourceApp: String?
  var attachments: [ShareCaptureRawAttachment]
  var plainText: String?

  init(
    sharedURL: URL? = nil,
    pageTitle: String? = nil,
    sourceApp: String? = nil,
    attachments: [ShareCaptureRawAttachment] = [],
    plainText: String? = nil
  ) {
    self.sharedURL = sharedURL
    self.pageTitle = pageTitle
    self.sourceApp = sourceApp
    self.attachments = attachments
    self.plainText = plainText
  }
}

/// The single-task draft produced from a share payload before the user picks
/// place/When or edits fields in the Share extension.
struct ShareCaptureParsedDraft: Equatable, Sendable {
  var title: String
  var notes: String
  var sourceURL: URL?
  var reference: SharedTaskReference?
  var acceptedAttachments: [ShareCaptureRawAttachment]
  var rejectedOversizeCount: Int
}

/// Pure Foundation parsing, normalization and date/place helpers for the Apple
/// Share extension (`septena/septena#1543`). Compiled by `Septena`, `SeptenaMac`,
/// `SeptenaShare`, and `SeptenaCoreTests`.
enum ShareCaptureParser {
  private static let allowedURLSchemes: Set<String> = ["http", "https", "message"]

  static func parse(_ input: ShareCaptureInput) -> ShareCaptureParsedDraft {
    let accepted = input.attachments.filter { $0.byteCount <= RegistryEntityLimits.maxAttachmentBytes }
    let rejectedOversizeCount = input.attachments.count - accepted.count

    let trimmedSourceApp = nonEmptyTrimmed(input.sourceApp)
    var resolvedURL = sanitizeShareableURL(input.sharedURL)
    var remainingText = nonEmptyTrimmed(input.plainText)

    // Promote a single bare URL shared as plain text into a link reference.
    if resolvedURL == nil, let text = remainingText, let promoted = standaloneWebURL(in: text) {
      resolvedURL = promoted
      remainingText = nil
    }

    var trimmedPageTitle = nonEmptyTrimmed(input.pageTitle)
    if let url = resolvedURL {
      if trimmedPageTitle == url.absoluteString {
        trimmedPageTitle = nil
      }
      if remainingText == url.absoluteString {
        remainingText = nil
      }
      if let pageTitle = trimmedPageTitle, remainingText == pageTitle {
        remainingText = nil
      }
    }

    var title = ""
    var notes = ""
    var reference: SharedTaskReference?

    if let url = resolvedURL {
      var refTitle = trimmedPageTitle
      if let pageTitle = trimmedPageTitle {
        title = pageTitle
        notes = remainingText ?? ""
      } else if let text = remainingText {
        let split = splitTextLines(text)
        title = split.firstLine
        notes = split.rest
        if split.rest.isEmpty {
          refTitle = split.firstLine
        }
      } else {
        title = displayHost(for: url)
        notes = ""
      }
      reference = SharedTaskReference(
        url: url.absoluteString,
        title: refTitle.map { EntityTextLimit.title($0) },
        sourceApp: trimmedSourceApp
      )
    } else if !accepted.isEmpty || !input.attachments.isEmpty {
      if let pageTitle = trimmedPageTitle {
        title = pageTitle
        notes = remainingText ?? ""
      } else if let text = remainingText {
        let split = splitTextLines(text)
        title = split.firstLine
        notes = split.rest
      } else if let first = accepted.first ?? input.attachments.first {
        title = defaultTitle(forFilename: first.filename, isImage: first.isImage)
        notes = ""
      }
    } else {
      if let pageTitle = trimmedPageTitle, let text = remainingText, pageTitle != text {
        title = pageTitle
        notes = text
      } else if let text = remainingText {
        let split = splitTextLines(text)
        title = split.firstLine
        notes = split.rest
      } else if let pageTitle = trimmedPageTitle {
        title = pageTitle
        notes = ""
      }
    }

    return ShareCaptureParsedDraft(
      title: EntityTextLimit.title(title),
      notes: EntityTextLimit.notes(notes),
      sourceURL: resolvedURL,
      reference: reference,
      acceptedAttachments: accepted,
      rejectedOversizeCount: rejectedOversizeCount
    )
  }

  /// Accepts `http`, `https`, and `message` URLs (never `file://` or unknown schemes).
  static func sanitizeShareableURL(_ url: URL?) -> URL? {
    guard let url, !url.isFileURL,
          let scheme = url.scheme?.lowercased(),
          allowedURLSchemes.contains(scheme) else { return nil }
    if scheme == "http" || scheme == "https" {
      guard let host = url.host, !host.isEmpty else { return nil }
    }
    return url
  }

  /// Returns a URL when the entire trimmed text is a single shareable URL.
  static func standaloneWebURL(in text: String) -> URL? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !trimmed.contains(where: \.isWhitespace),
          let url = URL(string: trimmed) else { return nil }
    return sanitizeShareableURL(url)
  }

  /// Clean host for task titles and reference subtitles (`www.` stripped).
  static func displayHost(for url: URL) -> String {
    guard let host = url.host, !host.isEmpty else { return url.absoluteString }
    if host.lowercased().hasPrefix("www."), host.count > 4 {
      return String(host.dropFirst(4))
    }
    return host
  }

  /// Default editable task title derived from a shared file or image name.
  static func defaultTitle(forFilename filename: String, isImage: Bool) -> String {
    let safe = SharedTaskCaptureQueue.sanitizedFilename(filename, fallback: "")
    let stem = URL(fileURLWithPath: safe).deletingPathExtension()
      .lastPathComponent
      .trimmingCharacters(in: .whitespacesAndNewlines)
    if !stem.isEmpty { return stem }
    if !safe.isEmpty { return safe }
    return isImage ? RegistryL10n.t("Image") : RegistryL10n.t("File")
  }

  // MARK: - Day formatting & capture mutation helpers

  static func formatDay(_ date: Date, calendar: Calendar = .current) -> String {
    let c = calendar.dateComponents([.year, .month, .day], from: date)
    guard let year = c.year, let month = c.month, let day = c.day else { return "" }
    return String(format: "%04d-%02d-%02d", year, month, day)
  }

  static func parseDay(_ iso: String, calendar: Calendar = .current) -> Date? {
    let parts = iso.split(separator: "-")
    guard parts.count == 3,
          let year = Int(parts[0]),
          let month = Int(parts[1]),
          let day = Int(parts[2]) else { return nil }
    var components = DateComponents()
    components.year = year
    components.month = month
    components.day = day
    return calendar.date(from: components).map { calendar.startOfDay(for: $0) }
  }

  static func tomorrowDay(from anchor: Date = Date(), calendar: Calendar = .current) -> String {
    let start = calendar.startOfDay(for: anchor)
    let tomorrow = calendar.date(byAdding: .day, value: 1, to: start) ?? start
    return formatDay(tomorrow, calendar: calendar)
  }

  /// Applies a When date choice to a `SharedTaskCapture`, matching `WhenDraft`:
  /// nil clears When, today pins `today = true`, any other day stores `YYYY-MM-DD`.
  static func applyWhenDate(
    _ date: Date?,
    to capture: inout SharedTaskCapture,
    anchor: Date = Date(),
    calendar: Calendar = .current
  ) {
    guard let date else {
      capture.today = false
      capture.scheduled = nil
      return
    }
    let day = calendar.startOfDay(for: date)
    let anchorDay = calendar.startOfDay(for: anchor)
    if calendar.isDate(day, inSameDayAs: anchorDay) {
      capture.today = true
      capture.scheduled = nil
    } else {
      capture.today = false
      capture.scheduled = formatDay(day, calendar: calendar)
    }
  }

  /// Applies a Place choice to a `SharedTaskCapture` (nil, nil = Inbox).
  static func applyPlace(
    areaID: String?,
    projectID: String?,
    to capture: inout SharedTaskCapture
  ) {
    capture.areaID = areaID
    capture.projectID = projectID
  }

  // MARK: - Private

  private static func nonEmptyTrimmed(_ text: String?) -> String? {
    guard let trimmed = text?.trimmingCharacters(in: .whitespacesAndNewlines),
          !trimmed.isEmpty else { return nil }
    return trimmed
  }

  private static func splitTextLines(_ text: String) -> (firstLine: String, rest: String) {
    let lines = text.components(separatedBy: .newlines)
    guard let firstIdx = lines.firstIndex(where: {
      !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }) else {
      return ("", "")
    }
    let firstLine = lines[firstIdx].trimmingCharacters(in: .whitespacesAndNewlines)
    let trailing = lines.dropFirst(firstIdx + 1)
      .joined(separator: "\n")
      .trimmingCharacters(in: .newlines)
    return (firstLine, trailing)
  }
}
