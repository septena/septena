#if os(macOS)
import AppKit

/// Attached image preview for the AppKit shell (`KitReviewTaskCell` and
/// `SeptenaKitConversation`, docs/REVIEW_SPEC.md §2.1, #1915).
///
/// - Fits the available width up to `RegistryTokens.ReviewPreview.maxHeight` without cropping.
/// - Keeps a fixed height while loading so `NSTableView` rows never jump.
/// - Loads lazily when configured for a visible row, decodes off the main thread,
///   reuses cached local files and the shared in-memory thumbnail cache.
/// - Falls back to the file name when on another device or on load failure;
///   never draws SVG or HTML; never disables Accept.
@MainActor
final class KitReviewImagePreviewView: NSView {
  static var maxPreviewHeight: CGFloat { CGFloat(RegistryTokens.ReviewPreview.maxHeight) }
  static let fallbackHeight: CGFloat = 34

  private let container = NSView()
  private let imageView = NSImageView()
  private let spinner = NSProgressIndicator()
  private let fallbackRow = NSStackView()
  private let fallbackIcon = NSImageView()
  private let fallbackLabel = NSTextField(labelWithString: "")
  private let moreButton = NSButton()
  private var heightConstraint: NSLayoutConstraint!

  private var currentAttachment: TaskAttachmentEntity?
  private var loadedURL: URL?
  private var loadTask: Task<Void, Never>?

  var onOpenTask: (() -> Void)?

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    translatesAutoresizingMaskIntoConstraints = false

    container.wantsLayer = true
    container.layer?.cornerRadius = 10
    container.layer?.masksToBounds = true
    container.layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(0.04).cgColor
    container.layer?.borderWidth = 1
    container.layer?.borderColor = NSColor.labelColor.withAlphaComponent(0.08).cgColor
    container.translatesAutoresizingMaskIntoConstraints = false

    imageView.imageScaling = .scaleProportionallyDown
    imageView.imageAlignment = .alignCenter
    imageView.translatesAutoresizingMaskIntoConstraints = false
    imageView.isHidden = true

    spinner.style = .spinning
    spinner.controlSize = .small
    spinner.isDisplayedWhenStopped = false
    spinner.translatesAutoresizingMaskIntoConstraints = false

    fallbackIcon.image = NSImage(
      systemSymbolName: RegistryIcons.sfSymbol(for: "action.attachment"),
      accessibilityDescription: nil)
    fallbackIcon.contentTintColor = SeptenaKitTheme.inkSecondary
    fallbackIcon.symbolConfiguration = .init(pointSize: 12, weight: .regular)

    fallbackLabel.font = SeptenaKitTheme.meta
    fallbackLabel.textColor = SeptenaKitTheme.inkSecondary
    fallbackLabel.lineBreakMode = .byTruncatingMiddle
    fallbackLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    fallbackRow.orientation = .horizontal
    fallbackRow.alignment = .centerY
    fallbackRow.spacing = 6
    fallbackRow.translatesAutoresizingMaskIntoConstraints = false
    fallbackRow.addArrangedSubview(fallbackIcon)
    fallbackRow.addArrangedSubview(fallbackLabel)
    fallbackRow.isHidden = true

    moreButton.isBordered = false
    moreButton.wantsLayer = true
    moreButton.layer?.cornerRadius = 10
    moreButton.layer?.backgroundColor = NSColor.black.withAlphaComponent(0.68).cgColor
    moreButton.font = NSFont.systemFont(ofSize: 11, weight: .semibold)
    moreButton.contentTintColor = .white
    moreButton.refusesFirstResponder = true
    moreButton.target = self
    moreButton.action = #selector(moreTapped)
    moreButton.translatesAutoresizingMaskIntoConstraints = false
    moreButton.isHidden = true

    addSubview(container)
    container.addSubview(imageView)
    container.addSubview(spinner)
    container.addSubview(fallbackRow)
    container.addSubview(moreButton)

    let click = NSClickGestureRecognizer(target: self, action: #selector(previewClicked))
    container.addGestureRecognizer(click)

    heightConstraint = container.heightAnchor.constraint(equalToConstant: Self.maxPreviewHeight)

    NSLayoutConstraint.activate([
      container.leadingAnchor.constraint(equalTo: leadingAnchor),
      container.trailingAnchor.constraint(equalTo: trailingAnchor),
      container.topAnchor.constraint(equalTo: topAnchor),
      container.bottomAnchor.constraint(equalTo: bottomAnchor),
      heightConstraint,

      imageView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
      imageView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
      imageView.topAnchor.constraint(equalTo: container.topAnchor),
      imageView.bottomAnchor.constraint(equalTo: container.bottomAnchor),

      spinner.centerXAnchor.constraint(equalTo: container.centerXAnchor),
      spinner.centerYAnchor.constraint(equalTo: container.centerYAnchor),

      fallbackRow.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 10),
      fallbackRow.trailingAnchor.constraint(lessThanOrEqualTo: moreButton.leadingAnchor, constant: -8),
      fallbackRow.centerYAnchor.constraint(equalTo: container.centerYAnchor),

      moreButton.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -8),
      moreButton.bottomAnchor.constraint(equalTo: container.bottomAnchor, constant: -8),
      moreButton.heightAnchor.constraint(equalToConstant: 20),
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitReviewImagePreviewView is code-only") }

  /// Synchronous height prediction matching `configure(attachment:extraCount:)`,
  /// so `NSTableView` row height stays stable during async loading.
  static func height(for attachment: TaskAttachmentEntity) -> CGFloat {
    guard ReviewImagePicker.isPreviewableImage(contentType: attachment.contentType, filename: attachment.filename) else {
      return fallbackHeight
    }
    if TaskAttachmentFiles.url(for: attachment).map({ FileManager.default.fileExists(atPath: $0.path) }) != true,
       TaskSyncEngine.shared.isAttachmentElsewhere(attachment)
    {
      return fallbackHeight
    }
    return maxPreviewHeight
  }

  func reset() {
    loadTask?.cancel()
    loadTask = nil
    currentAttachment = nil
    loadedURL = nil
    imageView.image = nil
    imageView.isHidden = true
    spinner.stopAnimation(nil)
    fallbackRow.isHidden = true
    moreButton.isHidden = true
  }

  func configure(attachment: TaskAttachmentEntity, extraCount: Int) {
    loadTask?.cancel()
    loadTask = nil
    currentAttachment = attachment
    loadedURL = nil

    let label = RegistryReviewRow.imagePreviewAccessibilityLabel(name: attachment.filename)
    setAccessibilityElement(true)
    setAccessibilityRole(.button)
    setAccessibilityLabel(label)
    toolTip = attachment.filename

    if extraCount > 0 {
      moreButton.attributedTitle = NSAttributedString(
        string: "  +\(extraCount)  ",
        attributes: [
          .font: NSFont.systemFont(ofSize: 11, weight: .semibold),
          .foregroundColor: NSColor.white,
        ])
      moreButton.isHidden = false
    } else {
      moreButton.isHidden = true
    }

    let expectedHeight = Self.height(for: attachment)
    heightConstraint.constant = expectedHeight

    if expectedHeight == Self.fallbackHeight {
      showFallback(filename: attachment.filename)
      return
    }

    let scale = max(window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2, 1)
    let targetPixel = Int((max(640, Self.maxPreviewHeight) * scale).rounded())
    let id = attachment.id
    let contentType = attachment.contentType
    let filename = attachment.filename

    // Instant memory-cache hit when local file is present.
    if let localURL = TaskAttachmentFiles.url(for: attachment),
       FileManager.default.fileExists(atPath: localURL.path),
       let cached = ReviewImageMemoryCache.shared.image(for: id, maxPixel: targetPixel)
    {
      showImage(cached, url: localURL)
      return
    }

    // Loading state: preserve fixed height while decoding/downloading off main thread.
    imageView.image = nil
    imageView.isHidden = true
    fallbackRow.isHidden = true
    spinner.startAnimation(nil)

    loadTask = Task { [weak self] in
      guard let self else { return }
      do {
        guard let url = try await SeptenaServices.shared.taskAttachmentStore.localFile(for: attachment) else {
          guard !Task.isCancelled, self.currentAttachment?.id == id else { return }
          self.showFallback(filename: filename)
          return
        }
        guard !Task.isCancelled, self.currentAttachment?.id == id else { return }
        if let cached = ReviewImageMemoryCache.shared.image(for: id, maxPixel: targetPixel) {
          self.showImage(cached, url: url)
          return
        }
        let decoded = await Task.detached(priority: .userInitiated) {
          ReviewImagePicker.decodePreview(url: url, contentType: contentType,
                                          filename: filename, maxPixel: CGFloat(targetPixel))
        }.value
        guard !Task.isCancelled, self.currentAttachment?.id == id else { return }
        if let decoded {
          ReviewImageMemoryCache.shared.store(decoded, for: id, maxPixel: targetPixel)
          self.showImage(decoded, url: url)
        } else {
          self.showFallback(filename: filename)
        }
      } catch {
        guard !Task.isCancelled, self.currentAttachment?.id == id else { return }
        self.showFallback(filename: filename)
      }
    }
  }

  private func showImage(_ cgImage: CGImage, url: URL) {
    spinner.stopAnimation(nil)
    fallbackRow.isHidden = true
    loadedURL = url
    imageView.image = NSImage(cgImage: cgImage, size: NSSize(width: cgImage.width, height: cgImage.height))
    imageView.isHidden = false
  }

  private func showFallback(filename: String) {
    spinner.stopAnimation(nil)
    imageView.image = nil
    imageView.isHidden = true
    fallbackLabel.stringValue = filename
    fallbackRow.isHidden = false
  }

  @objc private func moreTapped() {
    onOpenTask?()
  }

  @objc private func previewClicked() {
    if let url = loadedURL {
      NSWorkspace.shared.open(url)
      return
    }
    if let attachment = currentAttachment {
      Task { [weak self] in
        if let url = try? await SeptenaServices.shared.taskAttachmentStore.localFile(for: attachment) {
          NSWorkspace.shared.open(url)
        } else {
          self?.onOpenTask?()
        }
      }
    }
  }
}
#endif
