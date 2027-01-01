package app.septena.desktop

import app.cash.sqldelight.driver.jdbc.sqlite.JdbcSqliteDriver
import app.septena.core.ConversationTurn
import app.septena.core.DayClock
import app.septena.core.DoSessionMutator
import app.septena.core.JsonValue
import app.septena.core.NotesPreviewLine
import app.septena.core.RegistryEntityMutator
import app.septena.core.SyncOperationResult
import app.septena.core.SyncResultStatus
import app.septena.core.SyncedSettings
import app.septena.core.SyncedSettingsMutator
import app.septena.core.TaskConversation
import app.septena.core.TaskMutator
import app.septena.core.TaskSnapshot
import app.septena.core.TaskStatus
import app.septena.core.TaskUndoHistory
import app.septena.core.UuidTaskIdGenerator
import app.septena.core.asTaskRecord
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistryRules
import app.septena.core.stringValue
import app.septena.desktop.workspace.assumeCoreNatives
import app.septena.store.SqlDelightTaskStore
import app.septena.store.db.SeptenaDatabase
import app.septena.ui.TaskGroupHeader
import app.septena.ui.TaskListItem
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

class DesktopListsParityTest {
    private class MutableClock(
        var currentNow: Instant = Instant.parse("2026-11-26T12:00:00Z"),
    ) : DayClock {
        override fun now(): Instant = currentNow
        override fun today(): LocalDate = LocalDate.ofInstant(currentNow, ZoneOffset.UTC)
    }

    private data class TestHarness(
        val driver: JdbcSqliteDriver,
        val store: SqlDelightTaskStore,
        val clock: MutableClock,
        val ids: UuidTaskIdGenerator,
        val doSessions: DoSessionMutator,
        val tasks: TaskMutator,
        val entities: RegistryEntityMutator,
        val settings: SyncedSettings,
        val settingsMutator: SyncedSettingsMutator,
        val undo: TaskUndoHistory,
    ) : AutoCloseable {
        override fun close() = driver.close()
    }

    private fun newHarness(initialNow: Instant = Instant.parse("2026-11-26T12:00:00Z")): TestHarness {
        val driver = JdbcSqliteDriver(JdbcSqliteDriver.IN_MEMORY)
        SeptenaDatabase.Schema.create(driver)
        val store = SqlDelightTaskStore(SeptenaDatabase(driver))
        val clock = MutableClock(initialNow)
        val ids = UuidTaskIdGenerator()
        val doSessions = DoSessionMutator(store, clock, ids)
        val tasks = TaskMutator(store, clock, ids, doSessions = doSessions, sourceClient = "Septena Windows")
        val entities = RegistryEntityMutator(store, clock, ids)
        val settings = SyncedSettings(store, RegistryPlatformIds.WINDOWS)
        val settingsMutator = SyncedSettingsMutator(store, ids, RegistryPlatformIds.WINDOWS)
        return TestHarness(driver, store, clock, ids, doSessions, tasks, entities, settings, settingsMutator, TaskUndoHistory())
    }

    @Before
    fun setUp() {
        assumeCoreNatives()
    }

    @Test
    fun doSessionResolveBeginConfirmStopAndComplete() = runBlocking {
        newHarness().use { h ->
            val controller = DesktopDoController(h.store, h.doSessions, h.tasks, h.clock)
            assertTrue(controller.isAvailable)
            assertNull(controller.resolveCurrent())

            val first = h.tasks.create("Write release notes")
            val second = h.tasks.create("Verify installer")

            // Begin Do with planned length
            val active = checkNotNull(controller.begin(first.id, plannedMinutes = 25))
            assertEquals(first.id, active.taskId)
            assertEquals("Write release notes", active.title)
            assertEquals(25, active.plannedMinutes)
            assertFalse(active.isStale)
            assertEquals(25L, active.minutes(h.clock.now()))

            // Starting Do on second task switches active session and ends the first
            h.clock.currentNow = h.clock.currentNow.plusSeconds(1)
            val switched = checkNotNull(controller.begin(second.id))
            assertEquals(second.id, switched.taskId)
            val firstSession = checkNotNull(h.doSessions.session(active.sessionId))
            assertNotNull(firstSession.endedAt)
            assertEquals(RegistryEntityEnums.DoExit.REPLACED, firstSession.exit)

            // Advancing past DO_STALE_HOURS marks session stale; confirm clears stale
            h.clock.currentNow = h.clock.currentNow.plusSeconds((RegistryRules.DO_STALE_HOURS + 1) * 3600)
            val stale = checkNotNull(controller.resolveCurrent())
            assertTrue(stale.isStale)

            val confirmed = checkNotNull(controller.confirm(stale.sessionId))
            assertFalse(confirmed.isStale)

            // Stop with note ends session cleanly
            assertTrue(controller.stop(confirmed.sessionId))
            assertTrue(controller.setNote(confirmed.sessionId, "Finished smoke check"))
            assertNull(controller.resolveCurrent())
            val stopped = checkNotNull(h.doSessions.session(confirmed.sessionId))
            assertEquals(RegistryEntityEnums.DoExit.STOPPED, stopped.exit)
            assertEquals("Finished smoke check", stopped.note)

            // Complete task ends open Do session
            h.clock.currentNow = h.clock.currentNow.plusSeconds(1)
            val restarted = checkNotNull(controller.begin(first.id))
            assertNotNull(controller.completeTask(restarted))
            assertNull(controller.resolveCurrent())
            assertEquals(TaskStatus.DONE, checkNotNull(h.store.record(RegistryEntityNames.TASK, first.id)).asTaskRecord().status)
            assertEquals(RegistryEntityEnums.DoExit.DONE, checkNotNull(h.doSessions.session(restarted.sessionId)).exit)
        }
    }

    @Test
    fun doScreenReadsStepsCountNoteLengthsAndNext() = runBlocking {
        newHarness().use { h ->
            val controller = DesktopDoController(h.store, h.doSessions, h.tasks, h.clock)
            val task = h.tasks.create("Draft the talk")

            // First Do: no checklist (the screen offers a first step), no count line yet.
            val first = checkNotNull(controller.begin(task.id))
            var data = controller.screenData(task.id)
            assertTrue(data.steps.isEmpty())
            assertNull(DesktopDoScreenRules.firstOpenStep(data.steps))
            assertEquals(1, data.history.size)
            assertFalse(DesktopDoScreenRules.showsCount(data.history))

            // Second Do of the same task: the count line shows while no row has a note.
            assertTrue(controller.stop(first.sessionId))
            h.clock.currentNow = h.clock.currentNow.plusSeconds(60)
            checkNotNull(controller.begin(task.id))
            data = controller.screenData(task.id)
            assertEquals(2, data.history.size)
            assertTrue(DesktopDoScreenRules.showsCount(data.history))

            // A stop note replaces the count with "Where you stopped".
            assertTrue(controller.setNote(first.sessionId, "  Slide 4  "))
            data = controller.screenData(task.id)
            assertEquals("Slide 4", DesktopDoScreenRules.lastNote(data.history))
            assertFalse(DesktopDoScreenRules.showsCount(data.history))

            // The first open step follows checklist order and skips checked steps.
            val outline = checkNotNull(DesktopChecklists.add(h.store, h.entities, h.clock, task.id, "Outline"))
            checkNotNull(DesktopChecklists.add(h.store, h.entities, h.clock, task.id, "Slides"))
            assertEquals("Outline", DesktopDoScreenRules.firstOpenStep(controller.screenData(task.id).steps)?.title)
            checkNotNull(DesktopChecklists.toggleChecked(h.entities, h.clock, outline.id, true))
            assertEquals("Slides", DesktopDoScreenRules.firstOpenStep(controller.screenData(task.id).steps)?.title)
        }
    }

    @Test
    fun doLaterOffersNoDateAndOnlyADateEndsTheDo() = runBlocking {
        newHarness().use { h ->
            val controller = DesktopDoController(h.store, h.doSessions, h.tasks, h.clock)
            val task = h.tasks.create("Plan the offsite")
            val active = checkNotNull(controller.begin(task.id))

            // Clear (Anytime): When empties and the Do stays open, as web onClear.
            assertTrue(controller.later(active, null))
            assertEquals(active.sessionId, controller.resolveCurrent()?.sessionId)

            // A saved date moves the task and ends the Do as `later`.
            val day = h.clock.today().plusDays(3)
            assertTrue(controller.later(active, day))
            assertNull(controller.resolveCurrent())
            assertEquals(RegistryEntityEnums.DoExit.LATER, checkNotNull(h.doSessions.session(active.sessionId)).exit)
        }
    }

    @Test
    fun doLaterQuickDaysAndFullSessionRestore() {
        val today = LocalDate.parse("2026-12-09")
        assertEquals(listOf(today, today.plusDays(1)), DesktopDoScreenRules.laterQuickDays(today, taskOnToday = false))
        assertEquals(listOf(today.plusDays(1)), DesktopDoScreenRules.laterQuickDays(today, taskOnToday = true))
        assertTrue(DesktopDoScreenRules.laterEndsDo(today))
        assertFalse(DesktopDoScreenRules.laterEndsDo(null))

        // Before the first read the stored id waits; after it, it stays only while that Do is open.
        assertEquals("s1", DesktopDoScreenRules.keptFullSession("s1", loaded = false, currentSessionId = null))
        assertEquals("s1", DesktopDoScreenRules.keptFullSession("s1", loaded = true, currentSessionId = "s1"))
        assertNull(DesktopDoScreenRules.keptFullSession("s1", loaded = true, currentSessionId = null))
        assertNull(DesktopDoScreenRules.keptFullSession("s1", loaded = true, currentSessionId = "s2"))
        assertNull(DesktopDoScreenRules.keptFullSession(null, loaded = true, currentSessionId = "s2"))
    }

    @Test
    fun doScreenLengthChoicesRingAndNextTodayTask() {
        assertEquals(listOf(10, 25, 45, 50), DesktopDoScreenRules.lengthChoices(listOf(10, 25, 50), 45))
        assertEquals(listOf(10, 25, 50), DesktopDoScreenRules.lengthChoices(listOf(10, 25, 50), 25))
        assertEquals(listOf(10, 25, 50), DesktopDoScreenRules.lengthChoices(listOf(10, 25, 50), 0))
        assertEquals(listOf(10, 25, 50), DesktopDoScreenRules.lengthChoices(listOf(10, 25, 50), 600))
        assertEquals(listOf(10, 25, 50), DesktopDoScreenRules.lengthChoices(listOf(10, 25, 50), null))

        val start = Instant.parse("2026-12-09T10:00:00Z")
        val planned = DesktopDoState("s", "t", "Task", start, 25, start.plusSeconds(25 * 60), start.plusSeconds(4 * 3600), false)
        assertEquals(0.8f, planned.ringFill(start.plusSeconds(5 * 60)), 0.001f)
        val open = planned.copy(plannedMinutes = null, plannedEnd = null)
        assertEquals(0.5f, open.ringFill(start.plusSeconds(30 * 60)), 0.001f)

        val rows = listOf(TaskListItem("done", "Done one"), TaskListItem("head", "Heading"), TaskListItem("closed", "Closed"), TaskListItem("next", "Next"))
        val snapshots = mapOf(
            "done" to TaskSnapshot("done", "Done one", RegistryEntityEnums.TaskStatus.OPEN),
            "head" to TaskSnapshot("head", "Heading", RegistryEntityEnums.TaskStatus.OPEN, kind = RegistryEntityEnums.TaskKind.HEADING),
            "closed" to TaskSnapshot("closed", "Closed", RegistryEntityEnums.TaskStatus.DONE),
            "next" to TaskSnapshot("next", "Next", RegistryEntityEnums.TaskStatus.OPEN),
        )
        assertEquals("next", DesktopDoScreenRules.nextTodayTask(rows, snapshots, exceptId = "done")?.id)
        assertNull(DesktopDoScreenRules.nextTodayTask(rows.take(3), snapshots, exceptId = "done"))
    }

    @Test
    fun doNeedsYouTransitionsCountsAndRegistryCopy() = runBlocking {
        val start = Instant.parse("2026-12-09T10:00:00Z")
        val end = Instant.parse("2026-12-09T10:20:00Z")
        val active = DesktopDoState("s1", "t1", "Draft", start, null, null, start.plusSeconds(4 * 3600), false)
        val stale = active.copy(isStale = true)
        val next = active.copy(sessionId = "s2", taskId = "t2", startedAt = end)
        val explicit = DesktopDoEnded(startedAt = start, endedAt = start.plusSeconds(900))

        // Transition rules: record on active exit, preserve explicit exit, ignore silent stale lapse, clear on open Do.
        assertNull(DesktopDoScreenRules.nextEnded(null, null, null, end))
        assertEquals(DesktopDoEnded(start, end), DesktopDoScreenRules.nextEnded(active, null, null, end))
        assertEquals(explicit, DesktopDoScreenRules.nextEnded(active, null, explicit, end))
        assertEquals(explicit, DesktopDoScreenRules.nextEnded(stale, null, explicit, end))
        assertNull(DesktopDoScreenRules.nextEnded(stale, null, null, end))
        assertNull(DesktopDoScreenRules.nextEnded(null, active, explicit, end))
        assertNull(DesktopDoScreenRules.nextEnded(active, next, explicit, end))

        // Registry copy for doing.needsYou.
        val copy = DesktopDoCopy("en")
        assertEquals("1 thing needs you", copy.needsYou(1))
        assertEquals("3 things need you", copy.needsYou(3))

        // End-to-end count through desktopTaskLists: Review items arriving at or after Do start are counted.
        newHarness(initialNow = end).use { h ->
            val finishedTask = h.tasks.create("Finished work")
            val questionTask = h.tasks.create("Needs answer")
            val earlierTask = h.tasks.create("Before Do")
            val doneTask = h.tasks.create("Already done")
            h.tasks.complete(doneTask.id)

            val records = h.store.records(RegistryEntityNames.TASK)
            val conversations = mapOf(
                finishedTask.id to TaskConversation(
                    assignee = RegistryEntityEnums.ConvoAssignee.CLAUDE,
                    endState = RegistryEntityEnums.ConvoEndState.NEEDS_VERIFY,
                    endStateAt = "2026-12-09T10:15:00Z",
                ),
                questionTask.id to TaskConversation(
                    assignee = RegistryEntityEnums.ConvoAssignee.CLAUDE,
                    thread = listOf(
                        ConversationTurn(
                            sequence = 1L,
                            role = RegistryEntityEnums.ConvoTurnRole.PROVIDER,
                            options = listOf("Yes", "No"),
                        ),
                    ),
                    lastTurnAt = "2026-12-09T10:00:00Z",
                ),
                earlierTask.id to TaskConversation(
                    assignee = RegistryEntityEnums.ConvoAssignee.CLAUDE,
                    endState = RegistryEntityEnums.ConvoEndState.NEEDS_VERIFY,
                    endStateAt = "2026-12-09T09:59:59Z",
                ),
                doneTask.id to TaskConversation(
                    assignee = RegistryEntityEnums.ConvoAssignee.CLAUDE,
                    endState = RegistryEntityEnums.ConvoEndState.NEEDS_VERIFY,
                    endStateAt = "2026-12-09T10:18:00Z",
                ),
            )
            val lists = desktopTaskLists(
                records = records,
                places = DesktopPlaces(),
                clock = h.clock,
                languageTag = "en",
                conversations = conversations,
            )
            assertEquals(0, DesktopDoScreenRules.needsYouCount(lists.agentRequestTimes, null))
            assertEquals(2, DesktopDoScreenRules.needsYouCount(lists.agentRequestTimes, DesktopDoEnded(start, end)))
        }
    }

    @Test
    fun listSortKeysPreferencesAndBandedSorting() = runBlocking {
        newHarness().use { h ->
            val area = h.entities.create(RegistryEntityNames.AREA, mapOf(RegistryEntityFields.Area.TITLE to JsonValue.StringValue("Work")))
            val project = h.entities.create(
                RegistryEntityNames.PROJECT,
                mapOf(
                    RegistryEntityFields.Project.TITLE to JsonValue.StringValue("Launch"),
                    RegistryEntityFields.Project.STATUS to JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.ACTIVE),
                ),
            )
            val deadProject = h.entities.create(
                RegistryEntityNames.PROJECT,
                mapOf(
                    RegistryEntityFields.Project.TITLE to JsonValue.StringValue("Old"),
                    RegistryEntityFields.Project.STATUS to JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.ACTIVE),
                ),
            )

            assertEquals(RegistryDestinationIds.ANYTIME, DesktopListSort.sortKey(DesktopLocation.Smart(RegistryDestinationIds.ANYTIME)))
            assertNull(DesktopListSort.sortKey(DesktopLocation.Smart(RegistryDestinationIds.TODAY)))
            assertEquals("area:${area.id}", DesktopListSort.sortKey(DesktopLocation.Area(area.id)))
            assertEquals("project:${project.id}", DesktopListSort.sortKey(DesktopLocation.Project(project.id)))
            assertEquals("project:${project.id}", DesktopListSort.sortKey(DesktopLocation.Section(project.id, "sec-1")))

            assertTrue(DesktopListSort.hasBands(DesktopLocation.Project(project.id)))
            assertTrue(DesktopListSort.hasBands(DesktopLocation.Smart(RegistryDestinationIds.ANYTIME)))
            assertFalse(DesktopListSort.hasBands(DesktopLocation.Smart(RegistryDestinationIds.TODAY)))

            // Persist sort for live and soon-deleted project, then verify pruning & manual clearing
            DesktopListSort.setSort(h.store, h.settings, h.settingsMutator, DesktopLocation.Project(deadProject.id), RegistryEntityEnums.ListSort.TITLE)
            h.entities.delete(RegistryEntityNames.PROJECT, deadProject.id)
            val afterSet = DesktopListSort.setSort(
                h.store,
                h.settings,
                h.settingsMutator,
                DesktopLocation.Project(project.id),
                RegistryEntityEnums.ListSort.DEADLINE,
            )
            assertEquals(RegistryEntityEnums.ListSort.DEADLINE, afterSet.sortFor("project:${project.id}"))
            assertEquals(RegistryEntityEnums.ListSort.MANUAL, afterSet.sortFor("project:${deadProject.id}"))

            val loaded = DesktopListSort.loadPreferences(h.settings)
            assertEquals(afterSet, loaded)

            val cleared = DesktopListSort.setSort(
                h.store,
                h.settings,
                h.settingsMutator,
                DesktopLocation.Project(project.id),
                RegistryEntityEnums.ListSort.MANUAL,
            )
            assertEquals(RegistryEntityEnums.ListSort.MANUAL, cleared.sortFor("project:${project.id}"))

            // Sort by title within bands: Today band first, middle band sorted, faded band last, completed fixed
            val tTodayZ = h.tasks.create("Zebra today", project = project.id, today = true)
            val tTodayA = h.tasks.create("Apple today", project = project.id, today = true)
            val tMidZ = h.tasks.create("Zebra mid", project = project.id)
            val tMidA = h.tasks.create("Apple mid", project = project.id)
            val tFaded = h.tasks.create("Faded alpha", project = project.id)
            h.tasks.updateFields(tFaded.id, mapOf(RegistryEntityFields.Task.FADED_AT to JsonValue.StringValue("2026-11-20T10:00:00Z")))

            val allRecords = h.store.records(RegistryEntityNames.TASK)
            val snapshots = allRecords.associate { it.id to TaskSnapshot.from(it) }
            val items = listOf(
                TaskListItem(id = tMidZ.id, title = tMidZ.title, group = TaskGroupHeader("g1", "Group")),
                TaskListItem(id = tFaded.id, title = tFaded.title, isFaded = true, group = TaskGroupHeader("g1", "Group")),
                TaskListItem(id = tTodayZ.id, title = tTodayZ.title, isOnToday = true, group = TaskGroupHeader("g1", "Group")),
                TaskListItem(id = tMidA.id, title = tMidA.title, group = TaskGroupHeader("g1", "Group")),
                TaskListItem(id = tTodayA.id, title = tTodayA.title, isOnToday = true, group = TaskGroupHeader("g1", "Group")),
            )

            val sorted = DesktopListSort.sortTasks(
                location = DesktopLocation.Project(project.id),
                items = items,
                snapshots = snapshots,
                sort = RegistryEntityEnums.ListSort.TITLE,
            )
            assertEquals(
                listOf(tTodayA.id, tTodayZ.id, tMidA.id, tMidZ.id, tFaded.id),
                sorted.map(TaskListItem::id),
            )
        }
    }

    @Test
    fun multiSelectControllerAndBatchActionsWithSingleStepUndo() = runBlocking {
        newHarness().use { h ->
            val targetProject = h.entities.create(
                RegistryEntityNames.PROJECT,
                mapOf(
                    RegistryEntityFields.Project.TITLE to JsonValue.StringValue("Target"),
                    RegistryEntityFields.Project.STATUS to JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.ACTIVE),
                ),
            )
            val t1 = h.tasks.create("First")
            val t2 = h.tasks.create("Second")
            val visible = listOf(
                TaskListItem(id = t1.id, title = t1.title, isOnToday = false, isStarred = false),
                TaskListItem(id = t2.id, title = t2.title, isOnToday = false, isStarred = false),
            )

            val controller = DesktopSelectionController()
            assertFalse(controller.isActive)

            controller.toggle(t1.id)
            assertEquals(setOf(t1.id), controller.currentIds)
            assertFalse(controller.isAllSelected(visible.map(TaskListItem::id)))

            controller.toggleSelectAll(visible.map(TaskListItem::id))
            assertEquals(setOf(t1.id, t2.id), controller.currentIds)
            assertTrue(controller.isAllSelected(visible.map(TaskListItem::id)))

            val selection = controller.toTaskSelection(visible, RegistryDestinationIds.ANYTIME, "en")
            assertTrue(selection.enabled)
            assertTrue(selection.isActive)
            assertEquals(setOf(t1.id, t2.id), selection.selectedIds)

            val deletedSelection = controller.toTaskSelection(visible, RegistryDestinationIds.RECENTLY_DELETED, "en")
            assertFalse(deletedSelection.enabled)

            // Batch Today + single Undo
            DesktopSelectionBatch.setToday(controller.currentIds, true, h.store, h.tasks, h.undo)
            assertTrue(checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).fields[RegistryEntityFields.Task.TODAY].booleanValue() == true)
            assertTrue(checkNotNull(h.store.record(RegistryEntityNames.TASK, t2.id)).fields[RegistryEntityFields.Task.TODAY].booleanValue() == true)
            assertTrue(h.undo.undo(h.tasks))
            assertFalse(checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).fields[RegistryEntityFields.Task.TODAY].booleanValue() == true)
            assertFalse(checkNotNull(h.store.record(RegistryEntityNames.TASK, t2.id)).fields[RegistryEntityFields.Task.TODAY].booleanValue() == true)

            // Batch Star + single Undo
            DesktopSelectionBatch.setStarred(controller.currentIds, true, h.store, h.tasks, h.undo)
            assertTrue(checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).fields[RegistryEntityFields.Task.STARRED].booleanValue() == true)
            assertTrue(checkNotNull(h.store.record(RegistryEntityNames.TASK, t2.id)).fields[RegistryEntityFields.Task.STARRED].booleanValue() == true)
            assertTrue(h.undo.undo(h.tasks))
            assertFalse(checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).fields[RegistryEntityFields.Task.STARRED].booleanValue() == true)

            // Batch Move + single Undo
            DesktopSelectionBatch.move(controller.currentIds, DesktopLocation.Project(targetProject.id), h.store, h.tasks, h.undo)
            assertEquals(targetProject.id, checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).fields[RegistryEntityFields.Task.PROJECT].stringValue())
            assertEquals(targetProject.id, checkNotNull(h.store.record(RegistryEntityNames.TASK, t2.id)).fields[RegistryEntityFields.Task.PROJECT].stringValue())

            // Batch Move under a project section + single Undo, then No Section + single Undo
            val heading = h.tasks.createHeading(title = "Phase 1", project = targetProject.id)
            DesktopSelectionBatch.move(
                controller.currentIds,
                DesktopLocation.Section(targetProject.id, heading.id),
                h.store,
                h.tasks,
                h.undo,
            )
            assertEquals(heading.id, checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).fields[RegistryEntityFields.Task.HEADING].stringValue())
            assertEquals(heading.id, checkNotNull(h.store.record(RegistryEntityNames.TASK, t2.id)).fields[RegistryEntityFields.Task.HEADING].stringValue())
            // No Section clears the heading while keeping the tasks in the project
            DesktopSelectionBatch.move(
                controller.currentIds,
                DesktopLocation.Project(targetProject.id),
                h.store,
                h.tasks,
                h.undo,
            )
            assertEquals(targetProject.id, checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).fields[RegistryEntityFields.Task.PROJECT].stringValue())
            assertNull(checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).fields[RegistryEntityFields.Task.HEADING].stringValue())
            assertNull(checkNotNull(h.store.record(RegistryEntityNames.TASK, t2.id)).fields[RegistryEntityFields.Task.HEADING].stringValue())
            // Undo No Section -> back under heading; undo heading -> unsectioned; undo project -> unfiled
            assertTrue(h.undo.undo(h.tasks))
            assertEquals(heading.id, checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).fields[RegistryEntityFields.Task.HEADING].stringValue())
            assertTrue(h.undo.undo(h.tasks))
            assertNull(checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).fields[RegistryEntityFields.Task.HEADING].stringValue())
            assertTrue(h.undo.undo(h.tasks))
            assertNull(checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).fields[RegistryEntityFields.Task.PROJECT].stringValue())

            // Batch Complete + single Undo
            DesktopSelectionBatch.complete(controller.currentIds, h.store, h.tasks, h.undo)
            assertEquals(TaskStatus.DONE, checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).asTaskRecord().status)
            assertEquals(TaskStatus.DONE, checkNotNull(h.store.record(RegistryEntityNames.TASK, t2.id)).asTaskRecord().status)
            assertTrue(h.undo.undo(h.tasks))
            assertEquals(TaskStatus.OPEN, checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).asTaskRecord().status)
            assertEquals(TaskStatus.OPEN, checkNotNull(h.store.record(RegistryEntityNames.TASK, t2.id)).asTaskRecord().status)

            // Mark tasks remoteKnown before delete so soft-delete keeps them in Recently Deleted, then undo in one step
            val pending = h.store.claimPendingOperations(100, h.clock.now())
            h.store.applyPushResults(
                pending.map { SyncOperationResult(it.operation.clientOpId, SyncResultStatus.APPLIED, revision = 1L) },
                h.clock.now(),
            )
            DesktopSelectionBatch.delete(controller.currentIds, h.store, h.tasks, h.undo)
            assertNotNull(checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).deletedAt)
            assertNotNull(checkNotNull(h.store.record(RegistryEntityNames.TASK, t2.id)).deletedAt)
            assertTrue(h.undo.undo(h.tasks))
            assertNull(checkNotNull(h.store.record(RegistryEntityNames.TASK, t1.id)).deletedAt)
            assertNull(checkNotNull(h.store.record(RegistryEntityNames.TASK, t2.id)).deletedAt)

            controller.toggleSelectAll(visible.map(TaskListItem::id))
            // Both were selected, calling toggleSelectAll clears selection
            assertFalse(controller.isActive)
        }
    }

    @Test
    fun placeNotesChecklistToggleAndDeletePromptModel() = runBlocking {
        newHarness().use { h ->
            val area = h.entities.create(RegistryEntityNames.AREA, mapOf(RegistryEntityFields.Area.TITLE to JsonValue.StringValue("Home")))
            val project = DesktopProjectChecklist.createProjectOrChecklist(
                store = h.store,
                entityMutator = h.entities,
                clock = h.clock,
                title = "Groceries",
                areaId = area.id,
                checklistMode = RegistryEntityEnums.ChecklistMode.PLAIN,
            )
            assertTrue(DesktopProjectChecklist.isChecklist(project))

            val regular = DesktopProjectChecklist.createProjectOrChecklist(
                store = h.store,
                entityMutator = h.entities,
                clock = h.clock,
                title = "Renovation",
                areaId = area.id,
                checklistMode = null,
            )
            assertFalse(DesktopProjectChecklist.isChecklist(regular))

            // Convert regular project via Use as Checklist, then toggle back
            val converted = checkNotNull(DesktopProjectChecklist.useAsChecklist(h.entities, regular.id))
            assertTrue(DesktopProjectChecklist.isChecklist(converted))
            val reverted = checkNotNull(DesktopProjectChecklist.toggleProjectChecklistMode(h.store, h.entities, regular.id))
            assertFalse(DesktopProjectChecklist.isChecklist(reverted))

            // Checklist item toggle clears occurrence date and moves item to checked
            val item = h.tasks.create("Milk", project = project.id, today = true)
            val checked = checkNotNull(DesktopProjectChecklist.toggleItem(h.tasks, item.id))
            assertEquals(TaskStatus.CHECKLIST_CHECKED, checked.status)
            assertFalse(checked.fields[RegistryEntityFields.Task.TODAY].booleanValue() == true)

            val layout = DesktopProjectChecklist.layout(h.store.records(RegistryEntityNames.TASK).filter {
                it.fields[RegistryEntityFields.Task.PROJECT].stringValue() == project.id
            })
            assertEquals(listOf(item.id), layout.checked)

            // Save & read notes + preview truncation
            val markdown = "# Header\n- [ ] Item 1\n- [x] Item 2\n> Note quote\nBody line"
            DesktopPlaceNotes.saveNotes(h.entities, DesktopLocation.Area(area.id), markdown)
            DesktopPlaceNotes.saveNotes(h.entities, DesktopLocation.Project(project.id), "Short project brief")
            val areaRecords = h.store.records(RegistryEntityNames.AREA)
            val projectRecords = h.store.records(RegistryEntityNames.PROJECT)
            assertEquals(markdown, DesktopPlaceNotes.readNotes(DesktopLocation.Area(area.id), areaRecords, projectRecords))
            assertEquals("Short project brief", DesktopPlaceNotes.readNotes(DesktopLocation.Project(project.id), areaRecords, projectRecords))

            val (preview, hasMore) = DesktopPlaceNotes.preview(markdown, maxLines = 3)
            assertEquals(3, preview.size)
            assertTrue(hasMore)
            assertTrue(preview[0] is NotesPreviewLine.Heading)
            assertTrue(preview[1] is NotesPreviewLine.Item)

            // Agent notes proposal on Project & Area: Accept merges brief & keeps ## Log, Reject clears, Undo restores
            val proposalJson = JsonValue.ObjectValue(
                linkedMapOf(
                    "body" to JsonValue.StringValue("Updated project brief"),
                    "agent" to JsonValue.StringValue("Claude Code"),
                    "at" to JsonValue.StringValue("2026-12-31T10:00:00Z"),
                    "why" to JsonValue.StringValue("Summarized decisions"),
                ),
            )
            DesktopPlaceNotes.saveNotes(h.entities, DesktopLocation.Project(regular.id), "Old brief\n\n## Log\n### 2026-12-30 · Claude\nKept")
            h.entities.update(
                RegistryEntityNames.PROJECT,
                regular.id,
                mapOf(RegistryEntityFields.Project.NOTES_PROPOSAL to proposalJson),
            )
            val acceptedProject = checkNotNull(
                DesktopPlaceNotes.acceptProposal(h.store, h.entities, h.undo, DesktopLocation.Project(regular.id)),
            )
            assertEquals(
                "Updated project brief\n\n## Log\n### 2026-12-30 · Claude\nKept",
                DesktopPlaceNotes.readNotes(acceptedProject),
            )
            assertNull(DesktopPlaceNotes.readProposal(acceptedProject))
            assertTrue(h.undo.undo(h.tasks, entityMutator = h.entities))
            val restoredProject = checkNotNull(h.store.record(RegistryEntityNames.PROJECT, regular.id))
            assertEquals("Old brief\n\n## Log\n### 2026-12-30 · Claude\nKept", DesktopPlaceNotes.readNotes(restoredProject))
            assertEquals("Updated project brief", DesktopPlaceNotes.readProposal(restoredProject)?.body)

            h.entities.update(
                RegistryEntityNames.AREA,
                area.id,
                mapOf(RegistryEntityFields.Area.NOTES_PROPOSAL to proposalJson),
            )
            val rejectedArea = checkNotNull(
                DesktopPlaceNotes.rejectProposal(h.store, h.entities, h.undo, DesktopLocation.Area(area.id)),
            )
            assertNull(DesktopPlaceNotes.readProposal(rejectedArea))
            assertTrue(h.undo.undo(h.tasks, entityMutator = h.entities))
            assertEquals(
                "Updated project brief",
                DesktopPlaceNotes.readProposal(checkNotNull(h.store.record(RegistryEntityNames.AREA, area.id)))?.body,
            )

            // Rename, move project to no-area, mark done, cancel
            assertTrue(DesktopPlaceActions.renamePlace(h.entities, h.tasks, DesktopLocation.Project(regular.id), "Kitchen"))
            assertEquals("Kitchen", checkNotNull(h.store.record(RegistryEntityNames.PROJECT, regular.id)).fields[RegistryEntityFields.Project.TITLE].stringValue())

            val unfiled = checkNotNull(DesktopPlaceActions.moveProjectToArea(h.entities, regular.id, null))
            assertNull(unfiled.fields[RegistryEntityFields.Project.AREA].stringValue())

            val doneProj = checkNotNull(DesktopPlaceActions.markProjectDone(h.entities, h.clock, regular.id))
            assertEquals(RegistryEntityEnums.ProjectStatus.DONE, doneProj.fields[RegistryEntityFields.Project.STATUS].stringValue())
            assertNotNull(doneProj.fields[RegistryEntityFields.Project.COMPLETED_AT].stringValue())

            val cancelledProj = checkNotNull(DesktopPlaceActions.cancelProject(h.entities, h.clock, project.id))
            assertEquals(RegistryEntityEnums.ProjectStatus.CANCELLED, cancelledProj.fields[RegistryEntityFields.Project.STATUS].stringValue())

            // Delete prompt resolution for all Area & Project variants
            val emptyAreaPrompt = DesktopPlaceActions.deleteAreaPrompt("Home", projectCount = 0, taskCount = 0, languageTag = "en")
            assertEquals("Delete “Home”?", emptyAreaPrompt.title)
            assertEquals("Delete", emptyAreaPrompt.confirmTitle)

            val tasksOnlyArea = DesktopPlaceActions.deleteAreaPrompt("Home", projectCount = 0, taskCount = 2, languageTag = "en")
            assertEquals("Delete “Home” and its 2 tasks?", tasksOnlyArea.title)

            val projectsOnlyArea = DesktopPlaceActions.deleteAreaPrompt("Home", projectCount = 1, taskCount = 0, languageTag = "en")
            assertEquals("Delete “Home” and its 1 project?", projectsOnlyArea.title)

            val fullArea = DesktopPlaceActions.deleteAreaPrompt("", projectCount = 2, taskCount = 3, languageTag = "en")
            assertEquals("Delete “Area”, its 2 projects and 3 tasks?", fullArea.title)

            val emptyProjPrompt = DesktopPlaceActions.deleteProjectPrompt("Kitchen", taskCount = 0, languageTag = "en")
            assertEquals("Delete “Kitchen”?", emptyProjPrompt.title)

            val projWithTasks = DesktopPlaceActions.deleteProjectPrompt("Kitchen", taskCount = 4, languageTag = "en")
            assertEquals("Delete “Kitchen” and its 4 tasks?", projWithTasks.title)

            val secPrompt = DesktopPlaceActions.deleteSectionPrompt("en")
            assertEquals("Delete this section?", secPrompt.title)
        }
    }

    @Test
    fun fadeSweepFilteringDueCheckAndActions() = runBlocking {
        // 2026-11-29 is a Sunday
        val sunday = Instant.parse("2026-11-29T12:00:00Z")
        newHarness(sunday).use { h ->
            val project = h.entities.create(
                RegistryEntityNames.PROJECT,
                mapOf(
                    RegistryEntityFields.Project.TITLE to JsonValue.StringValue("Backlog"),
                    RegistryEntityFields.Project.STATUS to JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.ACTIVE),
                ),
            )
            val oldFaded = h.tasks.create("Old faded", project = project.id)
            val newFaded = h.tasks.create("New faded")
            val active = h.tasks.create("Active task")

            val lastSweep = Instant.parse("2026-11-22T12:00:00Z")
            h.tasks.updateFields(oldFaded.id, mapOf(RegistryEntityFields.Task.FADED_AT to JsonValue.StringValue("2026-11-21T10:00:00Z")))
            h.tasks.updateFields(newFaded.id, mapOf(RegistryEntityFields.Task.FADED_AT to JsonValue.StringValue("2026-11-28T10:00:00Z")))

            val places = desktopPlaces(
                h.store.records(RegistryEntityNames.AREA),
                h.store.records(RegistryEntityNames.PROJECT),
                h.store.records(RegistryEntityNames.TASK),
            )
            val allFaded = DesktopFadeSweepRules.collectFadedItems(
                records = h.store.records(RegistryEntityNames.TASK),
                places = places,
                now = sunday,
                languageTag = "en",
            )
            assertEquals(listOf(oldFaded.id, newFaded.id), allFaded.map(DesktopFadeSweepItem::id))
            assertTrue(allFaded.none { it.id == active.id })
            assertTrue(allFaded.first().reason.contains("Backlog"))

            val currentSweep = DesktopFadeSweepRules.currentSweepItems(allFaded, lastSweepAt = lastSweep)
            assertEquals(listOf(newFaded.id), currentSweep.map(DesktopFadeSweepItem::id))

            assertTrue(
                DesktopFadeSweepRules.isSweepDue(
                    now = sunday,
                    lastSweepAt = lastSweep,
                    dismissedWeek = null,
                    fadedDates = allFaded.mapNotNull(DesktopFadeSweepItem::fadedAt),
                    zoneId = ZoneOffset.UTC,
                ),
            )
            // Not due on Monday
            assertFalse(
                DesktopFadeSweepRules.isSweepDue(
                    now = Instant.parse("2026-11-30T12:00:00Z"),
                    lastSweepAt = lastSweep,
                    dismissedWeek = null,
                    fadedDates = allFaded.mapNotNull(DesktopFadeSweepItem::fadedAt),
                    zoneId = ZoneOffset.UTC,
                ),
            )

            // Keep removes fadedAt; Let the rest go cancels remaining with dropReason = faded
            val kept = checkNotNull(DesktopFadeSweepMutator.keep(oldFaded.id, h.store, h.tasks, h.undo))
            assertNull(kept.fields[RegistryEntityFields.Task.FADED_AT].stringValue())

            val dropped = DesktopFadeSweepMutator.letRestGo(listOf(newFaded.id), h.store, h.tasks, h.undo)
            assertEquals(1, dropped.size)
            assertEquals(TaskStatus.CANCELLED, dropped.single().status)
            assertEquals("faded", dropped.single().fields[RegistryEntityFields.Task.DROP_REASON].stringValue())

            // Undo restores faded state of letRestGo
            assertTrue(h.undo.undo(h.tasks))
            assertEquals(TaskStatus.OPEN, checkNotNull(h.store.record(RegistryEntityNames.TASK, newFaded.id)).asTaskRecord().status)

            // Sweep completion & dismissal persistence
            DesktopFadeSweepMutator.markSweepCompleted(h.settingsMutator, sunday)
            assertEquals(sunday, DesktopFadeSweepMutator.lastSweepAt(h.settings))
            DesktopFadeSweepMutator.dismissSweepForCurrentWeek(h.settingsMutator, sunday, ZoneOffset.UTC)
            assertEquals(LocalDate.parse("2026-11-29"), DesktopFadeSweepMutator.dismissedSweepWeek(h.settings))
        }
    }
}
