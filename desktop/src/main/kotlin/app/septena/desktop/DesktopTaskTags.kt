package app.septena.desktop

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryEntityMutator
import app.septena.core.StructureOrder
import app.septena.core.SyncRecord
import app.septena.core.TaskMutator
import app.septena.core.TaskRecord
import app.septena.core.TaskStore
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.stringValue

internal data class DesktopTag(
    val id: String,
    val name: String,
    val position: Double? = null,
)

internal data class DesktopTagPickerLabels(
    val title: String,
    val filterPlaceholder: String,
    val addTitle: String,
    val emptyTitle: String,
    val emptyDetail: String,
    val doneTitle: String,
)

/** Tag lookup, creation, ordering, and task assignment helpers. */
internal object DesktopTags {
    val nameMaxLength: Int = RegistryEntityLimits.TAG_NAME_MAX.toInt()

    fun tagsFromRecords(records: Iterable<SyncRecord>): List<DesktopTag> =
        StructureOrder.orderByPosition(
            items = records
                .filter { it.deletedAt == null && it.entity == RegistryEntityNames.TAG }
                .mapNotNull { row ->
                    val name = row.fields[RegistryEntityFields.Tag.NAME].stringValue()?.takeIf(String::isNotBlank)
                        ?: return@mapNotNull null
                    val pos = row.fields[RegistryEntityFields.Tag.POSITION].numberValue()
                    row to DesktopTag(row.id, name, pos)
                },
            position = { it.first.fields[RegistryEntityFields.Tag.POSITION].numberValue() },
            label = { it.second.name },
        ).map { it.second }

    suspend fun list(store: TaskStore): List<DesktopTag> =
        tagsFromRecords(store.records(RegistryEntityNames.TAG))

    fun selectedTagIds(task: TaskRecord): List<String> =
        (task.fields[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)
            ?.values
            ?.mapNotNull { it.stringValue() }
            .orEmpty()

    fun selectedTagNames(task: TaskRecord, availableTags: List<DesktopTag>): List<String> {
        val selected = selectedTagIds(task).toSet()
        return availableTags.filter { it.id in selected }.map(DesktopTag::name)
    }

    fun canAddMore(selectedIds: List<String>): Boolean =
        selectedIds.size.toLong() < RegistryEntityLimits.MAX_TAGS_PER_TASK

    fun toggledTagIds(selectedIds: List<String>, tagId: String, selected: Boolean): List<String> =
        if (selected) (selectedIds + tagId).distinct() else selectedIds - tagId

    suspend fun findOrCreateTag(
        store: TaskStore,
        entityMutator: RegistryEntityMutator,
        rawName: String,
    ): DesktopTag? {
        val name = rawName.trim().take(nameMaxLength)
        if (name.isEmpty()) return null
        val existing = store.records(RegistryEntityNames.TAG)
            .firstOrNull { record ->
                record.deletedAt == null &&
                    record.fields[RegistryEntityFields.Tag.NAME].stringValue()
                        ?.equals(name, ignoreCase = true) == true
            }
        if (existing != null) {
            return DesktopTag(
                id = existing.id,
                name = existing.fields[RegistryEntityFields.Tag.NAME].stringValue().orEmpty(),
                position = existing.fields[RegistryEntityFields.Tag.POSITION].numberValue(),
            )
        }
        val created = entityMutator.create(
            RegistryEntityNames.TAG,
            mapOf(RegistryEntityFields.Tag.NAME to JsonValue.StringValue(name)),
        )
        return DesktopTag(id = created.id, name = name, position = null)
    }

    suspend fun toggleTag(
        store: TaskStore,
        taskMutator: TaskMutator,
        taskId: String,
        tagId: String,
        selected: Boolean,
    ): TaskRecord? {
        val record = store.record(RegistryEntityNames.TASK, taskId) ?: return null
        if (record.deletedAt != null) return null
        val currentIds = (record.fields[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)
            ?.values?.mapNotNull { it.stringValue() }.orEmpty()
        val nextIds = toggledTagIds(currentIds, tagId, selected)
        if (nextIds == currentIds) return null
        return taskMutator.setTags(taskId, nextIds)
    }

    suspend fun createAndAssignTag(
        store: TaskStore,
        taskMutator: TaskMutator,
        entityMutator: RegistryEntityMutator,
        taskId: String,
        rawName: String,
    ): Pair<DesktopTag, TaskRecord?>? {
        val record = store.record(RegistryEntityNames.TASK, taskId) ?: return null
        if (record.deletedAt != null) return null
        val currentIds = (record.fields[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)
            ?.values?.mapNotNull { it.stringValue() }.orEmpty()
        val tag = findOrCreateTag(store, entityMutator, rawName) ?: return null
        if (tag.id in currentIds) return tag to null
        if (!canAddMore(currentIds)) return tag to null
        val updated = taskMutator.setTags(taskId, (currentIds + tag.id).distinct())
        return tag to updated
    }
}

internal fun desktopTagPickerLabels(languageTag: String): DesktopTagPickerLabels {
    val surface = RegistryCatalog.surface(RegistrySurfaceIds.TASK_TAGS_PICKER)
    fun localized(key: String): String = RegistryCatalog.localizedString(key, languageTag) ?: key
    fun field(name: String): String = localized(surface?.get(name).stringValue().orEmpty())
    return DesktopTagPickerLabels(
        title = RegistryCatalog.actionTitle(RegistryActionIds.TASK_TAGS, languageTag = languageTag).orEmpty(),
        filterPlaceholder = field("filterPlaceholder"),
        addTitle = field("addTitle"),
        emptyTitle = field("emptyTitle"),
        emptyDetail = field("emptyDetail"),
        doneTitle = localized("Done"),
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DesktopTagsPickerDialog(
    availableTags: List<DesktopTag>,
    selectedTagIds: List<String>,
    languageTag: String,
    enabled: Boolean,
    error: String?,
    onToggleTag: ((String, Boolean) -> Unit)?,
    onCreateAndAssignTag: ((String) -> Unit)?,
    onBack: () -> Unit,
) {
    val labels = remember(languageTag) { desktopTagPickerLabels(languageTag) }
    var filter by remember { mutableStateOf("") }
    val trimmed = filter.trim()
    val filtered = availableTags.filter { trimmed.isEmpty() || it.name.contains(trimmed, ignoreCase = true) }
    val exactMatch = availableTags.any { it.name.equals(trimmed, ignoreCase = true) }
    val canCreate = enabled && onCreateAndAssignTag != null && trimmed.isNotEmpty() && !exactMatch && DesktopTags.canAddMore(selectedTagIds)

    fun submitCreate() {
        if (!canCreate) return
        onCreateAndAssignTag?.invoke(trimmed)
        filter = ""
    }

    AlertDialog(
        modifier = Modifier.onPreviewKeyEvent { event ->
            if (enabled && event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                onBack()
                true
            } else false
        },
        onDismissRequest = { if (enabled) onBack() },
        title = { Text(labels.title) },
        text = {
            Column(
                modifier = Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = filter,
                    onValueChange = { filter = it.take(DesktopTags.nameMaxLength) },
                    singleLine = true,
                    enabled = enabled,
                    label = { Text(labels.filterPlaceholder) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .onPreviewKeyEvent { event ->
                            if (event.type == KeyEventType.KeyDown && event.key == Key.Enter) {
                                submitCreate()
                                true
                            } else false
                        },
                )
                if (filtered.isNotEmpty()) {
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        for (tag in filtered) {
                            val selected = tag.id in selectedTagIds
                            FilterChip(
                                selected = selected,
                                enabled = enabled && onToggleTag != null && (selected || DesktopTags.canAddMore(selectedTagIds)),
                                onClick = { onToggleTag?.invoke(tag.id, !selected) },
                                label = { Text(tag.name) },
                            )
                        }
                    }
                } else if (availableTags.isEmpty()) {
                    Column(
                        modifier = Modifier.padding(vertical = 4.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(labels.emptyTitle, style = MaterialTheme.typography.bodyMedium)
                        Text(
                            labels.emptyDetail,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                if (canCreate) {
                    OutlinedButton(onClick = ::submitCreate, enabled = enabled) {
                        Text(labels.addTitle)
                    }
                }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            TextButton(enabled = enabled, onClick = onBack) { Text(labels.doneTitle) }
        },
    )
}
