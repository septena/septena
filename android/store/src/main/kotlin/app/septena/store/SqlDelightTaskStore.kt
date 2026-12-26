package app.septena.store

import app.cash.sqldelight.db.SqlDriver
import app.septena.core.JsonValue
import app.septena.core.LocalWrite
import app.septena.core.QueuedOperation
import app.septena.core.RejectedSyncOperation
import app.septena.core.ShareRejections
import app.septena.core.StatClock
import app.septena.core.StatDelta
import app.septena.core.StatRow
import app.septena.core.SyncOperation
import app.septena.core.SyncOperationResult
import app.septena.core.SyncRecord
import app.septena.core.SyncResultStatus
import app.septena.core.SyncTurn
import app.septena.core.SyncWireCodec
import app.septena.core.SyncedSettingsMutator
import app.septena.core.TaskStore
import app.septena.core.UserStats
import app.septena.core.WireTimestamp
import app.septena.core.stringValue
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.store.db.SeptenaDatabase
import app.septena.sharedcore.CoreException
import app.septena.sharedcore.PullRowPlan
import app.septena.sharedcore.planPullRow
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap

/** SQLDelight-backed outbox, local rows and remote shadows. The injected driver keeps this module JVM reusable. */
class SqlDelightTaskStore(private val database: SeptenaDatabase) : TaskStore {
    private val queries = database.syncQueries
    private val recordsCache = ConcurrentHashMap<String, List<SyncRecord>>()
    private val recordsByIdCache = ConcurrentHashMap<String, Map<String, SyncRecord>>()
    private val doneDayCountCache = ConcurrentHashMap<String, Int>()
    @Volatile private var activeTasksCache: List<SyncRecord>? = null
    @Volatile private var allTurnsCache: Map<String, List<SyncTurn>>? = null

    /**
     * Called after a committed sync transaction removes a non-task row because
     * the server deleted it (for example, to remove a cached attachment file).
     * Never called for a reset pull or a rolled-back transaction.
     */
    @Volatile
    var onRemoteDelete: (entity: String, id: String) -> Unit = { _, _ -> }

    /**
     * The clock of a write this device counts into `stat_days` itself (docs/USER_STATS_SPEC.md §5):
     * only without an account. Null (signed in, or no host set it): local writes count nothing, and
     * the table is the server's copy from the pull.
     */
    @Volatile
    var localStatClock: () -> StatClock? = { null }

    constructor(driver: SqlDriver) : this(SeptenaDatabase(driver))

    override suspend fun record(entity: String, id: String): SyncRecord? {
        recordsByIdCache[entity]?.let { return it[id] }
        return queries.selectRecord(entity, id).executeAsOneOrNull()?.let { row ->
            SyncRecord(row.entity, row.id, parseObject(row.fieldsJson), row.revision, row.updatedAt, row.deletedAt)
        }
    }

    override suspend fun records(entity: String): List<SyncRecord> =
        recordsCache.computeIfAbsent(entity) {
            val loaded = queries.selectRecords(entity).executeAsList().map { row ->
                SyncRecord(row.entity, row.id, parseObject(row.fieldsJson), row.revision, row.updatedAt, row.deletedAt)
            }
            recordsByIdCache[entity] = loaded.associateBy(SyncRecord::id)
            loaded
        }

    /**
     * Fast boot path: loads only open and soft-deleted tasks (skipping closed Logbook rows)
     * so Today renders without parsing thousands of archived tasks.
     */
    suspend fun activeTasks(): List<SyncRecord> {
        recordsCache[RegistryEntityNames.TASK]?.let { all ->
            return all.filter {
                it.deletedAt != null || it.fields["status"].stringValue() == "open"
            }
        }
        activeTasksCache?.let { return it }
        val loaded = queries.selectActiveTasks().executeAsList().map { row ->
            SyncRecord(row.entity, row.id, parseObject(row.fieldsJson), row.revision, row.updatedAt, row.deletedAt)
        }
        activeTasksCache = loaded
        return loaded
    }

    /** Counts tasks completed on [localDay] without scanning the whole Logbook. */
    suspend fun countDoneTasksOnLocalDay(localDay: java.time.LocalDate, zoneId: java.time.ZoneId): Int {
        val cacheKey = "$localDay|${zoneId.id}"
        doneDayCountCache[cacheKey]?.let { return it }
        val prevDay = localDay.minusDays(1)
        val nextDay = localDay.plusDays(1)
        val rows = queries.selectDoneTasksMatchingDays(
            "%\"completedAt\":\"$localDay%",
            "%\"completedAt\":\"$prevDay%",
            "%\"completedAt\":\"$nextDay%",
        ).executeAsList()
        var count = 0
        for (json in rows) {
            val completedAt = runCatching { parseObject(json)["completedAt"].stringValue() }.getOrNull() ?: continue
            val day = runCatching { Instant.parse(completedAt).atZone(zoneId).toLocalDate() }.getOrNull()
                ?: runCatching { java.time.LocalDate.parse(completedAt.take(10)) }.getOrNull()
            if (day == localDay) count += 1
        }
        doneDayCountCache[cacheKey] = count
        return count
    }

    /** Loads every task's server + pending turns in 2 bulk queries (cached until the next turn write). */
    suspend fun allTurnsByTask(): Map<String, List<SyncTurn>> {
        allTurnsCache?.let { return it }
        val grouped = LinkedHashMap<String, MutableList<SyncTurn>>()
        for (row in queries.selectAllTurns().executeAsList()) {
            grouped.getOrPut(row.taskId) { mutableListOf() }.add(
                SyncTurn(taskId = row.taskId, sequence = row.sequence, fields = parseObject(row.fieldsJson)),
            )
        }
        val localByTask = queries.selectAllLocalTurns().executeAsList().groupBy { it.taskId }
        for ((taskId, localRows) in localByTask) {
            val list = grouped.getOrPut(taskId) { mutableListOf() }
            val lastSequence = list.maxOfOrNull(SyncTurn::sequence) ?: 0L
            localRows.forEachIndexed { index, row ->
                list.add(
                    SyncTurn(
                        taskId = row.taskId,
                        sequence = lastSequence + index + 1L,
                        fields = parseObject(row.fieldsJson),
                        isPending = true,
                        clientOpId = row.clientOpId,
                    ),
                )
            }
        }
        allTurnsCache = grouped
        return grouped
    }

    private fun invalidateCache(entity: String? = null) {
        if (entity == null) {
            recordsCache.clear()
            recordsByIdCache.clear()
            doneDayCountCache.clear()
            activeTasksCache = null
            allTurnsCache = null
        } else {
            recordsCache.remove(entity)
            recordsByIdCache.remove(entity)
            if (entity == RegistryEntityNames.TASK) {
                activeTasksCache = null
                doneDayCountCache.clear()
            } else if (entity == "turn") {
                allTurnsCache = null
            }
        }
    }

    override suspend fun turns(taskId: String): List<SyncTurn> {
        val serverTurns = queries.selectTurns(taskId).executeAsList().map { row ->
            SyncTurn(taskId = row.taskId, sequence = row.sequence, fields = parseObject(row.fieldsJson))
        }
        val lastSequence = serverTurns.maxOfOrNull(SyncTurn::sequence) ?: 0L
        val pendingTurns = queries.selectLocalTurns(taskId).executeAsList().mapIndexed { index, row ->
            SyncTurn(
                taskId = row.taskId,
                sequence = lastSequence + index + 1L,
                fields = parseObject(row.fieldsJson),
                isPending = true,
                clientOpId = row.clientOpId,
            )
        }
        return serverTurns + pendingTurns
    }

    override suspend fun writeLocalAndEnqueue(record: SyncRecord, operation: SyncOperation, notBefore: Instant) {
        writeLocalAndEnqueueAll(listOf(LocalWrite(record, operation, notBefore)))
    }

    /** All rows and ops in one SQLite transaction (#826). Every write is checked before any lands. */
    override suspend fun writeLocalAndEnqueueAll(writes: List<LocalWrite>) {
        if (writes.isEmpty()) return
        for ((record, operation) in writes) {
            require(record.entity in RegistryEntityNames.all) {
                "Local record entity '${record.entity}' is not in the registry"
            }
            require(operation !is SyncOperation.AppendTurn) { "Append turns use appendTurnAndEnqueue" }
            require(operation.entityId() == (record.entity to record.id)) {
                "Operation row does not match the local record"
            }
        }
        val statClock = localStatClock()
        try {
            database.transaction {
                for (write in writes) {
                    val previous = statClock?.let { recordInTransaction(write.record.entity, write.record.id) }
                    writeInTransaction(write.record, write.operation, write.notBefore)
                    if (statClock != null) countWrite(write.record, previous, statClock)
                }
            }
        } finally {
            // A rolled-back transaction can still have filled a cache inside it.
            for (entity in writes.map { it.record.entity }.toSet()) invalidateCache(entity)
        }
    }

    private fun recordInTransaction(entity: String, id: String): SyncRecord? =
        queries.selectRecord(entity, id).executeAsOneOrNull()?.let { row ->
            SyncRecord(row.entity, row.id, parseObject(row.fieldsJson), row.revision, row.updatedAt, row.deletedAt)
        }

    /**
     * Folds the deltas of one local write into `stat_days`, in the caller's transaction. The rules are
     * the shared core's; a stats failure never fails the write (as the server's `stats_count_failed`).
     */
    private fun countWrite(record: SyncRecord, previous: SyncRecord?, clock: StatClock) {
        val deltas = runCatching {
            UserStats.deltasForWrite(
                record = record,
                previous = previous,
                isPurge = false,
                clock = clock,
                convoEndState = { id ->
                    recordInTransaction(RegistryEntityNames.CONVO, id)
                        ?.fields?.get(RegistryEntityFields.Convo.END_STATE).stringValue()
                },
                taskRecord = { id -> recordInTransaction(RegistryEntityNames.TASK, id) },
            )
        }.getOrElse { return }
        if (deltas.isEmpty()) return
        val days = deltas.map(StatDelta::day).distinct()
        val current = queries.selectStatDaysOn(days).executeAsList().map { StatRow(it.day, it.metric, it.count) }
        val next = runCatching { UserStats.applyStatDeltas(current, deltas) }.getOrElse { return }
        queries.deleteStatDaysOn(days)
        for (row in next) queries.insertStatDay(row.day, row.metric, row.count)
    }

    /** Every `stat_days` row, sorted by day then metric. */
    fun statDays(): List<StatRow> =
        queries.selectStatDays().executeAsList().map { StatRow(it.day, it.metric, it.count) }

    /** Replaces the whole table (a backup import on a device without an account). */
    fun replaceStatDays(rows: List<StatRow>) {
        database.transaction {
            queries.deleteAllStatDays()
            for (row in rows) queries.insertStatDay(row.day, row.metric, row.count)
        }
    }

    /**
     * Clear reflection stats (docs/USER_STATS_SPEC.md §6 item 4): empties the local table and drops a
     * seed that waits, so the cleared counts never reach the server. Tasks stay as they are.
     */
    fun clearStatDays() {
        database.transaction {
            queries.deleteAllStatDays()
            queries.deleteMetadata(STAT_SEED_ROWS)
        }
    }

    /**
     * The device's own counts from before it signed in, kept for `POST /v1/stats/seed` (§5.1). The first
     * pull that carries `statDays` after a sign-in takes them, before it replaces the table. Null: none.
     */
    fun pendingStatSeed(): List<StatRow>? =
        queries.selectMetadata(STAT_SEED_ROWS).executeAsOneOrNull()
            ?.let { runCatching { UserStats.rows(JsonValue.parse(it)) }.getOrNull() }
            ?.takeIf { it.isNotEmpty() }

    /** The seed was sent (or can never be): it is not sent again for this sign-in. */
    fun clearPendingStatSeed() {
        queries.deleteMetadata(STAT_SEED_ROWS)
    }

    /** A sign-out: the next sign-in takes this device's counts again for a seed. */
    fun resetStatSeed() {
        database.transaction {
            queries.deleteMetadata(STAT_SEED_ROWS)
            queries.deleteMetadata(STAT_SEED_TAKEN)
        }
    }

    override suspend fun applyPulledStatDays(rows: List<StatRow>) {
        database.transaction { replaceStatDaysFromPull(rows) }
    }

    /** The pulled table replaces the local one; the first time after a sign-in, the local rows become the seed. */
    private fun replaceStatDaysFromPull(rows: List<StatRow>) {
        if (queries.selectMetadata(STAT_SEED_TAKEN).executeAsOneOrNull() == null) {
            val local = statDays()
            if (local.isNotEmpty()) {
                queries.setMetadata(
                    STAT_SEED_ROWS,
                    JsonValue.ArrayValue(local.map(UserStats::rowJson)).canonicalJson(),
                )
            }
            queries.setMetadata(STAT_SEED_TAKEN, "1")
        }
        queries.deleteAllStatDays()
        for (row in rows) queries.insertStatDay(row.day, row.metric, row.count)
    }

    /** One row and its op; the caller holds the transaction. */
    private fun writeInTransaction(record: SyncRecord, operation: SyncOperation, notBefore: Instant) {
        val previous = queries.selectRecord(record.entity, record.id).executeAsOneOrNull()
        val shadow = queries.selectShadow(record.entity, record.id).executeAsOneOrNull()
        val remoteKnown = previous?.remoteKnown == 1L || shadow?.remoteKnown == 1L
        queries.upsertRecord(
            entity = record.entity,
            id = record.id,
            fields_json = encodeObject(record.fields),
            revision = record.revision ?: previous?.revision,
            updated_at = record.updatedAt ?: previous?.updatedAt,
            deleted_at = record.deletedAt,
            remote_known = if (remoteKnown) 1L else 0L,
        )
        when (operation) {
            is SyncOperation.Upsert -> enqueueUpsert(operation, notBefore)
            is SyncOperation.Delete -> enqueueDelete(operation, notBefore, remoteKnown)
            is SyncOperation.AppendTurn -> error("Append turns use appendTurnAndEnqueue")
        }
    }

    override suspend fun purgeLocalAndEnqueue(
        entity: String,
        id: String,
        operation: SyncOperation.Delete,
    ) {
        require(entity in RegistryEntityNames.all) {
            "Local record entity '$entity' is not in the registry"
        }
        require(operation.entity == entity && operation.id == id) {
            "Delete operation does not match the purged row"
        }
        database.transaction {
            val previous = queries.selectRecord(entity, id).executeAsOneOrNull()
            val shadow = queries.selectShadow(entity, id).executeAsOneOrNull()
            val remoteKnown = previous?.remoteKnown == 1L || shadow?.remoteKnown == 1L
            queries.deleteRecord(entity, id)
            if (entity == RegistryEntityNames.TASK) {
                queries.deleteLocalTurns(id)
                queries.deleteTurns(id)
            }
            val rowOps = queries.selectOutboxForRow(entity, id).executeAsList()
            val unsentDelete = rowOps.firstOrNull { it.kind == "delete" && it.sent == 0L }
            if (unsentDelete != null) {
                if (!remoteKnown && rowOps.none { it.sent != 0L }) {
                    queries.deleteUnsentRowOutbox(entity, id)
                } else {
                    queries.updateUnsentOutbox(
                        op_json = unsentDelete.operationJson,
                        payload_json = unsentDelete.payloadJson,
                        not_before_ms = Instant.EPOCH.toEpochMilli(),
                        client_op_id = unsentDelete.clientOpId,
                    )
                }
            } else {
                enqueueDelete(operation, Instant.EPOCH, remoteKnown)
            }
        }
        invalidateCache(entity)
        if (entity == RegistryEntityNames.TASK) invalidateCache("turn")
    }

    override suspend fun appendTurnAndEnqueue(
        taskId: String,
        turn: Map<String, JsonValue>,
        operation: SyncOperation.AppendTurn,
    ) {
        require(operation.taskId == taskId && operation.turn == turn) { "Append turn payload does not match operation" }
        val encoded = SyncWireCodec.encodeOperation(operation).canonicalJson()
        database.transaction {
            insertOperation(operation, encoded, Instant.EPOCH)
            queries.insertLocalTurn(taskId, operation.clientOpId, encodeObject(turn))
        }
        invalidateCache("turn")
    }

    override suspend fun claimPendingOperations(limit: Int, now: Instant): List<QueuedOperation> {
        require(limit > 0) { "Operation limit must be positive" }
        return database.transactionWithResult {
            val rows = queries.selectDueOutbox(now.toEpochMilli(), limit.toLong()).executeAsList()
            rows.forEach { queries.markOutboxSent(it.clientOpId) }
            rows.map { row ->
                QueuedOperation(
                    sequence = row.seq,
                    operation = SyncWireCodec.decodeOperation(row.operationJson),
                    notBefore = Instant.ofEpochMilli(row.notBeforeMs),
                )
            }
        }
    }

    override suspend fun applyPushResults(results: List<SyncOperationResult>, at: Instant) {
        val remotelyDeleted = mutableListOf<Pair<String, String>>()
        database.transaction {
            val outbox = queries.selectAllOutbox().executeAsList().associateBy { it.clientOpId }.toMutableMap()
            for (result in results) {
                val row = outbox.remove(result.clientOpId) ?: continue
                val operation = SyncWireCodec.decodeOperation(row.operationJson)
                when (result.status) {
                    SyncResultStatus.APPLIED, SyncResultStatus.NOOP -> {
                        applySuccessfulOperation(operation, result.revision, result.sequence)
                        queries.deleteOutbox(result.clientOpId)
                    }
                    SyncResultStatus.DROPPED -> {
                        queries.upsertRejected(
                            client_op_id = result.clientOpId,
                            op_json = row.operationJson,
                            reason = result.reason ?: "The row was deleted on the server",
                            rejected_at_ms = at.toEpochMilli(),
                            retryable = 0L,
                        )
                        markDropped(operation, result.revision, at)
                        val (entity, id) = operation.entityId()
                        if (entity != RegistryEntityNames.TASK && entity != "turn") {
                            remotelyDeleted += entity to id
                        }
                        queries.deleteOutbox(result.clientOpId)
                    }
                    SyncResultStatus.REJECTED -> {
                        // A shared project's rule: the next pull brings the real row, so a retry
                        // cannot help. It is still listed: a refused write never vanishes (#617).
                        queries.upsertRejected(
                            client_op_id = result.clientOpId,
                            op_json = row.operationJson,
                            reason = result.reason?.takeIf(String::isNotBlank) ?: "The server rejected this change",
                            rejected_at_ms = at.toEpochMilli(),
                            retryable = if (result.reason in ShareRejections.reasons) 0L else 1L,
                        )
                        restoreRejectedOperation(
                            operation = operation,
                            pendingOperations = outbox.values.sortedBy { it.seq }
                                .map { SyncWireCodec.decodeOperation(it.operationJson) },
                        )
                        queries.deleteOutbox(result.clientOpId)
                    }
                }
            }
        }
        if (results.isNotEmpty()) invalidateCache()
        val listener = onRemoteDelete
        remotelyDeleted.forEach { (entity, id) -> listener(entity, id) }
    }

    override suspend fun notSyncedOperations(): List<RejectedSyncOperation> =
        queries.selectRejected().executeAsList().map { row ->
            RejectedSyncOperation(
                operation = SyncWireCodec.decodeOperation(row.operationJson),
                reason = row.reason,
                rejectedAt = Instant.ofEpochMilli(row.rejectedAtMs),
                retryable = row.retryable == 1L,
            )
        }

    override suspend fun retryNotSynced(clientOpId: String, replacementClientOpId: String) {
        require(Regex(app.septena.core.generated.RegistryEntityPatterns.clientOpId).matches(replacementClientOpId)) {
            "Invalid replacement client operation id"
        }
        require(clientOpId != replacementClientOpId) { "A retry must use a fresh client operation id" }
        database.transaction {
            val row = queries.selectRejectedByID(clientOpId).executeAsOneOrNull() ?: return@transaction
            if (row.retryable != 1L) return@transaction
            val operation = SyncWireCodec.decodeOperation(row.operationJson).withClientOpId(replacementClientOpId)
            insertOperation(operation, SyncWireCodec.encodeOperation(operation).canonicalJson(), Instant.EPOCH)
            if (operation is SyncOperation.AppendTurn) {
                queries.updateLocalTurnClientOpId(replacementClientOpId, clientOpId)
            }
            queries.deleteRejected(clientOpId)
        }
        invalidateCache("turn")
    }

    override suspend fun applyPullPage(page: app.septena.core.SyncPullPage, at: Instant) {
        require(!page.resetRequired) { "A reset-required page must be handled by the sync engine" }
        require(page.nextSince >= syncCursor()) { "Sync cursor moved backwards" }
        val remotelyDeleted = mutableListOf<Pair<String, String>>()
        database.transaction {
            val outbox = queries.selectAllOutbox().executeAsList()
            val pendingFields = mutableMapOf<Pair<String, String>, MutableSet<String>>()
            val pendingDeletes = mutableSetOf<Pair<String, String>>()
            // Restores queued here (ADR 0084) are newer than any delete a page carries.
            val pendingRestores = mutableSetOf<Pair<String, String>>()
            for (outboxRow in outbox) {
                when (val operation = SyncWireCodec.decodeOperation(outboxRow.operationJson)) {
                    is SyncOperation.Upsert -> {
                        pendingFields.getOrPut(operation.entity to operation.id) { mutableSetOf() }
                            .addAll(operation.fields.keys)
                        if (operation.restore) pendingRestores += operation.entity to operation.id
                    }
                    is SyncOperation.Delete -> pendingDeletes += operation.entity to operation.id
                    is SyncOperation.AppendTurn -> Unit
                }
            }

            // Each row's local write is the shared core's plan (planPullRow,
            // sync-engine.json): merge around queued local edits, keep a task
            // row on a remote delete, never let a server row undo a local
            // delete. This loop only carries the plan out.
            for (change in page.changes) {
                val rowJson = encodeObject(change.row)
                val id = change.row["id"].stringValue()
                val key = id?.let { change.entity to it }
                val currentRow = id?.let { queries.selectRecord(change.entity, it).executeAsOneOrNull() }
                // A malformed row is a store error (IllegalStateException), as
                // before the core: the whole page rolls back.
                val plan = try {
                    planPullRow(
                        entity = change.entity,
                        rowJson = rowJson,
                        currentFieldsJson = currentRow?.fieldsJson,
                        pendingFields = key?.let { pendingFields[it]?.toList() }.orEmpty(),
                        pendingDelete = key != null && key in pendingDeletes,
                    )
                } catch (e: CoreException.InvalidInput) {
                    error(e.reason)
                }
                when (plan) {
                    is PullRowPlan.Turn -> queries.upsertTurn(plan.taskId, plan.seq, canonical(plan.rowJson))
                    PullRowPlan.Skip -> Unit
                    is PullRowPlan.Tombstone -> if (key !in pendingRestores) {
                        val rowId = requireNotNull(id)
                        rejectPendingForRemoteDelete(change.entity, rowId, at)
                        if (plan.keepLocalRow && currentRow != null) {
                            queries.upsertRecord(
                                entity = currentRow.entity,
                                id = currentRow.id,
                                fields_json = currentRow.fieldsJson,
                                revision = plan.revision ?: currentRow.revision,
                                updated_at = plan.updatedAt ?: currentRow.updatedAt,
                                deleted_at = plan.deletedAt,
                                remote_known = 1L,
                            )
                        } else {
                            queries.deleteRecord(change.entity, rowId)
                            if (!plan.keepLocalRow) remotelyDeleted += change.entity to rowId
                        }
                        queries.upsertShadow(change.entity, rowId, canonical(plan.shadowJson), plan.revision, 1L, 1L)
                    }
                    is PullRowPlan.ShadowOnly ->
                        queries.upsertShadow(change.entity, requireNotNull(id), canonical(plan.shadowJson), plan.revision, 0L, 1L)
                    is PullRowPlan.Merge -> {
                        val rowId = requireNotNull(id)
                        queries.upsertRecord(
                            entity = change.entity,
                            id = rowId,
                            fields_json = canonical(plan.fieldsJson),
                            revision = plan.revision ?: currentRow?.revision,
                            updated_at = plan.updatedAt ?: currentRow?.updatedAt,
                            deleted_at = null,
                            remote_known = 1L,
                        )
                        queries.upsertShadow(change.entity, rowId, canonical(plan.shadowJson), plan.revision, 0L, 1L)
                    }
                }
            }
            page.statDays?.let(::replaceStatDaysFromPull)
            queries.setSyncCursor(page.nextSince.toString())
        }
        if (page.changes.isNotEmpty()) invalidateCache()
        val listener = onRemoteDelete
        remotelyDeleted.forEach { (entity, rowId) -> listener(entity, rowId) }
    }

    override suspend fun syncCursor(): Long =
        queries.selectSyncCursor().executeAsOneOrNull()?.toLongOrNull() ?: 0L

    override suspend fun hasPulled(entity: String): Boolean =
        queries.selectMetadata(pulledKey(entity)).executeAsOneOrNull() != null

    override suspend fun markPulled(entity: String) {
        queries.setMetadata(pulledKey(entity), "1")
    }

    override suspend fun rewindCursor() {
        queries.setSyncCursor("0")
    }

    private fun pulledKey(entity: String): String = "pulled.$entity"

    override suspend fun resetForFullPull() {
        database.transaction {
            queries.resetRemoteRecords()
            queries.clearRemoteRecordMetadata()
            queries.deleteAllShadows()
            queries.deleteAllTurns()
            queries.setSyncCursor("0")
        }
        invalidateCache()
    }

    /**
     * The outbox entries the server has not confirmed yet, sent or not: what an account switch would lose
     * (#575). Not part of [TaskStore]: only the app's account flow calls it.
     */
    fun outboxCount(): Int = queries.countOutbox().executeAsOne().toInt()

    /**
     * Removes every local row, turn, outbox entry, shadow and the sync cursor: the account is gone
     * (account deletion). Not part of [TaskStore]: only the app's account flow calls it.
     */
    fun wipeAllLocalData() {
        database.transaction {
            queries.deleteAllRecords()
            queries.deleteAllShadows()
            queries.deleteAllTurns()
            queries.deleteAllLocalTurnRows()
            queries.deleteAllOutboxRows()
            queries.deleteAllRejectedRows()
            queries.deleteAllMetadata()
            queries.deleteAllStatDays()
        }
        invalidateCache()
    }

    private fun enqueueUpsert(operation: SyncOperation.Upsert, notBefore: Instant) {
        val last = queries.selectLastRowOperation(operation.entity, operation.id).executeAsOneOrNull()
        if (last != null && last.kind == "upsert" && last.sent == 0L) {
            val lastFields = parseObject(last.payloadJson)
            val mergedFields = mergeUpsertFields(lastFields, operation.fields)
            // The queued write holds the notes the server knows; its base is the older one.
            val base = if (RegistryEntityFields.Task.NOTES in lastFields) {
                (SyncWireCodec.decodeOperation(last.operationJson) as? SyncOperation.Upsert)?.base
            } else {
                operation.base
            }
            val lastRestore = (SyncWireCodec.decodeOperation(last.operationJson) as? SyncOperation.Upsert)?.restore == true
            val merged = operation.copy(
                clientOpId = last.clientOpId, fields = mergedFields, base = base,
                restore = operation.restore || lastRestore,
            )
            queries.updateUnsentOutbox(
                op_json = SyncWireCodec.encodeOperation(merged).canonicalJson(),
                payload_json = encodeObject(mergedFields),
                not_before_ms = notBefore.toEpochMilli(),
                client_op_id = last.clientOpId,
            )
            return
        }
        if (last != null && last.kind == "delete" && last.sent == 0L) queries.deleteOutbox(last.clientOpId)
        insertOperation(operation, SyncWireCodec.encodeOperation(operation).canonicalJson(), notBefore)
    }

    /**
     * The fields of two queued upserts of one row, the newer winning. A setting patch (#827)
     * merges key by key, so two quick Sort By changes both reach the backend. When either write
     * has no patch, the merged write replaces the value whole.
     */
    private fun mergeUpsertFields(
        last: Map<String, JsonValue>,
        incoming: Map<String, JsonValue>,
    ): Map<String, JsonValue> {
        val merged = (last + incoming).toMutableMap()
        val lastPatch = last[SyncedSettingsMutator.PATCH_FIELD] as? JsonValue.ObjectValue
        val newPatch = incoming[SyncedSettingsMutator.PATCH_FIELD] as? JsonValue.ObjectValue
        if (lastPatch != null && newPatch != null) {
            merged[SyncedSettingsMutator.PATCH_FIELD] = JsonValue.ObjectValue(lastPatch.fields + newPatch.fields)
        } else {
            merged.remove(SyncedSettingsMutator.PATCH_FIELD)
        }
        return merged
    }

    private fun enqueueDelete(operation: SyncOperation.Delete, notBefore: Instant, remoteKnown: Boolean) {
        val rowOps = queries.selectOutboxForRow(operation.entity, operation.id).executeAsList()
        if (rowOps.any { it.kind == "delete" }) return
        val sentWriteMayExist = rowOps.any { it.sent != 0L }
        if (!remoteKnown && !sentWriteMayExist) {
            queries.deleteUnsentRowOutbox(operation.entity, operation.id)
            queries.deleteRecord(operation.entity, operation.id)
            if (operation.entity == RegistryEntityNames.TASK) {
                queries.deleteUnsentRowOutbox("turn", operation.id)
                queries.deleteLocalTurns(operation.id)
            }
            return
        }
        queries.deleteUnsentRowOutbox(operation.entity, operation.id)
        insertOperation(operation, SyncWireCodec.encodeOperation(operation).canonicalJson(), notBefore)
    }

    private fun insertOperation(operation: SyncOperation, encoded: String, notBefore: Instant) {
        val row = when (operation) {
            is SyncOperation.Upsert -> OutboxRow(operation.entity, operation.id, "upsert", encodeObject(operation.fields))
            is SyncOperation.Delete -> OutboxRow(operation.entity, operation.id, "delete", "{}")
            is SyncOperation.AppendTurn -> OutboxRow("turn", operation.taskId, "appendTurn", encodeObject(operation.turn))
        }
        queries.insertOutbox(
            client_op_id = operation.clientOpId,
            op_json = encoded,
            entity = row.entity,
            row_id = row.id,
            kind = row.kind,
            payload_json = row.payload,
            not_before_ms = notBefore.toEpochMilli(),
            sent = 0L,
        )
    }

    private fun restoreRejectedOperation(
        operation: SyncOperation,
        pendingOperations: List<SyncOperation>,
    ) {
        when (operation) {
            is SyncOperation.Upsert -> {
                val row = queries.selectRecord(operation.entity, operation.id).executeAsOneOrNull() ?: return
                val shadow = queries.selectShadow(operation.entity, operation.id).executeAsOneOrNull() ?: return
                if (shadow.remoteKnown != 1L) return

                val shadowFields = parseObject(shadow.fieldsJson)
                val restoredFields = parseObject(row.fieldsJson).toMutableMap()
                val remainingUpserts = pendingOperations.filterIsInstance<SyncOperation.Upsert>()
                    .filter { it.entity == operation.entity && it.id == operation.id }
                for (field in operation.fields.keys - SyncedSettingsMutator.PATCH_FIELD) {
                    val pendingValue = remainingUpserts.asReversed()
                        .firstOrNull { field in it.fields }
                        ?.fields
                        ?.get(field)
                    when {
                        pendingValue != null -> restoredFields[field] = pendingValue
                        field in shadowFields -> restoredFields[field] = shadowFields.getValue(field)
                        else -> restoredFields.remove(field)
                    }
                }
                queries.upsertRecord(
                    entity = row.entity,
                    id = row.id,
                    fields_json = encodeObject(restoredFields),
                    revision = row.revision,
                    updated_at = row.updatedAt,
                    deleted_at = row.deletedAt,
                    remote_known = row.remoteKnown,
                )
            }
            is SyncOperation.Delete, is SyncOperation.AppendTurn -> Unit
        }
    }

    private fun applySuccessfulOperation(operation: SyncOperation, revision: Long?, sequence: Long?) {
        when (operation) {
            is SyncOperation.Upsert -> {
                val existing = queries.selectShadow(operation.entity, operation.id).executeAsOneOrNull()
                // A setting patch is an op field, not a row field (#827): the pull brings the merged value.
                val fields = existing?.fieldsJson?.let(::parseObject).orEmpty() +
                    (operation.fields - SyncedSettingsMutator.PATCH_FIELD)
                queries.upsertShadow(
                    entity = operation.entity,
                    id = operation.id,
                    fields_json = encodeObject(fields),
                    revision = revision ?: existing?.revision,
                    gone = 0L,
                    remote_known = 1L,
                )
                val row = queries.selectRecord(operation.entity, operation.id).executeAsOneOrNull()
                if (row != null) queries.upsertRecord(
                    entity = row.entity,
                    id = row.id,
                    fields_json = row.fieldsJson,
                    revision = revision ?: row.revision,
                    updated_at = row.updatedAt,
                    deleted_at = row.deletedAt,
                    remote_known = 1L,
                )
            }
            is SyncOperation.Delete -> markShadowGone(operation, revision)
            is SyncOperation.AppendTurn -> {
                val serverSequence = sequence ?: error("Applied appendTurn result is missing its server sequence")
                val row = operation.turn + mapOf(
                    "taskId" to JsonValue.StringValue(operation.taskId),
                    "seq" to JsonValue.IntegerValue(serverSequence),
                )
                queries.upsertTurn(operation.taskId, serverSequence, encodeObject(row))
                queries.deleteLocalTurnByOp(operation.clientOpId)
            }
        }
    }

    private fun markShadowGone(operation: SyncOperation, revision: Long?) {
        val (entity, id) = operation.entityId()
        val existing = queries.selectShadow(entity, id).executeAsOneOrNull()
        queries.upsertShadow(
            entity = entity,
            id = id,
            fields_json = existing?.fieldsJson ?: "{}",
            revision = revision ?: existing?.revision,
            gone = 1L,
            remote_known = 1L,
        )
    }

    private fun markDropped(operation: SyncOperation, revision: Long?, at: Instant) {
        val (entity, id) = operation.entityId()
        if (operation is SyncOperation.AppendTurn) {
            rejectPendingForRemoteDelete(RegistryEntityNames.TASK, id, at)
            queries.deleteLocalTurns(id)
        } else {
            rejectPendingForRemoteDelete(entity, id, at)
        }
        if (entity == RegistryEntityNames.TASK) {
            val row = queries.selectRecord(entity, id).executeAsOneOrNull()
            if (row != null) queries.upsertRecord(
                entity = row.entity,
                id = row.id,
                fields_json = row.fieldsJson,
                revision = revision ?: row.revision,
                updated_at = row.updatedAt,
                deleted_at = row.deletedAt ?: WireTimestamp.format(at),
                remote_known = 1L,
            )
        } else if (entity != "turn") {
            queries.deleteRecord(entity, id)
        }
        markShadowGone(operation, revision)
        if (entity == "turn") {
            val taskShadow = queries.selectShadow(RegistryEntityNames.TASK, id).executeAsOneOrNull()
            queries.upsertShadow(
                entity = RegistryEntityNames.TASK,
                id = id,
                fields_json = taskShadow?.fieldsJson ?: "{}",
                revision = taskShadow?.revision,
                gone = 1L,
                remote_known = 1L,
            )
            val task = queries.selectRecord(RegistryEntityNames.TASK, id).executeAsOneOrNull()
            if (task != null) queries.upsertRecord(
                entity = task.entity,
                id = task.id,
                fields_json = task.fieldsJson,
                revision = task.revision,
                updated_at = task.updatedAt,
                deleted_at = task.deletedAt ?: WireTimestamp.format(at),
                remote_known = 1L,
            )
        }
    }

    private fun SyncOperation.entityId(): Pair<String, String> = when (this) {
        is SyncOperation.Upsert -> entity to id
        is SyncOperation.Delete -> entity to id
        is SyncOperation.AppendTurn -> "turn" to taskId
    }

    private fun SyncOperation.withClientOpId(clientOpId: String): SyncOperation = when (this) {
        is SyncOperation.Upsert -> copy(clientOpId = clientOpId)
        is SyncOperation.Delete -> copy(clientOpId = clientOpId)
        is SyncOperation.AppendTurn -> copy(clientOpId = clientOpId)
    }

    private fun rejectPendingForRemoteDelete(entity: String, id: String, at: Instant) {
        val related = when (entity) {
            RegistryEntityNames.TASK -> listOf(entity to id, RegistryEntityNames.CONVO to id, "turn" to id)
            else -> listOf(entity to id)
        }
        val matching = related.flatMap { (relEntity, relId) ->
            queries.selectOutboxForRow(relEntity, relId).executeAsList()
        }
        matching.forEach { row ->
            val operation = SyncWireCodec.decodeOperation(row.operationJson)
            if (operation !is SyncOperation.Delete) {
                queries.upsertRejected(
                    client_op_id = operation.clientOpId,
                    op_json = row.operationJson,
                    reason = "The row was deleted on the server",
                    rejected_at_ms = at.toEpochMilli(),
                    retryable = 0L,
                )
            }
            queries.deleteOutbox(row.clientOpId)
        }
        if (entity == RegistryEntityNames.TASK) {
            queries.deleteLocalTurns(id)
            queries.deleteTurns(id)
        }
    }

    private fun encodeObject(fields: Map<String, JsonValue>): String = JsonValue.ObjectValue(fields).canonicalJson()

    /** The core's JSON in this store's canonical key order, so stored rows compare by text. */
    private fun canonical(json: String): String = encodeObject(parseObject(json))

    private fun parseObject(json: String): Map<String, JsonValue> =
        (JsonValue.parse(json) as? JsonValue.ObjectValue)?.fields ?: error("Expected a JSON object")

    private fun JsonValue?.asLong(): Long? = when (this) {
        is JsonValue.IntegerValue -> value
        is JsonValue.DecimalValue -> if (value % 1.0 == 0.0) value.toLong() else null
        else -> null
    }

    companion object {
        /** `sync_metadata`: the local rows waiting for `POST /v1/stats/seed` (JSON array). */
        private const val STAT_SEED_ROWS = "stats.seedRows"
        /** `sync_metadata`: this sign-in already took the local rows for its seed. */
        private const val STAT_SEED_TAKEN = "stats.seedTaken"
        private val ROW_METADATA_KEYS = setOf("id", "rev", "updatedAt", "deletedAt")
    }

    private data class OutboxRow(val entity: String, val id: String, val kind: String, val payload: String)
}
