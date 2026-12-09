// The beta card on Today (ADR 0064, ADR 0079 and its amendment 1,
// docs/BETA_ONBOARDING_SPEC.md §7.7). Only an account the backend knows as a
// beta member sees it. The checklist is never a project in the person's list:
// the app asks with `checklist=page`, so the server seeds no project, and the
// card shows the items inside itself (its toggle shows and hides them). Not
// now closes the card; Settings ▸ Beta brings it back. The card's words come
// from `GET /v1/beta`, the items' words from `registry/beta.json`
// (`RegistryBeta`), never from the app's string catalog: the beta is English.
// `member: false` shows nothing. A failed read keeps the last answer, as on
// web. Writes are optimistic: a failed tick says so on the card and reads
// the state again.

import Foundation
import Observation
#if canImport(UIKit)
import UIKit
#endif

/// Wire shapes of `/v1/beta` (backend/src/api/beta.ts). Decoding ignores keys
/// it does not know, so the server can add fields; a member answer without
/// the card copy decodes as no card.
enum BetaWire {
  struct Copy: Decodable, Sendable, Equatable {
    let cardTitle: String
    let cardBody: String
    let cardOpen: String
    let cardDismiss: String
  }

  /// One checklist item's state: when the account first used that part of
  /// the app (ms since 1970, measured by the server), and the hand tick.
  struct ItemState: Decodable, Sendable, Equatable {
    let id: String
    let did: Double?
    var ticked: Bool
  }

  /// `{ member: false }`, or `{ member: true, projectId, cardDismissedAt, copy, items }`.
  struct State: Decodable, Sendable, Equatable {
    let member: Bool
    /// An older seeded beta project. Nil when the server has none.
    let projectId: String?
    /// ms since 1970 when the member closed the card. Nil: the card shows.
    let cardDismissedAt: Double?
    let copy: Copy?
    /// The checklist, in registry order (`checklist=page`).
    let items: [ItemState]?
  }

  /// The body of `POST /v1/beta/progress`: close or bring back the card, or
  /// tick one item by hand.
  enum Progress: Encodable, Sendable {
    case dismissCard(Bool)
    case tick(item: String, ticked: Bool)

    private enum Key: String, CodingKey { case dismissCard, item, ticked }

    func encode(to encoder: Encoder) throws {
      var c = encoder.container(keyedBy: Key.self)
      switch self {
      case .dismissCard(let dismissed):
        try c.encode(dismissed, forKey: .dismissCard)
      case .tick(let item, let ticked):
        try c.encode(item, forKey: .item)
        try c.encode(ticked, forKey: .ticked)
      }
    }
  }
}

/// A member's card, as the app shows it.
struct BetaCard: Equatable {
  var copy: BetaWire.Copy
  var dismissedAt: Double?
  var items: [BetaWire.ItemState]
}

/// One checklist row: the registry item and its state.
struct BetaChecklistRow: Equatable {
  let item: RegistryBetaItem
  /// The server measured that the account used this part of the app.
  let used: Bool
  /// Ticked by hand, or used: the row reads done.
  let done: Bool
}

/// The app side of the beta card. One instance; both Today lists and
/// Settings ▸ Beta read it.
@MainActor
@Observable
final class BetaCenter {
  static let shared = BetaCenter()

  /// Nil: not a member, signed out, or no read has answered yet.
  private(set) var card: BetaCard?

  /// The checklist shows inside the card. Not stored: a new launch starts closed.
  private(set) var checklistOpen = false

  /// True after a tick the server refused or did not answer, until the next tick.
  private(set) var tickFailed = false

  /// True after Show on Today failed, until the next try.
  private(set) var restoreFailed = false

  /// The account holds a beta grant (`GET /v1/beta` member): the feedback
  /// button, the Beta settings page and Help ▸ Send Beta Feedback.
  var isMember: Bool { card != nil }

  /// True when Today shows the card.
  var showsCard: Bool { card.map { $0.dismissedAt == nil } ?? false }

  /// The checklist rows in server order. An item the registry does not know
  /// (a newer server) is left out.
  var checklist: [BetaChecklistRow] {
    (card?.items ?? []).compactMap { state in
      guard let item = RegistryBeta.byId[state.id] else { return nil }
      return BetaChecklistRow(item: item, used: state.did != nil,
                              done: state.ticked || state.did != nil)
    }
  }

  /// Reads the card state. Called on foreground and in the first run. A
  /// failed read keeps the last answer.
  func refresh() async {
    guard TaskBackendClient.hasSession else { apply(nil); return }
    do {
      let state = try await TaskBackendClient.shared.betaState(platform: Self.platform)
      guard state.member, let copy = state.copy else { apply(nil); return }
      apply(BetaCard(copy: copy, dismissedAt: state.cardDismissedAt, items: state.items ?? []))
    } catch {
      // Keep what is on screen (spec §7.7, no dead ends).
    }
  }

  /// Shows or hides the checklist inside the card.
  func toggleChecklist() {
    checklistOpen.toggle()
    notify()
  }

  /// Closes the Today card (Not now). Settings ▸ Beta brings it back.
  /// Optimistic: a refused write reads the server's state again.
  func dismissCard() {
    guard var next = card, next.dismissedAt == nil else { return }
    next.dismissedAt = (Date().timeIntervalSince1970 * 1000).rounded()
    checklistOpen = false
    apply(next)
    Task { @MainActor in
      do {
        try await TaskBackendClient.shared.betaProgress(.dismissCard(true))
      } catch {
        await refresh()
      }
    }
  }

  /// Brings a closed card back to Today (Settings ▸ Beta, `page.restore`).
  /// A failure puts the card away again and shows `page.restoreFailed`.
  func restoreCard() {
    guard var next = card, let before = next.dismissedAt else { return }
    next.dismissedAt = nil
    restoreFailed = false
    apply(next)
    Task { @MainActor in
      do {
        try await TaskBackendClient.shared.betaProgress(.dismissCard(false))
      } catch {
        if var back = self.card, back.dismissedAt == nil {
          back.dismissedAt = before
          self.apply(back)
        }
        self.restoreFailed = true
      }
    }
  }

  /// Ticks or unticks one item by hand. Optimistic: a refused or unanswered
  /// write shows `page.tickFailed` on the card and reads the state again.
  func setTick(item: String, ticked: Bool) {
    guard var next = card, let index = next.items.firstIndex(where: { $0.id == item }) else { return }
    next.items[index].ticked = ticked
    tickFailed = false
    apply(next, force: true)
    Task { @MainActor in
      do {
        try await TaskBackendClient.shared.betaProgress(.tick(item: item, ticked: ticked))
      } catch {
        self.tickFailed = true
        await self.refresh()
        self.notify()
      }
    }
  }

  /// Stores the new state. Both task lists rebuild Today's notices on
  /// `.septenaTasksChanged`, so a change to the card posts it.
  private func apply(_ next: BetaCard?, force: Bool = false) {
    guard force || next != card else { return }
    card = next
    if next == nil { checklistOpen = false }
    notify()
  }

  private func notify() {
    NotificationCenter.default.post(name: .septenaTasksChanged, object: nil)
  }

  // MARK: - Item titles

  // `[words](/path)`: a Markdown link in a registry title.
  // Built per call: titles are read rarely, and a stored regex is not Sendable.
  nonisolated private static var linkPattern: NSRegularExpression {
    try! NSRegularExpression(pattern: #"\[([^\]]+)\]\(([^)]+)\)"#)
  }

  /// A registry title without its Markdown links: `[Do](/workflows/do) one task` → "Do one task".
  nonisolated static func plainTitle(_ title: String) -> String {
    let range = NSRange(title.startIndex..., in: title)
    return linkPattern.stringByReplacingMatches(in: title, range: range, withTemplate: "$1")
  }

  /// The septena.app page of the title's first link.
  nonisolated static func link(in title: String) -> URL? {
    let range = NSRange(title.startIndex..., in: title)
    guard let match = linkPattern.firstMatch(in: title, range: range),
          let pathRange = Range(match.range(at: 2), in: title) else { return nil }
    let path = String(title[pathRange])
    return URL(string: path.hasPrefix("/") ? "https://septena.app" + path : path)
  }

  /// The `platform` query value.
  private static var platform: String {
    #if os(macOS)
    return "macos"
    #else
    return UIDevice.current.userInterfaceIdiom == .pad ? "ipados" : "ios"
    #endif
  }
}
