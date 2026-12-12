// The id of the last failed request (docs/SUPPORT_SPEC.md §12). Every answer
// of the backend carries `X-Request-Id`. The client keeps the id of the last
// answer with status 400 or higher for 10 minutes, in memory only, so Get help
// can send it with the message.

import Foundation

final class SupportRequestIdMemory: @unchecked Sendable {
  static let shared = SupportRequestIdMemory()

  /// How long a failed request's id stays available.
  static let window: TimeInterval = 10 * 60
  static let header = "X-Request-Id"

  private let lock = NSLock()
  private var last: (id: String, at: Date)?

  /// Notes the id of an answer with status 400 or higher. Other answers, and
  /// answers without a well-formed id, change nothing.
  func note(status: Int, requestId: String?, now: Date = Date()) {
    guard status >= 400, let id = requestId, Self.isWellFormed(id) else { return }
    lock.lock()
    last = (id, now)
    lock.unlock()
  }

  /// The id of the last failed request in the past 10 minutes, or nil.
  func current(now: Date = Date()) -> String? {
    lock.lock()
    defer { lock.unlock() }
    guard let last, now.timeIntervalSince(last.at) <= Self.window else { return nil }
    return last.id
  }

  /// Same shape as the backend's `REQUEST_ID_PATTERN`.
  static func isWellFormed(_ id: String) -> Bool {
    guard id.hasPrefix("req_") else { return false }
    let rest = id.dropFirst(4)
    guard (8...40).contains(rest.count) else { return false }
    return rest.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") }
  }
}
