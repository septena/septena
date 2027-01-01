package app.septena.desktop

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.TaskProvenance
import app.septena.core.TaskRecord
import app.septena.core.TaskStore
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.stringValue
import app.septena.transport.SeptenaTaskBackendClient
import app.septena.transport.TaskChange
import app.septena.transport.TaskChangesPage
import kotlinx.coroutines.CancellationException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/** Pure share/copy text formatter using the task's title, notes, and checklist items. */
internal fun formatTaskShareText(
    task: TaskRecord,
    checklistItems: List<DesktopChecklistItem> = emptyList(),
): String {
    val sections = mutableListOf<String>()
    val title = task.title.trim()
    if (title.isNotEmpty()) sections += title
    val notes = task.fields[RegistryEntityFields.Task.NOTES].stringValue()?.trim().orEmpty()
    if (notes.isNotEmpty()) sections += notes
    val checklistLines = checklistItems
        .filter { it.title.isNotBlank() }
        .map { item ->
            val mark = if (item.checked) "x" else " "
            "- [$mark] ${item.title.trim()}"
        }
    if (checklistLines.isNotEmpty()) sections += checklistLines.joinToString("\n")
    return sections.joinToString("\n\n")
}

internal data class DesktopTaskProvenanceInfo(
    val addedBy: String,
    val addedOn: String?,
    val isAgent: Boolean,
) {
    val displayLine: String
        get() = if (addedOn == null) addedBy else "$addedBy · $addedOn"
}

internal fun formatTaskProvenance(
    task: TaskRecord,
    languageTag: String,
    zone: ZoneId = ZoneId.systemDefault(),
): DesktopTaskProvenanceInfo {
    val source = task.fields[RegistryEntityFields.Task.SOURCE].stringValue()
    val sourceClient = task.fields[RegistryEntityFields.Task.SOURCE_CLIENT].stringValue()
    val addedBy = TaskProvenance.addedByName(source, sourceClient, languageTag)
    val addedOn = formatAddedOn(
        createdAt = task.fields[RegistryEntityFields.Task.CREATED_AT].stringValue(),
        created = task.fields[RegistryEntityFields.Task.CREATED].stringValue(),
        languageTag = languageTag,
        zone = zone,
    )
    return DesktopTaskProvenanceInfo(
        addedBy = addedBy,
        addedOn = addedOn,
        isAgent = TaskProvenance.isAgentAuthored(source),
    )
}

private fun formatAddedOn(
    createdAt: String?,
    created: String?,
    languageTag: String,
    zone: ZoneId,
): String? {
    val locale = Locale.forLanguageTag(languageTag)
    createdAt?.let { stamp ->
        runCatching {
            DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
                .withLocale(locale)
                .format(Instant.parse(stamp).atZone(zone))
        }.getOrNull()?.let { return it }
    }
    return created?.let { formatHistoryDay(it, languageTag) }
}

internal fun formatHistoryDay(day: String, languageTag: String): String = runCatching {
    DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)
        .withLocale(Locale.forLanguageTag(languageTag))
        .format(LocalDate.parse(day.take(10)))
}.getOrDefault(day)

internal sealed interface DesktopHistoryLoadResult {
    data class Loaded(
        val page: TaskChangesPage,
        val listTitles: Map<String, String> = emptyMap(),
    ) : DesktopHistoryLoadResult

    data object Unavailable : DesktopHistoryLoadResult
}

internal suspend fun loadTaskHistory(
    client: SeptenaTaskBackendClient,
    store: TaskStore,
    taskId: String,
): DesktopHistoryLoadResult = try {
    val page = client.history(taskId)
    val titles = buildMap {
        for (entity in listOf(RegistryEntityNames.AREA, RegistryEntityNames.PROJECT)) {
            val titleField = if (entity == RegistryEntityNames.AREA) {
                RegistryEntityFields.Area.TITLE
            } else {
                RegistryEntityFields.Project.TITLE
            }
            store.records(entity).forEach { record ->
                record.fields[titleField].stringValue()?.let { put(record.id, it) }
            }
        }
    }
    DesktopHistoryLoadResult.Loaded(page, titles)
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    DesktopHistoryLoadResult.Unavailable
}

internal data class DesktopTaskHistoryRow(
    val rev: Long,
    val at: Instant?,
    val who: String,
    val byAgent: Boolean,
    val lines: List<String>,
)

/** Change-log formatter matching the registry `taskDetail.controls.history*` copy. */
internal class DesktopTaskHistoryText(
    private val control: (String) -> String,
    private val languageTag: String,
) {
    fun rows(changes: List<TaskChange>, listTitle: (String) -> String?): List<DesktopTaskHistoryRow> =
        changes.mapNotNull { change ->
            val lines = describe(change, listTitle)
            if (lines.isEmpty()) return@mapNotNull null
            DesktopTaskHistoryRow(
                rev = change.rev,
                at = runCatching { Instant.parse(change.at) }.getOrNull(),
                who = who(change.actor),
                byAgent = change.actor.startsWith(MCP_PREFIX),
                lines = lines,
            )
        }

    fun who(actor: String): String {
        if (actor.startsWith(MCP_PREFIX)) {
            val name = actor.removePrefix(MCP_PREFIX).substringBefore('@').trim()
            return TaskProvenance.addedByName(
                RegistryEntityEnums.TaskSource.MCP,
                name.takeUnless { it == LEGACY_AGENT },
                languageTag,
            )
        }
        return when (actor) {
            ACTOR_MAC, ACTOR_MAC_SEPTENA -> control(RegistryTaskDetail.Controls.HISTORY_YOU_ON_MAC)
            ACTOR_IPHONE, ACTOR_IPHONE_SEPTENA -> control(RegistryTaskDetail.Controls.HISTORY_YOU_ON_IPHONE)
            else -> TaskProvenance.addedByName(RegistryEntityEnums.TaskSource.APP, null, languageTag)
        }
    }

    fun describe(change: TaskChange, listTitle: (String) -> String?): List<String> {
        when (change.op) {
            OP_DELETE -> return listOf(control(RegistryTaskDetail.Controls.HISTORY_DELETED))
            OP_UPSERT -> Unit
            else -> return emptyList()
        }
        val diff = change.diff
        fun has(key: String) = diff.containsKey(key)
        fun before(key: String): JsonValue = diff[key]?.first ?: JsonValue.Null
        fun after(key: String): JsonValue = diff[key]?.second ?: JsonValue.Null
        fun text(key: String, placeholder: String, value: String) =
            control(key).replace("{$placeholder}", value)

        if (has(RegistryEntityFields.Task.TITLE) &&
            before(RegistryEntityFields.Task.TITLE) == JsonValue.Null &&
            before(RegistryEntityFields.Task.STATUS) == JsonValue.Null
        ) {
            return listOf(control(RegistryTaskDetail.Controls.HISTORY_CREATED))
        }

        val lines = mutableListOf<String>()
        if (has(RegistryEntityFields.Task.TITLE)) {
            lines += control(RegistryTaskDetail.Controls.HISTORY_TITLE_CHANGED)
                .replace("{old}", clip(before(RegistryEntityFields.Task.TITLE).stringValue().orEmpty()))
                .replace("{new}", clip(after(RegistryEntityFields.Task.TITLE).stringValue().orEmpty()))
        }
        if (has(RegistryEntityFields.Task.STATUS)) {
            lines += control(
                when (after(RegistryEntityFields.Task.STATUS).stringValue()) {
                    RegistryEntityEnums.TaskStatus.DONE -> RegistryTaskDetail.Controls.HISTORY_COMPLETED
                    RegistryEntityEnums.TaskStatus.CANCELLED -> RegistryTaskDetail.Controls.HISTORY_CANCELLED
                    else -> RegistryTaskDetail.Controls.HISTORY_REOPENED
                },
            )
        }
        if (has(RegistryEntityFields.Task.TODAY)) {
            lines += control(
                if (after(RegistryEntityFields.Task.TODAY) == JsonValue.BooleanValue(true)) {
                    RegistryTaskDetail.Controls.HISTORY_MOVED_TO_TODAY
                } else {
                    RegistryTaskDetail.Controls.HISTORY_REMOVED_FROM_TODAY
                },
            )
        }
        listLine(::has, ::before, ::after, listTitle)?.let { lines += it }
        if (has(RegistryEntityFields.Task.SCHEDULED)) {
            lines += after(RegistryEntityFields.Task.SCHEDULED).stringValue()
                ?.let { text(RegistryTaskDetail.Controls.HISTORY_WHEN, "day", formatHistoryDay(it, languageTag)) }
                ?: control(RegistryTaskDetail.Controls.HISTORY_WHEN_CLEARED)
        }
        if (has(RegistryEntityFields.Task.DEADLINE)) {
            lines += after(RegistryEntityFields.Task.DEADLINE).stringValue()
                ?.let { text(RegistryTaskDetail.Controls.HISTORY_DEADLINE, "day", formatHistoryDay(it, languageTag)) }
                ?: control(RegistryTaskDetail.Controls.HISTORY_DEADLINE_CLEARED)
        }
        if (has(RegistryEntityFields.Task.NOTES)) {
            val had = !before(RegistryEntityFields.Task.NOTES).stringValue().isNullOrEmpty()
            val hasNow = !after(RegistryEntityFields.Task.NOTES).stringValue().isNullOrEmpty()
            lines += control(
                when {
                    !had -> RegistryTaskDetail.Controls.HISTORY_NOTES_ADDED
                    hasNow -> RegistryTaskDetail.Controls.HISTORY_NOTES_EDITED
                    else -> RegistryTaskDetail.Controls.HISTORY_NOTES_CLEARED
                },
            )
        }
        if (REPEAT_FIELDS.any(::has)) {
            val removed = has(RegistryEntityFields.Task.RECURRENCE_UNIT) &&
                after(RegistryEntityFields.Task.RECURRENCE_UNIT) == JsonValue.Null
            lines += control(
                if (removed) RegistryTaskDetail.Controls.HISTORY_REPEAT_REMOVED else RegistryTaskDetail.Controls.HISTORY_REPEAT_CHANGED,
            )
        }
        if (has(RegistryEntityFields.Task.RECURRENCE_PAUSED)) {
            lines += control(
                if (after(RegistryEntityFields.Task.RECURRENCE_PAUSED) == JsonValue.BooleanValue(true)) {
                    RegistryTaskDetail.Controls.HISTORY_REPEAT_PAUSED
                } else {
                    RegistryTaskDetail.Controls.HISTORY_REPEAT_RESUMED
                },
            )
        }
        if (has(RegistryEntityFields.Task.REMINDER_AT)) {
            lines += control(
                if (after(RegistryEntityFields.Task.REMINDER_AT) == JsonValue.Null) {
                    RegistryTaskDetail.Controls.HISTORY_REMINDER_REMOVED
                } else {
                    RegistryTaskDetail.Controls.HISTORY_REMINDER_SET
                },
            )
        }
        if (has(RegistryEntityFields.Task.STARRED)) {
            lines += control(
                if (after(RegistryEntityFields.Task.STARRED) == JsonValue.BooleanValue(true)) {
                    RegistryTaskDetail.Controls.HISTORY_STARRED
                } else {
                    RegistryTaskDetail.Controls.HISTORY_UNSTARRED
                },
            )
        }
        return lines
    }

    private fun listLine(
        has: (String) -> Boolean,
        before: (String) -> JsonValue,
        after: (String) -> JsonValue,
        listTitle: (String) -> String?,
    ): String? {
        val hasProject = has(RegistryEntityFields.Task.PROJECT)
        val hasArea = has(RegistryEntityFields.Task.AREA)
        if (!hasProject && !hasArea) return null
        val newId = after(RegistryEntityFields.Task.PROJECT).stringValue() ?: after(RegistryEntityFields.Task.AREA).stringValue()
        if (newId != null) {
            val name = listTitle(newId)?.let(::clip) ?: control(RegistryTaskDetail.Controls.HISTORY_ANOTHER_LIST)
            return control(RegistryTaskDetail.Controls.HISTORY_MOVED_TO).replace("{list}", name)
        }
        if (hasProject != hasArea) {
            val oldId = before(if (hasProject) RegistryEntityFields.Task.PROJECT else RegistryEntityFields.Task.AREA).stringValue()
            val name = oldId?.let(listTitle)
            if (name != null) return control(RegistryTaskDetail.Controls.HISTORY_REMOVED_FROM).replace("{list}", clip(name))
        }
        return control(RegistryTaskDetail.Controls.HISTORY_MOVED_TO_INBOX)
    }

    private fun clip(text: String): String {
        val flat = text.replace('\n', ' ')
        return if (flat.length > VALUE_MAX) flat.take(VALUE_MAX - 1) + "…" else flat
    }

    private companion object {
        const val MCP_PREFIX = "mcp:"
        const val LEGACY_AGENT = "claude"
        const val ACTOR_MAC = "app:septask-mac"
        const val ACTOR_IPHONE = "app:septask-ios"
        const val ACTOR_MAC_SEPTENA = "app:septena-mac"
        const val ACTOR_IPHONE_SEPTENA = "app:septena-ios"
        const val OP_UPSERT = "upsert"
        const val OP_DELETE = "delete"
        const val VALUE_MAX = 40
        val REPEAT_FIELDS = listOf(
            RegistryEntityFields.Task.RECURRENCE_UNIT,
            RegistryEntityFields.Task.RECURRENCE_INTERVAL,
            RegistryEntityFields.Task.RECURRENCE_WEEKDAYS,
            RegistryEntityFields.Task.RECURRENCE_MONTH_DAY,
            RegistryEntityFields.Task.RECURRENCE_ORDINAL_WEEKDAY,
        )
    }
}

@Composable
internal fun DesktopProvenanceRow(
    task: TaskRecord,
    heading: String,
    languageTag: String,
) {
    val provenance = remember(task, languageTag) { formatTaskProvenance(task, languageTag) }
    val text = if (heading.isNotEmpty()) "$heading: ${provenance.displayLine}" else provenance.displayLine
    Text(
        text = text,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

private sealed interface DesktopHistoryUiState {
    data object Loading : DesktopHistoryUiState
    data object Unavailable : DesktopHistoryUiState
    data class Loaded(val rows: List<DesktopTaskHistoryRow>) : DesktopHistoryUiState
}

/**
 * Inline History block rendered inside an expandable fold row on the task page (#1524).
 * Loads lazily when expanded and shows the same registry-formatted history lines as Android.
 */
@Composable
internal fun DesktopTaskHistoryBlock(
    taskId: String,
    languageTag: String,
    loadHistory: (suspend (String) -> DesktopHistoryLoadResult)?,
) {
    fun localized(key: String): String = RegistryCatalog.localizedString(key, languageTag) ?: key
    val detailControls = remember(languageTag) {
        (RegistryCatalog.surface(RegistryTaskDetail.ID)?.get("controls") as? JsonValue.ObjectValue)?.fields.orEmpty()
    }
    fun control(id: String): String = localized(detailControls[id].stringValue().orEmpty())

    var state by remember(taskId, loadHistory) {
        mutableStateOf<DesktopHistoryUiState>(
            if (loadHistory == null) DesktopHistoryUiState.Unavailable else DesktopHistoryUiState.Loading,
        )
    }
    val formatter = remember(languageTag) {
        DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
            .withLocale(Locale.forLanguageTag(languageTag))
    }
    val zone = remember { ZoneId.systemDefault() }

    LaunchedEffect(taskId, loadHistory) {
        if (loadHistory == null) {
            state = DesktopHistoryUiState.Unavailable
            return@LaunchedEffect
        }
        state = DesktopHistoryUiState.Loading
        state = when (val loaded = loadHistory(taskId)) {
            is DesktopHistoryLoadResult.Loaded -> {
                val rows = DesktopTaskHistoryText(::control, languageTag)
                    .rows(loaded.page.changes) { loaded.listTitles[it] }
                DesktopHistoryUiState.Loaded(rows)
            }
            DesktopHistoryLoadResult.Unavailable -> DesktopHistoryUiState.Unavailable
        }
    }

    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        when (val current = state) {
            DesktopHistoryUiState.Loading -> CircularProgressIndicator()
            DesktopHistoryUiState.Unavailable -> Text(
                text = control(RegistryTaskDetail.Controls.HISTORY_LOAD_FAILED),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            is DesktopHistoryUiState.Loaded -> if (current.rows.isEmpty()) {
                Text(
                    text = control(RegistryTaskDetail.Controls.HISTORY_EMPTY),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                for (row in current.rows) {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        for (line in row.lines) {
                            Text(line, style = MaterialTheme.typography.bodySmall)
                        }
                        val whenText = row.at?.let { formatter.format(it.atZone(zone)) }
                        Text(
                            text = listOfNotNull(row.who, whenText).joinToString(" · "),
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = if (row.byAgent) FontWeight.SemiBold else FontWeight.Normal,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun DesktopTaskHistoryDialog(
    taskId: String,
    title: String,
    languageTag: String,
    enabled: Boolean,
    loadHistory: (suspend (String) -> DesktopHistoryLoadResult)?,
    onBack: () -> Unit,
) {
    fun localized(key: String): String = RegistryCatalog.localizedString(key, languageTag) ?: key
    val detailControls = remember(languageTag) {
        (RegistryCatalog.surface(RegistryTaskDetail.ID)?.get("controls") as? JsonValue.ObjectValue)?.fields.orEmpty()
    }
    fun control(id: String): String = localized(detailControls[id].stringValue().orEmpty())

    var state by remember(taskId, loadHistory) {
        mutableStateOf<DesktopHistoryUiState>(
            if (loadHistory == null) DesktopHistoryUiState.Unavailable else DesktopHistoryUiState.Loading,
        )
    }
    val formatter = remember(languageTag) {
        DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
            .withLocale(Locale.forLanguageTag(languageTag))
    }
    val zone = remember { ZoneId.systemDefault() }

    LaunchedEffect(taskId, loadHistory) {
        if (loadHistory == null) {
            state = DesktopHistoryUiState.Unavailable
            return@LaunchedEffect
        }
        state = DesktopHistoryUiState.Loading
        state = when (val loaded = loadHistory(taskId)) {
            is DesktopHistoryLoadResult.Loaded -> {
                val rows = DesktopTaskHistoryText(::control, languageTag)
                    .rows(loaded.page.changes) { loaded.listTitles[it] }
                DesktopHistoryUiState.Loaded(rows)
            }
            DesktopHistoryLoadResult.Unavailable -> DesktopHistoryUiState.Unavailable
        }
    }

    AlertDialog(
        modifier = Modifier.onPreviewKeyEvent { event ->
            if (enabled && event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                onBack()
                true
            } else false
        },
        onDismissRequest = { if (enabled) onBack() },
        title = { Text(title) },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth().heightIn(max = 460.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                when (val current = state) {
                    DesktopHistoryUiState.Loading -> CircularProgressIndicator()
                    DesktopHistoryUiState.Unavailable -> Text(
                        text = control(RegistryTaskDetail.Controls.HISTORY_LOAD_FAILED),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    is DesktopHistoryUiState.Loaded -> if (current.rows.isEmpty()) {
                        Text(
                            text = control(RegistryTaskDetail.Controls.HISTORY_EMPTY),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    } else {
                        for (row in current.rows) {
                            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                for (line in row.lines) {
                                    Text(line, style = MaterialTheme.typography.bodySmall)
                                }
                                val whenText = row.at?.let { formatter.format(it.atZone(zone)) }
                                Text(
                                    text = listOfNotNull(row.who, whenText).joinToString(" · "),
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = if (row.byAgent) FontWeight.SemiBold else FontWeight.Normal,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = enabled, onClick = onBack) {
                Text(control(RegistryTaskDetail.Controls.BACK))
            }
        },
    )
}
