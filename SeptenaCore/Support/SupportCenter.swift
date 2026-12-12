// Contact Support (ADR 0054, docs/SUPPORT_SPEC.md §4). The app sends through
// api.septena.app, which forwards to the Septena workspace in Starlings and
// keeps the conversation, so replies show here. Wire: docs/IDENTIFIERS.md
// "Support wire".

import Foundation
import Observation
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

/// Wire shapes of `/v1/support/*` (backend/src/support/routes.ts).
enum SupportWire {
  static let keyHeader = "X-Septena-Support-Key"
  /// Matches the backend's limit (`MESSAGE_MAX_CHARS`).
  static let messageMaxChars = 4_000

  struct Diagnostics: Encodable, Sendable, Equatable {
    var platform: String
    var osVersion: String?
    var deviceModel: String?
    var appVersion: String?
    var build: Int?
    var signedIn: Bool?
    var lastSyncAt: String?
    var lastSyncError: String?
    var storeFailures: Int?
    var plan: String?
    // §11.3
    var locale: String?
    var timeZone: String?
    var screen: String?
    var openTaskId: String?
    var network: String?
    var freeDiskMB: Int?
    var appearance: String?
    var windowSize: String?
    var pendingWrites: Int?
    var appLog: String?
    var extra: [String: Extra]?

    /// One `extra` value: a string, number or boolean.
    enum Extra: Encodable, Sendable, Equatable {
      case string(String)
      case number(Double)
      case bool(Bool)

      func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .bool(let value): try container.encode(value)
        }
      }
    }
  }

  /// `screenshot` on a message (spec §11.1): base64, PNG or JPEG, ≤ 5 MB.
  struct Screenshot: Encodable, Sendable, Equatable {
    let type: String
    let data: String
  }

  struct Outgoing: Encodable, Sendable {
    let message_id: String
    let text: String
    let email: String?
    let diagnostics: Diagnostics?
    /// The id of the last failed request in the past 10 minutes (spec §12). Sent with no switch.
    let request_id: String?
    let screenshot: Screenshot?
  }

  struct Message: Decodable, Sendable, Equatable, Identifiable {
    let id: String
    let direction: String
    let text: String
    let authorName: String?
    let createdAt: Double
    let readAt: Double?

    var isReply: Bool { direction == "out" }
  }

  struct Sent: Decodable, Sendable { let message: Message }

  struct Conversation: Decodable, Sendable {
    let messages: [Message]
    let unread: Int
  }

  enum SendError: Error, Equatable {
    case emailRequired
    case rateLimited
  }
}

/// The app side of Contact Support: the conversation, the unread count and
/// sending. One instance; every surface (Settings row, Mac and iPad Help
/// menu, the sheet and the window) reads it.
@MainActor
@Observable
final class SupportCenter {
  static let shared = SupportCenter()

  enum SendState: Equatable {
    case idle
    case sending
    case sent
    case failed(String)
  }

  private(set) var messages: [SupportWire.Message] = []
  private(set) var unread = 0
  private(set) var sendState: SendState = .idle
  /// The iPad Help menu presents the screen as a sheet on the main window.
  var isPresentingSheet = false

  /// Contact Support, or beta feedback for a tester (spec §11.2): its own
  /// title and placeholder, the screenshot attached, diagnostics always on.
  enum FormMode: Equatable, Sendable {
    case contact
    case beta
  }

  /// The mode the sheet (iOS) or window (Mac) opens in.
  var presentedMode: FormMode = .contact

  /// Set by Get help on an error notice: the form opens with "Include
  /// diagnostics" on. The form takes it once.
  var diagnosticsOnOpen = false

  /// True once after Get help asked for diagnostics.
  func takeDiagnosticsOnOpen() -> Bool {
    defer { diagnosticsOnOpen = false }
    return diagnosticsOnOpen
  }

  /// The window, drawn just before the form opened over it. The form takes
  /// it once; without one it draws the window itself.
  private var pendingScreenshot: SupportScreenshot?

  /// Draws the window now, before a sheet or window covers it.
  func captureBeforeOpening() {
    pendingScreenshot = SupportWindowCapture.capture()
  }

  /// The capture made by `captureBeforeOpening`, once.
  func takePendingScreenshot() -> SupportScreenshot? {
    defer { pendingScreenshot = nil }
    return pendingScreenshot
  }

  private static let keyAccount = "com.septena.support.key"

  /// True when sending needs an email: signed out.
  var needsEmail: Bool { !TaskBackendClient.hasSession }

  /// The support key: 32 random bytes, base64url, made once and kept in the
  /// Keychain on this device. The backend keeps only its hash.
  private func supportKey() -> String {
    if let key = KeychainStore.load(account: Self.keyAccount), key.count == 43 { return key }
    var bytes = [UInt8](repeating: 0, count: 32)
    _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
    let key = Data(bytes).base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
    _ = KeychainStore.store(key, account: Self.keyAccount, synchronizable: false)
    return key
  }

  /// Reads the conversation and the unread count. A failure keeps what was
  /// shown: the screen still works and the next open tries again.
  func refresh() async {
    do {
      let conversation = try await TaskBackendClient.shared.supportConversation(supportKey: supportKey())
      messages = conversation.messages
      unread = conversation.unread
    } catch {
      // Unread stays as it was; nothing to tell the user on a background read.
    }
  }

  /// Marks the replies read once the screen shows them.
  func markRead() async {
    guard unread > 0 else { return }
    do {
      try await TaskBackendClient.shared.markSupportRead(supportKey: supportKey())
      unread = 0
    } catch {
      // The dot stays until a read lands.
    }
  }

  /// Sends one message. Returns true when the backend stored it; on failure
  /// the caller keeps the text in the field.
  @discardableResult
  func send(text: String, email: String?, includeDiagnostics: Bool,
            screenshot: SupportScreenshot? = nil, windowSize: CGSize? = nil) async -> Bool {
    let trimmed = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(SupportWire.messageMaxChars))
    guard !trimmed.isEmpty, sendState != .sending else { return false }
    let address = email?.trimmingCharacters(in: .whitespacesAndNewlines)
    if needsEmail, (address ?? "").isEmpty {
      sendState = .failed(RegistrySupport.emailRequired)
      return false
    }
    sendState = .sending
    let diagnostics = includeDiagnostics ? await Self.diagnostics(windowSize: windowSize) : nil
    let outgoing = SupportWire.Outgoing(
      message_id: UUID().uuidString.lowercased(),
      text: trimmed,
      email: needsEmail ? address : nil,
      diagnostics: diagnostics,
      request_id: SupportRequestIdMemory.shared.current(),
      screenshot: screenshot?.wire
    )
    do {
      let stored = try await TaskBackendClient.shared.sendSupportMessage(outgoing, supportKey: supportKey())
      if !messages.contains(where: { $0.id == stored.id }) { messages.append(stored) }
      sendState = .sent
      return true
    } catch SupportWire.SendError.emailRequired {
      sendState = .failed(RegistrySupport.emailRequired)
    } catch SupportWire.SendError.rateLimited {
      sendState = .failed(RegistrySupport.tooManyMessages)
    } catch {
      sendState = .failed(RegistrySupport.sendFailed)
    }
    return false
  }

  func resetSendState() {
    if sendState != .sending { sendState = .idle }
  }

  /// What "Include diagnostics" adds (spec §4 and §11.3). Never task
  /// content: ids and device facts only. `windowSize`: the captured
  /// window's size, else the window in front.
  static func diagnostics(windowSize: CGSize? = nil) async -> SupportWire.Diagnostics {
    let info = Bundle.main.infoDictionary
    let os = ProcessInfo.processInfo.operatingSystemVersion
    let engine = TaskSyncEngine.shared
    let iso = ISO8601DateFormatter()
    var result = SupportWire.Diagnostics(
      platform: platform,
      osVersion: "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)",
      deviceModel: deviceModel,
      appVersion: info?["CFBundleShortVersionString"] as? String,
      build: (info?["CFBundleVersion"] as? String).flatMap(Int.init),
      signedIn: TaskBackendClient.hasSession,
      lastSyncAt: engine.lastPull.map { iso.string(from: $0) },
      lastSyncError: engine.lastError.map { String($0.prefix(80)) },
      storeFailures: StoreHealthState.shared.saveFailures
    )
    result.plan = planName
    result.locale = String(Locale.current.identifier.prefix(40))
    result.timeZone = String(TimeZone.current.identifier.prefix(60))
    result.screen = SupportContext.screen.map { String($0.prefix(120)) }
    result.openTaskId = SupportContext.openTaskID.map { String($0.prefix(80)) }
    result.freeDiskMB = SupportDiagnosticsProbe.freeDiskMB()
    result.appearance = appearance
    result.windowSize = windowSize.map { "\(Int($0.width))x\(Int($0.height))" }
      ?? SupportWindowCapture.frontWindowSize()
    result.pendingWrites = engine.pendingOps
    result.extra = extra(engine: engine)
    async let network = SupportDiagnosticsProbe.networkType()
    async let appLog = SupportDiagnosticsProbe.appLog()
    result.network = await network
    result.appLog = await appLog
    return result
  }

  /// `device`, `free`, `trial`, `plus` or `pro`. Nil before the first answer.
  private static var planName: String? {
    let status = PlanStatus.shared
    switch status.plan {
    case .none: return nil
    case .device?: return "device"
    case .free?: return "free"
    case .trial?: return "trial"
    case .plus?: return status.isPro ? "pro" : "plus"
    }
  }

  /// The appearance setting and what the app shows, for example
  /// `system,dark`.
  private static var appearance: String {
    let setting = AppearancePreferences.shared.appearanceMode.rawValue
    #if os(macOS)
    let dark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
    #else
    let dark = UITraitCollection.current.userInterfaceStyle == .dark
    #endif
    return "\(setting),\(dark ? "dark" : "light")"
  }

  private static func extra(engine: TaskSyncEngine) -> [String: SupportWire.Diagnostics.Extra] {
    var extra: [String: SupportWire.Diagnostics.Extra] = [
      "liveSync": .bool(engine.wsConnected),
      "deviceNotSyncing": .bool(engine.deviceNotSyncing),
      "betaTester": .bool(BetaCenter.shared.isMember),
      "lowPowerMode": .bool(ProcessInfo.processInfo.isLowPowerModeEnabled),
      "thermalState": .number(Double(ProcessInfo.processInfo.thermalState.rawValue)),
      "preferredLanguage": .string(String((Locale.preferredLanguages.first ?? "").prefix(40))),
    ]
    #if os(iOS)
    extra["idiom"] = .string(UIDevice.current.userInterfaceIdiom == .pad ? "pad" : "phone")
    extra["contentSize"] = .string(UIApplication.shared.preferredContentSizeCategory.rawValue)
    #endif
    return extra
  }

  private static var platform: String {
    #if os(macOS)
    return "macos"
    #else
    return UIDevice.current.userInterfaceIdiom == .pad ? "ipados" : "ios"
    #endif
  }

  /// The hardware model id (for example `iPhone17,1`, `Mac16,10`).
  private static var deviceModel: String? {
    #if os(macOS)
    var size = 0
    sysctlbyname("hw.model", nil, &size, nil, 0)
    guard size > 0 else { return nil }
    var buffer = [CChar](repeating: 0, count: size)
    sysctlbyname("hw.model", &buffer, &size, nil, 0)
    return String(cString: buffer)
    #else
    var system = utsname()
    uname(&system)
    let model = withUnsafeBytes(of: &system.machine) { raw in
      String(decoding: raw.prefix(while: { $0 != 0 }), as: UTF8.self)
    }
    return model.isEmpty ? nil : model
    #endif
  }
}
