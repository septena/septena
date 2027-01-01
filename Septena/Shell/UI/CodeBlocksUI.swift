import SwiftUI
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

// Shared code-block rendering and copy feedback for SwiftUI notes and
// conversations across iPhone, iPad, and Mac (issue #1918).
// Uses `CodeBlocks` (SeptenaCore), `SeptenaPasteboard` (PlatformShims),
// and registry copy/icons.

@MainActor
enum CodeCopyFeedback {
  static var copyTitle: String { RegistryActions.title(.taskCopy) }
  static var copiedTitle: String { RegistrySettings.copy("sync_account_status", "copied") }
  static var copySymbol: String { RegistryIcons.sfSymbol(for: "action.copy") }
  static var copiedSymbol: String { RegistryIcons.sfSymbol(for: "list.logbook") }

  /// Menu title for copying one inline code span: uses exact registry "Copy"
  /// when there is a single span, and appends a compact snippet when several
  /// inline commands share one menu.
  static func inlineMenuTitle(for code: String, totalCount: Int) -> String {
    guard totalCount > 1 else { return copyTitle }
    return "\(copyTitle) “\(CodeBlocks.menuSnippet(code))”"
  }

  /// Copies `code` to the system pasteboard, plays light selection haptics on
  /// iOS, and announces confirmation to VoiceOver.
  static func copy(_ code: String) {
    guard !code.isEmpty else { return }
    SeptenaPasteboard.copy(code)
    #if os(iOS)
    Haptics.selection()
    UIAccessibility.post(notification: .announcement, argument: copiedTitle)
    #elseif os(macOS)
    NSAccessibility.post(
      element: NSApp as Any,
      notification: .announcementRequested,
      userInfo: [
        .announcement: copiedTitle,
        .priority: NSAccessibilityPriorityLevel.high.rawValue,
      ]
    )
    #endif
  }
}

/// One fenced code block rendered in a monospace face with a Copy button
/// (hidden when the block is empty / whitespace-only).
struct FencedCodeBlockView: View {
  let block: FencedCodeBlock

  @State private var copied = false
  @State private var resetTask: Task<Void, Never>?

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if block.language != nil || block.isCopyable {
        HStack(spacing: 8) {
          if let lang = block.language, !lang.isEmpty {
            Text(lang)
              .font(.septenaMetaMicro)
              .foregroundStyle(Theme.inkSecondary)
              .lineLimit(1)
          }
          Spacer(minLength: 4)
          if block.isCopyable {
            Button(action: triggerCopy) {
              Label(
                copied ? CodeCopyFeedback.copiedTitle : CodeCopyFeedback.copyTitle,
                systemImage: copied ? CodeCopyFeedback.copiedSymbol : CodeCopyFeedback.copySymbol
              )
              .font(.septenaCaption)
              .foregroundStyle(copied ? Color.accentColor : Theme.inkSecondary)
              .padding(.horizontal, 6)
              .padding(.vertical, 3)
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .inlineHover()
            #if os(macOS)
            .focusable(false)
            #endif
            .accessibilityLabel(copied ? CodeCopyFeedback.copiedTitle : CodeCopyFeedback.copyTitle)
          }
        }
      }

      if !block.code.isEmpty {
        ScrollView(.horizontal, showsIndicators: false) {
          Text(block.code)
            .font(.septenaCode)
            .foregroundStyle(Theme.inkPrimary)
            .textSelection(.enabled)
            .fixedSize(horizontal: true, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
      }
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(
      Theme.secondaryGroupedBackground,
      in: RoundedRectangle(cornerRadius: Theme.cornerRadiusSmall, style: .continuous)
    )
    .overlay(
      RoundedRectangle(cornerRadius: Theme.cornerRadiusSmall, style: .continuous)
        .strokeBorder(.quaternary)
    )
    .onDisappear { resetTask?.cancel() }
  }

  private func triggerCopy() {
    CodeCopyFeedback.copy(block.code)
    a11yAnimate { copied = true }
    resetTask?.cancel()
    resetTask = Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(1600))
      guard !Task.isCancelled else { return }
      a11yAnimate { copied = false }
    }
  }
}

/// Companion strip of copyable fenced code blocks rendered below an editable
/// notes field. Hidden when no copyable fenced block exists so plain notes look
/// unchanged. Clicking Copy never modifies the text, moves the cursor, or
/// starts an edit.
struct FencedCodeBlocksStrip: View {
  let text: String

  var body: some View {
    let blocks = CodeBlocks.copyableFencedBlocks(in: text)
    if !blocks.isEmpty {
      VStack(alignment: .leading, spacing: 6) {
        ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
          FencedCodeBlockView(block: block)
        }
      }
      .padding(.top, 6)
    }
  }
}

/// Renders text with fenced code blocks (monospace card + Copy button) and
/// inline code (monospace styling + Copy in the context menu). Plain text
/// without code renders as a single `Text` identical to before.
struct CodeAwareText: View {
  let text: String
  var font: Font = .septenaNotes
  var weight: Font.Weight = .regular
  var foreground: Color = Theme.inkPrimary
  var selectable: Bool = true

  var body: some View {
    if !CodeBlocks.hasAnyCode(in: text) {
      plainText(text)
    } else {
      let blocks = CodeBlocks.parseBlocks(text)
      VStack(alignment: .leading, spacing: 6) {
        ForEach(Array(blocks.enumerated()), id: \.offset) { _, segment in
          switch segment {
          case .text(let prose):
            inlineProseView(prose)
          case .fenced(let block):
            FencedCodeBlockView(block: block)
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  @ViewBuilder
  private func plainText(_ value: String) -> some View {
    if selectable {
      Text(value)
        .font(font)
        .fontWeight(weight)
        .foregroundStyle(foreground)
        .fixedSize(horizontal: false, vertical: true)
        .textSelection(.enabled)
    } else {
      Text(value)
        .font(font)
        .fontWeight(weight)
        .foregroundStyle(foreground)
        .fixedSize(horizontal: false, vertical: true)
    }
  }

  @ViewBuilder
  private func inlineProseView(_ prose: String) -> some View {
    let inline = CodeBlocks.uniqueInlineCodes(in: prose)
    let rendered = Self.attributedInline(prose)
    let view = Text(rendered)
      .font(font)
      .fontWeight(weight)
      .foregroundStyle(foreground)
      .fixedSize(horizontal: false, vertical: true)
    if inline.isEmpty {
      if selectable { view.textSelection(.enabled) } else { view }
    } else if selectable {
      view
        .textSelection(.enabled)
        .contextMenu {
          InlineCodeContextMenuItems(codes: inline)
        }
    } else {
      view
        .contextMenu {
          InlineCodeContextMenuItems(codes: inline)
        }
    }
  }

  static func attributedInline(_ prose: String) -> AttributedString {
    var out = AttributedString()
    for part in CodeBlocks.parseInline(prose) {
      switch part {
      case .text(let plain):
        out += AttributedString(plain)
      case .code(let code):
        var span = AttributedString(code)
        span.font = .septenaCode
        span.backgroundColor = Theme.secondaryGroupedBackground
        out += span
      }
    }
    return out
  }
}

/// Reusable context-menu buttons for copying inline code spans.
struct InlineCodeContextMenuItems: View {
  let codes: [String]

  var body: some View {
    ForEach(Array(codes.enumerated()), id: \.offset) { _, code in
      Button {
        CodeCopyFeedback.copy(code)
      } label: {
        Label(
          CodeCopyFeedback.inlineMenuTitle(for: code, totalCount: codes.count),
          systemImage: CodeCopyFeedback.copySymbol
        )
      }
    }
  }
}
