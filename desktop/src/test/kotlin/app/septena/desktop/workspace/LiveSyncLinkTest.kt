package app.septena.desktop.workspace

import app.septena.desktop.syncThisDeviceFailure
import app.septena.transport.AccessHttpException
import app.septena.transport.ClientIdentity
import app.septena.transport.SyncAuthenticationException
import app.septena.transport.SyncCredentials
import app.septena.transport.SyncHttpException
import app.septena.transport.SyncSubscriptionRequiredException
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.fail
import org.junit.Test
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList

/** The live link through `android/transport` against a local HTTP server: identity, 401 refresh and 402. */
class LiveSyncLinkTest {
    private data class Seen(val path: String, val client: String?, val authorization: String?)

    private val seen = CopyOnWriteArrayList<Seen>()
    @Volatile private var answer: (authorization: String?) -> Int = { 200 }
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/") { exchange ->
            val authorization = exchange.requestHeaders.getFirst("Authorization")
            seen += Seen(exchange.requestURI.path, exchange.requestHeaders.getFirst("X-Septena-Client"), authorization)
            val status = answer(authorization)
            val body = if (status == 200) """{"changes":[],"nextSince":0,"hasMore":false}""" else """{"error":"no"}"""
            val bytes = body.toByteArray()
            exchange.sendResponseHeaders(status, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        start()
    }
    private val baseUrl = "http://127.0.0.1:${server.address.port}"
    private val identity = ClientIdentity("windows", "septena-windows", "Septena Windows")

    @After fun stop() = server.stop(0)

    @Test fun sendsTheHostIdentityAndRefreshesOnceAfter401() = runBlocking {
        answer = { authorization -> if (authorization == "Bearer token-1") 401 else 200 }
        val credentials = FakeCredentials()
        val link = LiveSyncLink.create(credentials, identity, "0.9.9 (1)", baseUrl)

        val page = link.transport.pull(0, 1)

        assertFalse(page.hasMore)
        assertEquals(1, credentials.refreshes.get())
        assertEquals(listOf("Bearer token-1", "Bearer token-2"), seen.map { it.authorization })
        assertEquals(setOf("septena-windows"), seen.map { it.client }.toSet())
        assertEquals("/v1/sync/pull", seen.first().path)
    }

    @Test fun a401AfterRefreshFailsWithoutASecondRefresh() = runBlocking {
        answer = { 401 }
        val credentials = FakeCredentials()
        val link = LiveSyncLink.create(credentials, identity, "0.9.9 (1)", baseUrl)
        try {
            link.transport.pull(0, 1)
            fail("A second 401 must fail the request")
        } catch (failure: SyncHttpException) {
            assertEquals(401, failure.statusCode)
        }
        assertEquals(1, credentials.refreshes.get())
        assertEquals(2, seen.size)
    }

    @Test fun aRevokedSessionAsksForSignIn() = runBlocking {
        answer = { 401 }
        // The account layer returns no token when the refresh is refused (invalid_grant).
        val revoked = object : SyncCredentials {
            override suspend fun accessToken() = "token-1"
            override suspend fun refreshAfterUnauthorized(): String? = null
        }
        val link = LiveSyncLink.create(revoked, identity, "0.9.9 (1)", baseUrl)
        try {
            link.transport.pull(0, 1)
            fail("A refused refresh must ask for sign-in")
        } catch (_: SyncAuthenticationException) {
        }
    }

    @Test fun a402MeansThisDeviceIsNotSyncing() = runBlocking {
        answer = { 402 }
        val link = LiveSyncLink.create(FakeCredentials(), identity, "0.9.9 (1)", baseUrl)
        try {
            link.transport.pull(0, 1)
            fail("402 must raise SyncSubscriptionRequiredException")
        } catch (_: SyncSubscriptionRequiredException) {
        }
    }

    @Test fun anotherAccountsWorkspaceGetsNoToken() = runBlocking {
        val scoped = AccountScopedCredentials("account-a", FakeCredentials()) { "account-b" }
        val link = LiveSyncLink.create(scoped, identity, "0.9.9 (1)", baseUrl)
        try {
            link.transport.pull(0, 1)
            fail("A workspace whose account is not signed in must not send a request")
        } catch (_: SyncAuthenticationException) {
        }
        assertEquals(0, seen.size)
    }

    @Test fun syncThisDeviceMovesTheFreeSlotWithTheHostIdentity() = runBlocking {
        val link = LiveSyncLink.create(FakeCredentials(), identity, "0.9.9 (1)", baseUrl)

        link.claimSyncDevice!!.invoke()

        assertEquals(listOf("/v1/entitlement/device"), seen.map { it.path })
        assertEquals(listOf("septena-windows"), seen.map { it.client })
        assertEquals(listOf("Bearer token-1"), seen.map { it.authorization })
    }

    @Test fun aRefusedClaimShowsTheServersMessageOrTheRegistryLine() = runBlocking {
        val refused = AccessHttpException(409, """{"error":"slot_taken","message":"Both slots are in use."}""")
        assertEquals("Both slots are in use.", syncThisDeviceFailure(refused, "en"))
        val unreachable = syncThisDeviceFailure(java.io.IOException("offline"), "en")
        assertEquals("Septena could not reach the server. Try again in a moment.", unreachable)
    }
}
