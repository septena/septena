import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

// Shared Review attached-image pick rule and off-main-thread thumbnail decoder
// (docs/REVIEW_SPEC.md §2.1, #1915). Pure Foundation/ImageIO so `SeptenaCoreTests`
// can test the pick rule without SwiftData or UIKit/AppKit.

/// Minimal attachment metadata needed by the Review image pick rule.
struct ReviewImageCandidate: Equatable, Sendable {
  let id: String
  let filename: String
  let contentType: String
  let createdAt: Date
  let position: Double
}

/// The picked preview image and how many other previewable image attachments
/// exist on the same task (`extraCount` drives the `+N` badge).
struct ReviewImagePick<Item>: Equatable where Item: Equatable {
  let item: Item
  let extraCount: Int
}

enum ReviewImagePicker {
  /// Extensions that MUST NEVER be drawn as a preview image (SVG / HTML).
  private static let blockedExtensions: Set<String> = [
    "svg", "svgz", "html", "htm", "xhtml", "shtml", "mhtml",
  ]

  /// Safe raster extensions used when `contentType` is empty or generic.
  private static let fallbackRasterExtensions: Set<String> = [
    "png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "bmp", "tif", "tiff", "avif",
  ]

  /// Known Apple image UTIs for types that may arrive without an `image/` MIME prefix.
  private static let knownRasterUTIs: Set<String> = [
    "public.image", "public.png", "public.jpeg", "public.jpeg-2000",
    "public.heic", "public.heif", "public.tiff", "public.bmp", "public.webp",
    "org.webmproject.webp", "com.compuserve.gif", "com.microsoft.bmp",
    "com.microsoft.ico", "com.apple.icns", "public.camera-raw-image", "public.avif",
  ]

  /// True when the attachment has a safe raster image type (never SVG or HTML).
  static func isPreviewableImage(contentType: String, filename: String) -> Bool {
    let ext = normalizedExtension(filename)
    if blockedExtensions.contains(ext) { return false }

    let normalizedType = normalizedContentType(contentType)
    if normalizedType.contains("svg") || normalizedType.contains("html") || normalizedType.contains("xhtml") {
      return false
    }

    if normalizedType.hasPrefix("image/") { return true }
    if knownRasterUTIs.contains(normalizedType) { return true }

    if !normalizedType.isEmpty, let utType = UTType(normalizedType) {
      if utType == .svg || utType == .html || utType.conforms(to: .svg) || utType.conforms(to: .html) {
        return false
      }
      if utType.conforms(to: .image) { return true }
    }

    if normalizedType.isEmpty || normalizedType == "application/octet-stream"
      || normalizedType == "public.data" || normalizedType == "public.item"
    {
      return fallbackRasterExtensions.contains(ext)
    }

    return false
  }

  /// Picks the newest previewable image attachment (excluding SVG and HTML)
  /// and returns the count of remaining previewable images (`+N`).
  static func pick(from candidates: [ReviewImageCandidate]) -> ReviewImagePick<ReviewImageCandidate>? {
    let images = candidates.filter { isPreviewableImage(contentType: $0.contentType, filename: $0.filename) }
    guard let newest = images.max(by: { a, b in
      if a.createdAt != b.createdAt { return a.createdAt < b.createdAt }
      if a.position != b.position { return a.position < b.position }
      return a.id < b.id
    }) else { return nil }
    return ReviewImagePick(item: newest, extraCount: images.count - 1)
  }

  /// Downsamples an image file to at most `maxPixel` pixels on its longest edge.
  /// Call off the main thread. Never decodes SVG or HTML files.
  nonisolated static func decodePreview(url: URL, contentType: String = "", filename: String? = nil, maxPixel: CGFloat) -> CGImage? {
    let name = filename ?? url.lastPathComponent
    guard isPreviewableImage(contentType: contentType, filename: name) else { return nil }
    guard maxPixel > 0, let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    if let sourceType = CGImageSourceGetType(source) as String? {
      let lower = sourceType.lowercased()
      if lower.contains("svg") || lower.contains("html") { return nil }
    }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: maxPixel,
      kCGImageSourceShouldCacheImmediately: true,
    ]
    return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
  }

  private static func normalizedContentType(_ raw: String) -> String {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if let semi = trimmed.firstIndex(of: ";") {
      return trimmed[..<semi].trimmingCharacters(in: .whitespacesAndNewlines)
    }
    return trimmed
  }

  private static func normalizedExtension(_ filename: String) -> String {
    let trimmed = filename.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let dot = trimmed.lastIndex(of: "."), dot != trimmed.startIndex else { return "" }
    return trimmed[trimmed.index(after: dot)...].lowercased()
  }
}

/// Thread-safe in-memory cache of decoded Review preview thumbnails keyed by
/// attachment id and target pixel bucket so scrolling never re-decodes.
final class ReviewImageMemoryCache: @unchecked Sendable {
  static let shared = ReviewImageMemoryCache()

  private final class Box {
    let image: CGImage
    init(_ image: CGImage) { self.image = image }
  }

  private let cache: NSCache<NSString, Box> = {
    let c = NSCache<NSString, Box>()
    c.countLimit = 64
    return c
  }()

  func image(for attachmentID: String, maxPixel: Int) -> CGImage? {
    cache.object(forKey: Self.key(attachmentID, maxPixel: maxPixel))?.image
  }

  func store(_ image: CGImage, for attachmentID: String, maxPixel: Int) {
    cache.setObject(Box(image), forKey: Self.key(attachmentID, maxPixel: maxPixel))
  }

  private static func key(_ attachmentID: String, maxPixel: Int) -> NSString {
    "\(attachmentID)@\(maxPixel)" as NSString
  }
}
