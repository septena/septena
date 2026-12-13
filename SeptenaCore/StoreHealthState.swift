import Foundation
import Observation

/// The observable face of `StoreHealth`, so the UI can say that a write was
/// lost instead of leaving the user to guess.
///
/// `StoreHealth` is an enum of statics — accounting, readable from anywhere,
/// observable by nothing. That was the whole problem: a failed save rolled the
/// context back, incremented a counter no view read, and wrote one line to
/// Console. The user saw a task they had typed simply not be there, with no way
/// to tell a lost write from their own mistake ("saving inbox items is flaky").
///
/// This class mirrors the same facts into `@Observable` state. It owns no
/// policy: `StoreHealth` still decides what a failure is and still does the
/// rollback. Nothing here can affect whether a write lands.
@MainActor
@Observable
public final class StoreHealthState {
  public static let shared = StoreHealthState()

  /// One lost write, as the UI needs to describe it.
  public struct Failure: Identifiable, Equatable, Sendable {
    public let id = UUID()
    /// `StoreHealth.detail(error)` plus the op name — the engineering summary.
    /// Shown only on the diagnostics surface, never in the alert: it names
    /// entities and attributes, which is noise to the person who just lost a
    /// task.
    public let summary: String
    public let at: Date
    /// The words the alert shows: `changeNotSaved`, or the ceiling the
    /// backend named (ADR 0092).
    var prompt: Prompt = .changeNotSaved
  }

  /// Which registry prompt a failure shows. A write past a ceiling (ADR
  /// 0092) is no fault: its alert says which limit, not that a change was
  /// lost.
  enum Prompt: Equatable, Sendable {
    case changeNotSaved
    /// `taskLimit`, with the most tasks the account holds.
    case taskLimit(Int)
    case ceilingReached

    /// The prompt for a backend refusal reason, or `changeNotSaved` when the
    /// reason is no ceiling. `limit` is the number the refused op carried.
    static func forRefusal(reason: String?, limit: Int?) -> Prompt {
      switch reason {
      case "task_limit_exceeded":
        return limit.map { .taskLimit($0) } ?? .ceilingReached
      case "project_limit_exceeded", "area_limit_exceeded", "account_tag_limit_exceeded",
           "turn_limit_exceeded", "attachment_limit_exceeded", "checklist_limit_exceeded",
           "ref_limit_exceeded", "tag_limit_exceeded":
        return .ceilingReached
      default:
        return .changeNotSaved
      }
    }

    var copy: RegistryPromptCopy? {
      switch self {
      case .changeNotSaved: return RegistryPrompts.fixed[.changeNotSaved]
      // The number in the person's own locale ("10,000", "10.000").
      case .taskLimit(let limit): return RegistryPrompts.taskLimit(limit: limit.formatted())
      case .ceilingReached: return RegistryPrompts.fixed[.ceilingReached]
      }
    }
  }

  /// Monotonic count for this process, mirroring `StoreHealth.saveFailures`.
  public private(set) var saveFailures = 0

  /// The most recent failure, for the diagnostics surface.
  public private(set) var lastFailure: Failure?

  /// The failure the UI has not yet told the user about. A surface presents it
  /// and calls `acknowledge()`; until then it stays set, so a failure that
  /// happens while no task surface is on screen is still reported when one
  /// appears rather than being silently dropped.
  public private(set) var unreportedFailure: Failure?

  /// Posted on every rolled-back save, for surfaces that cannot observe
  /// `@Observable` state: Septena's Mac shell is pure AppKit
  /// (`SeptenaKitWindow`), with no SwiftUI view to hang an alert on. SwiftUI
  /// surfaces use `.storeHealthAlert()` and ignore this.
  public static let failureNotification = Notification.Name("SeptenaStoreHealthSaveFailed")

  private init() {}

  /// Called from `StoreHealth.noteSaveFailure`. Not for anyone else — a caller
  /// that reported its own failure here would make the count disagree with the
  /// number of writes actually rolled back.
  func noteSaveFailure(_ summary: String) {
    let failure = Failure(summary: summary, at: Date())
    saveFailures += 1
    lastFailure = failure
    unreportedFailure = failure
    NotificationCenter.default.post(name: Self.failureNotification, object: nil)
  }

  /// The user has been told. Clears the pending report, leaving the running
  /// count and `lastFailure` for the diagnostics surface.
  public func acknowledge() {
    unreportedFailure = nil
  }

  /// What to say to the person whose work just went missing. Deliberately not
  /// the error text: it names SwiftData entities and attributes, which tells
  /// them nothing and reads as a crash. This says what happened to their data
  /// and what to do, which is all they can act on. The words are the registry
  /// prompt `changeNotSaved` (`registry/surfaces.json`), which Android shows
  /// for the same event. A write past a ceiling shows `taskLimit` or
  /// `ceilingReached` instead (ADR 0092). `lastFailure` keeps the words
  /// while the alert closes.
  public static var alertTitle: String { copy?.title ?? "" }
  public static var alertMessage: String { copy?.message ?? "" }
  private static var copy: RegistryPromptCopy? {
    (shared.unreportedFailure ?? shared.lastFailure)?.prompt.copy ?? Prompt.changeNotSaved.copy
  }

  /// Writes the backend refused this process (#617): the sync engine took the
  /// op out of its outbox, and the next pull puts the backend's row back, so
  /// the edit is gone. Kept apart from `saveFailures`, which counts local
  /// rollbacks only.
  public private(set) var refusedWrites = 0

  /// Called from `TaskSyncEngine` when the backend refuses a write. The same
  /// alert as a rolled-back save: for the user the result is the same. A
  /// refusal past a ceiling names the ceiling instead (`prompt`).
  func noteRefusedWrite(_ summary: String, prompt: Prompt = .changeNotSaved) {
    let failure = Failure(summary: summary, at: Date(), prompt: prompt)
    refusedWrites += 1
    lastFailure = failure
    unreportedFailure = failure
    NotificationCenter.default.post(name: Self.failureNotification, object: nil)
  }
}
