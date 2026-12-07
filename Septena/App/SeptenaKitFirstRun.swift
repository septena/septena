#if os(macOS)
import AppKit
import SwiftUI

// The first run on the AppKit shell: the shared SwiftUI `SeptenaFirstRunView`
// (registry-driven, `SeptenaFirstRun.swift`) hosted as a sheet on the main
// window. Same reason as Settings for hosting rather than porting: one
// implementation, and the environment chain is the Settings window's, because
// a hosted shared view reading a missing @Environment crashes at launch.
@MainActor
enum SeptenaKitFirstRunWindow {
  private static var sheet: NSWindow?

  /// Decide once per launch (`SeptenaFirstRunGate.resolve`), then present
  /// when this account still owes a first run.
  static func presentIfNeeded() async {
    let settings = SeptenaMacRuntime.settings
    await SeptenaFirstRunGate.resolve(settings: settings)
    guard SeptenaFirstRunGate.shouldPresent(settings: settings,
                                            context: LocalStore.shared.container.mainContext) else { return }
    present()
  }

  /// Settings ▸ About ▸ Show Welcome Again opens it directly.
  static func present() {
    guard sheet == nil,
          let parent = SeptenaKitWindowController.existing?.window else { return }
    let root = SeptenaKitFirstRunRoot { dismiss() }
    let host = NSHostingController(rootView: root)
    let window = KitHostingWindow(hosting: host, chrome: .plain)
    window.title = String(localized: "Septena", comment: "First-run window title")
    window.styleMask = [.titled, .fullSizeContentView]
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .hidden
    sheet = window
    parent.beginSheet(window)
  }

  private static func dismiss() {
    guard let window = sheet else { return }
    window.sheetParent?.endSheet(window)
    sheet = nil
  }
}

private struct SeptenaKitFirstRunRoot: View {
  let onFinish: () -> Void
  private let appearance = AppearancePreferences.shared

  var body: some View {
    SeptenaFirstRunView(onFinish: onFinish)
      .septenaSharedEnvironment(navigation: NavigationState(),
                                theme: SeptenaMacRuntime.theme,
                                settings: SeptenaMacRuntime.settings,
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
