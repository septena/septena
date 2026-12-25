package app.septena.android.ui

import android.content.ContentResolver
import android.content.ContextWrapper
import app.septena.android.TaskAttachmentStore
import app.septena.core.DayClock
import app.septena.core.DoSessionMutator
import app.septena.core.JsonValue
import app.septena.core.QueuedOperation
import app.septena.core.RegistryEntityMutator
import app.septena.core.RejectedSyncOperation
import app.septena.core.SyncOperation
import app.septena.core.SyncOperationResult
import app.septena.core.SyncPullPage
import app.septena.core.SyncRecord
import app.septena.core.SyncTurn
import app.septena.core.TaskMutator
import app.septena.core.TaskStore
import app.septena.core.UuidTaskIdGenerator
import app.septena.core.generated.RegistryEntityNames
import app.septena.transport.SeptenaTaskBackendClient
import app.septena.transport.SyncCredentials
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.time.Instant
import java.time.LocalDate

/** Restores `web/test/fixtures/export-bundle.zip`, the fixture web, Apple and desktop read. */
class RestoreBackupTest {
    private val directory = Files.createTempDirectory("restore-backup-test").toFile()
    private val staging = File(directory, "staging")
    private val fixture = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "web/test/fixtures/export-bundle.zip") }
        .first(File::isFile)

    private val clock = object : DayClock {
        override fun now(): Instant = Instant.parse("2026-12-21T12:00:00Z")
        override fun today(): LocalDate = LocalDate.of(2026, 12, 21)
    }

    private class MemoryStore : TaskStore {
        val rows = linkedMapOf<Pair<String, String>, SyncRecord>()
        var writes = 0
        override suspend fun record(entity: String, id: String): SyncRecord? = rows[entity to id]
        override suspend fun records(entity: String): List<SyncRecord> = rows.values.filter { it.entity == entity }
        override suspend fun turns(taskId: String): List<SyncTurn> = emptyList()
        override suspend fun writeLocalAndEnqueue(record: SyncRecord, operation: SyncOperation, notBefore: Instant) {
            rows[record.entity to record.id] = record
            writes += 1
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

    private val offline = object : SyncCredentials {
        override suspend fun accessToken(): String? = null
        override suspend fun refreshAfterUnauthorized(): String? = null
    }

    @After
    fun cleanUp() {
        directory.deleteRecursively()
    }

    @Test
    fun aSecondRestoreAddsNothing() = runBlocking {
        val store = MemoryStore()
        val ids = UuidTaskIdGenerator()
        val entities = RegistryEntityMutator(store, clock, ids)
        val doSessions = DoSessionMutator(store, clock, ids)
        val context = object : ContextWrapper(null) {
            override fun getFilesDir() = File(directory, "files")
            override fun getCacheDir() = File(directory, "cache")
            override fun getContentResolver(): ContentResolver? = null
        }
        val attachments = TaskAttachmentStore(context, store, entities, clock, SeptenaTaskBackendClient(offline, "test"))
        suspend fun restore(): Int {
            val envelope = fixture.inputStream().use { readBackup(it, staging) }
            return TaskDataTransferCodec.applyEnvelope(
                envelope, store, entities, TaskMutator(store, clock, ids, doSessions), doSessions, attachments, replaceStatDays = {},
            ).also { envelope.discard() }
        }

        assertEquals("area, task, step and attachment", 4, restore())
        assertEquals("the step keeps the backup id", "t1", store.rows[RegistryEntityNames.CHECKLIST_ITEM to "c1"]?.fields?.get("taskId")?.let { (it as JsonValue.StringValue).value })
        val file = File(directory, "files/attachments/a1/note.txt")
        assertEquals("septena\n".repeat(50), file.readText())
        val rows = store.rows.toMap()
        val writes = store.writes
        val written = file.lastModified()

        assertEquals(0, restore())
        assertEquals(rows, store.rows)
        assertEquals("nothing queued for sync", writes, store.writes)
        assertEquals(written, file.lastModified())
        assertEquals(1, file.parentFile!!.listFiles()!!.size)
        assertEquals("no staged .zip is left", 0, staging.listFiles()!!.size)
    }

    @Test
    fun aStepAndATagComeBackWithTheirIdsOnce() = runBlocking {
        val store = MemoryStore()
        val ids = UuidTaskIdGenerator()
        val entities = RegistryEntityMutator(store, clock, ids)
        val doSessions = DoSessionMutator(store, clock, ids)
        val context = object : ContextWrapper(null) {
            override fun getFilesDir() = File(directory, "files")
            override fun getCacheDir() = File(directory, "cache")
            override fun getContentResolver(): ContentResolver? = null
        }
        val attachments = TaskAttachmentStore(context, store, entities, clock, SeptenaTaskBackendClient(offline, "test"))
        val backup = """{"septena_export_version":1,"section":"tasks","tables":{
            "tag":[{"id":"tg1","name":"Errand","color":"yuzu","position":2.0}],
            "task":[{"id":"t1","title":"Task","tags":["tg1"]}],
            "checklist_item":[{"id":"c1","taskID":"t1","title":"Step","checked":true,"position":2}]}}"""
        suspend fun restore(): Int {
            val envelope = readBackup(backup.byteInputStream(), staging)
            return TaskDataTransferCodec.applyEnvelope(
                envelope, store, entities, TaskMutator(store, clock, ids, doSessions), doSessions, attachments, replaceStatDays = {},
            )
        }

        assertEquals("tag, task and step", 3, restore())
        val tag = store.rows[RegistryEntityNames.TAG to "tg1"]!!
        assertEquals(JsonValue.StringValue("Errand"), tag.fields["name"])
        assertEquals("the order of the tags stays", JsonValue.IntegerValue(2), tag.fields["position"])
        val step = store.rows[RegistryEntityNames.CHECKLIST_ITEM to "c1"]!!
        assertEquals(JsonValue.StringValue("t1"), step.fields["taskId"])
        assertEquals(JsonValue.BooleanValue(true), step.fields["checked"])
        assertEquals(JsonValue.ArrayValue(listOf(JsonValue.StringValue("tg1"))), store.rows[RegistryEntityNames.TASK to "t1"]!!.fields["tags"])
        val rows = store.rows.toMap()
        val writes = store.writes

        assertEquals(0, restore())
        assertEquals(rows, store.rows)
        assertEquals("nothing queued for sync", writes, store.writes)
        assertEquals(1, store.rows.keys.count { it.first == RegistryEntityNames.TAG })
        assertEquals(1, store.rows.keys.count { it.first == RegistryEntityNames.CHECKLIST_ITEM })
    }

    @Test
    fun aLinkOnATaskComesBackWithItsIdOnce() = runBlocking {
        val store = MemoryStore()
        val ids = UuidTaskIdGenerator()
        val entities = RegistryEntityMutator(store, clock, ids)
        val doSessions = DoSessionMutator(store, clock, ids)
        val context = object : ContextWrapper(null) {
            override fun getFilesDir() = File(directory, "files")
            override fun getCacheDir() = File(directory, "cache")
            override fun getContentResolver(): ContentResolver? = null
        }
        val attachments = TaskAttachmentStore(context, store, entities, clock, SeptenaTaskBackendClient(offline, "test"))
        val backup = """{"septena_export_version":1,"section":"tasks","tables":{
            "task":[{"id":"t1","title":"Task"}],
            "task_ref":[
              {"id":"r1","taskID":"t1","key":"url:https://example.com/a","kind":"url","role":"from","position":1,"createdAt":"2026-12-20T10:00:00Z","snapshot":{"title":"A"}},
              {"id":"r2","taskID":"gone","key":"url:https://example.com/b"}]}}"""
        suspend fun restore(): Int {
            val envelope = readBackup(backup.byteInputStream(), staging)
            return TaskDataTransferCodec.applyEnvelope(
                envelope, store, entities, TaskMutator(store, clock, ids, doSessions), doSessions, attachments, replaceStatDays = {},
            )
        }

        assertEquals("task and link", 2, restore())
        val ref = store.rows[RegistryEntityNames.TASK_REF to "r1"]!!
        assertEquals(JsonValue.StringValue("t1"), ref.fields["taskId"])
        assertEquals(JsonValue.StringValue("from"), ref.fields["role"])
        assertEquals(JsonValue.StringValue("url:https://example.com/a"), ref.fields["key"])
        assertEquals(null, store.rows[RegistryEntityNames.TASK_REF to "r2"])
        val rows = store.rows.toMap()
        val writes = store.writes

        assertEquals(0, restore())
        assertEquals(rows, store.rows)
        assertEquals("nothing queued for sync", writes, store.writes)
        assertEquals(1, store.rows.keys.count { it.first == RegistryEntityNames.TASK_REF })
    }

    @Test
    fun eachPickHasItsOwnStagedFile() {
        val first = fixture.inputStream().use { readBackup(it, staging) }
        val second = fixture.inputStream().use { readBackup(it, staging) }
        assertNotEquals(first.stagedArchive, second.stagedArchive)
        second.discard()
        assertFalse(second.stagedArchive!!.exists())
        assertTrue(first.stagedArchive!!.exists())
        first.discard()

        assertTrue(runCatching { readBackup("PK, then no archive".byteInputStream(), staging) }.isFailure)
        assertEquals("a refused .zip is deleted", 0, staging.listFiles()!!.size)
    }
}
