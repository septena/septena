package app.septena.desktop.account

import app.septena.transport.SeptenaAuthClient
import app.septena.transport.SessionTokens
import app.septena.transport.SyncCredentials
import app.septena.desktop.platform.DesktopHost
import app.septena.desktop.platform.StaleSessionWriteException
import app.septena.desktop.workspace.PendingWipes
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

/** Why the desktop is signed out. The shell uses it to choose what the sign-in screen says. */
enum class SignOutReason {
    /** No session was ever stored, or the shell has just started without one. */
    None,

    /** The person chose Sign Out. */
    SignedOut,

    /**
     * The server ended the session (`invalid_grant` on refresh): the account was deleted on another device,
     * or its session was revoked. The last account id is cleared and the shell removes the account's local data.
     */
    Revoked,

    /** The person deleted the account here (Settings, Delete Account). Nothing is left to sign in to. */
    Deleted,

    /** The stored session could not be read and was discarded. */
    Unreadable,
}

sealed interface AccountState {
    data class SignedIn(val userId: String) : AccountState

    /**
     * [lastUserId] is the account whose local data stays on this device until someone signs in. It is null
     * after [SignOutReason.Revoked]: that account's local data goes too. [revokedUserId] names the revoked
     * account, so the shell removes its data even when no workspace is open yet (#1596).
     */
    data class SignedOut(
        val lastUserId: String?,
        val reason: SignOutReason,
        val revokedUserId: String? = null,
    ) : AccountState
}

/** The result of storing a new session. [previousUserId] differs from [userId] when another account signed in. */
data class AdoptedAccount(val userId: String, val previousUserId: String?) {
    val switchedAccount: Boolean get() = previousUserId != null && previousUserId != userId
}

/**
 * The desktop's account session, shared by Windows and Linux (ADR 0062). It supplies access tokens to the
 * sync and task clients and keeps the refresh token in the host vault.
 *
 * - One refresh at a time per account: a [Mutex] per account, and a caller that waited re-uses the token the
 *   previous holder fetched, so concurrent callers share one refresh (the server rotates refresh tokens, ADR 0040).
 * - A refresh writes with the generation it read. A write that finds a newer session fails with
 *   [StaleSessionWriteException]; the refresh then starts over from the newer session, once.
 * - Revocation (`invalid_grant`: the account was deleted on another device, or its session was revoked)
 *   deletes the session, clears the last account id and signs out with [SignOutReason.Revoked]. The shell
 *   then removes the account's local data, as Apple, web and Android do (#1596).
 * - One account is signed in at a time, as on every other platform. Adopting another account deletes the
 *   previous account's session.
 *
 * Tokens are never logged and never part of an exception message.
 */
class AccountSession internal constructor(
    private val store: AccountStore,
    private val auth: SeptenaAuthClient,
    private val nowMs: () -> Long = System::currentTimeMillis,
    /** True while the account's data is being removed from this device (#1534): no sign-in is stored for it. */
    private val removalPending: (userId: String) -> Boolean = { false },
) : SyncCredentials {
    private class Cached(val userId: String, val accessToken: String, val expiresAtMs: Long)

    private val locks = ConcurrentHashMap<String, Mutex>()
    @Volatile private var cached: Cached? = null

    private val _state = MutableStateFlow(startState())
    val state: StateFlow<AccountState> = _state.asStateFlow()

    val signedInUserId: String? get() = (state.value as? AccountState.SignedIn)?.userId

    override suspend fun accessToken(): String? {
        val userId = signedInUserId ?: return null
        val current = cached
        if (current != null && current.userId == userId && isFresh(current)) return current.accessToken
        return refresh(userId, stale = current?.accessToken)
    }

    override suspend fun refreshAfterUnauthorized(): String? {
        val userId = signedInUserId ?: return null
        return refresh(userId, stale = cached?.takeIf { it.userId == userId }?.accessToken)
    }

    /**
     * Stores a session from device approval or an email code and makes its account the signed-in one.
     * Throws [IllegalArgumentException] for a malformed session; nothing is stored then.
     */
    suspend fun adopt(tokens: SessionTokens): AdoptedAccount {
        val valid = AccountValidation.session(tokens) ?: throw IllegalArgumentException("The server sent an invalid session")
        val userId = valid.userId
        check(!removalPending(userId)) { "This account is still being removed from this device" }
        val before = lockFor(userId).withLock {
            val existing = store.load(userId)
            store.save(userId, existing?.generation, valid.refreshToken)
            val pointer = store.pointer()
            store.updatePointer { AccountPointer(activeUserId = userId, lastUserId = userId) }
            cached = Cached(userId, valid.accessToken, expiry(valid))
            _state.value = AccountState.SignedIn(userId)
            pointer
        }
        val previous = before.activeUserId
        if (previous != null && previous != userId) retire(previous)
        return AdoptedAccount(userId, before.lastUserId)
    }

    /** Signs out on this device and tells the server, best effort. Local account data stays. */
    suspend fun signOut() {
        val userId = signedInUserId ?: return
        val session = lockFor(userId).withLock {
            val loaded = store.load(userId)
            store.delete(userId)
            store.updatePointer { it.copy(activeUserId = null, lastUserId = userId) }
            if (cached?.userId == userId) cached = null
            _state.value = AccountState.SignedOut(userId, SignOutReason.SignedOut)
            loaded?.session
        }
        session?.let { tellServer(it) }
    }

    /**
     * The account was deleted on the server from this device. Its session and the pointer go, the last
     * account id too (the data goes with the account), and the state becomes [SignOutReason.Deleted].
     * The server has no session left to tell, so this makes no call.
     */
    suspend fun forgetDeletedAccount() {
        val userId = signedInUserId ?: return
        lockFor(userId).withLock {
            store.delete(userId)
            store.updatePointer { AccountPointer(activeUserId = null, lastUserId = null) }
            if (cached?.userId == userId) cached = null
            _state.value = AccountState.SignedOut(null, SignOutReason.Deleted)
        }
    }

    private suspend fun refresh(userId: String, stale: String?): String? = lockFor(userId).withLock {
        refreshLocked(userId, stale, attemptsLeft = 2)
    }

    private suspend fun refreshLocked(userId: String, stale: String?, attemptsLeft: Int): String? {
        // Another account signed in while this caller waited: it gets nothing for the old account.
        if (store.pointer().activeUserId != userId) return null
        val current = cached
        if (current != null && current.userId == userId && current.accessToken != stale && isFresh(current)) {
            return current.accessToken
        }
        val loaded = store.load(userId) ?: run {
            endSession(userId, SignOutReason.Unreadable)
            return null
        }
        val tokens = auth.refresh(loaded.session.refreshToken)
        if (tokens == null) {
            // Only the session this refresh read is revoked; a newer one written meanwhile stays.
            if (store.load(userId)?.generation == loaded.generation) endSession(userId, SignOutReason.Revoked)
            return null
        }
        val valid = AccountValidation.session(tokens)
            // The old refresh token stays good until the new one is used, so the stored session still works.
            ?: throw IOException("The server sent an invalid session")
        if (valid.userId != userId) throw IOException("The server sent a session for another account")
        try {
            store.save(userId, loaded.generation, valid.refreshToken)
        } catch (conflict: StaleSessionWriteException) {
            if (cached?.userId == userId) cached = null
            if (attemptsLeft <= 1) throw conflict
            return refreshLocked(userId, stale = null, attemptsLeft = attemptsLeft - 1)
        }
        if (store.pointer().activeUserId != userId) return null
        cached = Cached(userId, valid.accessToken, expiry(valid))
        return valid.accessToken
    }

    /**
     * Called with the account's lock held. Signs out only when [userId] is still the signed-in account.
     * A revoked account keeps no last account id: its local data is removed, so nothing stays to compare.
     */
    private fun endSession(userId: String, reason: SignOutReason) {
        store.delete(userId)
        if (cached?.userId == userId) cached = null
        val lastUserId = userId.takeUnless { reason == SignOutReason.Revoked }
        var signedOut = false
        store.updatePointer { pointer ->
            if (pointer.activeUserId == userId) {
                signedOut = true
                pointer.copy(activeUserId = null, lastUserId = lastUserId)
            } else {
                pointer
            }
        }
        if (signedOut) {
            _state.value = AccountState.SignedOut(lastUserId, reason, revokedUserId = userId.takeIf { reason == SignOutReason.Revoked })
        }
    }

    /** The previous account after another one signed in: its session goes, its local data stays. */
    private suspend fun retire(userId: String) {
        val session = lockFor(userId).withLock {
            val loaded = store.load(userId)
            if (store.pointer().activeUserId != userId) store.delete(userId)
            loaded?.session
        }
        session?.let { tellServer(it) }
    }

    private suspend fun tellServer(session: StoredSession) {
        try {
            auth.signOut(session.refreshToken)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // Best effort: the local session is already gone, and the token expires on the server.
        }
    }

    private fun startState(): AccountState {
        val pointer = store.pointer()
        val active = pointer.activeUserId ?: return AccountState.SignedOut(pointer.lastUserId, SignOutReason.None)
        if (store.load(active) != null) return AccountState.SignedIn(active)
        store.updatePointer { it.copy(activeUserId = null, lastUserId = active) }
        return AccountState.SignedOut(active, SignOutReason.Unreadable)
    }

    private fun isFresh(entry: Cached) = nowMs() < entry.expiresAtMs - EXPIRY_MARGIN_MS

    private fun expiry(tokens: SessionTokens) = nowMs() + tokens.expiresInSeconds * 1000L

    private fun lockFor(userId: String): Mutex = locks.computeIfAbsent(userId) { Mutex() }

    companion object {
        private const val EXPIRY_MARGIN_MS = 60_000L

        /** The session for [host]: its vault holds the tokens, its identity labels every request. */
        fun create(host: DesktopHost, auth: SeptenaAuthClient): AccountSession {
            val pending = PendingWipes(host.paths)
            return AccountSession(AccountStore(host.vault), auth, removalPending = { it in pending })
        }
    }
}
