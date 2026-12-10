import XCTest

final class WidgetWriteQueueTests: XCTestCase {
  private var dir: URL!

  override func setUpWithError() throws {
    dir = FileManager.default.temporaryDirectory.appendingPathComponent("widget-queue-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  }

  override func tearDown() {
    try? FileManager.default.removeItem(at: dir)
  }

  private var file: URL { dir.appendingPathComponent(WidgetWriteQueue.fileName) }

  func testAppendAndTakeAcrossTwoInstances() {
    let a = WidgetWriteQueue(fileURL: file)
    let b = WidgetWriteQueue(fileURL: file)
    a.append(WidgetWrite(op: .complete, taskID: "t1", key: "k1"))
    b.append(WidgetWrite(op: .reopen, taskID: "t2", key: "k2"))
    let taken = b.take()
    XCTAssertEqual(taken.map(\.taskID), ["t1", "t2"])
    // The taker owns them: nothing is left for the other instance.
    XCTAssertTrue(a.take().isEmpty)
  }

  func testSameTaskAndOpIsQueuedOnce() {
    let q = WidgetWriteQueue(fileURL: file)
    q.append(WidgetWrite(op: .complete, taskID: "t1", key: "k1"))
    q.append(WidgetWrite(op: .complete, taskID: "t1", key: "k2"))
    XCTAssertEqual(q.take().map(\.key), ["k1"])
  }

  func testRestoreKeepsTheKey() {
    let q = WidgetWriteQueue(fileURL: file)
    // The file keeps whole seconds, so the date is one.
    let write = WidgetWrite(op: .complete, taskID: "t1", key: "k1", at: Date(timeIntervalSince1970: 1_800_000_000))
    q.append(write)
    let taken = q.take()
    q.restore(taken)
    XCTAssertEqual(q.take(), [write])
  }

  func testEntriesOlderThanSevenDaysAreDropped() {
    var clock = Date()
    let q = WidgetWriteQueue(fileURL: file, now: { clock })
    q.append(WidgetWrite(op: .complete, taskID: "old", key: "k1", at: clock))
    clock = clock.addingTimeInterval(6 * 24 * 3600)
    q.append(WidgetWrite(op: .complete, taskID: "mid", key: "k2", at: clock))
    clock = clock.addingTimeInterval(2 * 24 * 3600)
    // "old" is 8 days old, "mid" is 2.
    XCTAssertEqual(q.take().map(\.taskID), ["mid"])
  }

  func testLegacyPendingCompletionsMoveOnce() throws {
    let suite = "widget-queue-tests-\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    defaults.set(["a", "b"], forKey: WidgetWriteQueue.legacyKey)

    let q = WidgetWriteQueue(fileURL: file, legacyDefaults: defaults)
    let taken = q.take()
    XCTAssertEqual(taken.map(\.taskID), ["a", "b"])
    XCTAssertTrue(taken.allSatisfy { $0.op == .complete && !$0.key.isEmpty })
    XCTAssertNil(defaults.stringArray(forKey: WidgetWriteQueue.legacyKey))
    XCTAssertTrue(q.take().isEmpty)
  }

  func testDefaultsBackedQueue() throws {
    let suite = "widget-queue-tests-\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let q = WidgetWriteQueue(defaults: defaults, key: "q")
    q.append(WidgetWrite(op: .complete, taskID: "t1", key: "k1"))
    XCTAssertEqual(WidgetWriteQueue(defaults: defaults, key: "q").take().map(\.taskID), ["t1"])
  }
}

// MARK: - Client

private final class StubProtocol: URLProtocol, @unchecked Sendable {
  nonisolated(unsafe) static var handler: ((URLRequest) -> (Int, Data))?
  nonisolated(unsafe) static var seen: [URLRequest] = []

  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

  override func startLoading() {
    Self.seen.append(request)
    let (status, data) = Self.handler?(request) ?? (500, Data())
    let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
    client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: data)
    client?.urlProtocolDidFinishLoading(self)
  }

  override func stopLoading() {}
}

private final class MemoryTokens: WidgetTokenStore, @unchecked Sendable {
  var refresh: String?
  var access: (String, Date)?
  var stored: [String] = []

  init(refresh: String?) { self.refresh = refresh }

  func readRefreshToken() -> WidgetTokenRead { refresh.map { .found($0) } ?? .missing }
  func storeRefreshToken(_ token: String) -> Bool { refresh = token; stored.append(token); return true }
  func readAccessToken() -> (token: String, expiry: Date)? { access.map { ($0.0, $0.1) } }
  func storeAccessToken(_ token: String, expiry: Date) { access = (token, expiry) }
  func deleteAll() { refresh = nil; access = nil }
}

final class WidgetBackendClientTests: XCTestCase {
  override func setUp() {
    StubProtocol.seen = []
    StubProtocol.handler = nil
  }

  private func makeClient(_ tokens: MemoryTokens) -> WidgetBackendClient {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [StubProtocol.self]
    return WidgetBackendClient(
      clientName: "septask-ios-widgets", tokens: tokens, session: URLSession(configuration: config))
  }

  private func renewal(access: String = "acc", refresh: String = "ref2") -> Data {
    Data(#"{"accessToken":"\#(access)","refreshToken":"\#(refresh)","expiresIn":3600}"#.utf8)
  }

  func testCompleteRequestHasUrlHeadersAndIdempotencyKey() async throws {
    let tokens = MemoryTokens(refresh: "ref1")
    StubProtocol.handler = { request in
      request.url?.path == "/v1/auth/refresh" ? (200, self.renewal()) : (200, Data("{}".utf8))
    }
    try await makeClient(tokens).complete(taskID: "task 1", key: "key-123")

    let write = try XCTUnwrap(StubProtocol.seen.last)
    XCTAssertEqual(write.httpMethod, "POST")
    XCTAssertEqual(write.url?.absoluteString, "https://api.septena.app/v1/tasks/task%201/complete")
    XCTAssertEqual(write.value(forHTTPHeaderField: "X-Septena-Client"), "septask-ios-widgets")
    XCTAssertEqual(write.value(forHTTPHeaderField: "Idempotency-Key"), "key-123")
    XCTAssertEqual(write.value(forHTTPHeaderField: "Authorization"), "Bearer acc")
    XCTAssertEqual(write.timeoutInterval, 8)
  }

  func testRenewalStoresTheNewRefreshTokenBeforeUse() async throws {
    let tokens = MemoryTokens(refresh: "ref1")
    StubProtocol.handler = { request in
      request.url?.path == "/v1/auth/refresh" ? (200, self.renewal()) : (200, Data("{}".utf8))
    }
    try await makeClient(tokens).complete(taskID: "t", key: "k")
    XCTAssertEqual(tokens.refresh, "ref2")
    XCTAssertEqual(tokens.access?.0, "acc")
    // Renewal first, then the write.
    XCTAssertEqual(StubProtocol.seen.map { $0.url?.path }, ["/v1/auth/refresh", "/v1/tasks/t/complete"])
  }

  func testInvalidGrantEndsTheSession() async {
    let tokens = MemoryTokens(refresh: "ref1")
    StubProtocol.handler = { _ in (401, Data(#"{"error":"invalid_grant"}"#.utf8)) }
    do {
      try await makeClient(tokens).complete(taskID: "t", key: "k")
      XCTFail("expected a refusal")
    } catch {
      XCTAssertEqual(error as? WidgetBackendError, .notSignedIn)
    }
    XCTAssertNil(tokens.refresh)
  }

  func testOtherFailureKeepsTheSession() async {
    let tokens = MemoryTokens(refresh: "ref1")
    StubProtocol.handler = { _ in (503, Data()) }
    do {
      try await makeClient(tokens).complete(taskID: "t", key: "k")
      XCTFail("expected a failure")
    } catch let error as WidgetBackendError {
      XCTAssertTrue(error.isRetryable)
    } catch {
      XCTFail("wrong error \(error)")
    }
    XCTAssertEqual(tokens.refresh, "ref1")
  }

  func testNoSessionIsRetryable() async {
    do {
      try await makeClient(MemoryTokens(refresh: nil)).complete(taskID: "t", key: "k")
      XCTFail("expected a refusal")
    } catch {
      XCTAssertEqual(error as? WidgetBackendError, .notSignedIn)
      XCTAssertTrue((error as? WidgetBackendError)?.isRetryable == true)
    }
    XCTAssertTrue(StubProtocol.seen.isEmpty)
  }

  func testStopDoAndPushTokenRoutes() async throws {
    let tokens = MemoryTokens(refresh: "ref1")
    StubProtocol.handler = { request in
      request.url?.path == "/v1/auth/refresh" ? (200, self.renewal()) : (200, Data("{}".utf8))
    }
    let client = makeClient(tokens)
    try await client.stopDo(sessionID: "s1", key: "k1")
    try await client.registerPushToken("ABCDEF0123456789ABCDEF0123456789", platform: "ios-widgets", sandbox: true)
    let paths = StubProtocol.seen.compactMap { $0.url?.path }
    XCTAssertEqual(paths, ["/v1/auth/refresh", "/v1/tasks/do/s1/stop", "/v1/devices/push-token"])
    XCTAssertEqual(StubProtocol.seen[1].value(forHTTPHeaderField: "Idempotency-Key"), "k1")
  }

  func testFetchWidgetIsAGetWithTheListsAndReturnsTheBody() async throws {
    let tokens = MemoryTokens(refresh: "ref1")
    StubProtocol.handler = { request in
      request.url?.path == "/v1/auth/refresh" ? (200, self.renewal()) : (200, Data(#"{"version":2}"#.utf8))
    }
    let body = try await makeClient(tokens).fetchWidget(lists: ["smart:today", "area:a1"], done: true)
    XCTAssertEqual(String(data: body, encoding: .utf8), #"{"version":2}"#)
    let fetch = try XCTUnwrap(StubProtocol.seen.last)
    XCTAssertEqual(fetch.httpMethod, "GET")
    XCTAssertEqual(fetch.url?.path, "/v1/tasks/widget")
    let query = URLComponents(url: try XCTUnwrap(fetch.url), resolvingAgainstBaseURL: false)?.queryItems ?? []
    XCTAssertEqual(query.first { $0.name == "lists" }?.value, "smart:today,area:a1")
    XCTAssertEqual(query.first { $0.name == "done" }?.value, "1")
    XCTAssertEqual(fetch.value(forHTTPHeaderField: "Authorization"), "Bearer acc")
  }
}
