import Foundation

// Shared spoken vocabulary for task rows — SwiftUI markers and the AppKit
// kit both read from here so VoiceOver never learns two dialects for the
// same cue. English SOURCE strings match existing Localizable.xcstrings
// keys (AgentCueMarker / ArrivedTodayMarker / "Has notes") — do not invent
// parallel wording.

enum TaskA11y {

  // MARK: Cue labels (exact catalog keys)

  static var agentCue: String { RegistryTaskChrome.a11yAgentCue }

  static var arrivedToday: String { RegistryTaskChrome.a11yArrivedToday }

  static var hasNotes: String { RegistryTaskChrome.a11yHasNotes }

  static var recurring: String { RegistryTaskChrome.a11yRepeats }

  // MARK: Checkbox

  /// Primary label for the row checkbox. Keeps the control short; state and
  /// cue fragments ride on `checkboxValue` / `checkboxHelp`.
  static func checkboxLabel(isHeading: Bool = false) -> String {
    isHeading ? RegistryTaskChrome.a11ySection : RegistryTaskChrome.a11yTask
  }

  static func checkboxValue(isDone: Bool) -> String {
    isDone ? RegistryTaskChrome.a11yCompleted : RegistryTaskChrome.a11yIncomplete
  }

  /// Extra VoiceOver help for open-box cues (proposal / Today / agent / unread).
  static func checkboxHelp(isDone: Bool,
                           isDashed: Bool,
                           isToday: Bool,
                           tenureFill: Double?,
                           cornerDot: Bool) -> String? {
    guard !isDone else { return nil }
    var parts: [String] = []
    if isDashed {
      parts.append(RegistryTaskChrome.a11yProposalUnconfirmed)
    }
    if isToday {
      parts.append(RegistryTaskChrome.a11yOnToday)
    } else if let tenureFill, tenureFill > 0 {
      parts.append(RegistryTaskChrome.a11yCarriedOnToday)
    }
    if cornerDot {
      parts.append(RegistryTaskChrome.a11yUnreadConversation)
    }
    guard !parts.isEmpty else { return nil }
    return parts.joined(separator: ", ")
  }

  // MARK: Row

  /// Combined row announce: title, optional notes, heading vs task.
  /// `addedBy` is the row's provenance phrase ("Added by Claude") for a task
  /// an agent added; the row glyph is silent, so the row label speaks it.
  static func rowLabel(title: String, hasNotes: Bool, isHeading: Bool, addedBy: String? = nil) -> String {
    let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let base = trimmed.isEmpty
      ? (isHeading ? RegistryTaskChrome.a11yUntitledSection : RegistryTaskChrome.a11yUntitledTask)
      : trimmed
    if isHeading { return base }
    var parts = [base]
    if hasNotes { parts.append(Self.hasNotes) }
    if let addedBy { parts.append(addedBy) }
    return parts.joined(separator: ", ")
  }

  // MARK: Sidebar / headers

  static func expand(_ title: String) -> String {
    RegistryTaskChrome.a11yExpandFormat(title: title)
  }

  static func collapse(_ title: String) -> String {
    RegistryTaskChrome.a11yCollapseFormat(title: title)
  }

  static func navigationTitle(_ title: String) -> String {
    String(localized: "\(title), navigation menu",
           comment: "A11y: project/area/smart-list page title that opens the nav menu")
  }
}
