#if os(macOS)
import AppKit
import SwiftData

// The Do screen (docs/DO_SPEC.md §4, the new design of #604): one task in
// place of the list, on the Mac where the user started it or chose Do Here.
// Top to bottom: where the user stopped (or how many times they were on it),
// the title, the first step, the time in a thin ring with the lengths, a
// capture field to the Inbox, and the exits. The reads and writes of each
// part are `DoFlow`'s, shared with the SwiftUI screen. The shell window swaps
// it in and out (`SeptenaKitWindowController`).
@MainActor
final class SeptenaKitDoScreenController: NSViewController, NSTextFieldDelegate {
  /// Later: the window opens the When popover at the button.
  var onLater: ((DoState, NSView) -> Void)?

  private static let columnWidth: CGFloat = 560
  private static let ringSize: CGFloat = 192

  // surface-part: doing.showList (Esc is cancelOperation on the root view)
  private lazy var showListButton = SeptenaKitDo.button(.doShowList, target: self, action: #selector(showListPressed))
  // surface-part: doing.lastTime
  private let leadTitle = NSTextField(labelWithString: RegistryDoing.lastTimeTitle)
  private let leadNote = NSTextField(wrappingLabelWithString: "")
  // surface-part: doing.title
  private let titleLabel = NSTextField(wrappingLabelWithString: "")
  // surface-part: doing.firstStep (the step, or the field when there is no checklist)
  private let stepButton = KitDoStepView()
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
  private var step: ChecklistItem?
  /// The length chips show until one is picked; a click on the time shows
  /// them again.
  private var lengthsOpen = false
  private var observers: [NSObjectProtocol] = []

  private var context: ModelContext { LocalStore.shared.container.mainContext }
  private var mutator: TaskMutator { SeptenaServices.shared.taskMutator }

  // MARK: - View

  override func loadView() {
    let root = KitDoRootView()
    root.onCancel = { [weak self] in self?.cancel() }

    showListButton.isBordered = false
    showListButton.contentTintColor = SeptenaKitTheme.inkSecondary

    leadTitle.font = SeptenaKitTheme.chip
    leadTitle.textColor = SeptenaKitTheme.inkSecondary
    leadNote.font = SeptenaKitTheme.taskTitle
    leadNote.textColor = SeptenaKitTheme.inkPrimary
    leadNote.isSelectable = true
    let lead = NSStackView(views: [leadTitle, leadNote])
    lead.orientation = .vertical
    lead.alignment = .leading
    lead.spacing = 4

    titleLabel.font = .systemFont(ofSize: SeptenaTypeScale.size(.largeTitle), weight: .semibold)
    titleLabel.textColor = SeptenaKitTheme.inkPrimary
    titleLabel.isSelectable = true
    titleLabel.setAccessibilityRole(.staticText)

    let stepFont = KitDoStepView.font
    stepButton.onPress = { [weak self] in self?.stepPressed() }

    stepField.placeholderString = RegistryDoing.firstStepTitle
    stepField.setAccessibilityLabel(RegistryDoing.firstStepTitle)
    stepField.font = stepFont
    stepField.isBordered = false
    stepField.drawsBackground = false
    stepField.focusRingType = .none
    stepField.delegate = self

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

    let top = NSStackView(views: [showListButton, lead, titleLabel, stepButton, stepField])
    top.orientation = .vertical
    top.alignment = .leading
    top.spacing = 18
    top.setCustomSpacing(24, after: showListButton)

    let bottom = NSStackView(views: [captureField, doneButton, smallExits])
    bottom.orientation = .vertical
    bottom.alignment = .leading
    bottom.spacing = 10

    let column = NSView()
    for part in [top, time, bottom] as [NSView] {
      part.translatesAutoresizingMaskIntoConstraints = false
      column.addSubview(part)
    }
    column.translatesAutoresizingMaskIntoConstraints = false
    root.addSubview(column)

    let wide = column.widthAnchor.constraint(equalToConstant: Self.columnWidth)
    wide.priority = .defaultHigh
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

      bottom.topAnchor.constraint(greaterThanOrEqualTo: time.bottomAnchor, constant: 24),
      bottom.leadingAnchor.constraint(equalTo: column.leadingAnchor),
      bottom.trailingAnchor.constraint(equalTo: column.trailingAnchor),
      bottom.bottomAnchor.constraint(equalTo: column.bottomAnchor),

      ring.widthAnchor.constraint(equalToConstant: Self.ringSize),
      ring.heightAnchor.constraint(equalToConstant: Self.ringSize),
    ]
    // The wrapping parts take the column's width; the exits fill it.
    for view in [lead, leadNote, titleLabel, stepButton, stepField] as [NSView] {
      constraints.append(view.widthAnchor.constraint(equalTo: top.widthAnchor))
    }
    for view in [captureField, doneButton, smallExits] as [NSView] {
      constraints.append(view.widthAnchor.constraint(equalTo: bottom.widthAnchor))
    }
    NSLayoutConstraint.activate(constraints)
    view = root

    observers.append(NotificationCenter.default.addObserver(
      forName: .septenaTasksChanged, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.refreshStep() }
    })
    observers.append(NotificationCenter.default.addObserver(
      forName: SeptenaKitDo.ticked, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.refreshTime() }
    })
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
    self.doing = doing
    titleLabel.stringValue = doing.title
    if isNew {
      // Read once per Do: they do not change during it.
      let note = DoStore.shared.lastNote(taskID: doing.taskID)
      let count = DoFlow.doCount(taskID: doing.taskID)
      leadTitle.stringValue = note == nil ? RegistryDoing.timesOnThis(count: count) : RegistryDoing.lastTimeTitle
      leadNote.stringValue = note ?? ""
      leadNote.isHidden = note == nil
      leadTitle.superview?.isHidden = note == nil && count < 2
      stepField.stringValue = ""
      captureField.stringValue = ""
      lengthsOpen = doing.plannedMinutes == nil
    } else if lengthPicked {
      // A length picked on another device closes the chips here too.
      lengthsOpen = false
    }
    refreshStep()
    refreshChips()
    refreshTime()
  }

  /// The first open step, large; with no checklist, the line to type one.
  private func refreshStep() {
    guard let doing else { return }
    let first = DoFlow.firstStep(taskID: doing.taskID, context: context)
    step = first.step
    stepButton.title = first.step?.title ?? ""
    stepButton.isHidden = first.step == nil
    stepField.isHidden = first.hasChecklist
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

  // MARK: - Actions

  /// Done from the screen (the button, or ⌘K over it): one line and the next
  /// task on Today follow.
  func done() {
    guard let doing else { return }
    let next = DoFlow.nextOnToday(after: doing.taskID, context: context)
    SeptenaKitDo.shared.done(doing)
    SeptenaKitAfterDone.shared.present(nextTaskID: next)
  }

  @objc private func donePressed() { done() }

  @objc private func stopPressed() {
    guard let doing else { return }
    SeptenaKitDo.shared.stop(doing)
  }

  @objc private func laterPressed() { presentLater() }

  func presentLater() {
    guard let doing else { return }
    onLater?(doing, laterButton)
  }

  @objc private func showListPressed() {
    SeptenaKitDo.shared.showList()
  }

  private func stepPressed() {
    guard let step else { return }
    DoFlow.checkStep(step, mutator: mutator)
    refreshStep()
  }

  private func submitStep() {
    guard let doing else { return }
    DoFlow.addStep(taskID: doing.taskID, title: stepField.stringValue, mutator: mutator)
    stepField.stringValue = ""
    refreshStep()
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

/// The first open step, large, behind its open circle. A click checks it.
/// Built as a view, not a button, so a long step wraps.
@MainActor
private final class KitDoStepView: NSView {
  static var font: NSFont { .systemFont(ofSize: SeptenaTypeScale.size(.title2)) }

  var onPress: (() -> Void)?
  var title: String {
    get { label.stringValue }
    set {
      label.stringValue = newValue
      setAccessibilityLabel(newValue)
    }
  }

  private let circle = NSImageView()
  private let label = NSTextField(wrappingLabelWithString: "")

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    translatesAutoresizingMaskIntoConstraints = false
    circle.image = NSImage(systemSymbolName: "circle", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: Self.font.pointSize, weight: .regular))
    circle.contentTintColor = SeptenaKitTheme.iconMuted
    label.font = Self.font
    label.textColor = SeptenaKitTheme.inkPrimary
    label.setAccessibilityElement(false)
    for view in [circle, label] as [NSView] {
      view.translatesAutoresizingMaskIntoConstraints = false
      addSubview(view)
    }
    circle.setContentHuggingPriority(.required, for: .horizontal)
    NSLayoutConstraint.activate([
      circle.leadingAnchor.constraint(equalTo: leadingAnchor),
      circle.firstBaselineAnchor.constraint(equalTo: label.firstBaselineAnchor),
      label.leadingAnchor.constraint(equalTo: circle.trailingAnchor, constant: 12),
      label.trailingAnchor.constraint(equalTo: trailingAnchor),
      label.topAnchor.constraint(equalTo: topAnchor),
      label.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
    setAccessibilityElement(true)
    setAccessibilityRole(.checkBox)
  }

  required init?(coder: NSCoder) { fatalError("KitDoStepView is code-only") }

  override func layout() {
    super.layout()
    // A wrapping label needs its width to know its height.
    let width = max(0, label.frame.width)
    if label.preferredMaxLayoutWidth != width { label.preferredMaxLayoutWidth = width }
  }

  override func mouseDown(with event: NSEvent) { onPress?() }

  override func accessibilityPerformPress() -> Bool {
    onPress?()
    return true
  }

  override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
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
}
#endif
