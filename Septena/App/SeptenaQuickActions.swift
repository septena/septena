#if os(iOS)
import UIKit

// Home Screen Quick Action delivery for Septena.
//
// This is the slim composition-root twin of the full app's
// `AppDelegate` + `SeptenaSceneDelegate`. Septena can't compile those
// verbatim — the full-app `AppDelegate` pulls in notification-action
// handling and life-OS wiring the tasks-only build deliberately omits —
// so per docs/SEPTENA.md this app-level chrome lives in `Septena/App/` and
// reuses only the SHARED pieces that already compile: the `ShortcutAction`
// enum and `NavigationState.pendingShortcut`. Septena ships two static
// items, "Quick Add" and "Today" (declared in project.yml); Quick Add
// lands the quick-add composer.
//
// Two delivery paths, both funneling into `dispatch(_:)`:
//   • cold launch → the scene delegate's `scene(_:willConnectTo:options:)`
//     (with `UIApplicationSupportsMultipleScenes = true`, the tapped item
//     rides `UIScene.ConnectionOptions`, not `launchOptions`), plus the
//     `willFinishLaunchingWithOptions` fallback below;
//   • warm activation → `windowScene(_:performActionFor:)`.
// `dispatch` publishes immediately if `NavigationState` is alive, else
// stashes for `SeptenaApp.task` to drain on first render.
// `UIResponder`, not `NSObject` — load-bearing. `undoManager` is a
// `UIResponder` property, so an `NSObject` delegate cannot override it (the
// compiler says "does not override any property from its superclass") and the
// app delegate would not sit in the responder chain the lookup walks.
final class SeptenaAppDelegate: UIResponder, UIApplicationDelegate {
  /// Captured at cold launch before `NavigationState` exists; drained by
  /// `SeptenaApp.task`.
  private static var pending: ShortcutAction?
  /// Set by `SeptenaApp` once `NavigationState` is alive — lets warm-launch
  /// taps publish straight through without a stash.
  static weak var navigation: NavigationState?

  static func consumePendingShortcut() -> ShortcutAction? {
    defer { pending = nil }
    return pending
  }

  /// Shake-to-undo and three-finger undo — same responder-chain hookup as
  /// Septena's `AppDelegate`. See `TaskUndo` for why one stack is shared by
  /// all four task surfaces.
  override var undoManager: UndoManager? { TaskUndo.manager }

  static func dispatch(_ action: ShortcutAction) {
    if let nav = navigation {
      Task { @MainActor in nav.pendingShortcut = action }
    } else {
      pending = action
    }
  }

  func application(
    _ application: UIApplication,
    willFinishLaunchingWithOptions launchOptions:
      [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    if let item = launchOptions?[.shortcutItem] as? UIApplicationShortcutItem,
       let action = ShortcutAction(rawValue: item.type) {
      Self.pending = action
      // Return false so the system does NOT also call performActionFor on
      // cold launch — we've already captured it (mirrors the full app).
      return false
    }
    return true
  }

  /// Point new scenes at `SeptenaSceneDelegate`. Without an explicit
  /// delegate class, iOS uses a no-op default and silently drops the
  /// cold-launch quick action.
  func application(
    _ application: UIApplication,
    configurationForConnecting connectingSceneSession: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let config = UISceneConfiguration(name: "Default",
                                      sessionRole: connectingSceneSession.role)
    config.delegateClass = SeptenaSceneDelegate.self
    return config
  }

  func application(
    _ application: UIApplication,
    didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
  ) {
    Task { @MainActor in
      SeptenaPushNotifications.shared.didRegisterForRemoteNotifications(deviceToken: deviceToken)
    }
  }

  func application(
    _ application: UIApplication,
    didFailToRegisterForRemoteNotificationsWithError error: Error
  ) {
    Task { @MainActor in
      SeptenaPushNotifications.shared.didFailToRegisterForRemoteNotifications(error: error)
    }
  }

  /// A silent sync push from the backend (M1.6, #38): pull once, in the
  /// background, so the list is current before the app comes to the front.
  func application(
    _ application: UIApplication,
    didReceiveRemoteNotification userInfo: [AnyHashable: Any],
    fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
  ) {
    guard SeptenaPushNotifications.isSyncPush(userInfo) else {
      completionHandler(.noData)
      return
    }
    Task {
      let ok = await SeptenaPushNotifications.handleSyncPush()
      completionHandler(ok ? .newData : .failed)
    }
  }
}

final class SeptenaSceneDelegate: NSObject, UIWindowSceneDelegate {
  var window: UIWindow?

  /// Cold-launch / scene-reconnect entry point.
  func scene(_ scene: UIScene,
             willConnectTo session: UISceneSession,
             options connectionOptions: UIScene.ConnectionOptions) {
    if let item = connectionOptions.shortcutItem,
       let action = ShortcutAction(rawValue: item.type) {
      SeptenaAppDelegate.dispatch(action)
    }
  }

  /// Warm activation entry point — tap while the app is suspended.
  func windowScene(_ windowScene: UIWindowScene,
                   performActionFor shortcutItem: UIApplicationShortcutItem,
                   completionHandler: @escaping (Bool) -> Void) {
    guard let action = ShortcutAction(rawValue: shortcutItem.type) else {
      completionHandler(false); return
    }
    SeptenaAppDelegate.dispatch(action)
    completionHandler(true)
  }
}
#endif
