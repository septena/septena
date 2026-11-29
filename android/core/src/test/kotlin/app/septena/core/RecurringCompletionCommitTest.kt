package app.septena.core

import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import java.time.Instant
import java.time.LocalDate
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine

/**
 * #826: completing a repeating task writes the completion and the next row in
 * ONE store transaction. A failed write leaves the task open, writes no next
 * row, and throws, so the gesture records no undo step.
 */
class RecurringCompletionCommitTest {

    private class FixedClock(private val instant: Instant, private val day: LocalDate) : DayClock {
        override fun today(): LocalDate = day
        override fun now(): Instant = instant
        override fun today(at: Instant): LocalDate = day
    }

    private class SeqIds : TaskIdGenerator {
        private var n = 0
        override fun nextTaskId(): String = "t${++n}"
        override fun nextClientOpId(): String = "op${++n}"
    }

    /** Writes a batch all at once, or (with [failWrites]) throws before any row lands. */
    private class BatchStore : TaskStore {
        val rows = linkedMapOf<Pair<String, String>, SyncRecord>()
        val ops = mutableListOf<SyncOperation>()
        val batches = mutableListOf<List<LocalWrite>>()
        var failWrites = false

        override suspend fun record(entity: String, id: String): SyncRecord? = rows[entity to id]
        override suspend fun records(entity: String): List<SyncRecord> =
            rows.entries.filter { it.key.first == entity }.map { it.value }
        override suspend fun turns(taskId: String): List<SyncTurn> = emptyList()
        override suspend fun writeLocalAndEnqueue(record: SyncRecord, operation: SyncOperation, notBefore: Instant) =
            writeLocalAndEnqueueAll(listOf(LocalWrite(record, operation, notBefore)))
        override suspend fun writeLocalAndEnqueueAll(writes: List<LocalWrite>) {
            if (failWrites) throw IllegalStateException("disk full")
            batches += writes
            for (write in writes) {
                rows[write.record.entity to write.record.id] = write.record
                ops += write.operation
            }
        }
        override suspend fun appendTurnAndEnqueue(taskId: String, turn: Map<String, JsonValue>, operation: SyncOperation.AppendTurn) = Unit
        override suspend fun claimPendingOperations(limit: Int, now: Instant): List<QueuedOperation> = emptyList()
        override suspend fun applyPushResults(results: List<SyncOperationResult>, at: Instant) = Unit
        override suspend fun notSyncedOperations(): List<RejectedSyncOperation> = emptyList()
        override suspend fun retryNotSynced(clientOpId: String, replacementClientOpId: String) = Unit
        override suspend fun applyPullPage(page: SyncPullPage, at: Instant) = Unit
        override suspend fun syncCursor(): Long = 0L
        override suspend fun resetForFullPull() = Unit
    }

    private fun <T> runSync(block: suspend () -> T): T {
        var result: Result<T>? = null
        val latch = java.util.concurrent.CountDownLatch(1)
        block.startCoroutine(object : Continuation<T> {
            override val context = EmptyCoroutineContext
            override fun resumeWith(value: Result<T>) {
                result = value
                latch.countDown()
            }
        })
        check(latch.await(10, java.util.concurrent.TimeUnit.SECONDS)) { "Suspending operation did not complete" }
        return result!!.getOrThrow()
    }

    private val clock = FixedClock(Instant.parse("2026-11-26T09:00:00Z"), LocalDate.of(2026, 11, 26))

    private fun seed(store: BatchStore, id: String, afterCompletion: Boolean) {
        val fields = linkedMapOf<String, JsonValue>(
            RegistryEntityFields.Task.TITLE to JsonValue.StringValue("Water plants"),
            RegistryEntityFields.Task.STATUS to JsonValue.StringValue(RegistryEntityEnums.TaskStatus.OPEN),
            RegistryEntityFields.Task.CREATED to JsonValue.StringValue("2026-11-01"),
            RegistryEntityFields.Task.SCHEDULED to JsonValue.StringValue("2026-11-26"),
            RegistryEntityFields.Task.TODAY to JsonValue.BooleanValue(false),
            RegistryEntityFields.Task.RECURRENCE_UNIT to JsonValue.StringValue("week"),
            RegistryEntityFields.Task.RECURRENCE_INTERVAL to JsonValue.IntegerValue(1),
            RegistryEntityFields.Task.RECURRENCE_AFTER_COMPLETION to JsonValue.BooleanValue(afterCompletion),
            RegistryEntityFields.Task.RECURRENCE_SERIES_ID to JsonValue.StringValue(id),
        )
        if (!afterCompletion) fields[RegistryEntityFields.Task.RECURRENCE_ANCHOR_DATE] = JsonValue.StringValue("2026-11-26")
        store.rows[RegistryEntityNames.TASK to id] = SyncRecord(RegistryEntityNames.TASK, id, fields)
    }

    private fun status(store: BatchStore, id: String): String? =
        store.rows[RegistryEntityNames.TASK to id]?.fields?.get(RegistryEntityFields.Task.STATUS).stringValue()

    private fun openTasks(store: BatchStore): List<String> =
        store.rows.values.filter {
            it.entity == RegistryEntityNames.TASK && it.fields[RegistryEntityFields.Task.STATUS].stringValue() == RegistryEntityEnums.TaskStatus.OPEN
        }.map { it.id }

    fun runAll() {
        for (afterCompletion in listOf(false, true)) {
            failedWriteLeavesTaskOpenWithNoSuccessor(afterCompletion)
            successfulCompletionWritesSourceAndSuccessorTogether(afterCompletion)
        }
        println("core recurring completion commit (#826): passed")
    }

    private fun failedWriteLeavesTaskOpenWithNoSuccessor(afterCompletion: Boolean) {
        val label = if (afterCompletion) "after-completion" else "fixed"
        runSync {
            val store = BatchStore()
            seed(store, "src", afterCompletion)
            store.failWrites = true
            val mutator = TaskMutator(store, clock, SeqIds())
            val thrown = runCatching { mutator.complete("src") }.exceptionOrNull()
            check(thrown != null) { "$label: a failed write must throw so no undo step is recorded" }
            check(status(store, "src") == RegistryEntityEnums.TaskStatus.OPEN) { "$label: source must stay open" }
            check(openTasks(store) == listOf("src")) { "$label: no successor may exist, got ${openTasks(store)}" }
            check(store.ops.isEmpty()) { "$label: no outbox op may be queued, got ${store.ops}" }
        }
    }

    private fun successfulCompletionWritesSourceAndSuccessorTogether(afterCompletion: Boolean) {
        val label = if (afterCompletion) "after-completion" else "fixed"
        runSync {
            val store = BatchStore()
            seed(store, "src", afterCompletion)
            val mutator = TaskMutator(store, clock, SeqIds())
            val done = mutator.complete("src")
            check(done != null) { "$label: completion must return the completed row" }
            check(status(store, "src") == RegistryEntityEnums.TaskStatus.DONE) { "$label: source must be done" }
            check(store.batches.size == 1) { "$label: completion and successor must be one write, got ${store.batches.size}" }
            val ids = store.batches.single().map { it.record.id }
            val successorId = RecurrenceRules.occurrenceId("src", "2026-12-03")
            check(ids == listOf("src", successorId)) { "$label: batch must hold source then successor, got $ids" }
            check(openTasks(store) == listOf(successorId)) { "$label: only the successor stays open, got ${openTasks(store)}" }
            check(mutator.complete("src") == null) { "$label: a second completion is a no-op" }
            check(store.batches.size == 1) { "$label: a second completion must write nothing" }
        }
    }
}
