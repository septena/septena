package app.septena.desktop.account

import app.septena.core.JsonValue
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.transport.DeviceCode
import app.septena.transport.SessionTokens
import app.septena.desktop.platform.AccountSessionVault
import app.septena.desktop.platform.SecretVault
import app.septena.desktop.platform.StaleSessionWriteException

/**
 * What the vault keeps for one account: its owner and its refresh token. The access token stays in memory.
 * [toString] leaves the token out, so a stray log line cannot leak it.
 */
internal data class StoredSession(val userId: String, val refreshToken: String) {
    override fun toString(): String = "StoredSession(userId=$userId)"
}

/** Which account is signed in, and the last account that was. Sign-out keeps [lastUserId]; revocation clears it. */
data class AccountPointer(val activeUserId: String?, val lastUserId: String?)

/**
 * Strict checks on what the server sends before any of it is stored. A value that fails a check is treated
 * as no answer: the caller keeps the session it has (fail closed).
 */
internal object AccountValidation {
    /** Printable ASCII with no space. The backend's user ids and tokens use a subset of it. */
    private val PRINTABLE = Regex("^[\\x21-\\x7E]+$")

    /** The backend's pairing code alphabet (`CODE_ALPHABET` in backend/src/shadow/oauth.ts), 8 characters. */
    private val DEVICE_CODE = Regex("^[A-Z2-9]{8}$")

    fun isUserId(value: String?): Boolean = value != null && value.length in 1..256 && PRINTABLE.matches(value)

    fun isToken(value: String?): Boolean = value != null && value.length in 8..8192 && PRINTABLE.matches(value)

    /** Null unless every field is well formed. */
    fun session(tokens: SessionTokens): SessionTokens? = tokens.takeIf {
        isUserId(it.userId) && isToken(it.accessToken) && isToken(it.refreshToken) &&
            it.expiresInSeconds in 1..MAX_ACCESS_SECONDS
    }

    /** Null unless the device start answer is well formed. */
    fun deviceCode(device: DeviceCode): DeviceCode? = device.takeIf {
        DEVICE_CODE.matches(it.code) && isToken(it.pollSecret) &&
            it.expiresInSeconds in 1..MAX_DEVICE_SECONDS && it.intervalSeconds in 1..MAX_POLL_SECONDS
    }

    private const val MAX_ACCESS_SECONDS = 7L * 24 * 3600
    private const val MAX_DEVICE_SECONDS = 3600L
    private const val MAX_POLL_SECONDS = 60L
}

/**
 * Account sessions and the account pointer, stored through [AccountSessionVault] over the host's [SecretVault]
 * (DPAPI on Windows, the Secret Service on Linux). One vault entry per account holds its session; one more
 * entry holds the pointer. An entry that cannot be read (corrupt, written for another account, or not
 * decryptable) is deleted and counts as missing: the person signs in again.
 */
internal class AccountStore(vault: SecretVault) {
    data class Loaded(val session: StoredSession, val generation: Long)

    private val sessions = AccountSessionVault(vault)
    private val pointerLock = Any()

    fun pointer(): AccountPointer = synchronized(pointerLock) { readPointer()?.first ?: AccountPointer(null, null) }

    /** Read, change and write the pointer under one lock. */
    fun updatePointer(change: (AccountPointer) -> AccountPointer): AccountPointer = synchronized(pointerLock) {
        val current = readPointer()
        val next = change(current?.first ?: AccountPointer(null, null))
        require(next.activeUserId == null || AccountValidation.isUserId(next.activeUserId))
        require(next.lastUserId == null || AccountValidation.isUserId(next.lastUserId))
        sessions.write(POINTER_KEY, current?.second, encodePointer(next))
        next
    }

    fun load(userId: String): Loaded? {
        val key = sessionKey(userId)
        val saved = readOrDiscard(key) ?: return null
        val session = decodeSession(saved.payload)
        if (session == null || session.userId != userId) {
            sessions.delete(key)
            return null
        }
        return Loaded(session, saved.generation)
    }

    /** Writes [refreshToken] for [userId]. Throws [StaleSessionWriteException] when the entry changed since [expectedGeneration]. */
    fun save(userId: String, expectedGeneration: Long?, refreshToken: String): Long {
        require(AccountValidation.isUserId(userId) && AccountValidation.isToken(refreshToken))
        return sessions.write(sessionKey(userId), expectedGeneration, encodeSession(StoredSession(userId, refreshToken)))
    }

    fun delete(userId: String) = sessions.delete(sessionKey(userId))

    private fun readPointer(): Pair<AccountPointer, Long>? {
        val saved = readOrDiscard(POINTER_KEY) ?: return null
        val pointer = decodePointer(saved.payload)
        if (pointer == null) {
            sessions.delete(POINTER_KEY)
            return null
        }
        return pointer to saved.generation
    }

    private fun readOrDiscard(key: String): AccountSessionVault.Session? = try {
        sessions.read(key)
    } catch (_: IllegalStateException) {
        sessions.delete(key)
        null
    }

    private fun encodeSession(session: StoredSession): ByteArray = JsonValue.ObjectValue(
        mapOf(
            "v" to JsonValue.IntegerValue(FORMAT),
            "userId" to JsonValue.StringValue(session.userId),
            "refreshToken" to JsonValue.StringValue(session.refreshToken),
        ),
    ).canonicalJson().toByteArray(Charsets.UTF_8)

    private fun decodeSession(bytes: ByteArray): StoredSession? {
        val json = parse(bytes) ?: return null
        if (json["v"].longValue() != FORMAT || json.keys != setOf("v", "userId", "refreshToken")) return null
        val userId = json["userId"].stringValue()
        val refresh = json["refreshToken"].stringValue()
        if (!AccountValidation.isUserId(userId) || !AccountValidation.isToken(refresh)) return null
        return StoredSession(userId!!, refresh!!)
    }

    private fun encodePointer(pointer: AccountPointer): ByteArray = JsonValue.ObjectValue(
        buildMap {
            put("v", JsonValue.IntegerValue(FORMAT))
            pointer.activeUserId?.let { put("active", JsonValue.StringValue(it)) }
            pointer.lastUserId?.let { put("last", JsonValue.StringValue(it)) }
        },
    ).canonicalJson().toByteArray(Charsets.UTF_8)

    private fun decodePointer(bytes: ByteArray): AccountPointer? {
        val json = parse(bytes) ?: return null
        if (json["v"].longValue() != FORMAT || !setOf("v", "active", "last").containsAll(json.keys)) return null
        val active = json["active"]?.let { it.stringValue() ?: return null }
        val last = json["last"]?.let { it.stringValue() ?: return null }
        if (active != null && !AccountValidation.isUserId(active)) return null
        if (last != null && !AccountValidation.isUserId(last)) return null
        return AccountPointer(active, last)
    }

    private fun parse(bytes: ByteArray): JsonValue.ObjectValue? =
        runCatching { JsonValue.parse(bytes.toString(Charsets.UTF_8)) as? JsonValue.ObjectValue }.getOrNull()

    private companion object {
        const val FORMAT = 1L

        /** Vault keys: one namespace for sessions, one fixed key for the pointer, so the two never collide. */
        const val POINTER_KEY = "septena.account-pointer"
        fun sessionKey(userId: String) = "septena.session/$userId"
    }
}
