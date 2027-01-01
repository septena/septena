package app.septena.core

import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryRules
import java.io.IOException
import java.time.Duration
import java.time.Instant

/**
 * The notes an edit started from. The server merges when the row changed meanwhile, so nobody's
 * words are lost (docs/PROJECT_SHARING_SPEC.md §5a).
 */
data class NotesBase(val notes: String?) {
    companion object {
        /** The base of a write of [changes], or null when the write carries none. */
        fun of(entity: String, changes: Map<String, JsonValue>, stored: Map<String, JsonValue>, edited: NotesBase?): NotesBase? {
            val field = when (entity) {
                RegistryEntityNames.TASK -> RegistryEntityFields.Task.NOTES
                RegistryEntityNames.PROJECT -> RegistryEntityFields.Project.NOTES
                else -> return null
            }
            if (field !in changes) return null
            return edited ?: NotesBase(stored[field].stringValue())
        }
    }
}

sealed interface SyncOperation {
    val clientOpId: String

    data class Upsert(
        override val clientOpId: String,
        val entity: String,
        val id: String,
        val fields: Map<String, JsonValue>,
        /** The notes this write was made from. Task and project only. */
        val base: NotesBase? = null,
        /** A task upsert that brings the task back from Recently Deleted (ADR 0084). */
        val restore: Boolean = false,
    ) : SyncOperation

    data class Delete(
        override val clientOpId: String,
        val entity: String,
        val id: String,
    ) : SyncOperation

    data class AppendTurn(
        override val clientOpId: String,
        val taskId: String,
        val turn: Map<String, JsonValue>,
    ) : SyncOperation
}

data class QueuedOperation(
    val sequence: Long,
    val operation: SyncOperation,
    val notBefore: Instant,
)

enum class SyncResultStatus(val wireValue: String) {
    APPLIED("applied"),
    NOOP("noop"),
    DROPPED("dropped"),
    REJECTED("rejected");

    companion object {
        fun fromWire(value: String): SyncResultStatus = entries.firstOrNull { it.wireValue == value }
            ?: error("Unknown sync result status '$value'")
    }
}

data class SyncOperationResult(
    val clientOpId: String,
    val status: SyncResultStatus,
    val revision: Long? = null,
    val sequence: Long? = null,
    val reason: String? = null,
    /** The ceiling a refused op hit (ADR 0092), such as the account's task limit; null for other refusals. */
    val limit: Long? = null,
)

data class SyncPushResponse(
    val appliedThrough: Long,
    val results: List<SyncOperationResult>,
)

/** Local row plus server metadata; field names and JSON values remain registry-owned. */
data class SyncRecord(
    val entity: String,
    val id: String,
    val fields: Map<String, JsonValue>,
    val revision: Long? = null,
    val updatedAt: String? = null,
    val deletedAt: String? = null,
)

data class SyncTurn(
    val taskId: String,
    val sequence: Long,
    val fields: Map<String, JsonValue>,
    val isPending: Boolean = false,
    val clientOpId: String? = null,
)

data class SyncChange(val entity: String, val row: Map<String, JsonValue>)

data class ReviewAlert(val id: String, val title: String, val kind: String)

data class SyncPullPage(
    val resetRequired: Boolean = false,
    val changes: List<SyncChange>,
    val nextSince: Long,
    val hasMore: Boolean,
    /**
     * `statDays=1` (docs/USER_STATS_SPEC.md §5.1): every `stat_days` row of the account, present
     * when the rows changed after `since`. The store replaces its whole table with it. Null: no change.
     */
    val statDays: List<StatRow>? = null,
    /** `levelOffers=1` (ADR 0098): every open level offer. Null: the server sent none, no change. */
    val levelOffers: List<LevelOffer>? = null,
    /** `agentRuns=1` (#1914): newest 20 agent runs per live task. Null: the server sent none, no change. */
    val agentRuns: List<AgentRun>? = null,
    val alerts: List<ReviewAlert> = emptyList(),
)

/** HTTP/WebSocket implementation belongs in the platform adapter, not in the shared core. */
interface SyncTransport {
    suspend fun push(operations: List<SyncOperation>): SyncPushResponse

    suspend fun pull(
        since: Long,
        limit: Int,
        includeSettings: Boolean = true,
        includeChecklists: Boolean = true,
        includeTags: Boolean = true,
        includeRefs: Boolean = true,
        includeDoSessions: Boolean = true,
    ): SyncPullPage
}

/** HTTP failure metadata shared with the sync engine without depending on a platform transport module. */
open class SyncHttpFailure(
    val statusCode: Int,
    val responseBody: String,
) : IOException("Septena sync returned HTTP $statusCode")

/** One optimistic row and its outbox op, for [TaskStore.writeLocalAndEnqueueAll]. */
data class LocalWrite(
    val record: SyncRecord,
    val operation: SyncOperation,
    val notBefore: Instant = Instant.EPOCH,
)

/** Persistence contract. Each write method must store the row and its outbox op atomically. */
interface TaskStore {
    suspend fun record(entity: String, id: String): SyncRecord?

    suspend fun records(entity: String): List<SyncRecord>

    suspend fun turns(taskId: String): List<SyncTurn>

    /** Persists the optimistic row and its outbox op in the same SQLite transaction. */
    suspend fun writeLocalAndEnqueue(
        record: SyncRecord,
        operation: SyncOperation,
        notBefore: Instant = Instant.EPOCH,
    )

    /**
     * Persists every row and its op in ONE transaction: all land or none do (#826). A completed
     * repeating task and its next row use this, so a failed write never leaves the next row
     * without the completion, or the completion without the next row. Throws when nothing was
     * written. The default writes one by one and is only for test fakes; a real store overrides it.
     */
    suspend fun writeLocalAndEnqueueAll(writes: List<LocalWrite>) {
        for (write in writes) writeLocalAndEnqueue(write.record, write.operation, write.notBefore)
    }

    /** Permanently removes a local row and enqueues an immediate delete op (Delete Permanently / Empty Trash). */
    suspend fun purgeLocalAndEnqueue(
        entity: String,
        id: String,
        operation: SyncOperation.Delete,
    ) {}

    suspend fun appendTurnAndEnqueue(taskId: String, turn: Map<String, JsonValue>, operation: SyncOperation.AppendTurn)

    /** Seals due operations before returning them; sent payloads never change under their clientOpId. */
    suspend fun claimPendingOperations(limit: Int, now: Instant): List<QueuedOperation>

    /** Clears applied/noop/dropped ops and moves rejected ops into the visible Not synced collection. */
    suspend fun applyPushResults(results: List<SyncOperationResult>, at: Instant)

    suspend fun notSyncedOperations(): List<RejectedSyncOperation>

    /** Requeues a rejected payload under a fresh id so server idempotency does not replay the rejection. */
    suspend fun retryNotSynced(clientOpId: String, replacementClientOpId: String)

    /** Applies a page and persists its cursor in one transaction, preserving fields with pending ops. */
    suspend fun applyPullPage(page: SyncPullPage, at: Instant)

    suspend fun syncCursor(): Long

    /**
     * True once a pull that asked for [entity] rows finished here. Pulls before
     * this build skipped them, and the cursor moved past them.
     */
    suspend fun hasPulled(entity: String): Boolean = true

    suspend fun markPulled(entity: String) {}

    /** Replaces the local `stat_days` table with a pulled one, outside a page (USER_STATS_SPEC §5.1). */
    suspend fun applyPulledStatDays(rows: List<StatRow>) {}

    /** Puts the cursor at the start, so the next pull reads every row again. Local rows and shadows stay. */
    suspend fun rewindCursor() {}

    /** Clears the remote cache and cursor while preserving local rows and pending writes. */
    suspend fun resetForFullPull()
}

data class RejectedSyncOperation(
    val operation: SyncOperation,
    val reason: String,
    val rejectedAt: Instant,
    val retryable: Boolean = true,
)

interface TaskIdGenerator {
    fun nextTaskId(): String
    fun nextClientOpId(): String
}

class UuidTaskIdGenerator : TaskIdGenerator {
    override fun nextTaskId(): String = java.util.UUID.randomUUID().toString()
        .replace("-", "")
        .take(12)
        .lowercase()

    override fun nextClientOpId(): String = "s1-" + java.util.UUID.randomUUID().toString().replace("-", "")
}

/** Structured verification receipt for `verify:auto` (Tier 0/1) tasks (#1842). */
data class VerificationReceipt(
    val producer: String,
    val verifier: String,
    val check: String,
    val evidence: String,
    val rollback: String,
    val verifiedAt: String,
) {
    fun isWithinReopenWindow(now: Instant = Instant.now()): Boolean {
        val verified = runCatching { Instant.parse(verifiedAt) }.getOrNull() ?: return true
        val window = Duration.ofDays(RegistryRules.AUTO_VERIFY_REOPEN_DAYS.toLong())
        return Duration.between(verified, now).compareTo(window) <= 0
    }

    companion object {
        fun fromJson(value: JsonValue?): VerificationReceipt? {
            val obj = value as? JsonValue.ObjectValue ?: return null
            val producer = obj.fields["producer"].stringValue() ?: return null
            val verifier = obj.fields["verifier"].stringValue() ?: return null
            val check = obj.fields["check"].stringValue() ?: return null
            val evidence = obj.fields["evidence"].stringValue() ?: return null
            val rollback = obj.fields["rollback"].stringValue() ?: return null
            val verifiedAt = obj.fields["verifiedAt"].stringValue() ?: return null
            return VerificationReceipt(producer, verifier, check, evidence, rollback, verifiedAt)
        }
    }
}

data class ReviewDecision(
    val rev: Long,
    val id: String,
    val title: String,
    val at: String,
    val request: String,
    val kind: String,
    val outcome: String,
    val receipt: VerificationReceipt? = null,
    val reopenable: Boolean = false,
    val reopenUntil: String? = null,
    val reopened: Boolean = false,
)
