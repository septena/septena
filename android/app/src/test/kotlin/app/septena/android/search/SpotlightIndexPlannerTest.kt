package app.septena.android.search

import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.QueuedOperation
import app.septena.core.RejectedSyncOperation
import app.septena.core.SyncOperation
import app.septena.core.SyncOperationResult
import app.septena.core.SyncPullPage
import app.septena.core.SyncRecord
import app.septena.core.SyncTurn
import app.septena.core.TaskStore
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryRules
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

class SpotlightIndexPlannerTest {
    private val today = LocalDate.of(2027, 1, 1)
    private val now = Instant.parse("2027-01-01T12:00:00Z")

    private val clock = object : DayClock {
        override fun today(): LocalDate = today
        override fun now(): Instant = now
        override fun today(at: Instant): LocalDate = at.atZone(ZoneOffset.UTC).toLocalDate()
    }

    private fun storeWith(records: List<SyncRecord>): TaskStore = object : TaskStore {
        override suspend fun record(entity: String, id: String): SyncRecord? =
            records.firstOrNull { it.entity == entity && it.id == id }

        override suspend fun records(entity: String): List<SyncRecord> =
            records.filter { it.entity == entity }

        override suspend fun turns(taskId: String): List<SyncTurn> = emptyList()
        override suspend fun writeLocalAndEnqueue(record: SyncRecord, operation: SyncOperation, notBefore: Instant) = Unit
        override suspend fun appendTurnAndEnqueue(taskId: String, turn: Map<String, JsonValue>, operation: SyncOperation.AppendTurn) = Unit
        override suspend fun claimPendingOperations(limit: Int, now: Instant): List<QueuedOperation> = emptyList()
        override suspend fun applyPushResults(results: List<SyncOperationResult>, at: Instant) = Unit
        override suspend fun notSyncedOperations(): List<RejectedSyncOperation> = emptyList()
        override suspend fun retryNotSynced(clientOpId: String, replacementClientOpId: String) = Unit
        override suspend fun applyPullPage(page: SyncPullPage, at: Instant) = Unit
        override suspend fun syncCursor(): Long = 0L
        override suspend fun resetForFullPull() = Unit
    }

    private fun task(
        id: String,
        title: String,
        status: String = RegistryEntityEnums.TaskStatus.OPEN,
        deletedAt: String? = null,
        extra: Map<String, JsonValue> = emptyMap(),
    ): SyncRecord = SyncRecord(
        entity = RegistryEntityNames.TASK,
        id = id,
        fields = mapOf(
            RegistryEntityFields.Task.TITLE to JsonValue.StringValue(title),
            RegistryEntityFields.Task.STATUS to JsonValue.StringValue(status),
        ) + extra,
        deletedAt = deletedAt,
    )

    private fun project(
        id: String,
        title: String,
        areaId: String? = null,
        status: String = RegistryEntityEnums.ProjectStatus.ACTIVE,
        completedAt: String? = null,
        notes: String? = null,
        deletedAt: String? = null,
    ): SyncRecord = SyncRecord(
        entity = RegistryEntityNames.PROJECT,
        id = id,
        fields = buildMap {
            put(RegistryEntityFields.Project.TITLE, JsonValue.StringValue(title))
            put(RegistryEntityFields.Project.STATUS, JsonValue.StringValue(status))
            areaId?.let { put(RegistryEntityFields.Project.AREA, JsonValue.StringValue(it)) }
            completedAt?.let { put(RegistryEntityFields.Project.COMPLETED_AT, JsonValue.StringValue(it)) }
            notes?.let { put(RegistryEntityFields.Project.NOTES, JsonValue.StringValue(it)) }
        },
        deletedAt = deletedAt,
    )

    private fun area(
        id: String,
        title: String,
        context: String? = null,
        deletedAt: String? = null,
    ): SyncRecord = SyncRecord(
        entity = RegistryEntityNames.AREA,
        id = id,
        fields = buildMap {
            put(RegistryEntityFields.Area.TITLE, JsonValue.StringValue(title))
            context?.let { put(RegistryEntityFields.Area.CONTEXT, JsonValue.StringValue(it)) }
        },
        deletedAt = deletedAt,
    )

    private fun checklistItem(
        id: String,
        taskId: String,
        title: String,
        position: Double,
        deletedAt: String? = null,
    ): SyncRecord = SyncRecord(
        entity = RegistryEntityNames.CHECKLIST_ITEM,
        id = id,
        fields = mapOf(
            RegistryEntityFields.ChecklistItem.TASK_ID to JsonValue.StringValue(taskId),
            RegistryEntityFields.ChecklistItem.TITLE to JsonValue.StringValue(title),
            RegistryEntityFields.ChecklistItem.POSITION to JsonValue.DecimalValue(position),
        ),
        deletedAt = deletedAt,
    )

    private fun tag(id: String, name: String, deletedAt: String? = null): SyncRecord = SyncRecord(
        entity = RegistryEntityNames.TAG,
        id = id,
        fields = mapOf(RegistryEntityFields.Tag.NAME to JsonValue.StringValue(name)),
        deletedAt = deletedAt,
    )

    @Test
    fun indexesTaskFieldsProjectsAndAreasWhileKeepingBriefsAndConversationsOut() = runBlocking {
        val store = storeWith(
            listOf(
                area("a1", "Work", context = "SECRET AREA BRIEF"),
                project("p1", "Launch", areaId = "a1", notes = "SECRET PROJECT BRIEF"),
                tag("tag1", "urgent"),
                tag("tag2", "deleted-tag", deletedAt = "2026-12-30T00:00:00Z"),
                checklistItem("c2", "t1", "Second step", position = 2.0),
                checklistItem("c1", "t1", "First step", position = 1.0),
                checklistItem("c3", "t1", "Deleted step", position = 3.0, deletedAt = "2026-12-31T00:00:00Z"),
                task(
                    id = "t1",
                    title = "Ship Android search",
                    extra = mapOf(
                        RegistryEntityFields.Task.NOTES to JsonValue.StringValue("Index into AppSearch"),
                        RegistryEntityFields.Task.PROJECT to JsonValue.StringValue("p1"),
                        RegistryEntityFields.Task.TAGS to JsonValue.ArrayValue(
                            listOf(JsonValue.StringValue("tag1"), JsonValue.StringValue("tag2")),
                        ),
                    ),
                ),
                SyncRecord(
                    entity = RegistryEntityNames.CONVO,
                    id = "t1",
                    fields = mapOf(
                        RegistryEntityFields.Convo.HANDOFF to JsonValue.StringValue("PRIVATE CONVO HANDOFF"),
                    ),
                ),
            ),
        )

        val docs = SpotlightIndexPlanner.buildSnapshot(store, clock, enabled = true, signedIn = true)

        assertEquals(setOf("area:a1", "project:p1", "task:t1"), docs.keys)

        val taskDoc = docs["task:t1"] as SpotlightDocument.Task
        assertEquals("Ship Android search", taskDoc.name)
        assertEquals("Index into AppSearch", taskDoc.notes)
        assertEquals(listOf("First step", "Second step"), taskDoc.checklist)
        assertEquals(listOf("urgent"), taskDoc.tags)
        assertEquals("Launch", taskDoc.projectName)
        assertEquals("Work", taskDoc.areaName)
        assertEquals("septena://task/t1", taskDoc.url)
        assertEquals("Index into AppSearch\nFirst step\nSecond step", taskDoc.description)
        assertFalse(taskDoc.description.contains("PRIVATE CONVO"))

        val projectDoc = docs["project:p1"] as SpotlightDocument.Project
        assertEquals("Launch", projectDoc.name)
        assertEquals("Work", projectDoc.areaName)
        assertEquals("septena://project/p1", projectDoc.url)

        val areaDoc = docs["area:a1"] as SpotlightDocument.Area
        assertEquals("Work", areaDoc.name)
        assertEquals("septena://area/a1", areaDoc.url)
    }

    @Test
    fun enforcesSpotlightCompletedDaysCutoffForDoneAndCancelledItems() = runBlocking {
        // Cutoff for today = 2027-01-01 and 30 days is 2026-12-02 (inclusive).
        val boundaryDay = today.minusDays(RegistryRules.SPOTLIGHT_COMPLETED_DAYS)
        val expiredDay = boundaryDay.minusDays(1)

        val store = storeWith(
            listOf(
                task(
                    id = "t-recent-done",
                    title = "Finished at boundary",
                    status = RegistryEntityEnums.TaskStatus.DONE,
                    extra = mapOf(
                        RegistryEntityFields.Task.COMPLETED_AT to JsonValue.StringValue("${boundaryDay}T08:00:00Z"),
                    ),
                ),
                task(
                    id = "t-recent-cancelled",
                    title = "Cancelled recently",
                    status = RegistryEntityEnums.TaskStatus.CANCELLED,
                    extra = mapOf(
                        RegistryEntityFields.Task.COMPLETED_AT to JsonValue.StringValue("2026-12-20T15:00:00Z"),
                    ),
                ),
                task(
                    id = "t-old-done",
                    title = "Finished 31 days ago",
                    status = RegistryEntityEnums.TaskStatus.DONE,
                    extra = mapOf(
                        RegistryEntityFields.Task.COMPLETED_AT to JsonValue.StringValue("${expiredDay}T23:59:59Z"),
                    ),
                ),
                task(
                    id = "t-done-no-stamp",
                    title = "Missing completedAt",
                    status = RegistryEntityEnums.TaskStatus.DONE,
                ),
                project(
                    id = "p-recent-done",
                    title = "Recently completed project",
                    status = RegistryEntityEnums.ProjectStatus.DONE,
                    completedAt = "${boundaryDay}T12:00:00Z",
                ),
                project(
                    id = "p-old-done",
                    title = "Old completed project",
                    status = RegistryEntityEnums.ProjectStatus.DONE,
                    completedAt = "${expiredDay}T12:00:00Z",
                ),
            ),
        )

        val docs = SpotlightIndexPlanner.buildSnapshot(store, clock, enabled = true, signedIn = true)

        assertTrue("task:t-recent-done" in docs)
        assertTrue("task:t-recent-cancelled" in docs)
        assertFalse("task:t-old-done" in docs)
        assertFalse("task:t-done-no-stamp" in docs)
        assertTrue("project:p-recent-done" in docs)
        assertFalse("project:p-old-done" in docs)
    }

    @Test
    fun excludesDeletedItemsHeadingsBlankTitlesAndDeletedContainers() = runBlocking {
        val store = storeWith(
            listOf(
                area("a-dead", "Trashed Area", deletedAt = "2026-12-31T00:00:00Z"),
                project("p-in-dead-area", "Orphan Project", areaId = "a-dead"),
                project("p-dead", "Trashed Project", deletedAt = "2026-12-31T00:00:00Z"),
                task("t-deleted", "Trashed task", deletedAt = "2026-12-31T00:00:00Z"),
                task(
                    "t-heading",
                    "Section Header",
                    extra = mapOf(RegistryEntityFields.Task.KIND to JsonValue.StringValue(RegistryEntityEnums.TaskKind.HEADING)),
                ),
                task("t-blank", "   "),
                task(
                    "t-in-dead-project",
                    "Task in trashed project",
                    extra = mapOf(RegistryEntityFields.Task.PROJECT to JsonValue.StringValue("p-dead")),
                ),
                task(
                    "t-in-dead-area",
                    "Task in trashed area",
                    extra = mapOf(RegistryEntityFields.Task.AREA to JsonValue.StringValue("a-dead")),
                ),
                task(
                    "t-in-orphan-project",
                    "Task in orphan project",
                    extra = mapOf(RegistryEntityFields.Task.PROJECT to JsonValue.StringValue("p-in-dead-area")),
                ),
                task("t-live", "Visible task"),
            ),
        )

        val docs = SpotlightIndexPlanner.buildSnapshot(store, clock, enabled = true, signedIn = true)

        assertEquals(setOf("task:t-live"), docs.keys)
    }

    @Test
    fun returnsEmptySnapshotWhenDisabledOrSignedOut() = runBlocking {
        val store = storeWith(
            listOf(
                area("a1", "Home"),
                project("p1", "Errands"),
                task("t1", "Buy milk"),
            ),
        )

        val disabled = SpotlightIndexPlanner.buildSnapshot(store, clock, enabled = false, signedIn = true)
        val signedOut = SpotlightIndexPlanner.buildSnapshot(store, clock, enabled = true, signedIn = false)

        assertTrue(disabled.isEmpty())
        assertTrue(signedOut.isEmpty())
    }

    @Test
    fun diffDetectsAdditionsModificationsUnchangedAndRemovals() = runBlocking {
        val initialStore = storeWith(
            listOf(
                task("t1", "Unchanged"),
                task("t2", "Before edit"),
                task("t3", "Will be deleted"),
            ),
        )
        val initialDocs = SpotlightIndexPlanner.buildSnapshot(initialStore, clock, enabled = true, signedIn = true)
        val manifest = initialDocs.mapValues { it.value.fingerprint }

        val nextStore = storeWith(
            listOf(
                task("t1", "Unchanged"),
                task("t2", "After edit"),
                task("t4", "Brand new"),
            ),
        )
        val nextDocs = SpotlightIndexPlanner.buildSnapshot(nextStore, clock, enabled = true, signedIn = true)
        val diff = SpotlightIndexDiff.compute(manifest, nextDocs)

        assertEquals(setOf("task:t3"), diff.toRemove)
        assertEquals(setOf("task:t2", "task:t4"), diff.toUpsert.map(SpotlightDocument::docId).toSet())
        assertNotEquals(manifest["task:t2"], nextDocs["task:t2"]?.fingerprint)
        assertEquals(manifest["task:t1"], nextDocs["task:t1"]?.fingerprint)

        // Toggling off clears every previously indexed entry via diff.
        val clearDiff = SpotlightIndexDiff.compute(
            nextDocs.mapValues { it.value.fingerprint },
            emptyMap(),
        )
        assertEquals(setOf("task:t1", "task:t2", "task:t4"), clearDiff.toRemove)
        assertTrue(clearDiff.toUpsert.isEmpty())
    }

    @Test
    fun projectBriefEditDoesNotChangeProjectFingerprint() = runBlocking {
        val before = SpotlightIndexPlanner.buildSnapshot(
            storeWith(listOf(project("p1", "Roadmap", notes = "Brief v1"))),
            clock,
            enabled = true,
            signedIn = true,
        )
        val after = SpotlightIndexPlanner.buildSnapshot(
            storeWith(listOf(project("p1", "Roadmap", notes = "Brief v2"))),
            clock,
            enabled = true,
            signedIn = true,
        )

        val pBefore = before["project:p1"] as SpotlightDocument.Project
        val pAfter = after["project:p1"] as SpotlightDocument.Project
        assertNull(pBefore.areaName)
        assertEquals(pBefore.fingerprint, pAfter.fingerprint)
    }
}
