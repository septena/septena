import SwiftUI

/// The account's agents, as the server reports them (`GET /v1/access`,
/// `connections` + `agents`). One agent is one MCP connection: Claude, or
/// Claude Code on one machine. Devices (app installs) are a separate list in
/// Settings ▸ Devices. Settings reads both counts for the Agents and Devices
/// rows; the Agents page reads the list.
@MainActor
@Observable
final class AgentRoster {
  static let shared = AgentRoster()

  /// nil until the first answer from the server.
  private(set) var access: BackendAccess?
  private(set) var loading = false
  private(set) var lastError: String?
  private(set) var limitUpsellID: String?

  private init() {}

  func clearLimitUpsell() { limitUpsellID = nil }

  var agents: [BackendAccess.Connection] { access?.connections ?? [] }

  /// "3 agents" for the Settings row; nil until the server answered.
  var statusLine: String? {
    guard let access else { return nil }
    return RegistryPrompts.agentsPhrase(count: access.agentCount)
  }

  /// "2 devices" for the Settings Devices row (`devicesStatus`); nil until the
  /// server answered.
  var devicesStatusLine: String? {
    guard let access else { return nil }
    return RegistryPrompts.devicesPhrase(count: access.devices.count)
  }

  func refresh() async {
    guard TaskSyncEngine.shared.signedIn else {
      access = nil
      lastError = nil
      AgentAccess.shared.update(nil)
      return
    }
    loading = true
    defer { loading = false }
    do {
      access = try await TaskBackendClient.shared.access()
      // Every agent added, renamed or removed in Settings lands here.
      AgentAccess.shared.update(access)
      lastError = nil
      limitUpsellID = nil
    } catch {
      lastError = error.localizedDescription
    }
  }

  func rename(_ agent: BackendAccess.Connection, to name: String) async {
    do {
      try await TaskBackendClient.shared.renameAgent(connectionID: agent.id, name: name)
    } catch {
      lastError = error.localizedDescription
    }
    await refresh()
  }

  /// Sets an agent's level (ADR 0096), then reads the roster again. The page
  /// shows the new level at once; a failure reloads the server's value.
  func setLevel(_ agent: BackendAccess.Connection, to level: String) async {
    do {
      try await TaskBackendClient.shared.setAgentLevel(connectionID: agent.id, level: level)
      lastError = nil
    } catch {
      lastError = error.localizedDescription
    }
    await refresh()
  }

  /// Sets the areas an agent may see (nil = every list), then reads the
  /// roster again.
  func setAreas(_ agent: BackendAccess.Connection, to areas: [String]?) async {
    do {
      try await TaskBackendClient.shared.setAgentAreas(connectionID: agent.id, areas: areas)
      lastError = nil
    } catch {
      lastError = error.localizedDescription
    }
    await refresh()
  }

  /// Pauses or resumes one agent (#1916), then reads the roster again.
  func setPaused(_ agent: BackendAccess.Connection, paused: Bool) async {
    do {
      try await TaskBackendClient.shared.setAgentPaused(connectionID: agent.id, paused: paused)
      lastError = nil
    } catch {
      lastError = error.localizedDescription
    }
    await refresh()
  }

  /// Creates an agent key (#86). Returns the key to show once, or nil.
  func createKey(name: String) async -> String? {
    defer { Task { await refresh() } }
    do {
      let created = try await TaskBackendClient.shared.createAgentKey(name: name)
      lastError = nil
      limitUpsellID = nil
      return created.key
    } catch TaskBackendError.limitReached(let limit) {
      // No plan limits agents (ADR 0075). A 402 here is another limit
      // (the daily agent change cap): its moment, else its message.
      limitUpsellID = limit.resolvedUpsellID
      lastError = limitUpsellID == nil ? limit.userMessage : nil
      return nil
    } catch {
      lastError = error.localizedDescription
      return nil
    }
  }

  func disconnect(_ agent: BackendAccess.Connection) async {
    do {
      try await TaskBackendClient.shared.disconnect(connectionID: agent.id)
    } catch {
      lastError = error.localizedDescription
    }
    await refresh()
  }
}

/// Settings ▸ Agents (`registry/settings.json` page `agents`): one page with
/// Pause all agents, the connected agents and MCP Skills. The add button in
/// the toolbar opens "Connect an agent" (section `connect`, presentation
/// `sheet`) in a sheet. It is the Agents tab on the Mac and a pushed page on
/// iPhone and iPad.
struct SeptenaAgentsPane: View {
  private static let connectSection = RegistrySettings.section("connect", page: RegistrySettings.PageID.agents)
  private static let skills = RegistrySettings.itemBySurface["mcp_skills"]
  @State private var adding = false

  var body: some View {
    Form {
      if SeptenaLocalMode.isOn {
        // Local mode (ADR 0077): agents reach the list through the server,
        // so this page offers a free account in place of its server content.
        Section { SeptenaLocalModeCard(momentID: "local_agent") }
      } else {
        SeptenaAgentsSections()
      }
      Section {
        NavigationLink {
          TasksSkillPane()
        } label: {
          Label(Self.skills?.label ?? "", systemImage: Self.skills?.sfSymbol ?? "book.closed")
        }
      } footer: {
        if let footer = Self.skills?.detail { Text(footer) }
      }
    }
    .formStyle(.grouped)
    .navigationTitle(RegistrySettings.pageById[RegistrySettings.PageID.agents]?.title ?? "")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .toolbar {
      if let section = Self.connectSection, section.presentation == "sheet", !SeptenaLocalMode.isOn {
        ToolbarItem(placement: .primaryAction) {
          Button { adding = true } label: {
            Label(section.addLabel ?? "", systemImage: section.addSFSymbol ?? "plus")
          }
          .help(section.addLabel ?? "")
        }
      }
    }
    .sheet(isPresented: $adding, onDismiss: {
      Task { await AgentRoster.shared.refresh() }
    }) {
      SeptenaAddAgentSheet()
    }
  }
}

/// The add-agent sheet: every way to connect another agent
/// (`SeptenaClaudePairingSections`). Done closes it.
struct SeptenaAddAgentSheet: View {
  @Environment(\.dismiss) private var dismiss
  private static let connectSection = RegistrySettings.section("connect", page: RegistrySettings.PageID.agents)

  var body: some View {
    NavigationStack {
      Form {
        SeptenaClaudePairingSections()
      }
      .formStyle(.grouped)
      .navigationTitle(Self.connectSection?.header ?? "")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button(RegistryTaskChrome.commonDone) { dismiss() }
            .keyboardShortcut(.cancelAction)
        }
      }
    }
    #if os(macOS)
    .frame(minWidth: 480, idealWidth: 540, minHeight: 520, idealHeight: 600)
    #endif
  }
}

/// The agent list, pause toggle, rename and disconnect, and New Agent Key for
/// an agent that cannot sign in (#86). Shared identically on macOS and iOS.
struct SeptenaAgentsSections: View {
  @Environment(\.modelContext) private var modelContext
  @Environment(CKEngine.self) private var ckEngine
  @Environment(SettingsStore.self) private var store

  private var roster: AgentRoster { .shared }
  private static let briefSection = RegistrySettings.section("personal_brief", page: RegistrySettings.PageID.agents)
  private static let briefItem = RegistrySettings.itemByKey["personalBrief"]
  private static let pauseSection = RegistrySettings.section("pause", page: RegistrySettings.PageID.agents)
  private static let pauseItem = RegistrySettings.itemByKey["agentsPaused"]
  private static let notificationsSection = RegistrySettings.section("notifications", page: RegistrySettings.PageID.agents)
  private static let notificationsItem = RegistrySettings.itemByKey["agentCommentNotifications"]
  private static let section = RegistrySettings.section("agents", page: RegistrySettings.PageID.agents)
  private static let renamePrompt = RegistryPrompts.text[.renameAgent]
  private static let newKeyPrompt = RegistryPrompts.text[.newAgentKey]
  private static let keyCreatedPrompt = RegistryPrompts.fixed[.agentKeyCreated]

  @State private var renaming: BackendAccess.Connection?
  @State private var draftName = ""
  @State private var pendingDisconnect: BackendAccess.Connection?
  @State private var naming = false
  @State private var keyName = ""
  /// The new key, shown once.
  @State private var createdKey: String?
  /// The plan sheet, opened from the full-list line, with the moment it
  /// opened for.
  @State private var showingPlans = false
  @State private var plansMoment: String?
  @State private var briefDraft = ""
  @FocusState private var briefFocused: Bool

  private static let briefMaxLength = 8000

  private var briefDirty: Bool {
    briefDraft != store.personalBrief
  }

  private func commitBrief() {
    let clamped = String(briefDraft.prefix(Self.briefMaxLength))
    if clamped != briefDraft { briefDraft = clamped }
    store.setPersonalBrief(clamped, context: modelContext, engine: ckEngine)
  }

  var body: some View {
    if TaskSyncEngine.shared.signedIn {
      SeptenaAgentDirectoriesSection()

      Section {
        VStack(alignment: .leading, spacing: 6) {
          ZStack(alignment: .topLeading) {
            if briefDraft.isEmpty {
              Text(Self.briefItem?.detail ?? "")
                .font(.body)
                .foregroundStyle(.tertiary)
                // iOS UITextView insets text 8pt from the top; macOS NSTextView starts at 0pt.
                #if !os(macOS)
                .padding(.top, 8)
                #endif
                .padding(.leading, 5)
                .allowsHitTesting(false)
            }
            TextEditor(text: $briefDraft)
              .font(.body)
              .focused($briefFocused)
              .frame(minHeight: 110)
              .scrollContentBackground(.hidden)
              .onChange(of: briefDraft) { _, newValue in
                if newValue.count > Self.briefMaxLength {
                  briefDraft = String(newValue.prefix(Self.briefMaxLength))
                }
              }
              .onChange(of: briefFocused) { _, focused in
                if !focused && briefDirty { commitBrief() }
              }
          }
          if briefDirty || briefDraft.count > 6000 {
            HStack {
              Text("\(briefDraft.count) / \(Self.briefMaxLength)")
                .font(.caption)
                .foregroundStyle(.secondary)
                .monospacedDigit()
              Spacer()
              if briefDirty {
                Button(RegistryActions.title(.settingsSave)) {
                  commitBrief()
                  briefFocused = false
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
              }
            }
          }
        }
        .onAppear { briefDraft = store.personalBrief }
        .onChange(of: store.personalBrief) { previous, synced in
          // An unedited draft follows the synced text even while focused;
          // otherwise leaving the field would write the old text back.
          if !briefFocused || briefDraft == previous { briefDraft = synced }
        }
        .onDisappear {
          if briefDirty { commitBrief() }
        }
      } header: {
        if let header = Self.briefSection?.header { Text(header) }
      } footer: {
        if let footer = Self.briefSection?.footer { Text(footer) }
      }

      Section {
        Toggle(isOn: Binding(
          get: { store.agentsPaused },
          set: { store.setAgentsPaused($0, context: modelContext, engine: ckEngine) }
        )) {
          VStack(alignment: .leading, spacing: 1) {
            Text(Self.pauseItem?.label ?? RegistrySettings.label(key: "agentsPaused"))
            if let detail = Self.pauseItem?.detail, !detail.isEmpty {
              Text(detail)
                .font(.caption)
                .foregroundStyle(.secondary)
            }
          }
        }
      } footer: {
        if let footer = Self.pauseSection?.footer { Text(footer) }
      }

      Section {
        Picker(
          Self.notificationsItem?.label ?? RegistrySettings.label(key: "agentCommentNotifications"),
          selection: Binding(
            get: { store.agentCommentNotifications },
            set: { store.setAgentCommentNotifications($0, context: modelContext, engine: ckEngine) }
          )
        ) {
          ForEach(RegistrySettings.optionsByKey["agentCommentNotifications"] ?? []) { opt in
            Text(opt.title).tag(opt.value)
          }
        }
      } header: {
        if let header = Self.notificationsSection?.header { Text(header) }
      } footer: {
        if let footer = Self.notificationsSection?.footer { Text(footer) }
      }
    }

    Section {
      summaryRow
        .sheet(isPresented: $showingPlans) { SeptenaPlusSheet(upsellID: plansMoment) }
      ForEach(roster.agents) { agent in
        agentRow(agent)
      }
      newKeyRow
      if let error = roster.lastError {
        Text(error).font(.caption).foregroundStyle(OverdueRed.color)
      }
    } footer: {
      if let footer = Self.section?.footer { Text(footer) }
    }
  }

  /// The count row. It always exists, so the load, the rename alert and the
  /// disconnect dialog hang off it: a modifier on a `Section` with no rows
  /// never runs (the `Group` trap in AGENTS.md).
  private var summaryRow: some View {
    LabeledContent {
      if let access = roster.access {
        // No plan limits agents (ADR 0075): the row shows the count only.
        Text(RegistryPrompts.agentsPhrase(count: access.agentCount))
      } else if roster.loading {
        ProgressView().controlSize(.small)
      }
    } label: {
      Text(RegistrySettings.copy("access_agents", "title"))
    }
    .task(id: TaskSyncEngine.shared.signedIn) { await roster.refresh() }
    .onChange(of: roster.limitUpsellID) { _, id in
      guard let id else { return }
      plansMoment = id
      showingPlans = true
      roster.clearLimitUpsell()
    }
    .alert(
      Self.renamePrompt?.title ?? "",
      isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } }),
      presenting: renaming
    ) { agent in
      TextField(Self.renamePrompt?.placeholder ?? "", text: $draftName)
      Button(Self.renamePrompt?.confirmTitle ?? "") {
        let name = draftName
        renaming = nil
        Task { await roster.rename(agent, to: name) }
      }
      Button(RegistryPrompts.cancelTitle, role: .cancel) { renaming = nil }
    }
    .confirmationDialog(
      pendingDisconnect.map { RegistryPrompts.disconnectAgent(name: $0.displayName).title } ?? "",
      isPresented: Binding(get: { pendingDisconnect != nil }, set: { if !$0 { pendingDisconnect = nil } }),
      titleVisibility: .visible,
      presenting: pendingDisconnect
    ) { agent in
      let copy = RegistryPrompts.disconnectAgent(name: agent.displayName)
      Button(copy.confirmTitle ?? copy.title, role: .destructive) {
        pendingDisconnect = nil
        Task { await roster.disconnect(agent) }
      }
      Button(RegistryPrompts.cancelTitle, role: .cancel) {}
    } message: { agent in
      Text(RegistryPrompts.disconnectAgent(name: agent.displayName).message)
    }
  }

  /// New Agent Key: name it, then the key shows once with Copy Key.
  private var newKeyRow: some View {
    Button(Self.newKeyPrompt?.title ?? "") {
      keyName = ""
      naming = true
    }
    .alert(Self.newKeyPrompt?.title ?? "", isPresented: $naming) {
      TextField(Self.newKeyPrompt?.placeholder ?? "", text: $keyName)
      Button(Self.newKeyPrompt?.confirmTitle ?? "") {
        let name = keyName
        Task { createdKey = await roster.createKey(name: name) }
      }
      .disabled(keyName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      Button(RegistryPrompts.cancelTitle, role: .cancel) {}
    }
    .alert(
      Self.keyCreatedPrompt?.title ?? "",
      isPresented: Binding(get: { createdKey != nil }, set: { if !$0 { createdKey = nil } }),
      presenting: createdKey
    ) { key in
      Button(Self.keyCreatedPrompt?.confirmTitle ?? "") {
        SeptenaPasteboard.copy(key)
        createdKey = nil
      }
    } message: { key in
      Text("\(Self.keyCreatedPrompt?.message ?? "")\n\n\(key)")
    }
  }

  /// One agent: its mark, name and last use, plus its notification
  /// override when it has one. A tap opens the agent's page, which holds
  /// Notifications, Rename and Disconnect. Disconnect never sits on the row.
  private func agentRow(_ agent: BackendAccess.Connection) -> some View {
    let disconnectTitle = RegistryPrompts.disconnectAgent(name: agent.displayName).confirmTitle ?? ""
    return NavigationLink {
      SeptenaAgentDetailPane(agentID: agent.id)
    } label: {
      Label {
        VStack(alignment: .leading, spacing: 2) {
          Text(agent.displayName)
          Text(Self.rowDetail(agent, override: store.agentNotificationOverride(for: agent.displayName)))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
      } icon: {
        SeptenaAgentMark(clientName: agent.clientName)
      }
    }
    .contextMenu {
      Button(Self.renamePrompt?.confirmTitle ?? "") { startRename(agent) }
      Button(disconnectTitle, role: .destructive) { pendingDisconnect = agent }
    }
  }

  private func startRename(_ agent: BackendAccess.Connection) {
    draftName = agent.displayName
    renaming = agent
  }

  /// The row's second line: Paused when the agent is paused alone, the detail
  /// line, then the notification override when the agent does not use the default.
  private static func rowDetail(_ agent: BackendAccess.Connection, override: String?) -> String {
    var parts: [String] = []
    if agent.isPaused { parts.append(RegistryAgentAccess.Pause.paused) }
    parts.append(detailLine(agent))
    if let override,
       let title = RegistrySettings.optionsByKey["agentCommentNotifications"]?.first(where: { $0.value == override })?.title {
      parts.append(title)
    }
    return parts.joined(separator: " · ")
  }

  /// "Claude Code · Last used 2 hours ago": the client's own name when the
  /// user renamed the agent, then when it was last used.
  static func detailLine(_ agent: BackendAccess.Connection) -> String {
    let used = Date(timeIntervalSince1970: agent.lastUsed / 1000).formatted(.relative(presentation: .named))
    let usedLine = RegistrySettings.accessAgentsLastUsed(time: used)
    return agent.displayName == agent.clientName ? usedLine : "\(agent.clientName) · \(usedLine)"
  }
}

/// One agent's page, pushed from its row in Settings ▸ Agents: who it is,
/// when comments from it notify you, Rename, and Disconnect alone at the
/// bottom. It reads the agent from `AgentRoster`, so a rename shows at once
/// and a disconnect closes the page.
struct SeptenaAgentDetailPane: View {
  let agentID: String

  @Environment(\.modelContext) private var modelContext
  @Environment(CKEngine.self) private var ckEngine
  @Environment(SettingsStore.self) private var store
  @Environment(\.dismiss) private var dismiss

  private static let renamePrompt = RegistryPrompts.text[.renameAgent]
  @State private var renaming = false
  @State private var draftName = ""
  @State private var confirmingDisconnect = false
  /// The level picked here while the server has not answered yet.
  @State private var pendingLevel: String?
  /// The pause state tapped here while the server has not answered yet.
  @State private var pendingPaused: Bool?

  private var roster: AgentRoster { .shared }
  private var agent: BackendAccess.Connection? { roster.agents.first { $0.id == agentID } }

  var body: some View {
    Form {
      if let agent {
        content(agent)
      }
    }
    .formStyle(.grouped)
    .navigationTitle(agent?.displayName ?? "")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .onChange(of: agent == nil) { _, gone in
      if gone, roster.access != nil { dismiss() }
    }
  }

  @ViewBuilder
  private func content(_ agent: BackendAccess.Connection) -> some View {
    let disconnect = RegistryPrompts.disconnectAgent(name: agent.displayName)
    let overrideBinding = Binding<String>(
      get: { store.agentNotificationOverride(for: agent.displayName) ?? "" },
      set: { store.setAgentNotificationOverride($0.isEmpty ? nil : $0, for: agent.displayName, context: modelContext, engine: ckEngine) }
    )

    Section {
      Label {
        VStack(alignment: .leading, spacing: 2) {
          Text(agent.displayName).font(.headline)
          Text(SeptenaAgentsSections.detailLine(agent))
            .font(.subheadline)
            .foregroundStyle(.secondary)
        }
      } icon: {
        SeptenaAgentMark(clientName: agent.clientName)
      }
      .padding(.vertical, 4)
    }

    pauseSection(agent)

    accessSection(agent)

    Section {
      NavigationLink {
        SeptenaAgentListsPane(agentID: agent.id)
      } label: {
        LabeledContent(RegistryAgentAccess.Lists.title) {
          Text(agent.access?.areas == nil ? RegistryAgentAccess.Lists.all : RegistryAgentAccess.Lists.chosen)
        }
      }
      NavigationLink {
        SeptenaAgentActivityPane(agentID: agent.id)
      } label: {
        Text(RegistryAgentAccess.Activity.title)
      }
    }

    Section {
      Picker(RegistrySettings.copy("access_agents", "notificationsLabel"), selection: overrideBinding) {
        Text(RegistrySettings.copy("access_agents", "notificationsDefault")).tag("")
        ForEach(RegistrySettings.optionsByKey["agentCommentNotifications"] ?? []) { opt in
          Text(opt.title).tag(opt.value)
        }
      }
    } footer: {
      Text(RegistrySettings.copy("access_agents", "notificationsFooter"))
    }

    Section {
      Button(Self.renamePrompt?.title ?? "") {
        draftName = agent.displayName
        renaming = true
      }
      .alert(Self.renamePrompt?.title ?? "", isPresented: $renaming) {
        TextField(Self.renamePrompt?.placeholder ?? "", text: $draftName)
        Button(Self.renamePrompt?.confirmTitle ?? "") {
          let name = draftName
          Task { await roster.rename(agent, to: name) }
        }
        Button(RegistryPrompts.cancelTitle, role: .cancel) {}
      }
    }

    Section {
      Button(disconnect.confirmTitle ?? disconnect.title, role: .destructive) {
        confirmingDisconnect = true
      }
      .confirmationDialog(disconnect.title, isPresented: $confirmingDisconnect, titleVisibility: .visible) {
        Button(disconnect.confirmTitle ?? disconnect.title, role: .destructive) {
          Task { await roster.disconnect(agent) }
        }
        Button(RegistryPrompts.cancelTitle, role: .cancel) {}
      } message: {
        Text(disconnect.message)
      }
    } footer: {
      Text(disconnect.message)
    }
  }

  private func isPaused(_ agent: BackendAccess.Connection) -> Bool {
    pendingPaused ?? agent.isPaused
  }

  /// Pause one agent (#1916): when all agents are paused, that state shows
  /// first; Resume all does not resume an agent paused alone.
  @ViewBuilder
  private func pauseSection(_ agent: BackendAccess.Connection) -> some View {
    let paused = isPaused(agent)
    Section {
      if store.agentsPaused {
        Text(RegistryAgentAccess.Pause.allPaused)
          .font(.subheadline)
          .foregroundStyle(.secondary)
      }
      if paused {
        LabeledContent(RegistryAgentAccess.Pause.paused) {
          Button(RegistryAgentAccess.Pause.resume) {
            pendingPaused = false
            Task {
              await roster.setPaused(agent, paused: false)
              pendingPaused = nil
            }
          }
        }
      } else {
        Button(RegistryAgentAccess.Pause.pause) {
          pendingPaused = true
          Task {
            await roster.setPaused(agent, paused: true)
            pendingPaused = nil
          }
        }
      }
    } footer: {
      Text(RegistryAgentAccess.Pause.detail)
    }
  }

  /// The agent's level, or `custom`. A level picked here shows at once; an
  /// older server that sends no level reads as its states' level, else the
  /// default level.
  private func currentLevel(_ agent: BackendAccess.Connection) -> String {
    if let pendingLevel { return pendingLevel }
    if let level = agent.level { return level }
    if let states = agent.access?.states { return RegistryAgentAccess.level(of: states) }
    return RegistryAgentAccess.defaultLevel
  }

  /// The state of each primitive: the picked level's while the change is on
  /// its way, else the server's.
  private func currentStates(_ agent: BackendAccess.Connection) -> [String: String] {
    if let pendingLevel, let level = RegistryAgentAccess.levels.first(where: { $0.id == pendingLevel }) {
      return level.states
    }
    if let states = agent.access?.states { return states }
    let fallback = currentLevel(agent)
    return RegistryAgentAccess.levels.first { $0.id == fallback }?.states ?? [:]
  }

  /// Access (ADR 0096): one choice of level, each with its detail line, and
  /// Custom set when the states match no level. Under it, what the current
  /// set allows, read-only.
  @ViewBuilder
  private func accessSection(_ agent: BackendAccess.Connection) -> some View {
    let level = currentLevel(agent)
    let states = currentStates(agent)
    let levelBinding = Binding<String>(
      get: { level },
      set: { picked in
        // Custom set is the current value only, never a choice.
        guard picked != RegistryAgentAccess.customID, picked != level else { return }
        pendingLevel = picked
        Task {
          await roster.setLevel(agent, to: picked)
          pendingLevel = nil
        }
      }
    )

    Section {
      Picker(selection: levelBinding) {
        ForEach(RegistryAgentAccess.levels) { option in
          Self.levelLabel(title: option.title, detail: option.detail).tag(option.id)
        }
        if level == RegistryAgentAccess.customID {
          Self.levelLabel(title: RegistryAgentAccess.customTitle, detail: RegistryAgentAccess.customDetail)
            .tag(RegistryAgentAccess.customID)
        }
      } label: {
        Text(RegistryAgentAccess.accessTitle)
      }
      .pickerStyle(.inline)
      .labelsHidden()
    } header: {
      Text(RegistryAgentAccess.accessTitle)
    }

    Section {
      ForEach(RegistryAgentAccess.primitives) { primitive in
        LabeledContent(primitive.title) {
          Text(states[primitive.id].flatMap { RegistryAgentAccess.stateTitles[$0] } ?? "")
        }
      }
      if let error = roster.lastError {
        Text(error).font(.caption).foregroundStyle(OverdueRed.color)
      }
    } footer: {
      Text(RegistryAgentAccess.accessFooter)
    }
  }

  private static func levelLabel(title: String, detail: String) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(title)
      Text(detail)
        .font(.caption)
        .foregroundStyle(.secondary)
    }
  }
}

/// An agent's Lists (ADR 0096), pushed from its page: All lists, or a
/// checklist of the areas in sidebar order plus the Inbox and tasks with no
/// area. Each change saves at once.
struct SeptenaAgentListsPane: View {
  let agentID: String

  @Environment(\.modelContext) private var modelContext
  @State private var all = true
  @State private var chosen: Set<String> = []
  @State private var loaded = false

  private var roster: AgentRoster { .shared }
  private var agent: BackendAccess.Connection? { roster.agents.first { $0.id == agentID } }

  var body: some View {
    let areas = StructureCache.snapshot(in: modelContext).areas
    Form {
      Section {
        Toggle(RegistryAgentAccess.Lists.all, isOn: Binding(
          get: { all },
          set: { on in
            all = on
            // Turning All lists off starts from every list ticked, so the
            // agent loses nothing until a list is unticked.
            if !on { chosen = Set(areas.map(\.id) + [RegistryAgentAccess.noAreaID]) }
            save(areas)
          }
        ))
      } footer: {
        Text(RegistryAgentAccess.Lists.detail)
      }
      if !all {
        Section {
          ForEach(areas) { area in
            Toggle(area.title, isOn: binding(for: area.id, areas: areas))
          }
          Toggle(RegistryAgentAccess.Lists.noArea, isOn: binding(for: RegistryAgentAccess.noAreaID, areas: areas))
          if let error = roster.lastError {
            Text(error).font(.caption).foregroundStyle(OverdueRed.color)
          }
        }
      }
    }
    .formStyle(.grouped)
    .navigationTitle(RegistryAgentAccess.Lists.title)
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .onAppear { if !loaded { load() } }
    .onChange(of: agent?.access) { _, _ in load() }
  }

  /// Takes the server's lists. A failed save reloads them through the roster.
  private func load() {
    guard let agent else { return }
    loaded = true
    let areas = agent.access?.areas
    all = areas == nil
    chosen = Set(areas ?? [])
  }

  private func binding(for id: String, areas: [Area]) -> Binding<Bool> {
    Binding(
      get: { chosen.contains(id) },
      set: { on in
        if on { chosen.insert(id) } else { chosen.remove(id) }
        save(areas)
      }
    )
  }

  /// Sends the lists in sidebar order, the no-area id last.
  private func save(_ areas: [Area]) {
    guard let agent else { return }
    let ids: [String]? = all ? nil
      : areas.map(\.id).filter(chosen.contains) + (chosen.contains(RegistryAgentAccess.noAreaID) ? [RegistryAgentAccess.noAreaID] : [])
    Task { await roster.setAreas(agent, to: ids) }
  }
}

/// An agent's Activity (spec §5), pushed from its page: every change it made
/// and every write Septena refused, newest first.
struct SeptenaAgentActivityPane: View {
  let agentID: String

  @State private var entries: [BackendAgentActivityEntry]?
  @State private var failure: String?
  /// The line after an Undo: undone, or changed since (ADR 0097).
  @State private var undoNote: String?
  @State private var undoing: Int?

  var body: some View {
    Form {
      Section {
        if let entries {
          if entries.isEmpty {
            Text(RegistryAgentAccess.Activity.empty).foregroundStyle(.secondary)
          } else {
            ForEach(Array(entries.enumerated()), id: \.offset) { _, entry in
              row(entry)
            }
          }
        } else if let failure {
          Text(failure).font(.caption).foregroundStyle(OverdueRed.color)
          Button(RegistrySettings.copy("open_changelog", "retry")) { Task { await load() } }
        } else {
          ProgressView().controlSize(.small)
        }
      } footer: {
        VStack(alignment: .leading, spacing: 4) {
          if let undoNote { Text(undoNote) }
          Text(RegistryAgentAccess.Activity.detail)
        }
      }
    }
    .formStyle(.grouped)
    .navigationTitle(RegistryAgentAccess.Activity.title)
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .task { if entries == nil { await load() } }
  }

  private func load() async {
    failure = nil
    do {
      entries = try await TaskBackendClient.shared.agentActivity(connectionID: agentID)
    } catch {
      failure = error.localizedDescription
    }
  }

  /// Undo one agent change: the server writes the old values as the person,
  /// then a sync brings them here and the list reloads.
  private func undo(_ rev: Int) async {
    undoing = rev
    undoNote = nil
    do {
      let undone = try await TaskBackendClient.shared.undoAgentChange(connectionID: agentID, rev: rev)
      undoNote = undone ? RegistryAgentAccess.Activity.undone : RegistryAgentAccess.Activity.changed
      if undone { await TaskSyncEngine.shared.syncNow() }
    } catch {
      undoNote = error.localizedDescription
    }
    undoing = nil
    await load()
  }

  private func row(_ entry: BackendAgentActivityEntry) -> some View {
    HStack(alignment: .firstTextBaseline) {
      VStack(alignment: .leading, spacing: 2) {
        Text(entry.title ?? entry.entityID)
          .lineLimit(2)
        Text(Self.detail(entry))
          .font(.caption)
          .foregroundStyle(entry.refused ? AnyShapeStyle(OverdueRed.color) : AnyShapeStyle(.secondary))
      }
      Spacer(minLength: 8)
      if entry.undoable == true, let rev = entry.rev {
        Button(RegistryAgentAccess.Activity.undo) { Task { await undo(rev) } }
          .disabled(undoing != nil)
      }
    }
  }

  /// "2026-12-19 17:17", for a refused write "· Refused · Delete", and for
  /// a held change its state ("· Waiting in Review").
  private static func detail(_ entry: BackendAgentActivityEntry) -> String {
    var parts: [String] = []
    if let at = TaskReminderScheduler.parseISOInstantPublic(entry.at) {
      parts.append(SeptenaDate.stamp(at))
    }
    if entry.refused {
      parts.append(RegistryAgentAccess.Activity.refused)
      if let id = entry.primitive, let primitive = RegistryAgentAccess.primitives.first(where: { $0.id == id }) {
        parts.append(primitive.title)
      }
    }
    if entry.held {
      switch entry.state {
      case "pending": parts.append(RegistryAgentAccess.Activity.waiting)
      case "expired": parts.append(RegistryAgentAccess.Activity.expired)
      case "applied": parts.append(RegistryAgentAccess.Activity.applied)
      default: parts.append(RegistryAgentAccess.Activity.dismissed)
      }
    }
    return parts.joined(separator: " · ")
  }
}

/// A connected agent's mark: its client's logo when the registry knows the
/// client (`icons.json` `agentLogos`), else the letters AI in a rounded
/// square. Drawn in the text color, not the accent. A connect choice names
/// its logo by id (`firstRun` `connectAgent` choices, `logo`).
struct SeptenaAgentMark: View {
  private let mark: RegistryAgentLogo

  init(clientName: String) {
    mark = RegistryAgentLogos.mark(forClient: clientName)
  }

  init(logo: String?) {
    mark = RegistryAgentLogos.mark(id: logo)
  }

  var body: some View {
    Image(mark.asset)
      .resizable()
      .scaledToFit()
      .frame(width: 18, height: 18)
      .foregroundStyle(.primary)
      .accessibilityLabel(mark.name)
  }
}
