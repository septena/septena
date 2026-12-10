import Foundation
import WidgetKit

// The complications update on their own (docs/WIDGETS_V2_SPEC.md §5.2, §5.5,
// WV7). The watch app mints the complication's own session
// (`WatchAPI.mintWidgetSessionIfNeeded`, kept in the app-group Keychain item
// `WidgetSession` reads). With it the extension registers its WidgetKit push
// token and, on a reload, fetches Today from `GET /v1/tasks/widget` itself, so
// a change made on the phone reaches the watch face without the watch app.

// MARK: - Push

/// Attached to the Today complications with `.pushHandler`. The backend sends
/// a data-free `content-changed` push about 30 s after a change; WidgetKit
/// then reloads the timelines, and the provider fetches.
struct SeptenaWatchWidgetPushHandler: WidgetPushHandler {
  init() {}

  func pushTokenDidChange(_ pushInfo: WidgetPushInfo, widgets: [WidgetInfo]) {
    let hex = pushInfo.token.map { String(format: "%02x", $0) }.joined()
    WatchWidgetPush.remember(hex)
    Task { await WatchWidgetPush.registerIfNeeded() }
  }
}

enum WatchWidgetPush {
  static let platform = "watchos-widgets"
  private static let tokenKey = "septena.watch.widgetPush.token"

  /// The token WidgetKit gave last, with its APNs environment.
  static func remember(_ hex: String) {
    SeptenaAppGroup.defaults.set("\(hex):\(isSandbox ? 1 : 0)", forKey: tokenKey)
  }

  /// Sends the token to the widget session once. A token that came before the
  /// watch app minted the session waits here for the next reload. A new
  /// session clears the registered mark (`WatchAPI`), so it registers again.
  static func registerIfNeeded() async {
    let defaults = SeptenaAppGroup.defaults
    guard let stored = defaults.string(forKey: tokenKey),
          defaults.string(forKey: TasksTodayComplicationData.widgetPushRegisteredKey) != stored,
          let split = stored.lastIndex(of: ":"),
          let client = WidgetSession.makeClient(), WidgetSession.hasSession else { return }
    let hex = String(stored[..<split])
    let sandbox = stored[stored.index(after: split)...] == "1"
    do {
      try await client.registerPushToken(hex, platform: platform, sandbox: sandbox)
      defaults.set(stored, forKey: TasksTodayComplicationData.widgetPushRegisteredKey)
    } catch {
      // The next reload tries again.
    }
  }

  /// The APNs environment of this build, from the provisioning profile the
  /// extension carries. A build without one (App Store, TestFlight) is
  /// production. A Release build that Xcode installs is signed for
  /// development, so the build configuration does not tell.
  static let isSandbox: Bool = {
    guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
          let data = try? Data(contentsOf: url),
          let text = String(data: data, encoding: .isoLatin1),
          let key = text.range(of: "<key>aps-environment</key>"),
          let start = text[key.upperBound...].range(of: "<string>"),
          let end = text[start.upperBound...].range(of: "</string>") else { return false }
    return text[start.upperBound..<end.lowerBound].trimmingCharacters(in: .whitespacesAndNewlines) == "development"
  }()
}

// MARK: - Server refresh

enum TasksTodayComplicationRefresh {
  /// Data the watch app wrote this recently is the newest there is, with its
  /// waiting changes counted: the reload its own write asked for keeps it.
  /// The complication's own fetch does not count as an app write.
  static let appWriteGrace: TimeInterval = 60

  /// Why the extension asks for data.
  enum Trigger {
    /// A timeline reload: a push, the fallback reload, midnight or an app
    /// write. WidgetKit does not say which, so every reload fetches.
    case reload
    /// Any other read (the Smart Stack's relevance): fetch only when the data
    /// is older than `RegistryWidgets.pushStaleAfterMinutes`.
    case read
  }

  private static let decoder: JSONDecoder = {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .iso8601
    return d
  }()

  /// Whether to fetch from the server first (docs/WIDGETS_V2_SPEC.md §5.5).
  static func shouldFetch(_ data: TasksTodayComplicationData, trigger: Trigger, now: Date = Date()) -> Bool {
    if let written = data.appWrittenAt, now.timeIntervalSince(written) < appWriteGrace { return false }
    switch trigger {
    case .reload:
      return true
    case .read:
      return now.timeIntervalSince(data.updatedAt) > TimeInterval(RegistryWidgets.pushStaleAfterMinutes * 60)
    }
  }

  /// The data to draw now. Fetches Today from the server first when there is
  /// a session and `shouldFetch` says so. A failed fetch draws the stored data.
  static func current(_ trigger: Trigger) async -> TasksTodayComplicationData {
    var data = TasksTodayComplicationData.load()
    guard shouldFetch(data, trigger: trigger),
          WidgetSession.hasSession, let client = WidgetSession.makeClient() else { return data }
    await WatchWidgetPush.registerIfNeeded()
    do {
      let body = try await client.fetchWidget(lists: [TasksWidgetListSummary.todayID])
      let snapshot = try decoder.decode(TasksWidgetSnapshot.self, from: body)
      data.adopt(snapshot)
      data.save()
    } catch {
      // Offline, or no session yet: the stored data stays.
    }
    return data
  }

  /// When WidgetKit reloads next without a push: after the fallback time,
  /// never later than the next midnight.
  static func nextReload(after now: Date, midnight: Date) -> Date {
    min(now.addingTimeInterval(TimeInterval(RegistryWidgets.pushFallbackRefreshMinutes * 60)), midnight)
  }
}

extension TasksTodayComplicationData {
  /// Takes the server's Today.
  mutating func adopt(_ snapshot: TasksWidgetSnapshot) {
    let today = snapshot.todayList
    let open = today.items.filter { $0.box == .open }
    remaining = today.count
    done = snapshot.doneToday ?? 0
    firstTitle = open.first?.title
    secondTitle = open.dropFirst().first?.title
    day = snapshot.day
    connected = true
    // `appWrittenAt` stays: a fetch is not an app write.
    updatedAt = Date()
    accentId = snapshot.accentId
    let next = Self.nextTimed(open.map { ($0.title, $0.startTime) }, day: snapshot.day)
    nextTimedTitle = next?.title
    nextTimedStart = next?.start
  }
}
