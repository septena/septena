import Foundation

// The widget extension's thin backend client (docs/WIDGETS_V2_SPEC.md §4.2,
// ADR 0073 §1-2). Pure Foundation, no SwiftData, no SwiftUI: compiled into the
// app, the extensions and `SeptenaCoreTests`.
//
// It holds the widget session, a separate companion session the app minted
// (`WidgetSession`). Only this client renews it, and it follows ADR 0040: the
// new refresh token is stored before it is used, and the session is dropped
// only on `invalid_grant`. Two extension processes can renew at once, so a
// renewal takes a file lock and re-reads the shared access token inside it.

public enum WidgetBackendError: Error, Equatable, Sendable {
  /// No widget session (not signed in, or the server ended it).
  case notSignedIn
  /// The Keychain is locked or busy. The item may exist.
  case keychainUnavailable
  case network(String)
  /// The server refused the write for good (400, 402, 409, 410, 422).
  case rejected(Int)
  case server(Int)
  /// The task is gone (404 on a task write). Nothing to retry.
  case notFound
  case badResponse

  /// A write that failed this way goes to the queue and is tried again.
  public var isRetryable: Bool {
    switch self {
    case .notSignedIn, .keychainUnavailable, .network, .server, .badResponse: return true
    case .rejected, .notFound: return false
    }
  }
}

public enum WidgetTokenRead: Equatable, Sendable {
  case found(String)
  case missing
  case unavailable
}

/// Where the widget session's tokens live. The app and every extension of one
/// install read the same store (`WidgetSession.keychainTokens`).
public protocol WidgetTokenStore: Sendable {
  func readRefreshToken() -> WidgetTokenRead
  /// Replaces the refresh token in place. Returns false when it did not save.
  func storeRefreshToken(_ token: String) -> Bool
  /// The access token another process of this install renewed, with its expiry.
  func readAccessToken() -> (token: String, expiry: Date)?
  func storeAccessToken(_ token: String, expiry: Date)
  /// Removes the refresh token and the cached access token.
  func deleteAll()
}

public actor WidgetBackendClient {
  public static let baseURL = URL(string: "https://api.septena.app")!
  /// Sent as `X-Septena-Client`. Devices & Access lists the session by it.
  /// The watch complication's client name. The watch app passes it when it
  /// mints the session (`WatchAPI`), so mint, renew and sign-out agree.
  public static let watchClientName = "septena-watch-widgets"
  #if os(macOS)
  public static let defaultClientName = "septena-mac-widgets"
  #elseif os(watchOS)
  public static let defaultClientName = watchClientName
  #else
  public static let defaultClientName = "septena-ios-widgets"
  #endif
  /// An extension has a few seconds. A write that takes longer is queued.
  public static let timeout: TimeInterval = 8

  public static let clientVersion: String = {
    let info = Bundle.main.infoDictionary
    let version = info?["CFBundleShortVersionString"] as? String ?? "0"
    let build = info?["CFBundleVersion"] as? String ?? "0"
    return "\(version) (\(build))"
  }()

  private let clientName: String
  private let baseURL: URL
  private let tokens: WidgetTokenStore
  private let session: URLSession
  private let lockURL: URL?
  private var accessToken: String?
  private var accessExpiry: Date = .distantPast

  public init(
    clientName: String = WidgetBackendClient.defaultClientName,
    tokens: WidgetTokenStore,
    baseURL: URL = WidgetBackendClient.baseURL,
    session: URLSession? = nil,
    lockURL: URL? = nil
  ) {
    self.clientName = clientName
    self.tokens = tokens
    self.baseURL = baseURL
    self.lockURL = lockURL
    if let session {
      self.session = session
    } else {
      let config = URLSessionConfiguration.ephemeral
      config.timeoutIntervalForRequest = Self.timeout
      config.timeoutIntervalForResource = Self.timeout
      config.waitsForConnectivity = false
      self.session = URLSession(configuration: config)
    }
  }

  // MARK: - Writes

  public func complete(taskID: String, key: String) async throws {
    try await write(path: "/v1/tasks/\(Self.segment(taskID))/complete", body: Data("{}".utf8), key: key)
  }

  /// `POST /v1/tasks/:id/reopen` lands with WV1 (#1108). Until then the server
  /// answers 404 and the write queues.
  public func reopen(taskID: String, key: String) async throws {
    do {
      try await write(path: "/v1/tasks/\(Self.segment(taskID))/reopen", body: Data("{}".utf8), key: key)
    } catch WidgetBackendError.notFound {
      throw WidgetBackendError.server(404)
    }
  }

  public func stopDo(sessionID: String, key: String) async throws {
    try await write(path: "/v1/tasks/do/\(Self.segment(sessionID))/stop", body: Data("{}".utf8), key: key)
  }

  /// Registers a WidgetKit push token with the widget session (WV5).
  /// `platform` is `ios-widgets`, `macos-widgets` or `watchos-widgets`.
  public func registerPushToken(_ hexToken: String, platform: String, sandbox: Bool) async throws {
    struct Payload: Encodable {
      let token: String
      let platform: String
      /// The server refuses a widget platform without `kind: "widget"`.
      let kind = "widget"
      let sandbox: Bool
    }
    let body = try JSONEncoder().encode(Payload(token: hexToken.lowercased(), platform: platform, sandbox: sandbox))
    try await write(path: "/v1/devices/push-token", body: body, key: nil)
  }

  /// `GET /v1/tasks/widget` (spec §5.1): the server's snapshot, wire v2, as
  /// raw JSON. The caller decodes it with its wire type (`TasksWidgetSnapshot`,
  /// ISO 8601 dates), so this client stays free of the wire.
  /// `lists` holds 1 to 8 widget list ids (`smart:today`, `project:<id>`...).
  public func fetchWidget(lists: [String], tag: String? = nil, done: Bool = false) async throws -> Data {
    var components = URLComponents()
    components.path = "/v1/tasks/widget"
    var query = [URLQueryItem(name: "lists", value: lists.joined(separator: ","))]
    if let tag { query.append(URLQueryItem(name: "tag", value: tag)) }
    if done { query.append(URLQueryItem(name: "done", value: "1")) }
    components.queryItems = query
    guard let path = components.string else { throw WidgetBackendError.badResponse }
    return try await authed(path: path, method: "GET", body: nil, key: nil)
  }

  /// Ends a widget session on the server (`POST /v1/auth/signout`). Best
  /// effort: the caller removes its token whatever the answer.
  public static func signOutSession(refreshToken: String, clientName: String = defaultClientName) async {
    let client = WidgetBackendClient(clientName: clientName, tokens: NoWidgetTokens())
    guard let body = try? JSONEncoder().encode(["refreshToken": refreshToken]),
          let request = client.makeRequest(path: "/v1/auth/signout", body: body, key: nil, bearer: nil) else { return }
    _ = try? await client.send(request)
  }

  // MARK: - Request building

  /// The request for one write. Internal so tests read the URL and headers.
  nonisolated func makeRequest(path: String, body: Data?, key: String?, bearer: String?, method: String = "POST") -> URLRequest? {
    guard let url = URL(string: path, relativeTo: baseURL)?.absoluteURL else { return nil }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: Self.timeout)
    request.httpMethod = method
    request.setValue(clientName, forHTTPHeaderField: "X-Septena-Client")
    request.setValue(Self.clientVersion, forHTTPHeaderField: "X-Septena-Version")
    request.setValue(TimeZone.current.identifier, forHTTPHeaderField: "X-Septena-TimeZone")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let key { request.setValue(key, forHTTPHeaderField: "Idempotency-Key") }
    if let bearer { request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization") }
    if let body {
      request.httpBody = body
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    return request
  }

  private static func segment(_ id: String) -> String {
    id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? id
  }

  // MARK: - Send

  private func write(path: String, body: Data, key: String?) async throws {
    _ = try await authed(path: path, method: "POST", body: body, key: key)
  }

  /// One call with the widget session: renews once on a 401, then checks the
  /// status. Returns the body of a 2xx answer.
  private func authed(path: String, method: String, body: Data?, key: String?) async throws -> Data {
    var forceRenew = false
    while true {
      let bearer = try await validAccessToken(forceRenew: forceRenew)
      guard let request = makeRequest(path: path, body: body, key: key, bearer: bearer, method: method) else {
        throw WidgetBackendError.badResponse
      }
      let (data, status) = try await send(request)
      if status == 401, !forceRenew {
        forceRenew = true
        accessToken = nil
        continue
      }
      try Self.check(status, data)
      return data
    }
  }

  private static func check(_ status: Int, _ data: Data) throws {
    switch status {
    case 200, 201, 204: return
    case 401: throw WidgetBackendError.notSignedIn
    case 404: throw WidgetBackendError.notFound
    case 400, 402, 409, 410, 422: throw WidgetBackendError.rejected(status)
    default: throw WidgetBackendError.server(status)
    }
  }

  private func send(_ request: URLRequest) async throws -> (Data, Int) {
    do {
      let (data, response) = try await session.data(for: request)
      guard let http = response as? HTTPURLResponse else { throw WidgetBackendError.badResponse }
      return (data, http.statusCode)
    } catch let error as WidgetBackendError {
      throw error
    } catch is CancellationError {
      throw CancellationError()
    } catch {
      throw WidgetBackendError.network(error.localizedDescription)
    }
  }

  // MARK: - Session (ADR 0040)

  private struct Renewed: Decodable {
    let accessToken: String
    let refreshToken: String
    let expiresIn: Int
  }

  private struct ErrorBody: Decodable { let error: String? }

  private func validAccessToken(forceRenew: Bool) async throws -> String {
    if !forceRenew, let accessToken, Date() < accessExpiry { return accessToken }
    // Another process may have renewed already: use its access token.
    if !forceRenew, let cached = tokens.readAccessToken(), Date() < cached.expiry {
      accessToken = cached.token
      accessExpiry = cached.expiry
      return cached.token
    }
    let lock = try await acquireLock()
    defer { lock?.release() }
    // A renewal that finished while this one waited for the lock is good.
    if !forceRenew, let cached = tokens.readAccessToken(), Date() < cached.expiry {
      accessToken = cached.token
      accessExpiry = cached.expiry
      return cached.token
    }
    return try await renew()
  }

  private func renew() async throws -> String {
    let token: String
    switch tokens.readRefreshToken() {
    case .found(let stored): token = stored
    case .missing: throw WidgetBackendError.notSignedIn
    case .unavailable: throw WidgetBackendError.keychainUnavailable
    }
    let body = try JSONEncoder().encode(["refreshToken": token])
    guard let request = makeRequest(path: "/v1/auth/refresh", body: body, key: nil, bearer: nil) else {
      throw WidgetBackendError.badResponse
    }
    let (data, status) = try await send(request)
    if status == 401, (try? JSONDecoder().decode(ErrorBody.self, from: data))?.error == "invalid_grant" {
      // The server ended this session. Any other 401 (a proxy, a captive
      // portal) is an ordinary failure below. A token the app stored while we
      // waited stays.
      accessToken = nil
      if tokens.readRefreshToken() == .found(token) { tokens.deleteAll() }
      throw WidgetBackendError.notSignedIn
    }
    guard status == 200 else { throw status == 401 ? WidgetBackendError.server(401) : Self.error(for: status) }
    guard let renewed = try? JSONDecoder().decode(Renewed.self, from: data) else { throw WidgetBackendError.badResponse }
    // Store the new refresh token first. Using the access token retires the
    // old one, so a token that was not stored must stay unused.
    guard tokens.storeRefreshToken(renewed.refreshToken) else { throw WidgetBackendError.keychainUnavailable }
    let expiry = Date().addingTimeInterval(TimeInterval(max(renewed.expiresIn - 60, 0)))
    accessToken = renewed.accessToken
    accessExpiry = expiry
    tokens.storeAccessToken(renewed.accessToken, expiry: expiry)
    return renewed.accessToken
  }

  private static func error(for status: Int) -> WidgetBackendError {
    (400..<500).contains(status) ? .rejected(status) : .server(status)
  }

  // MARK: - Lock

  private func acquireLock() async throws -> WidgetProcessLock? {
    guard let lockURL else { return nil }
    if let lock = await WidgetProcessLock.acquire(at: lockURL, timeout: Self.timeout) { return lock }
    throw WidgetBackendError.network("the session is renewing in another process")
  }
}

/// An advisory file lock shared by the processes of one install, so two
/// extensions do not renew one refresh token at once.
final class WidgetProcessLock: @unchecked Sendable {
  private var fd: Int32

  private init(fd: Int32) { self.fd = fd }

  static func acquire(at url: URL, timeout: TimeInterval) async -> WidgetProcessLock? {
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    let fd = open(url.path, O_CREAT | O_RDWR, 0o600)
    guard fd >= 0 else { return nil }
    let deadline = Date().addingTimeInterval(timeout)
    while true {
      if flock(fd, LOCK_EX | LOCK_NB) == 0 { return WidgetProcessLock(fd: fd) }
      if Date() >= deadline { close(fd); return nil }
      try? await Task.sleep(nanoseconds: 50_000_000)
    }
  }

  func release() {
    guard fd >= 0 else { return }
    flock(fd, LOCK_UN)
    close(fd)
    fd = -1
  }

  deinit { release() }
}

private struct NoWidgetTokens: WidgetTokenStore {
  func readRefreshToken() -> WidgetTokenRead { .missing }
  func storeRefreshToken(_ token: String) -> Bool { false }
  func readAccessToken() -> (token: String, expiry: Date)? { nil }
  func storeAccessToken(_ token: String, expiry: Date) {}
  func deleteAll() {}
}
