package app.septena.desktop.account

import app.septena.transport.AuthResponse
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

class DeviceApprovalTest {
    private val qr = "0".repeat(21 * 21)

    private fun startJson(code: String, expiresIn: Long = 600, interval: Long = 3) =
        """{"code":"$code","pollSecret":"secret-$code-0000","expiresIn":$expiresIn,"interval":$interval,"qr":{"size":21,"modules":"$qr"}}"""

    private fun approval(h: Harness, session: AccountSession = h.session()) =
        DeviceApproval(h.auth, session, "Septena Windows", h.clock::now, h.clock::sleep)

    @Test fun approvedCodeSignsIn() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/device/start") { ok(startJson("ABCD2345")) }
        val polls = AtomicInteger()
        h.server.on("/v1/auth/device/poll") { request ->
            assertEquals("ABCD2345", request.field("code"))
            assertEquals("secret-ABCD2345-0000", request.field("pollSecret"))
            if (polls.incrementAndGet() < 3) AuthResponse(202, """{"status":"pending"}""")
            else ok(sessionJson("user-a", "access-user-a-1-0000", "refresh-user-a-1-0000"))
        }
        val session = h.session()
        val flow = approval(h, session)
        val result = flow.run()
        assertEquals(DeviceApprovalState.SignedIn(AdoptedAccount("user-a", null)), result)
        assertEquals(AccountState.SignedIn("user-a"), session.state.value)
        assertEquals("Septena Windows", h.server.requests.first().field("clientName"))
        assertEquals("refresh-user-a-1-0000", h.store().load("user-a")!!.session.refreshToken)
    }

    @Test fun showsTheCodeAndQr() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/device/start") { ok(startJson("ABCD2345")) }
        h.server.on("/v1/auth/device/poll") { AuthResponse(410, """{"error":"denied"}""") }
        val flow = approval(h)
        // Runs up to the first wait (FakeClock.sleep yields), where the code is on screen.
        val job = async(start = CoroutineStart.UNDISPATCHED) { flow.run() }
        val shown = flow.state.value as DeviceApprovalState.ShowingCode
        assertEquals("ABCD-2345", shown.displayCode)
        assertEquals(21, shown.qr!!.size)
        assertEquals(1_000_000L + 600_000L, shown.expiresAtMs)
        assertEquals(DeviceApprovalState.Declined, job.await())
    }

    @Test fun cancellationStopsPollingAndStoresNothing() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/device/start") { ok(startJson("ABCD2345")) }
        val pollStarted = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        h.server.on("/v1/auth/device/poll") {
            pollStarted.complete(Unit)
            release.await()
            ok(sessionJson("user-a", "access-user-a-1-0000", "refresh-user-a-1-0000"))
        }
        val session = h.session()
        val flow = approval(h, session)
        val job = async(Dispatchers.Default) { flow.run() }
        pollStarted.await()
        job.cancelAndJoin()
        release.complete(Unit)
        assertEquals(DeviceApprovalState.Cancelled, flow.state.value)
        assertNull(h.store().load("user-a"))
        assertTrue(session.state.value is AccountState.SignedOut)
        assertEquals(1, h.server.count("/v1/auth/device/poll"))
    }

    @Test fun codeExpiresLocallyWhenNobodyApproves() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/device/start") { ok(startJson("ABCD2345", expiresIn = 30, interval = 3)) }
        h.server.on("/v1/auth/device/poll") { AuthResponse(202, """{"status":"pending"}""") }
        assertEquals(DeviceApprovalState.Expired, approval(h).run())
        // 30 s at a 3 s interval: 9 polls, then the deadline passes before the tenth.
        assertEquals(9, h.server.count("/v1/auth/device/poll"))
    }

    @Test fun serverExpiryEndsTheAttempt() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/device/start") { ok(startJson("ABCD2345")) }
        h.server.on("/v1/auth/device/poll") { AuthResponse(410, """{"error":"expired_or_unknown"}""") }
        assertEquals(DeviceApprovalState.Expired, approval(h).run())
        assertEquals(1, h.server.count("/v1/auth/device/poll"))
    }

    @Test fun pollFailuresAreRetried() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/device/start") { ok(startJson("ABCD2345")) }
        val polls = AtomicInteger()
        h.server.on("/v1/auth/device/poll") {
            when (polls.incrementAndGet()) {
                1 -> AuthResponse(429, """{"error":"too_many_attempts"}""")
                2 -> AuthResponse(502, "<html>bad gateway</html>")
                else -> ok(sessionJson("user-a", "access-user-a-1-0000", "refresh-user-a-1-0000"))
            }
        }
        assertTrue(approval(h).run() is DeviceApprovalState.SignedIn)
    }

    @Test fun retryRequestsAFreshCode() = runBlocking<Unit> {
        val h = Harness()
        val codes = listOf("AAAA2222", "BBBB3333").iterator()
        h.server.on("/v1/auth/device/start") { ok(startJson(codes.next(), expiresIn = 6)) }
        h.server.on("/v1/auth/device/poll") { AuthResponse(202, """{"status":"pending"}""") }
        val flow = approval(h)
        assertEquals(DeviceApprovalState.Expired, flow.run())
        assertEquals(DeviceApprovalState.Expired, flow.run())
        val polled = h.server.requests.filter { it.path == "/v1/auth/device/poll" }.map { it.field("code") }.toSet()
        assertEquals(setOf("AAAA2222", "BBBB3333"), polled)
        assertEquals(2, h.server.count("/v1/auth/device/start"))
    }

    @Test fun malformedStartIsUnreachable() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/device/start") { ok(startJson("bad code")) }
        assertEquals(DeviceApprovalState.Unreachable, approval(h).run())
        assertEquals(0, h.server.count("/v1/auth/device/poll"))
    }

    @Test fun unreachableServerIsReported() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/device/start") { throw java.io.IOException("offline") }
        assertEquals(DeviceApprovalState.Unreachable, approval(h).run())
    }

    @Test fun malformedApprovalStoresNothing() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/device/start") { ok(startJson("ABCD2345")) }
        h.server.on("/v1/auth/device/poll") { ok(sessionJson("user-a", "access-user-a-1-0000", "")) }
        assertEquals(DeviceApprovalState.Unreachable, approval(h).run())
        assertNull(h.store().load("user-a"))
    }

    @Test fun clientNameFitsTheServerPattern() {
        assertEquals("Septena Windows (DESKTOP-42)", DeviceApproval.clientName(TEST_IDENTITY, "DESKTOP-42"))
        assertEquals("Septena Windows (host name)", DeviceApproval.clientName(TEST_IDENTITY, "host/name"))
        assertEquals("Septena Windows", DeviceApproval.clientName(TEST_IDENTITY, "a-very-long-computer-name-that-does-not-fit"))
        assertEquals("Septena Windows", DeviceApproval.clientName(TEST_IDENTITY, null))
        assertTrue(Regex("^[\\w .()-]{1,40}$").matches(DeviceApproval.clientName(TEST_IDENTITY, "ü ✓ x")))
    }

    @Test fun everyStateHasRegistryCopy() {
        listOf(
            DeviceApprovalState.Requesting,
            DeviceApprovalState.ShowingCode("ABCD-2345", null, 0),
            DeviceApprovalState.Expired,
            DeviceApprovalState.Declined,
            DeviceApprovalState.Unreachable,
        ).forEach { assertTrue(it.toString(), deviceApprovalText(it, "en").orEmpty().isNotBlank()) }
        assertEquals("The code expired.", deviceApprovalText(DeviceApprovalState.Expired, "en"))
        assertTrue(deviceApprovalText(DeviceApprovalState.Expired, "de") != "The code expired.")
    }
}
