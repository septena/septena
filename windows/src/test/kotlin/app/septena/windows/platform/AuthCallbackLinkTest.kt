package app.septena.windows.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

class AuthCallbackLinkTest {
    @Test fun theCallbackLinkIsRead() {
        val callback = requireNotNull(AuthCallback.parse("septena://auth/callback?oidc_code=one-time-code"))
        assertEquals("one-time-code", callback.code)
        assertNull(callback.error)
    }

    @Test fun anErrorLinkIsRead() {
        val callback = requireNotNull(AuthCallback.parse("septena://auth/callback?oidc_error=access_denied"))
        assertNull(callback.code)
        assertEquals("access_denied", callback.error)
    }

    @Test fun anotherSchemeOrPathIsNotOurs() {
        assertNull(AuthCallback.parse("https://septena.app/auth/callback?oidc_code=x"))
        assertNull(AuthCallback.parse("septask://auth/other?oidc_code=x"))
        assertNull(AuthCallback.parse("septena://auth/callback"))
        assertNull(AuthCallback.parse("not a url"))
    }

    @Test fun aSecondLaunchHandsItsLinkToTheRunningApp() {
        val directory = Files.createTempDirectory("septena-callback-")
        val received = ArrayBlockingQueue<String>(1)
        CallbackInbox(directory).use { inbox ->
            assertTrue(inbox.start { received.offer(it) })
            assertTrue(AuthCallbackForwarder.send(directory, "septena://auth/callback?oidc_code=code-1"))
            assertEquals("septena://auth/callback?oidc_code=code-1", received.poll(5, TimeUnit.SECONDS))
        }
    }

    @Test fun aSecondInstanceIsToldOneIsAlreadyRunning() {
        val directory = Files.createTempDirectory("septena-callback-")
        CallbackInbox(directory).use { inbox ->
            assertTrue(inbox.start { })
            assertFalse(CallbackInbox(directory).start { })
        }
    }

    @Test fun aLinkWithTheWrongTokenIsIgnored() {
        val directory = Files.createTempDirectory("septena-callback-")
        val received = ArrayBlockingQueue<String>(1)
        CallbackInbox(directory).use { inbox ->
            assertTrue(inbox.start { received.offer(it) })
            val file = directory.resolve("callback.link")
            val lines = Files.readAllLines(file)
            Files.write(file, listOf("not-the-token", lines[1]))
            assertTrue(AuthCallbackForwarder.send(directory, "septena://auth/callback?oidc_code=code-2"))
            assertNull(received.poll(1, TimeUnit.SECONDS))
        }
    }

    @Test fun nothingIsRunningWhenNoLinkFileExists() {
        val directory = Files.createTempDirectory("septena-callback-")
        assertFalse(AuthCallbackForwarder.send(directory, "septena://auth/callback?oidc_code=code-3"))
    }
}
