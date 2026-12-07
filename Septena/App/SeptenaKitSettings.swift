#if os(macOS)
import AppKit
import SwiftUI

// Settings for the AppKit shell: the existing SwiftUI SeptenaSettingsView,
// hosted in a plain NSWindow. Settings are forms — not keyboard-latency
// surfaces — so porting them to AppKit would be pure drift; hosting keeps the
// single implementation. The environment chain mirrors the SwiftUI Settings
// scene in SeptenaApp exactly (same injector), because a hosted shared view
// reading a missing @Environment crashes at launch — the documented Septena
// P1 trap.
@MainActor
enum SeptenaKitSettingsWindow {
  private static var controller: NSWindowController?

  static func show() {
    if let controller {
      controller.window?.makeKeyAndOrderFront(nil)
      return
    }

    // The shell's shared observables — NOT fresh instances. A second
    // SettingsStore here would take the user's edits into a copy the rest of
    // the app never reads. Navigation is per-window, as in the SwiftUI scene.
    let navigation = NavigationState()
    let theme = SeptenaMacRuntime.theme
    let settings = SeptenaMacRuntime.settings
    settings.reloadFromMirror(context: LocalStore.shared.container.mainContext)

    let root = SeptenaKitSettingsRoot(
      navigation: navigation,
      theme: theme,
      settings: settings
    )

    let host = NSHostingController(rootView: AnyView(root))
    // KitHostingWindow keeps the toolbar band when a page has no toolbar
    // items, so the traffic lights do not move between panes.
    let window = KitHostingWindow(hosting: host, chrome: .toolbar)
    // Keeps Settings out of the support form's window capture.
    window.identifier = NSUserInterfaceItemIdentifier("septask-settings")
    window.title = String(localized: "Settings", comment: "Settings window title")
    window.styleMask.formUnion([.titled, .closable, .miniaturizable, .resizable])
    window.setContentSize(NSSize(width: 820, height: 600))
    window.minSize = NSSize(width: 720, height: 480)
    window.center()
    let windowController = NSWindowController(window: window)
    controller = windowController
    windowController.window?.makeKeyAndOrderFront(nil)
  }
}

private struct SeptenaKitSettingsRoot: View {
  let navigation: NavigationState
  let theme: SectionTheme
  let settings: SettingsStore
  private let appearance = AppearancePreferences.shared

  var body: some View {
    SeptenaSettingsView()
      .septenaSharedEnvironment(navigation: navigation, theme: theme,
                                settings: settings,
                                dayClock: SeptenaMacRuntime.dayClock,
                                logCommit: SeptenaMacRuntime.logCommit,
                                services: SeptenaServices.shared)
      .modelContainer(LocalStore.shared.container)
      .septenaTextSize()
      .tint(appearance.accentSwiftUIColor)
      .preferredColorScheme(appearance.preferredColorScheme)
  }
}
#endif
