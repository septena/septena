package app.septena.desktop

import app.cash.sqldelight.driver.jdbc.sqlite.JdbcSqliteDriver
import app.septena.core.BackupBundle
import app.septena.core.DayClock
import app.septena.core.DoSessionMutator
import app.septena.core.JsonValue
import app.septena.core.RegistryEntityMutator
import app.septena.core.TaskMutator
import app.septena.core.UuidTaskIdGenerator
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.stringValue
import app.septena.store.SqlDelightTaskStore
import app.septena.store.db.SeptenaDatabase
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Properties

class DesktopDataAndSettingsTest {
    private val tempDir = Files.createTempDirectory("septena-desktop-data-settings-test-")
    private val drivers = mutableListOf<JdbcSqliteDriver>()

    private fun openInMemoryStore(): SqlDelightTaskStore {
        val driver = JdbcSqliteDriver(JdbcSqliteDriver.IN_MEMORY, Properties(), SeptenaDatabase.Schema)
        drivers += driver
        return SqlDelightTaskStore(SeptenaDatabase(driver))
    }

    private class FixedClock(
        private val instant: Instant = Instant.parse("2026-12-06T12:00:00Z"),
    ) : DayClock {
        override fun now(): Instant = instant
        override fun today(): LocalDate = LocalDate.ofInstant(instant, ZoneOffset.UTC)
    }

    @After
    fun cleanUp() {
        drivers.forEach { it.close() }
        drivers.clear()
        tempDir.toFile().deleteRecursively()
    }

    @Test
    fun exportJsonMarkdownAndCsvAndImportRoundTrip() = runBlocking {
        val clock = FixedClock()
        val sourceStore = openInMemoryStore()
        val ids = UuidTaskIdGenerator()
        val entities = RegistryEntityMutator(sourceStore, clock, ids)
        val tasks = TaskMutator(sourceStore, clock, ids, sourceClient = "Septena Desktop")
        val doSessions = DoSessionMutator(sourceStore, clock, ids)

        val area = entities.create(
            RegistryEntityNames.AREA,
            mapOf(RegistryEntityFields.Area.TITLE to JsonValue.StringValue("Work")),
        )
        val project = entities.create(
            RegistryEntityNames.PROJECT,
            mapOf(
                RegistryEntityFields.Project.TITLE to JsonValue.StringValue("Launch"),
                RegistryEntityFields.Project.STATUS to JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.ACTIVE),
                RegistryEntityFields.Project.AREA to JsonValue.StringValue(area.id),
                RegistryEntityFields.Project.NOTES to JsonValue.StringValue("Ship checklist"),
            ),
        )
        val tag = entities.create(
            RegistryEntityNames.TAG,
            mapOf(RegistryEntityFields.Tag.NAME to JsonValue.StringValue("urgent")),
        )
        val openTask = tasks.create(
            title = "Write release notes",
            notes = "Cover desktop settings",
            project = project.id,
            today = true,
            scheduled = "2026-12-06",
            deadline = "2026-12-10",
        )
        tasks.setStarred(openTask.id, true)
        tasks.setTags(openTask.id, listOf(tag.id))

        val doneTask = tasks.create(title = "Verify build", area = area.id)
        tasks.complete(doneTask.id)

        entities.create(
            RegistryEntityNames.CHECKLIST_ITEM,
            mapOf(
                RegistryEntityFields.ChecklistItem.TASK_ID to JsonValue.StringValue(openTask.id),
                RegistryEntityFields.ChecklistItem.TITLE to JsonValue.StringValue("Check shortcuts"),
                RegistryEntityFields.ChecklistItem.CHECKED to JsonValue.BooleanValue(true),
            ),
        )
        doSessions.importEnded(
            id = "do-imported-1",
            fields = mapOf(
                RegistryEntityFields.DoSession.TASK_ID to JsonValue.StringValue(openTask.id),
                RegistryEntityFields.DoSession.STARTED_AT to JsonValue.StringValue("2026-12-06T10:00:00.000Z"),
                RegistryEntityFields.DoSession.ENDED_AT to JsonValue.StringValue("2026-12-06T10:25:00.000Z"),
                RegistryEntityFields.DoSession.EXIT to JsonValue.StringValue(RegistryEntityEnums.DoExit.DONE),
                RegistryEntityFields.DoSession.LAPSED to JsonValue.BooleanValue(false),
            ),
        )

        val now = clock.now()
        val json = DesktopTransferFormat.JSON.export(sourceStore, now, appVersion = "1.2.3")
        val markdown = DesktopTransferFormat.MARKDOWN.export(sourceStore, now)
        val csv = DesktopTransferFormat.CSV.export(sourceStore, now)

        assertTrue(markdown.contains("# Septena Tasks"))
        assertTrue(markdown.contains("## Launch"))
        assertTrue(markdown.contains("## Work"))
        assertTrue(markdown.contains("- [ ] Write release notes (when:2026-12-06 due:2026-12-10)"))
        assertTrue(markdown.contains("- [x] Verify build"))
        assertTrue(csv.contains("id,title,status,area,project,today,scheduled,deadline,starred,notes"))
        assertTrue(csv.contains("Write release notes"))
        assertEquals("septena-tasks-2026-12-06.json", DesktopTransferFormat.JSON.fileName(now))
        assertEquals("septena-tasks-2026-12-06.md", DesktopTransferFormat.MARKDOWN.fileName(now))
        assertEquals("septena-tasks-2026-12-06.csv", DesktopTransferFormat.CSV.fileName(now))

        val preview = DesktopDataTransferCodec.parseEnvelope(json).getOrThrow()
        assertEquals(1, preview.version)
        assertEquals("tasks", preview.section)
        assertEquals(1, preview.areaCount)
        assertEquals(1, preview.projectCount)
        assertEquals(2, preview.taskCount)
        assertEquals(1, preview.tagCount)
        assertEquals(1, preview.checklistItemCount)
        assertEquals(1, preview.doSessionCount)
        assertEquals(0, preview.skippedCount)

        val destStore = openInMemoryStore()
        val importedCount = DesktopDataTransferCodec.applyImport(destStore, preview, clock = clock)
        assertEquals(7, importedCount)

        val destAreas = destStore.records(RegistryEntityNames.AREA)
        val destProjects = destStore.records(RegistryEntityNames.PROJECT)
        val destTags = destStore.records(RegistryEntityNames.TAG)
        val destTasks = destStore.records(RegistryEntityNames.TASK)
        val destChecklist = destStore.records(RegistryEntityNames.CHECKLIST_ITEM)
        val destDos = destStore.records(RegistryEntityNames.DO_SESSION)

        assertEquals(1, destAreas.size)
        assertEquals("Work", destAreas.single().fields[RegistryEntityFields.Area.TITLE].stringValue())
        assertEquals(1, destProjects.size)
        assertEquals("Launch", destProjects.single().fields[RegistryEntityFields.Project.TITLE].stringValue())
        assertEquals(destAreas.single().id, destProjects.single().fields[RegistryEntityFields.Project.AREA].stringValue())
        assertEquals(1, destTags.size)
        assertEquals("urgent", destTags.single().fields[RegistryEntityFields.Tag.NAME].stringValue())
        assertEquals(2, destTasks.size)
        assertEquals(1, destChecklist.size)
        assertEquals("Check shortcuts", destChecklist.single().fields[RegistryEntityFields.ChecklistItem.TITLE].stringValue())
        assertEquals(1, destDos.size)

        val reimportedOpen = destTasks.first {
            it.fields[RegistryEntityFields.Task.TITLE].stringValue() == "Write release notes"
        }
        assertEquals(true, reimportedOpen.fields[RegistryEntityFields.Task.STARRED].booleanValue())
        assertEquals(destProjects.single().id, reimportedOpen.fields[RegistryEntityFields.Task.PROJECT].stringValue())
        val reimportedDone = destTasks.first {
            it.fields[RegistryEntityFields.Task.TITLE].stringValue() == "Verify build"
        }
        assertEquals(RegistryEntityEnums.TaskStatus.DONE, reimportedDone.fields[RegistryEntityFields.Task.STATUS].stringValue())

        // Re-importing the same envelope into the source store skips every existing area/project/tag/task/checklist/doSession.
        val sourceReimport = DesktopDataTransferCodec.applyImport(sourceStore, preview, clock = clock)
        assertEquals(0, sourceReimport)
    }

    @Test
    fun aLinkAndATagComeBackWithTheirIdsOnce() = runBlocking {
        val store = openInMemoryStore()
        val clock = FixedClock()
        val backup = """{"septena_export_version":1,"section":"tasks","tables":{
            "tag":[{"id":"tg1","name":"Errand","color":"yuzu","position":2}],
            "task":[{"id":"t1","title":"Task","tags":["tg1"]}],
            "task_ref":[
              {"id":"r1","taskID":"t1","key":"url:https://example.com/a","kind":"url","role":"from","position":1,"snapshot":{"title":"A"}},
              {"id":"r2","taskID":"gone","key":"url:https://example.com/b"}]}}"""
        suspend fun restore(): Int = DesktopDataTransferCodec.applyImport(
            store, DesktopDataTransferCodec.parseEnvelope(backup).getOrThrow(), clock,
        )
        suspend fun rows() = listOf(RegistryEntityNames.TAG, RegistryEntityNames.TASK, RegistryEntityNames.TASK_REF)
            .flatMap { store.records(it) }

        assertEquals("tag, task and link", 3, restore())
        val ref = store.record(RegistryEntityNames.TASK_REF, "r1")!!
        assertEquals("t1", ref.fields["taskId"].stringValue())
        assertEquals("from", ref.fields["role"].stringValue())
        assertEquals("the tag keeps the backup id", "Errand", store.record(RegistryEntityNames.TAG, "tg1")!!.fields["name"].stringValue())
        assertEquals(null, store.record(RegistryEntityNames.TASK_REF, "r2"))
        val firstRows = rows()

        assertEquals(0, restore())
        assertEquals(firstRows, rows())
    }

    @Test
    fun parseEnvelopeRejectsInvalidAndFutureVersionsAndCountsSkippedTables() {
        assertTrue(DesktopDataTransferCodec.parseEnvelope("not json").isFailure)
        assertTrue(DesktopDataTransferCodec.parseEnvelope("{}").isFailure)
        assertTrue(
            DesktopDataTransferCodec.parseEnvelope(
                """{"septena_export_version":99,"section":"tasks","tables":{}}""",
            ).isFailure,
        )

        val preview = DesktopDataTransferCodec.parseEnvelope(
            """{"septena_export_version":1,"section":"tasks","tables":{"task":[{"id":"t1","title":"A"}],"custom_extra":[{"x":1},{"x":2}]}}""",
        ).getOrThrow()
        assertEquals(1, preview.taskCount)
        assertEquals(2, preview.skippedCount)
    }

    @Test
    fun aSecondRestoreOfAnExportZipAddsNothing() = runBlocking {
        // The fixture web, Apple and Android read too.
        val fixture = generateSequence(Path.of("").toAbsolutePath()) { it.parent }
            .map { it.resolve("web/test/fixtures/export-bundle.zip") }
            .first(Files::isRegularFile)
        val store = openInMemoryStore()
        val clock = FixedClock()
        val root = tempDir.resolve("attachments")
        val attachments = DesktopTaskAttachmentStore(root, store, RegistryEntityMutator(store, clock, UuidTaskIdGenerator()), clock)
        suspend fun restore(): Int = DesktopDataTransferCodec.applyImport(
            store, DesktopDataTransferCodec.parseFile(fixture).getOrThrow(), clock, attachments = attachments,
        )
        suspend fun rows() = listOf(
            RegistryEntityNames.AREA, RegistryEntityNames.TASK, RegistryEntityNames.CHECKLIST_ITEM, RegistryEntityNames.ATTACHMENT,
        ).flatMap { store.records(it) }
        fun files() = Files.walk(root).use { paths ->
            paths.filter(Files::isRegularFile).map { it to Files.getLastModifiedTime(it) }.toList()
        }

        assertEquals("area, task, step and attachment", 4, restore())
        val firstRows = rows()
        val firstFiles = files()
        assertEquals(4, firstRows.size)
        assertEquals("septena\n".repeat(50), Files.readString(firstFiles.single().first))

        assertEquals(0, restore())
        assertEquals(firstRows, rows())
        assertEquals(firstFiles, files())
        assertTrue("the user's own file stays", Files.exists(fixture))
    }

    @Test
    fun parseFileRefusesADamagedZipWithRegistryCopy() {
        val zip = tempDir.resolve("damaged.zip")
        Files.writeString(zip, "PK, then no archive")
        val failure = DesktopDataTransferCodec.parseFile(zip).exceptionOrNull() as BackupBundle.Failure
        val english = settingsCopy("backup_import", failure.copyId, "en")
        assertEquals("That .zip file is damaged or not supported.", english)
        assertTrue(settingsCopy("backup_import", failure.copyId, "nl") != english)
    }

    @Test
    fun betaFeedbackButtonPreferenceDefaultsOnAndRoundTrips() {
        val store = DesktopPreferencesStore(tempDir.resolve("beta-prefs.properties"))
        assertTrue(store.load().betaFeedbackButton)
        store.save(DesktopPreferences(betaFeedbackButton = false))
        assertFalse(store.load().betaFeedbackButton)
        store.save(DesktopPreferences(betaFeedbackButton = true))
        assertTrue(store.load().betaFeedbackButton)
    }

    @Test
    fun keyboardShortcutsCatalogueReadsRegistryWithCtrlChords() {
        val groups = DesktopShortcutsCatalogue.groups(languageTag = "en")
        assertTrue(groups.any { it.id == "general" })
        assertTrue(groups.any { it.id == "taskList" })
        assertTrue(groups.any { it.id == "textSize" })

        val allItems = groups.flatMap { it.items }
        assertTrue(allItems.none { it.actionId == RegistryActionIds.APP_QUICK_ADD })

        val newTask = allItems.first { it.actionId == RegistryActionIds.APP_NEW_TASK }
        assertEquals("Ctrl+N", newTask.shortcut)

        val toggleSidebar = allItems.first { it.actionId == RegistryActionIds.APP_TOGGLE_SIDEBAR }
        assertEquals("Ctrl+S", toggleSidebar.shortcut)

        val startDo = allItems.first { it.actionId == RegistryActionIds.TASK_DO }
        assertEquals("Ctrl+J", startDo.shortcut)

        val textIncrease = allItems.first { it.actionId == RegistryActionIds.APP_TEXT_SIZE_INCREASE }
        assertEquals("Ctrl++", textIncrease.shortcut)
    }
}
