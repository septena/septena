#if os(iOS)
import SwiftUI
import WatchConnectivity

// Settings ▸ Apple Watch (docs/WATCH.md). iOS can't install a watch app by
// itself: the only sanctioned path is the Watch app's Available Apps list, so
// the Install row opens the Watch app. Once installed, the row shows the link
// state and offers Reconnect (mints and sends a fresh watch session).

struct SeptenaWatchSettingsSection: View {
  private var bridge: WatchBridge { .shared }

  var body: some View {
    if WCSession.isSupported() {
      Section {
        NavigationLink {
          SeptenaWatchSettingsPage()
        } label: {
          LabeledContent {
            Text(statusText).foregroundStyle(.secondary)
          } label: {
            Label(RegistrySettings.copy("access_devices", "deviceWatch"), systemImage: RegistryIcons.sfSymbol(for: "device.watch"))
          }
        }
      }
      .onAppear { bridge.refreshState() }
    }
  }

  private var statusText: String {
    let s = bridge.state
    if !s.paired { return RegistryTaskChrome.watchSettingsNotPaired }
    if !s.installed { return RegistryTaskChrome.watchSettingsNotInstalled }
    return bridge.lastHandoff == nil ? RegistryTaskChrome.watchNotConnected : RegistryTaskChrome.watchConnected
  }
}

struct SeptenaWatchSettingsPage: View {
  @Environment(\.openURL) private var openURL
  private var bridge: WatchBridge { .shared }

  var body: some View {
    let s = bridge.state
    Form {
      Section {
        LabeledContent(RegistryTaskChrome.watchSettingsWatchLabel, value: s.paired ? RegistryTaskChrome.watchSettingsPaired : RegistryTaskChrome.watchSettingsNotPaired)
        LabeledContent(RegistryTaskChrome.watchSettingsSeptenaOnWatch, value: s.installed ? RegistryTaskChrome.watchSettingsInstalled : RegistryTaskChrome.watchSettingsNotInstalled)
        if s.installed {
          LabeledContent(RegistryTaskChrome.watchSettingsLastConnected) {
            if let at = bridge.lastHandoff {
              Text(at.formatted(date: .abbreviated, time: .shortened))
            } else {
              Text(RegistryTaskChrome.watchSettingsNever)
            }
          }
        }
      } footer: {
        if let error = bridge.lastError {
          Text(error).foregroundStyle(OverdueRed.color)
        }
      }

      if s.paired && !s.installed {
        Section {
          Button {
            openWatchApp()
          } label: {
            Label(RegistryTaskChrome.watchSettingsInstallOnWatch, systemImage: RegistryIcons.sfSymbol(for: "notice.rolled_in"))
          }
        } footer: {
          Text(RegistryTaskChrome.watchSettingsInstallFooter)
        }
      }

      if s.installed {
        Section {
          Button {
            bridge.reconnect()
          } label: {
            Label(bridge.minting ? RegistryTaskChrome.watchSettingsConnecting : RegistryTaskChrome.watchSettingsReconnectWatch, systemImage: RegistryIcons.sfSymbol(for: "status.syncing"))
          }
          .disabled(bridge.minting || !TaskBackendClient.hasSession)
          Button {
            openWatchApp()
          } label: {
            Label(RegistryTaskChrome.watchSettingsOpenWatchApp, systemImage: RegistryIcons.sfSymbol(for: "device.watch"))
          }
        } footer: {
          Text(RegistryTaskChrome.watchSettingsReconnectFooter)
        }
      }
    }
    .navigationTitle(RegistrySettings.copy("access_devices", "deviceWatch"))
    .onAppear { bridge.refreshState() }
  }

  private func openWatchApp() {
    guard let primary = URL(string: "itms-watchs://"), let fallback = URL(string: "itms-watch://") else { return }
    openURL(primary) { accepted in
      if !accepted { openURL(fallback) }
    }
  }
}
#endif
