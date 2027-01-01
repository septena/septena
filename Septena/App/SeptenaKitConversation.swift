#if os(macOS)
import AppKit

// Task Conversations in the AppKit shell — §2 of docs/APPKIT_PARITY.md,
// following docs/APPKIT_CONVERSATIONS_PLAN.md.
//
// The SwiftUI reference is `ConversationCard` (Septena/Shell/Tasks/). This is
// the same content in AppKit, not a second interpretation of it: same turn
// filtering, same "the open question IS the title" promotion, same artifact and
// handoff blocks, same `mailto:` / `tel:` mapping.
//
// PRESENTATION ONLY. Reads come from the decoded `TaskConvo` the caller already
// holds; the single write is `appendConvoTurn`, and only ever a USER turn
// (a chosen option or free text). `propose` turns come from the agent/gateway
// and are never authored here.
//
// One surface, not three: this lives in the inspector, where a transcript has
// the vertical room it needs. No conversation tab and no separate window —
// the plan calls a third surface scope creep against "presentation only".
@MainActor
final class KitConversationView: NSView {
  private let stack = NSStackView()
  /// The one free-text field of the agent prompt ("Tell the agent instead",
  /// docs/AGENT_PROMPT_SPEC.md). Only one prompt can hold it at a time, so
  /// one box serves the open question's Other… and the review's Send back.
  private let replyBox = KitPromptReplyBox()
  private var taskID: String?
  private var convo = TaskConvo()
  private var isTaskOpen = true
  /// The task's newest `issue` reference: the Open link.
  private var issue: TaskRefRow?

  /// Which prompt's free-text choice is open. Collapsed until asked for —
  /// choices first, typing second.
  enum ReplyMode: Equatable { case none, other, sendBack }
  private var replyMode: ReplyMode = .none
  /// Half-typed replies by task id, so the draft stays while the user looks
  /// at another task in this session (docs/AGENT_PROMPT_SPEC.md part 4).
  private static var drafts: [String: (mode: ReplyMode, text: String)] = [:]

  /// Called after a turn is appended, so the host can re-read and redraw.
  var onAppend: (() -> Void)?
  /// Called when the card changes on its own (a step, an answer, Cancel, a
  /// new turn, a reply field that grew), so a host with a fixed height
  /// measures again. `configure` does not call it: the host asked for that.
  var onContentChanged: (() -> Void)?
  /// Called when a reply is sent or cancelled, so the host can hand the
  /// keyboard back (the inspector gives it to the list).
  var onEndReply: (() -> Void)?
  /// Shows the window's snackbar: "Answered" with Undo. Without it the card
  /// carries its own Undo.
  var onShowToast: ((String, (() -> Void)?) -> Void)?
  /// The answering steps of the open question (docs/AGENT_QUESTIONS_SPEC.md
  /// §4). Starts over for a new question or another task.
  private var flow: AgentQuestionFlow?

  private var mutator: TaskMutator { SeptenaServices.shared.taskMutator }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 8
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(stack)
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: topAnchor),
      stack.leadingAnchor.constraint(equalTo: leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: trailingAnchor),
      stack.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])

    replyBox.translatesAutoresizingMaskIntoConstraints = false
    replyBox.onSend = { [weak self] text in self?.submitReply(text) }
    replyBox.onCancel = { [weak self] in self?.cancelReply() }
    // A tick later: the field also sizes itself from inside a layout pass.
    replyBox.onHeightChange = { [weak self] in
      DispatchQueue.main.async { self?.onContentChanged?() }
    }
  }

  required init?(coder: NSCoder) { fatalError("KitConversationView is code-only") }

  /// One line under the transcript when Discuss found nobody to answer. It
  /// shows the block even before a conversation exists.
  var notice: String?

  /// Point this at a task. Returns false when there is nothing worth showing,
  /// so the host can hide the whole section rather than leave an empty header.
  @discardableResult
  func configure(taskID: String, convo: TaskConvo, isTaskOpen: Bool = true) -> Bool {
    let sameTask = self.taskID == taskID
    // A different task must not inherit the previous one's half-typed reply;
    // it keeps its own draft instead.
    if !sameTask {
      stashDraft()
      if let draft = Self.drafts[taskID] {
        replyMode = draft.mode
        replyBox.text = draft.text
      } else {
        replyMode = .none
        replyBox.text = ""
      }
    }
    self.taskID = taskID
    self.convo = convo
    self.isTaskOpen = isTaskOpen
    if let open = openQuestion {
      if !sameTask || flow?.turnSeq != open.seq { flow = AgentQuestionFlow(turn: open) }
    } else {
      flow = nil
    }
    let runs = AgentRuns.shared.runs(for: taskID)
    guard convo.hasStarted || !runs.isEmpty || notice != nil else {
      isHidden = true
      return false
    }
    isHidden = false
    issue = LocalCache.newestIssueRef(forTaskID: taskID, in: LocalStore.shared.container.mainContext)
    // A refresh of the SAME task while the reply field is being typed in
    // must not rebuild: `rebuild()` pulls the field out of the view tree,
    // which ends the edit and drops the keyboard mid-sentence. The new turns
    // land on the next refresh after the reply is sent or abandoned.
    if sameTask, isEditingReply { return true }
    buildContent()
    return true
  }

  /// The free-text reply field holds the keyboard.
  var isEditingReply: Bool {
    window?.firstResponder === replyBox.textView
  }

  /// Open the review's Send back field and give it the keyboard — how Send
  /// back on a Review row lands here. No-op when the task is not in Review.
  func openSendBack() {
    guard convo.needsHumanReview, isTaskOpen, !isHidden else { return }
    if replyMode != .sendBack {
      replyMode = .sendBack
      rebuild()
    }
    focusReply()
  }

  /// ⌘↩ while the reply field holds the keyboard sends it. The window asks
  /// (through the inspector) before any view's key equivalents run.
  func handleCommandReturn() -> Bool {
    guard isEditingReply else { return false }
    // Deferred a tick: the send's synchronous mutator notification must not
    // re-enter the responder chain while this key event is on the stack.
    DispatchQueue.main.async { [weak self] in self?.replyBox.submit() }
    return true
  }

  // MARK: - Building

  /// Plain rebuild on every change. The plan calls animated turn arrival a
  /// non-goal for v1, and a transcript is short enough that a full rebuild is
  /// cheaper to reason about than a diff.
  private func rebuild() {
    buildContent()
    onContentChanged?()
  }

  private func buildContent() {
    for view in stack.arrangedSubviews {
      stack.removeArrangedSubview(view)
      view.removeFromSuperview()
    }

    let open = openQuestion
    // Everything except the current open question, which renders as the title.
    let earlier = open.map { q in convo.thread.filter { $0.seq != q.seq } } ?? convo.thread
    for turn in earlier {
      guard let row = transcriptRow(turn) else { continue }
      if let line = turn.providerLine {
        let pair = column([row, caption(line)], spacing: 2)
        stack.addArrangedSubview(pair)
      } else {
        stack.addArrangedSubview(row)
      }
    }
    if let open {
      if let line = open.providerLine { stack.addArrangedSubview(caption(line)) }
      stack.addArrangedSubview(questionBlock(open))
    }
    if let notice { stack.addArrangedSubview(label(notice)) }
    if let meta = metaRow() { stack.addArrangedSubview(meta) }
    if convo.needsHumanReview || (convo.endState == .agentAssistedDone && !isTaskOpen) {
      stack.addArrangedSubview(reviewBlock())
    } else if convo.isTerminal {
      stack.addArrangedSubview(terminalRow())
    }
    if let agent = agentRow() { stack.addArrangedSubview(agent) }
    if let artifact = convo.artifact { stack.addArrangedSubview(artifactBlock(artifact)) }
    if let issue, convo.artifact?.shows(issue) != true, let button = issueLinkButton(issue) {
      stack.addArrangedSubview(button)
    }
    if let handoff = convo.handoff { stack.addArrangedSubview(handoffView(handoff)) }
    if let id = taskID {
      let runs = AgentRuns.shared.runs(for: id)
      if !runs.isEmpty {
        stack.addArrangedSubview(runsBlock(taskID: id, runs: runs))
      }
    }

    for view in stack.arrangedSubviews {
      view.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
    }
  }

  /// Compact list of agent runs under the thread (docs/TASK_FACTORY_SPEC.md §9, #1914).
  private func runsBlock(taskID: String, runs: [AgentRun]) -> NSView {
    var views: [NSView] = []
    let divider = NSBox()
    divider.boxType = .separator
    views.append(divider)

    let heading = NSTextField(labelWithString: RegistryAgentAccess.Runs.title)
    heading.font = NSFont.systemFont(ofSize: SeptenaTypeScale.size(.caption1), weight: .medium)
    heading.textColor = SeptenaKitTheme.inkSecondary
    views.append(heading)

    let now = DayClock.appNow
    for (idx, run) in runs.enumerated() {
      let dot = NSView()
      dot.wantsLayer = true
      dot.layer?.cornerRadius = 3
      let dotColor: NSColor
      switch run.state {
      case "failed": dotColor = OverdueRed.nsColor
      case "finished": dotColor = .systemGreen
      case "started": dotColor = AppearancePreferences.shared.accentNSColor
      default: dotColor = SeptenaKitTheme.inkSecondary
      }
      dot.layer?.backgroundColor = dotColor.cgColor
      dot.translatesAutoresizingMaskIntoConstraints = false
      NSLayoutConstraint.activate([
        dot.widthAnchor.constraint(equalToConstant: 6),
        dot.heightAnchor.constraint(equalToConstant: 6),
      ])

      var parts = [run.stateTitle]
      if let agent = run.agentName, !agent.isEmpty { parts.append(agent) }
      if let at = run.sortDate { parts.append(ReviewRowContent.ago(at, now: now)) }
      let line = NSTextField(wrappingLabelWithString: parts.joined(separator: " · "))
      line.font = NSFont.systemFont(ofSize: SeptenaTypeScale.size(.caption1), weight: .regular)
      line.textColor = run.state == "failed" ? OverdueRed.nsColor : SeptenaKitTheme.inkPrimary
      line.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

      let topRow = NSStackView(views: [dot, line])
      topRow.orientation = .horizontal
      topRow.alignment = .centerY
      topRow.spacing = 6

      var entryViews: [NSView] = [topRow]
      if let reason = run.reasonText {
        let reasonLabel = NSTextField(wrappingLabelWithString: reason)
        reasonLabel.font = NSFont.systemFont(ofSize: SeptenaTypeScale.size(.caption2), weight: .regular)
        reasonLabel.textColor = SeptenaKitTheme.inkSecondary
        reasonLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        entryViews.append(reasonLabel)
      }
      if idx == 0, run.state == "failed", isTaskOpen, convo.stoppedAt == nil {
        let retryBtn = NSButton(title: RegistryAgentAccess.Runs.tryAgain, target: self, action: #selector(retryFailedRunClicked(_:)))
        retryBtn.bezelStyle = .rounded
        retryBtn.controlSize = .small
        retryBtn.identifier = NSUserInterfaceItemIdentifier(run.id)
        retryBtn.isEnabled = AgentRuns.shared.retryingRunID != run.id
        entryViews.append(retryBtn)
      }
      views.append(column(entryViews, spacing: 2))
    }
    return column(views, spacing: 6)
  }

  @objc private func retryFailedRunClicked(_ sender: NSButton) {
    guard let id = taskID, let runID = sender.identifier?.rawValue else { return }
    sender.isEnabled = false
    Task { @MainActor [weak self] in
      let outcome = await AgentRuns.shared.retry(taskID: id, runID: runID)
      if let note = AgentRuns.note(for: outcome) {
        self?.onShowToast?(note, nil)
      }
      self?.rebuild()
    }
  }

  /// A resolved turn. Provider turns show their question (or their narration,
  /// dimmed); user turns show what was chosen or typed, with a green check —
  /// the same three shapes `ConversationCard.transcriptRow` draws.
  private func transcriptRow(_ turn: ConvoTurn) -> NSView? {
    if turn.role == .provider, turn.hasStructuredQuestions {
      // Answered structured questions: each question, header first.
      return column(turn.askedQuestions.map { question in
        row(symbol: "bubble.left", tint: SeptenaKitTheme.inkSecondary,
            text: ConversationCard.questionLine(question), font: SeptenaKitTheme.taskTitle,
            ink: SeptenaKitTheme.inkPrimary)
      })
    }
    if turn.role == .user, let answers = turn.answers, !answers.isEmpty {
      // One line per answer, with its question's header when known.
      let asked = turn.inReplyTo.flatMap { seq in convo.thread.first { $0.seq == seq } }?.askedQuestions ?? []
      return column(answers.enumerated().map { index, answer in
        row(symbol: "checkmark.circle.fill", tint: .systemGreen,
            text: ConversationCard.answerLine(answer, header: index < asked.count ? asked[index].header : nil),
            font: SeptenaKitTheme.taskTitle, ink: SeptenaKitTheme.inkPrimary)
      })
    }
    if turn.role == .provider {
      if let question = turn.question {
        return row(symbol: "bubble.left", tint: SeptenaKitTheme.inkSecondary,
                   text: question, font: SeptenaKitTheme.taskTitle,
                   ink: SeptenaKitTheme.inkPrimary)
      }
      if let note = turn.note {
        return row(symbol: "bubble.left", tint: SeptenaKitTheme.iconMuted,
                   text: note, font: SeptenaKitTheme.meta,
                   ink: SeptenaKitTheme.inkSecondary)
      }
      return nil
    }
    guard let answer = turn.chosen ?? turn.otherText ?? turn.note else { return nil }
    return row(symbol: "checkmark.circle.fill", tint: .systemGreen,
               text: answer, font: SeptenaKitTheme.taskTitle,
               ink: SeptenaKitTheme.inkPrimary)
  }

  private func column(_ views: [NSView], spacing: CGFloat = 6) -> NSView {
    let stack = NSStackView(views: views)
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = spacing
    return stack
  }

  private func row(symbol: String, tint: NSColor, text: String,
                   font: NSFont, ink: NSColor) -> NSView {
    let glyph = NSImageView()
    glyph.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: SeptenaTypeScale.size(.footnote),
                                     weight: .regular))
    glyph.contentTintColor = tint
    glyph.setContentHuggingPriority(.required, for: .horizontal)
    glyph.kitA11yIgnore()

    let bodyView = KitCodeAwareTextView.make(text: text, font: font, ink: ink)

    let line = NSStackView(views: [glyph, bodyView])
    line.orientation = .horizontal
    line.alignment = CodeBlocks.hasFencedBlocks(in: text) ? .top : .firstBaseline
    line.spacing = 6
    if !CodeBlocks.hasFencedBlocks(in: text) {
      line.setAccessibilityElement(true)
      line.setAccessibilityRole(.staticText)
      line.setAccessibilityLabel(text)
    }
    return line
  }

  /// The question card (docs/AGENT_QUESTIONS_SPEC.md §3): kicker, progress
  /// chips when there are several questions, the question, its options as
  /// numbered full-width rows and Other… last. The SwiftUI twin is
  /// `AgentQuestionCard`.
  ///
  /// The rows are numbered as the spec asks, but digit keys and Return do not
  /// pick them: the inspector never holds key focus while the list has it,
  /// and an unmodified key equivalent would steal digits from every text
  /// field in the window (AGENTS.md focus notes). Mouse and Full Keyboard
  /// Access pick a row.
  private func questionBlock(_ turn: ConvoTurn) -> NSView {
    let flow = self.flow ?? AgentQuestionFlow(turn: turn)
    let block = NSStackView()
    block.orientation = .vertical
    block.alignment = .leading
    block.spacing = 6

    let kickerLabel = NSTextField(wrappingLabelWithString: turn.askKicker(now: DayClock.appNow))
    kickerLabel.font = SeptenaKitTheme.meta
    kickerLabel.textColor = SeptenaKitTheme.inkSecondary
    block.addArrangedSubview(kickerLabel)
    block.setCustomSpacing(4, after: kickerLabel)

    if flow.questions.count > 1 {
      let chips = progressRow(flow)
      block.addArrangedSubview(chips)
      block.setCustomSpacing(8, after: chips)
    }

    if flow.isSubmitStep {
      addSubmitStep(flow, to: block)
    } else if let question = flow.current {
      addQuestion(question, turn: turn, flow: flow, to: block)
    }

    for view in block.arrangedSubviews where !(view is NSStackView && view.identifier == Self.chipsID) {
      view.widthAnchor.constraint(equalTo: block.widthAnchor).isActive = true
    }
    return block
  }

  private static let chipsID = NSUserInterfaceItemIdentifier("questionChips")

  /// One chip per question (its header) and a Submit chip; the current one
  /// is the accent bezel, an answered one shows a check mark.
  private func progressRow(_ flow: AgentQuestionFlow) -> NSView {
    var chips: [NSView] = flow.questions.enumerated().map { index, question -> NSView in
      let answered = flow.answers[index].isAnswered
      let chip = KitPromptChoiceButton(title: question.header ?? "\(index + 1)",
                                       primary: flow.step == index) { [weak self] in
        self?.goToStep(index)
      }
      chip.setContentHuggingPriority(.required, for: .horizontal)
      if answered {
        chip.image = NSImage(systemSymbolName: "checkmark", accessibilityDescription: nil)
        chip.imagePosition = .imageLeading
      }
      return chip
    }
    let submit = KitPromptChoiceButton(title: RegistrySurfaces.agentPromptSubmitTitle,
                                       primary: flow.isSubmitStep) { [weak self] in
      self?.goToStep(flow.questions.count)
    }
    submit.setContentHuggingPriority(.required, for: .horizontal)
    chips.append(submit)
    let row = NSStackView(views: chips)
    row.orientation = .horizontal
    row.spacing = 4
    row.identifier = Self.chipsID
    return row
  }

  private func addQuestion(_ question: ConvoQuestion, turn: ConvoTurn,
                           flow: AgentQuestionFlow, to block: NSStackView) {
    if flow.questions.count == 1, let header = question.header, !header.isEmpty {
      let chip = NSTextField(labelWithString: header)
      chip.font = SeptenaKitTheme.chip
      chip.textColor = .controlAccentColor
      block.addArrangedSubview(chip)
      block.setCustomSpacing(2, after: chip)
    }

    let questionView = KitCodeAwareTextView.make(
      text: question.question,
      font: SeptenaKitTheme.taskTitle,
      ink: SeptenaKitTheme.inkPrimary
    )
    block.addArrangedSubview(questionView)
    block.setCustomSpacing(10, after: questionView)

    let held = taskID.flatMap { AgentAnswerHold.shared.heldAnswer(taskID: $0, replyTo: turn.seq) }
    for (index, option) in question.options.enumerated() {
      let chosen: Bool = if let held {
        held.answers?.first?.chosen.contains(option.label) ?? (held.chosen == option.label)
      } else {
        flow.currentAnswer.chosen.contains(option.label)
      }
      let optionRow = KitQuestionOptionRow(number: index + 1, option: option,
                                           multiSelect: question.multiSelect, chosen: chosen) { [weak self] in
        self?.tapOption(option.label, question: question, turn: turn)
      }
      optionRow.isEnabled = held == nil
      block.addArrangedSubview(optionRow)
    }

    if question.multiSelect, flow.currentAnswer.isAnswered, held == nil {
      let next = flow.nextStep
      let title = next < flow.questions.count
        ? (flow.questions[next].header ?? "\(next + 1)")
        : RegistrySurfaces.agentPromptSubmitTitle
      let button = KitPromptChoiceButton(title: title, primary: true) { [weak self] in
        self?.advanceFlow()
      }
      button.image = NSImage(systemSymbolName: "chevron.right", accessibilityDescription: nil)
      button.imagePosition = .imageTrailing
      block.addArrangedSubview(button)
    }

    if let held {
      if onShowToast == nil {
        // No snackbar host: Undo sits in the card itself.
        let undo = KitPromptChoiceButton(title: RegistryActions.title(.appUndo)) { [weak self] in
          self?.undoHeld(held)
        }
        block.addArrangedSubview(column([label(RegistrySurfaces.agentPromptAnsweredToast), undo], spacing: 4))
      }
      return
    }

    let prompt = Self.textPrompt(for: .other)
    if replyMode == .other {
      replyBox.configure(prompt)
      block.addArrangedSubview(replyBox)
    } else {
      let typed = flow.currentAnswer.otherText
      block.addArrangedSubview(KitPromptChoiceButton(title: typed ?? prompt.title, primary: typed != nil) { [weak self] in
        self?.openReply(.other)
      })
    }
  }

  /// The Submit step: each header with its answer, then Cancel and Submit.
  private func addSubmitStep(_ flow: AgentQuestionFlow, to block: NSStackView) {
    for (index, question) in flow.questions.enumerated() {
      let header = label(question.header ?? question.question)
      let answer = NSTextField(wrappingLabelWithString:
        flow.answers[index].isAnswered ? flow.answers[index].displayText : "—")
      answer.font = SeptenaKitTheme.taskTitle
      answer.textColor = SeptenaKitTheme.inkPrimary
      answer.isSelectable = true
      block.addArrangedSubview(column([header, answer], spacing: 2))
    }
    let cancel = KitPromptChoiceButton(title: RegistryPrompts.cancelTitle) { [weak self] in
      self?.cancelSubmitStep()
    }
    let submit = KitPromptChoiceButton(title: RegistrySurfaces.agentPromptSubmitTitle, primary: true) { [weak self] in
      self?.submitAnswers()
    }
    submit.isEnabled = flow.canSubmit
    let actions = NSStackView(views: [cancel, submit])
    actions.orientation = .horizontal
    actions.distribution = .fillEqually
    actions.spacing = 6
    block.addArrangedSubview(actions)
  }

  /// The line under a provider turn that names who wrote it.
  private func caption(_ text: String) -> NSTextField {
    let field = label(text)
    field.font = SeptenaKitTheme.meta
    field.drawsBackground = false
    field.isBordered = false
    return field
  }

  private func label(_ text: String) -> NSTextField {
    let field = NSTextField(wrappingLabelWithString: text)
    field.font = SeptenaKitTheme.meta
    field.textColor = SeptenaKitTheme.inkSecondary
    return field
  }

  /// One agent prompt, top to bottom: kicker (small, secondary ink, no
  /// icon), the question (primary ink, wrapping, never truncated), the
  /// choices as a vertical list of full-width buttons, and last the free
  /// text choice, which turns in place into the multi-line reply field.
  private func promptBlock(kicker: String, question: String,
                           preview: NSView? = nil,
                           choices: [NSButton], freeText mode: ReplyMode) -> NSView {
    let block = NSStackView()
    block.orientation = .vertical
    block.alignment = .leading
    block.spacing = 6

    let kickerLabel = NSTextField(wrappingLabelWithString: kicker)
    kickerLabel.font = SeptenaKitTheme.meta
    kickerLabel.textColor = SeptenaKitTheme.inkSecondary
    block.addArrangedSubview(kickerLabel)
    block.setCustomSpacing(4, after: kickerLabel)

    let questionView = KitCodeAwareTextView.make(
      text: question,
      font: SeptenaKitTheme.taskTitle,
      ink: SeptenaKitTheme.inkPrimary
    )
    block.addArrangedSubview(questionView)
    block.setCustomSpacing(10, after: questionView)

    if let preview {
      block.addArrangedSubview(preview)
      block.setCustomSpacing(10, after: preview)
    }

    for choice in choices { block.addArrangedSubview(choice) }

    let prompt = Self.textPrompt(for: mode)
    if replyMode == mode {
      replyBox.configure(prompt)
      block.addArrangedSubview(replyBox)
    } else {
      let title = mode == .sendBack ? RegistryActions.title(.taskSendBackReview) : prompt.title
      block.addArrangedSubview(KitPromptChoiceButton(title: title) { [weak self] in
        self?.openReply(mode)
      })
    }

    for view in block.arrangedSubviews {
      view.widthAnchor.constraint(equalTo: block.widthAnchor).isActive = true
    }
    return block
  }

  /// The registry copy for a free-text choice (`surfaces.json`
  /// `prompts.text`).
  private static func textPrompt(for mode: ReplyMode) -> RegistryTextPrompt {
    let id: RegistryPromptID = mode == .sendBack ? .sendBackReview : .conversationOther
    return RegistryPrompts.text[id]
      ?? RegistryTextPrompt(id: id, title: "", placeholder: "", confirmTitle: RegistryPrompts.errorConfirmTitle)
  }

  /// Acceptance (the AGENT-done bar, distinct from the task's own status) and
  /// assignee. READ-ONLY here, per the plan: these are mostly agent-authored,
  /// and a human override is a separate decision from showing what's there.
  /// Nil when neither is set, so an ordinary conversation gains no chrome.
  private func metaRow() -> NSView? {
    var lines: [String] = []
    if let acceptance = convo.acceptance, !acceptance.isEmpty {
      lines.append(String(localized: "Done when: \(acceptance)",
                          comment: "SeptenaKit: conversation acceptance bar"))
    }
    if let assignee = convo.assignee {
      let who = switch assignee {
      case .me: RegistrySurfaces.provenanceSelfLabel
      case .local: String(localized: "On-device AI", comment: "SeptenaKit: conversation assignee")
      case .claude: String(localized: "Claude", comment: "SeptenaKit: conversation assignee") // septena-lint:allow registry-owned-literal
      }
      lines.append(String(localized: "Assigned to \(who)",
                          comment: "SeptenaKit: conversation assignee line"))
    }
    guard !lines.isEmpty else { return nil }
    let block = NSStackView()
    block.orientation = .vertical
    block.alignment = .leading
    block.spacing = 2
    for line in lines {
      let label = NSTextField(wrappingLabelWithString: line)
      label.font = SeptenaKitTheme.chip
      label.textColor = SeptenaKitTheme.inkSecondary
      label.isSelectable = true
      block.addArrangedSubview(label)
    }
    return block
  }

  /// Agent status with the human's stop while an agent owes the next move
  /// (Claude assigned or actively claimed, no open question, not terminal).
  /// Stopped: the backend refuses every agent write until Resume (ADR 0008).
  private func agentRow() -> NSView? {
    let stopped = convo.stoppedAt != nil
    guard convo.showsAgentStatus(at: DayClock.appNow) else { return nil }
    let text = stopped
      ? RegistrySurfaces.conversationStopped
      : convo.isClaimed(at: DayClock.appNow)
        ? RegistrySurfaces.conversationWorking
        : RegistrySurfaces.conversationWaiting
    let label = NSTextField(labelWithString: text)
    label.font = SeptenaKitTheme.chip
    label.textColor = SeptenaKitTheme.inkSecondary
    let title = stopped
      ? RegistryActions.title(.taskConversationStop, .active)
      : RegistryActions.title(.taskConversationStop)
    let button = NSButton(title: title, target: self, action: #selector(toggleStopped))
    button.bezelStyle = .rounded
    button.controlSize = .small
    let row = NSStackView(views: [label, button])
    row.orientation = .horizontal
    row.alignment = .centerY
    row.spacing = 8
    return row
  }

  /// Agent finished and asked the human to verify (`needs_verify`, #87).
  /// Open: the agent prompt with Accept (marks the task done) and Send back
  /// (appends a user turn with a note and reopens the conversation for the
  /// agent). Accepted: one quiet line.
  private func reviewBlock() -> NSView {
    let note = convo.endStateNote?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard isTaskOpen else {
      let block = NSStackView()
      block.orientation = .vertical
      block.alignment = .leading
      block.spacing = 2
      block.addArrangedSubview(row(symbol: "checkmark.seal.fill", tint: .systemGreen,
                                   text: RegistrySurfaces.agentPromptAcceptedLabel,
                                   font: SeptenaKitTheme.taskTitle,
                                   ink: SeptenaKitTheme.inkPrimary))
      if !note.isEmpty {
        let detail = KitCodeAwareTextView.make(
          text: note,
          font: SeptenaKitTheme.meta,
          ink: SeptenaKitTheme.inkSecondary
        )
        block.addArrangedSubview(detail)
        detail.widthAnchor.constraint(equalTo: block.widthAnchor).isActive = true
      }
      return block
    }

    let kicker = convo.reviewKicker(now: DayClock.appNow)
    let question = note.isEmpty
      ? RegistrySurfaces.agentPromptReviewFallback
      : note
    let accept = KitPromptChoiceButton(title: RegistryActions.title(.taskAcceptReview),
                                       primary: true) { [weak self] in
      self?.acceptReview()
    }
    let previewView: NSView? = taskID.flatMap { ReviewImagePicker.pick(for: $0) }.map { picked in
      let view = KitReviewImagePreviewView()
      view.configure(attachment: picked.attachment, extraCount: picked.extraCount)
      return view
    }
    // Accept first, Send back second: the same order on every surface.
    return promptBlock(kicker: kicker, question: question, preview: previewView, choices: [accept], freeText: .sendBack)
  }

  /// The conversation reached a terminal state. `wontDo` reads grey and
  /// neutral rather than red — deciding not to do something is a valid
  /// outcome, not a failure.
  private func terminalRow() -> NSView {
    let wontDo = convo.endState == .wontDo
    let autoVerified = convo.endState == .agentVerifiedDone
    let heading = wontDo
      ? String(localized: "Won't do", comment: "SeptenaKit: conversation end state")
      : autoVerified
        ? RegistryReviewRow.historyAutoVerified
        : String(localized: "Resolved", comment: "SeptenaKit: conversation end state")
    let block = NSStackView()
    block.orientation = .vertical
    block.alignment = .leading
    block.spacing = 2
    block.addArrangedSubview(row(symbol: wontDo ? "xmark.circle" : "checkmark.seal.fill",
                                 tint: wontDo ? SeptenaKitTheme.iconMuted : .systemGreen,
                                 text: heading, font: SeptenaKitTheme.taskTitle,
                                 ink: SeptenaKitTheme.inkPrimary))
    if let receipt = convo.verificationReceipt, autoVerified {
      let lines = [
        "\(RegistryReviewRow.historyReceiptProducer): \(receipt.producer)",
        "\(RegistryReviewRow.historyReceiptVerifier): \(receipt.verifier)",
        "\(RegistryReviewRow.historyReceiptCheck): \(receipt.check)",
        "\(RegistryReviewRow.historyReceiptEvidence): \(receipt.evidence)",
        "\(RegistryReviewRow.historyReceiptRollback): \(receipt.rollback)",
      ].joined(separator: "\n")
      let detail = NSTextField(wrappingLabelWithString: lines)
      detail.font = SeptenaKitTheme.meta
      detail.textColor = SeptenaKitTheme.inkSecondary
      detail.isSelectable = true
      block.addArrangedSubview(detail)
    } else if let note = convo.endStateNote, !note.isEmpty {
      let detail = KitCodeAwareTextView.make(
        text: note,
        font: SeptenaKitTheme.meta,
        ink: SeptenaKitTheme.inkSecondary
      )
      block.addArrangedSubview(detail)
      detail.widthAnchor.constraint(equalTo: block.widthAnchor).isActive = true
    }
    return block
  }

  /// What the agent produced. Selectable on purpose — an artifact is usually
  /// meant to be copied out. Refs that are links render as buttons.
  private func artifactBlock(_ artifact: ConvoArtifact) -> NSView {
    let heading = NSTextField(labelWithString: artifact.title)
    heading.font = NSFont.systemFont(ofSize: SeptenaTypeScale.size(.body), weight: .medium)
    heading.textColor = SeptenaKitTheme.inkPrimary
    heading.isSelectable = true

    let block = NSStackView(views: [heading])
    block.orientation = .vertical
    block.alignment = .leading
    block.spacing = 6
    block.edgeInsets = NSEdgeInsets(top: 10, left: 10, bottom: 10, right: 10)
    if !artifact.body.isEmpty {
      let body = KitCodeAwareTextView.make(
        text: artifact.body,
        font: SeptenaKitTheme.meta,
        ink: SeptenaKitTheme.inkPrimary
      )
      block.addArrangedSubview(body)
      body.widthAnchor.constraint(equalTo: block.widthAnchor, constant: -20).isActive = true
    }
    if let refs = artifact.refs, !refs.isEmpty {
      for ref in refs {
        if let link = TaskRefRows.artifactLink(ref) {
          block.addArrangedSubview(urlLinkButton(title: link.title, symbol: link.sfSymbol, url: link.url))
        } else {
          let line = NSTextField(wrappingLabelWithString: ref)
          line.font = SeptenaKitTheme.chip
          line.textColor = SeptenaKitTheme.inkSecondary
          line.isSelectable = true
          block.addArrangedSubview(line)
        }
      }
    }
    block.wantsLayer = true
    block.layer?.cornerRadius = 12
    block.layer?.cornerCurve = .continuous
    block.layer?.backgroundColor = SeptenaKitTheme.chipFill.cgColor
    return block
  }

  private func issueLinkButton(_ issue: TaskRefRow) -> NSButton? {
    guard let link = issue.link else { return nil }
    let button = urlLinkButton(title: RegistryTaskReferences.open(name: issue.title),
                               symbol: issue.sfSymbol, url: link)
    button.toolTip = link.absoluteString
    return button
  }

  private func urlLinkButton(title: String, symbol: String, url: URL) -> NSButton {
    let button = NSButton(title: title, target: nil, action: nil)
    button.bezelStyle = .rounded
    button.controlSize = .small
    button.refusesFirstResponder = true
    button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
    button.imagePosition = .imageLeading
    button.alignment = .left
    button.setAccessibilityLabel(title)
    button.target = KitHandoffOpener.shared
    button.action = #selector(KitHandoffOpener.open(_:))
    KitHandoffOpener.shared.register(url, for: button)
    return button
  }

  /// The human last mile. A real button when there's somewhere to go, plain
  /// text when there isn't — never a button that does nothing.
  private func handoffView(_ handoff: ConvoHandoff) -> NSView {
    guard let url = Self.actionURL(handoff) else {
      return row(symbol: Self.actionSymbol(handoff.actionType),
                 tint: SeptenaKitTheme.inkSecondary,
                 text: handoff.instruction, font: SeptenaKitTheme.taskTitle,
                 ink: SeptenaKitTheme.inkPrimary)
    }
    let button = NSButton(title: handoff.instruction, target: nil, action: nil)
    button.bezelStyle = .rounded
    button.image = NSImage(systemSymbolName: Self.actionSymbol(handoff.actionType),
                           accessibilityDescription: nil)
    button.imagePosition = .imageLeading
    button.alignment = .left
    button.setAccessibilityLabel(handoff.instruction)
    // A local closure would need a stored target; a tiny action shim keeps the
    // button honest without another stored property per handoff.
    button.target = KitHandoffOpener.shared
    button.action = #selector(KitHandoffOpener.open(_:))
    KitHandoffOpener.shared.register(url, for: button)
    return button
  }

  /// Same mapping as `ConversationCard.actionURL` — kept identical so a
  /// handoff behaves the same in both shells.
  static func actionURL(_ handoff: ConvoHandoff) -> URL? {
    guard let payload = handoff.payload, !payload.isEmpty else { return nil }
    switch handoff.actionType {
    case .openURL: return URL(string: payload)
    case .compose: return URL(string: "mailto:\(payload)")
    case .call: return URL(string: "tel:\(payload)")
    case .none: return nil
    }
  }

  static func actionSymbol(_ type: ConvoHandoff.ActionType) -> String {
    switch type {
    case .openURL: return "arrow.up.right.square"
    case .compose: return "envelope"
    case .call: return "phone"
    case .none: return "hand.point.right"
    }
  }

  // MARK: - Derived

  /// The question awaiting an answer, if the last turn is one.
  private var openQuestion: ConvoTurn? {
    guard convo.hasOpenProviderQuestion else { return nil }
    return convo.thread.last
  }

  // MARK: - Actions

  private func openReply(_ mode: ReplyMode) {
    replyMode = mode
    rebuild()
    focusReply()
  }

  /// The field takes the keyboard and scrolls into view once laid out.
  private func focusReply() {
    window?.makeFirstResponder(replyBox.textView)
    DispatchQueue.main.async { [weak self] in
      guard let self, self.replyBox.superview != nil else { return }
      self.replyBox.scrollToVisible(self.replyBox.bounds)
    }
  }

  private func cancelReply() {
    closeReply()
    rebuild()
  }

  /// Clear the field and its draft, and hand the keyboard back first: the
  /// rebuild that follows pulls the field out of the view tree.
  private func closeReply() {
    replyMode = .none
    replyBox.text = ""
    if let taskID { Self.drafts[taskID] = nil }
    onEndReply?()
  }

  /// Keep the shown task's half-typed reply before another task replaces it.
  private func stashDraft() {
    guard let taskID else { return }
    let text = replyBox.text
    if replyMode != .none, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      Self.drafts[taskID] = (replyMode, text)
    } else {
      Self.drafts[taskID] = nil
    }
  }

  private func submitReply(_ text: String) {
    switch replyMode {
    case .other: submitOther(text)
    case .sendBack: submitSendBack(text)
    case .none: break
    }
  }

  // MARK: Answering (docs/AGENT_QUESTIONS_SPEC.md §4)

  private func tapOption(_ label: String, question: ConvoQuestion, turn: ConvoTurn) {
    guard var flow else { return }
    if question.multiSelect {
      flow.toggle(label)
    } else if flow.tapSends {
      hold([ConvoAnswer(chosen: [label])], turn: turn)
      return
    } else {
      flow.pick(label)
    }
    self.flow = flow
    rebuild()
  }

  private func submitOther(_ text: String) {
    guard let open = openQuestion, var flow else { return }
    closeReply()
    if flow.tapSends {
      hold([ConvoAnswer(chosen: [], otherText: text)], turn: open)
      return
    }
    flow.answerOther(text)
    self.flow = flow
    rebuild()
  }

  private func goToStep(_ index: Int) {
    guard var flow else { return }
    if replyMode == .other { closeReply() }
    flow.go(to: index)
    self.flow = flow
    rebuild()
  }

  private func advanceFlow() {
    guard var flow else { return }
    flow.advance()
    self.flow = flow
    rebuild()
  }

  private func cancelSubmitStep() {
    guard var flow else { return }
    flow.cancelSubmit()
    self.flow = flow
    rebuild()
  }

  /// One single-select question: the tap is the answer, held for the undo
  /// window with "Answered" and Undo in the snackbar.
  private func hold(_ answers: [ConvoAnswer], turn: ConvoTurn) {
    guard let taskID else { return }
    let answer = turn.answerTurn(answers)
    AgentAnswerHold.shared.hold(answer, taskID: taskID)
    onShowToast?(RegistrySurfaces.agentPromptAnsweredToast) { [weak self] in
      self?.undoHeld(answer)
    }
    rebuild()
  }

  private func undoHeld(_ answer: ConvoTurn) {
    guard let taskID else { return }
    AgentAnswerHold.shared.undo(answer, taskID: taskID)
    rebuild()
  }

  /// The Submit step is the review: Submit writes at once, no undo window.
  private func submitAnswers() {
    guard let taskID, let open = openQuestion, let flow, flow.canSubmit else { return }
    AgentAnswerHold.shared.flush()
    AgentAnswerHold.write(open.answerTurn(flow.answers), taskID: taskID)
    self.flow = nil
    convo = mutator.conversation(id: taskID) ?? convo
    rebuild()
    onAppend?()
  }

  @objc private func toggleStopped() {
    guard let taskID else { return }
    mutator.setConvoStopped(id: taskID, convo.stoppedAt == nil)
    convo = mutator.conversation(id: taskID) ?? convo
    rebuild()
  }

  private func acceptReview() {
    guard let taskID else { return }
    TaskUndo.acceptReview(id: taskID, mutator: mutator)
    convo = mutator.conversation(id: taskID) ?? convo
    isTaskOpen = false
    if replyMode == .sendBack {
      replyMode = .none
      replyBox.text = ""
      Self.drafts[taskID] = nil
    }
    rebuild()
    onAppend?()
  }

  private func submitSendBack(_ text: String) {
    guard let taskID else { return }
    closeReply()
    let before = convo
    mutator.sendBackConvo(id: taskID, note: text)
    let after = mutator.conversation(id: taskID) ?? before
    TaskUndo.recordSendBack(id: taskID, before: before, after: after, mutator: mutator)
    convo = after
    rebuild()
    onAppend?()
  }

  /// `seq: 0` is deliberate — `appendConvoTurn` assigns the real sequence
  /// (`nextSeq`), so the shell never guesses at ordering.
  private func append(_ turn: ConvoTurn) {
    guard let taskID else { return }
    mutator.appendConvoTurn(id: taskID, turn)
    // Answering a card is a user gesture: it stamps the fade clock
    // (docs/TASK_FADE_SPEC.md §3).
    mutator.touch(id: taskID)
    convo = mutator.conversation(id: taskID) ?? convo
    rebuild()
    onAppend?()
  }
}

/// One option row of the question card: its number, the label with the
/// Recommended mark, and the description under it in secondary ink. A
/// checkbox leads it on a multi-select question. The whole row is the click
/// target; it refuses first responder like every choice here.
@MainActor
final class KitQuestionOptionRow: NSView {
  private let onPress: () -> Void
  private let chosen: Bool
  var isEnabled = true {
    didSet { alphaValue = isEnabled || chosen ? 1 : 0.55 }
  }

  init(number: Int, option: ConvoQuestionOption, multiSelect: Bool, chosen: Bool,
       onPress: @escaping () -> Void) {
    self.onPress = onPress
    self.chosen = chosen
    super.init(frame: .zero)
    translatesAutoresizingMaskIntoConstraints = false
    wantsLayer = true
    layer?.cornerRadius = 8
    layer?.cornerCurve = .continuous
    layer?.backgroundColor = (chosen
      ? SeptenaKitTheme.listSelectionFill(emphasized: true)
      : SeptenaKitTheme.chipFill).cgColor

    let lead: NSView
    if multiSelect {
      let box = NSImageView()
      box.image = NSImage(systemSymbolName: chosen ? "checkmark.square.fill" : "square",
                          accessibilityDescription: nil)
      box.contentTintColor = chosen ? .controlAccentColor : SeptenaKitTheme.inkSecondary
      box.kitA11yIgnore()
      lead = box
    } else {
      let digit = NSTextField(labelWithString: "\(number)")
      digit.font = SeptenaKitTheme.meta
      digit.textColor = SeptenaKitTheme.inkSecondary
      lead = digit
    }
    lead.setContentHuggingPriority(.required, for: .horizontal)
    lead.setContentCompressionResistancePriority(.required, for: .horizontal)

    let title = NSTextField(wrappingLabelWithString: option.label)
    title.font = SeptenaKitTheme.taskTitle
    title.textColor = SeptenaKitTheme.inkPrimary
    var titleViews: [NSView] = [title]
    if option.recommended == true {
      let mark = NSTextField(labelWithString: RegistrySurfaces.agentPromptRecommendedLabel)
      mark.font = SeptenaKitTheme.chip
      mark.textColor = SeptenaKitTheme.inkSecondary
      mark.setContentHuggingPriority(.required, for: .horizontal)
      titleViews.append(mark)
    }
    let titleLine = NSStackView(views: titleViews)
    titleLine.orientation = .horizontal
    titleLine.alignment = .firstBaseline
    titleLine.spacing = 6

    let text = NSStackView(views: [titleLine])
    text.orientation = .vertical
    text.alignment = .leading
    text.spacing = 2
    if let detail = option.description, !detail.isEmpty {
      let detailLabel = NSTextField(wrappingLabelWithString: detail)
      detailLabel.font = SeptenaKitTheme.meta
      detailLabel.textColor = SeptenaKitTheme.inkSecondary
      text.addArrangedSubview(detailLabel)
    }

    let line = NSStackView(views: [lead, text])
    line.orientation = .horizontal
    line.alignment = .firstBaseline
    line.spacing = 8
    line.translatesAutoresizingMaskIntoConstraints = false
    addSubview(line)
    NSLayoutConstraint.activate([
      line.topAnchor.constraint(equalTo: topAnchor, constant: 7),
      line.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -7),
      line.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
      line.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -10),
    ])

    setAccessibilityElement(true)
    setAccessibilityRole(.button)
    var spoken = option.label
    if option.recommended == true { spoken += ", \(RegistrySurfaces.agentPromptRecommendedLabel)" }
    if let detail = option.description, !detail.isEmpty { spoken += ", \(detail)" }
    setAccessibilityLabel(spoken)
    setAccessibilitySelected(chosen)
  }

  required init?(coder: NSCoder) { fatalError("KitQuestionOptionRow is code-only") }

  // Labels inside must not take the click: the row is the target.
  override func hitTest(_ point: NSPoint) -> NSView? {
    frame.contains(point) ? self : nil
  }

  // Take the click so the release comes back here.
  override func mouseDown(with event: NSEvent) {}

  override func mouseUp(with event: NSEvent) {
    guard isEnabled, bounds.contains(convert(event.locationInWindow, from: nil)) else { return }
    onPress()
  }

  override func accessibilityPerformPress() -> Bool {
    guard isEnabled else { return false }
    onPress()
    return true
  }
}

/// One choice of an agent prompt: a full-width push button with a closure.
/// At most one per prompt is primary — the accent bezel, never a Return key
/// equivalent, which would answer Return anywhere in the window.
@MainActor
final class KitPromptChoiceButton: NSButton {
  private let onPress: () -> Void

  init(title: String, primary: Bool = false, onPress: @escaping () -> Void) {
    self.onPress = onPress
    super.init(frame: .zero)
    self.title = title
    bezelStyle = .rounded
    controlSize = .small
    if primary { bezelColor = .controlAccentColor }
    // Keyboard focus stays with the list and the fields (CLAUDE.md: Space
    // must never fire a button in a selected row).
    refusesFirstResponder = true
    setContentHuggingPriority(.defaultLow, for: .horizontal)
    target = self
    action = #selector(pressed)
  }

  required init?(coder: NSCoder) { fatalError("KitPromptChoiceButton is code-only") }

  @objc private func pressed() { onPress() }
}

/// "Tell the agent instead": a multi-line wrapping field that grows to about
/// six lines, with Cancel and a primary send button under it. Copy comes from
/// a registry text prompt. ⌘↩ sends (through the window, see
/// `KitConversationView.handleCommandReturn`, and here as a fallback); Escape
/// cancels; Return types a new line.
@MainActor
final class KitPromptReplyBox: NSView, NSTextViewDelegate {
  let textView: NSTextView
  private let scroll: NSScrollView
  private let placeholder = KitPassThroughLabel(labelWithString: "")
  private let sendButton = NSButton()
  private let cancelButton = NSButton()
  private var scrollHeight: NSLayoutConstraint!
  private static let maxLines: CGFloat = 6
  private static let minLines: CGFloat = 2

  var onSend: ((String) -> Void)?
  var onCancel: (() -> Void)?
  var onHeightChange: (() -> Void)?

  override init(frame frameRect: NSRect) {
    scroll = NSTextView.scrollableTextView()
    // swiftlint:disable:next force_cast
    textView = scroll.documentView as! NSTextView
    super.init(frame: frameRect)

    scroll.borderType = .bezelBorder
    scroll.hasVerticalScroller = true
    scroll.autohidesScrollers = true
    scroll.translatesAutoresizingMaskIntoConstraints = false

    textView.font = SeptenaKitTheme.taskTitle
    textView.textColor = SeptenaKitTheme.inkPrimary
    textView.isRichText = false
    textView.importsGraphics = false
    textView.allowsUndo = true
    textView.isAutomaticQuoteSubstitutionEnabled = false
    textView.textContainerInset = NSSize(width: 2, height: 5)
    textView.delegate = self

    placeholder.font = SeptenaKitTheme.taskTitle
    placeholder.textColor = .placeholderTextColor
    placeholder.lineBreakMode = .byTruncatingTail
    placeholder.translatesAutoresizingMaskIntoConstraints = false
    placeholder.kitA11yIgnore()

    cancelButton.bezelStyle = .rounded
    cancelButton.controlSize = .small
    cancelButton.refusesFirstResponder = true
    cancelButton.target = self
    cancelButton.action = #selector(cancelPressed)
    sendButton.bezelStyle = .rounded
    sendButton.controlSize = .small
    sendButton.bezelColor = .controlAccentColor
    sendButton.refusesFirstResponder = true
    sendButton.target = self
    sendButton.action = #selector(sendPressed)

    let actions = NSStackView()
    actions.setViews([cancelButton, sendButton], in: .trailing)
    actions.orientation = .horizontal
    actions.spacing = 6
    actions.translatesAutoresizingMaskIntoConstraints = false

    addSubview(scroll)
    addSubview(placeholder)
    addSubview(actions)
    scrollHeight = scroll.heightAnchor.constraint(equalToConstant: 44)
    NSLayoutConstraint.activate([
      scroll.topAnchor.constraint(equalTo: topAnchor),
      scroll.leadingAnchor.constraint(equalTo: leadingAnchor),
      scroll.trailingAnchor.constraint(equalTo: trailingAnchor),
      scrollHeight,
      placeholder.topAnchor.constraint(equalTo: scroll.topAnchor, constant: 6),
      placeholder.leadingAnchor.constraint(equalTo: scroll.leadingAnchor, constant: 8),
      placeholder.trailingAnchor.constraint(lessThanOrEqualTo: scroll.trailingAnchor, constant: -8),
      actions.topAnchor.constraint(equalTo: scroll.bottomAnchor, constant: 6),
      actions.leadingAnchor.constraint(equalTo: leadingAnchor),
      actions.trailingAnchor.constraint(equalTo: trailingAnchor),
      actions.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
    refreshState()
  }

  required init?(coder: NSCoder) { fatalError("KitPromptReplyBox is code-only") }

  var text: String {
    get { textView.string }
    set {
      textView.string = newValue
      refreshState()
    }
  }

  func configure(_ prompt: RegistryTextPrompt) {
    placeholder.stringValue = prompt.placeholder
    sendButton.title = prompt.confirmTitle
    cancelButton.title = RegistryPrompts.cancelTitle
    textView.setAccessibilityLabel(prompt.title)
    textView.setAccessibilityPlaceholderValue(prompt.placeholder)
  }

  /// Send the trimmed text. Empty does nothing.
  func submit() {
    let trimmed = textView.string.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    onSend?(trimmed)
  }

  @objc private func sendPressed() { submit() }
  @objc private func cancelPressed() { onCancel?() }

  override func layout() {
    super.layout()
    // The wrap width changes with the pane; the height follows it.
    updateHeight()
  }

  /// Grow with the text from two lines to six, then scroll.
  private func updateHeight() {
    guard let layoutManager = textView.layoutManager,
          let container = textView.textContainer else { return }
    layoutManager.ensureLayout(for: container)
    let used = layoutManager.usedRect(for: container).height
    let line = layoutManager.defaultLineHeight(for: SeptenaKitTheme.taskTitle)
    let chrome = textView.textContainerInset.height * 2 + 2
    let height = ceil(min(max(used, line * Self.minLines), line * Self.maxLines) + chrome)
    if abs(scrollHeight.constant - height) > 0.5 {
      scrollHeight.constant = height
      onHeightChange?()
    }
  }

  private func refreshState() {
    placeholder.isHidden = !textView.string.isEmpty
    sendButton.isEnabled = !textView.string
      .trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    updateHeight()
  }

  func textDidChange(_ notification: Notification) { refreshState() }

  func textView(_ textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
    switch commandSelector {
    case #selector(NSResponder.cancelOperation(_:)):
      // Deferred: cancelling pulls this view out of the tree.
      DispatchQueue.main.async { [weak self] in self?.onCancel?() }
      return true
    case #selector(NSResponder.insertNewline(_:)), NSSelectorFromString("noop:"):
      // Plain Return types a new line. ⌘↩ normally never gets here (the
      // window routes it first); this covers a host window that does not.
      guard NSApp.currentEvent?.modifierFlags.contains(.command) == true else { return false }
      DispatchQueue.main.async { [weak self] in self?.submit() }
      return true
    default:
      return false
    }
  }
}

/// A placeholder label that lets clicks through to the field under it.
private final class KitPassThroughLabel: NSTextField {
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

/// Opens a handoff's URL. A shared shim so each handoff button doesn't need a
/// stored owner just to carry one URL.
@MainActor
private final class KitHandoffOpener: NSObject {
  static let shared = KitHandoffOpener()
  private var urls: [ObjectIdentifier: URL] = [:]

  func register(_ url: URL, for button: NSButton) {
    urls[ObjectIdentifier(button)] = url
  }

  @objc func open(_ sender: NSButton) {
    guard let url = urls[ObjectIdentifier(sender)] else { return }
    NSWorkspace.shared.open(url)
  }
}
#endif
