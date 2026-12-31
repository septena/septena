package app.septena.desktop

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.SyncRecord
import app.septena.core.TaskMutator
import app.septena.core.TaskSnapshot
import app.septena.core.TaskStore
import app.septena.core.TaskUndoHistory
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.stringValue
import app.septena.ui.TaskListItem
import app.septena.ui.TaskRowMenuAction
import app.septena.ui.TaskSelection
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** Summary of the active selection for rendering [DesktopSelectionBar]. */
internal data class DesktopSelectionSummary(
    val selectedIds: Set<String> = emptySet(),
    val allOnToday: Boolean = false,
    val allStarred: Boolean = false,
    val allSelected: Boolean = false,
    val canComplete: Boolean = true,
) {
    val selectedCount: Int get() = selectedIds.size
    val isActive: Boolean get() = selectedIds.isNotEmpty()
}

/** Commands emitted by [DesktopSelectionBar]. */
internal sealed interface DesktopSelectionCommand {
    data object ToggleSelectAll : DesktopSelectionCommand
    data object Clear : DesktopSelectionCommand
    data class SetToday(val enabled: Boolean) : DesktopSelectionCommand
    data class SetStarred(val starred: Boolean) : DesktopSelectionCommand
    data object Move : DesktopSelectionCommand
    data object Complete : DesktopSelectionCommand
    data object Delete : DesktopSelectionCommand
}

/**
 * Multi-select state controller compatible with [app.septena.ui.TaskSelection].
 */
internal class DesktopSelectionController(initialIds: Set<String> = emptySet()) {
    private val _selectedIds = MutableStateFlow(initialIds)
    val selectedIds: StateFlow<Set<String>> = _selectedIds.asStateFlow()

    val currentIds: Set<String> get() = _selectedIds.value
    val isActive: Boolean get() = _selectedIds.value.isNotEmpty()

    fun toggle(id: String) {
        _selectedIds.update { ids -> if (id in ids) ids - id else ids + id }
    }

    fun select(id: String) {
        _selectedIds.update { it + id }
    }

    fun clear() {
        _selectedIds.value = emptySet()
    }

    fun selectAll(visibleIds: Collection<String>) {
        _selectedIds.value = visibleIds.toSet()
    }

    fun toggleSelectAll(visibleIds: Collection<String>) {
        val visible = visibleIds.toSet()
        _selectedIds.update { current ->
            if (visible.isNotEmpty() && current.containsAll(visible)) emptySet() else visible
        }
    }

    fun retain(liveIds: Set<String>) {
        _selectedIds.update { it intersect liveIds }
    }

    fun isAllSelected(visibleIds: Collection<String>): Boolean {
        val visible = visibleIds.toSet()
        return visible.isNotEmpty() && _selectedIds.value.containsAll(visible)
    }

    fun summary(
        visibleTasks: List<TaskListItem>,
        destinationId: String? = null,
    ): DesktopSelectionSummary {
        val ids = _selectedIds.value
        val selectedTasks = visibleTasks.filter { it.id in ids }
        return DesktopSelectionSummary(
            selectedIds = ids,
            allOnToday = selectedTasks.isNotEmpty() && selectedTasks.all { it.isOnToday },
            allStarred = selectedTasks.isNotEmpty() && selectedTasks.all { it.isStarred },
            allSelected = visibleTasks.isNotEmpty() && visibleTasks.all { it.id in ids },
            canComplete = destinationId != RegistryDestinationIds.RECENTLY_DELETED,
        )
    }

    fun toTaskSelection(
        visibleTasks: List<TaskListItem>,
        destinationId: String?,
        languageTag: String,
        selectionMenuGroups: List<List<TaskRowMenuAction>>? = null,
        onSelectionAction: (Set<String>, String) -> Unit = { _, _ -> },
    ): TaskSelection {
        val ids = _selectedIds.value
        val enabled = destinationId != RegistryDestinationIds.RECENTLY_DELETED
        val toggleLabel = RegistryCatalog.actionTitle(RegistryActionIds.TASK_SELECT, languageTag = languageTag).orEmpty()
        return TaskSelection(
            selectedIds = ids,
            enabled = enabled,
            toggleLabel = toggleLabel,
            onToggle = ::toggle,
            selectionMenuGroups = selectionMenuGroups,
            selectedTasks = visibleTasks.filter { it.id in ids },
            onSelectionAction = onSelectionAction,
        )
    }
}

/**
 * Batch mutations for multi-selected tasks, recording each batch as a single [TaskUndoHistory] step.
 */
internal object DesktopSelectionBatch {
    suspend fun setToday(
        ids: Collection<String>,
        enabled: Boolean,
        store: TaskStore,
        mutator: TaskMutator,
        undo: TaskUndoHistory? = null,
    ) {
        editBatch(ids, store, undo) { id ->
            mutator.setToday(id, enabled)
            mutator.acknowledge(id)
        }
    }

    suspend fun setStarred(
        ids: Collection<String>,
        starred: Boolean,
        store: TaskStore,
        mutator: TaskMutator,
        undo: TaskUndoHistory? = null,
    ) {
        editBatch(ids, store, undo) { id -> mutator.setStarred(id, starred) }
    }

    suspend fun move(
        ids: Collection<String>,
        target: DesktopLocation,
        store: TaskStore,
        mutator: TaskMutator,
        undo: TaskUndoHistory? = null,
    ) {
        editBatch(ids, store, undo) { id ->
            val record = store.record(RegistryEntityNames.TASK, id) ?: return@editBatch
            val snapshot = TaskSnapshot.from(record)
            if (snapshot.isHeading || snapshot.deletedAt != null || snapshot.status != RegistryEntityEnums.TaskStatus.OPEN) {
                return@editBatch
            }
            val heading = record.fields[RegistryEntityFields.Task.HEADING].stringValue()
            when (target) {
                is DesktopLocation.Smart -> {
                    require(target.id == RegistryDestinationIds.INBOX)
                    mutator.moveToList(id, area = null, project = null)
                }
                is DesktopLocation.Area -> mutator.moveToList(id, area = target.id, project = null)
                is DesktopLocation.Project -> {
                    if (snapshot.project == target.id) {
                        if (heading == null) return@editBatch
                        mutator.updateFields(id, mapOf(RegistryEntityFields.Task.HEADING to JsonValue.Null))
                    } else {
                        mutator.moveToList(id, area = null, project = target.id)
                    }
                }
                is DesktopLocation.Section -> {
                    if (snapshot.project == target.projectId && heading == target.id) return@editBatch
                    mutator.updateFields(
                        id,
                        mapOf(
                            RegistryEntityFields.Task.AREA to JsonValue.Null,
                            RegistryEntityFields.Task.PROJECT to JsonValue.StringValue(target.projectId),
                            RegistryEntityFields.Task.HEADING to JsonValue.StringValue(target.id),
                        ),
                    )
                }
            }
            mutator.acknowledge(id)
        }
    }

    suspend fun complete(
        ids: Collection<String>,
        store: TaskStore,
        mutator: TaskMutator,
        undo: TaskUndoHistory? = null,
        reopen: Boolean = false,
    ) {
        if (ids.isEmpty()) return
        val distinct = ids.distinct()
        val before = distinct.associateWith { store.record(RegistryEntityNames.TASK, it) }
        val spawnedIds = if (reopen) emptyList() else distinct.mapNotNull { mutator.nextOccurrenceId(it) }
        for (id in distinct) {
            if (reopen) {
                mutator.reopen(id)
            } else if (mutator.isChecklistRow(id)) {
                val checked = store.record(RegistryEntityNames.TASK, id)
                    ?.fields?.get(RegistryEntityFields.Task.STATUS)?.stringValue() ==
                    RegistryEntityEnums.TaskStatus.CHECKLIST_CHECKED
                if (checked) mutator.reopen(id) else mutator.complete(id)
            } else {
                mutator.complete(id)
            }
        }
        val edits = distinct.map { id -> before[id] to store.record(RegistryEntityNames.TASK, id) }
        val spawned = spawnedIds.mapNotNull { store.record(RegistryEntityNames.TASK, it) }
        undo?.recordEdits(edits, spawned)
    }

    suspend fun delete(
        ids: Collection<String>,
        store: TaskStore,
        mutator: TaskMutator,
        undo: TaskUndoHistory? = null,
    ) {
        editBatch(ids, store, undo) { id -> mutator.delete(id) }
    }

    suspend fun cancel(
        ids: Collection<String>,
        store: TaskStore,
        mutator: TaskMutator,
        undo: TaskUndoHistory? = null,
    ) {
        if (ids.isEmpty()) return
        val distinct = ids.distinct()
        val before = distinct.associateWith { store.record(RegistryEntityNames.TASK, it) }
        val spawnedIds = distinct.mapNotNull { mutator.nextOccurrenceId(it) }
        for (id in distinct) mutator.cancel(id)
        val edits = distinct.map { id -> before[id] to store.record(RegistryEntityNames.TASK, id) }
        val spawned = spawnedIds.mapNotNull { store.record(RegistryEntityNames.TASK, it) }
        undo?.recordEdits(edits, spawned)
    }

    private suspend fun editBatch(
        ids: Collection<String>,
        store: TaskStore,
        undo: TaskUndoHistory?,
        write: suspend (String) -> Unit,
    ) {
        if (ids.isEmpty()) return
        val distinct = ids.distinct()
        val before = distinct.associateWith<String, SyncRecord?> { store.record(RegistryEntityNames.TASK, it) }
        for (id in distinct) write(id)
        val edits = distinct.map { id -> before[id] to store.record(RegistryEntityNames.TASK, id) }
        undo?.recordEdits(edits)
    }
}

/**
 * Desktop multi-select action bar showing the selection count and registry-labeled batch actions:
 * Select All, Clear, Toggle Today, Toggle Star, Move, Complete, and Delete.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DesktopSelectionBar(
    summary: DesktopSelectionSummary,
    languageTag: String,
    busy: Boolean = false,
    onCommand: (DesktopSelectionCommand) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (!summary.isActive) return

    val countText = remember(summary.selectedCount, languageTag) {
        val raw = RegistryCatalog.surface(RegistrySurfaceIds.TASK_SELECTION)?.fields?.get("format").stringValue().orEmpty()
        (RegistryCatalog.localizedString(raw, languageTag) ?: raw)
            .replace("{count}", summary.selectedCount.toString())
    }
    fun label(actionId: String, field: String = "title"): String =
        RegistryCatalog.actionTitle(actionId, field = field, languageTag = languageTag)
            ?: RegistryCatalog.actionTitle(actionId, languageTag = languageTag).orEmpty()

    Surface(
        shape = RoundedCornerShape(12.dp),
        tonalElevation = 2.dp,
        modifier = modifier.fillMaxWidth(),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp),
        ) {
            Text(
                text = countText,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                TextButton(
                    enabled = !busy,
                    onClick = { onCommand(DesktopSelectionCommand.ToggleSelectAll) },
                ) {
                    Text(label(RegistryActionIds.TASK_SELECT_ALL, if (summary.allSelected) "activeTitle" else "title"))
                }
                OutlinedButton(
                    enabled = !busy,
                    onClick = { onCommand(DesktopSelectionCommand.SetToday(!summary.allOnToday)) },
                ) {
                    Text(label(RegistryActionIds.TASK_TOGGLE_TODAY, if (summary.allOnToday) "removeTitle" else "addTitle"))
                }
                OutlinedButton(
                    enabled = !busy,
                    onClick = { onCommand(DesktopSelectionCommand.SetStarred(!summary.allStarred)) },
                ) {
                    Text(label(RegistryActionIds.TASK_TOGGLE_STAR, if (summary.allStarred) "removeTitle" else "addTitle"))
                }
                OutlinedButton(
                    enabled = !busy,
                    onClick = { onCommand(DesktopSelectionCommand.Move) },
                ) {
                    Text(label(RegistryActionIds.TASK_MOVE, "shortTitle"))
                }
                if (summary.canComplete) {
                    OutlinedButton(
                        enabled = !busy,
                        onClick = { onCommand(DesktopSelectionCommand.Complete) },
                    ) {
                        Text(label(RegistryActionIds.TASK_TOGGLE_COMPLETE, "shortTitle"))
                    }
                }
                TextButton(
                    enabled = !busy,
                    onClick = { onCommand(DesktopSelectionCommand.Delete) },
                ) {
                    Text(
                        text = label(RegistryActionIds.TASK_DELETE),
                        color = MaterialTheme.colorScheme.error,
                    )
                }
                TextButton(
                    enabled = !busy,
                    onClick = { onCommand(DesktopSelectionCommand.Clear) },
                ) {
                    Text(label(RegistryActionIds.TASK_SELECT, "activeTitle"))
                }
            }
        }
    }
}
