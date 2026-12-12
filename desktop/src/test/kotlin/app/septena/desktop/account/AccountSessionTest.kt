package app.septena.desktop.account

import app.septena.transport.AuthResponse
import app.septena.transport.SessionTokens
import app.septena.desktop.platform.StaleSessionWriteException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger

class AccountSessionTest {
    private fun tokens(user: String, n: Int, expiresIn: Long = 3600) =
        SessionTokens("access-$user-$n-0000", "refresh-$user-$n-0000", expiresIn, user)

    @Test fun adoptStoresTheSessionAndRestoresItOnTheNextStart() = runBlocking<Unit> {
        val h = Harness()
        val adopted = h.session().adopt(tokens("user-a", 1))
        assertEquals(AdoptedAccount("user-a", null), adopted)
        val restarted = h.session()
        assertEquals(AccountState.SignedIn("user-a"), restarted.state.value)
        assertEquals("refresh-user-a-1-0000", h.store().load("user-a")!!.session.refreshToken)
    }

    @Test fun concurrentCallersShareOneRefresh() = runBlocking<Unit> {
        val h = Harness()
        h.session().adopt(tokens("user-a", 1))
        val gate = CompletableDeferred<Unit>()
        val refreshes = AtomicInteger()
        h.server.on("/v1/auth/refresh") { request ->
            assertEquals("refresh-user-a-1-0000", request.field("refreshToken"))
            refreshes.incrementAndGet()
            gate.await()
            ok(sessionJson("user-a", "access-user-a-2-0000", "refresh-user-a-2-0000"))
        }
        // A fresh start has no access token in memory, so every caller needs a refresh.
        val session = h.session()
        val callers = (0 until 16).map { async(Dispatchers.Default, CoroutineStart.UNDISPATCHED) { session.accessToken() } }
        gate.complete(Unit)
        val results = callers.awaitAll()
        assertEquals(1, refreshes.get())
        assertTrue(results.all { it == "access-user-a-2-0000" })
        assertEquals("refresh-user-a-2-0000", h.store().load("user-a")!!.session.refreshToken)
    }

    @Test fun unauthorizedCallersShareOneRefreshToo() = runBlocking<Unit> {
        val h = Harness()
        val session = h.session()
        session.adopt(tokens("user-a", 1))
        val counter = AtomicInteger()
        val gate = CompletableDeferred<Unit>()
        h.server.on("/v1/auth/refresh") {
            val n = counter.incrementAndGet() + 1
            gate.await()
            ok(sessionJson("user-a", "access-user-a-$n-0000", "refresh-user-a-$n-0000"))
        }
        // Every caller saw the same rejected access token before the first refresh ends.
        val callers = (0 until 8).map { async(Dispatchers.Default, CoroutineStart.UNDISPATCHED) { session.refreshAfterUnauthorized() } }
        gate.complete(Unit)
        val results = callers.awaitAll()
        assertEquals(1, counter.get())
        assertTrue(results.all { it == "access-user-a-2-0000" })
    }

    @Test fun staleRefreshDoesNotOverwriteANewerSession() = runBlocking<Unit> {
        val h = Harness()
        h.session().adopt(tokens("user-a", 1))
        val session = h.session()
        val seen = mutableListOf<String?>()
        h.server.on("/v1/auth/refresh") { request ->
            seen += request.field("refreshToken")
            if (seen.size == 1) {
                // Another process stores a newer session while this refresh is in flight.
                val store = h.store()
                store.save("user-a", store.load("user-a")!!.generation, "refresh-user-a-9-0000")
                ok(sessionJson("user-a", "access-user-a-2-0000", "refresh-user-a-2-0000"))
            } else {
                ok(sessionJson("user-a", "access-user-a-10-0000", "refresh-user-a-10-0000"))
            }
        }
        assertEquals("access-user-a-10-0000", session.accessToken())
        // The retry used the newer session, and the stale result never reached the vault.
        assertEquals(listOf("refresh-user-a-1-0000", "refresh-user-a-9-0000"), seen)
        assertEquals("refresh-user-a-10-0000", h.store().load("user-a")!!.session.refreshToken)
    }

    @Test fun refreshThatKeepsLosingTheRaceFailsWithStaleWrite() = runBlocking<Unit> {
        val h = Harness()
        h.session().adopt(tokens("user-a", 1))
        val session = h.session()
        val n = AtomicInteger(10)
        h.server.on("/v1/auth/refresh") {
            val store = h.store()
            store.save("user-a", store.load("user-a")!!.generation, "refresh-user-a-${n.incrementAndGet()}-0000")
            ok(sessionJson("user-a", "access-user-a-x-0000", "refresh-user-a-x-0000"))
        }
        try {
            session.accessToken()
            fail("Expected a stale write")
        } catch (_: StaleSessionWriteException) {
            assertEquals("refresh-user-a-12-0000", h.store().load("user-a")!!.session.refreshToken)
            assertEquals(AccountState.SignedIn("user-a"), session.state.value)
        }
    }

    @Test fun revocationSignsOutAndClearsTheLastAccount() = runBlocking<Unit> {
        val h = Harness()
        h.session().adopt(tokens("user-a", 1))
        val session = h.session()
        h.server.on("/v1/auth/refresh") { AuthResponse(401, """{"error":"invalid_grant"}""") }
        assertNull(session.accessToken())
        // The account was deleted or its session revoked: no last account stays, so its local data goes (#1596).
        assertEquals(AccountState.SignedOut(null, SignOutReason.Revoked, revokedUserId = "user-a"), session.state.value)
        assertNull(h.store().load("user-a"))
        assertEquals(AccountPointer(null, null), h.store().pointer())
        // Signed out stays signed out: no further refresh is sent.
        assertNull(session.accessToken())
        assertEquals(1, h.server.count("/v1/auth/refresh"))
        // Signing in again starts fresh: no previous account is reported.
        assertEquals(AdoptedAccount("user-a", null), session.adopt(tokens("user-a", 5)))
    }

    @Test fun unauthorizedFromAProxyIsNotASignOut() = runBlocking<Unit> {
        val h = Harness()
        h.session().adopt(tokens("user-a", 1))
        val session = h.session()
        h.server.on("/v1/auth/refresh") { AuthResponse(401, "<html>captive portal</html>") }
        try {
            session.accessToken()
            fail("Expected a network failure")
        } catch (_: IOException) {
            assertEquals(AccountState.SignedIn("user-a"), session.state.value)
            assertEquals("refresh-user-a-1-0000", h.store().load("user-a")!!.session.refreshToken)
        }
    }

    @Test fun malformedRefreshAnswerKeepsTheStoredSession() = runBlocking<Unit> {
        val h = Harness()
        h.session().adopt(tokens("user-a", 1))
        val session = h.session()
        h.server.on("/v1/auth/refresh") { ok(sessionJson("user-a", "short", "refresh-user-a-2-0000")) }
        try {
            session.accessToken()
            fail("Expected a rejected session")
        } catch (_: IOException) {
            assertEquals("refresh-user-a-1-0000", h.store().load("user-a")!!.session.refreshToken)
        }
    }

    @Test fun refreshForAnotherAccountIsRejected() = runBlocking<Unit> {
        val h = Harness()
        h.session().adopt(tokens("user-a", 1))
        val session = h.session()
        h.server.on("/v1/auth/refresh") { ok(sessionJson("user-b", "access-user-b-1-0000", "refresh-user-b-1-0000")) }
        try {
            session.accessToken()
            fail("Expected a rejected session")
        } catch (_: IOException) {
            assertNull(h.store().load("user-b"))
            assertEquals("refresh-user-a-1-0000", h.store().load("user-a")!!.session.refreshToken)
        }
    }

    @Test fun anotherAccountReplacesTheSessionAndIsReportedAsASwitch() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/signout") { AuthResponse(204, "") }
        val session = h.session()
        session.adopt(tokens("user-a", 1))
        val adopted = session.adopt(tokens("user-b", 1))
        assertTrue(adopted.switchedAccount)
        assertEquals("user-a", adopted.previousUserId)
        assertNull(h.store().load("user-a"))
        assertEquals("refresh-user-b-1-0000", h.store().load("user-b")!!.session.refreshToken)
        assertEquals("access-user-b-1-0000", session.accessToken())
        assertEquals("refresh-user-a-1-0000", h.server.requests.single { it.path == "/v1/auth/signout" }.field("refreshToken"))
    }

    @Test fun sessionStoredUnderAnotherAccountIsDiscarded() = runBlocking<Unit> {
        val h = Harness()
        val store = h.store()
        store.save("user-a", null, "refresh-user-a-1-0000")
        store.updatePointer { AccountPointer("user-b", "user-b") }
        // Copy account A's sealed entry into account B's slot, as a swapped file would.
        h.vault.write("septena.session/user-b", h.vault.read("septena.session/user-a")!!)
        val session = h.session()
        assertEquals(AccountState.SignedOut("user-b", SignOutReason.Unreadable), session.state.value)
        assertNull(h.vault.read("septena.session/user-b"))
        assertEquals("refresh-user-a-1-0000", h.store().load("user-a")!!.session.refreshToken)
    }

    @Test fun corruptSessionIsDiscardedAndSignsOut() = runBlocking<Unit> {
        val h = Harness()
        h.session().adopt(tokens("user-a", 1))
        h.vault.write("septena.session/user-a", byteArrayOf(9, 9, 9))
        val session = h.session()
        assertEquals(AccountState.SignedOut("user-a", SignOutReason.Unreadable), session.state.value)
        assertNull(h.vault.read("septena.session/user-a"))
        // Recovery: a new sign-in writes a clean session.
        session.adopt(tokens("user-a", 2))
        assertEquals("refresh-user-a-2-0000", h.store().load("user-a")!!.session.refreshToken)
    }

    @Test fun corruptPointerIsDiscarded() {
        val h = Harness()
        h.vault.write("septena.account-pointer", "not an envelope".toByteArray())
        assertEquals(AccountState.SignedOut(null, SignOutReason.None), h.session().state.value)
        assertNull(h.vault.read("septena.account-pointer"))
    }

    @Test fun signOutDeletesTheSessionAndTellsTheServer() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/signout") { AuthResponse(500, "") }
        val session = h.session()
        session.adopt(tokens("user-a", 1))
        session.signOut()
        assertEquals(AccountState.SignedOut("user-a", SignOutReason.SignedOut), session.state.value)
        // Sign Out keeps the last account, unlike revocation: its local data stays for the next sign-in.
        assertEquals(AccountPointer(null, "user-a"), h.store().pointer())
        assertNull(h.store().load("user-a"))
        assertNull(session.accessToken())
        assertEquals(1, h.server.count("/v1/auth/signout"))
    }

    @Test fun malformedSessionIsNotAdopted() = runBlocking<Unit> {
        val h = Harness()
        val session = h.session()
        try {
            session.adopt(SessionTokens("access-0000", "refresh with spaces", 3600, "user-a"))
            fail("Expected a rejected session")
        } catch (_: IllegalArgumentException) {
            assertNull(h.store().load("user-a"))
            assertFalse(session.state.value is AccountState.SignedIn)
        }
    }

    @Test fun storedSessionNeverPrintsItsToken() {
        val text = StoredSession("user-a", "refresh-secret-0000").toString()
        assertFalse(text.contains("refresh-secret"))
    }
}
