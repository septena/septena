package app.septena.windows.account

import app.septena.windows.platform.AccountSessionVault
import app.septena.windows.platform.InMemorySecretVault
import app.septena.windows.platform.StaleSessionWriteException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.fail
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream

class DesktopSessionStoreTest {
    @Test fun savesAndRestoresTheActiveAccount() {
        val store = store()
        store.save("account-a", "refresh-a", null)
        val saved = requireNotNull(store.load())
        assertEquals("account-a", saved.accountId)
        assertEquals("refresh-a", saved.refreshToken)
    }

    @Test fun nothingStoredReadsAsSignedOut() {
        assertNull(store().load())
    }

    @Test fun anotherAccountsEnvelopeIsNeverRead() {
        val raw = InMemorySecretVault()
        // An envelope written for account-a sits under account-b's key.
        raw.write("account-b", envelope("account-a", 0, """{"refreshToken":"refresh-a"}"""))
        raw.write("active-account", envelope("active-account", 0, """{"accountId":"account-b"}"""))
        val store = DesktopSessionStore(AccountSessionVault(raw))
        assertNull(store.load())
        assertNull(raw.read("account-b"))
    }

    @Test fun corruptEnvelopeIsRemovedAndTheStoreWorksAgain() {
        val raw = InMemorySecretVault()
        raw.write("active-account", byteArrayOf(1, 2, 3))
        val store = DesktopSessionStore(AccountSessionVault(raw))
        assertNull(store.load())
        assertNull(raw.read("active-account"))
        store.save("account-a", "refresh-a", null)
        assertEquals("refresh-a", requireNotNull(store.load()).refreshToken)
    }

    @Test fun payloadWithoutARefreshTokenReadsAsSignedOut() {
        val raw = InMemorySecretVault()
        raw.write("active-account", envelope("active-account", 0, """{"accountId":"account-a"}"""))
        raw.write("account-a", envelope("account-a", 0, """{"refreshToken":""}"""))
        assertNull(DesktopSessionStore(AccountSessionVault(raw)).load())
    }

    @Test fun staleWriteDoesNotReplaceANewerSession() {
        val store = store()
        store.save("account-a", "refresh-1", null)
        val stale = requireNotNull(store.generation("account-a"))
        store.save("account-a", "refresh-2", stale)
        try {
            store.save("account-a", "refresh-3", stale)
            fail("A stale generation unexpectedly replaced the newer session")
        } catch (_: StaleSessionWriteException) {
            assertEquals("refresh-2", requireNotNull(store.load()).refreshToken)
        }
        // The caller that lost re-reads the generation and stores its own session.
        store.save("account-a", "refresh-3", requireNotNull(store.generation("account-a")))
        assertEquals("refresh-3", requireNotNull(store.load()).refreshToken)
    }

    @Test fun signingInWithAnotherAccountForgetsTheFirst() {
        val raw = InMemorySecretVault()
        val store = DesktopSessionStore(AccountSessionVault(raw))
        store.save("account-a", "refresh-a", null)
        store.save("account-b", "refresh-b", null)
        val saved = requireNotNull(store.load())
        assertEquals("account-b", saved.accountId)
        assertEquals("refresh-b", saved.refreshToken)
        assertNull(raw.read("account-a"))
    }

    @Test fun clearForgetsTheActiveSession() {
        val raw = InMemorySecretVault()
        val store = DesktopSessionStore(AccountSessionVault(raw))
        store.save("account-a", "refresh-a", null)
        store.clear()
        assertNull(store.load())
        assertNull(raw.read("account-a"))
        assertNull(raw.read("active-account"))
    }

    @Test fun generationStartsAtZeroAndGrowsPerWrite() {
        val store = store()
        assertNull(store.generation("account-a"))
        val first = store.save("account-a", "refresh-1", null)
        assertEquals(0L, first)
        assertEquals(1L, store.save("account-a", "refresh-2", first))
    }
    @Test fun anAccountIdCannotBeTheActivePointer() {
        try {
            store().save("active-account", "refresh", null)
            fail("The active-account key was accepted as an account id")
        } catch (_: IllegalArgumentException) {
            Unit
        }
    }

    private fun store() = DesktopSessionStore(AccountSessionVault(InMemorySecretVault()))

    private fun envelope(owner: String, generation: Long, payload: String): ByteArray =
        ByteArrayOutputStream().also { buffer ->
            DataOutputStream(buffer).use { output ->
                output.writeInt(0x53455054)
                output.writeUTF(owner)
                output.writeLong(generation)
                val bytes = payload.toByteArray(Charsets.UTF_8)
                output.writeInt(bytes.size)
                output.write(bytes)
            }
        }.toByteArray()
}
