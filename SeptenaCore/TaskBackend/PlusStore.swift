// Septena Plus purchases through the App Store (spec §5, §7.1, ADR 0026,
// ADR 0060).
//
// The app never decides access. StoreKit 2 drives purchases natively while
// RevenueCat SDK v5 observes (`purchasesAreCompletedBy: .myApp`) keyed by the
// Septena user id (`u_...`). Every verified transaction is verified by our
// backend (`POST /v1/entitlement/apple`), recorded in RevenueCat
// (`recordPurchase` / `syncPurchases`), and reconciled via
// `POST /v1/entitlement/revenuecat/sync` when needed.
//
// A transaction is finished only after the server answered for it. A
// network failure keeps it unfinished, and StoreKit hands it back on the
// next launch, so the user never pays twice for a purchase the server missed.

import Foundation
import Observation
#if REVENUECAT
import RevenueCat
#endif
import StoreKit

@MainActor
@Observable
final class PlusStore {
  static let shared = PlusStore()

  /// What the sheet shows after a purchase (registry `paywall` copy).
  enum Outcome: Equatable {
    /// The server recorded it. Plus is on.
    case success
    /// Ask to Buy or a bank check: StoreKit reports the result later.
    case pending
    /// StoreKit charged, the server could not be reached. The listener
    /// retries until it answers.
    case serverRetry
    /// StoreKit failed or the server refused the transaction.
    case failed
  }

  private(set) var outcome: Outcome?
  private(set) var restoring = false
  private var listener: Task<Void, Never>?
  private var identifiedRevenueCatUserID: String?

  private init() {}

  /// Every product the app accepts, from `registry/plans.json`: Plus, and
  /// the dormant Pro and one-time pass (ADR 0093). The sheet sells only what
  /// is on sale (`PlanTier.onSale`), but a restore or an old purchase of a
  /// dormant product must still reach the server.
  static var productIDs: [String] { PlanTier.allCases.flatMap(\.productIDs) + [RegistryPlans.pass.productId] }

  /// True when Xcode launched the app with local `Config/Septena.storekit`.
  static var isLocalStoreKitTest: Bool {
    ProcessInfo.processInfo.environment["SEPTENA_STOREKIT_TEST"] == "1"
  }

  /// Public RevenueCat Apple SDK key injected into Info.plist on App Store builds.
  static var revenueCatAPIKey: String? {
    Bundle.main.object(forInfoDictionaryKey: "RevenueCatAppleAPIKey") as? String
  }

  /// The sheet offers a purchase when checkout is open on a build the App
  /// Store sold, or in a run Xcode launched with the `Septena` scheme, where
  /// `Config/Septena.storekit` stands in for App Store Connect (the scheme
  /// sets `SEPTENA_STOREKIT_TEST`). The Mac sells through the Mac App Store
  /// like the iPhone (ADR 0026).
  static var checkoutAvailable: Bool {
    if isLocalStoreKitTest { return true }
    return RegistryPlans.checkoutOpen && !isDirectDownload
  }

  /// The Mac download from GitHub (Developer ID, Sparkle updates): it has
  /// no App Store receipt, so StoreKit cannot complete a purchase there
  /// (#683). It signs in to the same account and gets the account's plan,
  /// wherever the plan was bought, and sells through web checkout in the
  /// browser once checkout opens (`SeptenaPlusSheet`). The Mac App Store
  /// build drops Sparkle and its feed key (#266).
  static var isDirectDownload: Bool {
    #if os(macOS)
    guard Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") != nil else { return false }
    guard let receipt = Bundle.main.appStoreReceiptURL else { return true }
    return !FileManager.default.fileExists(atPath: receipt.path)
    #else
    return false
    #endif
  }

  /// Configures RevenueCat in observer mode for a signed-in user, switches
  /// user identity, or logs out when signed out (ADR 0060, #726).
  func identify(userID: String?) async {
    #if REVENUECAT
    guard let rawUserID = userID?.trimmingCharacters(in: .whitespacesAndNewlines), !rawUserID.isEmpty else {
      identifiedRevenueCatUserID = nil
      if Purchases.isConfigured && !Purchases.shared.isAnonymous {
        _ = try? await Purchases.shared.logOut()
      }
      return
    }
    guard PlusRevenueCatPolicy.shouldConfigure(
      apiKey: Self.revenueCatAPIKey,
      userID: rawUserID,
      isDirectDownload: Self.isDirectDownload,
      isLocalStoreKitTest: Self.isLocalStoreKitTest
    ), let apiKey = PlusRevenueCatPolicy.validAPIKey(Self.revenueCatAPIKey) else {
      return
    }
    if !Purchases.isConfigured {
      #if DEBUG
      Purchases.logLevel = .debug
      #else
      Purchases.logLevel = .warn
      #endif
      Purchases.configure(
        with: .builder(withAPIKey: apiKey)
          .with(appUserID: rawUserID)
          .with(purchasesAreCompletedBy: .myApp, storeKitVersion: .storeKit2)
          .build()
      )
      identifiedRevenueCatUserID = rawUserID
    } else if identifiedRevenueCatUserID != rawUserID {
      _ = try? await Purchases.shared.logIn(rawUserID)
      identifiedRevenueCatUserID = rawUserID
    }
    #endif
  }

  /// Starts the transaction listener once per process. Call at launch.
  func start() {
    guard listener == nil else { return }
    listener = Task { [weak self] in
      // A purchase the server missed on an earlier run, then everything new.
      for await result in StoreKit.Transaction.unfinished { await self?.deliver(result) }
      for await result in StoreKit.Transaction.updates { await self?.deliver(result) }
    }
  }

  /// The options every purchase carries: the account's token, so the
  /// transaction belongs to the account, not to the device (spec §5).
  func purchaseOptions() -> Set<StoreKit.Product.PurchaseOption> {
    guard let token = PlanStatus.shared.appAccountToken else { return [] }
    return [.appAccountToken(token)]
  }

  func clearOutcome() { outcome = nil }

  /// The result of a purchase the Plus sheet started.
  func handle(_ result: Result<StoreKit.Product.PurchaseResult, Error>) async {
    switch result {
    case .success(let purchaseResult):
      switch purchaseResult {
      case .success(let verification):
        await identify(userID: PlanStatus.shared.userID)
        let rcRecorded = await recordWithRevenueCatIfAllowed(purchaseResult, verification: verification)
        switch await deliver(verification, revenueCatRecorded: rcRecorded) {
        case .recorded: outcome = .success
        case .retryLater: outcome = .serverRetry
        case .refused:
          // If StoreKit holds Plus for another Septena account, leave outcome
          // clear so the sheet shows the wrong-account message instead of a
          // generic failure (spec §6.4 finding 7).
          outcome = PlanStatus.shared.plusOwnedByAnotherAccount ? nil : .failed
        }
      case .pending:
        outcome = .pending
      case .userCancelled:
        outcome = nil
      @unknown default:
        outcome = nil
      }
    case .failure:
      outcome = .failed
    }
  }

  /// Restore Purchases: asks the App Store for the account's transactions,
  /// posts each current one to the server, and reconciles with RevenueCat.
  func restore() async {
    restoring = true
    defer { restoring = false }
    try? await AppStore.sync()
    for await result in StoreKit.Transaction.currentEntitlements { await deliver(result) }
    await PlanStatus.shared.refresh()
    if TaskBackendClient.hasSession && !PlanStatus.shared.plusOwnedByAnotherAccount {
      await identify(userID: PlanStatus.shared.userID)
      await syncRevenueCatPurchasesIfConfigured()
      _ = try? await TaskBackendClient.shared.syncRevenueCatEntitlement()
      await PlanStatus.shared.refresh()
    }
  }

  private enum Delivery { case recorded, retryLater, refused }

  private func recordWithRevenueCatIfAllowed(
    _ purchaseResult: StoreKit.Product.PurchaseResult,
    verification: StoreKit.VerificationResult<StoreKit.Transaction>
  ) async -> Bool {
    #if REVENUECAT
    guard Purchases.isConfigured, case .verified(let tx) = verification else { return false }
    guard PlusRevenueCatPolicy.shouldForwardTransaction(
      productID: tx.productID,
      plusProductIDs: Self.productIDs,
      transactionAccountToken: tx.appAccountToken,
      currentAccountToken: PlanStatus.shared.appAccountToken
    ) else {
      return false
    }
    do {
      _ = try await Purchases.shared.recordPurchase(purchaseResult)
      return true
    } catch {
      return false
    }
    #else
    return false
    #endif
  }

  @discardableResult
  private func syncRevenueCatPurchasesIfConfigured() async -> Bool {
    #if REVENUECAT
    guard Purchases.isConfigured else { return false }
    do {
      _ = try await Purchases.shared.syncPurchases()
      return true
    } catch {
      return false
    }
    #else
    return false
    #endif
  }

  /// Posts one transaction to the server and finishes it once the server
  /// has answered for good.
  @discardableResult
  private func deliver(_ result: StoreKit.VerificationResult<StoreKit.Transaction>, revenueCatRecorded: Bool = false) async -> Delivery {
    // StoreKit could not verify it on the device: never grant, never post.
    guard case .verified(let transaction) = result else { return .refused }
    guard Self.productIDs.contains(transaction.productID) else { return .refused }
    // Signed out: keep it. It is posted after the next sign-in.
    guard TaskBackendClient.hasSession else { return .retryLater }

    var syncedWithRevenueCat = revenueCatRecorded
    let canForwardToRevenueCat = PlusRevenueCatPolicy.shouldForwardTransaction(
      productID: transaction.productID,
      plusProductIDs: Self.productIDs,
      transactionAccountToken: transaction.appAccountToken,
      currentAccountToken: PlanStatus.shared.appAccountToken
    )
    if canForwardToRevenueCat && !syncedWithRevenueCat {
      await identify(userID: PlanStatus.shared.userID)
    }

    var appleStatus: Int?
    do {
      let status = try await TaskBackendClient.shared.postAppleTransaction(signedTransaction: result.jwsRepresentation)
      appleStatus = status
      switch status {
      case 200:
        if canForwardToRevenueCat && !syncedWithRevenueCat {
          syncedWithRevenueCat = await syncRevenueCatPurchasesIfConfigured()
        }
        await transaction.finish()
        await PlanStatus.shared.refresh()
        if canForwardToRevenueCat && !syncedWithRevenueCat {
          await syncRevenueCatPurchasesIfConfigured()
        }
        return .recorded
      case 403:
        await transaction.finish()
        await PlanStatus.shared.refresh()
        return .refused
      case 400, 422:
        // The server will never accept this one (bad signature, a product it
        // does not sell). Finishing it does not end the subscription; it stops
        // StoreKit from handing it back forever.
        await transaction.finish()
        return .refused
      default:
        break
      }
    } catch {
      appleStatus = nil
    }

    if PlusRevenueCatPolicy.shouldFallbackToServerSync(appleStatus: appleStatus, revenueCatRecorded: revenueCatRecorded) {
      if let rcStatus = try? await TaskBackendClient.shared.syncRevenueCatEntitlement(), rcStatus == 200 {
        await transaction.finish()
        await PlanStatus.shared.refresh()
        return .recorded
      }
    }
    return .retryLater
  }
}

/// The paid plan levels. Only Plus is on sale (ADR 0093, `plans.json`
/// `onSale`); Pro is dormant with Plus's limits, so a Pro grant keeps
/// working and shows its own name. Words, prices and rows come from
/// `registry/plans.json`.
enum PlanTier: String, CaseIterable, Identifiable, Sendable {
  case plus, pro

  var id: String { rawValue }

  /// The plan's short name ("Plus", "Pro").
  var title: String {
    switch self {
    case .plus: return RegistryPlans.shortName
    case .pro: return RegistryPlans.proName
    }
  }

  var card: RegistryPlanCard? {
    switch self {
    case .plus: return RegistryPlans.card("plus")
    case .pro: return RegistryPlans.proCard
    }
  }

  var prices: [RegistryPlanPrice] {
    switch self {
    case .plus: return RegistryPlans.prices
    case .pro: return RegistryPlans.proPrices
    }
  }

  var productIDs: [String] { prices.map(\.productId) }

  /// This plan's value in a comparison row.
  func cell(_ row: RegistryPlanRow) -> RegistryPlanCell {
    switch self {
    case .plus: return row.plus
    case .pro: return row.pro
    }
  }

  /// The rows every plan card lists (`cardRows`): the lines that set the
  /// plans apart.
  static var cardRows: [RegistryPlanRow] {
    let all = RegistryPlans.outcomes.flatMap(\.rows)
    return RegistryPlans.cardRowIDs.compactMap { id in all.first { $0.id == id } }
  }

  /// The plans a surface may sell (`plans.json` `onSale`, ADR 0093).
  static var onSale: [PlanTier] {
    allCases.filter { $0 == .plus || RegistryPlans.proOnSale }
  }

  /// The plans a surface may sell to this account: the plans on sale above
  /// the account's plan. None on Pro or Plus while only Plus is on sale.
  @MainActor
  static func forSale(to status: PlanStatus) -> [PlanTier] {
    if status.isPro { return [] }
    if case .plus = status.plan { return onSale.filter { $0 == .pro } }
    return onSale
  }

  /// The plan the sheet opens on: the moment that opened the sheet names
  /// the plan that answers it (`upsells[].plan`, always on sale); with no
  /// moment, Plus.
  @MainActor
  static func recommended(upsellID: String?, status: PlanStatus) -> PlanTier {
    let allowed = forSale(to: status)
    if let id = upsellID, let plan = RegistryPlans.upsell(id)?.plan, let tier = PlanTier(rawValue: plan), allowed.contains(tier) {
      return tier
    }
    return allowed.first ?? .plus
  }
}
