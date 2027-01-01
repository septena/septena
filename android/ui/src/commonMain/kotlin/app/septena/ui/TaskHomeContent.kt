package app.septena.ui

import app.septena.core.AgentAccessCopy
import app.septena.core.AgentAccessOfferCopy
import app.septena.core.LevelOffer
import app.septena.core.ReviewGroupIds
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.ImageBitmap
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.TimeMark
import kotlin.time.TimeSource
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.key
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.LocalDate
import java.time.ZoneId

/** Read-only device calendar event rendered above Today / Upcoming (mirrors iOS `CalendarEventRow`). */
data class CalendarAgendaRow(
    val id: String,
    val title: String,
    val timeLabel: String? = null,
    val isAllDay: Boolean = false,
    val dayLabel: String? = null,
    /** ISO day (`YYYY-MM-DD`) used to weave Upcoming events into chronological date buckets. */
    val dayIso: String? = null,
    /** Calendar provider event id, for opening the event in the calendar app. */
    val eventId: Long? = null,
    val beginMillis: Long? = null,
    /** Instant end; the row strikes through once now passes it (never for all-day events). */
    val endMillis: Long? = null,
) {
    fun hasEnded(nowMillis: Long): Boolean = !isAllDay && endMillis != null && nowMillis > 0 && endMillis <= nowMillis
}

/**
 * Portable view model for a task row (iOS `TaskRow` parity).
 * [agentName] is set when an agent added the task (`task.provenance`), kept for
 * row accessibility and provenance metadata (no row glyph is drawn since 2026-12-05).
 */
data class TaskListItem(
    val id: String,
    val title: String,
    val agentName: String? = null,
    /** The task is in a shared project, so its row menu offers Assign To. */
    val canAssign: Boolean = false,
    /** Who does the task, when that is another member of its shared project. */
    val assigneeName: String? = null,
    /** The task waits on a person (docs/REVIEW_SPEC.md §6), so its row menu offers Got It Back. */
    val isWaiting: Boolean = false,
    /** "Waiting on Anna · 5 days" (registry copy), or null. */
    val waitingText: String? = null,
    val subtitle: String? = null,
    /** The list [subtitle] names, as a group target key (`area:<id>` / `project:<id>`). */
    val subtitleTargetKey: String? = null,
    /** Where the task is filed ([taskPlaceKey]). Null when the row does not say. */
    val placeKey: String? = null,
    val isCompleted: Boolean = false,
    /** True while a just-completed row lingers in place during the standard settle window. */
    val isSettling: Boolean = false,
    /** True during the final fade-out beat of the settle window. */
    val isFadingOut: Boolean = false,
    /** Set while the row leaves the list for another place (docs/TASK_LEAVE_MOTION_SPEC.md); the list pins it. */
    val leave: TaskLeaveMark? = null,
    val isOnToday: Boolean = false,
    val isStarred: Boolean = false,
    val isFaded: Boolean = false,
    /** An agent handed the task over for the user to check, so its row menu offers Accept. */
    val isInReview: Boolean = false,
    /** An agent asks and waits for the answer (ADR 0071). Its row menu offers no Do. */
    val hasOpenQuestion: Boolean = false,
    /** Row opacity from the fade fill (1 = full strength), as on iOS. */
    val opacity: Float = 1f,
    /** Structured group header (area/project/agent stage); separates icon/emoji from title for alignment. */
    val group: TaskGroupHeader? = null,
    /** Legacy plain group title fallback (used if [group] is null). */
    val groupTitle: String? = null,
    /** Sort position in the current list, used by Magic Plus drag-and-drop insertion. */
    val position: Double? = null,
    /** Deadline label ("Today", "Overdue", or short future date). */
    val deadlineText: String? = null,
    /** True when the core (`deadlineRed`) marks this deadline red (due today or overdue). */
    val deadlineIsRed: Boolean = false,
    /** Scheduled When date (shown when no deadline is displayed and not covered by Today). */
    val scheduledText: String? = null,
    /** Completed/archived date for Logbook / Recently Deleted rows. */
    val completedDateText: String? = null,
    /** Scheduled start time / range (e.g. `"14:00"` or `"14:00–15:00"`, feature `task.times`). */
    val timeSlotText: String? = null,
    /**
     * Minute of the day when an open task has a start time today (or no date): it then sits
     * in Today's Agenda, ordered with the events (docs/AGENDA_SCHEDULING_SPEC.md §4).
     */
    val agendaMinute: Int? = null,
    /** Minute of the day of an open task's start time, on [scheduledDay]: Upcoming's day agenda. */
    val startMinute: Int? = null,
    /** Optional task duration in minutes, used by Agenda drop chaining (`AgendaOrder.dropStart`). */
    val durationMinutes: Int? = null,
    /** The task's scheduled day (YYYY-MM-DD), when it has one. */
    val scheduledDay: String? = null,
    /** Checklist progress summary (`done/total`). Zero chrome when [checklistTotal] == 0. */
    val checklistDone: Int = 0,
    val checklistTotal: Int = 0,
    /** Resolved live tag names on this task. */
    val tagNames: List<String> = emptyList(),
    /** Compact timed reminder label (e.g. "9:00 AM" or "Tomorrow 9:00 AM"). */
    val reminderText: String? = null,
    val reminderIsPastDue: Boolean = false,
    val isRepeating: Boolean = false,
    val hasNotes: Boolean = false,
    /** How many files are attached (`taskRow.attachments`); 0 draws nothing. */
    val attachmentCount: Int = 0,
    /** Review ▸ Tracked (ADR 0066): the end-state note, drawn as the `taskRow.tracked` pill. Null draws nothing. */
    val trackedNote: String? = null,
    /** Review ▸ Tracked: the issue link, drawn as the `taskRow.trackedLink` pill; it opens in the browser. */
    val trackedLinkUrl: String? = null,
    /** The title of [trackedLinkUrl]; the URL itself when null. */
    val trackedLinkTitle: String? = null,
    /** On-device filing suggestion: the list the row menu's "Move to" entry names on Inbox rows (#368, #1672). */
    val filingSuggestion: FilingSuggestionPill? = null,
    /**
     * The row menu's Move ▸ "Suggested: <list>" pick for a row that draws no pill (an area's own
     * task, ranked among the area's projects; iOS ranks the same way). Null when the row has a
     * [filingSuggestion]: the menu's top group carries that pick.
     */
    val moveSuggestion: FilingSuggestionPill? = null,
    /** The deadline is today, so the row shows the red Today deadline and no Today mark in the box (#854). */
    val deadlineIsToday: Boolean = false,
    /** Cancelled or let go: no Today mark in the box (ADR 0068). */
    val isCancelled: Boolean = false,
    /** An agent proposal the user has not accepted (dashed box): no Today mark in the box (ADR 0068). */
    val isProposal: Boolean = false,
    /** Set on a Review row of every group but Faded (Tracked included): the row draws as [ReviewTaskCardRow] (docs/REVIEW_SPEC.md §2). */
    val reviewRow: ReviewRowContent? = null,
    /** Committed, open task with unread agent context: the haloed corner dot on the box (docs/TASK_ROW_LANGUAGE_SPEC.md §3.1). */
    val hasUnreadContext: Boolean = false,
    val providerSequence: Long = 0,
    /** An agent replied while the row was on screen: the corner dot pops (docs/HAPTICS_SPEC.md §3.1). */
    val agentRepliedAt: RemoteMomentMark? = null,
    /** An agent handed the task back while Review was on screen: the row slides into Finished work. */
    val handedBackAt: RemoteMomentMark? = null,
)

/**
 * The list an Inbox task's "Move to" menu entry names (#368, #1672): its title and the
 * glyph its sidebar row draws. The row draws no pill; the menu offers the move.
 */
data class FilingSuggestionPill(
    val title: String,
    val isArea: Boolean,
    /** An area's emoji; null draws the area dot. */
    val emoji: String? = null,
    /** A checklist project (`checklistMode != null`) draws the dashed checklist ring. */
    val isChecklist: Boolean = false,
    /** A project's done fraction (0..1), for the progress ring. */
    val progress: Float = 0f,
    /** Material name of the registry icon `action.move_to`: the arrow before the list glyph. */
    val arrowMaterial: String? = null,
    /** The area or project id the pill names; the Move submenu files the task there. */
    val id: String? = null,
)

/**
 * The one Review row (docs/REVIEW_SPEC.md §2, #854): the task checkbox, the title, a context line
 * and a meta line ("Area › Project · asked 4 hours ago"). [showsActions] is true on Finished work
 * only: Accept and Send back, and the checkbox accepts.
 */
data class ReviewRowContent(
    val context: String?,
    val meta: String,
    val contextMaxLines: Int = 2,
    val showsActions: Boolean = false,
    /** False on a row with no page and no menu (a level offer): only its buttons act. */
    val opens: Boolean = true,
    /** Review ▸ Tracked / Finished / Questions: the issue or bare URL link under the meta line. */
    val linkUrl: String? = null,
    /** The title of [linkUrl]; the URL itself when null. */
    val linkTitle: String? = null,
    /** Decision-first headline (question or hand-off note): never truncated. */
    val headline: String? = null,
    /** Text-only agent pill (e.g. "Claude Code", "From your Claude"). No icons. */
    val agentLabel: String? = null,
    /** Question header chip ("Auth method"). */
    val questionHeader: String? = null,
    /** Red deadline pill when due today or overdue. */
    val urgentDeadline: String? = null,
    val starred: Boolean = false,
    /** Finished work artifact cue title. */
    val artifactTitle: String? = null,
    /** Finished work attached image preview shown between the note and Accept (#1915). */
    val imagePreview: ReviewImagePreviewModel? = null,
    /** Single inline action label (Got It Back on Waiting, Resume on Stopped). */
    val singleActionLabel: String? = null,
    /** Action id routed through `onTaskAction` when [singleActionLabel] is tapped. */
    val singleActionId: String? = null,
)

/**
 * Multi-select state a host hands to a task list. A long-press starts the
 * selection with that row; while any row is selected, a tap adds or removes a
 * row instead of opening it. The host owns the ids and the action bar.
 */
data class TaskSelection(
    val selectedIds: Set<String> = emptySet(),
    /** False where the registry offers no Select (Recently Deleted): long-press opens the row menu there. */
    val enabled: Boolean = false,
    /** Accessibility label of the selection checkbox (registry copy). */
    val toggleLabel: String = "",
    val onToggle: (String) -> Unit = {},
    /**
     * The row menu for a selection of two or more rows: registry `availability.selection`
     * read with a selection count above one, so single-only actions drop out (#1120).
     * Non-null: in select mode a long-press opens the row menu, as on iOS; null keeps
     * long-press toggling the row.
     */
    val selectionMenuGroups: List<List<TaskRowMenuAction>>? = null,
    /** The selected rows, for the selection menu's labels and filters (Unstar, Got It Back). */
    val selectedTasks: List<TaskListItem> = emptyList(),
    /** Runs a row-menu action on the selection ids it receives. */
    val onSelectionAction: (Set<String>, String) -> Unit = { _, _ -> },
    /**
     * The one row a mouse click selected (the desktop app, #1414). Null on touch hosts: a tap opens.
     * A mouse click selects the row ([onFocus]); a second click on it or Return opens it.
     */
    val focusedId: String? = null,
    /** Non-null where a mouse click selects instead of opening: the host stores the row as [focusedId]. */
    val onFocus: ((String) -> Unit)? = null,
) {
    val isActive: Boolean get() = selectedIds.isNotEmpty()

    /** The selection wash shows on a row of the multi-selection, or on the one row a click selected. */
    fun isHighlighted(taskId: String): Boolean =
        taskId in selectedIds || (!isActive && taskId == focusedId)

    /** In select mode a long-press opens the row menu instead of toggling the row. */
    val longPressOpensMenu: Boolean get() = selectionMenuGroups != null

    /**
     * What the row menu of [taskId] acts on (iOS `SelectionActionTarget.resolve`): the whole
     * selection when the row is in a selection of two or more, else null (the row only).
     */
    fun menuTarget(taskId: String): Set<String>? =
        selectedIds.takeIf { selectionMenuGroups != null && taskId in it && it.size > 1 }
}

/**
 * A row tap, by input device (#1414). Touch: a tap opens the task. Mouse or trackpad, where the host
 * gives [TaskSelection.onFocus]: one click selects, a second click on the same row (a double-click)
 * opens it. While multi-select is active every tap adds or removes the row.
 */
fun TaskSelection.rowTapped(taskId: String, isMouse: Boolean, onOpen: (String) -> Unit) {
    val focus = onFocus
    when {
        isActive -> onToggle(taskId)
        !isMouse || focus == null -> onOpen(taskId)
        RowClickClock.isSecondClick(taskId) -> onOpen(taskId)
        else -> focus(taskId)
    }
}

/** Time of the last mouse click on a row, to tell a double-click from two single clicks. */
internal object RowClickClock {
    val window = 400.milliseconds
    private var lastId: String? = null
    private var lastAt: TimeMark? = null

    fun isSecondClick(taskId: String): Boolean {
        val previous = lastAt
        val second = taskId == lastId && previous != null && previous.elapsedNow() <= window
        lastId = if (second) null else taskId
        lastAt = TimeSource.Monotonic.markNow()
        return second
    }
}

/** The input device of the last pointer event on a row. Compose reads it before the click lands. */
class RowPointer {
    var isMouse: Boolean = false
}

/** Records the pointer type without consuming events, so [rowTapped] knows touch from mouse. */
fun Modifier.trackRowPointer(pointer: RowPointer): Modifier = pointerInput(pointer) {
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            event.changes.firstOrNull()?.let { pointer.isMouse = it.type == PointerType.Mouse }
        }
    }
}

/**
 * Tap opens the task on touch; a mouse click selects it and a double-click or Return opens it
 * (where the host sets [TaskSelection.onFocus]). While multi-select is active a tap toggles the row.
 * Long-press opens the task's context menu, matching iOS (`Select` inside the
 * menu enters multi-select mode). In select mode a long-press opens the menu
 * too when the host gives a selection menu ([TaskSelection.longPressOpensMenu]).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun Modifier.selectableTaskRow(
    taskId: String,
    selection: TaskSelection,
    onOpen: (String) -> Unit,
    onMenu: () -> Unit,
): Modifier {
    val pointer = remember { RowPointer() }
    val keyFocus = remember { FocusRequester() }
    return this
        .trackRowPointer(pointer)
        .focusRequester(keyFocus)
        .onPreviewKeyEvent { event ->
            if (event.type == KeyEventType.KeyDown && event.key == Key.Enter && !selection.isActive) {
                onOpen(taskId)
                true
            } else {
                false
            }
        }
        .combinedClickable(
            onClick = {
                // A click does not move key focus by itself; Return needs it on this row (#1414).
                if (pointer.isMouse) runCatching { keyFocus.requestFocus() }
                selection.rowTapped(taskId, pointer.isMouse, onOpen)
            },
            onLongClick = {
                if (selection.isActive && !selection.longPressOpensMenu) selection.onToggle(taskId) else onMenu()
            },
        )
}

/**
 * The selection wash on a selected row: the accent at `registry/tokens.json`
 * `selection.emphasizedAlpha{Light,Dark}`, ink stays normal (#841). The host
 * provides the token value through [LocalSelectionWashAlpha]; the default is
 * the light token, for a host that does not.
 */
val LocalSelectionWashAlpha = staticCompositionLocalOf { 0.22f }

/** The selection wash alpha in effect here ([LocalSelectionWashAlpha]). */
val SELECTION_WASH_ALPHA: Float
    @Composable @ReadOnlyComposable get() = LocalSelectionWashAlpha.current

/** Icon kind for task row context-menu items (matches iOS `UIContextMenu` trailing symbols). */
enum class TaskMenuActionIcon {
    None,
    Do,
    When,
    Move,
    Tags,
    Deadline,
    Star,
    Open,
    AddReference,
    Duplicate,
    Share,
    Select,
    Delete,
    Restore,
    Check,
    Cancel,
    Assign,
    Reminder,
    Repeat,
}

data class TaskRowMenuAction(
    val id: String,
    val title: String,
    val isDestructive: Boolean = false,
    val selectedTitle: String? = null,
    val unselectedTitle: String? = null,
    /** Shows only on a task that can be assigned ([TaskListItem.canAssign]). */
    val needsAssignees: Boolean = false,
    /** Shows only on a task handed over for review ([TaskListItem.isInReview]). */
    val needsReview: Boolean = false,
    /** Shows only on a faded task ([TaskListItem.isFaded]). */
    val needsFaded: Boolean = false,
    /** Shows only on a task that waits on a person ([TaskListItem.isWaiting]). */
    val needsWaiting: Boolean = false,
    /** Hidden on a task an agent waits on: an open question or Review (Do, docs/AGENT_QUESTIONS_SPEC.md §2). */
    val hiddenWhileAgentWaits: Boolean = false,
    val icon: TaskMenuActionIcon = TaskMenuActionIcon.None,
    /** "Move to <list>" ([FILING_SUGGESTION_MENU_ID]): shows only on a row with a filing suggestion. */
    val needsFilingSuggestion: Boolean = false,
    /**
     * Set on Move…: the title of the Move submenu it closes. With a [LocalTaskMoveMenu], the row
     * reads this title and opens the destinations; Move… is the submenu's last row.
     */
    val moveSubmenuTitle: String? = null,
    /**
     * A registry submenu (Set ▸, More ▸; docs/TASK_DISCLOSURE_SPEC.md §4): its groups. The menu
     * opens it in place with a back row. It shows only while one of its actions applies.
     */
    val submenu: List<List<TaskRowMenuAction>>? = null,
) {
    fun appliesTo(task: TaskListItem): Boolean =
        (submenu == null || submenu.any { group -> group.any { it.appliesTo(task) } }) &&
        (task.filingSuggestion != null || !needsFilingSuggestion) &&
        (task.canAssign || !needsAssignees) && (task.isInReview || !needsReview) && (task.isFaded || !needsFaded) &&
            (task.isWaiting || !needsWaiting) &&
            !(hiddenWhileAgentWaits && (task.isInReview || task.hasOpenQuestion))
}

/** A group at the end of a list, which the user folds (Review's Tracked and Faded). Its rows carry no group header. */
data class CollapsibleTaskGroup(
    val header: TaskGroupHeader,
    val tasks: List<TaskListItem>,
    val isExpanded: Boolean,
    val onToggle: () -> Unit,
    /** Shown above the rows while the group is open. */
    val banner: (@Composable () -> Unit)? = null,
    /** The row menu of this group's rows (Tracked: `task.tracked`); null uses the list's menu. */
    val rowMenuGroups: List<List<TaskRowMenuAction>>? = null,
    /** Opens a row of this group; null uses the list's collapsible-row open. */
    val onOpenTask: ((String) -> Unit)? = null,
)

/** Portable task-list surface. Platform hosts provide registry copy and bind actions to their mutators. */
@Composable
fun TaskHomeContent(
    completeTitle: String,
    emptyTitle: String,
    emptyDescription: String,
    inboxBandTitle: String,
    todayTitle: String,
    todayTint: Color,
    hasLoaded: Boolean,
    isToday: Boolean,
    isUpcoming: Boolean = false,
    upcomingDayLabelForIso: ((String) -> String)? = null,
    inboxTasks: List<TaskListItem>,
    tasks: List<TaskListItem>,
    calendarEvents: List<CalendarAgendaRow> = emptyList(),
    /** Today's timed tasks, merged with [calendarEvents] in the Agenda (`AgendaOrder`). */
    agendaTasks: List<TaskListItem> = emptyList(),
    /** Wall clock for the ended-event strike; the caller ticks it each minute. */
    calendarNowMillis: Long = 0L,
    /** A tap on an agenda row opens the event in the calendar app. */
    onCalendarEventClick: (CalendarAgendaRow) -> Unit = {},
    canQuickAdd: Boolean,
    canComplete: Boolean,
    errorMessage: String?,
    rowMenuGroups: List<List<TaskRowMenuAction>>,
    rowMenuAccessibilityLabel: String,
    modifier: Modifier = Modifier,
    /** Identifies the list on screen. */
    listKey: Any = Unit,
    fadedTitle: String = "",
    showFadedIndicator: Boolean = false,
    isDarkTheme: Boolean = false,
    hasActiveTexture: Boolean = false,
    headerContent: (@Composable () -> Unit)? = null,
    decisionLanguage: String = "en",
    decisionHistory: (suspend (Long?) -> List<app.septena.core.ReviewDecision>)? = null,
    onReopenAutoVerified: (suspend (String) -> Unit)? = null,
    selection: TaskSelection = TaskSelection(),
    onComplete: (String) -> Unit,
    onOpenTask: (String) -> Unit,
    onTaskAction: (String, String) -> Unit,
    onOpenGroupTarget: ((String) -> Unit)? = null,
    onDropInboxHeader: (() -> Unit)? = null,
    onDropInboxRow: ((index: Int, before: Boolean) -> Unit)? = null,
    onDropTaskRow: ((index: Int, before: Boolean) -> Unit)? = null,
    onDropGroupHeader: ((targetLocationKey: String) -> Unit)? = null,
    canReorder: Boolean = false,
    /**
     * False in a sorted list (docs/LIST_SORT_SPEC.md §6): rows still drag to headings and
     * other targets, but a drop between two rows does not reorder. The Inbox band keeps its order.
     */
    reorderBetweenRows: Boolean = true,
    onReorderInboxHeader: ((ids: List<String>) -> Unit)? = null,
    onReorderInboxRow: ((ids: List<String>, index: Int, before: Boolean) -> Unit)? = null,
    onReorderTaskRow: ((ids: List<String>, index: Int, before: Boolean) -> Unit)? = null,
    onReorderGroupHeader: ((ids: List<String>, targetLocationKey: String) -> Unit)? = null,
    /** Today's ISO date (`YYYY-MM-DD`) for Agenda drop targets. */
    todayIso: String = LocalDate.now().toString(),
    /** Drop one or more tasks onto an Agenda gap on [dayIso] (`docs/AGENDA_SCHEDULING_SPEC.md` §5). */
    onDropOnAgenda: ((ids: List<String>, aboveKey: String?, belowKey: String?, dayIso: String) -> Unit)? = null,
    reviewAcceptTitle: String = "",
    reviewSendBackTitle: String = "",
    onAcceptReview: ((String) -> Unit)? = null,
    onSendBackReview: ((String) -> Unit)? = null,
    onLoadReviewImage: (suspend (attachmentId: String, maxPixel: Int) -> ImageBitmap?)? = null,
    onOpenReviewImage: ((attachmentId: String) -> Unit)? = null,
    /** Review's level offers (ADR 0098): their own group after the ones that wait on the person. */
    levelOffers: List<LevelOffer> = emptyList(),
    onAnswerLevelOffer: ((LevelOffer, Boolean) -> Unit)? = null,
    /** Folded groups drawn after the rows, in order (Review: Tracked, then Faded). */
    collapsibleGroups: List<CollapsibleTaskGroup> = emptyList(),
    onOpenCollapsibleTask: ((String) -> Unit)? = null,
    expandedTaskId: String? = null,
    expandedTaskContent: (@Composable (task: TaskListItem, position: TaskCardPosition, modifier: Modifier) -> Unit)? = null,
    /** The Inbox header icon motion; not Rest keeps the header on screen with no rows (spec §3). */
    inboxHeaderMotion: InboxHeaderMotion = InboxHeaderMotion.Rest,
    /** The once-a-day Today settle-in (docs/TODAY_SETTLE_IN_SPEC.md); null plays none. */
    settleIn: TodaySettleInRun? = null,
) {
    val orderedSelectionIds = if (selection.isActive) {
        (agendaTasks + inboxTasks + tasks).map(TaskListItem::id).filter { it in selection.selectedIds }
    } else {
        emptyList()
    }
    val agendaDroppableIds = remember(agendaTasks, inboxTasks, tasks) {
        (agendaTasks + inboxTasks + tasks)
            .filter { !it.isCompleted && !it.isCancelled && !it.isProposal }
            .mapTo(HashSet()) { it.id }
    }
    val canAcceptAgendaDrop: (List<String>) -> Boolean = { ids ->
        ids.isNotEmpty() && ids.all { it in agendaDroppableIds }
    }
    Column(
        modifier = modifier.fillMaxSize(),
    ) {
        errorMessage?.let {
            Text(
                text = it,
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.padding(horizontal = TaskCardMetrics.HeaderLeading, vertical = 4.dp),
            )
        }

        // A new list starts with fresh row positions: rows never slide from one list into another.
        val listState = key(listKey) { rememberLazyListState() }
        TodaySettleInClock(settleIn)
        // One Agenda line: an event or a timed task, drawn the same on Today and every Upcoming day.
        // Each gap between rows (and above the first / below the last) accepts a task drop to assign
        // a start time (`docs/AGENDA_SCHEDULING_SPEC.md` §5).
        val agendaRow: @Composable LazyItemScope.(List<AgendaEntry>, Int, String) -> Unit = { entries, index, dayIso ->
            val entry = entries[index]
            val position = cardPosition(index, entries.size)
            val handleDrop: (List<String>, Boolean) -> Unit = { ids, before ->
                if (onDropOnAgenda != null && canAcceptAgendaDrop(ids)) {
                    val draggedSet = ids.toSet()
                    val remainingTimed = entries.any { item ->
                        when (item) {
                            is AgendaEntry.Event -> !item.event.isAllDay
                            is AgendaEntry.Task -> item.task.id !in draggedSet
                        }
                    }
                    val allAlreadyInAgenda = ids.all { id ->
                        entries.any { it is AgendaEntry.Task && it.task.id == id }
                    }
                    if (remainingTimed || !allAlreadyInAgenda) {
                        val gap = if (before) index else index + 1
                        val (aboveKey, belowKey) = AgendaOrder.dropNeighborKeys(entries, gap, draggedSet)
                        onDropOnAgenda(ids, aboveKey, belowKey, dayIso)
                    }
                }
            }
            when (entry) {
                is AgendaEntry.Event -> CalendarAgendaCardRow(
                    event = entry.event,
                    position = position,
                    isDark = isDarkTheme,
                    hasActiveTexture = hasActiveTexture,
                    nowMillis = calendarNowMillis,
                    onClick = { onCalendarEventClick(entry.event) },
                    // An agenda that changes after the first frame fades and slides like the rows.
                    modifier = taskListMotion()
                        .taskReorderRowDrop(
                            id = "agenda-drop-$dayIso-${entry.key}",
                            taskId = entry.key,
                            enabled = onDropOnAgenda != null,
                            canAccept = canAcceptAgendaDrop,
                            onDrop = handleDrop,
                        ),
                )
                is AgendaEntry.Task -> {
                    val task = entry.task
                    if (expandedTaskId == task.id && expandedTaskContent != null) {
                        expandedTaskContent(task, position, taskListMotion(dimsForInlineEdit = false))
                    } else {
                        TaskCardRow(
                            task = task,
                            position = position,
                            completeTitle = completeTitle,
                            canComplete = canComplete,
                            todayTitle = todayTitle,
                            todayTint = todayTint,
                            fadedTitle = fadedTitle,
                            showTodayIndicator = false,
                            showFadedIndicator = showFadedIndicator,
                            isDark = isDarkTheme,
                            hasActiveTexture = hasActiveTexture,
                            onComplete = onComplete,
                            onOpenTask = onOpenTask,
                            onOpenSubtitle = onOpenGroupTarget,
                            rowMenuGroups = rowMenuGroups,
                            rowMenuAccessibilityLabel = rowMenuAccessibilityLabel,
                            selection = selection,
                            onTaskAction = onTaskAction,
                            canReorder = onDropOnAgenda != null && task.leave == null &&
                                !task.isCompleted && !task.isCancelled && !task.isProposal,
                            orderedDragIds = orderedSelectionIds,
                            dropModifier = taskListMotion()
                                .taskReorderRowDrop(
                                    id = "agenda-drop-$dayIso-${entry.key}",
                                    taskId = task.id,
                                    enabled = onDropOnAgenda != null && task.leave == null,
                                    canAccept = canAcceptAgendaDrop,
                                    onDrop = handleDrop,
                                ),
                        )
                    }
                }
            }
        }

        LazyColumn(
            state = listState,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(bottom = 96.dp),
        ) {
            if (headerContent != null) {
                item(key = "list-screen-header") {
                    // Cards in the header (notices, banners) can arrive after the first frame: the
                    // header grows into them and the rows below slide, never jump. Keyed on the
                    // list, so a list switch draws the new header at its size at once.
                    key(listKey) {
                        Column(Modifier.fillMaxWidth().animateContentSize()) {
                            headerContent()
                        }
                    }
                }
            }

            if (decisionHistory != null) {
                item(key = "decision-history", contentType = "decision-history") {
                    DecisionHistory(decisionHistory, onOpenTask, decisionLanguage, onReopenAutoVerified)
                }
            }

            if (!isUpcoming && (calendarEvents.isNotEmpty() || agendaTasks.isNotEmpty())) {
                // Today's Agenda: the day's events and the timed tasks in one time order
                // (docs/AGENDA_SCHEDULING_SPEC.md §4–5, `AgendaOrder`).
                val dayStartMillis = LocalDate.parse(todayIso).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
                val entries = AgendaOrder.merge(calendarEvents, agendaTasks, dayStartMillis)
                itemsIndexed(
                    entries,
                    key = { _, entry -> entry.key },
                    contentType = { _, entry -> entry.javaClass.simpleName },
                ) { index, _ ->
                    agendaRow(this, entries, index, todayIso)
                }
            }

            if (isToday && (inboxTasks.isNotEmpty() || inboxHeaderMotion != InboxHeaderMotion.Rest)) {
                item(key = "inbox-band-title", contentType = "group-header") {
                    TaskGroupHeaderRow(
                        header = TaskGroupHeader(
                            key = "inbox-band",
                            title = inboxBandTitle,
                            iconKind = SeptenaIconKind.Inbox,
                        ),
                        leading = {
                            InboxHeaderGlyph(
                                motion = inboxHeaderMotion,
                                hasRows = inboxTasks.isNotEmpty(),
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        },
                        modifier = taskListMotion()
                            .magicPlusSectionDrop(
                                id = "mp-inbox-header",
                                enabled = onDropInboxHeader != null,
                                onDrop = { onDropInboxHeader?.invoke() },
                            )
                            .taskReorderSectionDrop(
                                id = "reorder-inbox-header",
                                enabled = canReorder && onReorderInboxHeader != null,
                                onDrop = { ids -> onReorderInboxHeader?.invoke(ids) },
                            ),
                    )
                }
                taskCardRows(
                    tasks = inboxTasks,
                    keyPrefix = "inbox",
                    settleIn = settleIn,
                    settleOffset = 0,
                    completeTitle = completeTitle,
                    canComplete = canComplete,
                    todayTitle = todayTitle,
                    todayTint = todayTint,
                    fadedTitle = fadedTitle,
                    showTodayIndicator = false,
                    showFadedIndicator = false,
                    isDark = isDarkTheme,
                    hasActiveTexture = hasActiveTexture,
                    onComplete = onComplete,
                    onOpenTask = onOpenTask,
                    rowMenuGroups = rowMenuGroups,
                    rowMenuAccessibilityLabel = rowMenuAccessibilityLabel,
                    selection = selection,
                    onTaskAction = onTaskAction,
                    onOpenGroupTarget = onOpenGroupTarget,
                    onDropRow = onDropInboxRow,
                    canReorder = canReorder && onReorderInboxRow != null,
                    canDragToAgenda = isToday && onDropOnAgenda != null,
                    orderedDragIds = orderedSelectionIds,
                    onReorderRow = onReorderInboxRow,
                    onReorderGroupHeader = null,
                    expandedTaskId = expandedTaskId,
                    expandedTaskContent = expandedTaskContent,
                )
            }

            val offerCopy = AgentAccessCopy.load(decisionLanguage)
            val offerRows = if (onAnswerLevelOffer == null) emptyList() else levelOfferRows(levelOffers, offerCopy)
            val hasUpcomingAgenda = isUpcoming && calendarEvents.isNotEmpty()
            if (hasLoaded && tasks.isEmpty() && inboxTasks.isEmpty() && agendaTasks.isEmpty() && collapsibleGroups.isEmpty() &&
                offerRows.isEmpty() &&
                !hasUpcomingAgenda && emptyTitle.isNotBlank()
            ) {
                item(key = "empty-state") {
                    Column(
                        modifier = taskListMotion()
                            .fillMaxWidth()
                            .padding(horizontal = 32.dp, vertical = 48.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(
                            text = emptyTitle,
                            style = MaterialTheme.typography.titleMedium,
                            textAlign = TextAlign.Center,
                        )
                        if (emptyDescription.isNotBlank()) {
                            Text(
                                text = emptyDescription,
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                textAlign = TextAlign.Center,
                            )
                        }
                    }
                }
            }

            if (isUpcoming) {
                // Chronological date buckets merging the union of task days and calendar event days
                // (mirrors Apple `TaskListView.groupedUpcomingItems` and `SeptenaKitTaskList.upcomingBuckets`).
                val tasksByDay = linkedMapOf<String, MutableList<Pair<Int, TaskListItem>>>()
                tasks.forEachIndexed { index, task ->
                    val iso = task.resolvedGroup()?.key?.removePrefix("day:") ?: return@forEachIndexed
                    tasksByDay.getOrPut(iso) { mutableListOf() }.add(index to task)
                }
                val eventsByDay = linkedMapOf<String, MutableList<CalendarAgendaRow>>()
                calendarEvents.forEach { event ->
                    val iso = event.dayIso ?: return@forEach
                    eventsByDay.getOrPut(iso) { mutableListOf() }.add(event)
                }
                val sortedDays = (tasksByDay.keys + eventsByDay.keys).sorted()
                for (dayIso in sortedDays) {
                    val dayTasks = tasksByDay[dayIso].orEmpty()
                    val dayEvents = eventsByDay[dayIso].orEmpty()
                    val targetKey = "day:$dayIso"
                    val headerLabel = dayTasks.firstOrNull()?.second?.resolvedGroup()?.title
                        ?: upcomingDayLabelForIso?.invoke(dayIso)
                        ?: dayEvents.firstOrNull()?.dayLabel
                        ?: dayIso
                    val dayHeader = TaskGroupHeader(
                        key = targetKey,
                        title = headerLabel,
                        iconKind = SeptenaIconKind.Upcoming,
                        targetLocationKey = targetKey,
                    )
                    item(key = "upcoming-header:$dayIso") {
                        val headerModifier = taskListMotion()
                            .then(
                                if (onDropGroupHeader != null) {
                                    Modifier.magicPlusSectionDrop(
                                        id = "mp-group-upcoming-$targetKey",
                                        enabled = true,
                                        onDrop = { onDropGroupHeader(targetKey) },
                                    )
                                } else {
                                    Modifier
                                },
                            )
                            .then(
                                if (canReorder && onReorderGroupHeader != null) {
                                    Modifier.taskReorderSectionDrop(
                                        id = "reorder-group-upcoming-$targetKey",
                                        enabled = true,
                                        onDrop = { ids -> onReorderGroupHeader(ids, targetKey) },
                                    )
                                } else {
                                    Modifier
                                },
                            )
                        // Date headers are non-tappable (matching Apple `groupedUpcomingItems`).
                        TaskGroupHeaderRow(
                            header = dayHeader,
                            modifier = headerModifier,
                            onClick = null,
                        )
                    }
                    // The day's agenda first: its events and the tasks with a start time that day,
                    // in time order (docs/AGENDA_SCHEDULING_SPEC.md §4), as on Today. Then the rest.
                    val dayTimed = dayTasks.map { it.second }.filter { AgendaOrder.minuteOnDay(it, dayIso) != null }
                    if (dayEvents.isNotEmpty() || dayTimed.isNotEmpty()) {
                        val dayStartMillis = LocalDate.parse(dayIso).atStartOfDay(ZoneId.systemDefault())
                            .toInstant().toEpochMilli()
                        val entries = AgendaOrder.merge(dayEvents, dayTimed, dayStartMillis)
                        itemsIndexed(
                            entries,
                            key = { _, entry -> "$dayIso:${entry.key}" },
                            contentType = { _, entry -> entry.javaClass.simpleName },
                        ) { index, _ ->
                            agendaRow(this, entries, index, dayIso)
                        }
                    }
                    val dayRest = dayTasks.filter { AgendaOrder.minuteOnDay(it.second, dayIso) == null }
                    if (dayRest.isNotEmpty()) {
                        val slicePositions = List(dayRest.size) { i -> cardPosition(i, dayRest.size) }
                        itemsIndexed(
                            dayRest,
                            key = { _, (_, task) -> "task:${task.id}" },
                            contentType = { _, (_, task) -> if (expandedTaskId == task.id) "task-expanded" else "task" },
                        ) { localIdx, (globalIdx, task) ->
                            if (expandedTaskId == task.id && expandedTaskContent != null) {
                                expandedTaskContent(task, slicePositions[localIdx], taskListMotion(dimsForInlineEdit = false))
                            } else {
                                TaskCardRow(
                                    task = task,
                                    position = slicePositions[localIdx],
                                    completeTitle = completeTitle,
                                    canComplete = canComplete,
                                    todayTitle = todayTitle,
                                    todayTint = todayTint,
                                    fadedTitle = fadedTitle,
                                    showTodayIndicator = false,
                                    showFadedIndicator = showFadedIndicator,
                                    isDark = isDarkTheme,
                                    hasActiveTexture = hasActiveTexture,
                                    onComplete = onComplete,
                                    onOpenTask = onOpenTask,
                                    onOpenSubtitle = onOpenGroupTarget,
                                    rowMenuGroups = rowMenuGroups,
                                    rowMenuAccessibilityLabel = rowMenuAccessibilityLabel,
                                    selection = selection,
                                    onTaskAction = onTaskAction,
                                    canReorder = (canReorder && onReorderTaskRow != null) ||
                                        (onDropOnAgenda != null && !task.isCompleted && !task.isCancelled && !task.isProposal),
                                    orderedDragIds = orderedSelectionIds,
                                    dropModifier = taskListMotion()
                                        .magicPlusRowDrop(
                                            id = "mp-task-${task.id}",
                                            enabled = onDropTaskRow != null && task.leave == null,
                                            onDrop = { before -> onDropTaskRow?.invoke(globalIdx, before) },
                                        )
                                        .taskReorderRowDrop(
                                            id = "reorder-task-${task.id}",
                                            taskId = task.id,
                                            enabled = canReorder && onReorderTaskRow != null && task.leave == null,
                                            onDrop = { ids, before -> onReorderTaskRow?.invoke(ids, globalIdx, before) },
                                        ),
                                )
                            }
                        }
                    }
                }
            } else {
                taskCardRows(
                    tasks = tasks,
                    keyPrefix = "task",
                    settleIn = settleIn,
                    settleOffset = if (isToday) inboxTasks.size else -1,
                    completeTitle = completeTitle,
                    canComplete = canComplete,
                    todayTitle = todayTitle,
                    todayTint = todayTint,
                    fadedTitle = fadedTitle,
                    showTodayIndicator = !isToday,
                    showFadedIndicator = showFadedIndicator,
                    isDark = isDarkTheme,
                    hasActiveTexture = hasActiveTexture,
                    onComplete = onComplete,
                    onOpenTask = onOpenTask,
                    rowMenuGroups = rowMenuGroups,
                    rowMenuAccessibilityLabel = rowMenuAccessibilityLabel,
                    selection = selection,
                    onTaskAction = onTaskAction,
                    onOpenGroupTarget = onOpenGroupTarget,
                    onDropRow = onDropTaskRow,
                    onDropGroupHeader = onDropGroupHeader,
                    canReorder = canReorder && onReorderTaskRow != null,
                    canDragToAgenda = isToday && onDropOnAgenda != null,
                    reorderBetweenRows = reorderBetweenRows,
                    orderedDragIds = orderedSelectionIds,
                    onReorderRow = onReorderTaskRow,
                    onReorderGroupHeader = onReorderGroupHeader,
                    reviewAcceptTitle = reviewAcceptTitle,
                    reviewSendBackTitle = reviewSendBackTitle,
                    onAcceptReview = onAcceptReview,
                    onSendBackReview = onSendBackReview,
                    onLoadReviewImage = onLoadReviewImage,
                    onOpenReviewImage = onOpenReviewImage,
                    expandedTaskId = expandedTaskId,
                    expandedTaskContent = expandedTaskContent,
                    // Review: the offers sit between the groups that wait on the person and the rest.
                    afterPersonsTurn = if (offerRows.isEmpty()) null else {
                        {
                            levelOfferGroup(
                                rows = offerRows,
                                copy = offerCopy.offer,
                                completeTitle = completeTitle,
                                isDark = isDarkTheme,
                                hasActiveTexture = hasActiveTexture,
                                onAnswer = { offer, allow -> onAnswerLevelOffer?.invoke(offer, allow) },
                            )
                        }
                    },
                )
            }

            for (group in collapsibleGroups) {
                item(key = "collapsible-header:${group.header.key}") {
                    TaskGroupHeaderRow(
                        header = group.header,
                        isExpanded = group.isExpanded,
                        onClick = group.onToggle,
                    )
                }
                if (group.isExpanded) {
                    group.banner?.let { banner ->
                        item(key = "collapsible-banner:${group.header.key}") { banner() }
                    }
                    taskCardRows(
                        tasks = group.tasks,
                        keyPrefix = group.header.key,
                        completeTitle = completeTitle,
                        canComplete = canComplete,
                        todayTitle = todayTitle,
                        todayTint = todayTint,
                        fadedTitle = fadedTitle,
                        showTodayIndicator = !isToday,
                        showFadedIndicator = showFadedIndicator,
                        isDark = isDarkTheme,
                        hasActiveTexture = hasActiveTexture,
                        onComplete = onComplete,
                        onOpenTask = group.onOpenTask ?: onOpenCollapsibleTask ?: onOpenTask,
                        rowMenuGroups = group.rowMenuGroups ?: rowMenuGroups,
                        rowMenuAccessibilityLabel = rowMenuAccessibilityLabel,
                        selection = selection,
                        onTaskAction = onTaskAction,
                        onOpenGroupTarget = null,
                        onDropRow = null,
                        expandedTaskId = expandedTaskId,
                        expandedTaskContent = expandedTaskContent,
                    )
                }
            }
        }
    }
}

private fun TaskListItem.resolvedGroup(): TaskGroupHeader? =
    group ?: groupTitle?.let { TaskGroupHeader(key = it, title = it) }

private fun LazyListScope.taskCardRows(
    tasks: List<TaskListItem>,
    keyPrefix: String,
    /** The Today settle-in run, and the display index of these rows' first row in it; -1 keeps them out. */
    settleIn: TodaySettleInRun? = null,
    settleOffset: Int = -1,
    completeTitle: String,
    canComplete: Boolean,
    todayTitle: String,
    todayTint: Color,
    fadedTitle: String,
    showTodayIndicator: Boolean,
    showFadedIndicator: Boolean,
    isDark: Boolean,
    hasActiveTexture: Boolean,
    onComplete: (String) -> Unit,
    onOpenTask: (String) -> Unit,
    rowMenuGroups: List<List<TaskRowMenuAction>>,
    rowMenuAccessibilityLabel: String,
    selection: TaskSelection,
    onTaskAction: (String, String) -> Unit,
    onOpenGroupTarget: ((String) -> Unit)?,
    onDropRow: ((index: Int, before: Boolean) -> Unit)?,
    onDropGroupHeader: ((targetLocationKey: String) -> Unit)? = null,
    canReorder: Boolean = false,
    canDragToAgenda: Boolean = false,
    reorderBetweenRows: Boolean = true,
    orderedDragIds: List<String> = emptyList(),
    onReorderRow: ((ids: List<String>, index: Int, before: Boolean) -> Unit)? = null,
    onReorderGroupHeader: ((ids: List<String>, targetLocationKey: String) -> Unit)? = null,
    reviewAcceptTitle: String = "",
    reviewSendBackTitle: String = "",
    onAcceptReview: ((String) -> Unit)? = null,
    onSendBackReview: ((String) -> Unit)? = null,
    onLoadReviewImage: (suspend (attachmentId: String, maxPixel: Int) -> ImageBitmap?)? = null,
    onOpenReviewImage: ((attachmentId: String) -> Unit)? = null,
    expandedTaskId: String? = null,
    expandedTaskContent: (@Composable (task: TaskListItem, position: TaskCardPosition, modifier: Modifier) -> Unit)? = null,
    /** Drawn once, after the last Review group that waits on the person. */
    afterPersonsTurn: (LazyListScope.() -> Unit)? = null,
) {
    // Compute contiguous card runs so each group paints continuous rounded glass card slices.
    val positions = computeCardPositions(tasks)

    // A group header is its own item. Inside the group's first row it left and arrived with that row,
    // so completing the first task moved the header and the rows apart.
    val headerRuns = mutableMapOf<String, Int>()
    var runStart = 0
    val personsTurnEnd = if (afterPersonsTurn == null) -1 else tasks.indexOfLast(TaskListItem::isPersonsTurn) + 1
    if (personsTurnEnd == 0) afterPersonsTurn?.invoke(this)
    while (runStart < tasks.size) {
        val start = runStart
        val header = tasks[start].resolvedGroup()
        var end = start + 1
        while (end < tasks.size && tasks[end].resolvedGroup()?.key == header?.key) end += 1
        runStart = end

        if (header != null) {
            val run = headerRuns.getOrElse(header.key) { 0 }
            headerRuns[header.key] = run + 1
            item(key = "$keyPrefix-group:${header.key}:$run", contentType = "group-header") {
                val target = header.targetLocationKey
                val headerModifier = taskListMotion()
                    .then(
                        if (target != null && onDropGroupHeader != null) {
                            Modifier.magicPlusSectionDrop(
                                id = "mp-group-$keyPrefix-${header.key}",
                                enabled = true,
                                onDrop = { onDropGroupHeader(target) },
                            )
                        } else {
                            Modifier
                        },
                    )
                    .then(
                        if (target != null && canReorder && onReorderGroupHeader != null) {
                            Modifier.taskReorderSectionDrop(
                                id = "reorder-group-$keyPrefix-${header.key}",
                                enabled = true,
                                onDrop = { ids -> onReorderGroupHeader(ids, target) },
                            )
                        } else {
                            Modifier
                        },
                    )
                TaskGroupHeaderRow(
                    header = header,
                    modifier = headerModifier,
                    onClick = if (target != null && onOpenGroupTarget != null) {
                        { onOpenGroupTarget(target) }
                    } else null,
                )
            }
        }
        itemsIndexed(
            tasks.subList(start, end),
            key = { _, task -> "$keyPrefix:${task.id}" },
            contentType = { _, task ->
                when {
                    task.reviewRow != null -> "task-review"
                    expandedTaskId == task.id -> "task-expanded"
                    else -> "task"
                }
            },
        ) { offset, task ->
            val index = start + offset
            val settleIndex = if (settleOffset >= 0) settleOffset + index else -1
            if (task.reviewRow != null) {
                ReviewTaskCardRow(
                    task = task,
                    position = positions[index],
                    completeTitle = completeTitle,
                    canComplete = canComplete,
                    acceptTitle = reviewAcceptTitle,
                    sendBackTitle = reviewSendBackTitle,
                    isDark = isDark,
                    hasActiveTexture = hasActiveTexture,
                    rowMenuGroups = rowMenuGroups,
                    rowMenuAccessibilityLabel = rowMenuAccessibilityLabel,
                    selection = selection,
                    onOpenTask = onOpenTask,
                    onComplete = onComplete,
                    onAccept = onAcceptReview,
                    onSendBack = onSendBackReview,
                    onLoadReviewImage = onLoadReviewImage,
                    onOpenReviewImage = onOpenReviewImage,
                    onTaskAction = onTaskAction,
                    modifier = taskListMotion().handBackSlideIn(task.handedBackAt).todaySettleIn(settleIn, settleIndex),
                )
            } else if (expandedTaskId == task.id && expandedTaskContent != null) {
                expandedTaskContent(task, positions[index], taskListMotion(dimsForInlineEdit = false).todaySettleIn(settleIn, settleIndex))
            } else {
                TaskCardRow(
                    task = task,
                    position = positions[index],
                    completeTitle = completeTitle,
                    canComplete = canComplete,
                    todayTitle = todayTitle,
                    todayTint = todayTint,
                    fadedTitle = fadedTitle,
                    showTodayIndicator = showTodayIndicator,
                    showFadedIndicator = showFadedIndicator,
                    isDark = isDark,
                    hasActiveTexture = hasActiveTexture,
                    onComplete = onComplete,
                    onOpenTask = onOpenTask,
                    onOpenSubtitle = onOpenGroupTarget,
                    rowMenuGroups = rowMenuGroups,
                    rowMenuAccessibilityLabel = rowMenuAccessibilityLabel,
                    selection = selection,
                    onTaskAction = onTaskAction,
                    canReorder = canReorder || (canDragToAgenda && !task.isCompleted && !task.isCancelled && !task.isProposal),
                    orderedDragIds = orderedDragIds,
                    dropModifier = taskListMotion()
                        .todaySettleIn(settleIn, settleIndex)
                        .magicPlusRowDrop(
                            id = "mp-$keyPrefix-${task.id}",
                            enabled = onDropRow != null && task.leave == null,
                            onDrop = { before -> onDropRow?.invoke(index, before) },
                        )
                        .taskReorderRowDrop(
                            id = "reorder-$keyPrefix-${task.id}",
                            taskId = task.id,
                            enabled = canReorder && reorderBetweenRows && onReorderRow != null && task.leave == null,
                            onDrop = { ids, before -> onReorderRow?.invoke(ids, index, before) },
                        ),
                )
            }
        }
        if (runStart == personsTurnEnd) afterPersonsTurn?.invoke(this)
    }
}

/** A row of a Review group that waits on the person ([ReviewGroupIds.BADGE]). */
private fun TaskListItem.isPersonsTurn(): Boolean = group?.key?.substringAfterLast(':') in ReviewGroupIds.BADGE

/** The Review row of each offer this build can read (ADR 0098, docs/REVIEW_SPEC.md §2.3). */
private fun levelOfferRows(offers: List<LevelOffer>, copy: AgentAccessCopy): List<Pair<LevelOffer, TaskListItem>> =
    offers.mapNotNull { offer ->
        val lines = copy.offerLines(offer) ?: return@mapNotNull null
        offer to TaskListItem(
            id = offer.id,
            title = lines.record,
            reviewRow = ReviewRowContent(
                context = lines.next,
                meta = lines.now,
                contextMaxLines = LEVEL_OFFER_CONTEXT_LINES,
                showsActions = true,
                opens = false,
            ),
        )
    }

/** Room for the whole meaning of the level, which is what the person allows. */
private const val LEVEL_OFFER_CONTEXT_LINES = 4

/** Review ▸ Agent access: one row per offer, with Allow and Not now. */
private fun LazyListScope.levelOfferGroup(
    rows: List<Pair<LevelOffer, TaskListItem>>,
    copy: AgentAccessOfferCopy,
    completeTitle: String,
    isDark: Boolean,
    hasActiveTexture: Boolean,
    onAnswer: (LevelOffer, Boolean) -> Unit,
) {
    item(key = "level-offer-header") {
        TaskGroupHeaderRow(
            header = TaskGroupHeader(key = "level-offers", title = copy.title, detail = copy.detail),
            modifier = taskListMotion(),
        )
    }
    itemsIndexed(rows, key = { _, (offer, _) -> "level-offer:${offer.id}" }) { index, (offer, row) ->
        ReviewTaskCardRow(
            task = row,
            position = cardPosition(index, rows.size),
            completeTitle = completeTitle,
            canComplete = false,
            acceptTitle = copy.allow,
            sendBackTitle = copy.dismiss,
            isDark = isDark,
            hasActiveTexture = hasActiveTexture,
            rowMenuGroups = emptyList(),
            rowMenuAccessibilityLabel = "",
            selection = TaskSelection(),
            onOpenTask = {},
            onComplete = {},
            onAccept = { onAnswer(offer, true) },
            onSendBack = { onAnswer(offer, false) },
            onTaskAction = { _, _ -> },
            modifier = taskListMotion(),
        )
    }
}

/**
 * Single read-only calendar agenda row framed inside a glass card slice (Today & Upcoming).
 * Same height and title type as a task row (`TaskRowChrome`: 10.dp padding, the 30.dp
 * checkbox band, 16/21 sp title), mz 2026-12-10. A tap opens the event in the calendar
 * app; an ended event strikes through like a done task.
 */
@Composable
private fun CalendarAgendaCardRow(
    event: CalendarAgendaRow,
    position: TaskCardPosition,
    isDark: Boolean,
    hasActiveTexture: Boolean,
    nowMillis: Long,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val ended = event.hasEnded(nowMillis)
    TaskCardSlice(
        position = position,
        isSelected = false,
        isDark = isDark,
        hasActiveTexture = hasActiveTexture,
        modifier = modifier,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = TaskCardMetrics.ContentInset, vertical = 10.dp)
                .heightIn(min = 30.dp),
        ) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.width(TaskCardMetrics.LeadingColumnWidth + 14.dp),
            ) {
                if (event.timeLabel != null) {
                    Text(
                        text = event.timeLabel,
                        style = TextStyle(
                            fontSize = 12.sp,
                            lineHeight = 14.sp,
                            fontFeatureSettings = "tnum",
                        ),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                    )
                }
            }
            Spacer(modifier = Modifier.width(6.dp))
            Text(
                text = event.title,
                style = MaterialTheme.typography.bodyLarge.copy(
                    fontSize = 16.sp,
                    lineHeight = 21.sp,
                    textDecoration = if (ended) TextDecoration.LineThrough else TextDecoration.None,
                ),
                color = if (event.isAllDay || ended) {
                    MaterialTheme.colorScheme.onSurfaceVariant
                } else {
                    MaterialTheme.colorScheme.onSurface
                },
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).alpha(if (ended) 0.5f else 1f),
            )
        }
    }
}

/** Splits [tasks] into contiguous runs sharing the same group key and computes each row's card slice position. */
fun computeCardPositions(tasks: List<TaskListItem>): List<TaskCardPosition> {
    if (tasks.isEmpty()) return emptyList()
    val result = ArrayList<TaskCardPosition>(tasks.size)
    var runStart = 0
    while (runStart < tasks.size) {
        val runKey = tasks[runStart].resolvedGroup()?.key
        var runEnd = runStart + 1
        while (runEnd < tasks.size && tasks[runEnd].resolvedGroup()?.key == runKey) {
            runEnd += 1
        }
        val runSize = runEnd - runStart
        for (offset in 0 until runSize) {
            result += cardPosition(offset, runSize)
        }
        runStart = runEnd
    }
    return result
}

@Composable
fun TaskRowActionsMenu(
    groups: List<List<TaskRowMenuAction>>,
    accessibilityLabel: String,
    expanded: Boolean,
    onExpandedChange: (Boolean) -> Unit,
    onAction: (String) -> Unit,
) {
    Column {
        IconButton(
            onClick = { onExpandedChange(true) },
            modifier = Modifier.semantics { contentDescription = accessibilityLabel },
        ) {
            MoreDotsGlyph(tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { onExpandedChange(false) }) {
            groups.forEachIndexed { index, group ->
                if (index > 0) HorizontalDivider()
                // A submenu's actions list in place: this plain menu has no second level.
                group.flatMap { it.submenu?.flatten() ?: listOf(it) }.forEach { action ->
                    DropdownMenuItem(
                        text = {
                            Text(
                                text = action.title,
                                color = if (action.isDestructive) MaterialTheme.colorScheme.error
                                else MaterialTheme.colorScheme.onSurface,
                            )
                        },
                        onClick = {
                            onExpandedChange(false)
                            onAction(action.id)
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun DecisionHistory(
    load: suspend (Long?) -> List<app.septena.core.ReviewDecision>,
    open: (String) -> Unit,
    language: String,
    onReopenAutoVerified: (suspend (String) -> Unit)? = null,
) {
    fun copy(key: String) = app.septena.core.RegistryCatalog.decisionHistoryText(key, language)
    var expanded by remember { mutableStateOf(false) }
    var rows by remember { mutableStateOf(emptyList<app.septena.core.ReviewDecision>()) }
    var loading by remember { mutableStateOf(false) }
    var more by remember { mutableStateOf(true) }
    var failed by remember { mutableStateOf(false) }
    var reopeningIds by remember { mutableStateOf(emptySet<String>()) }
    var reopenedIds by remember { mutableStateOf(emptySet<String>()) }
    var reopenError by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    fun fetch() {
        if (loading) return
        loading = true
        failed = false
        scope.launch {
            try {
                val page = load(rows.lastOrNull()?.rev)
                rows = rows + page
                more = page.size == 50
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failed = true
            } finally {
                loading = false
            }
        }
    }
    fun reopen(taskId: String) {
        val action = onReopenAutoVerified ?: return
        if (taskId in reopeningIds) return
        reopeningIds = reopeningIds + taskId
        reopenError = null
        scope.launch {
            try {
                action(taskId)
                reopenedIds = reopenedIds + taskId
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (err: Exception) {
                reopenError = err.message ?: copy("retry")
            } finally {
                reopeningIds = reopeningIds - taskId
            }
        }
    }
    Column(Modifier.fillMaxWidth()) {
        androidx.compose.material3.TextButton(onClick = {
            expanded = !expanded
            if (expanded && rows.isEmpty()) fetch()
        }) { Text(copy("title")) }
        if (expanded) {
            reopenError?.let { msg ->
                Text(msg, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
            }
            val autoRows = rows.filter { it.kind == "auto_verified" }
            val humanRows = rows.filter { it.kind != "auto_verified" }
            if (autoRows.isNotEmpty()) {
                Text(copy("autoVerified"), style = MaterialTheme.typography.labelLarge)
                autoRows.forEach { row ->
                    DecisionHistoryRow(
                        row = row,
                        copy = ::copy,
                        open = open,
                        reopening = row.id in reopeningIds,
                        reopened = row.reopened || row.id in reopenedIds,
                        onReopen = if (onReopenAutoVerified != null) { { reopen(row.id) } } else null,
                    )
                }
            }
            if (humanRows.isNotEmpty()) {
                if (autoRows.isNotEmpty()) {
                    Text(copy("title"), style = MaterialTheme.typography.labelLarge)
                }
                humanRows.forEach { row ->
                    DecisionHistoryRow(
                        row = row,
                        copy = ::copy,
                        open = open,
                        reopening = false,
                        reopened = false,
                        onReopen = null,
                    )
                }
            }
            if (loading) Text("…")
            else if (more || failed) androidx.compose.material3.TextButton(onClick = { fetch() }) {
                Text(if (failed) copy("retry") else copy("more"))
            } else if (rows.isEmpty()) Text(copy("empty"))
        }
    }
}

@Composable
private fun DecisionHistoryRow(
    row: app.septena.core.ReviewDecision,
    copy: (String) -> String,
    open: (String) -> Unit,
    reopening: Boolean,
    reopened: Boolean,
    onReopen: (() -> Unit)?,
) {
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        androidx.compose.material3.TextButton(onClick = { open(row.id) }) {
            Column(Modifier.fillMaxWidth()) {
                Text(row.at.take(10) + " · " + row.title, style = MaterialTheme.typography.labelMedium)
                if (row.title != row.request) Text(row.request)
                val label = when (row.kind) {
                    "accepted" -> copy("accepted")
                    "returned" -> copy("returned")
                    "auto_verified" -> copy("autoVerified")
                    else -> row.outcome
                }
                Text(label, style = MaterialTheme.typography.titleSmall)
            }
        }
        if (row.kind == "auto_verified") {
            row.receipt?.let { receipt ->
                Column(Modifier.fillMaxWidth().padding(start = 12.dp, bottom = 4.dp)) {
                    Text("${copy("receiptProducer")}: ${receipt.producer}", style = MaterialTheme.typography.bodySmall)
                    Text("${copy("receiptVerifier")}: ${receipt.verifier}", style = MaterialTheme.typography.bodySmall)
                    Text("${copy("receiptCheck")}: ${receipt.check}", style = MaterialTheme.typography.bodySmall)
                    Text("${copy("receiptEvidence")}: ${receipt.evidence}", style = MaterialTheme.typography.bodySmall)
                    Text("${copy("receiptRollback")}: ${receipt.rollback}", style = MaterialTheme.typography.bodySmall)
                }
            }
            val withinWindow = row.reopenable && (row.receipt?.isWithinReopenWindow() ?: true)
            if (reopened) {
                Text(copy("reopened"), style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(start = 12.dp))
            } else if (withinWindow && onReopen != null) {
                androidx.compose.material3.OutlinedButton(
                    onClick = onReopen,
                    enabled = !reopening,
                    modifier = Modifier.padding(start = 12.dp),
                ) {
                    Text(copy("reopen"))
                }
            } else {
                Text(copy("reopenExpired"), style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(start = 12.dp))
            }
        }
    }
}
