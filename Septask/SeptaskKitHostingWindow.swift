#if os(macOS)
import AppKit
import SwiftUI

/// The one window type the AppKit shell puts around SwiftUI content.
///
/// An `NSHostingController` that is a window's content view controller bridges
/// the SwiftUI toolbar into that window. SwiftUI REPLACES `window.toolbar` with
/// its own toolbar while the shown view has toolbar items, and sets it to `nil`
/// when the view has none. A window with a toolbar has the tall unified title
/// bar; a window without one has the short title bar. So the title bar height,
/// and with it the traffic lights, followed the toolbar items of whichever page
/// was on screen: Settings ▸ Agents (its + button) was tall, General was short.
///
/// This window does not accept a `nil` toolbar. When SwiftUI clears it, an
/// item-less placeholder toolbar takes its place. The placeholder uses the same
/// icon-only display mode as SwiftUI's own toolbar, so both give the same
/// title bar height (measured: 52 pt, close button centre 26 pt from the top,
/// with and without items).
///
/// `scripts/lint-design.sh` (rule `appkit-hosting-window`) fails the build on
/// any `NSWindow(contentViewController:)` outside this file.
@MainActor
final class KitHostingWindow: NSWindow {
  enum Chrome {
    /// A unified toolbar band from the first frame (Settings). The title bar
    /// height never changes, whatever toolbar items the pages show.
    case toolbar
    /// A plain title bar (Contact Support, sheets). If SwiftUI adds a toolbar
    /// later, the window keeps a toolbar from then on, so it never shrinks back.
    case plain
  }

  private let placeholderToolbar: NSToolbar = {
    let toolbar = NSToolbar(identifier: "KitHostingWindowPlaceholder")
    toolbar.displayMode = .iconOnly
    toolbar.allowsUserCustomization = false
    return toolbar
  }()

  convenience init(hosting controller: NSViewController, chrome: Chrome) {
    self.init(contentViewController: controller)
    if chrome == .toolbar {
      styleMask.insert(.fullSizeContentView)
      super.toolbar = placeholderToolbar
      toolbarStyle = .unified
    }
  }

  override var toolbar: NSToolbar? {
    get { super.toolbar }
    set {
      // Only a window that had a toolbar falls back to the placeholder, so a
      // `.plain` window that never shows toolbar items keeps its plain title bar.
      if newValue == nil, super.toolbar != nil {
        super.toolbar = placeholderToolbar
      } else {
        super.toolbar = newValue
      }
    }
  }
}
#endif
