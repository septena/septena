import SwiftUI
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

// Agent questions like Claude's (ADR 0071, docs/AGENT_QUESTIONS_SPEC.md).
//
// Three parts, shared by the SwiftUI shell and the Mac AppKit shell:
// - `AgentQuestionFlow`: the answering steps for one provider turn (which
//   question shows, the picks, the Submit step). Pure state.
// - `AgentAnswerHold`: the held answer of a one-question card. A tap is the
//   answer, held for `answerUndoSeconds` so Undo can take it back, then
//   written. Leaving the page, the app or the task writes it at once. The
//   Review lists show the task as answered from the tap on (`heldTaskIDs`).
// - `AgentQuestionCard`: the SwiftUI card. The AppKit card is
//   `KitConversationView.questionCard` (Septena/App/SeptenaKitConversation.swift).

/// The answering steps for the questions of one provider turn
/// (docs/AGENT_QUESTIONS_SPEC.md §4).
struct AgentQuestionFlow: Equatable {
  let turnSeq: Int
  let questions: [ConvoQuestion]
  /// One answer per question, in order. An empty answer is "not answered yet".
  var answers: [ConvoAnswer]
  /// The shown question; `questions.count` is the Submit step.
  var step = 0

  init(turn: ConvoTurn) {
    turnSeq = turn.seq
    questions = turn.askedQuestions
    answers = Array(repeating: ConvoAnswer(), count: turn.askedQuestions.count)
  }

  /// One single-select question: a tap on an option is the answer, held
  /// for undo. Every other shape ends with the Submit step.
  var tapSends: Bool { questions.count == 1 && questions.first?.multiSelect == false }
  var isSubmitStep: Bool { step >= questions.count }
  var current: ConvoQuestion? { isSubmitStep ? nil : questions[step] }
  var currentAnswer: ConvoAnswer { isSubmitStep ? ConvoAnswer() : answers[step] }
  var canSubmit: Bool { !answers.isEmpty && answers.allSatisfy(\.isAnswered) }

  /// The step `advance()` would go to: the next question with no answer
  /// after the shown one, then from the start, else the Submit step.
  var nextStep: Int {
    let count = questions.count
    guard count > 0 else { return 0 }
    let after = (step + 1 < count) ? Array((step + 1)..<count) : []
    let before = Array(0..<min(step, count))
    return (after + before).first { !answers[$0].isAnswered } ?? count
  }

  /// A single-select pick: the answer for the shown question, then on.
  mutating func pick(_ label: String) {
    guard !isSubmitStep else { return }
    answers[step] = ConvoAnswer(chosen: [label])
    advance()
  }

  /// A multi-select toggle. It stays on the question: the person may pick
  /// more. The picks keep the options' order.
  mutating func toggle(_ label: String) {
    guard let question = current else { return }
    var picked = Set(answers[step].chosen)
    if picked.contains(label) { picked.remove(label) } else { picked.insert(label) }
    answers[step] = ConvoAnswer(chosen: question.options.map(\.label).filter(picked.contains))
  }

  /// The typed Other answer for the shown question, then on.
  mutating func answerOther(_ text: String) {
    guard !isSubmitStep else { return }
    answers[step] = ConvoAnswer(chosen: [], otherText: text)
    advance()
  }

  mutating func advance() { step = nextStep }

  mutating func go(to index: Int) { step = min(max(0, index), questions.count) }

  /// Cancel on the Submit step: back to the first question, picks kept.
  mutating func cancelSubmit() { step = 0 }
}

/// The held answer of a one-question card (docs/AGENT_QUESTIONS_SPEC.md §4).
/// One at a time: holding a new answer writes the previous one first.
@MainActor @Observable
final class AgentAnswerHold {
  static let shared = AgentAnswerHold()

  struct Held: Equatable {
    let taskID: String
    let turn: ConvoTurn
  }

  private(set) var held: Held?
  /// The task whose answer waits in the undo window. Review lists read it so
  /// that task leaves Questions at once, before the write (spec §4).
  var heldTaskIDs: Set<String> {
    guard let held else { return [] }
    return [held.taskID]
  }
  @ObservationIgnored private var timer: Task<Void, Never>?
  @ObservationIgnored private var observer: NSObjectProtocol?

  private init() {
    // The held answer is never lost: leaving the app writes it at once.
    #if os(iOS)
    let name = UIApplication.didEnterBackgroundNotification
    #else
    let name = NSApplication.didResignActiveNotification
    #endif
    observer = NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { AgentAnswerHold.shared.flush() }
    }
  }

  /// Hold `turn` for the undo window, then write it.
  func hold(_ turn: ConvoTurn, taskID: String) {
    flush()
    held = Held(taskID: taskID, turn: turn)
    NotificationCenter.default.post(name: .septenaAnswerHoldChanged, object: nil)
    timer = Task { @MainActor [weak self] in
      try? await Task.sleep(for: .seconds(RegistryRules.answerUndoSeconds))
      guard !Task.isCancelled else { return }
      self?.flush()
    }
  }

  /// The held user turn answering `replyTo` on `taskID`, if one is held.
  func heldAnswer(taskID: String, replyTo: Int) -> ConvoTurn? {
    guard let held, held.taskID == taskID, held.turn.inReplyTo == replyTo else { return nil }
    return held.turn
  }

  /// Undo in the window: drop the held answer. A no-op once it is written,
  /// or when `turn` is no longer the held one.
  func undo(_ turn: ConvoTurn, taskID: String) {
    guard held == Held(taskID: taskID, turn: turn) else { return }
    timer?.cancel()
    timer = nil
    held = nil
    NotificationCenter.default.post(name: .septenaAnswerHoldChanged, object: nil)
    Haptics.selection()
  }

  /// Write the held answer now.
  func flush() {
    timer?.cancel()
    timer = nil
    guard let pending = held else { return }
    held = nil
    NotificationCenter.default.post(name: .septenaAnswerHoldChanged, object: nil)
    Self.write(pending.turn, taskID: pending.taskID)
  }

  /// Write the held answer when it belongs to `taskID` (its page closes).
  func flush(taskID: String) {
    guard held?.taskID == taskID else { return }
    flush()
  }

  /// Write the held answer when it belongs to another task (that one opens).
  func flush(except taskID: String) {
    guard let held, held.taskID != taskID else { return }
    flush()
  }

  /// The one write of an answer: append the user turn through the mutator
  /// and stamp the fade clock (docs/TASK_FADE_SPEC.md §3), as every
  /// answer did before.
  static func write(_ turn: ConvoTurn, taskID: String) {
    let mutator = SeptenaServices.shared.taskMutator
    mutator.appendConvoTurn(id: taskID, turn)
    mutator.touch(id: taskID)
    // The model asks, the person answers, the model takes its next step.
    ConversationEngine.continueAfterAnswer(taskID: taskID)
  }
}

extension ConvoTurn {
  /// "Your agent asks · 2 hours ago": the kicker of a question card.
  func askKicker(now: Date) -> String {
    let age = TaskHistory.relative(ts, now: now)
    let base = RegistrySurfaces.agentPromptAskKicker
    return age.isEmpty ? base : "\(base) · \(age)"
  }
}

/// The question card (docs/AGENT_QUESTIONS_SPEC.md §3): kicker, progress
/// chips when there are several questions, the question, its options as
/// full-width rows and Other… last. Built on `AgentPromptCard`'s look.
struct AgentQuestionCard: View {
  let taskID: String
  let turn: ConvoTurn
  /// Called after a turn is written, so the host re-reads the conversation.
  var onWrite: () -> Void = {}
  /// Called when a one-question tap holds an answer (so a Review queue can
  /// advance after the brief confirmation beat).
  var onHold: (() -> Void)? = nil

  @State private var flow: AgentQuestionFlow
  @State private var otherOpen = false
  @Environment(\.septenaToast) private var toast

  init(taskID: String, turn: ConvoTurn, onWrite: @escaping () -> Void = {},
       onHold: (() -> Void)? = nil) {
    self.taskID = taskID
    self.turn = turn
    self.onWrite = onWrite
    self.onHold = onHold
    _flow = State(initialValue: AgentQuestionFlow(turn: turn))
  }

  private var heldTurn: ConvoTurn? {
    AgentAnswerHold.shared.heldAnswer(taskID: taskID, replyTo: turn.seq)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(turn.askKicker(now: DayClock.appNow))
        .font(.septenaMeta)
        .foregroundStyle(Theme.inkSecondary)

      if flow.questions.count > 1 { progressRow }

      if flow.isSubmitStep {
        submitStep
      } else if let question = flow.current {
        questionBody(question)
      }
    }
    .padding(14)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Theme.secondaryGroupedBackground,
                in: RoundedRectangle(cornerRadius: 16, style: .continuous))
  }

  // MARK: Progress

  /// One chip per question (its header) and a Submit chip. The current chip
  /// is selected; an answered question shows a check mark.
  private var progressRow: some View {
    FlowLayout(spacing: 6) {
      ForEach(Array(flow.questions.enumerated()), id: \.offset) { index, question in
        SelectableChip(isSelected: flow.step == index, action: { go(to: index) }) {
          HStack(spacing: 4) {
            if flow.answers[index].isAnswered {
              Image(systemName: "checkmark").accessibilityHidden(true)
            }
            Text(question.header ?? "\(index + 1)")
          }
        }
        .accessibilityValue(flow.answers[index].isAnswered ? flow.answers[index].displayText : "")
      }
      SelectableChip(RegistrySurfaces.agentPromptSubmitTitle, isSelected: flow.isSubmitStep) {
        go(to: flow.questions.count)
      }
    }
  }

  private func go(to index: Int) {
    Haptics.selection()
    otherOpen = false
    a11yAnimate { flow.go(to: index) }
  }

  // MARK: One question

  @ViewBuilder private func questionBody(_ question: ConvoQuestion) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      VStack(alignment: .leading, spacing: 6) {
        // The header chip shows on a lone question; with several, the
        // progress row carries the headers.
        if flow.questions.count == 1, let header = question.header, !header.isEmpty {
          Text(header)
            .font(.septenaBadge)
            .foregroundStyle(Color.accentColor)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Color.accentColor.opacity(0.14), in: Capsule())
        }
        Text(question.question)
          .font(.septenaTaskTitle)
          .foregroundStyle(Theme.inkPrimary)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
      }

      VStack(alignment: .leading, spacing: 8) {
        ForEach(question.options, id: \.label) { option in
          optionRow(option, in: question)
        }
        if question.multiSelect, flow.currentAnswer.isAnswered, heldTurn == nil {
          nextButton
        }
        otherRow
      }
      // A held answer: the card shows the choice; Undo is in the toast.
      .disabled(heldTurn != nil)

      if let held = heldTurn, toast == nil {
        // No toast host above this card: Undo sits in the card itself.
        HStack(spacing: 8) {
          Text(RegistrySurfaces.agentPromptAnsweredToast)
            .font(.septenaMeta)
            .foregroundStyle(Theme.inkSecondary)
          Spacer(minLength: 0)
          Button(RegistryActions.title(.appUndo)) { undo(held) }
            .buttonStyle(.bordered)
            .controlSize(.taskAction)
        }
      }
    }
  }

  private func isChosen(_ option: ConvoQuestionOption) -> Bool {
    if let held = heldTurn { return held.answers?.first?.chosen.contains(option.label) ?? (held.chosen == option.label) }
    return flow.currentAnswer.chosen.contains(option.label)
  }

  @ViewBuilder private func optionRow(_ option: ConvoQuestionOption, in question: ConvoQuestion) -> some View {
    let chosen = isChosen(option)
    Button { tap(option, in: question) } label: {
      HStack(alignment: .top, spacing: 10) {
        if question.multiSelect {
          Image(systemName: chosen ? "checkmark.square.fill" : "square")
            .font(.septenaTaskTitle)
            .foregroundStyle(chosen ? Color.accentColor : Theme.inkSecondary)
            .accessibilityHidden(true)
        }
        VStack(alignment: .leading, spacing: 2) {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(option.label)
              .font(.septenaTaskTitle)
              .foregroundStyle(Theme.inkPrimary)
              .fixedSize(horizontal: false, vertical: true)
            if option.recommended == true {
              Text(RegistrySurfaces.agentPromptRecommendedLabel)
                .font(.septenaBadge)
                .foregroundStyle(Theme.inkSecondary)
            }
          }
          if let detail = option.description, !detail.isEmpty {
            Text(detail)
              .font(.septenaMeta)
              .foregroundStyle(Theme.inkSecondary)
              .fixedSize(horizontal: false, vertical: true)
          }
        }
        Spacer(minLength: 0)
        if chosen, !question.multiSelect {
          Image(systemName: "checkmark")
            .font(.septenaLabel)
            .foregroundStyle(Color.accentColor)
            .accessibilityHidden(true)
        }
      }
      .padding(.horizontal, 12)
      .padding(.vertical, 10)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(chosen ? Theme.listSelectionFill : Theme.groupedBackground,
                  in: RoundedRectangle(cornerRadius: 12, style: .continuous))
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(chosen ? .isSelected : [])
  }

  /// A multi-select question moves on with this button: to the next
  /// question (its header) or to the Submit step.
  private var nextButton: some View {
    let next = flow.nextStep
    let title = next < flow.questions.count
      ? (flow.questions[next].header ?? "\(next + 1)")
      : RegistrySurfaces.agentPromptSubmitTitle
    return Button {
      Haptics.selection()
      otherOpen = false
      a11yAnimate { flow.advance() }
    } label: {
      Label(title, systemImage: "chevron.right").frame(maxWidth: .infinity)
    }
    .buttonStyle(.borderedProminent)
    .controlSize(.taskAction)
  }

  @ViewBuilder private var otherRow: some View {
    if let prompt = RegistryPrompts.text[.conversationOther] {
      if otherOpen {
        AgentReplyField(prompt: prompt,
                        onSend: { text in
                          a11yAnimate { otherOpen = false }
                          answerOther(text)
                        },
                        onCancel: { a11yAnimate { otherOpen = false } })
      } else {
        Button { a11yAnimate { otherOpen = true } } label: {
          Text(flow.currentAnswer.otherText ?? prompt.title)
            .font(.septenaTaskTitle)
            .foregroundStyle(flow.currentAnswer.otherText == nil ? Theme.inkSecondary : Theme.inkPrimary)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(flow.currentAnswer.otherText == nil ? Theme.groupedBackground : Theme.listSelectionFill,
                        in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
      }
    }
  }

  // MARK: Submit step

  private var submitStep: some View {
    VStack(alignment: .leading, spacing: 12) {
      VStack(alignment: .leading, spacing: 8) {
        ForEach(Array(flow.questions.enumerated()), id: \.offset) { index, question in
          VStack(alignment: .leading, spacing: 2) {
            Text(question.header ?? question.question)
              .font(.septenaMeta)
              .foregroundStyle(Theme.inkSecondary)
            Text(flow.answers[index].isAnswered ? flow.answers[index].displayText : "—")
              .font(.septenaTaskTitle)
              .foregroundStyle(Theme.inkPrimary)
              .fixedSize(horizontal: false, vertical: true)
          }
          .accessibilityElement(children: .combine)
        }
      }
      HStack(spacing: 8) {
        Button(RegistryPrompts.cancelTitle) {
          Haptics.selection()
          a11yAnimate { flow.cancelSubmit() }
        }
        .buttonStyle(.bordered)
        .controlSize(.taskAction)
        Spacer(minLength: 0)
        Button(RegistrySurfaces.agentPromptSubmitTitle, action: submit)
          .buttonStyle(.borderedProminent)
          .controlSize(.taskAction)
          .disabled(!flow.canSubmit)
      }
    }
  }

  // MARK: Answering

  private func tap(_ option: ConvoQuestionOption, in question: ConvoQuestion) {
    if question.multiSelect {
      Haptics.selection()
      a11yAnimate { flow.toggle(option.label) }
      return
    }
    if flow.tapSends {
      hold([ConvoAnswer(chosen: [option.label])])
      return
    }
    Haptics.selection()
    otherOpen = false
    a11yAnimate { flow.pick(option.label) }
  }

  private func answerOther(_ text: String) {
    if flow.tapSends {
      hold([ConvoAnswer(chosen: [], otherText: text)])
      return
    }
    Haptics.selection()
    a11yAnimate { flow.answerOther(text) }
  }

  /// One single-select question: hold the answer for the undo window and
  /// show "Answered" with Undo.
  private func hold(_ answers: [ConvoAnswer]) {
    let answer = turn.answerTurn(answers)
    Haptics.commit()
    let id = taskID
    AgentAnswerHold.shared.hold(answer, taskID: id)
    toast?.show(RegistrySurfaces.agentPromptAnsweredToast,
                undo: { AgentAnswerHold.shared.undo(answer, taskID: id) },
                duration: Double(RegistryRules.answerUndoSeconds))
    onHold?()
  }

  private func undo(_ held: ConvoTurn) {
    AgentAnswerHold.shared.undo(held, taskID: taskID)
  }

  /// The Submit step is the review: Submit writes at once, with no undo
  /// window.
  private func submit() {
    guard flow.canSubmit else { return }
    // A held answer of another card goes first, so the order holds.
    AgentAnswerHold.shared.flush()
    AgentAnswerHold.write(turn.answerTurn(flow.answers), taskID: taskID)
    Haptics.commit()
    onWrite()
  }
}
