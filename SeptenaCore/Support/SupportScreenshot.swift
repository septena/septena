// The screenshot on a Contact Support message (docs/SUPPORT_SPEC.md §11.1).
// The app draws its own window into an image: no screen recording, no system
// permission. A picked image is decoded and encoded again, so its metadata
// (location, camera) never leaves the device.

import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

/// One image for a message: PNG, or JPEG when the PNG is too large.
struct SupportScreenshot: Equatable {
  /// The backend's limit (`SCREENSHOT_MAX_BYTES`).
  static let maxBytes = 5 * 1024 * 1024

  enum EncodeError: Error, Equatable {
    case tooLarge
    case unreadable
  }

  /// `image/png` or `image/jpeg`.
  let type: String
  let data: Data
  /// For the thumbnail.
  let image: CGImage
  /// The window size in points, when the image is a window capture.
  let windowSize: CGSize?

  static func == (lhs: SupportScreenshot, rhs: SupportScreenshot) -> Bool {
    lhs.type == rhs.type && lhs.data == rhs.data
  }

  var wire: SupportWire.Screenshot {
    SupportWire.Screenshot(type: type, data: data.base64EncodedString())
  }

  /// PNG first; JPEG when the PNG is over the limit; an error when the JPEG
  /// is over it too.
  static func encode(_ image: CGImage, windowSize: CGSize? = nil) throws -> SupportScreenshot {
    if let png = encoded(image, as: .png, quality: nil), png.count <= maxBytes {
      return SupportScreenshot(type: "image/png", data: png, image: image, windowSize: windowSize)
    }
    if let jpeg = encoded(image, as: .jpeg, quality: 0.8), jpeg.count <= maxBytes {
      return SupportScreenshot(type: "image/jpeg", data: jpeg, image: image, windowSize: windowSize)
    }
    throw EncodeError.tooLarge
  }

  /// A picked image file or photo.
  static func encode(imageData: Data) throws -> SupportScreenshot {
    guard let source = CGImageSourceCreateWithData(imageData as CFData, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, [
            kCGImageSourceShouldCacheImmediately: true,
          ] as CFDictionary)
    else { throw EncodeError.unreadable }
    return try encode(image)
  }

  private static func encoded(_ image: CGImage, as type: UTType, quality: Double?) -> Data? {
    let data = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil) else { return nil }
    var options: [CFString: Any] = [:]
    if let quality { options[kCGImageDestinationLossyCompressionQuality] = quality }
    CGImageDestinationAddImage(destination, image, options as CFDictionary)
    guard CGImageDestinationFinalize(destination) else { return nil }
    return data as Data
  }
}

/// Where the sender is, for the diagnostics (`screen`, `openTaskId`, spec
/// §11.3). The shells write it as the window in front changes. Ids only:
/// never a title.
@MainActor
enum SupportContext {
  /// The destination key, for example `filter.today` or `project.<id>`.
  static var screen: String?
  /// The id of the task that is open (page, inline editor or inspector).
  static var openTaskID: String?
}

/// Draws the app's own window.
@MainActor
enum SupportWindowCapture {
  /// The window identifiers that never count as "the screen you were on"
  /// (the support form and Settings). A prefix match, because SwiftUI adds a
  /// suffix to a scene's window identifier.
  static let excludedWindowPrefixes = ["septask-support", "septask-settings"]

  /// The main app window as an image. `belowPresented`: draw only the root
  /// view, under any sheet (the form opens from a Settings sheet on iOS).
  static func capture(belowPresented: Bool = false) -> SupportScreenshot? {
    #if canImport(UIKit)
    let all = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    // The scene in front first.
    let scenes = all.filter { $0.activationState == .foregroundActive }
      + all.filter { $0.activationState != .foregroundActive }
    let windows = scenes.flatMap(\.windows).filter { !$0.isHidden && $0.windowLevel == .normal }
    guard let window = windows.first(where: \.isKeyWindow) ?? windows.first else { return nil }
    let view: UIView = belowPresented ? (window.rootViewController?.view ?? window) : window
    let bounds = view.bounds
    guard bounds.width > 0, bounds.height > 0 else { return nil }
    let format = UIGraphicsImageRendererFormat()
    format.scale = window.traitCollection.displayScale
    let image = UIGraphicsImageRenderer(bounds: bounds, format: format).image { _ in
      _ = view.drawHierarchy(in: bounds, afterScreenUpdates: false)
    }
    guard let cgImage = image.cgImage else { return nil }
    return try? SupportScreenshot.encode(cgImage, windowSize: window.bounds.size)
    #elseif canImport(AppKit)
    _ = belowPresented
    guard let window = NSApp.orderedWindows.first(where: isAppWindow),
          let view = window.contentView
    else { return nil }
    let bounds = view.bounds
    guard bounds.width > 0, bounds.height > 0,
          let rep = view.bitmapImageRepForCachingDisplay(in: bounds) else { return nil }
    view.cacheDisplay(in: bounds, to: rep)
    guard let cgImage = rep.cgImage else { return nil }
    return try? SupportScreenshot.encode(cgImage, windowSize: window.frame.size)
    #else
    return nil
    #endif
  }

  #if canImport(AppKit) && !canImport(UIKit)
  private static func isAppWindow(_ window: NSWindow) -> Bool {
    guard window.isVisible, !(window is NSPanel), window.contentView != nil else { return false }
    let id = window.identifier?.rawValue ?? ""
    return !excludedWindowPrefixes.contains { id.hasPrefix($0) }
  }
  #endif

  /// The size of the window in front, in points, as `W×H`.
  static func frontWindowSize() -> String? {
    #if canImport(UIKit)
    let window = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows)
      .first(where: \.isKeyWindow)
    return window.map { "\(Int($0.bounds.width))x\(Int($0.bounds.height))" }
    #elseif canImport(AppKit)
    return NSApp.orderedWindows.first(where: isAppWindow)
      .map { "\(Int($0.frame.width))x\(Int($0.frame.height))" }
    #else
    return nil
    #endif
  }
}
