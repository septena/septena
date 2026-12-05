package app.septena.desktop.workspace

import app.septena.core.JsonValue
import app.septena.core.LocalWrite
import app.septena.core.QueuedOperation
import app.septena.core.RejectedSyncOperation
import app.septena.core.StatRow
import app.septena.core.SyncOperation
import app.septena.core.SyncOperationResult
import app.septena.core.SyncPullPage
import app.septena.core.SyncRecord
import app.septena.core.SyncTurn
import app.septena.core.TaskStore
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import java.time.Instant

/**
 * Runs every call of [store] on the workspace's one database thread (#802). The SQLDelight store does
 * not suspend inside a call, so two calls never interleave: the sync engine, the mutators and the
 * screens read and write the account database one call at a time. A call after the workspace closed
 * fails with [WorkspaceClosedException] and never reaches the closed driver.
 */
internal class SerializedTaskStore(
    private val store: TaskStore,
    private val dispatcher: CoroutineDispatcher,
    private val ensureOpen: () -> Unit,
) : TaskStore {
    private suspend fun <T> serial(block: suspend TaskStore.() -> T): T {
        // Checked before the hop too: a closed workspace's database thread is gone and takes no work.
        ensureOpen()
        return withContext(dispatcher) {
            ensureOpen()
            store.block()
        }
    }

    override suspend fun record(entity: String, id: String): SyncRecord? = serial { record(entity, id) }
    override suspend fun records(entity: String): List<SyncRecord> = serial { records(entity) }
    override suspend fun turns(taskId: String): List<SyncTurn> = serial { turns(taskId) }
    override suspend fun writeLocalAndEnqueue(record: SyncRecord, operation: SyncOperation, notBefore: Instant) =
        serial { writeLocalAndEnqueue(record, operation, notBefore) }
    override suspend fun writeLocalAndEnqueueAll(writes: List<LocalWrite>) = serial { writeLocalAndEnqueueAll(writes) }
    override suspend fun purgeLocalAndEnqueue(entity: String, id: String, operation: SyncOperation.Delete) =
        serial { purgeLocalAndEnqueue(entity, id, operation) }
    override suspend fun appendTurnAndEnqueue(taskId: String, turn: Map<String, JsonValue>, operation: SyncOperation.AppendTurn) =
        serial { appendTurnAndEnqueue(taskId, turn, operation) }
    override suspend fun claimPendingOperations(limit: Int, now: Instant): List<QueuedOperation> =
        serial { claimPendingOperations(limit, now) }
    override suspend fun applyPushResults(results: List<SyncOperationResult>, at: Instant) = serial { applyPushResults(results, at) }
    override suspend fun notSyncedOperations(): List<RejectedSyncOperation> = serial { notSyncedOperations() }
    override suspend fun retryNotSynced(clientOpId: String, replacementClientOpId: String) =
        serial { retryNotSynced(clientOpId, replacementClientOpId) }
    override suspend fun applyPullPage(page: SyncPullPage, at: Instant) = serial { applyPullPage(page, at) }
    override suspend fun syncCursor(): Long = serial { syncCursor() }
    override suspend fun hasPulled(entity: String): Boolean = serial { hasPulled(entity) }
    override suspend fun markPulled(entity: String) = serial { markPulled(entity) }
    override suspend fun applyPulledStatDays(rows: List<StatRow>) = serial { applyPulledStatDays(rows) }
    override suspend fun rewindCursor() = serial { rewindCursor() }
    override suspend fun resetForFullPull() = serial { resetForFullPull() }
}

/** A read or write reached a workspace after [AccountWorkspace.close]. */
class WorkspaceClosedException : IllegalStateException("The workspace for this account is closed")
