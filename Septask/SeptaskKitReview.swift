#if os(macOS)
import AppKit
import SwiftData

// The one Review row for the AppKit shell (docs/REVIEW_SPEC.md §2, "The
// Review row", #854). Every group but Tracked and Faded draws it inside the
// standard `KitCardRowView` card run: the standard task checkbox, the title,
// the context line and the meta line from `ReviewRowContent`
// ("Area › Project · asked 4 hours ago"). Checking the box is a plain
// completion; on Finished work it is Accept. Finished work adds two direct
// actions, Accept (completes the task) and Send back. Send back does not open
// a field in the row: the list opens the inspector with the Send back field
// open and focused (the agent prompt in `KitConversationView`).

@MainActor
final class KitReviewTaskCell: NSTableCellView {
  private let checkbox = KitCheckboxView()
  private let titleLabel = NSTextField(labelWithString: "")
  private let contextLabel = NSTextField(wrappingLabelWithString: "")
  private let metaLabel = NSTextField(labelWithString: "")
  private let acceptButton = NSButton()
  private let sendBackButton = NSButton()
  private let buttons = NSStackView()
  private var leadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!
  private var taskId: String = ""

  /// The checkbox: the row menu's Complete, or Accept on Finished work.
  var onToggle: ((String) -> Void)?
  var onAccept: ((String) -> Void)?
  var onSendBack: ((String) -> Void)?

  /// Title to the text column: the checkbox column plus the row's 7pt gap,
  /// as on a task row (`SeptaskKitTaskCell`).
  private static let textLeading: CGFloat = SeptaskKitLayout.rowLeadingPad + KitCheckboxView.tapSize + 7

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    checkbox.translatesAutoresizingMaskIntoConstraints = false
    checkbox.onToggle = { [weak self] in
      guard let self else { return }
      self.onToggle?(self.taskId)
    }

    titleLabel.font = SeptaskKitTheme.taskTitle
    titleLabel.textColor = .labelColor
    titleLabel.lineBreakMode = .byTruncatingTail
    titleLabel.maximumNumberOfLines = 2
    titleLabel.cell?.wraps = true
    titleLabel.cell?.truncatesLastVisibleLine = true
    titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    contextLabel.font = SeptaskKitTheme.meta
    contextLabel.textColor = SeptaskKitTheme.inkSecondary
    contextLabel.maximumNumberOfLines = RegistryReviewRow.contextMaxLines
    contextLabel.lineBreakMode = .byTruncatingTail
    contextLabel.cell?.truncatesLastVisibleLine = true
    contextLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    metaLabel.font = SeptaskKitTheme.meta
    metaLabel.textColor = SeptaskKitTheme.inkSecondary
    metaLabel.lineBreakMode = .byTruncatingTail
    metaLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    let textStack = NSStackView(views: [titleLabel, contextLabel, metaLabel])
    textStack.orientation = .vertical
    textStack.alignment = .leading
    textStack.spacing = 3
    textStack.translatesAutoresizingMaskIntoConstraints = false
    textStack.setContentHuggingPriority(.defaultLow, for: .horizontal)

    acceptButton.title = RegistryActions.title(.taskAcceptReview)
    acceptButton.bezelStyle = .rounded
    acceptButton.controlSize = .regular
    // Primary look without a Return key equivalent: a default button would
    // answer Return anywhere in the window, list included.
    acceptButton.bezelColor = .controlAccentColor
    acceptButton.target = self
    acceptButton.action = #selector(acceptTapped)
    // Space in a selected row must never trigger a row button (CLAUDE.md).
    acceptButton.refusesFirstResponder = true

    sendBackButton.title = RegistryActions.title(.taskSendBackReview)
    sendBackButton.bezelStyle = .rounded
    sendBackButton.controlSize = .regular
    sendBackButton.target = self
    sendBackButton.action = #selector(sendBackTapped)
    sendBackButton.refusesFirstResponder = true

    // Accept first, Send back second: the same order on every surface
    // (docs/AGENT_PROMPT_SPEC.md).
    buttons.setViews([acceptButton, sendBackButton], in: .leading)
    buttons.orientation = .horizontal
    buttons.alignment = .centerY
    buttons.spacing = 6
    buttons.translatesAutoresizingMaskIntoConstraints = false
    buttons.setContentHuggingPriority(.required, for: .horizontal)
    buttons.setContentCompressionResistancePriority(.required, for: .horizontal)

    addSubview(checkbox)
    addSubview(textStack)
    addSubview(buttons)

    // Actions sit on their own row under the text, so a long title or note
    // never fights the buttons for width.
    leadingConstraint = textStack.leadingAnchor.constraint(
      equalTo: leadingAnchor,
      constant: KitCardRowView.horizontalInset + Self.textLeading)
    trailingConstraint = textStack.trailingAnchor.constraint(
      equalTo: trailingAnchor,
      constant: -(KitCardRowView.horizontalInset + 10))

    NSLayoutConstraint.activate([
      leadingConstraint,
      trailingConstraint,
      textStack.topAnchor.constraint(equalTo: topAnchor, constant: Self.verticalPad),

      // The checkbox sits in the task row's checkbox column, centered on the
      // title's first line.
      checkbox.trailingAnchor.constraint(equalTo: textStack.leadingAnchor, constant: -7),
      checkbox.centerYAnchor.constraint(equalTo: titleLabel.topAnchor,
                                        constant: Self.titleLineHeight / 2),
      checkbox.widthAnchor.constraint(equalToConstant: KitCheckboxView.tapSize),
      checkbox.heightAnchor.constraint(equalToConstant: KitCheckboxView.tapSize),

      buttons.leadingAnchor.constraint(equalTo: textStack.leadingAnchor),
      buttons.topAnchor.constraint(equalTo: textStack.bottomAnchor, constant: Self.buttonGap),
      buttons.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -10),
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitReviewTaskCell is code-only") }

  override func layout() {
    let inset = SeptaskKitLayout.inset(for: bounds.width)
    leadingConstraint.constant = inset + Self.textLeading
    trailingConstraint.constant = -(inset + 10)
    // A wrapping label needs its width to report a multi-line height.
    let width = Self.textWidth(for: bounds.width)
    titleLabel.preferredMaxLayoutWidth = width
    contextLabel.preferredMaxLayoutWidth = width
    super.layout()
  }

  /// `contextText` is the list the task is in ("Area › Project",
  /// `KitListPath`), shown on the meta line before the age.
  func configure(with task: SeptenaTask, group: ReviewGroup, contextText: String?) {
    taskId = task.id
    let content = ReviewRowContent(task: task, group: group)
    // The same box as a task row. Review draws no Today sun, no fade and no
    // conversation dot: every Review row has a conversation (§2, "No chips").
    let done = task.status != .open
    checkbox.isDone = done
    checkbox.isDashed = !done && task.isInTriageBand && task.source == TaskSource.mcp
    titleLabel.stringValue = task.title
    contextLabel.stringValue = content.context ?? ""
    contextLabel.isHidden = content.context == nil
    let meta = ReviewRowContent.meta(list: contextText, age: content.age)
    metaLabel.stringValue = meta ?? ""
    metaLabel.isHidden = meta == nil
    buttons.isHidden = group != .finished

    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    setAccessibilityLabel([task.title, content.context, meta].compactMap { $0 }.joined(separator: ". "))
  }

  override func accessibilityChildren() -> [Any]? {
    buttons.isHidden ? [checkbox] : [checkbox, acceptButton, sendBackButton]
  }

  @objc private func acceptTapped() {
    onAccept?(taskId)
  }

  @objc private func sendBackTapped() {
    onSendBack?(taskId)
  }

  private static let verticalPad: CGFloat = 10
  private static let buttonGap: CGFloat = 8
  /// The height of a regular-size push button, measured once.
  private static let buttonRowHeight: CGFloat = {
    let probe = NSButton(title: RegistryActions.title(.taskAcceptReview), target: nil, action: nil)
    probe.bezelStyle = .rounded
    probe.controlSize = .regular
    return ceil(probe.intrinsicContentSize.height)
  }()
  private static var titleLineHeight: CGFloat {
    ceil(SeptaskKitTheme.taskTitle.ascender - SeptaskKitTheme.taskTitle.descender + SeptaskKitTheme.taskTitle.leading)
  }

  private static func textWidth(for rowWidth: CGFloat) -> CGFloat {
    let inset = SeptaskKitLayout.inset(for: max(rowWidth, 360))
    return max(140, rowWidth - inset * 2 - textLeading - 10)
  }

  private static func textHeight(_ text: String, font: NSFont, width: CGFloat, maxLines: Int) -> CGFloat {
    let rect = (text as NSString).boundingRect(
      with: NSSize(width: width, height: .greatestFiniteMagnitude),
      options: [.usesLineFragmentOrigin, .usesFontLeading],
      attributes: [.font: font])
    let line = ceil(font.ascender - font.descender + font.leading)
    return min(ceil(rect.height), line * CGFloat(maxLines)) + 2
  }

  static func height(for task: SeptenaTask, group: ReviewGroup, contextText: String?, width: CGFloat) -> CGFloat {
    let textWidth = textWidth(for: width)
    let content = ReviewRowContent(task: task, group: group)
    var height = verticalPad + textHeight(task.title, font: SeptaskKitTheme.taskTitle, width: textWidth, maxLines: 2)
    if let context = content.context {
      height += 3 + textHeight(context, font: SeptaskKitTheme.meta, width: textWidth,
                               maxLines: RegistryReviewRow.contextMaxLines)
    }
    if ReviewRowContent.meta(list: contextText, age: content.age) != nil {
      height += 3 + ceil(SeptaskKitTheme.meta.ascender - SeptaskKitTheme.meta.descender) + 2
    }
    if group == .finished { height += buttonGap + buttonRowHeight }
    return height + verticalPad
  }
}

/// One row of Review ▸ Tracked (ADR 0066, docs/REVIEW_SPEC.md §2): the
/// title, the end-state note as the context line, and the issue link from
/// the task's references, which opens in the browser. The row has no
/// checkbox: Complete, Bring Back and Delete are in its menu (`task.tracked`).
@MainActor
final class KitTrackedTaskCell: NSTableCellView {
  private let titleLabel = NSTextField(labelWithString: "")
  private let noteLabel = NSTextField(labelWithString: "")
  private let linkButton = NSButton()
  private var leadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!
  private var link: TaskRefRow?

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    titleLabel.font = SeptaskKitTheme.taskTitle
    titleLabel.textColor = .labelColor
    titleLabel.lineBreakMode = .byTruncatingTail
    titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    noteLabel.font = SeptaskKitTheme.meta
    noteLabel.textColor = SeptaskKitTheme.inkSecondary
    noteLabel.lineBreakMode = .byTruncatingTail
    noteLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    linkButton.isBordered = false
    linkButton.bezelStyle = .inline
    linkButton.font = SeptaskKitTheme.chip
    linkButton.contentTintColor = .linkColor
    linkButton.imagePosition = .imageLeading
    linkButton.lineBreakMode = .byTruncatingTail
    linkButton.target = self
    linkButton.action = #selector(linkTapped)
    // Space in a selected row must never trigger a row button (CLAUDE.md).
    linkButton.refusesFirstResponder = true
    linkButton.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    let stack = NSStackView(views: [titleLabel, noteLabel, linkButton])
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 3
    stack.translatesAutoresizingMaskIntoConstraints = false
    stack.setContentHuggingPriority(.defaultLow, for: .horizontal)
    addSubview(stack)

    leadingConstraint = stack.leadingAnchor.constraint(
      equalTo: leadingAnchor,
      constant: KitCardRowView.horizontalInset + SeptaskKitLayout.rowLeadingPad)
    trailingConstraint = stack.trailingAnchor.constraint(
      lessThanOrEqualTo: trailingAnchor,
      constant: -(KitCardRowView.horizontalInset + 10))
    NSLayoutConstraint.activate([
      leadingConstraint,
      trailingConstraint,
      stack.topAnchor.constraint(equalTo: topAnchor, constant: 10),
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitTrackedTaskCell is code-only") }

  override func layout() {
    let inset = SeptaskKitLayout.inset(for: bounds.width)
    leadingConstraint.constant = inset + SeptaskKitLayout.rowLeadingPad
    trailingConstraint.constant = -(inset + 10)
    super.layout()
  }

  /// `link` is the newest `issue` reference with a URL, else the first
  /// reference with one (`LocalCache.trackedLinkRefs`).
  func configure(with task: SeptenaTask, link: TaskRefRow?) {
    self.link = link
    titleLabel.stringValue = task.title
    let note = Self.noteText(for: task)
    noteLabel.stringValue = note ?? ""
    noteLabel.isHidden = note == nil
    if let link {
      linkButton.title = link.title
      linkButton.image = NSImage(systemSymbolName: link.sfSymbol, accessibilityDescription: nil)
      linkButton.toolTip = link.link?.absoluteString
      linkButton.isHidden = false
    } else {
      linkButton.isHidden = true
    }
    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    setAccessibilityLabel([task.title, note].compactMap { $0 }.joined(separator: ". "))
  }

  override func accessibilityChildren() -> [Any]? {
    linkButton.isHidden ? [] : [linkButton]
  }

  @objc private func linkTapped() {
    guard let link else { return }
    TaskRefActions.open(link, navigation: nil)
  }

  static func noteText(for task: SeptenaTask) -> String? {
    let note = task.conversation.endStateNote?.trimmingCharacters(in: .whitespacesAndNewlines)
    return note?.isEmpty == false ? note : nil
  }

  static func height(for task: SeptenaTask, link: TaskRefRow?) -> CGFloat {
    let titleHeight = ceil(SeptaskKitTheme.taskTitle.ascender - SeptaskKitTheme.taskTitle.descender) + 2
    let noteHeight: CGFloat = noteText(for: task) == nil
      ? 0 : 3 + ceil(SeptaskKitTheme.meta.ascender - SeptaskKitTheme.meta.descender) + 2
    let linkHeight: CGFloat = link == nil
      ? 0 : 3 + max(16, ceil(SeptaskKitTheme.chip.ascender - SeptaskKitTheme.chip.descender) + 4)
    return 10 + titleHeight + noteHeight + linkHeight + 10
  }
}

/// The list a task is in, as one line: "Area › Project", or just the area
/// or the project. Nil when the task is in no list. The Review row and the
/// inspector's review depth both read it.
@MainActor
enum KitListPath {
  static func text(for task: SeptenaTask, in context: ModelContext) -> String? {
    let snapshot = StructureCache.snapshot(in: context)
    let project = task.project.flatMap { id in snapshot.projects.first { $0.id == id } }
    let areaID = project?.area ?? task.area
    let area = areaID.flatMap { id in snapshot.areas.first { $0.id == id } }
    let parts = [area?.title, project?.title].compactMap { title -> String? in
      guard let title, !title.isEmpty else { return nil }
      return title
    }
    return parts.isEmpty ? nil : parts.joined(separator: " › ")
  }
}
#endif
