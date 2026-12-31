import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Attached image preview shown above Accept on a Finished work row in Review
/// and at the Accept control on the task page (docs/REVIEW_SPEC.md §2.1, #1915).
///
/// - Fits the row width with a fixed maximum height from `RegistryTokens.ReviewPreview.maxHeight`
///   without cropping (`scaledToFit`).
/// - Loads lazily when visible (`.task(id:)`), uses cached local files when available,
///   and decodes downsampled pixels off the main thread.
/// - Keeps a stable height while loading; falls back to the file name when on another
///   device or on load failure; never draws SVG or HTML; never disables Accept.
struct ReviewImagePreview: View {
  let attachment: TaskAttachmentEntity
  let extraCount: Int
  /// When tapped on `+N` (or on a fallback row in Review), opens the task page.
  var onOpenTask: (() -> Void)? = nil

  @Environment(\.displayScale) private var displayScale
  @State private var loadState: LoadState = .loading
  @State private var fullImageItem: FullImageItem?

  private enum LoadState {
    case loading
    case loaded(CGImage, URL)
    case fallback
  }

  private struct FullImageItem: Identifiable {
    let id: String
    let url: URL
    let filename: String
  }

  private var maxHeight: CGFloat {
    CGFloat(RegistryTokens.ReviewPreview.maxHeight)
  }

  private var accessibilityText: String {
    RegistryReviewRow.imagePreviewAccessibilityLabel(name: attachment.filename)
  }

  private var isPreviewable: Bool {
    ReviewImagePicker.isPreviewableImage(contentType: attachment.contentType, filename: attachment.filename)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if !isPreviewable {
        filenameFallback
      } else {
        switch loadState {
        case .loading:
          previewShell {
            ProgressView()
              .controlSize(.small)
              .accessibilityHidden(true)
          }
          .accessibilityLabel(accessibilityText)
        case .loaded(let cgImage, let url):
          previewShell {
            Button {
              openFullImage(url)
            } label: {
              Image(decorative: cgImage, scale: displayScale)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: .infinity, maxHeight: maxHeight)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(accessibilityText)
          }
        case .fallback:
          filenameFallback
        }
      }
    }
    .task(id: attachment.id) {
      await loadPreview()
    }
    #if !os(macOS)
    .sheet(item: $fullImageItem) { item in
      ReviewFullImageSheet(url: item.url, filename: item.filename)
    }
    #endif
  }

  @ViewBuilder
  private func previewShell<Content: View>(@ViewBuilder content: () -> Content) -> some View {
    ZStack(alignment: .bottomTrailing) {
      ZStack {
        RoundedRectangle(cornerRadius: 10, style: .continuous)
          .fill(Color.primary.opacity(0.04))
        content()
      }
      .frame(maxWidth: .infinity)
      .frame(height: maxHeight)
      .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
      .overlay(
        RoundedRectangle(cornerRadius: 10, style: .continuous)
          .strokeBorder(Color.primary.opacity(0.08), lineWidth: 1)
      )

      if extraCount > 0 {
        moreBadge
          .padding(8)
      }
    }
  }

  @ViewBuilder
  private var moreBadge: some View {
    if let onOpenTask {
      Button(action: onOpenTask) {
        Text("+\(extraCount)")
          .font(.septenaMetaMicro)
          .fontWeight(.semibold)
          .foregroundStyle(.white)
          .padding(.horizontal, 8)
          .padding(.vertical, 4)
          .background(Color.black.opacity(0.68), in: Capsule())
      }
      .buttonStyle(.plain)
    } else {
      Text("+\(extraCount)")
        .font(.septenaMetaMicro)
        .fontWeight(.semibold)
        .foregroundStyle(.white)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(Color.black.opacity(0.68), in: Capsule())
    }
  }

  @ViewBuilder
  private var filenameFallback: some View {
    HStack(spacing: 8) {
      Image(systemName: RegistryIcons.sfSymbol(for: "action.attachment"))
        .font(.septenaMeta)
        .foregroundStyle(Theme.inkSecondary)
        .accessibilityHidden(true)
      Text(attachment.filename)
        .font(.septenaMeta)
        .foregroundStyle(Theme.inkSecondary)
        .lineLimit(1)
        .truncationMode(.middle)
      Spacer(minLength: 0)
      if extraCount > 0 {
        if let onOpenTask {
          Button(action: onOpenTask) {
            Text("+\(extraCount)")
              .font(.septenaMetaMicro)
              .fontWeight(.semibold)
              .foregroundStyle(Theme.inkSecondary)
              .padding(.horizontal, 7)
              .padding(.vertical, 2)
              .background(Color.primary.opacity(0.07), in: Capsule())
          }
          .buttonStyle(.plain)
        } else {
          Text("+\(extraCount)")
            .font(.septenaMetaMicro)
            .fontWeight(.semibold)
            .foregroundStyle(Theme.inkSecondary)
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(Color.primary.opacity(0.07), in: Capsule())
        }
      }
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    .contentShape(Rectangle())
    .onTapGesture { onOpenTask?() }
    .accessibilityElement(children: .combine)
    .accessibilityLabel(accessibilityText)
  }

  private func openFullImage(_ url: URL) {
    #if os(macOS)
    NSWorkspace.shared.open(url)
    #else
    fullImageItem = FullImageItem(id: attachment.id, url: url, filename: attachment.filename)
    #endif
  }

  @MainActor
  private func loadPreview() async {
    guard isPreviewable else {
      loadState = .fallback
      return
    }
    let scale = max(displayScale, 1)
    let targetPixel = Int((max(480, maxHeight) * scale).rounded())
    let id = attachment.id
    let contentType = attachment.contentType
    let filename = attachment.filename

    // Fast path: cached local file + decoded thumbnail in memory.
    if let localURL = TaskAttachmentFiles.url(for: attachment),
       FileManager.default.fileExists(atPath: localURL.path)
    {
      if let cached = ReviewImageMemoryCache.shared.image(for: id, maxPixel: targetPixel) {
        loadState = .loaded(cached, localURL)
        return
      }
      loadState = .loading
      let decoded = await Task.detached(priority: .userInitiated) {
        ReviewImagePicker.decodePreview(url: localURL, contentType: contentType,
                                        filename: filename, maxPixel: CGFloat(targetPixel))
      }.value
      guard !Task.isCancelled else { return }
      if let decoded {
        ReviewImageMemoryCache.shared.store(decoded, for: id, maxPixel: targetPixel)
        loadState = .loaded(decoded, localURL)
      } else {
        loadState = .fallback
      }
      return
    }

    // File is only on another device and not uploaded: fall back to file name immediately.
    if TaskSyncEngine.shared.isAttachmentElsewhere(attachment) {
      loadState = .fallback
      return
    }

    loadState = .loading
    do {
      guard let url = try await SeptenaServices.shared.taskAttachmentStore.localFile(for: attachment) else {
        guard !Task.isCancelled else { return }
        loadState = .fallback
        return
      }
      guard !Task.isCancelled else { return }
      if let cached = ReviewImageMemoryCache.shared.image(for: id, maxPixel: targetPixel) {
        loadState = .loaded(cached, url)
        return
      }
      let decoded = await Task.detached(priority: .userInitiated) {
        ReviewImagePicker.decodePreview(url: url, contentType: contentType,
                                        filename: filename, maxPixel: CGFloat(targetPixel))
      }.value
      guard !Task.isCancelled else { return }
      if let decoded {
        ReviewImageMemoryCache.shared.store(decoded, for: id, maxPixel: targetPixel)
        loadState = .loaded(decoded, url)
      } else {
        loadState = .fallback
      }
    } catch {
      guard !Task.isCancelled else { return }
      loadState = .fallback
    }
  }
}

#if !os(macOS)
/// Full-image lightbox sheet presented when the user taps a Review image preview
/// on iPhone or iPad. Decodes off the main thread and scales to fit without cropping.
private struct ReviewFullImageSheet: View {
  let url: URL
  let filename: String

  @Environment(\.dismiss) private var dismiss
  @Environment(\.displayScale) private var displayScale
  @State private var image: CGImage?
  @State private var failed = false

  var body: some View {
    NavigationStack {
      ZStack {
        Theme.groupedBackground.ignoresSafeArea()
        if let image {
          Image(decorative: image, scale: displayScale)
            .resizable()
            .scaledToFit()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding()
        } else if failed {
          Text(filename)
            .font(.septenaMeta)
            .foregroundStyle(Theme.inkSecondary)
        } else {
          ProgressView()
        }
      }
      .navigationTitle(filename)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button(RegistryReviewRow.historyDone) { dismiss() }
        }
      }
    }
    .task(id: url) {
      let maxPixel = 2048 * max(displayScale, 1)
      let fileURL = url
      let name = filename
      let decoded = await Task.detached(priority: .userInitiated) {
        ReviewImagePicker.decodePreview(url: fileURL, filename: name, maxPixel: maxPixel)
      }.value
      if let decoded {
        image = decoded
      } else {
        failed = true
      }
    }
  }
}
#endif
