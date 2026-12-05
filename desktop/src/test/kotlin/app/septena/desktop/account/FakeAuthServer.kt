package app.septena.desktop.account

import app.septena.core.JsonValue
import app.septena.core.stringValue
import app.septena.transport.AuthResponse
import app.septena.transport.AuthTransport
import app.septena.transport.SeptenaAuthClient
import app.septena.desktop.platform.InMemorySecretVault
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/** A fake auth server: one handler per path, every request recorded. Thread-safe. */
internal class FakeAuthServer : AuthTransport {
    data class Request(val path: String, val method: String, val body: JsonValue.ObjectValue?) {
        fun field(name: String): String? = body?.get(name).stringValue()
    }

    private val handlers = ConcurrentHashMap<String, suspend (Request) -> AuthResponse>()
    val requests = CopyOnWriteArrayList<Request>()

    fun on(path: String, handler: suspend (Request) -> AuthResponse) {
        handlers[path] = handler
    }

    fun count(path: String) = requests.count { it.path == path }

    override suspend fun send(path: String, method: String, body: String?): AuthResponse {
        val request = Request(path, method, body?.let { JsonValue.parse(it) as JsonValue.ObjectValue })
        requests += request
        val handler = handlers[path] ?: return AuthResponse(404, """{"error":"not_found"}""")
        return handler(request)
    }

    fun client() = SeptenaAuthClient("test", identity = TEST_IDENTITY, transport = this)
}

internal val TEST_IDENTITY = app.septena.transport.ClientIdentity("windows", "septena-windows", "Septena Windows")

/** A session answer as `issueSession` sends it. Tokens are long enough to pass validation. */
internal fun sessionJson(userId: String, access: String, refresh: String, expiresIn: Long = 3600) =
    """{"accessToken":"$access","refreshToken":"$refresh","expiresIn":$expiresIn,"userId":"$userId"}"""

internal fun ok(body: String) = AuthResponse(200, body)

/** A controllable clock: [sleep] advances it instead of waiting. */
internal class FakeClock(start: Long = 1_000_000L) {
    private val now = AtomicLong(start)
    val sleeps = AtomicInteger()
    fun now(): Long = now.get()
    fun advance(ms: Long) { now.addAndGet(ms) }
    suspend fun sleep(ms: Long) {
        sleeps.incrementAndGet()
        now.addAndGet(ms)
        kotlinx.coroutines.yield()
    }
}

internal class Harness(
    val server: FakeAuthServer = FakeAuthServer(),
    val vault: InMemorySecretVault = InMemorySecretVault(),
    val clock: FakeClock = FakeClock(),
) {
    val auth = server.client()
    fun store() = AccountStore(vault)
    fun session() = AccountSession(store(), auth, clock::now)
}
