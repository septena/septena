// The account's plan, as the server reports it (ADR 0010, ADR 0023).
//
// The server owns the plan: it verifies purchases and enforces every limit
// from one plan table. The app never decides access. This store only reads
// `GET /v1/entitlement` so Settings can say which plan the account is on.
// Copy for every state comes from `registry/plans.json` (`RegistryPlans`).

import Foundation
import Observation
import StoreKit

/// Wire shape of `GET /v1/entitlement` (backend/src/api/routes.ts).
struct BackendEntitlement: Decodable, Sendable {
  struct Row: Decodable, Sendable {
    /// `apple` / `stripe` / `google` / `grant` (ADR 0026). A legacy `trial`
    /// row (the reverse trial ADR 0091 §4 removed) reads as a grant until it lapses.
    let source: String
    let productId: String?
    /// ms since 1970; nil means no expiry (a grant).
    let expiresAt: Double?
    let status: String
    let active: Bool
    /// The plan the row gives; nil means Plus (ADR 0045).
    let plan: String?
  }
  let active: Bool
  /// The Septena user id (`u_...`) bound to RevenueCat `app_user_id`. Optional
  /// so an older server answer still decodes.
  let userId: String?
  /// The plan the account is on: `free`, `plus` or `pro`.
  let plan: String?
  let entitlements: [Row]
  /// The token every App Store purchase carries (spec §5). Optional so an
  /// older server answer still decodes.
  let appAccountToken: String?
  /// Not read: the reverse trial is gone (ADR 0091 §4). An older server
  /// may still send `trialEndsAt`; the decoder ignores unknown keys.
  /// True when the server refuses calls past a limit. In log-only mode it
  /// reports limits (a device as not syncing) but still serves the call.
  /// Optional so an older server answer still decodes.
  let enforced: Bool?
  /// The plan table row the server applies (spec §6.3). Optional for an older server.
  /// No plan limits devices or history (ADR 0091 §1): an older server's
  /// `device` and `limits.memoryDays` are not read.
  let limits: Limits?

  struct Limits: Decodable, Sendable, Equatable {
    let devices: Int?
    let liveSync: Bool?
    let recentlyDeletedDays: Int?
    let attachmentsGB: Double?
    let connectorWritesPerDay: Int?
    /// People to share projects with (ADR 0075); 0 means join only.
    let sharePeople: Int?
  }
}

@MainActor
@Observable
final class PlanStatus {
  static let shared = PlanStatus()

  enum Plan: Equatable {
    /// No account on this device: the full app, local only.
    case device
    /// Signed in, no active entitlement: the free account. `lapsed` when
    /// the account paid before (any expired row that is not a legacy trial).
    case free(lapsed: Bool)
    /// An active entitlement. `paidThrough` is nil for a grant with no
    /// expiry. The server does not report auto-renew, so the app says
    /// "through", never "renews". `source` says where it was bought, so no
    /// app offers a second purchase (ADR 0026).
    case plus(paidThrough: Date?, source: String)
  }

  /// nil until the first answer from the server. Views show nothing for an
  /// unknown plan rather than guess.
  private(set) var plan: Plan?
  /// The account is on Pro (ADR 0045). Pro has every Plus limit or more, so
  /// `plan` is `.plus` and `isPlus` is true too. Only the words differ.
  private(set) var isPro = false
  private(set) var lastError: String?
  /// Signed-in Septena user id (`u_...`) used to identify the account in RevenueCat.
  private(set) var userID: String?
  /// From the last answer. Purchases need it; nil until the first read.
  private(set) var appAccountToken: UUID?
  /// The server refuses calls past a limit (not log-only mode).
  private(set) var enforced = false
  /// The server's plan limits from the last `GET /v1/entitlement` read.
  private(set) var limits: BackendEntitlement.Limits?
  @ObservationIgnored private var lastLimitRefreshAt: Date = .distantPast
  /// This Apple ID holds a verified Plus entitlement whose `appAccountToken`
  /// belongs to another Septena account (spec §6.4 finding 7).
  private(set) var plusOwnedByAnotherAccount = false
  /// The account holds an active auto-renewing App Store subscription. It can
  /// also hold a grant (a Pro grant on top of a paid Plus, ADR 0045), and then
  /// `plan` names the grant. The subscription still renews, so Manage
  /// Subscription must stay reachable. Non-renewing passes (ADR 0061) do not
  /// appear in Apple's subscription management sheet.
  private(set) var hasAppleSubscription = false
  /// The account holds an active one-time Plus pass (ADR 0088).
  private(set) var hasPlusPass = false

  private init() {}

  /// The account has the Plus limits now: paid or granted.
  var isPlus: Bool {
    switch plan {
    case .plus: return true
    default: return false
    }
  }

  /// Given by hand, so there is no subscription to manage.
  var isGranted: Bool {
    if case .plus(_, "grant") = plan { return true }
    return false
  }

  /// The plan pane shows its button: the account is on a plan that was
  /// bought, it still pays for an App Store subscription under a grant, or a
  /// Plus grant can move up to a plan on sale above it (none while only
  /// Plus is on sale, ADR 0093).
  var showsPlanButton: Bool {
    plan != nil && (!isGranted || hasAppleSubscription || (!isPro && RegistryPlans.proOnSale))
  }

  /// The account pays an active auto-renewing App Store subscription.
  nonisolated static func hasAppleSubscription(_ answer: BackendEntitlement) -> Bool {
    answer.entitlements.contains { $0.active && $0.source == "apple" && $0.productId != RegistryPlans.pass.productId }
  }

  /// The account holds an active one-time Plus pass (ADR 0088).
  nonisolated static func hasPlusPass(_ answer: BackendEntitlement) -> Bool {
    answer.entitlements.contains { $0.active && $0.productId == RegistryPlans.pass.productId }
  }

  /// The account has file sync in its plan: Plus, Pro, or a server
  /// limit that gives storage. Unknown (nil plan) counts as no answer yet.
  var fileSyncInPlan: Bool? {
    guard plan != nil else { return nil }
    if isPlus { return true }
    if let gb = limits?.attachmentsGB { return gb > 0 }
    return false
  }

  /// The file-sync Plus upsell applies: the plan is known and has no file sync.
  var showsFileSyncUpsell: Bool { fileSyncInPlan == false }

  /// A free account adds no file (ADR 0092 §1): the server's plan limit
  /// `attachmentsGB` is 0. Always on, enforced or log-only, because the
  /// server refuses the file either way. Files already on the account stay
  /// readable. No account (local mode, ADR 0077) keeps device-only files,
  /// and an unknown plan adds as before: the server still decides.
  var blocksNewFiles: Bool {
    guard let plan, plan != .device else { return false }
    return limits?.attachmentsGB == 0
  }

  /// What an add-file control shows in place of adding, when
  /// `blocksNewFiles`: the `file_sync` moment ("Files need Plus"), or the
  /// file moment an older registry carries.
  static var newFileUpsell: RegistryPlanNote? {
    RegistryPlans.upsell("file_sync") ?? RegistryPlans.upsell("file_elsewhere")
  }

  /// The name of the plan page and its Settings row: Plus is the offer, and an
  /// account on Pro sees its own plan.
  var title: String { isPro ? RegistryPlans.proCard.title : RegistryPlans.name }

  /// The account may buy Plus here: signed in, not already paying from
  /// any source, and this Apple ID does not already hold Plus for another
  /// Septena account.
  var canPurchase: Bool {
    switch plan {
    case .free: return appAccountToken != nil && !plusOwnedByAnotherAccount
    default: return false
    }
  }

  /// Whether the plan allows the live WebSocket nudge (`/v1/sync/ws`).
  /// Defaults to true until the server reports `enforced && limits.liveSync == false`.
  var liveSyncAllowed: Bool {
    !(enforced && limits?.liveSync == false)
  }

  /// Whether the plan allows uploading attachment bytes to the server.
  /// Defaults to true until the server reports `enforced && limits.attachmentsGB == 0`.
  var attachmentsAllowed: Bool {
    !(enforced && limits?.attachmentsGB == 0)
  }

  /// One status line for Settings, from the registry copy.
  var statusLine: String? {
    switch plan {
    case .device: return RegistryPlans.Status.device
    case .free: return RegistryPlans.Status.free
    case .plus(let through?, _):
      let date = Self.day(through)
      return isPro ? RegistryPlans.Status.proThrough(date: date) : RegistryPlans.Status.paidThrough(date: date)
    case .plus(nil, _): return isPro ? RegistryPlans.proName : RegistryPlans.Status.plus
    case nil: return nil
    }
  }

  /// Reads the plan from the server. Signed out, the plan is `.device`. A
  /// failed read keeps the last known plan and records the error.
  ///
  /// When a value Today's notices read changes (the plan), it posts `.septenaTasksChanged` so both task lists
  /// read their notices again.
  func refresh() async {
    let before = noticeInputs
    defer { if noticeInputs != before { NotificationCenter.default.post(name: .septenaTasksChanged, object: nil) } }
    // App Store review screenshots: a free account that can buy, with no
    // session and no server (DemoSeedMode.planReview, debug builds only).
    if DemoSeedMode.planReview != nil {
      plan = .free(lapsed: false)
      isPro = false
      appAccountToken = appAccountToken ?? UUID()
      plusOwnedByAnotherAccount = false
      hasAppleSubscription = false
      hasPlusPass = false
      lastError = nil
      return
    }
    guard TaskBackendClient.hasSession else {
      plan = .device
      isPro = false
      userID = nil
      appAccountToken = nil
      lastError = nil
      enforced = false
      limits = nil
      plusOwnedByAnotherAccount = false
      hasAppleSubscription = false
      hasPlusPass = false
      await PlusStore.shared.identify(userID: nil)
      return
    }
    do {
      let answer = try await TaskBackendClient.shared.entitlement()
      plan = Self.plan(from: answer)
      isPro = answer.plan == "pro"
      userID = answer.userId
      appAccountToken = answer.appAccountToken.flatMap(UUID.init(uuidString:))
      enforced = answer.enforced ?? false
      limits = answer.limits
      hasAppleSubscription = Self.hasAppleSubscription(answer)
      hasPlusPass = Self.hasPlusPass(answer)
      lastError = nil
      await PlusStore.shared.identify(userID: answer.userId)
      TaskSyncEngine.shared.applyPlanStatus(
        liveSyncAllowed: liveSyncAllowed,
        attachmentsAllowed: attachmentsAllowed
      )
    } catch {
      lastError = error.localizedDescription
    }
    plusOwnedByAnotherAccount = await Self.checkPlusOwnedByAnotherAccount(accountToken: appAccountToken)
  }

  private static func checkPlusOwnedByAnotherAccount(accountToken: UUID?) async -> Bool {
    guard let accountToken else { return false }
    var entitlements: [StoreEntitlementSummary] = []
    for await result in Transaction.currentEntitlements {
      guard case .verified(let transaction) = result else { continue }
      entitlements.append(StoreEntitlementSummary(
        productID: transaction.productID,
        appAccountToken: transaction.appAccountToken
      ))
    }
    return PlusAccountOwnership.isOwnedByAnotherAccount(
      entitlements: entitlements,
      plusProductIDs: PlusStore.productIDs,
      accountToken: accountToken
    )
  }

  /// Records a live HTTP 402 plan-limit refusal from any backend call
  /// (spec §6.3): refreshes `/v1/entitlement` (throttled) so the plan state
  /// Settings and Today read stays current.
  func noteLimitReached(_ limit: BackendLimitError) {
    let now = Date()
    if now.timeIntervalSince(lastLimitRefreshAt) > 15 {
      lastLimitRefreshAt = now
      Task { @MainActor in await self.refresh() }
    }
  }

  private struct NoticeInputs: Equatable {
    let plan: Plan?
  }

  private var noticeInputs: NoticeInputs { NoticeInputs(plan: plan) }

  nonisolated static func plan(from answer: BackendEntitlement) -> Plan {
    let live = answer.entitlements.filter(\.active)
    guard answer.active, !live.isEmpty else {
      return .free(lapsed: answer.entitlements.contains { $0.source != "trial" })
    }
    // The words name the plan the account is on, so its rows give the date.
    // A legacy `trial` row (ADR 0091 §4 removed the reverse trial; old rows
    // lapse on their own) reads as a grant: nothing was paid, nothing to manage.
    let onPlan = live.filter { answer.plan != "pro" || $0.plan == "pro" }
    let rows = onPlan.isEmpty ? live : onPlan
    func source(_ row: BackendEntitlement.Row) -> String { row.source == "trial" ? "grant" : row.source }
    // A grant with no expiry never renews; otherwise show the latest expiry.
    if let open = rows.first(where: { $0.expiresAt == nil }) { return .plus(paidThrough: nil, source: source(open)) }
    let latest = rows.max { ($0.expiresAt ?? 0) < ($1.expiresAt ?? 0) } ?? rows[0]
    return .plus(paidThrough: latest.expiresAt.map(date), source: source(latest))
  }

  private nonisolated static func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }
  private static func day(_ date: Date) -> String { date.formatted(date: .abbreviated, time: .omitted) }
}
