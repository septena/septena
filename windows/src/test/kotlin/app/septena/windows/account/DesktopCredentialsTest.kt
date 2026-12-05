package app.septena.windows.account

import app.septena.transport.SeptenaAuthClient
import app.septena.transport.SessionTokens
import app.septena.windows.platform.AccountSessionVault
import app.septena.windows.platform.InMemorySecretVault
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DesktopCredentialsTest {
    @Test fun aSavedSessionStartsSignedIn() {
        val store = DesktopSessionStore(AccountSessionVault(InMemorySecretVault()))
        store.save("account-a", "refresh-a", null)
        val credentials = DesktopCredentials(store, auth(StubReply(500, "{}")))
        assertTrue(credentials.signedIn.value)
        assertEquals("account-a", credentials.accountId.value)
    }

    @Test fun nothingSavedStartsSignedOut() {
        val credentials = DesktopCredentials(store(), auth(StubReply(500, "{}")))
        assertFalse(credentials.signedIn.value)
        assertNull(credentials.accountId.value)
    }

    @Test fun adoptStoresTheSessionAndSignsIn() = runBlocking {
        val store = store()
        val credentials = DesktopCredentials(store, auth(StubReply(500, "{}")))
        credentials.adopt(SessionTokens("access-a", "refresh-a", 3600, "account-a"))
        assertTrue(credentials.signedIn.value)
        assertEquals("account-a", credentials.accountId.value)
        assertEquals("refresh-a", requireNotNull(store.load()).refreshToken)
    }

    @Test fun theFirstCallRefreshesAndLaterCallsReuseTheToken() = runBlocking {
        var now = 0L
        val server = StubAuthServer { _, path, _ ->
            if (path == "/v1/auth/refresh") StubReply(200, sessionJson("account-a", accessToken = "access-1", refreshToken = "refresh-1"))
            else StubReply(500, "{}")
        }.start()
        val store = store()
        store.save("account-a", "refresh-0", null)
        val credentials = DesktopCredentials(store, auth(server), nowMs = { now })
        try {
            assertEquals("access-1", credentials.accessToken())
            assertEquals("access-1", credentials.accessToken())
            assertEquals(1, server.seen().count { it.second == "/v1/auth/refresh" })
            assertEquals("refresh-1", requireNotNull(store.load()).refreshToken)
            // The access token is good for its lifetime; only then is another refresh needed.
            now += 3600_000L
            assertEquals("access-1", credentials.accessToken())
            assertEquals(2, server.seen().count { it.second == "/v1/auth/refresh" })
        } finally {
            server.close()
        }
    }

    @Test fun concurrentCallersShareOneRefresh() = runBlocking {
        val server = StubAuthServer { _, path, _ ->
            if (path == "/v1/auth/refresh") StubReply(200, sessionJson("account-a", accessToken = "access-1"))
            else StubReply(500, "{}")
        }.start()
        val store = store()
        store.save("account-a", "refresh-0", null)
        val credentials = DesktopCredentials(store, auth(server))
        try {
            val tokens = withContext(Dispatchers.IO) {
                (0 until 8).map { async { credentials.accessToken() } }.awaitAll()
            }
            assertEquals(List(8) { "access-1" }, tokens)
            assertEquals(1, server.seen().count { it.second == "/v1/auth/refresh" })
        } finally {
            server.close()
        }
    }

    @Test fun aRevokedSessionSignsOutAndKeepsNoCredentials() = runBlocking {
        val server = StubAuthServer { _, path, _ ->
            if (path == "/v1/auth/refresh") StubReply(401, """{"error":"invalid_grant"}""") else StubReply(500, "{}")
        }.start()
        val raw = InMemorySecretVault()
        val store = DesktopSessionStore(AccountSessionVault(raw))
        store.save("account-a", "refresh-0", null)
        val credentials = DesktopCredentials(store, auth(server))
        try {
            assertNull(credentials.accessToken())
            assertFalse(credentials.signedIn.value)
            assertNull(credentials.accountId.value)
            assertNull(raw.read("account-a"))
            assertNull(raw.read("active-account"))
        } finally {
            server.close()
        }
    }

    @Test fun anUnauthorizedAnswerThatIsNotOursFailsWithoutSigningOut() = runBlocking {
        val server = StubAuthServer { _, path, _ ->
            if (path == "/v1/auth/refresh") StubReply(401, "<html>captive portal</html>") else StubReply(500, "{}")
        }.start()
        val store = store()
        store.save("account-a", "refresh-0", null)
        val credentials = DesktopCredentials(store, auth(server))
        try {
            val failure = runCatching { credentials.accessToken() }.exceptionOrNull()
            assertTrue(failure is app.septena.transport.AuthHttpException)
            assertTrue(credentials.signedIn.value)
            assertEquals("refresh-0", requireNotNull(store.load()).refreshToken)
        } finally {
            server.close()
        }
    }

    @Test fun signOutTellsTheServerAndClearsTheVault() = runBlocking {
        val server = StubAuthServer { _, path, _ ->
            if (path == "/v1/auth/signout") StubReply(200, "{}") else StubReply(500, "{}")
        }.start()
        val raw = InMemorySecretVault()
        val store = DesktopSessionStore(AccountSessionVault(raw))
        val credentials = DesktopCredentials(store, auth(server))
        try {
            credentials.adopt(SessionTokens("access-a", "refresh-a", 3600, "account-a"))
            credentials.signOut()
            assertFalse(credentials.signedIn.value)
            assertNull(credentials.accountId.value)
            assertNull(raw.read("account-a"))
            val signOut = server.seen().single { it.second == "/v1/auth/signout" }
            assertEquals("refresh-a", jsonField(signOut.third, "refreshToken"))
        } finally {
            server.close()
        }
    }

    @Test fun forgetSessionKeepsTheServerOutOfIt() = runBlocking {
        val server = StubAuthServer { _, _, _ -> StubReply(500, "{}") }.start()
        val store = store()
        val credentials = DesktopCredentials(store, auth(server))
        try {
            credentials.adopt(SessionTokens("access-a", "refresh-a", 3600, "account-a"))
            credentials.forgetSession()
            assertFalse(credentials.signedIn.value)
            assertNull(store.load())
            assertTrue(server.seen().none { it.second == "/v1/auth/signout" })
        } finally {
            server.close()
        }
    }

    @Test fun signingInWithAnotherAccountReplacesTheActiveOne() = runBlocking {
        val store = store()
        val credentials = DesktopCredentials(store, auth(StubReply(500, "{}")))
        credentials.adopt(SessionTokens("access-a", "refresh-a", 3600, "account-a"))
        credentials.adopt(SessionTokens("access-b", "refresh-b", 3600, "account-b"))
        assertEquals("account-b", credentials.accountId.value)
        assertEquals("refresh-b", requireNotNull(store.load()).refreshToken)
    }

    private fun store() = DesktopSessionStore(AccountSessionVault(InMemorySecretVault()))

    private fun auth(reply: StubReply) = SeptenaAuthClient("test", "http://127.0.0.1:1")

    private fun auth(server: StubAuthServer) = SeptenaAuthClient("test", server.baseUrl)
}
