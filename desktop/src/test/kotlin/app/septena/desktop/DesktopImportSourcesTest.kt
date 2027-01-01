package app.septena.desktop

import app.cash.sqldelight.driver.jdbc.sqlite.JdbcSqliteDriver
import app.septena.core.DayClock
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.importing.ImportBatchState
import app.septena.core.importing.ImportEntity
import app.septena.core.importing.ImportEntityCounts
import app.septena.core.importing.ImportException
import app.septena.core.importing.ImportFillRecord
import app.septena.core.importing.ImportOptions
import app.septena.core.importing.ImportPlanner
import app.septena.core.importing.ImportReadRequest
import app.septena.core.importing.ImportSourceCatalog
import app.septena.core.importing.ImportSourceState
import app.septena.core.importing.TodoistImportException
import app.septena.core.importing.TodoistImportSource
import app.septena.core.stringValue
import app.septena.desktop.platform.ClientIdentity
import app.septena.store.SqlDelightTaskStore
import app.septena.store.db.SeptenaDatabase
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Properties

class DesktopImportSourcesTest {
    private val tempDir = Files.createTempDirectory("septena-desktop-import-test-")
    private val drivers = mutableListOf<JdbcSqliteDriver>()

    private class FixedClock(
        private val instant: Instant = Instant.parse("2027-01-01T10:00:00Z"),
    ) : DayClock {
        override fun now(): Instant = instant
        override fun today(): LocalDate = LocalDate.ofInstant(instant, ZoneOffset.UTC)
    }

    private fun openWorkspace(subDir: String): DesktopTaskWorkspace {
        val driver = JdbcSqliteDriver(JdbcSqliteDriver.IN_MEMORY, Properties(), SeptenaDatabase.Schema)
        drivers += driver
        val sqlStore = SqlDelightTaskStore(SeptenaDatabase(driver))
        val root = tempDir.resolve(subDir)
        return DesktopTaskWorkspace(
            store = sqlStore,
            activeTasks = { sqlStore.activeTasks() },
            clock = FixedClock(),
            identity = ClientIdentity(RegistryPlatformIds.WINDOWS, "septena-windows", "Septena Windows"),
            attachmentRoot = root.resolve("attachments"),
            importLedgerRoot = root.resolve("imports"),
        )
    }

    private fun sampleTodoistSyncPayload(): String = """
        {
          "user": { "email": "alex@example.com" },
          "projects": [
            { "id": "p_inbox", "name": "Inbox", "inbox_project": true, "child_order": 0 },
            { "id": "p_work", "name": "Work", "parent_id": null, "child_order": 1 },
            { "id": "p_launch", "name": "Launch", "parent_id": "p_work", "child_order": 1 }
          ],
          "sections": [
            { "id": "s_prep", "project_id": "p_launch", "name": "Prep", "section_order": 1 }
          ],
          "items": [
            {
              "id": "i_notes",
              "project_id": "p_launch",
              "section_id": "s_prep",
              "content": "Write desktop release notes",
              "description": "Cover Windows and Linux",
              "priority": 4,
              "labels": ["release"],
              "due": { "date": "2027-01-05", "string": "every week", "is_recurring": true },
              "child_order": 1
            },
            {
              "id": "i_inbox",
              "project_id": "p_inbox",
              "content": "Check installer checksum",
              "priority": 1,
              "child_order": 2
            }
          ],
          "notes": [],
          "reminders": []
        }
    """.trimIndent()

    @After
    fun cleanUp() {
        drivers.forEach { it.close() }
        drivers.clear()
        tempDir.toFile().deleteRecursively()
    }

    @Test
    fun catalogShipsTodoistAndOmitsAppleOnlySourcesOnWindowsAndLinux() {
        for (platform in listOf(RegistryPlatformIds.WINDOWS, RegistryPlatformIds.LINUX)) {
            val sources = ImportSourceCatalog.all(platform, "en")
            val byId = sources.associateBy { it.id }

            val todoist = byId[TodoistImportSource.ID]
            assertNotNull("Todoist should appear on $platform", todoist)
            assertEquals(ImportSourceState.AVAILABLE, todoist!!.state)
            assertTrue("Todoist should open flow on $platform", ImportSourceCatalog.opensFlow(todoist))
            assertFalse(todoist.detail.isNullOrBlank())

            assertNull("Things is Apple-only and omitted on $platform", byId["things"])
            assertNull("Apple Reminders is Apple-only and omitted on $platform", byId["reminders"])

            val ticktick = byId["ticktick"]
            assertNotNull("Planned sources stay listed on $platform", ticktick)
            assertEquals(ImportSourceState.PLANNED, ticktick!!.state)
            assertFalse(ImportSourceCatalog.opensFlow(ticktick))
        }
    }

    @Test
    fun todoistImportWritesStoreLedgerDeduplicatesAndSingleStepUndoes() = runBlocking {
        val workspace = openWorkspace("single-step-undo")
        var receivedToken: String? = null
        val source = TodoistImportSource { _, token, _ ->
            receivedToken = token
            200 to sampleTodoistSyncPayload()
        }

        val bundle = source.read(ImportReadRequest(token = "test-personal-token"))
        assertEquals("test-personal-token", receivedToken)

        val existingBefore = workspace.importExisting()
        val plan = ImportPlanner.plan(bundle, existingBefore, ImportOptions())
        assertTrue(plan.hasWork)
        assertEquals(1, plan.report.counts[ImportEntity.AREA]?.create)
        assertEquals(1, plan.report.counts[ImportEntity.PROJECT]?.create)
        assertEquals(1, plan.report.counts[ImportEntity.HEADING]?.create)
        assertEquals(2, plan.report.counts[ImportEntity.TASK]?.create)

        var lastProgress = 0.0
        val batch = workspace.applyImportPlan(plan) { lastProgress = it }
        assertEquals(ImportBatchState.APPLIED, batch.state)
        assertEquals(1.0, lastProgress, 0.0001)
        assertEquals(1, workspace.pastImportBatches().size)
        assertEquals(batch.id, workspace.loadImportBatch(batch.id).id)

        val tasks = workspace.taskStore.records(RegistryEntityNames.TASK).filter { it.deletedAt == null }
        val releaseTask = tasks.first {
            it.fields[RegistryEntityFields.Task.TITLE].stringValue() == "Write desktop release notes"
        }
        assertEquals(true, releaseTask.fields[RegistryEntityFields.Task.STARRED].booleanValue())
        assertEquals("2027-01-05", releaseTask.fields[RegistryEntityFields.Task.SCHEDULED].stringValue())
        assertEquals("week", releaseTask.fields[RegistryEntityFields.Task.RECURRENCE_UNIT].stringValue())
        assertEquals("import:todoist", releaseTask.fields[RegistryEntityFields.Task.SOURCE].stringValue())

        val tags = workspace.taskStore.records(RegistryEntityNames.TAG).filter { it.deletedAt == null }
        assertEquals(listOf("release"), tags.map { it.fields[RegistryEntityFields.Tag.NAME].stringValue() })

        // Re-planning the same bundle sees every row as already imported.
        val secondPlan = ImportPlanner.plan(bundle, workspace.importExisting(), ImportOptions())
        assertFalse(secondPlan.hasWork)
        assertEquals(2, secondPlan.report.counts[ImportEntity.TASK]?.alreadyImported)

        // Single-step workspace undo removes every imported task, heading, project, and area in one shot.
        assertTrue(workspace.undoState.value.canUndo)
        assertTrue(workspace.undo())
        assertTrue(workspace.taskStore.records(RegistryEntityNames.TASK).none { it.deletedAt == null })
        assertTrue(workspace.taskStore.records(RegistryEntityNames.PROJECT).none { it.deletedAt == null })
        assertTrue(workspace.taskStore.records(RegistryEntityNames.AREA).none { it.deletedAt == null })
    }

    @Test
    fun ledgerUndoDeletesUntouchedRowsAndKeepsEditedTasksAndNonEmptyContainers() = runBlocking {
        val workspace = openWorkspace("ledger-undo")
        val source = TodoistImportSource { _, _, _ -> 200 to sampleTodoistSyncPayload() }
        val bundle = source.read(ImportReadRequest(token = "token-2"))
        val plan = ImportPlanner.plan(bundle, workspace.importExisting(), ImportOptions())
        val batch = workspace.applyImportPlan(plan)

        val liveTasks = workspace.taskStore.records(RegistryEntityNames.TASK).filter {
            it.deletedAt == null &&
                it.fields[RegistryEntityFields.Task.KIND].stringValue() != RegistryEntityEnums.TaskKind.HEADING
        }
        val inboxTask = liveTasks.first {
            it.fields[RegistryEntityFields.Task.TITLE].stringValue() == "Check installer checksum"
        }
        val untouchedTask = liveTasks.first {
            it.fields[RegistryEntityFields.Task.TITLE].stringValue() == "Write desktop release notes"
        }
        val projectId = workspace.taskStore.records(RegistryEntityNames.PROJECT)
            .first { it.deletedAt == null }.id

        // Edit one imported task and add the user's own task into the imported project.
        workspace.rename(inboxTask.id, "Check signed installer checksum")
        workspace.add("User's own follow-up", DesktopLocation.Project(projectId))

        val undoResult = workspace.undoImportBatch(batch.id)
        assertEquals("Untouched task + heading removed", 2, undoResult.deleted)
        assertEquals("Edited task kept", 1, undoResult.keptEdited)
        assertEquals("Project + parent area kept because project holds user's task", 2, undoResult.keptNonEmpty)

        val updatedBatch = workspace.loadImportBatch(batch.id)
        assertEquals(ImportBatchState.UNDONE, updatedBatch.state)
        assertEquals(3, updatedBatch.keptOnUndo?.size)

        val editedRow = workspace.task(inboxTask.id)
        assertNotNull(editedRow)
        assertNull("Edited task must remain live", editedRow!!.deletedAt)

        val untouchedRow = workspace.task(untouchedTask.id)
        assertTrue(
            "Untouched imported task is deleted (or dropped when never synced)",
            untouchedRow == null || untouchedRow.deletedAt != null,
        )

        val stateLine = desktopImportStateLine(updatedBatch, undoResult, "en")
        assertNotNull(stateLine)
        assertTrue(stateLine!!.contains("2"))
        assertTrue(stateLine.contains("3"))
    }

    @Test
    fun registryCopyResolvesImportErrorsCountsAndFillSummary() {
        assertEquals(
            "Paste your API token first.",
            describeDesktopImportError(TodoistImportException.MissingToken(), "en"),
        )
        assertEquals(
            "That token was not accepted. Copy it again and try again.",
            describeDesktopImportError(TodoistImportException.TokenRefused(), "en"),
        )
        assertEquals(
            "Could not read the account (error 503). Try again later.",
            describeDesktopImportError(TodoistImportException.Http(503), "en"),
        )
        assertEquals(
            "There is nothing to import.",
            describeDesktopImportError(ImportException.EmptySource(), "en"),
        )
        assertEquals(
            "3 new, 1 matched to yours",
            desktopImportCountsLine(ImportEntityCounts(inSource = 4, create = 3, merge = 1), "en"),
        )
        assertEquals(
            "Nothing to add",
            desktopImportCountsLine(ImportEntityCounts(inSource = 0), "en"),
        )
        assertEquals(
            "Filled Checklists: 2, Tags: 1",
            desktopImportFillLine(ImportFillRecord(Instant.EPOCH, checklists = 2, tags = 1, stars = 0), "en"),
        )
    }
}
