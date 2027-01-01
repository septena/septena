import Foundation

// The Apple Watch wire (docs/WATCH.md). Compiled into the iOS app (`Septena` target) and
// SeptenaWatch. Foundation only: the watch compiles no task model.
//
// Two channels carry it:
// - The backend: `GET /v1/tasks?view=` answers a `WatchTaskList` (the server
//   computes the view with the same rules as the MCP tools and the phone).
// - WatchConnectivity: the phone hands the watch its own backend session
//   (`WatchLink.Kind.session`) and pushes the current Today list as
//   application context, so the wrist draws real rows before any network.

/// One row as the watch draws it. Booleans arrive as `true` or absent.
struct WatchTask: Codable, Identifiable, Equatable, Hashable, Sendable {
  let id: String
  var title: String
  var notes: String?
  var scheduled: String?
  var deadline: String?
  var startTime: String?
  /// Display names, not ids.
  var area: String?
  var project: String?
  var inbox: Bool?
  var repeats: Bool?
  var starred: Bool?
  /// On Today (a pin, or a date that has arrived): the sun in the box on any
  /// list but Today (`taskRow.box.today`).
  var onToday: Bool?
  /// An agent proposal in the Inbox band: the dashed box (`taskRow.box.proposal`).
  var proposal: Bool?
  var daysOnToday: Int?
  var checklistCount: Int?
  var checklistDoneCount: Int?
  var reviewNote: String?
  var reviewAt: String?
  var turnSeq: Int?
  var question: String?
  var options: [String]?
  var questions: [Question]?
  var failedRun: FailedRun?

  struct FailedRun: Codable, Hashable, Sendable {
    let id: String
    var reason: String?
    var httpStatus: Int?
    var startedAt: String
    var endedAt: String?
    var agentName: String?

    var reasonText: String? {
      switch reason {
      case "webhook_failed":
        if let status = httpStatus, status > 0 {
          return RegistryAgentAccess.Runs.webhookFailedStatus(status: String(status))
        }
        return RegistryAgentAccess.Runs.webhookFailed
      case "webhook_disabled":
        return RegistryAgentAccess.Runs.webhookDisabled
      case "claim_timeout":
        return RegistryAgentAccess.Runs.claimTimeout
      default:
        return nil
      }
    }
  }

  struct Question: Codable, Hashable, Sendable {
    let question: String
    let multiSelect: Bool?
    let options: [Choice]
    struct Choice: Codable, Hashable, Sendable {
      let label: String
      var description: String?
      var recommended: Bool?
    }
  }

  struct Answer: Codable, Hashable, Sendable {
    var chosen: [String] = []
    var otherText: String?
    var ready: Bool { !chosen.isEmpty || !(otherText ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  }

  var prompts: [Question] {
    if let questions, !questions.isEmpty { return questions }
    guard turnSeq != nil, let options else { return [] }
    return [Question(question: question ?? title, multiSelect: false, options: options.map { .init(label: $0) })]
  }

  var isInbox: Bool { inbox == true }
  var isRepeating: Bool { repeats == true }
  var isStarred: Bool { starred == true }
  var isOnToday: Bool { onToday == true }
  var isProposal: Bool { proposal == true }
  /// Where the row lives, for the meta line: project beats area.
  var container: String? { project ?? area }

  /// `docs/TASK_DATES_SPEC.md` R3: the same split as
  /// `SeptenaTask.deadlineState`. Both states render red (R4, decision Q4).
  enum DueState: Equatable { case none, dueToday, overdue }
  func due(today: String) -> DueState {
    guard let deadline else { return .none }
    if deadline < today { return .overdue }
    if deadline == today { return .dueToday }
    return .none
  }
}

/// A view's rows. Same shape from the server and from the phone's snapshot.
struct WatchTaskList: Codable, Equatable, Sendable {
  enum View: String, Codable, Sendable { case today, inbox, upcoming, repeating, anytime, completed, starred, review }

  var view: View
  /// The day the list was computed for (YYYY-MM-DD, the user's zone).
  var today: String
  var total: Int
  var truncated: Bool?
  var tasks: [WatchTask]
  /// Not sent by the server; stamped by whoever stored the list.
  var fetchedAt: Date?
  /// Tasks completed on `today` (the server's Today view only; the phone's
  /// snapshot leaves it out). Feeds the progress-ring complication.
  var doneToday: Int?
  /// The user's fruit accent (`accent` on every `GET /v1/tasks` answer; the
  /// phone's snapshot leaves it out). The complications draw with it.
  var accent: WatchAccent? = nil

  static let rowCap = 150
  static let notesPrefix = 280

  static var sample: WatchTaskList {
    WatchTaskList(
      view: .today, today: "2026-11-22", total: 6, truncated: nil,
      tasks: [
        WatchTask(id: "s1", title: "Call the bank about the card", inbox: true),
        WatchTask(id: "s2", title: "Pay PT €250", deadline: "2026-11-20", area: "Home", daysOnToday: 3),
        WatchTask(id: "s3", title: "Envisioning profile photo", scheduled: "2026-11-22", area: "Envisioning"),
        WatchTask(id: "s4", title: "Water the plants", area: "Home", repeats: true),
        WatchTask(id: "s5", title: "Review the Septena watch build on device, end to end, before Monday",
                  notes: "Today, Upcoming, capture by voice, complications.",
                  deadline: "2026-11-22", project: "Septena", checklistCount: 4, checklistDoneCount: 1),
        WatchTask(id: "s6", title: "Return AirTags", startTime: "17:30", area: "Home"),
      ],
      fetchedAt: .now, doneToday: 3)
  }
}

/// One Area or Project row for the Watch's Lists screen (`GET /v1/tasks/lists`).
/// The accent the server sends: a `RegistryTokens.fruitAccents` id. The
/// clients resolve its colors from the registry, so the hexes are not decoded.
struct WatchAccent: Codable, Equatable, Sendable {
  var id: String
}

struct WatchArea: Codable, Identifiable, Equatable, Hashable, Sendable {
  let id: String
  var title: String
  var emoji: String?
  var count: Int
}

struct WatchProject: Codable, Identifiable, Equatable, Hashable, Sendable {
  let id: String
  var title: String
  var area: String?
  var count: Int
}

struct WatchListCounts: Codable, Equatable, Sendable {
  var today: Int
  var review: Int
  var upcoming: Int
  var repeating: Int
  var anytime: Int
  var starred: Int
}

struct WatchStructure: Codable, Equatable, Sendable {
  var counts: WatchListCounts?
  var areas: [WatchArea]
  var projects: [WatchProject]
}

/// The backend session the phone mints for its watch
/// (`POST /v1/auth/device`). Only the refresh token matters on the wrist: the
/// watch refreshes it at once and owns the rotation from then on.
struct WatchSessionHandoff: Codable, Equatable, Sendable {
  var refreshToken: String
  var userId: String
}

/// WatchConnectivity message keys, shared so the two ends can't drift.
enum WatchLink {
  static let kindKey = "septena.kind"
  static let payloadKey = "septena.payload"

  enum Kind: String {
    /// watch → phone: "I have no session, please mint one".
    case requestSession
    /// phone → watch: a `WatchSessionHandoff` in `payloadKey`.
    case session
    /// phone → watch: the phone signed out or switched accounts.
    case signedOut
    /// watch → phone: something changed on the wrist; refresh the snapshot.
    case changed
  }

  /// Application-context keys (phone → watch, latest wins).
  static let contextTodayKey = "septena.today"      // WatchTaskList JSON
  static let contextUserKey = "septena.userId"      // String, "" when signed out
  static let contextAccentHexKey = "septena.accentHex"       // "#RRGGBB" dark-mode accent
  static let contextAccentInkHexKey = "septena.accentInkHex" // "#RRGGBB" contrasting ink on accent
  /// The phone's values for the settings the watch draws with: a binary
  /// property list of `[storageKey: value]` over
  /// `RegistrySettings.watchStorageKeys` (keys whose `platforms` list
  /// `watchos`). A key the phone never set is absent: the watch uses the
  /// registry default.
  static let contextSettingsKey = "septena.settings"

  /// Encodes the watch settings this device holds (phone side).
  static func settingsPayload(_ defaults: UserDefaults = .standard) -> Data? {
    var values: [String: Any] = [:]
    for key in RegistrySettings.watchStorageKeys {
      if let value = defaults.object(forKey: key) { values[key] = value }
    }
    return try? PropertyListSerialization.data(fromPropertyList: values, format: .binary, options: 0)
  }

  /// True when two payloads hold the same values (a property list does not
  /// promise one byte order for a dictionary).
  static func sameSettings(_ a: Data?, _ b: Data?) -> Bool {
    let da = a.flatMap(settings(from:)).map { NSDictionary(dictionary: $0) }
    let db = b.flatMap(settings(from:)).map { NSDictionary(dictionary: $0) }
    return da == db
  }

  /// Decodes `settingsPayload` (watch side).
  static func settings(from payload: Data) -> [String: Any]? {
    try? PropertyListSerialization.propertyList(from: payload, format: nil) as? [String: Any]
  }
  /// The newest `WatchSessionHandoff` JSON. Application context is the one
  /// channel that is always delivered on activation, so the handoff rides it
  /// too (a queued `transferUserInfo` can take minutes). The watch adopts a
  /// given token once (`WatchLink.fingerprint`); after it rotates, the stale
  /// copy in the context is ignored.
  static let contextSessionKey = "septena.session"

  /// A short, non-secret id for a handoff, so the watch remembers which
  /// tokens it already adopted without storing them.
  static func fingerprint(_ handoff: WatchSessionHandoff) -> String {
    var hash: UInt64 = 1469598103934665603
    for byte in handoff.refreshToken.utf8 { hash = (hash ^ UInt64(byte)) &* 1099511628211 }
    return String(hash, radix: 36)
  }

  static func message(_ kind: Kind, payload: Data? = nil) -> [String: Any] {
    var m: [String: Any] = [kindKey: kind.rawValue]
    if let payload { m[payloadKey] = payload }
    return m
  }

  static func kind(of message: [String: Any]) -> Kind? {
    (message[kindKey] as? String).flatMap(Kind.init(rawValue:))
  }
}

extension JSONEncoder {
  static let watchWire: JSONEncoder = {
    let e = JSONEncoder()
    e.dateEncodingStrategy = .iso8601
    return e
  }()
}

extension JSONDecoder {
  static let watchWire: JSONDecoder = {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .iso8601
    return d
  }()
}

struct ReviewDecisionReceipt: Decodable, Sendable, Hashable {
  let producer: String
  let verifier: String
  let check: String
  let evidence: String
  let rollback: String
  let verifiedAt: String
}

struct ReviewDecisionRecord: Decodable, Sendable {
  let rev: Int
  let id: String
  let title: String
  let at: String
  let request: String
  let kind: String
  let outcome: String
  let receipt: ReviewDecisionReceipt?
  let reopenable: Bool?
  let reopenUntil: String?
  let reopened: Bool?
}
