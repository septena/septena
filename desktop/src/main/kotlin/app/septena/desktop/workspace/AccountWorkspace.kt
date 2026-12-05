package app.septena.desktop.workspace

import app.cash.sqldelight.driver.jdbc.sqlite.JdbcSqliteDriver
import app.septena.android.sync.SyncController
import app.septena.android.sync.SyncLiveCoordinator
import app.septena.android.sync.SyncState
import app.septena.core.DayClock
import app.septena.core.TaskStore
import app.septena.core.TaskSyncEngine
import app.septena.core.generated.RegistryEntityNames
import app.septena.store.SqlDelightTaskStore
import app.septena.store.db.SeptenaDatabase
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.withContext
import java.nio.file.Files
import java.nio.file.Path
import java.util.Properties
import java.util.concurrent.Callable
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** What signing in with another account would leave behind in this one: the same counts as Android's switch question. */
data class AccountSummary(val tasks: Int, val unsent: Int) {
    val isEmpty: Boolean get() = tasks == 0 && unsent == 0
}

/** Live-sync timings. The defaults are Android's ([app.septena.android.sync.SyncPollPolicy]); tests shorten them. */
data class LiveSyncTiming(
    val pollWhileSocketDownMs: Long = app.septena.android.sync.SyncPollPolicy.POLL_WHILE_SOCKET_DOWN_MS,
    val pollWhileSocketUpMs: Long = app.septena.android.sync.SyncPollPolicy.POLL_WHILE_SOCKET_UP_MS,
    val pollMaxMs: Long = app.septena.android.sync.SyncPollPolicy.POLL_MAX_MS,
    val nudgeDebounceMs: Long = app.septena.android.sync.SyncPollPolicy.NUDGE_DEBOUNCE_MS,
    val socketRetryInitialMs: Long = app.septena.android.sync.SyncPollPolicy.SOCKET_RETRY_INITIAL_MS,
    val socketRetryMaxMs: Long = app.septena.android.sync.SyncPollPolicy.SOCKET_RETRY_MAX_MS,
)

/**
 * One backend account's local workspace on the desktop (#802, Lane B of docs/WINDOWS_IMPLEMENTATION_PLAN.md):
 * its own SQLite database, the durable outbox in it, and its sync.
 *
 * - **Serialized database.** Every read and write runs on one database thread ([store], [withStore]). The
 *   SQLDelight store does not suspend inside a call, so calls never interleave.
 * - **Single-flight sync.** [sync] is Android's [SyncController]: one sync at a time, and a request during a
 *   sync becomes one more run afterwards. The live socket and polling are Android's [SyncLiveCoordinator].
 *   Merge and push decisions stay in the core ([TaskSyncEngine], ADR 0025).
 * - **Durable outbox.** A write and its outbox row commit together. A push whose answer is lost leaves the
 *   row in the outbox; the next sync sends it again under the same client op id, and the server applies it once.
 * - **Clean close.** [close] stops the socket, polling and any running sync, waits for all of them, and only
 *   then closes the driver. No file handle stays open, so the account folder can be removed on Windows too.
 *
 * Open it through [DesktopWorkspaces], which keeps one workspace open at a time.
 */
class AccountWorkspace internal constructor(
    val accountId: String,
    val databasePath: Path,
    link: SyncLink,
    activeAccount: StateFlow<String?>,
    val clock: DayClock,
    timing: LiveSyncTiming = LiveSyncTiming(),
) {
    private val closed = AtomicBoolean(false)
    private val dbExecutor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "septena-workspace-db").apply { isDaemon = true }
    }
    private val dbDispatcher = dbExecutor.asCoroutineDispatcher()
    private val job = SupervisorJob()
    private val scope = CoroutineScope(job + Dispatchers.Default)

    private val driver: JdbcSqliteDriver = try {
        dbExecutor.submit(Callable { openAccountDatabase(databasePath) }).get()
    } catch (failure: java.util.concurrent.ExecutionException) {
        dbExecutor.shutdownNow()
        throw failure.cause ?: failure
    }
    private val rawStore = SqlDelightTaskStore(SeptenaDatabase(driver))

    /** The account database for the core mutators. Every call runs on the database thread. */
    val store: TaskStore = SerializedTaskStore(rawStore, dbDispatcher, ::ensureOpen)

    /** True while [accountId] is the signed-in account. Live sync and polling run only then. */
    val signedIn: StateFlow<Boolean> = activeAccount
        .map { it == accountId }
        .stateIn(scope, SharingStarted.Eagerly, activeAccount.value == accountId)

    val sync = SyncController(TaskSyncEngine(store, link.transport, clock), scope)

    private val liveSync: SyncLiveCoordinator? = link.connectSocket?.let { connect ->
        SyncLiveCoordinator(
            sync = sync,
            signedIn = signedIn,
            currentCursor = { store.syncCursor() },
            connectSocket = connect,
            scope = scope,
            pollWhileSocketDownMs = timing.pollWhileSocketDownMs,
            pollWhileSocketUpMs = timing.pollWhileSocketUpMs,
            pollMaxMs = timing.pollMaxMs,
            nudgeDebounceMs = timing.nudgeDebounceMs,
            // A desktop window has no rotation restart to bridge: stop at once.
            stopGraceMs = 0L,
            socketRetryInitialMs = timing.socketRetryInitialMs,
            socketRetryMaxMs = timing.socketRetryMaxMs,
        )
    }

    private val claimSyncDevice = link.claimSyncDevice

    val syncState: StateFlow<SyncState> get() = sync.state
    val isLiveConnected: StateFlow<Boolean>? get() = liveSync?.isLiveConnected

    /** True after the server answered 402 to the socket: the account polls instead (as on Android). */
    val liveSyncBlocked: StateFlow<Boolean>? get() = liveSync?.liveSyncBlocked

    val isClosed: Boolean get() = closed.get()

    /**
     * Starts sync for an open window: the socket and polling when the account has live sync, and one sync
     * now. The desktop counts as foreground while a workspace is open (Default chosen in #802).
     */
    fun start() {
        ensureOpen()
        val live = liveSync
        if (live == null) sync.requestSync() else live.onActivityStarted()
    }

    /**
     * Moves the free account's sync slot to this device (Android `PlanSettings.claimSyncDevice`), then syncs
     * at once. The server answers HTTP 402 to a device that has no slot. Throws when the server refuses or
     * cannot be reached, so the screen can show the reason.
     */
    suspend fun syncThisDevice() {
        ensureOpen()
        val claim = claimSyncDevice ?: error("This workspace has no backend")
        claim()
        sync.requestSync()
    }

    /** A local write landed: screens reload and the write goes up. */
    fun noteLocalChange() {
        if (closed.get()) return
        sync.noteLocalChange()
        sync.requestSync()
    }

    /** Runs [block] on the database thread with the store's own extras (active tasks, outbox count). */
    suspend fun <T> withStore(block: suspend (SqlDelightTaskStore) -> T): T {
        ensureOpen()
        return withContext(dbDispatcher) {
            ensureOpen()
            block(rawStore)
        }
    }

    suspend fun summary(): AccountSummary = withStore { it.summary() }

    /**
     * Retires the workspace: stops the socket and polling, cancels a running sync and waits for every
     * piece of work in it to end, then closes the driver and the database thread. A sync cut off mid-push
     * leaves its operations in the outbox, and the next open sends them again. Safe to call twice.
     */
    suspend fun close() {
        if (!closed.compareAndSet(false, true)) return
        withContext(NonCancellable) {
            liveSync?.close()
            job.cancelAndJoin()
            // The driver closes on the database thread, after any call that was already running there.
            withContext(dbDispatcher) { driver.close() }
            dbExecutor.shutdown()
            dbExecutor.awaitTermination(CLOSE_WAIT_SECONDS, TimeUnit.SECONDS)
        }
    }

    private fun ensureOpen() {
        if (closed.get()) throw WorkspaceClosedException()
    }

    private companion object {
        const val CLOSE_WAIT_SECONDS = 10L
    }
}

/** The database file in an account's folder. The folder comes from the host (`DesktopPaths.accountDirectory`). */
internal const val ACCOUNT_DATABASE_FILE = "septena.db"

/** SQLite's side files next to the database. All go when an account's data is removed. */
internal val ACCOUNT_DATABASE_SIDE_FILES = listOf("-journal", "-wal", "-shm")

/**
 * Opens (and creates, on first use) one account's database. The schema version lives in SQLite's
 * `user_version`, so a later schema change migrates the file in place.
 */
internal fun openAccountDatabase(path: Path): JdbcSqliteDriver {
    path.parent?.let(Files::createDirectories)
    return JdbcSqliteDriver("jdbc:sqlite:${path.toAbsolutePath()}", Properties(), SeptenaDatabase.Schema)
}

/** Every task row (trash included) and the outbox, as Android's account-switch summary counts them. */
internal suspend fun SqlDelightTaskStore.summary() = AccountSummary(
    tasks = records(RegistryEntityNames.TASK).size,
    unsent = outboxCount(),
)
