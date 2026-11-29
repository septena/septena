// The device facts that diagnostics add beyond §4 (docs/SUPPORT_SPEC.md
// §11.3): network type, free disk and the session's app log. Never task
// content: the log reader takes only the app's own subsystem, and the app
// logs ids and states, never task text.

import Foundation
import Network
import OSLog
import os

enum SupportDiagnosticsProbe {
  /// The backend's limit (`appLog` ≤ 16,000 characters).
  static let appLogMaxChars = 16_000

  /// `wifi`, `cellular`, `wired`, `other` or `offline`, plus `,constrained`
  /// (Low Data Mode) and `,expensive`. Nil when the path does not answer in
  /// time.
  static func networkType() async -> String? {
    await withCheckedContinuation { continuation in
      let monitor = NWPathMonitor()
      let queue = DispatchQueue(label: "septena.support.network")
      let once = OSAllocatedUnfairLock(initialState: false)
      let finish: @Sendable (String?) -> Void = { value in
        let first = once.withLock { (done: inout Bool) -> Bool in
          defer { done = true }
          return !done
        }
        guard first else { return }
        monitor.cancel()
        continuation.resume(returning: value)
      }
      monitor.pathUpdateHandler = { path in finish(describe(path)) }
      monitor.start(queue: queue)
      queue.asyncAfter(deadline: .now() + 1) { finish(nil) }
    }
  }

  private static func describe(_ path: NWPath) -> String {
    guard path.status == .satisfied else { return "offline" }
    var kind = "other"
    if path.usesInterfaceType(.wifi) { kind = "wifi" }
    else if path.usesInterfaceType(.cellular) { kind = "cellular" }
    else if path.usesInterfaceType(.wiredEthernet) { kind = "wired" }
    if path.isConstrained { kind += ",constrained" }
    if path.isExpensive { kind += ",expensive" }
    return kind
  }

  /// Free space on the app's volume, in MB.
  static func freeDiskMB() -> Int? {
    let url = URL(fileURLWithPath: NSHomeDirectory())
    guard let values = try? url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]),
          let bytes = values.volumeAvailableCapacityForImportantUsage, bytes >= 0 else { return nil }
    return Int(bytes / 1_048_576)
  }

  /// The newest lines this process logged under `Log.subsystem` in the last
  /// 30 minutes, oldest first, at most `appLogMaxChars`. Private values stay
  /// redacted (`<private>`). Nil when the store cannot be read or is empty.
  static func appLog() async -> String? {
    await Task.detached(priority: .utility) { () -> String? in
      guard let store = try? OSLogStore(scope: .currentProcessIdentifier) else { return nil }
      let start = store.position(date: Date().addingTimeInterval(-30 * 60))
      let predicate = NSPredicate(format: "subsystem == %@", Log.subsystem)
      guard let entries = try? store.getEntries(at: start, matching: predicate) else { return nil }
      let time = Date.FormatStyle()
        .hour(.twoDigits(amPM: .omitted)).minute(.twoDigits).second(.twoDigits)
        .secondFraction(.fractional(3))
      var lines: [String] = []
      for case let entry as OSLogEntryLog in entries {
        let level: String
        switch entry.level {
        case .error: level = "E"
        case .fault: level = "F"
        case .notice: level = "N"
        case .info: level = "I"
        case .debug: level = "D"
        default: level = "-"
        }
        lines.append("\(entry.date.formatted(time)) \(level) \(entry.category): \(entry.composedMessage)")
      }
      // Keep the tail: the lines just before the sender opened the form.
      var kept: [String] = []
      var count = 0
      for line in lines.reversed() {
        let cost = line.count + 1
        guard count + cost <= appLogMaxChars else { break }
        kept.append(line)
        count += cost
      }
      return kept.isEmpty ? nil : kept.reversed().joined(separator: "\n")
    }.value
  }
}
