package app.septena.android.ui

import app.septena.ui.buildTaskListItem
import app.septena.ui.withFade
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import app.septena.android.AndroidAppGraph
import app.septena.core.JsonValue
import app.septena.core.LeaveRow
import app.septena.core.TaskLeaveEntry
import app.septena.core.TaskLeaveState
import app.septena.core.TaskLeaveTracker
import app.septena.core.ListSortPreferences
import app.septena.core.BandTask
import app.septena.core.ListBands
import app.septena.core.ListSortRules
import app.septena.core.NotesBase
import app.septena.core.NotesProposal
import app.septena.core.PlaceNotes
import app.septena.core.ProjectChecklistRules
import app.septena.core.ProjectShare
import app.septena.core.SyncRecord
import app.septena.core.RegistryCatalog
import app.septena.core.StructureOrder
import app.septena.core.TaskFadeRules
import app.septena.core.TaskSnapshot
import app.septena.core.TaskViewRules
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryHaptics
import app.septena.core.generated.RegistryPlacesScreenIds
import app.septena.core.stringValue
import app.septena.core.generated.RegistrySettingKeys
import app.septena.ui.FilingSuggestionPill
import app.septena.ui.TaskListItem
import app.septena.ui.headingReorderPositions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

sealed interface AreasProjectsDestination {
    val id: String

    data class Area(override val id: String) : AreasProjectsDestination
    data class Project(override val id: String) : AreasProjectsDestination

    val key: String
        get() = when (this) {
            is Area -> "area:$id"
            is Project -> "project:$id"
        }
}

data class PlaceProjectRow(
    val id: String,
    val title: String,
    val progress: Float = 0f,
    val openCount: Int = 0,
    val share: ProjectShare? = null,
    val isChecklist: Boolean = false,
)
data class PlaceTaskRow(
    val id: String,
    val title: String,
    val isStarred: Boolean = false,
    val position: Double? = null,
    val assignedTo: String? = null,
    val item: TaskListItem = TaskListItem(id = id, title = title, isStarred = isStarred, position = position),
)
data class PlaceSectionRow(
    val id: String,
    val title: String,
    val tasks: List<PlaceTaskRow>,
    /** The heading's stored manual position; a heading reorder writes it. */
    val position: Double? = null,
)

data class PlaceAreaOption(
    val id: String,
    val title: String,
    val emoji: String? = null,
)

data class AreasProjectsUiState(
    val destination: AreasProjectsDestination? = null,
    val isLoading: Boolean = true,
    val title: String = "",
    val emoji: String? = null,
    val notes: String = "",
    val notesProposal: NotesProposal? = null,
    val notesProposalTimeLabel: String? = null,
    val currentAreaId: String? = null,
    val share: ProjectShare? = null,
    val availableAreas: List<PlaceAreaOption> = emptyList(),
    val projects: List<PlaceProjectRow> = emptyList(),
    val areaTasks: List<PlaceTaskRow> = emptyList(),
    val unsectionedTasks: List<PlaceTaskRow> = emptyList(),
    val sections: List<PlaceSectionRow> = emptyList(),
    val isChecklist: Boolean = false,
    /** A Checklist's checked rows (#860), shown as one Checked group after the active rows. */
    val checkedTasks: List<PlaceTaskRow> = emptyList(),
    /** The Sort By choice of this page (docs/LIST_SORT_SPEC.md); Manual is the stored order. */
    val listSort: String = RegistryEntityEnums.ListSort.MANUAL,
    /** The rows the core sorts, by id. Empty under Manual. */
    val sortSnapshots: Map<String, TaskSnapshot> = emptyMap(),
    /**
     * Each group's rows before the bands (ADR 0069), by group key ([GROUP_AREA],
     * [GROUP_UNSECTIONED], [sectionGroup]). A drag writes its new order from these, so
     * the bands never turn into stored positions.
     */
    val unbanded: Map<String, List<PlaceTaskRow>> = emptyMap(),
    val errorMessage: String? = null,
) {
    /** A sorted page turns drag between rows off; drops on headings still work (spec §6). */
    val isSorted: Boolean get() = listSort != RegistryEntityEnums.ListSort.MANUAL

    /** The rows of [group] before the bands; [shown] when the page drew no bands. */
    fun unbandedRows(group: String, shown: List<PlaceTaskRow>): List<PlaceTaskRow> = unbanded[group] ?: shown

    companion object {
        const val GROUP_AREA = "area"
        const val GROUP_UNSECTIONED = "unsectioned"
        fun sectionGroup(id: String): String = "section:$id"
    }
}

/** Store-backed area/project detail state. Reads stay on IO and reload after every sync data-version change. */
class AreasProjectsViewModel(private val graph: AndroidAppGraph) : ViewModel() {
    class Factory(private val graph: AndroidAppGraph) : ViewModelProvider.Factory {
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            require(modelClass.isAssignableFrom(AreasProjectsViewModel::class.java))
            @Suppress("UNCHECKED_CAST")
            return AreasProjectsViewModel(graph) as T
        }
    }

    private val destination = MutableStateFlow<AreasProjectsDestination?>(null)
    private val errorMessage = MutableStateFlow<String?>(null)
    /** The row in inline edit: it keeps its place in a sorted page until the edit ends. */
    private val pinnedTaskId = MutableStateFlow<String?>(null)
    /** The row order each group of the page showed last, for [pinnedTaskId]. */
    @Volatile private var lastShownOrder: Map<String, List<String>> = emptyMap()
    /** The rows the page drew last, to find the rows that left it (docs/TASK_LEAVE_MOTION_SPEC.md §6). */
    private val leaveTracker = TaskLeaveTracker<PlaceTaskRow>(PlaceTaskRow::id)
    /** Agent replies between rebuilds of the same page (docs/HAPTICS_SPEC.md §3.1). */
    private val remoteMoments = RemoteMomentTracker()
    private val _liveHapticCues = MutableSharedFlow<HapticCue>(
        extraBufferCapacity = 2,
        onBufferOverflow = BufferOverflow.DROP_OLDEST,
    )
    /**
     * The ghost check or an agent reply on a row of this page (docs/HAPTICS_SPEC.md §3.1): one cue
     * of each kind per rebuild.
     * The screen plays it only while it is resumed ([LiveHapticsEffect]).
     */
    val liveHapticCues: SharedFlow<HapticCue> = _liveHapticCues

    @OptIn(ExperimentalCoroutinesApi::class)
    private val loaded: StateFlow<AreasProjectsUiState> = combine(
        destination,
        graph.sync.dataVersion,
        graph.taskLeave.state,
    ) { selected, _, leaves ->
        selected to leaves
    }.mapLatest { (selected, leaves) ->
        withContext(Dispatchers.IO) { load(selected, leaves) }
    }.onStart {
        // Back from the background: changes made meanwhile do not replay (spec §5.3).
        leaveTracker.reset()
        remoteMoments.reset()
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(stopTimeoutMillis = 5_000),
        initialValue = AreasProjectsUiState(),
    )

    /** [loaded] with the page's Sort By applied off the main thread, inside each group. */
    private val sortedLoaded = combine(loaded, pinnedTaskId) { places, pinned ->
        applyListSort(places, pinned)
    }.flowOn(Dispatchers.Default)

    val state: StateFlow<AreasProjectsUiState> = combine(sortedLoaded, errorMessage) { places, error ->
        places.copy(errorMessage = error)
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(stopTimeoutMillis = 5_000),
        initialValue = AreasProjectsUiState(),
    )

    /** The row in inline edit, or null when no edit is open. */
    fun setPinnedTask(id: String?) {
        pinnedTaskId.value = id
    }

    /**
     * Sorts the area's tasks, the tasks above the first heading, and each heading's tasks;
     * headings keep their order. Then bands each group (ADR 0069): Today first, faded last.
     */
    private fun applyListSort(places: AreasProjectsUiState, pinned: String?): AreasProjectsUiState {
        val destination = places.destination
        if (destination == null) {
            lastShownOrder = emptyMap()
            return places
        }
        val shown = mutableMapOf<String, List<String>>()
        val unbanded = mutableMapOf<String, List<PlaceTaskRow>>()
        val previous = lastShownOrder
        fun arrange(group: String, rows: List<PlaceTaskRow>): List<PlaceTaskRow> {
            val key = "${destination.key}|$group"
            val sorted = if (places.isSorted) {
                ListSortRules.sortInGroups(
                    items = rows,
                    sort = places.listSort,
                    id = PlaceTaskRow::id,
                    groupKey = { null },
                    snapshot = { places.sortSnapshots[it.id] },
                    isFixed = { it.item.isCompleted || it.item.leave != null },
                )
            } else {
                rows
            }
            unbanded[group] = sorted
            val banded = ListBands.bandInGroups(
                items = sorted,
                groupKey = { null },
                band = { BandTask(it.id, onToday = it.item.isOnToday, faded = it.item.isFaded) },
                isFixed = { it.item.isCompleted || it.item.leave != null },
            )
            val result = ListSortRules.pin(banded, pinned, previous[key].orEmpty(), PlaceTaskRow::id)
            shown[key] = result.map(PlaceTaskRow::id)
            return result
        }
        val result = places.copy(
            areaTasks = arrange(AreasProjectsUiState.GROUP_AREA, places.areaTasks),
            unsectionedTasks = arrange(AreasProjectsUiState.GROUP_UNSECTIONED, places.unsectionedTasks),
            sections = places.sections.map { it.copy(tasks = arrange(AreasProjectsUiState.sectionGroup(it.id), it.tasks)) },
            unbanded = unbanded,
        )
        lastShownOrder = shown
        return result
    }

    fun select(destination: AreasProjectsDestination) {
        if (this.destination.value != destination) {
            graph.taskLeave.clearAll()
            this.destination.value = destination
            errorMessage.value = null
        }
    }

    fun renameSelected(title: String) {
        val trimmed = title.trim()
        if (trimmed.isEmpty()) return
        val selected = destination.value ?: return
        mutate {
            val titleField = when (selected) {
                is AreasProjectsDestination.Area -> RegistryEntityFields.Area.TITLE
                is AreasProjectsDestination.Project -> RegistryEntityFields.Project.TITLE
            }
            graph.registryEntityMutator.update(
                selected.entityName(),
                selected.id,
                mapOf(titleField to JsonValue.StringValue(trimmed)),
            ) != null
        }
    }

    /** [base]: the notes the editor started from. */
    fun saveNotes(notes: String, base: String) {
        val selected = destination.value ?: return
        mutate {
            val field = when (selected) {
                is AreasProjectsDestination.Area -> RegistryEntityFields.Area.CONTEXT
                is AreasProjectsDestination.Project -> RegistryEntityFields.Project.NOTES
            }
            graph.registryEntityMutator.update(
                selected.entityName(),
                selected.id,
                mapOf(field to JsonValue.stringOrNull(notes)),
                notesBase = NotesBase(base.ifEmpty { null }),
            ) != null
        }
    }

    /** Accepts the active area's or project's pending notes proposal in one sync write, undoable (#1024). */
    fun acceptNotesProposal(currentNotes: String? = null) {
        val selected = destination.value ?: return
        mutate {
            val entity = selected.entityName()
            val before = graph.taskStore.record(entity, selected.id) ?: return@mutate false
            val proposal = NotesProposal.of(before) ?: return@mutate false
            val (notesField, proposalField) = when (selected) {
                is AreasProjectsDestination.Area ->
                    RegistryEntityFields.Area.CONTEXT to RegistryEntityFields.Area.NOTES_PROPOSAL
                is AreasProjectsDestination.Project ->
                    RegistryEntityFields.Project.NOTES to RegistryEntityFields.Project.NOTES_PROPOSAL
            }
            val baseNotes = currentNotes ?: before.fields[notesField].stringValue()
            val merged = PlaceNotes.replacingBrief(baseNotes, proposal.body)
            val after = graph.registryEntityMutator.update(
                entity = entity,
                id = selected.id,
                changes = linkedMapOf(
                    notesField to JsonValue.stringOrNull(merged.ifEmpty { null }),
                    proposalField to JsonValue.Null,
                ),
            ) ?: return@mutate false
            graph.taskUndoHistory.recordEntityEdit(before, after)
            true
        }
    }

    /** Rejects the active area's or project's pending notes proposal, undoable (#1024). */
    fun rejectNotesProposal() {
        val selected = destination.value ?: return
        mutate {
            val entity = selected.entityName()
            val before = graph.taskStore.record(entity, selected.id) ?: return@mutate false
            if (NotesProposal.of(before) == null) return@mutate false
            val proposalField = when (selected) {
                is AreasProjectsDestination.Area -> RegistryEntityFields.Area.NOTES_PROPOSAL
                is AreasProjectsDestination.Project -> RegistryEntityFields.Project.NOTES_PROPOSAL
            }
            val after = graph.registryEntityMutator.update(
                entity = entity,
                id = selected.id,
                changes = mapOf(proposalField to JsonValue.Null),
            ) ?: return@mutate false
            graph.taskUndoHistory.recordEntityEdit(before, after)
            true
        }
    }

    fun setAreaEmoji(emoji: String?) {
        val selected = destination.value as? AreasProjectsDestination.Area ?: return
        mutate {
            graph.registryEntityMutator.update(
                RegistryEntityNames.AREA,
                selected.id,
                mapOf(RegistryEntityFields.Area.EMOJI to JsonValue.stringOrNull(emoji?.takeIf(String::isNotBlank))),
            ) != null
        }
    }

    fun moveProjectToArea(areaId: String?) {
        val selected = destination.value as? AreasProjectsDestination.Project ?: return
        mutate {
            graph.registryEntityMutator.update(
                RegistryEntityNames.PROJECT,
                selected.id,
                mapOf(RegistryEntityFields.Project.AREA to JsonValue.stringOrNull(areaId)),
            ) != null
        }
    }

    fun createProject(title: String) {
        val selected = destination.value as? AreasProjectsDestination.Area ?: return
        val trimmed = title.trim()
        if (trimmed.isEmpty()) return
        mutate {
            val projects = graph.taskStore.records(RegistryEntityNames.PROJECT)
                .filter {
                    val status = it.fields[RegistryEntityFields.Project.STATUS].stringValue()
                    it.deletedAt == null &&
                        (status == null || status == RegistryEntityEnums.ProjectStatus.ACTIVE) &&
                        it.fields[RegistryEntityFields.Project.AREA].stringValue() == selected.id
                }
            val nextPosition = StructureOrder.nextAppendPosition(
                projects.map { it.fields[RegistryEntityFields.Project.POSITION].numberValue() },
            )
            val created = graph.registryEntityMutator.create(
                RegistryEntityNames.PROJECT,
                linkedMapOf(
                    RegistryEntityFields.Project.TITLE to JsonValue.StringValue(trimmed),
                    RegistryEntityFields.Project.STATUS to JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.ACTIVE),
                    RegistryEntityFields.Project.AREA to JsonValue.StringValue(selected.id),
                    RegistryEntityFields.Project.CREATED to JsonValue.StringValue(graph.clock.today(graph.clock.now()).toString()),
                    RegistryEntityFields.Project.POSITION to JsonValue.IntegerValue(nextPosition),
                ),
            )
            // Recorded at the gesture, after the create lands: Undo removes the project.
            graph.taskUndoHistory.recordCreatedEntity(created)
            true
        }
    }

    fun useAsChecklist() {
        val project = destination.value as? AreasProjectsDestination.Project ?: return
        mutate {
            graph.registryEntityMutator.update(
                RegistryEntityNames.PROJECT,
                project.id,
                mapOf(RegistryEntityFields.Project.CHECKLIST_MODE to JsonValue.StringValue(RegistryEntityEnums.ChecklistMode.PLAIN)),
            ) != null
        }
    }

    fun createSection(title: String) {
        val selected = destination.value as? AreasProjectsDestination.Project ?: return
        val trimmed = title.trim()
        if (trimmed.isEmpty()) return
        mutate {
            val position = graph.taskStore.records(RegistryEntityNames.TASK)
                .asSequence()
                .filter { it.deletedAt == null }
                .filter { it.fields[RegistryEntityFields.Task.PROJECT].stringValue() == selected.id }
                .filter { it.fields[RegistryEntityFields.Task.KIND].stringValue() == RegistryEntityEnums.TaskKind.HEADING }
                .mapNotNull { it.fields[RegistryEntityFields.Task.POSITION].numberValue() }
                .maxOrNull()?.plus(1.0) ?: 0.0
            graph.taskMutator.createHeading(trimmed, selected.id, position)
            true
        }
    }

    fun renameSection(id: String, title: String) {
        val selected = destination.value as? AreasProjectsDestination.Project ?: return
        val trimmed = title.trim()
        if (trimmed.isEmpty()) return
        mutate {
            requireHeading(id, selected.id)
            graph.taskMutator.rename(id, trimmed) != null
        }
    }

    fun deleteSection(id: String) {
        val selected = destination.value as? AreasProjectsDestination.Project ?: return
        mutate {
            requireHeading(id, selected.id)
            graph.taskMutator.delete(id) != null
        }
    }

    /**
     * Moves [ids] (headings of this project) just above [beforeHeadingId], or to
     * the end when it is null, as one undoable edit. Only the headings' own
     * positions change: their tasks keep `heading`, so the section moves with
     * them. Works in a sorted page too (docs/LIST_SORT_SPEC.md §6).
     */
    fun reorderSections(ids: List<String>, beforeHeadingId: String?) {
        val selected = destination.value as? AreasProjectsDestination.Project ?: return
        val headings = state.value.sections.map { it.id to it.position }
        val writes = headingReorderPositions(headings, ids, beforeHeadingId)
        if (writes.isEmpty()) return
        mutate {
            for ((id, _) in writes) requireHeading(id, selected.id)
            val byId = writes.toMap()
            // A heading does not fade, so a reorder does not touch it.
            graph.captureTaskEdits(byId.keys, touches = false) { id ->
                val pos = byId[id] ?: return@captureTaskEdits
                graph.taskMutator.updateFields(
                    id,
                    linkedMapOf<String, JsonValue>(RegistryEntityFields.Task.POSITION to JsonValue.DecimalValue(pos)),
                )
            }
            true
        }
    }

    fun clearError() {
        errorMessage.value = null
    }

    /** Reorders [ids] inside this area, project, or project section as one undoable edit. */
    fun reorderTasks(
        ids: List<String>,
        positions: List<Double>,
        targetHeadingId: String? = null,
        updateHeading: Boolean = false,
    ) {
        if (ids.isEmpty() || positions.size < ids.size) return
        val ordered = ids.zip(positions)
        mutate {
            graph.captureTaskEdits(ids.toSet()) { id ->
                val pos = ordered.firstOrNull { it.first == id }?.second ?: return@captureTaskEdits
                val changes = linkedMapOf<String, JsonValue>(
                    RegistryEntityFields.Task.POSITION to JsonValue.DecimalValue(pos),
                )
                if (updateHeading) {
                    changes[RegistryEntityFields.Task.HEADING] = JsonValue.stringOrNull(targetHeadingId)
                }
                graph.taskMutator.updateFields(id, changes)
            }
            true
        }
    }

    /** Files one task under a section of this project from the row menu's Move submenu; null = No Section. */
    fun moveToSection(id: String, headingId: String?) {
        mutate {
            graph.captureTaskEdits(setOf(id)) { taskId ->
                graph.taskMutator.updateFields(
                    taskId,
                    mapOf(RegistryEntityFields.Task.HEADING to JsonValue.stringOrNull(headingId)),
                )
            }
            true
        }
    }

    /** Re-homes dragged area tasks into one of the area's projects, preserving relative order at top. */
    fun moveTasksToProject(ids: List<String>, projectId: String) {
        if (ids.isEmpty()) return
        mutate {
            val minPos = graph.taskStore.records(RegistryEntityNames.TASK)
                .asSequence()
                .filter { it.deletedAt == null }
                .filter { it.fields[RegistryEntityFields.Task.PROJECT].stringValue() == projectId }
                .filter { it.fields[RegistryEntityFields.Task.KIND].stringValue() != RegistryEntityEnums.TaskKind.HEADING }
                .mapNotNull { it.fields[RegistryEntityFields.Task.POSITION].numberValue() }
                .minOrNull() ?: 0.0
            val startPos = minPos - ids.size.toDouble()
            val ordered = ids.mapIndexed { idx, id -> id to (startPos + idx.toDouble()) }
            graph.captureTaskEdits(ids.toSet()) { id ->
                val pos = ordered.firstOrNull { it.first == id }?.second ?: return@captureTaskEdits
                graph.taskMutator.updateFields(
                    id,
                    linkedMapOf(
                        RegistryEntityFields.Task.AREA to JsonValue.Null,
                        RegistryEntityFields.Task.PROJECT to JsonValue.StringValue(projectId),
                        RegistryEntityFields.Task.HEADING to JsonValue.Null,
                        RegistryEntityFields.Task.POSITION to JsonValue.DecimalValue(pos),
                    ),
                )
            }
            true
        }
    }

    private suspend fun requireHeading(id: String, projectId: String) {
        val heading = graph.taskStore.record(RegistryEntityNames.TASK, id)
        require(heading != null && heading.deletedAt == null) { placeError(RegistryPlacesScreenIds.PLACE_ERROR_SECTION_UNAVAILABLE) }
        require(heading.fields[RegistryEntityFields.Task.PROJECT].stringValue() == projectId) {
            placeError(RegistryPlacesScreenIds.PLACE_ERROR_SECTION_WRONG_PROJECT)
        }
        require(heading.fields[RegistryEntityFields.Task.KIND].stringValue() == RegistryEntityEnums.TaskKind.HEADING) {
            placeError(RegistryPlacesScreenIds.PLACE_ERROR_NOT_A_SECTION)
        }
    }

    private fun placeError(id: String): String =
        RegistryCatalog.surface(id)?.fields?.get("message").stringValue()
            ?: error("Missing registry error copy for '$id'")

    private fun mutate(block: suspend () -> Boolean) {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { block() } }
                .onSuccess { changed ->
                    errorMessage.value = null
                    if (changed) {
                        graph.sync.noteLocalChange()
                        graph.sync.requestSync()
                    }
                }
                .onFailure { errorMessage.value = it.message }
        }
    }

    /**
     * The top filing pick per open task that sits directly in an area, ranked among the area's own
     * projects: the rule of Apple `TaskFilingSuggestions.top` on an area page. Empty while the
     * setting is off.
     */
    private suspend fun areaMoveSuggestions(
        areaId: String,
        projects: List<PlaceProjectRow>,
        taskRecords: List<Pair<SyncRecord, TaskSnapshot>>,
        rows: List<Pair<SyncRecord, TaskSnapshot>>,
    ): Map<String, FilingSuggestionPill> {
        if (!graph.deviceSettings.bool(RegistrySettingKeys.TASKS_FILING_SUGGESTIONS) || projects.isEmpty()) {
            return emptyMap()
        }
        val engine = graph.filingSuggestions
        val areaTargets = graph.taskStore.records(RegistryEntityNames.AREA)
            .filter { it.deletedAt == null }
            .mapNotNull { record ->
                record.fields[RegistryEntityFields.Area.TITLE].stringValue()
                    ?.let { FilingTarget(FilingSuggestion.Kind.AREA, record.id, it) }
            }
        val projectTargets = graph.taskStore.records(RegistryEntityNames.PROJECT)
            .filter { it.deletedAt == null }
            .filter {
                val status = it.fields[RegistryEntityFields.Project.STATUS].stringValue()
                status == null || status == RegistryEntityEnums.ProjectStatus.ACTIVE
            }
            .mapNotNull { record ->
                record.fields[RegistryEntityFields.Project.TITLE].stringValue()
                    ?.let { FilingTarget(FilingSuggestion.Kind.PROJECT, record.id, it) }
            }
        engine.prepare(
            taskRecords.map { (record, snapshot) ->
                FilingTrainingTask(
                    id = snapshot.id,
                    title = snapshot.title,
                    notes = record.fields[RegistryEntityFields.Task.NOTES].stringValue(),
                    areaId = snapshot.area,
                    projectId = snapshot.project,
                    isCancelled = snapshot.status == RegistryEntityEnums.TaskStatus.CANCELLED,
                )
            },
            areaTargets,
            projectTargets,
        )
        val childIds = projects.mapTo(HashSet(), PlaceProjectRow::id)
        val byId = projects.associateBy(PlaceProjectRow::id)
        val out = mutableMapOf<String, FilingSuggestionPill>()
        for ((record, task) in rows) {
            if (task.area != areaId || task.project != null || task.isHeading ||
                task.status != RegistryEntityEnums.TaskStatus.OPEN
            ) continue
            val pick = engine.suggest(
                title = task.title,
                notes = record.fields[RegistryEntityFields.Task.NOTES].stringValue(),
                allowedProjectIds = childIds,
            ) ?: continue
            val project = byId[pick.id] ?: continue
            out[record.id] = FilingSuggestionPill(
                title = pick.title,
                isArea = false,
                isChecklist = project.isChecklist,
                progress = project.progress,
                id = pick.id,
            )
        }
        return out
    }

    private suspend fun load(
        selected: AreasProjectsDestination?,
        leaves: TaskLeaveState = TaskLeaveState(),
    ): AreasProjectsUiState {
        // The completion settle keeps a checked row in its group; other leaves pin below.
        val settle = leaves.entries.filterValues(TaskLeaveEntry::settles)
        if (selected == null) return AreasProjectsUiState(isLoading = false)
        val entity = selected.entityName()
        val container = graph.taskStore.record(entity, selected.id)
            ?: return AreasProjectsUiState(destination = selected, isLoading = false)
        if (container.deletedAt != null) return AreasProjectsUiState(destination = selected, isLoading = false)

        val titleField = when (selected) {
            is AreasProjectsDestination.Area -> RegistryEntityFields.Area.TITLE
            is AreasProjectsDestination.Project -> RegistryEntityFields.Project.TITLE
        }
        val notesField = when (selected) {
            is AreasProjectsDestination.Area -> RegistryEntityFields.Area.CONTEXT
            is AreasProjectsDestination.Project -> RegistryEntityFields.Project.NOTES
        }
        val title = container.fields[titleField].stringValue().orEmpty()
        val notes = container.fields[notesField].stringValue().orEmpty()
        val now = graph.clock.now()
        val today = graph.clock.today(now)
        val notesProposal = NotesProposal.of(container)
        val notesProposalTimeLabel = notesProposal?.at
            ?.let { runCatching { java.time.Instant.parse(it) }.getOrNull() }
            ?.let { ReviewRowCopy.relative(it, now) }
        val metadataCatalog = TaskRowMetadataCatalog.load(graph.taskStore)
        val conversations = graph.conversations()
        val areaProjectIds: Set<String> = when (selected) {
            is AreasProjectsDestination.Area -> graph.taskStore.records(RegistryEntityNames.PROJECT)
                .asSequence()
                .filter { it.deletedAt == null && it.fields[RegistryEntityFields.Project.AREA].stringValue() == selected.id }
                .map { it.id }
                .toHashSet()
            is AreasProjectsDestination.Project -> emptySet()
        }
        // Scope to this Area/Project BEFORE calling JNA `isTracked` so we never
        // evaluate unrelated tasks across the whole database.
        val allTaskRecords = graph.taskStore.records(RegistryEntityNames.TASK)
            .asSequence()
            .filter { record ->
                if (record.deletedAt != null) return@filter false
                if (record.id in settle) return@filter true
                val taskArea = record.fields[RegistryEntityFields.Task.AREA].stringValue()
                val taskProject = record.fields[RegistryEntityFields.Task.PROJECT].stringValue()
                when (selected) {
                    is AreasProjectsDestination.Project -> taskProject == selected.id
                    is AreasProjectsDestination.Area -> taskArea == selected.id || (taskProject != null && taskProject in areaProjectIds)
                }
            }
            .mapNotNull { record ->
                runCatching { record to metadataCatalog.snapshot(record) }.getOrNull()
            }
            .toList()
        // A tracked task (ADR 0066) is out of its area and project list; the core decides.
        val taskRows = allTaskRecords
            .filter { (_, task) ->
                (task.status == RegistryEntityEnums.TaskStatus.OPEN && !TaskViewRules.isTracked(task, today, now)) ||
                    task.id in settle
            }
        val listSort = ListSortPreferences.fromSynced(graph.syncedSettings).sortFor(
            when (selected) {
                is AreasProjectsDestination.Area -> ListSortPreferences.areaKey(selected.id)
                is AreasProjectsDestination.Project -> ListSortPreferences.projectKey(selected.id)
            },
        )
        fun sortSnapshots(ids: Set<String>): Map<String, TaskSnapshot> =
            if (listSort == RegistryEntityEnums.ListSort.MANUAL) {
                emptyMap()
            } else {
                taskRows.asSequence().map { it.second }.filter { it.id in ids }.associateBy(TaskSnapshot::id)
            }

        fun placeRow(record: app.septena.core.SyncRecord, task: TaskSnapshot, pos: Double?): PlaceTaskRow {
            val settleEntry = settle[record.id]
            val membershipSnapshot = if (settleEntry != null && task.status != RegistryEntityEnums.TaskStatus.OPEN) {
                task.copy(status = RegistryEntityEnums.TaskStatus.OPEN)
            } else {
                task
            }
            val membership = TaskViewRules.membership(membershipSnapshot, today, now)
            val base = buildTaskListItem(
                record = record,
                snapshot = task,
                membership = membership,
                subtitle = null,
                catalog = metadataCatalog,
                today = today,
                now = now,
                showTodayIndicator = true,
                showsOwnAssignee = selected is AreasProjectsDestination.Project,
            ).copy(
                position = pos,
                isSettling = settleEntry != null,
                isFadingOut = settleEntry?.fadingOut == true,
                hasOpenQuestion = task.status == RegistryEntityEnums.TaskStatus.OPEN &&
                    conversations[record.id]?.hasOpenProviderQuestion == true,
            ).withFade(task, conversations[record.id], now, today)
            return PlaceTaskRow(
                id = record.id,
                title = task.title,
                isStarred = task.starred,
                position = pos,
                assignedTo = task.assignedTo,
                item = base,
            )
        }

        val built = when (selected) {
            is AreasProjectsDestination.Area -> {
                val projectStats = mutableMapOf<String, Pair<Int, Int>>()
                for ((_, task) in allTaskRecords) {
                    if (task.isHeading) continue
                    val pid = task.project ?: continue
                    val prev = projectStats[pid] ?: (0 to 0)
                    when (task.status) {
                        // Faded and tracked open tasks leave every count and ring (docs/TASK_FADE_SPEC.md §4, ADR 0066).
                        RegistryEntityEnums.TaskStatus.OPEN -> if (!TaskFadeRules.isFaded(task.fadedAt) && !TaskViewRules.isTracked(task, today, now)) {
                            projectStats[pid] = (prev.first + 1) to prev.second
                        }
                        RegistryEntityEnums.TaskStatus.DONE -> projectStats[pid] = prev.first to (prev.second + 1)
                    }
                }
                val projects = StructureOrder.orderByPosition(
                    items = graph.taskStore.records(RegistryEntityNames.PROJECT)
                        .filter { it.deletedAt == null }
                        .filter {
                            val status = it.fields[RegistryEntityFields.Project.STATUS].stringValue()
                            status == null || status == RegistryEntityEnums.ProjectStatus.ACTIVE
                        }
                        .filter { it.fields[RegistryEntityFields.Project.AREA].stringValue() == selected.id }
                        .mapNotNull { record ->
                            record.fields[RegistryEntityFields.Project.TITLE].stringValue()?.let { name ->
                                val (open, done) = projectStats[record.id] ?: (0 to 0)
                                val total = open + done
                                val progress = if (total > 0) done.toFloat() / total.toFloat() else 0f
                                record to PlaceProjectRow(
                                    record.id, name, progress = progress, openCount = open, share = ProjectShare.of(record),
                                    isChecklist = record.fields[RegistryEntityFields.Project.CHECKLIST_MODE].stringValue() != null,
                                )
                            }
                        },
                    position = { it.first.fields[RegistryEntityFields.Project.POSITION].numberValue() },
                    label = { it.second.title },
                ).map { it.second }
                // Move ▸ "Suggested: <list>": an area's own task ranks among the area's projects (as iOS).
                val moveSuggestions = areaMoveSuggestions(
                    areaId = selected.id,
                    projects = projects,
                    taskRecords = allTaskRecords,
                    rows = taskRows,
                )
                val tasks = taskRows.asSequence()
                    .filter { (_, task) -> task.area == selected.id && task.project == null && !task.isHeading }
                    .map { (record, task) ->
                        val pos = record.fields[RegistryEntityFields.Task.POSITION].numberValue()
                        val row = placeRow(record, task, pos)
                        val pick = moveSuggestions[record.id]
                        PositionedPlaceTask(if (pick == null) row else row.copy(item = row.item.copy(moveSuggestion = pick)), pos)
                    }
                    .sortedWith(PLACE_TASK_ORDER)
                    .map { it.task }
                    .toList()
                AreasProjectsUiState(
                    destination = selected,
                    isLoading = false,
                    title = title,
                    emoji = container.fields[RegistryEntityFields.Area.EMOJI].stringValue()?.takeIf(String::isNotBlank),
                    notes = notes,
                    notesProposal = notesProposal,
                    notesProposalTimeLabel = notesProposalTimeLabel,
                    projects = projects,
                    areaTasks = tasks,
                    listSort = listSort,
                    sortSnapshots = sortSnapshots(tasks.mapTo(HashSet(), PlaceTaskRow::id)),
                )
            }
            is AreasProjectsDestination.Project -> {
                val projectRows = taskRows.asSequence()
                    .filter { (_, task) -> task.project == selected.id }
                    .map { (record, task) ->
                        val pos = record.fields[RegistryEntityFields.Task.POSITION].numberValue()
                        ProjectTask(
                            recordId = record.id,
                            row = if (task.isHeading) {
                                PlaceTaskRow(record.id, task.title, task.starred, pos)
                            } else {
                                placeRow(record, task, pos)
                            },
                            headingId = record.fields[RegistryEntityFields.Task.HEADING].stringValue(),
                            isHeading = task.isHeading,
                            position = pos,
                        )
                    }
                    .toList()
                val headings = projectRows.filter(ProjectTask::isHeading)
                    .sortedWith(compareBy<ProjectTask>({ it.position ?: Double.MAX_VALUE }, { it.row.title.lowercase() }))
                val headingIds = headings.mapTo(mutableSetOf(), ProjectTask::recordId)
                val visibleTasks = projectRows.filterNot(ProjectTask::isHeading)
                val unsectioned = visibleTasks.filter { it.headingId !in headingIds }
                    .sortedWith(compareBy({ it.position ?: Double.MAX_VALUE }, { it.row.title.lowercase() }))
                    .map(ProjectTask::row)
                val checklist = isChecklist(container)
                val projectRecords = if (checklist) {
                    allTaskRecords.filter { (_, task) -> task.project == selected.id }.map { it.first }
                } else emptyList()
                // A Checklist hides a heading with no active rows (core `projectChecklist`
                // groups); the heading row stays.
                val activeHeadingIds = if (checklist) {
                    ProjectChecklistRules.layout(projectRecords).groups.mapTo(mutableSetOf()) { it.id }
                } else null
                val sections = headings.filter { activeHeadingIds?.contains(it.recordId) ?: true }.map { heading ->
                    PlaceSectionRow(
                        id = heading.recordId,
                        title = heading.row.title,
                        position = heading.position,
                        tasks = visibleTasks.filter { it.headingId == heading.recordId }
                            .sortedWith(compareBy({ it.position ?: Double.MAX_VALUE }, { it.row.title.lowercase() }))
                            .map(ProjectTask::row),
                    )
                }
                val availableAreas = StructureOrder.orderByPosition(
                    items = graph.taskStore.records(RegistryEntityNames.AREA)
                        .filter { it.deletedAt == null }
                        .mapNotNull { record ->
                            record.fields[RegistryEntityFields.Area.TITLE].stringValue()?.let { areaTitle ->
                                record to PlaceAreaOption(
                                    id = record.id,
                                    title = areaTitle,
                                    emoji = record.fields[RegistryEntityFields.Area.EMOJI].stringValue()?.takeIf(String::isNotBlank),
                                )
                            }
                        },
                    position = { it.first.fields[RegistryEntityFields.Area.POSITION].numberValue() },
                    label = { it.second.title },
                ).map { it.second }
                val currentAreaId = container.fields[RegistryEntityFields.Project.AREA].stringValue()?.takeIf(String::isNotBlank)
                val checkedTasks = if (checklist) {
                    allTaskRecords.asSequence()
                        .filter { (_, task) ->
                            task.project == selected.id && task.id !in settle &&
                                task.status == RegistryEntityEnums.TaskStatus.CHECKLIST_CHECKED
                        }
                        .map { (record, task) ->
                            val pos = record.fields[RegistryEntityFields.Task.POSITION].numberValue()
                            PositionedPlaceTask(placeRow(record, task, pos), pos)
                        }
                        .sortedWith(PLACE_TASK_ORDER)
                        .map { it.task }
                        .toList()
                } else emptyList()
                AreasProjectsUiState(
                    destination = selected,
                    isLoading = false,
                    title = title,
                    notes = notes,
                    notesProposal = notesProposal,
                    notesProposalTimeLabel = notesProposalTimeLabel,
                    currentAreaId = currentAreaId,
                    share = ProjectShare.of(container),
                    availableAreas = availableAreas,
                    unsectionedTasks = unsectioned,
                    sections = sections,
                    isChecklist = checklist,
                    checkedTasks = checkedTasks,
                    listSort = listSort,
                    sortSnapshots = sortSnapshots(
                        (unsectioned + sections.flatMap(PlaceSectionRow::tasks)).mapTo(HashSet(), PlaceTaskRow::id),
                    ),
                )
            }
        }
        return pinLeaving(built, selected, allTaskRecords.associateBy { it.first.id }, today, conversations, now)
    }

    /** [built] with the rows that left the page since the last draw pinned while they leave (spec §5.5, §6). */
    private suspend fun pinLeaving(
        built: AreasProjectsUiState,
        selected: AreasProjectsDestination,
        recordsById: Map<String, Pair<SyncRecord, TaskSnapshot>>,
        today: java.time.LocalDate,
        conversations: Map<String, app.septena.core.TaskConversation>,
        now: java.time.Instant,
    ): AreasProjectsUiState {
        val natural = listOf(built.areaTasks, built.unsectionedTasks) + built.sections.map(PlaceSectionRow::tasks)
        val naturalRows = HashMap<String, LeaveRow>()
        for (section in natural) for (row in section) {
            recordsById[row.id]?.let { (record, task) -> LeaveRow.of(record, task) }?.let { naturalRows[row.id] = it }
        }
        suspend fun live(entity: String) = graph.taskStore.records(entity).filter { it.deletedAt == null }.associateBy(SyncRecord::id)
        val areas = live(RegistryEntityNames.AREA)
        val projects = live(RegistryEntityNames.PROJECT)
        val leavesBefore = graph.taskLeave.state.value
        val pinned = leaveTracker.update(
            listKey = selected.key,
            natural = natural,
            naturalRows = naturalRows,
            today = today,
            store = graph.taskLeave,
            pinned = { it.item.leave != null || it.item.isSettling },
            after = { id ->
                recordsById[id]?.let { (record, task) -> LeaveRow.of(record, task) }
                    ?: graph.taskStore.record(RegistryEntityNames.TASK, id)?.let { LeaveRow.of(it) }
            },
            mark = { row, entry ->
                row.copy(
                    item = row.item.leaving(
                        entry = entry,
                        today = today,
                        areaTitle = { areas[it]?.fields?.get(RegistryEntityFields.Area.TITLE).stringValue() },
                        areaEmoji = { areas[it]?.fields?.get(RegistryEntityFields.Area.EMOJI).stringValue()?.takeIf(String::isNotBlank) },
                        projectTitle = { projects[it]?.fields?.get(RegistryEntityFields.Project.TITLE).stringValue() },
                        projectIsChecklist = { id -> projects[id]?.let(::isChecklist) == true },
                    ),
                )
            },
        )
        if (graph.taskLeave.state.value.ghostChecksSince(leavesBefore).isNotEmpty()) {
            _liveHapticCues.tryEmit(HapticCue.Pattern(RegistryHaptics.GHOST_CHECK))
        }
        // The unread corner dot and its pop when an agent replied (docs/HAPTICS_SPEC.md §3.1).
        val moments = remoteMoments.update(
            listKey = selected.key,
            sections = pinned.map { section -> section.map(PlaceTaskRow::item) },
            conversations = conversations,
            finishedGroupKey = null,
            now = now,
        )
        moments.haptic?.let(_liveHapticCues::tryEmit)
        val shown = pinned.mapIndexed { i, section ->
            section.mapIndexed { j, row -> row.copy(item = moments.sections[i][j]) }
        }
        return built.copy(
            areaTasks = shown[0],
            unsectionedTasks = shown[1],
            sections = built.sections.mapIndexed { index, section -> section.copy(tasks = shown[index + 2]) },
        )
    }

    private fun isChecklist(project: SyncRecord): Boolean = when (
        project.fields[RegistryEntityFields.Project.CHECKLIST_MODE].stringValue()
    ) {
        RegistryEntityEnums.ChecklistMode.PLAIN, RegistryEntityEnums.ChecklistMode.GROCERIES -> true
        else -> false
    }

    private fun AreasProjectsDestination.entityName(): String = when (this) {
        is AreasProjectsDestination.Area -> RegistryEntityNames.AREA
        is AreasProjectsDestination.Project -> RegistryEntityNames.PROJECT
    }

    private data class ProjectTask(
        val recordId: String,
        val row: PlaceTaskRow,
        val headingId: String?,
        val isHeading: Boolean,
        val position: Double?,
    )

    private data class PositionedPlaceTask(val task: PlaceTaskRow, val position: Double?)

    private companion object {
        val PLACE_TASK_ORDER = compareBy<PositionedPlaceTask>(
            { it.position ?: Double.MAX_VALUE },
            { it.task.title.lowercase() },
        )
    }
}

private fun JsonValue?.numberValue(): Double? = when (this) {
    is JsonValue.IntegerValue -> value.toDouble()
    is JsonValue.DecimalValue -> value
    else -> null
}
