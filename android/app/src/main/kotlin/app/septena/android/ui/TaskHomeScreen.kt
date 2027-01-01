package app.septena.android.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.CalendarContract
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PermanentDrawerSheet
import androidx.compose.material3.PermanentNavigationDrawer
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.septena.android.AndroidAppGraph
import app.septena.android.calendar.AndroidCalendarReader
import app.septena.android.doing.DoCopy
import app.septena.android.widgets.WidgetLaunchAction
import app.septena.core.TopBar
import app.septena.core.JsonValue
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistrySettingKeys
import app.septena.ui.InboxHeaderMotion
import app.septena.ui.taskBoxMarks
import app.septena.core.stringValue
import app.septena.ui.CalendarAgendaRow
import app.septena.core.RegistryActionContext
import app.septena.core.RegistryActionResolver
import app.septena.core.ListSortCopy
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryMenuNode
import app.septena.core.TaskPageBlockKinds
import app.septena.core.QuickFindTarget
import app.septena.core.formatUpcomingDayHeader
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryMovePicker
import app.septena.core.generated.RegistryNoticeIds
import app.septena.core.generated.RegistryPlacesScreenIds
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.generated.RegistryRules
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.ui.CheckmarkGlyph
import app.septena.ui.ChevronDownGlyph
import app.septena.ui.ChevronLeftGlyph
import app.septena.ui.CollapsibleTaskGroup
import app.septena.ui.LocalMagicPlusDrag
import app.septena.ui.LocalTaskReorderDrag
import app.septena.ui.MagicPlusDragState
import app.septena.ui.SeptenaGlyph
import app.septena.ui.SeptenaIconKind
import app.septena.ui.FILING_SUGGESTION_MENU_ID
import app.septena.ui.LocalTaskMoveMenu
import app.septena.ui.noSectionTitle
import app.septena.ui.PlaceGlyph
import app.septena.ui.TaskMoveMenu
import app.septena.ui.taskPlaceKey
import app.septena.ui.TaskMoveTarget
import app.septena.ui.isProject
import app.septena.ui.projectIconKind
import app.septena.ui.StarGlyph
import app.septena.ui.TaskCardMetrics
import app.septena.ui.TaskCardPosition
import app.septena.ui.TaskDragStackOverlay
import app.septena.ui.TaskListItem
import app.septena.ui.TaskReorderDragState
import app.septena.ui.bandedDrop
import app.septena.ui.reorderPositions
import app.septena.ui.DayClearedBurst
import app.septena.ui.TaskHomeContent
import app.septena.ui.TaskMenuActionIcon
import app.septena.ui.TaskRowMenuAction
import app.septena.ui.TaskRowSwipe
import app.septena.ui.TaskSelection
import app.septena.ui.InlineEditDim
import app.septena.ui.LocalInlineEditDim
import app.septena.ui.insertionPosition
import app.septena.ui.positionAbove
import app.septena.ui.positionsAbove
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import app.septena.android.R
import app.septena.core.generated.RegistryHaptics
import app.septena.core.generated.RegistryInboxZeroMotion
import app.septena.core.generated.RegistrySymbolMotion
import app.septena.ui.symbolMotion

@Composable
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
fun TaskHomeScreen(
    graph: AndroidAppGraph,
    launchAction: WidgetLaunchAction? = null,
    onConsumeLaunchAction: () -> Unit = {},
) {
    var openedTaskId by rememberSaveable { mutableStateOf<String?>(null) }
    var openedTaskAttribute by rememberSaveable { mutableStateOf<String?>(null) }
    var openedTaskSendBack by rememberSaveable { mutableStateOf(false) }
    /** Task expanded in place in the list (Things-style inline foldout, ADR 0029). */
    var expandedTaskId by rememberSaveable { mutableStateOf<String?>(null) }
    /**
     * The row menu's Set ▸ and More ▸ items open the quick editor at one control
     * (docs/TASK_DISCLOSURE_SPEC.md): the task id and the attribute (or `references`).
     */
    var inlineReveal by remember { mutableStateOf<Pair<String, String>?>(null) }
    // When or Deadline from the row menu: the task id and the attribute.
    var menuDateTarget by remember { mutableStateOf<Pair<String, String>?>(null) }
    var menuFixedReschedule by remember { mutableStateOf<Pair<String, String>?>(null) }
    // Outlives the sheet: the fixed-repeat check runs after it closes.
    val menuDateScope = rememberCoroutineScope()
    /** The task whose Assign To dialog is open (row menu). */
    var assignTaskId by rememberSaveable { mutableStateOf<String?>(null) }
    // The task whose Waiting On… sheet is open.
    var waitingTaskId by rememberSaveable { mutableStateOf<String?>(null) }
    /** Join a Shared Project: the open dialog, and the token of the link that opened it. */
    var joinOpen by rememberSaveable { mutableStateOf(false) }
    var joinToken by rememberSaveable { mutableStateOf<String?>(null) }
    var shareProjectId by rememberSaveable { mutableStateOf<String?>(null) }
    var quickFindOpen by rememberSaveable { mutableStateOf(false) }
    var settingsOpen by rememberSaveable { mutableStateOf(false) }
    // The Settings page a starter task's button opened (#938), or null for the root list.
    var settingsPage by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(settingsOpen) { if (!settingsOpen) settingsPage = null }
    val openSettingsPage: (String) -> Unit = { page ->
        settingsPage = page
        settingsOpen = true
    }
    // On mobile, opens on Today with the Lists Homepage one Back away (Things / iOS `SeptenaRootView`).
    var showingListsHome by rememberSaveable { mutableStateOf(false) }
    var logbookShowingDeleted by rememberSaveable { mutableStateOf(false) }
    var pendingPurgeRequest by remember { mutableStateOf<PurgeTasksRequest?>(null) }
    var homeQuickAddDraft by remember { mutableStateOf<QuickAddDraft?>(null) }
    var inlineDraftIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    val factory = remember(graph) { TaskHomeViewModelFactory(graph) }
    val homeViewModel: TaskHomeViewModel = viewModel(factory = factory)
    val state by homeViewModel.state.collectAsStateWithLifecycle()
    val doing by graph.doing.ui.collectAsStateWithLifecycle()
    // Gesture haptics from the view model (docs/HAPTICS_SPEC.md), played on this window.
    val gestureHaptics = rememberSeptenaHaptics()
    LaunchedEffect(homeViewModel, gestureHaptics) {
        homeViewModel.hapticCues.collect(gestureHaptics::play)
    }
    LiveHapticsEffect(homeViewModel.liveHapticCues, gestureHaptics)
    val selectHomeLocation: (TaskHomeLocation) -> Unit = { location ->
        expandedTaskId = null
        logbookShowingDeleted = false
        homeViewModel.select(location)
        showingListsHome = false
    }
    LaunchedEffect(state.selectedIds) {
        if (state.selectedIds.isNotEmpty()) expandedTaskId = null
    }
    // Set when a new task must open on Today once Today has loaded: Magic Plus
    // from a list whose `newTaskTarget` is today, and the Quick Add shortcut,
    // tile and widget +.
    var pendingTodayNewTask by remember { mutableStateOf(false) }
    LaunchedEffect(launchAction) {
        when (launchAction) {
            null -> Unit
            is WidgetLaunchAction.OpenDestination -> {
                settingsOpen = false
                quickFindOpen = false
                openedTaskId = null
                openedTaskAttribute = null
                expandedTaskId = null
                graph.doing.showList()
                homeViewModel.launchLocation(launchAction.destinationId)?.let(selectHomeLocation)
                onConsumeLaunchAction()
            }
            is WidgetLaunchAction.OpenTask -> {
                settingsOpen = false
                quickFindOpen = false
                expandedTaskId = null
                graph.doing.showList()
                launchAction.destinationId?.let(homeViewModel::launchLocation)?.let(selectHomeLocation)
                openedTaskId = launchAction.taskId
                openedTaskAttribute = null
                onConsumeLaunchAction()
            }
            is WidgetLaunchAction.QuickAdd -> {
                settingsOpen = false
                quickFindOpen = false
                openedTaskId = null
                openedTaskAttribute = null
                expandedTaskId = null
                showingListsHome = false
                // The standard inline new task on Today, the same draft Magic
                // Plus opens (not the Quick Add sheet). The Do screen has no
                // list behind it, so it keeps the sheet.
                if (doing.current?.takeIf { doing.isFullHere } != null) {
                    homeQuickAddDraft = QuickAddDraft(today = launchAction.today)
                } else {
                    pendingTodayNewTask = true
                    selectHomeLocation(TaskHomeLocation.SmartList(RegistryDestinationIds.TODAY))
                }
                onConsumeLaunchAction()
            }
            is WidgetLaunchAction.JoinShare -> {
                joinToken = launchAction.token
                joinOpen = true
                onConsumeLaunchAction()
            }
        }
    }
    val undoSnackbarHostState = remember { SnackbarHostState() }
    val languageTag = LocalConfiguration.current.locales[0].toLanguageTag()
    val wideLayout = LocalConfiguration.current.screenWidthDp >= 600
    val localContext = LocalContext.current
    val currentDestId = (state.location as? TaskHomeLocation.SmartList)?.destinationId
    val showingDeleted = currentDestId == RegistryDestinationIds.RECENTLY_DELETED ||
        (currentDestId == RegistryDestinationIds.LOGBOOK && logbookShowingDeleted)
    val effectiveDestId = if (showingDeleted) RegistryDestinationIds.RECENTLY_DELETED else currentDestId
    val rowMenuId = if (showingDeleted) "task.recentlyDeleted" else TASK_ROW_MENU
    val rowMenuGroups = remember(rowMenuId, languageTag, effectiveDestId) {
        taskRowMenuGroups(rowMenuId, effectiveDestId, languageTag, offersDo = graph.doing.isAvailable)
    }
    val rowMenuAccessibilityLabel = remember(languageTag) {
        surfaceField(RegistrySurfaceIds.TASK_ROW_MENU, "accessibilityLabel", languageTag)
    }
    val shareTitle = RegistryCatalog.actionTitle(RegistryActionIds.TASK_SHARE, languageTag = languageTag).orEmpty()
    val toggleExpandTask: (String) -> Unit = { id ->
        expandedTaskId = if (expandedTaskId == id) null else id
    }
    // Inline create (InlineDraft.kt): the new row opens in place with its title focused.
    val startInlineDraft: (QuickAddDraft) -> Unit = { draft ->
        homeViewModel.createInlineDraft(draft) { id ->
            inlineDraftIds = inlineDraftIds + id
            expandedTaskId = id
        }
    }
    // Magic Plus tap / app.newTask from this list (`newTaskTarget` in destinations.json,
    // Apple `triggerInlineNewTask`): a draft here, a draft here on tomorrow, or a jump
    // to Today, where the draft opens once Today has loaded.
    val newTaskFromHere: () -> Unit = {
        val destId = (state.location as? TaskHomeLocation.SmartList)?.destinationId
        val target = destId?.let(RegistryCatalog::destinationNewTaskTarget) ?: RegistryCatalog.NEW_TASK_HERE
        when {
            target == RegistryCatalog.NEW_TASK_TOMORROW -> startInlineDraft(
                QuickAddDraft(whenDay = graph.clock.today(graph.clock.now()).plusDays(1).toString()),
            )
            target == RegistryCatalog.NEW_TASK_TODAY && destId != RegistryDestinationIds.TODAY -> {
                pendingTodayNewTask = true
                selectHomeLocation(TaskHomeLocation.SmartList(RegistryDestinationIds.TODAY))
            }
            else -> startInlineDraft(inlineNewTaskDraft(state))
        }
    }
    LaunchedEffect(pendingTodayNewTask, state.location, state.hasLoaded) {
        val onToday = (state.location as? TaskHomeLocation.SmartList)?.destinationId == RegistryDestinationIds.TODAY
        if (pendingTodayNewTask && onToday && state.hasLoaded) {
            pendingTodayNewTask = false
            startInlineDraft(inlineNewTaskDraft(state))
        }
    }
    val openTaskWithAttribute: (String, String?) -> Unit = { id, attribute ->
        expandedTaskId = null
        openedTaskId = id
        openedTaskAttribute = attribute
        openedTaskSendBack = false
    }
    val openTaskSendBack: (String) -> Unit = { id ->
        expandedTaskId = null
        openedTaskId = id
        openedTaskAttribute = null
        openedTaskSendBack = true
    }
    val onTaskAction: (String, String) -> Unit = { id, actionId ->
        when {
            actionId == RegistryActionIds.TASK_OPEN -> openTaskWithAttribute(id, null)
            // When and Deadline open the date board on the list, as on every
            // other platform; it marks no day (docs/TASK_ROW_MENU_SPEC.md).
            actionId == RegistryActionIds.TASK_WHEN ->
                menuDateTarget = id to RegistryTaskAttributeIds.WHEN
            actionId == RegistryActionIds.TASK_DEADLINE ->
                menuDateTarget = id to RegistryTaskAttributeIds.DEADLINE
            // Set ▸ Reminder, Repeat and Tags, and More ▸ Add Reference open the quick
            // editor at that control, as on web (docs/TASK_DISCLOSURE_SPEC.md §5).
            actionId == RegistryActionIds.TASK_REMINDER ||
                actionId == RegistryActionIds.TASK_REPEAT ||
                actionId == RegistryActionIds.TASK_TAGS -> {
                expandedTaskId = id
                inlineReveal = id to RegistryCatalog.actionOpensAttribute(actionId).orEmpty()
            }
            actionId == RegistryActionIds.TASK_ADD_REFERENCE -> {
                expandedTaskId = id
                inlineReveal = id to TaskPageBlockKinds.REFERENCES
            }
            RegistryCatalog.actionOpensAttribute(actionId) != null ->
                openTaskWithAttribute(id, RegistryCatalog.actionOpensAttribute(actionId))
            actionId == RegistryActionIds.TASK_DO -> {
                expandedTaskId = null
                graph.doing.begin(id)
            }
            actionId == RegistryActionIds.TASK_TOGGLE_STAR -> homeViewModel.toggleStar(id)
            actionId == ASSIGN_SUBMENU -> assignTaskId = id
            actionId == RegistryActionIds.TASK_DUPLICATE -> homeViewModel.duplicate(id)
            actionId == RegistryActionIds.TASK_SHARE -> homeViewModel.shareText(id) { shareText ->
                val intent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, shareText)
                }
                localContext.startActivity(Intent.createChooser(intent, shareTitle))
            }
            actionId == RegistryActionIds.TASK_DELETE -> {
                if (expandedTaskId == id) expandedTaskId = null
                homeViewModel.delete(id)
            }
            actionId == RegistryActionIds.TASK_RESTORE -> homeViewModel.restore(id)
            actionId == RegistryActionIds.TASK_DELETE_PERMANENTLY -> {
                pendingPurgeRequest = PurgeTasksRequest(listOf(id), RegistryPromptIds.DELETE_PERMANENTLY)
            }
            actionId == RegistryActionIds.TASK_ACCEPT_REVIEW -> homeViewModel.acceptReview(id)
            actionId == RegistryActionIds.TASK_SEND_BACK_REVIEW -> openTaskSendBack(id)
            actionId == RegistryActionIds.TASK_KEEP_FADED -> homeViewModel.keepFaded(id)
            actionId == RegistryActionIds.TASK_WAITING_ON -> waitingTaskId = id
            actionId == RegistryActionIds.TASK_GOT_IT_BACK -> homeViewModel.gotItBack(id)
            actionId == app.septena.core.AgentRun.RETRY_ACTION_ID -> homeViewModel.retryFailedRun(id)
            actionId == RegistryActionIds.TASK_BRING_BACK -> homeViewModel.bringBack(id)
            actionId == RegistryActionIds.TASK_TOGGLE_COMPLETE -> homeViewModel.complete(id)
            actionId == RegistryActionIds.TASK_LET_GO_FADED -> homeViewModel.letGoFaded(id)
            actionId == RegistryActionIds.TASK_SELECT -> homeViewModel.toggleSelection(id)
            actionId == FILING_SUGGESTION_MENU_ID -> homeViewModel.applyFilingSuggestion(id)
        }
    }
    val undoTitle = RegistryCatalog.actionTitle(
        RegistryActionIds.APP_UNDO,
        languageTag = languageTag,
    ).orEmpty()
    val undoMessage = RegistryCatalog.actionTitle(
        RegistryActionIds.APP_UNDO,
        field = "message",
        languageTag = languageTag,
    ).orEmpty()

    // The first task a new user saves on Today: say once where it went (#814, Apple `FirstSaveCue`). A new
    // task is an inline draft; it is saved when its foldout closes with a title.
    var lastExpandedId by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(expandedTaskId) {
        val closed = lastExpandedId
        lastExpandedId = expandedTaskId
        if (closed == null || closed !in inlineDraftIds) return@LaunchedEffect
        val onToday = (state.location as? TaskHomeLocation.SmartList)?.destinationId == RegistryDestinationIds.TODAY
        if (!onToday) return@LaunchedEffect
        val titled = withContext(Dispatchers.IO) {
            graph.taskStore.record(RegistryEntityNames.TASK, closed)
                ?.takeIf { it.deletedAt == null }
                ?.fields?.get(RegistryEntityFields.Task.TITLE).stringValue()
                ?.isNotBlank() == true
        }
        if (titled && graph.firstRun.takeFirstSaveCue()) {
            undoSnackbarHostState.showToast(
                message = firstSaveCueText(languageTag),
                withDismissAction = true,
            )
        }
    }
    LaunchedEffect(graph, undoSnackbarHostState, undoTitle, undoMessage) {
        var lastEditId = graph.taskUndoHistory.state.value.latestEditId
        graph.taskUndoHistory.state.collect { undoState ->
            if (undoState.latestEditId == lastEditId) return@collect
            lastEditId = undoState.latestEditId
            val toastText = homeViewModel.pendingUndoLine.take(System.currentTimeMillis())
            val result = undoSnackbarHostState.showToast(
                message = toastText ?: undoMessage,
                actionLabel = undoTitle,
                withDismissAction = true,
            )
            if (result == SnackbarResult.ActionPerformed) {
                val undone = runCatching {
                    withContext(Dispatchers.IO) {
                        graph.ratingPrompt.cancelPending()
                        graph.taskUndoHistory.undo(graph.taskMutator, graph.conversationMutator, graph.registryEntityMutator)
                    }
                }.getOrDefault(false)
                if (undone) {
                    graph.sync.noteLocalChange()
                    graph.sync.requestSync()
                }
            }
        }
    }
    val pageTitle = when (val location = state.location) {
        is TaskHomeLocation.SmartList -> RegistryCatalog.destinationTitle(location.destinationId, languageTag)
            .orEmpty()
        is TaskHomeLocation.Area -> location.title
        is TaskHomeLocation.Project -> location.title
    }
    val quickAddTitle = RegistryCatalog.actionTitle(
        RegistryActionIds.APP_QUICK_ADD,
        languageTag = languageTag,
    ).orEmpty()
    val quickFindTitle = RegistryCatalog.actionTitle(
        RegistryActionIds.APP_QUICK_FIND,
        languageTag = languageTag,
    ).orEmpty()
    val settingsTitle = RegistryCatalog.actionTitle(
        RegistryActionIds.APP_SETTINGS,
        languageTag = languageTag,
    ).orEmpty()
    val starredFilterTitle = RegistryCatalog.destinationTitle(
        RegistryDestinationIds.STARRED,
        languageTag = languageTag,
    ).orEmpty()
    val completeTitle = RegistryCatalog.actionTitle(
        RegistryActionIds.TASK_TOGGLE_COMPLETE,
        languageTag = languageTag,
    ).orEmpty()
    val sidebarActionTitle = RegistryCatalog.actionAddTitle(
        RegistryActionIds.APP_TOGGLE_SIDEBAR,
        languageTag = languageTag,
    ).orEmpty()
    val inboxTitle = RegistryCatalog.destinationTitle(RegistryDestinationIds.INBOX, languageTag).orEmpty()
    val todayTitle = RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag).orEmpty()
    val fadedTitle = RegistryCatalog.destinationTitle(RegistryDestinationIds.FADED, languageTag).orEmpty()
    val emptyTitle = if (state.starredOnly) {
        RegistryCatalog.destinationEmptyTitle(RegistryDestinationIds.STARRED, languageTag).orEmpty()
    } else {
        effectiveDestId?.let { RegistryCatalog.destinationEmptyTitle(it, languageTag) }.orEmpty()
    }
    val emptyDescription = if (state.starredOnly) {
        RegistryCatalog.destinationEmptyDetail(RegistryDestinationIds.STARRED, languageTag).orEmpty()
    } else {
        effectiveDestId?.let { RegistryCatalog.destinationEmptyDetail(it, languageTag) }.orEmpty()
    }
    val openQuickFindTarget: (QuickFindTarget) -> Unit = { target ->
        quickFindOpen = false
        when (target) {
            is QuickFindTarget.Task -> {
                val projectId = target.projectId
                val areaId = target.areaId
                val destination = when {
                    projectId != null -> state.projects.firstOrNull {
                        (it.location as? TaskHomeLocation.Project)?.id == projectId
                    }?.location ?: TaskHomeLocation.Project(projectId, "")
                    areaId != null -> state.areas.firstOrNull {
                        (it.location as? TaskHomeLocation.Area)?.id == areaId
                    }?.location ?: TaskHomeLocation.Area(areaId, "")
                    else -> TaskHomeLocation.SmartList(target.destinationId ?: RegistryDestinationIds.TODAY)
                }
                selectHomeLocation(destination)
                openedTaskId = target.taskId
                openedTaskAttribute = null
            }
            is QuickFindTarget.Area -> {
                val destination = state.areas.firstOrNull {
                    (it.location as? TaskHomeLocation.Area)?.id == target.areaId
                }?.location ?: TaskHomeLocation.Area(target.areaId, "")
                selectHomeLocation(destination)
            }
            is QuickFindTarget.Project -> {
                val destination = state.projects.firstOrNull {
                    (it.location as? TaskHomeLocation.Project)?.id == target.projectId
                }?.location ?: TaskHomeLocation.Project(target.projectId, "")
                selectHomeLocation(destination)
            }
        }
    }

    val isDark = LocalSeptenaDarkTheme.current
    val appearance = LocalAppearance.current

    menuDateTarget?.let { (id, attribute) ->
        // One task, When only: the deadline that alone puts it in Today is named.
        val deadlineReasonDay by rememberDeadlineReasonDay(graph, id.takeIf { attribute == RegistryTaskAttributeIds.WHEN })
        TaskWhenSheet(
            today = graph.clock.today(graph.clock.now()),
            languageTag = languageTag,
            attribute = attribute,
            deadlineReasonDay = deadlineReasonDay,
            onDismiss = { menuDateTarget = null },
            onPick = { day ->
                menuDateTarget = null
                when {
                    attribute == RegistryTaskAttributeIds.DEADLINE -> homeViewModel.setDeadline(setOf(id), day)
                    day == null -> homeViewModel.setWhen(setOf(id), null)
                    else -> menuDateScope.launch {
                        if (homeViewModel.anyNeedsFixedRepeatPrompt(listOf(id), day)) {
                            menuFixedReschedule = id to day
                        } else {
                            homeViewModel.setWhen(setOf(id), day)
                        }
                    }
                }
            },
        )
    }

    menuFixedReschedule?.let { (id, day) ->
        RescheduleFixedRepeatDialog(
            languageTag = languageTag,
            onPickMode = { mode ->
                menuFixedReschedule = null
                homeViewModel.setWhen(setOf(id), day, mode)
            },
            onDismiss = { menuFixedReschedule = null },
        )
    }

    assignTaskId?.let { id ->
        AssignTaskDialog(
            graph = graph,
            taskId = id,
            title = RegistryCatalog.submenuTitle(TASK_ROW_MENU, ASSIGN_SUBMENU, languageTag).orEmpty(),
            languageTag = languageTag,
            onDismiss = { assignTaskId = null },
            onPick = { memberId ->
                assignTaskId = null
                homeViewModel.assign(id, memberId)
            },
        )
    }

    shareProjectId?.let { id ->
        ShareProjectDialog(
            graph = graph,
            projectId = id,
            languageTag = languageTag,
            onDismiss = { shareProjectId = null },
            onEnded = {
                if ((state.location as? TaskHomeLocation.Project)?.id == id) {
                    selectHomeLocation(TaskHomeLocation.SmartList(RegistryDestinationIds.TODAY))
                }
            },
        )
    }

    if (joinOpen) {
        JoinSharedProjectDialog(
            graph = graph,
            languageTag = languageTag,
            initialToken = joinToken,
            onDismiss = {
                joinOpen = false
                joinToken = null
            },
        )
    }

    homeQuickAddDraft?.let { initialDraft ->
        QuickAddSheet(
            today = graph.clock.today(graph.clock.now()),
            errorMessage = state.errorMessage,
            areas = state.areas,
            projects = state.projects,
            languageTag = languageTag,
            initialDraft = initialDraft,
            onDismiss = { homeQuickAddDraft = null },
            onAdd = { draft -> homeViewModel.quickAdd(draft) { homeQuickAddDraft = null } },
            onAddAndDo = addAndDo(graph, homeViewModel) { homeQuickAddDraft = null },
        )
    }

    waitingTaskId?.let { id ->
        // The sheet opens on the task's name and When date.
        val initial by produceState<Pair<String, String?>?>(initialValue = null, id) {
            value = withContext(Dispatchers.IO) {
                val fields = graph.taskStore.record(RegistryEntityNames.TASK, id)?.fields
                fields?.get(RegistryEntityFields.Task.WAITING_ON).stringValue().orEmpty() to
                    fields?.get(RegistryEntityFields.Task.SCHEDULED).stringValue()
            }
        }
        initial?.let { (name, whenDay) ->
            WaitingOnDialog(
                initialName = name,
                initialWhen = whenDay,
                today = graph.clock.today(graph.clock.now()),
                languageTag = languageTag,
                onDismiss = { waitingTaskId = null },
                onConfirm = { newName, checkBack ->
                    homeViewModel.setWaiting(id, newName, checkBack)
                    waitingTaskId = null
                },
            )
        }
    }

    pendingPurgeRequest?.let { req ->
        val prompt = remember(req.promptId, req.ids.size, languageTag) {
            purgePromptCopy(req.promptId, req.ids.size, languageTag)
        }
        AlertDialog(
            onDismissRequest = { pendingPurgeRequest = null },
            title = { Text(prompt.title) },
            text = if (prompt.message.isNotBlank()) { { Text(prompt.message) } } else null,
            confirmButton = {
                TextButton(
                    onClick = {
                        homeViewModel.purgeTasks(req.ids)
                        pendingPurgeRequest = null
                    },
                ) {
                    Text(prompt.confirmTitle, color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingPurgeRequest = null }) {
                    Text(prompt.cancelTitle)
                }
            },
        )
    }

    if (doing.justStoppedSessionId != null) {
        DoStopNoteDialog(graph.doing, doing.justStoppedSessionId.orEmpty(), languageTag)
    }

    val shortcutScope = rememberCoroutineScope()
    val smartListNavOrder = remember(state.topSmartLists, state.bottomSmartLists) {
        (state.topSmartLists + state.bottomSmartLists).map { it.location }
    }
    // app.goBack / app.goForward (#849): the keys come from the registry shortcut.
    val goBackKey = remember { registryShortcutKey(RegistryActionIds.APP_GO_BACK) }
    val goForwardKey = remember { registryShortcutKey(RegistryActionIds.APP_GO_FORWARD) }
    val stepHistory: (TaskHomeLocation?) -> Boolean = { target ->
        if (target != null) {
            settingsOpen = false
            quickFindOpen = false
            openedTaskId = null
            expandedTaskId = null
            selectHomeLocation(target)
        }
        // Consumed at either end too, so the key never types into a field.
        true
    }
    val backDispatcher = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
    val hardwareShortcutModifier = Modifier.onPreviewKeyEvent { event ->
        if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
        val primary = event.isCtrlPressed || event.isMetaPressed
        when {
            primary && event.key == Key.N -> {
                settingsOpen = false
                quickFindOpen = false
                openedTaskId = null
                expandedTaskId = null
                // app.newTask (⌘N): the same new task as a Magic Plus tap.
                newTaskFromHere()
                true
            }
            primary && event.key == Key.K -> {
                settingsOpen = false
                expandedTaskId = null
                quickFindOpen = !quickFindOpen
                true
            }
            // task.addChecklistItem (⇧⌘C / Ctrl+Shift+C): the one selected open
            // task, or the open foldout, gets a new focused checklist step (#1481).
            primary && event.isShiftPressed && event.key == Key.C && openedTaskId == null && !quickFindOpen && !settingsOpen -> {
                val id = state.selectedIds.singleOrNull()
                    ?: expandedTaskId.takeIf { state.selectedIds.isEmpty() }
                    ?: return@onPreviewKeyEvent false
                val item = state.tasks.firstOrNull { it.id == id }
                if (item == null || item.isCompleted) return@onPreviewKeyEvent false
                if (state.selectedIds.isNotEmpty()) homeViewModel.clearSelection()
                expandedTaskId = id
                inlineReveal = id to CHECKLIST_ADD_REQUEST
                true
            }
            // task.tags (⇧⌘T / Ctrl+Shift+T) and task.reminder (⌥⌘R / Ctrl+Alt+R): the
            // one selected open task, or the open foldout, opens with that field
            // revealed, as the row menu's Set ▸ Tags and Reminder do (#1508).
            primary && openedTaskId == null && !quickFindOpen && !settingsOpen &&
                ((event.isShiftPressed && !event.isAltPressed && event.key == Key.T) ||
                    (event.isAltPressed && !event.isShiftPressed && event.key == Key.R)) -> {
                val actionId = if (event.key == Key.T) RegistryActionIds.TASK_TAGS else RegistryActionIds.TASK_REMINDER
                val id = state.selectedIds.singleOrNull()
                    ?: expandedTaskId.takeIf { state.selectedIds.isEmpty() }
                    ?: return@onPreviewKeyEvent false
                val item = state.tasks.firstOrNull { it.id == id }
                if (item == null || item.isCompleted) return@onPreviewKeyEvent false
                if (state.selectedIds.isNotEmpty()) homeViewModel.clearSelection()
                expandedTaskId = id
                inlineReveal = id to RegistryCatalog.actionOpensAttribute(actionId).orEmpty()
                true
            }
            primary && event.key == Key.Comma -> {
                quickFindOpen = false
                expandedTaskId = null
                settingsOpen = !settingsOpen
                true
            }
            primary && event.key == Key.Z && openedTaskId == null && expandedTaskId == null && homeQuickAddDraft == null && !quickFindOpen && !settingsOpen -> {
                shortcutScope.launch {
                    val undone = runCatching {
                        withContext(Dispatchers.IO) {
                            graph.ratingPrompt.cancelPending()
                            graph.taskUndoHistory.undo(graph.taskMutator, graph.conversationMutator, graph.registryEntityMutator)
                        }
                    }.getOrDefault(false)
                    if (undone) {
                        graph.sync.noteLocalChange()
                        graph.sync.requestSync()
                    }
                }
                true
            }
            primary && !event.isShiftPressed && event.key == goBackKey -> stepHistory(homeViewModel.historyBack())
            primary && !event.isShiftPressed && event.key == goForwardKey -> stepHistory(homeViewModel.historyForward())
            primary && event.key in KEYBOARD_LIST_INDEX -> {
                val index = KEYBOARD_LIST_INDEX.getValue(event.key)
                val target = smartListNavOrder.getOrNull(index) ?: return@onPreviewKeyEvent false
                settingsOpen = false
                quickFindOpen = false
                openedTaskId = null
                expandedTaskId = null
                selectHomeLocation(target)
                true
            }
            event.key == Key.Escape -> when {
                quickFindOpen -> { quickFindOpen = false; true }
                settingsOpen -> { settingsOpen = false; true }
                openedTaskId != null -> {
                    // Escape takes Back's path, so the detail saves the text
                    // the user typed before it closes, as Back does.
                    if (backDispatcher != null) {
                        backDispatcher.onBackPressed()
                    } else {
                        openedTaskId = null
                        openedTaskAttribute = null
                        openedTaskSendBack = false
                    }
                    true
                }
                expandedTaskId != null -> {
                    expandedTaskId = null
                    true
                }
                state.selectedIds.isNotEmpty() -> {
                    homeViewModel.clearSelection()
                    true
                }
                else -> false
            }
            else -> false
        }
    }

    // Where the person is, for support diagnostics (SUPPORT_SPEC §11.3): ids only, never titles.
    val fullDoShown = doing.current != null && doing.isFullHere
    SideEffect {
        graph.supportWhere.screen = when {
            fullDoShown -> "do"
            settingsOpen -> "settings"
            quickFindOpen -> RegistrySurfaceIds.QUICK_FIND
            openedTaskId != null -> "task"
            !wideLayout && showingListsHome -> "lists"
            else -> when (val location = state.location) {
                is TaskHomeLocation.SmartList -> if (showingDeleted) RegistryDestinationIds.RECENTLY_DELETED else location.destinationId
                is TaskHomeLocation.Area -> "area"
                is TaskHomeLocation.Project -> "project"
            }
        }
        graph.supportWhere.openTaskId = openedTaskId ?: expandedTaskId
    }

    // Quick Find draws an area or project result with its place glyph, as the sidebar does.
    val quickFindGlyph: (QuickFindTarget) -> PlaceGlyph? = remember(state.areas, state.projects) {
        val byArea = state.areas.associateBy { (it.location as? TaskHomeLocation.Area)?.id }
        val byProject = state.projects.associateBy { (it.location as? TaskHomeLocation.Project)?.id };
        { target ->
            when (target) {
                is QuickFindTarget.Area -> byArea[target.areaId]?.placeGlyph ?: PlaceGlyph.Area()
                is QuickFindTarget.Project -> byProject[target.projectId]?.placeGlyph ?: PlaceGlyph.Project(isChecklist = false)
                is QuickFindTarget.Task -> null
            }
        }
    }
    // The row menu's Move submenu (docs/TASK_ROW_MENU_SPEC.md): Inbox, areas, then top-level projects.
    val taskMoveMenu = remember(state.areas, state.projects, inboxTitle, languageTag) {
        val areaIds = state.areas.mapNotNull { (it.location as? TaskHomeLocation.Area)?.id }.toSet()
        TaskMoveMenu(
            inbox = TaskMoveTarget(TaskMoveTarget.Kind.Inbox, null, inboxTitle, PlaceGlyph.Inbox),
            places = state.areas.mapNotNull { item ->
                val area = item.location as? TaskHomeLocation.Area ?: return@mapNotNull null
                TaskMoveTarget(TaskMoveTarget.Kind.Area, area.id, area.title, item.placeGlyph ?: PlaceGlyph.Area(item.emoji))
            } + state.projects.filter { it.parentAreaId == null || it.parentAreaId !in areaIds }.mapNotNull { item ->
                val project = item.location as? TaskHomeLocation.Project ?: return@mapNotNull null
                TaskMoveTarget(TaskMoveTarget.Kind.Project, project.id, project.title, item.placeGlyph ?: PlaceGlyph.None)
            },
            onMove = { taskId, target ->
                homeViewModel.armMovedLine(movedToastMessage(1, target.title, languageTag))
                when (target.kind) {
                    TaskMoveTarget.Kind.Inbox -> homeViewModel.moveTask(taskId, null, null)
                    TaskMoveTarget.Kind.Area -> homeViewModel.moveTask(taskId, target.id, null)
                    TaskMoveTarget.Kind.Project -> homeViewModel.moveTask(taskId, null, target.id)
                    // A project page puts its own sections in the menu, with their own handler.
                    TaskMoveTarget.Kind.Section -> Unit
                }
            },
        )
    }

    // The task page and the inline foldout show their own toast in this host ("Answered", Undo).
    CompositionLocalProvider(LocalToastHost provides undoSnackbarHostState, LocalTaskMoveMenu provides taskMoveMenu) {
    Box(modifier = Modifier.fillMaxSize().then(hardwareShortcutModifier)) {
        val fullDo = doing.current?.takeIf { doing.isFullHere }
        // After Done on the Do screen (#604 item 7). A Do that starts elsewhere takes over.
        val afterDone = doing.afterDone?.takeIf { doing.current == null }
        if (fullDo != null) {
            DoScreen(
                graph = graph,
                doing = fullDo,
                quickAddTitle = quickAddTitle,
                onQuickAdd = { homeQuickAddDraft = QuickAddDraft() },
                onOpenTask = { id ->
                    graph.doing.showList()
                    settingsOpen = false
                    quickFindOpen = false
                    openTaskWithAttribute(id, null)
                },
            )
        } else if (afterDone != null) {
            DoAfterDoneScreen(graph, afterDone)
        } else if (wideLayout) {
            PermanentNavigationDrawer(
                drawerContent = {
                    PermanentDrawerSheet(
                        drawerContainerColor = if (isDark) {
                            MaterialTheme.colorScheme.surfaceContainerLow
                        } else {
                            MaterialTheme.colorScheme.surfaceContainer
                        },
                    ) {
                        TabletSidebarPane(
                            state = state,
                            languageTag = languageTag,
                            settingsTitle = settingsTitle,
                            onNewTask = {
                                settingsOpen = false
                                quickFindOpen = false
                                openedTaskId = null
                                expandedTaskId = null
                                newTaskFromHere()
                            },
                            isDark = isDark,
                            hasActiveTexture = appearance.hasActiveTexture,
                            onSelect = selectHomeLocation,
                            onSetAreaEmoji = homeViewModel::setAreaEmoji,
                            onOpenSettings = { settingsOpen = true },
                            onCreateArea = { title, insertIndex ->
                                homeViewModel.createArea(title, insertIndex = insertIndex) { created ->
                                    selectHomeLocation(created)
                                }
                            },
                            onCreateProject = { title, areaId, insertIndex, checklistMode ->
                                homeViewModel.createProject(title, areaId = areaId, insertIndex = insertIndex, checklistMode = checklistMode) { created ->
                                    selectHomeLocation(created)
                                }
                            },
                            onMoveProjectToArea = homeViewModel::moveProjectToArea,
                            onRenameArea = homeViewModel::renameArea,
                            onRenameProject = homeViewModel::renameProject,
                            onDeleteArea = homeViewModel::deleteArea,
                            onDeleteProject = homeViewModel::deleteProject,
                            onReorderAreas = homeViewModel::reorderAreas,
                            onReorderProjects = homeViewModel::reorderProjects,
                            onUseProjectAsChecklist = homeViewModel::useProjectAsChecklist,
                            onSetProjectStatus = homeViewModel::setProjectStatus,
                            onShareProject = { shareProjectId = it },
                            onJoinShared = {
                                joinToken = null
                                joinOpen = true
                            },
                        )
                    }
                }
            ) {
                if (settingsOpen) {
                    SettingsScreen(graph, onBack = { settingsOpen = false; settingsPage = null }, initialPage = settingsPage)
                } else if (quickFindOpen) {
                    QuickFindScreen(graph, onBack = { quickFindOpen = false }, onSelect = openQuickFindTarget, placeGlyph = quickFindGlyph)
                } else if (openedTaskId != null) {
                    TaskDetailScreen(
                        graph,
                        openedTaskId!!,
                        onBack = { openedTaskId = null; openedTaskAttribute = null; openedTaskSendBack = false },
                        initialAttribute = openedTaskAttribute,
                        onOpenTask = { openTaskWithAttribute(it, null) },
                        openSendBackInitially = openedTaskSendBack,
                        onOpenSettingsPage = openSettingsPage,
                    )
                } else {
                    TaskHomeScaffold(
                        graph = graph,
                        state = state,
                        onShareProject = { shareProjectId = it },
                        title = pageTitle,
                        sidebarActionTitle = sidebarActionTitle,
                        quickAddTitle = quickAddTitle,
                        quickFindTitle = quickFindTitle,
                        starredFilterTitle = starredFilterTitle,
                        settingsTitle = settingsTitle,
                        completeTitle = completeTitle,
                        emptyTitle = emptyTitle,
                        emptyDescription = emptyDescription,
                        inboxTitle = inboxTitle,
                        todayTitle = todayTitle,
                        fadedTitle = fadedTitle,
                        homeViewModel = homeViewModel,
                        languageTag = languageTag,
                        showNavigationAction = false,
                        onComplete = homeViewModel::complete,
                        rowMenuGroups = rowMenuGroups,
                        rowMenuAccessibilityLabel = rowMenuAccessibilityLabel,
                        expandedTaskId = expandedTaskId,
                        onToggleExpandTask = toggleExpandTask,
                        onCollapseExpandedTask = { expandedTaskId = null },
                        inlineReveal = inlineReveal,
                        onInlineRevealConsumed = { inlineReveal = null },
                        inlineDraftIds = inlineDraftIds,
                        onStartInlineDraft = startInlineDraft,
                        onNewTaskHere = newTaskFromHere,
                        onJoinShared = {
                            joinToken = null
                            joinOpen = true
                        },
                        onOpenFullPage = { openTaskWithAttribute(it, null) },
                        onSendBackReview = openTaskSendBack,
                        onTaskAction = onTaskAction,
                        onToggleStarFilter = homeViewModel::toggleStarFilter,
                        onQuickFind = { expandedTaskId = null; quickFindOpen = true },
                        onOpenSettings = { expandedTaskId = null; settingsOpen = true },
                        onOpenSettingsPage = { expandedTaskId = null; openSettingsPage(it) },
                        onSelectHomeLocation = selectHomeLocation,
                        logbookShowingDeleted = logbookShowingDeleted,
                        onLogbookShowingDeletedChange = { expandedTaskId = null; logbookShowingDeleted = it },
                        onRequestEmptyTrash = {
                            val ids = state.deletedTasks.map { it.id }
                            if (ids.isNotEmpty()) {
                                pendingPurgeRequest = PurgeTasksRequest(ids, RegistryPromptIds.EMPTY_TRASH)
                            }
                        },
                        snackbarVisible = undoSnackbarHostState.currentSnackbarData != null,
                    )
                }
            }
        } else {
            // Mobile phone layout: Things / iOS root Lists Homepage (no hamburger drawer).
            // Back gesture from any list returns to the Lists Homepage.
            BackHandler(
                enabled = !showingListsHome && !settingsOpen && !quickFindOpen && openedTaskId == null && expandedTaskId == null && state.selectedIds.isEmpty(),
            ) {
                showingListsHome = true
            }
            if (settingsOpen) {
                SettingsScreen(graph, onBack = { settingsOpen = false; settingsPage = null }, initialPage = settingsPage)
            } else if (quickFindOpen) {
                QuickFindScreen(graph, onBack = { quickFindOpen = false }, onSelect = openQuickFindTarget, placeGlyph = quickFindGlyph)
            } else if (openedTaskId != null) {
                TaskDetailScreen(
                    graph,
                    openedTaskId!!,
                    onBack = { openedTaskId = null; openedTaskAttribute = null; openedTaskSendBack = false },
                    initialAttribute = openedTaskAttribute,
                    onOpenTask = { openTaskWithAttribute(it, null) },
                    openSendBackInitially = openedTaskSendBack,
                    onOpenSettingsPage = openSettingsPage,
                )
            } else if (showingListsHome) {
                ListsHomePage(
                    state = state,
                    languageTag = languageTag,
                    quickFindTitle = quickFindTitle,
                    settingsTitle = settingsTitle,
                    onNewTask = {
                        // The home list has no task context: the new task goes to the Inbox on Today.
                        pendingTodayNewTask = true
                        selectHomeLocation(TaskHomeLocation.SmartList(RegistryDestinationIds.TODAY))
                    },
                    onSelectLocation = selectHomeLocation,
                    onSetAreaEmoji = homeViewModel::setAreaEmoji,
                    onQuickFind = { quickFindOpen = true },
                    onOpenSettings = { settingsOpen = true },
                    onCreateArea = { title, insertIndex ->
                        homeViewModel.createArea(title, insertIndex = insertIndex) { created ->
                            selectHomeLocation(created)
                        }
                    },
                    onCreateProject = { title, areaId, insertIndex, checklistMode ->
                        homeViewModel.createProject(title, areaId = areaId, insertIndex = insertIndex, checklistMode = checklistMode) { created ->
                            selectHomeLocation(created)
                        }
                    },
                    onMoveProjectToArea = homeViewModel::moveProjectToArea,
                    onRenameArea = homeViewModel::renameArea,
                    onRenameProject = homeViewModel::renameProject,
                    onDeleteArea = homeViewModel::deleteArea,
                    onDeleteProject = homeViewModel::deleteProject,
                    onReorderAreas = homeViewModel::reorderAreas,
                    onReorderProjects = homeViewModel::reorderProjects,
                    onUseProjectAsChecklist = homeViewModel::useProjectAsChecklist,
                    onSetProjectStatus = homeViewModel::setProjectStatus,
                    onJoinShared = {
                        joinToken = null
                        joinOpen = true
                    },
                    onShareProject = { shareProjectId = it },
                    onRefresh = graph.sync::syncAndWait,
                )
            } else {
                TaskHomeScaffold(
                    graph = graph,
                    state = state,
                    onShareProject = { shareProjectId = it },
                    title = pageTitle,
                    sidebarActionTitle = sidebarActionTitle,
                    quickAddTitle = quickAddTitle,
                    quickFindTitle = quickFindTitle,
                    starredFilterTitle = starredFilterTitle,
                    settingsTitle = settingsTitle,
                    completeTitle = completeTitle,
                    emptyTitle = emptyTitle,
                    emptyDescription = emptyDescription,
                    inboxTitle = inboxTitle,
                    todayTitle = todayTitle,
                    fadedTitle = fadedTitle,
                    homeViewModel = homeViewModel,
                    languageTag = languageTag,
                    showNavigationAction = true,
                    onOpenNavigation = { expandedTaskId = null; showingListsHome = true },
                    onComplete = homeViewModel::complete,
                    rowMenuGroups = rowMenuGroups,
                    rowMenuAccessibilityLabel = rowMenuAccessibilityLabel,
                    expandedTaskId = expandedTaskId,
                    onToggleExpandTask = toggleExpandTask,
                    onCollapseExpandedTask = { expandedTaskId = null },
                    inlineReveal = inlineReveal,
                    onInlineRevealConsumed = { inlineReveal = null },
                    inlineDraftIds = inlineDraftIds,
                    onStartInlineDraft = startInlineDraft,
                    onNewTaskHere = newTaskFromHere,
                    onJoinShared = {
                        joinToken = null
                        joinOpen = true
                    },
                    onOpenFullPage = { openTaskWithAttribute(it, null) },
                    onSendBackReview = openTaskSendBack,
                    onTaskAction = onTaskAction,
                    onToggleStarFilter = homeViewModel::toggleStarFilter,
                    onQuickFind = { expandedTaskId = null; quickFindOpen = true },
                    onOpenSettings = { expandedTaskId = null; settingsOpen = true },
                    onOpenSettingsPage = { expandedTaskId = null; openSettingsPage(it) },
                    onSelectHomeLocation = selectHomeLocation,
                    logbookShowingDeleted = logbookShowingDeleted,
                    onLogbookShowingDeletedChange = { expandedTaskId = null; logbookShowingDeleted = it },
                    onRequestEmptyTrash = {
                        val ids = state.deletedTasks.map { it.id }
                        if (ids.isNotEmpty()) {
                            pendingPurgeRequest = PurgeTasksRequest(ids, RegistryPromptIds.EMPTY_TRASH)
                        }
                    },
                    snackbarVisible = undoSnackbarHostState.currentSnackbarData != null,
                )
            }
        }

        SnackbarHost(
            hostState = undoSnackbarHostState,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .imePadding()
                // The exits of the Do screen stay free.
                .padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = if (fullDo != null) 132.dp else 16.dp),
        )

        // Beta feedback (SUPPORT_SPEC §11.2): a tester's button at the bottom leading corner, so it
        // never covers the add-task orb (bottom trailing). It steps aside like the orb does.
        // It stays composed while it steps aside, so an open form keeps its text.
        BetaFeedbackButton(
            graph = graph,
            snackbarHostState = undoSnackbarHostState,
            languageTag = languageTag,
            stepAside = fullDo != null || state.selectedIds.isNotEmpty() ||
                undoSnackbarHostState.currentSnackbarData != null || WindowInsets.isImeVisible,
            modifier = Modifier
                .align(Alignment.BottomStart)
                .navigationBarsPadding()
                .padding(start = 16.dp, bottom = 20.dp),
        )
    }
    }
}

/**
 * Large list/section title with leading icon + nav dropdown menu, aligned to the
 * shared leading grid (`TaskCardMetrics.HeaderLeading` + `LeadingColumnWidth`) so
 * the Today sun / destination icon / area emoji / project ring sits directly above
 * every area emoji and task checkbox, and the title aligns with area & task titles
 * (mirrors iOS `ScreenTitleMenuLabel` + `TaskNavMenu`).
 */
@Composable
private fun SectionTitleDropdownHeader(
    state: TaskHomeUiState,
    title: String,
    languageTag: String,
    settingsTitle: String,
    onSelectLocation: (TaskHomeLocation) -> Unit,
    onOpenSettings: () -> Unit,
    onShareProject: (String) -> Unit,
) {
    var menuExpanded by remember { mutableStateOf(false) }
    val todayTint = MaterialTheme.colorScheme.secondary
    val mutedIcon = MaterialTheme.colorScheme.onSurfaceVariant
    val currentAreaEmoji = (state.location as? TaskHomeLocation.Area)?.let { area ->
        state.areas.firstOrNull { (it.location as? TaskHomeLocation.Area)?.id == area.id }?.emoji
    }

    val share = (state.location as? TaskHomeLocation.Project)?.let { project ->
        state.projects.firstOrNull { (it.location as? TaskHomeLocation.Project)?.id == project.id }?.share
    }

    val (iconKind, iconTint) = when (val loc = state.location) {
        is TaskHomeLocation.SmartList -> {
            val kind = destinationIconKind(loc.destinationId)
            val tint = if (kind == SeptenaIconKind.Today || kind == SeptenaIconKind.Starred) {
                todayTint
            } else {
                MaterialTheme.colorScheme.primary
            }
            kind to tint
        }
        is TaskHomeLocation.Area -> SeptenaIconKind.Area to MaterialTheme.colorScheme.primary
        is TaskHomeLocation.Project -> projectIconKind(
            state.projects.any { it.location == loc && it.isChecklist },
        ) to MaterialTheme.colorScheme.primary
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(
                start = TaskCardMetrics.HeaderLeading,
                end = TaskCardMetrics.Margin,
                top = 4.dp,
                bottom = 14.dp,
            ),
    ) {
        share?.let {
            ShareMembersRow(
                share = it,
                languageTag = languageTag,
                onClick = { (state.location as? TaskHomeLocation.Project)?.id?.let(onShareProject) },
                modifier = Modifier.align(Alignment.CenterEnd),
            )
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(TaskCardMetrics.IconTextGap),
            modifier = Modifier
                .padding(end = if (share != null) 132.dp else 0.dp)
                .clip(RoundedCornerShape(10.dp))
                .clickable { menuExpanded = true }
                .padding(vertical = 4.dp),
        ) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.width(TaskCardMetrics.LeadingColumnWidth),
            ) {
                if (currentAreaEmoji != null) {
                    Text(text = currentAreaEmoji, fontSize = 23.sp, lineHeight = 26.sp)
                } else {
                    SeptenaGlyph(
                        kind = iconKind,
                        tint = iconTint,
                        size = if (iconKind.isProject) 20.dp else 23.dp,
                        // The Today sun draws itself in when the page opens.
                        modifier = if (iconKind == SeptenaIconKind.Today) {
                            Modifier.symbolMotion(RegistrySymbolMotion.TODAY_MARK.kind, RegistrySymbolMotion.TODAY_MARK.trigger)
                        } else {
                            Modifier
                        },
                    )
                }
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    text = title,
                    fontSize = 28.sp,
                    lineHeight = 33.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                ChevronDownGlyph(
                    tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.72f),
                    size = 18.dp,
                )
            }
        }

        val isDark = LocalSeptenaDarkTheme.current
        DropdownMenu(
            expanded = menuExpanded,
            onDismissRequest = { menuExpanded = false },
            shape = RoundedCornerShape(14.dp),
            containerColor = if (isDark) MaterialTheme.colorScheme.surfaceContainerHigh else Color(0xF7FFFFFF),
            tonalElevation = 0.dp,
            shadowElevation = 10.dp,
            modifier = Modifier.width(248.dp),
        ) {
            // Top smart lists (identical to iOS `TaskNavMenu` `.top`).
            state.topSmartLists.forEach { item ->
                val loc = item.location as TaskHomeLocation.SmartList
                val itemTitle = RegistryCatalog.destinationTitle(loc.destinationId, languageTag).orEmpty()
                val kind = destinationIconKind(loc.destinationId)
                val tint = if (kind == SeptenaIconKind.Today || kind == SeptenaIconKind.Starred) todayTint else mutedIcon
                val isCurrent = state.location == loc
                DropdownMenuItem(
                    leadingIcon = {
                        Box(modifier = Modifier.width(22.dp), contentAlignment = Alignment.Center) {
                            SeptenaGlyph(kind = kind, tint = tint, size = 18.dp)
                        }
                    },
                    text = {
                        Text(
                            text = itemTitle,
                            fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal,
                        )
                    },
                    trailingIcon = if (isCurrent) {
                        { CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp) }
                    } else null,
                    onClick = {
                        menuExpanded = false
                        onSelectLocation(loc)
                    },
                )
            }

            val areaIds = state.areas.mapNotNull { (it.location as? TaskHomeLocation.Area)?.id }.toSet()
            val projectsByArea = state.projects.groupBy { it.parentAreaId }
            val standaloneProjects = state.projects.filter { it.parentAreaId == null || it.parentAreaId !in areaIds }

            if (standaloneProjects.isNotEmpty()) {
                HorizontalDivider()
                standaloneProjects.forEach { projItem ->
                    val isCurrent = state.location == projItem.location
                    DropdownMenuItem(
                        leadingIcon = {
                            Box(modifier = Modifier.width(22.dp), contentAlignment = Alignment.Center) {
                                SeptenaGlyph(kind = projectIconKind(projItem.isChecklist), tint = mutedIcon, size = 15.dp)
                            }
                        },
                        text = {
                            Text(
                                text = projItem.title.orEmpty(),
                                fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal,
                            )
                        },
                        trailingIcon = if (isCurrent) {
                            { CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp) }
                        } else null,
                        onClick = {
                            menuExpanded = false
                            onSelectLocation(projItem.location)
                        },
                    )
                }
            }

            state.areas.forEach { areaItem ->
                val area = areaItem.location as? TaskHomeLocation.Area ?: return@forEach
                val areaCurrent = state.location == area
                HorizontalDivider()
                DropdownMenuItem(
                    leadingIcon = {
                        Box(modifier = Modifier.width(22.dp), contentAlignment = Alignment.Center) {
                            if (areaItem.emoji != null) {
                                Text(areaItem.emoji, fontSize = 16.sp)
                            } else {
                                SeptenaGlyph(kind = SeptenaIconKind.Area, tint = mutedIcon, size = 17.dp)
                            }
                        }
                    },
                    text = {
                        Text(
                            text = area.title,
                            fontWeight = if (areaCurrent) FontWeight.SemiBold else FontWeight.Medium,
                        )
                    },
                    trailingIcon = if (areaCurrent) {
                        { CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp) }
                    } else null,
                    onClick = {
                        menuExpanded = false
                        onSelectLocation(area)
                    },
                )
                projectsByArea[area.id].orEmpty().forEach { projItem ->
                    val projCurrent = state.location == projItem.location
                    DropdownMenuItem(
                        leadingIcon = {
                            Box(
                                modifier = Modifier.padding(start = 14.dp).width(22.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                SeptenaGlyph(kind = projectIconKind(projItem.isChecklist), tint = mutedIcon, size = 14.dp)
                            }
                        },
                        text = {
                            Text(
                                text = projItem.title.orEmpty(),
                                fontWeight = if (projCurrent) FontWeight.SemiBold else FontWeight.Normal,
                            )
                        },
                        trailingIcon = if (projCurrent) {
                            { CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp) }
                        } else null,
                        onClick = {
                            menuExpanded = false
                            onSelectLocation(projItem.location)
                        },
                    )
                }
            }

            // Bottom smart lists (identical to iOS `TaskNavMenu` `.bottom`: Logbook, etc.).
            if (state.bottomSmartLists.isNotEmpty()) {
                HorizontalDivider()
                state.bottomSmartLists.forEach { item ->
                    val loc = item.location as TaskHomeLocation.SmartList
                    val itemTitle = RegistryCatalog.destinationTitle(loc.destinationId, languageTag).orEmpty()
                    val kind = destinationIconKind(loc.destinationId)
                    val tint = if (kind == SeptenaIconKind.Today || kind == SeptenaIconKind.Starred) todayTint else mutedIcon
                    val isCurrent = state.location == loc
                    DropdownMenuItem(
                        leadingIcon = {
                            Box(modifier = Modifier.width(22.dp), contentAlignment = Alignment.Center) {
                                SeptenaGlyph(kind = kind, tint = tint, size = 18.dp)
                            }
                        },
                        text = {
                            Text(
                                text = itemTitle,
                                fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal,
                            )
                        },
                        trailingIcon = if (isCurrent) {
                            { CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp) }
                        } else null,
                        onClick = {
                            menuExpanded = false
                            onSelectLocation(loc)
                        },
                    )
                }
            }

            HorizontalDivider()
            DropdownMenuItem(
                leadingIcon = {
                    Box(modifier = Modifier.width(22.dp), contentAlignment = Alignment.Center) {
                        SeptenaGlyph(kind = SeptenaIconKind.Settings, tint = mutedIcon, size = 18.dp)
                    }
                },
                text = { Text(settingsTitle) },
                onClick = {
                    menuExpanded = false
                    onOpenSettings()
                },
            )
        }
    }
}

@Composable
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
private fun TaskHomeScaffold(
    graph: AndroidAppGraph,
    state: TaskHomeUiState,
    onShareProject: (String) -> Unit,
    title: String,
    sidebarActionTitle: String,
    quickAddTitle: String,
    quickFindTitle: String,
    starredFilterTitle: String,
    settingsTitle: String,
    completeTitle: String,
    emptyTitle: String,
    emptyDescription: String,
    inboxTitle: String,
    todayTitle: String,
    fadedTitle: String,
    homeViewModel: TaskHomeViewModel,
    languageTag: String,
    showNavigationAction: Boolean,
    onOpenNavigation: () -> Unit = {},
    rowMenuGroups: List<List<TaskRowMenuAction>>,
    rowMenuAccessibilityLabel: String,
    expandedTaskId: String?,
    onToggleExpandTask: (String) -> Unit,
    onCollapseExpandedTask: () -> Unit,
    /** The control the row menu asked the quick editor to open: task id and attribute. */
    inlineReveal: Pair<String, String>? = null,
    onInlineRevealConsumed: () -> Unit = {},
    onComplete: (String) -> Unit,
    onOpenFullPage: (String) -> Unit,
    onSendBackReview: (String) -> Unit,
    onTaskAction: (String, String) -> Unit,
    onToggleStarFilter: () -> Unit,
    onQuickFind: () -> Unit,
    onOpenSettings: () -> Unit,
    onSelectHomeLocation: (TaskHomeLocation) -> Unit,
    /** A starter task's button in the open row (#938): opens Settings on this page id. */
    onOpenSettingsPage: (String) -> Unit = {},
    logbookShowingDeleted: Boolean = false,
    onLogbookShowingDeletedChange: (Boolean) -> Unit = {},
    onRequestEmptyTrash: () -> Unit = {},
    snackbarVisible: Boolean = false,
    /** Ids of inline-create drafts made in this session (InlineDraft.kt). */
    inlineDraftIds: Set<String> = emptySet(),
    /** Magic Plus: make a draft row in a place and open it inline. */
    onStartInlineDraft: (QuickAddDraft) -> Unit = {},
    /** Magic Plus tap: the new task this list makes (`newTaskTarget`). */
    onNewTaskHere: () -> Unit = {},
    /** Join a Shared Project, from the Magic Plus menu. */
    onJoinShared: () -> Unit = {},
) {
    // Keyed on the place, so a count from another page never opens a prompt here.
    var newSectionTrigger by remember(state.location) { mutableIntStateOf(0) }
    var newProjectTrigger by remember(state.location) { mutableIntStateOf(0) }
    var selectionPicker by remember { mutableStateOf<SelectionPicker?>(null) }
    var pendingFixedReschedule by remember { mutableStateOf<PendingFixedReschedule?>(null) }
    var allOnToday by remember { mutableStateOf(false) }
    var activeSweepItems by remember { mutableStateOf<List<FadeSweepItem>?>(null) }
    val pullScope = rememberCoroutineScope()
    var isPullRefreshing by remember { mutableStateOf(false) }
    val magicPlusDrag = remember { MagicPlusDragState() }
    val reorderDrag = remember { TaskReorderDragState() }
    val context = LocalContext.current
    val dataVersion by graph.sync.dataVersion.collectAsStateWithLifecycle()
    val deviceSettingsVersion by graph.deviceSettings.changes.collectAsStateWithLifecycle()
    var calendarRefreshTick by remember { mutableIntStateOf(0) }
    // Wall clock for the agenda's ended-event strike, ticked each minute.
    var calendarNowMillis by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(60_000L - System.currentTimeMillis() % 60_000L)
            calendarNowMillis = System.currentTimeMillis()
        }
    }
    var calendarEvents by remember { mutableStateOf<List<CalendarAgendaRow>>(emptyList()) }
    // The first rows wait for the first calendar read, so the agenda arrives with them and
    // never pushes the list down a beat later (docs/LAUNCH_PERF.md, "Android"). The wait has
    // an exit: after CALENDAR_FIRST_READ_WAIT_MS the rows show, and a late agenda animates in.
    var calendarSettled by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(CALENDAR_FIRST_READ_WAIT_MS)
        calendarSettled = true
    }
    val listReady = state.hasLoaded && calendarSettled
    val isDark = LocalSeptenaDarkTheme.current
    val appearance = LocalAppearance.current
    val selecting = state.selectedIds.isNotEmpty()
    val destinationId = (state.location as? TaskHomeLocation.SmartList)?.destinationId
    val betaSignedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
    val inboxHeaderMotion = rememberInboxZeroMotion(graph, homeViewModel, state, destinationId)
    val todaySettleIn = rememberTodaySettleIn(graph, if (listReady) state else state.copy(hasLoaded = false), destinationId)
    // The beta card (ADR 0064) reads the beta state each time Today opens.
    LaunchedEffect(destinationId == RegistryDestinationIds.TODAY, betaSignedIn) {
        if (destinationId == RegistryDestinationIds.TODAY) graph.beta.refresh(betaSignedIn)
    }
    // A list with `showsFilterBar: false` (Review) draws no Starred toggle (docs/REVIEW_SPEC.md §2).
    val showStarFilterButton = destinationId != RegistryDestinationIds.STARRED &&
        destinationId?.let(RegistryCatalog::destinationShowsFilterBar) != false &&
        destinationId != RegistryDestinationIds.RECENTLY_DELETED &&
        !(destinationId == RegistryDestinationIds.LOGBOOK && logbookShowingDeleted)
    val imeVisible = WindowInsets.isImeVisible
    val formLabels = remember(languageTag) { TaskFormLabels.fromRegistry(languageTag) }
    val trackedRowMenuGroups = remember(languageTag) {
        taskRowMenuGroups(TRACKED_ROW_MENU, RegistryDestinationIds.REVIEW, languageTag, offersDo = false)
    }
    val selectToggleLabel = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.TASK_SELECT, languageTag = languageTag).orEmpty()
    }
    val effectiveSelectionDestId = if (destinationId == RegistryDestinationIds.LOGBOOK && logbookShowingDeleted) {
        RegistryDestinationIds.RECENTLY_DELETED
    } else {
        destinationId
    }
    val selectedTasks = remember(state.selectedIds, state.visibleTasks) {
        state.visibleTasks.filter { it.id in state.selectedIds }
    }
    val selection = TaskSelection(
        selectedIds = state.selectedIds,
        enabled = remember(effectiveSelectionDestId) {
            RegistryActionResolver.isAvailable(
                RegistryActionIds.TASK_SELECT,
                RegistryActionContext(RegistryPlatformIds.ANDROID, effectiveSelectionDestId, selectedCount = 1),
            )
        },
        toggleLabel = selectToggleLabel,
        onToggle = homeViewModel::toggleSelection,
        selectionMenuGroups = remember(effectiveSelectionDestId, languageTag, state.canComplete) {
            selectionRowMenuGroups(effectiveSelectionDestId, languageTag, state.canComplete)
        },
        selectedTasks = selectedTasks,
        onSelectionAction = { ids, actionId ->
            // The menu targets the selection (TaskSelection.menuTarget), so the selection pickers serve it.
            when (actionId) {
                RegistryActionIds.TASK_WHEN -> selectionPicker = SelectionPicker.When
                RegistryActionIds.TASK_DEADLINE -> selectionPicker = SelectionPicker.Deadline
                RegistryActionIds.TASK_MOVE -> selectionPicker = SelectionPicker.List
                RegistryActionIds.TASK_TAGS -> selectionPicker = SelectionPicker.Tags
                RegistryActionIds.TASK_TOGGLE_STAR ->
                    homeViewModel.setStarred(ids, starred = !selectedTasks.all { it.isStarred })
                RegistryActionIds.TASK_DUPLICATE -> homeViewModel.duplicate(ids)
                RegistryActionIds.TASK_SHARE -> homeViewModel.shareText(ids) { shareText ->
                    val intent = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_TEXT, shareText)
                    }
                    context.startActivity(
                        Intent.createChooser(
                            intent,
                            RegistryCatalog.actionTitle(RegistryActionIds.TASK_SHARE, languageTag = languageTag).orEmpty(),
                        ),
                    )
                }
                RegistryActionIds.TASK_TOGGLE_COMPLETE,
                RegistryActionIds.TASK_DELETE -> homeViewModel.applyToSelection(actionId)
                RegistryActionIds.TASK_GOT_IT_BACK -> homeViewModel.gotItBack(
                    selectedTasks.filter { it.isWaiting && it.id in ids }.mapTo(HashSet()) { it.id },
                )
            }
        },
    )
    LaunchedEffect(state.selectedIds) { allOnToday = homeViewModel.allOnToday(state.selectedIds) }
    val listSortCopy = remember(languageTag) { ListSortCopy.fromRegistry(languageTag) }
    var sortMenuOpen by remember { mutableStateOf(false) }
    // A row in its inline foldout keeps its place in a sorted list until it closes (LIST_SORT_SPEC §6).
    LaunchedEffect(expandedTaskId) { homeViewModel.setPinnedTask(expandedTaskId) }
    LaunchedEffect(state.location) {
        sortMenuOpen = false
        if (!magicPlusDrag.isDragging) magicPlusDrag.reset()
        if (!reorderDrag.isDragging) reorderDrag.reset()
    }
    DisposableEffect(context, destinationId) {
        val isTodayOrUpcoming = destinationId == RegistryDestinationIds.TODAY ||
            destinationId == RegistryDestinationIds.UPCOMING
        if (!isTodayOrUpcoming || !AndroidCalendarReader.hasPermission(context)) {
            return@DisposableEffect onDispose {}
        }
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) {
                calendarRefreshTick += 1
            }
        }
        val resolver = context.contentResolver
        runCatching {
            resolver.registerContentObserver(CalendarContract.Events.CONTENT_URI, true, observer)
            resolver.registerContentObserver(CalendarContract.Instances.CONTENT_URI, true, observer)
        }
        onDispose {
            runCatching { resolver.unregisterContentObserver(observer) }
        }
    }
    // Derive hidden calendar titles from synced settings so task edits/completions
    // (which bump `dataVersion`) do not re-query Android's CalendarContract ContentProvider
    // via Binder IPC unless hidden titles, device settings, or the calendar observer change.
    var hiddenCalendarTitles by remember { mutableStateOf<Set<String>>(emptySet()) }
    LaunchedEffect(dataVersion) {
        val next = withContext(Dispatchers.IO) {
            (graph.syncedSettings.value(RegistrySettingKeys.CALENDAR_HIDDEN_TITLES) as? JsonValue.ArrayValue)
                ?.values.orEmpty()
                .mapNotNull { it.stringValue() }
                .toSet()
        }
        if (next != hiddenCalendarTitles) hiddenCalendarTitles = next
    }
    LaunchedEffect(destinationId, hiddenCalendarTitles, deviceSettingsVersion, calendarRefreshTick, languageTag) {
        val isTodayOrUpcoming = destinationId == RegistryDestinationIds.TODAY ||
            destinationId == RegistryDestinationIds.UPCOMING
        if (!isTodayOrUpcoming || !AndroidCalendarReader.hasPermission(context)) {
            calendarEvents = emptyList()
            calendarSettled = true
            return@LaunchedEffect
        }
        calendarEvents = withContext(Dispatchers.IO) {
            if (!graph.deviceSettings.bool(RegistrySettingKeys.TASKS_SHOW_CALENDAR_EVENTS)) {
                return@withContext emptyList()
            }
            val hidden = hiddenCalendarTitles
            val today = graph.clock.today(graph.clock.now())
            if (destinationId == RegistryDestinationIds.TODAY) {
                AndroidCalendarReader.loadAgendaRows(
                    context = context,
                    startDay = today,
                    dayCount = 1,
                    hiddenTitles = hidden,
                    includeDayLabel = false,
                    languageTag = languageTag,
                )
            } else {
                AndroidCalendarReader.loadAgendaRows(
                    context = context,
                    startDay = today.plusDays(1),
                    dayCount = RegistryRules.UPCOMING_CALENDAR_DAYS.toInt(),
                    hiddenTitles = hidden,
                    includeDayLabel = true,
                    languageTag = languageTag,
                )
            }
        }
        calendarSettled = true
    }
    BackHandler(enabled = selecting) { homeViewModel.clearSelection() }

    // A Magic Plus drop on no target makes the same task as a tap (Apple `fallbackDrop`).
    val newTaskHere: () -> Unit = onNewTaskHere
    magicPlusDrag.fallbackDrop = { newTaskHere() }
    // Magic Plus long press on a project or an area: New Task, and what that place adds.
    val placeMenu: (String, () -> Unit) -> List<MagicPlusMenuItem> = { extraId, onExtra ->
        listOf(RegistryActionIds.APP_NEW_TASK to newTaskHere, extraId to onExtra).mapNotNull { (id, action) ->
            RegistryCatalog.actionTitle(id, languageTag = languageTag)?.let { MagicPlusMenuItem(it, action) }
        }
    }
    var newAreaDialogOpen by remember { mutableStateOf(false) }
    var newProjectDialogOpen by remember { mutableStateOf(false) }
    if (newAreaDialogOpen) {
        HomeNameEntryDialog(
            promptId = RegistryPromptIds.NEW_AREA,
            languageTag = languageTag,
            onDismiss = { newAreaDialogOpen = false },
            onConfirm = { name ->
                newAreaDialogOpen = false
                homeViewModel.createArea(name, insertIndex = null) { onSelectHomeLocation(it) }
            },
        )
    }
    if (newProjectDialogOpen) {
        NewProjectDialog(
            areas = state.areas.mapNotNull { item ->
                val area = item.location as? TaskHomeLocation.Area ?: return@mapNotNull null
                PlaceAreaOption(id = area.id, title = item.title.orEmpty(), emoji = item.emoji)
            },
            initialAreaId = null,
            languageTag = languageTag,
            onDismiss = { newProjectDialogOpen = false },
            onConfirm = { name, areaId, checklistMode ->
                newProjectDialogOpen = false
                homeViewModel.createProject(name, areaId = areaId, insertIndex = null, checklistMode = checklistMode) {
                    onSelectHomeLocation(it)
                }
            },
        )
    }

    val openGroupTarget: (String) -> Unit = { targetKey ->
        when {
            targetKey.startsWith("area:") -> {
                val id = targetKey.removePrefix("area:")
                val dest = state.areas.firstOrNull { (it.location as? TaskHomeLocation.Area)?.id == id }?.location
                    ?: TaskHomeLocation.Area(id, "")
                onSelectHomeLocation(dest)
            }
            targetKey.startsWith("project:") -> {
                val id = targetKey.removePrefix("project:")
                val dest = state.projects.firstOrNull { (it.location as? TaskHomeLocation.Project)?.id == id }?.location
                    ?: TaskHomeLocation.Project(id, "")
                onSelectHomeLocation(dest)
            }
        }
    }

    pendingFixedReschedule?.let { pending ->
        RescheduleFixedRepeatDialog(
            languageTag = languageTag,
            onPickMode = { mode ->
                pendingFixedReschedule = null
                when (pending) {
                    is PendingFixedReschedule.SelectionWhen -> homeViewModel.setWhenForSelection(pending.day, mode)
                    PendingFixedReschedule.SelectionToday -> homeViewModel.applyToSelection(
                        RegistryActionIds.TASK_TOGGLE_TODAY,
                        todayEnabled = true,
                        mode = mode,
                    )
                    is PendingFixedReschedule.UpcomingDrag -> homeViewModel.rescheduleToDay(
                        pending.ids,
                        pending.dayIso,
                        mode,
                    )
                }
            },
            onDismiss = { pendingFixedReschedule = null },
        )
    }
    when (selectionPicker) {
        SelectionPicker.When -> TaskWhenSheet(
            today = graph.clock.today(graph.clock.now()),
            languageTag = languageTag,
            // A selection of one is a list command on one task; several name no reason.
            deadlineReasonDay = rememberDeadlineReasonDay(graph, state.selectedIds.singleOrNull()).value,
            onDismiss = { selectionPicker = null },
            onPick = { day ->
                selectionPicker = null
                if (day == null) {
                    homeViewModel.setWhenForSelection(null)
                } else {
                    val ids = state.selectedIds
                    pullScope.launch {
                        if (homeViewModel.anyNeedsFixedRepeatPrompt(ids, day)) {
                            pendingFixedReschedule = PendingFixedReschedule.SelectionWhen(day)
                        } else {
                            homeViewModel.setWhenForSelection(day)
                        }
                    }
                }
            },
        )
        SelectionPicker.List -> {
            val sectionsGroupTitle = remember(languageTag) {
                val raw = RegistryCatalog.surface(RegistryPlacesScreenIds.SECTIONS_HEADING)
                    ?.fields?.get("label").stringValue().orEmpty()
                RegistryCatalog.localizedString(raw, languageTag) ?: raw
            }
            val noSection = remember(languageTag) { noSectionTitle(languageTag) }
            TaskListPickerDialog(
                title = RegistryCatalog.actionTitle(RegistryActionIds.TASK_MOVE, field = "pluralTitle", languageTag = languageTag)
                    .orEmpty(),
                areaId = null,
                projectId = null,
                showsCurrent = false,
                // Read once: the move changes the rows, and the picked row stays while the dialog holds.
                showsInbox = remember {
                    val inbox = taskPlaceKey(null, null)
                    val picked = (state.visibleTasks + state.agendaTasks).filter { it.id in state.selectedIds }
                    picked.isEmpty() || picked.any { it.placeKey != inbox }
                },
                areas = state.areas,
                projects = state.projects,
                labels = formLabels,
                // Shows the picked row, closes after the hold; the toast with Undo follows (#1665).
                holdMs = RegistryMovePicker.SELECTED_HOLD_MS,
                sections = state.projectSections,
                sectionsGroupTitle = sectionsGroupTitle,
                noSectionTitle = noSection,
                onPickSection = { headingId ->
                    val destination = headingId?.let { id ->
                        state.projectSections.firstOrNull { it.id == id }?.title
                    } ?: noSection
                    homeViewModel.armMovedLine(movedToastMessage(state.selectedIds.size, destination, languageTag))
                    homeViewModel.moveSelectionToSection(headingId)
                },
                onDismiss = { selectionPicker = null },
                onPick = { areaId, projectId ->
                    val destination = when {
                        projectId != null -> state.projects.firstOrNull { (it.location as? TaskHomeLocation.Project)?.id == projectId }?.title
                        areaId != null -> state.areas.firstOrNull { (it.location as? TaskHomeLocation.Area)?.id == areaId }?.title
                        else -> inboxTitle
                    }
                    if (destination != null) {
                        homeViewModel.armMovedLine(movedToastMessage(state.selectedIds.size, destination, languageTag))
                    }
                    homeViewModel.moveSelection(areaId, projectId)
                },
            )
        }
        // Deadline and Tags come from a selection's row menu (#1120); the date sheet marks no day.
        SelectionPicker.Deadline -> TaskWhenSheet(
            today = graph.clock.today(graph.clock.now()),
            languageTag = languageTag,
            attribute = RegistryTaskAttributeIds.DEADLINE,
            onDismiss = { selectionPicker = null },
            onPick = { day ->
                selectionPicker = null
                homeViewModel.setDeadline(state.selectedIds, day)
                homeViewModel.clearSelection()
            },
        )
        SelectionPicker.Tags -> {
            val tagIds = remember { state.selectedIds }
            SelectionTagsDialog(
                graph = graph,
                taskIds = tagIds,
                title = remember(languageTag) {
                    RegistryCatalog.taskAttributes(languageTag)
                        .firstOrNull { it.id == RegistryTaskAttributeIds.TAGS }?.label.orEmpty()
                },
                doneTitle = RegistryCatalog.actionTitle(RegistryActionIds.TASK_SELECT, field = "activeTitle", languageTag = languageTag)
                    .orEmpty(),
                languageTag = languageTag,
                onSetTag = { tagId, assign -> homeViewModel.setTag(tagIds, tagId, assign) },
                onCreateTag = { name -> homeViewModel.createTag(tagIds, name) },
                onDismiss = {
                    selectionPicker = null
                    homeViewModel.clearSelection()
                },
            )
        }
        null -> Unit
    }

    val weeklyReflection = rememberWeeklyReflection(graph, languageTag)
    activeSweepItems?.let { itemsToSweep ->
        val keepLabel = remember(languageTag) {
            RegistryCatalog.actionTitle(RegistryActionIds.TASK_KEEP_FADED, languageTag = languageTag).orEmpty()
        }
        TaskFadeSweepSheet(
            items = itemsToSweep,
            keepTitle = keepLabel,
            languageTag = languageTag,
            isDark = isDark,
            hasActiveTexture = appearance.hasActiveTexture,
            onKeep = homeViewModel::keepFaded,
            onLetRestGo = homeViewModel::letGoFadedBatch,
            onMarkCompleted = homeViewModel::markSweepCompleted,
            onDismiss = { activeSweepItems = null },
            reflection = weeklyReflection,
        )
    }

    val doing by graph.doing.ui.collectAsStateWithLifecycle()
    val sectionHeader: @Composable () -> Unit = {
        SectionTitleDropdownHeader(
            state = state,
            title = title,
            languageTag = languageTag,
            settingsTitle = settingsTitle,
            onSelectLocation = onSelectHomeLocation,
            onOpenSettings = onOpenSettings,
            onShareProject = onShareProject,
        )
        state.listSort?.let(listSortCopy::sortedBy)?.let { sortedBy ->
            Text(
                text = sortedBy,
                fontSize = 13.sp,
                lineHeight = 16.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(
                    start = TaskCardMetrics.HeaderLeading,
                    end = TaskCardMetrics.Margin,
                    bottom = 10.dp,
                ),
            )
        }
        if (destinationId == RegistryDestinationIds.TODAY) {
            BetaTodayCard(
                graph = graph,
                isDark = isDark,
                hasActiveTexture = appearance.hasActiveTexture,
                modifier = Modifier.padding(bottom = 10.dp),
            )
            // The first day after the first run: one line on where new tasks wait (#1260), as on web.
            if (remember { graph.firstRun.todayCueDue() }) {
                Text(
                    text = remember(languageTag) { todayCueText(languageTag) },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = TaskCardMetrics.HeaderLeading, end = TaskCardMetrics.Margin, bottom = 10.dp),
                )
            }
        }
        val noticedDo = doing.current?.takeIf { doing.showsNotice }
        val needsYou = doing.endedSince?.let { since -> state.agentRequestTimes.count { !it.isBefore(since) } } ?: 0
        if (noticedDo != null) {
            DoNoticeCard(
                graph = graph,
                doing = noticedDo,
                languageTag = languageTag,
                isDark = isDark,
                hasActiveTexture = appearance.hasActiveTexture,
                modifier = Modifier.padding(bottom = 10.dp),
            )
        } else if (needsYou > 0) {
            // surface-part: doing.needsYou
            FadeSweepBannerCard(
                message = remember(languageTag, needsYou) { DoCopy(languageTag).needsYou(needsYou) },
                reviewLabel = RegistryCatalog.destinationTitle(RegistryDestinationIds.REVIEW, languageTag).orEmpty(),
                dismissLabel = noticeDismissTitle(languageTag),
                isDark = isDark,
                hasActiveTexture = appearance.hasActiveTexture,
                onReview = {
                    graph.doing.dismissNeedsYou()
                    onSelectHomeLocation(TaskHomeLocation.SmartList(RegistryDestinationIds.REVIEW))
                },
                onDismiss = graph.doing::dismissNeedsYou,
                modifier = Modifier.padding(bottom = 10.dp),
            )
        }
        if (destinationId == RegistryDestinationIds.TODAY &&
            state.showWeeklySweepBanner &&
            state.weeklySweepItems.isNotEmpty()
        ) {
            val notice = remember(languageTag, state.weeklySweepItems.size) {
                registryNoticeCopy(RegistryNoticeIds.WEEKLY_SWEEP, languageTag, state.weeklySweepItems.size)
            }
            val bannerMessage = listOf(notice.title, notice.detail).filter(String::isNotBlank).joinToString(". ")
            FadeSweepBannerCard(
                message = bannerMessage,
                reviewLabel = notice.primaryTitle,
                dismissLabel = fadeSweepText("dismissTitle", languageTag),
                isDark = isDark,
                hasActiveTexture = appearance.hasActiveTexture,
                onReview = { activeSweepItems = state.weeklySweepItems },
                onDismiss = homeViewModel::dismissWeeklySweepBanner,
                modifier = Modifier.padding(bottom = 10.dp),
            )
        } else if (destinationId == RegistryDestinationIds.LOGBOOK &&
            (state.deletedTasks.isNotEmpty() || logbookShowingDeleted)
        ) {
            val logbookLabel = remember(languageTag) {
                RegistryCatalog.destinationTitle(RegistryDestinationIds.LOGBOOK, languageTag).orEmpty()
            }
            val deletedLabel = remember(languageTag) {
                RegistryCatalog.destinationTitle(RegistryDestinationIds.RECENTLY_DELETED, languageTag).orEmpty()
            }
            val emptyTrashLabel = remember(languageTag) {
                RegistryCatalog.actionTitle(RegistryActionIds.TASK_EMPTY_TRASH, languageTag = languageTag).orEmpty()
            }
            val deletedTabLabel = if (state.deletedTasks.isNotEmpty()) {
                "$deletedLabel (${state.deletedTasks.size})"
            } else {
                deletedLabel
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = TaskCardMetrics.Margin, vertical = 4.dp)
                    .padding(bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                SingleChoiceSegmentedButtonRow(modifier = Modifier.weight(1f)) {
                    SegmentedButton(
                        selected = !logbookShowingDeleted,
                        onClick = { onLogbookShowingDeletedChange(false) },
                        shape = SegmentedButtonDefaults.itemShape(0, 2),
                    ) {
                        Text(logbookLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    SegmentedButton(
                        selected = logbookShowingDeleted,
                        onClick = { onLogbookShowingDeletedChange(true) },
                        shape = SegmentedButtonDefaults.itemShape(1, 2),
                    ) {
                        Text(deletedTabLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (logbookShowingDeleted && state.deletedTasks.isNotEmpty() && emptyTrashLabel.isNotBlank()) {
                    TextButton(onClick = onRequestEmptyTrash) {
                        Text(emptyTrashLabel, color = MaterialTheme.colorScheme.error, maxLines = 1)
                    }
                }
            }
        }
        // The Weekly Reflection leads the Logbook (docs/USER_STATS_SPEC.md §6), never the Deleted tab.
        // A tap opens it into the Logbook Rhythm (§6.2).
        if (destinationId == RegistryDestinationIds.LOGBOOK && !logbookShowingDeleted) {
            weeklyReflection?.let {
                LogbookRhythmCard(
                    graph = graph,
                    reflection = it,
                    languageTag = languageTag,
                    isDark = isDark,
                    modifier = Modifier.padding(
                        start = TaskCardMetrics.HeaderLeading,
                        end = TaskCardMetrics.Margin,
                        bottom = 12.dp,
                    ),
                )
            }
        }
    }

    val fadedBanner: @Composable () -> Unit = {
        val notice = remember(languageTag) {
            registryNoticeCopy(RegistryNoticeIds.FADED_PILE, languageTag)
        }
        FadeSweepBannerCard(
            message = listOf(notice.title, notice.detail).filter(String::isNotBlank).joinToString(" · "),
            reviewLabel = notice.primaryTitle,
            dismissLabel = null,
            isDark = isDark,
            hasActiveTexture = appearance.hasActiveTexture,
            onReview = { activeSweepItems = state.fadedSweepItems },
        )
    }

    // Grouped canvas background so translucent glass task cards lift gently off the
    // canvas and let the procedural Header Wash texture shine through at the top.
    val canvasBackground = if (isDark) {
        MaterialTheme.colorScheme.background
    } else {
        MaterialTheme.colorScheme.surfaceContainerLow
    }

    CompositionLocalProvider(
        LocalMagicPlusDrag provides magicPlusDrag,
        LocalTaskReorderDrag provides reorderDrag,
        // An open inline editor dims the rest of the list; a tap there folds it (Apple inlineEditDimmed).
        LocalInlineEditDim provides InlineEditDim(isActive = expandedTaskId != null, onDismiss = onCollapseExpandedTask),
    ) {
        Box(modifier = Modifier.fillMaxSize().background(canvasBackground)) {
            HeaderWashBackdrop()
            Scaffold(
                containerColor = Color.Transparent,
                bottomBar = if (selecting) {
                    {
                        TaskSelectionBar(
                            selectedCount = state.selectedIds.size,
                            destinationId = destinationId,
                            allOnToday = allOnToday,
                            allSelected = remember(state.selectedIds, state.visibleTasks) {
                                state.visibleTasks.all { it.id in state.selectedIds }
                            },
                            canComplete = state.canComplete,
                            languageTag = languageTag,
                            onCommand = { command ->
                                when (command) {
                                    is TaskSelectionCommand.Apply -> homeViewModel.applyToSelection(command.actionId)
                                    is TaskSelectionCommand.SetToday -> {
                                        if (!command.enabled) {
                                            homeViewModel.applyToSelection(
                                                RegistryActionIds.TASK_TOGGLE_TODAY,
                                                todayEnabled = false,
                                            )
                                        } else {
                                            val ids = state.selectedIds
                                            val todayIso = graph.clock.today(graph.clock.now()).toString()
                                            pullScope.launch {
                                                if (homeViewModel.anyNeedsFixedRepeatPrompt(ids, todayIso)) {
                                                    pendingFixedReschedule = PendingFixedReschedule.SelectionToday
                                                } else {
                                                    homeViewModel.applyToSelection(
                                                        RegistryActionIds.TASK_TOGGLE_TODAY,
                                                        todayEnabled = true,
                                                    )
                                                }
                                            }
                                        }
                                    }
                                    TaskSelectionCommand.PickWhen -> { selectionPicker = SelectionPicker.When }
                                    TaskSelectionCommand.PickList -> { selectionPicker = SelectionPicker.List }
                                    TaskSelectionCommand.Copy -> homeViewModel.copySelection { text ->
                                        context.getSystemService(ClipboardManager::class.java)
                                            ?.setPrimaryClip(ClipData.newPlainText(null, text))
                                    }
                                    TaskSelectionCommand.ToggleSelectAll -> homeViewModel.toggleSelectAll()
                                    TaskSelectionCommand.Done -> homeViewModel.clearSelection()
                                }
                            },
                        )
                    }
                } else {
                    {}
                },
                topBar = {
                    // The phone top bar from the registry (surfaces.json `topBar`, screen `list`):
                    // Back leading; More (Sort By) and Star in one capsule, then Search, trailing.
                    // The title, icon and nav dropdown sit below over the Header Wash.
                    val ink = MaterialTheme.colorScheme.onSurface
                    SeptenaTopBar(
                        leading = {
                            TopBarSide(
                                groups = TopBar.leading(TopBar.Screen.LIST),
                                buttons = buildMap<String, @Composable () -> Unit> {
                                    if (showNavigationAction) {
                                        put(TopBar.Button.BACK) {
                                            TopBarButton(label = sidebarActionTitle, onClick = onOpenNavigation) {
                                                ChevronLeftGlyph(tint = ink)
                                            }
                                        }
                                    }
                                },
                            )
                        },
                        trailing = {
                            TopBarSide(
                                groups = TopBar.trailing(TopBar.Screen.LIST),
                                buttons = buildMap<String, @Composable () -> Unit> {
                                    state.listSort?.let { currentSort ->
                                        put(TopBar.Button.MORE) {
                                            ListSortMenuButton(
                                                copy = listSortCopy,
                                                current = currentSort,
                                                expanded = sortMenuOpen,
                                                onExpandedChange = { sortMenuOpen = it },
                                                onPick = homeViewModel::setListSort,
                                            )
                                        }
                                    }
                                    // Star shows while the list holds an open starred task, or while
                                    // its filter is on (so it can be turned off again).
                                    if (showStarFilterButton && (state.hasOpenStarred || state.starredOnly)) {
                                        put(TopBar.Button.STAR) {
                                            TopBarButton(label = starredFilterTitle, onClick = onToggleStarFilter) {
                                                StarGlyph(
                                                    filled = state.starredOnly,
                                                    tint = if (state.starredOnly) MaterialTheme.colorScheme.secondary else ink,
                                                    size = 21.dp,
                                                )
                                            }
                                        }
                                    }
                                    put(TopBar.Button.SEARCH) {
                                        TopBarButton(label = quickFindTitle, onClick = onQuickFind) {
                                            SearchGlyph(tint = ink)
                                        }
                                    }
                                },
                            )
                        },
                    )
                },
            ) { contentPadding ->
                PullToRefreshBox(
                    isRefreshing = isPullRefreshing,
                    onRefresh = {
                        if (!isPullRefreshing) {
                            isPullRefreshing = true
                            pullScope.launch {
                                try {
                                    graph.sync.syncAndWait()
                                } finally {
                                    isPullRefreshing = false
                                }
                            }
                        }
                    },
                    modifier = Modifier.fillMaxSize().padding(contentPadding),
                ) {
                    val currentExpandedTaskId by rememberUpdatedState(expandedTaskId)
                    // The Today list shows no sun in the box; every other list that expands a row does (ADR 0068).
                    val onTodayList = (state.location as? TaskHomeLocation.SmartList)?.destinationId == RegistryDestinationIds.TODAY
                    val expandedTaskContent: @Composable (TaskListItem, TaskCardPosition, Modifier) -> Unit = { task, position, rowModifier ->
                        TaskInlineFoldout(
                            graph = graph,
                            taskId = task.id,
                            fallbackTitle = task.title,
                            fallbackCompleted = task.isCompleted,
                            position = position,
                            isDark = isDark,
                            hasActiveTexture = appearance.hasActiveTexture,
                            onOpenFullPage = { id ->
                                onCollapseExpandedTask()
                                onOpenFullPage(id)
                            },
                            onCollapse = onCollapseExpandedTask,
                            onOpenSettingsPage = onOpenSettingsPage,
                            modifier = rowModifier,
                            isDraft = task.id in inlineDraftIds,
                            isStillOpen = { currentExpandedTaskId == task.id },
                            onUserWrite = { homeViewModel.noteInboxGesture(listOf(task.id)) },
                            revealAttribute = inlineReveal?.takeIf { it.first == task.id }?.second,
                            onRevealConsumed = onInlineRevealConsumed,
                            canAssign = task.canAssign,
                            pagePlaceKey = when (val page = state.location) {
                                is TaskHomeLocation.Area -> taskPlaceKey(page.id, null)
                                is TaskHomeLocation.Project -> taskPlaceKey(null, page.id)
                                is TaskHomeLocation.SmartList -> null
                            },
                            onTaskAction = { actionId -> onTaskAction(task.id, actionId) },
                            boxMarks = task.taskBoxMarks(
                                showTodayIndicator = !onTodayList,
                                showFadedIndicator = true,
                                todayTint = MaterialTheme.colorScheme.secondary,
                                isDark = isDark,
                            ),
                        )
                    }
                    when (val location = state.location) {
                        is TaskHomeLocation.Area -> AreasProjectsScreen(
                            graph = graph,
                            destination = AreasProjectsDestination.Area(location.id),
                            modifier = Modifier.fillMaxSize(),
                            starredOnly = state.starredOnly,
                            completeTitle = completeTitle,
                            todayTitle = todayTitle,
                            fadedTitle = fadedTitle,
                            headerContent = sectionHeader,
                            rowMenuGroups = rowMenuGroups,
                            rowMenuAccessibilityLabel = rowMenuAccessibilityLabel,
                            onComplete = onComplete,
                            onTaskAction = onTaskAction,
                            selection = selection,
                            onOpenProject = { projectId ->
                                val project = state.projects.firstOrNull {
                                    (it.location as? TaskHomeLocation.Project)?.id == projectId
                                }?.location ?: TaskHomeLocation.Project(projectId, "")
                                onSelectHomeLocation(project)
                            },
                            onOpenTask = onToggleExpandTask,
                            onMagicPlusDrop = onStartInlineDraft,
                            newProjectTrigger = newProjectTrigger,
                            expandedTaskId = expandedTaskId,
                            expandedTaskContent = expandedTaskContent,
                        )
                        is TaskHomeLocation.Project -> AreasProjectsScreen(
                            graph = graph,
                            destination = AreasProjectsDestination.Project(location.id),
                            modifier = Modifier.fillMaxSize(),
                            starredOnly = state.starredOnly,
                            completeTitle = completeTitle,
                            todayTitle = todayTitle,
                            fadedTitle = fadedTitle,
                            headerContent = sectionHeader,
                            onComplete = onComplete,
                            onOpenTask = onToggleExpandTask,
                            rowMenuGroups = rowMenuGroups,
                            rowMenuAccessibilityLabel = rowMenuAccessibilityLabel,
                            onTaskAction = onTaskAction,
                            selection = selection,
                            newSectionTrigger = newSectionTrigger,
                            onLeftProject = {
                                onSelectHomeLocation(TaskHomeLocation.SmartList(RegistryDestinationIds.TODAY))
                            },
                            onMagicPlusDrop = onStartInlineDraft,
                            expandedTaskId = expandedTaskId,
                            expandedTaskContent = expandedTaskContent,
                        )
                        is TaskHomeLocation.SmartList -> {
                            val isTodayList = location.destinationId == RegistryDestinationIds.TODAY
                            val isUpcomingList = location.destinationId == RegistryDestinationIds.UPCOMING
                            val isReviewList = location.destinationId == RegistryDestinationIds.REVIEW
                            val showingDeletedTab = location.destinationId == RegistryDestinationIds.LOGBOOK &&
                                logbookShowingDeleted
                            val displayedTasks = if (showingDeletedTab) state.deletedTasks else state.tasks
                            val reviewAcceptTitle = remember(languageTag) {
                                RegistryCatalog.actionTitle(RegistryActionIds.TASK_ACCEPT_REVIEW, languageTag = languageTag).orEmpty()
                            }
                            val reviewSendBackTitle = remember(languageTag) {
                                RegistryCatalog.actionTitle(RegistryActionIds.TASK_SEND_BACK_REVIEW, languageTag = languageTag).orEmpty()
                            }
                            val canReorderList = location.destinationId in setOf(
                                RegistryDestinationIds.TODAY,
                                RegistryDestinationIds.INBOX,
                                RegistryDestinationIds.UPCOMING,
                                RegistryDestinationIds.ANYTIME,
                                RegistryDestinationIds.STARRED,
                            )
                            val allowMainInlineExpand = !isReviewList && !showingDeletedTab &&
                                location.destinationId != RegistryDestinationIds.RECENTLY_DELETED
                            val inboxPositions = state.inboxTasks.map { it.position }
                            val taskPositions = displayedTasks.map { it.position }
                            TaskHomeContent(
                                decisionLanguage = languageTag,
                                decisionHistory = if (isReviewList) graph.taskBackend::decisions else null,
                                onReopenAutoVerified = if (isReviewList) {
                                    { taskId ->
                                        graph.taskBackend.reopenTask(taskId)
                                        graph.sync.syncAndWait()
                                    }
                                } else null,
                                completeTitle = completeTitle,
                                emptyTitle = emptyTitle,
                                emptyDescription = emptyDescription,
                                inboxBandTitle = inboxTitle,
                                todayTitle = todayTitle,
                                todayTint = MaterialTheme.colorScheme.secondary,
                                fadedTitle = fadedTitle,
                                showFadedIndicator = !isReviewList && !showingDeletedTab,
                                isDarkTheme = isDark,
                                hasActiveTexture = appearance.hasActiveTexture,
                                headerContent = if (isReviewList) {
                                    {
                                        sectionHeader?.invoke()
                                        ReviewNotificationAccess(graph, languageTag)
                                    }
                                } else sectionHeader,
                                hasLoaded = listReady,
                                isToday = isTodayList,
                                isUpcoming = isUpcomingList,
                                upcomingDayLabelForIso = if (isUpcomingList) {
                                    { iso ->
                                        val todayDay = graph.clock.today(graph.clock.now())
                                        runCatching { java.time.LocalDate.parse(iso) }.getOrNull()
                                            ?.let { formatUpcomingDayHeader(it, todayDay, languageTag) }
                                            ?: iso
                                    }
                                } else null,
                                inboxTasks = if (listReady) state.inboxTasks else emptyList(),
                                tasks = if (listReady) displayedTasks else emptyList(),
                                agendaTasks = if (listReady && !showingDeletedTab) state.agendaTasks else emptyList(),
                                calendarEvents = calendarEvents,
                                calendarNowMillis = calendarNowMillis,
                                onCalendarEventClick = { AndroidCalendarReader.openEvent(context, it) },
                                todayIso = graph.clock.today(graph.clock.now()).toString(),
                                onDropOnAgenda = if (isTodayList || isUpcomingList) {
                                    { ids, aboveKey, belowKey, dayIso ->
                                        homeViewModel.setTimeFromAgendaDrop(
                                            ids = ids,
                                            aboveKey = aboveKey,
                                            belowKey = belowKey,
                                            dayIso = dayIso,
                                            calendarEvents = calendarEvents,
                                        )
                                    }
                                } else null,
                                canQuickAdd = state.canQuickAdd,
                                canComplete = state.canComplete,
                                errorMessage = state.errorMessage,
                                rowMenuGroups = rowMenuGroups,
                                rowMenuAccessibilityLabel = rowMenuAccessibilityLabel,
                                modifier = Modifier.fillMaxSize(),
                                listKey = location.destinationId to showingDeletedTab,
                            selection = selection,
                            onComplete = onComplete,
                            onOpenTask = if (allowMainInlineExpand) onToggleExpandTask else onOpenFullPage,
                            onOpenCollapsibleTask = onToggleExpandTask,
                            expandedTaskId = expandedTaskId,
                            expandedTaskContent = expandedTaskContent,
                            onTaskAction = onTaskAction,
                            onOpenGroupTarget = openGroupTarget,
                            onDropInboxHeader = if (isTodayList && state.canQuickAdd) {
                                {
                                    onStartInlineDraft(
                                        QuickAddDraft(
                                            today = false,
                                            position = positionAbove(inboxPositions.firstOrNull()),
                                        ),
                                    )
                                }
                            } else null,
                            onDropInboxRow = if (isTodayList && state.canQuickAdd) {
                                { index, before ->
                                    onStartInlineDraft(
                                        QuickAddDraft(
                                            today = false,
                                            position = insertionPosition(inboxPositions, index, before),
                                        ),
                                    )
                                }
                            } else null,
                            onDropTaskRow = if (state.canQuickAdd || isUpcomingList) {
                                { index, before ->
                                    val dayIso = if (isUpcomingList) {
                                        displayedTasks.getOrNull(index)?.group?.key?.removePrefix("day:")
                                    } else null
                                    onStartInlineDraft(
                                        defaultQuickAddDraft(location).copy(
                                            whenDay = dayIso,
                                            position = if (isUpcomingList) null else insertionPosition(taskPositions, index, before),
                                            useTodayPosition = isTodayList,
                                        ),
                                    )
                                }
                            } else null,
                            onDropGroupHeader = if (state.canQuickAdd || isUpcomingList) {
                                { targetLocationKey ->
                                    if (targetLocationKey.startsWith("day:")) {
                                        onStartInlineDraft(
                                            QuickAddDraft(whenDay = targetLocationKey.removePrefix("day:")),
                                        )
                                    } else {
                                        val firstInGroupPos = displayedTasks
                                            .firstOrNull { it.group?.targetLocationKey == targetLocationKey }
                                            ?.position
                                        val areaId = targetLocationKey.removePrefix("area:")
                                            .takeIf { targetLocationKey.startsWith("area:") }
                                        val projectId = targetLocationKey.removePrefix("project:")
                                            .takeIf { targetLocationKey.startsWith("project:") }
                                        onStartInlineDraft(
                                            defaultQuickAddDraft(location).copy(
                                                areaId = areaId,
                                                projectId = projectId,
                                                position = positionAbove(firstInGroupPos),
                                                useTodayPosition = isTodayList,
                                            ),
                                        )
                                    }
                                }
                            } else null,
                            canReorder = canReorderList,
                            reorderBetweenRows = !state.isSorted,
                            onReorderInboxHeader = if (isTodayList) {
                                { ids ->
                                    val topPos = inboxPositions.firstOrNull() ?: 0.0
                                    val newPositions = positionsAbove(topPos, ids.size)
                                    homeViewModel.reorderTasks(
                                        ids = ids,
                                        positions = newPositions,
                                        useTodayPosition = false,
                                        moveToInbox = true,
                                    )
                                }
                            } else null,
                            onReorderInboxRow = if (isTodayList) {
                                { ids, index, before ->
                                    val newPositions = reorderPositions(inboxPositions, index, before, ids.size)
                                    homeViewModel.reorderTasks(
                                        ids = ids,
                                        positions = newPositions,
                                        useTodayPosition = false,
                                        moveToInbox = true,
                                    )
                                }
                            } else null,
                            onReorderTaskRow = if (canReorderList) {
                                { ids, index, before ->
                                    val targetGroup = displayedTasks.getOrNull(index)?.group?.targetLocationKey
                                    if (isUpcomingList && targetGroup != null && targetGroup.startsWith("day:")) {
                                        homeViewModel.rescheduleToDay(ids, targetGroup.removePrefix("day:"))
                                    } else {
                                        // A banded list (ADR 0069): the drop stays in the dragged task's band,
                                        // and the order comes from the unbanded rows, never from the bands.
                                        val unbanded = state.unbandedTasks.takeUnless { showingDeletedTab }
                                        if (unbanded == null) {
                                            val newPositions = reorderPositions(taskPositions, index, before, ids.size)
                                            homeViewModel.reorderTasks(
                                                ids = ids,
                                                positions = newPositions,
                                                useTodayPosition = isTodayList,
                                                targetGroupKey = targetGroup,
                                            )
                                        } else {
                                            bandedDrop(
                                                shown = displayedTasks,
                                                unbanded = unbanded,
                                                id = TaskListItem::id,
                                                band = TaskListItem::bandIndex,
                                                group = { it.group?.key },
                                                draggedIds = ids,
                                                targetIndex = index,
                                                before = before,
                                            )?.let { drop ->
                                                homeViewModel.reorderTasks(
                                                    ids = ids,
                                                    positions = reorderPositions(unbanded.map { it.position }, drop.index, drop.before, ids.size),
                                                    useTodayPosition = isTodayList,
                                                    targetGroupKey = unbanded[drop.index].group?.targetLocationKey,
                                                )
                                            }
                                        }
                                    }
                                }
                            } else null,
                            onReorderGroupHeader = if (canReorderList) {
                                { ids, targetLocationKey ->
                                    if (isUpcomingList && targetLocationKey.startsWith("day:")) {
                                        val dayIso = targetLocationKey.removePrefix("day:")
                                        pullScope.launch {
                                            if (homeViewModel.anyNeedsFixedRepeatPrompt(ids, dayIso)) {
                                                pendingFixedReschedule = PendingFixedReschedule.UpcomingDrag(ids, dayIso)
                                            } else {
                                                homeViewModel.rescheduleToDay(ids, dayIso)
                                            }
                                        }
                                    } else {
                                        // The top of the group in its manual order (the bands are not positions).
                                        val firstInGroupPos = (state.unbandedTasks ?: displayedTasks)
                                            .firstOrNull { it.group?.targetLocationKey == targetLocationKey }
                                            ?.position ?: 0.0
                                        val newPositions = positionsAbove(firstInGroupPos, ids.size)
                                        homeViewModel.reorderTasks(
                                            ids = ids,
                                            positions = newPositions,
                                            useTodayPosition = isTodayList,
                                            targetGroupKey = targetLocationKey,
                                        )
                                    }
                                }
                            } else null,
                            reviewAcceptTitle = reviewAcceptTitle,
                            reviewSendBackTitle = reviewSendBackTitle,
                            onAcceptReview = if (isReviewList) homeViewModel::acceptReview else null,
                            inboxHeaderMotion = inboxHeaderMotion,
                            settleIn = todaySettleIn,
                            onSendBackReview = if (isReviewList) onSendBackReview else null,
                            onLoadReviewImage = if (isReviewList) { id, maxPixel ->
                                AndroidReviewImageLoader.loadPreview(graph, id, maxPixel)
                            } else null,
                            onOpenReviewImage = if (isReviewList) { id ->
                                pullScope.launch { AndroidReviewImageLoader.openFullImage(context, graph, id) }
                            } else null,
                            levelOffers = if (isReviewList && listReady) state.levelOffers else emptyList(),
                            onAnswerLevelOffer = if (isReviewList) homeViewModel::answerLevelOffer else null,
                            collapsibleGroups = listOfNotNull(
                                // Tracked (ADR 0066): its own row menu, and a row opens the task page.
                                state.trackedGroup?.let { header ->
                                    CollapsibleTaskGroup(
                                        header = header,
                                        tasks = state.trackedTasks,
                                        isExpanded = state.trackedGroupExpanded,
                                        onToggle = homeViewModel::toggleTrackedGroup,
                                        rowMenuGroups = trackedRowMenuGroups,
                                        onOpenTask = onOpenFullPage,
                                    )
                                },
                                state.fadedGroup?.let { header ->
                                    CollapsibleTaskGroup(
                                        header = header,
                                        tasks = state.fadedTasks,
                                        isExpanded = state.fadedGroupExpanded,
                                        onToggle = homeViewModel::toggleFadedGroup,
                                        banner = fadedBanner,
                                    )
                                },
                            ),
                        )
                        }
                    }
                }
                // The day-cleared burst over the list: draws only, takes no touches.
                val dayCleared by homeViewModel.dayCleared.collectAsStateWithLifecycle()
                DayClearedBurst(
                    trigger = dayCleared,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.fillMaxSize().padding(contentPadding),
                )
            }

            // Round Magic Plus orb (matches iPhone `MagicPlusOrb`): visible on
            // creatable smart lists, areas and projects; hides during multi-select,
            // while an inline foldout is open, while a snackbar is up, or when the software keyboard is showing.
            // Shown on every list, as on iPhone: a list that cannot hold a new task sends it to Today.
            if (!selecting && expandedTaskId == null && !snackbarVisible && !imeVisible && !reorderDrag.isDragging) {
                MagicPlusOrb(
                    drag = magicPlusDrag,
                    languageTag = languageTag,
                    // The orb makes a new task in place (app.newTask), not Quick Add.
                    onNewTask = newTaskHere,
                    menu = when (state.location) {
                        is TaskHomeLocation.Project -> placeMenu(RegistryActionIds.SECTION_NEW) { newSectionTrigger += 1 }
                        is TaskHomeLocation.Area -> placeMenu(RegistryActionIds.AREA_NEW_PROJECT) { newProjectTrigger += 1 }
                        else -> homeCreateMenu(
                            languageTag = languageTag,
                            onNewProject = { newProjectDialogOpen = true },
                            onNewArea = { newAreaDialogOpen = true },
                            onJoinShared = onJoinShared,
                        )
                    },
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .navigationBarsPadding()
                        .padding(end = 16.dp, bottom = 16.dp),
                )
            }

            TaskDragStackOverlay(
                drag = reorderDrag,
                isDark = isDark,
                modifier = Modifier.fillMaxSize(),
            )
        }
    }
}

/**
 * The draft a Magic Plus tap or app.newTask makes (Apple `startCreate`): the
 * list's own fields, at its foot. On Today with Inbox rows it is an Inbox task
 * at the foot of the Inbox band.
 */
private fun inlineNewTaskDraft(state: TaskHomeUiState): QuickAddDraft {
    val destinationId = (state.location as? TaskHomeLocation.SmartList)?.destinationId
    return if (destinationId == RegistryDestinationIds.TODAY && state.inboxTasks.isNotEmpty()) {
        QuickAddDraft()
    } else {
        defaultQuickAddDraft(state.location)
    }
}

private fun defaultQuickAddDraft(location: TaskHomeLocation): QuickAddDraft = when (location) {
    is TaskHomeLocation.Area -> QuickAddDraft(areaId = location.id)
    is TaskHomeLocation.Project -> QuickAddDraft(projectId = location.id)
    is TaskHomeLocation.SmartList -> when (location.destinationId) {
        RegistryDestinationIds.TODAY -> QuickAddDraft(today = true)
        RegistryDestinationIds.STARRED -> QuickAddDraft(starred = true)
        else -> QuickAddDraft()
    }
}

/**
 * Sort By (docs/LIST_SORT_SPEC.md §6): the list's toolbar menu with the `listSort` choices
 * and a check on the current one. Picking one is a view change, not an undoable edit.
 */
@Composable
private fun ListSortMenuButton(
    copy: ListSortCopy,
    current: String,
    expanded: Boolean,
    onExpandedChange: (Boolean) -> Unit,
    onPick: (String) -> Unit,
) {
    Box {
        // Sort By lives inside More (registry `topBar`): the button is the `action.more` glyph.
        TopBarButton(label = copy.menuTitle, onClick = { onExpandedChange(true) }) {
            MoreGlyph(tint = MaterialTheme.colorScheme.onSurface)
        }
        val isDark = LocalSeptenaDarkTheme.current
        DropdownMenu(
            expanded = expanded,
            onDismissRequest = { onExpandedChange(false) },
            shape = RoundedCornerShape(14.dp),
            containerColor = if (isDark) MaterialTheme.colorScheme.surfaceContainerHigh else Color(0xF7FFFFFF),
            tonalElevation = 0.dp,
            shadowElevation = 10.dp,
            modifier = Modifier.width(210.dp),
        ) {
            Text(
                text = copy.menuTitle,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
            )
            copy.menuOptions(RegistryPlatformIds.ANDROID).forEach { option ->
                val isCurrent = option.value == current
                DropdownMenuItem(
                    text = {
                        Text(
                            text = option.title,
                            fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal,
                        )
                    },
                    trailingIcon = if (isCurrent) {
                        { CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp) }
                    } else null,
                    onClick = {
                        onExpandedChange(false)
                        if (!isCurrent) onPick(option.value)
                    },
                )
            }
        }
    }
}

/** The `action.more` glyph of registry/icons.json (Material `more_horiz`): three dots in a row. */
@Composable
internal fun MoreGlyph(tint: Color) {
    Canvas(modifier = Modifier.size(21.dp)) {
        val radius = 1.8.dp.toPx()
        val y = size.height / 2f
        listOf(0.22f, 0.5f, 0.78f).forEach { x -> drawCircle(tint, radius = radius, center = Offset(size.width * x, y)) }
    }
}

@Composable
internal fun SearchGlyph(tint: Color) {
    Canvas(modifier = Modifier.size(21.dp)) {
        val stroke = 1.9.dp.toPx()
        val radius = size.minDimension * 0.30f
        val center = Offset(size.width * 0.43f, size.height * 0.43f)
        drawCircle(tint, radius = radius, center = center, style = Stroke(width = stroke))
        val offset = radius * 0.72f
        drawLine(
            tint,
            Offset(center.x + offset, center.y + offset),
            Offset(size.width * 0.86f, size.height * 0.86f),
            strokeWidth = stroke,
            cap = StrokeCap.Round,
        )
    }
}

/** Add and Do for a Quick Add sheet, or null when the linked core has no Do rules. */
private fun addAndDo(
    graph: AndroidAppGraph,
    homeViewModel: TaskHomeViewModel,
    onSaved: () -> Unit,
): ((QuickAddDraft) -> Unit)? {
    if (!graph.doing.isAvailable) return null
    return { draft ->
        homeViewModel.quickAdd(draft) { taskId ->
            onSaved()
            graph.doing.begin(taskId)
        }
    }
}

/**
 * The row menu for a selection of two or more tasks (#1120, iOS `SelectionActionTarget`): the
 * registry drops the single-only actions, and Complete shows, as it does for a selection on iOS
 * (one task completes from its checkbox). Null when no action is left.
 */
private fun selectionRowMenuGroups(
    destinationId: String?,
    languageTag: String,
    canComplete: Boolean,
): List<List<TaskRowMenuAction>>? =
    taskRowMenuGroups(TASK_ROW_MENU, destinationId, languageTag, offersDo = false, selectedCount = 2)
        .map { group -> group.filter { canComplete || it.id != RegistryActionIds.TASK_TOGGLE_COMPLETE } }
        .filter { it.isNotEmpty() }
        .takeIf { it.isNotEmpty() }

private fun taskRowMenuGroups(
    menuId: String,
    destinationId: String?,
    languageTag: String,
    offersDo: Boolean,
    /** Above one: the menu for a selection; single-only actions, the filing slot and Assign To drop out. */
    selectedCount: Int = 1,
): List<List<TaskRowMenuAction>> {
    val forSelection = selectedCount > 1
    val supportedActions = if (menuId == "task.recentlyDeleted") {
        setOf(RegistryActionIds.TASK_RESTORE, RegistryActionIds.TASK_DELETE_PERMANENTLY)
    } else if (menuId == TRACKED_ROW_MENU) {
        setOf(RegistryActionIds.TASK_BRING_BACK, RegistryActionIds.TASK_TOGGLE_COMPLETE, RegistryActionIds.TASK_DELETE)
    } else {
        setOfNotNull(
            RegistryActionIds.TASK_DO.takeIf { offersDo },
            RegistryActionIds.TASK_ACCEPT_REVIEW,
            RegistryActionIds.TASK_KEEP_FADED,
            RegistryActionIds.TASK_LET_GO_FADED,
            RegistryActionIds.TASK_WAITING_ON,
            RegistryActionIds.TASK_GOT_IT_BACK,
            FILING_SUGGESTION_MENU_ID,
            RegistryActionIds.TASK_OPEN,
            RegistryActionIds.TASK_WHEN,
            RegistryActionIds.TASK_MOVE,
            RegistryActionIds.TASK_TAGS,
            RegistryActionIds.TASK_DEADLINE,
            // Reminder and Repeat open the quick editor at their control: one task only.
            RegistryActionIds.TASK_REMINDER.takeUnless { forSelection },
            RegistryActionIds.TASK_REPEAT.takeUnless { forSelection },
            RegistryActionIds.TASK_TOGGLE_STAR,
            RegistryActionIds.TASK_ADD_REFERENCE,
            RegistryActionIds.TASK_DUPLICATE,
            RegistryActionIds.TASK_SHARE,
            RegistryActionIds.TASK_SELECT,
            RegistryActionIds.TASK_TOGGLE_COMPLETE.takeIf { forSelection },
            RegistryActionIds.TASK_DELETE,
        )
    }
    val context = RegistryActionContext(
        platform = RegistryPlatformIds.ANDROID,
        destinationId = destinationId,
        selectedCount = selectedCount,
    )
    val available = RegistryActionResolver.availableActionIds(context).toSet() +
        listOfNotNull(FILING_SUGGESTION_MENU_ID.takeUnless { forSelection })

    fun menuAction(id: String): TaskRowMenuAction? {
        if (id !in supportedActions || id !in available) return null
        // The filing slot's title is the row's suggestion ("Move to <list>"); the menu names it.
        // A selection names Duplicate and Delete in the plural, as iOS does.
        val pluralTitle = if (forSelection && id in SELECTION_PLURAL_TITLES) {
            RegistryCatalog.actionTitle(id, field = "pluralTitle", languageTag = languageTag)
        } else null
        val title = pluralTitle ?: RegistryCatalog.actionTitle(id, languageTag = languageTag).orEmpty()
        return TaskRowMenuAction(
            id = id,
            title = title,
            isDestructive = RegistryCatalog.actionRole(id) == "destructive",
            selectedTitle = if (id == RegistryActionIds.TASK_TOGGLE_STAR) {
                RegistryCatalog.actionTitle(id, field = "removeTitle", languageTag = languageTag)
            } else null,
            unselectedTitle = if (id == RegistryActionIds.TASK_TOGGLE_STAR) {
                RegistryCatalog.actionAddTitle(id, languageTag)
            } else null,
            needsReview = id == RegistryActionIds.TASK_ACCEPT_REVIEW,
            needsFaded = id == RegistryActionIds.TASK_KEEP_FADED || id == RegistryActionIds.TASK_LET_GO_FADED,
            needsWaiting = id == RegistryActionIds.TASK_GOT_IT_BACK,
            hiddenWhileAgentWaits = id == RegistryActionIds.TASK_DO,
            icon = actionMenuIcon(id),
            needsFilingSuggestion = id == FILING_SUGGESTION_MENU_ID,
        )
    }

    /** The nodes of one menu level as groups; a divider starts a new group, an empty group drops. */
    fun groups(nodes: List<RegistryMenuNode>): List<List<TaskRowMenuAction>> {
        val result = mutableListOf<List<TaskRowMenuAction>>()
        var current = mutableListOf<TaskRowMenuAction>()
        nodes.forEach { node ->
            when (node) {
                RegistryMenuNode.Divider -> if (current.isNotEmpty()) {
                    result += current.toList()
                    current = mutableListOf()
                }
                is RegistryMenuNode.Action -> menuAction(node.id)?.let(current::add)
                is RegistryMenuNode.Slot -> if ("slot:${node.slot}" == FILING_SUGGESTION_MENU_ID) {
                    menuAction(FILING_SUGGESTION_MENU_ID)?.let(current::add)
                }
                is RegistryMenuNode.Submenu -> when (node.id) {
                    // Move ▸ draws its destinations from LocalTaskMoveMenu; its Move… action
                    // closes it. A selection's Move opens the list picker: the submenu files one task.
                    MOVE_SUBMENU -> node.items.filterIsInstance<RegistryMenuNode.Action>()
                        .firstNotNullOfOrNull { menuAction(it.id) }
                        ?.let { move -> current += move.copy(moveSubmenuTitle = node.title.takeUnless { forSelection }) }
                    // Assign To lists the members in a dialog; a row shows it only in a shared project.
                    ASSIGN_SUBMENU -> if (!forSelection) {
                        current += TaskRowMenuAction(
                            id = ASSIGN_SUBMENU,
                            title = node.title,
                            icon = TaskMenuActionIcon.Assign,
                            needsAssignees = true,
                        )
                    }
                    // Set ▸ and More ▸ (docs/TASK_DISCLOSURE_SPEC.md §4): hidden when nothing in them resolves.
                    else -> groups(node.items).takeIf { it.isNotEmpty() }?.let { items ->
                        current += TaskRowMenuAction(id = node.id, title = node.title, submenu = items)
                    }
                }
            }
        }
        if (current.isNotEmpty()) result += current.toList()
        return result
    }

    return groups(RegistryCatalog.menuTree(menuId, languageTag))
}

private const val TASK_ROW_MENU = "task.row"

/** The actions a selection's row menu names with their `pluralTitle`. */
private val SELECTION_PLURAL_TITLES = setOf(RegistryActionIds.TASK_DUPLICATE, RegistryActionIds.TASK_DELETE)

/** The row menu of Review ▸ Tracked (registry/actions.json `task.tracked`, ADR 0066). */
private const val TRACKED_ROW_MENU = "task.tracked"

/** The `task.row` submenu that opens the member list. */
internal const val ASSIGN_SUBMENU = "assign"

/** The `task.row` submenu that lists move destinations (docs/TASK_ROW_MENU_SPEC.md). */
private const val MOVE_SUBMENU = "move"

/**
 * The task-row swipe slots (actions.json `swipeActions`, ADR 0083) as row actions: title,
 * destructive role and glyph from the registry. Select also carries its remove title
 * (Deselect) for a row that is already selected.
 */
internal fun registryTaskRowSwipe(languageTag: String): TaskRowSwipe {
    fun swipeAction(id: String) = TaskRowMenuAction(
        id = id,
        title = RegistryCatalog.actionTitle(id, languageTag = languageTag).orEmpty(),
        isDestructive = RegistryCatalog.actionRole(id) == "destructive",
        selectedTitle = RegistryCatalog.actionTitle(id, field = "removeTitle", languageTag = languageTag),
        icon = actionMenuIcon(id),
    )
    return TaskRowSwipe(
        leading = RegistryCatalog.swipeActionIds("leading").map(::swipeAction),
        trailing = RegistryCatalog.swipeActionIds("trailing").map(::swipeAction),
    )
}

private fun actionMenuIcon(actionId: String): TaskMenuActionIcon = when (actionId) {
    RegistryActionIds.TASK_DO -> TaskMenuActionIcon.Do
    RegistryActionIds.TASK_WHEN -> TaskMenuActionIcon.When
    RegistryActionIds.TASK_MOVE -> TaskMenuActionIcon.Move
    RegistryActionIds.TASK_TAGS -> TaskMenuActionIcon.Tags
    RegistryActionIds.TASK_REMINDER -> TaskMenuActionIcon.Reminder
    RegistryActionIds.TASK_REPEAT -> TaskMenuActionIcon.Repeat
    RegistryActionIds.TASK_DEADLINE -> TaskMenuActionIcon.Deadline
    RegistryActionIds.TASK_TOGGLE_STAR -> TaskMenuActionIcon.Star
    RegistryActionIds.TASK_OPEN -> TaskMenuActionIcon.Open
    RegistryActionIds.TASK_ADD_REFERENCE -> TaskMenuActionIcon.AddReference
    RegistryActionIds.TASK_DUPLICATE -> TaskMenuActionIcon.Duplicate
    RegistryActionIds.TASK_SHARE -> TaskMenuActionIcon.Share
    RegistryActionIds.TASK_SELECT -> TaskMenuActionIcon.Select
    RegistryActionIds.TASK_DELETE,
    RegistryActionIds.TASK_DELETE_PERMANENTLY -> TaskMenuActionIcon.Delete
    RegistryActionIds.TASK_RESTORE -> TaskMenuActionIcon.Restore
    RegistryActionIds.TASK_ACCEPT_REVIEW,
    RegistryActionIds.TASK_KEEP_FADED -> TaskMenuActionIcon.Check
    RegistryActionIds.TASK_LET_GO_FADED -> TaskMenuActionIcon.Cancel
    RegistryActionIds.TASK_WAITING_ON -> TaskMenuActionIcon.Assign
    RegistryActionIds.TASK_GOT_IT_BACK,
    RegistryActionIds.TASK_BRING_BACK -> TaskMenuActionIcon.Restore
    RegistryActionIds.TASK_TOGGLE_COMPLETE -> TaskMenuActionIcon.Check
    else -> TaskMenuActionIcon.None
}

/** A registry shortcut key as a Compose [Key]; null for a key this screen does not bind. */
private fun registryShortcutKey(actionId: String): Key? =
    when (RegistryCatalog.actionShortcutKey(actionId)) {
        "[" -> Key.LeftBracket
        "]" -> Key.RightBracket
        else -> null
    }

private val KEYBOARD_LIST_INDEX: Map<Key, Int> = mapOf(
    Key.One to 0,
    Key.Two to 1,
    Key.Three to 2,
    Key.Four to 3,
    Key.Five to 4,
    Key.Six to 5,
    Key.Seven to 6,
    Key.Eight to 7,
    Key.Nine to 8,
)

private enum class SelectionPicker { When, List, Deadline, Tags }

private sealed interface PendingFixedReschedule {
    data class SelectionWhen(val day: String) : PendingFixedReschedule
    data object SelectionToday : PendingFixedReschedule
    data class UpcomingDrag(val ids: List<String>, val dayIso: String) : PendingFixedReschedule
}

private data class PurgeTasksRequest(val ids: List<String>, val promptId: String)

private data class PurgePromptCopy(
    val title: String,
    val message: String,
    val confirmTitle: String,
    val cancelTitle: String,
)

private fun purgePromptCopy(promptId: String, count: Int, languageTag: String): PurgePromptCopy {
    val prompt = RegistryCatalog.surface(promptId)?.fields.orEmpty()
    val rawTitle = prompt["title"]
    val title = when (rawTitle) {
        is JsonValue.ObjectValue -> {
            val otherKey = rawTitle.fields["other"].stringValue().orEmpty()
            val oneFallback = rawTitle.fields["one"].stringValue() ?: otherKey
            localizedPlural(otherKey, oneFallback, otherKey, count, languageTag)
        }
        else -> {
            val raw = rawTitle.stringValue().orEmpty()
            (RegistryCatalog.localizedString(raw, languageTag) ?: raw).replace("{count}", count.toString())
        }
    }
    val rawMessage = prompt["message"].stringValue().orEmpty()
    val message = RegistryCatalog.localizedString(rawMessage, languageTag) ?: rawMessage
    val rawConfirm = prompt["confirmTitle"].stringValue().orEmpty()
    val confirmTitle = RegistryCatalog.localizedString(rawConfirm, languageTag) ?: rawConfirm
    val promptsRoot = RegistryCatalog.document("surfaces").fields["prompts"] as? JsonValue.ObjectValue
    val rawCancel = promptsRoot?.fields?.get("cancelTitle").stringValue().orEmpty()
    val cancelTitle = RegistryCatalog.localizedString(rawCancel, languageTag) ?: rawCancel
    return PurgePromptCopy(title = title, message = message, confirmTitle = confirmTitle, cancelTitle = cancelTitle)
}

/**
 * The toast after a move (registry `toasts.templates.movedBulk`): "Moved to <list>" for one
 * task, "Moved N tasks to <list>" for several. Apple and the web use the same template.
 */
internal fun movedToastMessage(count: Int, destination: String, languageTag: String): String {
    val format = ((RegistryCatalog.document("surfaces").fields["toasts"] as? JsonValue.ObjectValue)
        ?.fields?.get("templates") as? JsonValue.ObjectValue)
        ?.fields?.get("movedBulk").let { it as? JsonValue.ObjectValue }
        ?.fields?.get("format") as? JsonValue.ObjectValue
    val one = format?.fields?.get("one").stringValue() ?: "Moved to {destination}"
    val other = format?.fields?.get("other").stringValue() ?: "Moved {count} tasks to {destination}"
    return localizedPlural(other, one, other, count, languageTag).replace("{destination}", destination)
}

internal fun localizedPlural(
    key: String,
    oneFallback: String,
    otherFallback: String,
    count: Int,
    languageTag: String,
): String {
    val translations = RegistryCatalog.document("localizations")
    val locale = translations.fields.keys.firstOrNull { it.equals(languageTag, ignoreCase = true) }
        ?: translations.fields.keys.firstOrNull {
            it.substringBefore('-').equals(languageTag.substringBefore('-'), ignoreCase = true)
        }
    val selected = locale?.let { translations.fields[it] as? JsonValue.ObjectValue }
    val entry = selected?.fields?.get(key)
    val template = when (entry) {
        is JsonValue.ObjectValue -> {
            val forms = (entry.fields["forms"] as? JsonValue.ObjectValue)?.fields ?: entry.fields
            if (count == 1) forms["one"].stringValue() ?: forms["other"].stringValue()
            else forms["other"].stringValue()
        }
        is JsonValue.StringValue -> entry.value
        else -> null
    } ?: if (count == 1) oneFallback else otherFallback
    return template.replace("{count}", count.toString())
}

private class TaskHomeViewModelFactory(
    private val graph: AndroidAppGraph,
) : ViewModelProvider.Factory {
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
        require(modelClass.isAssignableFrom(TaskHomeViewModel::class.java))
        @Suppress("UNCHECKED_CAST")
        return TaskHomeViewModel(graph) as T
    }
}

/**
 * Inbox zero on Today (docs/INBOX_ZERO_MOTION_SPEC.md): evaluates each new Inbox state
 * through the view model's tracker and runs the header motion, the inboxCleared haptic
 * and the TalkBack announcement. The motion plays only with the setting on and system
 * animations on; the announcement posts every time the trigger fires.
 */
@Composable
private fun rememberInboxZeroMotion(
    graph: AndroidAppGraph,
    homeViewModel: TaskHomeViewModel,
    state: TaskHomeUiState,
    destinationId: String?,
): InboxHeaderMotion {
    val systemAnimationsOn = rememberSystemAnimationsOn()
    val haptics = rememberSeptenaHaptics()
    val view = LocalView.current
    val announcement = stringResource(R.string.inbox_zero_announcement)
    val motionScope = rememberCoroutineScope()
    var motion by remember { mutableStateOf(InboxHeaderMotion.Rest) }
    val motionJob = remember { arrayOfNulls<Job>(1) }
    val isToday = destinationId == RegistryDestinationIds.TODAY
    val inboxIds = remember(state.inboxTasks) { state.inboxTasks.mapTo(HashSet()) { it.id } }
    LaunchedEffect(isToday, inboxIds, state.starredOnly, state.hasLoaded) {
        // The placeholder state before the first load is not the list: never observe it.
        if (!state.hasLoaded) return@LaunchedEffect
        val outcome = homeViewModel.observeInboxZero(
            isToday = isToday,
            inboxIds = inboxIds,
            filterActive = state.starredOnly,
            reduceMotion = !systemAnimationsOn,
        )
        if (outcome.cancelInFlightMotion) {
            // Spec §5: undo, a new capture or leaving Today: straight back to rest.
            motionJob[0]?.cancel()
            motion = InboxHeaderMotion.Rest
            return@LaunchedEffect
        }
        if (outcome.announce) {
            @Suppress("DEPRECATION")
            view.announceForAccessibility(announcement)
        }
        if (outcome.playHaptic) haptics.play(RegistryHaptics.INBOX_CLEARED)
        if (outcome.playVisualMotion) {
            motionJob[0]?.cancel()
            motionJob[0] = motionScope.launch {
                motion = InboxHeaderMotion.Checkmark
                delay(RegistryInboxZeroMotion.HOLD_MS)
                homeViewModel.finishInboxZeroMotion()
                motion = InboxHeaderMotion.Settling
                delay(INBOX_ZERO_SETTLE_MS)
                motion = InboxHeaderMotion.Rest
            }
        }
    }
    DisposableEffect(Unit) {
        onDispose { homeViewModel.cancelInboxZeroMotion() }
    }
    return motion
}

/** The empty tray shows this long before the header leaves (Apple: 350 ms). */
private const val INBOX_ZERO_SETTLE_MS = 350L

/**
 * How long the first Today rows wait for the first calendar read (a local provider query that
 * takes a few milliseconds). A slower read lets the rows show; the agenda then animates in.
 */
private const val CALENDAR_FIRST_READ_WAIT_MS = 400L

@Composable
private fun ReviewNotificationAccess(graph: AndroidAppGraph, languageTag: String) {
    val context = androidx.compose.ui.platform.LocalContext.current
    var enabled by remember { mutableStateOf(graph.reminders.notificationsEnabled()) }
    var requested by remember { mutableStateOf(false) }
    val request = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestPermission(),
    ) { enabled = it }
    androidx.lifecycle.compose.LifecycleResumeEffect(graph) {
        enabled = graph.reminders.notificationsEnabled()
        onPauseOrDispose { }
    }
    if (!enabled) {
        androidx.compose.material3.TextButton(onClick = {
            if (android.os.Build.VERSION.SDK_INT >= 33 && !requested) {
                requested = true
                request.launch(android.Manifest.permission.POST_NOTIFICATIONS)
            } else {
                context.startActivity(android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName))
            }
        }) { androidx.compose.material3.Text(RegistryCatalog.decisionHistoryText("notify", languageTag)) }
    }
}
