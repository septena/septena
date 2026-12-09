import SwiftUI

// Local mode (ADR 0077, #1227): Septena with no account on this device. The
// full task app, offline; no sync, no agents, no sharing. The engine already
// runs this way when no one signed in (`TaskSyncEngine.start`, "started
// offline"): every change lands in the local store and the outbox, which
// drains after the first sign-in. That sign-in keeps every local row, because
// the device stores no account id (#575), and settles the starter project
// (`StarterOnSignIn`, #943).
//
// This file holds the calm card that offers a free account. The answer to
// every local-mode moment is an account, not a plan, so it opens the account
// step and never the paywall. Every word comes from `plans.json` `noAccount`.
// Web reference: `web/src/components/LocalModeCard.tsx`.

@MainActor
enum SeptenaLocalMode {
  /// No session, and no account ever signed in here. A device that held an
  /// account keeps that account's sign-in prompts instead.
  static var isOn: Bool {
    let sync = TaskSyncEngine.shared
    return !sync.signedIn && !sync.hadAccount
  }
}

/// The card. `momentID` names a `noAccount.upsells` moment (`local_agent`,
/// `local_device`, `local_share`); nil is Settings ▸ Account's own card.
struct SeptenaLocalModeCard: View {
  var momentID: String?
  @State private var presented: SeptenaSignInPurpose?

  private var moment: RegistryPlanNote? { momentID.flatMap(RegistryPlans.NoAccount.upsell) }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(alignment: .top, spacing: 12) {
        Image(systemName: "person.crop.circle")
          .font(.title2)
          .foregroundStyle(.secondary)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 4) {
          Text(moment?.title ?? RegistryPlans.NoAccount.title).font(.body.weight(.semibold))
          if let moment {
            Text(moment.detail).font(.subheadline).foregroundStyle(.secondary)
          } else {
            Text(RegistryPlans.NoAccount.detail).font(.subheadline).foregroundStyle(.secondary)
            Text(RegistryPlans.NoAccount.missing).font(.subheadline).foregroundStyle(.secondary)
            Text(RegistryPlans.NoAccount.moveNote).font(.subheadline).foregroundStyle(.secondary)
          }
        }
        .fixedSize(horizontal: false, vertical: true)
      }
      HStack(spacing: 12) {
        Button(RegistryPlans.NoAccount.action) { presented = .createAccount }
          .buttonStyle(.borderedProminent)
        Button(RegistryPlans.NoAccount.signIn) { presented = .signIn }
          .buttonStyle(.borderless)
      }
    }
    .padding(.vertical, 2)
    .sheet(isPresented: Binding(get: { presented != nil }, set: { if !$0 { presented = nil } })) {
      SeptenaSignInScreen(purpose: presented ?? .signIn) { presented = nil }
    }
  }
}
