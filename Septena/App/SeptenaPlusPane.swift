// Settings ▸ Account ▸ Septena Plus (ADR 0010, ADR 0023).
//
// Renders `registry/plans.json` through `RegistryPlans`, the same source as
// the site's /pricing page, so the two never disagree. The pane shows the
// account's plan as the server reports it (`PlanStatus`) and what it
// includes, then the plan on sale above it (Plus, ADR 0093), in the premium
// language (docs/PREMIUM_LANGUAGE.md). It sells nothing itself: the plan's
// button opens the plan sheet (`SeptenaPlusSheet`, spec §7.1).

import SwiftUI

struct SeptenaPlusPane: View {
  private var status: PlanStatus { .shared }
  @State private var showingSheet = false

  var body: some View {
    Form {
      Section {
        ZStack(alignment: .topLeading) {
          PlanWash(tier: currentTier ?? .plus, height: 150)
          Group {
            if let current = currentTier {
              PlanHead(tier: current, line: headLine(current))
                .padding(.vertical, 6)
            } else {
              VStack(alignment: .leading, spacing: 6) {
                Text(RegistryPlans.headline).font(.title2.weight(.bold))
                Text(RegistryPlans.subhead).foregroundStyle(.secondary)
              }
              .padding(.vertical, 4)
            }
          }
          .padding(16)
        }
        .listRowInsets(EdgeInsets())
        if currentTier == nil, let line = status.statusLine {
          LabeledContent(RegistryPlans.Copy.yourPlan) { Text(line).foregroundStyle(.secondary) }
        }
        if status.hasAppleSubscription {
          ManageSubscriptionButton()
        }
      }

      // What the account has: its plan's benefits, the same rows the sheet
      // and onboarding draw (docs/PREMIUM_LANGUAGE.md).
      if let current = currentTier {
        Section(RegistryPlans.Paywall.yourPlanIncludes) {
          ForEach(current.benefits) { PlanBenefitRow(benefit: $0).padding(.vertical, 2) }
        }
      }

      // The plan on sale above the account's: Plus on a free account,
      // nothing on Plus or a Pro grant (ADR 0093). Head, benefits, price,
      // one button into the sheet.
      ForEach(tiersAbove) { tier in
        Section {
          ZStack(alignment: .topLeading) {
            PlanWash(tier: tier, height: 110)
            PlanHead(tier: tier, line: tier.card?.detail, markSize: 44)
              .padding(16)
          }
          .listRowInsets(EdgeInsets())
          ForEach(tier.benefits) { PlanBenefitRow(benefit: $0).padding(.vertical, 2) }
          PlanPriceLine(tier: tier)
          Button(RegistryPlans.Paywall.seePlus) { showingSheet = true }
          .fontWeight(.semibold)
          .tint(AppearancePreferences.shared.magicPlusSwiftUIColor)
        } footer: {
          if tier == tiersAbove.last {
            Text(RegistryPlans.checkoutOpen ? RegistryPlans.priceFootnote : RegistryPlans.checkoutNotice)
          }
        }
      }

      if status.plan == .device {
        Section {
          Label {
            Text(RegistryPlans.NoAccount.action)
            Text(RegistryPlans.NoAccount.missing)
          } icon: {
            PlanMark(tier: .plus, size: 28)
          }
        }
      }

      // The full table lives on the website, where it has room; the app
      // shows benefits, never a truncated grid.
      Section {
        Link(RegistryPlans.Paywall.compareAll, destination: RegistryPlans.compareURL)
      } footer: {
        VStack(alignment: .leading, spacing: 6) {
          // "Cancel at any time" waits for checkout: before it opens there
          // is nothing to cancel (#1592).
          ForEach(RegistryPlans.promises.filter { RegistryPlans.checkoutOpen || $0.id != "cancel" }) { promise in
            Label(promise.title, systemImage: "checkmark")
          }
          PlanPolicyLinks().padding(.top, 4)
        }
        .padding(.top, 8)
      }
    }
    .formStyle(.grouped)
    .navigationTitle(status.title)
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .task { await PlanStatus.shared.refresh() }
    .sheet(isPresented: $showingSheet) { SeptenaPlusSheet() }
  }

  /// The line under the account's wordmark: its date ("Plus through …"), or the plan's card line when the status would
  /// only repeat the plan's name.
  private func headLine(_ tier: PlanTier) -> String? {
    guard let line = status.statusLine, line != tier.title else { return tier.card?.detail }
    return line
  }

  /// The account's paid plan: Pro, Plus (bought or given), else nil.
  private var currentTier: PlanTier? {
    if status.isPro { return .pro }
    switch status.plan {
    case .plus: return .plus
    default: return nil
    }
  }

  /// The plans on sale above the account's (`PlanTier.forSale`).
  private var tiersAbove: [PlanTier] { PlanTier.forSale(to: status) }
}

/// The plan's price in one line: the highlighted price strong, the other
/// after it.
private struct PlanPriceLine: View {
  let tier: PlanTier

  var body: some View {
    let main = tier.prices.first(where: \.highlighted) ?? tier.prices.first
    VStack(alignment: .leading, spacing: 2) {
      if let main {
        Text(main.label).font(.headline)
        Text(main.detail).font(.subheadline).foregroundStyle(.secondary)
      }
      ForEach(tier.prices.filter { $0.id != main?.id }) { other in
        Text(other.label).font(.subheadline).foregroundStyle(.secondary)
      }
    }
    .fixedSize(horizontal: false, vertical: true)
  }
}
