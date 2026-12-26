package app.septena.desktop

import app.cash.sqldelight.driver.jdbc.sqlite.JdbcSqliteDriver
import app.septena.core.DayClock
import app.septena.core.EntityTextLimits
import app.septena.core.RefusedWriteNotice
import app.septena.core.SyncOperation
import app.septena.core.SyncOperationResult
import app.septena.core.SyncPushResponse
import app.septena.core.SyncResultStatus
import app.septena.core.SyncTransport
import app.septena.core.TaskSyncEngine
import app.septena.core.WriteRefusals
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryEntityMutator
import app.septena.core.SyncPullPage
import app.septena.core.SyncChange
import app.septena.core.TaskMutator
import app.septena.core.TaskPageBlockKinds
import app.septena.core.TaskPageDepths
import app.septena.core.UuidTaskIdGenerator
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.store.SqlDelightTaskStore
import app.septena.store.db.SeptenaDatabase
import app.septena.transport.SeptenaTaskBackendClient
import app.septena.transport.SyncCredentials
import app.septena.ui.TaskRowMetadataCatalog
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.RandomAccessFile
import java.net.InetSocketAddress
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Properties
import java.util.concurrent.ConcurrentHashMap

class DesktopAttachmentsTest {
    private val tempDir = Files.createTempDirectory("septena-desktop-attachments-test-")
    private val drivers = mutableListOf<JdbcSqliteDriver>()
    private val servers = mutableListOf<HttpServer>()

    private class StaticCredentials(private val token: String = "access-token") : SyncCredentials {
        override suspend fun accessToken(): String = token
        override suspend fun refreshAfterUnauthorized(): String? = null
    }

    private class FixedClock(
        private val instant: Instant = Instant.parse("2026-12-06T12:00:00Z"),
    ) : DayClock {
        override fun now(): Instant = instant
        override fun today(): LocalDate = LocalDate.ofInstant(instant, ZoneOffset.UTC)
    }

    private fun openInMemoryStore(): SqlDelightTaskStore {
        val driver = JdbcSqliteDriver(JdbcSqliteDriver.IN_MEMORY, Properties(), SeptenaDatabase.Schema)
        drivers += driver
        return SqlDelightTaskStore(SeptenaDatabase(driver))
    }

    @After
    fun cleanUp() {
        drivers.forEach { it.close() }
        drivers.clear()
        servers.forEach { it.stop(0) }
        servers.clear()
        tempDir.toFile().deleteRecursively()
    }

    @Test
    fun taskPageIncludesAttachmentsBlockInRegistryOrder() {
        val registryBlocks = RegistryCatalog.taskPageBlocks(TaskPageDepths.PAGE, RegistryPlatformIds.WINDOWS, "en")
        assertTrue(TaskPageBlockKinds.ATTACHMENTS in DESKTOP_TASK_PAGE_KINDS)
        val desktopBlocks = desktopTaskPageBlocks("en")
        assertEquals(
            registryBlocks.filter { it.kind in DESKTOP_TASK_PAGE_KINDS }.map { it.id },
            desktopBlocks.map { it.id },
        )
        assertTrue(desktopBlocks.any { it.kind == TaskPageBlockKinds.ATTACHMENTS })

        val editorSource = Path.of("src/main/kotlin/app/septena/desktop/DesktopTaskEditor.kt")
        val resolved = if (Files.exists(editorSource)) editorSource else Path.of("desktop").resolve(editorSource)
        assertTrue(Files.exists(resolved))
        val text = Files.readString(resolved)
        val kindBranches = Regex("""TaskPageBlockKinds\.([A-Z_]+) ->""").findAll(text)
            .map { it.groupValues[1].lowercase() }
            .toSet()
        assertEquals(DESKTOP_TASK_PAGE_KINDS, kindBranches)
    }

    @Test
    fun attachListDownloadRemoveAndSizeLimit() = runBlocking {
        val store = openInMemoryStore()
        val clock = FixedClock()
        val ids = UuidTaskIdGenerator()
        val tasks = TaskMutator(store, clock, ids, sourceClient = "Septena Desktop")
        val entities = RegistryEntityMutator(store, clock, ids)
        val uploadedBytes = ConcurrentHashMap<String, ByteArray>()
        var uploadStatusOverride: Int? = null

        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            createContext("/v1/attachments/") { exchange ->
                val attachmentId = exchange.requestURI.path.removePrefix("/v1/attachments/")
                when (exchange.requestMethod) {
                    "PUT" -> {
                        val bytes = exchange.requestBody.readBytes()
                        val override = uploadStatusOverride
                        if (override != null) {
                            val body = """{"error":"plan_limit","upsell":"file_elsewhere"}""".toByteArray()
                            exchange.sendResponseHeaders(override, body.size.toLong())
                            exchange.responseBody.use { it.write(body) }
                        } else {
                            uploadedBytes[attachmentId] = bytes
                            val body = "{}".toByteArray()
                            exchange.sendResponseHeaders(200, body.size.toLong())
                            exchange.responseBody.use { it.write(body) }
                        }
                    }
                    "GET" -> {
                        val bytes = uploadedBytes[attachmentId]
                        if (bytes == null) {
                            val body = """{"error":"not_found"}""".toByteArray()
                            exchange.sendResponseHeaders(404, body.size.toLong())
                            exchange.responseBody.use { it.write(body) }
                        } else {
                            exchange.sendResponseHeaders(200, bytes.size.toLong())
                            exchange.responseBody.use { it.write(bytes) }
                        }
                    }
                    else -> exchange.sendResponseHeaders(405, -1)
                }
            }
            start()
        }
        servers += server
        val baseUrl = "http://127.0.0.1:${server.address.port}"
        val backend = SeptenaTaskBackendClient(StaticCredentials(), "1.0.0", baseUrl)
        val attachmentStore = DesktopTaskAttachmentStore(
            root = tempDir.resolve("store-attachments"),
            store = store,
            mutator = entities,
            clock = clock,
            backend = backend,
        )

        val task = tasks.create("Review contract")
        val payload = "Hello desktop attachment".toByteArray(Charsets.UTF_8)
        val sourceFile = tempDir.resolve("contract.txt")
        Files.write(sourceFile, payload)

        // Attach locally
        val record = attachmentStore.attachFile(task.id, sourceFile, contentType = "text/plain")
        assertEquals("contract.txt", attachmentStore.filename(record))
        assertEquals(payload.size.toLong(), attachmentStore.byteCount(record))
        assertTrue(attachmentStore.hasLocalCopy(record))
        assertFalse(attachmentStore.isUploaded(record))

        val listed = attachmentStore.items(task.id)
        assertEquals(1, listed.size)
        assertTrue(listed.single().isLocalOnly)

        // TaskListItem surfaces attachmentCount
        val lists = desktopTaskLists(
            records = store.activeTasks(),
            places = desktopPlaces(emptyList(), emptyList(), store.activeTasks()),
            clock = clock,
            languageTag = "en",
            catalog = TaskRowMetadataCatalog.load(store),
        )
        assertEquals(1, lists.rows(app.septena.core.generated.RegistryDestinationIds.ANYTIME).single().attachmentCount)

        // Before server revision arrives, afterSync skips upload
        assertFalse(attachmentStore.afterSync())

        // Simulate sync assigning a revision on the attachment row
        store.applyPullPage(
            SyncPullPage(
                changes = listOf(
                    SyncChange(
                        RegistryEntityNames.ATTACHMENT,
                        record.fields + mapOf(
                            "id" to JsonValue.StringValue(record.id),
                            "rev" to JsonValue.IntegerValue(1L),
                        ),
                    ),
                ),
                nextSince = 1L,
                hasMore = false,
            ),
            clock.now(),
        )

        // afterSync uploads the bytes
        assertTrue(attachmentStore.afterSync())
        assertArrayEquals(payload, uploadedBytes[record.id])
        assertTrue(attachmentStore.isUploaded(record))

        // Delete local cached copy and download from server
        attachmentStore.deleteLocalCopy(record.id)
        assertFalse(attachmentStore.hasLocalCopy(record))
        val downloadedPath = tempDir.resolve("downloaded-contract.txt")
        attachmentStore.downloadTo(record, downloadedPath)
        assertArrayEquals(payload, Files.readAllBytes(downloadedPath))
        assertTrue(attachmentStore.hasLocalCopy(record))

        // Oversized file is rejected
        val oversized = tempDir.resolve("too-big.bin")
        RandomAccessFile(oversized.toFile(), "rw").use { raf ->
            raf.setLength(RegistryEntityLimits.MAX_ATTACHMENT_BYTES + 1L)
        }
        try {
            attachmentStore.attachFile(task.id, oversized)
            fail("Expected DesktopAttachmentTooLargeException")
        } catch (_: DesktopAttachmentTooLargeException) {
        }

        // Remove deletes row and local copy
        assertNotNull(attachmentStore.remove(record))
        assertTrue(attachmentStore.attachments(task.id).isEmpty())
        assertFalse(attachmentStore.hasLocalCopy(record))

        // HTTP 402 marks attachment as planRefused
        val secondFile = tempDir.resolve("plan-gated.txt")
        Files.writeString(secondFile, "gated")
        val second = attachmentStore.attachFile(task.id, secondFile)
        store.applyPullPage(
            SyncPullPage(
                changes = listOf(
                    SyncChange(
                        RegistryEntityNames.ATTACHMENT,
                        second.fields + mapOf(
                            "id" to JsonValue.StringValue(second.id),
                            "rev" to JsonValue.IntegerValue(2L),
                        ),
                    ),
                ),
                nextSince = 2L,
                hasMore = false,
            ),
            clock.now(),
        )
        uploadStatusOverride = 402
        assertFalse(attachmentStore.afterSync())
        assertTrue(attachmentStore.isPlanRefused(second.id))
        assertNull(store.record(RegistryEntityNames.ATTACHMENT, second.id)?.fields?.get(RegistryEntityFields.Attachment.UPLOADED_AT)?.stringValue())

        // Once the plan gains file sync, 402-refused files retry and upload (#1881).
        uploadStatusOverride = 200
        assertFalse(attachmentStore.afterSync(fileSyncInPlan = false))
        assertTrue(attachmentStore.afterSync(fileSyncInPlan = true))
        assertFalse(attachmentStore.isPlanRefused(second.id))

        // Transient 5xx errors are not permanently refused and retry on the next sync (#1881).
        val thirdFile = tempDir.resolve("transient.txt")
        Files.writeString(thirdFile, "retry me")
        val third = attachmentStore.attachFile(task.id, thirdFile)
        store.applyPullPage(
            SyncPullPage(
                changes = listOf(
                    SyncChange(
                        RegistryEntityNames.ATTACHMENT,
                        third.fields + mapOf(
                            "id" to JsonValue.StringValue(third.id),
                            "rev" to JsonValue.IntegerValue(3L),
                        ),
                    ),
                ),
                nextSince = 3L,
                hasMore = false,
            ),
            clock.now(),
        )
        uploadStatusOverride = 503
        assertFalse(attachmentStore.afterSync())
        assertFalse(attachmentStore.isPlanRefused(third.id))
        uploadStatusOverride = 200
        assertTrue(attachmentStore.afterSync())
    }

    /** A push answer: [reasonFor] names the refusal of an op, or null to apply it. */
    private class RefusingTransport(private val reasonFor: (SyncOperation) -> Pair<String, Long?>?) : SyncTransport {
        override suspend fun push(operations: List<SyncOperation>): SyncPushResponse = SyncPushResponse(
            appliedThrough = 1L,
            results = operations.map { op ->
                val refusal = reasonFor(op)
                if (refusal == null) {
                    SyncOperationResult(op.clientOpId, SyncResultStatus.APPLIED, revision = 1L, sequence = 1L)
                } else {
                    SyncOperationResult(op.clientOpId, SyncResultStatus.REJECTED, reason = refusal.first, limit = refusal.second)
                }
            },
        )

        override suspend fun pull(
            since: Long, limit: Int, includeSettings: Boolean, includeChecklists: Boolean,
            includeTags: Boolean, includeRefs: Boolean, includeDoSessions: Boolean,
        ): SyncPullPage = SyncPullPage(changes = emptyList(), nextSince = since, hasMore = false)
    }

    private fun SyncOperation.entityName(): String? = (this as? SyncOperation.Upsert)?.entity

    @Test
    fun attachmentRefusedForPlanStaysOnDeviceWithoutNotice() = runBlocking {
        val store = openInMemoryStore()
        val clock = FixedClock()
        val ids = UuidTaskIdGenerator()
        val tasks = TaskMutator(store, clock, ids, sourceClient = "Septena Desktop")
        val attachmentStore = DesktopTaskAttachmentStore(tempDir.resolve("plan-refused"), store, RegistryEntityMutator(store, clock, ids), clock)
        val task = tasks.create("Scan receipts")
        val source = tempDir.resolve("receipt.txt")
        Files.writeString(source, "receipt")
        val record = attachmentStore.attachFile(task.id, source)

        val transport = RefusingTransport { op ->
            if (op.entityName() == RegistryEntityNames.ATTACHMENT) WriteRefusals.ATTACHMENTS_NOT_IN_PLAN to null else null
        }
        val summary = TaskSyncEngine(store, transport, clock).sync()

        assertEquals(1, summary.rejectedOperations)
        assertNull(summary.refusal)
        assertNotNull(store.record(RegistryEntityNames.ATTACHMENT, record.id))
        assertTrue(attachmentStore.items(task.id).single().isLocalOnly)
    }

    @Test
    fun ceilingRefusalsRaiseTheirOwnPrompt() = runBlocking {
        val store = openInMemoryStore()
        val clock = FixedClock()
        val tasks = TaskMutator(store, clock, UuidTaskIdGenerator(), sourceClient = "Septena Desktop")
        tasks.create("One task too many")
        val summary = TaskSyncEngine(store, RefusingTransport { WriteRefusals.TASK_LIMIT_EXCEEDED to 10_000L }, clock).sync()
        val notice = summary.refusal
        assertEquals(RefusedWriteNotice(RegistryPromptIds.TASK_LIMIT, 10_000L), notice)
        assertTrue(WriteRefusals.prompt(notice!!, "en").message.contains("10,000"))
        assertFalse(WriteRefusals.prompt(notice, "en").message.contains("{limit}"))

        assertEquals(RegistryPromptIds.CEILING_REACHED, WriteRefusals.notice("project_limit_exceeded", 5_000L)?.promptId)
        assertEquals(RegistryPromptIds.CHANGE_NOT_SAVED, WriteRefusals.notice("shared_project", null)?.promptId)
        assertNull(WriteRefusals.notice(WriteRefusals.ATTACHMENTS_NOT_IN_PLAN, null))
    }

    @Test
    fun titlesAndNotesAreClampedAtTheWriteBoundary() = runBlocking {
        val store = openInMemoryStore()
        val clock = FixedClock()
        val ids = UuidTaskIdGenerator()
        val tasks = TaskMutator(store, clock, ids, sourceClient = "Septena Desktop")
        val entities = RegistryEntityMutator(store, clock, ids)
        val titleMax = RegistryEntityLimits.TITLE_MAX.toInt()
        val notesMax = RegistryEntityLimits.NOTES_MAX.toInt()
        val longTitle = "t".repeat(titleMax + 500)
        val longNotes = "n".repeat(notesMax + 10)

        val task = tasks.create(longTitle, notes = longNotes)
        assertEquals(titleMax, task.fields[RegistryEntityFields.Task.TITLE].stringValue()?.length)
        assertEquals(notesMax, task.fields[RegistryEntityFields.Task.NOTES].stringValue()?.length)
        val renamed = tasks.rename(task.id, longTitle)
        assertEquals(titleMax, renamed?.fields?.get(RegistryEntityFields.Task.TITLE).stringValue()?.length)

        val project = entities.create(
            RegistryEntityNames.PROJECT,
            mapOf(
                RegistryEntityFields.Project.TITLE to JsonValue.StringValue(longTitle),
                RegistryEntityFields.Project.NOTES to JsonValue.StringValue(longNotes),
                RegistryEntityFields.Project.STATUS to JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.ACTIVE),
            ),
        )
        assertEquals(titleMax, project.fields[RegistryEntityFields.Project.TITLE].stringValue()?.length)
        assertEquals(notesMax, project.fields[RegistryEntityFields.Project.NOTES].stringValue()?.length)

        // A surrogate pair at the cut is never split.
        val emoji = "a".repeat(titleMax - 1) + "\uD83D\uDE00"
        assertEquals(titleMax - 1, EntityTextLimits.clampTitle(emoji).length)
    }
}
