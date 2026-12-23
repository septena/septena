package app.septena.desktop

import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryEntityMutator
import app.septena.core.SyncRecord
import app.septena.core.TaskStore
import app.septena.core.WireTimestamp
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryEntities
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.stringValue

internal data class DesktopChecklistItem(
    val id: String,
    val taskId: String,
    val title: String,
    val checked: Boolean,
    val position: Double,
)

/** Checklist CRUD and ordering helpers over [TaskStore] and [RegistryEntityMutator]. */
internal object DesktopChecklists {
    val titleMaxLength: Int = RegistryEntities.all
        .getValue(RegistryEntityNames.CHECKLIST_ITEM)
        .columns
        .getValue(RegistryEntityFields.ChecklistItem.TITLE)
        .max
        ?.toInt()
        ?: RegistryEntityLimits.TITLE_MAX.toInt()

    fun itemsFromRecords(records: Iterable<SyncRecord>, taskId: String): List<DesktopChecklistItem> =
        records.asSequence()
            .filter { it.deletedAt == null && it.entity == RegistryEntityNames.CHECKLIST_ITEM }
            .filter { it.fields[RegistryEntityFields.ChecklistItem.TASK_ID].stringValue() == taskId }
            .map { row ->
                DesktopChecklistItem(
                    id = row.id,
                    taskId = taskId,
                    title = row.fields[RegistryEntityFields.ChecklistItem.TITLE].stringValue().orEmpty(),
                    checked = row.fields[RegistryEntityFields.ChecklistItem.CHECKED].booleanValue() == true,
                    position = row.fields[RegistryEntityFields.ChecklistItem.POSITION].numberValue() ?: 0.0,
                )
            }
            .sortedWith(compareBy<DesktopChecklistItem>({ it.position }, { it.title.lowercase() }, { it.id }))
            .toList()

    suspend fun list(store: TaskStore, taskId: String): List<DesktopChecklistItem> =
        itemsFromRecords(store.records(RegistryEntityNames.CHECKLIST_ITEM), taskId)

    fun nextPosition(items: List<DesktopChecklistItem>): Double =
        items.maxOfOrNull(DesktopChecklistItem::position)?.plus(1.0) ?: 0.0

    fun canAddMore(items: List<DesktopChecklistItem>): Boolean =
        items.size.toLong() < RegistryEntityLimits.MAX_CHECKLIST_ITEMS_PER_TASK

    suspend fun add(
        store: TaskStore,
        mutator: RegistryEntityMutator,
        clock: DayClock,
        taskId: String,
        title: String,
    ): DesktopChecklistItem? {
        val existing = list(store, taskId)
        if (!canAddMore(existing)) return null
        val normalizedTitle = title.trim().take(titleMaxLength)
        val position = nextPosition(existing)
        val created = mutator.create(
            RegistryEntityNames.CHECKLIST_ITEM,
            linkedMapOf(
                RegistryEntityFields.ChecklistItem.TASK_ID to JsonValue.StringValue(taskId),
                RegistryEntityFields.ChecklistItem.TITLE to JsonValue.StringValue(normalizedTitle),
                RegistryEntityFields.ChecklistItem.CHECKED to JsonValue.BooleanValue(false),
                RegistryEntityFields.ChecklistItem.POSITION to JsonValue.DecimalValue(position),
                RegistryEntityFields.ChecklistItem.CREATED_AT to JsonValue.StringValue(WireTimestamp.format(clock.now())),
            ),
        )
        return DesktopChecklistItem(
            id = created.id,
            taskId = taskId,
            title = normalizedTitle,
            checked = false,
            position = position,
        )
    }

    suspend fun toggleChecked(
        mutator: RegistryEntityMutator,
        clock: DayClock,
        itemId: String,
        checked: Boolean,
    ): SyncRecord? = mutator.update(
        RegistryEntityNames.CHECKLIST_ITEM,
        itemId,
        linkedMapOf(
            RegistryEntityFields.ChecklistItem.CHECKED to JsonValue.BooleanValue(checked),
            RegistryEntityFields.ChecklistItem.CHECKED_AT to if (checked) {
                JsonValue.StringValue(WireTimestamp.format(clock.now()))
            } else {
                JsonValue.Null
            },
        ),
    )

    suspend fun rename(
        mutator: RegistryEntityMutator,
        itemId: String,
        title: String,
    ): SyncRecord? = mutator.update(
        RegistryEntityNames.CHECKLIST_ITEM,
        itemId,
        mapOf(RegistryEntityFields.ChecklistItem.TITLE to JsonValue.StringValue(title.trim().take(titleMaxLength))),
    )

    suspend fun delete(
        mutator: RegistryEntityMutator,
        itemId: String,
    ): SyncRecord? = mutator.delete(RegistryEntityNames.CHECKLIST_ITEM, itemId)
}

@Composable
internal fun DesktopChecklistSection(
    taskId: String,
    heading: String,
    items: List<DesktopChecklistItem>,
    languageTag: String,
    enabled: Boolean,
    onAdd: ((String) -> Unit)?,
    onToggle: ((String, Boolean) -> Unit)?,
    onRename: ((String, String) -> Unit)?,
    onDelete: ((String) -> Unit)?,
    /** The new-step field takes focus once (Ctrl+Shift+C), then `onNewItemFocused` runs. */
    focusNewItem: Boolean = false,
    onNewItemFocused: () -> Unit = {},
    /** Goes on the first step's field: ↑ back to the notes (#355). */
    firstStepModifier: Modifier = Modifier,
) {
    val newItemFocus = remember { FocusRequester() }
    val surfaceFields = remember(languageTag) {
        (RegistryCatalog.surface(RegistryTaskDetail.ID)?.get("fields") as? JsonValue.ObjectValue)?.fields.orEmpty()
    }
    fun localized(key: String): String = RegistryCatalog.localizedString(key, languageTag) ?: key
    val itemPlaceholder = remember(languageTag) {
        localized(surfaceFields[RegistryTaskDetail.Fields.CHECKLIST_ITEM].stringValue().orEmpty())
    }
    val addLabel = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.TASK_ADD_CHECKLIST_ITEM, languageTag = languageTag).orEmpty()
    }
    val removeLabel = remember(languageTag) { localized("Remove") }
    val drafts = remember(taskId) { mutableStateMapOf<String, String>() }
    var newItemTitle by remember(taskId) { mutableStateOf("") }

    Column(
        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (heading.isNotEmpty()) {
            Text(
                text = heading,
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        for ((index, item) in items.withIndex()) {
            val draft = drafts[item.id] ?: item.title
            var wasFocused by remember(item.id) { mutableStateOf(false) }

            fun commitRename() {
                val trimmed = (drafts[item.id] ?: item.title).trim().take(DesktopChecklists.titleMaxLength)
                if (trimmed != item.title && onRename != null) {
                    onRename(item.id, trimmed)
                }
                drafts.remove(item.id)
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Checkbox(
                    checked = item.checked,
                    enabled = enabled && onToggle != null,
                    onCheckedChange = { checked -> onToggle?.invoke(item.id, checked) },
                )
                OutlinedTextField(
                    value = draft,
                    onValueChange = { drafts[item.id] = it.take(DesktopChecklists.titleMaxLength) },
                    enabled = enabled && onRename != null,
                    singleLine = true,
                    placeholder = { Text(itemPlaceholder) },
                    textStyle = TextStyle(
                        textDecoration = if (item.checked) TextDecoration.LineThrough else TextDecoration.None,
                    ),
                    modifier = Modifier
                        .weight(1f)
                        .then(if (index == 0) firstStepModifier else Modifier)
                        .onFocusChanged { focus ->
                            if (wasFocused && !focus.isFocused) commitRename()
                            wasFocused = focus.isFocused
                        }
                        .onPreviewKeyEvent { event ->
                            if (event.type == KeyEventType.KeyDown && event.key == Key.Enter) {
                                commitRename()
                                true
                            } else false
                        },
                )
                if (enabled && onDelete != null) {
                    TextButton(
                        onClick = { onDelete(item.id) },
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                    ) {
                        Text(removeLabel, color = MaterialTheme.colorScheme.error)
                    }
                }
            }
        }
        if (enabled && onAdd != null && DesktopChecklists.canAddMore(items)) {
            fun submitNewItem() {
                val trimmed = newItemTitle.trim().take(DesktopChecklists.titleMaxLength)
                if (trimmed.isEmpty()) return
                onAdd(trimmed)
                newItemTitle = ""
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = newItemTitle,
                    onValueChange = { newItemTitle = it.take(DesktopChecklists.titleMaxLength) },
                    enabled = enabled,
                    singleLine = true,
                    placeholder = { Text(itemPlaceholder) },
                    modifier = Modifier
                        .weight(1f)
                        .focusRequester(newItemFocus)
                        .onPreviewKeyEvent { event ->
                            if (event.type == KeyEventType.KeyDown && event.key == Key.Enter) {
                                submitNewItem()
                                true
                            } else false
                        },
                )
                OutlinedButton(
                    enabled = newItemTitle.isNotBlank(),
                    onClick = ::submitNewItem,
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                ) {
                    Text(addLabel)
                }
            }
            LaunchedEffect(focusNewItem) {
                if (!focusNewItem) return@LaunchedEffect
                runCatching { newItemFocus.requestFocus() }
                onNewItemFocused()
            }
        }
    }
}
