package app.septena.desktop.workspace

import app.septena.core.DayClock
import app.septena.core.SystemDayClock
import app.septena.store.SqlDelightTaskStore
import app.septena.store.db.SeptenaDatabase
import app.septena.transport.SyncCredentials
import app.septena.desktop.account.AccountSession
import app.septena.desktop.account.AccountState
import app.septena.desktop.platform.DesktopHost
import app.septena.desktop.platform.DesktopPaths
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant
import java.util.Comparator

/**
 * The desktop's account workspaces (#802): one SQLite database per backend account, under the host's
 * account folder, and at most one workspace open at a time.
 *
 * The account layer ([AccountSession], #801) plugs in through two values ([live] wires both):
 * - [credentials]: the session as [SyncCredentials] (the signed-in account's tokens and its single refresh).
 * - [activeAccount]: the signed-in account id from [AccountSession.state], or null when signed out.
 * After [AccountSession.adopt], the shell calls [open] with the adopted id; when
 * `AdoptedAccount.switchedAccount` is true it first asks the switch question with [summary].
 *
 * A workspace receives tokens only while its own account is the active one ([AccountScopedCredentials]),
 * so the previous account's pending writes never reach another account.
 *
 * Account switch (Default chosen in #802, mz can overrule): [open] with another id retires the open
 * workspace (sync stopped and joined, driver closed) and opens the other account's own database. The
 * previous account's database and outbox stay on disk and sync again when that account signs in.
 * The shell asks the switch question the way Android does with [summary], and removes the previous
 * account's data with [discard] when the person chooses Replace.
 */
class DesktopWorkspaces(
    private val paths: DesktopPaths,
    private val credentials: SyncCredentials,
    private val activeAccount: StateFlow<String?>,
    /** The backend for one account, given credentials that already answer for that account only. */
    private val linkFor: (accountId: String, credentials: SyncCredentials) -> SyncLink,
    private val clock: DayClock = SystemDayClock(),
    private val timing: LiveSyncTiming = LiveSyncTiming(),
) {
    private val lock = Mutex()
    private val pending = PendingWipes(paths)
    private val _current = MutableStateFlow<AccountWorkspace?>(null)

    /** The open workspace, or null. Screens follow it to reload after a switch. */
    val current: StateFlow<AccountWorkspace?> = _current.asStateFlow()

    /** The database file of [accountId]. */
    fun databasePath(accountId: String): Path = paths.accountDirectory(accountId).resolve(ACCOUNT_DATABASE_FILE)

    /**
     * Opens [accountId]'s workspace and starts its sync, after the open workspace of another account has
     * closed. Opening the account that is already open returns it.
     */
    suspend fun open(accountId: String): AccountWorkspace = lock.withLock {
        require(accountId.isNotBlank()) { "Account ID must not be blank" }
        _current.value?.let { open ->
            if (open.accountId == accountId && !open.isClosed) return@withLock open
            _current.value = null
            open.close()
        }
        val scoped = AccountScopedCredentials(accountId, credentials) { activeAccount.value }
        val workspace = withContext(Dispatchers.IO) {
            AccountWorkspace(accountId, databasePath(accountId), linkFor(accountId, scoped), activeAccount, clock, timing)
        }
        _current.value = workspace
        workspace.start()
        workspace
    }

    /** Closes the open workspace (sign-out keeps the data; app quit). */
    suspend fun close() = lock.withLock {
        val open = _current.value ?: return@withLock
        _current.value = null
        open.close()
    }

    /**
     * What [accountId] has on this device: its task rows and unsent writes. Reads a closed account's
     * database without starting its sync. An account with no database has nothing.
     */
    suspend fun summary(accountId: String): AccountSummary = lock.withLock {
        _current.value?.takeIf { it.accountId == accountId }?.let { return@withLock it.summary() }
        readClosedLocked(accountId) { it.summary() } ?: AccountSummary(0, 0)
    }

    /**
     * The backup file of [accountId]'s tasks in [format] (the account-switch question's Export a Backup
     * First). Reads a closed account's database without starting its sync, as [summary] does. An account
     * with no database has nothing to export: this returns null.
     */
    suspend fun exportBackup(accountId: String, format: BackupFormat, now: Instant, appVersion: String): String? = lock.withLock {
        _current.value?.takeIf { it.accountId == accountId }?.let { open ->
            return@withLock open.withStore { format.write(it, now, appVersion) }
        }
        readClosedLocked(accountId) { format.write(it, now, appVersion) }
    }

    /** Runs [block] with [accountId]'s closed database, then closes it. Null when the account has no database. */
    private suspend fun <T> readClosedLocked(accountId: String, block: suspend (SqlDelightTaskStore) -> T): T? {
        val path = databasePath(accountId)
        if (Files.notExists(path)) return null
        return withContext(Dispatchers.IO) {
            val driver = openAccountDatabase(path)
            try {
                block(SqlDelightTaskStore(SeptenaDatabase(driver)))
            } finally {
                driver.close()
            }
        }
    }

    /**
     * Removes [accountId]'s data on this device: its database with the outbox, and its attachment files
     * (the switch question's Replace, and a revoked session, #1596). Refuses the open workspace: close or
     * switch first.
     */
    suspend fun discard(accountId: String) = lock.withLock {
        check(_current.value?.accountId != accountId) { "Close this account's workspace before removing its data" }
        removeAccountFolder(accountId)
    }

    /**
     * The first half of Delete Account (#1534): marks [accountId] for removal on disk, so a launch that
     * finds the mark finishes the removal. The account may still be open: the mark goes down first, so a
     * crash after the server call leaves a record of the work, and [finishPendingWipes] skips the open account.
     */
    suspend fun markWipePending(accountId: String) = lock.withLock {
        withContext(Dispatchers.IO) { pending.add(accountId) }
    }

    /**
     * The second half: removes every marked account's data, and the mark of each one that went. Throws
     * after the others when one fails; its mark stays, and the next launch tries again. Returns the
     * accounts that went.
     */
    suspend fun finishPendingWipes(): List<String> = lock.withLock {
        withContext(Dispatchers.IO) {
            val done = mutableListOf<String>()
            var failure: Exception? = null
            for (accountId in pending.ids().sorted()) {
                if (_current.value?.accountId == accountId) continue
                try {
                    removeAccountFolder(accountId)
                    pending.remove(accountId)
                    done += accountId
                } catch (error: Exception) {
                    failure = failure ?: error
                }
            }
            failure?.let { throw it }
            done
        }
    }

    /** True while [accountId] waits for its data to go (see [PendingWipes]). */
    fun isWipePending(accountId: String): Boolean = accountId in pending

    /** The account's folder holds its database, the database's side files and its attachment files, nothing else. */
    private suspend fun removeAccountFolder(accountId: String) = withContext(Dispatchers.IO) {
        val folder = paths.accountDirectory(accountId)
        if (Files.notExists(folder)) return@withContext
        Files.walk(folder).use { walk -> walk.sorted(Comparator.reverseOrder()).forEach(Files::delete) }
    }

    companion object {
        /**
         * The live workspaces for the desktop's account session (#801): the host's account folders, and
         * `android/transport` with the host's identity. [scope] lives as long as the app.
         */
        fun live(
            host: DesktopHost,
            session: AccountSession,
            clientVersion: String,
            scope: CoroutineScope,
            clock: DayClock = SystemDayClock(),
        ) = DesktopWorkspaces(
            paths = host.paths,
            credentials = session,
            activeAccount = session.state
                .map { (it as? AccountState.SignedIn)?.userId }
                .stateIn(scope, SharingStarted.Eagerly, session.signedInUserId),
            linkFor = { _, scoped -> LiveSyncLink.create(scoped, host.identity, clientVersion) },
            clock = clock,
        )
    }
}
