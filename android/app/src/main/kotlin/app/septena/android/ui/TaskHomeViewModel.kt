package app.septena.android.ui

import app.septena.ui.buildTaskListItem
import app.septena.ui.withFade
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.septena.android.AndroidAppGraph
import app.septena.core.InboxZeroMotionTracker
import app.septena.core.JsonValue
import app.septena.core.LeaveRow
import app.septena.core.TaskLeaveEntry
import app.septena.core.TaskLeaveState
import app.septena.core.TaskLeaveTracker
import app.septena.core.ListSortPreferences
import app.septena.core.ListBands
import app.septena.core.ListSortRules
import app.septena.core.NavigationHistory
import app.septena.core.ProjectShare
import app.septena.core.RegistryActionContext
import app.septena.core.RegistryActionResolver
import app.septena.core.RegistryCatalog
import app.septena.core.ReviewGroupIds
import app.septena.core.ReviewImagePicker
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.WriteRefusals
import app.septena.core.RefusedWriteNotice
import app.septena.core.LevelOffer
import app.septena.core.AgentAccessCopy
import app.septena.core.SmartListResolver
import app.septena.core.SmartListSection
import app.septena.core.StructureOrder
import app.septena.core.SyncRecord
import app.septena.core.SyncTurn
import app.septena.core.TaskAddedVia
import app.septena.core.TaskConversation
import app.septena.core.TaskRefRecord
import app.septena.core.TaskRefResolver
import app.septena.core.TaskFadeRules
import app.septena.core.TaskProvenance
import app.septena.core.TaskSnapshot
import app.septena.core.TaskTimeSlot
import app.septena.core.TaskViewRules
import app.septena.core.WireTimestamp
import app.septena.core.asSyncRecord
import app.septena.core.booleanValue
import app.septena.core.formatUpcomingDayHeader
import app.septena.core.stringValue
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryClearedMotion
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryIconIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames as EntityNames
import app.septena.core.generated.RegistryHaptics
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.generated.RegistryTaskPageBlockIds
import app.septena.ui.FilingSuggestionPill
import app.septena.ui.ReviewImagePreviewModel
import app.septena.ui.ReviewRowContent
import app.septena.ui.SeptenaIconKind
import app.septena.ui.projectIconKind
import app.septena.ui.PlaceGlyph
import app.septena.ui.TaskGroupHeader
import app.septena.ui.AgendaDropRow
import app.septena.ui.AgendaOrder
import app.septena.ui.CalendarAgendaRow
import app.septena.ui.TaskListItem
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale

sealed interface TaskHomeLocation {
    data class SmartList(val destinationId: String) : TaskHomeLocation
    data class Area(val id: String, val title: String) : TaskHomeLocation
    data class Project(val id: String, val title: String) : TaskHomeLocation
}

data class TaskHomeNavigationItem(
    val location: TaskHomeLocation,
    val title: String? = null,
    val emoji: String? = null,
    /** Owning area id for a project item, so the sidebar nests projects under their areas. */
    val parentAreaId: String? = null,
    /** Item count shown on smart-list pills/rows, areas (rolled-up), and projects (matches iOS `SidebarView`). */
    val count: Int? = null,
    /** Done fraction (0..1) for projects, driving the progress ring glyph. */
    val progress: Float = 0f,
    /** Who shares a project. Null = private. */
    val share: ProjectShare? = null,
    /** True for a checklist project: the sidebar draws the dashed checklist glyph, not a ring. */
    val isChecklist: Boolean = false,
)

/**
 * The glyph a place draws in the Move submenu, the move picker and Quick Find: an area's emoji
 * or dot, a project's progress ring or checklist ring ([PlaceGlyph], #1061). Null for a smart list.
 */
val TaskHomeNavigationItem.placeGlyph: PlaceGlyph?
    get() = when (location) {
        is TaskHomeLocation.Area -> PlaceGlyph.Area(emoji)
        is TaskHomeLocation.Project -> PlaceGlyph.Project(isChecklist, progress)
        is TaskHomeLocation.SmartList -> null
    }

/** One section (heading) of the current project page, for the selection Move sheet. */
data class ProjectSectionOption(
    val id: String,
    val title: String,
)

data class TaskHomeUiState(
    val hasLoaded: Boolean = false,
    val location: TaskHomeLocation = TaskHomeLocation.SmartList(RegistryDestinationIds.TODAY),
    /** Smart lists pinned to the top sidebar/nav zone (above Areas & Projects), identical to iOS. */
    val topSmartLists: List<TaskHomeNavigationItem> = emptyList(),
    /** Smart lists pinned to the bottom sidebar/nav zone (below Areas & Projects), identical to iOS. */
    val bottomSmartLists: List<TaskHomeNavigationItem> = emptyList(),
    val areas: List<TaskHomeNavigationItem> = emptyList(),
    val projects: List<TaskHomeNavigationItem> = emptyList(),
    /** Headings of the current project page in list order; empty outside a project or with none. */
    val projectSections: List<ProjectSectionOption> = emptyList(),
    val inboxTasks: List<TaskListItem> = emptyList(),
    val tasks: List<TaskListItem> = emptyList(),
    /** Today's timed tasks: they sit in the Agenda, not in [inboxTasks] or [tasks] (docs/AGENDA_SCHEDULING_SPEC.md §4). */
    val agendaTasks: List<TaskListItem> = emptyList(),
    /** Soft-deleted tasks shown in Logbook's Deleted tab (#460 / #202). */
    val deletedTasks: List<TaskListItem> = emptyList(),
    /** Review's Tracked group (ADR 0066): its header, null when nothing is tracked, and its rows. */
    val trackedGroup: TaskGroupHeader? = null,
    val trackedTasks: List<TaskListItem> = emptyList(),
    val trackedGroupExpanded: Boolean = false,
    /** Review's Faded group: its header, null when nothing faded, and its rows. */
    val fadedGroup: TaskGroupHeader? = null,
    val fadedTasks: List<TaskListItem> = emptyList(),
    val fadedGroupExpanded: Boolean = false,
    val canQuickAdd: Boolean = false,
    val canComplete: Boolean = false,
    val agentsPaused: Boolean = false,
    /** Review ▸ Agent access: the open level offers this build can show (ADR 0098). */
    val levelOffers: List<LevelOffer> = emptyList(),
    /** Open agent requests: the rows of Review. */
    val reviewCount: Int = 0,
    /** When each open agent request (Review or question) came in. */
    val agentRequestTimes: List<java.time.Instant> = emptyList(),
    /** Top-nav Star filter toggle: shows only starred tasks in the current list. */
    val starredOnly: Boolean = false,
    /** The list holds an open starred task: the top bar's Star shows (registry `topBar` `openStarred`). */
    val hasOpenStarred: Boolean = false,
    /** Task ids picked by a long-press; non-empty means the list is in selection mode. */
    val selectedIds: Set<String> = emptySet(),
    /** All currently faded open tasks ready for the Faded sweep sheet. */
    val fadedSweepItems: List<FadeSweepItem> = emptyList(),
    /** Subset of faded tasks since last sweep, shown in the Sunday weekly banner. */
    val weeklySweepItems: List<FadeSweepItem> = emptyList(),
    /** True on sweep day (Sunday) when unswept faded tasks exist and banner wasn't dismissed. */
    val showWeeklySweepBanner: Boolean = false,
    /**
     * The Sort By choice of this list (a `listSort` value), or null when the list has a fixed
     * order and takes no sort (docs/LIST_SORT_SPEC.md §1).
     */
    val listSort: String? = null,
    /**
     * [tasks] before the bands (ADR 0069), null when the list draws no bands. A drag
     * writes its order from these, so the bands never become stored positions.
     */
    val unbandedTasks: List<TaskListItem>? = null,
    val errorMessage: String? = null,
) {
    /** True on a list that bands its groups: Today first, faded last (ADR 0069). */
    val hasBands: Boolean get() = unbandedTasks != null

    /** True when the list shows a sort other than Manual: drag between rows is off (spec §6). */
    val isSorted: Boolean get() = listSort != null && listSort != RegistryEntityEnums.ListSort.MANUAL

    /** The rows the list draws, in order; a folded group draws none. */
    val visibleTasks: List<TaskListItem> by lazy(LazyThreadSafetyMode.PUBLICATION) {
        inboxTasks + tasks + (if (trackedGroupExpanded) trackedTasks else emptyList()) +
            if (fadedGroupExpanded) fadedTasks else emptyList()
    }
}

/** The fields of the Quick Add sheet. */
data class QuickAddDraft(
    val title: String = "",
    val notes: String = "",
    val whenDay: String? = null,
    val deadline: String? = null,
    val starred: Boolean = false,
    val areaId: String? = null,
    val projectId: String? = null,
    val headingId: String? = null,
    val today: Boolean = false,
    val position: Double? = null,
    val useTodayPosition: Boolean = false,
)

private data class LoadedTaskHome(
    val hasLoaded: Boolean,
    val location: TaskHomeLocation,
    val topSmartLists: List<TaskHomeNavigationItem>,
    val bottomSmartLists: List<TaskHomeNavigationItem>,
    val areas: List<TaskHomeNavigationItem>,
    val projects: List<TaskHomeNavigationItem>,
    val projectSections: List<ProjectSectionOption> = emptyList(),
    val inboxTasks: List<TaskListItem>,
    val tasks: List<TaskListItem>,
    val agendaTasks: List<TaskListItem> = emptyList(),
    val deletedTasks: List<TaskListItem> = emptyList(),
    val trackedGroup: TaskGroupHeader? = null,
    val trackedTasks: List<TaskListItem> = emptyList(),
    val fadedGroup: TaskGroupHeader? = null,
    val fadedTasks: List<TaskListItem> = emptyList(),
    val canQuickAdd: Boolean,
    val canComplete: Boolean,
    val agentsPaused: Boolean,
    val levelOffers: List<LevelOffer> = emptyList(),
    val reviewCount: Int = 0,
    /** When each open agent request (Review or question) came in. */
    val agentRequestTimes: List<java.time.Instant> = emptyList(),
    val fadedSweepItems: List<FadeSweepItem> = emptyList(),
    val weeklySweepItems: List<FadeSweepItem> = emptyList(),
    val showWeeklySweepBanner: Boolean = false,
    /** The `listSort` key of this list, null when it takes no sort. */
    val listSortKey: String? = null,
    val listSort: String = RegistryEntityEnums.ListSort.MANUAL,
    /** The listed tasks the core sorts, by id. */
    val sortSnapshots: Map<String, TaskSnapshot> = emptyMap(),
    /** [tasks] before the bands, null when the list draws none (ADR 0069). */
    val unbandedTasks: List<TaskListItem>? = null,
)

/** Reads the store on IO and refreshes from the sync controller's data version flow. */
class TaskHomeViewModel(private val graph: AndroidAppGraph) : ViewModel() {
    private val location = MutableStateFlow<TaskHomeLocation>(
        TaskHomeLocation.SmartList(RegistryDestinationIds.TODAY),
    )
    /** Back / Forward through the lists this window showed (#849), by [historyKey]. */
    private val history = NavigationHistory<String>().apply { visit(historyKey(location.value)) }
    private val starredOnly = MutableStateFlow(false)
    private val selectedIds = MutableStateFlow<Set<String>>(emptySet())
    private val errorMessage = MutableStateFlow<String?>(null)
    /** One answer at a time, so a double tap sends one. */
    private var answeringLevelOffer = false
    private val _dayCleared = MutableStateFlow(0)
    /**
     * Goes up once each time a completion clears the last open task on Today and
     * at least `RegistryClearedMotion.MIN_DONE_TODAY` tasks are done today, the trigger
     * of the day-cleared burst (Apple `TaskListView` `clearedToday`).
     * Undo and reopen never raise it.
     */
    val dayCleared: StateFlow<Int> = _dayCleared
    private val _hapticCues = MutableSharedFlow<HapticCue>(
        extraBufferCapacity = 8,
        onBufferOverflow = BufferOverflow.DROP_OLDEST,
    )
    /**
     * The haptic of each user gesture, emitted when the gesture calls in (docs/HAPTICS_SPEC.md).
     * The screen plays them. Sync and undo never emit: they do not run through these calls.
     */
    val hapticCues: SharedFlow<HapticCue> = _hapticCues
    private val _liveHapticCues = MutableSharedFlow<HapticCue>(
        extraBufferCapacity = 2,
        onBufferOverflow = BufferOverflow.DROP_OLDEST,
    )
    /**
     * The live moments that buzz though the user did not make them (docs/HAPTICS_SPEC.md §3.1):
     * a proposal dropped into the Inbox band, a ghost check, an agent reply, a hand-back. The screen plays them only while it
     * is resumed ([LiveHapticsEffect]).
     */
    val liveHapticCues: SharedFlow<HapticCue> = _liveHapticCues
    /** The list key and the Inbox band rows the last rebuild drew, to find proposals that dropped in. */
    @Volatile private var lastInboxIds: Pair<String, Set<String>>? = null
    /** Agent replies and hand-backs between rebuilds of the same list (docs/HAPTICS_SPEC.md §3.1). */
    private val remoteMoments = RemoteMomentTracker()
    /** Inbox zero motion on Today (docs/INBOX_ZERO_MOTION_SPEC.md). */
    private val inboxZero = InboxZeroMotionTracker(graph.inboxZeroBudget)
    /** The row in inline edit: it keeps its place in a sorted list until the edit ends (spec §6). */
    private val pinnedTaskId = MutableStateFlow<String?>(null)
    /** Review ▸ Tracked starts collapsed, like Faded (docs/REVIEW_SPEC.md §2). */
    private val trackedGroupExpanded = MutableStateFlow(false)
    /** The list key and row order the list showed last, for [pinnedTaskId]. */
    @Volatile private var lastShownOrder: Pair<String?, List<String>> = null to emptyList()
    @Volatile private var filingSuggestionsByTask: Map<String, FilingSuggestion> = emptyMap()
    /** The local day and its done-task count from the last [load] (the Logbook count). */
    @Volatile private var doneTodaySnapshot: Pair<java.time.LocalDate, Int>? = null
    /** The rows the list drew last, to find the rows that left it (docs/TASK_LEAVE_MOTION_SPEC.md §6). */
    private val leaveTracker = TaskLeaveTracker<TaskListItem>(TaskListItem::id)

    @OptIn(ExperimentalCoroutinesApi::class)
    private val loaded: StateFlow<LoadedTaskHome> = combine(
        location,
        graph.sync.dataVersion,
        graph.deviceSettings.changes,
        graph.taskLeave.state,
        combine(graph.levelOffers.offers, graph.agentRuns.runs) { offers, runs -> offers to runs },
    ) { selected, _, _, leaves, _ ->
        selected to leaves
    }.mapLatest { (selected, leaves) ->
        withContext(Dispatchers.IO) { load(selected, leaves) }
    }.onStart {
        // Back from the background: changes made meanwhile do not replay (spec §5.3).
        leaveTracker.reset()
        lastInboxIds = null
        remoteMoments.reset()
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(stopTimeoutMillis = 5_000),
        initialValue = loadInitial(),
    )

    /** [loaded] with the list's Sort By applied off the main thread, inside each group. */
    private val sortedLoaded = combine(loaded, pinnedTaskId) { home, pinned ->
        applyListSort(home, pinned)
    }.flowOn(Dispatchers.Default)

    val state: StateFlow<TaskHomeUiState> = combine(
        sortedLoaded,
        starredOnly,
        selectedIds,
        errorMessage,
        combine(graph.fadeSweepStore.fadedGroupExpanded, trackedGroupExpanded) { faded, tracked -> faded to tracked },
    ) { home, starFilter, selected, error, (fadedGroupExpanded, trackedExpanded) ->
        val smartListId = (home.location as? TaskHomeLocation.SmartList)?.destinationId
        val applyStar = starFilter && smartListId != RegistryDestinationIds.STARRED &&
            smartListId?.let(RegistryCatalog::destinationShowsFilterBar) != false
        val fadedTasks = if (applyStar) home.fadedTasks.filter(TaskListItem::isStarred) else home.fadedTasks
        val trackedTasks = if (applyStar) home.trackedTasks.filter(TaskListItem::isStarred) else home.trackedTasks
        TaskHomeUiState(
            hasLoaded = home.hasLoaded,
            location = home.location,
            topSmartLists = home.topSmartLists,
            bottomSmartLists = home.bottomSmartLists,
            areas = home.areas,
            projects = home.projects,
            projectSections = home.projectSections,
            inboxTasks = if (applyStar) home.inboxTasks.filter(TaskListItem::isStarred) else home.inboxTasks,
            tasks = if (applyStar) home.tasks.filter(TaskListItem::isStarred) else home.tasks,
            agendaTasks = if (applyStar) home.agendaTasks.filter(TaskListItem::isStarred) else home.agendaTasks,
            unbandedTasks = home.unbandedTasks?.let { if (applyStar) it.filter(TaskListItem::isStarred) else it },
            deletedTasks = home.deletedTasks,
            trackedGroup = home.trackedGroup?.takeIf { trackedTasks.isNotEmpty() }?.copy(count = trackedTasks.size),
            trackedTasks = trackedTasks,
            trackedGroupExpanded = trackedExpanded,
            fadedGroup = home.fadedGroup?.takeIf { fadedTasks.isNotEmpty() }?.copy(count = fadedTasks.size),
            fadedTasks = fadedTasks,
            fadedGroupExpanded = fadedGroupExpanded,
            canQuickAdd = home.canQuickAdd,
            canComplete = home.canComplete,
            agentsPaused = home.agentsPaused,
            levelOffers = home.levelOffers,
            reviewCount = home.reviewCount,
            agentRequestTimes = home.agentRequestTimes,
            starredOnly = applyStar,
            hasOpenStarred = (home.inboxTasks + home.tasks + home.trackedTasks + home.fadedTasks).any { it.isStarred && !it.isCompleted },
            selectedIds = selected,
            fadedSweepItems = home.fadedSweepItems,
            weeklySweepItems = home.weeklySweepItems,
            showWeeklySweepBanner = home.showWeeklySweepBanner,
            listSort = home.listSort.takeIf { home.listSortKey != null },
            errorMessage = error,
        )
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(stopTimeoutMillis = 5_000),
        initialValue = TaskHomeUiState(),
    )

    /**
     * Faded (ADR 0044) and agent work (ADR 0046) are groups of Review: opening either opens Review,
     * Faded with its group unfolded.
     */
    fun select(location: TaskHomeLocation) {
        selectedIds.value = emptySet()
        starredOnly.value = false
        graph.taskLeave.clearAll()
        val opensFaded = location == TaskHomeLocation.SmartList(RegistryDestinationIds.FADED)
        val opensAgent = location == TaskHomeLocation.SmartList(RegistryDestinationIds.AGENT)
        if (opensFaded) graph.fadeSweepStore.setFadedGroupExpanded(true)
        val shown = if (opensFaded || opensAgent) TaskHomeLocation.SmartList(RegistryDestinationIds.REVIEW) else location
        this.location.value = shown
        // A step Back or Forward lands here too; the history ignores a visit
        // to the destination it already holds.
        history.visit(historyKey(shown))
    }

    /**
     * Steps Back (Ctrl or Cmd with [) and returns the list to show, or null at the end. A deleted
     * area or project is skipped. The caller shows it through the same path as a tap.
     */
    fun historyBack(): TaskHomeLocation? =
        history.goBack { historyLocation(it) != null }?.let(::historyLocation)

    /** Steps Forward (Ctrl or Cmd with ]); see [historyBack]. */
    fun historyForward(): TaskHomeLocation? =
        history.goForward { historyLocation(it) != null }?.let(::historyLocation)

    /**
     * The list a widget or deep link opens: a destination id, or an `area:<id>` / `project:<id>` key.
     * Falls back to an unresolved Area/Project location on cold launch so the next load fills its title.
     */
    fun launchLocation(key: String): TaskHomeLocation? {
        if (':' !in key) return TaskHomeLocation.SmartList(key)
        historyLocation(key)?.let { return it }
        val (kind, id) = key.split(":", limit = 2).takeIf { it.size == 2 && it[1].isNotBlank() } ?: return null
        return when (kind) {
            "smart" -> TaskHomeLocation.SmartList(id)
            "area" -> TaskHomeLocation.Area(id, "")
            "project" -> TaskHomeLocation.Project(id, "")
            else -> null
        }
    }

    /** The live location for a history key, with its current title; null when it was deleted. */
    private fun historyLocation(key: String): TaskHomeLocation? {
        val (kind, id) = key.split(":", limit = 2).takeIf { it.size == 2 } ?: return null
        val current = state.value
        return when (kind) {
            "smart" -> TaskHomeLocation.SmartList(id)
            "area" -> current.areas.firstOrNull { (it.location as? TaskHomeLocation.Area)?.id == id }?.location
            "project" -> current.projects.firstOrNull { (it.location as? TaskHomeLocation.Project)?.id == id }?.location
            else -> null
        }
    }

    fun toggleFadedGroup() {
        cue(RegistryHaptics.SELECTION)
        val expands = !graph.fadeSweepStore.fadedGroupExpanded.value
        // A folded row must not stay in a selection the user cannot see.
        if (!expands) selectedIds.value -= state.value.fadedTasks.map(TaskListItem::id).toSet()
        graph.fadeSweepStore.setFadedGroupExpanded(expands)
    }

    fun toggleTrackedGroup() {
        cue(RegistryHaptics.SELECTION)
        val expands = !trackedGroupExpanded.value
        // A folded row must not stay in a selection the user cannot see.
        if (!expands) selectedIds.value -= state.value.trackedTasks.map(TaskListItem::id).toSet()
        trackedGroupExpanded.value = expands
    }

    fun toggleStarFilter() {
        cue(RegistryHaptics.SELECTION)
        starredOnly.value = !starredOnly.value
    }

    /** The row in inline edit, or null when no edit is open. */
    init {
        // A crash can leave an empty draft row on this device; drop it once per launch.
        viewModelScope.launch {
            val swept = runCatching { withContext(Dispatchers.IO) { graph.sweepAbandonedInlineDrafts() } }.getOrDefault(0)
            if (swept > 0) graph.sync.noteLocalChange()
        }
        viewModelScope.launch {
            while (isActive) {
                val changed = withContext(Dispatchers.IO) { graph.taskMutator.reconcileRepeatWindows() }
                if (changed) noteLocalChangeAndSync()
                delay(60_000)
            }
        }
    }

    fun setPinnedTask(id: String?) {
        pinnedTaskId.value = id
    }

    /**
     * Sort By on the current list (docs/LIST_SORT_SPEC.md §5): a synced view setting, never a
     * position write, and not on the undo stack. Manual removes the list's key.
     */
    fun setListSort(sort: String) {
        val key = loaded.value.listSortKey ?: return
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    suspend fun liveIds(entity: String): Set<String> =
                        graph.taskStore.records(entity).filter { it.deletedAt == null }.mapTo(HashSet(), SyncRecord::id)
                    val liveProjects = liveIds(EntityNames.PROJECT)
                    val liveAreas = liveIds(EntityNames.AREA)
                    val current = ListSortPreferences.fromSynced(graph.syncedSettings)
                    val next = current.setting(key, sort, liveProjects, liveAreas)
                    // Only the changed lists go to the backend, so another device's sorts survive (#827).
                    if (next != current) {
                        graph.syncedSettingsMutator.set(RegistrySettingKeys.LIST_SORT, next.toJson(), current.patchTo(next))
                    }
                    next != current
                }
            }.onSuccess { changed ->
                errorMessage.value = null
                if (changed) noteLocalChangeAndSync()
            }.onFailure { errorMessage.value = it.message }
        }
    }

    /**
     * The list's Sort By inside each group, then the bands (ADR 0069) on area and project
     * pages, Anytime and Starred: Today first, faded last, inside each group.
     */
    private fun applyListSort(home: LoadedTaskHome, pinned: String?): LoadedTaskHome {
        val sorting = home.listSortKey != null && home.listSort != RegistryEntityEnums.ListSort.MANUAL
        val banding = hasBands(home.location)
        if (!sorting && !banding) {
            lastShownOrder = home.listSortKey to home.tasks.map(TaskListItem::id)
            return home
        }
        val previous = lastShownOrder.takeIf { it.first == home.listSortKey }?.second.orEmpty()
        val sorted = if (sorting) {
            ListSortRules.sortInGroups(
                items = home.tasks,
                sort = home.listSort,
                id = TaskListItem::id,
                groupKey = { it.group?.key },
                snapshot = { home.sortSnapshots[it.id] },
                isFixed = { it.isCompleted || it.leave != null },
            )
        } else {
            home.tasks
        }
        val banded = if (banding) {
            ListBands.bandInGroups(
                items = sorted,
                groupKey = { it.group?.key },
                band = TaskListItem::bandTask,
                isFixed = { it.isCompleted || it.leave != null },
            )
        } else {
            sorted
        }
        val shown = ListSortRules.pin(banded, pinned, previous, TaskListItem::id)
        lastShownOrder = home.listSortKey to shown.map(TaskListItem::id)
        return home.copy(tasks = shown, unbandedTasks = sorted.takeIf { banding })
    }

    /** The lists that band their groups (ADR 0069 §2): area and project pages, Anytime, Starred. */
    private fun hasBands(location: TaskHomeLocation): Boolean = when (location) {
        is TaskHomeLocation.Area, is TaskHomeLocation.Project -> true
        is TaskHomeLocation.SmartList ->
            location.destinationId == RegistryDestinationIds.ANYTIME || location.destinationId == RegistryDestinationIds.STARRED
    }

    /** Long-press enters selection with the row; in selection a tap adds or removes a row. */
    fun toggleSelection(id: String) {
        cue(RegistryHaptics.SELECTION)
        selectedIds.value = selectedIds.value.let { if (id in it) it - id else it + id }
    }

    fun clearSelection() {
        selectedIds.value = emptySet()
    }

    fun setAreaEmoji(areaId: String, emoji: String?) {
        cue(RegistryHaptics.COMMIT)
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.registryEntityMutator.update(
                        EntityNames.AREA,
                        areaId,
                        mapOf(RegistryEntityFields.Area.EMOJI to JsonValue.stringOrNull(emoji?.takeIf(String::isNotBlank))),
                    ) != null
                }
            }.onSuccess { changed ->
                errorMessage.value = null
                if (changed) noteLocalChangeAndSync()
            }.onFailure { errorMessage.value = it.message }
        }
    }

    fun createArea(
        title: String,
        insertIndex: Int? = null,
        onCreated: (TaskHomeLocation.Area) -> Unit = {},
    ) {
        cue(RegistryHaptics.COMMIT)
        val trimmed = title.trim()
        if (trimmed.isEmpty()) return
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    val existing = StructureOrder.orderByPosition(
                        items = graph.taskStore.records(EntityNames.AREA).filter { it.deletedAt == null },
                        position = { it.fields[RegistryEntityFields.Area.POSITION].numberValue() },
                        label = { it.fields[RegistryEntityFields.Area.TITLE].stringValue().orEmpty() },
                    )
                    val existingIds = existing.map { it.id }
                    val appendPos = StructureOrder.nextAppendPosition(
                        existing.map { it.fields[RegistryEntityFields.Area.POSITION].numberValue() },
                    )
                    val created = graph.registryEntityMutator.create(
                        EntityNames.AREA,
                        mapOf(
                            RegistryEntityFields.Area.TITLE to JsonValue.StringValue(trimmed),
                            RegistryEntityFields.Area.POSITION to JsonValue.IntegerValue(appendPos),
                        ),
                    )
                    if (insertIndex != null) {
                        val ordered = existingIds.filter { it != created.id }.toMutableList()
                        ordered.add(insertIndex.coerceIn(0, ordered.size), created.id)
                        ordered.forEachIndexed { idx, id ->
                            graph.registryEntityMutator.update(
                                EntityNames.AREA,
                                id,
                                mapOf(RegistryEntityFields.Area.POSITION to JsonValue.IntegerValue(StructureOrder.reorderPosition(idx))),
                            )
                        }
                    }
                    TaskHomeLocation.Area(created.id, trimmed)
                }
            }.onSuccess { area ->
                errorMessage.value = null
                noteLocalChangeAndSync()
                onCreated(area)
            }.onFailure { errorMessage.value = it.message }
        }
    }

    fun createProject(
        title: String,
        areaId: String? = null,
        insertIndex: Int? = null,
        checklistMode: String? = null,
        onCreated: (TaskHomeLocation.Project) -> Unit = {},
    ) {
        cue(RegistryHaptics.COMMIT)
        val trimmed = title.trim()
        if (trimmed.isEmpty()) return
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    val siblings = StructureOrder.orderByPosition(
                        items = graph.taskStore.records(EntityNames.PROJECT).filter {
                            val status = it.fields[RegistryEntityFields.Project.STATUS].stringValue()
                            it.deletedAt == null &&
                                (status == null || status == RegistryEntityEnums.ProjectStatus.ACTIVE) &&
                                it.fields[RegistryEntityFields.Project.AREA].stringValue() == areaId
                        },
                        position = { it.fields[RegistryEntityFields.Project.POSITION].numberValue() },
                        label = { it.fields[RegistryEntityFields.Project.TITLE].stringValue().orEmpty() },
                    )
                    val siblingIds = siblings.map { it.id }
                    val appendPos = StructureOrder.nextAppendPosition(
                        siblings.map { it.fields[RegistryEntityFields.Project.POSITION].numberValue() },
                    )
                    val fields = buildMap<String, JsonValue> {
                        put(RegistryEntityFields.Project.TITLE, JsonValue.StringValue(trimmed))
                        put(RegistryEntityFields.Project.STATUS, JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.ACTIVE))
                        checklistMode?.let { put(RegistryEntityFields.Project.CHECKLIST_MODE, JsonValue.StringValue(it)) }
                        put(RegistryEntityFields.Project.POSITION, JsonValue.IntegerValue(appendPos))
                        areaId?.let { put(RegistryEntityFields.Project.AREA, JsonValue.StringValue(it)) }
                    }
                    val created = graph.registryEntityMutator.create(EntityNames.PROJECT, fields)
                    if (insertIndex != null) {
                        val ordered = siblingIds.filter { it != created.id }.toMutableList()
                        ordered.add(insertIndex.coerceIn(0, ordered.size), created.id)
                        ordered.forEachIndexed { idx, id ->
                            graph.registryEntityMutator.update(
                                EntityNames.PROJECT,
                                id,
                                mapOf(RegistryEntityFields.Project.POSITION to JsonValue.IntegerValue(StructureOrder.reorderPosition(idx))),
                            )
                        }
                    }
                    TaskHomeLocation.Project(created.id, trimmed)
                }
            }.onSuccess { project ->
                errorMessage.value = null
                noteLocalChangeAndSync()
                onCreated(project)
            }.onFailure { errorMessage.value = it.message }
        }
    }

    fun moveProjectToArea(projectId: String, areaId: String?) {
        cue(RegistryHaptics.COMMIT)
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.registryEntityMutator.update(
                        EntityNames.PROJECT,
                        projectId,
                        mapOf(RegistryEntityFields.Project.AREA to JsonValue.stringOrNull(areaId)),
                    ) != null
                }
            }.onSuccess { changed ->
                errorMessage.value = null
                if (changed) noteLocalChangeAndSync()
            }.onFailure { errorMessage.value = it.message }
        }
    }

    fun renameArea(areaId: String, title: String) {
        cue(RegistryHaptics.COMMIT)
        val trimmed = title.trim()
        if (trimmed.isEmpty()) return
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.registryEntityMutator.update(
                        EntityNames.AREA,
                        areaId,
                        mapOf(RegistryEntityFields.Area.TITLE to JsonValue.StringValue(trimmed)),
                    ) != null
                }
            }.onSuccess { changed ->
                errorMessage.value = null
                if (changed) noteLocalChangeAndSync()
            }.onFailure { errorMessage.value = it.message }
        }
    }

    fun renameProject(projectId: String, title: String) {
        cue(RegistryHaptics.COMMIT)
        val trimmed = title.trim()
        if (trimmed.isEmpty()) return
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.registryEntityMutator.update(
                        EntityNames.PROJECT,
                        projectId,
                        mapOf(RegistryEntityFields.Project.TITLE to JsonValue.StringValue(trimmed)),
                    ) != null
                }
            }.onSuccess { changed ->
                errorMessage.value = null
                if (changed) noteLocalChangeAndSync()
            }.onFailure { errorMessage.value = it.message }
        }
    }

    /** Project ▸ Use as Checklist: sets checklistMode only; id, title, area, headings and rows stay. */
    fun useProjectAsChecklist(projectId: String) {
        cue(RegistryHaptics.COMMIT)
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.registryEntityMutator.update(
                        EntityNames.PROJECT,
                        projectId,
                        mapOf(
                            RegistryEntityFields.Project.CHECKLIST_MODE to
                                JsonValue.StringValue(RegistryEntityEnums.ChecklistMode.PLAIN),
                        ),
                    ) != null
                }
            }.onSuccess { changed ->
                errorMessage.value = null
                if (changed) noteLocalChangeAndSync()
            }.onFailure { errorMessage.value = it.message }
        }
    }

    /**
     * Project ▸ Mark Done / Cancel Project: [status] is a [RegistryEntityEnums.ProjectStatus].
     * Done and cancelled stamp completedAt; active clears it (Apple `ProjectsMutator.setStatus`).
     */
    fun setProjectStatus(projectId: String, status: String) {
        cue(
            when (status) {
                RegistryEntityEnums.ProjectStatus.DONE -> RegistryHaptics.SUCCESS
                RegistryEntityEnums.ProjectStatus.CANCELLED -> RegistryHaptics.WARNING
                else -> RegistryHaptics.COMMIT
            },
        )
        val closes = status != RegistryEntityEnums.ProjectStatus.ACTIVE
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.registryEntityMutator.update(
                        EntityNames.PROJECT,
                        projectId,
                        mapOf(
                            RegistryEntityFields.Project.STATUS to JsonValue.StringValue(status),
                            RegistryEntityFields.Project.COMPLETED_AT to JsonValue.stringOrNull(
                                if (closes) WireTimestamp.format(graph.clock.now()) else null,
                            ),
                        ),
                    ) != null
                }
            }.onSuccess { changed ->
                errorMessage.value = null
                if (changed) {
                    if (closes && (location.value as? TaskHomeLocation.Project)?.id == projectId) {
                        select(TaskHomeLocation.SmartList(RegistryDestinationIds.TODAY))
                    }
                    noteLocalChangeAndSync()
                }
            }.onFailure { errorMessage.value = it.message }
        }
    }

    fun deleteArea(areaId: String) {
        cue(RegistryHaptics.WARNING)
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.registryEntityMutator.delete(EntityNames.AREA, areaId) != null
                }
            }.onSuccess { changed ->
                errorMessage.value = null
                if (changed) {
                    if ((location.value as? TaskHomeLocation.Area)?.id == areaId) {
                        select(TaskHomeLocation.SmartList(RegistryDestinationIds.TODAY))
                    }
                    noteLocalChangeAndSync()
                }
            }.onFailure { errorMessage.value = it.message }
        }
    }

    fun deleteProject(projectId: String) {
        cue(RegistryHaptics.WARNING)
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.registryEntityMutator.delete(EntityNames.PROJECT, projectId) != null
                }
            }.onSuccess { changed ->
                errorMessage.value = null
                if (changed) {
                    if ((location.value as? TaskHomeLocation.Project)?.id == projectId) {
                        select(TaskHomeLocation.SmartList(RegistryDestinationIds.TODAY))
                    }
                    noteLocalChangeAndSync()
                }
            }.onFailure { errorMessage.value = it.message }
        }
    }

    fun reorderAreas(orderedIds: List<String>) {
        cue(RegistryHaptics.COMMIT)
        if (orderedIds.isEmpty()) return
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    orderedIds.forEachIndexed { idx, id ->
                        graph.registryEntityMutator.update(
                            EntityNames.AREA,
                            id,
                            mapOf(RegistryEntityFields.Area.POSITION to JsonValue.IntegerValue(StructureOrder.reorderPosition(idx))),
                        )
                    }
                }
            }.onSuccess {
                errorMessage.value = null
                noteLocalChangeAndSync()
            }.onFailure { errorMessage.value = it.message }
        }
    }

    fun reorderProjects(orderedIds: List<String>) {
        cue(RegistryHaptics.COMMIT)
        if (orderedIds.isEmpty()) return
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    orderedIds.forEachIndexed { idx, id ->
                        graph.registryEntityMutator.update(
                            EntityNames.PROJECT,
                            id,
                            mapOf(RegistryEntityFields.Project.POSITION to JsonValue.IntegerValue(StructureOrder.reorderPosition(idx))),
                        )
                    }
                }
            }.onSuccess {
                errorMessage.value = null
                noteLocalChangeAndSync()
            }.onFailure { errorMessage.value = it.message }
        }
    }

    /** True while a Quick Add write runs, so a second tap on Add cannot create a second task. */
    private var quickAddRunning = false

    /**
     * Creates the Quick Add task. The core decides the date fields (When and
     * deadline go through the same date actions as the task page), and Undo
     * removes the new task in one step. Once the row exists the sheet closes,
     * also when a later field write fails: a retry would create it twice.
     */
    fun quickAdd(draft: QuickAddDraft, onSaved: (taskId: String) -> Unit) {
        val title = draft.title.trim()
        if (title.isEmpty() || quickAddRunning) return
        quickAddRunning = true
        cue(RegistryHaptics.COMMIT)
        errorMessage.value = null
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    val created = graph.taskMutator.create(
                        title = title,
                        area = if (draft.projectId == null) draft.areaId else null,
                        project = draft.projectId,
                        today = draft.today && draft.whenDay == null,
                        notes = draft.notes.trim().takeIf(String::isNotEmpty),
                        heading = if (draft.projectId != null) draft.headingId else null,
                        position = draft.position,
                        addedVia = TaskAddedVia.QUICK_ADD,
                    )
                    val fields = runCatching {
                        draft.whenDay?.let { graph.taskMutator.setWhen(created.id, it) }
                        draft.deadline?.let { graph.taskMutator.setDeadline(created.id, it) }
                        if (draft.starred) graph.taskMutator.setStarred(created.id, true)
                        if (draft.useTodayPosition && draft.position != null) {
                            graph.taskMutator.updateFields(
                                created.id,
                                mapOf(RegistryEntityFields.Task.TODAY_POSITION to JsonValue.DecimalValue(draft.position)),
                            )
                        }
                    }
                    graph.taskUndoHistory.recordCreated(created.asSyncRecord())
                    created.id to fields.exceptionOrNull()
                }
            }
                .onSuccess { (taskId, fieldError) ->
                    errorMessage.value = fieldError?.message
                    noteLocalChangeAndSync()
                    onSaved(taskId)
                }
                .onFailure { errorMessage.value = it.message }
            quickAddRunning = false
        }
    }

    /**
     * Magic Plus (tap or drop): an empty draft row in [draft]'s place, opened
     * inline by the caller (InlineDraft.kt, Apple `createInlineDraftAtDrop`).
     */
    fun createInlineDraft(draft: QuickAddDraft, onCreated: (taskId: String) -> Unit) {
        errorMessage.value = null
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { graph.createInlineDraft(draft) } }
                .onSuccess { taskId ->
                    graph.sync.noteLocalChange()
                    onCreated(taskId)
                }
                .onFailure { errorMessage.value = it.message }
        }
    }

    /** The selected titles, one per line in list order, for the clipboard. */
    fun copySelection(onReady: (String) -> Unit) {
        val ids = selectedIds.value
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    inListOrder(ids)
                        .mapNotNull { id ->
                            graph.taskStore.record(EntityNames.TASK, id)
                                ?.fields?.get(RegistryEntityFields.Task.TITLE).stringValue()
                        }
                        .joinToString("\n")
                }
            }.onSuccess { text ->
                clearSelection()
                if (text.isNotEmpty()) onReady(text)
            }.onFailure { errorMessage.value = it.message }
        }
    }

    /** [ids] in the order the list draws them; ids the list does not draw go last. */
    private fun inListOrder(ids: Collection<String>): List<String> {
        val order = state.value.visibleTasks.map { it.id }
        return ids.sortedBy { id -> order.indexOf(id).let { if (it < 0) Int.MAX_VALUE else it } }
    }

    /** Selects every row of the list, or clears the selection when all are selected. */
    fun toggleSelectAll() {
        val visible = state.value.visibleTasks.map { it.id }.toSet()
        selectedIds.value = if (selectedIds.value.containsAll(visible)) emptySet() else visible
    }

    /** True when every task in [ids] is on Today, so the batch Today action removes them. */
    suspend fun allOnToday(ids: Set<String>): Boolean = withContext(Dispatchers.IO) {
        if (ids.isEmpty()) return@withContext false
        val now = graph.clock.now()
        val today = graph.clock.today(now)
        val shares = ProjectShare.byProject(graph.taskStore)
        ids.all { id ->
            val record = graph.taskStore.record(EntityNames.TASK, id) ?: return@all false
            val snapshot = runCatching { TaskSnapshot.from(record, shares) }.getOrNull() ?: return@all false
            TaskViewRules.membership(snapshot, today, now).isOnToday
        }
    }

    /** Complete, Cancel, Delete or Today on the whole selection, as one undo step. */
    fun applyToSelection(
        actionId: String,
        todayEnabled: Boolean = true,
        mode: app.septena.sharedcore.RescheduleMode = app.septena.sharedcore.RescheduleMode.MAKE_EXCEPTION,
    ) {
        if (selectedIds.value.isNotEmpty()) {
            // Done from a menu is success; Cancel and Delete are warning (docs/HAPTICS_SPEC.md §2).
            cue(
                when (actionId) {
                    RegistryActionIds.TASK_TOGGLE_COMPLETE -> RegistryHaptics.SUCCESS
                    RegistryActionIds.TASK_CANCEL, RegistryActionIds.TASK_DELETE -> RegistryHaptics.WARNING
                    else -> RegistryHaptics.COMMIT
                },
            )
            noteInboxGesture(selectedIds.value)
        }
        if (actionId == RegistryActionIds.TASK_TOGGLE_COMPLETE) {
            val isLogbook = (location.value as? TaskHomeLocation.SmartList)?.destinationId == RegistryDestinationIds.LOGBOOK
            val reviewKeys = if ((location.value as? TaskHomeLocation.SmartList)?.destinationId == RegistryDestinationIds.REVIEW) {
                loaded.value.tasks.associate { it.id to it.group?.key }
            } else {
                emptyMap()
            }
            batchGesture { ids ->
                if (!isLogbook) {
                    // A Checklist row moves to Checked at once: no settle (#860).
                    for (id in ids) {
                        if (!graph.taskMutator.isChecklistRow(id)) graph.taskLeave.settle(id, reviewGroupId = reviewKeys[id])
                    }
                }
                graph.completeTasks(ids)
            }
            return
        }
        batch { id ->
            when (actionId) {
                RegistryActionIds.TASK_CANCEL -> graph.taskMutator.cancel(id)
                RegistryActionIds.TASK_DELETE -> graph.taskMutator.delete(id)
                RegistryActionIds.TASK_TOGGLE_TODAY -> graph.taskMutator.setToday(id, todayEnabled, mode)
                    // Today is engagement: an agent proposal is accepted (as iOS).
                    .also { graph.taskMutator.acknowledge(id) }
                else -> error("Unsupported batch action: $actionId")
            }
        }
    }

    /** True when rescheduling any of [ids] onto [targetDay] requires the fixed-repeat prompt (#573). */
    suspend fun anyNeedsFixedRepeatPrompt(ids: Collection<String>, targetDay: String?): Boolean {
        if (ids.isEmpty() || targetDay == null) return false
        return withContext(Dispatchers.IO) {
            ids.any { id ->
                val record = graph.taskStore.record(EntityNames.TASK, id)
                record != null && app.septena.core.TaskMutator.needsFixedRepeatReschedulePrompt(record.fields, targetDay)
            }
        }
    }

    /** When for the whole selection; null clears it. */
    fun setWhenForSelection(
        day: String?,
        mode: app.septena.sharedcore.RescheduleMode = app.septena.sharedcore.RescheduleMode.MAKE_EXCEPTION,
    ) {
        cue(RegistryHaptics.COMMIT)
        noteInboxGesture(selectedIds.value)
        // Scheduling is engagement: an agent proposal is accepted (as iOS).
        batch { id -> graph.taskMutator.setWhen(id, day, mode).also { graph.taskMutator.acknowledge(id) } }
    }

    /** When for [ids] from the row menu; null clears it. */
    fun setWhen(
        ids: Set<String>,
        day: String?,
        mode: app.septena.sharedcore.RescheduleMode = app.septena.sharedcore.RescheduleMode.MAKE_EXCEPTION,
    ) {
        cue(RegistryHaptics.COMMIT)
        noteInboxGesture(ids)
        // Scheduling is engagement: an agent proposal is accepted (as iOS).
        runGesture(ids) { graph.captureTaskEdits(it) { id -> graph.taskMutator.setWhen(id, day, mode).also { graph.taskMutator.acknowledge(id) } } }
    }

    /** Deadline for [ids] from the row menu; null clears it. */
    fun setDeadline(ids: Set<String>, day: String?) {
        cue(RegistryHaptics.COMMIT)
        noteInboxGesture(ids)
        runGesture(ids) { graph.captureTaskEdits(it) { id -> graph.taskMutator.setDeadline(id, day) } }
    }

    /** The line the next undo toast shows in place of the generic one (#1665). */
    val pendingUndoLine = PendingUndoLine()

    /**
     * Arms the "Moved to <list>" line for the move that starts now. It stays only if the move
     * records an undo entry: a move that writes nothing is settled away after the write window.
     */
    fun armMovedLine(text: String) {
        pendingUndoLine.arm(text, System.currentTimeMillis(), graph.taskUndoHistory.state.value.latestEditId)
        viewModelScope.launch {
            delay(MOVED_LINE_SETTLE_MS)
            pendingUndoLine.settle(graph.taskUndoHistory.state.value.latestEditId)
        }
    }

    /** Move the whole selection to an area, a project, or (both null) the Inbox. */
    /** Files one task from the row menu's Move submenu (docs/TASK_ROW_MENU_SPEC.md). Both null = Inbox. */
    fun moveTask(id: String, areaId: String?, projectId: String?) {
        noteInboxGesture(listOf(id))
        // Filing is engagement: an agent proposal is accepted, as with a selection move.
        editTask(id) { graph.taskMutator.moveToList(id, areaId, projectId).also { graph.taskMutator.acknowledge(id) } }
    }

    fun moveSelection(areaId: String?, projectId: String?) {
        cue(RegistryHaptics.COMMIT)
        noteInboxGesture(selectedIds.value)
        // Filing is engagement: an agent proposal is accepted (as iOS).
        batch { id -> graph.taskMutator.moveToList(id, areaId, projectId).also { graph.taskMutator.acknowledge(id) } }
    }

    /** Files the selection under a heading of the current project, or out of every heading when [headingId] is null. */
    fun moveSelectionToSection(headingId: String?) {
        cue(RegistryHaptics.COMMIT)
        batch { id -> moveTaskToSection(graph, id, headingId) }
    }

    /**
     * Reorders [ids] in place (and optionally files them into [targetGroupKey] or Inbox)
     * as one undoable edit, writing `todayPosition` on Today and `position` elsewhere
     * (`docs/DRAG_AND_DROP.md` §4–5).
     */
    fun reorderTasks(
        ids: List<String>,
        positions: List<Double>,
        useTodayPosition: Boolean,
        targetGroupKey: String? = null,
        moveToInbox: Boolean = false,
    ) {
        if (ids.isNotEmpty()) {
            cue(RegistryHaptics.COMMIT)
            noteInboxGesture(ids)
        }
        if (ids.isEmpty() || positions.size < ids.size) return
        val positionKey = if (useTodayPosition) {
            RegistryEntityFields.Task.TODAY_POSITION
        } else {
            RegistryEntityFields.Task.POSITION
        }
        selectedIds.value = emptySet()
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    val ordered = ids.zip(positions)
                    graph.captureTaskEdits(ids.toSet()) { id ->
                        val pos = ordered.firstOrNull { it.first == id }?.second ?: return@captureTaskEdits
                        val changes = linkedMapOf<String, JsonValue>(
                            positionKey to JsonValue.DecimalValue(pos),
                        )
                        when {
                            moveToInbox -> {
                                changes[RegistryEntityFields.Task.AREA] = JsonValue.Null
                                changes[RegistryEntityFields.Task.PROJECT] = JsonValue.Null
                                changes[RegistryEntityFields.Task.HEADING] = JsonValue.Null
                            }
                            targetGroupKey != null && targetGroupKey.startsWith("area:") -> {
                                changes[RegistryEntityFields.Task.AREA] = JsonValue.StringValue(targetGroupKey.removePrefix("area:"))
                                changes[RegistryEntityFields.Task.PROJECT] = JsonValue.Null
                                changes[RegistryEntityFields.Task.HEADING] = JsonValue.Null
                            }
                            targetGroupKey != null && targetGroupKey.startsWith("project:") -> {
                                changes[RegistryEntityFields.Task.AREA] = JsonValue.Null
                                changes[RegistryEntityFields.Task.PROJECT] = JsonValue.StringValue(targetGroupKey.removePrefix("project:"))
                                changes[RegistryEntityFields.Task.HEADING] = JsonValue.Null
                            }
                        }
                        graph.taskMutator.updateFields(id, changes)
                    }
                }
            }.onSuccess {
                errorMessage.value = null
                noteLocalChangeAndSync()
            }.onFailure { errorMessage.value = it.message }
        }
    }

    /** Star (true) or Unstar on [ids] from a selection's row menu (#1120), as one undo step. */
    fun setStarred(ids: Set<String>, starred: Boolean) {
        cue(RegistryHaptics.COMMIT)
        selectionGesture(ids) { targets ->
            graph.captureTaskEdits(targets) { id -> graph.taskMutator.setStarred(id, starred) }
        }
    }

    /** Duplicate on [ids] from a selection's row menu: one undo step removes every copy. */
    fun duplicate(ids: Set<String>) {
        cue(RegistryHaptics.COMMIT)
        selectionGesture(ids) { targets ->
            val copies = mutableListOf<SyncRecord>()
            try {
                for (id in inListOrder(targets)) {
                    graph.taskMutator.duplicate(id)?.let { copies.add(it.asSyncRecord()) }
                }
            } finally {
                graph.taskUndoHistory.recordCreated(copies)
            }
        }
    }

    /** Got It Back on the waiting tasks of [ids] from a selection's row menu, as one undo step. */
    fun gotItBack(ids: Set<String>) {
        cue(RegistryHaptics.COMMIT)
        selectionGesture(ids) { targets ->
            graph.captureTaskEdits(targets) { id -> graph.taskMutator.gotItBack(id) }
        }
    }

    /**
     * Adds [tagId] to every task in [ids], or removes it from every task ([assign] false), as one
     * undo step (iOS `TagPickerSheet(taskIDs:)`). The selection stays while the picker is open.
     */
    fun setTag(ids: Set<String>, tagId: String, assign: Boolean) {
        cue(RegistryHaptics.COMMIT)
        runGesture(ids) { targets ->
            graph.captureTaskEdits(targets) { id -> writeTag(id, tagId, assign) }
        }
    }

    /** Finds the tag named [name] or creates it, then adds it to every task in [ids] as one undo step. */
    fun createTag(ids: Set<String>, name: String) {
        val trimmed = name.trim().take(app.septena.core.generated.RegistryEntityLimits.TAG_NAME_MAX.toInt())
        if (trimmed.isEmpty()) return
        cue(RegistryHaptics.COMMIT)
        runGesture(ids) { targets ->
            val tag = graph.taskStore.records(EntityNames.TAG).firstOrNull { record ->
                record.deletedAt == null &&
                    record.fields[RegistryEntityFields.Tag.NAME].stringValue()?.equals(trimmed, ignoreCase = true) == true
            } ?: graph.registryEntityMutator.create(
                EntityNames.TAG,
                mapOf(RegistryEntityFields.Tag.NAME to JsonValue.StringValue(trimmed)),
            )
            graph.captureTaskEdits(targets) { id -> writeTag(id, tag.id, assign = true) }
        }
    }

    private suspend fun writeTag(id: String, tagId: String, assign: Boolean) {
        val current = (graph.taskStore.record(EntityNames.TASK, id)?.fields?.get(RegistryEntityFields.Task.TAGS) as? JsonValue.ArrayValue)
            ?.values?.mapNotNull { it.stringValue() }.orEmpty()
        val next = if (assign) (current + tagId).distinct() else current - tagId
        if (next != current) graph.taskMutator.setTags(id, next)
    }

    /** Runs [gesture], which records its own undo step, on [ids] from a selection's row menu, and ends the selection. */
    private fun selectionGesture(ids: Set<String>, gesture: suspend (Set<String>) -> Unit) {
        if (ids.isEmpty()) return
        selectedIds.value = selectedIds.value - ids
        runGesture(ids, gesture)
    }

    private fun batch(write: suspend (String) -> Unit) =
        batchGesture { ids -> graph.captureTaskEdits(ids) { id -> write(id) } }

    /** Runs [gesture], which records its own undo step, on the selection and clears it. */
    private fun batchGesture(gesture: suspend (Set<String>) -> Unit) {
        val ids = selectedIds.value
        if (ids.isEmpty()) return
        selectedIds.value = emptySet()
        runGesture(ids, gesture)
    }

    /** Runs [gesture], which records its own undo step, on [ids]. */
    private fun runGesture(ids: Set<String>, gesture: suspend (Set<String>) -> Unit) {
        if (ids.isEmpty()) return
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) { gesture(ids) }
            }.onSuccess { errorMessage.value = null; noteLocalChangeAndSync() }
                .onFailure { errorMessage.value = it.message; noteLocalChangeAndSync() }
        }
    }

    private fun cue(eventId: String) {
        _hapticCues.tryEmit(HapticCue.Event(eventId))
    }

    private val isTodayList: Boolean
        get() = (location.value as? TaskHomeLocation.SmartList)?.destinationId == RegistryDestinationIds.TODAY

    /**
     * Records a user gesture on [ids] for Inbox zero (§2 item 3). Call it at the gesture,
     * before the write. [clearedToday]: the same gesture clears Today, so only the burst plays.
     */
    fun noteInboxGesture(ids: Collection<String>, clearedToday: Boolean = false) {
        if (!isTodayList || ids.isEmpty()) return
        inboxZero.recordGesture(ids, state.value.inboxTasks.mapTo(HashSet()) { it.id }, clearedToday)
    }

    /** Evaluates Inbox zero for the list the screen shows now (spec §2, §5). */
    fun observeInboxZero(
        isToday: Boolean,
        inboxIds: Set<String>,
        filterActive: Boolean,
        reduceMotion: Boolean,
    ): InboxZeroMotionTracker.Outcome = inboxZero.observe(
        isToday = isToday,
        inboxIds = inboxIds,
        filterActive = filterActive,
        // The Android Inbox band does not fold.
        isCollapsed = false,
        today = graph.clock.today(graph.clock.now()).toString(),
        reduceMotion = reduceMotion,
    )

    fun finishInboxZeroMotion() = inboxZero.finishMotion()

    fun cancelInboxZeroMotion(): Boolean = inboxZero.cancelMotion()

    fun complete(id: String) = completeTask(id, playHaptic = true)

    /** Review ▸ Accept: it completes the task, so it plays success, not the check pattern. */
    fun acceptReview(id: String) {
        cue(RegistryHaptics.SUCCESS)
        completeTask(id, playHaptic = false)
    }

    /** Retries a failed agent start (`POST /v1/tasks/:id/runs/:runId/retry`, #1914). */
    fun retryFailedRun(taskId: String, runId: String? = null) {
        val targetRunId = runId ?: graph.agentRuns.latestFailedRun(taskId)?.id ?: return
        viewModelScope.launch {
            val languageTag = Locale.getDefault().toLanguageTag()
            val runsCopy = AgentAccessCopy.load(languageTag).runs
            try {
                when (val result = graph.access.retryAgentRun(taskId, targetRunId)) {
                    is app.septena.transport.SeptenaAccessClient.AgentRunRetryResult.Ok -> {
                        graph.agentRuns.upsert(result.run)
                        graph.sync.requestSync()
                    }
                    app.septena.transport.SeptenaAccessClient.AgentRunRetryResult.Paused ->
                        errorMessage.value = runsCopy.paused
                    app.septena.transport.SeptenaAccessClient.AgentRunRetryResult.Stopped ->
                        errorMessage.value = runsCopy.stopped
                    app.septena.transport.SeptenaAccessClient.AgentRunRetryResult.Stale ->
                        graph.sync.requestSync()
                }
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                errorMessage.value = WriteRefusals.prompt(RefusedWriteNotice(RegistryPromptIds.CHANGE_NOT_SAVED), languageTag).title
            }
        }
    }

    /** Allow or Not now on a level offer (ADR 0098). The server decides; the row leaves when it answered. */
    fun answerLevelOffer(offer: LevelOffer, allow: Boolean) {
        if (answeringLevelOffer) return
        answeringLevelOffer = true
        viewModelScope.launch {
            val languageTag = Locale.getDefault().toLanguageTag()
            try {
                val saved = graph.access.answerLevelOffer(offer, allow)
                graph.levelOffers.answered(offer.id)
                errorMessage.value = AgentAccessCopy.load(languageTag).offer.ended.takeIf { allow && !saved }
                graph.sync.requestSync()
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                errorMessage.value = WriteRefusals.prompt(RefusedWriteNotice(RegistryPromptIds.CHANGE_NOT_SAVED), languageTag).title
            } finally {
                answeringLevelOffer = false
            }
        }
    }

    private fun completeTask(id: String, playHaptic: Boolean) {
        if (graph.taskLeave.isSettling(id)) {
            graph.taskLeave.cancel(id)
            inboxZero.cancelGesture(listOf(id))
            viewModelScope.launch {
                runCatching {
                    withContext(Dispatchers.IO) { graph.reopenTask(id) }
                }
                    .onSuccess {
                        errorMessage.value = null
                        noteLocalChangeAndSync()
                    }
                    .onFailure { errorMessage.value = it.message }
            }
            return
        }
        val destId = (location.value as? TaskHomeLocation.SmartList)?.destinationId
        val reviewGroupKey = if (destId == RegistryDestinationIds.REVIEW) {
            loaded.value.tasks.firstOrNull { it.id == id }?.group?.key
        } else {
            null
        }
        // Read before the flip, excluding [id]: after the flip this task is done, so
        // "no other open row on Today" is Apple's `!items.contains { $0.status == .open }`.
        // The burst also needs a real day: MIN_DONE_TODAY done today, this task included.
        // The last load's count does not hold [id] yet (its write comes below), so add 1.
        val clearedToday = destId == RegistryDestinationIds.TODAY &&
            state.value.visibleTasks.none { it.id != id && !it.isCompleted && !it.isSettling && it.leave == null } &&
            doneTodayIncluding() >= RegistryClearedMotion.MIN_DONE_TODAY
        val row = state.value.visibleTasks.firstOrNull { it.id == id }
        // A checked row reopens: no haptic, as on Apple.
        if (playHaptic && row?.isCompleted != true) {
            val onToday = row?.isOnToday == true || destId == RegistryDestinationIds.TODAY
            _hapticCues.tryEmit(HapticCue.Pattern(completionPattern(isToday = onToday, clearedToday = clearedToday)))
        }
        if (row?.isCompleted != true) noteInboxGesture(listOf(id), clearedToday = clearedToday)
        // Set only when the completion itself landed; a Checklist row never plays it.
        var clearsToday = false
        viewModelScope.launch {
            runCatching {
                // A Checklist row checks and reopens with the core patch and moves at
                // once: no settle. Its checked row reopens here too (#860).
                val checklist = withContext(Dispatchers.IO) { graph.taskMutator.isChecklistRow(id) }
                if (checklist) {
                    withContext(Dispatchers.IO) {
                        val checked = graph.taskStore.record(EntityNames.TASK, id)
                            ?.fields?.get(RegistryEntityFields.Task.STATUS).stringValue() ==
                            app.septena.core.generated.RegistryEntityEnums.TaskStatus.CHECKLIST_CHECKED
                        if (checked) graph.reopenTask(id) else graph.completeTask(id)
                    }
                    return@runCatching
                }
                if (destId != RegistryDestinationIds.LOGBOOK) {
                    graph.taskLeave.settle(id, reviewGroupId = reviewGroupKey)
                }
                withContext(Dispatchers.IO) { graph.completeTask(id) }
                clearsToday = true
            }
                .onSuccess {
                    errorMessage.value = null
                    if (clearsToday && clearedToday) _dayCleared.value += 1
                    noteLocalChangeAndSync()
                }
                .onFailure {
                    graph.taskLeave.cancel(id)
                    inboxZero.cancelGesture(listOf(id))
                    errorMessage.value = it.message
                }
        }
    }

    /** Tasks done today counting the one completed now: the last load's count plus 1. */
    private fun doneTodayIncluding(): Int {
        val today = graph.clock.today(graph.clock.now())
        val base = doneTodaySnapshot?.takeIf { it.first == today }?.second ?: 0
        return base + 1
    }

    /** Assign To: [memberId] of the task's shared project, or null for nobody. */
    fun assign(id: String, memberId: String?) {
        cue(RegistryHaptics.COMMIT)
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.captureTaskEdit(id) { check(graph.taskMutator.assign(id, memberId) != null) }
                }
            }.onSuccess { errorMessage.value = null; noteLocalChangeAndSync() }
                .onFailure { errorMessage.value = it.message }
        }
    }

    fun toggleStar(id: String) {
        cue(RegistryHaptics.COMMIT)
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    val record = graph.taskStore.record(EntityNames.TASK, id) ?: error("Task is unavailable")
                    val starred = record.fields[RegistryEntityFields.Task.STARRED].booleanValue() == true
                    graph.captureTaskEdit(id) {
                        check(graph.taskMutator.setStarred(id, !starred) != null)
                    }
                }
            }.onSuccess { errorMessage.value = null; noteLocalChangeAndSync() }
                .onFailure { errorMessage.value = it.message }
        }
    }

    fun delete(id: String) {
        cue(RegistryHaptics.WARNING)
        noteInboxGesture(listOf(id))
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.captureTaskEdit(id) { check(graph.taskMutator.delete(id) != null) }
                }
            }.onSuccess { errorMessage.value = null; noteLocalChangeAndSync() }
                .onFailure { errorMessage.value = it.message }
        }
    }

    fun keepFaded(id: String) = editTask(id) { graph.taskMutator.keepFaded(id) }

    /** Review ▸ Tracked ▸ Bring Back (ADR 0066): the conversation's end state goes back to open. */
    fun bringBack(id: String) {
        cue(RegistryHaptics.COMMIT)
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { check(graph.bringBackTracked(id)) } }
                .onSuccess { errorMessage.value = null; noteLocalChangeAndSync() }
                .onFailure { errorMessage.value = it.message }
        }
    }

    /** Waiting On… (docs/REVIEW_SPEC.md §6): the name, and the When date (null clears it). */
    fun setWaiting(id: String, name: String, checkBack: String?) =
        editTask(id) { graph.taskMutator.setWaiting(id, name, checkBack, changesWhen = true) }

    /** Got It Back: ends manual waiting and/or takes back a shared task you assigned. */
    fun gotItBack(id: String) = editTask(id) { graph.taskMutator.gotItBack(id) }

    fun letGoFaded(id: String) = editTask(id, touches = false, haptic = RegistryHaptics.WARNING) { graph.taskMutator.letGoFaded(id) }

    /** One-tap filing from an Inbox suggestion capsule (`edit.filing-suggestion`, #368). */
    fun applyFilingSuggestion(id: String) {
        noteInboxGesture(listOf(id))
        val suggestion = filingSuggestionsByTask[id] ?: return
        val changes = when (suggestion.kind) {
            FilingSuggestion.Kind.AREA -> mapOf(
                RegistryEntityFields.Task.AREA to JsonValue.StringValue(suggestion.id),
                RegistryEntityFields.Task.PROJECT to JsonValue.Null,
            )
            FilingSuggestion.Kind.PROJECT -> mapOf(
                RegistryEntityFields.Task.AREA to JsonValue.Null,
                RegistryEntityFields.Task.PROJECT to JsonValue.StringValue(suggestion.id),
            )
        }
        editTask(id) { graph.taskMutator.updateFields(id, changes) }
    }

    /** Drops all remaining sweep rows in ONE undo entry (`docs/TASK_FADE_SPEC.md` §5). */
    fun letGoFadedBatch(ids: List<String>) {
        if (ids.isNotEmpty()) cue(RegistryHaptics.WARNING)
        if (ids.isEmpty()) return
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.captureTaskEdits(ids, touches = false) { id -> graph.taskMutator.letGoFaded(id) }
                }
            }.onSuccess { errorMessage.value = null; noteLocalChangeAndSync() }
                .onFailure { errorMessage.value = it.message; noteLocalChangeAndSync() }
        }
    }

    fun dismissWeeklySweepBanner() = writeSweepState {
        graph.fadeSweepStore.dismissSweepForCurrentWeek(graph.clock.now())
    }

    fun markSweepCompleted() = writeSweepState {
        graph.fadeSweepStore.markSweepCompleted(graph.clock.now())
    }

    private fun writeSweepState(write: suspend () -> Unit) {
        viewModelScope.launch {
            // The device copy is written first, so the banner reloads right even when the synced write fails.
            runCatching { withContext(Dispatchers.IO) { write() } }
                .onSuccess { errorMessage.value = null }
                .onFailure { errorMessage.value = it.message }
            noteLocalChangeAndSync()
        }
    }

    /** One undoable task edit off the main thread, then a sync. */
    private fun editTask(
        id: String,
        touches: Boolean = true,
        haptic: String = RegistryHaptics.COMMIT,
        edit: suspend () -> Any?,
    ) {
        cue(haptic)
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.captureTaskEdit(id, touches) { check(edit() != null) }
                }
            }.onSuccess { errorMessage.value = null; noteLocalChangeAndSync() }
                .onFailure { errorMessage.value = it.message }
        }
    }

    /**
     * Drops one or more tasks onto an Agenda gap on [dayIso] (`YYYY-MM-DD`), computing sequential
     * start times via [AgendaOrder.dropStart], scheduling [dayIso] when needed, and writing
     * `setTimeSlot` in a single undo entry (`docs/AGENDA_SCHEDULING_SPEC.md` §5). Rejects headings,
     * completed tasks, and Inbox proposals.
     */
    fun setTimeFromAgendaDrop(
        ids: List<String>,
        aboveKey: String?,
        belowKey: String?,
        dayIso: String,
        calendarEvents: List<CalendarAgendaRow>,
    ) {
        val uniqueIds = ids.distinct()
        if (uniqueIds.isEmpty()) return
        val parsedDay = runCatching { LocalDate.parse(dayIso) }.getOrNull() ?: return
        val dayStartMillis = parsedDay.atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        val eventsByKey = calendarEvents.associateBy { "cal:${it.id}" }

        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    val now = graph.clock.now()
                    val today = graph.clock.today(now)
                    val todayIso = today.toString()

                    val validSnapshots = uniqueIds.mapNotNull { id ->
                        val record = graph.taskStore.record(EntityNames.TASK, id) ?: return@mapNotNull null
                        if (record.deletedAt != null) return@mapNotNull null
                        val snapshot = TaskSnapshot.from(record)
                        if (snapshot.kind == RegistryEntityEnums.TaskKind.HEADING) return@mapNotNull null
                        if (snapshot.status != RegistryEntityEnums.TaskStatus.OPEN) return@mapNotNull null
                        val membership = TaskViewRules.membership(snapshot, today, now)
                        if (TaskProvenance.isInboxProposal(membership.inTriageBand, snapshot.source)) return@mapNotNull null
                        snapshot to membership
                    }
                    if (validSnapshots.size != uniqueIds.size || validSnapshots.isEmpty()) return@withContext false

                    suspend fun resolveDropRow(key: String?): AgendaDropRow? {
                        if (key == null) return null
                        if (key.startsWith("cal:")) {
                            val event = eventsByKey[key] ?: return null
                            return AgendaOrder.dropRow(event, dayStartMillis)
                        }
                        if (key.startsWith("agenda-task:")) {
                            val taskId = key.removePrefix("agenda-task:")
                            val record = graph.taskStore.record(EntityNames.TASK, taskId) ?: return null
                            val snap = TaskSnapshot.from(record)
                            val (h, m) = TaskTimeSlot.parse(snap.startTime) ?: return null
                            return AgendaDropRow.Task(start = h * 60 + m, durationMinutes = snap.durationMinutes)
                        }
                        return null
                    }

                    val above = resolveDropRow(aboveKey)
                    val below = resolveDropRow(belowKey)
                    val starts = AgendaOrder.dropStarts(
                        above = above,
                        below = below,
                        durations = validSnapshots.map { it.first.durationMinutes },
                    )
                    val isToday = dayIso == todayIso
                    val planned = validSnapshots.zip(starts).mapNotNull { (pair, startMinute) ->
                        val (snap, membership) = pair
                        val hhmm = TaskTimeSlot.hhmm(startMinute / 60, startMinute % 60)
                        val duration = snap.durationMinutes?.takeIf { it > 0 } ?: AgendaOrder.DEFAULT_DURATION_MINUTES
                        val needsTodayMove = isToday && snap.scheduled != null && snap.scheduled != todayIso
                        val needsDayMove = !isToday && snap.scheduled != dayIso
                        val needsTimeWrite = needsTodayMove || needsDayMove ||
                            snap.startTime != hhmm ||
                            snap.durationMinutes != duration ||
                            (isToday && !membership.isOnToday)
                        if (!needsTimeWrite) null else Triple(snap, hhmm, duration)
                    }
                    if (planned.isEmpty()) return@withContext false

                    val planById = planned.associateBy { it.first.id }
                    graph.captureTaskEdits(planned.map { it.first.id }) { id ->
                        val (snap, hhmm, duration) = planById[id] ?: return@captureTaskEdits
                        if (isToday) {
                            if (snap.scheduled != null && snap.scheduled != todayIso) {
                                graph.taskMutator.setWhen(id, todayIso)
                            }
                        } else if (snap.scheduled != dayIso) {
                            graph.taskMutator.setWhen(id, dayIso)
                        }
                        graph.taskMutator.setTimeSlot(id, hhmm, duration.toLong(), snap.timeZone)
                    }
                    true
                }
            }.onSuccess { wrote ->
                if (wrote) {
                    cue(RegistryHaptics.COMMIT)
                    noteInboxGesture(uniqueIds)
                    clearSelection()
                    errorMessage.value = null
                    noteLocalChangeAndSync()
                }
            }.onFailure { errorMessage.value = it.message }
        }
    }

    /** Reschedules dragged Upcoming tasks onto [dayIso] (`YYYY-MM-DD`) in one undoable edit. */
    fun rescheduleToDay(
        ids: List<String>,
        dayIso: String,
        mode: app.septena.sharedcore.RescheduleMode = app.septena.sharedcore.RescheduleMode.MAKE_EXCEPTION,
    ) {
        if (ids.isNotEmpty()) {
            cue(RegistryHaptics.COMMIT)
            noteInboxGesture(ids)
        }
        if (ids.isEmpty()) return
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.captureTaskEdits(ids.toSet()) { id -> graph.taskMutator.setWhen(id, dayIso, mode).also { graph.taskMutator.acknowledge(id) } }
                }
            }.onSuccess {
                clearSelection()
                errorMessage.value = null
                noteLocalChangeAndSync()
            }.onFailure { errorMessage.value = it.message }
        }
    }

    fun restore(id: String) {
        cue(RegistryHaptics.COMMIT)
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.captureTaskEdit(id) { check(graph.taskMutator.restore(id) != null) }
                }
            }.onSuccess { errorMessage.value = null; noteLocalChangeAndSync() }
                .onFailure { errorMessage.value = it.message }
        }
    }

    /** Permanently deletes one or more trashed tasks (Delete Permanently / Empty Trash, #460). */
    fun purgeTasks(ids: List<String>) {
        cue(RegistryHaptics.WARNING)
        if (ids.isEmpty()) return
        viewModelScope.launch {
            graph.taskLeave.noteLocal(ids)
            runCatching {
                withContext(Dispatchers.IO) {
                    for (id in ids) {
                        graph.taskMutator.purge(id)
                    }
                }
            }.onSuccess {
                clearSelection()
                errorMessage.value = null
                noteLocalChangeAndSync()
            }.onFailure { errorMessage.value = it.message }
        }
    }

    fun duplicate(id: String) {
        cue(RegistryHaptics.COMMIT)
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    val copy = graph.taskMutator.duplicate(id) ?: error("Task is unavailable")
                    graph.taskUndoHistory.recordCreated(copy.asSyncRecord())
                }
            }.onSuccess { errorMessage.value = null; noteLocalChangeAndSync() }
                .onFailure { errorMessage.value = it.message }
        }
    }

    fun shareText(id: String, onReady: (String) -> Unit) = shareText(setOf(id), onReady)

    /**
     * Share text (iOS `TaskShareText`): one task is its title and notes; several tasks are their
     * titles, one per line in list order. Sharing several tasks ends the selection, as Copy does.
     */
    fun shareText(ids: Set<String>, onReady: (String) -> Unit) {
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    val tasks = inListOrder(ids).mapNotNull { graph.taskStore.record(EntityNames.TASK, it) }
                    if (tasks.isEmpty()) error("Task is unavailable")
                    val task = tasks.singleOrNull()
                    if (task == null) {
                        tasks.joinToString("\n") { it.fields[RegistryEntityFields.Task.TITLE].stringValue().orEmpty() }
                    } else {
                        val title = task.fields[RegistryEntityFields.Task.TITLE].stringValue().orEmpty()
                        val notes = task.fields[RegistryEntityFields.Task.NOTES].stringValue()
                            ?.trim()
                            .orEmpty()
                        if (notes.isEmpty()) title else "$title\n\n$notes"
                    }
                }
            }.onSuccess { text ->
                if (ids.size > 1) selectedIds.value = selectedIds.value - ids
                onReady(text)
            }.onFailure { errorMessage.value = it.message }
        }
    }

    fun setAgentsPaused(paused: Boolean) {
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    graph.syncedSettingsMutator.set(
                        RegistrySettingKeys.AGENTS_PAUSED,
                        JsonValue.BooleanValue(paused),
                    )
                }
            }.onSuccess {
                errorMessage.value = null
                noteLocalChangeAndSync()
            }.onFailure { errorMessage.value = it.message }
        }
    }

    private fun noteLocalChangeAndSync() {
        graph.sync.noteLocalChange()
        graph.sync.requestSync()
    }

    private fun loadInitial() = LoadedTaskHome(
        hasLoaded = false,
        location = TaskHomeLocation.SmartList(RegistryDestinationIds.TODAY),
        topSmartLists = emptyList(),
        bottomSmartLists = emptyList(),
        areas = emptyList(),
        projects = emptyList(),
        inboxTasks = emptyList(),
        tasks = emptyList(),
        canQuickAdd = false,
        canComplete = true,
        agentsPaused = false,
    )

    private suspend fun load(
        selected: TaskHomeLocation,
        leaves: TaskLeaveState = TaskLeaveState(),
    ): LoadedTaskHome {
        // The completion settle keeps a checked row in its own list; other leaves pin below.
        val settle = leaves.entries.filterValues(TaskLeaveEntry::settles)
        val selectedDestId = (selected as? TaskHomeLocation.SmartList)?.destinationId
        val needsFullHistory = selectedDestId == RegistryDestinationIds.LOGBOOK
        // Fast path for Today / active lists: read only open + soft-deleted tasks (skips thousands of Logbook rows),
        // plus any rows currently lingering in the completion settle window.
        val taskRecords = if (needsFullHistory) {
            graph.taskStore.records(EntityNames.TASK)
        } else {
            val active = graph.taskStore.activeTasks()
            if (settle.isEmpty()) {
                active
            } else {
                val present = active.mapTo(HashSet(active.size), SyncRecord::id)
                val settlingExtra = settle.keys
                    .filter { it !in present }
                    .mapNotNull { id -> graph.taskStore.record(EntityNames.TASK, id) }
                if (settlingExtra.isEmpty()) active else active + settlingExtra
            }
        }
        val areaRecords = StructureOrder.orderByPosition(
            items = graph.taskStore.records(EntityNames.AREA)
                .filter { it.deletedAt == null }
                .mapNotNull { record ->
                    record.fields[RegistryEntityFields.Area.TITLE].stringValue()?.let { title ->
                        val position = record.fields[RegistryEntityFields.Area.POSITION].numberValue()
                        Triple(
                            position,
                            title,
                            TaskHomeNavigationItem(
                                location = TaskHomeLocation.Area(record.id, title),
                                title = title,
                                emoji = record.fields[RegistryEntityFields.Area.EMOJI].stringValue()?.takeIf(String::isNotBlank),
                            ),
                        )
                    }
                },
            position = { it.first },
            label = { it.second },
        ).map { it.third }
        val projectRecords = StructureOrder.orderByPosition(
            items = graph.taskStore.records(EntityNames.PROJECT)
                .filter { it.deletedAt == null }
                .filter {
                    val status = it.fields[RegistryEntityFields.Project.STATUS].stringValue()
                    status == null || status == RegistryEntityEnums.ProjectStatus.ACTIVE
                }
                .mapNotNull { record ->
                    record.fields[RegistryEntityFields.Project.TITLE].stringValue()?.let { title ->
                        val position = record.fields[RegistryEntityFields.Project.POSITION].numberValue()
                        val parentAreaId = record.fields[RegistryEntityFields.Project.AREA].stringValue()
                            ?.takeIf(String::isNotBlank)
                        Triple(
                            position,
                            title,
                            TaskHomeNavigationItem(
                                location = TaskHomeLocation.Project(record.id, title),
                                title = title,
                                parentAreaId = parentAreaId,
                                share = ProjectShare.of(record),
                                isChecklist = record.fields[RegistryEntityFields.Project.CHECKLIST_MODE].stringValue() != null,
                            ),
                        )
                    }
                },
            position = { it.first },
            label = { it.second },
        ).map { it.third }

        val agentsPaused = graph.syncedSettings.value(RegistrySettingKeys.AGENTS_PAUSED).booleanValue() ?: false
        val listSorts = ListSortPreferences.fromSynced(graph.syncedSettings)

        val areaTitles = areaRecords.mapNotNull { item ->
            val area = item.location as? TaskHomeLocation.Area ?: return@mapNotNull null
            area.id to area.title
        }.toMap()
        val projectTitles = projectRecords.mapNotNull { item ->
            val project = item.location as? TaskHomeLocation.Project ?: return@mapNotNull null
            project.id to project.title
        }.toMap()
        val checklistProjectIds = projectRecords.filter { it.isChecklist }
            .mapNotNull { (it.location as? TaskHomeLocation.Project)?.id }
            .toSet()

        val baseCatalog = TaskRowMetadataCatalog.load(graph.taskStore)
        val allSnapshots = taskRecords.mapNotNull { record ->
            runCatching { record to baseCatalog.snapshot(record) }.getOrNull()
        }
        val now = graph.clock.now()
        val today = graph.clock.today(now)
        // Load all turns in 2 bulk queries (cached) and evaluate only relevant conversations ONCE.
        val turnsByTask = graph.taskStore.allTurnsByTask()
        val relevantTaskIds = if (needsFullHistory) null else allSnapshots.mapTo(HashSet(allSnapshots.size)) { it.second.id }
        val convoRecords = graph.taskStore.records(EntityNames.CONVO)
            .asSequence()
            .filter { it.deletedAt == null }
            .filter { relevantTaskIds == null || it.id in relevantTaskIds }
            .associateBy(SyncRecord::id)
        val conversations = convoRecords.mapValues { (id, record) ->
            runCatching { TaskConversation.from(record, turnsByTask[id].orEmpty()) }.getOrNull()
        }
        val projectParentAreaTitle = projectRecords.mapNotNull { item ->
            val proj = item.location as? TaskHomeLocation.Project ?: return@mapNotNull null
            val areaTitle = item.parentAreaId?.let(areaTitles::get) ?: return@mapNotNull null
            proj.id to areaTitle
        }.toMap()
        val reviewFallback = RegistryCatalog.surface(RegistryTaskPageBlockIds.TASK_PAGE_CONVERSATION)
            ?.fields?.get("reviewFallback")?.stringValue().orEmpty()
        val inboxLabel = RegistryCatalog.destinationTitle(RegistryDestinationIds.INBOX).orEmpty()
        val convoStates = HashMap<String, app.septena.core.ConversationSnapshotState>(conversations.size)
        for ((id, convo) in conversations) {
            if (convo != null) {
                runCatching { convo.evaluate(now) }.getOrNull()?.let { convoStates[id] = it }
            }
        }
        val metadataCatalog = baseCatalog.copy(
            questionTaskIds = convoStates.filterValues { it.hasOpenProviderQuestion }.keys,
        )

        val reviewGroups = groupHeaders(RegistryDestinationIds.REVIEW)
        // Review ▸ Tracked rows link to the issue the work went to (docs/REVIEW_SPEC.md §2).
        val refsByTask: Map<String, List<TaskRefRecord>> =
            if ((selected as? TaskHomeLocation.SmartList)?.destinationId == RegistryDestinationIds.REVIEW) {
                graph.taskStore.records(EntityNames.TASK_REF).mapNotNull(TaskRefRecord::from).groupBy(TaskRefRecord::taskId)
            } else {
                emptyMap()
            }
        // Review ▸ Finished work rows show the newest attached image preview above Accept (#1915).
        val attachmentsByTask: Map<String, List<SyncRecord>> =
            if ((selected as? TaskHomeLocation.SmartList)?.destinationId == RegistryDestinationIds.REVIEW) {
                graph.taskStore.records(EntityNames.ATTACHMENT)
                    .filter { it.deletedAt == null }
                    .groupBy { it.fields[RegistryEntityFields.Attachment.TASK_ID].stringValue().orEmpty() }
            } else {
                emptyMap()
            }

        // Compute core TaskViewMembership ONCE per open non-heading non-deleted task
        // (avoids ~8,000 redundant JNA roundtrips across Done/Cancelled Logbook rows).
        val memberships = HashMap<String, app.septena.core.TaskViewMembership>(allSnapshots.size)
        var todayCount = 0
        var upcomingCount = 0
        var repeatingCount = 0
        var anytimeCount = 0
        val offerCopy = AgentAccessCopy.load(Locale.getDefault().toLanguageTag())
        val levelOffers = graph.levelOffers.offers.value.filter { offerCopy.offerLines(it) != null }
        val failedRunsByTask = graph.agentRuns.failedRunsByTask()
        var reviewCount = 0
        val agentRequestTimes = mutableListOf<java.time.Instant>()
        var agentCount = 0
        var waitingCount = 0
        var trackedCount = 0
        var starredCount = 0
        var fadedCount = 0
        var deletedCount = 0
        val zoneId = java.time.ZoneId.systemDefault()
        var doneTodayCount = if (needsFullHistory) 0 else graph.taskStore.countDoneTasksOnLocalDay(today, zoneId)
        val projectOpenCounts = mutableMapOf<String, Int>()
        val projectDoneCounts = mutableMapOf<String, Int>()
        val areaDirectOpenCounts = mutableMapOf<String, Int>()
        val activeProjectAreaById = projectRecords.mapNotNull { item ->
            val proj = item.location as? TaskHomeLocation.Project ?: return@mapNotNull null
            item.parentAreaId?.let { proj.id to it }
        }.toMap()

        val fadedSweepList = mutableListOf<FadeSweepItem>()
        for ((record, snapshot) in allSnapshots) {
            if (snapshot.isHeading) continue
            if (snapshot.deletedAt != null) {
                deletedCount += 1
                continue
            }
            val convoState = convoStates[snapshot.id]

            when (snapshot.status) {
                RegistryEntityEnums.TaskStatus.OPEN -> {
                    val membership = TaskViewRules.membership(snapshot, today, now)
                    memberships[snapshot.id] = membership
                    if (membership.matchesView[RegistryDestinationIds.TODAY] == true) todayCount += 1
                    if (membership.matchesView[RegistryDestinationIds.UPCOMING] == true) upcomingCount += 1
                    if (membership.matchesView[RegistryDestinationIds.ANYTIME] == true) anytimeCount += 1
                    if (TaskViewRules.matchesView(snapshot, membership, RegistryDestinationIds.REPEATING)) repeatingCount += 1
                    val reviewGroup = TaskViewRules.reviewGroup(
                        snapshot,
                        convoState?.reviewGroup,
                        convoState?.agentStage,
                        hasFailedStart = snapshot.id in failedRunsByTask,
                    )
                    // The badge counts what waits on an answer: questions and finished work. Agent work in
                    // progress keeps Review in the sidebar without a badge; faded tasks are counted apart.
                    if (reviewGroup in ReviewGroupIds.BADGE) reviewCount += 1
                    if (reviewGroup in ReviewGroupIds.AGENT_WORK) agentCount += 1
                    if (reviewGroup == ReviewGroupIds.WAITING) waitingCount += 1
                    // Tracked is not in the badge, but keeps Review in the sidebar (ADR 0066).
                    if (reviewGroup == ReviewGroupIds.TRACKED) trackedCount += 1
                    val requestedAt = when {
                        convoState?.needsHumanReview == true -> conversations[snapshot.id]?.endStateAt
                        convoState?.awaitsHuman == true -> conversations[snapshot.id]?.lastTurnAt
                        else -> null
                    }
                    requestedAt?.let { runCatching { java.time.OffsetDateTime.parse(it).toInstant() }.getOrNull() }
                        ?.let(agentRequestTimes::add)
                    if (TaskFadeRules.isFaded(snapshot.fadedAt)) {
                        fadedCount += 1
                        val fadedInstant = snapshot.fadedAt?.let { runCatching { java.time.Instant.parse(it) }.getOrNull() }
                        val touchedInstant = snapshot.touchedAt?.let { runCatching { java.time.Instant.parse(it) }.getOrNull() }
                        val createdInstant = snapshot.createdAt?.let { runCatching { java.time.Instant.parse(it) }.getOrNull() }
                        val listName = snapshot.project?.let(projectTitles::get) ?: snapshot.area?.let(areaTitles::get)
                        fadedSweepList += FadeSweepItem(
                            id = snapshot.id,
                            title = snapshot.title,
                            reason = FadeSweepRules.sweepReason(
                                touchedAt = touchedInstant,
                                createdAt = createdInstant,
                                created = snapshot.created,
                                listName = listName,
                                scheduled = snapshot.scheduled,
                                now = now,
                                inboxLabel = inboxLabel,
                                zoneId = zoneId,
                            ),
                            fadedAt = fadedInstant,
                        )
                    } else {
                        if (snapshot.starred) starredCount += 1
                        // A tracked task leaves its area and project counts (ADR 0066).
                        val projId = snapshot.project.takeUnless { membership.isTracked }
                        val areaId = snapshot.area.takeUnless { membership.isTracked }
                        if (projId != null) {
                            projectOpenCounts[projId] = (projectOpenCounts[projId] ?: 0) + 1
                        } else if (areaId != null) {
                            areaDirectOpenCounts[areaId] = (areaDirectOpenCounts[areaId] ?: 0) + 1
                        }
                    }
                }
                RegistryEntityEnums.TaskStatus.DONE -> {
                    val completedAt = record.fields[RegistryEntityFields.Task.COMPLETED_AT].stringValue()
                    val completedDay = completedAt?.let {
                        runCatching { java.time.Instant.parse(it).atZone(zoneId).toLocalDate() }.getOrNull()
                            ?: runCatching { java.time.LocalDate.parse(it.take(10)) }.getOrNull()
                    }
                    // The fast path counted these in the store already (settling rows are done
                    // there too): count here only on the full-history Logbook read.
                    if (needsFullHistory && completedDay == today) doneTodayCount += 1
                    snapshot.project?.let { projId ->
                        projectDoneCounts[projId] = (projectDoneCounts[projId] ?: 0) + 1
                    }
                    if (snapshot.id in settle) {
                        memberships[snapshot.id] = TaskViewRules.membership(
                            snapshot.copy(status = RegistryEntityEnums.TaskStatus.OPEN),
                            today,
                            now,
                        )
                    }
                }
            }
        }

        val areaRolledUpCounts = mutableMapOf<String, Int>().apply {
            areaDirectOpenCounts.forEach { (areaId, count) -> put(areaId, count) }
            projectOpenCounts.forEach { (projId, count) ->
                val parentArea = activeProjectAreaById[projId] ?: return@forEach
                put(parentArea, (this[parentArea] ?: 0) + count)
            }
        }

        val countedAreas = areaRecords.map { item ->
            val areaId = (item.location as? TaskHomeLocation.Area)?.id
            item.copy(count = areaId?.let { areaRolledUpCounts[it] ?: 0 } ?: 0)
        }
        val countedProjects = projectRecords.map { item ->
            val projId = (item.location as? TaskHomeLocation.Project)?.id
            val open = projId?.let { projectOpenCounts[it] ?: 0 } ?: 0
            val done = projId?.let { projectDoneCounts[it] ?: 0 } ?: 0
            val total = open + done
            item.copy(
                count = open,
                progress = if (total > 0) done.toFloat() / total.toFloat() else 0f,
            )
        }

        val nonEmptyDestinations = buildSet {
            if (reviewCount > 0 || agentCount > 0 || waitingCount > 0 || trackedCount > 0 || fadedCount > 0 ||
                // A level offer is not in the badge either, but it waits here (ADR 0098).
                levelOffers.isNotEmpty() ||
                (selected as? TaskHomeLocation.SmartList)?.destinationId == RegistryDestinationIds.REVIEW
            ) {
                add(RegistryDestinationIds.REVIEW)
            }
            if (starredCount > 0) add(RegistryDestinationIds.STARRED)
            if (deletedCount > 0) add(RegistryDestinationIds.RECENTLY_DELETED)
        }

        doneTodaySnapshot = today to doneTodayCount

        fun smartListCount(destinationId: String): Int? = when (destinationId) {
            RegistryDestinationIds.TODAY -> todayCount
            RegistryDestinationIds.UPCOMING -> upcomingCount
            RegistryDestinationIds.REPEATING -> repeatingCount
            RegistryDestinationIds.ANYTIME -> anytimeCount
            RegistryDestinationIds.REVIEW -> reviewCount.takeIf { it > 0 }
            RegistryDestinationIds.STARRED -> starredCount.takeIf { it > 0 }
            RegistryDestinationIds.LOGBOOK -> doneTodayCount.takeIf { it > 0 }
            RegistryDestinationIds.RECENTLY_DELETED -> deletedCount.takeIf { it > 0 }
            else -> null
        }

        val topSmartListItems = SmartListResolver.visibleFromSynced(
            graph.syncedSettings,
            nonEmptyIds = nonEmptyDestinations,
            section = SmartListSection.TOP,
        ).filter { it.id in SHELL_DESTINATIONS }
            .map {
                TaskHomeNavigationItem(
                    location = TaskHomeLocation.SmartList(it.id),
                    count = smartListCount(it.id),
                )
            }
        val bottomSmartListItems = SmartListResolver.visibleFromSynced(
            graph.syncedSettings,
            nonEmptyIds = nonEmptyDestinations,
            section = SmartListSection.BOTTOM,
        ).filter { it.id in SHELL_DESTINATIONS }
            .map {
                TaskHomeNavigationItem(
                    location = TaskHomeLocation.SmartList(it.id),
                    count = smartListCount(it.id),
                )
            }
        val resolvedLocation = when (selected) {
            is TaskHomeLocation.Area -> areaRecords.firstOrNull {
                (it.location as? TaskHomeLocation.Area)?.id == selected.id
            }?.location ?: selected
            is TaskHomeLocation.Project -> projectRecords.firstOrNull {
                (it.location as? TaskHomeLocation.Project)?.id == selected.id
            }?.location ?: selected
            is TaskHomeLocation.SmartList -> selected
        }

        val inbox = mutableListOf<PositionedTask>()
        val visible = mutableListOf<PositionedTask>()
        val deleted = mutableListOf<PositionedTask>()
        val currentDestinationId = (resolvedLocation as? TaskHomeLocation.SmartList)?.destinationId
        val filingSuggestionsEnabled = graph.deviceSettings.bool(RegistrySettingKeys.TASKS_FILING_SUGGESTIONS)
        val shouldSuggestInline = filingSuggestionsEnabled && (
            currentDestinationId == RegistryDestinationIds.TODAY ||
                currentDestinationId == RegistryDestinationIds.INBOX
            )
        val nextSuggestions = linkedMapOf<String, FilingSuggestion>()
        // The "Move to" pill draws the suggested list's sidebar glyph (#368).
        val moveToArrow = ((RegistryCatalog.document("icons").fields["icons"] as? JsonValue.ObjectValue)
            ?.fields?.get(RegistryIconIds.ACTION_MOVE_TO) as? JsonValue.ObjectValue)
            ?.fields?.get("material").stringValue()
        val areaItemsById = countedAreas.associateBy { (it.location as? TaskHomeLocation.Area)?.id }
        val projectItemsById = countedProjects.associateBy { (it.location as? TaskHomeLocation.Project)?.id }
        fun filingPill(target: FilingSuggestion): FilingSuggestionPill = when (target.kind) {
            FilingSuggestion.Kind.AREA -> FilingSuggestionPill(
                title = target.title,
                isArea = true,
                emoji = areaItemsById[target.id]?.emoji,
                arrowMaterial = moveToArrow,
            )
            FilingSuggestion.Kind.PROJECT -> projectItemsById[target.id].let { item ->
                FilingSuggestionPill(
                    title = target.title,
                    isArea = false,
                    isChecklist = item?.isChecklist == true,
                    progress = item?.progress ?: 0f,
                    arrowMaterial = moveToArrow,
                )
            }
        }
        if (shouldSuggestInline && (areaRecords.isNotEmpty() || projectRecords.isNotEmpty())) {
            val training = allSnapshots.map { (rec, snap) ->
                FilingTrainingTask(
                    id = snap.id,
                    title = snap.title,
                    notes = rec.fields[RegistryEntityFields.Task.NOTES].stringValue(),
                    areaId = snap.area,
                    projectId = snap.project,
                    isCancelled = snap.status == RegistryEntityEnums.TaskStatus.CANCELLED,
                )
            }
            val areaTargets = areaRecords.mapNotNull { item ->
                val a = item.location as? TaskHomeLocation.Area ?: return@mapNotNull null
                FilingTarget(FilingSuggestion.Kind.AREA, a.id, a.title)
            }
            val projectTargets = projectRecords.mapNotNull { item ->
                val p = item.location as? TaskHomeLocation.Project ?: return@mapNotNull null
                FilingTarget(FilingSuggestion.Kind.PROJECT, p.id, p.title)
            }
            graph.filingSuggestions.prepare(training, areaTargets, projectTargets)
        }
        for ((record, snapshot) in allSnapshots) {
            val membership = memberships[snapshot.id] ?: TaskViewRules.INACTIVE_MEMBERSHIP
            when (resolvedLocation) {
                is TaskHomeLocation.SmartList -> {
                    if (resolvedLocation.destinationId == RegistryDestinationIds.LOGBOOK &&
                        snapshot.deletedAt != null &&
                        !snapshot.isHeading
                    ) {
                        val deletedItem = taskListItem(
                            record = record,
                            snapshot = snapshot,
                            membership = membership,
                            selected = resolvedLocation,
                            areaTitles = areaTitles,
                            projectTitles = projectTitles,
                            catalog = metadataCatalog,
                            today = today,
                            now = now,
                            showTodayIndicator = false,
                            isLogbook = true,
                        )
                        deleted += PositionedTask(
                            item = deletedItem,
                            position = null,
                            archiveDate = record.deletedAt,
                            areaId = snapshot.area,
                            projectId = snapshot.project,
                        )
                        continue
                    }
                    val settleEntry = settle[snapshot.id]
                    val isSettling = settleEntry != null && resolvedLocation.destinationId != RegistryDestinationIds.LOGBOOK
                    val conversation = conversations[snapshot.id]
                    val convoState = convoStates[snapshot.id]
                    val matchSnapshot = if (isSettling && snapshot.status != RegistryEntityEnums.TaskStatus.OPEN) {
                        snapshot.copy(status = RegistryEntityEnums.TaskStatus.OPEN)
                    } else {
                        snapshot
                    }
                    // The group header of a Review row; a task with no group there is not in the list.
                    val groupHeader = when (resolvedLocation.destinationId) {
                        RegistryDestinationIds.REVIEW ->
                            (if (isSettling) settleEntry?.reviewGroupId?.let { key -> reviewGroups.values.firstOrNull { it.key == key } } else null)
                                ?: reviewGroups[TaskViewRules.reviewGroup(
                                    matchSnapshot,
                                    convoState?.reviewGroup,
                                    convoState?.agentStage,
                                    hasFailedStart = snapshot.id in failedRunsByTask,
                                )]
                        else -> null
                    }
                    val listed = when (resolvedLocation.destinationId) {
                        RegistryDestinationIds.REVIEW -> groupHeader != null
                        else -> TaskViewRules.matchesView(matchSnapshot, membership, resolvedLocation.destinationId)
                    }
                    if (!listed) continue
                    val inTodayInbox = resolvedLocation.destinationId == RegistryDestinationIds.TODAY && membership.inTodayInbox
                    val isLooseTodayCapture = resolvedLocation.destinationId == RegistryDestinationIds.TODAY &&
                        snapshot.status == RegistryEntityEnums.TaskStatus.OPEN &&
                        snapshot.scheduled == null &&
                        snapshot.deadline == null &&
                        snapshot.area == null &&
                        snapshot.project == null &&
                        snapshot.today
                    val suggestedTarget = if (shouldSuggestInline &&
                        snapshot.project == null &&
                        (inTodayInbox || isLooseTodayCapture || resolvedLocation.destinationId == RegistryDestinationIds.INBOX)
                    ) {
                        graph.filingSuggestions.suggest(
                            title = snapshot.title,
                            notes = record.fields[RegistryEntityFields.Task.NOTES].stringValue(),
                        )?.takeUnless { s ->
                            (s.kind == FilingSuggestion.Kind.AREA && snapshot.area == s.id) ||
                                (s.kind == FilingSuggestion.Kind.PROJECT && snapshot.project == s.id)
                        }?.also { nextSuggestions[snapshot.id] = it }
                    } else null
                    val item = taskListItem(
                        record = record,
                        snapshot = snapshot,
                        membership = membership,
                        selected = resolvedLocation,
                        areaTitles = areaTitles,
                        projectTitles = projectTitles,
                        catalog = metadataCatalog,
                        today = today,
                        now = now,
                        showTodayIndicator = resolvedLocation.destinationId != RegistryDestinationIds.TODAY && !inTodayInbox,
                        isLogbook = resolvedLocation.destinationId == RegistryDestinationIds.LOGBOOK,
                    ).withFade(snapshot, conversation, now, today)
                        .let { base ->
                            var out = base
                            if (suggestedTarget != null) out = out.copy(filingSuggestion = filingPill(suggestedTarget))
                            if (isSettling) out = out.copy(isSettling = true, isFadingOut = settleEntry?.fadingOut == true)
                            out
                        }
                    val rowPosition = record.fields[positionField(resolvedLocation.destinationId)].numberValue()
                        ?: record.fields[RegistryEntityFields.Task.POSITION].numberValue()
                    val positioned = PositionedTask(
                        when (resolvedLocation.destinationId) {
                            RegistryDestinationIds.REVIEW -> {
                                // The one Review row (docs/REVIEW_SPEC.md §2, #854) for every group but Faded (Tracked adds its issue link).
                                val groupId = reviewGroups.entries.firstOrNull { it.value == groupHeader }?.key
                                if (groupId == null || groupId == ReviewGroupIds.FADED) {
                                    item.copy(group = groupHeader, position = rowPosition)
                                } else {
                                    val trackedLink = if (groupId == ReviewGroupIds.TRACKED) {
                                        TaskRefResolver.trackedLink(refsByTask[snapshot.id].orEmpty())
                                    } else {
                                        null
                                    }
                                    item.copy(
                                        group = groupHeader,
                                        position = rowPosition,
                                        trackedNote = conversation?.endStateNote?.trim()?.takeIf(String::isNotEmpty)
                                            .takeIf { groupId == ReviewGroupIds.TRACKED },
                                        trackedLinkUrl = trackedLink?.second,
                                        trackedLinkTitle = trackedLink?.let { (ref, url) -> ref.displayTitle(url) },
                                        reviewRow = reviewRowContent(
                                            groupId = groupId,
                                            snapshot = snapshot,
                                            conversation = conversation,
                                            turns = turnsByTask[snapshot.id].orEmpty(),
                                            refs = refsByTask[snapshot.id].orEmpty(),
                                            attachments = attachmentsByTask[snapshot.id].orEmpty(),
                                            waitingName = snapshot.effectiveWaitingOn,
                                            listLabel = run {
                                                val projTitle = snapshot.project?.let(projectTitles::get)
                                                val areaTitle = snapshot.area?.let(areaTitles::get)
                                                    ?: snapshot.project?.let(projectParentAreaTitle::get)
                                                when {
                                                    areaTitle != null && projTitle != null -> "$areaTitle › $projTitle"
                                                    projTitle != null -> projTitle
                                                    areaTitle != null -> areaTitle
                                                    else -> inboxLabel
                                                }
                                            },
                                            reviewFallback = reviewFallback,
                                            failedRun = failedRunsByTask[snapshot.id],
                                            runsCopy = offerCopy.runs,
                                            today = today,
                                            now = now,
                                        ),
                                    )
                                }
                            }
                            RegistryDestinationIds.UPCOMING -> {
                                val dayIso = membership.upcomingDay
                                val dayHeader = dayIso?.let { iso ->
                                    val parsed = runCatching { java.time.LocalDate.parse(iso) }.getOrNull()
                                    val label = parsed?.let { formatUpcomingDayHeader(it, today) } ?: iso
                                    TaskGroupHeader(
                                        key = "day:$iso",
                                        title = label,
                                        iconKind = SeptenaIconKind.Upcoming,
                                        targetLocationKey = "day:$iso",
                                    )
                                }
                                item.copy(
                                    group = dayHeader,
                                    groupTitle = dayHeader?.title,
                                    position = rowPosition,
                                )
                            }
                            else -> item.copy(group = groupHeader, position = rowPosition)
                        },
                        rowPosition,
                        archiveDate = when (resolvedLocation.destinationId) {
                            RegistryDestinationIds.LOGBOOK ->
                                record.fields[RegistryEntityFields.Task.COMPLETED_AT].stringValue()
                            RegistryDestinationIds.RECENTLY_DELETED -> record.deletedAt
                            RegistryDestinationIds.UPCOMING -> membership.upcomingDay
                            else -> null
                        },
                        areaId = snapshot.area,
                        projectId = snapshot.project,
                        // Review ▸ Waiting lists the oldest wait first.
                        waitingSince = snapshot.effectiveWaitingSince.takeIf {
                            groupHeader != null && groupHeader == reviewGroups[ReviewGroupIds.WAITING]
                        },
                    )
                    if (inTodayInbox) {
                        inbox += positioned
                    } else {
                        visible += positioned
                    }
                }
                is TaskHomeLocation.Area -> {
                    val settleEntry = settle[snapshot.id]
                    // A tracked task is out of its area and project list (ADR 0066).
                    val visibleHere = (isOpenVisible(snapshot) && !membership.isTracked) ||
                        (settleEntry != null && !snapshot.isHeading && snapshot.deletedAt == null)
                    if (snapshot.area != resolvedLocation.id || !visibleHere) continue
                    visible += PositionedTask(
                        taskListItem(
                            record = record,
                            snapshot = snapshot,
                            membership = membership,
                            selected = resolvedLocation,
                            areaTitles = areaTitles,
                            projectTitles = projectTitles,
                            catalog = metadataCatalog,
                            today = today,
                            now = now,
                            showTodayIndicator = true,
                        ).withFade(snapshot, conversations[snapshot.id], now, today)
                            .copy(isSettling = settleEntry != null, isFadingOut = settleEntry?.fadingOut == true),
                        record.fields[RegistryEntityFields.Task.POSITION].numberValue(),
                    )
                }
                is TaskHomeLocation.Project -> {
                    val settleEntry = settle[snapshot.id]
                    // A tracked task is out of its area and project list (ADR 0066).
                    val visibleHere = (isOpenVisible(snapshot) && !membership.isTracked) ||
                        (settleEntry != null && !snapshot.isHeading && snapshot.deletedAt == null)
                    if (snapshot.project != resolvedLocation.id || !visibleHere) continue
                    visible += PositionedTask(
                        taskListItem(
                            record = record,
                            snapshot = snapshot,
                            membership = membership,
                            selected = resolvedLocation,
                            areaTitles = areaTitles,
                            projectTitles = projectTitles,
                            catalog = metadataCatalog,
                            today = today,
                            now = now,
                            showTodayIndicator = true,
                        ).withFade(snapshot, conversations[snapshot.id], now, today)
                            .copy(isSettling = settleEntry != null, isFadingOut = settleEntry?.fadingOut == true),
                        record.fields[RegistryEntityFields.Task.POSITION].numberValue(),
                    )
                }
            }
        }

        val destinationId = (resolvedLocation as? TaskHomeLocation.SmartList)?.destinationId
        val supportsInlineCreate = destinationId?.let {
            RegistryCatalog.destinationSupportsInlineCreate(it)
        } == true
        val canQuickAdd = supportsInlineCreate &&
            RegistryActionResolver.isAvailable(
                RegistryActionIds.APP_QUICK_ADD,
                RegistryActionContext(
                    platform = RegistryPlatformIds.ANDROID,
                    destinationId = destinationId,
                    selectedCount = 0,
                ),
            )
        val canComplete = RegistryActionResolver.isAvailable(
            RegistryActionIds.TASK_TOGGLE_COMPLETE,
            RegistryActionContext(
                platform = RegistryPlatformIds.ANDROID,
                destinationId = destinationId,
                selectedCount = 1,
            ),
        ) && destinationId != RegistryDestinationIds.LOGBOOK &&
            destinationId != RegistryDestinationIds.RECENTLY_DELETED
        val groupByList = (destinationId == RegistryDestinationIds.TODAY &&
            graph.deviceSettings.bool(RegistrySettingKeys.TODAY_GROUP_BY_LIST)) ||
            destinationId == RegistryDestinationIds.ANYTIME ||
            destinationId == RegistryDestinationIds.STARRED
        val orderedTasks = if (groupByList) {
            groupByAreaAndProject(
                tasks = visible,
                areas = areaRecords,
                projects = projectRecords,
            )
        } else {
            val items = visible.sortedTaskItems(destinationId)
            when (destinationId) {
                RegistryDestinationIds.REVIEW -> items.sortedByGroup(reviewGroups)
                else -> items
            }
        }
        // Review's Tracked and Faded groups fold, so the list draws them apart from the other rows.
        val fadedGroup = reviewGroups[ReviewGroupIds.FADED].takeIf { destinationId == RegistryDestinationIds.REVIEW }
        val trackedGroup = reviewGroups[ReviewGroupIds.TRACKED].takeIf { destinationId == RegistryDestinationIds.REVIEW }
        val (fadedTasks, unfadedTasks) = orderedTasks.partition { fadedGroup != null && it.group?.key == fadedGroup.key }
        val (trackedTasks, listedTasks) = unfadedTasks.partition { trackedGroup != null && it.group?.key == trackedGroup.key }
        filingSuggestionsByTask = nextSuggestions
        val listSortKey = when (resolvedLocation) {
            is TaskHomeLocation.SmartList -> ListSortPreferences.smartListKey(resolvedLocation.destinationId)
            is TaskHomeLocation.Area -> ListSortPreferences.areaKey(resolvedLocation.id)
            is TaskHomeLocation.Project -> ListSortPreferences.projectKey(resolvedLocation.id)
        }
        val listSort = listSorts.sortFor(listSortKey)
        val sortSnapshots = if (listSortKey != null && listSort != RegistryEntityEnums.ListSort.MANUAL) {
            val listedIds = listedTasks.mapTo(HashSet(listedTasks.size), TaskListItem::id)
            allSnapshots.asSequence().map { it.second }.filter { it.id in listedIds }.associateBy(TaskSnapshot::id)
        } else {
            emptyMap()
        }
        val lastSweepAt = graph.fadeSweepStore.lastSweepAt()
        val dismissedWeek = graph.fadeSweepStore.dismissedSweepWeek()
        val sortedFadedSweep = fadedSweepList.sortedWith(
            compareByDescending<FadeSweepItem> { it.fadedAt ?: java.time.Instant.EPOCH }
                .thenBy { it.title.lowercase() },
        )
        val currentWeekSweep = sortedFadedSweep.filter { FadeSweepRules.isInCurrentSweep(it.fadedAt, lastSweepAt) }
        val showSweepBanner = FadeSweepRules.isSweepDue(
            now = now,
            lastSweepAt = lastSweepAt,
            dismissedWeek = dismissedWeek,
            fadedDates = sortedFadedSweep.mapNotNull(FadeSweepItem::fadedAt),
            zoneId = zoneId,
        )
        // Rows that left the list since the last draw stay pinned while they leave (spec §5.5, §6).
        val recordsById = allSnapshots.associateBy { it.second.id }
        val natural = listOf(
            inbox.sortedTaskItems(),
            listedTasks,
            trackedTasks.map { it.copy(group = null) },
            fadedTasks.map { it.copy(group = null) },
            deleted.sortedTaskItems(RegistryDestinationIds.RECENTLY_DELETED),
        )
        val naturalRows = HashMap<String, LeaveRow>()
        for (section in natural) for (item in section) {
            // `proposal`: a dashed row that is dropped or deleted dissolves (cause `dismissed`).
            recordsById[item.id]?.let { (record, snapshot) -> LeaveRow.of(record, snapshot) }
                ?.let { naturalRows[item.id] = it.copy(proposal = item.isProposal) }
        }
        val areaEmojis = areaRecords.mapNotNull { item -> (item.location as? TaskHomeLocation.Area)?.id?.let { it to item.emoji } }.toMap()
        val leavesBefore = graph.taskLeave.state.value
        val (leaveInbox, leaveTasks, leaveTracked, leaveFaded, leaveDeleted) = leaveTracker.update(
            listKey = historyKey(resolvedLocation),
            natural = natural,
            naturalRows = naturalRows,
            today = today,
            store = graph.taskLeave,
            pinned = { it.leave != null || it.isSettling },
            after = { id ->
                recordsById[id]?.let { (record, snapshot) -> LeaveRow.of(record, snapshot) }
                    ?: graph.taskStore.record(EntityNames.TASK, id)?.let { LeaveRow.of(it) }
            },
            mark = { item, entry -> item.leaving(entry, today, areaTitles::get, areaEmojis::get, projectTitles::get, checklistProjectIds::contains) },
        )
        // The agent-reply dot pop and the hand-back slide (docs/HAPTICS_SPEC.md §3.1).
        val moments = remoteMoments.update(
            listKey = historyKey(resolvedLocation),
            sections = listOf(leaveInbox, leaveTasks, leaveTracked, leaveFaded, leaveDeleted),
            conversations = conversations,
            finishedGroupKey = reviewGroups[ReviewGroupIds.FINISHED]?.key
                .takeIf { (resolvedLocation as? TaskHomeLocation.SmartList)?.destinationId == RegistryDestinationIds.REVIEW },
            now = now,
        )
        val (shownInbox, shownTasks, shownTracked, shownFaded, shownDeleted) = moments.sections
        emitLiveHaptics(
            listKey = historyKey(resolvedLocation),
            inbox = shownInbox,
            ghostChecks = graph.taskLeave.state.value.ghostChecksSince(leavesBefore),
        )
        moments.haptic?.let(_liveHapticCues::tryEmit)
        // Today's timed tasks leave their group for the Agenda (docs/AGENDA_SCHEDULING_SPEC.md §4).
        val projectSections = if (resolvedLocation is TaskHomeLocation.Project) {
            taskRecords.asSequence()
                .map { record -> record to TaskSnapshot.from(record) }
                .filter { (_, snapshot) ->
                    snapshot.deletedAt == null &&
                        snapshot.status == RegistryEntityEnums.TaskStatus.OPEN &&
                        snapshot.isHeading &&
                        snapshot.project == resolvedLocation.id
                }
                .map { (record, snapshot) ->
                    Triple(
                        record.fields[RegistryEntityFields.Task.POSITION].numberValue(),
                        snapshot.title,
                        ProjectSectionOption(id = record.id, title = snapshot.title),
                    )
                }
                .sortedWith(compareBy({ it.first ?: Double.MAX_VALUE }, { it.second.lowercase() }))
                .map { it.third }
                .toList()
        } else {
            emptyList()
        }
        val agendaTasks = if ((resolvedLocation as? TaskHomeLocation.SmartList)?.destinationId == RegistryDestinationIds.TODAY) {
            AgendaOrder.timedTasks(shownInbox + shownTasks)
        } else {
            emptyList()
        }
        val agendaIds = agendaTasks.mapTo(HashSet()) { it.id }
        return LoadedTaskHome(
            hasLoaded = true,
            location = resolvedLocation,
            topSmartLists = topSmartListItems,
            bottomSmartLists = bottomSmartListItems,
            areas = countedAreas,
            projects = countedProjects,
            projectSections = projectSections,
            inboxTasks = shownInbox.filterNot { it.id in agendaIds },
            tasks = shownTasks.filterNot { it.id in agendaIds },
            agendaTasks = agendaTasks,
            deletedTasks = shownDeleted,
            trackedGroup = trackedGroup,
            trackedTasks = shownTracked,
            fadedGroup = fadedGroup,
            fadedTasks = shownFaded,
            canQuickAdd = canQuickAdd,
            canComplete = canComplete,
            agentsPaused = agentsPaused,
            levelOffers = levelOffers,
            reviewCount = reviewCount,
            agentRequestTimes = agentRequestTimes,
            fadedSweepItems = sortedFadedSweep,
            weeklySweepItems = currentWeekSweep,
            showWeeklySweepBanner = showSweepBanner,
            listSortKey = listSortKey,
            listSort = listSort,
            sortSnapshots = sortSnapshots,
        )
    }

    /**
     * The live moments of one rebuild (docs/HAPTICS_SPEC.md §3.1, mz 2026-12-01). [inbox] is the
     * Inbox band this rebuild draws for [listKey]; [ghostChecks] the rows that started a ghost
     * check in it. At most one cue of each kind per rebuild, however many rows the sync carried,
     * and none on a list's first read (a list switch, a return from the background).
     */
    private fun emitLiveHaptics(listKey: String, inbox: List<TaskListItem>, ghostChecks: Set<String>) {
        if (ghostChecks.isNotEmpty()) _liveHapticCues.tryEmit(HapticCue.Pattern(RegistryHaptics.GHOST_CHECK))
        val previous = lastInboxIds
        lastInboxIds = listKey to inbox.mapTo(HashSet(), TaskListItem::id)
        if (previous == null || previous.first != listKey) return
        if (inbox.any { it.isProposal && it.id !in previous.second }) {
            _liveHapticCues.tryEmit(HapticCue.Pattern(RegistryHaptics.PROPOSAL_ARRIVED))
        }
    }

    private fun positionField(destinationId: String): String =
        if (destinationId == RegistryDestinationIds.TODAY) {
            RegistryEntityFields.Task.TODAY_POSITION
        } else {
            RegistryEntityFields.Task.POSITION
        }

    private fun taskListItem(
        record: SyncRecord,
        snapshot: TaskSnapshot,
        membership: app.septena.core.TaskViewMembership,
        selected: TaskHomeLocation,
        areaTitles: Map<String, String>,
        projectTitles: Map<String, String>,
        catalog: TaskRowMetadataCatalog,
        today: java.time.LocalDate,
        now: java.time.Instant,
        showTodayIndicator: Boolean,
        isLogbook: Boolean = false,
    ): TaskListItem {
        val projectTitle = snapshot.project?.let(projectTitles::get)
        val areaTitle = snapshot.area?.let(areaTitles::get)
        val subtitle = when (selected) {
            is TaskHomeLocation.SmartList -> projectTitle ?: areaTitle
            is TaskHomeLocation.Area -> projectTitle
            is TaskHomeLocation.Project -> null
        }
        // The same key a group header opens, so a tap on the subtitle opens that list.
        val subtitleTargetKey = when {
            subtitle == null -> null
            projectTitle != null -> snapshot.project?.let { "project:$it" }
            else -> snapshot.area?.let { "area:$it" }
        }
        return buildTaskListItem(
            record = record,
            snapshot = snapshot,
            membership = membership,
            subtitle = subtitle,
            subtitleTargetKey = subtitleTargetKey,
            catalog = catalog,
            today = today,
            now = now,
            showTodayIndicator = showTodayIndicator,
            isLogbook = isLogbook,
            showsOwnAssignee = selected is TaskHomeLocation.Project,
        )
    }

    /**
     * The context and meta lines of a Review row (docs/REVIEW_SPEC.md §2). Questions: the open
     * question, "asked {ago}". Finished work: the hand-off note, "handed over {ago}". Waiting:
     * "Waiting on {name}", "started waiting {ago}" in days. Working, Queued, Stopped: the newest
     * agent turn, "updated {ago}". Tracked: the end-state note, "tracked {ago}" from `endStateAt`, and
     * the issue link (ADR 0066).
     */
    private fun reviewRowContent(
        groupId: String,
        snapshot: TaskSnapshot,
        conversation: TaskConversation?,
        turns: List<SyncTurn>,
        refs: List<TaskRefRecord>,
        attachments: List<SyncRecord>,
        waitingName: String?,
        listLabel: String,
        reviewFallback: String,
        failedRun: app.septena.core.AgentRun? = null,
        runsCopy: app.septena.core.AgentAccessRunsCopy? = null,
        today: java.time.LocalDate,
        now: java.time.Instant,
    ): ReviewRowContent {
        val languageTag = Locale.getDefault().toLanguageTag()
        val provider = ReviewRowCopy.newestProviderTurn(turns)
        val context: String?
        val agoText: String?
        when (groupId) {
            ReviewGroupIds.FINISHED -> {
                context = conversation?.endStateNote?.trim()?.takeIf(String::isNotEmpty) ?: reviewFallback
                agoText = conversation?.endStateAt
                    ?.let { runCatching { java.time.Instant.parse(it) }.getOrNull() }
                    ?.let { ReviewRowCopy.relative(it, now) }
            }
            ReviewGroupIds.FAILED -> {
                context = failedRun?.let { runsCopy?.reasonText(it) }
                agoText = (failedRun?.endedAt ?: failedRun?.startedAt)
                    ?.let { runCatching { java.time.Instant.parse(it) }.getOrNull() }
                    ?.let { ReviewRowCopy.relative(it, now) }
            }
            ReviewGroupIds.TRACKED -> {
                // The note and the link are the `taskRow.tracked` and `taskRow.trackedLink` pills, not lines.
                context = null
                agoText = conversation?.endStateAt
                    ?.let { runCatching { java.time.Instant.parse(it) }.getOrNull() }
                    ?.let { ReviewRowCopy.relative(it, now) }
            }
            ReviewGroupIds.WAITING -> {
                context = waitingName?.let { WaitingCopy.label(it, null, today, languageTag) }
                agoText = ReviewRowCopy.daysSince(snapshot.effectiveWaitingSince, today)
            }
            else -> {
                context = ReviewRowCopy.turnText(provider)
                agoText = ReviewRowCopy.turnTime(provider)?.let { ReviewRowCopy.relative(it, now) }
            }
        }
        val age = agoText?.let { ReviewRowCopy.age(groupId, it, languageTag) }
        val refLink = TaskRefResolver.trackedLink(refs)
        val decisionHeadline = when (groupId) {
            ReviewGroupIds.QUESTIONS -> context
            ReviewGroupIds.FINISHED -> conversation?.endStateNote?.trim()?.takeIf(String::isNotEmpty)
            else -> null
        }
        val bareUrl = if (refLink == null && decisionHeadline != null) {
            snapshot.title.trim().takeIf { it.startsWith("http://", ignoreCase = true) || it.startsWith("https://", ignoreCase = true) }
        } else {
            null
        }
        val agentLabel = if (groupId != ReviewGroupIds.WAITING) {
            provider?.fields?.get("sourceClient").stringValue()?.trim()?.takeIf(String::isNotEmpty)
                ?: snapshot.sourceClient?.takeIf { snapshot.source == "mcp" && it.isNotBlank() }
                ?: provider?.fields?.get("provider").stringValue()?.let { p ->
                    val convoFields = RegistryCatalog.surface(RegistryTaskPageBlockIds.TASK_PAGE_CONVERSATION)?.fields
                    val key = when (p) {
                        "claude" -> convoFields?.get("turnFromClaude").stringValue()
                        "onDevice" -> convoFields?.get("turnFromOnDevice").stringValue()
                        "applePCC" -> convoFields?.get("turnFromCloud").stringValue()
                        else -> null
                    }
                    key?.let { RegistryCatalog.localizedString(it, languageTag) ?: it }
                }
        } else {
            null
        }
        val urgentDeadline = snapshot.deadline?.takeIf { it.isNotBlank() && it <= today.toString() }
        val waitingCheckBack = if (groupId == ReviewGroupIds.WAITING) snapshot.scheduled?.takeIf(String::isNotBlank) else null
        val singleAction = when (groupId) {
            ReviewGroupIds.FAILED -> runsCopy?.tryAgain?.takeIf(String::isNotBlank)?.let {
                Pair(it, app.septena.core.AgentRun.RETRY_ACTION_ID)
            }
            ReviewGroupIds.WAITING -> RegistryCatalog.actionTitle(RegistryActionIds.TASK_GOT_IT_BACK, languageTag)?.let {
                Pair(it, RegistryActionIds.TASK_GOT_IT_BACK)
            }
            else -> null
        }
        val imagePreview = if (groupId == ReviewGroupIds.FINISHED) {
            ReviewImagePicker.pickFromRecords(attachments)?.let { picked ->
                val filename = graph.attachments.filename(picked.item)
                ReviewImagePreviewModel(
                    attachmentId = picked.item.id,
                    filename = filename,
                    contentType = graph.attachments.mimeType(picked.item),
                    extraCount = picked.extraCount,
                    isElsewhere = graph.attachments.isElsewhere(picked.item),
                    accessibilityLabel = ReviewImagePicker.accessibilityLabel(filename, languageTag),
                )
            }
        } else {
            null
        }
        return ReviewRowContent(
            context = context,
            meta = listOfNotNull(listLabel.takeIf(String::isNotBlank), age, waitingCheckBack).joinToString(" · "),
            contextMaxLines = ReviewRowCopy.contextMaxLines(),
            showsActions = groupId == ReviewGroupIds.FINISHED,
            linkUrl = refLink?.second ?: bareUrl,
            linkTitle = refLink?.let { (ref, url) -> ref.displayTitle(url) } ?: bareUrl,
            headline = decisionHeadline,
            agentLabel = agentLabel,
            urgentDeadline = urgentDeadline,
            starred = snapshot.starred,
            imagePreview = imagePreview,
            singleActionLabel = singleAction?.first,
            singleActionId = singleAction?.second,
        )
    }

    /** The group headers of a destination by group id, in the order registry/destinations.json lists them. */
    private fun groupHeaders(destinationId: String): LinkedHashMap<String?, TaskGroupHeader> {
        val groups = (RegistryCatalog.destination(destinationId)?.fields?.get("groups") as? JsonValue.ArrayValue)
            ?.values.orEmpty()
        val languageTag = Locale.getDefault().toLanguageTag()
        val out = LinkedHashMap<String?, TaskGroupHeader>()
        for (group in groups) {
            val g = (group as? JsonValue.ObjectValue)?.fields ?: continue
            val id = g["id"].stringValue() ?: continue
            // Title, then the group's subtitle in secondary ink; no icon (docs/REVIEW_SPEC.md §2).
            out[id] = TaskGroupHeader(
                key = "$destinationId:$id",
                title = registryText(g["title"].stringValue() ?: id, languageTag),
                detail = g["detail"].stringValue()?.let { registryText(it, languageTag) },
            )
        }
        return out
    }

    private fun List<TaskListItem>.sortedByGroup(groups: LinkedHashMap<String?, TaskGroupHeader>): List<TaskListItem> {
        val order = groups.values.map(TaskGroupHeader::key)
        return sortedBy { order.indexOf(it.group?.key) }
    }

    private fun isOpenVisible(task: TaskSnapshot): Boolean =
            task.status == RegistryEntityEnums.TaskStatus.OPEN &&
            !task.isHeading && task.deletedAt == null && !TaskFadeRules.isFaded(task.fadedAt)

    private fun List<PositionedTask>.sortedTaskItems(destinationId: String? = null): List<TaskListItem> =
        sortedWith(
            when (destinationId) {
                RegistryDestinationIds.LOGBOOK,
                RegistryDestinationIds.RECENTLY_DELETED ->
                    compareByDescending<PositionedTask> { it.archiveDate.orEmpty() }
                        .thenBy { it.item.title.lowercase() }
                RegistryDestinationIds.UPCOMING ->
                    compareBy<PositionedTask>({ it.archiveDate ?: "9999-99-99" }, { it.position ?: Double.MAX_VALUE }, { it.item.title.lowercase() })
                // Only Waiting rows carry waitingSince; sortedByGroup then keeps this order inside each group.
                RegistryDestinationIds.REVIEW ->
                    compareBy<PositionedTask>({ it.waitingSince.orEmpty() }, { it.position ?: Double.MAX_VALUE }, { it.item.title.lowercase() })
                else ->
                    compareBy<PositionedTask>({ it.position ?: Double.MAX_VALUE }, { it.item.title.lowercase() })
            },
        )
            .map(PositionedTask::item)

    /**
     * Groups open tasks by area and project in sidebar order, matching Apple
     * `TaskListView.groupedOpenItems`: unfiled tasks first (outside Today),
     * then each area's direct tasks followed by its projects, then top-level
     * projects without an area.
     */
    private fun groupByAreaAndProject(
        tasks: List<PositionedTask>,
        areas: List<TaskHomeNavigationItem>,
        projects: List<TaskHomeNavigationItem>,
    ): List<TaskListItem> {
        val sorted = tasks.sortedWith(
            compareBy<PositionedTask>({ it.position ?: Double.MAX_VALUE }, { it.item.title.lowercase() }),
        )
        val areaIds = areas.mapNotNull { (it.location as? TaskHomeLocation.Area)?.id }.toSet()
        val projectIds = projects.mapNotNull { (it.location as? TaskHomeLocation.Project)?.id }.toSet()
        fun knownProjectId(entry: PositionedTask): String? = entry.projectId?.takeIf { it in projectIds }
        fun knownAreaId(entry: PositionedTask): String? = entry.areaId?.takeIf { it in areaIds }

        val byProject = sorted.mapNotNull { entry -> knownProjectId(entry)?.let { it to entry } }
            .groupBy({ it.first }, { it.second })
        val byArea = sorted.mapNotNull { entry ->
            if (knownProjectId(entry) == null) knownAreaId(entry)?.let { it to entry } else null
        }.groupBy({ it.first }, { it.second })
        val emitted = mutableSetOf<String>()
        val result = mutableListOf<TaskListItem>()

        // Unfiled tasks (headerless) come first, matching Apple `TaskListOrder.byList` and Web `groupTasksByList`.
        // On Today, pure Inbox tasks already live in `inboxTasks`; any remaining unfiled committed task stays above groups.
        sorted.filter { knownProjectId(it) == null && knownAreaId(it) == null }.forEach { entry ->
            emitted += entry.item.id
            result += entry.item.copy(group = null, groupTitle = null)
        }
        for (areaItem in areas) {
            val area = areaItem.location as? TaskHomeLocation.Area ?: continue
            val areaHeader = TaskGroupHeader(
                key = "area:${area.id}",
                title = area.title,
                iconKind = SeptenaIconKind.Area,
                emoji = areaItem.emoji,
                targetLocationKey = "area:${area.id}",
            )
            byArea[area.id].orEmpty().forEach { entry ->
                emitted += entry.item.id
                result += entry.item.copy(group = areaHeader, groupTitle = area.title, subtitle = null)
            }
            for (projectItem in projects) {
                if (projectItem.parentAreaId != area.id) continue
                val project = projectItem.location as? TaskHomeLocation.Project ?: continue
                val projectHeader = TaskGroupHeader(
                    key = "project:${project.id}",
                    title = project.title,
                    iconKind = projectIconKind(projectItem.isChecklist),
                    targetLocationKey = "project:${project.id}",
                )
                byProject[project.id].orEmpty().forEach { entry ->
                    emitted += entry.item.id
                    result += entry.item.copy(group = projectHeader, groupTitle = project.title, subtitle = null)
                }
            }
        }

        // Top-level projects (no area, or whose area is no longer active).
        for (projectItem in projects) {
            if (projectItem.parentAreaId != null && projectItem.parentAreaId in areaIds) continue
            val project = projectItem.location as? TaskHomeLocation.Project ?: continue
            val projectHeader = TaskGroupHeader(
                key = "project:${project.id}",
                title = project.title,
                iconKind = projectIconKind(projectItem.isChecklist),
                targetLocationKey = "project:${project.id}",
            )
            byProject[project.id].orEmpty().forEach { entry ->
                emitted += entry.item.id
                result += entry.item.copy(group = projectHeader, groupTitle = project.title, subtitle = null)
            }
        }

        // Fallback: keep any remaining task visible even if its area/project is archived.
        sorted.filter { it.item.id !in emitted }.forEach { entry ->
            result += entry.item
        }
        return result
    }

    private data class PositionedTask(
        val item: TaskListItem,
        val position: Double?,
        val archiveDate: String? = null,
        val areaId: String? = null,
        val projectId: String? = null,
        val waitingSince: String? = null,
    )

    private companion object {
        val SHELL_DESTINATIONS = setOf(
            RegistryDestinationIds.TODAY,
            RegistryDestinationIds.REVIEW,
            RegistryDestinationIds.UPCOMING,
            RegistryDestinationIds.REPEATING,
            RegistryDestinationIds.STARRED,
            RegistryDestinationIds.ANYTIME,
            RegistryDestinationIds.LOGBOOK,
            RegistryDestinationIds.RECENTLY_DELETED,
        )
    }
}

private fun JsonValue?.numberValue(): Double? = when (this) {
    is JsonValue.IntegerValue -> value.toDouble()
    is JsonValue.DecimalValue -> value
    else -> null
}

/** Stable history key: a renamed area or project stays the same entry. */
private fun historyKey(location: TaskHomeLocation): String = when (location) {
    is TaskHomeLocation.SmartList -> "smart:${location.destinationId}"
    is TaskHomeLocation.Area -> "area:${location.id}"
    is TaskHomeLocation.Project -> "project:${location.id}"
}

/** Shared per-task write for moving a task under a project section (or out of every section when null). */
internal suspend fun moveTaskToSection(graph: AndroidAppGraph, id: String, headingId: String?) {
    val current = graph.taskStore.record(EntityNames.TASK, id)
        ?.fields?.get(RegistryEntityFields.Task.HEADING).stringValue()
    if (current == headingId) return
    graph.taskMutator.updateFields(
        id,
        mapOf(RegistryEntityFields.Task.HEADING to JsonValue.stringOrNull(headingId)),
    )
}

/** How long a move gets to write and record its undo entry before its toast line is dropped. */
private const val MOVED_LINE_SETTLE_MS = 2_000L
