package app.septena.desktop

import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.QueuedOperation
import app.septena.core.RegistryCatalog
import app.septena.core.RejectedSyncOperation
import app.septena.core.SyncOperation
import app.septena.core.SyncOperationResult
import app.septena.core.SyncPullPage
import app.septena.core.SyncRecord
import app.septena.core.SyncTurn
import app.septena.core.TaskRecord
import app.septena.core.TaskStore
import app.septena.core.asTaskRecord
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.stringValue
import app.septena.desktop.platform.ClientIdentity
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate

class DesktopTaskPaneTest {
    private class FixedClock(
        private val currentNow: Instant = Instant.parse("2027-01-01T12:00:00Z"),
        private val currentToday: LocalDate = LocalDate.of(2027, 1, 1),
    ) : DayClock {
        override fun now(): Instant = currentNow
        override fun today(): LocalDate = currentToday
        override fun today(at: Instant): LocalDate = currentToday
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

    private fun testWorkspace(store: InMemoryStore): DesktopTaskWorkspace = DesktopTaskWorkspace(
        store = store,
        activeTasks = { store.records(RegistryEntityNames.TASK) },
        clock = FixedClock(),
        identity = ClientIdentity(
            platformId = RegistryPlatformIds.WINDOWS,
            userAgent = "septena-windows",
            defaultDeviceName = "Septena Test",
        ),
    )

    @Test
    fun hostModeSwitchesAtWideBreakpoint() {
        assertEquals(DesktopTaskPageHostMode.Dialog, desktopTaskPageHostMode(640))
        assertEquals(DesktopTaskPageHostMode.Dialog, desktopTaskPageHostMode(WIDE_TASK_PANE_MIN_WIDTH_DP - 1))
        assertEquals(DesktopTaskPageHostMode.Pane, desktopTaskPageHostMode(WIDE_TASK_PANE_MIN_WIDTH_DP))
        assertEquals(DesktopTaskPageHostMode.Pane, desktopTaskPageHostMode(1440))

        assertEquals(360, desktopTaskPaneWidthDp(1024))
        assertEquals(360, desktopTaskPaneWidthDp(1279))
        assertEquals(400, desktopTaskPaneWidthDp(1280))
    }

    @Test
    fun selectionFollowingOnlySwapsOpenWidePaneOutsideMultiSelect() {
        // Wide pane open: single-row selection swaps immediately.
        assertEquals(
            "task_b",
            followDesktopTaskPageSelection(
                mode = DesktopTaskPageHostMode.Pane,
                openTaskId = "task_a",
                focusedTaskId = "task_b",
                multiSelectActive = false,
            ),
        )
        // Closed pane stays closed on single click.
        assertNull(
            followDesktopTaskPageSelection(
                mode = DesktopTaskPageHostMode.Pane,
                openTaskId = null,
                focusedTaskId = "task_b",
                multiSelectActive = false,
            ),
        )
        // Narrow dialog does not follow list selection.
        assertEquals(
            "task_a",
            followDesktopTaskPageSelection(
                mode = DesktopTaskPageHostMode.Dialog,
                openTaskId = "task_a",
                focusedTaskId = "task_b",
                multiSelectActive = false,
            ),
        )
        // Multi-select keeps the open task unchanged.
        assertEquals(
            "task_a",
            followDesktopTaskPageSelection(
                mode = DesktopTaskPageHostMode.Pane,
                openTaskId = "task_a",
                focusedTaskId = "task_b",
                multiSelectActive = true,
            ),
        )
    }

    @Test
    fun toggleInfoShowsSelectedTaskAndHidesOpenPane() {
        assertEquals("task_a", toggleDesktopTaskPageInfo(openTaskId = null, selectedTaskId = "task_a"))
        assertNull(toggleDesktopTaskPageInfo(openTaskId = "task_a", selectedTaskId = "task_a"))
        assertNull(toggleDesktopTaskPageInfo(openTaskId = "task_a", selectedTaskId = "task_b"))
        assertNull(toggleDesktopTaskPageInfo(openTaskId = null, selectedTaskId = null))

        // Registry advertises task.toggleInfo (Ctrl+Alt+I) on both Windows and Linux.
        val toggleInfo = RegistryCatalog.action(RegistryActionIds.TASK_TOGGLE_INFO)
        val availability = toggleInfo?.get("availability") as JsonValue.ObjectValue
        val platforms = (availability["platforms"] as JsonValue.ArrayValue).values.mapNotNull { it.stringValue() }.toSet()
        assertTrue(RegistryPlatformIds.WINDOWS in platforms)
        assertTrue(RegistryPlatformIds.LINUX in platforms)
        val shortcutsWindows = DesktopShortcutsCatalogue.groups("en", RegistryPlatformIds.WINDOWS)
            .flatMap(DesktopShortcutGroup::items)
        val shortcutsLinux = DesktopShortcutsCatalogue.groups("en", RegistryPlatformIds.LINUX)
            .flatMap(DesktopShortcutGroup::items)
        assertTrue(shortcutsWindows.any { it.actionId == RegistryActionIds.TASK_TOGGLE_INFO && it.shortcut == "Ctrl+Alt+I" })
        assertTrue(shortcutsLinux.any { it.actionId == RegistryActionIds.TASK_TOGGLE_INFO && it.shortcut == "Ctrl+Alt+I" })
    }

    @Test
    fun editOnBlurWritesSingleUndoStepPerFieldChange() = runBlocking {
        val store = InMemoryStore()
        val workspace = testWorkspace(store)
        val created = workspace.add("Draft title")
        assertFalse(workspace.undoState.value.canUndo)

        // No-op blur records no undo step.
        workspace.saveTitle(created.id, "  Draft title  ")
        assertFalse(workspace.undoState.value.canUndo)

        // Title blur records one undo step.
        val renamed = checkNotNull(workspace.saveTitle(created.id, "Updated title"))
        assertEquals("Updated title", renamed.title)
        assertTrue(workspace.undoState.value.canUndo)

        // Notes blur records a second independent undo step.
        val withNotes = checkNotNull(workspace.saveNotes(created.id, "First line\nSecond line", baseNotes = null))
        assertEquals("First line\nSecond line", withNotes.fields[RegistryEntityFields.Task.NOTES].stringValue())

        // No-op notes blur records no extra undo step.
        workspace.saveNotes(created.id, "First line\nSecond line", baseNotes = "First line\nSecond line")

        // First Undo reverts notes only, preserving the updated title.
        assertTrue(workspace.undo())
        val afterFirstUndo = checkNotNull(workspace.task(created.id)).asTaskRecord()
        assertEquals("Updated title", afterFirstUndo.title)
        assertNull(afterFirstUndo.fields[RegistryEntityFields.Task.NOTES].stringValue())
        assertTrue(workspace.undoState.value.canUndo)

        // Second Undo reverts title to the original value.
        assertTrue(workspace.undo())
        val afterSecondUndo = checkNotNull(workspace.task(created.id)).asTaskRecord()
        assertEquals("Draft title", afterSecondUndo.title)
        assertFalse(workspace.undoState.value.canUndo)
    }

    @Test
    fun listAttributeRowIncludedInRegistryOrderAndFormatsHierarchy() {
        assertTrue(RegistryTaskAttributeIds.LIST in DESKTOP_TASK_ATTRIBUTE_IDS)
        val attrIds = desktopTaskAttributes("en").map { it.id }
        val repeatIdx = attrIds.indexOf(RegistryTaskAttributeIds.REPEAT)
        val listIdx = attrIds.indexOf(RegistryTaskAttributeIds.LIST)
        val tagsIdx = attrIds.indexOf(RegistryTaskAttributeIds.TAGS)
        assertTrue(repeatIdx in 0 until listIdx)
        assertTrue(listIdx in 0 until tagsIdx)

        val places = DesktopPlaces(
            areas = listOf(DesktopPlace(DesktopLocation.Area("area_1"), "Work")),
            projects = listOf(
                DesktopPlace(DesktopLocation.Project("proj_1"), "Launch", areaId = "area_1"),
                DesktopPlace(DesktopLocation.Project("proj_2"), "Personal"),
            ),
            sections = mapOf(
                "proj_1" to listOf(DesktopPlace(DesktopLocation.Section("proj_1", "sec_1"), "QA")),
            ),
        )

        fun taskWith(extra: Map<String, JsonValue> = emptyMap()): TaskRecord = SyncRecord(
            RegistryEntityNames.TASK,
            "t1",
            TaskRecord.createFields("Ship", "2027-01-01", "2027-01-01T12:00:00Z") + extra,
        ).asTaskRecord()

        assertEquals("Inbox", desktopTaskListLabel(taskWith(), places, "en"))
        assertEquals(
            "Work",
            desktopTaskListLabel(taskWith(mapOf(RegistryEntityFields.Task.AREA to JsonValue.StringValue("area_1"))), places, "en"),
        )
        assertEquals(
            "Personal",
            desktopTaskListLabel(taskWith(mapOf(RegistryEntityFields.Task.PROJECT to JsonValue.StringValue("proj_2"))), places, "en"),
        )
        assertEquals(
            "Work · Launch",
            desktopTaskListLabel(taskWith(mapOf(RegistryEntityFields.Task.PROJECT to JsonValue.StringValue("proj_1"))), places, "en"),
        )
        assertEquals(
            "Work · Launch · QA",
            desktopTaskListLabel(
                taskWith(
                    mapOf(
                        RegistryEntityFields.Task.PROJECT to JsonValue.StringValue("proj_1"),
                        RegistryEntityFields.Task.HEADING to JsonValue.StringValue("sec_1"),
                    ),
                ),
                places,
                "en",
            ),
        )
    }
}
