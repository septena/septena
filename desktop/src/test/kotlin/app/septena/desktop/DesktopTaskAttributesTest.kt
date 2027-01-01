package app.septena.desktop

import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.QueuedOperation
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryEntityMutator
import app.septena.core.RejectedSyncOperation
import app.septena.core.SyncOperation
import app.septena.core.SyncOperationResult
import app.septena.core.SyncPullPage
import app.septena.core.SyncRecord
import app.septena.core.SyncTurn
import app.septena.core.TaskIdGenerator
import app.septena.core.TaskMutator
import app.septena.core.TaskPageBlockKinds
import app.septena.core.TaskPageDepths
import app.septena.core.TaskRecord
import app.septena.core.TaskRefAddResult
import app.septena.core.TaskRefMutator
import app.septena.core.TaskRefRecord
import app.septena.core.TaskRefTarget
import app.septena.core.TaskStore
import app.septena.core.asTaskRecord
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.stringValue
import app.septena.desktop.workspace.assumeCoreNatives
import app.septena.transport.TaskChange
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneOffset

class DesktopTaskAttributesTest {
    private class FixedClock(
        private val currentNow: Instant = Instant.parse("2026-12-06T10:15:00Z"),
        private val currentToday: LocalDate = LocalDate.of(2026, 12, 6),
    ) : DayClock {
        override fun now(): Instant = currentNow
        override fun today(): LocalDate = currentToday
        override fun today(at: Instant): LocalDate = currentToday
    }

    private class SeqIds : TaskIdGenerator {
        private var counter = 0
        override fun nextTaskId(): String = "id_${++counter}"
        override fun nextClientOpId(): String = "op_client_${++counter}"
    }

    private class InMemoryStore : TaskStore {
        val rows = linkedMapOf<Pair<String, String>, SyncRecord>()

        override suspend fun record(entity: String, id: String): SyncRecord? = rows[entity to id]

        override suspend fun records(entity: String): List<SyncRecord> =
            rows.values.filter { it.entity == entity }

        override suspend fun turns(taskId: String): List<SyncTurn> = emptyList()

        override suspend fun writeLocalAndEnqueue(
            record: SyncRecord,
            operation: SyncOperation,
            notBefore: Instant,
        ) {
            rows[record.entity to record.id] = record
        }

        override suspend fun appendTurnAndEnqueue(
            taskId: String,
            turn: Map<String, JsonValue>,
            operation: SyncOperation.AppendTurn,
        ) = Unit

        override suspend fun claimPendingOperations(limit: Int, now: Instant): List<QueuedOperation> = emptyList()

        override suspend fun applyPushResults(results: List<SyncOperationResult>, at: Instant) = Unit

        override suspend fun notSyncedOperations(): List<RejectedSyncOperation> = emptyList()

        override suspend fun retryNotSynced(clientOpId: String, replacementClientOpId: String) = Unit

        override suspend fun applyPullPage(page: SyncPullPage, at: Instant) = Unit

        override suspend fun syncCursor(): Long = 0L

        override suspend fun resetForFullPull() = Unit
    }

    private fun seedTask(
        store: InMemoryStore,
        id: String = "task_1",
        title: String = "Plan launch",
        extraFields: Map<String, JsonValue> = emptyMap(),
    ): TaskRecord {
        val base = TaskRecord.createFields(
            title = title,
            created = "2026-12-01",
            createdAt = "2026-12-01T09:00:00Z",
        ) + extraFields
        val record = SyncRecord(RegistryEntityNames.TASK, id, base)
        store.rows[RegistryEntityNames.TASK to id] = record
        return record.asTaskRecord()
    }

    @Test
    fun checklistOrderingAndCrud() = runBlocking {
        val store = InMemoryStore()
        val clock = FixedClock()
        val ids = SeqIds()
        val mutator = RegistryEntityMutator(store, clock, ids)
        seedTask(store, "task_1")

        // Seed out-of-order positions and a deleted item to check filtering & ordering.
        store.rows[RegistryEntityNames.CHECKLIST_ITEM to "c_b"] = SyncRecord(
            RegistryEntityNames.CHECKLIST_ITEM,
            "c_b",
            mapOf(
                RegistryEntityFields.ChecklistItem.TASK_ID to JsonValue.StringValue("task_1"),
                RegistryEntityFields.ChecklistItem.TITLE to JsonValue.StringValue("Beta"),
                RegistryEntityFields.ChecklistItem.CHECKED to JsonValue.BooleanValue(false),
                RegistryEntityFields.ChecklistItem.POSITION to JsonValue.DecimalValue(2.0),
            ),
        )
        store.rows[RegistryEntityNames.CHECKLIST_ITEM to "c_a"] = SyncRecord(
            RegistryEntityNames.CHECKLIST_ITEM,
            "c_a",
            mapOf(
                RegistryEntityFields.ChecklistItem.TASK_ID to JsonValue.StringValue("task_1"),
                RegistryEntityFields.ChecklistItem.TITLE to JsonValue.StringValue("Alpha"),
                RegistryEntityFields.ChecklistItem.CHECKED to JsonValue.BooleanValue(true),
                RegistryEntityFields.ChecklistItem.POSITION to JsonValue.DecimalValue(1.0),
            ),
        )
        store.rows[RegistryEntityNames.CHECKLIST_ITEM to "c_del"] = SyncRecord(
            RegistryEntityNames.CHECKLIST_ITEM,
            "c_del",
            mapOf(
                RegistryEntityFields.ChecklistItem.TASK_ID to JsonValue.StringValue("task_1"),
                RegistryEntityFields.ChecklistItem.TITLE to JsonValue.StringValue("Deleted"),
            ),
            deletedAt = "2026-12-02T00:00:00Z",
        )

        val initial = DesktopChecklists.list(store, "task_1")
        assertEquals(listOf("c_a", "c_b"), initial.map(DesktopChecklistItem::id))
        assertTrue(initial[0].checked)
        assertFalse(initial[1].checked)

        val added = checkNotNull(DesktopChecklists.add(store, mutator, clock, "task_1", "  Gamma  "))
        assertEquals("Gamma", added.title)
        assertEquals(3.0, added.position, 0.001)

        DesktopChecklists.toggleChecked(mutator, clock, added.id, true)
        DesktopChecklists.rename(mutator, added.id, "  Gamma updated  ")
        val afterEdit = DesktopChecklists.list(store, "task_1")
        val updated = afterEdit.last()
        assertEquals("Gamma updated", updated.title)
        assertTrue(updated.checked)

        DesktopChecklists.toggleChecked(mutator, clock, added.id, false)
        assertFalse(DesktopChecklists.list(store, "task_1").last().checked)

        DesktopChecklists.delete(mutator, "c_b")
        assertEquals(listOf("c_a", added.id), DesktopChecklists.list(store, "task_1").map(DesktopChecklistItem::id))
    }

    @Test
    fun tagLookupCreateAndToggle() = runBlocking {
        val store = InMemoryStore()
        val clock = FixedClock()
        val ids = SeqIds()
        val entityMutator = RegistryEntityMutator(store, clock, ids)
        val taskMutator = TaskMutator(store, clock, ids)
        seedTask(store, "task_1")

        // Create two tags; findOrCreateTag matches case-insensitively without duplicating.
        val work = checkNotNull(DesktopTags.findOrCreateTag(store, entityMutator, "Work"))
        val workDup = checkNotNull(DesktopTags.findOrCreateTag(store, entityMutator, "  work  "))
        assertEquals(work.id, workDup.id)

        val (urgent, afterAssign) = checkNotNull(
            DesktopTags.createAndAssignTag(store, taskMutator, entityMutator, "task_1", "Urgent"),
        )
        assertNotNull(afterAssign)
        assertEquals(listOf(urgent.id), DesktopTags.selectedTagIds(afterAssign!!))

        val afterToggleOn = checkNotNull(DesktopTags.toggleTag(store, taskMutator, "task_1", work.id, true))
        assertEquals(listOf(urgent.id, work.id), DesktopTags.selectedTagIds(afterToggleOn))

        val available = DesktopTags.list(store)
        assertEquals(listOf("Urgent", "Work"), available.map(DesktopTag::name))
        assertEquals(listOf("Urgent", "Work"), DesktopTags.selectedTagNames(afterToggleOn, available))

        val afterToggleOff = checkNotNull(DesktopTags.toggleTag(store, taskMutator, "task_1", urgent.id, false))
        assertEquals(listOf(work.id), DesktopTags.selectedTagIds(afterToggleOff))
    }

    @Test
    fun timeSlotReminderAndWaitingFormatting() = runBlocking {
        // Time slot validation & formatting
        assertEquals("09:05", DesktopTimeSlotHelper.parseTimeInput("9:05"))
        assertEquals("23:59", DesktopTimeSlotHelper.parseTimeInput("23:59"))
        assertNull(DesktopTimeSlotHelper.parseTimeInput("24:00"))
        assertNull(DesktopTimeSlotHelper.parseTimeInput("12:60"))
        assertNull(DesktopTimeSlotHelper.parseTimeInput("abc"))

        assertEquals(5, DesktopTimeSlotHelper.parseDurationMinutes("5"))
        assertEquals(1440, DesktopTimeSlotHelper.parseDurationMinutes("1440"))
        assertNull(DesktopTimeSlotHelper.parseDurationMinutes("4"))
        assertNull(DesktopTimeSlotHelper.parseDurationMinutes("1441"))

        assertEquals(
            TimeSlotValidation.Valid("09:00", 30),
            DesktopTimeSlotHelper.validate("9:00", "30"),
        )
        assertEquals(
            TimeSlotValidation.DurationWithoutStartTime,
            DesktopTimeSlotHelper.validate("", "30"),
        )
        assertEquals(TimeSlotValidation.InvalidTime, DesktopTimeSlotHelper.validate("99:00", ""))
        assertEquals(TimeSlotValidation.InvalidDuration, DesktopTimeSlotHelper.validate("09:00", "2"))

        // Reminder wire format & resolution
        val localAt = LocalDateTime.of(2026, 12, 6, 14, 30)
        val floatingWire = DesktopReminderTime.wireValue(localAt, RegistryEntityEnums.ReminderMode.FLOATING, ZoneOffset.UTC)
        assertEquals("2026-12-06T14:30", floatingWire)
        assertEquals(
            Instant.parse("2026-12-06T14:30:00Z"),
            DesktopReminderTime.resolve(floatingWire, RegistryEntityEnums.ReminderMode.FLOATING, ZoneOffset.UTC),
        )
        val fixedWire = DesktopReminderTime.wireValue(localAt, RegistryEntityEnums.ReminderMode.FIXED, ZoneOffset.UTC)
        assertEquals("2026-12-06T14:30:00Z", fixedWire)
        assertEquals(
            Instant.parse("2026-12-06T14:30:00Z"),
            DesktopReminderTime.resolve(fixedWire, RegistryEntityEnums.ReminderMode.FIXED, ZoneOffset.UTC),
        )
        val formattedReminder = DesktopReminderTime.format(
            reminderAt = fixedWire,
            reminderMode = RegistryEntityEnums.ReminderMode.FIXED,
            snoozedUntil = null,
            today = LocalDate.of(2026, 12, 6),
            languageTag = "en",
            zone = ZoneOffset.UTC,
        )
        assertNotNull(formattedReminder)
        assertTrue(formattedReminder!!.isNotBlank())

        // Waiting on state & formatting
        val store = InMemoryStore()
        val clock = FixedClock()
        val ids = SeqIds()
        val mutator = TaskMutator(store, clock, ids)
        seedTask(store, "task_1")

        val waitingTask = checkNotNull(mutator.setWaiting("task_1", "  Anna  "))
        assertEquals("Anna", DesktopWaiting.waitingOn(waitingTask))
        assertEquals("2026-12-06", DesktopWaiting.waitingSince(waitingTask))
        assertEquals(
            "Waiting on Anna",
            DesktopWaiting.formatLabel(waitingTask, LocalDate.of(2026, 12, 6), "en"),
        )
        assertEquals(
            "Waiting on Anna · 3 days",
            DesktopWaiting.formatLabel(waitingTask, LocalDate.of(2026, 12, 9), "en"),
        )

        val cleared = checkNotNull(mutator.gotItBack("task_1"))
        assertNull(DesktopWaiting.waitingOn(cleared))
        assertNull(DesktopWaiting.formatLabel(cleared, LocalDate.of(2026, 12, 9), "en"))
    }

    /** Clear When can take an arrived deadline (#1666), so a wait that does not change When must not run it. */
    @Test
    fun waitingWithAnUnchangedDayLeavesTheDeadlineAlone() = runBlocking {
        for (day in listOf(null, "2026-12-05")) {
            val store = InMemoryStore()
            val mutator = TaskMutator(store, FixedClock(), SeqIds())
            seedTask(
                store,
                extraFields = mapOf(
                    RegistryEntityFields.Task.SCHEDULED to JsonValue.stringOrNull(day),
                    RegistryEntityFields.Task.DEADLINE to JsonValue.StringValue("2026-12-04"),
                ),
            )

            val waiting = checkNotNull(mutator.setWaiting("task_1", "Anna", scheduled = day, changesWhen = true))

            assertEquals("Anna", DesktopWaiting.waitingOn(waiting))
            val stored = checkNotNull(store.record(RegistryEntityNames.TASK, "task_1")).fields
            assertEquals(day, stored[RegistryEntityFields.Task.SCHEDULED].stringValue())
            assertEquals("2026-12-04", stored[RegistryEntityFields.Task.DEADLINE].stringValue())
        }
    }

    @Test
    fun reminderArmingAndTimeSlotMutationWithCoreNatives() = runBlocking {
        assumeCoreNatives()
        val store = InMemoryStore()
        val clock = FixedClock()
        val ids = SeqIds()
        val mutator = TaskMutator(store, clock, ids)
        seedTask(store, "task_1")

        val timed = checkNotNull(mutator.setTimeSlot("task_1", "10:00", 60L, "UTC"))
        assertEquals("10:00–11:00", DesktopTimeSlotHelper.format(timed))

        val reminded = checkNotNull(mutator.setReminder("task_1", "2026-12-06T18:00", RegistryEntityEnums.ReminderMode.FLOATING))
        assertTrue(DesktopReminderTime.isArmed(reminded))
        val dismissed = checkNotNull(mutator.dismissReminder("task_1"))
        assertFalse(DesktopReminderTime.isArmed(dismissed))
    }

    @Test
    fun referenceResolutionAndFormatting() {
        val issueRef = TaskRefRecord(
            id = "ref_1",
            taskId = "task_1",
            key = "issue:michellzappa/septena#296",
            kind = "issue",
            role = RegistryEntityEnums.TaskRefRole.ABOUT,
            title = null,
            subtitle = null,
            date = null,
            url = null,
            rawId = null,
            account = null,
            position = 0.0,
        )
        val urlTarget = DesktopTaskReferences.resolveTarget(issueRef, emptySet())
        assertEquals(
            TaskRefTarget.Url("https://github.com/michellzappa/septena/issues/296"),
            urlTarget,
        )
        val copy = DesktopTaskReferencesCopy("en")
        val (title, subtitle) = copy.formatRow(issueRef)
        assertEquals("michellzappa/septena#296", title)
        assertEquals("GitHub issue", subtitle)

        val taskRef = TaskRefRecord(
            id = "ref_2",
            taskId = "task_1",
            key = "task:task_2",
            kind = "task",
            role = RegistryEntityEnums.TaskRefRole.BLOCKED_BY,
            title = "Follow up",
            subtitle = null,
            date = null,
            url = null,
            rawId = null,
            account = null,
            position = 1.0,
        )
        assertEquals(TaskRefTarget.Task("task_2"), DesktopTaskReferences.resolveTarget(taskRef, setOf("task_2")))
        assertNull(DesktopTaskReferences.resolveTarget(taskRef, emptySet()))
    }

    @Test
    fun referenceParsingAndAddingWithCoreNatives() = runBlocking {
        assumeCoreNatives()
        val store = InMemoryStore()
        val clock = FixedClock()
        val ids = SeqIds()
        val refMutator = TaskRefMutator(store, clock, ids)
        val entityMutator = RegistryEntityMutator(store, clock, ids)
        seedTask(store, "task_1")

        val added = DesktopTaskReferences.add(refMutator, "task_1", "https://github.com/michellzappa/septena/issues/42")
        assertTrue(added is TaskRefAddResult.Added)
        val refs = DesktopTaskReferences.list(store, "task_1")
        assertEquals(1, refs.size)
        assertEquals("issue", refs.single().kind)
        assertEquals("issue:michellzappa/septena#42", refs.single().key)

        val invalid = DesktopTaskReferences.add(refMutator, "task_1", "not a link")
        assertEquals(TaskRefAddResult.Invalid, invalid)

        DesktopTaskReferences.remove(entityMutator, refs.single().id)
        assertTrue(DesktopTaskReferences.list(store, "task_1").isEmpty())
    }

    @Test
    fun shareTextProvenanceAndHistoryFormatting() {
        val store = InMemoryStore()
        val task = seedTask(
            store,
            id = "task_1",
            title = "Ship desktop editor",
            extraFields = mapOf(
                RegistryEntityFields.Task.NOTES to JsonValue.StringValue("Verify checklists and tags."),
                RegistryEntityFields.Task.SOURCE to JsonValue.StringValue(RegistryEntityEnums.TaskSource.MCP),
                RegistryEntityFields.Task.SOURCE_CLIENT to JsonValue.StringValue("Claude"),
            ),
        )
        val checklist = listOf(
            DesktopChecklistItem("c1", "task_1", "Checklists", checked = true, position = 0.0),
            DesktopChecklistItem("c2", "task_1", "Reminders", checked = false, position = 1.0),
        )
        assertEquals(
            "Ship desktop editor\n\nVerify checklists and tags.\n\n- [x] Checklists\n- [ ] Reminders",
            formatTaskShareText(task, checklist),
        )

        val provenance = formatTaskProvenance(task, "en", ZoneOffset.UTC)
        assertTrue(provenance.isAgent)
        assertEquals("Claude", provenance.addedBy)
        assertNotNull(provenance.addedOn)
        assertTrue(provenance.displayLine.startsWith("Claude · "))

        val controls = (RegistryCatalog.surface(RegistryTaskDetail.ID)?.get("controls") as? JsonValue.ObjectValue)?.fields.orEmpty()
        val historyText = DesktopTaskHistoryText(
            control = { id ->
                val raw = controls[id].stringValue().orEmpty()
                RegistryCatalog.localizedString(raw, "en") ?: raw
            },
            languageTag = "en",
        )
        val rows = historyText.rows(
            changes = listOf(
                TaskChange(
                    rev = 2L,
                    entity = RegistryEntityNames.TASK,
                    id = "task_1",
                    op = "upsert",
                    fields = listOf(RegistryEntityFields.Task.STARRED),
                    diff = mapOf(
                        RegistryEntityFields.Task.STARRED to (JsonValue.BooleanValue(false) to JsonValue.BooleanValue(true)),
                    ),
                    actor = "mcp:Claude@desktop",
                    at = "2026-12-06T10:00:00Z",
                    reason = null,
                ),
            ),
            listTitle = { null },
        )
        assertEquals(1, rows.size)
        assertTrue(rows.single().byAgent)
        assertEquals("Claude", rows.single().who)
        assertEquals(listOf("Starred"), rows.single().lines)
    }

    @Test
    fun registryBlockAndAttributeOrdering() {
        val registryBlocks = RegistryCatalog.taskPageBlocks(TaskPageDepths.PAGE, RegistryPlatformIds.WINDOWS, "en")
        val desktopBlocks = desktopTaskPageBlocks("en")
        assertEquals(
            registryBlocks.filter { it.kind in DESKTOP_TASK_PAGE_KINDS }.map { it.id },
            desktopBlocks.map { it.id },
        )
        assertEquals(
            listOf(
                TaskPageBlockKinds.HEADER,
                TaskPageBlockKinds.NOTES,
                TaskPageBlockKinds.ATTRIBUTES,
                TaskPageBlockKinds.CHECKLIST,
                TaskPageBlockKinds.ATTACHMENTS,
                TaskPageBlockKinds.REFERENCES,
                TaskPageBlockKinds.CONVERSATION,
                TaskPageBlockKinds.PROVENANCE,
                TaskPageBlockKinds.HISTORY,
            ),
            desktopBlocks.map { it.kind },
        )

        val registryAttributes = RegistryCatalog.taskAttributes("en")
        val desktopAttrs = desktopTaskAttributes("en")
        assertEquals(
            registryAttributes.filter { it.id in DESKTOP_TASK_ATTRIBUTE_IDS }.map { it.id },
            desktopAttrs.map { it.id },
        )
        assertEquals(
            listOf(
                RegistryTaskAttributeIds.WHEN,
                RegistryTaskAttributeIds.DEADLINE,
                RegistryTaskAttributeIds.REMINDER,
                RegistryTaskAttributeIds.REPEAT,
                RegistryTaskAttributeIds.LIST,
                RegistryTaskAttributeIds.TAGS,
            ),
            desktopAttrs.map { it.id },
        )
    }
}
