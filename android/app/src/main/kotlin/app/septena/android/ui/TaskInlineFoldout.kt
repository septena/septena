package app.septena.android.ui

import app.septena.ui.FencedCodeBlocksStrip
import app.septena.ui.NotesStepFocus
import app.septena.ui.formatShortLocalDay
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.core.JsonValue
import app.septena.core.RecurrenceRule
import app.septena.core.OrdinalWeekday
import app.septena.core.NotesBase
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryMenuNode
import app.septena.core.TaskPageBlockKinds
import app.septena.core.TaskPageDepths
import app.septena.core.TaskTimeSlot
import app.septena.core.WireTimestamp
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.ui.AgentSparkleBubbleGlyph
import app.septena.ui.TaskBoxMarks
import app.septena.ui.AttachmentSmallGlyph
import app.septena.ui.BellSmallGlyph
import app.septena.ui.CalendarSmallGlyph
import app.septena.ui.ChecklistSmallGlyph
import app.septena.ui.ChecklistSuggestion
import app.septena.ui.ChevronUpGlyph
import app.septena.ui.DeadlineFlagGlyph
import app.septena.ui.OpenTaskPageGlyph
import app.septena.ui.PlusSmallGlyph
import app.septena.ui.ChevronLeftGlyph
import app.septena.ui.ChevronRightGlyph
import app.septena.ui.checklistCopy
import app.septena.ui.checklistAddTyped
import app.septena.ui.MoreDotsGlyph
import app.septena.ui.RegistryIconGlyph
import app.septena.ui.RepeatSmallGlyph
import app.septena.ui.PlusGlyph
import app.septena.ui.SeptenaGlyph
import app.septena.ui.SeptenaIconKind
import app.septena.ui.projectIconKind
import app.septena.ui.SeptenaTaskCheckbox
import app.septena.ui.StarGlyph
import app.septena.ui.TagSmallGlyph
import app.septena.ui.TaskCardMetrics
import app.septena.ui.TaskCardPosition
import app.septena.ui.TaskCardSlice
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.ZoneId
import app.septena.core.generated.RegistrySymbolMotion
import app.septena.ui.symbolMotion
import app.septena.ui.taskPlaceKey

/**
 * Things-style expand-in-place task foldout (`TaskPageDepths.INLINE`, ADR 0029):
 * renders inline inside the row's glass card slice with checkbox, title, notes,
 * inline checklist/references/attachments, and a horizontal pill rail that opens
 * the same pickers as the full page in sheets. Folding or opening the full page
 * autosaves pending text edits first.
 */
@Composable
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
internal fun TaskInlineFoldout(
    graph: AndroidAppGraph,
    taskId: String,
    fallbackTitle: String,
    fallbackCompleted: Boolean,
    position: TaskCardPosition,
    isDark: Boolean,
    hasActiveTexture: Boolean,
    onOpenFullPage: (String) -> Unit,
    onCollapse: () -> Unit,
    /** A starter task's button (#938): opens Settings on this page id. The open row folds first. */
    onOpenSettingsPage: ((String) -> Unit)? = null,
    modifier: Modifier = Modifier,
    /**
     * An inline-create draft (InlineDraft.kt): the title field takes focus,
     * Return with a blank title folds, and a fold with nothing typed purges it.
     */
    isDraft: Boolean = false,
    /**
     * True while the host still shows this row expanded. A lazy list disposes a
     * row that scrolls off screen; that is not a fold, so a draft is kept.
     */
    isStillOpen: () -> Boolean = { false },
    /** Called at each user write and completion, before it runs (Inbox zero, spec §2 item 3). */
    onUserWrite: () -> Unit = {},
    /** The open area or project page (`taskPlaceKey`): the list pill hides when it names that page (#1859). */
    pagePlaceKey: String? = null,
    /** The marks the row drew in its box before it opened: the box keeps them (ADR 0068, #1091). */
    boxMarks: TaskBoxMarks? = null,
    /**
     * A control the row menu asked for (Set ▸ Reminder, Repeat, Tags; More ▸ Add Reference):
     * an attribute id or `references`. The foldout opens it once the task has loaded.
     */
    revealAttribute: String? = null,
    onRevealConsumed: () -> Unit = {},
    /** The task's project is shared: the ⋯ menu offers Assign To. */
    canAssign: Boolean = false,
    /** The row menu's handlers, for the task actions in the ⋯ menu (Waiting On, Assign To, Duplicate, Share, Delete). */
    onTaskAction: ((String) -> Unit)? = null,
) {
    val languageTag = LocalConfiguration.current.locales[0].toLanguageTag()
    val labels = remember(languageTag) { TaskDetailLabels.fromRegistry(languageTag) }
    val attributes = remember(languageTag) { RegistryCatalog.taskAttributes(languageTag) }
    val dataVersion by graph.sync.dataVersion.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val haptics = rememberSeptenaHaptics()

    var data by remember(taskId) { mutableStateOf<TaskDetailData?>(null) }
    // The quick view shows the conversation once it has started (registry
    // `inlineWhenStarted`): an agent's question or hand-off reads in place.
    val conversationStarted = data?.conversationStarted == true
    var titleDraft by remember(taskId) { mutableStateOf(fallbackTitle) }
    var notesDraft by remember(taskId) { mutableStateOf("") }
    val stepFocus = remember(taskId) { NotesStepFocus() }
    var titleBase by remember(taskId) { mutableStateOf(fallbackTitle) }
    var notesBase by remember(taskId) { mutableStateOf("") }
    var textIsDirty by remember(taskId) { mutableStateOf(false) }
    var saving by remember(taskId) { mutableStateOf(false) }
    var saveFailed by remember(taskId) { mutableStateOf(false) }
    var openSheet by remember(taskId) { mutableStateOf<String?>(null) }
    var tagFilterDraft by remember(taskId) { mutableStateOf("") }
    var pendingRescheduleDay by remember(taskId) { mutableStateOf<String?>(null) }
    // Inline disclosure (docs/TASK_DISCLOSURE_SPEC.md): the blocks the person opened
    // (checklist, attachments, references, conversation), the ⋯ menu, and the Add
    // Reference dialog that More ▸ Add Reference opens.
    var revealed by remember(taskId) { mutableStateOf(emptySet<String>()) }
    var moreMenuOpen by remember(taskId) { mutableStateOf(false) }
    // The ⋯ submenu open in place (Set ▸, More ▸), or null for the first level.
    var moreSubmenu by remember(taskId) { mutableStateOf<String?>(null) }
    var addReferenceOpen by remember(taskId) { mutableStateOf(false) }
    val checklistDrafts = remember(taskId) { mutableStateMapOf<String, String>() }
    var focusedChecklistId by remember(taskId) { mutableStateOf<String?>(null) }

    LaunchedEffect(graph, taskId, dataVersion) {
        val loaded = withContext(Dispatchers.IO) { loadTaskDetail(graph, taskId) }
        data = loaded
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

    // Opening a faded task keeps it once per visit (docs/TASK_FADE_SPEC.md §4).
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

    suspend fun persistTextSnapshot(
        snapshot: TaskDetailData?,
        rawTitle: String,
        rawNotes: String,
        baseTitle: String,
        baseNotes: String,
    ): Boolean {
        val current = snapshot ?: return true
        if (current.task.deletedAt != null) return true
        val title = rawTitle.trim()
        if (title.isEmpty()) return false
        val currentTitle = current.task.fields[RegistryEntityFields.Task.TITLE].stringValue().orEmpty()
        if (isDraft && currentTitle.isBlank()) {
            // The draft's first title: tokens, `# Heading`, and the deferred push (InlineDraft.kt).
            val commit = withContext(Dispatchers.IO) { graph.commitInlineDraft(taskId, title, rawNotes) }
            graph.sync.noteLocalChange()
            graph.sync.requestSync()
            return commit != InlineDraftCommit.NoChange
        }
        val currentNotes = current.task.fields[RegistryEntityFields.Task.NOTES].stringValue().orEmpty()
        val notes = rawNotes.trim()
        val titleChanged = title != currentTitle && title != baseTitle.trim()
        val notesChanged = notes != currentNotes && notes != baseNotes.trim()
        if (!titleChanged && !notesChanged) return true
        val changes = buildMap<String, JsonValue> {
            if (titleChanged) put(RegistryEntityFields.Task.TITLE, JsonValue.StringValue(title))
            if (notesChanged) put(RegistryEntityFields.Task.NOTES, JsonValue.stringOrNull(notes.ifEmpty { null }))
        }
        withContext(Dispatchers.IO) {
            graph.captureTaskEdit(taskId) {
                check(
                    graph.taskMutator.updateFields(
                        taskId,
                        changes,
                        notesBase = NotesBase(baseNotes.ifEmpty { null }),
                    ) != null,
                )
            }
        }
        graph.sync.noteLocalChange()
        graph.sync.requestSync()
        return true
    }

    suspend fun saveTextFields(): Boolean {
        val ok = persistTextSnapshot(data, titleDraft, notesDraft, titleBase, notesBase)
        if (ok) {
            titleBase = titleDraft.trim()
            notesBase = notesDraft.trim()
            textIsDirty = false
            saveFailed = false
        } else {
            saveFailed = true
        }
        return ok
    }

    val latestData by rememberUpdatedState(data)
    val latestTitle by rememberUpdatedState(titleDraft)
    val latestNotes by rememberUpdatedState(notesDraft)
    val latestTitleBase by rememberUpdatedState(titleBase)
    val latestNotesBase by rememberUpdatedState(notesBase)
    val latestDirty by rememberUpdatedState(textIsDirty)

    // Folding by tapping another row or leaving the list autosaves pending text edits.
    DisposableEffect(taskId) {
        onDispose {
            if (isDraft && latestTitle.isBlank() && !isStillOpen()) {
                // Nothing typed: drop the draft. It never left this device.
                graph.launch {
                    if (runCatching { graph.discardInlineDraftIfEmpty(taskId) }.getOrDefault(false)) {
                        graph.sync.noteLocalChange()
                    }
                }
            } else if (latestDirty) {
                val snap = latestData
                val t = latestTitle
                val n = latestNotes
                val tb = latestTitleBase
                val nb = latestNotesBase
                graph.launch { runCatching { persistTextSnapshot(snap, t, n, tb, nb) } }
            }
        }
    }

    fun saveThen(then: () -> Unit) {
        // A blank draft folds at once; the fold drops it (Apple: blank Return only closes).
        if (!textIsDirty || data == null || (isDraft && titleDraft.isBlank())) {
            then()
            return
        }
        if (saving) return
        scope.launch {
            saving = true
            val saved = runCatching { saveTextFields() }.getOrElse { false }
            saving = false
            if (saved) then() else saveFailed = true
        }
    }

    fun handleCollapse() = saveThen(onCollapse)
    fun handleOpenFullPage() = saveThen { onOpenFullPage(taskId) }

    BackHandler(enabled = openSheet == null, onBack = ::handleCollapse)

    val titleFocus = remember(taskId) { FocusRequester() }

    val taskFields = data?.task?.fields.orEmpty()
    val deleted = data?.task?.deletedAt != null
    val status = taskFields[RegistryEntityFields.Task.STATUS].stringValue()
    val isCompleted = if (data != null) {
        status == RegistryEntityEnums.TaskStatus.DONE || status == RegistryEntityEnums.TaskStatus.CHECKLIST_CHECKED
    } else {
        fallbackCompleted
    }
    val isStarred = taskFields[RegistryEntityFields.Task.STARRED].booleanValue() == true
    val scheduled = taskFields[RegistryEntityFields.Task.SCHEDULED].stringValue()
    val isToday = taskFields[RegistryEntityFields.Task.TODAY].booleanValue() == true
    val startTime = taskFields[RegistryEntityFields.Task.START_TIME].stringValue()
    val durationMinutes = taskFields[RegistryEntityFields.Task.DURATION_MINUTES].longValue()?.toInt()
    val timeSlotText = TaskTimeSlot.format(startTime, durationMinutes)
    val todayDate = graph.clock.today(graph.clock.now())
    val todayLabel = RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag).orEmpty()
    val tomorrowLabel = RegistryCatalog.tomorrowLabel(languageTag)
    val whenDateText = when {
        isToday -> todayLabel
        scheduled != null -> runCatching { LocalDate.parse(scheduled.take(10)) }.getOrNull()
            ?.let { formatShortLocalDay(it, todayDate, todayLabel, tomorrowLabel, languageTag) }
            ?: formatDay(scheduled, languageTag)
        else -> null
    }
    val whenShortValue = when {
        whenDateText != null && timeSlotText != null -> "$whenDateText · $timeSlotText"
        whenDateText != null -> whenDateText
        timeSlotText != null -> timeSlotText
        else -> null
    }
    val deadline = taskFields[RegistryEntityFields.Task.DEADLINE].stringValue()
    val deadlineIsOverdue = deadline?.let {
        runCatching { !LocalDate.parse(it.take(10)).isAfter(todayDate) }.getOrDefault(false)
    } ?: false
    val deadlineShortValue = deadline?.let {
        runCatching { LocalDate.parse(it.take(10)) }.getOrNull()
            ?.let { d -> formatShortLocalDay(d, todayDate, todayLabel, tomorrowLabel, languageTag) }
            ?: formatDay(it, languageTag)
    }
    val reminderAt = taskFields[RegistryEntityFields.Task.REMINDER_AT].stringValue()
    val reminderMode = taskFields[RegistryEntityFields.Task.REMINDER_MODE].stringValue()
    val reminderShortValue = reminderAt?.let {
        formatReminder(
            reminderAt = it,
            reminderMode = reminderMode,
            snoozedUntil = taskFields[RegistryEntityFields.Task.REMINDER_SNOOZED_UNTIL].stringValue(),
            today = todayDate,
            languageTag = languageTag,
        )
    }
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
    val repeatSummary = labels.repeatUnits.firstOrNull { it.value == repeatUnit }?.title?.let { unitTitle ->
        if (repeatInterval > 1L) "$repeatInterval × $unitTitle" else unitTitle
    }
    val selectedProjectId = taskFields[RegistryEntityFields.Task.PROJECT].stringValue()
    val selectedProject = data?.projects?.firstOrNull { it.id == selectedProjectId }
    val selectedAreaId = taskFields[RegistryEntityFields.Task.AREA].stringValue()
        ?: selectedProject?.parentAreaId
    val selectedArea = data?.areas?.firstOrNull { it.id == selectedAreaId }
    val listShortValue = selectedProject?.title ?: selectedArea?.title

    // A draft's title tokens, offered while the draft has no stored title yet and only
    // for fields still unset (Apple `detectedTokens` / `isUnset`). `# Name` in a project
    // makes a heading instead, so it offers nothing.
    val storedTitle = taskFields[RegistryEntityFields.Task.TITLE].stringValue().orEmpty()
    val rawAreaId = taskFields[RegistryEntityFields.Task.AREA].stringValue()
    val draftTokens = if (!isDraft || data == null || storedTitle.isNotBlank() ||
        (selectedProjectId != null && InlineTitleTokens.headingTitle(titleDraft.trim()) != null)
    ) {
        emptyList()
    } else {
        InlineTitleTokens.detect(
            raw = titleDraft,
            projects = data?.projects.orEmpty().map { it.id to it.title },
            areas = data?.areas.orEmpty().map { it.id to it.title },
            today = todayDate,
        ).filter { token ->
            when (token.kind) {
                InlineTitleTokens.Kind.Today, InlineTitleTokens.Kind.Date -> !isToday && scheduled == null
                InlineTitleTokens.Kind.Project -> selectedProjectId == null
                InlineTitleTokens.Kind.Area -> rawAreaId == null && selectedProjectId == null
            }
        }
    }
    // Checklist add-field suggestions (#860): while a new item in a Checklist is
    // typed, the core's matches, then Add "…". Typing alone changes nothing.
    var checklistMatches by remember(taskId) { mutableStateOf<List<ChecklistSuggestion>?>(null) }
    val suggestsChecklist = isDraft && data != null && storedTitle.isBlank() && selectedProjectId != null
    LaunchedEffect(taskId, suggestsChecklist, titleDraft) {
        if (!suggestsChecklist || selectedProjectId == null) {
            checklistMatches = null
            return@LaunchedEffect
        }
        if (titleDraft.isNotBlank()) kotlinx.coroutines.delay(120L)
        checklistMatches = withContext(Dispatchers.IO) {
            runCatching { graph.checklistSuggestions(selectedProjectId, titleDraft, languageTag) }.getOrNull()
        }
    }
    val chipDayFormat = remember(languageTag) {
        java.time.format.DateTimeFormatter.ofPattern("MMM d", java.util.Locale.forLanguageTag(languageTag))
    }
    fun tokenLabel(token: InlineTitleTokens.Detected): String = when (token.kind) {
        InlineTitleTokens.Kind.Today -> todayLabel
        InlineTitleTokens.Kind.Date -> when (token.day) {
            todayDate -> todayLabel
            todayDate.plusDays(1) -> tomorrowLabel
            else -> token.day?.let(chipDayFormat::format).orEmpty()
        }
        InlineTitleTokens.Kind.Project, InlineTitleTokens.Kind.Area -> token.title.orEmpty()
    }
    val selectedTagIds = (taskFields[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)
        ?.values?.mapNotNull { it.stringValue() }.orEmpty()
    val selectedTagNames = data?.tags.orEmpty().filter { it.id in selectedTagIds }.map(TagLine::name)
    val tagsShortValue = when (selectedTagNames.size) {
        0 -> null
        1 -> selectedTagNames[0]
        else -> "${selectedTagNames[0]} +${selectedTagNames.size - 1}"
    }
    val checklistItems = data?.checklist.orEmpty()
    val checklistDone = checklistItems.count(ChecklistLine::checked)
    val checklistSummary = if (checklistItems.isNotEmpty()) "$checklistDone/${checklistItems.size}" else null
    val attachmentCount = data?.attachmentCount ?: 0

    val savedTask = data?.task
    val canEdit = savedTask != null && !deleted && !saving
    // A new draft opens with the keyboard on its title (Apple focuses deferred-create drafts only).
    // Keyed on the load: the field takes focus once it can be edited.
    val draftCanFocus = isDraft && savedTask != null && !deleted
    LaunchedEffect(taskId, draftCanFocus) {
        if (draftCanFocus) runCatching { titleFocus.requestFocus() }
    }
    val completeAction = toggleCompleteLabel(selectedProject?.isChecklist == true, isCompleted, languageTag)
    val openAction = RegistryCatalog.actionTitle(RegistryActionIds.TASK_OPEN, languageTag = languageTag).orEmpty()
    val collapseAction = RegistryCatalog.actionTitle(RegistryActionIds.DO_DONE, languageTag = languageTag).orEmpty()
    val addChecklistAction = RegistryCatalog.actionTitle(RegistryActionIds.TASK_ADD_CHECKLIST_ITEM, languageTag = languageTag).orEmpty()
    val toggleChecklistAction = RegistryCatalog.actionTitle(RegistryActionIds.TASK_TOGGLE_CHECKLIST_ITEM, languageTag = languageTag).orEmpty()
    val deleteChecklistAction = RegistryCatalog.actionTitle(RegistryActionIds.TASK_DELETE_CHECKLIST_ITEM, languageTag = languageTag).orEmpty()
    val repeatPauseAction = RegistryCatalog.actionTitle(
        RegistryActionIds.TASK_PAUSE_RESUME_REPEAT,
        field = if (recurrencePaused) "activeTitle" else "title",
        languageTag = languageTag,
    ).orEmpty()

    // The quick editor's tiers (docs/TASK_DISCLOSURE_SPEC.md §1): the add icons, and the ⋯
    // menu's folded and `more` attributes this editor has a control for (Paste has none here).
    val iconAttributes = remember(languageTag) {
        RegistryCatalog.inlineAttributes("icon", languageTag = languageTag).filter { it.id in INLINE_CONTROLS }
    }
    val moreAttributes = remember(languageTag) {
        (RegistryCatalog.foldedAttributes("when", languageTag = languageTag) +
            RegistryCatalog.inlineAttributes("more", languageTag = languageTag))
            .filter { it.id in INLINE_CONTROLS }
    }
    val foldedBoardAttributes = remember(languageTag) {
        RegistryCatalog.foldedAttributes("when", withoutBoardRows = true, languageTag = languageTag)
            .filter { it.id in INLINE_CONTROLS }
    }
    fun attributeLabel(id: String): String = attributes.firstOrNull { it.id == id }?.label.orEmpty()
    fun actionTitle(id: String): String = RegistryCatalog.actionTitle(id, languageTag = languageTag).orEmpty()
    val starTitle = RegistryCatalog.actionAddTitle(RegistryActionIds.TASK_TOGGLE_STAR, languageTag).orEmpty()
    val unstarTitle = RegistryCatalog.actionTitle(RegistryActionIds.TASK_TOGGLE_STAR, field = "removeTitle", languageTag = languageTag).orEmpty()
    val editorMoreMenu = remember(languageTag) { RegistryCatalog.menuTree(EDITOR_MORE_MENU_ID, languageTag) }
    // The attributes an action of the ⋯ tree opens; the editorAttributes slot holds the rest.
    val editorOpenedAttributes = remember(editorMoreMenu) {
        fun walk(nodes: List<RegistryMenuNode>): List<String> = nodes.flatMap { node ->
            when (node) {
                is RegistryMenuNode.Action -> listOfNotNull(RegistryCatalog.actionOpensAttribute(node.id))
                is RegistryMenuNode.Submenu -> walk(node.items)
                else -> emptyList()
            }
        }
        walk(editorMoreMenu).toSet()
    }
    fun attributeHasAction(id: String): Boolean = id in editorOpenedAttributes
    val moreTitle = RegistryCatalog.submenuTitle(TASK_ROW_MENU_ID, MORE_SUBMENU_ID, languageTag).orEmpty()

    val accent = MaterialTheme.colorScheme.primary
    val todayGold = MaterialTheme.colorScheme.secondary
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant
    val overdueRed = app.septena.ui.overdueRed(isDark)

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
            onUserWrite()
        }
        save { graph.captureTaskEdit(taskId, mutation = block) }
    }

    fun writeChecklist(block: suspend () -> Unit) = save {
        block()
        graph.touchTask(taskId)
    }

    /** Applies a chip's field to the draft and takes its words out of the title (Apple `applyToken`). */
    fun applyDraftToken(token: InlineTitleTokens.Detected) {
        save {
            when (token.kind) {
                InlineTitleTokens.Kind.Today -> check(graph.taskMutator.setToday(taskId, enabled = true) != null)
                InlineTitleTokens.Kind.Date -> token.day?.let { check(graph.taskMutator.setWhen(taskId, it.toString()) != null) }
                InlineTitleTokens.Kind.Project ->
                    check(graph.taskMutator.moveToList(taskId, area = null, project = token.id) != null)
                InlineTitleTokens.Kind.Area ->
                    check(graph.taskMutator.moveToList(taskId, area = token.id, project = null) != null)
            }
        }
        titleDraft = InlineTitleTokens.removing(token.phrase, titleDraft)
        textIsDirty = true
    }

    fun toggleComplete() {
        if (!canEdit) return
        if (isCompleted) {
            // `reopen` gives a checked Checklist row the core reopen patch (#860). No haptic, as on Apple.
            save { graph.captureTaskEdit(taskId) { check(graph.taskMutator.reopen(taskId) != null) } }
        } else {
            haptics.play(completionPattern(isToday = isToday, clearedToday = false))
            onUserWrite()
            save { check(graph.completeTaskSettling(taskId)) }
            onCollapse()
        }
    }

    fun toggleStarred() = write { check(graph.taskMutator.setStarred(taskId, !isStarred) != null) }

    fun setWhen(
        day: String?,
        mode: app.septena.sharedcore.RescheduleMode = app.septena.sharedcore.RescheduleMode.MAKE_EXCEPTION,
    ) = write {
        check(graph.taskMutator.setWhen(taskId, day, mode) != null)
        // Scheduling is engagement: an agent proposal is accepted (as iOS).
        graph.taskMutator.acknowledge(taskId)
    }

    fun setTimeSlot(start: String?, duration: Int?) {
        val zone = start?.let { ZoneId.systemDefault().id }
        write { check(graph.taskMutator.setTimeSlot(taskId, start, duration?.toLong(), zone) != null) }
    }

    fun setDeadline(day: String?) = write { check(graph.taskMutator.setDeadline(taskId, day) != null) }

    fun setReminder(at: String?, mode: String?) = write { check(graph.taskMutator.setReminder(taskId, at, mode) != null) }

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

    fun setTag(tagId: String, selected: Boolean) {
        write {
            val currentTask = graph.taskStore.record(RegistryEntityNames.TASK, taskId) ?: error("Task is unavailable")
            val currentIds = (currentTask.fields[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)
                ?.values?.mapNotNull { it.stringValue() }.orEmpty()
            val nextIds = if (selected) (currentIds + tagId).distinct() else currentIds - tagId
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
                }
            }.onSuccess {
                tagFilterDraft = ""
                graph.sync.noteLocalChange()
                graph.sync.requestSync()
            }.onFailure { saveFailed = true }
            saving = false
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

    fun setRepeatPaused(paused: Boolean) = write {
        check(
            graph.taskMutator.updateFields(
                taskId,
                mapOf(RegistryEntityFields.Task.RECURRENCE_PAUSED to JsonValue.BooleanValue(paused)),
            ) != null,
        )
    }

    /** The step addChecklistItem just made: its field takes focus once it draws. */
    var autoFocusChecklistId by remember(taskId) { mutableStateOf<String?>(null) }

    fun addChecklistItem() {
        if (!canEdit) return
        if (checklistItems.size.toLong() >= RegistryEntityLimits.MAX_CHECKLIST_ITEMS_PER_TASK) return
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
            autoFocusChecklistId = item.id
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

    // Inline, a checklist, attachments or references block shows when it has content
    // or the person opened it (registry `inlineWhenSet`). The embedded references
    // section hides itself while it has nothing to show.
    val shownKinds = buildSet {
        addAll(revealed)
        if (checklistItems.isNotEmpty()) add(TaskPageBlockKinds.CHECKLIST)
        if (attachmentCount > 0) add(TaskPageBlockKinds.ATTACHMENTS)
        add(TaskPageBlockKinds.REFERENCES)
    }
    val blockKinds = remember(languageTag, conversationStarted, shownKinds) {
        RegistryCatalog.taskPageBlocks(
            TaskPageDepths.INLINE,
            languageTag = languageTag,
            conversationStarted = conversationStarted,
            shownKinds = shownKinds,
        ).map { it.kind }.toSet()
    }
    val showChecklistBlock = TaskPageBlockKinds.CHECKLIST in blockKinds
    val showAttachmentsBlock = TaskPageBlockKinds.ATTACHMENTS in blockKinds
    val showReferencesBlock = TaskPageBlockKinds.REFERENCES in blockKinds && savedTask != null
    val isOpenTask = status == RegistryEntityEnums.TaskStatus.OPEN && !deleted

    fun reveal(kind: String) {
        if (kind !in revealed) revealed = revealed + kind
    }

    fun cancelTask() {
        if (!canEdit) return
        write { graph.taskMutator.cancel(taskId) }
        onCollapse()
    }

    /** Opens one attribute's control in the quick editor (web `revealAttribute`). */
    fun revealControl(id: String) {
        when (id) {
            RegistryTaskAttributeIds.WHEN,
            RegistryTaskAttributeIds.DEADLINE,
            RegistryTaskAttributeIds.REMINDER,
            RegistryTaskAttributeIds.LIST,
            RegistryTaskAttributeIds.TAGS -> openSheet = id
            RegistryTaskAttributeIds.REPEAT -> {
                if (repeatUnit == null) setRepeat(RegistryEntityEnums.RecurrenceUnit.WEEK)
                openSheet = id
            }
            RegistryTaskAttributeIds.STAR -> toggleStarred()
            RegistryTaskAttributeIds.CHECKLIST -> {
                reveal(TaskPageBlockKinds.CHECKLIST)
                if (checklistItems.isEmpty()) addChecklistItem()
            }
            CHECKLIST_ADD_REQUEST -> {
                reveal(TaskPageBlockKinds.CHECKLIST)
                addChecklistItem()
            }
            RegistryTaskAttributeIds.ATTACHMENTS -> reveal(TaskPageBlockKinds.ATTACHMENTS)
            RegistryTaskAttributeIds.DISCUSS -> reveal(TaskPageBlockKinds.CONVERSATION)
            TaskPageBlockKinds.REFERENCES -> {
                reveal(TaskPageBlockKinds.REFERENCES)
                addReferenceOpen = true
            }
        }
    }

    // The row menu's request opens its control once the task has loaded.
    LaunchedEffect(revealAttribute, savedTask != null) {
        val requested = revealAttribute ?: return@LaunchedEffect
        if (savedTask == null) return@LaunchedEffect
        revealControl(requested)
        onRevealConsumed()
    }
    val canAddMoreChecklist = checklistItems.size.toLong() < RegistryEntityLimits.MAX_CHECKLIST_ITEMS_PER_TASK

    TaskCardSlice(
        position = position,
        isSelected = false,
        isDark = isDark,
        hasActiveTexture = hasActiveTexture,
        modifier = modifier,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = TaskCardMetrics.ContentInset, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (TaskPageBlockKinds.HEADER in blockKinds) {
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
                        dashed = boxMarks?.dashed == true && !isCompleted,
                        cornerDot = boxMarks?.cornerDot == true,
                        boxOpacity = boxMarks?.boxOpacity ?: 1f,
                        innerMark = boxMarks?.innerMark,
                    )
                    Spacer(modifier = Modifier.width(TaskCardMetrics.IconTextGap))
                    Box(modifier = Modifier.weight(1f)) {
                        if (titleDraft.isEmpty()) {
                            Text(
                                text = labels.field(RegistryTaskDetail.Fields.TITLE),
                                fontSize = 16.sp,
                                lineHeight = 21.sp,
                                fontWeight = FontWeight.Medium,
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
                            enabled = canEdit,
                            textStyle = MaterialTheme.typography.bodyLarge.copy(
                                fontSize = 16.sp,
                                lineHeight = 21.sp,
                                fontWeight = FontWeight.Medium,
                                color = if (isCompleted) mutedInk.copy(alpha = 0.72f) else MaterialTheme.colorScheme.onSurface,
                                textDecoration = if (isCompleted) TextDecoration.LineThrough else TextDecoration.None,
                            ),
                            cursorBrush = SolidColor(accent),
                            maxLines = 4,
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                            keyboardActions = KeyboardActions(onDone = { handleCollapse() }),
                            modifier = Modifier
                                .fillMaxWidth()
                                .focusRequester(titleFocus)
                                .semantics { contentDescription = labels.field(RegistryTaskDetail.Fields.TITLE) },
                        )
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(
                            onClick = ::handleOpenFullPage,
                            enabled = !saving,
                            modifier = Modifier
                                .size(34.dp)
                                .semantics { contentDescription = openAction },
                        ) {
                            OpenTaskPageGlyph(tint = mutedInk, size = 16.dp)
                        }
                        IconButton(
                            onClick = ::handleCollapse,
                            enabled = !saving,
                            modifier = Modifier
                                .size(34.dp)
                                .semantics { contentDescription = collapseAction },
                        ) {
                            ChevronUpGlyph(tint = mutedInk, size = 15.dp)
                        }
                    }
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = TaskCardMetrics.LeadingColumnWidth + TaskCardMetrics.IconTextGap),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (draftTokens.isNotEmpty()) {
                    // Tap-to-apply chips for what the draft's title names (Apple `quickEntryChips`).
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        draftTokens.forEach { token ->
                            InlineAttributePill(
                                label = tokenLabel(token),
                                isSet = false,
                                isActive = false,
                                isDark = isDark,
                                enabled = canEdit,
                                tint = accent,
                                icon = { tint ->
                                    when (token.kind) {
                                        InlineTitleTokens.Kind.Today ->
                                            SeptenaGlyph(kind = SeptenaIconKind.Today, tint = tint, size = 13.dp)
                                        InlineTitleTokens.Kind.Date -> CalendarSmallGlyph(tint = tint, size = 13.dp)
                                        InlineTitleTokens.Kind.Project -> SeptenaGlyph(
                                            kind = projectIconKind(data?.projects?.any { it.id == token.id && it.isChecklist } == true),
                                            tint = tint,
                                            size = 13.dp,
                                        )
                                        InlineTitleTokens.Kind.Area ->
                                            SeptenaGlyph(kind = SeptenaIconKind.Area, tint = tint, size = 13.dp)
                                    }
                                },
                                onClick = { applyDraftToken(token) },
                            )
                        }
                    }
                }

                val matches = checklistMatches
                if (matches != null && titleDraft.isNotBlank()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState())
                            .semantics { contentDescription = checklistCopy("addItem", languageTag) },
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        matches.forEach { match ->
                            InlineAttributePill(
                                label = match.label,
                                isSet = !match.isChecked,
                                isActive = false,
                                isDark = isDark,
                                // An active row is already on the list: nothing to do.
                                enabled = canEdit && match.isChecked,
                                tint = accent,
                                icon = { tint -> SeptenaGlyph(kind = SeptenaIconKind.Logbook, tint = tint, size = 13.dp) },
                                onClick = {
                                    // Reopen the same row; the blank draft drops on fold.
                                    titleDraft = ""
                                    textIsDirty = false
                                    graph.launch {
                                        graph.reopenTask(match.taskId)
                                        graph.sync.noteLocalChange()
                                        graph.sync.requestSync()
                                    }
                                    onCollapse()
                                },
                            )
                        }
                        InlineAttributePill(
                            label = checklistAddTyped(titleDraft.trim(), languageTag),
                            isSet = false,
                            isActive = false,
                            isDark = isDark,
                            enabled = canEdit,
                            tint = accent,
                            icon = { tint -> PlusGlyph(tint = tint, size = 13.dp) },
                            onClick = ::handleCollapse,
                        )
                    }
                }

                if (TaskPageBlockKinds.NOTES in blockKinds) {
                    val notesLabel = labels.field(RegistryTaskDetail.Fields.NOTES)
                    val notesContext = LocalContext.current
                    val notesView = LocalView.current
                    Box(modifier = Modifier.fillMaxWidth()) {
                        if (notesDraft.isEmpty()) {
                            Text(
                                text = notesLabel,
                                fontSize = 14.5.sp,
                                lineHeight = 20.sp,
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
                            enabled = canEdit,
                            textStyle = MaterialTheme.typography.bodyMedium.copy(
                                fontSize = 14.5.sp,
                                lineHeight = 20.sp,
                                color = MaterialTheme.colorScheme.onSurface,
                            ),
                            cursorBrush = SolidColor(accent),
                            minLines = 1,
                            maxLines = 6,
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
                    // A starter task's button under its notes (#938), found by the saved title.
                    val starterAction = remember(titleBase, languageTag) {
                        RegistryCatalog.starterTaskAction(titleBase, languageTag)
                    }
                    if (starterAction != null && onOpenSettingsPage != null && !isDraft) {
                        TextButton(onClick = { onOpenSettingsPage(starterAction.settingsPage) }) {
                            Text(starterAction.label, color = accent)
                        }
                    }
                }

                if (showChecklistBlock) {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        checklistItems.forEachIndexed { index, item ->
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
                                autoFocus = autoFocusChecklistId == item.id,
                                onAutoFocused = { autoFocusChecklistId = null },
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
                                horizontalPadding = 0.dp,
                            )
                        }
                        if (canEdit && canAddMoreChecklist) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable(onClick = ::addChecklistItem)
                                    .padding(vertical = 6.dp),
                            ) {
                                Box(
                                    contentAlignment = Alignment.Center,
                                    modifier = Modifier.width(TaskCardMetrics.LeadingColumnWidth),
                                ) {
                                    PlusSmallGlyph(tint = accent, size = 14.dp)
                                }
                                Spacer(modifier = Modifier.width(TaskCardMetrics.IconTextGap))
                                Text(
                                    text = addChecklistAction,
                                    fontSize = 14.sp,
                                    lineHeight = 18.sp,
                                    color = accent,
                                )
                            }
                        }
                    }
                }

                if (showReferencesBlock) {
                    TaskReferencesSection(
                        graph = graph,
                        taskId = taskId,
                        heading = null,
                        canEdit = canEdit,
                        taskTitle = titleDraft,
                        taskNotes = notesDraft,
                        showAddDialog = addReferenceOpen,
                        onShowAddDialogChange = { addReferenceOpen = it },
                        onOpenTask = { targetId -> saveThen { onOpenFullPage(targetId) } },
                        embedded = true,
                    )
                }

                if (TaskPageBlockKinds.ATTRIBUTES in blockKinds) {
                    // The quick editor's attribute bar (docs/TASK_DISCLOSURE_SPEC.md): a pill
                    // for each value that is set, then the inline icons and ⋯. A set value
                    // never hides; an empty one is an icon or a ⋯ item, never a pill.
                    val hasTimeValue = whenShortValue != null || deadline != null || reminderAt != null || repeatUnit != null
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(
                            modifier = Modifier
                                .weight(1f)
                                .horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (hasTimeValue) {
                                WhenSummaryPill(
                                    label = attributeLabel(RegistryTaskAttributeIds.WHEN),
                                    isDark = isDark,
                                    enabled = canEdit,
                                    tint = accent,
                                    onClick = { openSheet = RegistryTaskAttributeIds.WHEN },
                                ) {
                                    if (whenShortValue != null) {
                                        if (isToday) {
                                            SeptenaGlyph(kind = SeptenaIconKind.Today, tint = todayGold, size = 13.dp)
                                        } else {
                                            CalendarSmallGlyph(tint = accent, size = 13.dp)
                                        }
                                        PillText(whenShortValue)
                                    }
                                    if (deadlineShortValue != null) {
                                        val flagTint = if (deadlineIsOverdue) overdueRed else accent
                                        DeadlineFlagGlyph(tint = flagTint, size = 12.dp)
                                        PillText(deadlineShortValue, color = if (deadlineIsOverdue) overdueRed else null)
                                    }
                                    if (reminderAt != null) {
                                        BellSmallGlyph(
                                            tint = accent,
                                            size = 12.dp,
                                            modifier = Modifier.symbolMotion(
                                                RegistrySymbolMotion.REMINDER_SET.kind,
                                                RegistrySymbolMotion.REMINDER_SET.trigger,
                                                value = true,
                                                whenTrue = true,
                                            ),
                                        )
                                    }
                                    if (repeatUnit != null) RepeatSmallGlyph(tint = accent, size = 12.dp)
                                }
                            }
                            if (listShortValue != null && taskPlaceKey(rawAreaId, selectedProjectId) != pagePlaceKey) {
                                InlineAttributePill(
                                    label = listShortValue,
                                    isSet = true,
                                    isActive = openSheet == RegistryTaskAttributeIds.LIST,
                                    isDark = isDark,
                                    enabled = canEdit,
                                    tint = accent,
                                    icon = { tint ->
                                        SeptenaGlyph(
                                            kind = selectedProject?.let { projectIconKind(it.isChecklist) } ?: SeptenaIconKind.Area,
                                            tint = tint,
                                            size = 13.dp,
                                        )
                                    },
                                    onClick = { openSheet = RegistryTaskAttributeIds.LIST },
                                )
                            }
                            selectedTagNames.forEach { tagName ->
                                InlineAttributePill(
                                    label = tagName,
                                    isSet = true,
                                    isActive = openSheet == RegistryTaskAttributeIds.TAGS,
                                    isDark = isDark,
                                    enabled = canEdit,
                                    tint = accent,
                                    icon = { tint -> TagSmallGlyph(tint = tint, size = 12.dp) },
                                    onClick = { openSheet = RegistryTaskAttributeIds.TAGS },
                                )
                            }
                            if (isStarred) {
                                IconButton(
                                    onClick = ::toggleStarred,
                                    enabled = canEdit,
                                    modifier = Modifier
                                        .size(30.dp)
                                        .semantics { contentDescription = unstarTitle },
                                ) {
                                    StarGlyph(
                                        filled = true,
                                        tint = todayGold,
                                        size = 14.dp,
                                        modifier = Modifier.symbolMotion(
                                            RegistrySymbolMotion.STAR.kind,
                                            RegistrySymbolMotion.STAR.trigger,
                                            value = true,
                                        ),
                                    )
                                }
                            }
                        }
                        iconAttributes.forEach { attribute ->
                            IconButton(
                                onClick = { revealControl(attribute.id) },
                                enabled = canEdit,
                                modifier = Modifier
                                    .size(32.dp)
                                    .semantics { contentDescription = attribute.label },
                            ) {
                                InlineAttributeGlyph(attribute.id, attribute.icon, tint = mutedInk, size = 15.dp)
                            }
                        }
                        Box {
                            IconButton(
                                onClick = { moreMenuOpen = true },
                                enabled = !saving,
                                modifier = Modifier
                                    .size(32.dp)
                                    .semantics { contentDescription = moreTitle },
                            ) {
                                MoreDotsGlyph(tint = mutedInk, size = 15.dp)
                            }
                            DropdownMenu(
                                expanded = moreMenuOpen,
                                onDismissRequest = {
                                    moreMenuOpen = false
                                    moreSubmenu = null
                                },
                            ) {
                                fun pick(then: () -> Unit) {
                                    moreMenuOpen = false
                                    moreSubmenu = null
                                    then()
                                }
                                val taskAction = onTaskAction

                                // One ⋯ action's handler; null leaves the item out.
                                fun handler(id: String): (() -> Unit)? {
                                    RegistryCatalog.actionOpensAttribute(id)
                                        ?.takeIf { it in INLINE_CONTROLS && canEdit }
                                        ?.let { attribute -> return { revealControl(attribute) } }
                                    return when (id) {
                                        RegistryActionIds.TASK_TOGGLE_STAR ->
                                            if (canEdit) ({ revealControl(RegistryTaskAttributeIds.STAR) }) else null
                                        RegistryActionIds.TASK_ADD_REFERENCE ->
                                            if (canEdit) ({ revealControl(TaskPageBlockKinds.REFERENCES) }) else null
                                        RegistryActionIds.TASK_OPEN -> ::handleOpenFullPage
                                        RegistryActionIds.TASK_CANCEL -> if (isOpenTask && canEdit) ::cancelTask else null
                                        RegistryActionIds.TASK_WAITING_ON ->
                                            if (isOpenTask && taskAction != null) ({ saveThen { taskAction(id) } }) else null
                                        RegistryActionIds.TASK_DUPLICATE, RegistryActionIds.TASK_SHARE ->
                                            taskAction?.let { action -> { saveThen { action(id) } } }
                                        RegistryActionIds.TASK_DELETE -> taskAction?.let { action -> { action(id) } }
                                        else -> null
                                    }
                                }

                                fun title(id: String): String = when (id) {
                                    RegistryActionIds.TASK_TOGGLE_STAR -> if (isStarred) unstarTitle else starTitle
                                    else -> actionTitle(id)
                                }

                                // The registry tree resolved to one level's rows (docs/TASK_DISCLOSURE_SPEC.md
                                // §1 rule 4). A submenu opens in place with a back row (Compose has no nested menu).
                                fun rows(nodes: List<RegistryMenuNode>): List<EditorMenuRow> {
                                    val out = mutableListOf<EditorMenuRow>()
                                    fun divider() {
                                        if (out.isNotEmpty() && out.last() !is EditorMenuRow.Divider) out += EditorMenuRow.Divider
                                    }
                                    nodes.forEach { node ->
                                        when (node) {
                                            RegistryMenuNode.Divider -> divider()
                                            is RegistryMenuNode.Action -> handler(node.id)?.let { run ->
                                                out += EditorMenuRow.Item(
                                                    title = title(node.id),
                                                    attributeId = RegistryCatalog.actionOpensAttribute(node.id)
                                                        ?: RegistryTaskAttributeIds.STAR.takeIf { node.id == RegistryActionIds.TASK_TOGGLE_STAR },
                                                    isDestructive = RegistryCatalog.actionRole(node.id) == "destructive",
                                                    onClick = run,
                                                )
                                            }
                                            is RegistryMenuNode.Slot -> if (node.slot == EDITOR_ATTRIBUTES_SLOT) {
                                                // The ⋯ attributes no registry action opens (Attachments).
                                                moreAttributes
                                                    .filter { it.id != RegistryTaskAttributeIds.STAR && !attributeHasAction(it.id) && canEdit }
                                                    .forEach { attribute ->
                                                        out += EditorMenuRow.Item(
                                                            title = attribute.label,
                                                            attributeId = attribute.id,
                                                            icon = attribute.icon,
                                                            onClick = { revealControl(attribute.id) },
                                                        )
                                                    }
                                            }
                                            is RegistryMenuNode.Submenu -> when {
                                                // Assign To lists the members in a dialog.
                                                node.id == ASSIGN_SUBMENU -> if (isOpenTask && canAssign && taskAction != null) {
                                                    out += EditorMenuRow.Item(
                                                        title = node.title,
                                                        onClick = { saveThen { taskAction(ASSIGN_SUBMENU) } },
                                                    )
                                                }
                                                rows(node.items).any { it is EditorMenuRow.Item } ->
                                                    out += EditorMenuRow.Submenu(node.id, node.title)
                                            }
                                        }
                                    }
                                    while (out.lastOrNull() is EditorMenuRow.Divider) out.removeAt(out.lastIndex)
                                    return out
                                }

                                val openSub = moreSubmenu?.let { id ->
                                    editorMoreMenu.filterIsInstance<RegistryMenuNode.Submenu>().firstOrNull { it.id == id }
                                }
                                if (openSub != null) {
                                    DropdownMenuItem(
                                        text = { Text(openSub.title) },
                                        leadingIcon = { ChevronLeftGlyph(tint = mutedInk, size = 15.dp) },
                                        onClick = { moreSubmenu = null },
                                    )
                                    HorizontalDivider()
                                }
                                rows(openSub?.items ?: editorMoreMenu).forEach { row ->
                                    when (row) {
                                        EditorMenuRow.Divider -> HorizontalDivider()
                                        is EditorMenuRow.Submenu -> DropdownMenuItem(
                                            text = { Text(row.title) },
                                            trailingIcon = { ChevronRightGlyph(tint = mutedInk, size = 14.dp) },
                                            onClick = { moreSubmenu = row.id },
                                        )
                                        is EditorMenuRow.Item -> DropdownMenuItem(
                                            text = {
                                                Text(row.title, color = if (row.isDestructive) overdueRed else Color.Unspecified)
                                            },
                                            leadingIcon = row.attributeId?.let { id ->
                                                { InlineAttributeGlyph(id, row.icon, tint = mutedInk, size = 15.dp) }
                                            },
                                            onClick = { pick(row.onClick) },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                if (showAttachmentsBlock && savedTask != null) {
                    TaskAttachmentsSection(
                        graph = graph,
                        taskId = taskId,
                        heading = null,
                        canEdit = canEdit,
                        languageTag = languageTag,
                        control = labels::control,
                        embedded = true,
                    )
                }

                if (TaskPageBlockKinds.CONVERSATION in blockKinds && savedTask != null) {
                    TaskConversationSection(
                        graph = graph,
                        taskId = taskId,
                        isTaskOpen = status == RegistryEntityEnums.TaskStatus.OPEN && !deleted,
                        canWrite = canEdit,
                    )
                }

                if (saveFailed) {
                    Text(
                        text = labels.saveError,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        }
    }

    openSheet?.let { sheetAttr ->
        val sheetLabel = attributes.firstOrNull { it.id == sheetAttr }?.label.orEmpty()
        ModalBottomSheet(
            onDismissRequest = { openSheet = null },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(bottom = 24.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                ) {
                    Text(
                        text = sheetLabel,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f),
                    )
                    if (sheetAttr == RegistryTaskAttributeIds.REPEAT) {
                        Switch(
                            checked = repeatUnit != null,
                            onCheckedChange = { on ->
                                if (on) setRepeat(repeatUnit ?: RegistryEntityEnums.RecurrenceUnit.WEEK)
                                else {
                                    setRepeat(null)
                                    openSheet = null
                                }
                            },
                            enabled = canEdit,
                        )
                    }
                }
                HorizontalDivider(
                    thickness = 0.5.dp,
                    color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.4f),
                )
                when (sheetAttr) {
                    RegistryTaskAttributeIds.WHEN -> TaskDateBoard(
                        attribute = RegistryTaskAttributeIds.WHEN,
                        initialDay = scheduled ?: if (isToday) todayDate.toString() else null,
                        today = todayDate,
                        languageTag = languageTag,
                        enabled = canEdit,
                        onSelect = { day ->
                            openSheet = null
                            if (app.septena.core.TaskMutator.needsFixedRepeatReschedulePrompt(taskFields, day)) {
                                pendingRescheduleDay = day
                            } else {
                                setWhen(day)
                            }
                        },
                        onClear = { openSheet = null; setWhen(null) },
                        startTime = startTime,
                        durationMinutes = durationMinutes,
                        onTimeSlotChange = { start, dur -> setTimeSlot(start, dur) },
                        onRepeat = { revealControl(RegistryTaskAttributeIds.REPEAT) },
                        repeatValue = repeatSummary,
                        // Deadline and Remind fold into When (docs/TASK_DISCLOSURE_SPEC.md §3).
                        folded = foldedBoardAttributes.map { attribute ->
                            FoldedBoardRow(
                                id = attribute.id,
                                label = attribute.label,
                                value = when (attribute.id) {
                                    RegistryTaskAttributeIds.DEADLINE -> deadlineShortValue
                                    RegistryTaskAttributeIds.REMINDER -> reminderShortValue
                                    else -> null
                                },
                                valueColor = overdueRed.takeIf { attribute.id == RegistryTaskAttributeIds.DEADLINE && deadlineIsOverdue },
                                icon = { tint -> InlineAttributeGlyph(attribute.id, attribute.icon, tint = tint, size = 14.dp) },
                                onActivate = { revealControl(attribute.id) },
                            )
                        },
                    )

                    RegistryTaskAttributeIds.DEADLINE -> TaskDateBoard(
                        attribute = RegistryTaskAttributeIds.DEADLINE,
                        initialDay = deadline,
                        today = todayDate,
                        languageTag = languageTag,
                        enabled = canEdit,
                        onSelect = { day -> openSheet = null; setDeadline(day) },
                        onClear = { openSheet = null; setDeadline(null) },
                    )

                    RegistryTaskAttributeIds.REMINDER -> TaskReminderPicker(
                        graph = graph,
                        reminderAt = reminderAt,
                        reminderMode = reminderMode,
                        enabled = canEdit,
                        control = labels::control,
                        onSet = { at, mode -> openSheet = null; setReminder(at, mode) },
                        onClear = { openSheet = null; setReminder(null, null) },
                    )

                    RegistryTaskAttributeIds.REPEAT -> if (repeatUnit != null) {
                        Spacer(modifier = Modifier.size(8.dp))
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

                    RegistryTaskAttributeIds.LIST -> {
                        Text(
                            text = labels.field(RegistryTaskDetail.Fields.AREA),
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = mutedInk,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
                        )
                        ChoiceRow(
                            title = labels.noArea,
                            selected = selectedAreaId == null,
                            enabled = canEdit,
                            onClick = { openSheet = null; moveToArea(null) },
                        )
                        data?.areas.orEmpty().forEach { area ->
                            ChoiceRow(
                                title = area.title,
                                selected = area.id == selectedAreaId,
                                enabled = canEdit,
                                onClick = { openSheet = null; moveToArea(area.id) },
                            )
                        }
                        Text(
                            text = labels.field(RegistryTaskDetail.Fields.PROJECT),
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = mutedInk,
                            modifier = Modifier.padding(start = 14.dp, end = 14.dp, top = 8.dp, bottom = 4.dp),
                        )
                        ChoiceRow(
                            title = labels.noProject,
                            selected = selectedProjectId == null,
                            enabled = canEdit,
                            onClick = { openSheet = null; moveToProject(null) },
                        )
                        data?.projects.orEmpty().forEach { project ->
                            ChoiceRow(
                                title = project.title,
                                selected = project.id == selectedProjectId,
                                enabled = canEdit,
                                onClick = { openSheet = null; moveToProject(project.id) },
                            )
                        }
                    }

                    RegistryTaskAttributeIds.TAGS -> {
                        val tagLabels = taskTagPickerLabels(languageTag)
                        Spacer(modifier = Modifier.size(8.dp))
                        OutlinedTextField(
                            value = tagFilterDraft,
                            onValueChange = { tagFilterDraft = it.take(RegistryEntityLimits.TAG_NAME_MAX.toInt()) },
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
                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
                            ) {
                                filteredTags.forEach { tag ->
                                    FilterChip(
                                        selected = tag.id in selectedTagIds,
                                        onClick = { setTag(tag.id, tag.id !in selectedTagIds) },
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
            }
        }
    }
}

@Composable
private fun InlineAttributePill(
    label: String,
    isSet: Boolean,
    isActive: Boolean,
    isDark: Boolean,
    enabled: Boolean,
    tint: Color,
    icon: @Composable (Color) -> Unit,
    onClick: () -> Unit,
) {
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant
    val bg = when {
        isActive -> tint.copy(alpha = if (isDark) 0.24f else 0.16f)
        isSet -> tint.copy(alpha = if (isDark) 0.16f else 0.11f)
        isDark -> Color.White.copy(alpha = 0.08f)
        else -> MaterialTheme.colorScheme.onSurface.copy(alpha = 0.055f)
    }
    val rim = when {
        isActive || isSet -> tint.copy(alpha = if (isDark) 0.36f else 0.26f)
        isDark -> Color.White.copy(alpha = 0.11f)
        else -> MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)
    }
    val contentTint = if (isSet || isActive) tint else mutedInk
    Surface(
        color = bg,
        shape = CircleShape,
        modifier = Modifier
            .clip(CircleShape)
            .border(0.6.dp, rim, CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
        ) {
            icon(contentTint)
            Text(
                text = label,
                fontSize = 12.5.sp,
                lineHeight = 15.sp,
                fontWeight = if (isSet || isActive) FontWeight.Medium else FontWeight.Normal,
                color = if (isSet || isActive) MaterialTheme.colorScheme.onSurface else mutedInk,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** The quick editor's ⋯ menu (`actions.json` `contextMenus["task.editorMore"]`). */
private const val EDITOR_MORE_MENU_ID = "task.editorMore"

/** The ⋯ menu slot the editor fills with the attributes no registry action opens. */
private const val EDITOR_ATTRIBUTES_SLOT = "editorAttributes"

/** One row of the ⋯ menu at the level shown. */
private sealed interface EditorMenuRow {
    data class Item(
        val title: String,
        val attributeId: String? = null,
        val icon: String = "",
        val isDestructive: Boolean = false,
        val onClick: () -> Unit,
    ) : EditorMenuRow
    data class Submenu(val id: String, val title: String) : EditorMenuRow
    data object Divider : EditorMenuRow
}

/** The registry menu whose submenu titles the quick editor reads. */
private const val TASK_ROW_MENU_ID = "task.row"

/** The `task.row` submenu whose title names the quick editor's ⋯ button. */
private const val MORE_SUBMENU_ID = "more"

/** The attributes the quick editor has a control for (`revealControl`). */
private val INLINE_CONTROLS = setOf(
    RegistryTaskAttributeIds.WHEN,
    RegistryTaskAttributeIds.DEADLINE,
    RegistryTaskAttributeIds.REMINDER,
    RegistryTaskAttributeIds.REPEAT,
    RegistryTaskAttributeIds.STAR,
    RegistryTaskAttributeIds.LIST,
    RegistryTaskAttributeIds.TAGS,
    RegistryTaskAttributeIds.CHECKLIST,
    RegistryTaskAttributeIds.ATTACHMENTS,
    RegistryTaskAttributeIds.DISCUSS,
)

/** An attribute's glyph: the shell's own glyph where it has one, else the registry icon. */
@Composable
internal fun InlineAttributeGlyph(id: String, icon: String, tint: Color, size: androidx.compose.ui.unit.Dp) {
    when (id) {
        RegistryTaskAttributeIds.WHEN -> CalendarSmallGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.DEADLINE -> DeadlineFlagGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.REMINDER -> BellSmallGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.REPEAT -> RepeatSmallGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.STAR -> StarGlyph(filled = false, tint = tint, size = size)
        RegistryTaskAttributeIds.LIST -> SeptenaGlyph(kind = SeptenaIconKind.Area, tint = tint, size = size)
        RegistryTaskAttributeIds.TAGS -> TagSmallGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.CHECKLIST -> ChecklistSmallGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.ATTACHMENTS -> AttachmentSmallGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.DISCUSS -> AgentSparkleBubbleGlyph(tint = tint, size = size)
        else -> RegistryIconGlyph(material = RegistryCatalog.iconMaterial(icon), tint = tint, size = size)
    }
}

/** The When pill: the When day and time, the deadline, a bell and the repeat mark in one capsule. */
@Composable
private fun WhenSummaryPill(
    label: String,
    isDark: Boolean,
    enabled: Boolean,
    tint: Color,
    onClick: () -> Unit,
    content: @Composable () -> Unit,
) {
    Surface(
        color = tint.copy(alpha = if (isDark) 0.16f else 0.11f),
        shape = CircleShape,
        modifier = Modifier
            .clip(CircleShape)
            .border(0.6.dp, tint.copy(alpha = if (isDark) 0.36f else 0.26f), CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
        ) {
            content()
        }
    }
}

@Composable
private fun PillText(text: String, color: Color? = null) {
    Text(
        text = text,
        fontSize = 12.5.sp,
        lineHeight = 15.sp,
        fontWeight = FontWeight.Medium,
        color = color ?: MaterialTheme.colorScheme.onSurface,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

/** The foldout request behind Add Checklist Item (⇧⌘C): always a new focused step (#1481). */
internal const val CHECKLIST_ADD_REQUEST = "checklist.add"
