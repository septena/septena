import ImageIO
import SeptenaSharedCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// A file or image copied to the extension's temp directory while the user
/// reviews the draft, staged into the App Group container on Save.
private struct PendingShareAttachment: Identifiable, Hashable, Sendable {
  let id: String
  let filename: String
  let contentType: String
  let byteCount: Int64
  let isImage: Bool
  let tempURL: URL
}

private struct ShareExtensionDraft: Sendable {
  var capture: SharedTaskCapture
  var pendingAttachments: [PendingShareAttachment]
  var placeSnapshot: SharedTaskPlaceSnapshot?
  var hadBlockedAttachments: Bool
  var attachmentWarning: String?
}

final class ShareViewController: UIViewController {
  private var activeTempURLs: [URL] = []

  override func viewDidLoad() {
    super.viewDidLoad()
    Task { @MainActor in
      let draft = await Self.extractDraft(from: extensionContext?.inputItems ?? [])
      activeTempURLs = draft.pendingAttachments.map(\.tempURL)
      mount(draft)
    }
  }

  private func mount(_ draft: ShareExtensionDraft) {
    let root = ShareCaptureView(
      initialDraft: draft,
      onCancel: { [weak self] in
        self?.cleanupTempFiles()
        self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
      },
      onSave: { [weak self] capture, attachments in
        guard let self else { return }
        do {
          var finalCapture = capture
          finalCapture.title = EntityTextLimit.title(
            capture.title.trimmingCharacters(in: .whitespacesAndNewlines)
          )
          finalCapture.notes = EntityTextLimit.notes(
            capture.notes.trimmingCharacters(in: .whitespacesAndNewlines)
          )
          var staged: [SharedTaskStagedAttachment] = []
          for item in attachments {
            let entry = try SharedTaskCaptureQueue.stageAttachment(
              from: item.tempURL,
              id: item.id,
              captureID: finalCapture.id,
              filename: item.filename,
              contentType: item.contentType,
              for: .septask
            )
            staged.append(entry)
          }
          finalCapture.attachments = staged
          try SharedTaskCaptureQueue.enqueue(finalCapture, for: .septask)
          self.cleanupTempFiles()
          self.extensionContext?.completeRequest(returningItems: nil)
        } catch {
          SharedTaskCaptureQueue.cleanupAttachments(for: .septask, captureID: capture.id)
          self.cleanupTempFiles()
          self.extensionContext?.cancelRequest(withError: error)
        }
      }
    )
    let host = UIHostingController(rootView: root)
    addChild(host)
    host.view.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(host.view)
    NSLayoutConstraint.activate([
      host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      host.view.topAnchor.constraint(equalTo: view.topAnchor),
      host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    host.didMove(toParent: self)
  }

  private func cleanupTempFiles() {
    for url in activeTempURLs {
      try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
    }
    activeTempURLs = []
  }

  // MARK: - NSExtensionItem parsing (order: URL, file URL / image, plain text)

  private static func extractDraft(from inputItems: [Any]) async -> ShareExtensionDraft {
    let placeSnapshot = SharedTaskCaptureQueue.placeSnapshot(for: .septask)
    let blocksNewFiles = placeSnapshot?.blocksNewFiles ?? false
    let extensionItems = inputItems.compactMap { $0 as? NSExtensionItem }
    let providers = extensionItems.compactMap(\.attachments).flatMap { $0 }

    var pageTitle = extensionItems
      .compactMap { $0.attributedTitle?.string.trimmingCharacters(in: .whitespacesAndNewlines) }
      .first { !$0.isEmpty }
    let attributedText = extensionItems
      .compactMap { $0.attributedContentText?.string.trimmingCharacters(in: .whitespacesAndNewlines) }
      .first { !$0.isEmpty }

    var consumedIndices = Set<Int>()
    var sharedURL: URL?
    var pendingAttachments: [PendingShareAttachment] = []
    var rawAttachments: [ShareCaptureRawAttachment] = []
    var hadBlockedAttachments = false
    var oversizeCount = 0
    var plainText: String?

    // 1. Web URL (explicitly excluding file URLs, which also conform to public.url).
    for (index, provider) in providers.enumerated() {
      guard !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier),
            provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) else { continue }
      if let url = await loadWebURL(from: provider) {
        sharedURL = url
        consumedIndices.insert(index)
        if pageTitle == nil,
           let suggested = provider.suggestedName?.trimmingCharacters(in: .whitespacesAndNewlines),
           !suggested.isEmpty, suggested != url.absoluteString {
          pageTitle = suggested
        }
        break
      }
    }

    // 2. File URL / image.
    for (index, provider) in providers.enumerated() where !consumedIndices.contains(index) {
      guard let fileMatch = matchFileOrImageProvider(provider) else { continue }
      consumedIndices.insert(index)
      if blocksNewFiles {
        hadBlockedAttachments = true
        let fallbackName = suggestedFilename(for: provider, typeID: fileMatch.typeID, isImage: fileMatch.isImage)
        rawAttachments.append(ShareCaptureRawAttachment(
          filename: fallbackName,
          contentType: fileMatch.typeID,
          byteCount: 0,
          isImage: fileMatch.isImage
        ))
        continue
      }
      switch await extractAttachment(from: provider, typeID: fileMatch.typeID, isImage: fileMatch.isImage) {
      case .staged(let pending):
        pendingAttachments.append(pending)
        rawAttachments.append(ShareCaptureRawAttachment(
          filename: pending.filename,
          contentType: pending.contentType,
          byteCount: pending.byteCount,
          isImage: pending.isImage
        ))
      case .oversize:
        oversizeCount += 1
      case .skipped:
        break
      }
    }

    // 3. Plain text.
    for (index, provider) in providers.enumerated() where !consumedIndices.contains(index) {
      guard provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) else { continue }
      if let text = await loadPlainText(from: provider), !text.isEmpty {
        plainText = text
        consumedIndices.insert(index)
        break
      }
    }
    if plainText == nil {
      plainText = attributedText
    }

    let parsed = ShareCaptureParser.parse(ShareCaptureInput(
      sharedURL: sharedURL,
      pageTitle: pageTitle,
      sourceApp: nil,
      attachments: rawAttachments,
      plainText: plainText
    ))

    let capture = SharedTaskCapture(
      title: parsed.title,
      notes: parsed.notes,
      sourceURL: parsed.sourceURL,
      reference: parsed.reference
    )
    let warning: String? = (oversizeCount > 0 || parsed.rejectedOversizeCount > 0)
      ? RegistryL10n.t("Attachments must be 25 MB or smaller.")
      : nil
    return ShareExtensionDraft(
      capture: capture,
      pendingAttachments: pendingAttachments,
      placeSnapshot: placeSnapshot,
      hadBlockedAttachments: hadBlockedAttachments,
      attachmentWarning: warning
    )
  }

  private enum ExtractedAttachment {
    case staged(PendingShareAttachment)
    case oversize
    case skipped
  }

  private static func matchFileOrImageProvider(
    _ provider: NSItemProvider
  ) -> (typeID: String, isImage: Bool)? {
    if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
      let specific = provider.registeredTypeIdentifiers.first { id in
        UTType(id)?.conforms(to: .image) == true
      } ?? UTType.image.identifier
      return (specific, true)
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
      return (UTType.fileURL.identifier, false)
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier) {
      return (UTType.pdf.identifier, false)
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.data.identifier),
       !provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
       !provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
      let specific = provider.registeredTypeIdentifiers.first { id in
        let t = UTType(id)
        return t?.conforms(to: .data) == true && t?.conforms(to: .plainText) != true
      } ?? UTType.data.identifier
      return (specific, UTType(specific)?.conforms(to: .image) == true)
    }
    return nil
  }

  private static func loadWebURL(from provider: NSItemProvider) async -> URL? {
    guard let item = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) else {
      return nil
    }
    if let url = item as? URL {
      return ShareCaptureParser.sanitizeShareableURL(url)
    }
    if let data = item as? Data,
       let text = String(data: data, encoding: .utf8),
       let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)) {
      return ShareCaptureParser.sanitizeShareableURL(url)
    }
    return nil
  }

  private static func loadPlainText(from provider: NSItemProvider) async -> String? {
    guard let item = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) else {
      return nil
    }
    if let text = item as? String {
      return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    if let attr = item as? NSAttributedString {
      return attr.string.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    if let data = item as? Data, let text = String(data: data, encoding: .utf8) {
      return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    return nil
  }

  private static func extractAttachment(
    from provider: NSItemProvider,
    typeID: String,
    isImage: Bool
  ) async -> ExtractedAttachment {
    if typeID == UTType.fileURL.identifier {
      if let item = try? await provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier) {
        let loadedURL: URL?
        if let url = item as? URL {
          loadedURL = url
        } else if let data = item as? Data {
          loadedURL = URL(dataRepresentation: data, relativeTo: nil)
        } else {
          loadedURL = nil
        }
        if let fileURL = loadedURL, fileURL.isFileURL {
          return copyFileToTemp(
            sourceURL: fileURL,
            fallbackName: suggestedFilename(for: provider, typeID: typeID, isImage: isImage),
            fallbackTypeID: typeID
          )
        }
      }
    }

    // Stream file representation directly to temp storage so large images/PDFs
    // do not exceed the Share Extension's memory cap.
    if let result = await copyFileRepresentation(provider: provider, typeID: typeID, isImage: isImage) {
      return result
    }

    // Fallback for in-memory UIImage or Data (e.g. screenshots / copied images).
    if isImage, let item = try? await provider.loadItem(forTypeIdentifier: UTType.image.identifier) {
      if let fileURL = item as? URL, fileURL.isFileURL {
        return copyFileToTemp(
          sourceURL: fileURL,
          fallbackName: suggestedFilename(for: provider, typeID: typeID, isImage: true),
          fallbackTypeID: typeID
        )
      }
      if let image = item as? UIImage {
        let prefersPNG = UTType(typeID)?.conforms(to: .png) == true
        let encoded: (Data, String, String)?
        if prefersPNG, let png = image.pngData() {
          encoded = (png, UTType.png.identifier, "png")
        } else if let jpeg = image.jpegData(compressionQuality: 0.85) {
          encoded = (jpeg, UTType.jpeg.identifier, "jpg")
        } else if let png = image.pngData() {
          encoded = (png, UTType.png.identifier, "png")
        } else {
          encoded = nil
        }
        if let (data, resolvedType, ext) = encoded {
          let name = ensureExtension(
            suggestedFilename(for: provider, typeID: resolvedType, isImage: true),
            ext: ext
          )
          return writeDataToTemp(data: data, filename: name, contentType: resolvedType, isImage: true)
        }
      }
      if let data = item as? Data {
        let name = suggestedFilename(for: provider, typeID: typeID, isImage: true)
        return writeDataToTemp(data: data, filename: name, contentType: typeID, isImage: true)
      }
    }

    return .skipped
  }

  private static func copyFileRepresentation(
    provider: NSItemProvider,
    typeID: String,
    isImage: Bool
  ) async -> ExtractedAttachment? {
    let fallbackName = suggestedFilename(for: provider, typeID: typeID, isImage: isImage)
    return await withCheckedContinuation { continuation in
      provider.loadFileRepresentation(forTypeIdentifier: typeID) { url, _ in
        guard let url else {
          continuation.resume(returning: nil)
          return
        }
        let result = copyFileToTemp(
          sourceURL: url,
          fallbackName: fallbackName,
          fallbackTypeID: typeID,
          forceImage: isImage
        )
        continuation.resume(returning: result)
      }
    }
  }

  nonisolated private static func copyFileToTemp(
    sourceURL: URL,
    fallbackName: String,
    fallbackTypeID: String,
    forceImage: Bool = false
  ) -> ExtractedAttachment {
    let accessed = sourceURL.startAccessingSecurityScopedResource()
    defer { if accessed { sourceURL.stopAccessingSecurityScopedResource() } }

    let values = try? sourceURL.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey, .nameKey, .isDirectoryKey])
    if values?.isDirectory == true { return .skipped }
    if let size = values?.fileSize, Int64(size) > RegistryEntityLimits.maxAttachmentBytes {
      return .oversize
    }

    let id = UUID().uuidString.lowercased()
    let rawName = values?.name ?? sourceURL.lastPathComponent
    let safeName = SharedTaskCaptureQueue.sanitizedFilename(rawName, fallback: fallbackName)
    let resolvedType = values?.contentType?.identifier
      ?? UTType(filenameExtension: URL(fileURLWithPath: safeName).pathExtension)?.identifier
      ?? fallbackTypeID
    let isImage = forceImage || (UTType(resolvedType)?.conforms(to: .image) == true)

    let folder = FileManager.default.temporaryDirectory
      .appendingPathComponent("SeptenaShareTemp", isDirectory: true)
      .appendingPathComponent(id, isDirectory: true)
    let target = folder.appendingPathComponent(safeName)
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      if FileManager.default.fileExists(atPath: target.path) {
        try FileManager.default.removeItem(at: target)
      }
      try FileManager.default.copyItem(at: sourceURL, to: target)
      let attrs = try FileManager.default.attributesOfItem(atPath: target.path)
      let bytes = (attrs[.size] as? NSNumber)?.int64Value ?? 0
      guard bytes <= RegistryEntityLimits.maxAttachmentBytes else {
        try? FileManager.default.removeItem(at: folder)
        return .oversize
      }
      return .staged(PendingShareAttachment(
        id: id,
        filename: safeName,
        contentType: resolvedType,
        byteCount: bytes,
        isImage: isImage,
        tempURL: target
      ))
    } catch {
      try? FileManager.default.removeItem(at: folder)
      return .skipped
    }
  }

  private static func writeDataToTemp(
    data: Data,
    filename: String,
    contentType: String,
    isImage: Bool
  ) -> ExtractedAttachment {
    let bytes = Int64(data.count)
    guard bytes <= RegistryEntityLimits.maxAttachmentBytes else { return .oversize }
    let id = UUID().uuidString.lowercased()
    let safeName = SharedTaskCaptureQueue.sanitizedFilename(filename, fallback: "attachment")
    let folder = FileManager.default.temporaryDirectory
      .appendingPathComponent("SeptenaShareTemp", isDirectory: true)
      .appendingPathComponent(id, isDirectory: true)
    let target = folder.appendingPathComponent(safeName)
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try data.write(to: target, options: .atomic)
      return .staged(PendingShareAttachment(
        id: id,
        filename: safeName,
        contentType: contentType,
        byteCount: bytes,
        isImage: isImage,
        tempURL: target
      ))
    } catch {
      try? FileManager.default.removeItem(at: folder)
      return .skipped
    }
  }

  private static func suggestedFilename(
    for provider: NSItemProvider,
    typeID: String,
    isImage: Bool
  ) -> String {
    let ext = UTType(typeID)?.preferredFilenameExtension ?? (isImage ? "jpg" : "")
    if let suggested = provider.suggestedName?.trimmingCharacters(in: .whitespacesAndNewlines),
       !suggested.isEmpty {
      return ensureExtension(suggested, ext: ext)
    }
    let df = DateFormatter()
    df.locale = Locale(identifier: "en_US_POSIX")
    df.dateFormat = "yyyy-MM-dd-HHmmss"
    let stamp = df.string(from: Date())
    let base = isImage ? "Image-\(stamp)" : "File-\(stamp)"
    return ensureExtension(base, ext: ext)
  }

  private static func ensureExtension(_ name: String, ext: String) -> String {
    guard !ext.isEmpty else { return name }
    let existing = URL(fileURLWithPath: name).pathExtension
    return existing.isEmpty ? "\(name).\(ext)" : name
  }
}

/// The open tasks that point at what is shared: its URL, else the links of its
/// text. The key grammar is the shared core's.
private struct ExistingTasks {
  let heading: String
  let titles: [String]

  /// More would push the form off the sheet.
  private static let maxTitles = 3

  init?(_ capture: SharedTaskCapture) {
    let text = [capture.title, capture.notes].joined(separator: "\n")
    let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
    let found = detector?.matches(in: text, range: NSRange(text.startIndex..., in: text))
      .compactMap { $0.url?.absoluteString } ?? []
    let sharedLink = capture.reference?.url ?? capture.sourceURL?.absoluteString
    let links = sharedLink.map { [$0] } ?? found
    let keys = Set(links.compactMap { try? parseRef(input: $0).key })
    guard !keys.isEmpty, let index = SharedTaskCaptureQueue.linkIndex(for: .septask) else { return nil }
    let titles = index.entries.filter { !keys.isDisjoint(with: $0.keys) }.map(\.title)
    guard !titles.isEmpty else { return nil }
    heading = index.heading
    self.titles = Array(titles.prefix(Self.maxTitles))
  }
}

private struct ShareCaptureView: View {
  @State private var capture: SharedTaskCapture
  @State private var attachments: [PendingShareAttachment]
  private let placeSnapshot: SharedTaskPlaceSnapshot?
  private let hadBlockedAttachments: Bool
  private let attachmentWarning: String?
  private let existing: ExistingTasks?
  let onCancel: () -> Void
  let onSave: (SharedTaskCapture, [PendingShareAttachment]) -> Void

  init(
    initialDraft: ShareExtensionDraft,
    onCancel: @escaping () -> Void,
    onSave: @escaping (SharedTaskCapture, [PendingShareAttachment]) -> Void
  ) {
    _capture = State(initialValue: initialDraft.capture)
    _attachments = State(initialValue: initialDraft.pendingAttachments)
    placeSnapshot = initialDraft.placeSnapshot
    hadBlockedAttachments = initialDraft.hadBlockedAttachments
    attachmentWarning = initialDraft.attachmentWarning
    existing = ExistingTasks(initialDraft.capture)
    self.onCancel = onCancel
    self.onSave = onSave
  }

  private var inboxTitle: String {
    RegistryDestinations.byId[.inbox]?.title ?? ""
  }

  private var selectedPlaceLabel: String {
    if let title = placeSnapshot?.placeTitle(areaID: capture.areaID, projectID: capture.projectID) {
      if capture.projectID == nil, let emoji = placeSnapshot?.areaEmoji(areaID: capture.areaID) {
        return "\(emoji) \(title)"
      }
      return title
    }
    return inboxTitle
  }

  private var selectedWhenLabel: String {
    if capture.today {
      return RegistryDestinations.byId[.today]?.title ?? ""
    }
    if let iso = capture.scheduled {
      if iso == ShareCaptureParser.tomorrowDay() {
        return RegistrySurfaces.tomorrowLabel
      }
      if let date = ShareCaptureParser.parseDay(iso) {
        return date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
      }
      return iso
    }
    return RegistryWaiting.noCheckBackTitle
  }

  private var attachmentUpsell: RegistryPlanNote? {
    guard hadBlockedAttachments else { return nil }
    return RegistryPlans.upsell("file_sync") ?? RegistryPlans.upsell("file_elsewhere")
  }

  var body: some View {
    NavigationStack {
      Form {
        if let existing {
          // A share extension cannot open the app, so these rows only tell.
          Section(existing.heading) {
            ForEach(Array(existing.titles.enumerated()), id: \.offset) { _, title in
              Label(title, systemImage: RegistryIcons.sfSymbol(for: "selection.mark"))
                .lineLimit(2)
            }
          }
        }

        Section {
          TextField(RegistryL10n.t("Task"), text: $capture.title, axis: .vertical)
            .lineLimit(1...3)
          TextField(RegistrySurfaces.taskAttribute(.notes).label, text: $capture.notes, axis: .vertical)
            .lineLimit(2...6)
        }

        if let ref = capture.reference {
          Section(RegistrySurfaces.taskPageBlock(.references).label ?? "") {
            ShareReferenceRow(reference: ref) {
              capture.reference = nil
              capture.sourceURL = nil
            }
          }
        }

        if !attachments.isEmpty || attachmentUpsell != nil || attachmentWarning != nil {
          Section(RegistrySurfaces.taskPageBlock(.attachments).label ?? "") {
            if let upsell = attachmentUpsell {
              HStack(alignment: .top, spacing: 10) {
                Image(systemName: RegistryIcons.sfSymbol(for: "action.attachment"))
                  .foregroundStyle(.secondary)
                  .padding(.top, 2)
                VStack(alignment: .leading, spacing: 2) {
                  Text(upsell.title)
                    .font(.subheadline.weight(.medium))
                  Text(upsell.detail)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
              }
              .padding(.vertical, 2)
            }

            ForEach(attachments) { item in
              ShareAttachmentRow(item: item) {
                attachments.removeAll { $0.id == item.id }
              }
            }

            if let attachmentWarning {
              Text(attachmentWarning)
                .font(.caption)
                .foregroundStyle(OverdueRed.color)
            }
          }
        }

        Section {
          NavigationLink {
            SharePlacePickerView(
              snapshot: placeSnapshot,
              selectedAreaID: $capture.areaID,
              selectedProjectID: $capture.projectID
            )
          } label: {
            LabeledContent {
              Text(selectedPlaceLabel)
                .foregroundStyle(.secondary)
            } label: {
              Label(
                RegistrySurfaces.taskAttribute(.list).label,
                systemImage: RegistryIcons.sfSymbol(for: "action.move")
              )
            }
          }

          NavigationLink {
            ShareWhenPickerView(capture: $capture)
          } label: {
            LabeledContent {
              Text(selectedWhenLabel)
                .foregroundStyle(.secondary)
            } label: {
              Label(
                RegistrySurfaces.taskAttribute(.when).label,
                systemImage: RegistryIcons.sfSymbol(for: "action.when")
              )
            }
          }
        }
      }
      .navigationTitle(RegistryActions.titles[.appNewTask] ?? "")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(RegistryL10n.t("Cancel"), action: onCancel)
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(RegistryActions.titles[.appShareCaptureAdd] ?? "") {
            onSave(capture, attachments)
          }
          .disabled(capture.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
    }
  }
}

private struct ShareReferenceRow: View {
  let reference: SharedTaskReference
  let onRemove: () -> Void

  private var symbol: String {
    if let parsed = try? parseRef(input: reference.url) {
      return RegistryTaskReferences.kind(parsed.kind).sfSymbol
    }
    return RegistryTaskReferences.kind("url").sfSymbol
  }

  private var displayTitle: String {
    if let title = reference.title, !title.isEmpty { return title }
    if let url = URL(string: reference.url) {
      return ShareCaptureParser.displayHost(for: url)
    }
    return reference.url
  }

  private var displaySubtitle: String? {
    if let sourceApp = reference.sourceApp, !sourceApp.isEmpty { return sourceApp }
    if let url = URL(string: reference.url) {
      let host = ShareCaptureParser.displayHost(for: url)
      return host == displayTitle ? reference.url : host
    }
    return nil
  }

  var body: some View {
    HStack(spacing: 10) {
      Image(systemName: symbol)
        .foregroundStyle(.secondary)
        .frame(width: 22)
      VStack(alignment: .leading, spacing: 2) {
        Text(displayTitle)
          .lineLimit(1)
        if let displaySubtitle {
          Text(displaySubtitle)
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
      }
      Spacer(minLength: 8)
      Button(action: onRemove) {
        Image(systemName: RegistryIcons.sfSymbol(for: "action.cancel"))
          .foregroundStyle(.secondary)
      }
      .buttonStyle(.borderless)
      .accessibilityLabel(RegistryL10n.t("Remove"))
    }
  }
}

private struct ShareAttachmentRow: View {
  let item: PendingShareAttachment
  let onRemove: () -> Void

  private var sizeText: String {
    ByteCountFormatter.string(fromByteCount: item.byteCount, countStyle: .file)
  }

  var body: some View {
    HStack(spacing: 10) {
      if item.isImage, let thumbnail = Self.downsampledThumbnail(url: item.tempURL, maxPixels: 96) {
        Image(uiImage: thumbnail)
          .resizable()
          .scaledToFill()
          .frame(width: 36, height: 36)
          .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
      } else {
        Image(systemName: RegistryIcons.sfSymbol(for: "reference.file"))
          .foregroundStyle(.secondary)
          .frame(width: 28)
      }
      VStack(alignment: .leading, spacing: 2) {
        Text(item.filename)
          .lineLimit(1)
        Text(sizeText)
          .font(.caption)
          .foregroundStyle(.secondary)
      }
      Spacer(minLength: 8)
      Button(action: onRemove) {
        Image(systemName: RegistryIcons.sfSymbol(for: "action.cancel"))
          .foregroundStyle(.secondary)
      }
      .buttonStyle(.borderless)
      .accessibilityLabel(RegistryL10n.t("Remove"))
    }
  }

  private static func downsampledThumbnail(url: URL, maxPixels: CGFloat) -> UIImage? {
    let options: [CFString: Any] = [kCGImageSourceShouldCache: false]
    guard let source = CGImageSourceCreateWithURL(url as CFURL, options as CFDictionary) else {
      return nil
    }
    let thumbOptions: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: maxPixels,
    ]
    guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOptions as CFDictionary) else {
      return nil
    }
    return UIImage(cgImage: cgImage)
  }
}

private struct SharePlacePickerView: View {
  let snapshot: SharedTaskPlaceSnapshot?
  @Binding var selectedAreaID: String?
  @Binding var selectedProjectID: String?
  @Environment(\.dismiss) private var dismiss

  private var inboxTitle: String {
    RegistryDestinations.byId[.inbox]?.title ?? ""
  }

  var body: some View {
    List {
      // Inbox first (default destination).
      Button {
        selectedAreaID = nil
        selectedProjectID = nil
        dismiss()
      } label: {
        placeRow(
          title: inboxTitle,
          symbol: RegistryIcons.sfSymbol(for: "list.inbox"),
          emoji: nil,
          selected: selectedAreaID == nil && selectedProjectID == nil
        )
      }

      if let snapshot {
        let topProjects = snapshot.topLevelProjects
        if !topProjects.isEmpty {
          Section {
            ForEach(topProjects) { project in
              Button {
                selectedAreaID = nil
                selectedProjectID = project.id
                dismiss()
              } label: {
                placeRow(
                  title: project.title,
                  symbol: RegistryIcons.sfSymbol(for: "place.project"),
                  emoji: nil,
                  selected: selectedProjectID == project.id
                )
              }
            }
          }
        }

        if !snapshot.areas.isEmpty {
          Section {
            ForEach(snapshot.areas) { area in
              Button {
                selectedAreaID = area.id
                selectedProjectID = nil
                dismiss()
              } label: {
                placeRow(
                  title: area.title,
                  symbol: RegistryIcons.sfSymbol(for: "place.area"),
                  emoji: area.emoji,
                  selected: selectedProjectID == nil && selectedAreaID == area.id
                )
              }

              ForEach(snapshot.projects(inArea: area.id)) { project in
                Button {
                  selectedAreaID = area.id
                  selectedProjectID = project.id
                  dismiss()
                } label: {
                  placeRow(
                    title: project.title,
                    symbol: RegistryIcons.sfSymbol(for: "place.project"),
                    emoji: nil,
                    selected: selectedProjectID == project.id
                  )
                  .padding(.leading, 20)
                }
              }
            }
          }
        }
      }
    }
    .navigationTitle(RegistrySurfaces.taskAttribute(.list).label)
    .navigationBarTitleDisplayMode(.inline)
  }

  private func placeRow(title: String, symbol: String, emoji: String?, selected: Bool) -> some View {
    HStack(spacing: 10) {
      if let emoji, !emoji.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        Text(emoji)
          .frame(width: 22)
      } else {
        Image(systemName: symbol)
          .foregroundStyle(.secondary)
          .frame(width: 22)
      }
      Text(title)
        .foregroundStyle(.primary)
      Spacer()
      if selected {
        Image(systemName: RegistryIcons.sfSymbol(for: "list.logbook"))
          .foregroundStyle(.tint)
      }
    }
  }
}

private struct ShareWhenPickerView: View {
  @Binding var capture: SharedTaskCapture
  @Environment(\.dismiss) private var dismiss
  @State private var pickedDate: Date

  init(capture: Binding<SharedTaskCapture>) {
    _capture = capture
    let initial = capture.wrappedValue.scheduled.flatMap { ShareCaptureParser.parseDay($0) }
      ?? Calendar.current.startOfDay(for: Date())
    _pickedDate = State(initialValue: initial)
  }

  private var todayTitle: String {
    RegistryDestinations.byId[.today]?.title ?? ""
  }

  private var calendarRowLabel: String {
    RegistrySurfaces.dateBoardRows.first { $0.kind == .calendar }?.label ?? ""
  }

  private var clearRowLabel: String {
    RegistrySurfaces.dateBoardRows.first { $0.kind == .clear }?.label ?? ""
  }

  private var tomorrowISO: String {
    ShareCaptureParser.tomorrowDay()
  }

  var body: some View {
    List {
      Section {
        Button {
          ShareCaptureParser.applyWhenDate(Date(), to: &capture)
          dismiss()
        } label: {
          whenRow(
            title: todayTitle,
            symbol: RegistryIcons.sfSymbol(for: "list.today"),
            selected: capture.today
          )
        }

        Button {
          let tomorrow = ShareCaptureParser.parseDay(tomorrowISO) ?? Date()
          ShareCaptureParser.applyWhenDate(tomorrow, to: &capture)
          dismiss()
        } label: {
          whenRow(
            title: RegistrySurfaces.tomorrowLabel,
            symbol: RegistryIcons.sfSymbol(for: "date.tomorrow"),
            selected: !capture.today && capture.scheduled == tomorrowISO
          )
        }
      }

      Section(calendarRowLabel) {
        DatePicker(
          calendarRowLabel,
          selection: $pickedDate,
          displayedComponents: .date
        )
        .datePickerStyle(.graphical)
        .labelsHidden()
        .onChange(of: pickedDate) { _, newValue in
          ShareCaptureParser.applyWhenDate(newValue, to: &capture)
          dismiss()
        }
      }

      if capture.today || capture.scheduled != nil {
        Section {
          Button(role: .destructive) {
            ShareCaptureParser.applyWhenDate(nil, to: &capture)
            dismiss()
          } label: {
            Label(clearRowLabel, systemImage: RegistryIcons.sfSymbol(for: "date.clear"))
          }
        }
      }
    }
    .navigationTitle(RegistrySurfaces.taskAttribute(.when).label)
    .navigationBarTitleDisplayMode(.inline)
  }

  private func whenRow(title: String, symbol: String, selected: Bool) -> some View {
    HStack(spacing: 10) {
      Image(systemName: symbol)
        .foregroundStyle(.secondary)
        .frame(width: 22)
      Text(title)
        .foregroundStyle(.primary)
      Spacer()
      if selected {
        Image(systemName: RegistryIcons.sfSymbol(for: "list.logbook"))
          .foregroundStyle(.tint)
      }
    }
  }
}
