// The plan sheet: the one place in the app that sells Septena Plus
// (docs/SYNC_SUBSCRIPTION_SPEC.md §7.1, ADR 0026, ADR 0093).
//
// It opens only from a tap: "See Plus" on an upsell moment (§3.2), on a
// full agent list, or on Settings ▸ Septena Plus.
// Never on launch, never on a timer. Every word comes from
// `registry/plans.json` (`RegistryPlans`).
//
// The sheet sells one plan (ADR 0093): Plus. No plan picker. It sells in
// context:
// - the moment that opened it comes first, title and detail, so the reader
//   sees why the sheet is there before any price;
// - Plus shows its mark, wordmark and benefits in the premium language
//   (docs/PREMIUM_LANGUAGE.md), one benefit per line;
// - the price comes last, on the purchase buttons, with cancel-anytime and
//   the no-hostage promise under it;
// - the yearly plan carries the stores' free week (ADR 0091 §4): when the
//   store says this person is eligible, a short timeline says what happens
//   today, on the first charge day, and how to pay nothing.
//
// The purchase UI is StoreKit's own `SubscriptionStoreView`: it loads the
// products, the localized prices and the offers, and runs the purchase. Its
// controls are `PlanPriceButtons`, one button per option with the price on
// it. The sheet adds the pitch and the plan states, and hands every result
// to `PlusStore`, which posts it to the server before anything turns on.

import StoreKit
import SwiftUI

struct SeptenaPlusSheet: View {
  /// The upsell moment that opened the sheet (`RegistryPlans.upsell(_:)`).
  var upsellID: String?
  /// Closes the sheet where SwiftUI's `dismiss` does not reach: the AppKit
  /// shell presents it from an `NSHostingController`.
  var onClose: (() -> Void)? = nil

  @Environment(\.dismiss) private var dismiss
  private var status: PlanStatus { .shared }
  private var store: PlusStore { .shared }

  /// The plan the sheet sells: the moment's plan when it is on sale, else
  /// Plus (ADR 0093: only Plus is on sale).
  private var tier: PlanTier { PlanTier.recommended(upsellID: upsellID, status: status) }

  private func close() {
    if let onClose { onClose() } else { dismiss() }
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

  /// The plan the wash wears: the owned plan on a paid account, else the
  /// plan on sale.
  private var washTier: PlanTier {
    if case .plus = status.plan { return status.isPro ? .pro : .plus }
    return tier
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

  /// Every control inside the sheet wears the brand, the purchase buttons
  /// included; the toolbar's close button stays the system's.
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
        // Plus and a Pro grant have everything on sale (ADR 0093): nothing
        // to buy, only where the plan is managed.
        PlusOwnedView(source: source)
      case .free:
        if !status.plusOwnedByAnotherAccount, PlusStore.checkoutAvailable, status.canPurchase {
          storeView
        } else {
          PlusInfoView(upsellID: upsellID, tier: tier)
        }
      case .device, nil:
        PlusInfoView(upsellID: upsellID, tier: tier)
      }
    }
  }

  /// StoreKit's subscription store for Plus, yearly and monthly, with the
  /// pitch on top and one price button per option (`PlanPriceButtons`).
  private var storeView: some View {
    SubscriptionStoreView(productIDs: tier.productIDs) {
      PlanPitch(upsellID: upsellID, tier: tier, showsIntroOffer: true)
    }
    .subscriptionStoreControlStyle(PlanPriceButtons())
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
  }
}

/// The purchase controls of the plan sheet (ADR 0093 §6): one full-width
/// button per subscription option, yearly first and brand-filled, monthly
/// under it, bordered. Each button carries the store's price for its period,
/// with no cents when the price is whole ("€49 a year"). When the store
/// applies a free trial to the yearly option, the button says the price
/// first and the free week after it, so the billed amount is at least as
/// prominent as the trial (App Review 3.1.2(c)). Every word comes from
/// `registry/plans.json`.
struct PlanPriceButtons: SubscriptionStoreControlStyle {
  func makeBody(configuration: Configuration) -> some View {
    VStack(spacing: 10) {
      ForEach(Self.ordered(configuration.options)) { option in
        let yearly = option.subscription.subscription?.subscriptionPeriod.unit == .year
        let button = Button { option.subscribe() } label: {
          Text(Self.label(for: option))
            .font(.body.weight(.semibold))
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, minHeight: 34)
        }
        .controlSize(.large)
        if yearly {
          button.planProminentButton()
        } else {
          button.buttonStyle(.bordered).tint(AppearancePreferences.shared.magicPlusSwiftUIColor)
        }
      }
      // The trust line and Restore sit under the buttons, in the control
      // area. A bottom safe-area inset on the store view draws over a custom
      // control style, and a button in the marketing content takes the
      // store's prominent button style.
      VStack(spacing: 6) {
        PlanTrustLine()
        // A button inside the control style takes the store's prominent
        // style unless it names its own.
        PlusRestoreButton().buttonStyle(.borderless)
      }
      .font(.footnote)
      .foregroundStyle(.secondary)
      .padding(.top, 4)
    }
    .padding(.horizontal)
  }

  /// Yearly first, then monthly, then any other period in the store's order.
  private static func ordered(_ options: [Configuration.Option]) -> [Configuration.Option] {
    func rank(_ option: Configuration.Option) -> Int {
      switch option.subscription.subscription?.subscriptionPeriod.unit {
      case .year: return 0
      case .month: return 1
      default: return 2
      }
    }
    return options.enumerated()
      .sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }
      .map(\.element)
  }

  /// The button's words: the price for the period, and the free week on a
  /// yearly option the store gives a free trial.
  private static func label(for option: Configuration.Option) -> String {
    let product = option.subscription
    let price = price(of: product)
    switch product.subscription?.subscriptionPeriod.unit {
    case .year:
      if option.activeOffer?.paymentMode == .freeTrial {
        return RegistryPlans.IntroOffer.button(price: price)
      }
      return RegistryPlans.Paywall.yearlyButton(price: price)
    case .month:
      return RegistryPlans.Paywall.monthlyButton(price: price)
    default:
      return product.displayPrice
    }
  }

  /// The store's price in the store's currency format, without cents when
  /// the amount is whole (€49, not €49.00). Otherwise the store's own text.
  nonisolated static func price(of product: Product) -> String {
    var amount = product.price
    var whole = Decimal()
    NSDecimalRound(&whole, &amount, 0, .plain)
    guard whole == product.price else { return product.displayPrice }
    return product.price.formatted(product.priceFormatStyle.precision(.fractionLength(0)))
  }
}

/// The top of the sheet, in the order a reader decides: why the sheet
/// opened, then what Plus gives.
private struct PlanPitch: View {
  var upsellID: String?
  var tier: PlanTier
  /// The store view: show the yearly plan's free week when the store says
  /// the person is eligible. The info view cannot ask the store.
  var showsIntroOffer = false
  private var status: PlanStatus { .shared }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      reason
      // The plan: its mark and wordmark, then what it gives, one benefit
      // per line (docs/PREMIUM_LANGUAGE.md).
      PlanHead(tier: tier, line: tier.card?.detail, markSize: 44)
      VStack(alignment: .leading, spacing: 12) {
        ForEach(tier.benefits) { PlanBenefitRow(benefit: $0) }
      }
      if showsIntroOffer {
        IntroOfferTimeline(tier: tier)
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
          .fixedSize(horizontal: false, vertical: true)
      }
    } else {
      // The plan row under this names the plan, so the headline stands
      // alone; a lapsed subscriber still gets the welcome back.
      VStack(alignment: .leading, spacing: 4) {
        if case .free(lapsed: true) = status.plan {
          Text(RegistryPlans.Paywall.welcomeBack).font(.title2.weight(.bold))
        }
        Text(RegistryPlans.headline).font(.title3).foregroundStyle(.secondary)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
  }

}

/// The free week on the plan's yearly price (ADR 0091 §4): the App Store
/// runs it as an introductory offer for new subscribers, and only the
/// store knows who is eligible. Eligible: the first charge day with the
/// yearly price, then the label, today and the last day to cancel. Not
/// eligible, no offer, or the store did not answer: nothing, and the
/// normal price shows. The yearly button already says the trial.
private struct IntroOfferTimeline: View {
  let tier: PlanTier
  @State private var offer: Offer?

  private struct Offer: Equatable {
    let chargeDay: String
    let price: String
  }

  /// The plan's yearly product, the one that carries the free week.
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
    return Offer(chargeDay: charge.formatted(.iso8601.year().month().day()), price: PlanPriceButtons.price(of: product))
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
/// It still shows the same pitch and the plan's prices.
private struct PlusInfoView: View {
  var upsellID: String?
  var tier: PlanTier
  private var status: PlanStatus { .shared }

  /// The Mac download build sells here through web checkout once it opens.
  private var sellsHere: Bool {
    !status.plusOwnedByAnotherAccount && status.plan != .device && status.plan != nil
      && RegistryPlans.checkoutOpen && PlusStore.isDirectDownload
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 20) {
        PlanPitch(upsellID: upsellID, tier: tier)
        if !status.plusOwnedByAnotherAccount {
          VStack(alignment: .leading, spacing: 8) {
            ForEach(tier.prices) { price in
              VStack(alignment: .leading, spacing: 2) {
                Text(price.label).font(.body.weight(price.highlighted ? .semibold : .regular))
                Text(price.detail).font(.subheadline).foregroundStyle(.secondary)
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
            WebCheckoutButtons(tier: tier)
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

  /// One button per price. The one-time pass is not on sale (ADR 0093 §4).
  private var options: [(id: String, label: String, detail: String, highlighted: Bool)] {
    tier.prices.map { (id: $0.id, label: $0.label, detail: $0.detail, highlighted: $0.highlighted) }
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

/// The sheet for an account already on Plus or a Pro grant: where it is
/// managed, and no second purchase (ADR 0026). Both have every limit on
/// sale, so nothing is offered (ADR 0093).
private struct PlusOwnedView: View {
  let source: String

  var body: some View {
    VStack(spacing: 16) {
      PlanMark(tier: PlanStatus.shared.isPro ? .pro : .plus, size: 64)
      PlanWordmark(tier: PlanStatus.shared.isPro ? .pro : .plus)
      Text(line).multilineTextAlignment(.center)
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
