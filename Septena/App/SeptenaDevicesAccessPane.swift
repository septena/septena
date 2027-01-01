import SwiftUI

/// Settings ▸ Devices (`registry/settings.json` `devices_access`,
/// docs/SEPTENA_BACKEND.md §10). Every app install signed in to the account.
/// Another device can be signed out from here. The Apple Watch row lives here
/// too (iOS only). Agents (MCP connections) are a separate list:
/// `SeptenaAgentsSections`, Settings ▸ Agents.
struct SeptenaDevicesAccessPane: View {
  private var sync: TaskSyncEngine { .shared }
  @Environment(SettingsStore.self) private var store
  @Environment(\.modelContext) private var modelContext

  @State private var access: BackendAccess?
  @State private var loading = false
  @State private var error: String?
  @State private var pendingDevice: BackendAccess.Device?

  private static let page = RegistrySettings.PageID.devicesAccess
  private static let devicesSection = RegistrySettings.section("devices", page: page)
  private static let companionSection = RegistrySettings.section("companion_displays", page: page)

  var body: some View {
    Form {
      if SeptenaLocalMode.isOn {
        // Local mode (ADR 0077): another device needs a free account.
        Section { SeptenaLocalModeCard(momentID: "local_device") }
      } else if !sync.signedIn {
        Section {
          Text(RegistrySettings.copy("access_devices", "signedOutHint"))
            .foregroundStyle(.secondary)
          SeptenaSignInButton()
        }
      } else {
        devicesList
        if let error {
          Section {
            Text(error).font(.caption).foregroundStyle(OverdueRed.color)
            Button(RegistrySettings.copy("access_devices", "tryAgain")) { Task { await load() } }
          }
        }
        SeptenaSignInApprovalSection()
        companionDisplaysSection
      }

      #if os(iOS)
      // Apple Watch: install + link state (iOS-only, live WatchConnectivity state).
      SeptenaWatchSettingsSection()
      #endif
    }
    .formStyle(.grouped)
    .navigationTitle(RegistrySettings.pageById[Self.page]?.title ?? "")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .task(id: sync.signedIn) { await load() }
    .refreshable { await load() }
    .confirmationDialog(
      pendingDevice.map { RegistrySettings.accessDevicesSignOutTitle(name: Self.deviceName($0.client)) } ?? "",
      isPresented: Binding(get: { pendingDevice != nil }, set: { if !$0 { pendingDevice = nil } }),
      titleVisibility: .visible,
      presenting: pendingDevice
    ) { device in
      Button(RegistrySettings.copy("access_devices", "signOut"), role: .destructive) { Task { await signOut(device) } }
      Button(RegistryPrompts.cancelTitle, role: .cancel) {}
    } message: { _ in
      Text(RegistrySettings.copy("access_devices", "signOutMessage"))
    }
  }

  // MARK: Sections

  @ViewBuilder
  private var companionDisplaysSection: some View {
    Section {
      ForEach(Self.companionSection?.items ?? []) { item in
        companionSettingRow(item)
      }
    } header: {
      Text(Self.companionSection?.header ?? "")
    } footer: {
      if let footer = Self.companionSection?.footer { Text(footer) }
    }
  }

  @ViewBuilder
  private func companionSettingRow(_ item: RegistrySettingsItem) -> some View {
    let label = item.label ?? (item.key ?? "")
    switch item.key {
    case "companionShowInbox":
      Toggle(isOn: Binding(
        get: { store.companionShowInbox },
        set: { store.setCompanionShowInbox($0, context: modelContext, engine: nil) }
      )) {
        companionLabel(label, detail: item.detail)
      }
    case "companionDayRing":
      Toggle(isOn: Binding(
        get: { store.companionDayRing },
        set: { enabled in
          store.setCompanionDayRing(enabled, context: modelContext, engine: nil)
          if enabled {
            Task {
              if CalendarBridge.shared.access == .notDetermined {
                _ = await CalendarBridge.shared.requestAccess()
              }
              await TaskSyncEngine.shared.pushCompanionDayBlocksIfNeeded(force: true)
            }
          }
        }
      )) {
        companionLabel(label, detail: item.detail)
      }
    default:
      EmptyView()
    }
  }

  private func companionLabel(_ title: String, detail: String?) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(title)
      if let detail, !detail.isEmpty {
        Text(detail)
          .font(.caption)
          .foregroundStyle(.secondary)
      }
    }
  }

  @ViewBuilder
  private var devicesList: some View {
    Section {
      // No plan limits devices (ADR 0091 §1): every signed-in device syncs,
      // so the list has no slot count and no plan card.
      if let devices = access?.devices {
        if devices.isEmpty {
          Text(RegistrySettings.copy("access_devices", "noDevices")).foregroundStyle(.secondary)
        }
        ForEach(devices) { device in
          deviceRow(device)
        }
      } else if loading {
        ProgressView()
      }
    } header: {
      Text(Self.devicesSection?.header ?? "")
    } footer: {
      if let footer = Self.devicesSection?.footer { Text(footer) }
    }
  }

  private func deviceRow(_ device: BackendAccess.Device) -> some View {
    LabeledContent {
      if device.current {
        Text(RegistrySettings.copy("access_devices", "currentDevice")).foregroundStyle(.secondary)
      } else {
        Button(RegistrySettings.copy("access_devices", "signOut"), role: .destructive) { pendingDevice = device }
          .buttonStyle(.borderless)
      }
    } label: {
      Label {
        VStack(alignment: .leading, spacing: 2) {
          Text(Self.deviceName(device.client))
          Text(Self.lastSeenLine(device))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
      } icon: {
        SeptenaDeviceMark(client: device.client)
      }
    }
    .contextMenu {
      if !device.current {
        Button(RegistrySettings.copy("access_devices", "signOut"), role: .destructive) { pendingDevice = device }
      }
    }
  }

  // MARK: Actions

  private func load() async {
    guard sync.signedIn else {
      access = nil
      error = nil
      return
    }
    loading = true
    defer { loading = false }
    async let refreshedPlan: () = PlanStatus.shared.refresh()
    do {
      access = try await TaskBackendClient.shared.access()
      _ = await refreshedPlan
      error = nil
    } catch {
      _ = await refreshedPlan
      self.error = error.localizedDescription
    }
  }

  private func signOut(_ device: BackendAccess.Device) async {
    pendingDevice = nil
    do {
      try await TaskBackendClient.shared.signOutDevice(sid: device.sid)
    } catch {
      self.error = error.localizedDescription
    }
    await load()
  }

  // MARK: Labels

  private static func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }

  private static func lastSeenLine(_ device: BackendAccess.Device) -> String {
    let seen = date(device.lastSeen).formatted(.relative(presentation: .named))
    return RegistrySettings.accessDevicesActive(time: seen)
  }

  /// A device's `X-Septena-Client` name, in words.
  static func deviceName(_ client: String?) -> String {
    let lower = client?.lowercased() ?? ""
    if client == "septask-ios" || client == "septena-ios" || lower.contains("ios") || lower.contains("iphone") || lower.contains("ipad") {
      return RegistrySettings.copy("access_devices", "deviceApplePhone")
    }
    if client == "septask-mac" || client == "septena-mac" || lower.contains("mac") {
      return RegistrySettings.copy("access_devices", "deviceMac")
    }
    if client == "septask-watch" || client == "septena-watch" || lower.contains("watch") {
      return RegistrySettings.copy("access_devices", "deviceWatch")
    }
    if lower.contains("android") { return RegistrySettings.copy("access_devices", "deviceAndroid") }
    if lower.contains("web") || lower.contains("browser") { return RegistrySettings.copy("access_devices", "deviceBrowser") }
    if lower.contains("windows") || lower == "win" || lower.hasPrefix("win32") { return "Windows" }
    if lower.contains("linux") { return "Linux" }
    if lower.contains("orb") || lower.contains("tinyseptena") { return "Septena Orb" }
    if let client, !client.isEmpty { return client }
    return RegistrySettings.copy("access_devices", "deviceUnknown")
  }
}

/// A signed-in device's mark: its platform logo when the registry knows the
/// client (`icons.json` `deviceLogos`), else a generic display outline. Drawn in
/// the text color, not the accent.
struct SeptenaDeviceMark: View {
  let client: String?

  var body: some View {
    let mark = RegistryDeviceLogos.mark(forClient: client)
    Image(mark.asset)
      .resizable()
      .scaledToFit()
      .frame(width: 18, height: 18)
      .foregroundStyle(.primary)
      .accessibilityLabel(mark.name)
  }
}
