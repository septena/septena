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

  private enum CopiedTarget: Equatable { case url, setupPrompt, starterPrompt }

  private var sync: TaskSyncEngine { .shared }
  @State private var copied: CopiedTarget?
  @State private var showingPlans = false
  @State private var plansMoment: String?
  @Environment(\.openURL) private var openURL
  private static let connectorURL = RegistryFirstRun.connectorUrl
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
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 2) {
          Text(RegistrySettings.copy("claude_connector", "claudeDirectory"))
          Text(RegistrySettings.copy("claude_connector", "claudeDirectoryDetail"))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        Spacer(minLength: 12)
        Button(RegistrySettings.copy("claude_connector", "open")) {
          if let url = URL(string: RegistryFirstRun.claudeDirectoryUrl) { openURL(url) }
        }
      }
      .task(id: sync.signedIn) {
        if sync.signedIn, AgentRoster.shared.access == nil {
          await AgentRoster.shared.refresh()
        }
      }
      .sheet(isPresented: $showingPlans) {
        SeptenaPlusSheet(upsellID: plansMoment)
      }
      copyRow(
        title: RegistrySettings.copy("claude_connector", "connectorUrl"),
        subtitle: Self.connectorURL,
        monospacedSubtitle: true,
        target: .url,
        value: Self.connectorURL
      )
      copyRow(
        title: RegistrySettings.copy("claude_connector", "setupPrompt"),
        subtitle: RegistrySettings.copy("claude_connector", "setupPromptDetail"),
        monospacedSubtitle: false,
        target: .setupPrompt,
        value: Self.setupPrompt
      )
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
