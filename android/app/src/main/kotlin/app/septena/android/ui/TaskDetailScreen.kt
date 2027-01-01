package app.septena.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.core.JsonValue
import app.septena.core.NotesBase
import app.septena.core.OrdinalWeekday
import app.septena.core.RecurrenceRule
import app.septena.core.RegistryCatalog
import app.septena.core.StructureOrder
import app.septena.core.SyncRecord
import app.septena.core.TaskConversation
import app.septena.core.TaskPageBlockKinds
import app.septena.core.TaskPageDepths
import app.septena.core.TaskProvenance
import app.septena.core.TaskTimeSlot
import app.septena.core.WireTimestamp
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntities
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.generated.RegistryTaskPageBlockIds
import app.septena.core.stringValue
import app.septena.ui.FencedCodeBlocksStrip
import app.septena.ui.NotesStepFocus
import app.septena.ui.AgentSparkleBubbleGlyph
import app.septena.ui.BellSmallGlyph
import app.septena.ui.CalendarSmallGlyph
import app.septena.ui.CheckmarkGlyph
import app.septena.ui.ChevronDownGlyph
import app.septena.ui.ChevronLeftGlyph
import app.septena.ui.ChevronRightGlyph
import app.septena.ui.CloseSmallGlyph
import app.septena.ui.DeadlineFlagGlyph
import app.septena.ui.DoGlyph
import app.septena.ui.DoShowListGlyph
import app.septena.ui.PlusSmallGlyph
import app.septena.ui.RepeatSmallGlyph
import app.septena.ui.SeptenaGlyph
import app.septena.ui.SeptenaIconKind
import app.septena.ui.projectIconKind
import app.septena.ui.SeptenaTaskCheckbox
import app.septena.ui.StarGlyph
import app.septena.ui.TagSmallGlyph
import app.septena.ui.TaskCardMetrics
import app.septena.ui.TaskCardPosition
import app.septena.ui.TaskCardSlice
import app.septena.ui.cardPosition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import app.septena.core.generated.RegistrySymbolMotion
import app.septena.ui.symbolMotion

internal data class DetailListItem(
    val id: String,
    val title: String,
    val parentAreaId: String? = null,
    /** A checklist project draws the dashed checklist ring ([projectIconKind], #1061). */
    val isChecklist: Boolean = false,
)

internal data class ChecklistLine(
    val id: String,
    val title: String,
    val checked: Boolean,
    val position: Double,
)

internal data class TagLine(val id: String, val name: String)

internal data class TaskDetailData(
    val task: SyncRecord,
    val areas: List<DetailListItem>,
    val projects: List<DetailListItem>,
    val checklist: List<ChecklistLine>,
    val tags: List<TagLine>,
    val attachmentCount: Int = 0,
    /** The task's conversation hands it to the user for review (`needs_verify`). */
    val needsReview: Boolean = false,
    /** An agent asks and waits for the answer: the task opens as the Answer page (ADR 0071). */
    val hasOpenQuestion: Boolean = false,
    /** The task's conversation has started: the quick view shows it (`inlineWhenStarted`). */
    val conversationStarted: Boolean = false,
    /** Shared project metadata for the task's project, if shared. */
    val projectShare: app.septena.core.ProjectShare? = null,
)

internal data class RepeatUnitOption(val value: String, val title: String)
internal data class RepeatChoice(val value: Int, val title: String, val shortTitle: String? = null)

internal val CHECKLIST_TITLE_MAX_LENGTH = RegistryEntities.all
    .getValue(RegistryEntityNames.CHECKLIST_ITEM)
    .columns
    .getValue(RegistryEntityFields.ChecklistItem.TITLE)
    .max ?: RegistryEntityLimits.TITLE_MAX

private val SUPPORTED_DETAIL_ATTRIBUTES = setOf(
    RegistryTaskAttributeIds.WHEN,
    RegistryTaskAttributeIds.DEADLINE,
    RegistryTaskAttributeIds.REMINDER,
    RegistryTaskAttributeIds.LIST,
    RegistryTaskAttributeIds.TAGS,
    RegistryTaskAttributeIds.REPEAT,
)

/** What the Do screen knows about the task it draws around. */
class DoPageTask(
    val durationMinutes: Int?,
    val isOpen: Boolean,
    val canWrite: Boolean,
    /** The title of the first open checklist step, in checklist order. Null when every step is checked or there is none. */
    val firstOpenStep: String?,
    /** The task has a checklist, open steps or not. */
    val hasChecklist: Boolean,
    /** Checks the first open step. */
    val checkFirstStep: () -> Unit,
    /** Adds a checklist step at the end. */
    val addStep: (String) -> Unit,
)

/**
 * The Do screen (docs/DO_SPEC.md §4, #604 and #1509) is the task page with
 * these parts around the title. Focused, it shows no task page block. Details
 * opens, in place and animated, the blocks `detailsBlocks` names, in that
 * order, drawn by this page's own renderers. The page keeps the one save path.
 */
class DoPage(
    val showListTitle: String,
    val actions: @Composable RowScope.() -> Unit,
    /** Under the title: the Details control, the time and the lengths. */
    val belowTitle: @Composable (DoPageTask) -> Unit,
    /** The details show (`do.toggleDetails`); closed each time a Do starts. */
    val detailsOpen: Boolean,
    /** The task page block kinds of the details, in order (`doing.screen.details.blocks`). */
    val detailsBlocks: List<String>,
    /** First in the details: where the user stopped, or the count. */
    val detailsLead: @Composable () -> Unit,
    /** In place of the checklist when the task has none: one line for a first step. */
    val firstStep: @Composable (DoPageTask) -> Unit,
    /** Each exit calls `save` first, so typed text is never lost. */
    val exits: @Composable (save: (then: () -> Unit) -> Unit) -> Unit,
)

/**
 * The task page blocks, or on the Do screen its details: in place, and only
 * while open. They expand and fade in and out (animate, never teleport).
 */
@Composable
private fun ColumnScope.DoDetailsGate(doPage: DoPage?, content: @Composable ColumnScope.() -> Unit) {
    if (doPage == null) {
        content()
        return
    }
    // surface-part: doing.detailsBlocks (the task page blocks below, in the details)
    AnimatedVisibility(
        visible = doPage.detailsOpen,
        enter = expandVertically() + fadeIn(),
        exit = shrinkVertically() + fadeOut(),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            doPage.detailsLead()
            content()
        }
    }
}

/** Standalone task-detail surface styled with iOS-aligned translucent glass cards. */
@Composable
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
fun TaskDetailScreen(
    graph: AndroidAppGraph,
    taskId: String,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    initialAttribute: String? = null,
    onOpenTask: (String) -> Unit = {},
    openSendBackInitially: Boolean = false,
    doPage: DoPage? = null,
    /** A starter task's button (#938): opens Settings on this page id. */
    onOpenSettingsPage: ((String) -> Unit)? = null,
) {
    val languageTag = LocalConfiguration.current.locales[0].toLanguageTag()
    val isDark = LocalSeptenaDarkTheme.current
    val hasActiveTexture = LocalAppearance.current.hasActiveTexture
    val labels = remember(languageTag) { TaskDetailLabels.fromRegistry(languageTag) }
    val attributes = remember(languageTag) { RegistryCatalog.taskAttributes(languageTag) }
    val dataVersion by graph.sync.dataVersion.collectAsStateWithLifecycle()
    val signedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val haptics = rememberSeptenaHaptics()
    val checklistDrafts = remember(taskId) { mutableStateMapOf<String, String>() }
    var focusedChecklistId by remember(taskId) { mutableStateOf<String?>(null) }

    var data by remember(taskId) { mutableStateOf<TaskDetailData?>(null) }
    var hasLoaded by remember(taskId) { mutableStateOf(false) }
    var titleDraft by remember(taskId) { mutableStateOf("") }
    var notesDraft by remember(taskId) { mutableStateOf("") }
    val stepFocus = remember(taskId) { NotesStepFocus() }
    // What the drafts were loaded from: an edit another member made meanwhile is not a change here.
    var titleBase by remember(taskId) { mutableStateOf("") }
    var notesBase by remember(taskId) { mutableStateOf("") }
    var textIsDirty by remember(taskId) { mutableStateOf(false) }
    var pendingRescheduleDay by remember(taskId) { mutableStateOf<String?>(null) }
    var saving by remember(taskId) { mutableStateOf(false) }
    var saveFailed by remember(taskId) { mutableStateOf(false) }
    // The attribute whose picker is folded open in its row on the page. One at a time.
    var openPicker by remember(taskId, initialAttribute) { mutableStateOf(initialAttribute) }
    var tagFilterDraft by remember(taskId) { mutableStateOf("") }
    var showAddReferenceDialog by remember(taskId) { mutableStateOf(false) }
    var doTitleEditing by remember(taskId) { mutableStateOf(false) }
    var waitingSheetOpen by remember(taskId) { mutableStateOf(false) }
    var assignDialogOpen by remember(taskId) { mutableStateOf(false) }
    // The Answer page (docs/AGENT_QUESTIONS_SPEC.md §2): a task opened with an open question stays
    // at the review depth after the answer, until Edit Task. A row action that opens an attribute
    // (When…, Tags…) goes to the full page.
    var answerPage by remember(taskId) { mutableStateOf(false) }
    var editTaskChosen by remember(taskId, initialAttribute) { mutableStateOf(initialAttribute != null) }
    var answerMenuOpen by remember(taskId) { mutableStateOf(false) }

    LaunchedEffect(graph, taskId, dataVersion) {
        val loaded = withContext(Dispatchers.IO) { loadTaskDetail(graph, taskId) }
        data = loaded
        hasLoaded = true
        if (loaded?.hasOpenQuestion == true) answerPage = true
        if (loaded != null && !textIsDirty) {
            titleDraft = loaded.task.fields[RegistryEntityFields.Task.TITLE].stringValue().orEmpty()
            notesDraft = loaded.task.fields[RegistryEntityFields.Task.NOTES].stringValue().orEmpty()
            titleBase = titleDraft
            notesBase = notesDraft
        }
        if (loaded != null) {
            loaded.checklist.forEach { item ->
                if (item.id != focusedChecklistId) checklistDrafts[item.id] = item.title
            }
            checklistDrafts.keys.retainAll(loaded.checklist.map(ChecklistLine::id).toSet())
        }
    }

    // Opening a faded task keeps it, once per visit: a rotation after Undo must not keep it again.
    var keptOnOpen by rememberSaveable(taskId) { mutableStateOf(false) }
    LaunchedEffect(graph, taskId) {
        if (keptOnOpen) return@LaunchedEffect
        keptOnOpen = true
        val kept = withContext(Dispatchers.IO) { runCatching { graph.keepFadedOnOpen(taskId) }.getOrDefault(false) }
        if (kept) {
            graph.sync.noteLocalChange()
            graph.sync.requestSync()
        }
    }

    suspend fun saveTextFields(): Boolean {
        val current = data ?: return false
        if (current.task.deletedAt != null) {
            textIsDirty = false
            return true
        }
        val title = titleDraft.trim()
        if (title.isEmpty()) {
            saveFailed = true
            return false
        }
        val currentTitle = current.task.fields[RegistryEntityFields.Task.TITLE].stringValue().orEmpty()
        val currentNotes = current.task.fields[RegistryEntityFields.Task.NOTES].stringValue().orEmpty()
        val notes = notesDraft.trim()
        val titleChanged = title != currentTitle && title != titleBase.trim()
        val notesChanged = notes != currentNotes && notes != notesBase.trim()
        if (!titleChanged && !notesChanged) {
            textIsDirty = false
            saveFailed = false
            return true
        }
        val changes = buildMap<String, JsonValue> {
            if (titleChanged) put(RegistryEntityFields.Task.TITLE, JsonValue.StringValue(title))
            if (notesChanged) put(RegistryEntityFields.Task.NOTES, JsonValue.stringOrNull(notes.ifEmpty { null }))
        }
        withContext(Dispatchers.IO) {
            graph.captureTaskEdit(taskId) {
                check(
                    graph.taskMutator.updateFields(
                        taskId, changes, notesBase = NotesBase(notesBase.ifEmpty { null }),
                    ) != null,
                )
            }
        }
        titleBase = title
        notesBase = notes
        textIsDirty = false
        saveFailed = false
        graph.sync.noteLocalChange()
        graph.sync.requestSync()
        return true
    }

    fun saveThen(then: () -> Unit) {
        if (data == null) return then()
        if (saving) return
        scope.launch {
            saving = true
            val saved = runCatching { saveTextFields() }.getOrElse { false }
            saving = false
            if (saved) then() else saveFailed = true
        }
    }

    fun handleBack() = saveThen(onBack)

    if (doPage != null) {
        // Another device can end the Do while the user types here.
        DisposableEffect(taskId) {
            onDispose { if (textIsDirty) graph.launch { saveTextFields() } }
        }
    }

    BackHandler(enabled = true, onBack = ::handleBack)

    val taskFields = data?.task?.fields.orEmpty()
    val deleted = data?.task?.deletedAt != null
    val status = taskFields[RegistryEntityFields.Task.STATUS].stringValue()
    val isCompleted = status == RegistryEntityEnums.TaskStatus.DONE ||
        status == RegistryEntityEnums.TaskStatus.CHECKLIST_CHECKED
    val isStarred = taskFields[RegistryEntityFields.Task.STARRED].booleanValue() == true
    val scheduled = taskFields[RegistryEntityFields.Task.SCHEDULED].stringValue()
    val isToday = taskFields[RegistryEntityFields.Task.TODAY].booleanValue() == true
    val startTime = taskFields[RegistryEntityFields.Task.START_TIME].stringValue()
    val durationMinutes = taskFields[RegistryEntityFields.Task.DURATION_MINUTES].longValue()?.toInt()
    val timeSlotText = TaskTimeSlot.format(startTime, durationMinutes)
    val whenDateText = when {
        isToday -> RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag).orEmpty()
        scheduled != null -> formatDay(scheduled, languageTag)
        else -> null
    }
    val whenValue = when {
        whenDateText != null && timeSlotText != null -> "$whenDateText · $timeSlotText"
        whenDateText != null -> whenDateText
        timeSlotText != null -> timeSlotText
        else -> labels.noDate
    }
    val whenIsSet = whenDateText != null || timeSlotText != null
    val deadline = taskFields[RegistryEntityFields.Task.DEADLINE].stringValue()
    val todayDate = graph.clock.today(graph.clock.now())
    val deadlineIsOverdue = deadline?.let {
        runCatching { !LocalDate.parse(it.take(10)).isAfter(todayDate) }.getOrDefault(false)
    } ?: false
    val reminderAt = taskFields[RegistryEntityFields.Task.REMINDER_AT].stringValue()
    val reminderMode = taskFields[RegistryEntityFields.Task.REMINDER_MODE].stringValue()
    val reminderValue = reminderAt?.let {
        formatReminder(
            reminderAt = it,
            reminderMode = reminderMode,
            snoozedUntil = taskFields[RegistryEntityFields.Task.REMINDER_SNOOZED_UNTIL].stringValue(),
            today = todayDate,
            languageTag = languageTag,
        )
    } ?: labels.control(RegistryTaskDetail.Controls.REMINDER_NONE)
    val repeatUnit = taskFields[RegistryEntityFields.Task.RECURRENCE_UNIT].stringValue()
    val repeatMissed = taskFields[RegistryEntityFields.Task.RECURRENCE_MISSED].stringValue()
    val repeatInterval = taskFields[RegistryEntityFields.Task.RECURRENCE_INTERVAL].longValue() ?: 1L
    val repeatAfterCompletion = repeatUnit == null ||
        (taskFields[RegistryEntityFields.Task.RECURRENCE_AFTER_COMPLETION].booleanValue() ?: true)
    val recurrencePaused = taskFields[RegistryEntityFields.Task.RECURRENCE_PAUSED].booleanValue() == true
    val recurrenceWeekdays = ((taskFields[RegistryEntityFields.Task.RECURRENCE_WEEKDAYS] as? JsonValue.ArrayValue)
        ?.values.orEmpty()).mapNotNull { it.longValue()?.toInt() }.toSet()
    val recurrenceMonthDay = taskFields[RegistryEntityFields.Task.RECURRENCE_MONTH_DAY].longValue()?.toInt()
    val recurrenceOrdinal = (taskFields[RegistryEntityFields.Task.RECURRENCE_ORDINAL_WEEKDAY] as? JsonValue.ObjectValue)
        ?.let { fields ->
            val ordinal = fields.fields["ordinal"].longValue()?.toInt() ?: return@let null
            val weekday = fields.fields["weekday"].longValue()?.toInt() ?: return@let null
            ordinal to weekday
        }
    val selectedProjectId = taskFields[RegistryEntityFields.Task.PROJECT].stringValue()
    val selectedProject = data?.projects?.firstOrNull { it.id == selectedProjectId }
    val selectedAreaId = taskFields[RegistryEntityFields.Task.AREA].stringValue()
        ?: selectedProject?.parentAreaId
    val selectedArea = data?.areas?.firstOrNull { it.id == selectedAreaId }
    val saveAction = RegistryCatalog.actionTitle(RegistryActionIds.TASK_DETAIL_SAVE, languageTag = languageTag).orEmpty()
    val completeAction = toggleCompleteLabel(selectedProject?.isChecklist == true, isCompleted, languageTag)
    val starAction = RegistryCatalog.actionTitle(
        RegistryActionIds.TASK_TOGGLE_STAR,
        field = if (isStarred) "removeTitle" else "addTitle",
        languageTag = languageTag,
    ).orEmpty()
    val repeatPauseAction = RegistryCatalog.actionTitle(
        RegistryActionIds.TASK_PAUSE_RESUME_REPEAT,
        field = if (recurrencePaused) "activeTitle" else "title",
        languageTag = languageTag,
    ).orEmpty()
    val addChecklistAction = RegistryCatalog.actionTitle(
        RegistryActionIds.TASK_ADD_CHECKLIST_ITEM,
        languageTag = languageTag,
    ).orEmpty()
    val toggleChecklistAction = RegistryCatalog.actionTitle(
        RegistryActionIds.TASK_TOGGLE_CHECKLIST_ITEM,
        languageTag = languageTag,
    ).orEmpty()
    val deleteChecklistAction = RegistryCatalog.actionTitle(
        RegistryActionIds.TASK_DELETE_CHECKLIST_ITEM,
        languageTag = languageTag,
    ).orEmpty()
    val savedTask = data?.task
    val canEdit = savedTask != null && !deleted && !saving
    val isTaskOpen = status == RegistryEntityEnums.TaskStatus.OPEN && !deleted
    val isReviewDepth = isTaskOpen && !editTaskChosen && (data?.needsReview == true || answerPage)
    val isDoPage = doPage != null
    val pageBlocks = remember(languageTag, isReviewDepth, isDoPage) {
        RegistryCatalog.taskPageBlocks(
            if (isReviewDepth && !isDoPage) TaskPageDepths.REVIEW else TaskPageDepths.PAGE,
            languageTag = languageTag,
        ).let { blocks ->
            val order = doPage?.detailsBlocks ?: return@let blocks
            blocks.filter { it.kind in order }.sortedBy { order.indexOf(it.kind) }
        }
    }
    val doAction = RegistryCatalog.actionTitle(RegistryActionIds.TASK_DO, languageTag = languageTag).orEmpty()
    // Do starts work the person does; it never answers an agent (spec §2).
    val offersDo = !isDoPage && isTaskOpen && graph.doing.isAvailable && !isReviewDepth &&
        data?.hasOpenQuestion != true && data?.needsReview != true &&
        taskFields[RegistryEntityFields.Task.KIND].stringValue() != RegistryEntityEnums.TaskKind.HEADING
    val repeatSummary = labels.repeatUnits.firstOrNull { it.value == repeatUnit }?.title?.let { unitTitle ->
        if (repeatInterval > 1L) "$repeatInterval × $unitTitle" else unitTitle
    }
    val listValue = listOfNotNull(selectedArea?.title, selectedProject?.title)
        .joinToString(" · ")
        .ifEmpty { labels.noArea }
    val listIsSet = selectedArea != null || selectedProject != null
    val conversationBlock = pageBlocks.firstOrNull { it.kind == TaskPageBlockKinds.CONVERSATION }
    val conversationInAttributes = conversationBlock != null &&
        pageBlocks.any { it.kind == TaskPageBlockKinds.ATTRIBUTES }
    // At the review depth the conversation leads (`leadsAt`): the question or the review prompt
    // comes right after the header, and the rest of the conversation stays at the block's place.
    val promptLeads = isReviewDepth && !isDoPage && conversationBlock?.leads(TaskPageDepths.REVIEW) == true &&
        (data?.hasOpenQuestion == true || data?.needsReview == true)
    // The review depth has no edit chrome: the title and notes read only, and empty notes hide.
    val answerChrome = isReviewDepth && !isDoPage
    val textEditable = canEdit && !answerChrome
    val notesShown = !answerChrome || notesDraft.isNotBlank()
    val promptCopy = RegistryCatalog.surface(RegistryTaskPageBlockIds.TASK_PAGE_CONVERSATION)?.fields
    val editTaskTitle = registryText(promptCopy?.get("editTaskTitle").stringValue(), languageTag)
    val discussHeading = attributes.firstOrNull { it.id == RegistryTaskAttributeIds.DISCUSS }?.label
        ?: conversationBlock?.let { RegistryCatalog.taskPageBlockHeading(it, languageTag) }

    /** Runs one user gesture that records its own undo step. */
    fun save(gesture: suspend () -> Unit) {
        if (!canEdit) return
        scope.launch {
            saving = true
            saveFailed = false
            runCatching {
                withContext(Dispatchers.IO) { gesture() }
            }.onSuccess {
                graph.sync.noteLocalChange()
                graph.sync.requestSync()
            }.onFailure {
                saveFailed = true
            }
            saving = false
        }
    }

    // A discrete field write (star, When, deadline, move, tags) is a commit (docs/HAPTICS_SPEC.md §2).
    fun write(block: suspend () -> Unit) {
        if (canEdit) {
            haptics.commit()
        }
        save { graph.captureTaskEdit(taskId, mutation = block) }
    }

    /** A checklist edit: the task row does not change, and Android has no undo for it. */
    fun writeChecklist(block: suspend () -> Unit) = save {
        block()
        graph.touchTask(taskId)
    }

    fun toggleComplete() {
        if (!canEdit) return
        if (isCompleted) {
            // `reopen` gives a checked Checklist row the core reopen patch (#860). No haptic, as on Apple.
            save { graph.captureTaskEdit(taskId) { check(graph.taskMutator.reopen(taskId) != null) } }
        } else {
            haptics.play(completionPattern(isToday = isToday, clearedToday = false))
            save { check(graph.completeTaskSettling(taskId)) }
        }
    }

    fun toggleStarred() {
        write { check(graph.taskMutator.setStarred(taskId, !isStarred) != null) }
    }

    fun setWhen(
        day: String?,
        mode: app.septena.sharedcore.RescheduleMode = app.septena.sharedcore.RescheduleMode.MAKE_EXCEPTION,
    ) {
        write {
            check(graph.taskMutator.setWhen(taskId, day, mode) != null)
            // Scheduling is engagement: an agent proposal is accepted (as iOS).
            graph.taskMutator.acknowledge(taskId)
        }
    }

    pendingRescheduleDay?.let { day ->
        RescheduleFixedRepeatDialog(
            languageTag = languageTag,
            onPickMode = { mode ->
                pendingRescheduleDay = null
                setWhen(day, mode)
            },
            onDismiss = { pendingRescheduleDay = null },
        )
    }

    fun setTimeSlot(start: String?, duration: Int?) {
        val zone = start?.let { ZoneId.systemDefault().id }
        write { check(graph.taskMutator.setTimeSlot(taskId, start, duration?.toLong(), zone) != null) }
    }

    fun setDeadline(day: String?) {
        write { check(graph.taskMutator.setDeadline(taskId, day) != null) }
    }

    fun setReminder(reminderAt: String?, mode: String?) {
        write { check(graph.taskMutator.setReminder(taskId, reminderAt, mode) != null) }
    }

    fun setTag(tagId: String, selected: Boolean) {
        write {
            val currentTask = graph.taskStore.record(RegistryEntityNames.TASK, taskId)
                ?: error("Task is unavailable")
            val selectedIds = (currentTask.fields[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)
                ?.values?.mapNotNull { it.stringValue() }.orEmpty()
            val nextIds = if (selected) (selectedIds + tagId).distinct() else selectedIds - tagId
            check(graph.taskMutator.setTags(taskId, nextIds) != null)
        }
    }

    fun createAndAssignTag() {
        val name = tagFilterDraft.trim().take(RegistryEntityLimits.TAG_NAME_MAX.toInt())
        if (name.isEmpty()) return
        scope.launch {
            saving = true
            saveFailed = false
            runCatching {
                withContext(Dispatchers.IO) {
                    val existingTag = graph.taskStore.records(RegistryEntityNames.TAG)
                        .firstOrNull { record ->
                            record.deletedAt == null &&
                                record.fields[RegistryEntityFields.Tag.NAME].stringValue()
                                    ?.equals(name, ignoreCase = true) == true
                        }
                    val tag = existingTag ?: graph.registryEntityMutator.create(
                        RegistryEntityNames.TAG,
                        mapOf(RegistryEntityFields.Tag.NAME to JsonValue.StringValue(name)),
                    )
                    graph.captureTaskEdit(taskId) {
                        val currentTask = graph.taskStore.record(RegistryEntityNames.TASK, taskId)
                            ?: error("Task is unavailable")
                        val currentIds = (currentTask.fields[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)
                            ?.values?.mapNotNull { it.stringValue() }.orEmpty()
                        check(graph.taskMutator.setTags(taskId, (currentIds + tag.id).distinct()) != null)
                    }
                    tag.id
                }
            }.onSuccess {
                tagFilterDraft = ""
                graph.sync.noteLocalChange()
                graph.sync.requestSync()
            }.onFailure { saveFailed = true }
            saving = false
        }
    }

    fun openAttribute(attributeId: String) {
        if (openPicker == attributeId) {
            openPicker = null
        } else if (canEdit) {
            openPicker = attributeId
        }
    }

    fun setRepeat(
        unit: String?,
        interval: Long = repeatInterval,
        afterCompletion: Boolean = repeatAfterCompletion,
        weekdays: Set<Int> = recurrenceWeekdays,
        monthDay: Int? = recurrenceMonthDay,
        ordinalWeekday: Pair<Int, Int>? = recurrenceOrdinal,
        missed: String? = repeatMissed,
    ) {
        if (savedTask == null) return
        val rule = unit?.let {
            RecurrenceRule(
                unit = it,
                interval = interval.coerceIn(1L, 99L).toInt(),
                afterCompletion = afterCompletion,
                weekdays = weekdays.toList(),
                monthDay = monthDay,
                ordinalWeekday = ordinalWeekday?.let { (ordinal, weekday) -> OrdinalWeekday(ordinal, weekday) },
                missed = missed,
            )
        }
        write { check(graph.taskMutator.setRepeat(taskId, rule) != null) }
    }

    fun moveToArea(areaId: String?) {
        write {
            check(
                graph.taskMutator.updateFields(
                    taskId,
                    mapOf(
                        RegistryEntityFields.Task.AREA to JsonValue.stringOrNull(areaId),
                        RegistryEntityFields.Task.PROJECT to JsonValue.Null,
                    ),
                ) != null,
            )
        }
    }

    fun setRepeatPaused(paused: Boolean) {
        write {
            check(
                graph.taskMutator.updateFields(
                    taskId,
                    mapOf(RegistryEntityFields.Task.RECURRENCE_PAUSED to JsonValue.BooleanValue(paused)),
                ) != null,
            )
        }
    }

    fun startRepeat() {
        if (!canEdit) return
        setRepeat(repeatUnit ?: RegistryEntityEnums.RecurrenceUnit.WEEK)
        openPicker = RegistryTaskAttributeIds.REPEAT
    }

    fun stopRepeat() {
        if (openPicker == RegistryTaskAttributeIds.REPEAT) openPicker = null
        setRepeat(null)
    }

    fun moveToProject(projectId: String?) {
        write {
            check(
                graph.taskMutator.updateFields(
                    taskId,
                    mapOf(
                        RegistryEntityFields.Task.AREA to JsonValue.stringOrNull(if (projectId == null) selectedAreaId else null),
                        RegistryEntityFields.Task.PROJECT to JsonValue.stringOrNull(projectId),
                    ),
                ) != null,
            )
        }
    }

    fun saveChecklistTitle(item: ChecklistLine) {
        val title = checklistDrafts[item.id]?.trim().orEmpty()
        if (title == item.title) return
        writeChecklist {
            check(
                graph.registryEntityMutator.update(
                    RegistryEntityNames.CHECKLIST_ITEM,
                    item.id,
                    mapOf(RegistryEntityFields.ChecklistItem.TITLE to JsonValue.StringValue(title)),
                ) != null,
            )
        }
    }

    fun saveTaskText() {
        if (saving) return
        scope.launch {
            saving = true
            val result = runCatching { saveTextFields() }
            saveFailed = result.isFailure || result.getOrNull() == false
            saving = false
        }
    }

    val canvasBackground = if (isDark) {
        MaterialTheme.colorScheme.background
    } else {
        MaterialTheme.colorScheme.surfaceContainerLow
    }
    val accent = MaterialTheme.colorScheme.primary
    val todayGold = MaterialTheme.colorScheme.secondary
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant
    val overdueRed = app.septena.ui.overdueRed(isDark)

    if (waitingSheetOpen) {
        WaitingOnDialog(
            initialName = taskFields[RegistryEntityFields.Task.WAITING_ON].stringValue().orEmpty(),
            initialWhen = taskFields[RegistryEntityFields.Task.SCHEDULED].stringValue(),
            today = todayDate,
            languageTag = languageTag,
            onDismiss = { waitingSheetOpen = false },
            onConfirm = { name, checkBack ->
                waitingSheetOpen = false
                write { check(graph.taskMutator.setWaiting(taskId, name, checkBack, changesWhen = true) != null) }
            },
        )
    }

    if (assignDialogOpen) {
        AssignTaskDialog(
            graph = graph,
            taskId = taskId,
            title = RegistryCatalog.submenuTitle("task.row", "assign", languageTag).orEmpty(),
            languageTag = languageTag,
            onDismiss = { assignDialogOpen = false },
            onPick = { memberId ->
                assignDialogOpen = false
                write { check(graph.taskMutator.assign(taskId, memberId) != null) }
            },
        )
    }

    Box(modifier = modifier.fillMaxSize().background(canvasBackground)) {
        HeaderWashBackdrop()
        Scaffold(
            containerColor = Color.Transparent,
            topBar = {
                TopAppBar(
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = Color.Transparent,
                        scrolledContainerColor = Color.Transparent,
                    ),
                    title = {},
                    // surface-part: doing.showList (on the Do page; Back is BackHandler)
                    navigationIcon = {
                        IconButton(
                            onClick = ::handleBack,
                            enabled = !saving,
                            modifier = Modifier.semantics { contentDescription = doPage?.showListTitle ?: labels.back },
                        ) {
                            if (isDoPage) {
                                DoShowListGlyph(tint = MaterialTheme.colorScheme.onSurface)
                            } else {
                                ChevronLeftGlyph(tint = MaterialTheme.colorScheme.onSurface)
                            }
                        }
                    },
                    actions = {
                        doPage?.actions?.invoke(this)
                        if (offersDo) {
                            IconButton(
                                onClick = { saveThen { graph.doing.begin(taskId, onStarted = onBack) } },
                                enabled = canEdit,
                                modifier = Modifier.semantics { contentDescription = doAction },
                            ) {
                                DoGlyph(tint = MaterialTheme.colorScheme.onSurface, size = 21.dp)
                            }
                        }
                        if (savedTask != null && !deleted && !isDoPage) {
                            IconButton(
                                onClick = ::toggleStarred,
                                enabled = canEdit,
                                modifier = Modifier.semantics { contentDescription = starAction },
                            ) {
                                StarGlyph(
                                    filled = isStarred,
                                    tint = if (isStarred) todayGold else MaterialTheme.colorScheme.onSurface,
                                    size = 21.dp,
                                    modifier = Modifier.symbolMotion(
                                        RegistrySymbolMotion.STAR.kind,
                                        RegistrySymbolMotion.STAR.trigger,
                                        value = isStarred,
                                    ),
                                )
                            }
                        }
                        if (answerChrome && savedTask != null && !deleted) {
                            // The Answer page's ••• menu: Edit Task opens the full page.
                            Box {
                                IconButton(
                                    onClick = { answerMenuOpen = true },
                                    modifier = Modifier.semantics { contentDescription = editTaskTitle },
                                ) {
                                    MoreGlyph(tint = MaterialTheme.colorScheme.onSurface)
                                }
                                DropdownMenu(expanded = answerMenuOpen, onDismissRequest = { answerMenuOpen = false }) {
                                    DropdownMenuItem(
                                        text = { Text(editTaskTitle) },
                                        onClick = {
                                            answerMenuOpen = false
                                            editTaskChosen = true
                                        },
                                    )
                                }
                            }
                        }
                        if ((textIsDirty || saveFailed) && !answerChrome) {
                            TextButton(
                                onClick = ::saveTaskText,
                                enabled = data != null && !saving && titleDraft.isNotBlank(),
                            ) {
                                Text(saveAction, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    },
                )
            },
            bottomBar = { doPage?.exits?.invoke(::saveThen) },
        ) { padding ->
            if (!hasLoaded) {
                Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator()
                }
            } else if (data == null) {
                Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) {
                    Text(labels.taskUnavailable, color = mutedInk)
                }
            } else {
                Box(Modifier.fillMaxSize().padding(padding)) {
                    Column(
                        modifier = Modifier
                            .widthIn(max = 720.dp)
                            .fillMaxWidth()
                            .align(Alignment.TopCenter)
                            .verticalScroll(rememberScrollState())
                            .navigationBarsPadding()
                            .imePadding()
                            .padding(top = 4.dp, bottom = 48.dp),
                    ) {
                        val checklist = data?.checklist.orEmpty()
                        val firstOpen = checklist.firstOrNull { !it.checked }
                        val doPageTask = if (doPage == null) null else DoPageTask(
                            durationMinutes = durationMinutes,
                            isOpen = isTaskOpen,
                            canWrite = canEdit,
                            firstOpenStep = firstOpen?.title,
                            hasChecklist = checklist.isNotEmpty(),
                            checkFirstStep = {
                                if (firstOpen != null) {
                                    haptics.commit()
                                    val checkedAt = WireTimestamp.format(graph.clock.now())
                                    writeChecklist {
                                        check(
                                            graph.registryEntityMutator.update(
                                                RegistryEntityNames.CHECKLIST_ITEM,
                                                firstOpen.id,
                                                mapOf(
                                                    RegistryEntityFields.ChecklistItem.CHECKED to JsonValue.BooleanValue(true),
                                                    RegistryEntityFields.ChecklistItem.CHECKED_AT to JsonValue.StringValue(checkedAt),
                                                ),
                                            ) != null,
                                        )
                                    }
                                }
                            },
                            addStep = { title ->
                                val text = title.trim().take(CHECKLIST_TITLE_MAX_LENGTH.toInt())
                                if (text.isNotEmpty()) {
                                    val nextPosition = checklist.maxOfOrNull(ChecklistLine::position)?.plus(1.0) ?: 0.0
                                    writeChecklist {
                                        graph.registryEntityMutator.create(
                                            RegistryEntityNames.CHECKLIST_ITEM,
                                            mapOf(
                                                RegistryEntityFields.ChecklistItem.TASK_ID to JsonValue.StringValue(taskId),
                                                RegistryEntityFields.ChecklistItem.TITLE to JsonValue.StringValue(text),
                                                RegistryEntityFields.ChecklistItem.POSITION to JsonValue.DecimalValue(nextPosition),
                                            ),
                                        )
                                    }
                                }
                            },
                        )
                        if (doPage != null && doPageTask != null) {
                            // surface-part: doing.title
                            DoPageTitle(
                                title = titleDraft,
                                label = labels.field(RegistryTaskDetail.Fields.TITLE),
                                editing = doTitleEditing && canEdit,
                                onEdit = { doTitleEditing = true },
                                onTitleChange = {
                                    titleDraft = it.take(RegistryEntityLimits.TITLE_MAX.toInt())
                                    textIsDirty = true
                                    saveFailed = false
                                },
                            )
                            doPage.belowTitle(doPageTask)
                        }
                        DoDetailsGate(doPage) {
                        pageBlocks.forEachIndexed { blockIndex, block ->
                            val heading = RegistryCatalog.taskPageBlockHeading(block, languageTag)
                            val prevKind = pageBlocks.getOrNull(blockIndex - 1)?.kind
                            val nextKind = pageBlocks.getOrNull(blockIndex + 1)?.kind

                            when (block.kind) {
                                TaskPageBlockKinds.HEADER -> {
                                    val headerPosition = if (nextKind == TaskPageBlockKinds.NOTES && notesShown && !promptLeads) {
                                        TaskCardPosition.Top
                                    } else {
                                        TaskCardPosition.Solo
                                    }
                                    TaskCardSlice(
                                        position = headerPosition,
                                        isSelected = false,
                                        isDark = isDark,
                                        hasActiveTexture = hasActiveTexture,
                                    ) {
                                        Column(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .padding(
                                                    horizontal = TaskCardMetrics.ContentInset,
                                                    vertical = 12.dp,
                                                ),
                                        ) {
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                modifier = Modifier.fillMaxWidth(),
                                            ) {
                                                SeptenaTaskCheckbox(
                                                    checked = isCompleted,
                                                    enabled = canEdit,
                                                    accessibilityLabel = completeAction,
                                                    isDark = isDark,
                                                    onToggle = ::toggleComplete,
                                                )
                                                Spacer(modifier = Modifier.width(TaskCardMetrics.IconTextGap))
                                                Box(modifier = Modifier.weight(1f)) {
                                                    if (titleDraft.isEmpty()) {
                                                        Text(
                                                            text = labels.field(RegistryTaskDetail.Fields.TITLE),
                                                            fontSize = 19.sp,
                                                            lineHeight = 25.sp,
                                                            fontWeight = FontWeight.SemiBold,
                                                            color = mutedInk.copy(alpha = 0.55f),
                                                        )
                                                    }
                                                    BasicTextField(
                                                        value = titleDraft,
                                                        onValueChange = {
                                                            titleDraft = it.take(RegistryEntityLimits.TITLE_MAX.toInt())
                                                            textIsDirty = true
                                                            saveFailed = false
                                                        },
                                                        enabled = textEditable,
                                                        textStyle = MaterialTheme.typography.titleMedium.copy(
                                                            fontSize = 19.sp,
                                                            lineHeight = 25.sp,
                                                            fontWeight = FontWeight.SemiBold,
                                                            color = if (isCompleted) mutedInk else MaterialTheme.colorScheme.onSurface,
                                                            textDecoration = if (isCompleted) TextDecoration.LineThrough else TextDecoration.None,
                                                        ),
                                                        cursorBrush = SolidColor(accent),
                                                        maxLines = 4,
                                                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                                                        modifier = Modifier
                                                            .fillMaxWidth()
                                                            .semantics { contentDescription = labels.field(RegistryTaskDetail.Fields.TITLE) },
                                                    )
                                                }
                                            }

                                            // Waiting On… / Got It Back (docs/REVIEW_SPEC.md §6) + shared Assign To.
                                            if (isTaskOpen && !isDoPage) {
                                                val manualWaitingOn = taskFields[RegistryEntityFields.Task.WAITING_ON]
                                                    .stringValue()?.trim()?.takeIf(String::isNotEmpty)
                                                val share = data?.projectShare
                                                val assignedTo = taskFields[RegistryEntityFields.Task.ASSIGNED_TO].stringValue()
                                                val assignedBy = taskFields[RegistryEntityFields.Task.ASSIGNED_BY].stringValue()
                                                val assignedAt = taskFields[RegistryEntityFields.Task.ASSIGNED_AT].stringValue()
                                                val sharedWaitingOn = if (share != null && !assignedTo.isNullOrBlank() && assignedTo != share.me && assignedBy == share.me) {
                                                    share.member(assignedTo)?.name ?: assignedTo
                                                } else null
                                                val activeWaitingOn = manualWaitingOn ?: sharedWaitingOn
                                                val activeWaitingSince = if (manualWaitingOn != null) {
                                                    taskFields[RegistryEntityFields.Task.WAITING_SINCE].stringValue()
                                                } else assignedAt
                                                FlowRow(
                                                    verticalArrangement = Arrangement.Center,
                                                    modifier = Modifier.padding(
                                                        start = TaskCardMetrics.LeadingColumnWidth + TaskCardMetrics.IconTextGap,
                                                        top = 4.dp,
                                                    ),
                                                ) {
                                                    if (activeWaitingOn != null) {
                                                        Text(
                                                            text = WaitingCopy.label(
                                                                activeWaitingOn,
                                                                activeWaitingSince,
                                                                todayDate,
                                                                languageTag,
                                                            ),
                                                            fontSize = 13.sp,
                                                            color = mutedInk,
                                                            modifier = Modifier.align(Alignment.CenterVertically),
                                                        )
                                                    }
                                                    if (activeWaitingOn == null || manualWaitingOn != null) {
                                                        TextButton(onClick = { waitingSheetOpen = true }, enabled = canEdit) {
                                                            Text(
                                                                RegistryCatalog.actionTitle(
                                                                    RegistryActionIds.TASK_WAITING_ON,
                                                                    languageTag = languageTag,
                                                                ).orEmpty(),
                                                            )
                                                        }
                                                    }
                                                    if (activeWaitingOn != null) {
                                                        TextButton(
                                                            onClick = { write { check(graph.taskMutator.gotItBack(taskId) != null) } },
                                                            enabled = canEdit,
                                                        ) {
                                                            Text(
                                                                RegistryCatalog.actionTitle(
                                                                    RegistryActionIds.TASK_GOT_IT_BACK,
                                                                    languageTag = languageTag,
                                                                ).orEmpty(),
                                                            )
                                                        }
                                                    }
                                                    if (share != null) {
                                                        val assignLabel = when {
                                                            assignedTo.isNullOrBlank() ->
                                                                RegistryCatalog.submenuTitle("task.row", "assign", languageTag).orEmpty()
                                                            assignedTo == share.me -> sharingCopy(SharingCopy.you, languageTag)
                                                            else -> share.member(assignedTo)?.name
                                                                ?: RegistryCatalog.submenuTitle("task.row", "assign", languageTag).orEmpty()
                                                        }
                                                        TextButton(onClick = { assignDialogOpen = true }, enabled = canEdit) {
                                                            Text(assignLabel)
                                                        }
                                                    }
                                                }
                                            }

                                            if (isReviewDepth) {
                                                val reviewList = listOfNotNull(selectedArea?.title, selectedProject?.title)
                                                    .joinToString(" › ")
                                                if (reviewList.isNotEmpty()) {
                                                    Text(
                                                        text = reviewList,
                                                        fontSize = 13.sp,
                                                        color = mutedInk,
                                                        modifier = Modifier.padding(
                                                            start = TaskCardMetrics.LeadingColumnWidth + TaskCardMetrics.IconTextGap,
                                                            top = 4.dp,
                                                        ),
                                                    )
                                                }
                                            }
                                        }
                                    }

                                    if (saveFailed && pageBlocks.none { it.kind == TaskPageBlockKinds.NOTES }) {
                                        Text(
                                            text = labels.saveError,
                                            color = MaterialTheme.colorScheme.error,
                                            style = MaterialTheme.typography.bodySmall,
                                            modifier = Modifier.padding(horizontal = TaskCardMetrics.HeaderLeading, vertical = 4.dp),
                                        )
                                    }

                                    // The Answer page: the question card (or the review prompt) right after the header.
                                    if (promptLeads) {
                                        TaskCardSlice(
                                            position = TaskCardPosition.Solo,
                                            isSelected = false,
                                            isDark = isDark,
                                            hasActiveTexture = hasActiveTexture,
                                        ) {
                                            Box(modifier = Modifier.padding(14.dp)) {
                                                TaskConversationSection(
                                                    graph = graph,
                                                    taskId = taskId,
                                                    isTaskOpen = isTaskOpen,
                                                    canWrite = canEdit,
                                                    openSendBackInitially = openSendBackInitially,
                                                    part = ConversationPart.PROMPT,
                                                )
                                            }
                                        }
                                    }
                                }

                                TaskPageBlockKinds.NOTES -> if (notesShown) {
                                    val notesPosition = if (prevKind == TaskPageBlockKinds.HEADER && !promptLeads) {
                                        TaskCardPosition.Bottom
                                    } else {
                                        TaskCardPosition.Solo
                                    }
                                    val notesLabel = heading ?: labels.field(RegistryTaskDetail.Fields.NOTES)
                                    TaskCardSlice(
                                        position = notesPosition,
                                        isSelected = false,
                                        isDark = isDark,
                                        hasActiveTexture = hasActiveTexture,
                                    ) {
                                        Column(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .padding(
                                                    start = TaskCardMetrics.TitleInsetInCard,
                                                    end = TaskCardMetrics.ContentInset,
                                                    top = 12.dp,
                                                    bottom = 14.dp,
                                                ),
                                        ) {
                                            val notesContext = LocalContext.current
                                            val notesView = LocalView.current
                                            Box(modifier = Modifier.fillMaxWidth()) {
                                                if (notesDraft.isEmpty()) {
                                                    Text(
                                                        text = notesLabel,
                                                        fontSize = 15.sp,
                                                        lineHeight = 21.sp,
                                                        color = mutedInk.copy(alpha = 0.55f),
                                                    )
                                                }
                                                BasicTextField(
                                                    value = stepFocus.value(notesDraft),
                                                    onValueChange = {
                                                        stepFocus.field = it
                                                        if (it.text != notesDraft) {
                                                            notesDraft = it.text.take(RegistryEntityLimits.NOTES_MAX.toInt())
                                                            textIsDirty = true
                                                            saveFailed = false
                                                        }
                                                    },
                                                    onTextLayout = { stepFocus.layout = it },
                                                    enabled = textEditable,
                                                    textStyle = MaterialTheme.typography.bodyLarge.copy(
                                                        fontSize = 15.sp,
                                                        lineHeight = 21.sp,
                                                        color = MaterialTheme.colorScheme.onSurface,
                                                    ),
                                                    cursorBrush = SolidColor(accent),
                                                    minLines = 3,
                                                    maxLines = 12,
                                                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Default),
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .semantics { contentDescription = notesLabel }
                                                        .then(stepFocus.notesModifier(hasSteps = data?.checklist.orEmpty().isNotEmpty())),
                                                )
                                            }
                                            FencedCodeBlocksStrip(
                                                text = notesDraft,
                                                languageTag = languageTag,
                                                onCopy = { code -> copyCodeToClipboard(notesContext, notesView, code, languageTag) },
                                            )
                                        }
                                    }

                                    // A starter task's button under its notes (#938), found by the saved title.
                                    val starterAction = remember(titleBase, languageTag) {
                                        RegistryCatalog.starterTaskAction(titleBase, languageTag)
                                    }
                                    if (starterAction != null && onOpenSettingsPage != null) {
                                        TextButton(
                                            onClick = { onOpenSettingsPage(starterAction.settingsPage) },
                                            modifier = Modifier.padding(horizontal = TaskCardMetrics.HeaderLeading, vertical = 4.dp),
                                        ) {
                                            Text(starterAction.label, color = accent)
                                        }
                                    }

                                    if (saveFailed) {
                                        Text(
                                            text = labels.saveError,
                                            color = MaterialTheme.colorScheme.error,
                                            style = MaterialTheme.typography.bodySmall,
                                            modifier = Modifier.padding(horizontal = TaskCardMetrics.HeaderLeading, vertical = 4.dp),
                                        )
                                    }
                                }

                                TaskPageBlockKinds.ATTRIBUTES -> {
                                    val renderedAttributes = attributes.filter { it.id in SUPPORTED_DETAIL_ATTRIBUTES }
                                    renderedAttributes.forEachIndexed { attrIndex, attribute ->
                                        val slicePos = cardPosition(attrIndex, renderedAttributes.size)
                                        TaskCardSlice(
                                            position = slicePos,
                                            isSelected = false,
                                            isDark = isDark,
                                            hasActiveTexture = hasActiveTexture,
                                        ) {
                                            when (attribute.id) {
                                                RegistryTaskAttributeIds.WHEN -> AttributeFoldRow(
                                                    label = labels.field(RegistryTaskDetail.Fields.WHEN),
                                                    value = whenValue,
                                                    valueColor = if (whenIsSet) accent else mutedInk,
                                                    expanded = openPicker == RegistryTaskAttributeIds.WHEN,
                                                    enabled = canEdit,
                                                    icon = {
                                                        if (isToday) {
                                                            SeptenaGlyph(kind = SeptenaIconKind.Today, tint = todayGold, size = 16.dp)
                                                        } else {
                                                            CalendarSmallGlyph(tint = if (whenIsSet) accent else mutedInk, size = 15.dp)
                                                        }
                                                    },
                                                    onToggle = { openAttribute(RegistryTaskAttributeIds.WHEN) },
                                                ) {
                                                    TaskDateBoard(
                                                        attribute = RegistryTaskAttributeIds.WHEN,
                                                        initialDay = scheduled ?: if (isToday) todayDate.toString() else null,
                                                        today = todayDate,
                                                        languageTag = languageTag,
                                                        enabled = canEdit,
                                                        onSelect = { day ->
                                                            openPicker = null
                                                            if (app.septena.core.TaskMutator.needsFixedRepeatReschedulePrompt(taskFields, day)) {
                                                                pendingRescheduleDay = day
                                                            } else {
                                                                setWhen(day)
                                                            }
                                                        },
                                                        onClear = { openPicker = null; setWhen(null) },
                                                        startTime = startTime,
                                                        durationMinutes = durationMinutes,
                                                        onTimeSlotChange = { start, dur -> setTimeSlot(start, dur) },
                                                    )
                                                }

                                                RegistryTaskAttributeIds.DEADLINE -> AttributeFoldRow(
                                                    label = labels.field(RegistryTaskDetail.Fields.DEADLINE),
                                                    value = deadline?.let { formatDay(it, languageTag) } ?: labels.noDate,
                                                    valueColor = when {
                                                        deadlineIsOverdue -> overdueRed
                                                        deadline != null -> MaterialTheme.colorScheme.onSurface
                                                        else -> mutedInk
                                                    },
                                                    expanded = openPicker == RegistryTaskAttributeIds.DEADLINE,
                                                    enabled = canEdit,
                                                    icon = {
                                                        DeadlineFlagGlyph(
                                                            tint = if (deadlineIsOverdue) overdueRed else mutedInk,
                                                            size = 15.dp,
                                                        )
                                                    },
                                                    onToggle = { openAttribute(RegistryTaskAttributeIds.DEADLINE) },
                                                ) {
                                                    TaskDateBoard(
                                                        attribute = RegistryTaskAttributeIds.DEADLINE,
                                                        initialDay = deadline,
                                                        today = todayDate,
                                                        languageTag = languageTag,
                                                        enabled = canEdit,
                                                        onSelect = { day -> openPicker = null; setDeadline(day) },
                                                        onClear = { openPicker = null; setDeadline(null) },
                                                    )
                                                }

                                                RegistryTaskAttributeIds.REMINDER -> AttributeFoldRow(
                                                    label = attribute.label,
                                                    value = reminderValue,
                                                    valueColor = if (reminderAt != null) accent else mutedInk,
                                                    expanded = openPicker == RegistryTaskAttributeIds.REMINDER,
                                                    enabled = canEdit,
                                                    icon = {
                                                        BellSmallGlyph(
                                                            tint = if (reminderAt != null) accent else mutedInk,
                                                            size = 15.dp,
                                                            modifier = Modifier.symbolMotion(
                                                                RegistrySymbolMotion.REMINDER_SET.kind,
                                                                RegistrySymbolMotion.REMINDER_SET.trigger,
                                                                value = reminderAt != null,
                                                                whenTrue = true,
                                                            ),
                                                        )
                                                    },
                                                    onToggle = { openAttribute(RegistryTaskAttributeIds.REMINDER) },
                                                ) {
                                                    TaskReminderPicker(
                                                        graph = graph,
                                                        reminderAt = reminderAt,
                                                        reminderMode = reminderMode,
                                                        enabled = canEdit,
                                                        control = labels::control,
                                                        onSet = { at, mode -> openPicker = null; setReminder(at, mode) },
                                                        onClear = { openPicker = null; setReminder(null, null) },
                                                    )
                                                }

                                                RegistryTaskAttributeIds.LIST -> AttributeFoldRow(
                                                    label = attribute.label,
                                                    value = listValue,
                                                    valueColor = if (listIsSet) MaterialTheme.colorScheme.onSurface else mutedInk,
                                                    expanded = openPicker == RegistryTaskAttributeIds.LIST,
                                                    enabled = canEdit,
                                                    icon = {
                                                        SeptenaGlyph(
                                                            kind = selectedProject?.let { projectIconKind(it.isChecklist) } ?: SeptenaIconKind.Area,
                                                            tint = if (listIsSet) accent else mutedInk,
                                                            size = 16.dp,
                                                        )
                                                    },
                                                    onToggle = { openAttribute(RegistryTaskAttributeIds.LIST) },
                                                ) {
                                                    Text(
                                                        text = labels.field(RegistryTaskDetail.Fields.AREA),
                                                        fontSize = 12.sp,
                                                        fontWeight = FontWeight.SemiBold,
                                                        color = mutedInk,
                                                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 4.dp),
                                                    )
                                                    ChoiceRow(
                                                        title = labels.noArea,
                                                        selected = selectedAreaId == null,
                                                        enabled = canEdit,
                                                        onClick = { openPicker = null; moveToArea(null) },
                                                    )
                                                    data?.areas.orEmpty().forEach { area ->
                                                        ChoiceRow(
                                                            title = area.title,
                                                            selected = area.id == selectedAreaId,
                                                            enabled = canEdit,
                                                            onClick = { openPicker = null; moveToArea(area.id) },
                                                        )
                                                    }
                                                    Text(
                                                        text = labels.field(RegistryTaskDetail.Fields.PROJECT),
                                                        fontSize = 12.sp,
                                                        fontWeight = FontWeight.SemiBold,
                                                        color = mutedInk,
                                                        modifier = Modifier.padding(
                                                            start = 14.dp,
                                                            end = 14.dp,
                                                            top = 8.dp,
                                                            bottom = 4.dp,
                                                        ),
                                                    )
                                                    ChoiceRow(
                                                        title = labels.noProject,
                                                        selected = selectedProjectId == null,
                                                        enabled = canEdit,
                                                        onClick = { openPicker = null; moveToProject(null) },
                                                    )
                                                    data?.projects.orEmpty().forEach { project ->
                                                        ChoiceRow(
                                                            title = project.title,
                                                            selected = project.id == selectedProjectId,
                                                            enabled = canEdit,
                                                            onClick = { openPicker = null; moveToProject(project.id) },
                                                        )
                                                    }
                                                }

                                                RegistryTaskAttributeIds.TAGS -> {
                                                    val selectedIds = (taskFields[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)
                                                        ?.values?.mapNotNull { it.stringValue() }.orEmpty()
                                                    val selectedNames = data?.tags.orEmpty()
                                                        .filter { it.id in selectedIds }
                                                        .map(TagLine::name)
                                                    val tagLabels = taskTagPickerLabels(languageTag)
                                                    AttributeFoldRow(
                                                        label = attribute.label,
                                                        value = selectedNames.joinToString(", ").ifEmpty { tagLabels.emptyTitle },
                                                        valueColor = if (selectedNames.isNotEmpty()) MaterialTheme.colorScheme.onSurface else mutedInk,
                                                        expanded = openPicker == RegistryTaskAttributeIds.TAGS,
                                                        enabled = canEdit,
                                                        icon = {
                                                            TagSmallGlyph(
                                                                tint = if (selectedNames.isNotEmpty()) accent else mutedInk,
                                                                size = 15.dp,
                                                            )
                                                        },
                                                        onToggle = { openAttribute(RegistryTaskAttributeIds.TAGS) },
                                                    ) {
                                                        OutlinedTextField(
                                                            value = tagFilterDraft,
                                                            onValueChange = {
                                                                tagFilterDraft = it.take(RegistryEntityLimits.TAG_NAME_MAX.toInt())
                                                            },
                                                            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp),
                                                            singleLine = true,
                                                            label = { Text(tagLabels.filterPlaceholder) },
                                                            enabled = canEdit,
                                                        )
                                                        val filteredTags = data?.tags.orEmpty().filter { tag ->
                                                            tag.name.contains(tagFilterDraft.trim(), ignoreCase = true)
                                                        }
                                                        if (filteredTags.isNotEmpty()) {
                                                            FlowRow(
                                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                                verticalArrangement = Arrangement.spacedBy(4.dp),
                                                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 4.dp),
                                                            ) {
                                                                filteredTags.forEach { tag ->
                                                                    FilterChip(
                                                                        selected = tag.id in selectedIds,
                                                                        onClick = { setTag(tag.id, tag.id !in selectedIds) },
                                                                        label = { Text(tag.name) },
                                                                        enabled = canEdit && !saving,
                                                                    )
                                                                }
                                                            }
                                                        } else if (data?.tags.isNullOrEmpty()) {
                                                            Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)) {
                                                                Text(tagLabels.emptyTitle, style = MaterialTheme.typography.bodyMedium)
                                                                Text(
                                                                    tagLabels.emptyDetail,
                                                                    style = MaterialTheme.typography.bodySmall,
                                                                    color = mutedInk,
                                                                )
                                                            }
                                                        }
                                                        val duplicateTag = data?.tags.orEmpty().any {
                                                            it.name.equals(tagFilterDraft.trim(), ignoreCase = true)
                                                        }
                                                        if (tagFilterDraft.isNotBlank() && !duplicateTag) {
                                                            TextButton(
                                                                onClick = ::createAndAssignTag,
                                                                enabled = canEdit && !saving,
                                                                modifier = Modifier.align(Alignment.End).padding(end = 8.dp),
                                                            ) { Text(tagLabels.addTitle) }
                                                        }
                                                    }
                                                }

                                                RegistryTaskAttributeIds.REPEAT -> AttributeFoldRow(
                                                    label = labels.field(RegistryTaskDetail.Fields.REPEAT),
                                                    value = repeatSummary,
                                                    valueColor = if (repeatUnit != null) accent else mutedInk,
                                                    expanded = openPicker == RegistryTaskAttributeIds.REPEAT && repeatUnit != null,
                                                    enabled = canEdit,
                                                    icon = {
                                                        RepeatSmallGlyph(tint = if (repeatUnit != null) accent else mutedInk, size = 15.dp)
                                                    },
                                                    onToggle = {
                                                        if (repeatUnit == null) startRepeat()
                                                        else openAttribute(RegistryTaskAttributeIds.REPEAT)
                                                    },
                                                    trailing = {
                                                        Switch(
                                                            checked = repeatUnit != null,
                                                            onCheckedChange = { on -> if (on) startRepeat() else stopRepeat() },
                                                            enabled = canEdit,
                                                        )
                                                    },
                                                ) {
                                                    RepeatEditor(
                                                        labels = labels,
                                                        units = labels.repeatUnits,
                                                        selectedUnit = repeatUnit,
                                                        interval = repeatInterval,
                                                        afterCompletion = repeatAfterCompletion,
                                                        paused = recurrencePaused,
                                                        pauseAction = repeatPauseAction,
                                                        weekdays = labels.weekdays,
                                                        monthlyRules = labels.monthlyRules,
                                                        calendarWeekdays = labels.calendarWeekdays,
                                                        ordinals = labels.ordinals,
                                                        selectedWeekdays = recurrenceWeekdays,
                                                        monthDay = recurrenceMonthDay,
                                                        ordinalWeekday = recurrenceOrdinal,
                                                        hasScheduledDate = scheduled != null,
                                                        enabled = canEdit,
                                                        onUnitChange = { setRepeat(it) },
                                                        onIntervalChange = { setRepeat(repeatUnit, it) },
                                                        onAfterCompletionChange = { setRepeat(repeatUnit, repeatInterval, it) },
                                                        missed = repeatMissed,
                                                        onMissedChange = { setRepeat(repeatUnit, missed = it) },
                                                        onWeekdaysChange = { setRepeat(repeatUnit, repeatInterval, false, it, null, null) },
                                                        onMonthDayChange = { setRepeat(repeatUnit, repeatInterval, false, emptySet(), it, null) },
                                                        onOrdinalWeekdayChange = { setRepeat(repeatUnit, repeatInterval, false, emptySet(), null, it) },
                                                        onMonthRuleChange = { mode ->
                                                            val date = (scheduled ?: todayDate.toString()).let(LocalDate::parse)
                                                            val day = date.dayOfMonth
                                                            val weekday = date.dayOfWeek.value % 7 + 1
                                                            val ordinal = minOf(4, ((day - 1) / 7) + 1)
                                                            when (mode) {
                                                                "anchor" -> setRepeat(repeatUnit, repeatInterval, false, emptySet(), null, null)
                                                                "dayOfMonth" -> setRepeat(repeatUnit, repeatInterval, false, emptySet(), recurrenceMonthDay ?: day, null)
                                                                "ordinal" -> setRepeat(
                                                                    repeatUnit,
                                                                    repeatInterval,
                                                                    false,
                                                                    emptySet(),
                                                                    null,
                                                                    recurrenceOrdinal ?: (ordinal to weekday),
                                                                )
                                                            }
                                                        },
                                                        onPauseToggle = ::setRepeatPaused,
                                                    )
                                                }
                                            }
                                        }
                                    }
                                    if (conversationInAttributes) {
                                        TaskCardSlice(
                                            position = TaskCardPosition.Solo,
                                            isSelected = false,
                                            isDark = isDark,
                                            hasActiveTexture = hasActiveTexture,
                                        ) {
                                            Box(modifier = Modifier.padding(14.dp)) {
                                                TaskConversationSection(
                                                    graph = graph,
                                                    taskId = taskId,
                                                    isTaskOpen = isTaskOpen,
                                                    canWrite = canEdit,
                                                    heading = discussHeading,
                                                    openSendBackInitially = openSendBackInitially,
                                                )
                                            }
                                        }
                                    }
                                }

                                TaskPageBlockKinds.CHECKLIST -> if (doPage != null && doPageTask != null && checklist.isEmpty()) {
                                    // The details of a Do with no checklist: one line for a first step.
                                    doPage.firstStep(doPageTask)
                                } else {
                                    val checklistItems = data?.checklist.orEmpty()
                                    val canAddMore = checklistItems.size.toLong() < RegistryEntityLimits.MAX_CHECKLIST_ITEMS_PER_TASK
                                    val totalSlices = checklistItems.size + if (canAddMore) 1 else 0
                                    DetailSectionHeader(heading ?: labels.field(RegistryTaskDetail.Fields.CHECKLIST))
                                    checklistItems.forEachIndexed { index, item ->
                                        TaskCardSlice(
                                            position = cardPosition(index, totalSlices),
                                            isSelected = false,
                                            isDark = isDark,
                                            hasActiveTexture = hasActiveTexture,
                                        ) {
                                            ChecklistRow(
                                                item = item,
                                                fieldModifier = if (index == 0) stepFocus.firstStepModifier(notesDraft) else Modifier,
                                                title = checklistDrafts[item.id] ?: item.title,
                                                emptyTitle = labels.field(RegistryTaskDetail.Fields.CHECKLIST_ITEM),
                                                toggleLabel = toggleChecklistAction,
                                                deleteLabel = deleteChecklistAction,
                                                isDark = isDark,
                                                enabled = canEdit,
                                                onTitleChange = { checklistDrafts[item.id] = it.take(CHECKLIST_TITLE_MAX_LENGTH.toInt()) },
                                                onFocusChange = { focused ->
                                                    focusedChecklistId = if (focused) item.id else focusedChecklistId.takeUnless { it == item.id }
                                                },
                                                onCommitTitle = { saveChecklistTitle(item) },
                                                onToggle = { checked ->
                                                    val checkedAt = if (checked) WireTimestamp.format(graph.clock.now()) else null
                                                    writeChecklist {
                                                        check(
                                                            graph.registryEntityMutator.update(
                                                                RegistryEntityNames.CHECKLIST_ITEM,
                                                                item.id,
                                                                mapOf(
                                                                    RegistryEntityFields.ChecklistItem.CHECKED to JsonValue.BooleanValue(checked),
                                                                    RegistryEntityFields.ChecklistItem.CHECKED_AT to JsonValue.stringOrNull(checkedAt),
                                                                ),
                                                            ) != null,
                                                        )
                                                    }
                                                },
                                                onDelete = {
                                                    writeChecklist { check(graph.registryEntityMutator.delete(RegistryEntityNames.CHECKLIST_ITEM, item.id) != null) }
                                                },
                                            )
                                        }
                                    }
                                    if (canAddMore) {
                                        TaskCardSlice(
                                            position = cardPosition(checklistItems.size, totalSlices),
                                            isSelected = false,
                                            isDark = isDark,
                                            hasActiveTexture = hasActiveTexture,
                                        ) {
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clickable(enabled = canEdit) {
                                                        val nextPosition = checklistItems.maxOfOrNull(ChecklistLine::position)?.plus(1.0) ?: 0.0
                                                        writeChecklist {
                                                            val item = graph.registryEntityMutator.create(
                                                                RegistryEntityNames.CHECKLIST_ITEM,
                                                                mapOf(
                                                                    RegistryEntityFields.ChecklistItem.TASK_ID to JsonValue.StringValue(taskId),
                                                                    RegistryEntityFields.ChecklistItem.TITLE to JsonValue.StringValue(""),
                                                                    RegistryEntityFields.ChecklistItem.POSITION to JsonValue.DecimalValue(nextPosition),
                                                                ),
                                                            )
                                                            checklistDrafts[item.id] = ""
                                                        }
                                                    }
                                                    .padding(horizontal = TaskCardMetrics.ContentInset, vertical = 12.dp),
                                            ) {
                                                Box(
                                                    contentAlignment = Alignment.Center,
                                                    modifier = Modifier.width(TaskCardMetrics.LeadingColumnWidth),
                                                ) {
                                                    PlusSmallGlyph(tint = accent, size = 15.dp)
                                                }
                                                Spacer(modifier = Modifier.width(TaskCardMetrics.IconTextGap))
                                                Text(
                                                    text = addChecklistAction,
                                                    fontSize = 15.sp,
                                                    lineHeight = 20.sp,
                                                    color = accent,
                                                )
                                            }
                                        }
                                    }
                                }

                                TaskPageBlockKinds.CONVERSATION -> if (!conversationInAttributes) {
                                    TaskCardSlice(
                                        position = TaskCardPosition.Solo,
                                        isSelected = false,
                                        isDark = isDark,
                                        hasActiveTexture = hasActiveTexture,
                                    ) {
                                        Box(modifier = Modifier.padding(14.dp)) {
                                            TaskConversationSection(
                                                graph = graph,
                                                taskId = taskId,
                                                isTaskOpen = isTaskOpen,
                                                canWrite = canEdit,
                                                heading = heading,
                                                openSendBackInitially = openSendBackInitially && !promptLeads,
                                                part = if (promptLeads) ConversationPart.THREAD else ConversationPart.ALL,
                                            )
                                        }
                                    }
                                }

                                TaskPageBlockKinds.ATTACHMENTS -> if (savedTask != null) {
                                    TaskAttachmentsSection(
                                        graph = graph,
                                        taskId = taskId,
                                        heading = heading,
                                        canEdit = canEdit,
                                        languageTag = languageTag,
                                        control = labels::control,
                                    )
                                }

                                TaskPageBlockKinds.REFERENCES -> if (savedTask != null) {
                                    TaskReferencesSection(
                                        graph = graph,
                                        taskId = taskId,
                                        heading = heading,
                                        canEdit = canEdit,
                                        taskTitle = titleDraft,
                                        taskNotes = notesDraft,
                                        showAddDialog = showAddReferenceDialog,
                                        onShowAddDialogChange = { showAddReferenceDialog = it },
                                        onOpenTask = onOpenTask,
                                    )
                                }

                                TaskPageBlockKinds.PROVENANCE -> {
                                    val source = taskFields[RegistryEntityFields.Task.SOURCE].stringValue()
                                    val isAgent = TaskProvenance.isAgentAuthored(source)
                                    val name = TaskProvenance.addedByName(
                                        source,
                                        taskFields[RegistryEntityFields.Task.SOURCE_CLIENT].stringValue(),
                                        languageTag,
                                    )
                                    val on = formatAddedOn(
                                        taskFields[RegistryEntityFields.Task.CREATED_AT].stringValue(),
                                        taskFields[RegistryEntityFields.Task.CREATED].stringValue(),
                                        languageTag,
                                    )
                                    heading?.let { DetailSectionHeader(it) }
                                    TaskCardSlice(
                                        position = TaskCardPosition.Solo,
                                        isSelected = false,
                                        isDark = isDark,
                                        hasActiveTexture = hasActiveTexture,
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .padding(horizontal = TaskCardMetrics.ContentInset, vertical = 12.dp),
                                        ) {
                                            if (isAgent) {
                                                Box(
                                                    contentAlignment = Alignment.Center,
                                                    modifier = Modifier.width(TaskCardMetrics.LeadingColumnWidth),
                                                ) {
                                                    AgentSparkleBubbleGlyph(tint = mutedInk, size = 16.dp)
                                                }
                                            }
                                            Text(
                                                text = if (on == null) name else "$name · $on",
                                                fontSize = 14.5.sp,
                                                lineHeight = 20.sp,
                                                color = mutedInk,
                                            )
                                        }
                                    }
                                }

                                TaskPageBlockKinds.HISTORY -> if (savedTask != null && signedIn) {
                                    TaskCardSlice(
                                        position = TaskCardPosition.Solo,
                                        isSelected = false,
                                        isDark = isDark,
                                        hasActiveTexture = hasActiveTexture,
                                    ) {
                                        AttributeFoldRow(
                                            label = heading.orEmpty(),
                                            value = null,
                                            valueColor = mutedInk,
                                            expanded = openPicker == RegistryTaskAttributeIds.HISTORY,
                                            enabled = canEdit,
                                            icon = {
                                                SeptenaGlyph(kind = SeptenaIconKind.Logbook, tint = mutedInk, size = 15.dp)
                                            },
                                            onToggle = { openAttribute(RegistryTaskAttributeIds.HISTORY) },
                                        ) {
                                            TaskHistoryList(
                                                graph = graph,
                                                taskId = taskId,
                                                languageTag = languageTag,
                                                control = labels::control,
                                            )
                                        }
                                    }
                                }

                                else -> Unit
                            }
                        }
                        }
                    }
                }
            }
        }
    }
}

/** The Do screen's title: large, and a text field only after a tap. */
@Composable
private fun DoPageTitle(
    title: String,
    label: String,
    editing: Boolean,
    onEdit: () -> Unit,
    onTitleChange: (String) -> Unit,
) {
    val style = MaterialTheme.typography.headlineMedium.copy(
        fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.onSurface,
    )
    val modifier = Modifier
        .fillMaxWidth()
        .padding(horizontal = TaskCardMetrics.HeaderLeading, vertical = 8.dp)
    if (!editing) {
        Text(text = title, style = style, modifier = Modifier.clickable(onClick = onEdit).then(modifier))
        return
    }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    BasicTextField(
        value = title,
        onValueChange = onTitleChange,
        textStyle = style,
        cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
        maxLines = 4,
        modifier = modifier
            .focusRequester(focus)
            .semantics { contentDescription = label },
    )
}

@Composable
private fun DetailSectionHeader(title: String) {
    Text(
        text = title,
        fontSize = 18.sp,
        lineHeight = 22.sp,
        fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.onSurface,
        modifier = Modifier.padding(
            start = TaskCardMetrics.HeaderLeading,
            end = TaskCardMetrics.Margin,
            top = 14.dp,
            bottom = 6.dp,
        ),
    )
}

/**
 * One iOS-style attribute row inside a continuous glass card slice. A tap folds
 * the attribute's picker open in-place; a second tap folds it closed (Cancel).
 */
@Composable
private fun AttributeFoldRow(
    label: String,
    value: String?,
    valueColor: Color,
    expanded: Boolean,
    enabled: Boolean,
    icon: @Composable () -> Unit,
    onToggle: () -> Unit,
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant
    val dividerColor = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.35f)
    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .clickable(enabled = enabled || expanded, onClick = onToggle)
                .padding(horizontal = TaskCardMetrics.ContentInset, vertical = 12.dp),
        ) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.width(TaskCardMetrics.LeadingColumnWidth),
            ) {
                icon()
            }
            Spacer(modifier = Modifier.width(TaskCardMetrics.IconTextGap))
            Text(
                text = label,
                fontSize = 15.5.sp,
                lineHeight = 20.sp,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(modifier = Modifier.width(12.dp))
            if (value != null) {
                Text(
                    text = value,
                    fontSize = 14.5.sp,
                    lineHeight = 20.sp,
                    color = valueColor,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                    textAlign = androidx.compose.ui.text.style.TextAlign.End,
                )
            } else {
                Spacer(modifier = Modifier.weight(1f))
            }
            Spacer(modifier = Modifier.width(8.dp))
            if (trailing != null) {
                trailing()
            } else if (expanded) {
                ChevronDownGlyph(tint = mutedInk.copy(alpha = 0.65f), size = 14.dp)
            } else {
                ChevronRightGlyph(tint = mutedInk.copy(alpha = 0.55f), size = 13.dp)
            }
        }
        if (expanded) {
            HorizontalDivider(
                modifier = Modifier.padding(horizontal = TaskCardMetrics.ContentInset),
                thickness = 0.5.dp,
                color = dividerColor,
            )
            Column(
                modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
                content = content,
            )
        }
    }
}

/** One choice in an embedded list picker. Clean iOS checkmark row; a tap commits it. */
@Composable
internal fun ChoiceRow(
    title: String,
    selected: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val accent = MaterialTheme.colorScheme.primary
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
    ) {
        Text(
            text = title,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            color = if (selected) accent else MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (selected) {
            CheckmarkGlyph(tint = accent, size = 15.dp)
        }
    }
}

@Composable
internal fun RepeatEditor(
    labels: TaskDetailLabels,
    units: List<RepeatUnitOption>,
    selectedUnit: String?,
    interval: Long,
    afterCompletion: Boolean,
    paused: Boolean,
    pauseAction: String,
    weekdays: List<RepeatChoice>,
    monthlyRules: List<RepeatUnitOption>,
    calendarWeekdays: List<RepeatChoice>,
    ordinals: List<RepeatChoice>,
    selectedWeekdays: Set<Int>,
    monthDay: Int?,
    ordinalWeekday: Pair<Int, Int>?,
    hasScheduledDate: Boolean,
    enabled: Boolean,
    onUnitChange: (String) -> Unit,
    onIntervalChange: (Long) -> Unit,
    onAfterCompletionChange: (Boolean) -> Unit,
    onWeekdaysChange: (Set<Int>) -> Unit,
    onMonthDayChange: (Int) -> Unit,
    onOrdinalWeekdayChange: (Pair<Int, Int>) -> Unit,
    onMonthRuleChange: (String) -> Unit,
    onPauseToggle: (Boolean) -> Unit,
    missed: String?,
    onMissedChange: (String) -> Unit,
) {
    var unitMenuOpen by remember { mutableStateOf(false) }
    var missedMenuOpen by remember { mutableStateOf(false) }
    val languageTag = LocalConfiguration.current.locales[0].toLanguageTag()
    val missedCopy = RegistryCatalog.surface(RegistrySurfaceIds.MISSED_REPEAT)?.fields.orEmpty()
    val missedChoices = (missedCopy["options"] as? JsonValue.ArrayValue)?.values.orEmpty()
        .mapNotNull { value ->
            val fields = (value as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
            val id = fields["id"].stringValue() ?: return@mapNotNull null
            val title = fields["title"].stringValue() ?: return@mapNotNull null
            id to (RegistryCatalog.localizedString(title, languageTag) ?: title)
        }
    var monthRuleMenuOpen by remember { mutableStateOf(false) }
    var dayMenuOpen by remember { mutableStateOf(false) }
    var ordinalMenuOpen by remember { mutableStateOf(false) }
    var weekdayMenuOpen by remember { mutableStateOf(false) }
    var customOptionsOpen by remember(selectedUnit) { mutableStateOf(selectedWeekdays.isNotEmpty() || monthDay != null || ordinalWeekday != null) }
    var intervalDraft by remember(selectedUnit) { mutableStateOf(interval.toString()) }
    var intervalFocused by remember(selectedUnit) { mutableStateOf(false) }

    LaunchedEffect(selectedUnit, interval) {
        if (!intervalFocused) intervalDraft = interval.toString()
    }

    val monthRule = when {
        ordinalWeekday != null -> "ordinal"
        monthDay != null -> "dayOfMonth"
        else -> "anchor"
    }
    val selectedOrdinal = ordinals.firstOrNull { it.value == ordinalWeekday?.first }
    val selectedWeekday = calendarWeekdays.firstOrNull { it.value == ordinalWeekday?.second }
    val selectedMonthDayTitle = when (monthDay) {
        -1 -> labels.control(RegistryTaskDetail.Controls.LAST_DAY)
        null -> labels.control(RegistryTaskDetail.Controls.DAY_OF_MONTH)
        else -> monthDay.toString()
    }

    fun commitInterval() {
        val parsed = intervalDraft.toLongOrNull()
        if (parsed != null && parsed in 1L..99L) onIntervalChange(parsed)
        else intervalDraft = interval.toString()
    }

    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (selectedUnit != null) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                OutlinedTextField(
                    value = intervalDraft,
                    onValueChange = { value ->
                        if (value.all { it.isDigit() } && value.length <= 2) {
                            intervalDraft = value
                            value.toLongOrNull()?.takeIf { it in 1L..99L }?.let(onIntervalChange)
                        }
                    },
                    label = { Text(labels.field(RegistryTaskDetail.Fields.INTERVAL)) },
                    enabled = enabled,
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { commitInterval() }),
                    modifier = Modifier.weight(1f).onFocusChanged { focus ->
                        if (intervalFocused && !focus.isFocused) commitInterval()
                        intervalFocused = focus.isFocused
                    },
                )
                Box {
                    TextButton(onClick = { unitMenuOpen = true }, enabled = enabled) {
                        Text(units.firstOrNull { it.value == selectedUnit }?.title.orEmpty())
                    }
                    DropdownMenu(expanded = unitMenuOpen, onDismissRequest = { unitMenuOpen = false }) {
                        units.forEach { unit ->
                            DropdownMenuItem(
                                text = { Text(unit.title) },
                                onClick = { unitMenuOpen = false; onUnitChange(unit.value) },
                            )
                        }
                    }
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = labels.field(RegistryTaskDetail.Fields.AFTER_COMPLETION),
                    fontSize = 15.sp,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Switch(
                    checked = !hasScheduledDate || afterCompletion,
                    onCheckedChange = onAfterCompletionChange,
                    enabled = enabled && hasScheduledDate,
                )
            }
            if (!afterCompletion && hasScheduledDate) {
                val label = missedCopy["label"].stringValue().orEmpty()
                val choice = missed ?: RegistryEntityEnums.RecurrenceMissed.KEEP_ONE_OPEN
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(RegistryCatalog.localizedString(label, languageTag) ?: label, modifier = Modifier.weight(1f))
                    Box {
                        TextButton(onClick = { missedMenuOpen = true }, enabled = enabled) {
                            Text(missedChoices.firstOrNull { it.first == choice }?.second.orEmpty())
                        }
                        DropdownMenu(expanded = missedMenuOpen, onDismissRequest = { missedMenuOpen = false }) {
                            for ((id, title) in missedChoices) {
                                DropdownMenuItem(text = { Text(title) }, onClick = {
                                    missedMenuOpen = false
                                    onMissedChange(id)
                                })
                            }
                        }
                    }
                }
            }
            if (!afterCompletion && hasScheduledDate &&
                selectedUnit in setOf(RegistryEntityEnums.RecurrenceUnit.WEEK, RegistryEntityEnums.RecurrenceUnit.MONTH, RegistryEntityEnums.RecurrenceUnit.YEAR)
            ) {
                TextButton(onClick = { customOptionsOpen = !customOptionsOpen }, enabled = enabled) {
                    Text(labels.control(if (customOptionsOpen) RegistryTaskDetail.Controls.HIDE_CUSTOM_OPTIONS else RegistryTaskDetail.Controls.CUSTOM_OPTIONS))
                }
                if (customOptionsOpen && selectedUnit == RegistryEntityEnums.RecurrenceUnit.WEEK) {
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        weekdays.forEach { day ->
                            FilterChip(
                                selected = day.value in selectedWeekdays,
                                onClick = {
                                    onWeekdaysChange(if (day.value in selectedWeekdays) selectedWeekdays - day.value else selectedWeekdays + day.value)
                                },
                                label = { Text(day.shortTitle.orEmpty()) },
                                enabled = enabled,
                                modifier = Modifier.semantics { contentDescription = day.title },
                            )
                        }
                    }
                    FilterChip(
                        selected = selectedWeekdays == setOf(2, 3, 4, 5, 6),
                        onClick = { onWeekdaysChange(setOf(2, 3, 4, 5, 6)) },
                        label = { Text(labels.control(RegistryTaskDetail.Controls.WEEKDAYS)) },
                        enabled = enabled,
                    )
                }
                if (customOptionsOpen && selectedUnit in setOf(RegistryEntityEnums.RecurrenceUnit.MONTH, RegistryEntityEnums.RecurrenceUnit.YEAR)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(labels.control(RegistryTaskDetail.Controls.MONTHLY_RULE))
                        Box {
                            TextButton(onClick = { monthRuleMenuOpen = true }, enabled = enabled) {
                                Text(monthlyRules.firstOrNull { it.value == monthRule }?.title.orEmpty())
                            }
                            DropdownMenu(expanded = monthRuleMenuOpen, onDismissRequest = { monthRuleMenuOpen = false }) {
                                monthlyRules.forEach { rule ->
                                    DropdownMenuItem(
                                        text = { Text(rule.title) },
                                        onClick = { monthRuleMenuOpen = false; onMonthRuleChange(rule.value) },
                                    )
                                }
                            }
                        }
                    }
                    if (monthRule == "dayOfMonth") {
                        Box {
                            TextButton(onClick = { dayMenuOpen = true }, enabled = enabled) {
                                Text(selectedMonthDayTitle)
                            }
                            DropdownMenu(expanded = dayMenuOpen, onDismissRequest = { dayMenuOpen = false }) {
                                (1..31).forEach { day ->
                                    DropdownMenuItem(
                                        text = { Text(day.toString()) },
                                        onClick = { dayMenuOpen = false; onMonthDayChange(day) },
                                    )
                                }
                                DropdownMenuItem(
                                    text = { Text(labels.control(RegistryTaskDetail.Controls.LAST_DAY)) },
                                    onClick = { dayMenuOpen = false; onMonthDayChange(-1) },
                                )
                            }
                        }
                    }
                    if (monthRule == "ordinal") {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(labels.control(RegistryTaskDetail.Controls.ON_THE))
                            Box {
                                TextButton(onClick = { ordinalMenuOpen = true }, enabled = enabled) {
                                    Text(selectedOrdinal?.title ?: labels.control(RegistryTaskDetail.Controls.ORDINAL))
                                }
                                DropdownMenu(expanded = ordinalMenuOpen, onDismissRequest = { ordinalMenuOpen = false }) {
                                    ordinals.forEach { ordinal ->
                                        DropdownMenuItem(
                                            text = { Text(ordinal.title) },
                                            onClick = {
                                                ordinalMenuOpen = false
                                                onOrdinalWeekdayChange(ordinal.value to (ordinalWeekday?.second ?: calendarWeekdays.firstOrNull()?.value ?: 1))
                                            },
                                        )
                                    }
                                }
                            }
                            Box {
                                TextButton(onClick = { weekdayMenuOpen = true }, enabled = enabled) {
                                    Text(selectedWeekday?.title ?: calendarWeekdays.firstOrNull()?.title.orEmpty())
                                }
                                DropdownMenu(expanded = weekdayMenuOpen, onDismissRequest = { weekdayMenuOpen = false }) {
                                    calendarWeekdays.forEach { day ->
                                        DropdownMenuItem(
                                            text = { Text(day.title) },
                                            onClick = {
                                                weekdayMenuOpen = false
                                                onOrdinalWeekdayChange((ordinalWeekday?.first ?: ordinals.firstOrNull()?.value ?: 1) to day.value)
                                            },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
            TextButton(onClick = { onPauseToggle(!paused) }, enabled = enabled) {
                Text(pauseAction)
            }
            if (!hasScheduledDate) {
                Text(
                    text = labels.control(RegistryTaskDetail.Controls.NO_SCHEDULE_FOR_FIXED),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
internal fun ChecklistRow(
    item: ChecklistLine,
    title: String,
    emptyTitle: String,
    toggleLabel: String,
    deleteLabel: String,
    isDark: Boolean,
    enabled: Boolean,
    onTitleChange: (String) -> Unit,
    onFocusChange: (Boolean) -> Unit,
    onCommitTitle: () -> Unit,
    onToggle: (Boolean) -> Unit,
    onDelete: () -> Unit,
    horizontalPadding: Dp = TaskCardMetrics.ContentInset,
    /** A step just added by Add Checklist Item: its field takes focus once, then `onAutoFocused` runs. */
    autoFocus: Boolean = false,
    onAutoFocused: () -> Unit = {},
    /** Goes on the title field; the first step carries the ↑ back to the notes. */
    fieldModifier: Modifier = Modifier,
) {
    var wasFocused by remember(item.id) { mutableStateOf(false) }
    val focusRequester = remember(item.id) { FocusRequester() }
    LaunchedEffect(autoFocus) {
        if (!autoFocus) return@LaunchedEffect
        runCatching { focusRequester.requestFocus() }
        onAutoFocused()
    }
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant
    val accent = MaterialTheme.colorScheme.primary
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = horizontalPadding, vertical = 6.dp),
    ) {
        SeptenaTaskCheckbox(
            checked = item.checked,
            enabled = enabled,
            accessibilityLabel = "$toggleLabel: $title",
            isDark = isDark,
            onToggle = { onToggle(!item.checked) },
        )
        Spacer(modifier = Modifier.width(TaskCardMetrics.IconTextGap))
        Box(modifier = Modifier.weight(1f)) {
            if (title.isEmpty()) {
                Text(
                    text = item.title.ifEmpty { emptyTitle },
                    fontSize = 15.sp,
                    lineHeight = 20.sp,
                    color = mutedInk.copy(alpha = 0.55f),
                )
            }
            BasicTextField(
                value = title,
                onValueChange = onTitleChange,
                enabled = enabled,
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyLarge.copy(
                    fontSize = 15.sp,
                    lineHeight = 20.sp,
                    color = if (item.checked) mutedInk.copy(alpha = 0.72f) else MaterialTheme.colorScheme.onSurface,
                    textDecoration = if (item.checked) TextDecoration.LineThrough else TextDecoration.None,
                ),
                cursorBrush = SolidColor(accent),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { onCommitTitle() }),
                modifier = Modifier
                    .fillMaxWidth()
                    .focusRequester(focusRequester)
                    .then(fieldModifier)
                    .onFocusChanged { focus ->
                        onFocusChange(focus.isFocused)
                        if (wasFocused && !focus.isFocused) onCommitTitle()
                        wasFocused = focus.isFocused
                    },
            )
        }
        if (enabled) {
            IconButton(
                onClick = onDelete,
                modifier = Modifier
                    .size(30.dp)
                    .semantics { contentDescription = deleteLabel },
            ) {
                CloseSmallGlyph(tint = mutedInk.copy(alpha = 0.65f), size = 12.dp)
            }
        }
    }
}

internal data class TaskTagPickerLabels(
    val filterPlaceholder: String,
    val addTitle: String,
    val emptyTitle: String,
    val emptyDetail: String,
)

internal fun taskTagPickerLabels(languageTag: String): TaskTagPickerLabels {
    val surface = RegistryCatalog.surface(RegistrySurfaceIds.TASK_TAGS_PICKER)
    fun label(field: String): String {
        val key = surface?.fields?.get(field).stringValue().orEmpty()
        return RegistryCatalog.localizedString(key, languageTag) ?: key
    }
    return TaskTagPickerLabels(
        filterPlaceholder = label("filterPlaceholder"),
        addTitle = label("addTitle"),
        emptyTitle = label("emptyTitle"),
        emptyDetail = label("emptyDetail"),
    )
}

internal data class TaskDetailLabels(
    val title: String,
    val back: String,
    val cancel: String,
    val saveError: String,
    val taskUnavailable: String,
    val noDate: String,
    val noArea: String,
    val noProject: String,
    val selectDate: String,
    val repeatUnits: List<RepeatUnitOption>,
    val weekdays: List<RepeatChoice>,
    val calendarWeekdays: List<RepeatChoice>,
    val monthlyRules: List<RepeatUnitOption>,
    val ordinals: List<RepeatChoice>,
    private val fields: Map<String, String>,
    private val controls: Map<String, String>,
) {
    fun field(id: String): String = fields[id].orEmpty()
    fun control(id: String): String = controls[id].orEmpty()

    companion object {
        fun fromRegistry(languageTag: String): TaskDetailLabels {
            val detail = RegistryCatalog.surface(RegistryTaskDetail.ID)
            val fields = (detail?.fields?.get("fields") as? JsonValue.ObjectValue)?.fields.orEmpty()
                .mapNotNull { (id, raw) -> raw.stringValue()?.let { id to localize(it, languageTag) } }
                .toMap()
            val controls = (detail?.fields?.get("controls") as? JsonValue.ObjectValue)?.fields.orEmpty()
                .mapNotNull { (id, raw) -> raw.stringValue()?.let { id to localize(it, languageTag) } }
                .toMap()
            val units = (detail?.fields?.get("repeatUnits") as? JsonValue.ArrayValue)?.values.orEmpty()
                .mapNotNull { raw ->
                    val option = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
                    val value = option.fields["value"].stringValue() ?: return@mapNotNull null
                    val title = option.fields["title"].stringValue()?.let { localize(it, languageTag) }
                        ?: return@mapNotNull null
                    RepeatUnitOption(value, title)
                }
            fun repeatChoices(key: String, hasShortTitle: Boolean = false): List<RepeatChoice> =
                (detail?.fields?.get(key) as? JsonValue.ArrayValue)?.values.orEmpty()
                    .mapNotNull { raw ->
                        val option = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
                        val value = option.fields["value"].longValue()?.toInt() ?: return@mapNotNull null
                        val title = option.fields["title"].stringValue()?.let { localize(it, languageTag) }
                            ?: return@mapNotNull null
                        val shortTitle = if (hasShortTitle) {
                            option.fields["shortTitle"].stringValue()?.let { localize(it, languageTag) }
                        } else null
                        RepeatChoice(value, title, shortTitle)
                    }
            val monthlyRules = (detail?.fields?.get("monthlyRules") as? JsonValue.ArrayValue)?.values.orEmpty()
                .mapNotNull { raw ->
                    val option = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
                    val value = option.fields["value"].stringValue() ?: return@mapNotNull null
                    val title = option.fields["title"].stringValue()?.let { localize(it, languageTag) }
                        ?: return@mapNotNull null
                    RepeatUnitOption(value, title)
                }
            return TaskDetailLabels(
                title = detail?.fields?.get("title")?.stringValue()?.let { localize(it, languageTag) }.orEmpty(),
                back = controls[RegistryTaskDetail.Controls.BACK].orEmpty(),
                cancel = controls[RegistryTaskDetail.Controls.CANCEL].orEmpty(),
                saveError = controls[RegistryTaskDetail.Controls.SAVE_ERROR].orEmpty(),
                taskUnavailable = controls[RegistryTaskDetail.Controls.TASK_UNAVAILABLE].orEmpty(),
                noDate = controls[RegistryTaskDetail.Controls.NO_DATE].orEmpty(),
                noArea = controls[RegistryTaskDetail.Controls.NO_AREA].orEmpty(),
                noProject = controls[RegistryTaskDetail.Controls.NO_PROJECT].orEmpty(),
                selectDate = controls[RegistryTaskDetail.Controls.SELECT_DATE].orEmpty(),
                repeatUnits = units,
                weekdays = repeatChoices("weekdays", hasShortTitle = true),
                calendarWeekdays = repeatChoices("calendarWeekdays"),
                monthlyRules = monthlyRules,
                ordinals = repeatChoices("ordinals"),
                fields = fields,
                controls = controls,
            )
        }

        private fun localize(value: String, languageTag: String): String =
            RegistryCatalog.localizedString(value, languageTag) ?: value
    }
}

internal suspend fun loadTaskDetail(graph: AndroidAppGraph, taskId: String): TaskDetailData? {
    val task = graph.taskStore.record(RegistryEntityNames.TASK, taskId) ?: return null
    val selectedProjectId = task.fields[RegistryEntityFields.Task.PROJECT].stringValue()
    val areas = StructureOrder.orderByPosition(
        items = graph.taskStore.records(RegistryEntityNames.AREA)
            .filter { it.deletedAt == null }
            .mapNotNull { row ->
                row.fields[RegistryEntityFields.Area.TITLE].stringValue()?.let { title ->
                    row to DetailListItem(row.id, title)
                }
            },
        position = { it.first.fields[RegistryEntityFields.Area.POSITION].numberValue() },
        label = { it.second.title },
    ).map { it.second }
    val projects = StructureOrder.orderByPosition(
        items = graph.taskStore.records(RegistryEntityNames.PROJECT)
            .filter { it.deletedAt == null }
            .filter { row ->
                val status = row.fields[RegistryEntityFields.Project.STATUS].stringValue()
                status == null || status == RegistryEntityEnums.ProjectStatus.ACTIVE || row.id == selectedProjectId
            }
            .mapNotNull { row ->
                row.fields[RegistryEntityFields.Project.TITLE].stringValue()?.let { title ->
                    row to DetailListItem(
                        row.id,
                        title,
                        row.fields[RegistryEntityFields.Project.AREA].stringValue(),
                        isChecklist = row.fields[RegistryEntityFields.Project.CHECKLIST_MODE].stringValue() != null,
                    )
                }
            },
        position = { it.first.fields[RegistryEntityFields.Project.POSITION].numberValue() },
        label = { it.second.title },
    ).map { it.second }
    val checklist = graph.taskStore.records(RegistryEntityNames.CHECKLIST_ITEM)
        .asSequence()
        .filter { it.deletedAt == null }
        .filter { it.fields[RegistryEntityFields.ChecklistItem.TASK_ID].stringValue() == taskId }
        .map { row ->
            ChecklistLine(
                id = row.id,
                title = row.fields[RegistryEntityFields.ChecklistItem.TITLE].stringValue().orEmpty(),
                checked = row.fields[RegistryEntityFields.ChecklistItem.CHECKED].booleanValue() == true,
                position = row.fields[RegistryEntityFields.ChecklistItem.POSITION].numberValue() ?: 0.0,
            )
        }
        .sortedBy { it.title.lowercase() }
        .sortedBy(ChecklistLine::position)
        .toList()
    val tags = loadTagLines(graph)
    val attachmentCount = graph.taskStore.records(RegistryEntityNames.ATTACHMENT)
        .count { it.deletedAt == null && it.fields[RegistryEntityFields.Attachment.TASK_ID].stringValue() == taskId }
    val conversation = graph.taskStore.record(RegistryEntityNames.CONVO, taskId)?.let { record ->
        TaskConversation.from(record, graph.taskStore.turns(taskId))
    }
    val projectShare = task.fields[RegistryEntityFields.Task.PROJECT].stringValue()
        ?.let { app.septena.core.ProjectShare.of(graph.taskStore.record(RegistryEntityNames.PROJECT, it)) }
    return TaskDetailData(
        task = task,
        areas = areas,
        projects = projects,
        checklist = checklist,
        tags = tags,
        attachmentCount = attachmentCount,
        needsReview = conversation?.needsHumanReview == true,
        hasOpenQuestion = conversation?.hasOpenProviderQuestion == true,
        conversationStarted = conversation?.hasStarted == true || graph.agentRuns.runsFor(taskId).isNotEmpty(),
        projectShare = projectShare,
    )
}

/** The live tags in their sidebar order, for a tag picker. */
internal suspend fun loadTagLines(graph: AndroidAppGraph): List<TagLine> = StructureOrder.orderByPosition(
    items = graph.taskStore.records(RegistryEntityNames.TAG)
        .filter { it.deletedAt == null }
        .mapNotNull { row ->
            row.fields[RegistryEntityFields.Tag.NAME].stringValue()?.let { name -> row to TagLine(row.id, name) }
        },
    position = { it.first.fields[RegistryEntityFields.Tag.POSITION].numberValue() },
    label = { it.second.name },
).map { it.second }

/** When the task was added: the creation instant in the device zone, else its creation day. */
private fun formatAddedOn(createdAt: String?, created: String?, languageTag: String): String? {
    val locale = Locale.forLanguageTag(languageTag)
    createdAt?.let { stamp ->
        runCatching {
            DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
                .withLocale(locale)
                .format(Instant.parse(stamp).atZone(ZoneId.systemDefault()))
        }.getOrNull()?.let { return it }
    }
    return created?.let { formatDay(it, languageTag) }
}

internal fun formatDay(day: String, languageTag: String): String = runCatching {
    DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)
        .withLocale(Locale.forLanguageTag(languageTag))
        .format(LocalDate.parse(day.take(10)))
}.getOrDefault(day)

private fun JsonValue?.longValue(): Long? = when (this) {
    is JsonValue.IntegerValue -> value
    is JsonValue.DecimalValue -> value.toLong()
    else -> null
}

private fun JsonValue?.numberValue(): Double? = when (this) {
    is JsonValue.IntegerValue -> value.toDouble()
    is JsonValue.DecimalValue -> value
    else -> null
}
