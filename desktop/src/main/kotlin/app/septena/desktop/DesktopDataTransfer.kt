package app.septena.desktop

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.septena.core.BackupBundle
import app.septena.core.DayClock
import app.septena.core.DoSessionMutator
import app.septena.core.DoStamp
import app.septena.core.EntityTextLimits
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryEntityMutator
import app.septena.core.StatRow
import app.septena.core.SystemDayClock
import app.septena.core.TaskAddedVia
import app.septena.core.TaskExportCodec
import app.septena.core.TaskMutator
import app.septena.core.TaskStore
import app.septena.core.UserStats
import app.septena.core.UuidTaskIdGenerator
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.longValue
import app.septena.core.stringValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.awt.Desktop
import java.awt.FileDialog
import java.awt.Frame
import java.awt.Toolkit
import java.awt.datatransfer.StringSelection
import java.net.URI
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * Supported `data.import-export` formats on desktop (`TaskExportCodec`):
 * JSON backup, Markdown checklist, and CSV spreadsheet.
 */
internal enum class DesktopTransferFormat(val extension: String, val copyKey: String) {
    JSON("json", "Json"),
    MARKDOWN("md", "Markdown"),
    CSV("csv", "Csv");

    /** Serializes [store] in this format using [TaskExportCodec]. */
    suspend fun export(
        store: TaskStore,
        now: Instant = Instant.now(),
        appVersion: String = "0.1.0",
        statDays: List<StatRow> = emptyList(),
    ): String = when (this) {
        JSON -> TaskExportCodec.exportJson(store, now, appVersion = appVersion, statDays = statDays)
        MARKDOWN -> TaskExportCodec.exportMarkdown(store)
        CSV -> TaskExportCodec.exportCsv(store)
    }

    /** Suggested download filename (`septena-tasks-<UTC date>.<ext>`). */
    fun fileName(now: Instant = Instant.now()): String =
        "septena-tasks-${LocalDate.ofInstant(now, ZoneOffset.UTC)}.$extension"
}

/** Parsed preview of a `septena_export_version: 1` JSON backup. */
internal data class DesktopTransferPreview(
    val version: Int,
    val section: String,
    val areas: List<Map<String, JsonValue>>,
    val projects: List<Map<String, JsonValue>>,
    val tasks: List<Map<String, JsonValue>>,
    val tags: List<Map<String, JsonValue>>,
    val checklistItems: List<Map<String, JsonValue>>,
    /** Table `task_ref`: the links on a task. */
    val taskRefs: List<Map<String, JsonValue>> = emptyList(),
    val doSessions: List<Map<String, JsonValue>> = emptyList(),
    val statDays: List<StatRow>? = null,
    val skippedCount: Int = 0,
    /** The Export .zip the attachment bytes come from, if any. */
    val bundle: BackupBundle? = null,
) {
    val areaCount: Int get() = areas.size
    val projectCount: Int get() = projects.size
    val taskCount: Int get() = tasks.size
    val tagCount: Int get() = tags.size
    val checklistItemCount: Int get() = checklistItems.size
    val doSessionCount: Int get() = doSessions.size
    val supportedCount: Int
        get() = areaCount + projectCount + taskCount + tagCount + checklistItemCount + taskRefs.size + doSessionCount
}

/**
 * JSON backup parser and importer matching Android `TaskDataTransferCodec` (`data.import-export`).
 */
internal object DesktopDataTransferCodec {
    private val DAY_PATTERN = Regex("^\\d{4}-\\d{2}-\\d{2}$")
    private val TASK_REF_ROLES = setOf(
        RegistryEntityEnums.TaskRefRole.ABOUT,
        RegistryEntityEnums.TaskRefRole.FROM,
        RegistryEntityEnums.TaskRefRole.BLOCKED_BY,
        RegistryEntityEnums.TaskRefRole.FOLLOW_UP,
    )

    fun parseEnvelope(rawJson: String): Result<DesktopTransferPreview> = runCatching {
        val root = JsonValue.parse(rawJson) as? JsonValue.ObjectValue
            ?: error("Invalid JSON backup.")
        val version = (root.fields["septena_export_version"] as? JsonValue.IntegerValue)?.value?.toInt()
            ?: error("Missing Septena export version.")
        if (version < 1 || version > TaskExportCodec.ENVELOPE_VERSION.toInt()) {
            error("Unsupported export version $version.")
        }
        val section = root.fields["section"].stringValue()
            ?: error("Missing Septena export section.")
        val tables = (root.fields["tables"] as? JsonValue.ObjectValue)?.fields
            ?: error("Missing Septena export tables.")

        fun rowsOf(key: String): List<Map<String, JsonValue>> =
            (tables[key] as? JsonValue.ArrayValue)?.values.orEmpty()
                .mapNotNull { (it as? JsonValue.ObjectValue)?.fields }

        val supportedKeys = setOf(
            "area",
            "project",
            "task",
            "tag",
            "checklist_item",
            "task_ref",
            TaskExportCodec.DO_SESSION_TABLE,
            "task_attachment",
            TaskExportCodec.STAT_DAYS_TABLE,
        )
        val skipped = tables.entries
            .filter { it.key !in supportedKeys }
            .sumOf { (_, v) -> (v as? JsonValue.ArrayValue)?.values?.size ?: 0 }

        DesktopTransferPreview(
            version = version,
            section = section,
            areas = rowsOf("area"),
            projects = rowsOf("project"),
            tasks = rowsOf("task"),
            tags = rowsOf("tag"),
            checklistItems = rowsOf("checklist_item"),
            taskRefs = rowsOf("task_ref"),
            doSessions = rowsOf(TaskExportCodec.DO_SESSION_TABLE),
            statDays = tables[TaskExportCodec.STAT_DAYS_TABLE]?.let(UserStats::rows),
            skippedCount = skipped,
        )
    }

    /** A .json backup, or an Export .zip with its attachments. */
    fun parseFile(path: Path): Result<DesktopTransferPreview> = runCatching {
        val head = Files.newInputStream(path).use { it.readNBytes(2) }
        if (!BackupBundle.isZip(head)) {
            parseEnvelope(Files.readString(path, StandardCharsets.UTF_8)).getOrThrow()
        } else {
            val bundle = BackupBundle.read(path.toFile())
            parseEnvelope(bundle.json).getOrThrow().copy(bundle = bundle)
        }
    }

    /**
     * Imports areas, projects, tags, tasks, checklist items, and Do sessions into [store]
     * through the shared mutators so every row validates and syncs cleanly.
     */
    suspend fun applyImport(
        store: TaskStore,
        envelope: DesktopTransferPreview,
        clock: DayClock = SystemDayClock(),
        sourceClient: String = "Septena Desktop",
        signedIn: Boolean = false,
        replaceStatDays: (suspend (List<StatRow>) -> Unit)? = null,
        attachments: DesktopTaskAttachmentStore? = null,
    ): Int {
        val ids = UuidTaskIdGenerator()
        val entityMutator = RegistryEntityMutator(store, clock, ids)
        val taskMutator = TaskMutator(store, clock, ids, sourceClient = sourceClient)
        val doSessions = DoSessionMutator(store, clock, ids)

        var imported = 0
        val areaIdMap = linkedMapOf<String, String>()
        val existingAreas = store.records(RegistryEntityNames.AREA)
            .filter { it.deletedAt == null }
            .associateBy { it.fields[RegistryEntityFields.Area.TITLE].stringValue()?.lowercase().orEmpty() }

        for (row in envelope.areas) {
            val title = row["title"].stringValue()?.trim()?.takeIf(String::isNotEmpty) ?: continue
            val srcId = row["id"].stringValue()
            val match = existingAreas[title.lowercase()]
            val targetId = if (match != null) {
                match.id
            } else {
                val fields = linkedMapOf<String, JsonValue>(
                    RegistryEntityFields.Area.TITLE to JsonValue.StringValue(
                        EntityTextLimits.clampTitle(title),
                    ),
                )
                row["emoji"].stringValue()?.takeIf(String::isNotBlank)?.let {
                    fields[RegistryEntityFields.Area.EMOJI] = JsonValue.StringValue(it)
                }
                imported += 1
                entityMutator.create(RegistryEntityNames.AREA, fields).id
            }
            if (srcId != null) areaIdMap[srcId] = targetId
        }

        val projectIdMap = linkedMapOf<String, String>()
        val existingProjects = store.records(RegistryEntityNames.PROJECT)
            .filter { it.deletedAt == null }
            .associateBy { it.fields[RegistryEntityFields.Project.TITLE].stringValue()?.lowercase().orEmpty() }

        for (row in envelope.projects) {
            val title = row["title"].stringValue()?.trim()?.takeIf(String::isNotEmpty) ?: continue
            val srcId = row["id"].stringValue()
            val match = existingProjects[title.lowercase()]
            val targetId = if (match != null) {
                match.id
            } else {
                val status = row[RegistryEntityFields.Project.STATUS].stringValue()
                    ?.takeIf { it in RegistryEntityEnums.all.getValue("projectStatus") }
                    ?: RegistryEntityEnums.ProjectStatus.ACTIVE
                val fields = linkedMapOf<String, JsonValue>(
                    RegistryEntityFields.Project.TITLE to JsonValue.StringValue(
                        EntityTextLimits.clampTitle(title),
                    ),
                    RegistryEntityFields.Project.STATUS to JsonValue.StringValue(status),
                )
                row["area"].stringValue()?.let(areaIdMap::get)?.let {
                    fields[RegistryEntityFields.Project.AREA] = JsonValue.StringValue(it)
                }
                row["notes"].stringValue()?.takeIf(String::isNotBlank)?.let {
                    fields[RegistryEntityFields.Project.NOTES] = JsonValue.StringValue(
                        EntityTextLimits.clampNotes(it),
                    )
                }
                imported += 1
                entityMutator.create(RegistryEntityNames.PROJECT, fields).id
            }
            if (srcId != null) projectIdMap[srcId] = targetId
        }

        val tagIdMap = linkedMapOf<String, String>()
        // Tags keep the backup's id, so task.tags still point at them and a second restore adds none.
        // A live tag with that id, or with the same name, is reused (as Apple).
        val allTagIds = store.records(RegistryEntityNames.TAG).mapTo(HashSet()) { it.id }
        val liveTags = store.records(RegistryEntityNames.TAG).filter { it.deletedAt == null }
        val existingTagIds = liveTags.mapTo(HashSet()) { it.id }
        val existingTagsByName = liveTags
            .associateBy { it.fields[RegistryEntityFields.Tag.NAME].stringValue()?.lowercase().orEmpty() }
            .toMutableMap()

        for (row in envelope.tags) {
            val name = (row[RegistryEntityFields.Tag.NAME] ?: row["title"])
                .stringValue()?.trim()?.take(RegistryEntityLimits.TAG_NAME_MAX.toInt())
                ?.takeIf(String::isNotEmpty) ?: continue
            val srcId = row["id"].stringValue()?.takeIf(BackupBundle::isSafeId)
            val targetId = when {
                srcId != null && srcId in existingTagIds -> srcId
                existingTagsByName[name.lowercase()] != null -> existingTagsByName.getValue(name.lowercase()).id
                srcId != null && srcId in allTagIds -> continue // deleted on this device: stays deleted
                else -> {
                    val fields = linkedMapOf<String, JsonValue>(
                        RegistryEntityFields.Tag.NAME to JsonValue.StringValue(name),
                    )
                    row[RegistryEntityFields.Tag.COLOR].stringValue()?.takeIf(String::isNotBlank)?.let {
                        fields[RegistryEntityFields.Tag.COLOR] = JsonValue.StringValue(it.take(32))
                    }
                    when (val position = row[RegistryEntityFields.Tag.POSITION]) {
                        // The registry holds a whole number here.
                        is JsonValue.IntegerValue -> fields[RegistryEntityFields.Tag.POSITION] = position
                        is JsonValue.DecimalValue -> if (position.value.isFinite()) {
                            fields[RegistryEntityFields.Tag.POSITION] = JsonValue.IntegerValue(Math.round(position.value))
                        }
                        else -> Unit
                    }
                    imported += 1
                    entityMutator.create(RegistryEntityNames.TAG, fields, explicitId = srcId).also {
                        existingTagsByName[name.lowercase()] = it
                        existingTagIds += it.id
                    }.id
                }
            }
            row["id"].stringValue()?.let { tagIdMap[it] = targetId }
        }

        val taskIdMap = linkedMapOf<String, String>()
        val existingTaskIds = store.records(RegistryEntityNames.TASK).mapTo(HashSet()) { it.id }
        for (row in envelope.tasks) {
            val srcId = row["id"].stringValue()
            if (srcId != null && srcId in existingTaskIds) {
                taskIdMap[srcId] = srcId
                continue
            }
            val title = row["title"].stringValue()?.trim()?.takeIf(String::isNotEmpty) ?: continue
            val projId = row["project"].stringValue()?.let(projectIdMap::get)
            val areaId = if (projId == null) row["area"].stringValue()?.let(areaIdMap::get) else null
            val created = taskMutator.create(
                title = title,
                id = srcId?.takeIf(BackupBundle::isSafeId),
                notes = row["notes"].stringValue(),
                area = areaId,
                project = projId,
                today = row["today"].booleanValue() == true,
                scheduled = row["scheduled"].stringValue()?.takeIf { it.matches(DAY_PATTERN) },
                deadline = row["deadline"].stringValue()?.takeIf { it.matches(DAY_PATTERN) },
                addedVia = TaskAddedVia.IMPORT,
            )
            val mappedTags = (row[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)?.values.orEmpty()
                .mapNotNull { value ->
                    val rawTagId = value.stringValue() ?: return@mapNotNull null
                    tagIdMap[rawTagId] ?: rawTagId.takeIf { it in existingTagIds }
                }
                .distinct()
                .take(RegistryEntityLimits.MAX_TAGS_PER_TASK.toInt())
            if (mappedTags.isNotEmpty()) {
                taskMutator.setTags(created.id, mappedTags)
            }
            if (row["starred"].booleanValue() == true) {
                taskMutator.setStarred(created.id, true)
            }
            if (row["status"].stringValue() == RegistryEntityEnums.TaskStatus.DONE) {
                taskMutator.complete(created.id)
            }
            if (srcId != null) taskIdMap[srcId] = created.id
            imported += 1
        }

        val bundle = envelope.bundle
        if (bundle != null && attachments != null) {
            for (file in bundle.attachments) {
                val taskId = taskIdMap[file.taskId] ?: continue
                if (attachments.restore(file, taskId, bundle)) imported += 1
            }
        }

        val existingChecklistIds = store.records(RegistryEntityNames.CHECKLIST_ITEM).mapTo(HashSet()) { it.id }
        for (row in envelope.checklistItems) {
            val srcId = row["id"].stringValue()
            if (srcId != null && srcId in existingChecklistIds) continue
            val rawTaskId = (row[RegistryEntityFields.ChecklistItem.TASK_ID] ?: row["taskID"]).stringValue()
            val taskId = rawTaskId?.let(taskIdMap::get) ?: continue
            val title = row[RegistryEntityFields.ChecklistItem.TITLE].stringValue()
                ?.trim()?.let(EntityTextLimits::clampTitle)
                ?.takeIf(String::isNotEmpty) ?: continue
            val checked = row[RegistryEntityFields.ChecklistItem.CHECKED].booleanValue() == true
            val fields = linkedMapOf<String, JsonValue>(
                RegistryEntityFields.ChecklistItem.TASK_ID to JsonValue.StringValue(taskId),
                RegistryEntityFields.ChecklistItem.TITLE to JsonValue.StringValue(title),
                RegistryEntityFields.ChecklistItem.CHECKED to JsonValue.BooleanValue(checked),
            )
            when (val pos = row[RegistryEntityFields.ChecklistItem.POSITION]) {
                is JsonValue.IntegerValue -> fields[RegistryEntityFields.ChecklistItem.POSITION] = JsonValue.DecimalValue(pos.value.toDouble())
                is JsonValue.DecimalValue -> if (pos.value.isFinite()) fields[RegistryEntityFields.ChecklistItem.POSITION] = pos
                else -> Unit
            }
            // The backup's id, so a second restore adds no copy of the step.
            entityMutator.create(RegistryEntityNames.CHECKLIST_ITEM, fields, explicitId = srcId?.takeIf(BackupBundle::isSafeId))
            imported += 1
        }

        // Links keep the backup's id, so a second restore adds none. A link whose id or key is already
        // on the task stays as it is, and one for a task that is not here is left out (as Apple).
        val refs = store.records(RegistryEntityNames.TASK_REF)
        val existingRefIds = refs.mapTo(HashSet()) { it.id }
        val liveRefKeys = refs.filter { it.deletedAt == null }.mapNotNullTo(HashSet()) { r ->
            r.fields[RegistryEntityFields.TaskRef.TASK_ID].stringValue()?.let { it to r.fields[RegistryEntityFields.TaskRef.KEY].stringValue() }
        }
        val refCounts = refs.filter { it.deletedAt == null }
            .groupingBy { it.fields[RegistryEntityFields.TaskRef.TASK_ID].stringValue() }.eachCount().toMutableMap()
        for (row in envelope.taskRefs) {
            val srcId = row["id"].stringValue()?.takeIf(BackupBundle::isSafeId) ?: continue
            if (srcId in existingRefIds) continue
            val taskId = (row[RegistryEntityFields.TaskRef.TASK_ID] ?: row["taskID"]).stringValue()
                ?.let(taskIdMap::get) ?: continue
            val key = row[RegistryEntityFields.TaskRef.KEY].stringValue()?.takeIf(String::isNotBlank) ?: continue
            if ((taskId to key) in liveRefKeys) continue
            if ((refCounts[taskId] ?: 0) >= RegistryEntityLimits.MAX_REFS_PER_TASK.toInt()) continue
            val fields = linkedMapOf<String, JsonValue>(
                RegistryEntityFields.TaskRef.TASK_ID to JsonValue.StringValue(taskId),
                RegistryEntityFields.TaskRef.KEY to JsonValue.StringValue(key),
                RegistryEntityFields.TaskRef.ROLE to JsonValue.StringValue(
                    row[RegistryEntityFields.TaskRef.ROLE].stringValue()
                        ?.takeIf { it in TASK_REF_ROLES } ?: RegistryEntityEnums.TaskRefRole.ABOUT,
                ),
            )
            for (field in listOf(
                RegistryEntityFields.TaskRef.KIND,
                RegistryEntityFields.TaskRef.CREATED_BY,
                RegistryEntityFields.TaskRef.LAST_SEEN_AT,
                RegistryEntityFields.TaskRef.CREATED_AT,
            )) {
                row[field].stringValue()?.takeIf(String::isNotBlank)?.let { fields[field] = JsonValue.StringValue(it) }
            }
            (row[RegistryEntityFields.TaskRef.SNAPSHOT] as? JsonValue.ObjectValue)
                ?.let { fields[RegistryEntityFields.TaskRef.SNAPSHOT] = it }
            when (val position = row[RegistryEntityFields.TaskRef.POSITION]) {
                is JsonValue.IntegerValue -> fields[RegistryEntityFields.TaskRef.POSITION] = JsonValue.DecimalValue(position.value.toDouble())
                is JsonValue.DecimalValue -> if (position.value.isFinite()) fields[RegistryEntityFields.TaskRef.POSITION] = position
                else -> Unit
            }
            val created = runCatching { entityMutator.create(RegistryEntityNames.TASK_REF, fields, explicitId = srcId) }.getOrNull() ?: continue
            existingRefIds += created.id
            liveRefKeys += taskId to key
            refCounts[taskId] = (refCounts[taskId] ?: 0) + 1
            imported += 1
        }

        for (row in envelope.doSessions) {
            val id = row["id"].stringValue() ?: continue
            val taskId = (row[TaskExportCodec.DO_SESSION_TASK_KEY] ?: row[RegistryEntityFields.DoSession.TASK_ID]).stringValue()
                ?.let(taskIdMap::get) ?: continue
            val fields = importedDoSession(row, taskId) ?: continue
            if (doSessions.importEnded(id, fields)) imported += 1
        }

        if (envelope.statDays != null && !signedIn && replaceStatDays != null) {
            replaceStatDays(envelope.statDays)
        }
        return imported
    }

    private fun importedDoSession(row: Map<String, JsonValue>, taskId: String): Map<String, JsonValue>? {
        fun stamp(field: String): JsonValue.StringValue? =
            (row[field] as? JsonValue.StringValue)?.takeIf { DoStamp.instant(it.value) != null }
        val started = stamp(RegistryEntityFields.DoSession.STARTED_AT) ?: return null
        val ended = stamp(RegistryEntityFields.DoSession.ENDED_AT)
        val exit = row[RegistryEntityFields.DoSession.EXIT].stringValue()
            ?.takeIf { it in RegistryEntityEnums.all.getValue("doExit") }
        return buildMap {
            put(RegistryEntityFields.DoSession.TASK_ID, JsonValue.StringValue(taskId))
            put(RegistryEntityFields.DoSession.STARTED_AT, started)
            row[RegistryEntityFields.DoSession.PLANNED_MINUTES].longValue()?.let {
                put(
                    RegistryEntityFields.DoSession.PLANNED_MINUTES,
                    JsonValue.IntegerValue(it.coerceIn(1L, RegistryEntityLimits.DO_PLANNED_MINUTES_MAX)),
                )
            }
            stamp(RegistryEntityFields.DoSession.CONFIRMED_AT)?.let {
                put(RegistryEntityFields.DoSession.CONFIRMED_AT, it)
            }
            put(RegistryEntityFields.DoSession.ENDED_AT, ended ?: started)
            put(RegistryEntityFields.DoSession.EXIT, JsonValue.StringValue(exit ?: RegistryEntityEnums.DoExit.STOPPED))
            put(
                RegistryEntityFields.DoSession.LAPSED,
                JsonValue.BooleanValue(ended == null || row[RegistryEntityFields.DoSession.LAPSED].booleanValue() == true),
            )
            row[RegistryEntityFields.DoSession.NOTE].stringValue()?.takeIf(String::isNotBlank)?.let {
                put(
                    RegistryEntityFields.DoSession.NOTE,
                    JsonValue.StringValue(it.take(RegistryEntityLimits.DO_NOTE_MAX.toInt())),
                )
            }
            row[RegistryEntityFields.DoSession.SOURCE_CLIENT]?.stringValue()?.takeIf(String::isNotBlank)?.let {
                put(RegistryEntityFields.DoSession.SOURCE_CLIENT, JsonValue.StringValue(it))
            }
        }
    }
}

/**
 * Default AWT/Desktop system helpers invoked only from interactive UI click handlers,
 * never from unit tests or headless logic.
 */
internal object DesktopAwtActions {
    fun chooseSaveFile(suggestedName: String): Path? {
        val dialog = FileDialog(null as Frame?, suggestedName, FileDialog.SAVE)
        dialog.file = suggestedName
        dialog.isVisible = true
        val file = dialog.file ?: return null
        val dir = dialog.directory ?: return null
        return Path.of(dir, file)
    }

    fun chooseOpenFile(title: String): Path? {
        val dialog = FileDialog(null as Frame?, title, FileDialog.LOAD)
        dialog.isVisible = true
        val file = dialog.file ?: return null
        val dir = dialog.directory ?: return null
        return Path.of(dir, file)
    }

    fun copyToClipboard(text: String): Boolean = runCatching {
        val clipboard = Toolkit.getDefaultToolkit().systemClipboard
        clipboard.setContents(StringSelection(text), null)
    }.isSuccess

    fun openExternalUrl(url: String): Boolean = runCatching {
        if (!Desktop.isDesktopSupported()) return false
        val desktop = Desktop.getDesktop()
        if (!desktop.isSupported(Desktop.Action.BROWSE)) return false
        desktop.browse(URI(url))
        true
    }.getOrDefault(false)

    fun openFile(path: Path): Boolean = runCatching {
        if (!Desktop.isDesktopSupported()) return false
        val desktop = Desktop.getDesktop()
        if (!desktop.isSupported(Desktop.Action.OPEN)) return false
        desktop.open(path.toFile())
        true
    }.getOrDefault(false)
}

/**
 * Compose section for Data Transfer (`data.import-export`):
 * JSON / Markdown / CSV export and JSON backup import with preview confirmation.
 */
@Composable
internal fun DesktopDataTransferSection(
    languageTag: String,
    exportData: (suspend (DesktopTransferFormat, Instant) -> String?)?,
    applyImport: (suspend (DesktopTransferPreview) -> Int)? = null,
    parseImport: (String) -> Result<DesktopTransferPreview> = DesktopDataTransferCodec::parseEnvelope,
    onSaveExportFile: (suspend (suggestedName: String, content: String) -> Boolean)? = null,
    onPickImportJson: (suspend () -> String?)? = null,
    onImportCompleted: (() -> Unit)? = null,
) {
    val scope = rememberCoroutineScope()
    var exportStatus by remember { mutableStateOf<String?>(null) }
    var importStatus by remember { mutableStateOf<String?>(null) }
    var pendingImport by remember { mutableStateOf<DesktopTransferPreview?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun exportCopy(id: String) = settingsCopy("export_formats", id, languageTag)
    fun importCopy(id: String) = settingsCopy("backup_import", id, languageTag)
    fun failureText(failure: Throwable) =
        if (failure is BackupBundle.Failure) importCopy(failure.copyId)
        else failure.message?.takeIf { it.isNotBlank() } ?: importCopy("importFailed")

    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (exportData != null) {
            for (format in DesktopTransferFormat.entries) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(enabled = !busy) {
                            val now = Instant.now()
                            val suggested = format.fileName(now)
                            val targetPath = if (onSaveExportFile == null) {
                                DesktopAwtActions.chooseSaveFile(suggested) ?: return@clickable
                            } else {
                                null
                            }
                            scope.launch {
                                busy = true
                                exportStatus = try {
                                    val text = exportData(format, now) ?: error(exportCopy("exportFailed"))
                                    val saved = if (onSaveExportFile != null) {
                                        onSaveExportFile(suggested, text)
                                    } else {
                                        withContext(Dispatchers.IO) {
                                            Files.writeString(requireNotNull(targetPath), text, StandardCharsets.UTF_8)
                                        }
                                        true
                                    }
                                    if (saved) exportCopy("exported${format.copyKey}") else null
                                } catch (cancelled: CancellationException) {
                                    throw cancelled
                                } catch (failure: Exception) {
                                    failure.message?.takeIf { it.isNotBlank() } ?: exportCopy("exportFailed")
                                }
                                busy = false
                            }
                        }
                        .padding(vertical = 4.dp),
                ) {
                    Text(
                        exportCopy("export${format.copyKey}Title"),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.primary,
                    )
                    Text(
                        exportCopy("export${format.copyKey}Detail"),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            exportStatus?.let { msg ->
                Text(
                    msg,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        if (applyImport != null) {
            val importTitle = importCopy("importJsonTitle")
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(enabled = !busy) {
                        val pickedPath = if (onPickImportJson == null) {
                            DesktopAwtActions.chooseOpenFile(importTitle) ?: return@clickable
                        } else {
                            null
                        }
                        scope.launch {
                            busy = true
                            val parsed = if (onPickImportJson != null) {
                                val raw = runCatching { onPickImportJson() }
                                if (raw.isSuccess && raw.getOrNull() == null) {
                                    busy = false
                                    return@launch
                                }
                                raw.mapCatching { parseImport(requireNotNull(it)).getOrThrow() }
                            } else {
                                withContext(Dispatchers.IO) {
                                    DesktopDataTransferCodec.parseFile(requireNotNull(pickedPath))
                                }
                            }
                            busy = false
                            parsed.onSuccess { preview ->
                                pendingImport = preview
                                importStatus = null
                            }.onFailure { failure ->
                                importStatus = failureText(failure)
                            }
                        }
                    }
                    .padding(vertical = 4.dp),
            ) {
                Text(
                    importTitle,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.primary,
                )
                Text(
                    importCopy("importJsonDetail"),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            importStatus?.let { msg ->
                Text(
                    msg,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }

    pendingImport?.let { preview ->
        val summary = importCopy("importSummary")
            .replace("{areas}", preview.areaCount.toString())
            .replace("{projects}", preview.projectCount.toString())
            .replace("{tasks}", preview.taskCount.toString())
        val extraDetails = listOfNotNull(
            preview.tagCount.takeIf { it > 0 }?.let { "${localized("Tags", languageTag)}: $it" },
            preview.checklistItemCount.takeIf { it > 0 }?.let { "${localized("Checklist", languageTag)}: $it" },
            preview.doSessionCount.takeIf { it > 0 }?.let { "${localized("Do", languageTag)}: $it" },
        ).joinToString(" · ")

        AlertDialog(
            onDismissRequest = { if (!busy) pendingImport = null },
            title = { Text(importCopy("importDialogTitle")) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(summary, style = MaterialTheme.typography.bodyMedium)
                    if (extraDetails.isNotEmpty()) {
                        Text(
                            extraDetails,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    preview.bundle?.attachments?.size?.takeIf { it > 0 }?.let {
                        Text(
                            importCopy("importAttachments").replace("{count}", it.toString()),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (preview.skippedCount > 0) {
                        Text(
                            importCopy("importSkipped").replace("{count}", preview.skippedCount.toString()),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Text(
                        importCopy("importNote"),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !busy,
                    onClick = {
                        val importer = applyImport ?: return@TextButton
                        scope.launch {
                            busy = true
                            val result = runCatching {
                                withContext(Dispatchers.IO) { importer(preview) }
                            }
                            busy = false
                            pendingImport = null
                            result.onSuccess { count ->
                                importStatus = importCopy("importedCount").replace("{count}", count.toString())
                                onImportCompleted?.invoke()
                            }.onFailure { failure ->
                                importStatus = failureText(failure)
                            }
                        }
                    },
                ) {
                    Text(importCopy("importConfirm"))
                }
            },
            dismissButton = {
                TextButton(enabled = !busy, onClick = { pendingImport = null }) {
                    Text(desktopPromptCancelTitle(languageTag))
                }
            },
        )
    }
}

internal fun desktopPromptCancelTitle(languageTag: String): String {
    val prompts = RegistryCatalog.document("surfaces").fields["prompts"] as? JsonValue.ObjectValue
    val raw = prompts?.fields?.get("cancelTitle").stringValue().orEmpty()
    return if (raw.isNotEmpty()) localized(raw, languageTag) else localized("Cancel", languageTag)
}
