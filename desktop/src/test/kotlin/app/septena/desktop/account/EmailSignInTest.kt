package app.septena.desktop.account

import app.septena.transport.AuthMethodEntry
import app.septena.transport.AuthResponse
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EmailSignInTest {
    private fun sentJson(length: Int = 6, expiresIn: Long = 600) =
        """{"status":"sent","codeLength":$length,"expiresInSeconds":$expiresIn}"""

    private fun emailFlow(h: Harness, session: AccountSession = h.session()) = EmailSignIn(h.auth, session, h.clock::now)

    @Test fun methodsFollowTheServerAndTheRegistryOrder() {
        val all = listOf("apple", "google", "microsoft", "email", "device").map { AuthMethodEntry(it, web = true, native = true) }
        for (platform in listOf("windows", "linux")) {
            assertEquals(listOf("email", "device"), desktopSignInMethods(platform, all))
            // Email off on the server: device approval only.
            assertEquals(listOf("device"), desktopSignInMethods(platform, all.filter { it.id != "email" }))
            // No answer, or nothing this client draws: device approval only.
            assertEquals(listOf("device"), desktopSignInMethods(platform, null))
            assertEquals(listOf("device"), desktopSignInMethods(platform, listOf(AuthMethodEntry("google", web = true))))
        }
    }

    @Test fun methodsFromTheServer() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/methods") { ok("""{"methods":[{"id":"device","native":true},{"id":"email","native":true}]}""") }
        assertEquals(listOf("email", "device"), loadDesktopSignInMethods(h.auth, "windows"))
        h.server.on("/v1/auth/methods") { ok("""{"methods":[{"id":"Email!"}]}""") }
        assertEquals(listOf("device"), loadDesktopSignInMethods(h.auth, "windows"))
        h.server.on("/v1/auth/methods") { AuthResponse(500, "") }
        assertEquals(listOf("device"), loadDesktopSignInMethods(h.auth, "windows"))
        assertEquals(3, h.server.count("/v1/auth/methods"))
        assertTrue(h.server.requests.all { it.method == "GET" })
    }

    @Test fun codeSignsInAndStoresTheSession() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/email/start") { request ->
            assertEquals("person@example.com", request.field("email"))
            AuthResponse(202, sentJson())
        }
        h.server.on("/v1/auth/email/verify") { request ->
            assertEquals("123456", request.field("code"))
            ok(sessionJson("user-a", "access-user-a-1-0000", "refresh-user-a-1-0000"))
        }
        val session = h.session()
        val flow = emailFlow(h, session)
        flow.sendCode("  person@example.com ")
        assertEquals(EmailSignInStep.EnterCode("person@example.com", 6, h.clock.now() + 600_000L), flow.state.value.step)
        flow.verify("123456")
        assertEquals(EmailSignInStep.SignedIn(AdoptedAccount("user-a", null)), flow.state.value.step)
        assertEquals(AccountState.SignedIn("user-a"), session.state.value)
    }

    @Test fun invalidAddressNeverReachesTheServer() = runBlocking<Unit> {
        val h = Harness()
        val flow = emailFlow(h)
        flow.sendCode("not-an-address")
        assertEquals(SignInError.InvalidEmail, flow.state.value.error)
        assertEquals(0, h.server.requests.size)
    }

    @Test fun startErrorsMapToRegistryErrors() = runBlocking<Unit> {
        val h = Harness()
        val flow = emailFlow(h)
        val cases = listOf(
            AuthResponse(400, """{"error":"invalid_email"}""") to SignInError.InvalidEmail,
            AuthResponse(429, """{"error":"rate_limited","retryAfterSeconds":60}""") to SignInError.RateLimited,
            AuthResponse(503, """{"error":"email_disabled"}""") to SignInError.Network,
            AuthResponse(202, """{"status":"sent","codeLength":99,"expiresInSeconds":600}""") to SignInError.Network,
            AuthResponse(500, "") to SignInError.Network,
        )
        for ((answer, error) in cases) {
            h.server.on("/v1/auth/email/start") { answer }
            flow.sendCode("person@example.com")
            assertEquals(error, flow.state.value.error)
            assertEquals(EmailSignInStep.EnterEmail, flow.state.value.step)
            assertTrue(signInErrorText(error, "en").isNotBlank())
        }
    }

    @Test fun verifyErrorsMapToRegistryErrors() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/email/start") { AuthResponse(202, sentJson()) }
        val flow = emailFlow(h)
        flow.sendCode("person@example.com")
        val cases = listOf(
            AuthResponse(401, """{"error":"invalid_code","attemptsLeft":2}""") to SignInError.WrongCode(2),
            AuthResponse(410, """{"error":"expired"}""") to SignInError.CodeExpired,
            AuthResponse(429, """{"error":"too_many_attempts"}""") to SignInError.TooManyTries,
            AuthResponse(401, "<html>proxy</html>") to SignInError.Network,
        )
        for ((answer, error) in cases) {
            h.server.on("/v1/auth/email/verify") { answer }
            flow.verify("654321")
            assertEquals(error, flow.state.value.error)
            assertTrue(flow.state.value.step is EmailSignInStep.EnterCode)
        }
        assertEquals("That code is wrong. You have 2 tries left.", signInErrorText(SignInError.WrongCode(2), "en"))
        assertEquals("That code is wrong. You have 1 try left.", signInErrorText(SignInError.WrongCode(1), "en"))
    }

    @Test fun expiredCodeIsCaughtBeforeTheRequest() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/email/start") { AuthResponse(202, sentJson(expiresIn = 60)) }
        val flow = emailFlow(h)
        flow.sendCode("person@example.com")
        h.clock.advance(61_000)
        flow.verify("123456")
        assertEquals(SignInError.CodeExpired, flow.state.value.error)
        assertEquals(0, h.server.count("/v1/auth/email/verify"))
    }

    @Test fun malformedSessionIsNotStored() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/email/start") { AuthResponse(202, sentJson()) }
        h.server.on("/v1/auth/email/verify") { ok(sessionJson("user a", "access-user-a-1-0000", "refresh-user-a-1-0000")) }
        val flow = emailFlow(h)
        flow.sendCode("person@example.com")
        flow.verify("123456")
        assertEquals(SignInError.Network, flow.state.value.error)
        assertNull(h.store().load("user a"))
    }

    @Test fun resendAndDifferentEmail() = runBlocking<Unit> {
        val h = Harness()
        h.server.on("/v1/auth/email/start") { AuthResponse(202, sentJson()) }
        val flow = emailFlow(h)
        flow.sendCode("person@example.com")
        flow.resend()
        assertEquals(2, h.server.count("/v1/auth/email/start"))
        flow.differentEmail()
        assertEquals(EmailSignInState(), flow.state.value)
    }

    @Test fun signInCopyIsLocalized() {
        assertEquals("Send code", signInText("en", "email", "sendCode"))
        assertTrue(signInText("de", "errors", "network") != signInText("en", "errors", "network"))
        assertEquals("Continue with email", signInMethodTitle("email", "en"))
    }
}
