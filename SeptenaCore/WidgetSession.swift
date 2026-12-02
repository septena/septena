import Foundation

// The widget session: a separate companion session the app mints for its
// widget extensions (docs/WIDGETS_V2_SPEC.md §4.1, ADR 0073 §1).
//
// The refresh token lives in a Keychain item the app and its extensions share:
// account `com.septena.widget.refreshToken`, access group = the app group,
// device-only. Only the extension renews it (`WidgetBackendClient`). The app
// mints it, and deletes it on sign-out.

public enum WidgetSession {
  public static let refreshAccount = "com.septena.widget.refreshToken"
  /// The access token the last renewal made, so two extension processes do not
  /// renew one refresh token in a row.
  public static let accessAccount = "com.septena.widget.accessToken"

  /// The Mac download (Developer ID) has no app group, so the app and its
  /// extension cannot share a Keychain item. That build keeps the queue-only
  /// path until its profile can carry one (docs/MAC_APP_STORE_SPEC.md). This
  /// is a build gap, not a product rule.
  public static var canShareKeychain: Bool {
    #if os(macOS) && !MAC_APP_STORE
    false
    #else
    true
    #endif
  }

  public static var accessGroup: String? { canShareKeychain ? SeptenaAppGroup.suite : nil }

  /// The client the extension writes with, or nil where there is no shared
  /// session (the write then goes to the queue).
  public static func makeClient() -> WidgetBackendClient? {
    guard canShareKeychain else { return nil }
    return WidgetBackendClient(tokens: keychainTokens, lockURL: lockURL)
  }

  /// A file in the app group container; two processes lock on it.
  static var lockURL: URL? {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: SeptenaAppGroup.suite)?
      .appendingPathComponent("widget-session.lock")
  }

  public static let keychainTokens: WidgetTokenStore = KeychainWidgetTokens()

  /// True when the shared item holds a token (or may: the Keychain is locked).
  public static var hasSession: Bool {
    guard canShareKeychain else { return false }
    if case .missing = keychainTokens.readRefreshToken() { return false }
    return true
  }
}

struct KeychainWidgetTokens: WidgetTokenStore {
  private var group: String? { WidgetSession.accessGroup }

  func readRefreshToken() -> WidgetTokenRead {
    switch KeychainStore.read(account: WidgetSession.refreshAccount, accessGroup: group) {
    case .found(let token): return .found(token)
    case .missing: return .missing
    case .unavailable: return .unavailable
    }
  }

  func storeRefreshToken(_ token: String) -> Bool {
    KeychainStore.store(token, account: WidgetSession.refreshAccount, synchronizable: false, accessGroup: group)
  }

  func readAccessToken() -> (token: String, expiry: Date)? {
    guard let raw = KeychainStore.load(account: WidgetSession.accessAccount, accessGroup: group),
          let split = raw.firstIndex(of: "|"),
          let seconds = TimeInterval(raw[raw.startIndex..<split]) else { return nil }
    return (String(raw[raw.index(after: split)...]), Date(timeIntervalSince1970: seconds))
  }

  func storeAccessToken(_ token: String, expiry: Date) {
    KeychainStore.store("\(Int(expiry.timeIntervalSince1970))|\(token)",
                        account: WidgetSession.accessAccount, synchronizable: false, accessGroup: group)
  }

  func deleteAll() {
    KeychainStore.delete(account: WidgetSession.refreshAccount, accessGroup: group)
    KeychainStore.delete(account: WidgetSession.accessAccount, accessGroup: group)
  }
}

#if !WIDGET_EXTENSION && !os(watchOS)
// The app's part: mint after sign-in and when the item is missing, sign the
// widget session out with the app.
extension WidgetSession {
  @MainActor private static var minting = false

  /// Mints the widget session when the app is signed in and the shared item is
  /// missing. Safe to call at every launch and after every sign-in.
  @MainActor
  public static func mintIfNeeded() async {
    guard canShareKeychain, !minting, TaskBackendClient.hasSession else { return }
    guard case .missing = keychainTokens.readRefreshToken() else { return }
    minting = true
    defer { minting = false }
    do {
      let session = try await TaskBackendClient.shared.mintDeviceSession()
      guard keychainTokens.storeRefreshToken(session.refreshToken) else {
        SeptenaLog.error("[WidgetSession] keychain refused the widget session", nil)
        return
      }
      SeptenaLog.info("[WidgetSession] minted")
      TasksWidgetSnapshotStore.reloadWidgetTimelines()
    } catch {
      // The next launch tries again.
      SeptenaLog.error("[WidgetSession] mint failed", error)
    }
  }

  /// Sign-out, or another account: ends the widget session on the server and
  /// removes the shared item, and clears the queue (its writes belong to the
  /// account that left).
  @MainActor
  public static func signOut() async {
    WidgetWriteQueue.shared.clear()
    guard canShareKeychain else { return }
    if case .found(let token) = keychainTokens.readRefreshToken() {
      // Best effort: the item goes away even when the server call fails.
      await WidgetBackendClient.signOutSession(refreshToken: token)
    }
    keychainTokens.deleteAll()
  }
}
#endif
