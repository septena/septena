#if os(macOS)
import AppKit
import SwiftData

// The Do screen (docs/DO_SPEC.md §4, the new design of #604, focused by
// #1509): one task in place of the list, on the Mac where the user started
// it or chose Do Here. Focused, top to bottom: the title, Details, the time
// in a thin ring with the lengths, a capture field to the Inbox, and the
// exits. Details (⌥⌘J, `do.toggleDetails`) opens in place under the time
// and the lengths, above capture, closed each time a Do starts: where the user stopped (or how many times
// they were on it), then the task page's own checklist, notes, attachments
// and references (`RegistryDoing.detailsBlocks`). The reads and writes of
// each part are `DoFlow`'s and the task page's, shared with the SwiftUI
// screen. The shell window swaps it in and out (`SeptenaKitWindowController`).
@MainActor
final class SeptenaKitDoScreenController: NSViewController, NSTextFieldDelegate, NSTextViewDelegate {
  /// Later: the window opens the When popover at the button.
  var onLater: ((DoState, NSView) -> Void)?

  private static let columnWidth: CGFloat = 560
  private static let ringSize: CGFloat = 192
  private static let notesHeight: CGFloat = 96

  // surface-part: doing.showList (Esc is cancelOperation on the root view)
  private lazy var showListButton = SeptenaKitDo.button(.doShowList, target: self, action: #selector(showListPressed))
  // surface-part: doing.title
  private let titleLabel = NSTextField(wrappingLabelWithString: "")
  // surface-part: doing.details (the control; ⌥⌘J is performKeyEquivalent on the root view)
  private let detailsToggle = KitDoDetailsToggle()
  /// The details, under the time and above capture. They scroll only when
  /// the window is too short for them.
  private let detailsScroll = NSScrollView()
  private let detailsStack = NSStackView()
  private var detailsHeight: NSLayoutConstraint?
  // surface-part: doing.lastTime (first in the details)
  private let leadTitle = NSTextField(labelWithString: RegistryDoing.lastTimeTitle)
  private let leadNote = NSTextField(wrappingLabelWithString: "")
  private let lead = NSStackView()
  // surface-part: doing.detailsBlocks (the task page's own Kit views, in `RegistryDoing.detailsBlocks` order)
  private let checklistView = KitChecklistView()
  private let notesScroll = NSScrollView()
  private let notesView = KitNotesTextView()
  private let notesCodeStrip = KitFencedCodeBlocksStrip()
  private let attachmentsView = KitAttachmentsView()
  private let attachFileButton = NSButton()
  private let referencesView = KitReferencesView()
  private let addReferenceButton = NSButton()
  private var blockHeadings: [RegistryTaskPageBlockKind: NSTextField] = [:]
  // surface-part: doing.firstStep (in the details, in place of a checklist the task does not have)
  private let stepField = NSTextField()
  // surface-part: doing.time
  private let ring = KitDoRingView()
  // surface-part: doing.lengths
  private let chips = NSStackView()
  // surface-part: doing.capture
  private let captureField = NSTextField()
  // surface-part: doing.done
  private lazy var doneButton = SeptenaKitDo.button(.doDone, target: self, action: #selector(donePressed))
  // surface-part: doing.stop
  private lazy var stopButton = SeptenaKitDo.button(.doStop, target: self, action: #selector(stopPressed))
  // surface-part: doing.later
  private lazy var laterButton = SeptenaKitDo.button(.doLater, target: self, action: #selector(laterPressed))

  private var doing: DoState?
  /// The length chips show until one is picked; a click on the time shows
  /// them again.
  private var lengthsOpen = false
  /// Details is closed each time a Do starts; the open state is not kept.
  private var detailsOpen = false
  /// The notes as loaded, so a blur writes only a real change.
  private var loadedNotes = ""
  private var observers: [NSObjectProtocol] = []

  private var context: ModelContext { LocalStore.shared.container.mainContext }
  private var mutator: TaskMutator { SeptenaServices.shared.taskMutator }

  // MARK: - View

  override func loadView() {
    let root = KitDoRootView()
    root.onCancel = { [weak self] in self?.cancel() }
    root.onToggleDetails = { [weak self] in self?.toggleDetails() }

    showListButton.isBordered = false
    showListButton.contentTintColor = SeptenaKitTheme.inkSecondary

    titleLabel.font = .systemFont(ofSize: SeptenaTypeScale.size(.largeTitle), weight: .semibold)
    titleLabel.textColor = SeptenaKitTheme.inkPrimary
    titleLabel.isSelectable = true
    titleLabel.setAccessibilityRole(.staticText)

    detailsToggle.title = RegistryDoing.detailsTitle
    detailsToggle.onPress = { [weak self] in self?.toggleDetails() }

    buildDetails()

    ring.onPress = { [weak self] in self?.toggleLengths() }
    ring.toolTip = RegistryDoing.lengthTitle

    chips.orientation = .horizontal
    chips.spacing = 8
    chips.setAccessibilityLabel(RegistryDoing.lengthTitle)
    let time = NSStackView(views: [ring, chips])
    time.orientation = .vertical
    time.alignment = .centerX
    time.spacing = 14

    captureField.placeholderString = RegistryDoing.capturePlaceholder
    captureField.setAccessibilityLabel(RegistryDoing.capturePlaceholder)
    captureField.font = SeptenaKitTheme.taskTitle
    captureField.bezelStyle = .roundedBezel
    captureField.delegate = self

    doneButton.controlSize = .large
    doneButton.bezelColor = AppearancePreferences.shared.accentNSColor
    for button in [stopButton, laterButton] { button.controlSize = .regular }
    let smallExits = NSStackView(views: [stopButton, laterButton])
    smallExits.distribution = .fillEqually
    smallExits.spacing = 10

    let top = NSStackView(views: [showListButton, titleLabel, detailsToggle])
    top.orientation = .vertical
    top.alignment = .leading
    top.spacing = 12
    top.setCustomSpacing(24, after: showListButton)

    let bottom = NSStackView(views: [captureField, doneButton, smallExits])
    bottom.orientation = .vertical
    bottom.alignment = .leading
    bottom.spacing = 10

    let column = NSView()
    for part in [top, time, detailsScroll, bottom] as [NSView] {
      part.translatesAutoresizingMaskIntoConstraints = false
      column.addSubview(part)
    }
    column.translatesAutoresizingMaskIntoConstraints = false
    root.addSubview(column)

    let wide = column.widthAnchor.constraint(equalToConstant: Self.columnWidth)
    wide.priority = .defaultHigh
    // Closed: no height. Open: the content's height, which gives way first
    // when the window is short: the details then scroll in what is left.
    let detailsHeight = detailsScroll.heightAnchor.constraint(equalToConstant: 0)
    detailsHeight.priority = NSLayoutConstraint.Priority(740)
    self.detailsHeight = detailsHeight
    var constraints: [NSLayoutConstraint] = [
      // The title bar covers the top of a full-size content view.
      column.topAnchor.constraint(equalTo: root.safeAreaLayoutGuide.topAnchor,
                                  constant: SeptenaKitLayout.titleBarGap),
      column.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -SeptenaKitLayout.verticalInset),
      column.centerXAnchor.constraint(equalTo: root.centerXAnchor),
      column.leadingAnchor.constraint(greaterThanOrEqualTo: root.leadingAnchor, constant: 20),
      column.trailingAnchor.constraint(lessThanOrEqualTo: root.trailingAnchor, constant: -20),
      wide,

      top.topAnchor.constraint(equalTo: column.topAnchor),
      top.leadingAnchor.constraint(equalTo: column.leadingAnchor),
      top.trailingAnchor.constraint(equalTo: column.trailingAnchor),

      time.topAnchor.constraint(equalTo: top.bottomAnchor, constant: 24),
      time.centerXAnchor.constraint(equalTo: column.centerXAnchor),
      time.leadingAnchor.constraint(greaterThanOrEqualTo: column.leadingAnchor),
      time.trailingAnchor.constraint(lessThanOrEqualTo: column.trailingAnchor),

      // The details open under the time and the lengths, above capture, so
      // the time stays where it is.
      detailsScroll.topAnchor.constraint(equalTo: time.bottomAnchor, constant: 16),
      detailsScroll.leadingAnchor.constraint(equalTo: column.leadingAnchor),
      detailsScroll.trailingAnchor.constraint(equalTo: column.trailingAnchor),

      bottom.topAnchor.constraint(greaterThanOrEqualTo: detailsScroll.bottomAnchor, constant: 24),
      bottom.leadingAnchor.constraint(equalTo: column.leadingAnchor),
      bottom.trailingAnchor.constraint(equalTo: column.trailingAnchor),
      bottom.bottomAnchor.constraint(equalTo: column.bottomAnchor),

      ring.widthAnchor.constraint(equalToConstant: Self.ringSize),
      ring.heightAnchor.constraint(equalToConstant: Self.ringSize),
      detailsHeight,
      detailsScroll.heightAnchor.constraint(greaterThanOrEqualToConstant: 0),
    ]
    // The wrapping parts take the column's width; the exits fill it.
    for view in [titleLabel] as [NSView] {
      constraints.append(view.widthAnchor.constraint(equalTo: top.widthAnchor))
    }
    for view in [captureField, doneButton, smallExits] as [NSView] {
      constraints.append(view.widthAnchor.constraint(equalTo: bottom.widthAnchor))
    }
    NSLayoutConstraint.activate(constraints)
    view = root
    applyDetailsOpen(animated: false)

    observers.append(NotificationCenter.default.addObserver(
      forName: .septenaTasksChanged, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.refreshDetails() }
    })
    observers.append(NotificationCenter.default.addObserver(
      forName: SeptenaKitDo.ticked, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.refreshTime() }
    })
  }

  /// The details column: where the user stopped, then the task page blocks
  /// that `RegistryDoing.detailsBlocks` names, in that order. Each block is
  /// the inspector's own Kit view (`KitChecklistView`, the Markdown notes
  /// text view, `KitAttachmentsView`, `KitReferencesView`).
  private func buildDetails() {
    leadTitle.font = SeptenaKitTheme.chip
    leadTitle.textColor = SeptenaKitTheme.inkSecondary
    leadNote.font = SeptenaKitTheme.taskTitle
    leadNote.textColor = SeptenaKitTheme.inkPrimary
    leadNote.isSelectable = true
    lead.orientation = .vertical
    lead.alignment = .leading
    lead.spacing = 4
    lead.addArrangedSubview(leadTitle)
    lead.addArrangedSubview(leadNote)

    detailsStack.orientation = .vertical
    detailsStack.alignment = .leading
    detailsStack.spacing = 8
    detailsStack.translatesAutoresizingMaskIntoConstraints = false
    detailsStack.addArrangedSubview(lead)
    detailsStack.setCustomSpacing(16, after: lead)
    var fills: [NSView] = [lead, leadNote]

    // The page blocks of this platform, in the order the Do names them.
    let pageBlocks = RegistrySurfaces.taskPageBlocks(.page, on: RegistryPlatform.current)
    let blocks = RegistryDoing.detailsBlocks.compactMap { id in pageBlocks.first { $0.kind.rawValue == id } }
    for block in blocks {
      let heading = NSTextField(labelWithString: block.label ?? "")
      heading.font = SeptenaKitTheme.chip
      heading.textColor = SeptenaKitTheme.iconMuted
      blockHeadings[block.kind] = heading
      detailsStack.addArrangedSubview(heading)
      let last: NSView
      switch block.kind {
      case .checklist:
        checklistView.translatesAutoresizingMaskIntoConstraints = false
        checklistView.onChanged = { [weak self] in
          self?.refreshChecklist()
          NotificationCenter.default.post(name: .septenaTasksChanged, object: nil)
        }
        stepField.placeholderString = RegistryDoing.firstStepTitle
        stepField.setAccessibilityLabel(RegistryDoing.firstStepTitle)
        stepField.font = SeptenaKitTheme.taskTitle
        stepField.isBordered = false
        stepField.drawsBackground = false
        stepField.focusRingType = .none
        stepField.delegate = self
        detailsStack.addArrangedSubview(checklistView)
        detailsStack.addArrangedSubview(stepField)
        fills += [checklistView, stepField]
        last = stepField
      case .notes:
        notesScroll.borderType = .noBorder
        notesScroll.hasVerticalScroller = true
        notesScroll.drawsBackground = false
        notesScroll.translatesAutoresizingMaskIntoConstraints = false
        notesView.delegate = self
        notesView.isRichText = true
        notesView.importsGraphics = false
        notesView.allowsUndo = true
        notesView.drawsBackground = false
        notesView.textContainerInset = NSSize(width: 2, height: 6)
        notesView.isAutomaticQuoteSubstitutionEnabled = false
        notesView.isVerticallyResizable = true
        notesView.isHorizontallyResizable = false
        notesView.autoresizingMask = [.width]
        notesView.textContainer?.widthTracksTextView = true
        notesView.typingAttributes = MarkdownNotesStyle.baseAttributes(fontSize: SeptenaKitTheme.notesFontSize)
        notesView.setAccessibilityLabel(block.label)
        notesScroll.documentView = notesView
        notesScroll.heightAnchor.constraint(equalToConstant: Self.notesHeight).isActive = true
        detailsStack.addArrangedSubview(notesScroll)
        detailsStack.addArrangedSubview(notesCodeStrip)
        fills += [notesScroll, notesCodeStrip]
        last = notesCodeStrip
      case .attachments:
        attachmentsView.onChanged = { [weak self] in
          self?.refreshDetailsHeight()
          NotificationCenter.default.post(name: .septenaTasksChanged, object: nil)
        }
        attachFileButton.title = String(localized: "Attach File…", comment: "SeptenaKit: inspector attach file")
        attachFileButton.bezelStyle = .rounded
        attachFileButton.target = self
        attachFileButton.action = #selector(attachFile)
        detailsStack.addArrangedSubview(attachmentsView)
        detailsStack.addArrangedSubview(attachFileButton)
        fills.append(attachmentsView)
        last = attachFileButton
      case .references:
        referencesView.translatesAutoresizingMaskIntoConstraints = false
        referencesView.onTakeSuggestion = { [weak self] offer in
          guard let self, let doing = self.doing else { return }
          _ = TaskRefActions.add(offer.input, to: doing.taskID)
          self.refreshReferences()
        }
        addReferenceButton.title = RegistryActions.title(.taskAddReference)
        addReferenceButton.bezelStyle = .rounded
        addReferenceButton.target = self
        addReferenceButton.action = #selector(addReference)
        detailsStack.addArrangedSubview(referencesView)
        detailsStack.addArrangedSubview(addReferenceButton)
        fills.append(referencesView)
        last = addReferenceButton
      default:
        continue
      }
      detailsStack.setCustomSpacing(16, after: last)
    }
    for view in fills {
      view.widthAnchor.constraint(equalTo: detailsStack.widthAnchor).isActive = true
    }

    let document = KitDoFlippedView()
    document.translatesAutoresizingMaskIntoConstraints = false
    document.addSubview(detailsStack)
    detailsScroll.borderType = .noBorder
    detailsScroll.drawsBackground = false
    detailsScroll.hasVerticalScroller = true
    detailsScroll.autohidesScrollers = true
    detailsScroll.translatesAutoresizingMaskIntoConstraints = false
    detailsScroll.documentView = document
    let clip = detailsScroll.contentView
    NSLayoutConstraint.activate([
      document.topAnchor.constraint(equalTo: clip.topAnchor),
      document.leadingAnchor.constraint(equalTo: clip.leadingAnchor),
      document.widthAnchor.constraint(equalTo: clip.widthAnchor),
      detailsStack.topAnchor.constraint(equalTo: document.topAnchor),
      detailsStack.leadingAnchor.constraint(equalTo: document.leadingAnchor),
      detailsStack.trailingAnchor.constraint(equalTo: document.trailingAnchor),
      detailsStack.bottomAnchor.constraint(equalTo: document.bottomAnchor, constant: -4),
    ])
  }

  deinit {
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
  }

  override func viewDidLayout() {
    super.viewDidLayout()
    // A wrapping label needs its width to know its height.
    for label in [titleLabel, leadNote] {
      let width = max(0, label.frame.width)
      if label.preferredMaxLayoutWidth != width { label.preferredMaxLayoutWidth = width }
    }
  }

  // MARK: - Content

  func show(_ doing: DoState) {
    loadViewIfNeeded()
    let isNew = self.doing?.sessionID != doing.sessionID
    let lengthPicked = self.doing?.plannedMinutes == nil && doing.plannedMinutes != nil
    if isNew, self.doing != nil { flushNotes() }
    self.doing = doing
    titleLabel.stringValue = doing.title
    if isNew {
      // Read once per Do: they do not change during it.
      let note = DoStore.shared.lastNote(taskID: doing.taskID)
      let count = DoFlow.doCount(taskID: doing.taskID)
      leadTitle.stringValue = note == nil ? RegistryDoing.timesOnThis(count: count) : RegistryDoing.lastTimeTitle
      leadNote.stringValue = note ?? ""
      leadNote.isHidden = note == nil
      lead.isHidden = note == nil && count < 2
      stepField.stringValue = ""
      captureField.stringValue = ""
      lengthsOpen = doing.plannedMinutes == nil
      checklistView.configure(taskID: doing.taskID)
      attachmentsView.configure(taskID: doing.taskID)
      loadNotes(LocalCache.task(id: doing.taskID, in: context)?.notes ?? "")
      // Details is closed each time a Do starts (#1509).
      detailsOpen = false
      applyDetailsOpen(animated: false)
    } else if lengthPicked {
      // A length picked on another device closes the chips here too.
      lengthsOpen = false
    }
    refreshDetails()
    refreshChips()
    refreshTime()
  }

  /// The task page blocks again, after a change here or on another device.
  private func refreshDetails() {
    guard doing != nil else { return }
    refreshChecklist()
    attachmentsView.reload()
    attachFileButton.title = attachmentsView.attachmentCount == 0
      ? String(localized: "Attach File…", comment: "SeptenaKit: inspector attach file")
      : String(localized: "Attach Another File…", comment: "SeptenaKit: inspector attach another file")
    if let doing, view.window?.firstResponder !== notesView,
       let fresh = LocalCache.task(id: doing.taskID, in: context),
       SeptenaKitInspectorController.savedNotes(fresh.notes ?? "") != loadedNotes {
      loadNotes(fresh.notes ?? "")
    }
    refreshReferences()
    refreshDetailsHeight()
  }

  /// The checklist, checkable; with no checklist, the line to type a first
  /// step.
  private func refreshChecklist() {
    checklistView.reload(focusItemID: nil)
    let hasSteps = checklistView.hasItems
    stepField.isHidden = hasSteps
    blockHeadings[.checklist]?.isHidden = !hasSteps
    refreshDetailsHeight()
  }

  private func refreshReferences() {
    guard let doing else { return }
    referencesView.reload(taskID: doing.taskID, title: doing.title, notes: notesView.string)
    let canAdd = TaskRefActions.canAdd
    referencesView.isHidden = referencesView.isEmpty
    blockHeadings[.references]?.isHidden = referencesView.isEmpty && !canAdd
    addReferenceButton.isHidden = !canAdd
  }

  private func loadNotes(_ notes: String) {
    loadedNotes = SeptenaKitInspectorController.savedNotes(notes)
    let fontSize = SeptenaKitTheme.notesFontSize
    notesView.textStorage?.setAttributedString(MarkdownNotesStyle.attributed(notes, fontSize: fontSize))
    notesView.typingAttributes = MarkdownNotesStyle.baseAttributes(fontSize: fontSize)
    notesCodeStrip.configure(text: notes)
  }

  /// Writes the notes when they changed, as the inspector does: one update,
  /// one entry on the shared undo stack.
  private func flushNotes() {
    guard let doing else { return }
    let notes = SeptenaKitInspectorController.savedNotes(notesView.string)
    guard notes != loadedNotes else { return }
    let before = loadedNotes
    loadedNotes = notes
    mutator.update(id: doing.taskID, notes: notes, notesFrom: before)
    TaskUndo.recordEdit(id: doing.taskID, beforeTitle: doing.title, afterTitle: doing.title,
                        beforeNotes: before, afterNotes: notes, mutator: mutator)
  }

  private func refreshTime() {
    guard let doing else { return }
    let now = Date()
    ring.show(time: doing.timeText(at: now), fill: doing.ringFill(at: now))
    ring.setAccessibilityLabel("\(RegistryDoing.lengthTitle), \(doing.timeText(at: now))")
  }

  /// The registry's lengths and the task's own duration; once a length is
  /// set, No Length joins them.
  private func refreshChips() {
    guard let doing else { return }
    for view in chips.arrangedSubviews {
      chips.removeArrangedSubview(view)
      view.removeFromSuperview()
    }
    chips.isHidden = !lengthsOpen
    guard lengthsOpen else { return }
    var lengths = Set(RegistryDoing.lengths)
    if let own = LocalCache.task(id: doing.taskID, in: context)?.durationMinutes,
       (1...RegistryEntityLimits.doPlannedMinutesMax).contains(own) {
      lengths.insert(own)
    }
    // A length set on another device stays in the list, so it shows as chosen.
    if let planned = doing.plannedMinutes { lengths.insert(planned) }
    var options: [(title: String, minutes: Int?)] = lengths.sorted().map {
      (RegistryDoing.lengthOption(count: $0), Optional($0))
    }
    if doing.plannedMinutes != nil { options.append((RegistryDoing.noLengthTitle, nil)) }
    for option in options {
      let chip = KitPillButton()
      chip.title = option.title
      chip.isOn = option.minutes != nil && option.minutes == doing.plannedMinutes
      chip.onPress = { [weak self] _ in self?.pickLength(option.minutes) }
      chips.addArrangedSubview(chip)
    }
  }

  // MARK: - Details

  /// Details, or ⌥⌘J: opens or closes the details in place.
  func toggleDetails() {
    guard isViewLoaded else { return }
    detailsOpen.toggle()
    if !detailsOpen {
      flushNotes()
      checklistView.flushPendingEdits()
      // The keyboard leaves a field that is about to fold away.
      if let responder = view.window?.firstResponder as? NSView, responder.isDescendant(of: detailsScroll) {
        focus()
      }
    }
    applyDetailsOpen(animated: true)
  }

  /// The content's height. The constraint gives way when the window is
  /// shorter, and the details scroll.
  private var openDetailsHeight: CGFloat {
    detailsStack.layoutSubtreeIfNeeded()
    return ceil(detailsStack.fittingSize.height) + 4
  }

  /// Folds the details open or closed. It animates; Reduce Motion makes it
  /// instant (`KitMotion`).
  private func applyDetailsOpen(animated: Bool) {
    detailsToggle.isOpen = detailsOpen
    let shortcut = RegistryActions.shortcut(for: .doToggleDetails)?.keycaps.joined() ?? ""
    let actionTitle = detailsOpen
      ? (RegistryActions.alternateTitles[.doToggleDetails]?["activeTitle"] ?? RegistryActions.title(.doToggleDetails))
      : RegistryActions.title(.doToggleDetails)
    detailsToggle.toolTip = shortcut.isEmpty ? actionTitle : "\(actionTitle) (\(shortcut))"
    let height = detailsOpen ? openDetailsHeight : 0
    if detailsOpen { detailsScroll.isHidden = false }
    let duration = animated && !KitMotion.reduce ? 0.22 : 0
    NSAnimationContext.runAnimationGroup({ ctx in
      ctx.duration = duration
      ctx.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
      ctx.allowsImplicitAnimation = duration > 0
      detailsHeight?.animator().constant = height
      detailsScroll.animator().alphaValue = detailsOpen ? 1 : 0
      view.layoutSubtreeIfNeeded()
    }, completionHandler: { [weak self] in
      // AppKit may call this off the main actor; hop back before touching UI.
      DispatchQueue.main.async {
        guard let self, !self.detailsOpen else { return }
        self.detailsScroll.isHidden = true
      }
    })
  }

  /// Open details follow their content (a step added, a file attached).
  private func refreshDetailsHeight() {
    guard isViewLoaded, detailsOpen else { return }
    detailsHeight?.constant = openDetailsHeight
  }

  // MARK: - Keyboard

  func focus() { view.window?.makeFirstResponder(view) }

  /// ⌘↩ in a field of the screen submits it. Elsewhere it is not the
  /// screen's.
  func handleCommandReturn() -> Bool {
    guard isViewLoaded, let editor = view.window?.firstResponder as? NSText else { return false }
    if stepField.currentEditor() === editor {
      submitStep()
      return true
    }
    if captureField.currentEditor() === editor {
      submitCapture()
      return true
    }
    return false
  }

  /// Esc. In a field it leaves the field first; on the screen it is Show
  /// List, which keeps the Do.
  private func cancel() {
    if view.window?.firstResponder is NSText {
      focus()
      return
    }
    showListPressed()
  }

  func control(_ control: NSControl, textView: NSTextView,
               doCommandBy commandSelector: Selector) -> Bool {
    switch commandSelector {
    case #selector(NSResponder.insertNewline(_:)):
      if control === stepField { submitStep() } else if control === captureField { submitCapture() }
      return true
    case #selector(NSResponder.cancelOperation(_:)):
      focus()
      return true
    default:
      return false
    }
  }

  func controlTextDidChange(_ obj: Notification) {
    (obj.object as? NSTextField)?.septenaFlattenPastedLineBreaks()
  }

  // The notes view's own keys: Esc leaves the notes and saves them.
  func textView(_ textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
    guard textView === notesView, commandSelector == #selector(NSResponder.cancelOperation(_:)) else { return false }
    flushNotes()
    focus()
    return true
  }

  func textDidChange(_ notification: Notification) {
    guard let textView = notification.object as? NSTextView, textView === notesView else { return }
    MarkdownNotesStyle.restyle(textView, fontSize: SeptenaKitTheme.notesFontSize)
    if notesCodeStrip.configure(text: textView.string) {
      refreshDetailsHeight()
    }
  }

  func textDidEndEditing(_ notification: Notification) {
    guard (notification.object as? NSTextView) === notesView else { return }
    flushNotes()
  }

  // MARK: - Actions

  /// Done from the screen (the button, or ⌘K over it): one line and the next
  /// task on Today follow.
  func done() {
    guard let doing else { return }
    flushNotes()
    let next = DoFlow.nextOnToday(after: doing.taskID, context: context)
    SeptenaKitDo.shared.done(doing)
    SeptenaKitAfterDone.shared.present(nextTaskID: next)
  }

  @objc private func donePressed() { done() }

  @objc private func stopPressed() {
    guard let doing else { return }
    flushNotes()
    SeptenaKitDo.shared.stop(doing)
  }

  @objc private func laterPressed() { presentLater() }

  func presentLater() {
    guard let doing else { return }
    flushNotes()
    onLater?(doing, laterButton)
  }

  @objc private func showListPressed() {
    flushNotes()
    SeptenaKitDo.shared.showList()
  }

  @objc private func attachFile() {
    attachmentsView.pickFilesToAttach()
  }

  @objc private func addReference() {
    guard let doing else { return }
    SeptenaKitAddReferencePopover.present(taskID: doing.taskID, relativeTo: addReferenceButton.bounds,
                                          of: addReferenceButton)
  }

  private func submitStep() {
    guard let doing else { return }
    DoFlow.addStep(taskID: doing.taskID, title: stepField.stringValue, mutator: mutator)
    stepField.stringValue = ""
    refreshChecklist()
    focus()
  }

  private func submitCapture() {
    DoFlow.capture(captureField.stringValue, mutator: mutator)
    captureField.stringValue = ""
  }

  private func toggleLengths() {
    lengthsOpen.toggle()
    refreshChips()
  }

  private func pickLength(_ minutes: Int?) {
    guard let doing else { return }
    DoStore.shared.setLength(sessionID: doing.sessionID, minutes: minutes)
    // The alert at the end needs a permission. Only a length asks for it.
    if minutes != nil { Task { await DoEndAlert.requestAccess() } }
    lengthsOpen = false
    refreshChips()
  }
}

/// Details: its word and a chevron that turns down when the details are
/// open. A click toggles them. Built as a view so the chevron can turn.
@MainActor
private final class KitDoDetailsToggle: NSView {
  var onPress: (() -> Void)?
  var title: String {
    get { label.stringValue }
    set {
      label.stringValue = newValue
      setAccessibilityLabel(newValue)
    }
  }

  var isOpen = false {
    didSet {
      guard isOpen != oldValue else { return }
      setAccessibilityExpanded(isOpen)
      let angle: CGFloat = isOpen ? -90 : 0
      if KitMotion.reduce {
        chevron.frameCenterRotation = angle
      } else {
        NSAnimationContext.runAnimationGroup { ctx in
          ctx.duration = 0.22
          chevron.animator().frameCenterRotation = angle
        }
      }
    }
  }

  private let chevron = NSImageView()
  private let label = NSTextField(labelWithString: "")

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    translatesAutoresizingMaskIntoConstraints = false
    chevron.image = NSImage(systemSymbolName: "chevron.right", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 10, weight: .semibold))
    chevron.contentTintColor = SeptenaKitTheme.inkSecondary
    chevron.wantsLayer = true
    label.font = SeptenaKitTheme.chip
    label.textColor = SeptenaKitTheme.inkSecondary
    label.setAccessibilityElement(false)
    chevron.setAccessibilityElement(false)
    for view in [chevron, label] as [NSView] {
      view.translatesAutoresizingMaskIntoConstraints = false
      addSubview(view)
    }
    NSLayoutConstraint.activate([
      chevron.leadingAnchor.constraint(equalTo: leadingAnchor),
      chevron.centerYAnchor.constraint(equalTo: label.centerYAnchor),
      chevron.widthAnchor.constraint(equalToConstant: 12),
      chevron.heightAnchor.constraint(equalToConstant: 12),
      label.leadingAnchor.constraint(equalTo: chevron.trailingAnchor, constant: 6),
      label.trailingAnchor.constraint(equalTo: trailingAnchor),
      label.topAnchor.constraint(equalTo: topAnchor, constant: 2),
      label.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -2),
    ])
    setAccessibilityElement(true)
    setAccessibilityRole(.disclosureTriangle)
    setAccessibilityExpanded(false)
  }

  required init?(coder: NSCoder) { fatalError("KitDoDetailsToggle is code-only") }

  override func mouseDown(with event: NSEvent) { onPress?() }

  override func accessibilityPerformPress() -> Bool {
    onPress?()
    return true
  }

  override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
}

/// The details' document view: flipped, so its content starts at the top.
@MainActor
private final class KitDoFlippedView: NSView {
  override var isFlipped: Bool { true }
}

/// The time of the Do in a thin ring of the accent color, never red. The
/// ring empties over a planned length or fills once an hour. A click shows
/// the lengths.
@MainActor
private final class KitDoRingView: NSView {
  var onPress: (() -> Void)?

  private static let lineWidth: CGFloat = 2
  private let label = NSTextField(labelWithString: "")
  private let track = CAShapeLayer()
  private let arc = CAShapeLayer()

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    translatesAutoresizingMaskIntoConstraints = false
    wantsLayer = true
    for shape in [track, arc] {
      shape.fillColor = nil
      shape.lineWidth = Self.lineWidth
      shape.lineCap = .round
      layer?.addSublayer(shape)
    }
    label.font = .monospacedDigitSystemFont(ofSize: SeptenaTypeScale.size(.largeTitle), weight: .semibold)
    label.textColor = SeptenaKitTheme.inkPrimary
    label.alignment = .center
    label.translatesAutoresizingMaskIntoConstraints = false
    label.setAccessibilityElement(false)
    addSubview(label)
    NSLayoutConstraint.activate([
      label.centerXAnchor.constraint(equalTo: centerXAnchor),
      label.centerYAnchor.constraint(equalTo: centerYAnchor),
    ])
    setAccessibilityElement(true)
    setAccessibilityRole(.button)
  }

  required init?(coder: NSCoder) { fatalError("KitDoRingView is code-only") }

  func show(time: String, fill: Double) {
    label.stringValue = time
    // The minute tick moves the arc in one step; the layer's own implicit
    // animation would sweep it, so it is turned off for reduced motion.
    CATransaction.begin()
    CATransaction.setDisableActions(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    arc.strokeEnd = CGFloat(min(1, max(0, fill)))
    CATransaction.commit()
  }

  override func layout() {
    super.layout()
    let inset = Self.lineWidth / 2 + 1
    let rect = bounds.insetBy(dx: inset, dy: inset)
    // Starts at the top and runs clockwise, like the SwiftUI ring.
    let path = CGMutablePath()
    path.addArc(center: CGPoint(x: rect.midX, y: rect.midY), radius: rect.width / 2,
                startAngle: .pi / 2, endAngle: .pi / 2 - 2 * .pi, clockwise: true)
    for shape in [track, arc] {
      shape.frame = bounds
      shape.path = path
    }
    updateColors()
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    updateColors()
  }

  private func updateColors() {
    effectiveAppearance.performAsCurrentDrawingAppearance {
      track.strokeColor = NSColor.separatorColor.cgColor
      arc.strokeColor = AppearancePreferences.shared.accentNSColor.cgColor
    }
  }

  override func mouseDown(with event: NSEvent) { onPress?() }

  override func accessibilityPerformPress() -> Bool {
    onPress?()
    return true
  }

  override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
}

/// The screen's page. It takes the keyboard, so Esc has a target when no
/// field is being edited.
@MainActor
private final class KitDoRootView: NSView {
  var onCancel: (() -> Void)?
  var onToggleDetails: (() -> Void)?

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    let backdrop = KitPageBackdropView()
    backdrop.translatesAutoresizingMaskIntoConstraints = false
    addSubview(backdrop)
    NSLayoutConstraint.activate([
      backdrop.topAnchor.constraint(equalTo: topAnchor),
      backdrop.leadingAnchor.constraint(equalTo: leadingAnchor),
      backdrop.trailingAnchor.constraint(equalTo: trailingAnchor),
      backdrop.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitDoRootView is code-only") }

  override var acceptsFirstResponder: Bool { true }

  override func keyDown(with event: NSEvent) {
    if event.keyCode == 53 {
      cancelOperation(nil)
    } else {
      super.keyDown(with: event)
    }
  }

  override func cancelOperation(_ sender: Any?) { onCancel?() }

  /// `do.toggleDetails` (⌥⌘J), read from the registry. The window offers a
  /// key equivalent to its views before the menu bar, and the screen is in
  /// the window only while it shows, so the key works only here, also while
  /// a field of the screen is being edited.
  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if let shortcut = RegistryActions.shortcut(for: .doToggleDetails),
       event.type == .keyDown,
       event.modifierFlags.intersection(.deviceIndependentFlagsMask) == shortcut.appKitModifiers,
       event.charactersIgnoringModifiers?.lowercased() == shortcut.appKitKeyEquivalent {
      onToggleDetails?()
      return true
    }
    return super.performKeyEquivalent(with: event)
  }
}
#endif
