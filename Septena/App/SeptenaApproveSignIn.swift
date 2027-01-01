import SwiftUI

/// Approving a sign-in code (ADR 0016). One flow for both kinds of code, so the
/// user always sees who asks and what they get before anything is approved:
///   - a **device** code: a new phone, tablet or computer signs in to this
///     account (it gets a full app session);
///   - a **connector** code: Claude gets read and write access to the tasks.
/// Enter the code, the app looks it up (`POST /v1/pair/inspect`), the user
/// confirms, then the app approves it for exactly that kind
/// (`POST /v1/pair/approve`). Used by Settings ▸ Account, Settings ▸ Connect
/// Claude and the first run.
struct SeptenaApproveSignInFlow: View {
  /// Starts the lookup at once when the caller already has the code.
  var initialCode: String = ""
  var onApproved: ((BackendPairingRequest.Kind) -> Void)?

  @Environment(\.dismiss) private var dismiss
  @State private var code = ""
  @State private var step: Step = .enter
  /// Connector codes: the name the user gives the agent, and the agent it
  /// replaces (a connection id; nil = a new agent).
  @State private var agentName = ""
  @State private var replaces: String?
  @State private var limitUpsellID: String?
  @State private var showingPlans = false
  private static let namePrompt = RegistryPrompts.text[.nameAgent]
  private static let replacesPrompt = RegistryPrompts.fixed[.agentReplaces]

  private enum Step: Equatable {
    case enter
    case checking
    case confirm(BackendPairingRequest, approving: Bool)
    case done(BackendPairingRequest)
    case failed(String)
  }

  var body: some View {
    NavigationStack {
      Form { content }
        .formStyle(.grouped)
        .navigationTitle(RegistrySettings.copy("sign_in_approval", "title"))
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(isDone ? "Done" : "Cancel") { dismiss() }
              .keyboardShortcut(.cancelAction)
          }
        }
    }
    #if os(macOS)
    .frame(minWidth: 440, minHeight: 380)
    #endif
    .task {
      guard !initialCode.isEmpty, step == .enter else { return }
      code = initialCode
      await check()
    }
    .onChange(of: replaces) { _, _ in limitUpsellID = nil }
    .sheet(isPresented: $showingPlans) {
      SeptenaPlusSheet(upsellID: limitUpsellID)
    }
  }

  private var isDone: Bool {
    if case .done = step { return true }
    return false
  }

  @ViewBuilder
  private var content: some View {
    switch step {
    case .enter:
      Section {
        TextField(RegistrySettings.copy("sign_in_approval", "codePlaceholder"), text: $code)
          .font(.title2.monospaced())
          .multilineTextAlignment(.center)
          .autocorrectionDisabled()
          #if os(iOS)
          .textInputAutocapitalization(.characters)
          #endif
          .onSubmit { Task { await check() } }
      } footer: {
        Text(RegistrySettings.copy("sign_in_approval", "enterFooter"))
      }
      Section {
        Button(RegistrySettings.copy("sign_in_approval", "continue")) { Task { await check() } }
          .disabled(Self.normalized(code) == nil)
        // A scan fills the code and goes straight to the same confirmation.
        SeptenaScanCodeButton { scanned in
          code = scanned
          Task { await check() }
        }
      }

    case .checking:
      Section {
        HStack(spacing: 10) {
          ProgressView().controlSize(.small)
          Text(RegistrySettings.copy("sign_in_approval", "checking")).foregroundStyle(.secondary)
        }
      }

    case .confirm(let request, let approving):
      Section {
        RequestSummary(request: request)
      } footer: {
        Text(RegistrySettings.copy("sign_in_approval", "safetyFooter"))
      }
      if request.kind == .connector {
        agentSection(approving: approving)
      }
      if let upsellID = limitUpsellID, let moment = RegistryPlans.upsell(upsellID) {
        Section {
          VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 12) {
              PlanMark(tier: moment.tier, size: 30)
              VStack(alignment: .leading, spacing: 2) {
                Text(moment.title).font(.body.weight(.semibold))
                Text(moment.detail).font(.subheadline).foregroundStyle(.secondary)
              }
              .fixedSize(horizontal: false, vertical: true)
            }
            Button(moment.tier.seeTitle) {
              showingPlans = true
            }
            .tint(AppearancePreferences.shared.magicPlusSwiftUIColor)
          }
          .padding(.vertical, 2)
        }
      }
      Section {
        if approving {
          HStack(spacing: 10) {
            ProgressView().controlSize(.small)
            Text(RegistrySettings.copy("sign_in_approval", "approving")).foregroundStyle(.secondary)
          }
        } else {
          Button(RegistrySettings.copy("sign_in_approval", "approve")) { Task { await approve(request) } }
            .fontWeight(.semibold)
          Button(RegistrySettings.copy("sign_in_approval", "dontApprove"), role: .cancel) { dismiss() }
        }
      }

    case .done(let request):
      Section {
        VStack(spacing: 10) {
          Image(systemName: RegistryIcons.sfSymbol(for: "onboarding.done"))
            .font(.largeTitle)
            .foregroundStyle(.tint)
          Text(Self.doneText(for: request))
            .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
      }

    case .failed(let message):
      Section {
        Text(message).foregroundStyle(OverdueRed.color)
      }
      Section {
        Button(RegistrySettings.copy("sign_in_approval", "tryAnother")) {
          code = ""
          step = .enter
        }
      }
    }
  }

  /// The agent's name, and the agent it replaces. Devices and agents are
  /// separate lists; only an agent gets a name here.
  @ViewBuilder
  private func agentSection(approving: Bool) -> some View {
    Section {
      TextField(Self.namePrompt?.placeholder ?? "", text: $agentName)
        .disabled(approving)
      let agents = AgentRoster.shared.agents
      if !agents.isEmpty {
        Picker(selection: $replaces) {
          Text(Self.replacesPrompt?.options.first?.title ?? "").tag(String?.none)
          ForEach(agents) { agent in
            Text(agent.displayName).tag(String?.some(agent.id))
          }
        } label: {
          Text(Self.replacesPrompt?.title ?? "")
        }
        .disabled(approving)
      }
    } header: {
      Text(Self.namePrompt?.title ?? "")
    } footer: {
      if !AgentRoster.shared.agents.isEmpty, let message = Self.replacesPrompt?.message {
        Text(message)
      }
    }
  }

  // MARK: - Actions

  private func check() async {
    guard let normalized = Self.normalized(code) else { return }
    limitUpsellID = nil
    step = .checking
    do {
      let request = try await TaskBackendClient.shared.inspectPairing(code: normalized)
      code = normalized
      if request.kind == .connector {
        agentName = request.client
        replaces = nil
        await AgentRoster.shared.refresh()
      }
      step = .confirm(request, approving: false)
    } catch {
      step = .failed(Self.message(for: error))
    }
  }

  private func approve(_ request: BackendPairingRequest) async {
    limitUpsellID = nil
    step = .confirm(request, approving: true)
    do {
      try await TaskBackendClient.shared.approvePairing(
        code: code,
        kind: request.kind,
        agentName: request.kind == .connector ? agentName : nil,
        replaces: request.kind == .connector ? replaces : nil
      )
      if request.kind == .connector {
        TaskNotices.completeStep(.connectAI)
        await AgentRoster.shared.refresh()
      }
      step = .done(request)
      onApproved?(request.kind)
    } catch TaskBackendError.limitReached(let limit) {
      // No plan limits agents (ADR 0075): a 402 names its own moment, or
      // fails with the server's message.
      guard let upsellID = limit.resolvedUpsellID else {
        step = .failed(limit.userMessage)
        return
      }
      limitUpsellID = upsellID
      step = .confirm(request, approving: false)
    } catch {
      step = .failed(Self.message(for: error))
    }
  }

  // MARK: - Copy

  static func doneText(for request: BackendPairingRequest) -> String {
    switch request.kind {
    case .device: return String(localized: "\(request.client) is signed in.")
    case .connector: return RegistrySettings.copy("sign_in_approval", "doneConnector")
    }
  }

  static func message(for error: Error) -> String {
    switch error {
    case TaskBackendError.http(_, let code) where code == "invalid_code":
      return RegistrySettings.copy("sign_in_approval", "invalidCode")
    case TaskBackendError.http(_, let code) where code == "code_used":
      return RegistrySettings.copy("sign_in_approval", "codeUsed")
    case TaskBackendError.http(_, let code) where code == "too_many_attempts":
      return RegistrySettings.copy("sign_in_approval", "tooManyAttempts")
    default:
      return (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
  }

  /// Uppercases and drops spaces and dashes (the backend's `normalizePairCode`).
  /// Nil unless the result is 8 characters.
  static func normalized(_ input: String) -> String? {
    let code = input.uppercased().filter { !$0.isWhitespace && $0 != "-" }
    return code.count == 8 ? code : nil
  }
}

/// Who asks and what they get, before the user approves.
private struct RequestSummary: View {
  let request: BackendPairingRequest

  var body: some View {
    VStack(spacing: 12) {
      icon
        .frame(width: 44, height: 44)
        .foregroundStyle(.tint)
      Text(title)
        .font(.title3.weight(.semibold))
        .multilineTextAlignment(.center)
      Text(detail)
        .font(.callout)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
    }
    .frame(maxWidth: .infinity)
    .padding(.vertical, 8)
  }

  @ViewBuilder
  private var icon: some View {
    switch request.kind {
    case .connector:
      Image("ClaudeMark")
        .renderingMode(.template)
        .resizable()
        .scaledToFit()
    case .device:
      Image(systemName: RegistryIcons.sfSymbols["auth.device"] ?? "laptopcomputer.and.iphone")
        .resizable()
        .scaledToFit()
    }
  }

  private var title: String {
    switch request.kind {
    case .device: return RegistrySettings.signInApprovalConfirmDevice(client: request.client)
    case .connector: return RegistrySettings.signInApprovalConfirmConnector(client: request.client)
    }
  }

  private var detail: String {
    switch request.kind {
    case .device:
      return String(localized: "\(request.client) gets full access to your Septena account, including tasks, lists, conversations and settings. It stays signed in until you sign it out.")
    case .connector:
      return String(localized: "\(request.client) can read and change your tasks. You can pause it in Agents.")
    }
  }
}

/// Settings ▸ Devices ▸ Add a device (`registry/settings.json`,
/// surface `sign_in_approval`). Shown only when this device is signed in.
struct SeptenaSignInApprovalSection: View {
  @State private var showingFlow = false
  private static let section = RegistrySettings.section("sign_in_approval", page: RegistrySettings.PageID.devicesAccess)

  var body: some View {
    if TaskSyncEngine.shared.signedIn {
      Section {
        Button {
          showingFlow = true
        } label: {
          Label(RegistrySettings.copy("sign_in_approval", "title"),
                systemImage: RegistryIcons.sfSymbols["settings.sign_in_approval"] ?? "person.badge.key")
        }
        .sheet(isPresented: $showingFlow) {
          SeptenaApproveSignInFlow()
        }
      } header: {
        if let header = Self.section?.header {
          Text(header)
        }
      } footer: {
        // The footer names Scan Code only where this device shows it (#1255).
        let footer = RegistrySettings.copy("sign_in_approval", SignInCodeCamera.hasCamera ? "footer" : "footerNoCamera")
        if PlanStatus.shared.isPlus {
          Text(footer)
        } else {
          Text("\(footer)\n\(RegistrySettings.copy("access_devices", "addDeviceFreeFooter"))")
        }
      }
    }
  }
}
