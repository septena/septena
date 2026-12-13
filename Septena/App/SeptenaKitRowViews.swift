#if os(macOS)
import AppKit

// Drawing primitives shared by the AppKit shell's rows and sidebar — the
// AppKit renderings of the SwiftUI components they name. Geometry constants
// are copied from those views deliberately (they're the spec), and each says
// which one it mirrors so a change there has an obvious landing site here.
//
// These draw with NSBezierPath rather than hosting the SwiftUI originals:
// a hosting view per row is the classic AppKit scroll-perf trap, and speed is
// the whole reason this shell exists. Everything below is a leaf glyph.

// MARK: - Checkbox

/// The task checkbox — AppKit rendering of `TaskCheckbox`. Uses a standard
/// macOS `NSButton` checkbox (`setButtonType(.switch)`) for every standard open
/// and done state so light mode, dark mode, Liquid Glass, and the user's System
/// Settings accent work natively. Falls back to custom `NSBezierPath` drawing
/// only for open states the system control cannot express: dashed (unratified
/// proposal / New task placeholder). The marks over the box (Today sun, faded
/// box, unread dot) come from `registry/surfaces.json` `taskRow.box`, and the
/// checkbox draws nothing else.
///
/// A real `NSButton`, not a hand-tracked `NSView`. Same lesson as
/// `KitDisclosureView` / `KitScreenTitleCell`: `NSTableView`'s mouseDown
/// tracking loop eats mouseUp before a custom view's pair can fire, so
/// checkbox taps were intermittent. An `NSControl` brings its own tracking.
@MainActor
final class KitCheckboxView: NSButton {
  static let boxSize: CGFloat = 14
  /// Matches `Theme.checkboxTap` on macOS — the hit column, not the glyph.
  static let tapSize: CGFloat = 22
  private static let corner: CGFloat = 3.5
  private static let stroke: CGFloat = 1.2

  /// Native macOS checkbox shown for every standard checkable state.
  private let standardBox = NSButton(checkboxWithTitle: "", target: nil, action: nil)
  /// Non-interactive overlay above `standardBox` for the unread-context corner
  /// dot and fresh-agent cue ring.
  private let cueOverlay = KitCheckboxCueOverlay()

  var isDone = false { didSet { syncDisplay() } }
  var isDashed = false { didSet { syncDisplay() } }
  /// The Today sun (`taskRow.box.today`, ADR 0068): an open, not-dashed box
  /// draws a small sun at its center. The caller decides the rule
  /// (`TaskRowMarks.showsTodaySun`). A click still completes the task.
  var isToday = false { didSet { syncDisplay() } }
  /// The faded mark (`taskRow.box.faded`): the outline of an open, not-dashed
  /// box drops to the mark's `boxOpacity`, with nothing inside. The caller
  /// decides the rule (`TaskRowMarks.showsFadedMark`); it wins over the sun.
  var isFadedMark = false { didSet { syncDisplay() } }
  /// Days carried on Today as 0…1 (`SeptenaTask.todayTenureFill`). The box
  /// draws nothing for it: the cell fades its row instead (`TaskFade`). Kept
  /// for the VoiceOver hint only.
  var tenureFill: Double? = nil { didSet { refreshAccessibility() } }
  /// Unread agent context on a committed task — the haloed corner dot.
  var cornerDot = false { didSet { syncDisplay() } }
  /// When the accept close started (`ProposalAcceptMotion`), while it plays:
  /// the box was dashed a moment ago and the dashes now close into a solid
  /// line, drawn frame by frame on the registry curve. `nil` stops it.
  var acceptCloseStart: Date? = nil {
    didSet { if acceptCloseStart != oldValue { refreshAcceptClose() } }
  }
  /// Drives the accept close's frames; nil when no close plays.
  private var closeLink: CADisplayLink?
  /// Select mode (#841, a multi-selection of two or more rows): non-nil draws
  /// the selection mark (`registry/icons.json` `selection.mark`) in place of
  /// the box, filled when true. A click then runs `onSelectionToggle`.
  var selectionMark: Bool? = nil { didSet { if selectionMark != oldValue { syncDisplay() } } }
  var onToggle: (() -> Void)?
  var onSelectionToggle: (() -> Void)?

  override var isEnabled: Bool {
    didSet { standardBox.isEnabled = isEnabled }
  }

  private var usesStandardBox: Bool {
    if selectionMark != nil { return false }
    if isDone && !AppearancePreferences.shared.isColorful { return false }
    return isDone || (!isDashed && closeLink == nil)
  }

  /// Starts or stops the accept close. Reduce Motion draws the solid box at once.
  private func refreshAcceptClose() {
    let plays = acceptCloseStart.map { ProposalAcceptMotion.elapsedFraction(since: $0) < 1 } ?? false
    if plays, !isDashed, !isDone, !KitMotion.reduce {
      if closeLink == nil {
        let link = displayLink(target: self, selector: #selector(stepAcceptClose))
        link.add(to: .main, forMode: .common)
        closeLink = link
      }
    } else if let link = closeLink {
      link.invalidate()
      closeLink = nil
    }
    syncDisplay()
  }

  @objc private func stepAcceptClose() {
    guard let start = acceptCloseStart, !isDashed, !isDone,
          ProposalAcceptMotion.elapsedFraction(since: start) < 1 else {
      closeLink?.invalidate()
      closeLink = nil
      syncDisplay()
      return
    }
    needsDisplay = true
  }

  func refreshAppearance() {
    syncDisplay()
  }

  override var intrinsicContentSize: NSSize {
    NSSize(width: Self.tapSize, height: Self.tapSize)
  }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    isBordered = false
    bezelStyle = .inline
    title = ""
    imagePosition = .imageOnly
    target = self
    action = #selector(fire)
    // Keyboard focus stays on the table — mirrors `.focusable(false)` on the
    // SwiftUI checkbox, so Space can never activate a completion.
    refusesFirstResponder = true

    standardBox.title = ""
    standardBox.imagePosition = .imageOnly
    standardBox.controlSize = .regular
    standardBox.refusesFirstResponder = true
    standardBox.target = self
    standardBox.action = #selector(fireFromStandard)
    standardBox.translatesAutoresizingMaskIntoConstraints = false
    standardBox.kitA11yIgnore()

    cueOverlay.translatesAutoresizingMaskIntoConstraints = false
    cueOverlay.kitA11yIgnore()

    addSubview(standardBox)
    addSubview(cueOverlay)
    NSLayoutConstraint.activate([
      standardBox.centerXAnchor.constraint(equalTo: centerXAnchor),
      standardBox.centerYAnchor.constraint(equalTo: centerYAnchor),
      cueOverlay.leadingAnchor.constraint(equalTo: leadingAnchor),
      cueOverlay.trailingAnchor.constraint(equalTo: trailingAnchor),
      cueOverlay.topAnchor.constraint(equalTo: topAnchor),
      cueOverlay.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])

    syncDisplay()
  }

  required init?(coder: NSCoder) { fatalError("KitCheckboxView is code-only") }

  private func syncDisplay() {
    let useStandard = usesStandardBox
    standardBox.isHidden = !useStandard
    if useStandard {
      // row-mark: taskRow.box.open, taskRow.box.done
      standardBox.state = isDone ? .on : .off
    }
    cueOverlay.cornerDot = selectionMark == nil && !isDone && cornerDot
    let showsBoxMark = selectionMark == nil && !isDone && !isDashed
    cueOverlay.fadedMark = showsBoxMark && isFadedMark
    // The faded box: the open outline fades, the checked box stays full.
    standardBox.alphaValue = cueOverlay.fadedMark
      ? CGFloat(RegistryTaskRow.item(.taskRowBoxFaded).boxOpacity) : 1
    cueOverlay.todaySun = showsBoxMark && !isFadedMark && isToday
    cueOverlay.isHidden = !cueOverlay.cornerDot
      && !cueOverlay.todaySun && !cueOverlay.fadedMark
    cueOverlay.needsDisplay = !cueOverlay.isHidden
    if !cueOverlay.cornerDot { cueOverlay.cancelDotPop() }
    needsDisplay = true
    refreshAccessibility()
  }

  @objc private func fireFromStandard() {
    // Keep the native control synced to the model; `onToggle` drives `isDone`.
    standardBox.state = isDone ? .on : .off
    fire()
  }

  @objc private func fire() {
    if selectionMark != nil {
      onSelectionToggle?()
      return
    }
    // Celebrate on the way IN only, like SwiftUI's `playFeel()` — unchecking
    // is a correction, not an achievement. `isDone` is still the pre-toggle
    // state here, so this fires exactly once per completion.
    if !isDone {
      playPulse(color: SeptenaKitTheme.checkboxFill)
      // The trackpad answers the check (docs/HAPTICS_SPEC.md §4). A pointer
      // click only: VoiceOver and the keyboard press this button too.
      if KitHaptics.isPointerEvent { KitHaptics.commit() }
    }
    onToggle?()
  }

  // MARK: - Cue pulses

  /// The live ring, if one is mid-flight. Replaced rather than queued, so
  /// rapid checking never stacks motion (the SwiftUI feels have the same
  /// "ends at rest, nothing lingers" contract).
  private var pulseLayer: CAShapeLayer?

  /// One ring pulse from the box outward — the AppKit twin of `TaskCheckbox`'s
  /// `pulse(color:reach:)`, same tokens (`motion.completion`): `ringFromScale`
  /// → `reach`, `ringOpacity` → 0, ease-out over `pulseRingMs`. `reach` is a multiple of the box; an ordinary check
  /// travels 1.9, a Today promote stays tighter at 1.6.
  ///
  /// A layer rather than `draw(_:)` because the ring has to leave the box's
  /// 22pt hit column, which a redraw inside `bounds` cannot do. `masksToBounds`
  /// is explicitly false for the same reason.
  func playPulse(color: NSColor, reach: CGFloat = CGFloat(RegistryTokens.CompletionMotion.ringToScale)) {
    guard !KitMotion.reduce else { return }
    wantsLayer = true
    layer?.masksToBounds = false
    pulseLayer?.removeFromSuperlayer()
    guard let host = layer else { return }

    let box = NSRect(x: (bounds.width - Self.boxSize) / 2,
                     y: (bounds.height - Self.boxSize) / 2,
                     width: Self.boxSize, height: Self.boxSize)
    let ring = CAShapeLayer()
    // Frame == bounds so the layer's own centre is the box's centre, which is
    // what makes `transform.scale` expand symmetrically around the box.
    ring.frame = bounds
    ring.path = CGPath(roundedRect: box, cornerWidth: Self.corner,
                       cornerHeight: Self.corner, transform: nil)
    ring.fillColor = nil
    effectiveAppearance.performAsCurrentDrawingAppearance {
      ring.strokeColor = color.cgColor
    }
    ring.lineWidth = Self.stroke
    ring.opacity = 0
    host.addSublayer(ring)
    pulseLayer = ring

    let scale = CABasicAnimation(keyPath: "transform.scale")
    scale.fromValue = RegistryTokens.CompletionMotion.ringFromScale
    scale.toValue = reach
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = RegistryTokens.CompletionMotion.ringOpacity
    fade.toValue = 0
    let group = CAAnimationGroup()
    group.animations = [scale, fade]
    group.duration = Double(RegistryTokens.CompletionMotion.pulseRingMs) / 1000
    group.timingFunction = CAMediaTimingFunction(name: .easeOut)
    ring.add(group, forKey: "pulse")

    DispatchQueue.main.asyncAfter(deadline: .now() + Double(RegistryTokens.CompletionMotion.pulseRingMs) / 1000) { [weak ring, weak self] in
      ring?.removeFromSuperlayer()
      if self?.pulseLayer === ring { self?.pulseLayer = nil }
    }
  }

  /// An agent replied (docs/HAPTICS_SPEC.md §3.1): the unread corner dot
  /// pops in (`motion.remoteMoment`). Does nothing when the box shows no dot
  /// or under Reduce Motion (the dot is already at rest).
  func popCornerDot() {
    guard !KitMotion.reduce, !cueOverlay.isHidden, cueOverlay.cornerDot else { return }
    cueOverlay.popCornerDot()
  }

  /// VoiceOver: real checkbox role + shared `TaskA11y` vocabulary. Press
  /// activates `onToggle` (same as a mouse click on the box).
  private func refreshAccessibility() {
    if let selectionMark {
      kitA11yElement(
        role: .checkBox,
        label: RegistryActions.title(.taskSelect),
        value: selectionMark ? 1 : 0)
      return
    }
    kitA11yElement(
      role: .checkBox,
      label: TaskA11y.checkboxLabel(),
      value: TaskA11y.checkboxValue(isDone: isDone),
      help: TaskA11y.checkboxHelp(isDone: isDone,
                                  isDashed: isDashed,
                                  isToday: isToday,
                                  tenureFill: tenureFill,
                                  cornerDot: cornerDot))
  }

  override func draw(_ dirtyRect: NSRect) {
    if let selectionMark {
      drawSelectionMark(isSelected: selectionMark)
      return
    }
    guard !usesStandardBox else { return }

    let box = NSRect(x: (bounds.width - Self.boxSize) / 2,
                     y: (bounds.height - Self.boxSize) / 2,
                     width: Self.boxSize, height: Self.boxSize)
    if isDone {
      let path = NSBezierPath(roundedRect: box, xRadius: Self.corner, yRadius: Self.corner)
      SeptenaKitTheme.checkboxFill.setFill()
      path.fill()

      let check = NSBezierPath()
      check.lineWidth = 1.75
      check.lineCapStyle = .round
      check.lineJoinStyle = .round
      check.move(to: NSPoint(x: box.minX + box.width * 0.23, y: box.minY + box.height * 0.53))
      check.line(to: NSPoint(x: box.minX + box.width * 0.43, y: box.minY + box.height * 0.72))
      check.line(to: NSPoint(x: box.minX + box.width * 0.78, y: box.minY + box.height * 0.30))
      SeptenaKitTheme.checkboxCheck.setStroke()
      check.stroke()
      return
    }
    let inset = box.insetBy(dx: Self.stroke / 2, dy: Self.stroke / 2)
    let path = NSBezierPath(roundedRect: inset, xRadius: Self.corner, yRadius: Self.corner)
    path.lineWidth = Self.stroke
    // row-mark: taskRow.box.proposal
    if isDashed {
      // Unratified proposal — the readiness form from language v2.
      let dash = ProposalAcceptMotion.dash(progress: 0)
      path.setLineDash(dash, count: dash.count, phase: 0)
    } else if closeLink != nil, let start = acceptCloseStart {
      // The accept close: the gap shrinks to 0 on the registry curve.
      let progress = ProposalAcceptMotion.eased(ProposalAcceptMotion.elapsedFraction(since: start))
      if progress < 1 {
        let dash = ProposalAcceptMotion.dash(progress: progress)
        path.setLineDash(dash, count: dash.count, phase: 0)
      }
    }
    SeptenaKitTheme.checkboxStroke.setStroke()
    path.stroke()
  }
}

extension KitCheckboxView {
  /// Diameter of the selection mark glyph. Matches `SelectionMark` on macOS.
  fileprivate static let markPointSize: CGFloat = 15

  /// The SwiftUI `SelectionMark`, drawn: an empty ring in the open-box ink, or
  /// the accent disc with the accent's check ink.
  fileprivate func drawSelectionMark(isSelected: Bool) {
    let name = RegistryIcons.sfSymbol(for: "selection.mark", on: isSelected)
    var config = NSImage.SymbolConfiguration(pointSize: Self.markPointSize, weight: .regular)
    config = config.applying(isSelected
      ? NSImage.SymbolConfiguration(paletteColors: [SeptenaKitTheme.checkboxCheck, SeptenaKitTheme.checkboxFill])
      : NSImage.SymbolConfiguration(paletteColors: [SeptenaKitTheme.checkboxStroke]))
    guard let image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?
      .withSymbolConfiguration(config) else { return }
    let size = image.size
    let rect = NSRect(x: (bounds.width - size.width) / 2,
                      y: (bounds.height - size.height) / 2,
                      width: size.width, height: size.height)
    image.draw(in: rect)
  }
}

/// Non-interactive overlay drawing the unread-context corner dot above `KitCheckboxView`'s standard checkbox control, and the box marks
/// (Today sun, faded mark) inside the empty box.
@MainActor
private final class KitCheckboxCueOverlay: NSView {
  var cornerDot = false
  var todaySun = false
  var fadedMark = false
  /// The layer that plays the corner dot pop. While it lives, `draw` leaves
  /// the dot out, so the dot shows once.
  private var dotPopLayer: CALayer?

  override var isFlipped: Bool { true }

  /// The dot's centre in this view, the one place both the drawn dot and the
  /// pop layer read it.
  private var dotCenter: NSPoint {
    let boxSize = KitCheckboxView.boxSize
    return NSPoint(x: (bounds.width - boxSize) / 2 + boxSize,
                   y: (bounds.height - boxSize) / 2)
  }

  /// Pop the corner dot: scale `dotFromScale` through `dotPeakScale` to rest
  /// over `dotPopMs`, fading in over the first third. A layer plays it; the
  /// drawn dot comes back when the layer goes.
  func popCornerDot() {
    cancelDotPop()
    wantsLayer = true
    guard let host = layer else { return }
    let center = dotCenter
    let pop = CALayer()
    pop.frame = CGRect(x: center.x - 5, y: center.y - 5, width: 10, height: 10)
    let halo = CALayer()
    halo.frame = pop.bounds
    halo.cornerRadius = 5
    let dot = CALayer()
    dot.frame = pop.bounds.insetBy(dx: 1.5, dy: 1.5)
    dot.cornerRadius = 3.5
    effectiveAppearance.performAsCurrentDrawingAppearance {
      halo.backgroundColor = SeptenaKitTheme.cardSurface.cgColor
      dot.backgroundColor = SeptenaKitTheme.checkboxFill.cgColor
    }
    pop.addSublayer(halo)
    pop.addSublayer(dot)
    host.addSublayer(pop)
    dotPopLayer = pop
    needsDisplay = true

    let motion = RegistryTokens.RemoteMomentMotion.self
    let scale = CAKeyframeAnimation(keyPath: "transform.scale")
    scale.values = [motion.dotFromScale, motion.dotPeakScale, 1.0]
    scale.keyTimes = [0, 0.55, 1]
    scale.timingFunctions = [CAMediaTimingFunction(name: .easeOut),
                             CAMediaTimingFunction(name: .easeInEaseOut)]
    let fade = CAKeyframeAnimation(keyPath: "opacity")
    fade.values = [0, 1, 1]
    fade.keyTimes = [0, 0.3, 1]
    let group = CAAnimationGroup()
    group.animations = [scale, fade]
    group.duration = TimeInterval(motion.dotPopMs) / 1000
    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self, weak pop] in
      MainActor.assumeIsolated {
        guard let self, let pop, self.dotPopLayer === pop else { return }
        self.cancelDotPop()
      }
    }
    pop.add(group, forKey: "septena.dotPop")
    CATransaction.commit()
  }

  /// Drop a pop mid-flight (the dot went, or the cell was reused): the drawn
  /// dot takes over.
  func cancelDotPop() {
    guard let pop = dotPopLayer else { return }
    pop.removeFromSuperlayer()
    dotPopLayer = nil
    needsDisplay = true
  }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override func draw(_ dirtyRect: NSRect) {
    let boxSize = KitCheckboxView.boxSize
    let box = NSRect(x: (bounds.width - boxSize) / 2,
                     y: (bounds.height - boxSize) / 2,
                     width: boxSize, height: boxSize)

    // row-mark: taskRow.box.today, taskRow.box.faded
    // The box mark, centered inside the empty box at about half its size
    // (`RegistryTaskRow.boxMarks`, matches iOS TaskCheckbox and Web): the
    // faded mark in muted ink, else the Today sun.
    let markID: RegistryTaskRowItemID? = fadedMark ? .taskRowBoxFaded : (todaySun ? .taskRowBoxToday : nil)
    // A mark with no icon (the faded box) draws nothing inside the box.
    if let markID, RegistryTaskRow.item(markID).sfSymbol != nil {
      let mark = RegistryTaskRow.item(markID)
      let fallback = markID == .taskRowBoxFaded ? SeptenaKitTheme.inkSecondary : SeptenaKitTheme.todayAccent
      let color = SeptenaKitTheme.taskRowColor(mark.color) ?? fallback
      let config = NSImage.SymbolConfiguration(pointSize: boxSize * 0.5, weight: .semibold)
        .applying(NSImage.SymbolConfiguration(paletteColors: [color]))
      if let image = NSImage(systemSymbolName: mark.sfSymbol ?? "circle", accessibilityDescription: nil)?
        .withSymbolConfiguration(config) {
        let size = image.size
        // The overlay is flipped: `respectFlipped` keeps the glyph upright.
        image.draw(in: NSRect(x: box.midX - size.width / 2, y: box.midY - size.height / 2,
                              width: size.width, height: size.height),
                   from: .zero, operation: .sourceOver, fraction: CGFloat(mark.opacity),
                   respectFlipped: true, hints: nil)
      }
    }

    // row-mark: taskRow.box.unread
    // Conversation corner dot in the app's active accent color, haloed so it
    // reads cleanly on any row background (matches iOS TaskCheckbox and Web).
    if cornerDot && dotPopLayer == nil {
      let center = dotCenter
      let halo = NSRect(x: center.x - 5, y: center.y - 5, width: 10, height: 10)
      SeptenaKitTheme.cardSurface.setFill()
      NSBezierPath(ovalIn: halo).fill()
      let dot = NSRect(x: center.x - 3.5, y: center.y - 3.5, width: 7, height: 7)
      SeptenaKitTheme.checkboxFill.setFill()
      NSBezierPath(ovalIn: dot).fill()
    }
  }
}

// MARK: - Chip

/// Non-interactive `NSGlassEffectView` backdrop for macOS 26/27 pills/chips so
/// clicks pass cleanly to the owning button or table row.
@MainActor
final class KitPassthroughGlassView: NSGlassEffectView {
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

/// A status pill on a row (`Waiting on Anna`, an assignee), 1:1 with the
/// SwiftUI `TaskStatusPill` — OS 26/27 frosted Liquid Glass capsule (falling back to solid `chipFill`
/// under Reduce Transparency).
@MainActor
final class KitChipView: NSView {
  private let glass = KitPassthroughGlassView()
  private let icon = NSImageView()
  private let label = NSTextField(labelWithString: "")

  init() {
    super.init(frame: .zero)
    wantsLayer = true
    layer?.cornerRadius = 9
    layer?.masksToBounds = false

    glass.style = .regular
    glass.cornerRadius = 9
    glass.translatesAutoresizingMaskIntoConstraints = false
    addSubview(glass)

    icon.translatesAutoresizingMaskIntoConstraints = false
    icon.contentTintColor = SeptenaKitTheme.inkSecondary
    label.translatesAutoresizingMaskIntoConstraints = false
    label.font = SeptenaKitTheme.chip
    label.textColor = SeptenaKitTheme.inkSecondary
    label.lineBreakMode = .byTruncatingTail
    addSubview(icon)
    addSubview(label)
    NSLayoutConstraint.activate([
      glass.leadingAnchor.constraint(equalTo: leadingAnchor),
      glass.trailingAnchor.constraint(equalTo: trailingAnchor),
      glass.topAnchor.constraint(equalTo: topAnchor),
      glass.bottomAnchor.constraint(equalTo: bottomAnchor),
      icon.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 6),
      icon.centerYAnchor.constraint(equalTo: centerYAnchor),
      icon.widthAnchor.constraint(equalToConstant: 9),
      icon.heightAnchor.constraint(equalToConstant: 9),
      label.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: 3),
      label.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -7),
      label.centerYAnchor.constraint(equalTo: centerYAnchor),
      heightAnchor.constraint(equalToConstant: 18),
    ])
    syncGlass()
  }

  required init?(coder: NSCoder) { fatalError("KitChipView is code-only") }

  func configure(symbol: String, title: String) {
    var config = NSImage.SymbolConfiguration(pointSize: 9, weight: .medium)
    config = config.applying(.init(paletteColors: [SeptenaKitTheme.inkSecondary]))
    icon.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
      .withSymbolConfiguration(config)
    label.stringValue = title
    syncGlass()
  }

  /// A CGColor is a resolved snapshot, so the fill has to be re-resolved when
  /// the appearance flips (updateLayer only runs if the view opts in).
  override var wantsUpdateLayer: Bool { true }

  override func updateLayer() {
    syncGlass()
  }

  private func syncGlass() {
    let reduce = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
    glass.isHidden = reduce
    layer?.backgroundColor = reduce ? SeptenaKitTheme.chipFill.cgColor : NSColor.clear.cgColor
  }
}

/// A one-tap action capsule at the end of a task row: Restore, Keep, Let go
/// (`taskRow.restore`, `taskRow.fadedActions`). A flat `chipFill` capsule in
/// the chip face, with the registry icon before the title when the item has
/// one. It never takes keyboard focus: Space on a selected row must not press it.
@MainActor
final class KitRowActionButton: NSButton {
  var onPress: (() -> Void)?
  private let iconView = NSImageView()
  private let label = NSTextField(labelWithString: "")
  private var iconWidth: CGFloat { iconView.image?.size.width ?? 0 }

  init(emphasis: Bool = false) {
    super.init(frame: .zero)
    wantsLayer = true
    layer?.cornerRadius = 9
    isBordered = false
    setButtonType(.momentaryChange)
    refusesFirstResponder = true
    title = ""
    target = self
    action = #selector(fire)
    setContentHuggingPriority(.required, for: .horizontal)
    setContentCompressionResistancePriority(.defaultHigh, for: .horizontal)
    iconView.translatesAutoresizingMaskIntoConstraints = false
    iconView.imageScaling = .scaleNone
    label.translatesAutoresizingMaskIntoConstraints = false
    label.font = SeptenaKitTheme.chip
    label.textColor = emphasis ? .labelColor : SeptenaKitTheme.inkSecondary
    label.lineBreakMode = .byTruncatingTail
    addSubview(iconView)
    addSubview(label)
    NSLayoutConstraint.activate([
      iconView.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 8),
      iconView.centerYAnchor.constraint(equalTo: centerYAnchor),
      label.centerYAnchor.constraint(equalTo: centerYAnchor),
      label.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -8),
      heightAnchor.constraint(equalToConstant: 20),
    ])
    labelLeading = label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 8)
    labelLeading.isActive = true
    syncFill()
  }

  private var labelLeading: NSLayoutConstraint!

  required init?(coder: NSCoder) { fatalError("KitRowActionButton is code-only") }

  func configure(title: String, symbol: String? = nil, accessibilityTitle: String? = nil) {
    label.stringValue = title
    if let symbol {
      iconView.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
        .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: 9, weight: .semibold)
          .applying(.init(paletteColors: [SeptenaKitTheme.inkSecondary])))
    } else {
      iconView.image = nil
    }
    labelLeading.constant = iconWidth > 0 ? 8 + iconWidth + 4 : 8
    setAccessibilityLabel(accessibilityTitle ?? title)
    invalidateIntrinsicContentSize()
    syncFill()
  }

  override var intrinsicContentSize: NSSize {
    let icon = iconWidth > 0 ? iconWidth + 4 : 0
    return NSSize(width: 8 + icon + ceil(label.intrinsicContentSize.width) + 8, height: 20)
  }

  override var wantsUpdateLayer: Bool { true }
  override func updateLayer() { syncFill() }

  private func syncFill() {
    effectiveAppearance.performAsCurrentDrawingAppearance {
      layer?.backgroundColor = SeptenaKitTheme.chipFill.cgColor
    }
  }

  override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }

  /// The icon and label never take the click: the whole capsule is the button.
  override func hitTest(_ point: NSPoint) -> NSView? {
    !isHidden && frame.contains(point) ? self : nil
  }

  override func accessibilityPerformPress() -> Bool {
    onPress?()
    return true
  }

  @objc private func fire() { onPress?() }
}

/// The "move here" capsule — one tap moves the row where the classifier
/// thinks it belongs (`TaskFilingSuggestions`). A flat `chipFill` capsule:
/// arrow, the list's glyph, its name, 1:1 with the SwiftUI capsule
/// (`TaskListView.suggestionCapsule`): it names a list, so it takes no glass.
@MainActor
final class KitSuggestionChipView: NSButton {
  var onApply: (() -> Void)?
  /// Own subviews, not the button cell's image + title: the cell draws them
  /// with no inset and no gap, so the text ran into the glyph and the edge.
  /// Insets and gap match the SwiftUI capsule (8pt sides, 4pt gap).
  /// The leading arrow: the capsule moves the task, it is not a label.
  private let arrowView = NSImageView()
  private let glyphView = NSImageView()
  private let label = NSTextField(labelWithString: "")

  init() {
    super.init(frame: .zero)
    wantsLayer = true
    layer?.cornerRadius = 9
    isBordered = false
    setButtonType(.momentaryChange)
    // Keyboard focus stays on the table, same contract as the checkbox — this
    // must never become a Space-activated control on the selected row.
    refusesFirstResponder = true
    title = ""
    target = self
    action = #selector(fire)

    // An NSButton has no natural width in a `.fill` NSStackView — it absorbs
    // every spare point and the capsule stretched the whole row. `KitChipView`
    // never showed this because it is a plain NSView whose width falls out of
    // its label constraints; a control has to say it wants to hug.
    setContentHuggingPriority(.required, for: .horizontal)
    setContentCompressionResistancePriority(.defaultHigh, for: .horizontal)
    arrowView.translatesAutoresizingMaskIntoConstraints = false
    arrowView.imageScaling = .scaleNone
    arrowView.image = NSImage(systemSymbolName: RegistryIcons.sfSymbol(for: "action.move_to"), accessibilityDescription: nil)?
      .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: 9, weight: .semibold)
        .applying(.init(paletteColors: [SeptenaKitTheme.inkSecondary])))
    arrowView.setContentHuggingPriority(.required, for: .horizontal)
    arrowView.setContentCompressionResistancePriority(.required, for: .horizontal)
    glyphView.translatesAutoresizingMaskIntoConstraints = false
    glyphView.imageScaling = .scaleNone
    glyphView.setContentHuggingPriority(.required, for: .horizontal)
    glyphView.setContentCompressionResistancePriority(.required, for: .horizontal)
    label.translatesAutoresizingMaskIntoConstraints = false
    label.font = SeptenaKitTheme.chip
    label.textColor = SeptenaKitTheme.inkSecondary
    label.lineBreakMode = .byTruncatingTail
    label.maximumNumberOfLines = 1
    label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    addSubview(arrowView)
    addSubview(glyphView)
    addSubview(label)
    NSLayoutConstraint.activate([
      arrowView.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 8),
      arrowView.centerYAnchor.constraint(equalTo: centerYAnchor),
      glyphView.leadingAnchor.constraint(equalTo: arrowView.trailingAnchor, constant: 4),
      glyphView.centerYAnchor.constraint(equalTo: centerYAnchor),
      label.leadingAnchor.constraint(equalTo: glyphView.trailingAnchor, constant: 4),
      label.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -8),
      label.centerYAnchor.constraint(equalTo: centerYAnchor),
      heightAnchor.constraint(equalToConstant: 20),
      // A long area name truncates rather than shoving the task title out of
      // the row — same contract as `KitChipView`'s truncating label.
      widthAnchor.constraint(lessThanOrEqualToConstant: 140),
    ])
    syncFill()
  }

  required init?(coder: NSCoder) { fatalError("KitSuggestionChipView is code-only") }

  /// `glyph`: the suggested list's glyph (project ring, checklist ring, area
  /// emoji or dot), after the arrow.
  func configure(title: String, glyph: NSImage? = nil) {
    glyphView.image = glyph
    label.stringValue = title
    invalidateIntrinsicContentSize()
    setAccessibilityLabel(String(localized: "Move to \(title)",
                                 comment: "SeptenaKit: filing suggestion capsule"))
    syncFill()
    window?.invalidateCursorRects(for: self)
  }

  override var wantsUpdateLayer: Bool { true }

  override func updateLayer() {
    syncFill()
  }

  /// A CGColor is a resolved snapshot: re-resolve on an appearance flip.
  private func syncFill() {
    effectiveAppearance.performAsCurrentDrawingAppearance {
      layer?.backgroundColor = SeptenaKitTheme.chipFill.cgColor
    }
  }

  override func resetCursorRects() {
    addCursorRect(bounds, cursor: .pointingHand)
  }

  /// The width the subviews need. The button cell's own size counts only its
  /// (empty) title, and with `.required` hugging the capsule shrank to that
  /// and squeezed the label to nothing. The 140pt cap still truncates it.
  override var intrinsicContentSize: NSSize {
    let arrow = arrowView.image?.size.width ?? 0
    let glyph = glyphView.image?.size.width ?? 0
    let text = ceil(label.intrinsicContentSize.width)
    return NSSize(width: 8 + arrow + 4 + glyph + 4 + text + 8, height: 20)
  }

  /// The glyph and label never take the click: the whole capsule is the button.
  override func hitTest(_ point: NSPoint) -> NSView? {
    !isHidden && frame.contains(point) ? self : nil
  }

  override func accessibilityPerformPress() -> Bool {
    onApply?()
    return true
  }

  @objc private func fire() { onApply?() }
}

// MARK: - Borderless search field

/// A borderless `NSSearchField` that still lays its parts out correctly.
///
/// THE BUG THIS FIXES: `NSSearchFieldCell` derives the text rect from the
/// BEZEL, so `isBordered = false` collapses that geometry and the text starts
/// at x=0 — directly on top of the magnifying glass. Typing "vibe" into the
/// ⌘⇧M Move panel drew the word over the glyph.
///
/// Both panels want a large borderless field on a `.popover` material (no
/// search-box bezel), so the fix is to compute the three rects from `bounds`
/// explicitly rather than to restore a bezel we don't want. Overriding
/// `searchButtonRect` / `cancelButtonRect` / `searchTextRect` is the
/// documented customization point for exactly this — not a workaround.
///
/// Those three rects place the DRAWN text only. The field editor needs
/// `edit(withFrame:…)` / `select(withFrame:…)` as well, or the fix holds for
/// the placeholder and drops the moment the user types.
@MainActor
final class KitSearchFieldCell: NSSearchFieldCell {
  /// Square side reserved for each end control, and the gap between a control
  /// and the text. Sized off the type scale so the glyphs keep pace when the
  /// user changes text size.
  private var controlSide: CGFloat { max(18, (font?.pointSize ?? 16) + 4) }
  private let gap: CGFloat = 6

  private func centeredSquare(in rect: NSRect, atLeading: Bool) -> NSRect {
    let side = controlSide
    return NSRect(x: atLeading ? rect.minX : rect.maxX - side,
                  y: rect.midY - side / 2,
                  width: side, height: side)
  }

  override func searchButtonRect(forBounds rect: NSRect) -> NSRect {
    centeredSquare(in: rect, atLeading: true)
  }

  override func cancelButtonRect(forBounds rect: NSRect) -> NSRect {
    // Only reserved once there is something to clear; otherwise the text may
    // run the full width.
    stringValue.isEmpty ? .zero : centeredSquare(in: rect, atLeading: false)
  }

  override func searchTextRect(forBounds rect: NSRect) -> NSRect {
    // Reserve BOTH ends always, even while the field is empty. The cancel
    // button appears the moment the first character lands, so a rect that only
    // reserved the trailing side once `stringValue` was non-empty made the text
    // rect change width mid-keystroke — and the field editor, whose frame is
    // set once when editing starts, kept the empty-field width and ran the last
    // characters under the cancel button.
    let inset = controlSide + gap
    return NSRect(x: rect.minX + inset, y: rect.minY,
                  width: max(0, rect.width - inset * 2),
                  height: rect.height)
  }

  // The rect overrides above place the DRAWN text. They do not place the FIELD
  // EDITOR, which is what you look at from the first keystroke on: AppKit sizes
  // that from the cell frame it is handed, so the typed string started at x=0
  // and ran over the magnifying glass while the placeholder above it sat
  // correctly inset. Hand the editor the same text rect the drawing path uses,
  // so the field reads identically before, during, and after editing.
  override func edit(withFrame rect: NSRect, in controlView: NSView, editor: NSText,
                     delegate: Any?, event: NSEvent?) {
    super.edit(withFrame: searchTextRect(forBounds: rect), in: controlView,
               editor: editor, delegate: delegate, event: event)
  }

  override func select(withFrame rect: NSRect, in controlView: NSView, editor: NSText,
                       delegate: Any?, start: Int, length: Int) {
    super.select(withFrame: searchTextRect(forBounds: rect), in: controlView,
                 editor: editor, delegate: delegate, start: start, length: length)
  }
}

/// The borderless search field both floating panels use (⇧⌘F Quick Find and
/// ⌘⇧M Move). Exists so the two can't drift — they had identical setup and
/// therefore identical bugs.
@MainActor
final class KitSearchField: NSSearchField {
  override class var cellClass: AnyClass? {
    get { KitSearchFieldCell.self }
    set { super.cellClass = newValue }
  }

  /// The shared look: large type, no bezel, no focus ring, immediate results.
  /// Type comes from `KitSurface`, so a surface's field face is one number.
  func applyPanelStyle() {
    font = KitSurface.fieldFont
    isBordered = false
    drawsBackground = false
    focusRingType = .none
    sendsSearchStringImmediately = true
  }
}

// MARK: - Glyph images

/// Small cached images for the sidebar: the Reminders-style colored square
/// (`ColoredGlyph`), the project completion ring (`ProjectProgressIcon`), and
/// the area's muted dot (`SidebarAreaRow`).
@MainActor
enum KitGlyph {
  private static var cache: [String: NSImage] = [:]

  /// Bare SF Symbol centered in a square canvas — no background box.
  /// Drawn lazily inside `draw(size:)` so dynamic `NSColor`s re-resolve
  /// automatically when light/dark appearance flips; `cacheTag` distinguishes
  /// dynamic accent providers whose `.description` would otherwise collide.
  static func symbol(_ name: String, color: NSColor, cacheTag: String,
                     size: CGFloat = 18) -> NSImage? {
    let key = "s:\(name):\(cacheTag):\(size)"
    if let hit = cache[key] { return hit }
    guard NSImage(systemSymbolName: name, accessibilityDescription: nil) != nil else { return nil }
    let baseConfig = NSImage.SymbolConfiguration(pointSize: size * 0.68, weight: .semibold)
    let image = draw(size: NSSize(width: size, height: size)) { rect in
      let config = baseConfig.applying(NSImage.SymbolConfiguration(paletteColors: [color]))
      guard let glyph = NSImage(systemSymbolName: name, accessibilityDescription: nil)?
        .withSymbolConfiguration(config)
      else { return }
      let glyphSize = glyph.size
      let target = NSRect(x: rect.midX - glyphSize.width / 2,
                          y: rect.midY - glyphSize.height / 2,
                          width: glyphSize.width, height: glyphSize.height)
      glyph.draw(in: target, from: .zero, operation: .sourceOver, fraction: 1)
    }
    cache[key] = image
    return image
  }

  /// `ColoredGlyph` — filled colored rounded square with a white SF Symbol.
  static func colored(symbol: String, color: NSColor, size: CGFloat = 17) -> NSImage? {
    let key = "c:\(symbol):\(color.description):\(size)"
    if let hit = cache[key] { return hit }
    // The symbol is tinted white by its own palette configuration — compositing
    // a white fill over it afterwards would flood the whole glyph rect instead.
    let config = NSImage.SymbolConfiguration(pointSize: size * 0.58, weight: .semibold)
      .applying(NSImage.SymbolConfiguration(paletteColors: [.white]))
    guard let glyph = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
      .withSymbolConfiguration(config)
    else { return nil }

    let image = draw(size: NSSize(width: size, height: size)) { rect in
      color.setFill()
      NSBezierPath(roundedRect: rect, xRadius: size * 0.28, yRadius: size * 0.28).fill()
      let glyphSize = glyph.size
      let target = NSRect(x: rect.midX - glyphSize.width / 2,
                          y: rect.midY - glyphSize.height / 2,
                          width: glyphSize.width, height: glyphSize.height)
      glyph.draw(in: target, from: .zero, operation: .sourceOver, fraction: 1)
    }
    cache[key] = image
    return image
  }

  /// `ProjectProgressIcon` — faint track ring under an arc that starts at 12
  /// o'clock and sweeps clockwise (diameter 14 by default, line width scaled
  /// to match — the group header passes a bigger `diameter` for its chunkier
  /// icon).
  static func progress(_ value: Double, tint: NSColor = .secondaryLabelColor,
                       diameter: CGFloat = 14) -> NSImage {
    let clamped = value.isFinite ? max(0, min(1, value)) : 0
    // Quantized so scrolling a long sidebar reuses cache entries.
    let step = (clamped * 20).rounded() / 20
    let key = "p:\(step):\(tint.description):\(diameter)"
    if let hit = cache[key] { return hit }

    let lineWidth = diameter * (2.5 / 14)
    let image = draw(size: NSSize(width: diameter + lineWidth, height: diameter + lineWidth)) { rect in
      let circle = NSRect(x: lineWidth / 2, y: lineWidth / 2, width: diameter, height: diameter)
      let track = NSBezierPath(ovalIn: circle)
      track.lineWidth = lineWidth
      tint.withAlphaComponent(0.22).setStroke()
      track.stroke()

      guard step > 0 else { return }
      let arc = NSBezierPath()
      arc.appendArc(withCenter: NSPoint(x: rect.midX, y: rect.midY),
                    radius: diameter / 2,
                    startAngle: 90,
                    endAngle: 90 - 360 * CGFloat(step),
                    clockwise: true)
      arc.lineWidth = lineWidth
      arc.lineCapStyle = .round
      tint.setStroke()
      arc.stroke()
    }
    cache[key] = image
    return image
  }

  /// `ProjectChecklistIcon` — a checklist project's glyph: the progress
  /// ring's circle, stroke and tint, broken into 7 equal dashes. A checklist
  /// has no progress, so the ring never fills.
  static func checklist(tint: NSColor = .secondaryLabelColor,
                        diameter: CGFloat = 14) -> NSImage {
    let key = "cl:\(tint.description):\(diameter)"
    if let hit = cache[key] { return hit }
    let lineWidth = diameter * (2.5 / 14)
    let image = draw(size: NSSize(width: diameter + lineWidth, height: diameter + lineWidth)) { rect in
      let segment = 360.0 / CGFloat(ProjectChecklistIconSpec.segments)
      let sweep = segment * ProjectChecklistIconSpec.dashFraction
      tint.setStroke()
      for index in 0..<ProjectChecklistIconSpec.segments {
        let mid = 90 - segment * CGFloat(index)
        let arc = NSBezierPath()
        arc.appendArc(withCenter: NSPoint(x: rect.midX, y: rect.midY),
                      radius: diameter / 2,
                      startAngle: mid + sweep / 2,
                      endAngle: mid - sweep / 2,
                      clockwise: true)
        arc.lineWidth = lineWidth
        arc.lineCapStyle = .butt
        arc.stroke()
      }
    }
    cache[key] = image
    return image
  }

  /// A project's glyph by the one rule (`ProjectGlyph`, #1061): the progress
  /// ring, or the dashed ring of a Checklist project. Every AppKit surface
  /// that draws a project glyph calls this.
  static func project(_ glyph: ProjectGlyph, tint: NSColor = .secondaryLabelColor,
                      diameter: CGFloat = 14) -> NSImage {
    switch glyph {
    case .progress(let value): return progress(value, tint: tint, diameter: diameter)
    case .checklist: return checklist(tint: tint, diameter: diameter)
    }
  }

  /// `SidebarAreaRow`'s filler dot — deliberately solid, so it never reads as
  /// a checkable or progress ring. `diameter` scales the whole image (dot
  /// inset stays proportional) — the group header passes a bigger one.
  static func areaDot(diameter: CGFloat = 16) -> NSImage {
    let key = "dot:\(diameter)"
    if let hit = cache[key] { return hit }
    let inset = diameter * (5.0 / 16)
    let image = draw(size: NSSize(width: diameter, height: diameter)) { rect in
      SeptenaKitTheme.iconMuted.setFill()
      NSBezierPath(ovalIn: rect.insetBy(dx: inset, dy: inset)).fill()
    }
    cache[key] = image
    return image
  }

  /// Area emoji rendered into a square image so `NSButton` pills, inspector
  /// rows, and `NSMenuItem`s can show an area's custom emoji in the same
  /// leading icon slot as `areaDot` and `progress`.
  static func emoji(_ text: String, size: CGFloat = 15) -> NSImage {
    let key = "e:\(text):\(size)"
    if let hit = cache[key] { return hit }
    let image = draw(size: NSSize(width: size, height: size)) { rect in
      let attr = NSAttributedString(string: text,
                                    attributes: [.font: NSFont.systemFont(ofSize: size * 0.8)])
      let glyphSize = attr.size()
      attr.draw(at: NSPoint(x: rect.midX - glyphSize.width / 2,
                            y: rect.midY - glyphSize.height / 2))
    }
    image.isTemplate = false
    cache[key] = image
    return image
  }

  /// Canonical area glyph: the area's custom emoji when set, else the muted dot.
  static func area(emoji text: String?, diameter: CGFloat = 14) -> NSImage {
    if let text, !text.isEmpty {
      return emoji(text, size: diameter)
    }
    return areaDot(diameter: diameter)
  }

  /// Draws lazily, at display time, in the drawing view's effective appearance
  /// — the AppKit-documented way to build a custom image from dynamic
  /// `NSColor`s. AppKit re-invokes the handler when the hosting view's
  /// appearance changes, so a ring already on screen re-colors live.
  ///
  /// It used to `lockFocus` a bitmap under `NSApp.effectiveAppearance` and key
  /// the cache by that appearance name. That baked the colors at the moment of
  /// `configure`: the list reconfigures its cells on every data change, so it
  /// picked up the right ink soon after a switch, but the sidebar sets its row
  /// images only on a structure reload — its project rings kept the
  /// light-mode `secondaryLabelColor` (near-black) on the dark sidebar.
  /// The members of a shared project as avatars (#857). AppKit twin of
  /// `MemberAvatars`: a photo clipped to the circle, else an emoji or the
  /// initials on the palette color (Persimmon when the member has none). A
  /// photo not loaded yet draws the initials and starts the load; the title
  /// cell draws again on `AvatarStore.memberPhotosChanged`.
  static func members(_ share: ProjectShare, size: CGFloat = 24) -> NSImage {
    struct Chip {
      var text: String
      var isEmoji = false
      var fill: NSColor?
      var ink: NSColor?
      var photo: CGImage?
    }
    let store = AvatarStore.shared
    var chips: [Chip] = share.members.prefix(MemberAvatars.limit).map { member in
      let avatar = member.avatar
      let palette = RegistryAvatarColor.resolve(avatar?.color)
      var chip = Chip(text: member.initials,
                      fill: adaptive(light: palette.lightHex, dark: palette.darkHex),
                      ink: adaptive(light: palette.inkLightHex, dark: palette.inkDarkHex))
      switch avatar?.kind {
      case .emoji?:
        chip.text = avatar?.emoji ?? chip.text
        chip.isEmoji = true
      case .photo?:
        if let id = avatar?.photoId {
          chip.photo = store.memberPhotos[id]
          if chip.photo == nil {
            Task { await store.loadMemberPhoto(shareID: share.id, member: member) }
          }
        }
      default:
        break
      }
      return chip
    }
    if share.members.count > MemberAvatars.limit {
      chips.append(Chip(text: "+\(share.members.count - MemberAvatars.limit)"))
    }
    let step = size + 4
    return draw(size: NSSize(width: size + step * CGFloat(max(chips.count - 1, 0)), height: size)) { rect in
      for (i, chip) in chips.enumerated() {
        let circle = NSRect(x: CGFloat(i) * step, y: rect.minY, width: size, height: size)
        let path = NSBezierPath(ovalIn: circle)
        (chip.fill ?? NSColor.secondaryLabelColor.withAlphaComponent(0.18)).setFill()
        path.fill()
        if let photo = chip.photo {
          NSGraphicsContext.saveGraphicsState()
          path.addClip()
          NSImage(cgImage: photo, size: circle.size).draw(in: circle)
          NSGraphicsContext.restoreGraphicsState()
          continue
        }
        let label = NSAttributedString(string: chip.text, attributes: [
          .font: chip.isEmoji
            ? NSFont.systemFont(ofSize: size * 0.52)
            : NSFont.systemFont(ofSize: size * 0.4, weight: .semibold),
          .foregroundColor: chip.ink ?? SeptenaKitTheme.inkSecondary,
        ])
        let bounds = label.size()
        label.draw(at: NSPoint(x: circle.midX - bounds.width / 2, y: circle.midY - bounds.height / 2))
      }
    }
  }

  /// A palette color, light or dark by the drawing appearance.
  private static func adaptive(light lightHex: String, dark darkHex: String) -> NSColor {
    let light = RGBTriple.fromHex(lightHex)
    let dark = RGBTriple.fromHex(darkHex)
    return NSColor(name: nil) { appearance in
      let c = appearance.bestMatch(from: [.darkAqua, .vibrantDark]) != nil ? dark : light
      // Builds a palette token's color from its hex, not a literal color.
      return NSColor(srgbRed: c.r, green: c.g, blue: c.b, alpha: 1) // septena-lint:allow row-raw-color
    }
  }

  private static func draw(size: NSSize, _ body: @escaping (NSRect) -> Void) -> NSImage {
    NSImage(size: size, flipped: false) { rect in
      body(rect)
      return true
    }
  }
}

// MARK: - Move destinations

/// The "Move to…" choices: no list, each area, then that area's projects, then
/// loose projects — sidebar order throughout (`StructureCache`). Built once
/// and shared by the context menu, the menu bar, and the ⌘M / ⌘⇧M popup so the
/// three can't drift.
@MainActor
enum KitMoveMenu {
  enum Destination: Equatable {
    case none
    case area(String)
    case project(String)
  }

  /// One row in the ⌘M / ⌘⇧M type-to-filter picker — areas AND projects, nested
  /// like SwiftUI `MovePickerSheet` (loose projects, then each area with its
  /// projects indented underneath).
  struct PickerRow {
    let title: String
    let target: Destination
    let emoji: String?
    /// Indent project rows that nest under an area.
    let indent: Bool
    /// Drives the project pie glyph; nil for area / Inbox rows.
    let projectId: String?
  }

  /// Full Move picker list — Inbox, loose projects, then each area with
  /// its active projects nested. Mirrors `MovePickerSheet`'s hierarchy.
  static func pickerDestinations(areas: [Area], projects: [Project]) -> [PickerRow] {
    let active = projects.filter { $0.status == .active }
    var rows: [PickerRow] = [
      PickerRow(title: TaskFilter.triage.title,
                target: .none, emoji: nil, indent: false, projectId: nil)
    ]
    for project in active where project.area == nil {
      rows.append(PickerRow(title: project.title, target: .project(project.id),
                            emoji: nil, indent: false, projectId: project.id))
    }
    for area in areas {
      rows.append(PickerRow(title: area.title, target: .area(area.id),
                            emoji: area.emoji, indent: false, projectId: nil))
      for project in active where project.area == area.id {
        rows.append(PickerRow(title: project.title, target: .project(project.id),
                              emoji: nil, indent: true, projectId: project.id))
      }
    }
    return rows
  }

  /// Project ▸ Move… list — No Area, then every area in sidebar order.
  static func areaDestinations(areas: [Area]) -> [PickerRow] {
    var rows: [PickerRow] = [
      PickerRow(title: String(localized: "No Area", comment: "SeptenaKit: project Move picker"),
                target: .none, emoji: nil, indent: false, projectId: nil)
    ]
    for area in areas {
      rows.append(PickerRow(title: area.title, target: .area(area.id),
                            emoji: area.emoji, indent: false, projectId: nil))
    }
    return rows
  }
}

/// A table cell that draws the list's selection wash itself, on its own
/// fill, instead of relying on `KitCardRowView.drawBackground`.
@MainActor
protocol KitSelfSelectingCell: AnyObject {
  func rowNeedsRepaint()
}

// MARK: - Selection emphasis

/// Whether this row's selection should read as ACTIVE — the accent wash —
/// rather than parked in the neutral gray.
///
/// Deliberately NOT `NSTableRowView.isEmphasized`. That flag is state AppKit
/// PUSHES down onto each row view, so every row keeps its own copy of what is
/// really one list-wide fact. Both tables here run `selectionHighlightStyle =
/// .none` and recycle row views through `makeView(withIdentifier:)`, so a row
/// view dequeued after the last push keeps whatever answer it last held and
/// the copies drift apart: the selection painted blue on one task and gray on
/// another, and arrowing could not clear it, because moving the selection only
/// samples a different stale copy. A key-window round trip repainted every
/// visible row at once, which is why clicking away and back appeared to fix it.
///
/// Emphasis belongs to the LIST, not to a row, so compute it on demand from
/// the two conditions that define it and keep no copy to go stale.
extension NSTableRowView {
  var septenaSelectionIsActive: Bool {
    guard let window, window.isKeyWindow,
          let table = septenaEnclosingTableView,
          let responder = window.firstResponder as? NSView
    else { return false }
    // The field editor for an inline rename is a DESCENDANT of the table, so
    // a row being renamed still counts as focused (AppKit's flag said no).
    return responder === table || responder.isDescendant(of: table)
  }

  private var septenaEnclosingTableView: NSTableView? {
    var view: NSView? = superview
    while let current = view {
      if let table = current as? NSTableView { return table }
      view = current.superview
    }
    return nil
  }

  /// Key-state changes move `septenaSelectionIsActive` without touching the
  /// row, so the row has to be told to repaint. Registered per row view in
  /// `viewDidMoveToWindow`; NotificationCenter holds observers weakly, so
  /// there is nothing to unregister on dealloc.
  @objc func septenaRedrawSelection() { needsDisplay = true }

  func septenaObserveKeyWindow() {
    let center = NotificationCenter.default
    for name in [NSWindow.didBecomeKeyNotification, NSWindow.didResignKeyNotification] {
      center.removeObserver(self, name: name, object: nil)
      guard let window else { continue }
      center.addObserver(self, selector: #selector(septenaRedrawSelection),
                         name: name, object: window)
    }
  }
}

extension NSTableView {
  /// Repaint every on-screen row's selection. Focus changes are list-wide, so
  /// this is how a first-responder change reaches the rows.
  func septenaRefreshSelectionEmphasis() {
    enumerateAvailableRowViews { rowView, _ in rowView.needsDisplay = true }
  }
}

// MARK: - Pointer hover

/// The one pointer-hover primitive for the AppKit shell (#851). It puts a
/// tracking area on a view and reports enter / exit, so a view can paint
/// `SeptenaKitTheme.pointerHoverFill` (or brighten its ink) while the pointer
/// is over it. `.inVisibleRect` keeps the area equal to the view's visible
/// bounds, so no `updateTrackingAreas` override is needed.
///
/// `NSTrackingArea` does not retain its owner: the view that installs the
/// tracker must keep a strong reference to it.
@MainActor
final class KitHoverTracker: NSResponder {
  private(set) var isHovered = false
  private let onChange: (Bool) -> Void
  private weak var view: NSView?
  /// Where the pointer counts as "over" the view, in the view's own
  /// coordinates. nil = anywhere inside the view. A row whose visible pill is
  /// inset from its full-width bounds passes the pill's shape, so the pointer
  /// in the margin beside the pill does not light the row.
  private let contains: ((NSPoint) -> Bool)?

  init(installedOn view: NSView,
       contains: ((NSPoint) -> Bool)? = nil,
       onChange: @escaping (Bool) -> Void) {
    self.onChange = onChange
    self.contains = contains
    self.view = view
    super.init()
    var options: NSTrackingArea.Options = [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect]
    if contains != nil { options.insert(.mouseMoved) }
    view.addTrackingArea(NSTrackingArea(
      rect: .zero,
      options: options,
      owner: self,
      userInfo: nil))
  }

  required init?(coder: NSCoder) { fatalError("KitHoverTracker is code-only") }

  override func mouseEntered(with event: NSEvent) { set(isOver(event)) }
  override func mouseMoved(with event: NSEvent) { set(isOver(event)) }
  override func mouseExited(with event: NSEvent) { set(false) }

  private func isOver(_ event: NSEvent) -> Bool {
    guard let contains, let view else { return true }
    return contains(view.convert(event.locationInWindow, from: nil))
  }

  /// A recycled row view must not keep the hover of the row it showed before.
  func reset() { set(false) }

  private func set(_ value: Bool) {
    guard value != isHovered else { return }
    isHovered = value
    onChange(value)
  }
}

// MARK: - Card row background

/// The grouped-card surface the SwiftUI list draws its rows on: white card,
/// gray page behind, rounded only at the ends of a run of rows. Selection
/// draws inside the card so the highlight can't overhang it.
///
/// Selection follows the card's shape, not the selection run: a row in the
/// middle of a card selects as a plain rectangle, the first row rounds only
/// its top, the last only its bottom, a lone row both. So a selection never
/// rounds a corner the card itself doesn't have, and neighbouring selected
/// rows always meet square.
@MainActor
final class KitCardRowView: NSTableRowView {
  /// Seed value other cells use for their leading/trailing constraint
  /// CONSTANTS at init — before their first `layout()` pass sweeps in the
  /// real width-dependent inset (`SeptenaKitLayout.inset(for:)`). Kept equal
  /// to the layout minimum so there's no visible jump on that first pass.
  static let horizontalInset: CGFloat = SeptenaKitLayout.minInset
  static let corner: CGFloat = 11

  /// A cell that paints its own selection (a standalone notice draws its
  /// fill on top of this row, so the row's wash would be hidden under it)
  /// repaints whenever the row does: selection, key-window and focus changes
  /// all reach the row as `needsDisplay = true`.
  override var needsDisplay: Bool {
    didSet {
      guard needsDisplay else { return }
      for case let cell as KitSelfSelectingCell in subviews { cell.rowNeedsRepaint() }
    }
  }

  var isCard = true { didSet { syncGlassBackdrop() } }
  /// The row is clickable (the list controller sets it from
  /// `shouldSelectRow`), so pointer hover paints the hover wash on its card
  /// slice. Headers, the screen title and other inert rows stay false.
  var isHoverable = false {
    didSet { if oldValue != isHoverable { syncGlassBackdrop(); needsDisplay = true } }
  }
  /// Installed on the first move into a window (never during `init`, where
  /// AppKit already calls the overrides below).
  private var hoverTracker: KitHoverTracker?
  /// Hover shows only when no stronger state owns the slice.
  private var showsHover: Bool {
    isCard && isHoverable && (hoverTracker?.isHovered ?? false)
      && !isSelected && !isComposing && !isEditingTitle
  }
  func resetHover() { hoverTracker?.reset() }
  private func installHoverTracker() {
    guard hoverTracker == nil else { return }
    hoverTracker = KitHoverTracker(
      installedOn: self,
      contains: { [weak self] point in
        guard let self else { return false }
        return self.slicePath(roundTop: self.isFirstInGroup, roundBottom: self.isLastInGroup)
          .contains(point)
      }
    ) { [weak self] _ in
      guard let self else { return }
      self.syncGlassBackdrop()
      self.needsDisplay = true
    }
  }
  var isFirstInGroup = true { didSet { syncGlassBackdrop() } }
  var isLastInGroup = true { didSet { syncGlassBackdrop() } }

  /// Contiguous selected neighbors on the same card. The list controller
  /// refreshes these on every selection change (and in `rowViewForRow`) so a
  /// row that was the end of a selection run re-squares when the next row
  /// joins it — painting only in `drawSelection` would leave the old rounded
  /// end stale.
  var joinsSelectedAbove = false
  var joinsSelectedBelow = false

  /// The inline composer is open on this row. Things drops the blue selection
  /// wash while editing — the expanded row stays on the white card so the
  /// title reads as integrated text, not a selected cell with a field on top.
  var isComposing = false { didSet { syncGlassBackdrop() } }

  /// A bare title field editor (⌘N / ⌘R) is live on this row. Same reason as
  /// `isComposing`: the wash behind an active text field reads as a selected
  /// cell with an input box dropped on it, and at a wide window the fill spans
  /// the whole card behind the caret. The composer path already dropped the
  /// wash; the field-editor path did not, so creating a task left you typing
  /// into a full-width blue band.
  var isEditingTitle = false { didSet { syncGlassBackdrop() } }

  /// Real hardware-accelerated frosted glass blur (`blendingMode = .withinWindow`)
  /// behind translucent task card slices when a Header Wash texture is active.
  private var glassBackdrop: NSVisualEffectView?
  private var glassMaskLayer: CAShapeLayer?
  private var glassOverlay: KitCardGlassOverlayView?

  private var usesGlassBackdrop: Bool {
    isCard
      && AppearancePreferences.shared.hasActiveTexture
      && !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
      && !isComposing
  }

  func refreshAppearance() {
    syncGlassBackdrop()
    needsDisplay = true
  }

  private func ensureGlassBackdrop() {
    guard glassBackdrop == nil else { return }
    let effect = KitCardGlassStyle.makeBackdrop()
    let mask = CAShapeLayer()
    effect.layer?.mask = mask
    addSubview(effect, positioned: .below, relativeTo: nil)

    let overlay = KitCardGlassOverlayView()
    addSubview(overlay, positioned: .above, relativeTo: effect)

    glassBackdrop = effect
    glassMaskLayer = mask
    glassOverlay = overlay
  }

  private func syncGlassBackdrop() {
    let active = usesGlassBackdrop
    if active {
      ensureGlassBackdrop()
    }
    guard let effect = glassBackdrop, let mask = glassMaskLayer, let overlay = glassOverlay else {
      return
    }
    effect.isHidden = !active
    overlay.isHidden = !active
    guard active, bounds.width > 1, bounds.height > 1 else { return }

    let insetRect = bounds.insetBy(dx: SeptenaKitLayout.inset(for: bounds.width), dy: 0)
    effect.frame = insetRect
    // `NSVisualEffectView` is non-flipped (minY = bottom, maxY = top), so build
    // the slice mask in `effect.bounds` coordinates directly.
    let local = NSRect(origin: .zero, size: insetRect.size)
    let maskPath: NSBezierPath
    if !isFirstInGroup && !isLastInGroup {
      maskPath = NSBezierPath(rect: local)
    } else if isFirstInGroup && isLastInGroup {
      maskPath = NSBezierPath(roundedRect: local, xRadius: Self.corner, yRadius: Self.corner)
    } else {
      var r = local
      if !isLastInGroup {
        r.origin.y -= Self.corner
        r.size.height += Self.corner
      }
      if !isFirstInGroup {
        r.size.height += Self.corner
      }
      maskPath = NSBezierPath(roundedRect: r, xRadius: Self.corner, yRadius: Self.corner)
    }
    // A bare layer animates its own changes. Off, so the card surface never
    // trails the row it sits behind.
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    mask.frame = local
    mask.path = maskPath.cgPath
    CATransaction.commit()

    overlay.frame = bounds
    overlay.slicePath = slicePath(roundTop: isFirstInGroup, roundBottom: isLastInGroup)
    overlay.isFirstInGroup = isFirstInGroup
    overlay.showSelection = isSelected && !isComposing && !isEditingTitle
    overlay.showHover = showsHover
    overlay.selectionEmphasized = septenaSelectionIsActive
    overlay.promoteWash = promoteWash
    overlay.needsDisplay = true
  }

  override func layout() {
    super.layout()
    syncGlassBackdrop()
  }

  /// Layer-backed tables paint a full-row selection fill that never goes
  /// through `drawSelection` — a second, rectangular highlight around the
  /// inset card. Selection is therefore drawn in `drawBackground` (same clip
  /// as the card) and `selectionHighlightStyle` is `.none` so AppKit's fill
  /// stays off. These overrides keep the wash in sync when focus moves.
  override var isSelected: Bool {
    get { super.isSelected }
    set { super.isSelected = newValue; syncGlassBackdrop(); needsDisplay = true }
  }
  override var isEmphasized: Bool {
    get { super.isEmphasized }
    set { super.isEmphasized = newValue; syncGlassBackdrop(); needsDisplay = true }
  }

  /// Selection emphasis is computed at draw time (`septenaSelectionIsActive`),
  /// so this row repaints when its window's key state flips.
  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    septenaObserveKeyWindow()
    installHoverTracker()
    syncGlassBackdrop()
    needsDisplay = true
  }

  /// Uneven rounded rect for a card/selection slice. A fully-joined slice
  /// (both ends square) is a plain rect — exact edge, no antialiased curve
  /// for a neighbor to disagree with. One-sided joins over-extend the square
  /// end past this row's bounds so that corner falls outside the clip;
  /// `NSTableRowView` is flipped (minY = top), so "join above" extends
  /// origin.y upward.
  private func slicePath(roundTop: Bool, roundBottom: Bool) -> NSBezierPath {
    let inset = bounds.insetBy(dx: SeptenaKitLayout.inset(for: bounds.width), dy: 0)
    if !roundTop && !roundBottom {
      return NSBezierPath(rect: inset)
    }
    if roundTop && roundBottom {
      return NSBezierPath(roundedRect: inset, xRadius: Self.corner, yRadius: Self.corner)
    }
    var rect = inset
    if !roundTop {
      rect.origin.y -= Self.corner
      rect.size.height += Self.corner
    }
    if !roundBottom {
      rect.size.height += Self.corner
    }
    return NSBezierPath(roundedRect: rect, xRadius: Self.corner, yRadius: Self.corner)
  }

  override func drawBackground(in dirtyRect: NSRect) {
    guard isCard else {
      super.drawBackground(in: dirtyRect)
      return
    }
    if usesGlassBackdrop {
      syncGlassBackdrop()
      return
    }
    NSGraphicsContext.saveGraphicsState()
    NSBezierPath(rect: bounds).setClip()
    let slice = slicePath(roundTop: isFirstInGroup, roundBottom: isLastInGroup)
    SeptenaKitTheme.cardSurface.setFill()
    slice.fill()
    // Selection rides on the card (same clip, selection-run rounding) so it
    // cannot overhang as a second rectangle. Composer owns the surface.
    if isSelected && !isComposing && !isEditingTitle {
      SeptenaKitTheme.listSelectionFill(emphasized: septenaSelectionIsActive).setFill()
      slice.fill()
    }
    if showsHover {
      SeptenaKitTheme.pointerHoverFill.setFill()
      slice.fill()
    }
    // Promote wash — SwiftUI's `playPromoteWash()`, same gold at the same
    // 0.22 peak, fading to nothing. It is NOT a second selection language:
    // it is transient (gone in ~0.45s), it is the app's temporal accent
    // rather than the selection token, and it never persists on a row.
    if promoteWash > 0 {
      SeptenaKitTheme.todayAccent.withAlphaComponent(promoteWash).setFill()
      slice.fill()
    }
    NSGraphicsContext.restoreGraphicsState()
  }

  /// Current strength of the promote wash, 0 at rest.
  private var promoteWash: CGFloat = 0 { didSet { syncGlassBackdrop() } }
  private var promoteWashTimer: Timer?

  /// Play the one-shot gold wash for a task just pinned to Today. Stepped by a
  /// timer rather than a `CABasicAnimation` because this row draws itself in
  /// `drawBackground` — there is no layer property to animate.
  func playPromoteWash() {
    guard !KitMotion.reduce else { return }
    promoteWashTimer?.invalidate()
    promoteWash = 0.22
    needsDisplay = true
    let start = Date()
    let duration: TimeInterval = 0.45
    promoteWashTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60, repeats: true) { timer in
      MainActor.assumeIsolated {
        let progress = min(1, Date().timeIntervalSince(start) / duration)
        self.promoteWash = 0.22 * (1 - progress)
        self.needsDisplay = true
        if progress >= 1 {
          timer.invalidate()
          self.promoteWashTimer = nil
          self.promoteWash = 0
        }
      }
    }
  }

  /// Rows are reused, so a recycled row must not inherit a wash mid-flight.
  func cancelPromoteWash() {
    promoteWashTimer?.invalidate()
    promoteWashTimer = nil
    guard promoteWash != 0 else { return }
    promoteWash = 0
    needsDisplay = true
  }

  // MARK: Leave exit (docs/TASK_LEAVE_MOTION_SPEC.md §4)

  private static let leaveExitKey = "septena.leaveExit"

  /// The row leaves the way its destination lies, as a Core Animation
  /// transform and fade on the row view: forward and back slide
  /// `leave.slideDistance` toward the trailing or leading edge, a lift scales
  /// to `leave.liftScale` about the row's centre, a delete and a plain leave
  /// only fade, and a dissolve fades slowly in place. Under Reduce Motion
  /// every exit is a plain fade over `leave.exitMs` (spec §5.6). The row ends
  /// invisible; `completion` then lets the table batch remove it, which only
  /// closes the gap. `trailingSign` is -1 in a right-to-left layout.
  func playLeaveExit(_ exit: TaskLeaveExit, reduce: Bool, trailingSign: CGFloat,
                     completion: @escaping () -> Void) {
    wantsLayer = true
    guard let layer else { completion(); return }
    let fadeOnly = reduce || exit == .dissolve
    let duration: TimeInterval = reduce ? TaskLeaveTiming.exit
      : (exit == .dissolve ? TaskLeaveTiming.dissolve : TaskLeaveTiming.exitDuration(exit))
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = 1
    fade.toValue = 0
    var animations: [CAAnimation] = [fade]
    if !fadeOnly {
      let size = bounds.size
      var end = CATransform3DIdentity
      switch exit {
      case .forward:
        end = CATransform3DMakeTranslation(TaskLeaveTiming.slideDistance * trailingSign, 0, 0)
      case .back:
        end = CATransform3DMakeTranslation(-TaskLeaveTiming.slideDistance * trailingSign, 0, 0)
      case .lift:
        // A layer-backed view anchors at its origin: scale about the centre.
        let scale = TaskLeaveTiming.liftScale
        end = CATransform3DMakeTranslation(size.width / 2, size.height / 2, 0)
        end = CATransform3DScale(end, scale, scale, 1)
        end = CATransform3DTranslate(end, -size.width / 2, -size.height / 2, 0)
      default:
        break
      }
      if !CATransform3DIsIdentity(end) {
        let move = CABasicAnimation(keyPath: "transform")
        move.fromValue = CATransform3DIdentity
        move.toValue = end
        animations.append(move)
      }
    }
    let group = CAAnimationGroup()
    group.animations = animations
    group.duration = duration
    group.timingFunction = CAMediaTimingFunction(name: reduce ? .linear : .easeIn)
    group.fillMode = .forwards
    group.isRemovedOnCompletion = false
    CATransaction.begin()
    CATransaction.setCompletionBlock(completion)
    layer.add(group, forKey: Self.leaveExitKey)
    CATransaction.commit()
  }

  // MARK: Hand-back entry (docs/HAPTICS_SPEC.md §3.1)

  private static let handBackKey = "septena.handBack"

  /// An agent handed the task back for review: the row slides into Finished
  /// work from the leading edge over `remoteMoment.handBackDistance`, fading
  /// in, in `remoteMoment.handBackMs`. Under Reduce Motion it does nothing:
  /// the row just appears. `trailingSign` is -1 in a right-to-left layout.
  func playHandBackEntry(reduce: Bool, trailingSign: CGFloat) {
    guard !reduce else { return }
    wantsLayer = true
    guard let layer else { return }
    let motion = RegistryTokens.RemoteMomentMotion.self
    let move = CABasicAnimation(keyPath: "transform")
    move.fromValue = CATransform3DMakeTranslation(-CGFloat(motion.handBackDistance) * trailingSign, 0, 0)
    move.toValue = CATransform3DIdentity
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = 0
    fade.toValue = 1
    let group = CAAnimationGroup()
    group.animations = [move, fade]
    group.duration = TimeInterval(motion.handBackMs) / 1000
    // Ease out with a soft landing: fast in, slow to rest.
    group.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.25, 1)
    layer.add(group, forKey: Self.handBackKey)
  }

  /// Hold a row that is mid-exit invisible when the table hands out a new
  /// row view for it (a hard reload during the exit).
  func holdLeaveExitHidden() {
    wantsLayer = true
    layer?.opacity = 0
  }

  /// Rows are reused, so a recycled row must not inherit a finished exit.
  func resetLeaveExit() {
    layer?.removeAnimation(forKey: Self.leaveExitKey)
    layer?.removeAnimation(forKey: Self.handBackKey)
    if layer?.opacity != 1 { layer?.opacity = 1 }
  }

  // MARK: Today settle-in (docs/TODAY_SETTLE_IN_SPEC.md)

  private static let settleInKey = "septena.todaySettleIn"

  /// Wait `delay`, then rise `TodaySettleIn.riseDistance` into place and fade
  /// in. The layer's own values stay at rest, so removing the animation
  /// (a recycled row, a list switch) leaves the row in place at once.
  func playTodaySettleIn(delay: TimeInterval) {
    wantsLayer = true
    guard let layer else { return }
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = 0
    fade.toValue = 1
    // The table is flipped, so its layers lay out top-down: +y is below.
    let below = (superview?.isFlipped ?? true) ? TodaySettleIn.riseDistance : -TodaySettleIn.riseDistance
    let rise = CABasicAnimation(keyPath: "transform.translation.y")
    rise.fromValue = below
    rise.toValue = 0
    let group = CAAnimationGroup()
    group.animations = [fade, rise]
    group.duration = TodaySettleIn.duration
    group.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1)
    group.beginTime = layer.convertTime(CACurrentMediaTime(), from: nil) + delay
    // Hidden below its place from now until its own start.
    group.fillMode = .backwards
    layer.add(group, forKey: Self.settleInKey)
  }

  func resetTodaySettleIn() {
    layer?.removeAnimation(forKey: Self.settleInKey)
  }

  /// No-op: selection is painted in `drawBackground`. The table's
  /// `selectionHighlightStyle` is `.none`, so AppKit does not call this;
  /// kept empty so a style regression cannot restore the full-row fill.
  override func drawSelection(in dirtyRect: NSRect) {}

  /// Keep row content in its normal ink. AppKit flips cell text to white for
  /// an emphasized selection, which would be invisible on the neutral fill.
  override var interiorBackgroundStyle: NSView.BackgroundStyle { .normal }
}

/// The insertion bar of a task drag, the AppKit twin of SwiftUI's
/// `TaskInsertionMark`: same height, color and card-edge inset, flat like
/// every macOS card. The task list owns ONE of these as a subview of the
/// table, above every row view (`SeptenaKitTaskListController.syncDropMark`).
/// A bar inside a row view did not show between two tasks of one card run.
@MainActor
final class KitDropLineView: NSView {
  static let height: CGFloat = 6

  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override func draw(_ dirtyRect: NSRect) {
    AppearancePreferences.shared.insertionMarkNSColor.setFill()
    NSBezierPath(roundedRect: bounds, xRadius: Self.height / 2, yRadius: Self.height / 2).fill()
  }
}

/// Source-list selection: same `listSelectionFill(emphasized:)` token as the
/// task list, drawn INSET and rounded — the sidebar/palette shape versus the
/// full-bleed card shape.
@MainActor
final class KitSidebarRowView: NSTableRowView {
  /// Extra height `heightOfRowByItem` adds ABOVE a top-level area/loose-
  /// project row — its section-start margin. The selection pill must not
  /// cover that band, or a selected area reads as if the blank space above
  /// it were selected too. 0 for every other row (the common case). Set
  /// alongside this row view in `outlineView(_:rowViewForItem:)`.
  var extraTopMargin: CGFloat = 0 {
    didSet { if oldValue != extraTopMargin { needsLayout = true } }
  }

  /// The pill is a layer-backed subview at the bottom of the row view, not a
  /// drawing pass. With the outline's `selectionHighlightStyle` at `.none`
  /// (AppKit's own source-list selection flashed ink on the row being left
  /// and covered the area margin), a source-list row view runs neither
  /// `drawSelection` nor `drawBackground`, so drawn pills never showed. A
  /// subview always renders, under the cell.
  private let pill: NSView = {
    let view = NSView()
    view.wantsLayer = true
    view.layer?.cornerRadius = 6
    view.layer?.cornerCurve = .continuous
    view.isHidden = true
    return view
  }()

  /// Pointer hover draws the same pill in `pointerHoverFill` (#851). Every
  /// sidebar row is a navigation target, so every row hovers.
  private var hoverTracker: KitHoverTracker?

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    addSubview(pill, positioned: .below, relativeTo: nil)
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    addSubview(pill, positioned: .below, relativeTo: nil)
  }

  func resetHover() { hoverTracker?.reset() }

  /// See `KitCardRowView.viewDidMoveToWindow`.
  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    septenaObserveKeyWindow()
    if hoverTracker == nil {
      hoverTracker = KitHoverTracker(
        installedOn: self,
        contains: { [weak self] point in self?.pillRect.contains(point) ?? false }
      ) { [weak self] _ in
        self?.refreshPill()
      }
    }
    refreshPill()
  }

  override var isSelected: Bool {
    get { super.isSelected }
    set { super.isSelected = newValue; refreshPill() }
  }
  override var isEmphasized: Bool {
    get { super.isEmphasized }
    set { super.isEmphasized = newValue; refreshPill() }
  }
  /// A task dragged ONTO this row (file into this list) gets the SAME pill as
  /// selection: one emphasis language on the sidebar, not the system's
  /// drop-target fill. The between-rows insertion line for reordering is
  /// separate and untouched.
  override var isTargetForDropOperation: Bool {
    get { super.isTargetForDropOperation }
    set { super.isTargetForDropOperation = newValue; refreshPill() }
  }
  /// Focus changes reach rows through `needsDisplay`
  /// (`septenaRefreshSelectionEmphasis`, the key-window observer), so the
  /// pill's emphasis follows that same signal.
  override var needsDisplay: Bool {
    didSet { if needsDisplay { refreshPill() } }
  }
  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    refreshPill()
  }

  override func layout() {
    super.layout()
    pill.frame = pillRect
  }

  private func refreshPill() {
    let selected = isSelected || isTargetForDropOperation
    let hovered = !selected && (hoverTracker?.isHovered ?? false)
    pill.isHidden = !(selected || hovered)
    guard selected || hovered else { return }
    let emphasized = isTargetForDropOperation || septenaSelectionIsActive
    let fill: () -> NSColor = {
      hovered ? SeptenaKitTheme.pointerHoverFill
        : SeptenaKitTheme.listSelectionFill(emphasized: emphasized)
    }
    var color = fill().cgColor
    effectiveAppearance.performAsCurrentDrawingAppearance {
      color = fill().cgColor
    }
    pill.layer?.backgroundColor = color
    pill.frame = pillRect
  }

  /// No-op: the pill subview shows selection.
  override func drawSelection(in dirtyRect: NSRect) {}
  /// No-op: the pill subview shows the drop target.
  override func drawDraggingDestinationFeedback(in dirtyRect: NSRect) {}

  /// The one pill rect both drawings use. It covers only the row's CONTENT
  /// band — `bounds` minus `extraTopMargin` — sitting at the BOTTOM of
  /// `bounds`, matching `SidebarCell`'s own bottom-anchored content (see its
  /// `contentBottomInset` comment). For a plain row (`extraTopMargin == 0`)
  /// this is just `bounds`, inset.
  private var pillRect: NSRect {
    let contentHeight = bounds.height - extraTopMargin
    // No vertical inset: neighbouring pills (selection, drop target) meet,
    // so a drag across the sidebar never crosses a dead gap.
    let verticalInset: CGFloat = 0
    // NSTableRowView is FLIPPED (minY is the row's visual TOP, not its
    // bottom) — the margin band is the first `extraTopMargin` points from
    // `minY`, so skipping it means starting the pill AFTER that, not at
    // `minY` itself. Getting this backwards is what put the pill floating
    // in the margin with the row's text sitting below it, outside the pill.
    return NSRect(x: bounds.minX + 8,
                  y: bounds.minY + extraTopMargin + verticalInset,
                  width: bounds.width - 16,
                  height: contentHeight - verticalInset * 2)
  }

  override var interiorBackgroundStyle: NSView.BackgroundStyle { .normal }
}

/// Shared frosted-glass recipe for EVERY card surface in the AppKit task list
/// (grouped task cards in `KitCardRowView` and inline notices in
/// `KitNoticeFill`). One definition so notices and task cards never diverge in
/// material, veil opacity, or top specular rim — matching SwiftUI's unified
/// `TaskCardChrome` / `TaskListNotice` recipe.
@MainActor
enum KitCardGlassStyle {
  static let topRimHeight: CGFloat = 0.75

  static func makeBackdrop() -> KitPassthroughVisualEffectView {
    let effect = KitPassthroughVisualEffectView()
    effect.blendingMode = .withinWindow
    effect.state = .active
    effect.material = .headerView
    effect.wantsLayer = true
    return effect
  }

  static func isDark(_ appearance: NSAppearance) -> Bool {
    appearance.bestMatch(from: [.darkAqua, .vibrantDark]) != nil
  }

  static func veilColor(isDark: Bool) -> NSColor {
    SeptenaKitTheme.cardSurface.withAlphaComponent(isDark ? 0.28 : 0.38)
  }

  static func topRimColor(isDark: Bool) -> NSColor {
    NSColor.white.withAlphaComponent(isDark ? 0.16 : 0.78)
  }
}

/// Non-interactive frosted `NSVisualEffectView` used behind task cards and
/// inline notices when a procedural Header Wash texture is active.
@MainActor
final class KitPassthroughVisualEffectView: NSVisualEffectView {
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

/// Translucent card veil, top specular glass rim, selection wash, and promote
/// flash drawn on top of `KitCardRowView`'s frosted `NSVisualEffectView` and
/// beneath the cell's text/controls.
@MainActor
private final class KitCardGlassOverlayView: NSView {
  var slicePath: NSBezierPath?
  var isFirstInGroup = false
  var showSelection = false
  var showHover = false
  var selectionEmphasized = false
  var promoteWash: CGFloat = 0

  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override func draw(_ dirtyRect: NSRect) {
    guard let slice = slicePath else { return }
    let isDark = KitCardGlassStyle.isDark(effectiveAppearance)
    NSGraphicsContext.saveGraphicsState()
    NSBezierPath(rect: bounds).setClip()
    // Light frosted veil so the Header Wash frosts through legibly.
    KitCardGlassStyle.veilColor(isDark: isDark).setFill()
    slice.fill()
    if isFirstInGroup && !showSelection {
      NSGraphicsContext.saveGraphicsState()
      slice.addClip()
      let rim = NSRect(x: bounds.minX, y: bounds.minY,
                       width: bounds.width, height: KitCardGlassStyle.topRimHeight)
      KitCardGlassStyle.topRimColor(isDark: isDark).setFill()
      rim.fill()
      NSGraphicsContext.restoreGraphicsState()
    }
    if showSelection {
      SeptenaKitTheme.listSelectionFill(emphasized: selectionEmphasized).setFill()
      slice.fill()
    }
    if showHover {
      SeptenaKitTheme.pointerHoverFill.setFill()
      slice.fill()
    }
    if promoteWash > 0 {
      SeptenaKitTheme.todayAccent.withAlphaComponent(promoteWash).setFill()
      slice.fill()
    }
    NSGraphicsContext.restoreGraphicsState()
  }
}

// MARK: - Day-cleared burst

/// The AppKit twin of `CommitMotion.burst`: sparks and a ring that explode
/// from the center of the task list when the last open Today task is checked
/// on a day with at least `minDoneToday` tasks done. Every number is the
/// canonical day-cleared burst (`tokens.json` `motion.cleared`), shared with
/// iPhone, iPad, Android, web, septena.app/beta and the orb. Off under Reduce
/// Motion and when Completion animations is off.
@MainActor
final class KitClearedBurst: NSView {
  private typealias M = RegistryTokens.ClearedMotion

  private struct Spark {
    let size: CGFloat
    let end: CGPoint
    let endRotation: CGFloat
    let isRect: Bool
  }

  private let color: NSColor
  private let sparks: [Spark]
  private var start: CFTimeInterval = 0
  private var timer: Timer?
  private var elapsedMs: Double = 0

  static func play(in host: NSView) {
    guard !KitMotion.reduce else { return }
    let enabled = UserDefaults.standard.object(forKey: SettingsKey.loggingAnimationsEnabled) as? Bool
      ?? RegistrySettings.Defaults.loggingAnimationsEnabled
    guard enabled else { return }
    host.subviews.compactMap { $0 as? KitClearedBurst }.forEach { $0.finish() }
    let burst = KitClearedBurst(frame: host.bounds, color: SeptenaKitTheme.checkboxFill)
    burst.autoresizingMask = [.width, .height]
    host.addSubview(burst, positioned: .above, relativeTo: nil)
    burst.run()
  }

  private init(frame: NSRect, color: NSColor) {
    self.color = color
    self.sparks = (0..<M.sparkCount).map { _ in
      let angle = CGFloat.random(in: 0 ..< 2 * .pi)
      let distance = CGFloat.random(in: CGFloat(M.minDistance)...CGFloat(M.maxDistance))
      return Spark(size: .random(in: CGFloat(M.minSparkSize)...CGFloat(M.maxSparkSize)),
                   end: CGPoint(x: cos(angle) * distance,
                                y: sin(angle) * distance + CGFloat(M.gravity)),
                   endRotation: .random(in: -CGFloat(M.spinDegrees)...CGFloat(M.spinDegrees)) * .pi / 180,
                   isRect: Bool.random())
    }
    super.init(frame: frame)
  }

  required init?(coder: NSCoder) { nil }

  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  private func run() {
    start = CACurrentMediaTime()
    let timer = Timer(timeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.tick() }
    }
    RunLoop.main.add(timer, forMode: .common)
    self.timer = timer
  }

  private func finish() {
    timer?.invalidate()
    timer = nil
    removeFromSuperview()
  }

  /// SwiftUI's `.easeOut` curve (cubic-bezier 0, 0, 0.58, 1), close enough
  /// at 60 fps as a quadratic ease-out.
  private static func easeOut(_ x: CGFloat) -> CGFloat { 1 - (1 - x) * (1 - x) }

  private func tick() {
    elapsedMs = (CACurrentMediaTime() - start) * 1000
    guard elapsedMs < Double(max(M.travelMs, M.corePopMs)) else { finish(); return }
    needsDisplay = true
  }

  override func draw(_ dirtyRect: NSRect) {
    let center = CGPoint(x: bounds.midX, y: bounds.midY)
    effectiveAppearance.performAsCurrentDrawingAppearance {
      // Core ring punching out.
      let pop = CGFloat(min(1, elapsedMs / Double(M.corePopMs)))
      if pop < 1 {
        let e = Self.easeOut(pop)
        let scale = 0.2 + (CGFloat(M.corePeakScale) - 0.2) * e
        let r = CGFloat(M.coreDiameter) / 2 * scale
        let ring = NSBezierPath(ovalIn: CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2))
        ring.lineWidth = 4
        color.withAlphaComponent(CGFloat(M.coreOpacity) * (1 - e)).setStroke()
        ring.stroke()
      }
      // Sparks flying out, spinning, fading.
      let p = Self.easeOut(CGFloat(min(1, elapsedMs / Double(M.travelMs))))
      guard p < 1 else { return }
      color.withAlphaComponent(1 - p).setFill()
      for s in sparks {
        let c = CGPoint(x: center.x + s.end.x * p, y: center.y + s.end.y * p)
        let rect = CGRect(x: -s.size / 2, y: -s.size / 2, width: s.size, height: s.size)
        let path = s.isRect
          ? NSBezierPath(roundedRect: rect, xRadius: 1.5, yRadius: 1.5)
          : NSBezierPath(ovalIn: rect)
        var t = AffineTransform(translationByX: c.x, byY: c.y)
        t.rotate(byRadians: s.endRotation * p)
        path.transform(using: t)
        path.fill()
      }
    }
  }
}
#endif
