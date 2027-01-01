import Foundation

// Task Conversations — the persisted conversation state for a task.
//
// Phase 0 (docs/TASK_CONVERSATIONS_PHASE0.md): the whole struct serializes to
// `TaskEntity.conversationJSON` — one additive CloudKit STRING column — so we add
// no new record types. PLAINTEXT on purpose (not ENCRYPTED_STRING like the legacy
// `notes`): the async-Claude provider reads/writes it via the gateway's CloudKit
// Web Services, which can't see encrypted fields (same reason `notesText` exists).
//
// Mutators are the only writers (see TasksBackend). The shape was frozen
// empirically across four dry-runs (code bug, epic, human_only, agent_assisted)
// — rationale in docs/TASK_CONVERSATIONS_PLAN.md.

/// One persisted turn. Propose and choose are SEPARATE turns — a provider turn
/// offers `options`; a later user turn records the tap via `inReplyTo` — so the
/// log stays append-only and auditable.
struct ConvoTurn: Codable, Hashable {
  var seq: Int
  var role: Role                 // who authored this turn
  var step: Step                 // which loop step it belongs to
  var provider: Provider?        // nil = deterministic `compute` (no model ran)
  /// The MCP client / agent name that authored this provider turn (e.g. "Claude Code").
  var sourceClient: String? = nil
  var confidence: Double?        // provider turns; the escalation trigger
  var question: String?          // provider turns: the prompt shown on the card
  var options: [String]?         // the buttons offered
  var chosen: String?            // user turns: which button…
  var otherText: String?         // …or the free-text escape hatch
  /// Provider turns: 1 to 4 structured questions (ADR 0071,
  /// docs/AGENT_QUESTIONS_SPEC.md §1). The server also fills the legacy
  /// `question` and `options` from the first one.
  var questions: [ConvoQuestion]?
  /// User turns: one answer per question of the turn it replies to, in order.
  /// The legacy `chosen` and `otherText` carry the first answer as well.
  var answers: [ConvoAnswer]?
  var inReplyTo: Int?            // user turn → the proposal turn (`seq`) it answers
  var note: String?              // narration / `compute` output
  var ts: Date

  enum Role: String, Codable { case user, provider }
  enum Step: String, Codable { case confirm, ground, scope, decide, work }

  /// Which model authored a provider turn. Decoding is tolerant: a provider
  /// string minted by a newer build (or the gateway) must never make the whole
  /// conversation undecodable here — `conversationJSON` syncs across the
  /// user's devices, which won't all run the same app version — so unknown
  /// strings map to `.unknown` instead of throwing.
  enum Provider: String, Codable {
    case onDevice, claude
    case applePCC        // Apple Private Cloud Compute (iOS 27+)
    case unknown         // decode fallback only — no provider writes it

    init(from decoder: Decoder) throws {
      let raw = try decoder.singleValueContainer().decode(String.self)
      self = Provider(rawValue: raw) ?? .unknown
    }
  }
}

/// One structured question of a provider turn (docs/AGENT_QUESTIONS_SPEC.md
/// §1): a short header chip, the question, and 2 to 4 options. The client
/// adds "Other…"; the agent never sends it.
struct ConvoQuestion: Codable, Hashable {
  var header: String?
  var question: String
  var multiSelect: Bool = false
  var options: [ConvoQuestionOption]
}

struct ConvoQuestionOption: Codable, Hashable {
  var label: String
  var description: String?
  var recommended: Bool?
}

/// The person's answer to one question: the picked labels, or the text they
/// typed in Other.
struct ConvoAnswer: Codable, Hashable {
  var chosen: [String] = []
  var otherText: String?

  /// At least one label or some typed text.
  var isAnswered: Bool {
    !chosen.isEmpty || !(otherText?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
  }

  /// "Label, Label" or the typed text: how an answer reads in a line.
  var displayText: String {
    if let otherText, !otherText.isEmpty { return otherText }
    return chosen.joined(separator: ", ")
  }
}

// Tolerant decoding: `conversationJSON` syncs across devices that run
// different app versions, so a missing or malformed field must never make the
// whole conversation undecodable. Missing keys take their defaults.
extension ConvoQuestion {
  private enum Keys: String, CodingKey { case header, question, multiSelect, options }
  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    // The server enforces the limits (docs/AGENT_QUESTIONS_SPEC.md §1); the
    // clamps here keep a turn from an older or broken writer drawable.
    header = ((try? c.decodeIfPresent(String.self, forKey: .header)) ?? nil)
      .map { String($0.prefix(RegistryEntityLimits.turnHeaderMax)) }
    question = (try? c.decodeIfPresent(String.self, forKey: .question)) ?? ""
    multiSelect = (try? c.decodeIfPresent(Bool.self, forKey: .multiSelect)) ?? false
    options = Array((((try? c.decodeIfPresent([ConvoQuestionOption].self, forKey: .options)) ?? nil)?
      .filter { !$0.label.isEmpty } ?? []).prefix(RegistryEntityLimits.turnQuestionMaxOptions))
  }
}

extension ConvoQuestionOption {
  private enum Keys: String, CodingKey { case label, description, recommended }
  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    label = String(((try? c.decodeIfPresent(String.self, forKey: .label)) ?? "").prefix(RegistryEntityLimits.turnOptionLabelMax))
    description = ((try? c.decodeIfPresent(String.self, forKey: .description)) ?? nil)
      .map { String($0.prefix(RegistryEntityLimits.turnOptionDescriptionMax)) }
    recommended = (try? c.decodeIfPresent(Bool.self, forKey: .recommended)) ?? nil
  }
}

extension ConvoAnswer {
  private enum Keys: String, CodingKey { case chosen, otherText }
  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    chosen = (try? c.decodeIfPresent([String].self, forKey: .chosen)) ?? []
    otherText = (try? c.decodeIfPresent(String.self, forKey: .otherText)) ?? nil
  }
}

extension ConvoTurn {
  /// True when the turn carries structured `questions` (ADR 0071).
  var hasStructuredQuestions: Bool {
    guard let questions, !questions.isEmpty else { return false }
    return questions.allSatisfy { $0.options.count >= RegistryEntityLimits.turnQuestionMinOptions }
  }

  /// The turn's questions in the structured shape. A legacy turn (`question`
  /// with `options`) reads as one single-select question with no header and
  /// label-only options (docs/AGENT_QUESTIONS_SPEC.md §1 "Legacy turns").
  var askedQuestions: [ConvoQuestion] {
    // A structured question needs at least the minimum options. Answers must
    // align one to one with the questions, so a turn with any short question
    // draws as its legacy fields instead.
    if hasStructuredQuestions, let questions { return questions }
    guard let options, !options.isEmpty else { return [] }
    return [ConvoQuestion(header: nil, question: question ?? "", multiSelect: false,
                          options: options.map { ConvoQuestionOption(label: $0) })]
  }

  /// The user turn that answers this provider turn. A structured turn gets
  /// `answers` (one per question) plus the legacy `chosen` (the first
  /// answer's labels joined by ", ") and `otherText`, so an agent that reads
  /// only the legacy fields still works. A legacy turn gets the legacy
  /// fields only, as before. `seq: 0`: the mutator assigns the real one.
  func answerTurn(_ answers: [ConvoAnswer], at ts: Date = Date()) -> ConvoTurn {
    let first = answers.first
    let chosen = first.flatMap { $0.chosen.isEmpty ? nil : $0.chosen.joined(separator: ", ") }
    let other = first?.otherText.flatMap { $0.isEmpty ? nil : $0 }
    return ConvoTurn(seq: 0, role: .user, step: step,
                     chosen: chosen, otherText: other,
                     answers: hasStructuredQuestions ? answers : nil,
                     inReplyTo: seq, ts: ts)
  }
}

/// What an `agent_assisted` task PRODUCED (research, a table, a draft) — the
/// agent's deliverable, distinct from the human last-mile (`ConvoHandoff`).
struct ConvoArtifact: Codable, Hashable {
  var kind: String               // e.g. "availability-table", "draft-email"
  var title: String
  var body: String
  var refs: [String]?
}

/// The human last-mile, rendered as the terminal action button. Reaching this
/// means the AGENT is done (`acceptance` met); the TASK stays open until the
/// human takes the action.
struct ConvoHandoff: Codable, Hashable {
  var instruction: String        // "Buy septana.app (~€11/yr)"
  var actionType: ActionType
  var payload: String?           // the URL / email / phone number
  enum ActionType: String, Codable { case openURL = "open_url", compose, call, none }
}

/// Structured verification receipt for `verify:auto` (Tier 0/1) tasks (#1842).
struct VerificationReceipt: Codable, Hashable, Sendable {
  var producer: String
  var verifier: String
  var check: String
  var evidence: String
  var rollback: String
  var verifiedAt: String
}

/// Terminal end-state of the CONVERSATION (≠ task `status`, which tracks the
/// human's completion). Open/append-only — the dry-runs minted `needsVerify`
/// and `decomposed` unbidden; expect more.
enum ConvoEndState: String, Codable {
  case agentDone = "agent_done"
  case humanDone = "human_done"
  case agentAssistedDone = "agent_assisted_done"
  case agentVerifiedDone = "agent_verified_done"
  case needsVerify = "needs_verify"        // agent shipped; human must eyeball
  case decomposed                          // became subtasks; work lives in children
  case reminderSet = "reminder_set"        // human_only hand-off to notifications
  case promotedToToday = "promoted_to_today"
  case wontDo = "wont_do"
  case open
}

/// Who the user wants on a task. `nil` = router-decided. Setting `.claude`
/// proactively pushes the task into the reasoning queue ("mark for Claude").
enum ConvoAssignee: String, Codable { case me, local, claude }

/// The full persisted conversation for a task, stored as JSON in
/// `TaskEntity.conversationJSON`. `confirmedIntent`/`acceptance` are DENORMALIZED
/// caches of what `thread` already records — quick to read, never source of truth.
struct TaskConvo: Codable, Hashable {
  var confirmedIntent: String?   // set when the confirm gate passes
  var acceptance: String?        // the AGENT-done bar (≠ task status = human-done)
  var thread: [ConvoTurn] = []
  var subtasks: [String] = []    // child task ids (epic decompose)
  var artifact: ConvoArtifact?
  var handoff: ConvoHandoff?
  var endState: ConvoEndState?
  var endStateNote: String?      // e.g. needsVerify: *what* to verify
  var assignee: ConvoAssignee?   // nil = router-decided
  /// The user stopped agent work on this task. Only the app writes it; the
  /// backend refuses every agent write while it is set (ADR 0008).
  var stoppedAt: Date?
  var convoSeenSeq: Int?
  /// The agent claim (docs/TASK_FACTORY_SPEC.md §5). Server-owned: pulled
  /// from the backend, never pushed. A claim past `claimUntil` is dead.
  var claimedBy: String?
  var claimUntil: Date?
  /// When `endState` last changed, stamped by the backend. Server-owned:
  /// pulled, never pushed. Review shows it as "asked 2h ago".
  var endStateAt: Date?
  /// Structured verification receipt stamped by the backend on `agent_verified_done`.
  /// Server-owned: pulled, never pushed.
  var verificationReceipt: VerificationReceipt?

  /// The next step runs on this device after the person answered: the last
  /// provider turn came from the on-device model or Private Cloud Compute,
  /// the task is not assigned to Claude, and agent work is not stopped. A
  /// question of the user's Claude is read from the backend by that agent.
  var continuesOnDeviceAfterAnswer: Bool {
    guard assignee != .claude, stoppedAt == nil,
          let asked = thread.last(where: { $0.role == .provider }) else { return false }
    return asked.provider == .onDevice || asked.provider == .applePCC
  }

  /// True once a terminal `endState` is recorded.
  var isTerminal: Bool { endState != nil && endState != .open }

  /// An agent holds a live claim on this task right now.
  func isClaimed(at now: Date) -> Bool {
    guard claimedBy != nil, let until = claimUntil else { return false }
    return until > now
  }

  /// An agent owes the next move: the task is assigned to one or one holds a
  /// live claim, no question waits on the person, and the talk is not over.
  /// Stopped counts too, so Resume stays in reach. False after the answer to an
  /// on-device question: nobody else is coming, so no surface says "Waiting".
  func showsAgentStatus(at now: Date) -> Bool {
    guard !isTerminal, !hasOpenProviderQuestion else { return false }
    return stoppedAt != nil || assignee == .claude || isClaimed(at: now)
  }

  /// `seq` for the next appended turn (1-based).
  var nextSeq: Int { (thread.map(\.seq).max() ?? 0) + 1 }
}

// MARK: - JSON coders (ISO-8601 dates, stable across app + gateway)

extension JSONEncoder {
  static let taskConvo: JSONEncoder = {
    let e = JSONEncoder()
    e.dateEncodingStrategy = .iso8601
    return e
  }()
}

extension JSONDecoder {
  static let taskConvo: JSONDecoder = {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .iso8601
    return d
  }()
}
