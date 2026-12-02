// Pure gating and transaction-forwarding rules for RevenueCat on Apple
// platforms (ADR 0060, #726). Foundation-only so `SeptenaCoreTests` tests it
// without UI or StoreKit/RevenueCat runtime dependencies.

import Foundation

enum PlusRevenueCatPolicy {
  /// Returns the trimmed public API key when present and expanded (not `$(...)`).
  static func validAPIKey(_ raw: String?) -> String? {
    guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines),
          !trimmed.isEmpty,
          !trimmed.contains("$(")
    else { return nil }
    return trimmed
  }

  /// RevenueCat configures only for a signed-in account in an App Store build
  /// (never anonymous, never Developer ID download, never local StoreKit test).
  static func shouldConfigure(
    apiKey: String?,
    userID: String?,
    isDirectDownload: Bool,
    isLocalStoreKitTest: Bool
  ) -> Bool {
    guard !isDirectDownload, !isLocalStoreKitTest else { return false }
    guard validAPIKey(apiKey) != nil else { return false }
    guard let uid = userID?.trimmingCharacters(in: .whitespacesAndNewlines), !uid.isEmpty else {
      return false
    }
    return true
  }

  /// Avoids recording another Septena account's Apple subscription against the
  /// signed-in account (spec §6.4 finding 7).
  static func shouldForwardTransaction(
    productID: String,
    plusProductIDs: [String],
    transactionAccountToken: UUID?,
    currentAccountToken: UUID?
  ) -> Bool {
    guard plusProductIDs.contains(productID) else { return false }
    if let txToken = transactionAccountToken, let curToken = currentAccountToken {
      return txToken == curToken
    }
    return true
  }

  /// Falls back to server-side `POST /v1/entitlement/revenuecat/sync` only when
  /// direct JWS verification failed transiently or returned an unexpected status
  /// and RevenueCat has already recorded the purchase.
  static func shouldFallbackToServerSync(appleStatus: Int?, revenueCatRecorded: Bool) -> Bool {
    guard revenueCatRecorded else { return false }
    switch appleStatus {
    case 200, 400, 403, 422:
      return false
    default:
      return true
    }
  }
}
