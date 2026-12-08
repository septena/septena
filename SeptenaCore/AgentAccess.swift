import Foundation

/// The cached "Claude connected" signal for Discuss (`AIPolicy`). Claude counts
/// as connected when the account has at least one agent (`GET /v1/access`), the
/// same rule as Android and web; the backend cannot tell which agent is Claude.
/// Settings ▸ Agents feeds it after every change (`update`); launch, foreground
/// and every Discuss tap call `refresh`.
@MainActor
@Observable
final class AgentAccess {
  static let shared = AgentAccess()

  /// False until the server answered, and while signed out.
  private(set) var claudeConnected = false

  private init() {}

  /// Records the account's agents after a read.
  func update(_ access: BackendAccess?) {
    claudeConnected = access?.hasConnectedAgent ?? false
  }

  /// Reads the account fresh. A failed read is `.unknown` (never "not
  /// connected") and keeps the cached value. Signed out: not connected.
  @discardableResult
  func refresh() async -> DiscussAccess {
    guard TaskSyncEngine.shared.signedIn else {
      claudeConnected = false
      return .notConnected
    }
    let read = try? await TaskBackendClient.shared.access()
    if let read { update(read) }
    return DiscussAccess(read: read)
  }
}
