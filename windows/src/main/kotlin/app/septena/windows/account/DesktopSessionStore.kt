package app.septena.windows.account

import app.septena.core.JsonValue
import app.septena.core.stringValue
import app.septena.windows.platform.AccountSessionVault
import java.nio.charset.StandardCharsets

/**
 * The signed-in account and its refresh token, kept in the OS vault (`DesktopHost.vault`) behind
 * [AccountSessionVault] (Windows DPAPI, the Linux keyring, or an in-memory vault in tests).
 *
 * One envelope names the active account; the tokens sit under that account's own key, so a second
 * account can never read the first account's credentials. A payload that cannot be read (truncated,
 * or written for another account) is removed and reads as signed out: the account's local database
 * stays where it is and the person signs in again.
 */
internal class DesktopSessionStore(private val vault: AccountSessionVault) {

    data class Saved(val accountId: String, val refreshToken: String, val generation: Long)

    /** Null when nothing is stored, or when the stored envelope could not be read. */
    fun load(): Saved? {
        val accountId = read(ACTIVE_KEY)?.string("accountId") ?: return null
        val session = read(accountId) ?: return null
        val refreshToken = session.string("refreshToken") ?: return null
        return Saved(accountId, refreshToken, session.generation)
    }

    /** The generation the next write for [accountId] must expect; null for a first write. */
    fun generation(accountId: String): Long? = read(accountId)?.generation

    /**
     * Stores [refreshToken] for [accountId] and makes it the active account. [expectedGeneration] is
     * the generation the caller read; a newer write in between makes this one fail with
     * `StaleSessionWriteException` instead of replacing it.
     */
    fun save(accountId: String, refreshToken: String, expectedGeneration: Long?): Long {
        require(accountId.isNotBlank() && accountId != ACTIVE_KEY) { "Not an account id" }
        // A corrupt envelope is removed here, so the write below starts from a known state.
        val previous = read(ACTIVE_KEY)?.string("accountId")
        read(accountId)
        val generation = vault.write(accountId, expectedGeneration, payload("refreshToken" to refreshToken))
        // The pointer goes last: a session is reachable only once its tokens are stored.
        vault.write(ACTIVE_KEY, read(ACTIVE_KEY)?.generation, payload("accountId" to accountId))
        if (previous != null && previous != accountId) discard(previous)
        return generation
    }

    /** Forgets the active session; the account's local data is not touched. */
    fun clear() {
        read(ACTIVE_KEY)?.string("accountId")?.let(::discard)
        discard(ACTIVE_KEY)
    }

    private fun read(accountId: String): AccountSessionVault.Session? = try {
        vault.read(accountId)
    } catch (_: IllegalStateException) {
        // A corrupt or foreign envelope: remove it and read as signed out.
        discard(accountId)
        null
    }

    private fun discard(accountId: String) {
        runCatching { vault.delete(accountId) }
    }

    private fun AccountSessionVault.Session.string(key: String): String? =
        runCatching { JsonValue.parse(payload.toString(StandardCharsets.UTF_8)) }
            .getOrNull()
            ?.let { (it as? JsonValue.ObjectValue)?.fields?.get(key).stringValue() }
            ?.takeIf(String::isNotBlank)

    private fun payload(vararg fields: Pair<String, String>): ByteArray = JsonValue.ObjectValue(
        fields.associate { (key, value) -> key to JsonValue.StringValue(value) },
    ).canonicalJson().toByteArray(StandardCharsets.UTF_8)

    private companion object {
        /** The envelope that names the active account; never an account id. */
        const val ACTIVE_KEY = "active-account"
    }
}
