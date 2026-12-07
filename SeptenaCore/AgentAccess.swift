import Foundation

/// The cached "Claude connected" signal for Discuss (`AIPolicy`). Claude counts
/// as connected when the account has at least one agent (`GET /v1/access`), the
/// same rule as Android; the backend cannot tell which agent is Claude.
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
    claudeConnected = !(access?.connections.isEmpty ?? true)
  }

  /// Reads the account fresh, then answers `claudeConnected`. A failed read
  /// keeps the last answer. Signed out: false.
  @discardableResult
  func refresh() async -> Bool {
    guard TaskSyncEngine.shared.signedIn else {
      claudeConnected = false
      return false
    }
    if let access = try? await TaskBackendClient.shared.access() { update(access) }
    return claudeConnected
  }
}
