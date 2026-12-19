import Foundation
#if !WIDGET_EXTENSION
import StoreKit
#if os(iOS)
import UIKit
#elseif os(macOS) && MAC_APP_STORE
import AppKit
#endif
#endif

/// Configuration for the unfiltered native store rating prompt
/// (`michellzappa/factory` `standards/ratings.md` §5).
public struct RatingPromptConfig: Sendable, Equatable {
  public let minInstallDays: Int
  public let minEvents: Int
  public let minActiveDays: Int
  public let cooldownDays: Int
  public let errorQuietHours: Int
  /// Seconds to wait after the last satisfaction event before the OS sheet appears.
  /// A new event inside the window restarts the wait (afterglow, not mid-burst).
  public let settleDelay: TimeInterval

  public init(
    minInstallDays: Int = 3,
    minEvents: Int = 5,
    minActiveDays: Int = 2,
    cooldownDays: Int = 60,
    errorQuietHours: Int = 24,
    settleDelay: TimeInterval = 1.5
  ) {
    self.minInstallDays = minInstallDays
    self.minEvents = minEvents
    self.minActiveDays = minActiveDays
    self.cooldownDays = cooldownDays
    self.errorQuietHours = errorQuietHours
    self.settleDelay = settleDelay
  }

  public static let houseDefault = RatingPromptConfig()
}

/// Device-local persistence for rating prompt pacing state.
public protocol RatingPromptStore: AnyObject, Sendable {
  var firstLaunchAt: Date? { get set }
  var eventCount: Int { get set }
  var activeDayKeys: Set<String> { get set }
  var lastPromptAt: Date? { get set }
  var lastErrorAt: Date? { get set }
}

/// `UserDefaults`-backed store for production clients.
public final class UserDefaultsRatingPromptStore: RatingPromptStore, @unchecked Sendable {
  private enum Key {
    static let firstLaunchAt = "septena.ratingPrompt.firstLaunchAt"
    static let eventCount = "septena.ratingPrompt.eventCount"
    static let activeDayKeys = "septena.ratingPrompt.activeDayKeys"
    static let lastPromptAt = "septena.ratingPrompt.lastPromptAt"
    static let lastErrorAt = "septena.ratingPrompt.lastErrorAt"
  }

  private let defaults: UserDefaults

  public init(defaults: UserDefaults = .standard) {
    self.defaults = defaults
  }

  public var firstLaunchAt: Date? {
    get { defaults.object(forKey: Key.firstLaunchAt) as? Date }
    set { defaults.set(newValue, forKey: Key.firstLaunchAt) }
  }

  public var eventCount: Int {
    get { defaults.integer(forKey: Key.eventCount) }
    set { defaults.set(newValue, forKey: Key.eventCount) }
  }

  public var activeDayKeys: Set<String> {
    get { Set(defaults.stringArray(forKey: Key.activeDayKeys) ?? []) }
    set { defaults.set(Array(newValue).sorted(), forKey: Key.activeDayKeys) }
  }

  public var lastPromptAt: Date? {
    get { defaults.object(forKey: Key.lastPromptAt) as? Date }
    set { defaults.set(newValue, forKey: Key.lastPromptAt) }
  }

  public var lastErrorAt: Date? {
    get { defaults.object(forKey: Key.lastErrorAt) as? Date }
    set { defaults.set(newValue, forKey: Key.lastErrorAt) }
  }
}

/// In-memory store for deterministic unit tests.
public final class InMemoryRatingPromptStore: RatingPromptStore, @unchecked Sendable {
  public var firstLaunchAt: Date?
  public var eventCount: Int = 0
  public var activeDayKeys: Set<String> = []
  public var lastPromptAt: Date?
  public var lastErrorAt: Date?

  public init() {}
}

/// Unfiltered native store rating prompt controller (`standards/ratings.md`).
///
/// Satisfaction moment in Septena: completing a task (`TaskMutator.complete`).
/// Never gates behind a sentiment question, never asks for 5 stars, and never
/// fires in demo mode, UI tests, or direct Mac builds outside the Mac App Store.
public final class RatingPromptController: @unchecked Sendable {
  public static let shared = RatingPromptController()

  private let lock = NSLock()
  private let store: any RatingPromptStore
  private let config: RatingPromptConfig
  private let calendar: Calendar
  private let requestHandler: @Sendable () -> Void
  private var pending = false
  private var settleTask: Task<Void, Never>?

  public init(
    store: any RatingPromptStore = UserDefaultsRatingPromptStore(),
    config: RatingPromptConfig = .houseDefault,
    calendar: Calendar = Calendar(identifier: .gregorian),
    requestHandler: (@Sendable () -> Void)? = nil
  ) {
    self.store = store
    self.config = config
    self.calendar = calendar
    self.requestHandler = requestHandler ?? { RatingPromptController.requestNativeReview() }
  }

  /// Records the first launch timestamp if it has not been stamped yet.
  public func noteLaunch(now: Date = Date()) {
    lock.lock()
    defer { lock.unlock() }
    if store.firstLaunchAt == nil {
      store.firstLaunchAt = now
    }
  }

  /// Records a user-facing error to enforce the quiet window (`errorQuietHours`).
  public func recordError(now: Date = Date()) {
    lock.lock()
    defer { lock.unlock() }
    store.lastErrorAt = now
    cancelPendingLocked()
  }

  /// Drops a request that waits for the settle delay (undo, delete, or any
  /// friction right after the satisfaction event).
  public func cancelPending() {
    lock.lock()
    defer { lock.unlock() }
    cancelPendingLocked()
  }

  private func cancelPendingLocked() {
    pending = false
    settleTask?.cancel()
    settleTask = nil
  }

  /// Records a completed satisfaction action (task completion) and requests the
  /// native OS rating sheet when all pacing rules pass. Returns `true` if the
  /// OS request was triggered.
  @discardableResult
  public func recordSatisfaction(
    now: Date = Date(),
    suppressed: Bool = RatingPromptController.defaultSuppressed
  ) -> Bool {
    let shouldRequest: Bool = lock.withLock {
      if store.firstLaunchAt == nil {
        store.firstLaunchAt = now
      }
      store.eventCount += 1

      var days = store.activeDayKeys
      days.insert(dayKey(for: now))
      if days.count > 14 {
        days = Set(days.sorted().suffix(14))
      }
      store.activeDayKeys = days

      guard !suppressed else { return false }
      guard isEligibleLocked(now: now) else { return false }

      store.lastPromptAt = now
      return true
    }

    if shouldRequest { lock.withLock { pending = true } }
    scheduleIfPending()
    return shouldRequest
  }

  /// Waits `settleDelay` after the latest satisfaction event, then asks the OS.
  /// Each new event restarts the wait, so the sheet appears when the burst ends.
  private func scheduleIfPending() {
    let delay = config.settleDelay
    lock.lock()
    guard pending else { lock.unlock(); return }
    settleTask?.cancel()
    if delay <= 0 {
      pending = false
      settleTask = nil
      lock.unlock()
      requestHandler()
      return
    }
    settleTask = Task { [weak self] in
      try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
      guard !Task.isCancelled else { return }
      self?.firePending()
    }
    lock.unlock()
  }

  private func firePending() {
    let shouldFire: Bool = lock.withLock {
      guard pending else { return false }
      pending = false
      settleTask = nil
      return true
    }
    if shouldFire { requestHandler() }
  }

  private func isEligibleLocked(now: Date) -> Bool {
    guard let firstLaunchAt = store.firstLaunchAt else { return false }
    let minInstallSeconds = TimeInterval(config.minInstallDays) * 86_400
    guard now.timeIntervalSince(firstLaunchAt) >= minInstallSeconds else { return false }
    guard store.eventCount >= config.minEvents else { return false }
    guard store.activeDayKeys.count >= config.minActiveDays else { return false }

    if let lastPromptAt = store.lastPromptAt {
      let cooldownSeconds = TimeInterval(config.cooldownDays) * 86_400
      guard now.timeIntervalSince(lastPromptAt) >= cooldownSeconds else { return false }
    }

    if let lastErrorAt = store.lastErrorAt {
      let quietSeconds = TimeInterval(config.errorQuietHours) * 3_600
      guard now.timeIntervalSince(lastErrorAt) >= quietSeconds else { return false }
    }

    return true
  }

  private func dayKey(for date: Date) -> String {
    let comps = calendar.dateComponents([.year, .month, .day], from: date)
    let y = comps.year ?? 0
    let m = comps.month ?? 0
    let d = comps.day ?? 0
    return String(format: "%04d-%02d-%02d", y, m, d)
  }

  public static var defaultSuppressed: Bool {
    if DemoSeedMode.isOn { return true }
    if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil { return true }
    #if os(macOS) && !MAC_APP_STORE
    return true
    #else
    return false
    #endif
  }

  private static func requestNativeReview() {
    #if !WIDGET_EXTENSION
    #if os(iOS)
    Task { @MainActor in
      let scenes = UIApplication.shared.connectedScenes
      guard let scene = scenes.first(where: { $0.activationState == .foregroundActive }) as? UIWindowScene
        ?? scenes.first(where: { $0 is UIWindowScene }) as? UIWindowScene
      else { return }
      AppStore.requestReview(in: scene)
    }
    #elseif os(macOS) && MAC_APP_STORE
    Task { @MainActor in
      guard let controller = NSApplication.shared.keyWindow?.contentViewController
        ?? NSApplication.shared.mainWindow?.contentViewController
      else { return }
      AppStore.requestReview(in: controller)
    }
    #endif
    #endif
  }
}
