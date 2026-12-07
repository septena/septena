// The beta tester's floating feedback button (docs/SUPPORT_SPEC.md §11.2).
// One drawing for every shell: the SwiftUI root lays it over the lists, the
// Mac AppKit shell hosts it in an `NSHostingView` over the task list. Only an
// account with a tester's grant sees it, and only while Settings ▸ Beta ▸
// Show the feedback button is on. A long press (right click on Mac) offers
// Hide.

import SwiftUI

/// The toast that says how to bring a hidden button back. One store, so the
/// SwiftUI root and the AppKit shell both show it.
@MainActor
enum BetaFeedbackToast {
  static let store = SeptenaToastStore()
}

struct BetaFeedbackButton: View {
  /// Opens the form in beta mode (the shell draws the window first).
  let open: () -> Void

  @AppStorage(RegistrySettings.StorageKey.betaFeedbackButton)
  private var enabled = RegistrySettings.Defaults.betaFeedbackButton

  /// True when the button draws: a tester, with the setting on.
  @MainActor static func isShown(enabled: Bool) -> Bool {
    BetaCenter.shared.isMember && enabled
  }

  var body: some View {
    // A ZStack always has a child, so the view keeps its place (and its
    // lifecycle) when the button is off.
    ZStack {
      if Self.isShown(enabled: enabled) {
        Button {
          Haptics.press()
          open()
        } label: {
          Image(systemName: RegistryIcons.sfSymbol(for: "settings.feedback"))
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(AppearancePreferences.betaButtonInkSwiftUIColor)
            .frame(width: 40, height: 40)
            // A filled Jabuticaba disc, as on web and Android: the grey disc
            // was too easy to miss (testing session, 2026-12-04).
            .background(AppearancePreferences.betaButtonSwiftUIColor, in: Circle())
            .shadow(color: .black.opacity(0.2), radius: 5, y: 2)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .help(RegistrySupport.betaButtonLabel)
        .accessibilityLabel(RegistrySupport.betaButtonLabel)
        .contextMenu {
          Button(RegistrySupport.betaButtonHide) { hide() }
        }
        .transition(.opacity)
      } else {
        Color.clear.frame(width: 0, height: 0)
      }
    }
  }

  private func hide() {
    enabled = false
    BetaFeedbackToast.store.show(RegistrySupport.betaButtonHidden)
  }
}
