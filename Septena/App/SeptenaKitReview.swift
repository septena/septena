#if os(macOS)
import AppKit
import SwiftData

// The decision-first Review row for the AppKit shell (docs/REVIEW_SPEC.md §2.1,
// #854, v2). Every group except Faded draws it inside `KitCardRowView` with NO
// leading checkbox:
// - Top pill strip: text-only agent pill, question header chip, urgent deadline
//   pill (`OverdueRed.nsColor`), and star glyph.
// - On Questions, the question is the headline (unwrapped) and the task title
//   moves to secondary context (or a tappable URL link), with full-width
//   tappable inline options and full-size Other… right on the row.
// - On Finished work, `endStateNote` leads when present, with artifact cue and
//   Accept / Send Back… below.
// - On Zone 2, the task title leads with Got It Back (Waiting), Resume
//   (Stopped), or issue link (Tracked).

@MainActor
final class KitReviewTaskCell: NSTableCellView {
  private let pillStack = NSStackView()
  private let titleLabel = NSTextField(wrappingLabelWithString: "")
  private let contextLabel = NSTextField(wrappingLabelWithString: "")
  private let metaLabel = NSTextField(labelWithString: "")
  private let linkButton = NSButton()
  private let artifactButton = NSButton()
  private let imagePreviewView = KitReviewImagePreviewView()
  private var link: TaskRefRow?
  private var bareURL: URL?
  private let acceptButton = NSButton()
  private let sendBackButton = NSButton()
  private let singleActionButton = NSButton()
  private let actionRow = NSStackView()
  private let optionsStack = NSStackView()
  private let rootStack = NSStackView()
  private var leadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!
  private var taskId: String = ""
  private var activeTurn: ConvoTurn?
  private var optionLabels: [String] = []
  private var singleActionKind: SingleAction?

  private enum SingleAction { case gotItBack, resume, openAnswer, retry }

  var onAccept: ((String) -> Void)?
  var onSendBack: ((String) -> Void)?
  var onQuickAnswer: ((String, ConvoTurn, String) -> Void)?
  var onGotItBack: ((String) -> Void)?
  var onResume: ((String) -> Void)?
  var onRetry: ((String) -> Void)?
  var onOpen: ((String) -> Void)?

  private static let innerPad: CGFloat = 14
  private static let verticalPad: CGFloat = 12
  private static let stackSpacing: CGFloat = 6

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    pillStack.orientation = .horizontal
    pillStack.alignment = .centerY
    pillStack.spacing = 6
    pillStack.setContentHuggingPriority(.required, for: .vertical)

    titleLabel.font = SeptenaKitTheme.taskTitle
    titleLabel.textColor = .labelColor
    titleLabel.lineBreakMode = .byWordWrapping
    titleLabel.maximumNumberOfLines = 0
    titleLabel.cell?.wraps = true
    titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    contextLabel.font = SeptenaKitTheme.meta
    contextLabel.textColor = SeptenaKitTheme.inkSecondary
    contextLabel.maximumNumberOfLines = RegistryReviewRow.contextMaxLines
    contextLabel.lineBreakMode = .byTruncatingTail
    contextLabel.cell?.truncatesLastVisibleLine = true
    contextLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    metaLabel.font = SeptenaKitTheme.meta
    metaLabel.textColor = SeptenaKitTheme.inkSecondary
    metaLabel.lineBreakMode = .byTruncatingTail
    metaLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    linkButton.isBordered = false
    linkButton.bezelStyle = .inline
    linkButton.font = SeptenaKitTheme.chip
    linkButton.contentTintColor = .linkColor
    linkButton.imagePosition = .imageLeading
    linkButton.lineBreakMode = .byTruncatingMiddle
    linkButton.target = self
    linkButton.action = #selector(linkTapped)
    linkButton.refusesFirstResponder = true
    linkButton.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    artifactButton.isBordered = false
    artifactButton.bezelStyle = .inline
    artifactButton.font = SeptenaKitTheme.meta
    artifactButton.contentTintColor = SeptenaKitTheme.inkSecondary
    artifactButton.image = NSImage(systemSymbolName: RegistryIcons.sfSymbol(for: "reference.file"), accessibilityDescription: nil)
    artifactButton.imagePosition = .imageLeading
    artifactButton.lineBreakMode = .byTruncatingTail
    artifactButton.target = self
    artifactButton.action = #selector(openTapped)
    artifactButton.refusesFirstResponder = true

    acceptButton.title = RegistryActions.title(.taskAcceptReview)
    acceptButton.bezelStyle = .rounded
    acceptButton.controlSize = .regular
    acceptButton.bezelColor = AppearancePreferences.shared.accentNSColor
    acceptButton.target = self
    acceptButton.action = #selector(acceptTapped)
    acceptButton.refusesFirstResponder = true

    sendBackButton.title = RegistryActions.title(.taskSendBackReview)
    sendBackButton.bezelStyle = .rounded
    sendBackButton.controlSize = .regular
    sendBackButton.target = self
    sendBackButton.action = #selector(sendBackTapped)
    sendBackButton.refusesFirstResponder = true

    singleActionButton.bezelStyle = .rounded
    singleActionButton.controlSize = .regular
    singleActionButton.target = self
    singleActionButton.action = #selector(singleActionTapped)
    singleActionButton.refusesFirstResponder = true

    actionRow.setViews([acceptButton, sendBackButton, singleActionButton], in: .leading)
    actionRow.orientation = .horizontal
    actionRow.alignment = .centerY
    actionRow.spacing = 6
    actionRow.detachesHiddenViews = true

    optionsStack.orientation = .vertical
    optionsStack.alignment = .leading
    optionsStack.spacing = 6
    optionsStack.translatesAutoresizingMaskIntoConstraints = false

    imagePreviewView.isHidden = true
    imagePreviewView.onOpenTask = { [weak self] in
      guard let self else { return }
      self.onOpen?(self.taskId)
    }

    rootStack.orientation = .vertical
    rootStack.alignment = .leading
    rootStack.spacing = Self.stackSpacing
    rootStack.detachesHiddenViews = true
    rootStack.translatesAutoresizingMaskIntoConstraints = false
    for v in [pillStack, titleLabel, contextLabel, metaLabel, linkButton, artifactButton, imagePreviewView, actionRow, optionsStack] {
      rootStack.addArrangedSubview(v)
    }
    addSubview(rootStack)

    leadingConstraint = rootStack.leadingAnchor.constraint(
      equalTo: leadingAnchor,
      constant: KitCardRowView.horizontalInset + Self.innerPad)
    trailingConstraint = rootStack.trailingAnchor.constraint(
      equalTo: trailingAnchor,
      constant: -(KitCardRowView.horizontalInset + Self.innerPad))

    NSLayoutConstraint.activate([
      leadingConstraint,
      trailingConstraint,
      rootStack.topAnchor.constraint(equalTo: topAnchor, constant: Self.verticalPad),
      imagePreviewView.widthAnchor.constraint(equalTo: rootStack.widthAnchor),
      optionsStack.widthAnchor.constraint(equalTo: rootStack.widthAnchor),
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitReviewTaskCell is code-only") }

  override func prepareForReuse() {
    super.prepareForReuse()
    imagePreviewView.reset()
  }

  override func layout() {
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    leadingConstraint.constant = inset + Self.innerPad
    trailingConstraint.constant = -(inset + Self.innerPad)
    let width = Self.textWidth(for: bounds.width)
    titleLabel.preferredMaxLayoutWidth = width
    contextLabel.preferredMaxLayoutWidth = width
    super.layout()
  }

  func configure(with task: SeptenaTask, group: ReviewGroup, contextText: String?,
                 link: TaskRefRow? = nil) {
    taskId = task.id
    self.link = link
    self.bareURL = nil
    self.activeTurn = nil
    self.optionLabels = []
    self.singleActionKind = nil

    let content = ReviewRowContent(task: task, group: group)
    let inlineQ = Self.inlineQuestion(for: task, group: group)
    let decisionHeadline = Self.decisionHeadline(for: task, group: group, content: content)
    let titleURL = link == nil && decisionHeadline != nil ? Self.titleURL(for: task) : nil
    self.bareURL = titleURL?.url

    let accent = AppearancePreferences.shared.accentNSColor
    acceptButton.bezelColor = accent

    // Top pill strip (text-only agent pill, question header, urgent deadline, star).
    for view in pillStack.arrangedSubviews { pillStack.removeArrangedSubview(view); view.removeFromSuperview() }
    if let agent = Self.agentPillLabel(for: task, group: group) {
      pillStack.addArrangedSubview(Self.makePill(text: agent, textColor: SeptenaKitTheme.inkSecondary,
                                                 bgColor: NSColor.labelColor.withAlphaComponent(0.06)))
    }
    if let header = inlineQ?.question.header, !header.isEmpty {
      pillStack.addArrangedSubview(Self.makePill(text: header, textColor: accent,
                                                 bgColor: accent.withAlphaComponent(0.12)))
    }
    if let deadline = Self.urgentDeadlineLabel(for: task) {
      pillStack.addArrangedSubview(Self.makePill(text: deadline, textColor: OverdueRed.nsColor,
                                                 bgColor: OverdueRed.nsColor.withAlphaComponent(0.12)))
    }
    if task.starred {
      let star = NSImageView(image: NSImage(systemSymbolName: RegistryIcons.sfSymbol(for: "action.star", on: true), accessibilityDescription: nil) ?? NSImage())
      star.contentTintColor = SeptenaKitTheme.todayAccent
      star.symbolConfiguration = .init(pointSize: 10, weight: .regular)
      pillStack.addArrangedSubview(star)
    }
    pillStack.isHidden = pillStack.arrangedSubviews.isEmpty

    // Headline + secondary line.
    titleLabel.stringValue = decisionHeadline ?? task.title
    titleLabel.maximumNumberOfLines = decisionHeadline != nil ? 0 : 2
    titleLabel.lineBreakMode = decisionHeadline != nil ? .byWordWrapping : .byTruncatingTail

    let secondary: String? = {
      if decisionHeadline != nil {
        if titleURL != nil { return nil }
        let t = task.title.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
      }
      return content.context
    }()
    contextLabel.stringValue = secondary ?? ""
    contextLabel.isHidden = secondary == nil
    contextLabel.maximumNumberOfLines = decisionHeadline != nil ? 1 : RegistryReviewRow.contextMaxLines
    contextLabel.lineBreakMode = decisionHeadline != nil ? .byTruncatingMiddle : .byTruncatingTail

    // Meta line (plus Waiting check-back date).
    let meta = Self.metaLine(task: task, group: group, contextText: contextText, content: content)
    metaLabel.stringValue = meta ?? ""
    metaLabel.isHidden = meta == nil

    // Tappable ref link or bare URL link.
    if let link {
      linkButton.title = link.title
      linkButton.image = NSImage(systemSymbolName: link.sfSymbol, accessibilityDescription: nil)
      linkButton.toolTip = link.link?.absoluteString
      linkButton.isHidden = false
    } else if let titleURL {
      linkButton.title = titleURL.label
      linkButton.image = NSImage(systemSymbolName: RegistryIcons.sfSymbol(for: "reference.other"), accessibilityDescription: nil)
      linkButton.toolTip = titleURL.url.absoluteString
      linkButton.isHidden = false
    } else {
      linkButton.isHidden = true
    }

    // Finished work artifact cue.
    if group == .finished, let artifact = task.conversation.artifact, !artifact.title.isEmpty {
      artifactButton.title = artifact.title
      artifactButton.isHidden = false
    } else {
      artifactButton.isHidden = true
    }

    // Finished work attached image preview (between note and Accept, #1915).
    if group == .finished, let picked = ReviewImagePicker.pick(for: task.id) {
      imagePreviewView.configure(attachment: picked.attachment, extraCount: picked.extraCount)
      imagePreviewView.isHidden = false
    } else {
      imagePreviewView.reset()
      imagePreviewView.isHidden = true
    }

    // Inline actions.
    for view in optionsStack.arrangedSubviews { optionsStack.removeArrangedSubview(view); view.removeFromSuperview() }
    optionsStack.isHidden = true
    acceptButton.isHidden = true
    sendBackButton.isHidden = true
    singleActionButton.isHidden = true
    actionRow.isHidden = true

    if group == .finished {
      acceptButton.isHidden = false
      sendBackButton.isHidden = false
      actionRow.isHidden = false
    } else if let inlineQ {
      activeTurn = inlineQ.turn
      optionLabels = inlineQ.question.options.map(\.label)
      let held = AgentAnswerHold.shared.heldAnswer(taskID: task.id, replyTo: inlineQ.turn.seq)
      let heldLabel = held?.answers?.first?.chosen.first ?? held?.chosen
      for (idx, opt) in inlineQ.question.options.enumerated() {
        let isPicked = heldLabel == opt.label
        let isProminent = isPicked || (held == nil && opt.recommended == true)
        let btn = Self.makeOptionButton(option: opt, isProminent: isProminent, isPicked: isPicked,
                                        tag: idx, target: self, action: #selector(optionTapped(_:)))
        btn.isEnabled = held == nil
        optionsStack.addArrangedSubview(btn)
        btn.widthAnchor.constraint(equalTo: optionsStack.widthAnchor).isActive = true
      }
      if held == nil, let otherTitle = RegistryPrompts.text[.conversationOther]?.title {
        let otherBtn = Self.makeOtherButton(title: otherTitle, target: self, action: #selector(openTapped))
        optionsStack.addArrangedSubview(otherBtn)
        otherBtn.widthAnchor.constraint(equalTo: optionsStack.widthAnchor).isActive = true
      }
      optionsStack.isHidden = false
    } else if group == .questions {
      singleActionKind = .openAnswer
      singleActionButton.title = RegistrySurfaces.agentPromptSubmitTitle
      singleActionButton.bezelColor = accent
      singleActionButton.isHidden = false
      actionRow.isHidden = false
    } else if group == .failed {
      singleActionKind = .retry
      singleActionButton.title = RegistryAgentAccess.Runs.tryAgain
      singleActionButton.bezelColor = accent
      singleActionButton.isHidden = false
      actionRow.isHidden = false
    } else if group == .waiting {
      singleActionKind = .gotItBack
      singleActionButton.title = RegistryActions.title(.taskGotItBack)
      singleActionButton.bezelColor = nil
      singleActionButton.isHidden = false
      actionRow.isHidden = false
    } else if group == .stopped {
      singleActionKind = .resume
      singleActionButton.title = RegistryActions.title(.taskConversationStop, .active)
      singleActionButton.bezelColor = nil
      singleActionButton.isHidden = false
      actionRow.isHidden = false
    }

    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    setAccessibilityLabel([titleLabel.stringValue, secondary, meta].compactMap { $0 }.joined(separator: ". "))
  }

  /// A level offer (ADR 0098, docs/REVIEW_SPEC.md §2.3): the row with no task
  /// behind it. Its own reuse identifier, so the parts a task row hides or
  /// retitles never leak in.
  func configure(with offer: LevelOffer) {
    guard let copy = offer.copy else { return }
    taskId = offer.id
    acceptButton.title = RegistryAgentAccess.Offer.allow
    acceptButton.bezelColor = AppearancePreferences.shared.accentNSColor
    sendBackButton.title = RegistryAgentAccess.Offer.dismiss
    titleLabel.stringValue = copy.record
    titleLabel.maximumNumberOfLines = 2
    contextLabel.stringValue = copy.next
    contextLabel.maximumNumberOfLines = LevelOffer.contextMaxLines
    metaLabel.stringValue = copy.now
    imagePreviewView.reset()
    for view in [pillStack, linkButton, artifactButton, imagePreviewView, singleActionButton, optionsStack] as [NSView] {
      view.isHidden = true
    }
    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    setAccessibilityLabel([copy.record, copy.next, copy.now].joined(separator: ". "))
  }

  static func height(for offer: LevelOffer, width: CGFloat) -> CGFloat {
    guard let copy = offer.copy else { return SeptenaKitTheme.rowHeight }
    let w = textWidth(for: width)
    return verticalPad
      + textHeight(copy.record, font: SeptenaKitTheme.taskTitle, width: w, maxLines: 2)
      + stackSpacing + textHeight(copy.next, font: SeptenaKitTheme.meta, width: w, maxLines: LevelOffer.contextMaxLines)
      + stackSpacing + metaLineHeight
      + stackSpacing + buttonRowHeight
      + verticalPad
  }

  override func accessibilityChildren() -> [Any]? {
    var children: [Any] = []
    if !linkButton.isHidden { children.append(linkButton) }
    if !artifactButton.isHidden { children.append(artifactButton) }
    if !imagePreviewView.isHidden { children.append(imagePreviewView) }
    if !actionRow.isHidden {
      if !acceptButton.isHidden { children.append(acceptButton) }
      if !sendBackButton.isHidden { children.append(sendBackButton) }
      if !singleActionButton.isHidden { children.append(singleActionButton) }
    }
    if !optionsStack.isHidden { children.append(contentsOf: optionsStack.arrangedSubviews) }
    return children
  }

  @objc private func linkTapped() {
    if let link { TaskRefActions.open(link, navigation: nil); return }
    if let bareURL { NSWorkspace.shared.open(bareURL) }
  }

  @objc private func openTapped() { onOpen?(taskId) }
  @objc private func acceptTapped() { onAccept?(taskId) }
  @objc private func sendBackTapped() { onSendBack?(taskId) }

  @objc private func singleActionTapped() {
    switch singleActionKind {
    case .gotItBack: onGotItBack?(taskId)
    case .resume: onResume?(taskId)
    case .openAnswer: onOpen?(taskId)
    case .retry: onRetry?(taskId)
    case .none: break
    }
  }

  @objc private func optionTapped(_ sender: NSButton) {
    guard let turn = activeTurn, sender.tag >= 0, sender.tag < optionLabels.count else { return }
    onQuickAnswer?(taskId, turn, optionLabels[sender.tag])
  }

  // MARK: - Helpers

  private static func makePill(text: String, textColor: NSColor, bgColor: NSColor) -> NSView {
    let label = NSTextField(labelWithString: text)
    label.font = NSFont.systemFont(ofSize: 11, weight: .medium)
    label.textColor = textColor
    label.translatesAutoresizingMaskIntoConstraints = false
    let container = NSView()
    container.wantsLayer = true
    container.layer?.backgroundColor = bgColor.cgColor
    container.layer?.cornerRadius = 9
    container.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(label)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 7),
      label.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -7),
      label.topAnchor.constraint(equalTo: container.topAnchor, constant: 2),
      label.bottomAnchor.constraint(equalTo: container.bottomAnchor, constant: -2),
    ])
    return container
  }

  private static func makeOptionButton(
    option: ConvoQuestionOption, isProminent: Bool, isPicked: Bool,
    tag: Int, target: AnyObject, action: Selector
  ) -> NSButton {
    let btn = NSButton(title: "", target: target, action: action)
    btn.tag = tag
    btn.isBordered = false
    btn.wantsLayer = true
    btn.refusesFirstResponder = true
    btn.layer?.cornerRadius = 9
    btn.layer?.borderWidth = 1
    let accent = AppearancePreferences.shared.accentNSColor
    btn.layer?.backgroundColor = (isProminent
      ? accent.withAlphaComponent(0.16)
      : NSColor.labelColor.withAlphaComponent(0.05)).cgColor
    btn.layer?.borderColor = (isProminent
      ? accent.withAlphaComponent(0.45)
      : NSColor.labelColor.withAlphaComponent(0.09)).cgColor

    let titleText = NSMutableAttributedString(
      string: option.label,
      attributes: [
        .font: NSFont.systemFont(ofSize: 13, weight: .medium),
        .foregroundColor: isProminent ? accent : NSColor.labelColor,
      ])
    if option.recommended == true && !isPicked {
      titleText.append(NSAttributedString(
        string: "  \(RegistrySurfaces.agentPromptRecommendedLabel)",
        attributes: [
          .font: NSFont.systemFont(ofSize: 11, weight: .regular),
          .foregroundColor: (isProminent ? accent : SeptenaKitTheme.inkSecondary).withAlphaComponent(0.85),
        ]))
    }
    if let desc = option.description?.trimmingCharacters(in: .whitespacesAndNewlines), !desc.isEmpty {
      titleText.append(NSAttributedString(
        string: "\n\(desc)",
        attributes: [
          .font: SeptenaKitTheme.meta,
          .foregroundColor: SeptenaKitTheme.inkSecondary,
        ]))
    }
    let label = NSTextField(wrappingLabelWithString: "")
    label.attributedStringValue = titleText
    label.maximumNumberOfLines = 0
    label.isSelectable = false
    label.translatesAutoresizingMaskIntoConstraints = false
    btn.addSubview(label)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(equalTo: btn.leadingAnchor, constant: 12),
      label.trailingAnchor.constraint(equalTo: btn.trailingAnchor, constant: -12),
      label.topAnchor.constraint(equalTo: btn.topAnchor, constant: 9),
      label.bottomAnchor.constraint(equalTo: btn.bottomAnchor, constant: -9),
    ])
    return btn
  }

  private static func makeOtherButton(title: String, target: AnyObject, action: Selector) -> NSButton {
    let btn = NSButton(title: "", target: target, action: action)
    btn.isBordered = false
    btn.wantsLayer = true
    btn.refusesFirstResponder = true
    btn.layer?.cornerRadius = 9
    btn.layer?.borderWidth = 1
    btn.layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(0.025).cgColor
    btn.layer?.borderColor = NSColor.labelColor.withAlphaComponent(0.09).cgColor
    let label = NSTextField(labelWithString: title)
    label.font = NSFont.systemFont(ofSize: 13, weight: .medium)
    label.textColor = SeptenaKitTheme.inkSecondary
    label.translatesAutoresizingMaskIntoConstraints = false
    btn.addSubview(label)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(equalTo: btn.leadingAnchor, constant: 12),
      label.trailingAnchor.constraint(equalTo: btn.trailingAnchor, constant: -12),
      label.topAnchor.constraint(equalTo: btn.topAnchor, constant: 9),
      label.bottomAnchor.constraint(equalTo: btn.bottomAnchor, constant: -9),
    ])
    return btn
  }

  private static func inlineQuestion(for task: SeptenaTask, group: ReviewGroup) -> (turn: ConvoTurn, question: ConvoQuestion)? {
    guard group == .questions,
          let turn = task.conversation.thread.max(by: { $0.seq < $1.seq }),
          turn.role == .provider else { return nil }
    let questions = turn.askedQuestions
    guard questions.count == 1, let q = questions.first, !q.multiSelect, !q.options.isEmpty else { return nil }
    return (turn, q)
  }

  private static func agentPillLabel(for task: SeptenaTask, group: ReviewGroup) -> String? {
    guard group != .waiting else { return nil }
    let turn = task.conversation.thread.filter { $0.role == .provider }.max { $0.seq < $1.seq }
    if let client = turn?.sourceClient?.trimmingCharacters(in: .whitespacesAndNewlines), !client.isEmpty { return client }
    if task.source == "mcp",
       let client = task.sourceClient?.trimmingCharacters(in: .whitespacesAndNewlines), !client.isEmpty { return client }
    switch turn?.provider {
    case .claude: return RegistrySurfaces.agentPromptTurnFromClaude
    case .onDevice: return RegistrySurfaces.agentPromptTurnFromOnDevice
    case .applePCC: return RegistrySurfaces.agentPromptTurnFromCloud
    case .unknown, .none: return nil
    }
  }

  private static func urgentDeadlineLabel(for task: SeptenaTask) -> String? {
    guard let deadline = task.deadline, !deadline.isEmpty, deadline <= DayClock.appToday else { return nil }
    return SeptenaDate.friendlyLabel(deadline)
  }

  private static func decisionHeadline(for task: SeptenaTask, group: ReviewGroup, content: ReviewRowContent) -> String? {
    switch group {
    case .questions: return content.context
    case .finished:
      let note = task.conversation.endStateNote?.trimmingCharacters(in: .whitespacesAndNewlines)
      return (note?.isEmpty == false) ? note : nil
    default: return nil
    }
  }

  private static func titleURL(for task: SeptenaTask) -> (url: URL, label: String)? {
    let trimmed = task.title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.lowercased().hasPrefix("http://") || trimmed.lowercased().hasPrefix("https://"),
          let url = URL(string: trimmed), let host = url.host else { return nil }
    let cleanHost = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    let path = url.path == "/" ? "" : url.path
    return (url, cleanHost + path)
  }

  private static func metaLine(task: SeptenaTask, group: ReviewGroup, contextText: String?, content: ReviewRowContent) -> String? {
    var base = ReviewRowContent.meta(list: contextText, age: content.age)
    if group == .waiting, let scheduled = task.scheduled, !scheduled.isEmpty {
      base = [base, SeptenaDate.friendlyLabel(scheduled)].compactMap { $0 }.joined(separator: " · ")
    }
    return base
  }

  private static let buttonRowHeight: CGFloat = {
    let probe = NSButton(title: RegistryActions.title(.taskAcceptReview), target: nil, action: nil)
    probe.bezelStyle = .rounded
    probe.controlSize = .regular
    return ceil(probe.intrinsicContentSize.height)
  }()

  private static var metaLineHeight: CGFloat {
    ceil(SeptenaKitTheme.meta.ascender - SeptenaKitTheme.meta.descender) + 2
  }

  private static func textWidth(for rowWidth: CGFloat) -> CGFloat {
    let inset = SeptenaKitLayout.inset(for: max(rowWidth, 360))
    return max(160, rowWidth - inset * 2 - innerPad * 2)
  }

  private static func textHeight(_ text: String, font: NSFont, width: CGFloat, maxLines: Int?) -> CGFloat {
    let rect = (text as NSString).boundingRect(
      with: NSSize(width: width, height: .greatestFiniteMagnitude),
      options: [.usesLineFragmentOrigin, .usesFontLeading],
      attributes: [.font: font])
    let line = ceil(font.ascender - font.descender + font.leading)
    if let maxLines { return min(ceil(rect.height), line * CGFloat(maxLines)) + 2 }
    return ceil(rect.height) + 2
  }

  static func height(for task: SeptenaTask, group: ReviewGroup, contextText: String?, link: TaskRefRow? = nil,
                     width: CGFloat) -> CGFloat {
    let w = textWidth(for: width)
    let content = ReviewRowContent(task: task, group: group)
    let inlineQ = inlineQuestion(for: task, group: group)
    let decision = decisionHeadline(for: task, group: group, content: content)
    let urlItem = link == nil && decision != nil ? titleURL(for: task) : nil

    var h = verticalPad
    let hasPills = agentPillLabel(for: task, group: group) != nil
      || (inlineQ?.question.header?.isEmpty == false)
      || urgentDeadlineLabel(for: task) != nil
      || task.starred
    if hasPills { h += 20 + stackSpacing }

    h += textHeight(decision ?? task.title, font: SeptenaKitTheme.taskTitle, width: w,
                    maxLines: decision != nil ? nil : 2)

    let secondary: String? = decision != nil ? (urlItem == nil ? task.title : nil) : content.context
    if let secondary, !secondary.isEmpty {
      h += stackSpacing + textHeight(secondary, font: SeptenaKitTheme.meta, width: w,
                                     maxLines: decision != nil ? 1 : RegistryReviewRow.contextMaxLines)
    }
    if metaLine(task: task, group: group, contextText: contextText, content: content) != nil {
      h += stackSpacing + metaLineHeight
    }
    if link != nil || urlItem != nil {
      h += stackSpacing + max(16, ceil(SeptenaKitTheme.chip.ascender - SeptenaKitTheme.chip.descender) + 4)
    }
    if group == .finished, let artifact = task.conversation.artifact, !artifact.title.isEmpty {
      h += stackSpacing + 20
    }
    if group == .finished, let picked = ReviewImagePicker.pick(for: task.id) {
      h += stackSpacing + KitReviewImagePreviewView.height(for: picked.attachment)
    }
    if group == .finished || group == .failed || group == .waiting || group == .stopped {
      h += stackSpacing + buttonRowHeight
    } else if let inlineQ {
      let optW = max(120, w - 24)
      for opt in inlineQ.question.options {
        var optH: CGFloat = 18 + textHeight(opt.label, font: NSFont.systemFont(ofSize: 13, weight: .medium), width: optW, maxLines: nil)
        if let desc = opt.description?.trimmingCharacters(in: .whitespacesAndNewlines), !desc.isEmpty {
          optH += 2 + textHeight(desc, font: SeptenaKitTheme.meta, width: optW, maxLines: nil)
        }
        h += stackSpacing + optH
      }
      if AgentAnswerHold.shared.heldAnswer(taskID: task.id, replyTo: inlineQ.turn.seq) == nil {
        h += stackSpacing + 36
      }
    } else if group == .questions {
      h += stackSpacing + buttonRowHeight
    }
    return h + verticalPad
  }
}

/// The list a task is in, as one line: "🎨 Area › Project", or just the area
/// or the project. Nil when the task is in no list. The Review row and the
/// inspector's review depth both read it.
@MainActor
enum KitListPath {
  static func text(for task: SeptenaTask, in context: ModelContext) -> String? {
    let snapshot = StructureCache.snapshot(in: context)
    let project = task.project.flatMap { id in snapshot.projects.first { $0.id == id } }
    let areaID = project?.area ?? task.area
    let area = areaID.flatMap { id in snapshot.areas.first { $0.id == id } }
    let areaTitle: String? = area.flatMap { a in
      guard !a.title.isEmpty else { return nil }
      if let emoji = a.emoji?.trimmingCharacters(in: .whitespacesAndNewlines), !emoji.isEmpty {
        return "\(emoji) \(a.title)"
      }
      return a.title
    }
    let parts = [areaTitle, project?.title].compactMap { title -> String? in
      guard let title, !title.isEmpty else { return nil }
      return title
    }
    return parts.isEmpty ? nil : parts.joined(separator: " › ")
  }
}
#endif
