package app.septena.android.ui

import android.content.Context
import android.net.Uri
import android.text.format.Formatter
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import app.septena.android.AndroidAppGraph
import app.septena.android.TaskAttachmentStore
import app.septena.core.BackupBundle
import app.septena.core.DoSession
import app.septena.core.DoSessionMutator
import app.septena.core.DoStamp
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryEntityMutator
import app.septena.core.SyncRecord
import app.septena.core.TaskAddedVia
import app.septena.core.StatRow
import app.septena.core.TaskExportCodec
import app.septena.core.TaskMutator
import app.septena.core.TaskStore
import app.septena.core.UserStats
import app.septena.core.WireTimestamp
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.longValue
import app.septena.core.stringValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.InputStream
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/** Parsed preview of a `septena_export_version: 1` JSON backup (matches Apple `TaskJSONTransfer`). */
data class ParsedTransferEnvelope(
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
    /** Table `stat_days` (DATA_EXPORT_SPEC.md §3.1); null when the file has none. */
    val statDays: List<StatRow>? = null,
    val skippedCount: Int,
    /** The Export .zip the attachment bytes come from, if any. */
    val bundle: BackupBundle? = null,
    /** This app's copy of that .zip. The user's own file is never deleted. */
    val stagedArchive: File? = null,
) {
    /** Deletes the staged .zip, after the import or when it is cancelled. */
    fun discard() {
        stagedArchive?.delete()
    }

    val supportedCount: Int
        get() = areas.size + projects.size + tasks.size + tags.size + checklistItems.size + taskRefs.size + doSessions.size
}

/**
 * JSON import matching Apple `SeptenaDataTransfer.swift` (feature `data.import-export`, #370). The export
 * writers are [TaskExportCodec]. Both use the exact `septena_export_version: 1` envelope.
 */
object TaskDataTransferCodec {
    private val TASK_REF_ROLES = setOf(
        RegistryEntityEnums.TaskRefRole.ABOUT,
        RegistryEntityEnums.TaskRefRole.FROM,
        RegistryEntityEnums.TaskRefRole.BLOCKED_BY,
        RegistryEntityEnums.TaskRefRole.FOLLOW_UP,
    )

    /**
     * The row that an import writes, or null when it cannot come back. An
     * imported Do is history, so an open one ends where it started (as Apple).
     */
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
            stamp(RegistryEntityFields.DoSession.CONFIRMED_AT)?.let { put(RegistryEntityFields.DoSession.CONFIRMED_AT, it) }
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

    fun parseEnvelope(rawJson: String): Result<ParsedTransferEnvelope> = runCatching {
        val root = JsonValue.parse(rawJson) as? JsonValue.ObjectValue
            ?: error("That file isn’t valid JSON.")
        val version = (root.fields["septena_export_version"] as? JsonValue.IntegerValue)?.value?.toInt()
            ?: error("Missing the Septena export header.")
        if (version > TaskExportCodec.ENVELOPE_VERSION.toInt()) {
            error("Export version $version is newer than this version of Septena understands.")
        }
        val section = root.fields["section"].stringValue()
            ?: error("Missing the Septena export header.")
        val tables = (root.fields["tables"] as? JsonValue.ObjectValue)?.fields
            ?: error("Missing the Septena export tables.")

        fun rowsOf(key: String): List<Map<String, JsonValue>> =
            (tables[key] as? JsonValue.ArrayValue)?.values.orEmpty()
                .mapNotNull { (it as? JsonValue.ObjectValue)?.fields }

        val supportedKeys = setOf(
            "area", "project", "task", "tag", "checklist_item", "task_ref", TaskExportCodec.DO_SESSION_TABLE, "task_attachment",
            TaskExportCodec.STAT_DAYS_TABLE,
        )
        val skipped = tables.entries
            .filter { it.key !in supportedKeys }
            .sumOf { (_, v) -> (v as? JsonValue.ArrayValue)?.values?.size ?: 0 }

        ParsedTransferEnvelope(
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

    /** Imports areas, projects, and tasks through the normal mutators so every row syncs cleanly. */
    suspend fun applyEnvelope(graph: AndroidAppGraph, envelope: ParsedTransferEnvelope): Int = applyEnvelope(
        envelope,
        store = graph.taskStore,
        entities = graph.registryEntityMutator,
        tasks = graph.taskMutator,
        doSessions = graph.doSessions,
        attachments = graph.attachments,
        replaceStatDays = { if (!graph.credentials.signedIn.value) graph.taskStore.replaceStatDays(it) },
    )

    suspend fun applyEnvelope(
        envelope: ParsedTransferEnvelope,
        store: TaskStore,
        entities: RegistryEntityMutator,
        tasks: TaskMutator,
        doSessions: DoSessionMutator,
        attachments: TaskAttachmentStore,
        replaceStatDays: suspend (List<StatRow>) -> Unit,
    ): Int {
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
                val fields = linkedMapOf<String, JsonValue>(RegistryEntityFields.Area.TITLE to JsonValue.StringValue(title))
                row["emoji"].stringValue()?.takeIf(String::isNotBlank)?.let {
                    fields[RegistryEntityFields.Area.EMOJI] = JsonValue.StringValue(it)
                }
                imported += 1
                entities.create(RegistryEntityNames.AREA, fields).id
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
                val fields = linkedMapOf<String, JsonValue>(RegistryEntityFields.Project.TITLE to JsonValue.StringValue(title))
                row["area"].stringValue()?.let(areaIdMap::get)?.let {
                    fields[RegistryEntityFields.Project.AREA] = JsonValue.StringValue(it)
                }
                row["notes"].stringValue()?.takeIf(String::isNotBlank)?.let {
                    fields[RegistryEntityFields.Project.NOTES] = JsonValue.StringValue(it)
                }
                imported += 1
                entities.create(RegistryEntityNames.PROJECT, fields).id
            }
            if (srcId != null) projectIdMap[srcId] = targetId
        }

        // Tags keep the backup's id, so task.tags still point at them and a second restore adds none.
        // A live tag with that id, or with the same name, is reused (as Apple).
        val tagIdMap = linkedMapOf<String, String>()
        val allTagIds = store.records(RegistryEntityNames.TAG).mapTo(HashSet()) { it.id }
        val liveTags = store.records(RegistryEntityNames.TAG).filter { it.deletedAt == null }
        val liveTagIds = liveTags.mapTo(HashSet()) { it.id }
        val tagsByName = liveTags
            .associateBy { it.fields[RegistryEntityFields.Tag.NAME].stringValue()?.lowercase().orEmpty() }
            .toMutableMap()
        for (row in envelope.tags) {
            val name = row[RegistryEntityFields.Tag.NAME].stringValue()?.trim()
                ?.take(RegistryEntityLimits.TAG_NAME_MAX.toInt())?.takeIf(String::isNotEmpty) ?: continue
            val srcId = row["id"].stringValue()?.takeIf(BackupBundle::isSafeId)
            val targetId = when {
                srcId != null && srcId in liveTagIds -> srcId
                tagsByName[name.lowercase()] != null -> tagsByName.getValue(name.lowercase()).id
                srcId != null && srcId in allTagIds -> continue // deleted on this device: stays deleted
                else -> {
                    val fields = linkedMapOf<String, JsonValue>(RegistryEntityFields.Tag.NAME to JsonValue.StringValue(name))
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
                    entities.create(RegistryEntityNames.TAG, fields, explicitId = srcId).also {
                        tagsByName[name.lowercase()] = it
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
            val created = tasks.create(
                title = title,
                id = srcId?.takeIf(BackupBundle::isSafeId),
                notes = row["notes"].stringValue(),
                area = areaId,
                project = projId,
                today = row["today"].booleanValue() == true,
                scheduled = row["scheduled"].stringValue(),
                deadline = row["deadline"].stringValue(),
                addedVia = TaskAddedVia.IMPORT,
            )
            val mappedTags = (row[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)?.values.orEmpty()
                .mapNotNull { it.stringValue()?.let(tagIdMap::get) }
                .distinct()
                .take(RegistryEntityLimits.MAX_TAGS_PER_TASK.toInt())
            if (mappedTags.isNotEmpty()) tasks.setTags(created.id, mappedTags)
            if (row["starred"].booleanValue() == true) {
                tasks.setStarred(created.id, true)
            }
            if (row["status"].stringValue() == RegistryEntityEnums.TaskStatus.DONE) {
                tasks.complete(created.id)
            }
            if (srcId != null) taskIdMap[srcId] = created.id
            imported += 1
        }

        // Steps keep the backup's id, so a second restore adds no copy.
        val existingStepIds = store.records(RegistryEntityNames.CHECKLIST_ITEM).mapTo(HashSet()) { it.id }
        for (row in envelope.checklistItems) {
            val srcId = row["id"].stringValue()?.takeIf(BackupBundle::isSafeId) ?: continue
            if (srcId in existingStepIds) continue
            val taskId = (row[RegistryEntityFields.ChecklistItem.TASK_ID] ?: row["taskID"]).stringValue()
                ?.let(taskIdMap::get) ?: continue
            val title = row[RegistryEntityFields.ChecklistItem.TITLE].stringValue()?.trim()
                ?.takeIf(String::isNotEmpty) ?: continue
            val fields = linkedMapOf<String, JsonValue>(
                RegistryEntityFields.ChecklistItem.TASK_ID to JsonValue.StringValue(taskId),
                RegistryEntityFields.ChecklistItem.TITLE to JsonValue.StringValue(title),
                RegistryEntityFields.ChecklistItem.CHECKED to
                    JsonValue.BooleanValue(row[RegistryEntityFields.ChecklistItem.CHECKED].booleanValue() == true),
            )
            when (val position = row[RegistryEntityFields.ChecklistItem.POSITION]) {
                is JsonValue.IntegerValue -> fields[RegistryEntityFields.ChecklistItem.POSITION] = JsonValue.DecimalValue(position.value.toDouble())
                is JsonValue.DecimalValue -> if (position.value.isFinite()) fields[RegistryEntityFields.ChecklistItem.POSITION] = position
                else -> Unit
            }
            entities.create(RegistryEntityNames.CHECKLIST_ITEM, fields, explicitId = srcId)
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
            val created = runCatching { entities.create(RegistryEntityNames.TASK_REF, fields, explicitId = srcId) }.getOrNull() ?: continue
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
        envelope.bundle?.let { bundle ->
            for (file in bundle.attachments) {
                val taskId = taskIdMap[file.taskId] ?: continue
                if (attachments.restore(file, taskId, bundle)) imported += 1
            }
        }
        // A device without an account takes the file's counts as they are; they replace what the
        // import's own task writes just counted. A signed-in device never writes them: the server counts.
        if (envelope.statDays != null) replaceStatDays(envelope.statDays)
        return imported
    }
}

/** Settings custom surface `export_formats` (`data.import-export`, #370): Privacy & Data ▸ Export. */
@Composable
internal fun ExportSection(graph: AndroidAppGraph, languageTag: String) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var statusMessage by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    val stamp = remember { LocalDate.now(ZoneOffset.UTC).toString() }
    fun copy(id: String, vararg args: Pair<String, String>) = settingsCopy(EXPORT_FORMATS, id, languageTag, *args)

    val exportJsonLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("application/json"),
    ) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            busy = true
            runCatching {
                val payload = withContext(Dispatchers.IO) {
                    TaskExportCodec.exportJson(
                        graph.taskStore,
                        graph.clock.now(),
                        statDays = graph.taskStore.statDays(),
                    )
                }
                withContext(Dispatchers.IO) {
                    context.contentResolver.openOutputStream(uri)?.use { it.write(payload.toByteArray()) }
                        ?: error(copy("exportFailed"))
                }
            }.onSuccess {
                statusMessage = copy("exportedJson")
            }.onFailure {
                statusMessage = it.message ?: copy("exportFailed")
            }
            busy = false
        }
    }

    val exportMdLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("text/markdown"),
    ) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            busy = true
            runCatching {
                val payload = withContext(Dispatchers.IO) { TaskExportCodec.exportMarkdown(graph.taskStore) }
                withContext(Dispatchers.IO) {
                    context.contentResolver.openOutputStream(uri)?.use { it.write(payload.toByteArray()) }
                        ?: error(copy("exportFailed"))
                }
            }.onSuccess {
                statusMessage = copy("exportedMarkdown")
            }.onFailure {
                statusMessage = it.message ?: copy("exportFailed")
            }
            busy = false
        }
    }

    val exportCsvLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("text/csv"),
    ) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            busy = true
            runCatching {
                val payload = withContext(Dispatchers.IO) { TaskExportCodec.exportCsv(graph.taskStore) }
                withContext(Dispatchers.IO) {
                    context.contentResolver.openOutputStream(uri)?.use { it.write(payload.toByteArray()) }
                        ?: error(copy("exportFailed"))
                }
            }.onSuccess {
                statusMessage = copy("exportedCsv")
            }.onFailure {
                statusMessage = it.message ?: copy("exportFailed")
            }
            busy = false
        }
    }

    Column(modifier = Modifier.fillMaxWidth()) {
        ListItem(
            headlineContent = { Text(copy("exportJsonTitle"), color = MaterialTheme.colorScheme.primary) },
            supportingContent = { Text(copy("exportJsonDetail")) },
            modifier = Modifier.fillMaxWidth().clickable(enabled = !busy) {
                exportJsonLauncher.launch("septena-tasks-$stamp.json")
            },
        )
        ListItem(
            headlineContent = { Text(copy("exportMarkdownTitle"), color = MaterialTheme.colorScheme.primary) },
            supportingContent = { Text(copy("exportMarkdownDetail")) },
            modifier = Modifier.fillMaxWidth().clickable(enabled = !busy) {
                exportMdLauncher.launch("septena-tasks-$stamp.md")
            },
        )
        ListItem(
            headlineContent = { Text(copy("exportCsvTitle"), color = MaterialTheme.colorScheme.primary) },
            supportingContent = { Text(copy("exportCsvDetail")) },
            modifier = Modifier.fillMaxWidth().clickable(enabled = !busy) {
                exportCsvLauncher.launch("septena-tasks-$stamp.csv")
            },
        )
        statusMessage?.let { msg ->
            Text(
                text = msg,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
            )
        }
    }
}

/** Settings custom surface `backup_import` (`data.import-export`, #370): Privacy & Data ▸ Import ▸ Restore backup. */
@Composable
internal fun BackupImportSection(graph: AndroidAppGraph, languageTag: String) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var pendingImport by remember { mutableStateOf<ParsedTransferEnvelope?>(null) }
    var statusMessage by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun copy(id: String, vararg args: Pair<String, String>) = settingsCopy(BACKUP_IMPORT, id, languageTag, *args)
    fun failureText(failure: Throwable) =
        if (failure is BackupBundle.Failure) copy(failure.copyId) else failure.message ?: copy("importFailed")

    fun cancelImport() {
        pendingImport?.discard()
        pendingImport = null
    }

    DisposableEffect(Unit) {
        onDispose { if (!busy) pendingImport?.discard() }
    }

    val importJsonLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument(),
    ) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            busy = true
            val parsed = withContext(Dispatchers.IO) {
                runCatching { readBackup(context, uri, copy("importFailed")) }
            }
            busy = false
            parsed.onSuccess { env ->
                pendingImport = env
                statusMessage = null
            }.onFailure {
                statusMessage = failureText(it)
            }
        }
    }

    pendingImport?.let { env ->
        AlertDialog(
            onDismissRequest = { if (!busy) cancelImport() },
            title = { Text(copy("importDialogTitle")) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        copy(
                            "importSummary",
                            "areas" to env.areas.size.toString(),
                            "projects" to env.projects.size.toString(),
                            "tasks" to env.tasks.size.toString(),
                        ),
                    )
                    listOfNotNull(
                        env.tags.size.takeIf { it > 0 }?.let { "${RegistryCatalog.localizedString("Tags", languageTag) ?: "Tags"}: $it" },
                        env.checklistItems.size.takeIf { it > 0 }
                            ?.let { "${RegistryCatalog.localizedString("Checklist", languageTag) ?: "Checklist"}: $it" },
                    ).takeIf { it.isNotEmpty() }?.let {
                        Text(
                            it.joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    env.bundle?.attachments?.size?.takeIf { it > 0 }?.let {
                        Text(copy("importAttachments", "count" to it.toString()))
                    }
                    if (env.skippedCount > 0) {
                        Text(
                            copy("importSkipped", "count" to env.skippedCount.toString()),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Text(
                        copy("importNote"),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !busy,
                    onClick = {
                        scope.launch {
                            busy = true
                            val result = runCatching {
                                withContext(Dispatchers.IO) { TaskDataTransferCodec.applyEnvelope(graph, env) }
                            }
                            busy = false
                            cancelImport()
                            result.onSuccess { count ->
                                graph.sync.noteLocalChange()
                                graph.sync.requestSync()
                                val msg = copy("importedCount", "count" to count.toString())
                                statusMessage = msg
                                Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
                            }.onFailure {
                                statusMessage = failureText(it)
                            }
                        }
                    },
                ) {
                    Text(copy("importConfirm"))
                }
            },
            dismissButton = {
                TextButton(enabled = !busy, onClick = { cancelImport() }) {
                    Text(promptCancelTitle(languageTag))
                }
            },
        )
    }

    Column(modifier = Modifier.fillMaxWidth()) {
        ListItem(
            headlineContent = { Text(copy("importJsonTitle"), color = MaterialTheme.colorScheme.primary) },
            supportingContent = { Text(copy("importJsonDetail")) },
            modifier = Modifier.fillMaxWidth().clickable(enabled = !busy) {
                // One restore at a time: a new pick drops the pending one and any file a past run left.
                cancelImport()
                stagingDirectory(context).deleteRecursively()
                importJsonLauncher.launch(arrayOf("application/json", "application/zip", "text/plain", "*/*"))
            },
        )
        statusMessage?.let { msg ->
            Text(
                text = msg,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
            )
        }
    }
}

private fun stagingDirectory(context: Context) = File(context.cacheDir, "restore-backup")

/** A .json backup, or an Export .zip staged in the cache so it can be read by entry. */
private fun readBackup(context: Context, uri: Uri, failed: String): ParsedTransferEnvelope {
    val input = context.contentResolver.openInputStream(uri) ?: error(failed)
    return input.use { readBackup(it, stagingDirectory(context)) }
}

/** Each .zip gets its own file in [staging], deleted here when the backup is refused. */
internal fun readBackup(input: InputStream, staging: File): ParsedTransferEnvelope {
    val source = input.buffered()
    source.mark(2)
    val head = ByteArray(2).also { source.read(it) }
    source.reset()
    if (!BackupBundle.isZip(head)) {
        return TaskDataTransferCodec.parseEnvelope(source.bufferedReader().readText()).getOrThrow()
    }
    staging.mkdirs()
    val staged = File.createTempFile("backup", ".zip", staging)
    try {
        staged.outputStream().use { target ->
            val buffer = ByteArray(64 * 1024)
            var total = 0L
            while (true) {
                val count = source.read(buffer)
                if (count < 0) break
                total += count
                if (total > BackupBundle.MAX_ARCHIVE_BYTES) throw BackupBundle.Failure("zipTooLarge")
                target.write(buffer, 0, count)
            }
        }
        val bundle = BackupBundle.read(staged)
        return TaskDataTransferCodec.parseEnvelope(bundle.json).getOrThrow().copy(bundle = bundle, stagedArchive = staged)
    } catch (failure: Throwable) {
        staged.delete()
        throw failure
    }
}

/** Settings custom surface `device_storage`: Privacy & Data ▸ On this device. Counts as Apple's. */
@Composable
internal fun DeviceStorageSection(graph: AndroidAppGraph, languageTag: String) {
    val context = LocalContext.current
    var counts by remember { mutableStateOf<List<Pair<String, String>>?>(null) }
    LaunchedEffect(graph) {
        counts = withContext(Dispatchers.IO) {
            suspend fun live(entity: String) = graph.taskStore.records(entity).filter { it.deletedAt == null }
            val tasks = live(RegistryEntityNames.TASK).count {
                it.fields[RegistryEntityFields.Task.KIND].stringValue() != RegistryEntityEnums.TaskKind.HEADING
            }
            val (files, bytes) = graph.attachments.storageSummary()
            listOf(
                "tasks" to tasks.toString(),
                "projects" to live(RegistryEntityNames.PROJECT).size.toString(),
                "areas" to live(RegistryEntityNames.AREA).size.toString(),
                "attachments" to if (files == 0) "0" else "$files (${Formatter.formatShortFileSize(context, bytes)})",
            )
        }
    }
    Column(modifier = Modifier.fillMaxWidth()) {
        counts?.forEach { (id, value) ->
            ListItem(
                headlineContent = { Text(settingsCopy(DEVICE_STORAGE, id, languageTag)) },
                trailingContent = { Text(value, color = MaterialTheme.colorScheme.onSurfaceVariant) },
            )
        }
    }
}

private const val EXPORT_FORMATS = "export_formats"
private const val BACKUP_IMPORT = "backup_import"
private const val DEVICE_STORAGE = "device_storage"
