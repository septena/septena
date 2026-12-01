#if os(macOS)
import AppKit

// The Weekly Reflection header in the AppKit Logbook (docs/USER_STATS_SPEC.md
// §6, #56): the AppKit twin of `WeeklyReflectionHeader`. Done and Let go as
// two equal numbers in the same face and ink, then at most one note line.
// No arrow, no red, no comparison with another week. Not selectable.

final class KitWeeklyReflectionCell: NSTableCellView {
  private static let figureGap: CGFloat = 28
  private static let noteGap: CGFloat = 6
  private static let bottomPad: CGFloat = 12

  private let doneValue = NSTextField(labelWithString: "")
  private let doneLabel = NSTextField(labelWithString: RegistrySurfaces.weeklyReflectionDoneLabel)
  private let letGoValue = NSTextField(labelWithString: "")
  private let letGoLabel = NSTextField(labelWithString: RegistrySurfaces.weeklyReflectionLetGoLabel)
  private let note = NSTextField(labelWithString: "")
  private var leadingConstraint: NSLayoutConstraint!

  /// One line per part: the numbers, their labels, and the note when there is one.
  static func height(for reflection: WeeklyReflection) -> CGFloat {
    let figures = SeptaskKitTheme.heroMetric.boundingRectForFont.height
      + SeptaskKitTheme.meta.boundingRectForFont.height
    let noteLine = reflection.note == nil ? 0 : noteGap + SeptaskKitTheme.meta.boundingRectForFont.height
    return ceil(figures + noteLine + bottomPad)
  }

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier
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

    let done = Self.figure(doneValue, doneLabel)
    let letGo = Self.figure(letGoValue, letGoLabel)
    let figures = NSStackView(views: [done, letGo])
    figures.orientation = .horizontal
    figures.alignment = .top
    figures.spacing = Self.figureGap
    let stack = NSStackView(views: [figures, note])
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = Self.noteGap
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(stack)
    leadingConstraint = stack.leadingAnchor.constraint(
      equalTo: leadingAnchor,
      constant: KitCardRowView.horizontalInset + SeptaskKitLayout.screenTitleLeading)
    NSLayoutConstraint.activate([
      leadingConstraint,
      stack.topAnchor.constraint(equalTo: topAnchor),
      stack.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor,
                                      constant: -(KitCardRowView.horizontalInset + 8)),
    ])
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

  /// Same width-dependent centered-column margin as the page title.
  override func layout() {
    leadingConstraint.constant = SeptaskKitLayout.inset(for: bounds.width) + SeptaskKitLayout.screenTitleLeading
    super.layout()
  }

  func configure(_ reflection: WeeklyReflection) {
    doneValue.stringValue = reflection.done.formatted()
    letGoValue.stringValue = reflection.letGo.formatted()
    note.stringValue = reflection.note ?? ""
    note.isHidden = reflection.note == nil
    doneValue.superview?.setAccessibilityLabel("\(doneValue.stringValue) \(doneLabel.stringValue)")
    letGoValue.superview?.setAccessibilityLabel("\(letGoValue.stringValue) \(letGoLabel.stringValue)")
  }
}
#endif
