import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The "Connect an agent" section of Settings ▸ Agents, driven by
/// `registry/settings.json` (page `agents`, section `connect`,
/// docs/SETTINGS_UX_SPEC.md). The add button on the Agents page opens it in
/// a sheet (`SeptenaAddAgentSheet`), on every platform.
struct SeptenaClaudePairingSections: View {

  private enum CopiedTarget: Equatable { case choice(String), setupPrompt, starterPrompt }

  private var sync: TaskSyncEngine { .shared }
  @State private var copied: CopiedTarget?
  @State private var showingPlans = false
  @State private var plansMoment: String?
  @Environment(\.openURL) private var openURL
  private static let connectorURL = RegistryFirstRun.connectorUrl
  /// Every way to connect an agent, each with its provider logo: the first-run
  /// connect step's choices (`registry/surfaces.json`), as on web and Android.
  private static let agentChoices = RegistryFirstRun.steps.first { $0.id == .connectAgent }?.choices ?? []
  // One copy of each prompt, shared with the first run (`registry/surfaces.json`).
  private static let setupPrompt = RegistryFirstRun.setupPrompt
  private static let starterPrompt = RegistryFirstRun.firstPrompt

  private var agentsFullMoment: RegistryPlanNote? {
    guard let access = AgentRoster.shared.access, let limit = access.agents?.limit,
          access.agentCount >= limit, !PlanStatus.shared.isPro else { return nil }
    return RegistryPlans.upsell(PlanStatus.shared.isPlus ? "agents_full_plus" : "agents_full")
  }

  var body: some View {
    if sync.signedIn, let moment = agentsFullMoment {
      Section {
        VStack(alignment: .leading, spacing: 8) {
          HStack(alignment: .top, spacing: 12) {
            PlanMark(tier: moment.plan == "pro" ? .pro : .plus, size: 30)
            VStack(alignment: .leading, spacing: 2) {
              Text(moment.title).font(.body.weight(.semibold))
              Text(moment.detail).font(.subheadline).foregroundStyle(.secondary)
            }
            .fixedSize(horizontal: false, vertical: true)
          }
          Text(RegistrySettings.copy("access_agents", "replaceHint"))
            .font(.footnote)
            .foregroundStyle(.secondary)
          Button(moment.plan == "pro" ? RegistryPlans.Paywall.seePro : RegistryPlans.Paywall.seePlus) {
            plansMoment = moment.id
            showingPlans = true
          }
        }
        .padding(.vertical, 2)
      }
    }

    if !sync.signedIn {
      Section {
        Text(RegistrySettings.copy("claude_connector", "signInBody"))
          .font(.callout)
          .foregroundStyle(.secondary)
        SeptenaSignInButton()
      } header: {
        Text(RegistrySettings.copy("claude_connector", "signInHeader"))
      }
    }

    Section {
      ForEach(Self.agentChoices) { choice in
        choiceRow(choice)
      }
      // The lifecycle and sheet hang off one row that always exists, never the ForEach
      // (a modifier on a ForEach runs once per row).
      copyRow(
        title: RegistrySettings.copy("claude_connector", "setupPrompt"),
        subtitle: RegistrySettings.copy("claude_connector", "setupPromptDetail"),
        monospacedSubtitle: false,
        target: .setupPrompt,
        value: Self.setupPrompt
      )
      .task(id: sync.signedIn) {
        if sync.signedIn, AgentRoster.shared.access == nil {
          await AgentRoster.shared.refresh()
        }
      }
      .sheet(isPresented: $showingPlans) {
        SeptenaPlusSheet(upsellID: plansMoment)
      }
      copyRow(
        title: RegistrySettings.copy("claude_connector", "firstPrompt"),
        subtitle: RegistrySettings.copy("claude_connector", "firstPromptDetail"),
        monospacedSubtitle: false,
        target: .starterPrompt,
        value: Self.starterPrompt
      )
    } footer: {
      Text(RegistrySettings.copy("claude_connector", "connectorUrlDetail"))
    }

    Section {
      SeptenaPairingCodeField()
    } header: {
      Text(RegistrySettings.copy("claude_connector", "approveHeader"))
    } footer: {
      Text(RegistrySettings.copy("claude_connector", "footer"))
    }
  }

  /// One connect choice: the provider logo, what to do, and Open (the Claude
  /// directory) or Copy (the server address or a command).
  private func choiceRow(_ choice: RegistryFirstRunChoice) -> some View {
    let opens = choice.action == .openClaudeDirectory
    let target = CopiedTarget.choice(choice.id)
    return HStack(spacing: 12) {
      SeptenaAgentMark(logo: choice.logo)
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(choice.title)
        Text(choice.detail)
          .font(.caption)
          .foregroundStyle(.secondary)
        if choice.action == .copyConnectorUrl {
          Text(Self.connectorURL)
            .font(.caption.monospaced())
            .foregroundStyle(.secondary)
            .textSelection(.enabled)
        }
      }
      Spacer(minLength: 12)
      if opens {
        Button(RegistrySettings.copy("claude_connector", "open")) {
          if let url = URL(string: RegistryFirstRun.claudeDirectoryUrl) { openURL(url) }
        }
      } else {
        Button(copied == target ? RegistrySettings.copy("claude_connector", "copied") : RegistrySettings.copy("claude_connector", "copy")) {
          copyText(choice.value ?? Self.connectorURL, target: target)
        }
      }
    }
  }

  private func copyRow(
    title: String,
    subtitle: String,
    monospacedSubtitle: Bool,
    target: CopiedTarget,
    value: String
  ) -> some View {
    HStack(spacing: 12) {
      VStack(alignment: .leading, spacing: 2) {
        Text(title)
        Text(subtitle)
          .font(monospacedSubtitle ? .caption.monospaced() : .caption)
          .foregroundStyle(.secondary)
          .textSelection(.enabled)
      }
      Spacer(minLength: 12)
      Button(copied == target ? RegistrySettings.copy("claude_connector", "copied") : RegistrySettings.copy("claude_connector", "copy")) {
        copyText(value, target: target)
      }
    }
  }

  private func copyText(_ text: String, target: CopiedTarget) {
    SeptenaClipboard.copy(text)
    copied = target
  }
}

/// Puts text on the system pasteboard, on both platforms.
@MainActor
enum SeptenaClipboard {
  static func copy(_ text: String) {
    #if os(macOS)
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(text, forType: .string)
    #else
    UIPasteboard.general.string = text
    #endif
  }
}

/// The code field for a connection code, on Settings ▸ Agents and in
/// the first run. Continue opens `SeptenaApproveSignInFlow`, which looks the
/// code up and shows who asks before the user approves. `onApproved` runs after
/// an approval of either kind.
struct SeptenaPairingCodeField: View {
  var onApproved: (() -> Void)?
  private var sync: TaskSyncEngine { .shared }
  @State private var pairCode = ""
  @State private var reviewing: ReviewedCode?

  private struct ReviewedCode: Identifiable {
    let code: String
    var id: String { code }
  }

  var body: some View {
    HStack(spacing: 10) {
      TextField(RegistrySettings.copy("claude_connector", "codePlaceholder"), text: $pairCode)
        .font(.body.monospaced())
        .autocorrectionDisabled()
        #if os(macOS)
        .textFieldStyle(.roundedBorder)
        #else
        .textInputAutocapitalization(.characters)
        #endif
        .onSubmit(review)
        .disabled(!sync.signedIn)
      Button(RegistrySettings.copy("sign_in_approval", "continue"), action: review)
        .disabled(!sync.signedIn || SeptenaApproveSignInFlow.normalized(pairCode) == nil)
      #if os(iOS)
      if sync.signedIn {
        SeptenaScanCodeButton { scanned in
          reviewing = ReviewedCode(code: scanned)
        }
        .labelStyle(.iconOnly)
      }
      #endif
    }
    .sheet(item: $reviewing) { reviewed in
      SeptenaApproveSignInFlow(initialCode: reviewed.code) { _ in
        pairCode = ""
        onApproved?()
      }
    }
  }

  private func review() {
    guard sync.signedIn, let code = SeptenaApproveSignInFlow.normalized(pairCode) else { return }
    reviewing = ReviewedCode(code: code)
  }
}
