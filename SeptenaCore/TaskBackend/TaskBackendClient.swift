import CryptoKit
import Foundation
import os
import Security

// HTTP client for the task backend at api.septena.app
// (docs/SEPTENA_BACKEND.md; routes in ../septena-mcp-gateway/src/api/routes.ts).
//
// Auth: Sign in with Apple gives an identity token; POST /v1/auth/apple trades
// it (plus the raw nonce) for a 1-hour access token and a refresh token. The
// refresh token is replaced on every refresh. The server keeps the old one good
// until the new one is used (ADR 0040), so the client stores the new one in the
// Keychain before it uses the new access token: whatever fails before that, the
// stored token still works. It stays device-local (`synchronizable: false`):
// two devices sharing one token look like theft, and the server ends the session.
//
// UI-free. The Sign in with Apple sheet lives in the Mac settings pane.

enum TaskBackendError: LocalizedError, Equatable {
  case notSignedIn
  /// The Keychain did not answer (locked, or a failed write). The session is
  /// not lost: retry.
  case keychainUnavailable
  /// HTTP 402 plan-limit refusal (`{ error, limit, upsell, message }`, spec §6.3).
  case limitReached(BackendLimitError)
  case http(status: Int, code: String)
  case badResponse(String)
  case network(String)

  var errorDescription: String? {
    switch self {
    case .notSignedIn: return "Not signed in to Septena sync."
    case .keychainUnavailable: return "The Keychain is not available right now."
    case .limitReached(let limit): return limit.userMessage
    case .http(let status, let code): return "The server answered \(status) (\(code))."
    case .badResponse(let what): return "The server sent a reply the app couldn’t read (\(what))."
    case .network(let what): return "Network error: \(what)"
    }
  }
}

actor TaskBackendClient {
  static let shared = TaskBackendClient()

  static let baseURL = URL(string: "https://api.septena.app")!
  /// Sent as `X-Septena-Client`; the server logs writes as `app:<this>`.
  #if os(macOS)
  static let clientName = "septena-mac"
  #else
  static let clientName = "septena-ios"
  #endif
  /// Sent as `X-Septena-Version`, so support can see which build a device runs.
  static let clientVersion: String = {
    let info = Bundle.main.infoDictionary
    let version = info?["CFBundleShortVersionString"] as? String ?? "0"
    let build = info?["CFBundleVersion"] as? String ?? "0"
    return "\(version) (\(build))"
  }()
  private static let refreshAccount = "com.septena.taskBackend.refreshToken"

  private let session: URLSession
  private var accessToken: String?
  private var accessExpiry: Date = .distantPast
  /// One refresh at a time: a reply that loses the race is of no use.
  private var refreshTask: Task<String, Error>?

  init() {
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 60
    config.timeoutIntervalForResource = 600
    config.waitsForConnectivity = false
    session = URLSession(configuration: config)
  }

  // MARK: - Session

  /// True when this device holds a refresh token. Reads the Keychain only. A
  /// Keychain that does not answer is not a sign-out.
  nonisolated static var hasSession: Bool {
    KeychainStore.read(account: refreshAccount) != .missing
  }

  /// True while a refresh waits for its reply. The Mac app lets it finish
  /// before it quits.
  nonisolated static var isRefreshing: Bool { refreshing.withLock { $0 } }
  private static let refreshing = OSAllocatedUnfairLock(initialState: false)

  /// A one-time raw nonce and the value to hand Apple (`request.nonce`): the
  /// hex SHA-256 of the raw nonce. The server checks the token's nonce claim
  /// against the hash of the raw nonce we send it.
  nonisolated static func makeNonce() -> (raw: String, hashed: String) {
    var bytes = [UInt8](repeating: 0, count: 32)
    if SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) != errSecSuccess {
      bytes = (0..<32).map { _ in UInt8.random(in: 0...255) }
    }
    let raw = bytes.map { String(format: "%02x", $0) }.joined()
    let hashed = SHA256.hash(data: Data(raw.utf8)).map { String(format: "%02x", $0) }.joined()
    return (raw, hashed)
  }

  /// Returns the backend user id of the new session. Throws
  /// `BackendAccountExistsError` on 409 `account_exists` (ADR 0047 decision 5).
  @discardableResult
  func signIn(identityToken: String, rawNonce: String) async throws -> String {
    let body = try JSONEncoder().encode(["identityToken": identityToken, "nonce": rawNonce])
    let (data, status) = try await perform(path: "/v1/auth/apple", method: "POST", body: body, auth: nil)
    if status == 409, let collision = Self.accountExistsError(from: data) { throw collision }
    guard status == 200 else { throw Self.httpError(status, data) }
    let session = try decode(BackendSession.self, from: data, what: "session")
    try adopt(session)
    return session.userId
  }

  /// Top-level OIDC redirect URL for Google, Microsoft, or Web Sign in with Apple.
  nonisolated static func oidcStartURL(provider: String, returnTo: String) -> URL? {
    var comps = URLComponents(url: baseURL.appendingPathComponent("v1/auth/oidc/\(provider)/start"), resolvingAgainstBaseURL: false)
    comps?.queryItems = [URLQueryItem(name: "return_to", value: returnTo)]
    return comps?.url
  }

  /// Trades a one-time OIDC callback code (`POST /v1/auth/oidc/redeem`) for a session.
  @discardableResult
  func redeemOidcSignIn(code: String) async throws -> String {
    let body = try JSONEncoder().encode(["code": code])
    let (data, status) = try await perform(path: "/v1/auth/oidc/redeem", method: "POST", body: body, auth: nil)
    if status == 409, let collision = Self.accountExistsError(from: data) { throw collision }
    guard status == 200 else { throw Self.httpError(status, data) }
    let session = try decode(BackendSession.self, from: data, what: "session")
    try adopt(session)
    return session.userId
  }

  /// Completes a no-silent-linking email collision step (`POST /v1/auth/link/complete`).
  @discardableResult
  func completeCollisionLink(linkToken: String, code: String) async throws -> String {
    let body = try JSONEncoder().encode(["linkToken": linkToken, "code": code])
    let (data, status) = try await perform(path: "/v1/auth/link/complete", method: "POST", body: body, auth: nil)
    guard status == 200 else { throw Self.emailError(status, data) }
    let session = try decode(BackendSession.self, from: data, what: "session")
    try adopt(session)
    return session.userId
  }

  /// Lists linked sign-in methods on the signed-in account (`GET /v1/auth/identities`, #643).
  func listIdentities() async throws -> BackendLinkedIdentities {
    let (data, status) = try await authed(path: "/v1/auth/identities", method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendLinkedIdentities.self, from: data, what: "sign-in methods")
  }

  /// Unlinks one sign-in method (`DELETE /v1/auth/identities/:id`); refuses the last one.
  func unlinkIdentity(id: String) async throws -> BackendLinkedIdentities {
    let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
    let (data, status) = try await authed(path: "/v1/auth/identities/\(encoded)", method: "DELETE", body: nil)
    if status == 409 { throw BackendAuthLinkError.lastMethod }
    if status == 404 { throw BackendAuthLinkError.notFound }
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendLinkedIdentities.self, from: data, what: "sign-in methods")
  }

  /// Sends a 6-digit code to add an email address to the signed-in account.
  func startLinkEmail(email: String) async throws -> BackendEmailCodeSent {
    let body = try JSONEncoder().encode(["email": email])
    let (data, status) = try await authed(path: "/v1/auth/link/email/start", method: "POST", body: body)
    guard status == 202 else { throw Self.emailError(status, data) }
    return try decode(BackendEmailCodeSent.self, from: data, what: "email code")
  }

  /// Verifies the emailed code and attaches the email to the signed-in account.
  func verifyLinkEmail(email: String, code: String) async throws -> BackendLinkedIdentities {
    let body = try JSONEncoder().encode(["email": email, "code": code])
    let (data, status) = try await authed(path: "/v1/auth/link/email/verify", method: "POST", body: body)
    if status == 409 { throw BackendAuthLinkError.alreadyLinked }
    guard status == 200 else { throw Self.emailError(status, data) }
    return try decode(BackendLinkedIdentities.self, from: data, what: "sign-in methods")
  }

  /// Links native Sign in with Apple to the signed-in account (`POST /v1/auth/link/apple`).
  func linkApple(identityToken: String, rawNonce: String) async throws -> BackendLinkedIdentities {
    let body = try JSONEncoder().encode(["identityToken": identityToken, "nonce": rawNonce])
    let (data, status) = try await authed(path: "/v1/auth/link/apple", method: "POST", body: body)
    if status == 409 { throw BackendAuthLinkError.alreadyLinked }
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendLinkedIdentities.self, from: data, what: "sign-in methods")
  }

  /// Starts a web OIDC redirect URL to link Apple, Google, or Microsoft to this account.
  func startLinkOidc(provider: String, returnTo: String) async throws -> URL {
    let body = try JSONEncoder().encode(["provider": provider, "returnTo": returnTo])
    let (data, status) = try await authed(path: "/v1/auth/link/oidc/start", method: "POST", body: body)
    if status == 503 { throw BackendAuthLinkError.providerOff }
    guard status == 200 else { throw Self.httpError(status, data) }
    struct Reply: Decodable { let url: String }
    let reply = try decode(Reply.self, from: data, what: "link url")
    guard let url = URL(string: reply.url) else { throw TaskBackendError.badResponse("link url") }
    return url
  }

  /// Completes a signed-in OIDC link callback (`POST /v1/auth/oidc/redeem` with Bearer).
  func redeemOidcLink(code: String) async throws -> BackendLinkedIdentities {
    let body = try JSONEncoder().encode(["code": code])
    let (data, status) = try await authed(path: "/v1/auth/oidc/redeem", method: "POST", body: body)
    if status == 409 { throw BackendAuthLinkError.alreadyLinked }
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendLinkedIdentities.self, from: data, what: "sign-in methods")
  }

  /// Starts sign-in by device approval (`POST /v1/auth/device/start`,
  /// ADR 0016): the code a signed-in Septena approves.
  func startDeviceSignIn(clientName: String) async throws -> BackendDeviceCode {
    let body = try JSONEncoder().encode(["clientName": clientName])
    let (data, status) = try await perform(path: "/v1/auth/device/start", method: "POST", body: body, auth: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendDeviceCode.self, from: data, what: "sign-in code")
  }

  /// One poll of a started sign-in (`POST /v1/auth/device/poll`). The server
  /// hands the session over once, so the caller must adopt it.
  func pollDeviceSignIn(_ device: BackendDeviceCode) async throws -> BackendDevicePoll {
    let body = try JSONEncoder().encode(["code": device.code, "pollSecret": device.pollSecret])
    let (data, status) = try await perform(path: "/v1/auth/device/poll", method: "POST", body: body, auth: nil)
    switch status {
    case 200: return .approved(try decode(BackendSession.self, from: data, what: "session"))
    case 202: return .pending
    case 410:
      let code = (try? JSONDecoder().decode(BackendErrorBody.self, from: data))?.error
      return code == "denied" ? .denied : .expired
    default: throw Self.httpError(status, data)
    }
  }

  /// The sign-in methods this server has on (`GET /v1/auth/methods`), with capability flags.
  func signInMethodEntries() async throws -> [BackendAuthMethods.Method] {
    let (data, status) = try await perform(path: "/v1/auth/methods", method: "GET", body: nil, auth: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendAuthMethods.self, from: data, what: "sign-in methods").methods
  }

  /// The sign-in methods this server has on (`GET /v1/auth/methods`).
  func signInMethods() async throws -> [String] {
    try await signInMethodEntries().map(\.id)
  }

  /// Mails a sign-in code to `email` (`POST /v1/auth/email/start`). Throws
  /// `BackendEmailSignInError` for the server's refusals.
  func startEmailSignIn(email: String) async throws -> BackendEmailCodeSent {
    let body = try JSONEncoder().encode(["email": email])
    let (data, status) = try await perform(path: "/v1/auth/email/start", method: "POST", body: body, auth: nil)
    guard status == 202 else { throw Self.emailError(status, data) }
    return try decode(BackendEmailCodeSent.self, from: data, what: "email code")
  }

  /// Trades the mailed code for a session (`POST /v1/auth/email/verify`) and
  /// stores it like an Apple sign-in. A new address creates an account.
  /// Returns the backend user id.
  @discardableResult
  func verifyEmailSignIn(email: String, code: String) async throws -> String {
    let body = try JSONEncoder().encode(["email": email, "code": code])
    let (data, status) = try await perform(path: "/v1/auth/email/verify", method: "POST", body: body, auth: nil)
    guard status == 200 else { throw Self.emailError(status, data) }
    let session = try decode(BackendSession.self, from: data, what: "session")
    try adopt(session)
    return session.userId
  }

  /// Adopts the session of an approved device sign-in. Returns its user id.
  @discardableResult
  func adoptDeviceSession(_ session: BackendSession) throws -> String {
    try adopt(session)
    return session.userId
  }

  func signOut() async {
    if let token = KeychainStore.load(account: Self.refreshAccount),
       let body = try? JSONEncoder().encode(["refreshToken": token]) {
      // Best effort: the local session goes away even when the server call fails.
      _ = try? await perform(path: "/v1/auth/signout", method: "POST", body: body, auth: nil)
    }
    KeychainStore.delete(account: Self.refreshAccount)
    accessToken = nil
    accessExpiry = .distantPast
  }

  /// Deletes the account on the backend (`DELETE /v1/account`): the server
  /// empties the user's task store (tasks, areas, projects, conversations,
  /// settings) and their attachment files (docs/SEPTENA_BACKEND.md §10).
  /// Then drops the local session. Throws, and keeps the session, when the
  /// server did not confirm.
  func deleteAccount() async throws {
    let (data, status) = try await authed(path: "/v1/account", method: "DELETE", body: nil)
    guard status == 204 || status == 200 else { throw Self.httpError(status, data) }
    // No sign-out call: the server's store is empty, so the refresh token
    // fails its next rotation anyway.
    KeychainStore.delete(account: Self.refreshAccount)
    accessToken = nil
    accessExpiry = .distantPast
  }

  private func adopt(_ s: BackendSession) throws {
    // Store the new refresh token first. Using the access token retires the
    // old one, so a token that was not stored must stay unused.
    guard KeychainStore.store(s.refreshToken, account: Self.refreshAccount, synchronizable: false) else {
      throw TaskBackendError.keychainUnavailable
    }
    accessToken = s.accessToken
    accessExpiry = Date().addingTimeInterval(TimeInterval(max(s.expiresIn - 60, 0)))
  }

  private func validAccessToken(forceRefresh: Bool) async throws -> String {
    if !forceRefresh, let accessToken, Date() < accessExpiry { return accessToken }
    if let refreshTask { return try await refreshTask.value }
    let task = Task<String, Error> { try await self.refresh() }
    refreshTask = task
    defer { refreshTask = nil }
    return try await task.value
  }

  private func refresh() async throws -> String {
    let token: String
    switch KeychainStore.read(account: Self.refreshAccount) {
    case .found(let stored): token = stored
    case .missing: throw TaskBackendError.notSignedIn
    case .unavailable: throw TaskBackendError.keychainUnavailable
    }
    Self.refreshing.withLock { $0 = true }
    defer { Self.refreshing.withLock { $0 = false } }
    let body = try JSONEncoder().encode(["refreshToken": token])
    let (data, status) = try await perform(path: "/v1/auth/refresh", method: "POST", body: body, auth: nil)
    if status == 401, (try? JSONDecoder().decode(BackendErrorBody.self, from: data))?.error == "invalid_grant" {
      // Our server ended the session. Any other 401 (a proxy, a captive
      // portal) is an ordinary failure below. A sign-in that landed while we
      // waited keeps its token.
      accessToken = nil
      guard KeychainStore.load(account: Self.refreshAccount) == token else {
        throw TaskBackendError.network("the session changed")
      }
      KeychainStore.delete(account: Self.refreshAccount)
      // The account was deleted (here or on another device) or this session
      // was revoked: the engine wipes this device's copy of it (#1593).
      Task { @MainActor in NotificationCenter.default.post(name: .septenaSessionEnded, object: nil) }
      throw TaskBackendError.notSignedIn
    }
    guard status == 200 else { throw Self.httpError(status, data) }
    let s = try decode(BackendSession.self, from: data, what: "session")
    // A sign-out or sign-in that landed while we waited wins.
    switch KeychainStore.read(account: Self.refreshAccount) {
    case .missing: throw TaskBackendError.notSignedIn
    case .found(let stored) where stored != token: throw TaskBackendError.network("the session changed")
    case .found, .unavailable: try adopt(s)
    }
    return s.accessToken
  }

  // MARK: - Sync

  enum PushOutcome: Sendable {
    case ok(BackendPushResponse)
    /// HTTP 400: the Worker's validation refused the whole batch.
    case refused(BackendErrorBody?)
  }

  func push(_ ops: [BackendOp]) async throws -> PushOutcome {
    let body = try JSONEncoder().encode(BackendPushBody(ops: ops.map(\.body)))
    let (data, status) = try await authed(path: "/v1/sync/push", method: "POST", body: body)
    if status == 400 { return .refused(try? JSONDecoder().decode(BackendErrorBody.self, from: data)) }
    guard status == 200 else { throw Self.httpError(status, data) }
    let result = try decode(BackendPushResponse.self, from: data, what: "push")
    guard result.results.map(\.clientOpId) == ops.map(\.clientOpId) else {
      throw TaskBackendError.badResponse("push results do not match the ops sent")
    }
    return .ok(result)
  }

  func pull(since: Int, limit: Int = RegistryEntityLimits.maxPull) async throws -> BackendPullResponse {
    // `settings=1`, `checklists=1`, `tags=1`, `refs=1` & `doSessions=1`: this client syncs those entities.
    // Without them the server omits those rows so older builds decode cleanly.
    // `statDays=1`: the account's `stat_days` table (docs/USER_STATS_SPEC.md §5.1).
    // `levelOffers=1`: the open level offers (ADR 0098).
    // `agentRuns=1`: the newest 20 agent runs per task (#1914).
    let (data, status) = try await authed(path: "/v1/sync/pull?since=\(since)&limit=\(limit)&settings=1&checklists=1&tags=1&refs=1&doSessions=1&repeatWindows=1&statDays=1&levelOffers=1&agentRuns=1",
                                          method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendPullResponse.self, from: data, what: "pull")
  }

  /// Uploads an attachment's bytes. The metadata row must exist first and its
  /// `byteCount` must equal the file size, or the server answers 404 / 409.
  func uploadAttachment(id: String, fileURL: URL, contentType: String) async throws {
    let data: Data
    do { data = try Data(contentsOf: fileURL) } catch { throw TaskBackendError.badResponse("file unreadable") }
    let encodedID = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
    let (body, status) = try await authed(path: "/v1/attachments/\(encodedID)", method: "PUT", body: data,
                                          contentType: contentType)
    guard status == 200 else { throw Self.httpError(status, body) }
  }

  /// Downloads an attachment's bytes (`GET /v1/attachments/:id`) and writes
  /// them atomically to `destination`. Returns the byte count.
  @discardableResult
  func downloadAttachment(id: String, to destination: URL) async throws -> Int {
    let encodedID = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
    let (data, status) = try await authed(path: "/v1/attachments/\(encodedID)", method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    do { try data.write(to: destination, options: .atomic) } catch {
      throw TaskBackendError.badResponse("file not writable")
    }
    return data.count
  }

  /// The upgrade request for the live-nudge socket (`GET /v1/sync/ws`), with
  /// a fresh bearer token. The caller opens the socket; it carries `{ rev }`
  /// nudges only (docs/SEPTENA_BACKEND.md §6.3).
  func webSocketRequest() async throws -> URLRequest {
    let token = try await validAccessToken(forceRefresh: false)
    guard let https = URL(string: "/v1/sync/ws", relativeTo: Self.baseURL)?.absoluteURL,
          var parts = URLComponents(url: https, resolvingAgainstBaseURL: false) else {
      throw TaskBackendError.badResponse("bad path")
    }
    parts.scheme = "wss"
    guard let url = parts.url else { throw TaskBackendError.badResponse("bad path") }
    var request = URLRequest(url: url)
    request.setValue(Self.clientName, forHTTPHeaderField: "X-Septena-Client")
    request.setValue(Self.clientVersion, forHTTPHeaderField: "X-Septena-Version")
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    return request
  }

  func decisionHistory(before: Int?) async throws -> [ReviewDecisionRecord] {
    let path = "/v1/changes/decisions" + (before.map { "?before=\($0)" } ?? "")
    let (data, status) = try await authed(path: path, method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try JSONDecoder().decode([ReviewDecisionRecord].self, from: data)
  }

  /// Reopens a completed (including `agent_verified_done` within 7 days) task (`POST /v1/tasks/:id/reopen`).
  func reopenTask(id: String) async throws {
    let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
    let (data, status) = try await authed(path: "/v1/tasks/\(encoded)/reopen", method: "POST", body: Data("{}".utf8))
    guard (200..<300).contains(status) else { throw Self.httpError(status, data) }
  }

  // MARK: - History

  /// One task's change log, newest first (`GET /v1/changes?entity=task&id=`).
  /// Page back with `before`: the smallest `rev` already shown.
  /// The page also says when the plan's window hid older changes.
  func history(taskID: String, limit: Int = TaskHistory.pageSize, before: Int? = nil) async throws -> BackendChangesResponse {
    var parts = URLComponents()
    parts.path = "/v1/changes"
    parts.queryItems = [
      URLQueryItem(name: "entity", value: BackendEntity.task.rawValue),
      URLQueryItem(name: "id", value: taskID),
      URLQueryItem(name: "limit", value: String(min(max(limit, 1), 500))),
    ] + (before.map { [URLQueryItem(name: "before", value: String($0))] } ?? [])
    guard let path = parts.string else { throw TaskBackendError.badResponse("bad path") }
    let (data, status) = try await authed(path: path, method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendChangesResponse.self, from: data, what: "history")
  }

  /// Permanent version history of a project's or area's notes, newest first
  /// (`GET /v1/notes/history`, docs/PROJECT_NOTES_SPEC.md §6).
  func noteHistory(
    container: ContainerNotes.Container,
    id: String,
    before: Int? = nil,
    limit: Int = 50,
    includeBody: Bool = true
  ) async throws -> BackendNoteHistoryResponse {
    var parts = URLComponents()
    parts.path = "/v1/notes/history"
    parts.queryItems = [
      URLQueryItem(name: "container", value: container.rawValue),
      URLQueryItem(name: "id", value: id),
      URLQueryItem(name: "limit", value: String(min(max(limit, 1), 100))),
      URLQueryItem(name: "includeBody", value: includeBody ? "1" : "0"),
    ] + (before.map { [URLQueryItem(name: "before", value: String($0))] } ?? [])
    guard let path = parts.string else { throw TaskBackendError.badResponse("bad path") }
    let (data, status) = try await authed(path: path, method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendNoteHistoryResponse.self, from: data, what: "notes history")
  }

  // MARK: - Sign-in approval (a new device, or the Claude connector)

  /// What a sign-in code asks for, read before the user approves it
  /// (`POST /v1/pair/inspect`). A "device" code gives a new device a full app
  /// session (ADR 0016); a "connector" code gives Claude MCP task access.
  func inspectPairing(code: String) async throws -> BackendPairingRequest {
    let body = try JSONEncoder().encode(["code": code])
    let (data, status) = try await authed(path: "/v1/pair/inspect", method: "POST", body: body)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendPairingRequest.self, from: data, what: "sign-in request")
  }

  /// Approves a sign-in code. `kind` is the kind the user confirmed; the
  /// server approves nothing if the code is of another kind. Sends the device
  /// time zone, which decides what "today" means for the connector. For a
  /// connector code, `agentName` names the new agent and `replaces` is the
  /// agent (connection id) it takes the place of. Returns the client name.
  @discardableResult
  func approvePairing(
    code: String,
    kind: BackendPairingRequest.Kind? = nil,
    agentName: String? = nil,
    replaces: String? = nil
  ) async throws -> String {
    struct Approval: Decodable { let client: String }
    var fields = ["code": code, "timeZone": TimeZone.current.identifier]
    if let kind { fields["kind"] = kind.rawValue }
    if kind == .connector {
      let name = agentName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      if !name.isEmpty { fields["name"] = String(name.prefix(Self.agentNameMax)) }
      if let replaces { fields["replaces"] = replaces }
    }
    let body = try JSONEncoder().encode(fields)
    let (data, status) = try await authed(path: "/v1/pair/approve", method: "POST", body: body)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(Approval.self, from: data, what: "pairing").client
  }

  /// The caller's plan (`GET /v1/entitlement`, docs/SYNC_SUBSCRIPTION_SPEC.md
  /// §6). The server decides; the app only shows what it says.
  func entitlement() async throws -> BackendEntitlement {
    let (data, status) = try await authed(path: "/v1/entitlement", method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendEntitlement.self, from: data, what: "entitlement")
  }

  /// Hands one StoreKit 2 transaction to the server
  /// (`POST /v1/entitlement/apple`, spec §5). Returns the HTTP status: 200
  /// means the server recorded it; 400 / 403 / 422 mean it never will (bad
  /// signature, another account's token, a product it does not sell). A
  /// network error throws, so the caller keeps the transaction and retries.
  func postAppleTransaction(signedTransaction: String) async throws -> Int {
    let body = try JSONEncoder().encode(["signedTransaction": signedTransaction])
    let (_, status) = try await authed(path: "/v1/entitlement/apple", method: "POST", body: body)
    return status
  }

  /// Reconciles the signed-in account's purchases from RevenueCat onto the
  /// server's entitlement table (`POST /v1/entitlement/revenuecat/sync`, #726).
  func syncRevenueCatEntitlement() async throws -> Int {
    let (_, status) = try await authed(path: "/v1/entitlement/revenuecat/sync", method: "POST", body: Data("{}".utf8))
    return status
  }

  /// The web checkout link for one registry price id
  /// (`POST /v1/entitlement/web-checkout`, #43). The Developer ID Mac
  /// download sells through it (#683): it opens in the browser. Throws
  /// `.http(409, "owned_elsewhere")` when a store subscription is active.
  func webCheckoutURL(price: String) async throws -> URL {
    let body = try JSONEncoder().encode(["price": price])
    let (data, status) = try await authed(path: "/v1/entitlement/web-checkout", method: "POST", body: body)
    guard status == 200 else { throw Self.httpError(status, data) }
    struct Link: Decodable { let url: String }
    let link = try decode(Link.self, from: data, what: "checkout link")
    guard let url = URL(string: link.url), url.scheme == "https" else { throw TaskBackendError.badResponse("checkout link") }
    return url
  }

  /// The customer portal for a plan bought on the web, or nil
  /// (`GET /v1/entitlement/manage`, #43).
  func webManageURL() async throws -> URL? {
    let (data, status) = try await authed(path: "/v1/entitlement/manage", method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    struct Link: Decodable { let url: String? }
    let link = try decode(Link.self, from: data, what: "portal link")
    guard let raw = link.url, let url = URL(string: raw), url.scheme == "https" else { return nil }
    return url
  }

  // MARK: - Devices and agents

  /// Longest agent name the server takes (backend `AGENT_NAME_MAX`).
  static let agentNameMax = 40

  /// Every place the account is signed in (`GET /v1/access`).
  func access() async throws -> BackendAccess {
    let (data, status) = try await authed(path: "/v1/access", method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendAccess.self, from: data, what: "access")
  }

  /// Signs another device out (`DELETE /v1/access/devices/:sid`). The server
  /// refuses this device's own session; use `signOut()` for that.
  func signOutDevice(sid: String) async throws {
    guard let id = UUID(uuidString: sid) else { throw TaskBackendError.badResponse("device id") }
    let (data, status) = try await authed(path: "/v1/access/devices/\(id.uuidString.lowercased())", method: "DELETE", body: nil)
    guard status == 204 else { throw Self.httpError(status, data) }
  }

  /// Disconnects one connected app (`DELETE /v1/access/connections/:id`).
  func disconnect(connectionID: String) async throws {
    guard connectionID.range(of: "^[A-Za-z0-9_-]{8,64}$", options: .regularExpression) != nil else {
      throw TaskBackendError.badResponse("connection id")
    }
    let (data, status) = try await authed(path: "/v1/access/connections/\(connectionID)", method: "DELETE", body: nil)
    guard status == 204 else { throw Self.httpError(status, data) }
  }

  /// Renames one agent (`PATCH /v1/access/connections/:id`). nil or blank
  /// goes back to the name the app registered with.
  func renameAgent(connectionID: String, name: String?) async throws {
    guard connectionID.range(of: "^[A-Za-z0-9_-]{8,64}$", options: .regularExpression) != nil else {
      throw TaskBackendError.badResponse("connection id")
    }
    let clean = (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    // `name: null` must be sent, not left out: the server requires the key.
    let body = clean.isEmpty
      ? Data(#"{"name":null}"#.utf8)
      : try JSONEncoder().encode(["name": String(clean.prefix(Self.agentNameMax))])
    let (data, status) = try await authed(path: "/v1/access/connections/\(connectionID)", method: "PATCH", body: body)
    guard status == 204 else { throw Self.httpError(status, data) }
  }

  /// Sets one agent's level (`PATCH /v1/access/connections/:id`, ADR 0096):
  /// every state takes the level's value.
  func setAgentLevel(connectionID: String, level: String) async throws {
    let body = try JSONEncoder().encode(["level": level])
    try await patchConnection(connectionID, body: body)
  }

  /// Sets the areas one agent may see. nil = every list; the id `none` is
  /// the Inbox and tasks with no area.
  func setAgentAreas(connectionID: String, areas: [String]?) async throws {
    // `areas: null` must be sent, not left out: null means every list.
    let body = try areas.map { try JSONEncoder().encode(["areas": $0]) } ?? Data(#"{"areas":null}"#.utf8)
    try await patchConnection(connectionID, body: body)
  }

  /// Pauses or resumes one agent (`PATCH /v1/access/connections/:id`, #1916).
  /// Its level and lists stay as they are.
  func setAgentPaused(connectionID: String, paused: Bool) async throws {
    let body = try JSONEncoder().encode(["paused": paused])
    try await patchConnection(connectionID, body: body)
  }

  /// One agent's changes and refused writes, newest first
  /// (`GET /v1/access/connections/:id/activity`).
  func agentActivity(connectionID: String, limit: Int = 100) async throws -> [BackendAgentActivityEntry] {
    try Self.checkConnectionID(connectionID)
    let (data, status) = try await authed(path: "/v1/access/connections/\(connectionID)/activity?limit=\(limit)&held=1", method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendAgentActivity.self, from: data, what: "agent activity").entries
  }

  /// Undoes one change an agent made, as the person (ADR 0097,
  /// `POST /v1/access/connections/:id/activity/:rev/undo`). False when the
  /// row changed since, so nothing was undone.
  func undoAgentChange(connectionID: String, rev: Int) async throws -> Bool {
    try Self.checkConnectionID(connectionID)
    let (data, status) = try await authed(path: "/v1/access/connections/\(connectionID)/activity/\(rev)/undo", method: "POST", body: nil)
    if status == 409 { return false }
    guard status == 200 else { throw Self.httpError(status, data) }
    return true
  }

  /// The person's answer to a level offer (ADR 0098,
  /// `POST /v1/access/connections/:id/offer`). False when the offer no longer
  /// holds, so nothing changed.
  func answerLevelOffer(_ offer: LevelOffer, allow: Bool) async throws -> Bool {
    try Self.checkConnectionID(offer.connection)
    let body = try JSONEncoder().encode(["offer": offer.id, "answer": allow ? "allow" : "not_now"])
    let (data, status) = try await authed(path: "/v1/access/connections/\(offer.connection)/offer", method: "POST", body: body)
    if status == 409 || status == 404 { return false }
    guard status == 200 else { throw Self.httpError(status, data) }
    return true
  }

  /// Retries a failed agent start (`POST /v1/tasks/:id/runs/:runId/retry`, #1914).
  enum AgentRunRetryResult: Sendable {
    case ok(AgentRun)
    case paused
    case stopped
    case stale
  }

  func retryAgentRun(taskID: String, runID: String) async throws -> AgentRunRetryResult {
    let tid = taskID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? taskID
    let rid = runID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? runID
    let (data, status) = try await authed(path: "/v1/tasks/\(tid)/runs/\(rid)/retry", method: "POST", body: nil)
    if status == 409 || status == 422 {
      struct RefusalBody: Decodable { let reason: String? }
      let reason = (try? JSONDecoder().decode(RefusalBody.self, from: data))?.reason
      if reason == "paused" { return .paused }
      if reason == "stopped" { return .stopped }
      return .stale
    }
    if status == 404 { return .stale }
    guard status == 200 else { throw Self.httpError(status, data) }
    let decoded = try decode(BackendRetryAgentRunResponse.self, from: data, what: "retryAgentRun")
    return .ok(decoded.run)
  }

  private func patchConnection(_ connectionID: String, body: Data) async throws {
    try Self.checkConnectionID(connectionID)
    let (data, status) = try await authed(path: "/v1/access/connections/\(connectionID)", method: "PATCH", body: body)
    guard status == 204 else { throw Self.httpError(status, data) }
  }

  private static func checkConnectionID(_ connectionID: String) throws {
    guard connectionID.range(of: "^[A-Za-z0-9_-]{8,64}$", options: .regularExpression) != nil else {
      throw TaskBackendError.badResponse("connection id")
    }
  }

  /// A new agent key (`POST /v1/access/keys`, #86). The server returns the
  /// key in this reply only.
  struct CreatedAgentKey: Decodable, Sendable, Hashable {
    let id: String
    let key: String
    let name: String
    let scope: String
  }

  /// Creates an agent key with read and write access. The key's row in the
  /// Agents list is `id`: rename and disconnect it like any agent.
  func createAgentKey(name: String) async throws -> CreatedAgentKey {
    let clean = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.agentNameMax))
    guard !clean.isEmpty else { throw TaskBackendError.badResponse("agent name") }
    let body = try JSONEncoder().encode(["name": clean, "access": "write"])
    let (data, status) = try await authed(path: "/v1/access/keys", method: "POST", body: body)
    guard status == 201 else { throw Self.httpError(status, data) }
    return try decode(CreatedAgentKey.self, from: data, what: "agent key")
  }

  // MARK: - Account avatar (#857, backend/src/api/avatar.ts)

  func getAccount() async throws -> BackendAccount {
    let (data, status) = try await authed(path: "/v1/account", method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendAccount.self, from: data, what: "account")
  }

  /// Initials or an emoji. A late offline edit older than the stored one
  /// answers `applied: false` with the stored avatar.
  func patchAvatar(_ patch: AccountAvatarPatch) async throws -> BackendAvatarReply {
    let body = try JSONEncoder().encode(patch)
    let (data, status) = try await authed(path: "/v1/account/avatar", method: "PATCH", body: body)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendAvatarReply.self, from: data, what: "avatar")
  }

  /// A square JPEG (`RegistryAvatar.photoSize`). 413 when it is over
  /// `RegistryAvatar.maxPhotoBytes`, 415 when it is not an image.
  func putAvatarPhoto(_ jpeg: Data) async throws -> BackendAvatarReply {
    let (data, status) = try await authed(path: "/v1/account/avatar", method: "PUT", body: jpeg,
                                          contentType: "image/jpeg")
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendAvatarReply.self, from: data, what: "avatar")
  }

  /// Back to initials. The server keeps the color and typed initials and
  /// deletes the photo.
  func deleteAvatar() async throws -> AccountAvatar {
    let (data, status) = try await authed(path: "/v1/account/avatar", method: "DELETE", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendAvatarReply.self, from: data, what: "avatar").avatar
  }

  /// This account's photo bytes.
  func avatarPhoto(photoId: String) async throws -> Data {
    try await photoBytes(path: "/v1/account/avatar/photo?v=\(Self.queryValue(photoId))")
  }

  /// A member's photo bytes. 404 unless this account is a member of the share.
  func memberAvatarPhoto(shareID: String, memberID: String, photoId: String) async throws -> Data {
    let share = shareID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? shareID
    let member = memberID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? memberID
    return try await photoBytes(path: "/v1/shares/\(share)/members/\(member)/avatar?v=\(Self.queryValue(photoId))")
  }

  private func photoBytes(path: String) async throws -> Data {
    let (data, status) = try await authed(path: path, method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    guard !data.isEmpty else { throw TaskBackendError.badResponse("photo") }
    return data
  }

  private static func queryValue(_ value: String) -> String {
    var allowed = CharacterSet.urlQueryAllowed
    allowed.remove(charactersIn: "&=+?#")
    return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
  }

  // MARK: - Shared projects (docs/PROJECT_SHARING_SPEC.md)

  func createShare(projectID: String, name: String) async throws -> ProjectShare {
    let body = try JSONEncoder().encode(["projectId": projectID, "name": name])
    let (data, status) = try await authed(path: "/v1/shares", method: "POST", body: body)
    guard status == 201 else { throw Self.httpError(status, data) }
    return try decode(BackendShareCreated.self, from: data, what: "share").share
  }

  func shareDetails(id: String) async throws -> BackendShareDetails {
    let (data, status) = try await authed(path: "/v1/shares/\(id)", method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendShareDetails.self, from: data, what: "share")
  }

  /// A new invite link. The server shows it once.
  func inviteToShare(id: String) async throws -> URL {
    let (data, status) = try await authed(path: "/v1/shares/\(id)/invites", method: "POST", body: Data("{}".utf8))
    guard status == 201 else { throw Self.httpError(status, data) }
    guard let url = URL(string: try decode(BackendShareInvite.self, from: data, what: "invite").url) else {
      throw TaskBackendError.badResponse("invite")
    }
    return url
  }

  func revokeShareInvite(shareID: String, inviteID: String) async throws {
    try await deleteShare("/v1/shares/\(shareID)/invites/\(inviteID)")
  }

  /// Removes a member; with this account's own member id, leaves.
  func endShareMembership(shareID: String, memberID: String) async throws {
    try await deleteShare("/v1/shares/\(shareID)/members/\(memberID)")
  }

  func stopSharing(id: String) async throws {
    try await deleteShare("/v1/shares/\(id)")
  }

  private func deleteShare(_ path: String) async throws {
    let (data, status) = try await authed(path: path, method: "DELETE", body: nil)
    guard status == 204 else { throw Self.httpError(status, data) }
  }

  func previewShare(token: String) async throws -> BackendSharePreview {
    let body = try JSONEncoder().encode(["token": token])
    let (data, status) = try await authed(path: "/v1/shares/preview", method: "POST", body: body)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendSharePreview.self, from: data, what: "invite")
  }

  func joinShare(token: String, name: String) async throws -> BackendShareJoined {
    let body = try JSONEncoder().encode(["token": token, "name": name])
    let (data, status) = try await authed(path: "/v1/shares/join", method: "POST", body: body)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendShareJoined.self, from: data, what: "join")
  }

  // MARK: - Companion device (Apple Watch)

  /// Mints a SEPARATE session for the paired watch (`POST /v1/auth/device`).
  /// Never adopted here: the refresh token rotates, so the phone and the
  /// watch must each own one. The caller hands it over WatchConnectivity.
  func mintDeviceSession() async throws -> BackendSession {
    let (data, status) = try await authed(path: "/v1/auth/device", method: "POST", body: Data("{}".utf8))
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendSession.self, from: data, what: "device session")
  }

  // MARK: - Private iCal Feed (IC1)

  func getIcalFeedSettings() async throws -> BackendIcalFeedSettings {
    let (data, status) = try await authed(path: "/v1/ical/settings", method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendIcalFeedSettings.self, from: data, what: "iCal feed settings")
  }

  func updateIcalFeedSettings(
    enabled: Bool? = nil,
    scope: BackendIcalScope? = nil,
    rotate: Bool? = nil
  ) async throws -> BackendIcalFeedSettings {
    struct Payload: Encodable {
      let enabled: Bool?
      let scope: BackendIcalScope?
      let rotate: Bool?
    }
    let body = try JSONEncoder().encode(Payload(enabled: enabled, scope: scope, rotate: rotate))
    let (data, status) = try await authed(path: "/v1/ical/settings", method: "POST", body: body)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendIcalFeedSettings.self, from: data, what: "iCal feed settings")
  }

  func disableIcalFeed() async throws {
    let (data, status) = try await authed(path: "/v1/ical/settings", method: "DELETE", body: nil)
    guard status == 204 || status == 200 else { throw Self.httpError(status, data) }
  }

  // MARK: - APNs Push Tokens (F1b #213)

  /// Registers this device's APNs hex token (`POST /v1/devices/push-token`)
  /// so agent question turns can deliver push notifications.
  func registerPushToken(
    _ hexToken: String,
    platform: String = "ios",
    sandbox: Bool,
    deviceId: String? = nil
  ) async throws {
    struct Payload: Encodable {
      let token: String
      let platform: String
      let sandbox: Bool
      let deviceId: String?
    }
    let body = try JSONEncoder().encode(
      Payload(token: hexToken.lowercased(), platform: platform, sandbox: sandbox, deviceId: deviceId)
    )
    let (data, status) = try await authed(path: "/v1/devices/push-token", method: "POST", body: body)
    guard status == 200 || status == 204 else { throw Self.httpError(status, data) }
  }

  /// Removes a previously registered APNs token (`DELETE /v1/devices/push-token`).
  func deletePushToken(_ hexToken: String) async throws {
    let body = try JSONEncoder().encode(["token": hexToken.lowercased()])
    let (data, status) = try await authed(path: "/v1/devices/push-token", method: "DELETE", body: body)
    guard status == 204 || status == 200 else { throw Self.httpError(status, data) }
  }

  // MARK: - Contact Support (ADR 0054, backend/src/support/)

  /// Signed in: the bearer token, plus the support key so a signed-out
  /// conversation moves to the account. Signed out: the support key alone.
  private func support(path: String, method: String, body: Data?, supportKey: String) async throws -> (Data, Int) {
    let headers = [SupportWire.keyHeader: supportKey]
    if Self.hasSession {
      return try await authed(path: path, method: method, body: body, headers: headers)
    }
    return try await perform(path: path, method: method, body: body, auth: nil, headers: headers)
  }

  func sendSupportMessage(_ message: SupportWire.Outgoing, supportKey: String) async throws -> SupportWire.Message {
    let body = try JSONEncoder().encode(message)
    let (data, status) = try await support(path: "/v1/support/messages", method: "POST", body: body, supportKey: supportKey)
    switch status {
    case 202:
      return try decode(SupportWire.Sent.self, from: data, what: "support message").message
    case 429:
      throw SupportWire.SendError.rateLimited
    case 400 where (try? JSONDecoder().decode(BackendErrorBody.self, from: data))?.error == "email_required":
      throw SupportWire.SendError.emailRequired
    default:
      throw Self.httpError(status, data)
    }
  }

  func supportConversation(supportKey: String) async throws -> SupportWire.Conversation {
    let (data, status) = try await support(path: "/v1/support/messages", method: "GET", body: nil, supportKey: supportKey)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(SupportWire.Conversation.self, from: data, what: "support conversation")
  }

  func markSupportRead(supportKey: String) async throws {
    let (data, status) = try await support(path: "/v1/support/read", method: "POST", body: nil, supportKey: supportKey)
    guard status == 204 || status == 200 else { throw Self.httpError(status, data) }
  }

  // MARK: - Beta checklist (ADR 0064, docs/BETA_ONBOARDING_SPEC.md §7)

  /// `GET /v1/beta?platform=…&checklist=page`: `{ member: false }`, or the
  /// member's card and checklist items. `checklist=page` (ADR 0079): the app
  /// shows the checklist on the Today card, so the server seeds no project.
  func betaState(platform: String) async throws -> BetaWire.State {
    let (data, status) = try await authed(path: "/v1/beta?platform=\(platform)&checklist=page", method: "GET", body: nil)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BetaWire.State.self, from: data, what: "beta")
  }

  /// `POST /v1/beta/progress`: one change. 204, or 404 for a non-tester.
  func betaProgress(_ change: BetaWire.Progress) async throws {
    let body = try JSONEncoder().encode(change)
    let (data, status) = try await authed(path: "/v1/beta/progress", method: "POST", body: body)
    guard status == 204 else { throw Self.httpError(status, data) }
  }

  // MARK: - Companion display day blocks (#979)

  /// `PUT /v1/companion/day-blocks`: privacy-safe calendar spans for today.
  /// `POST /v1/stats/seed`: this device's counts from before its first
  /// sign-in, sent once after the first task push (docs/USER_STATS_SPEC.md
  /// §5.1). The server takes them only for an account without its own
  /// history; `seeded: false` is an answer, not an error.
  func seedStats(rows: [StatDayRow]) async throws -> Bool {
    struct Payload: Encodable { let rows: [StatDayRow] }
    let body = try JSONEncoder().encode(Payload(rows: rows))
    let (data, status) = try await authed(path: "/v1/stats/seed", method: "POST", body: body)
    guard status == 200 else { throw Self.httpError(status, data) }
    return try decode(BackendStatsSeedResult.self, from: data, what: "stats seed").seeded
  }

  /// `POST /v1/stats/clear`: deletes every `stat_days` row of the account,
  /// never a task (docs/USER_STATS_SPEC.md §5.1). Answers `{cleared: n}`.
  func clearStats() async throws {
    let (data, status) = try await authed(path: "/v1/stats/clear", method: "POST", body: Data("{}".utf8))
    guard status == 200 else { throw Self.httpError(status, data) }
  }

  func putCompanionDayBlocks(day: String, blocks: [CompanionDayBlockPayload]) async throws {
    struct Payload: Encodable {
      let day: String
      let blocks: [CompanionDayBlockPayload]
    }
    let body = try JSONEncoder().encode(Payload(day: day, blocks: blocks))
    let (data, status) = try await authed(path: "/v1/companion/day-blocks", method: "PUT", body: body)
    guard status == 200 || status == 204 else { throw Self.httpError(status, data) }
  }

  // MARK: - HTTP

  /// Sends with a bearer token. On 401 it refreshes once and retries. A
  /// transport error or a 5xx / 429 is retried up to twice; every op carries a
  /// deterministic `clientOpId`, so a repeated push does not apply twice.
  private func authed(path: String, method: String, body: Data?,
                      contentType: String = "application/json",
                      headers: [String: String] = [:]) async throws -> (Data, Int) {
    var forceRefresh = false
    var attempt = 0
    while true {
      let token = try await validAccessToken(forceRefresh: forceRefresh)
      do {
        let (data, status) = try await perform(path: path, method: method, body: body, auth: token,
                                               contentType: contentType, headers: headers)
        if status == 401, !forceRefresh { forceRefresh = true; continue }
        if (status >= 500 || status == 429), attempt < 2 {
          attempt += 1
          try await Task.sleep(nanoseconds: UInt64(attempt * 2) * 1_000_000_000)
          continue
        }
        return (data, status)
      } catch let error as TaskBackendError {
        guard case .network = error, attempt < 2 else { throw error }
        attempt += 1
        try await Task.sleep(nanoseconds: UInt64(attempt * 2) * 1_000_000_000)
      }
    }
  }

  private func perform(path: String, method: String, body: Data?, auth: String?,
                       contentType: String = "application/json",
                       headers: [String: String] = [:]) async throws -> (Data, Int) {
    guard let url = URL(string: path, relativeTo: Self.baseURL) else { throw TaskBackendError.badResponse("bad path") }
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.setValue(Self.clientName, forHTTPHeaderField: "X-Septena-Client")
    request.setValue(Self.clientVersion, forHTTPHeaderField: "X-Septena-Version")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let auth { request.setValue("Bearer \(auth)", forHTTPHeaderField: "Authorization") }
    for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
    if let body {
      request.setValue(contentType, forHTTPHeaderField: "Content-Type")
      request.setValue(String(body.count), forHTTPHeaderField: "Content-Length")
    }
    do {
      let data: Data
      let response: URLResponse
      if let body {
        (data, response) = try await session.upload(for: request, from: body)
      } else {
        (data, response) = try await session.data(for: request)
      }
      guard let http = response as? HTTPURLResponse else { throw TaskBackendError.badResponse("not HTTP") }
      // Get help sends the id of the last failed request (spec §12). A failed
      // support call is not the failure the sender asks about.
      if !path.hasPrefix("/v1/support/") {
        SupportRequestIdMemory.shared.note(
          status: http.statusCode,
          requestId: http.value(forHTTPHeaderField: SupportRequestIdMemory.header))
        if http.statusCode >= 500 {
          RatingPromptController.shared.recordError()
        }
      }
      return (data, http.statusCode)
    } catch let error as TaskBackendError {
      throw error
    } catch is CancellationError {
      throw CancellationError()
    } catch {
      throw TaskBackendError.network(error.localizedDescription)
    }
  }

  private func decode<T: Decodable>(_ type: T.Type, from data: Data, what: String) throws -> T {
    do { return try JSONDecoder().decode(type, from: data) } catch { throw TaskBackendError.badResponse(what) }
  }

  private static func accountExistsError(from data: Data) -> BackendAccountExistsError? {
    guard let body = try? JSONDecoder().decode(BackendAccountExistsBody.self, from: data),
          body.error == "account_exists",
          let email = body.email,
          let provider = body.provider else {
      return nil
    }
    return BackendAccountExistsError(
      email: email,
      provider: provider,
      linkToken: body.linkToken,
      codeSent: body.codeSent ?? false,
    )
  }

  private static func httpError(_ status: Int, _ data: Data) -> TaskBackendError {
    if status == 402 {
      return .limitReached(BackendLimitError.decode(from: data))
    }
    let code = (try? JSONDecoder().decode(BackendErrorBody.self, from: data))?.error ?? "no detail"
    return .http(status: status, code: code)
  }

  /// Maps an email sign-in refusal. A status or code this build does not
  /// know stays an ordinary `TaskBackendError`.
  private static func emailError(_ status: Int, _ data: Data) -> Error {
    let body = try? JSONDecoder().decode(BackendEmailErrorBody.self, from: data)
    switch (status, body?.error) {
    case (400, _): return BackendEmailSignInError.invalidRequest
    case (401, "invalid_code"): return BackendEmailSignInError.wrongCode(attemptsLeft: max(body?.attemptsLeft ?? 0, 0))
    case (410, _): return BackendEmailSignInError.expired
    case (429, "too_many_attempts"): return BackendEmailSignInError.tooManyAttempts
    case (429, _): return BackendEmailSignInError.rateLimited(retryAfterSeconds: body?.retryAfterSeconds)
    case (503, _): return BackendEmailSignInError.unavailable
    default: return httpError(status, data)
    }
  }
}

/// Wire shape of `POST /v1/pair/inspect` (backend/src/api/routes.ts): what a
/// sign-in code asks for, shown to the user before they approve it.
struct BackendPairingRequest: Decodable, Sendable, Equatable {
  enum Kind: String, Decodable, Sendable {
    /// A new device asks to sign in to this account (full app session).
    case device
    /// The Claude connector asks for task access (MCP tokens only).
    case connector
  }
  let kind: Kind
  /// The requester's own name: "Android SM-A175F", or "Claude".
  let client: String
  /// Seconds until the code expires.
  let expiresIn: Int?
}
