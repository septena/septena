#if os(macOS)
import AppKit

// AppKit code-block views and inline-code context-menu helpers for the macOS
// shell: inspector notes, Do screen notes, inline composer notes, container
// notes, and conversations (issue #1918).

@MainActor
enum KitCodeContextMenu {
  /// Appends Copy item(s) for inline code spans found in `text` to `menu`.
  static func appendInlineCodeItems(to menu: NSMenu, for text: String) {
    let codes = CodeBlocks.uniqueInlineCodes(in: text)
    guard !codes.isEmpty else { return }
    if !menu.items.isEmpty {
      menu.addItem(.separator())
    }
    for code in codes {
      let item = NSMenuItem(
        title: CodeCopyFeedback.inlineMenuTitle(for: code, totalCount: codes.count),
        action: #selector(KitCodeCopyTarget.copyItem(_:)),
        keyEquivalent: ""
      )
      item.image = NSImage(systemSymbolName: CodeCopyFeedback.copySymbol, accessibilityDescription: nil)
      item.representedObject = code
      item.target = KitCodeCopyTarget.shared
      menu.addItem(item)
    }
  }
}

@MainActor
private final class KitCodeCopyTarget: NSObject {
  static let shared = KitCodeCopyTarget()

  @objc func copyItem(_ sender: NSMenuItem) {
    guard let code = sender.representedObject as? String else { return }
    CodeCopyFeedback.copy(code)
  }
}

/// `NSTextView` subclass for editable notes that appends Copy item(s) for
/// inline code spans in its right-click menu without changing the stored text
/// or moving the cursor.
@MainActor
final class KitNotesTextView: NSTextView {
  override func menu(for event: NSEvent) -> NSMenu? {
    let menu = super.menu(for: event) ?? NSMenu()
    KitCodeContextMenu.appendInlineCodeItems(to: menu, for: string)
    return menu
  }
}

/// Non-editable selectable `NSTextField` that appends inline-code Copy item(s)
/// to its context menu.
@MainActor
final class KitInlineCodeLabel: NSTextField {
  var rawCodeSource: String = ""

  override func menu(for event: NSEvent) -> NSMenu? {
    let menu = super.menu(for: event) ?? NSMenu()
    KitCodeContextMenu.appendInlineCodeItems(to: menu, for: rawCodeSource)
    return menu
  }
}

/// AppKit fenced code block card: monospace font, optional language label, and
/// a non-focus-stealing Copy button (`refusesFirstResponder = true`) that
/// toggles to Copied + checkmark and announces confirmation to VoiceOver.
@MainActor
final class KitFencedCodeBlockView: NSView {
  static let codeFont: NSFont = .monospacedSystemFont(
    ofSize: SeptenaTypeScale.size(.footnote),
    weight: .regular
  )
  private static let horizontalPad: CGFloat = 10
  private static let verticalPad: CGFloat = 8
  private static let headerSpacing: CGFloat = 4
  private static let headerHeight: CGFloat = 18

  private let block: FencedCodeBlock
  private let copyButton = NSButton()
  private let codeLabel = NSTextField(wrappingLabelWithString: "")
  private var resetTask: Task<Void, Never>?

  init(block: FencedCodeBlock) {
    self.block = block
    super.init(frame: .zero)
    translatesAutoresizingMaskIntoConstraints = false
    wantsLayer = true
    layer?.cornerRadius = CGFloat(RegistryTokens.Radii.small)
    layer?.cornerCurve = .continuous
    layer?.borderWidth = 1

    let stack = NSStackView()
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = Self.headerSpacing
    stack.translatesAutoresizingMaskIntoConstraints = false

    if block.language != nil || block.isCopyable {
      let header = NSStackView()
      header.orientation = .horizontal
      header.alignment = .centerY
      header.spacing = 8
      header.translatesAutoresizingMaskIntoConstraints = false

      if let lang = block.language, !lang.isEmpty {
        let langLabel = NSTextField(labelWithString: lang)
        langLabel.font = SeptenaKitTheme.meta
        langLabel.textColor = SeptenaKitTheme.inkSecondary
        langLabel.lineBreakMode = .byTruncatingTail
        header.addArrangedSubview(langLabel)
      }

      let spacer = NSView()
      spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
      header.addArrangedSubview(spacer)

      if block.isCopyable {
        copyButton.isBordered = false
        copyButton.font = SeptenaKitTheme.meta
        copyButton.imagePosition = .imageLeading
        copyButton.imageHugsTitle = true
        copyButton.refusesFirstResponder = true
        copyButton.target = self
        copyButton.action = #selector(copyClicked)
        copyButton.setContentHuggingPriority(.required, for: .horizontal)
        applyButtonState(copied: false)
        header.addArrangedSubview(copyButton)
      }

      stack.addArrangedSubview(header)
      header.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
    }

    if !block.code.isEmpty {
      codeLabel.stringValue = block.code
      codeLabel.font = Self.codeFont
      codeLabel.textColor = SeptenaKitTheme.inkPrimary
      codeLabel.isSelectable = true
      codeLabel.drawsBackground = false
      codeLabel.isBordered = false
      codeLabel.lineBreakMode = .byCharWrapping
      codeLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
      stack.addArrangedSubview(codeLabel)
      codeLabel.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
    }

    addSubview(stack)
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: topAnchor, constant: Self.verticalPad),
      stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -Self.verticalPad),
      stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: Self.horizontalPad),
      stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -Self.horizontalPad),
    ])
    applyColors()
  }

  required init?(coder: NSCoder) { fatalError("KitFencedCodeBlockView is code-only") }

  deinit {
    resetTask?.cancel()
  }

  private func applyColors() {
    layer?.backgroundColor = SeptenaKitTheme.chipFill.cgColor
    layer?.borderColor = NSColor.separatorColor.withAlphaComponent(0.5).cgColor
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    applyColors()
  }

  private func applyButtonState(copied: Bool) {
    let title = copied ? CodeCopyFeedback.copiedTitle : CodeCopyFeedback.copyTitle
    let symbol = copied ? CodeCopyFeedback.copiedSymbol : CodeCopyFeedback.copySymbol
    copyButton.title = title
    copyButton.contentTintColor = copied ? .controlAccentColor : SeptenaKitTheme.inkSecondary
    copyButton.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 10, weight: .medium))
    copyButton.setAccessibilityLabel(title)
  }

  @objc private func copyClicked() {
    CodeCopyFeedback.copy(block.code)
    applyButtonState(copied: true)
    resetTask?.cancel()
    resetTask = Task { @MainActor [weak self] in
      try? await Task.sleep(for: .milliseconds(1600))
      guard !Task.isCancelled else { return }
      self?.applyButtonState(copied: false)
    }
  }

  static func measuredHeight(for block: FencedCodeBlock, width: CGFloat) -> CGFloat {
    let innerWidth = max(80, width - horizontalPad * 2)
    var total = verticalPad * 2
    let hasHeader = block.language != nil || block.isCopyable
    if hasHeader {
      total += headerHeight
    }
    if !block.code.isEmpty {
      if hasHeader { total += headerSpacing }
      let attr = NSAttributedString(string: block.code, attributes: [.font: codeFont])
      let rect = attr.boundingRect(
        with: NSSize(width: innerWidth, height: .greatestFiniteMagnitude),
        options: [.usesLineFragmentOrigin, .usesFontLeading]
      )
      total += ceil(rect.height) + 2
    }
    return ceil(total)
  }
}

/// Companion strip of copyable fenced code blocks placed under an AppKit notes
/// view. Hidden when there are no copyable fenced blocks.
@MainActor
final class KitFencedCodeBlocksStrip: NSView {
  private let stack = NSStackView()
  private var lastBlocks: [FencedCodeBlock] = []
  private static let blockSpacing: CGFloat = 6

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    translatesAutoresizingMaskIntoConstraints = false
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = Self.blockSpacing
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(stack)
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: topAnchor),
      stack.bottomAnchor.constraint(equalTo: bottomAnchor),
      stack.leadingAnchor.constraint(equalTo: leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: trailingAnchor),
    ])
    isHidden = true
  }

  required init?(coder: NSCoder) { fatalError("KitFencedCodeBlocksStrip is code-only") }

  /// Updates the strip from `text`. Returns true when visibility or content changed.
  @discardableResult
  func configure(text: String) -> Bool {
    let blocks = CodeBlocks.copyableFencedBlocks(in: text)
    guard blocks != lastBlocks else { return false }
    lastBlocks = blocks
    for view in stack.arrangedSubviews {
      stack.removeArrangedSubview(view)
      view.removeFromSuperview()
    }
    for block in blocks {
      let card = KitFencedCodeBlockView(block: block)
      stack.addArrangedSubview(card)
      card.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
    }
    isHidden = blocks.isEmpty
    return true
  }

  var hasBlocks: Bool { !lastBlocks.isEmpty }

  static func measuredHeight(for text: String, width: CGFloat) -> CGFloat {
    let blocks = CodeBlocks.copyableFencedBlocks(in: text)
    guard !blocks.isEmpty else { return 0 }
    var total: CGFloat = 0
    for (idx, block) in blocks.enumerated() {
      if idx > 0 { total += blockSpacing }
      total += KitFencedCodeBlockView.measuredHeight(for: block, width: width)
    }
    return ceil(total)
  }
}

/// Builds an AppKit view for read-only conversation text that renders fenced
/// code blocks with Copy buttons and inline code in monospace with a Copy
/// context menu. Plain text without code returns a plain `NSTextField`.
@MainActor
enum KitCodeAwareTextView {
  static func make(text: String, font: NSFont, ink: NSColor) -> NSView {
    if !CodeBlocks.hasAnyCode(in: text) {
      let label = NSTextField(wrappingLabelWithString: text)
      label.font = font
      label.textColor = ink
      label.isSelectable = true
      label.drawsBackground = false
      label.isBordered = false
      label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
      return label
    }

    let blocks = CodeBlocks.parseBlocks(text)
    if blocks.count == 1, case .text(let prose) = blocks[0] {
      return inlineLabel(prose, font: font, ink: ink)
    }

    let stack = NSStackView()
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 6
    for segment in blocks {
      let child: NSView
      switch segment {
      case .text(let prose):
        child = inlineLabel(prose, font: font, ink: ink)
      case .fenced(let block):
        child = KitFencedCodeBlockView(block: block)
      }
      stack.addArrangedSubview(child)
      child.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
    }
    return stack
  }

  private static func inlineLabel(_ prose: String, font: NSFont, ink: NSColor) -> NSTextField {
    let label = KitInlineCodeLabel(wrappingLabelWithString: "")
    label.rawCodeSource = prose
    label.attributedStringValue = attributedInline(prose, font: font, ink: ink)
    label.isSelectable = true
    label.drawsBackground = false
    label.isBordered = false
    label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return label
  }

  private static func attributedInline(_ prose: String, font: NSFont, ink: NSColor) -> NSAttributedString {
    let out = NSMutableAttributedString()
    let mono = NSFont.monospacedSystemFont(ofSize: font.pointSize * 0.92, weight: .regular)
    let codeBg = NSColor.quaternaryLabelColor.withAlphaComponent(0.18)
    for part in CodeBlocks.parseInline(prose) {
      switch part {
      case .text(let plain):
        out.append(NSAttributedString(string: plain, attributes: [
          .font: font,
          .foregroundColor: ink,
        ]))
      case .code(let code):
        out.append(NSAttributedString(string: code, attributes: [
          .font: mono,
          .foregroundColor: ink,
          .backgroundColor: codeBg,
        ]))
      }
    }
    return out
  }
}
#endif
