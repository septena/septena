import SwiftUI
#if os(macOS)
import AppKit
#endif

/// Opens Contact Support, or beta feedback for a tester (docs/SUPPORT_SPEC.md
/// §4, §11). One entry for every caller: the Help menu, the floating
/// feedback button. The window in front is drawn first, so the screenshot
/// shows where the sender was, not the form. Settings pushes the same
/// `SupportView` as a page instead.
@MainActor
enum SeptenaSupport {
  /// `fromError`: Get help on an error notice. The form opens with
  /// diagnostics on; the message carries the request id of the failure.
  static func open(_ mode: SupportCenter.FormMode, fromError: Bool = false) {
    let center = SupportCenter.shared
    center.diagnosticsOnOpen = fromError
    center.captureBeforeOpening()
    center.presentedMode = mode
    #if os(macOS)
    SeptenaSupportWindow.show(mode: mode)
    #else
    center.isPresentingSheet = true
    #endif
  }
}

#if os(macOS)
/// The Mac support window. An AppKit window hosting `SupportView`, so the
/// AppKit shell, the SwiftUI window and the menu bar all open the same one.
/// Its identifier keeps it out of the window capture.
@MainActor
enum SeptenaSupportWindow {
  private static var controller: NSWindowController?

  static func show(mode: SupportCenter.FormMode) {
    // A fresh form on every open: a new screenshot, the mode's words.
    let root = AnyView(SeptenaSupportWindowRoot(mode: mode).id(UUID()))
    let title = mode == .beta ? RegistrySupport.betaTitle : RegistrySupport.title
    if let window = controller?.window,
       let host = window.contentViewController as? NSHostingController<AnyView> {
      host.rootView = root
      window.title = title
      window.makeKeyAndOrderFront(nil)
      NSApp.activate()
      return
    }
    let host = NSHostingController(rootView: root)
    let window = KitHostingWindow(hosting: host, chrome: .plain)
    window.identifier = NSUserInterfaceItemIdentifier(SupportView.windowID)
    window.title = title
    window.styleMask = [.titled, .closable, .miniaturizable, .resizable]
    window.isReleasedWhenClosed = false
    window.setContentSize(NSSize(width: 520, height: 640))
    window.center()
    window.setFrameAutosaveName("SeptenaSupportWindow")
    let windowController = NSWindowController(window: window)
    controller = windowController
    windowController.window?.makeKeyAndOrderFront(nil)
    NSApp.activate()
  }
}

private struct SeptenaSupportWindowRoot: View {
  let mode: SupportCenter.FormMode
  private let appearance = AppearancePreferences.shared

  var body: some View {
    NavigationStack { SupportView(mode: mode) }
      .frame(minWidth: 460, idealWidth: 520, minHeight: 520, idealHeight: 640)
      .septenaTextSize()
      .tint(appearance.accentSwiftUIColor)
      .preferredColorScheme(appearance.preferredColorScheme)
  }
}
#endif
