#if os(macOS)
import AppKit

// The Weekly Reflection header in the AppKit Logbook (docs/USER_STATS_SPEC.md
// §6, #56): the AppKit twin of `WeeklyReflectionHeader`. Done and Let go as
// two equal numbers in the same face and ink, then at most one note line.
// No arrow, no red, no comparison with another week. Not selectable.
//
// A click on it opens the Logbook Rhythm under a hairline (§6.2, ST3 #818):
// Foundations, Recent weeks and a Details disclosure. The list owns the
// open state (`rhythm` non-nil while open) and re-measures the row; every
// line here is one line, so the height is a sum of line heights.

final class KitWeeklyReflectionCell: NSTableCellView {
  private static let figureGap: CGFloat = 28
  private static let noteGap: CGFloat = 6
  private static let bottomPad: CGFloat = 12
  /// Between the summary and the hairline, and the hairline and Foundations.
  private static let ruleGap: (above: CGFloat, below: CGFloat) = (12, 20)
  private static let sectionGap: CGFloat = 20
  private static let titleGap: CGFloat = 8
  private static let foundationNoteGap: CGFloat = 2
  private static let chartLabelsGap: CGFloat = 4
  private static let legendGap: CGFloat = 8
  private static let detailRowGap: CGFloat = 6
  private static let openSlack: CGFloat = 4

  /// Called on a click on the summary: the list opens or closes the rhythm.
  var onToggle: (() -> Void)?
  /// Called on a click on Details.
  var onToggleDetails: (() -> Void)?

  private let doneValue = NSTextField(labelWithString: "")
  private let doneLabel = NSTextField(labelWithString: RegistrySurfaces.weeklyReflectionDoneLabel)
  private let letGoValue = NSTextField(labelWithString: "")
  private let letGoLabel = NSTextField(labelWithString: RegistrySurfaces.weeklyReflectionLetGoLabel)
  private let note = NSTextField(labelWithString: "")
  private let summaryStack = NSStackView()
  private let chevron = NSImageView()
  private let hit = NSButton()
  private var hitBottom: NSLayoutConstraint!
  private var hitPin: KitContentColumnPin!
  private var leadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!

  private let body = NSStackView()
  private let rule = NSBox()
  private let foundationsTitle = KitWeeklyReflectionCell.text(RegistrySurfaces.logbookRhythmFoundationsTitle,
                                                              SeptaskKitTheme.label, SeptaskKitTheme.inkSecondary)
  private let foundationsRow = NSStackView()
  private let foundationsFooter = KitWeeklyReflectionCell.text(RegistrySurfaces.logbookRhythmFoundationsFooter,
                                                               SeptaskKitTheme.metaMicro, SeptaskKitTheme.iconMuted)
  private let weeksTitle = KitWeeklyReflectionCell.text(RegistrySurfaces.logbookRhythmRecentWeeksTitle,
                                                        SeptaskKitTheme.label, SeptaskKitTheme.inkSecondary)
  private let chart = KitRhythmChartView()
  private let startLabel = KitWeeklyReflectionCell.text("", SeptaskKitTheme.metaMicro, SeptaskKitTheme.iconMuted)
  private let thisWeekLabel = KitWeeklyReflectionCell.text(RegistrySurfaces.logbookRhythmRecentWeeksThisWeek,
                                                           SeptaskKitTheme.metaMicro, SeptaskKitTheme.iconMuted)
  private let chartLabels = NSStackView()
  private let legend = NSStackView()
  private let focusLine = KitWeeklyReflectionCell.text("", SeptaskKitTheme.metaSmall, SeptaskKitTheme.inkSecondary)
  private let legendLine = NSView()
  private let detailsButton = NSButton()
  private let detailsGrid = NSGridView()

  // MARK: Height

  private static func lineHeight(_ font: NSFont) -> CGFloat {
    let probe = NSTextField(labelWithString: "Xg")
    probe.font = font
    return ceil(probe.intrinsicContentSize.height)
  }

  /// The summary, then (open) the hairline, Foundations, Recent weeks and
  /// Details. Each part is one line of a known font.
  static func height(for reflection: WeeklyReflection, rhythm: LogbookRhythm?, detailsOpen: Bool) -> CGFloat {
    let figures = SeptaskKitTheme.heroMetric.boundingRectForFont.height
      + SeptaskKitTheme.meta.boundingRectForFont.height
    let noteLine = reflection.note == nil ? 0 : noteGap + SeptaskKitTheme.meta.boundingRectForFont.height
    var total = ceil(figures + noteLine)
    if let rhythm {
      let label = lineHeight(SeptaskKitTheme.label)
      let micro = lineHeight(SeptaskKitTheme.metaMicro)
      let small = lineHeight(SeptaskKitTheme.metaSmall)
      let hasNote = rhythm.foundationCells.contains { $0.note != nil }
      let foundations = label + titleGap
        + lineHeight(SeptaskKitTheme.heroMetric) + lineHeight(SeptaskKitTheme.meta)
        + (hasNote ? foundationNoteGap + micro : 0)
        + titleGap + micro
      let weeks = label + titleGap + LogbookRhythm.chartHeight + chartLabelsGap + micro + legendGap + small
      var details = label
      if detailsOpen {
        details += titleGap + micro + CGFloat(rhythm.detailRows.count) * (2 * detailRowGap + 1 + small)
      }
      // `openSlack` absorbs a control's own line height (the Details
      // button) running a point or two above its label's.
      total += ruleGap.above + 1 + ruleGap.below + foundations + sectionGap + weeks + sectionGap + details
        + openSlack
    }
    return ceil(total + bottomPad)
  }

  // MARK: Init

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier
    let figures = NSStackView(views: [Self.figure(doneValue, doneLabel), Self.figure(letGoValue, letGoLabel)])
    figures.orientation = .horizontal
    figures.alignment = .top
    figures.spacing = Self.figureGap
    summaryStack.setViews([figures, note], in: .leading)

    for value in [doneValue, letGoValue] {
      value.font = SeptaskKitTheme.heroMetric
      value.textColor = SeptaskKitTheme.inkPrimary
    }
    for label in [doneLabel, letGoLabel] {
      label.font = SeptaskKitTheme.meta
      label.textColor = SeptaskKitTheme.inkSecondary
    }
    note.font = SeptaskKitTheme.meta
    note.textColor = SeptaskKitTheme.inkSecondary
    note.lineBreakMode = .byTruncatingTail
    note.maximumNumberOfLines = 1

    summaryStack.orientation = .vertical
    summaryStack.alignment = .leading
    summaryStack.spacing = Self.noteGap
    summaryStack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(summaryStack)

    chevron.translatesAutoresizingMaskIntoConstraints = false
    chevron.contentTintColor = SeptaskKitTheme.iconMuted
    chevron.kitA11yIgnore()
    addSubview(chevron)

    // The click target over the summary: `NSTableView` claims clicks on
    // label content, so only a real `NSControl` reliably receives them
    // (see `KitContainerNotesCell`).
    hit.translatesAutoresizingMaskIntoConstraints = false
    hit.isBordered = false
    hit.isTransparent = true
    hit.title = ""
    hit.setButtonType(.momentaryChange)
    hit.refusesFirstResponder = true
    hit.target = self
    hit.action = #selector(pressSummary)
    addSubview(hit)

    buildBody()
    body.translatesAutoresizingMaskIntoConstraints = false
    addSubview(body)

    let column = KitCardRowView.horizontalInset + SeptaskKitLayout.screenTitleLeading
    leadingConstraint = summaryStack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: column)
    trailingConstraint = chevron.trailingAnchor.constraint(equalTo: trailingAnchor,
                                                          constant: -(KitCardRowView.horizontalInset + 8))
    hitBottom = hit.bottomAnchor.constraint(equalTo: summaryStack.bottomAnchor)
    hitPin = KitContentColumnPin(hit, in: self)
    NSLayoutConstraint.activate([
      leadingConstraint,
      trailingConstraint,
      summaryStack.topAnchor.constraint(equalTo: topAnchor),
      summaryStack.trailingAnchor.constraint(lessThanOrEqualTo: chevron.leadingAnchor, constant: -8),
      chevron.topAnchor.constraint(equalTo: topAnchor, constant: 4),
      hit.topAnchor.constraint(equalTo: topAnchor),
      hitBottom,
      body.topAnchor.constraint(equalTo: summaryStack.bottomAnchor, constant: Self.ruleGap.above),
      body.leadingAnchor.constraint(equalTo: summaryStack.leadingAnchor),
      body.trailingAnchor.constraint(equalTo: chevron.trailingAnchor),
    ] + hitPin.constraints)
  }

  required init?(coder: NSCoder) { fatalError("KitWeeklyReflectionCell is code-only") }

  private static func figure(_ value: NSTextField, _ label: NSTextField) -> NSStackView {
    let stack = NSStackView(views: [value, label])
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 0
    stack.setAccessibilityElement(true)
    stack.setAccessibilityRole(.staticText)
    value.kitA11yIgnore()
    label.kitA11yIgnore()
    return stack
  }

  private static func text(_ string: String, _ font: NSFont, _ color: NSColor) -> NSTextField {
    let field = NSTextField(labelWithString: string)
    field.font = font
    field.textColor = color
    field.lineBreakMode = .byTruncatingTail
    field.maximumNumberOfLines = 1
    field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return field
  }

  private func buildBody() {
    body.orientation = .vertical
    body.alignment = .leading
    body.spacing = 0

    rule.boxType = .separator
    rule.translatesAutoresizingMaskIntoConstraints = false

    foundationsRow.orientation = .horizontal
    foundationsRow.alignment = .top
    foundationsRow.distribution = .fillEqually
    foundationsRow.spacing = 16

    chart.translatesAutoresizingMaskIntoConstraints = false
    chart.onFocus = { [weak self] index in self?.showFocus(index) }

    chartLabels.orientation = .horizontal
    chartLabels.distribution = .equalSpacing
    chartLabels.setViews([startLabel, thisWeekLabel], in: .leading)
    chartLabels.kitA11yIgnore()
    startLabel.kitA11yIgnore()
    thisWeekLabel.kitA11yIgnore()

    legend.orientation = .horizontal
    legend.spacing = 16
    legend.setViews([Self.swatch("done", RegistrySurfaces.weeklyReflectionDoneLabel),
                     Self.swatch("let_go", RegistrySurfaces.weeklyReflectionLetGoLabel)], in: .leading)
    legend.translatesAutoresizingMaskIntoConstraints = false
    focusLine.translatesAutoresizingMaskIntoConstraints = false
    focusLine.isHidden = true
    legendLine.translatesAutoresizingMaskIntoConstraints = false
    legendLine.addSubview(legend)
    legendLine.addSubview(focusLine)
    legendLine.setAccessibilityElement(false)
    legend.kitA11yIgnore()
    focusLine.kitA11yIgnore()

    detailsButton.isBordered = false
    detailsButton.font = SeptaskKitTheme.label
    detailsButton.contentTintColor = SeptaskKitTheme.inkSecondary
    detailsButton.imagePosition = .imageTrailing
    detailsButton.imageHugsTitle = true
    detailsButton.refusesFirstResponder = true
    detailsButton.target = self
    detailsButton.action = #selector(pressDetails)

    detailsGrid.translatesAutoresizingMaskIntoConstraints = false
    detailsGrid.rowSpacing = 0
    detailsGrid.columnSpacing = 16
    detailsGrid.isHidden = true

    body.setViews([rule, foundationsTitle, foundationsRow, foundationsFooter,
                   weeksTitle, chart, chartLabels, legendLine,
                   detailsButton, detailsGrid], in: .leading)
    body.setCustomSpacing(Self.ruleGap.below, after: rule)
    body.setCustomSpacing(Self.titleGap, after: foundationsTitle)
    body.setCustomSpacing(Self.titleGap, after: foundationsRow)
    body.setCustomSpacing(Self.sectionGap, after: foundationsFooter)
    body.setCustomSpacing(Self.titleGap, after: weeksTitle)
    body.setCustomSpacing(0, after: chart)
    body.setCustomSpacing(Self.legendGap, after: chartLabels)
    body.setCustomSpacing(Self.sectionGap, after: legendLine)
    body.setCustomSpacing(Self.titleGap, after: detailsButton)

    let micro = Self.lineHeight(SeptaskKitTheme.metaMicro)
    let small = Self.lineHeight(SeptaskKitTheme.metaSmall)
    NSLayoutConstraint.activate([
      rule.widthAnchor.constraint(equalTo: body.widthAnchor),
      chart.widthAnchor.constraint(equalTo: body.widthAnchor),
      chart.heightAnchor.constraint(equalToConstant: LogbookRhythm.chartHeight),
      chartLabels.widthAnchor.constraint(equalTo: body.widthAnchor),
      chartLabels.heightAnchor.constraint(equalToConstant: Self.chartLabelsGap + micro),
      legendLine.widthAnchor.constraint(equalTo: body.widthAnchor),
      legendLine.heightAnchor.constraint(equalToConstant: small),
      legend.leadingAnchor.constraint(equalTo: legendLine.leadingAnchor),
      legend.centerYAnchor.constraint(equalTo: legendLine.centerYAnchor),
      focusLine.leadingAnchor.constraint(equalTo: legendLine.leadingAnchor),
      focusLine.trailingAnchor.constraint(lessThanOrEqualTo: legendLine.trailingAnchor),
      focusLine.centerYAnchor.constraint(equalTo: legendLine.centerYAnchor),
      detailsGrid.widthAnchor.constraint(equalTo: body.widthAnchor),
    ])
    chartLabels.edgeInsets = NSEdgeInsets(top: Self.chartLabelsGap, left: 0, bottom: 0, right: 0)
  }

  private static func swatch(_ metric: String, _ label: String) -> NSView {
    let view = KitAppearanceSwatch(color: LogbookRhythm.markNSColor(metric))
    let text = Self.text(label, SeptaskKitTheme.metaSmall, SeptaskKitTheme.inkSecondary)
    let stack = NSStackView(views: [view, text])
    stack.spacing = 6
    stack.alignment = .centerY
    NSLayoutConstraint.activate([
      view.widthAnchor.constraint(equalToConstant: 8),
      view.heightAnchor.constraint(equalToConstant: 8),
    ])
    return stack
  }

  // MARK: Layout

  /// Same width-dependent centered-column margin as the page title.
  override func layout() {
    let inset = SeptaskKitLayout.inset(for: bounds.width)
    leadingConstraint.constant = inset + SeptaskKitLayout.screenTitleLeading
    trailingConstraint.constant = -(inset + 8)
    hitPin.update(width: bounds.width)
    super.layout()
  }

  // MARK: Configure

  func configure(_ reflection: WeeklyReflection, rhythm: LogbookRhythm?, detailsOpen: Bool) {
    doneValue.stringValue = reflection.done.formatted()
    letGoValue.stringValue = reflection.letGo.formatted()
    note.stringValue = reflection.note ?? ""
    note.isHidden = reflection.note == nil
    doneValue.superview?.setAccessibilityLabel("\(doneValue.stringValue) \(doneLabel.stringValue)")
    letGoValue.superview?.setAccessibilityLabel("\(letGoValue.stringValue) \(letGoLabel.stringValue)")

    let open = rhythm != nil
    let toggleTitle = open ? RegistrySurfaces.logbookRhythmCollapseTitle : RegistrySurfaces.logbookRhythmExpandTitle
    chevron.image = NSImage(systemSymbolName: open ? "chevron.up" : "chevron.down", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 10, weight: .semibold))
    hit.toolTip = toggleTitle
    hit.kitA11yElement(role: .button, label: toggleTitle, value: "\(doneValue.stringValue) \(doneLabel.stringValue), "
      + "\(letGoValue.stringValue) \(letGoLabel.stringValue)")
    body.isHidden = !open
    guard let rhythm else {
      chart.rhythm = nil
      return
    }
    foundationsRow.setViews(rhythm.foundationCells.map(Self.foundationView), in: .leading)
    chart.rhythm = rhythm
    chart.setAccessibilityLabel(RegistrySurfaces.logbookRhythmRecentWeeksChartLabel(count: rhythm.weeks.count))
    startLabel.stringValue = rhythm.startLabel
    showFocus(nil)

    detailsButton.title = RegistrySurfaces.logbookRhythmDetailsTitle
    detailsButton.image = NSImage(systemSymbolName: detailsOpen ? "chevron.up" : "chevron.down",
                                  accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 9, weight: .semibold))
    detailsButton.setAccessibilityLabel(RegistrySurfaces.logbookRhythmDetailsTitle)
    detailsGrid.isHidden = !detailsOpen
    if detailsOpen { fillDetails(rhythm) }
  }

  private static func foundationView(_ cell: LogbookRhythm.FoundationCell) -> NSView {
    let value = text(cell.value.formatted(), SeptaskKitTheme.heroMetric, SeptaskKitTheme.inkPrimary)
    let label = text(cell.label, SeptaskKitTheme.meta, SeptaskKitTheme.inkSecondary)
    var views: [NSView] = [value, label]
    if let note = cell.note {
      let line = text(note, SeptaskKitTheme.metaMicro, SeptaskKitTheme.iconMuted)
      line.toolTip = note
      views.append(line)
    }
    let stack = NSStackView(views: views)
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 0
    if views.count == 3 { stack.setCustomSpacing(foundationNoteGap, after: label) }
    stack.setAccessibilityElement(true)
    stack.setAccessibilityRole(.staticText)
    stack.setAccessibilityLabel(([cell.value.formatted(), cell.label] + (cell.note.map { [$0] } ?? []))
      .joined(separator: " "))
    views.forEach { $0.kitA11yIgnore() }
    return stack
  }

  /// This week's and this month's captures and moves: a header row, then a
  /// hairline above each of the three rows.
  private func fillDetails(_ rhythm: LogbookRhythm) {
    while detailsGrid.numberOfRows > 0 { detailsGrid.removeRow(at: 0) }
    let header = [NSGridCell.emptyContentView,
                  Self.text(RegistrySurfaces.logbookRhythmDetailsThisWeek, SeptaskKitTheme.metaMicro, SeptaskKitTheme.iconMuted),
                  Self.text(RegistrySurfaces.logbookRhythmDetailsThisMonth, SeptaskKitTheme.metaMicro, SeptaskKitTheme.iconMuted)]
    detailsGrid.addRow(with: header)
    for row in rhythm.detailRows {
      let line = NSBox()
      line.boxType = .separator
      let separator = detailsGrid.addRow(with: [line, NSGridCell.emptyContentView, NSGridCell.emptyContentView])
      separator.mergeCells(in: NSRange(location: 0, length: 3))
      separator.topPadding = Self.detailRowGap
      let label = Self.text(row.label, SeptaskKitTheme.metaSmall, SeptaskKitTheme.inkPrimary)
      label.setContentHuggingPriority(.defaultLow, for: .horizontal)
      let values = detailsGrid.addRow(with: [
        label,
        Self.text(row.week.formatted(), SeptaskKitTheme.metaSmall, SeptaskKitTheme.inkSecondary),
        Self.text(row.month.formatted(), SeptaskKitTheme.metaSmall, SeptaskKitTheme.inkSecondary),
      ])
      values.topPadding = Self.detailRowGap
    }
    detailsGrid.column(at: 0).xPlacement = .leading
    detailsGrid.column(at: 1).xPlacement = .trailing
    detailsGrid.column(at: 2).xPlacement = .trailing
  }

  private func showFocus(_ index: Int?) {
    if let index, let rhythm = chart.rhythm, rhythm.weeks.indices.contains(index) {
      focusLine.stringValue = rhythm.weeks[index].label
      focusLine.isHidden = false
      legend.isHidden = true
    } else {
      focusLine.isHidden = true
      legend.isHidden = false
    }
  }

  // MARK: Actions

  @objc private func pressSummary() { onToggle?() }
  @objc private func pressDetails() { onToggleDetails?() }

  override func resetCursorRects() {
    addCursorRect(hit.frame, cursor: .pointingHand)
    if !body.isHidden {
      addCursorRect(detailsButton.convert(detailsButton.bounds, to: self), cursor: .pointingHand)
    }
  }
}

// MARK: - Recent weeks chart

extension LogbookRhythm {
  /// A series' fill for AppKit: the registry's fruit, the side each
  /// appearance draws.
  static func markNSColor(_ metric: String) -> NSColor {
    guard let hex = markHex(metric) else { return SeptaskKitTheme.inkSecondary }
    let light = RGBTriple.fromHex(hex.light)
    let dark = RGBTriple.fromHex(hex.dark)
    return NSColor(name: nil) { appearance in
      let c = appearance.bestMatch(from: [.darkAqua, .vibrantDark]) != nil ? dark : light
      return NSColor(srgbRed: c.r, green: c.g, blue: c.b, alpha: 1)
    }
  }
}

/// A legend square. A layer color does not follow the appearance, so the
/// view sets it again in `updateLayer` whenever the appearance changes.
private final class KitAppearanceSwatch: NSView {
  private let color: NSColor

  init(color: NSColor) {
    self.color = color
    super.init(frame: .zero)
    translatesAutoresizingMaskIntoConstraints = false
    wantsLayer = true
    layer?.cornerRadius = 2
    kitA11yIgnore()
  }

  required init?(coder: NSCoder) { fatalError("KitAppearanceSwatch is code-only") }

  override var wantsUpdateLayer: Bool { true }

  override func updateLayer() {
    effectiveAppearance.performAsCurrentDrawingAppearance {
      layer?.backgroundColor = color.cgColor
    }
  }
}

/// Done and Let go per week as paired thin bars on one shared scale, oldest
/// left (§6.2). No axis, no grid, no average or target line. An empty week
/// is the hairline baseline alone. The pointer on a week dims the others
/// and reports the week, so the cell shows its line under the chart.
final class KitRhythmChartView: NSView {
  var rhythm: LogbookRhythm? {
    didSet {
      guard rhythm != oldValue else { return }
      focused = nil
      needsDisplay = true
    }
  }
  var onFocus: ((Int?) -> Void)?
  private var focused: Int? {
    didSet {
      guard focused != oldValue else { return }
      needsDisplay = true
      onFocus?(focused)
    }
  }
  private static let doneColor = LogbookRhythm.markNSColor("done")
  private static let letGoColor = LogbookRhythm.markNSColor("let_go")

  override var isFlipped: Bool { true }

  override init(frame: NSRect) {
    super.init(frame: frame)
    setAccessibilityElement(true)
    setAccessibilityRole(.group)
  }

  required init?(coder: NSCoder) { fatalError("KitRhythmChartView is code-only") }

  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    trackingAreas.forEach(removeTrackingArea)
    addTrackingArea(NSTrackingArea(rect: bounds, options: [.mouseMoved, .mouseEnteredAndExited, .activeInActiveApp, .inVisibleRect],
                                   owner: self, userInfo: nil))
  }

  override func mouseMoved(with event: NSEvent) {
    let point = convert(event.locationInWindow, from: nil)
    focused = rhythm?.week(at: point.x, width: bounds.width)
  }

  override func mouseExited(with event: NSEvent) { focused = nil }

  override func draw(_ dirtyRect: NSRect) {
    let line = 1 / max(window?.backingScaleFactor ?? 2, 1)
    NSColor.separatorColor.setFill()
    NSRect(x: 0, y: bounds.height - line, width: bounds.width, height: line).fill()
    guard let rhythm else { return }
    for index in rhythm.weeks.indices {
      let alpha: CGFloat = focused == nil || focused == index ? 1 : CGFloat(LogbookRhythm.dimmedOpacity)
      let bars = rhythm.bars(week: index, in: bounds.size)
      for (rect, color) in [(bars.done, Self.doneColor), (bars.letGo, Self.letGoColor)] where rect.height > 0 {
        color.withAlphaComponent(alpha).setFill()
        NSBezierPath(cgPath: LogbookRhythm.barPath(rect)).fill()
      }
    }
  }

  /// One element per week, read as its `weekLabel`.
  override func accessibilityChildren() -> [Any]? {
    guard let rhythm, !rhythm.weeks.isEmpty else { return nil }
    let slot = bounds.width / CGFloat(rhythm.weeks.count)
    return rhythm.weeks.enumerated().map { index, week in
      let element = NSAccessibilityElement()
      element.setAccessibilityRole(.staticText)
      element.setAccessibilityLabel(week.label)
      element.setAccessibilityParent(self)
      element.setAccessibilityFrameInParentSpace(NSRect(x: CGFloat(index) * slot, y: 0,
                                                        width: slot, height: bounds.height))
      return element
    }
  }
}
#endif
