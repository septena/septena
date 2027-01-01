package app.septena.core

import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistrySettingKeys
import java.time.Instant
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine

/** Verifies synced settings defaults, writes, and outbox operations in shared Kotlin core. */
class SyncedSettingsTest {
    fun agentIndexOptInRoundTrip() {
        val store = InMemorySettingsStore()
        val ids = object : TaskIdGenerator {
            private var seq = 0
            override fun nextTaskId(): String = "id-${++seq}"
            override fun nextClientOpId(): String = "op-${++seq}"
        }
        val settings = SyncedSettings(store)
        val mutator = SyncedSettingsMutator(store, ids)

        val initial = runBlockingSimple { settings.value(RegistrySettingKeys.AGENT_INDEX_OPT_IN) }
        assertEquals(JsonValue.BooleanValue(false), initial, "agentIndexOptIn defaults to false")

        runBlockingSimple { mutator.set(RegistrySettingKeys.AGENT_INDEX_OPT_IN, JsonValue.BooleanValue(true)) }
        val optedIn = runBlockingSimple { settings.value(RegistrySettingKeys.AGENT_INDEX_OPT_IN) }
        assertEquals(JsonValue.BooleanValue(true), optedIn, "agentIndexOptIn reads true after opt-in")
        val firstOp = store.enqueued.last() as SyncOperation.Upsert
        assertEquals(RegistryEntityNames.SETTING, firstOp.entity, "setting entity")
        assertEquals(RegistrySettingKeys.AGENT_INDEX_OPT_IN, firstOp.id, "setting key")
        assertEquals(JsonValue.BooleanValue(true), firstOp.fields[RegistryEntityFields.Setting.VALUE], "setting value true")

        runBlockingSimple { mutator.set(RegistrySettingKeys.AGENT_INDEX_OPT_IN, JsonValue.BooleanValue(false)) }
        val optedOut = runBlockingSimple { settings.value(RegistrySettingKeys.AGENT_INDEX_OPT_IN) }
        assertEquals(JsonValue.BooleanValue(false), optedOut, "agentIndexOptIn reads false after opt-out")
    }

    private fun <T> runBlockingSimple(block: suspend () -> T): T {
        var result: Result<T>? = null
        block.startCoroutine(object : Continuation<T> {
            override val context = EmptyCoroutineContext
            override fun resumeWith(outcome: Result<T>) {
                result = outcome
            }
        })
        return checkNotNull(result) { "Suspended unexpectedly" }.getOrThrow()
    }

    private class InMemorySettingsStore : TaskStore {
        private val rows = mutableMapOf<Pair<String, String>, SyncRecord>()
        val enqueued = mutableListOf<SyncOperation>()

        override suspend fun record(entity: String, id: String): SyncRecord? = rows[entity to id]
        override suspend fun records(entity: String): List<SyncRecord> =
            rows.values.filter { it.entity == entity }
        override suspend fun turns(taskId: String): List<SyncTurn> = emptyList()
        override suspend fun writeLocalAndEnqueue(record: SyncRecord, operation: SyncOperation, notBefore: Instant) {
            rows[record.entity to record.id] = record
            enqueued += operation
        }
        override suspend fun appendTurnAndEnqueue(taskId: String, turn: Map<String, JsonValue>, operation: SyncOperation.AppendTurn) =
            error("Not used")
        override suspend fun claimPendingOperations(limit: Int, now: Instant): List<QueuedOperation> = emptyList()
        override suspend fun applyPushResults(results: List<SyncOperationResult>, at: Instant) = Unit
        override suspend fun notSyncedOperations(): List<RejectedSyncOperation> = emptyList()
        override suspend fun retryNotSynced(clientOpId: String, replacementClientOpId: String) = Unit
        override suspend fun applyPullPage(page: SyncPullPage, at: Instant) = Unit
        override suspend fun syncCursor(): Long = 0L
        override suspend fun resetForFullPull() = Unit
    }
}
