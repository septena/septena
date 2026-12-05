package app.septena.windows.account

import app.septena.transport.SeptenaAuthClient
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

class DeviceApprovalTest {
    @Test fun anApprovedCodeReturnsTheSession() = runBlocking {
        val server = server { _, path, _ ->
            when (path) {
                "/v1/auth/device/start" -> StubReply(200, startJson())
                "/v1/auth/device/poll" -> StubReply(200, sessionJson("account-a"))
                else -> StubReply(500, "{}")
            }
        }
        val approval = DeviceApproval(auth(server), nowMs = { 0L }, sleep = { })
        try {
            val state = approval.request("Septena Windows")
            assertTrue(state is DeviceApprovalState.Approved)
            assertEquals("account-a", (state as DeviceApprovalState.Approved).tokens.userId)
            assertEquals(1, server.seen().count { it.second == "/v1/auth/device/start" })
            assertEquals(1, server.seen().count { it.second == "/v1/auth/device/poll" })
        } finally {
            server.close()
        }
    }

    @Test fun aDeclinedSignInEndsTheWait() = runBlocking {
        val server = server { _, path, _ ->
            when (path) {
                "/v1/auth/device/start" -> StubReply(200, startJson())
                "/v1/auth/device/poll" -> StubReply(410, """{"error":"denied"}""")
                else -> StubReply(500, "{}")
            }
        }
        val approval = DeviceApproval(auth(server), nowMs = { 0L }, sleep = { })
        try {
            assertEquals(DeviceApprovalState.Declined, approval.request("Septena Windows"))
        } finally {
            server.close()
        }
    }

    @Test fun anExpiredCodeEndsTheWait() = runBlocking {
        val server = server { _, path, _ ->
            when (path) {
                "/v1/auth/device/start" -> StubReply(200, startJson())
                "/v1/auth/device/poll" -> StubReply(410, """{"error":"expired"}""")
                else -> StubReply(500, "{}")
            }
        }
        val approval = DeviceApproval(auth(server), nowMs = { 0L }, sleep = { })
        try {
            assertEquals(DeviceApprovalState.Expired, approval.request("Septena Windows"))
        } finally {
            server.close()
        }
    }

    @Test fun theDeadlineEndsTheWaitWithoutAnotherPoll() = runBlocking {
        var now = 0L
        val server = server { _, path, _ ->
            when (path) {
                "/v1/auth/device/start" -> StubReply(200, startJson(expiresIn = 10, interval = 4))
                else -> StubReply(202, "{}")
            }
        }
        val approval = DeviceApproval(auth(server), nowMs = { now }, sleep = { now += it })
        try {
            assertEquals(DeviceApprovalState.Expired, approval.request("Septena Windows"))
            // 4 s, 8 s, then the clock passes the 10 s deadline: three polls at most.
            assertTrue(server.seen().count { it.second == "/v1/auth/device/poll" } <= 3)
        } finally {
            server.close()
        }
    }

    @Test fun cancellingWhileTheCodeIsOnScreenLeavesItIdle() = runBlocking {
        val waiting = CompletableDeferred<Unit>()
        val server = server { _, path, _ ->
            when (path) {
                "/v1/auth/device/start" -> StubReply(200, startJson(expiresIn = 600, interval = 2))
                else -> StubReply(202, "{}")
            }
        }
        val approval = DeviceApproval(
            auth(server),
            nowMs = { System.currentTimeMillis() },
            sleep = { waiting.complete(Unit); delay(10_000L) },
        )
        try {
            val job = launch { approval.request("Septena Windows") }
            waiting.await()
            assertTrue(approval.state.value is DeviceApprovalState.Code)
            job.cancel()
            job.join()
            assertEquals(DeviceApprovalState.Idle, approval.state.value)
        } finally {
            server.close()
        }
    }

    @Test fun askingAgainGetsAFreshCode() = runBlocking {
        val codes = AtomicInteger()
        val server = server { _, path, _ ->
            when (path) {
                "/v1/auth/device/start" -> StubReply(200, startJson(code = "CODE${codes.incrementAndGet()}"))
                "/v1/auth/device/poll" -> StubReply(410, """{"error":"expired"}""")
                else -> StubReply(500, "{}")
            }
        }
        val approval = DeviceApproval(auth(server), nowMs = { 0L }, sleep = { })
        try {
            assertEquals(DeviceApprovalState.Expired, approval.request("Septena Windows"))
            approval.reset()
            assertEquals(DeviceApprovalState.Idle, approval.state.value)
            assertEquals(DeviceApprovalState.Expired, approval.request("Septena Windows"))
            val starts = server.seen().filter { it.second == "/v1/auth/device/start" }
            assertEquals(2, starts.size)
            assertEquals("Septena Windows", jsonField(starts[0].third, "clientName"))
        } finally {
            server.close()
        }
    }

    @Test fun anUnreachableServerIsReported() = runBlocking {
        val server = server { _, _, _ -> StubReply(500, "{}") }
        val approval = DeviceApproval(auth(server), nowMs = { 0L }, sleep = { })
        try {
            assertEquals(DeviceApprovalState.Unreachable, approval.request("Septena Windows"))
        } finally {
            server.close()
        }
    }

    @Test fun anUnreachablePollIsReported() = runBlocking {
        val server = server { _, path, _ ->
            when (path) {
                "/v1/auth/device/start" -> StubReply(200, startJson())
                else -> StubReply(500, "{}")
            }
        }
        val approval = DeviceApproval(auth(server), nowMs = { 0L }, sleep = { })
        try {
            assertEquals(DeviceApprovalState.Unreachable, approval.request("Septena Windows"))
        } finally {
            server.close()
        }
    }

    private fun server(reply: (String, String, String) -> StubReply) = StubAuthServer(reply).start()

    private fun auth(server: StubAuthServer) = SeptenaAuthClient("test", server.baseUrl)

    private fun startJson(
        code: String = "ABCDEFGH",
        expiresIn: Long = 600,
        interval: Long = 2,
    ): String = """{"code":"$code","pollSecret":"poll-secret","expiresIn":$expiresIn,"interval":$interval}"""
}
