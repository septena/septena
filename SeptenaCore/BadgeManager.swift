import Foundation
import SwiftData
#if canImport(UIKit)
import UIKit
import UserNotifications
#endif
#if canImport(AppKit)
import AppKit
#endif

// Keeps the app-icon badge clear. Septena shows no icon badge on any platform
// (the Mac overdue dot and its setting were cut on 2026-12-16): the sidebar
// counts carry that number. A notification can still set an iOS badge, so the
// badge is cleared at launch and after every task change.

@MainActor
@Observable
final class BadgeManager {
  static let shared = BadgeManager()

  private var observer: NSObjectProtocol?

  private init() {}

  func start(context: ModelContext) {
    // The retired opt-in lived in the shared App Group; drop it so the key
    // does not linger.
    SeptenaAppGroup.defaults.removeObject(forKey: "septena.badge.showOverdue")
    clear()
    observer = NotificationCenter.default.addObserver(forName: .septenaTasksChanged,
                                                      object: nil,
                                                      queue: .main) { [weak self] _ in
      Task { @MainActor in self?.clear() }
    }
  }

  private func clear() {
    #if canImport(AppKit)
    NSApp.dockTile.badgeLabel = nil
    #endif
    #if canImport(UIKit)
    UNUserNotificationCenter.current().setBadgeCount(0) { _ in }
    #endif
  }
}
