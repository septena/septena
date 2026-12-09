package app.septena.desktop

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.septena.core.BandTask
import app.septena.core.ListBands
import app.septena.core.ListSortCopy
import app.septena.core.ListSortPreferences
import app.septena.core.ListSortRules
import app.septena.core.SyncRecord
import app.septena.core.SyncedSettings
import app.septena.core.SyncedSettingsMutator
import app.septena.core.TaskFadeRules
import app.septena.core.TaskSnapshot
import app.septena.core.TaskStore
import app.septena.core.TaskViewRules
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.stringValue
import app.septena.ui.CheckmarkGlyph
import app.septena.ui.TaskListItem
import java.time.Instant
import java.time.LocalDate

/**
 * Pure list-sort & banding helpers for desktop views (`docs/LIST_SORT_SPEC.md`, ADR 0069).
 */
internal object DesktopListSort {
    /** The synced `listSort` key for [location], or null when the list has a fixed order. */
    fun sortKey(location: DesktopLocation): String? = when (location) {
        is DesktopLocation.Smart -> ListSortPreferences.smartListKey(location.id)
        is DesktopLocation.Area -> ListSortPreferences.areaKey(location.id)
        is DesktopLocation.Project -> ListSortPreferences.projectKey(location.id)
        is DesktopLocation.Section -> ListSortPreferences.projectKey(location.projectId)
    }

    /** True on lists that band their groups: Today first, the rest, faded last (ADR 0069 §2). */
    fun hasBands(location: DesktopLocation): Boolean = when (location) {
        is DesktopLocation.Area,
        is DesktopLocation.Project,
        is DesktopLocation.Section -> true
        is DesktopLocation.Smart ->
            location.id == RegistryDestinationIds.ANYTIME || location.id == RegistryDestinationIds.STARRED
    }

    /** Reads the account's synced per-list sort preferences. */
    suspend fun loadPreferences(settings: SyncedSettings): ListSortPreferences =
        ListSortPreferences.fromSynced(settings)

    /**
     * Persists [sort] for [location] in [SyncedSettings] using a per-key patch so other devices'
     * sorts survive, pruning deleted areas/projects and respecting `maxEntries`.
     */
    suspend fun setSort(
        store: TaskStore,
        settings: SyncedSettings,
        settingsMutator: SyncedSettingsMutator,
        location: DesktopLocation,
        sort: String,
    ): ListSortPreferences {
        val current = loadPreferences(settings)
        val key = sortKey(location) ?: return current
        val liveProjects = store.records(RegistryEntityNames.PROJECT)
            .filter { it.deletedAt == null }
            .mapTo(HashSet(), SyncRecord::id)
        val liveAreas = store.records(RegistryEntityNames.AREA)
            .filter { it.deletedAt == null }
            .mapTo(HashSet(), SyncRecord::id)
        val next = current.setting(key, sort, liveProjects, liveAreas)
        if (next != current) {
            settingsMutator.set(RegistrySettingKeys.LIST_SORT, next.toJson(), current.patchTo(next))
        }
        return next
    }

    /**
     * Sorts [items] for [location] according to [sort] (inside each group) and applies [ListBands]
     * when [location] is banded, keeping completed/leaving rows fixed and pinning [pinnedId].
     */
    fun sortTasks(
        location: DesktopLocation,
        items: List<TaskListItem>,
        snapshots: Map<String, TaskSnapshot>,
        sort: String,
        pinnedId: String? = null,
        previousIds: List<String> = emptyList(),
    ): List<TaskListItem> {
        val sortable = sortKey(location) != null && sort != RegistryEntityEnums.ListSort.MANUAL
        val bandedList = hasBands(location)
        if (!sortable && !bandedList) return items

        val sorted = if (sortable) {
            ListSortRules.sortInGroups(
                items = items,
                sort = sort,
                id = TaskListItem::id,
                groupKey = { it.group?.key },
                snapshot = { snapshots[it.id] },
                isFixed = { it.isCompleted || it.leave != null },
            )
        } else {
            items
        }
        val banded = if (bandedList) {
            ListBands.bandInGroups(
                items = sorted,
                groupKey = { it.group?.key },
                band = { BandTask(it.id, onToday = it.isOnToday, faded = it.isFaded) },
                isFixed = { it.isCompleted || it.leave != null },
            )
        } else {
            sorted
        }
        return ListSortRules.pin(banded, pinnedId, previousIds, TaskListItem::id)
    }

    /** Convenience overload reading snapshots from raw [SyncRecord]s. */
    fun sortTasks(
        location: DesktopLocation,
        items: List<TaskListItem>,
        records: Iterable<SyncRecord>,
        preferences: ListSortPreferences,
        pinnedId: String? = null,
        previousIds: List<String> = emptyList(),
    ): List<TaskListItem> {
        val sort = preferences.sortFor(sortKey(location))
        val snapshots = records.associate { it.id to TaskSnapshot.from(it) }
        return sortTasks(location, items, snapshots, sort, pinnedId, previousIds)
    }

    /** Sorts raw [SyncRecord] rows for [location] while respecting [ListBands] when banded. */
    fun sortRecords(
        location: DesktopLocation,
        records: List<SyncRecord>,
        sort: String,
        today: LocalDate,
        now: Instant,
        groupKey: (SyncRecord) -> String? = { it.fields[RegistryEntityFields.Task.HEADING].stringValue() },
    ): List<SyncRecord> {
        val sortable = sortKey(location) != null && sort != RegistryEntityEnums.ListSort.MANUAL
        val bandedList = hasBands(location)
        if (!sortable && !bandedList) return records

        val snapshots = records.associate { it.id to TaskSnapshot.from(it) }
        val sorted = if (sortable) {
            ListSortRules.sortInGroups(
                items = records,
                sort = sort,
                id = SyncRecord::id,
                groupKey = groupKey,
                snapshot = { snapshots[it.id] },
                isFixed = { record ->
                    val status = record.fields[RegistryEntityFields.Task.STATUS].stringValue()
                    status != null && status != RegistryEntityEnums.TaskStatus.OPEN
                },
            )
        } else {
            records
        }
        if (!bandedList) return sorted
        return ListBands.bandInGroups(
            items = sorted,
            groupKey = groupKey,
            band = { record ->
                val snapshot = snapshots[record.id] ?: return@bandInGroups null
                val onToday = TaskViewRules.membership(snapshot, today, now).isOnToday
                val faded = TaskFadeRules.isFaded(snapshot.fadedAt)
                BandTask(record.id, onToday = onToday, faded = faded)
            },
            isFixed = { record ->
                val status = record.fields[RegistryEntityFields.Task.STATUS].stringValue()
                status != null && status != RegistryEntityEnums.TaskStatus.OPEN
            },
        )
    }
}

/**
 * Per-list Sort By dropdown menu reading labels from [ListSortCopy].
 * Renders nothing when [location] has a fixed order (`supportsSort == false`).
 */
@Composable
internal fun DesktopListSortMenu(
    location: DesktopLocation,
    currentSort: String,
    languageTag: String,
    enabled: Boolean = true,
    onSelectSort: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val sortKey = remember(location) { DesktopListSort.sortKey(location) } ?: return
    val copy = remember(languageTag) { ListSortCopy.fromRegistry(languageTag) }
    var expanded by remember(sortKey) { mutableStateOf(false) }
    val buttonLabel = remember(copy, currentSort) { copy.sortedBy(currentSort) ?: copy.menuTitle }

    Box(modifier = modifier) {
        OutlinedButton(
            enabled = enabled,
            onClick = { expanded = true },
        ) {
            Text(buttonLabel)
        }
        DropdownMenu(
            expanded = expanded,
            onDismissRequest = { expanded = false },
        ) {
            Text(
                text = copy.menuTitle,
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
            )
            copy.menuOptions(RegistryPlatformIds.WINDOWS).forEach { option ->
                DropdownMenuItem(
                    text = { Text(option.title) },
                    trailingIcon = if (option.value == currentSort) {
                        { CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp) }
                    } else null,
                    onClick = {
                        expanded = false
                        onSelectSort(option.value)
                    },
                )
            }
        }
    }
}
