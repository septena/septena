// Connected-apps detail panes shared by both shells (docs/SEPTENA.md):
// Reminders inbox import and calendar visibility. Extracted from
// IntegrationsSettingsPane.swift so Septena's Settings can offer the same
// management UI without compiling the full Integrations surface — the
// bridges themselves (RemindersBridge, CalendarBridge) live in SeptenaCore.

import SwiftUI
import SwiftData
import EventKit
#if os(macOS)
import AppKit
#elseif canImport(UIKit)
import UIKit
#endif

struct RemindersInboxDetail: View {
  @Environment(\.scenePhase) private var scenePhase
  @State private var bridge = RemindersBridge.shared
  @State private var access: RemindersBridge.Access = .notDetermined
  @State private var lists: [EKCalendar] = []
  @State private var selectedID: String?
  private let sync = RemindersSync.shared
  /// Projects a list can sync with, read once per refresh, never in `body`.
  @State private var projects: [Project] = []
  /// Lists waiting for their new project.
  @State private var pairingIDs: Set<String> = []

  var body: some View {
    Form {
      Section {
        Text(RegistrySettings.copy("reminders_inbox", "intro"))
          .font(.callout)
          .foregroundStyle(.secondary)
      }

      switch access {
      case .notDetermined:
        Section {
          Button(RegistrySettings.copy("reminders_inbox", "grantAccess")) {
            Task {
              _ = await bridge.requestAccess()
              refresh()
            }
          }
        }
      case .denied, .writeOnly:
        Section {
          Text(access == .writeOnly
               ? RegistrySettings.remindersInboxWriteOnlyDetail(app: AppDisplayName.current)
               : RegistrySettings.copy("reminders_inbox", "deniedDetail"))
            .font(.callout)
        }
      case .granted:
        syncSection

        Section(RegistrySettings.copy("reminders_inbox", "sourceList")) {
          pickerRow(title: RegistryTaskChrome.inspectorNoneValue, tint: nil, id: nil)
          ForEach(lists, id: \.calendarIdentifier) { cal in
            pickerRow(title: cal.title,
                      tint: Color(cgColor: cal.cgColor),
                      id: cal.calendarIdentifier)
          }
        }

        Section {
          Toggle(RegistrySettings.copy("reminders_inbox", "autoImportToggle"), isOn: Binding(
            get: { bridge.autoImport },
            set: { bridge.autoImport = $0 }
          ))
          .disabled(bridge.sourceListID == nil)
        } footer: {
          Text(RegistrySettings.copy("reminders_inbox", "autoImportFooter"))
        }

        Section {
          Toggle(RegistrySettings.copy("reminders_inbox", "removeToggle"), isOn: Binding(
            get: { bridge.removeAfterImport },
            set: { bridge.removeAfterImport = $0 }
          ))
        } footer: {
          Text(RegistrySettings.copy("reminders_inbox", "removeFooter"))
        }

        if !bridge.recentImports.isEmpty {
          Section(RegistrySettings.copy("reminders_inbox", "recentAutoImports")) {
            ForEach(bridge.recentImports.prefix(10)) { entry in
              autoImportRow(entry)
            }
            Button(RegistrySettings.copy("reminders_inbox", "clearLog"), role: .destructive) {
              bridge.recentImports = []
            }
          }
        }
      }
    }
    .formStyle(.grouped)
    .onAppear(perform: refresh)
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { refresh() }
    }
  }

  @ViewBuilder
  private func autoImportRow(_ entry: AutoImportLogEntry) -> some View {
    HStack(alignment: .top, spacing: 10) {
      Image(systemName: entry.succeeded ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
        .foregroundStyle(entry.succeeded ? Color.green : Color.orange)
      VStack(alignment: .leading, spacing: 2) {
        Text(entry.title)
          .foregroundStyle(.primary)
          .lineLimit(2)
        HStack(spacing: 6) {
          Text(relativeDate(entry.importedAt))
            .font(.caption)
            .foregroundStyle(.secondary)
          if let err = entry.error {
            Text("· \(err)")
              .font(.caption)
              .foregroundStyle(.orange)
              .lineLimit(1)
          }
        }
      }
      Spacer()
    }
  }

  private func relativeDate(_ d: Date) -> String {
    let f = RelativeDateTimeFormatter()
    f.unitsStyle = .short
    return f.localizedString(for: d, relativeTo: Date())
  }

  @ViewBuilder
  private func pickerRow(title: String, tint: Color?, id: String?) -> some View {
    Button {
      bridge.sourceListID = id
      selectedID = id
    } label: {
      HStack(spacing: 10) {
        if let tint {
          Circle().fill(tint).frame(width: 10, height: 10)
        } else {
          Circle().stroke(.secondary, lineWidth: 1).frame(width: 10, height: 10)
        }
        Text(title).foregroundStyle(.primary)
        Spacer()
        if selectedID == id {
          Image(systemName: RegistryIcons.sfSymbol(for: "selection.checked"))
            .scaledFont(size: 13, weight: .semibold)
            .foregroundStyle(.tint)
        }
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }

  private func refresh() {
    access = bridge.access
    if access == .granted {
      lists = bridge.reminderLists()
      selectedID = bridge.sourceListID
      let deleted = DeletedContainerLedger.snapshot().projects
      projects = LocalCache.projects(in: LocalStore.shared.container.mainContext)
        .filter { $0.status == .active && !deleted.contains($0.id) }
    }
  }

  // MARK: - Two-way sync (#1352)

  /// One row per Reminders list with a toggle. A list turned on pairs with a
  /// new project of the same name, or with the Inbox when it is the source
  /// list above; the Project picker moves the pairing. Apple platforms only:
  /// the whole page is EventKit (registry `platformsReason`).
  @ViewBuilder
  private var syncSection: some View {
    Section {
      ForEach(lists, id: \.calendarIdentifier) { cal in
        syncRow(cal)
      }
    } header: {
      Text(RegistrySettings.copy("reminders_sync", "header"))
    } footer: {
      Text(RegistrySettings.copy("reminders_sync", "footer"))
    }
  }

  @ViewBuilder
  private func syncRow(_ cal: EKCalendar) -> some View {
    let id = cal.calendarIdentifier
    let pairing = sync.pairing(forList: id)
    Toggle(isOn: Binding(
      get: { pairing != nil || pairingIDs.contains(id) },
      set: { on in setSynced(cal, on: on) }
    )) {
      HStack(spacing: 10) {
        Circle().fill(Color(cgColor: cal.cgColor)).frame(width: 10, height: 10)
        Text(cal.title)
      }
    }
    .disabled(pairingIDs.contains(id))
    if let pairing {
      Picker(RegistrySettings.copy("reminders_sync", "project"), selection: Binding(
        get: { pairing.projectID },
        set: { sync.pair(cal, projectID: $0) }
      )) {
        if pairing.projectID == nil || !sync.inboxIsPaired {
          Text(RegistrySettings.copy("reminders_sync", "inbox")).tag(String?.none)
        }
        ForEach(projects.filter { $0.id == pairing.projectID || !sync.pairedProjectIDs.contains($0.id) }) { project in
          Text(project.title).tag(String?.some(project.id))
        }
      }
      if sync.pausedListIDs.contains(id) {
        Text(RegistrySettings.copy("reminders_sync", "paused"))
          .font(.caption)
          .foregroundStyle(.secondary)
      }
    }
  }

  private func setSynced(_ cal: EKCalendar, on: Bool) {
    let id = cal.calendarIdentifier
    guard on else {
      sync.unpair(listID: id)
      return
    }
    // The Inbox source list keeps its place as the "no project" pairing.
    if bridge.sourceListID == id && !sync.inboxIsPaired {
      sync.pair(cal, projectID: nil)
      return
    }
    pairingIDs.insert(id)
    Task {
      _ = await sync.pairWithNewProject(cal)
      pairingIDs.remove(id)
      refresh()
    }
  }
}

struct CalendarDetail: View {
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.modelContext)    private var modelContext
  @Environment(CKEngine.self)     private var ckEngine
  @Environment(SettingsStore.self) private var store
  @AppStorage(SettingsKey.tasksShowCalendarEvents) private var showCalendarEvents: Bool =
    RegistrySettings.Defaults.tasksShowCalendarEvents
  @State private var bridge = CalendarBridge.shared
  @State private var access: CalendarBridge.Access = .notDetermined
  @State private var calendars: [EKCalendar] = []
  @State private var icalSettings: BackendIcalFeedSettings?
  @State private var icalLoading = false
  @State private var icalBusy = false
  @State private var icalError: String?
  @State private var icalCopied = false
  @State private var confirmRotateIcal = false

  var body: some View {
    Form {
      Section {
        Toggle(RegistrySettings.copy("calendar_detail", "deviceToggle"), isOn: $showCalendarEvents)
      } footer: {
        Text(RegistrySettings.copy("calendar_detail", "deviceFooter"))
      }

      switch access {
      case .notDetermined:
        Section {
          Button(RegistrySettings.copy("calendar_detail", "grantAccess")) {
            Task {
              _ = await bridge.requestAccess()
              refresh()
            }
          }
        }
      case .denied, .writeOnly:
        Section {
          Text(access == .writeOnly
               ? RegistrySettings.calendarDetailWriteOnlyDetail(app: AppDisplayName.current)
               : RegistrySettings.copy("calendar_detail", "deniedDetail"))
            .font(.callout)
        }
      case .granted:
        if calendars.isEmpty {
          Section {
            Text(RegistrySettings.copy("calendar_detail", "noCalendars"))
              .foregroundStyle(.secondary)
          }
        } else {
          Section(RegistrySettings.copy("calendar_detail", "calendarsHeading")) {
            ForEach(calendars, id: \.calendarIdentifier) { cal in
              calendarRow(cal)
            }
          }
          .disabled(!showCalendarEvents)
        }
      }

      icalFeedSection
    }
    .formStyle(.grouped)
    .onAppear {
      refresh()
      Task { await loadIcalFeed() }
    }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active {
        refresh()
        Task { await loadIcalFeed() }
      }
    }
    .confirmationDialog(
      RegistrySettings.copy("calendar_detail", "rotateTitle"),
      isPresented: $confirmRotateIcal,
      titleVisibility: .visible
    ) {
      Button(RegistrySettings.copy("calendar_detail", "rotate"), role: .destructive) {
        Task { await rotateIcalFeed() }
      }
      Button(RegistryPrompts.cancelTitle, role: .cancel) {}
    } message: {
      Text(RegistrySettings.copy("calendar_detail", "rotateMessage"))
    }
  }

  @ViewBuilder
  private var icalFeedSection: some View {
    Section {
      if !TaskBackendClient.hasSession {
        Text(RegistrySettings.copy("calendar_detail", "feedSignIn"))
          .font(.callout)
          .foregroundStyle(.secondary)
      } else {
        Toggle(RegistrySettings.copy("calendar_detail", "feedToggle"), isOn: Binding(
          get: { icalSettings?.enabled ?? false },
          set: { next in Task { await setIcalEnabled(next) } }
        ))
        .disabled(icalLoading || icalBusy)

        if let settings = icalSettings, settings.enabled {
          Picker(RegistrySettings.copy("calendar_detail", "include"), selection: Binding(
            get: { settings.scope },
            set: { next in Task { await setIcalScope(next) } }
          )) {
            Text(RegistrySettings.copy("calendar_detail", "scopeAll")).tag(BackendIcalScope.all)
            Text(RegistrySettings.copy("calendar_detail", "scopeTimed")).tag(BackendIcalScope.timed)
          }
          .disabled(icalBusy)

          if let webcal = settings.webcalUrl {
            VStack(alignment: .leading, spacing: 6) {
              Text(webcal)
                .font(.caption.monospaced())
                .foregroundStyle(.secondary)
                .lineLimit(2)
                .truncationMode(.middle)
                .textSelection(.enabled)

              HStack(spacing: 12) {
                Button(icalCopied ? RegistrySettings.copy("sync_account_status", "copied") : RegistrySettings.copy("calendar_detail", "copyUrl")) {
                  copyToPasteboard(webcal)
                  icalCopied = true
                  Task {
                    try? await Task.sleep(nanoseconds: 2_000_000_000)
                    icalCopied = false
                  }
                }
                .disabled(icalBusy)

                if let url = URL(string: webcal) {
                  Link(RegistrySettings.copy("calendar_detail", "openInCalendar"), destination: url)
                }

                Spacer()

                Button(RegistrySettings.copy("calendar_detail", "rotate"), role: .destructive) {
                  confirmRotateIcal = true
                }
                .disabled(icalBusy)
              }
            }
            .padding(.vertical, 2)
          }
        }

        if let icalError {
          Text(icalError)
            .font(.caption)
            .foregroundStyle(OverdueRed.color)
        }
      }
    } header: {
      Text(RegistrySettings.copy("calendar_detail", "feedHeader"))
    } footer: {
      if TaskBackendClient.hasSession {
        Text(RegistrySettings.copy("calendar_detail", "feedFooter"))
      }
    }
  }

  private func loadIcalFeed() async {
    guard TaskBackendClient.hasSession else {
      icalSettings = nil
      icalError = nil
      return
    }
    icalLoading = true
    defer { icalLoading = false }
    do {
      icalSettings = try await TaskBackendClient.shared.getIcalFeedSettings()
      icalError = nil
    } catch {
      icalError = error.localizedDescription
    }
  }

  private func setIcalEnabled(_ enabled: Bool) async {
    icalBusy = true
    defer { icalBusy = false }
    do {
      if enabled {
        icalSettings = try await TaskBackendClient.shared.updateIcalFeedSettings(enabled: true)
      } else {
        try await TaskBackendClient.shared.disableIcalFeed()
        icalSettings = BackendIcalFeedSettings(enabled: false, scope: .all, url: nil, webcalUrl: nil, createdAt: nil)
      }
      icalError = nil
    } catch {
      icalError = error.localizedDescription
    }
  }

  private func setIcalScope(_ scope: BackendIcalScope) async {
    icalBusy = true
    defer { icalBusy = false }
    do {
      icalSettings = try await TaskBackendClient.shared.updateIcalFeedSettings(scope: scope)
      icalError = nil
    } catch {
      icalError = error.localizedDescription
    }
  }

  private func rotateIcalFeed() async {
    icalBusy = true
    defer { icalBusy = false }
    do {
      icalSettings = try await TaskBackendClient.shared.updateIcalFeedSettings(rotate: true)
      icalCopied = false
      icalError = nil
    } catch {
      icalError = error.localizedDescription
    }
  }

  private func copyToPasteboard(_ value: String) {
    #if os(macOS)
    let pb = NSPasteboard.general
    pb.clearContents()
    pb.setString(value, forType: .string)
    #elseif canImport(UIKit)
    UIPasteboard.general.string = value
    #endif
  }

  private func calendarRow(_ cal: EKCalendar) -> some View {
    Toggle(isOn: Binding(
      get: { !bridge.isHidden(cal) },
      set: { store.setCalendarHidden(!$0, title: cal.title,
                                     context: modelContext, engine: ckEngine) }
    )) {
      HStack(spacing: 10) {
        Circle()
          .fill(Color(cgColor: cal.cgColor))
          .frame(width: 10, height: 10)
        VStack(alignment: .leading, spacing: 2) {
          Text(cal.title)
            .foregroundStyle(.primary)
          if let source = cal.source?.title, !source.isEmpty {
            Text(source)
              .font(.caption)
              .foregroundStyle(.secondary)
          }
        }
      }
    }
  }

  private func refresh() {
    access = bridge.access
    if access == .granted {
      calendars = bridge.allCalendars()
    }
  }
}
