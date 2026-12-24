import Foundation
import Observation

/// The open level offers of the signed-in account (ADR 0098,
/// docs/REVIEW_SPEC.md §2.3), as the last pull sent them. In memory only: an
/// answer needs the server, and the next pull brings them back. The level
/// changes only when the person answers in Review.
@MainActor @Observable
final class LevelOffers {
  static let shared = LevelOffers()

  /// The offers this build can show.
  private(set) var offers: [LevelOffer] = []
  /// The offer whose answer is on its way; one at a time.
  private(set) var answering: String?
  @ObservationIgnored private var answered: Set<String> = []

  enum Outcome { case saved, ended, failed }

  /// The offers a pull page carried. A pull that started before an answer can
  /// still carry the answered offer.
  func replaceAll(with fresh: [LevelOffer]) {
    set(fresh.filter { !answered.contains($0.id) && $0.copy != nil })
  }

  /// Account switch, sign-out or deletion: nothing carries over.
  func clear() {
    answered.removeAll()
    set([])
  }

  /// Allow or Not now. The server decides; the row leaves when it answered.
  /// Nil when another answer is still on its way.
  func answer(_ offer: LevelOffer, allow: Bool) async -> Outcome? {
    guard answering == nil else { return nil }
    answering = offer.id
    defer { answering = nil }
    do {
      let saved = try await TaskBackendClient.shared.answerLevelOffer(offer, allow: allow)
      answered.insert(offer.id)
      set(offers.filter { $0.id != offer.id })
      Task { await TaskSyncEngine.shared.syncNow() }
      return saved ? .saved : .ended
    } catch {
      return .failed
    }
  }

  /// The line to show after an answer, or nil when the row says enough.
  static func note(for outcome: Outcome?, allow: Bool) -> String? {
    switch outcome {
    case .ended where allow: return RegistryAgentAccess.Offer.ended
    case .failed: return RegistryPrompts.text[.changeNotSaved]?.title
    default: return nil
    }
  }

  private func set(_ next: [LevelOffer]) {
    guard next != offers else { return }
    offers = next
    #if os(macOS)
    // The AppKit list and sidebar do not observe; they reload on this.
    NotificationCenter.default.post(name: .septenaTasksChanged, object: nil)
    #endif
  }
}

extension LevelOffer {
  struct Copy: Equatable {
    let record: String
    let next: String
    let now: String
  }

  /// The row's lines, or nil for a level or a direction this build does not know.
  var copy: Copy? {
    guard let fromLevel = RegistryAgentAccess.levels.first(where: { $0.id == from }),
          let toLevel = RegistryAgentAccess.levels.first(where: { $0.id == to }) else { return nil }
    typealias Text = RegistryAgentAccess.Offer
    let now = Text.now(level: fromLevel.title)
    switch direction {
    case "up":
      return Copy(record: Text.up(agent: agent, count: count, days: String(days)),
                  next: Text.upNext(level: toLevel.title, detail: toLevel.detail), now: now)
    case "down":
      return Copy(record: Text.down(count: count, agent: agent, days: String(days)),
                  next: Text.downNext(level: toLevel.title, detail: toLevel.detail), now: now)
    default:
      return nil
    }
  }

  /// Room for the whole meaning of the level, which is what the person allows.
  static let contextMaxLines = 4
}
