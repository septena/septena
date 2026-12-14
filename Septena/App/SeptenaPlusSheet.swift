// The plan sheet: the one place in the app that sells Septena Plus and Pro
// (docs/SYNC_SUBSCRIPTION_SPEC.md §7.1, ADR 0026, ADR 0059).
//
// It opens only from a tap: "See Plus" on an upsell moment (§3.2), on a
// full agent list, or on Settings ▸ Septena Plus.
// Never on launch, never on a timer. Every word comes from
// `registry/plans.json` (`RegistryPlans`).
//
// The sheet sells in context:
// - the moment that opened it comes first, title and detail, so the reader
//   sees why the sheet is there before any price;
// - it opens on the plan that answers that moment (`upsells[].plan`), and an
//   account on Plus opens on Pro, the plan above it;
// - the picked plan shows its mark, wordmark and benefits in the premium
//   language (docs/PREMIUM_LANGUAGE.md), one benefit per line;
// - the price comes last, from StoreKit, with cancel-anytime and the
//   no-hostage promise under it;
// - the yearly plans carry the stores' free week (ADR 0091 §4): when the
//   store says this person is eligible, a short timeline says what happens
//   today, on the first charge day, and how to pay nothing.
//
// The purchase UI is StoreKit's own `SubscriptionStoreView`: it draws the
// products, the localized prices and periods and the purchase button. The
// sheet adds the pitch and the plan states, and hands every result to
// `PlusStore`, which posts it to the server before anything turns on.

import StoreKit
import SwiftUI

struct SeptenaPlusSheet: View {
  /// The upsell moment that opened the sheet (`RegistryPlans.upsell(_:)`).
  var upsellID: String?
  /// Closes the sheet where SwiftUI's `dismiss` does not reach: the AppKit
  /// shell presents it from an `NSHostingController`.
  var onClose: (() -> Void)? = nil
  /// The plan to open on, when the caller already knows it (a plan card's
  /// button). Else the moment's plan (`PlanTier.recommended`).
  var initialTier: PlanTier? = nil

  @Environment(\.dismiss) private var dismiss
  /// The plan the reader picked; nil until they pick one.
  @State private var picked: PlanTier?
  private var status: PlanStatus { .shared }
  private var store: PlusStore { .shared }

  private func close() {
    if let onClose { onClose() } else { dismiss() }
  }

  /// The plans this account can buy: both, or only Pro for an account on
  /// Plus (an upgrade in the same subscription group).
  private var tiers: [PlanTier] {
    if case .plus = status.plan { return [.pro] }
    return PlanTier.allCases
  }

  /// The picked plan, else the recommended one, limited to `tiers`. The
  /// plan state is read here, on the main actor, not inside the binding.
  private var selection: Binding<PlanTier> {
    let allowed = tiers
    let chosen = picked ?? initialTier ?? PlanTier.recommended(upsellID: upsellID, status: status)
    let tier = allowed.contains(chosen) ? chosen : allowed[0]
    return Binding(get: { tier }, set: { picked = $0 })
  }

  /// An account on Plus through the App Store or a grant can move to Pro
  /// here. Plus bought on Google Play or the web changes plan there, so the
  /// account never pays twice (ADR 0026).
  private var canUpgrade: Bool {
    guard case .plus(_, let source) = status.plan, !status.isPro else { return false }
    guard source == "apple" || source == "grant" else { return false }
    return PlusStore.checkoutAvailable && status.appAccountToken != nil && !status.plusOwnedByAnotherAccount
  }

  var body: some View {
    NavigationStack {
      content
        // The wash covers the whole sheet, under the bar too. The store
        // view draws its own background, so it gets the wash there.
        .background(alignment: .top) { wash }
        #if os(macOS)
        .navigationTitle(status.title)
        #else
        // The pitch names the plan; a bar title would say it twice.
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        #endif
        .toolbar {
          // The one way out: the system close button, top left. StoreKit's
          // own is hidden in `storeView`.
          ToolbarItem(placement: .cancellationAction) {
            Button(role: .close) { close() }
              .keyboardShortcut(.cancelAction)
          }
        }
    }
    #if os(macOS)
    .frame(minWidth: 440, minHeight: 600)
    #endif
    // Again after a sign-in from inside the sheet: the sheet then shows the
    // store.
    .task(id: TaskSyncEngine.shared.signedIn) { await status.refresh() }
    .onDisappear { store.clearOutcome() }
  }

  /// The plan the wash wears: the owned plan when the sheet only shows it,
  /// else the picked one.
  private var washTier: PlanTier {
    if case .plus = status.plan, !canUpgrade { return status.isPro ? .pro : .plus }
    return selection.wrappedValue
  }

  /// The plan's wash, from the top edge of the sheet.
  private var wash: some View {
    VStack(spacing: 0) {
      PlanWash(tier: washTier, height: 360)
      Spacer(minLength: 0)
    }
    .background(.background)
    .ignoresSafeArea()
  }

  /// Every control inside the sheet wears the brand, StoreKit's purchase
  /// button included; the toolbar's "Not now" stays the system's.
  private var content: some View {
    sheetContent.tint(AppearancePreferences.shared.magicPlusSwiftUIColor)
  }

  @ViewBuilder
  private var sheetContent: some View {
    if let outcome = store.outcome {
      PlusOutcomeView(outcome: outcome) { close() }
    } else {
      switch status.plan {
      case .plus(_, let source):
        if canUpgrade {
          storeView(upgrade: true)
        } else {
          PlusOwnedView(source: source)
        }
      case .free:
        if !status.plusOwnedByAnotherAccount, PlusStore.checkoutAvailable, status.canPurchase {
          storeView(upgrade: false)
        } else {
          PlusInfoView(upsellID: upsellID, tiers: tiers, selection: selection)
        }
      case .device, nil:
        PlusInfoView(upsellID: upsellID, tiers: tiers, selection: selection)
      }
    }
  }

  /// StoreKit's subscription store for the picked plan, with the pitch on
  /// top. It is rebuilt when the plan changes, so it lists only that plan's
  /// two prices. For Plus (non-upgrade), the pitch also includes a compact
  /// StoreKit ProductView for the one-time Plus pass (ADR 0088).
  private func storeView(upgrade: Bool) -> some View {
    SubscriptionStoreView(productIDs: selection.wrappedValue.productIDs) {
      PlanPitch(
        upsellID: upsellID,
        tiers: tiers,
        selection: selection,
        upgrade: upgrade && status.hasAppleSubscription,
        upgradeFromPass: upgrade && !status.hasAppleSubscription && status.hasPlusPass,
        showPassStore: !upgrade && selection.wrappedValue == .plus,
        showsIntroOffer: true
      )
    }
    .id(selection.wrappedValue)
    .subscriptionStoreControlStyle(.picker)
    // The billed price on the button: Apple wants it more prominent than
    // the free week (3.1.2(c); playbooks growth/paywall-conversion §11).
    .subscriptionStoreButtonLabel(.multiline.price)
    // Restore goes through PlusStore, which posts every transaction to the
    // server; StoreKit's own button would only sync with the App Store.
    .storeButton(.hidden, for: .restorePurchases)
    .storeButton(.hidden, for: .cancellation)
    .containerBackground(for: .subscriptionStoreFullHeight) { wash }
    .storeButton(.visible, for: .policies)
    .subscriptionStorePolicyDestination(url: RegistryPlans.termsURL, for: .termsOfService)
    .subscriptionStorePolicyDestination(url: RegistryPlans.privacyURL, for: .privacyPolicy)
    .inAppPurchaseOptions { _ in await PlusStore.shared.purchaseOptions() }
    .onInAppPurchaseCompletion { _, result in await PlusStore.shared.handle(result) }
    .safeAreaInset(edge: .bottom) {
      VStack(spacing: 6) {
        PlanTrustLine()
        PlusRestoreButton()
      }
      .font(.footnote)
      .foregroundStyle(.secondary)
      .padding(.bottom, 8)
    }
  }
}

/// The top of the sheet, in the order a reader decides: why the sheet
/// opened, which plan, what that plan changes for this account.
private struct PlanPitch: View {
  var upsellID: String?
  var tiers: [PlanTier]
  @Binding var selection: PlanTier
  var upgrade = false
  var upgradeFromPass = false
  var showPassStore = false
  /// The store view: show the yearly plan's free week when the store says
  /// the person is eligible. The info view cannot ask the store.
  var showsIntroOffer = false
  private var status: PlanStatus { .shared }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      reason
      if tiers.count > 1 {
        // Each plan with its own mark, as two chips: a segmented picker
        // draws text or an image, never both.
        HStack(spacing: 8) {
          ForEach(tiers) { tier in
            SelectableChip(isSelected: selection == tier, tint: AppearancePreferences.shared.magicPlusSwiftUIColor,
                           fillsWidth: true, onCanvas: true, action: { selection = tier }) {
              HStack(spacing: 6) {
                PlanMark(tier: tier, size: 20)
                Text(tier.title)
              }
            }
          }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(RegistryPlans.Paywall.choosePlan)
      }
      // The picked plan: its mark and wordmark, then what it gives, one
      // benefit per line (docs/PREMIUM_LANGUAGE.md).
      PlanHead(tier: selection, line: selection.card?.detail, markSize: 44)
      VStack(alignment: .leading, spacing: 12) {
        ForEach(selection.benefits) { PlanBenefitRow(benefit: $0) }
      }
      if showsIntroOffer {
        IntroOfferTimeline(tier: selection)
      }
      if showPassStore {
        Divider()
        VStack(alignment: .leading, spacing: 8) {
          Text(RegistryPlans.pass.title).font(.subheadline.weight(.semibold))
          Text(RegistryPlans.pass.rateDetail).font(.footnote).foregroundStyle(.secondary)
          ProductView(id: RegistryPlans.pass.productId)
            .productViewStyle(.compact)
            .inAppPurchaseOptions { _ in await PlusStore.shared.purchaseOptions() }
            .onInAppPurchaseCompletion { _, result in await PlusStore.shared.handle(result) }
        }
      }
      if upgrade {
        Text(RegistryPlans.Paywall.upgradeNote).font(.footnote).foregroundStyle(.secondary)
      } else if upgradeFromPass {
        Text(RegistryPlans.Paywall.upgradeFromPassNote).font(.footnote).foregroundStyle(.secondary)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding()
  }

  /// Why the sheet is open: the moment, else the plan ladder's headline.
  @ViewBuilder
  private var reason: some View {
    if let id = upsellID, let moment = RegistryPlans.upsell(id) {
      VStack(alignment: .leading, spacing: 4) {
        Text(moment.title).font(.title3.weight(.semibold))
        Text(moment.detail).foregroundStyle(.secondary)
      }
    } else {
      VStack(alignment: .leading, spacing: 4) {
        Text(title).font(.title2.weight(.bold))
        Text(RegistryPlans.headline).font(.title3).foregroundStyle(.secondary)
      }
    }
  }

  private var title: String {
    if case .free(lapsed: true) = status.plan { return RegistryPlans.Paywall.welcomeBack }
    return RegistryPlans.name
  }
}

/// The free week on the picked plan's yearly price (ADR 0091 §4): the App
/// Store runs it as an introductory offer for new subscribers, and only the
/// store knows who is eligible. Eligible: the label, then today, the first
/// charge day with the yearly price, and the last day to cancel. Not
/// eligible, no offer, or the store did not answer: nothing, and the
/// normal price shows. StoreKit's own button already says the trial.
private struct IntroOfferTimeline: View {
  let tier: PlanTier
  @State private var offer: Offer?

  private struct Offer: Equatable {
    let chargeDay: String
    let price: String
  }

  /// The tier's yearly product, the one that carries the free week.
  private var yearlyProductID: String? {
    tier.prices.first { RegistryPlans.IntroOffer.priceIDs.contains($0.id) }?.productId
  }

  var body: some View {
    // A VStack, not a Group: `.task` must run while the timeline is empty.
    VStack(alignment: .leading, spacing: 4) {
      if let offer {
        // The billed amount leads; the free week stays smaller (3.1.2(c)).
        Text(RegistryPlans.IntroOffer.charge(date: offer.chargeDay, price: offer.price))
          .font(.subheadline.weight(.semibold))
        Text(RegistryPlans.IntroOffer.label).foregroundStyle(.secondary)
        Text(RegistryPlans.IntroOffer.today).foregroundStyle(.secondary)
        Text(RegistryPlans.IntroOffer.cancelBy(date: offer.chargeDay)).foregroundStyle(.secondary)
      }
    }
    .font(.footnote)
    .frame(maxWidth: .infinity, alignment: .leading)
    .task(id: yearlyProductID) { offer = await Self.load(yearlyProductID) }
  }

  private static func load(_ productID: String?) async -> Offer? {
    guard let productID,
          let product = try? await Product.products(for: [productID]).first,
          let subscription = product.subscription,
          let intro = subscription.introductoryOffer,
          intro.paymentMode == .freeTrial,
          await subscription.isEligibleForIntroOffer
    else { return nil }
    let unit = intro.period.unit
    let component: Calendar.Component
    if unit == .day { component = .day }
    else if unit == .week { component = .weekOfYear }
    else if unit == .month { component = .month }
    else { component = .year }
    // The store charges on the real clock, so this reads `Date()`, not the
    // debug day travel of `DayClock`.
    guard let charge = Calendar.current.date(
      byAdding: component, value: intro.period.value * max(intro.periodCount, 1), to: Date()
    ) else { return nil }
    // Dates are ISO 8601 everywhere (house rule).
    return Offer(chargeDay: charge.formatted(.iso8601.year().month().day()), price: product.displayPrice)
  }
}

/// The reassurance under the price: cancel at any time, and nothing is held
/// back when a plan ends (`promises`). The cancel line shows only where the
/// sheet can sell: with checkout closed there is nothing to cancel (#1592).
private struct PlanTrustLine: View {
  var showsCancel = true

  var body: some View {
    VStack(spacing: 2) {
      if showsCancel { Text(RegistryPlans.Paywall.cancelNote) }
      if let promise = RegistryPlans.promises.first(where: { $0.id == "no_hostage" }) {
        Text(promise.title)
      }
    }
    .multilineTextAlignment(.center)
  }
}

/// The Terms of Use and Privacy Policy links. Every plan screen shows them,
/// whether or not it can sell (App Review 3.1.2, #1592).
struct PlanPolicyLinks: View {
  var body: some View {
    HStack(spacing: 12) {
      Link(RegistrySignIn.Copy.termsLabel, destination: RegistryPlans.termsURL)
      Link(RegistrySignIn.Copy.privacyLabel, destination: RegistryPlans.privacyURL)
    }
    .font(.footnote)
  }
}

/// The sheet when it cannot sell here: signed out (a free account comes first),
/// this Apple ID's Plus belongs to another Septena account (spec §6.4
/// finding 7), the Mac download build (#683), or before checkout opens.
/// It still shows the same pitch and the picked plan's prices.
private struct PlusInfoView: View {
  var upsellID: String?
  var tiers: [PlanTier]
  @Binding var selection: PlanTier
  private var status: PlanStatus { .shared }

  init(upsellID: String?, tiers: [PlanTier], selection: Binding<PlanTier>) {
    self.upsellID = upsellID
    self.tiers = tiers
    self._selection = selection
  }

  /// The Mac download build sells here through web checkout once it opens.
  private var sellsHere: Bool {
    !status.plusOwnedByAnotherAccount && status.plan != .device && status.plan != nil
      && RegistryPlans.checkoutOpen && PlusStore.isDirectDownload
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 20) {
        PlanPitch(upsellID: upsellID, tiers: tiers, selection: $selection)
        if !status.plusOwnedByAnotherAccount {
          VStack(alignment: .leading, spacing: 8) {
            ForEach(selection.prices) { price in
              VStack(alignment: .leading, spacing: 2) {
                Text(price.label).font(.body.weight(price.highlighted ? .semibold : .regular))
                Text(price.detail).font(.subheadline).foregroundStyle(.secondary)
              }
            }
            if selection == .plus {
              VStack(alignment: .leading, spacing: 2) {
                Text(RegistryPlans.pass.label).font(.body)
                Text(RegistryPlans.pass.rateDetail).font(.subheadline).foregroundStyle(.secondary)
              }
            }
          }
          .padding(.horizontal)
        }
        VStack(alignment: .leading, spacing: 10) {
          if status.plusOwnedByAnotherAccount {
            Text(RegistryPlans.Paywall.ownedOtherAccount)
          } else if status.plan == .device || status.plan == nil {
            Text(RegistryPlans.NoAccount.action).font(.headline)
            Text(RegistryPlans.NoAccount.missing).font(.subheadline).foregroundStyle(.secondary)
            SeptenaSignInButton()
          } else if sellsHere {
            WebCheckoutButtons(tier: selection)
          } else {
            Text(RegistryPlans.checkoutNotice).font(.subheadline).foregroundStyle(.secondary)
          }
          PlanTrustLine(showsCancel: sellsHere).font(.footnote).foregroundStyle(.secondary)
            .frame(maxWidth: .infinity)
          // Every plan screen links the terms and the privacy policy, also
          // while checkout is closed (App Review 3.1.2, #1592).
          PlanPolicyLinks().frame(maxWidth: .infinity)
        }
        .padding(.horizontal)
      }
      .padding(.bottom)
    }
  }
}

/// The Mac download build sells through web checkout (#683, #43): each
/// price opens the server's checkout link in the browser. StoreKit cannot
/// buy outside the Mac App Store, and Apple's rules do not apply to a build
/// outside the store. The plan turns on through the RevenueCat webhook; on
/// return to the app the plan is pulled again.
private struct WebCheckoutButtons: View {
  let tier: PlanTier
  @Environment(\.openURL) private var openURL
  @State private var busy: String?
  @State private var note: String?

  private var options: [(id: String, label: String, detail: String, highlighted: Bool)] {
    var list = tier.prices.map { (id: $0.id, label: $0.label, detail: $0.detail, highlighted: $0.highlighted) }
    if tier == .plus {
      list.append((id: RegistryPlans.pass.id, label: RegistryPlans.pass.action, detail: RegistryPlans.pass.label, highlighted: false))
    }
    return list
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ForEach(options, id: \.id) { option in
        Button {
          Task { await buy(option.id) }
        } label: {
          VStack(alignment: .leading, spacing: 2) {
            Text(option.label).font(.body.weight(.semibold))
            Text(option.detail).font(.subheadline)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(.bordered)
        .tint(option.highlighted ? AppearancePreferences.shared.magicPlusSwiftUIColor : nil)
        .disabled(busy != nil)
      }
      if let note {
        Text(note).font(.subheadline).foregroundStyle(.secondary)
      }
      Text(RegistryPlans.priceFootnote).font(.footnote).foregroundStyle(.secondary)
    }
    #if os(macOS)
    .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
      Task {
        _ = try? await TaskBackendClient.shared.syncRevenueCatEntitlement()
        await PlanStatus.shared.refresh()
      }
    }
    #endif
  }

  @MainActor
  private func buy(_ priceID: String) async {
    busy = priceID
    note = nil
    defer { busy = nil }
    do {
      openURL(try await TaskBackendClient.shared.webCheckoutURL(price: priceID))
    } catch TaskBackendError.http(_, "owned_elsewhere") {
      note = RegistryPlans.Paywall.upgradeElsewhere
    } catch TaskBackendError.http(_, "owned_web") {
      if let portal = try? await TaskBackendClient.shared.webManageURL() {
        openURL(portal)
      } else {
        note = RegistryPlans.Paywall.failed
      }
    } catch {
      note = RegistryPlans.Paywall.failed
    }
  }
}

/// The sheet for an account already on Plus: where it is managed, and no
/// second purchase (ADR 0026).
private struct PlusOwnedView: View {
  let source: String

  var body: some View {
    VStack(spacing: 16) {
      PlanMark(tier: PlanStatus.shared.isPro ? .pro : .plus, size: 64)
      PlanWordmark(tier: PlanStatus.shared.isPro ? .pro : .plus)
      Text(line).multilineTextAlignment(.center)
      // Plus bought on Google Play or the web moves to Pro where it was
      // bought (ADR 0026: no second purchase for the same account).
      if !PlanStatus.shared.isPro, source == "google" || source == "stripe" {
        Text(RegistryPlans.Paywall.upgradeElsewhere)
          .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
      }
      // A grant can sit on top of a paid App Store subscription (Pro on a
      // paid Plus). The subscription still renews, so Manage stays here. A
      // one-time Plus pass has no recurring subscription to manage.
      if PlanStatus.shared.hasAppleSubscription {
        ManageSubscriptionButton().planProminentButton()
      }
      PlusRestoreButton().font(.footnote)
    }
    .padding()
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private var line: String {
    switch source {
    case "apple": return RegistryPlans.Paywall.ownedApple
    case "stripe": return RegistryPlans.Paywall.ownedWeb
    case "google": return RegistryPlans.Paywall.ownedGoogle
    default: return PlanStatus.shared.isPro ? RegistryPlans.Paywall.ownedGrantPro : RegistryPlans.Paywall.ownedGrant
    }
  }
}

/// Manage Subscription for an App Store subscription: the system sheet on
/// iOS, the App Store's subscriptions page on macOS (it has no sheet).
struct ManageSubscriptionButton: View {
  @State private var managing = false

  var body: some View {
    #if os(iOS)
    Button(RegistryPlans.Action.manage) { managing = true }
      .manageSubscriptionsSheet(isPresented: $managing)
    #else
    Link(RegistryPlans.Action.manage, destination: URL(string: "macappstores://apps.apple.com/account/subscriptions")!)
    #endif
  }
}

/// What happened after the purchase.
private struct PlusOutcomeView: View {
  let outcome: PlusStore.Outcome
  let done: () -> Void

  var body: some View {
    VStack(spacing: 16) {
      Image(systemName: symbol).font(.largeTitle).foregroundStyle(.tint)
      Text(line).multilineTextAlignment(.center)
      if outcome == .failed {
        Button(RegistryPlans.Action.subscribe) { PlusStore.shared.clearOutcome() }
      } else {
        Button(RegistryPlans.Paywall.done, action: done).planProminentButton()
      }
    }
    .padding()
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private var line: String {
    switch outcome {
    case .success: return RegistryPlans.Paywall.success
    case .pending: return RegistryPlans.Paywall.pending
    case .serverRetry: return RegistryPlans.Paywall.serverRetry
    case .failed: return RegistryPlans.Paywall.failed
    }
  }

  private var symbol: String {
    switch outcome {
    case .success: return "checkmark.circle.fill"
    case .pending, .serverRetry: return "clock"
    case .failed: return "exclamationmark.circle"
    }
  }
}

/// Restore Purchases, through `PlusStore` so the server sees every
/// transaction.
private struct PlusRestoreButton: View {
  var body: some View {
    Button(RegistryPlans.Action.restore) {
      Task { await PlusStore.shared.restore() }
    }
    .disabled(PlusStore.shared.restoring || !TaskBackendClient.hasSession)
  }
}

#if os(macOS)
import AppKit

extension SeptenaPlusSheet {
  /// Presents the sheet from the AppKit shell (an `NSViewController`), for
  /// an upsell moment. Marks the moment seen first: opening the sheet from
  /// the moment counts as seeing it (spec §7.1).
  @MainActor
  static func present(upsellID: String, from presenter: NSViewController) {
    TaskNotices.markUpsellSeen(upsellID)
    var host: NSHostingController<AnyView>?
    let sheet = SeptenaPlusSheet(upsellID: upsellID, onClose: { [weak presenter] in
      if let host { presenter?.dismiss(host) }
    })
    let controller = NSHostingController(rootView: AnyView(sheet))
    host = controller
    presenter.presentAsSheet(controller)
  }
}
#endif
