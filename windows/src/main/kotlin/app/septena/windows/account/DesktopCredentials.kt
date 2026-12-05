package app.septena.windows.account

import app.septena.transport.SeptenaAuthClient
import app.septena.transport.SessionTokens
import app.septena.transport.SyncCredentials
import app.septena.windows.platform.StaleSessionWriteException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Supplies access tokens to the sync transport, and keeps the session in [DesktopSessionStore].
 *
 * The server keeps a refresh token good until the one that replaces it is used (ADR 0040), so a new
 * refresh token is stored before its access token is handed out. Every refresh runs under one mutex,
 * and a caller that waited re-uses the token the previous holder fetched. A write that lost to a
 * newer one fails with [StaleSessionWriteException] rather than replacing it.
 *
 * When the server ends the session (revocation, or a reused refresh token) the stored credentials
 * are cleared and the app reads as signed out. The account's local database is never touched here.
 */
internal class DesktopCredentials(
    private val store: DesktopSessionStore,
    private val auth: SeptenaAuthClient,
    private val nowMs: () -> Long = System::currentTimeMillis,
) : SyncCredentials {
    private val mutex = Mutex()

    @Volatile private var access: String? = null
    @Volatile private var accessExpiresAtMs: Long = 0L

    private val restored = store.load()

    private val _signedIn = MutableStateFlow(restored != null)
    val signedIn: StateFlow<Boolean> = _signedIn.asStateFlow()

    private val _accountId = MutableStateFlow(restored?.accountId)
    val accountId: StateFlow<String?> = _accountId.asStateFlow()

    override suspend fun accessToken(): String? {
        val current = access
        if (current != null && nowMs() < accessExpiresAtMs - EXPIRY_MARGIN_MS) return current
        return refresh(stale = current)
    }

    override suspend fun refreshAfterUnauthorized(): String? = refresh(stale = access)

    /** Stores a new session after a sign-in. A different account replaces the active one. */
    suspend fun adopt(tokens: SessionTokens) = mutex.withLock { remember(tokens) }

    /** Signs out on this device and tells the server. Local data stays. */
    suspend fun signOut() {
        val previous = mutex.withLock {
            val previous = store.load()
            store.clear()
            forget()
            previous
        }
        previous?.let { runCatching { auth.signOut(it.refreshToken) } }
    }

    /** Forgets the session without a sign-out call: the server already ended it. */
    suspend fun forgetSession() = mutex.withLock {
        store.clear()
        forget()
    }

    private suspend fun refresh(stale: String?): String? = mutex.withLock {
        val current = access
        if (current != null && current != stale && nowMs() < accessExpiresAtMs - EXPIRY_MARGIN_MS) return@withLock current
        val saved = store.load() ?: run {
            forget()
            return@withLock null
        }
        val tokens = auth.refresh(saved.refreshToken) ?: run {
            // The server ended this session: clear the credentials and keep the local data.
            store.clear()
            forget()
            return@withLock null
        }
        remember(tokens)
        tokens.accessToken
    }

    private fun remember(tokens: SessionTokens) {
        var expected = store.generation(tokens.userId)
        var attempts = 0
        while (true) {
            try {
                store.save(tokens.userId, tokens.refreshToken, expected)
                break
            } catch (stale: StaleSessionWriteException) {
                // Another writer stored a newer session for this account: take its generation and
                // store once more. A second loss is a real conflict and propagates.
                if (++attempts > MAX_SAVE_ATTEMPTS) throw stale
                expected = store.generation(tokens.userId)
            }
        }
        access = tokens.accessToken
        accessExpiresAtMs = nowMs() + tokens.expiresInSeconds * 1000L
        _signedIn.value = true
        _accountId.value = tokens.userId
    }

    private fun forget() {
        access = null
        accessExpiresAtMs = 0L
        _signedIn.value = false
        _accountId.value = null
    }

    private companion object {
        const val EXPIRY_MARGIN_MS = 60_000L
        const val MAX_SAVE_ATTEMPTS = 2
    }
}
