package app.septena.desktop

import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import app.septena.core.DateBoardRowKinds
import app.septena.core.JsonValue
import app.septena.core.ProjectShare
import app.septena.core.RecurrenceRule
import app.septena.core.RecurrenceRules
import app.septena.core.RegistryCatalog
import app.septena.core.TaskAttribute
import app.septena.core.TaskMutator
import app.septena.core.TaskPageBlock
import app.septena.core.TaskPageBlockKinds
import app.septena.core.TaskPageDepths
import app.septena.core.TaskRecord
import app.septena.core.TaskRefAddResult
import app.septena.core.TaskRefRecord
import app.septena.core.TaskStatus
import app.septena.core.booleanValue
import app.septena.core.formatUpcomingDayHeader
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityFields.Task
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.generated.RegistryTaskPageBlockIds
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.sharedcore.RescheduleMode
import app.septena.ui.BellSmallGlyph
import app.septena.ui.CalendarSmallGlyph
import app.septena.ui.CloseSmallGlyph
import app.septena.ui.CodeRichText
import app.septena.ui.DeadlineFlagGlyph
import app.septena.ui.FencedCodeBlocksStrip
import app.septena.ui.NotesStepFocus
import app.septena.ui.RepeatSmallGlyph
import app.septena.ui.RescheduleFixedRepeatDialog
import app.septena.ui.SeptenaGlyph
import app.septena.ui.SeptenaIconKind
import app.septena.ui.TagSmallGlyph
import app.septena.ui.TaskFoldRow
import java.nio.file.Path
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset

internal sealed interface DesktopTaskEdit {
    data class Text(val title: String, val notes: String) : DesktopTaskEdit
    data class When(val day: LocalDate?, val mode: RescheduleMode) : DesktopTaskEdit
    data class Deadline(val day: LocalDate?) : DesktopTaskEdit
    data class Repeat(val rule: RecurrenceRule?, val paused: Boolean) : DesktopTaskEdit
    data class Conversation(val edit: ConversationEdit) : DesktopTaskEdit
}

/** Optional attribute callbacks & preloaded data wired by the desktop workspace host. */
internal data class DesktopTaskExtras(
    /** Ctrl+Shift+C opened the editor: the checklist's new-step field takes focus once (#1481). */
    val focusChecklistAdd: Boolean = false,
    val onChecklistAddFocused: () -> Unit = {},
    /** Ctrl+Shift+T or Ctrl+Alt+R opened the editor: the Tags or Reminder embedded picker opens once (#1508, #1524). */
    val openPanel: String? = null,
    val onPanelOpened: () -> Unit = {},
    val checklistItems: List<DesktopChecklistItem> = emptyList(),
    val onAddChecklistItem: ((String) -> Unit)? = null,
    val onToggleChecklistItem: ((String, Boolean) -> Unit)? = null,
    val onRenameChecklistItem: ((String, String) -> Unit)? = null,
    val onDeleteChecklistItem: ((String) -> Unit)? = null,
    val availableTags: List<DesktopTag> = emptyList(),
    val onToggleTag: ((String, Boolean) -> Unit)? = null,
    val onCreateAndAssignTag: ((String) -> Unit)? = null,
    val onSetTimeSlot: ((startTime: String?, durationMinutes: Int?, timeZone: String?) -> Unit)? = null,
    val onSetReminder: ((reminderAt: String?, mode: String?) -> Unit)? = null,
    /** Formatted current List value (Area · Project · Section, or Inbox) for the List attribute row (#1523). */
    val listLabel: String = "",
    /** Opens the Move picker from the List attribute row (#1523). */
    val onMoveTask: (() -> Unit)? = null,
    val onSetWaiting: ((name: String, checkBackDay: LocalDate?) -> Unit)? = null,
    val onGotItBack: (() -> Unit)? = null,
    val references: List<TaskRefRecord> = emptyList(),
    val liveTaskIds: Set<String> = emptySet(),
    val onAddReference: (suspend (String) -> TaskRefAddResult)? = null,
    val onRemoveReference: ((String) -> Unit)? = null,
    val onOpenUrl: ((String) -> Unit)? = null,
    val onOpenTask: ((String) -> Unit)? = null,
    val onCopyText: ((String) -> Unit)? = null,
    val loadHistory: (suspend (String) -> DesktopHistoryLoadResult)? = null,
    val projectShare: ProjectShare? = null,
    val onAssignMember: ((String?) -> Unit)? = null,
    val attachments: List<DesktopAttachmentItem> = emptyList(),
    val fileSyncInPlan: Boolean? = null,
    val onAttachFile: (suspend (Path) -> Unit)? = null,
    val onOpenAttachment: (suspend (DesktopAttachmentItem) -> Boolean)? = null,
    val onDownloadAttachment: (suspend (DesktopAttachmentItem, Path) -> Unit)? = null,
    val onRemoveAttachment: (suspend (DesktopAttachmentItem) -> Unit)? = null,
    val onLoadReviewImage: (suspend (attachmentId: String, maxPixel: Int) -> ImageBitmap?)? = null,
    val onOpenReviewImage: ((attachmentId: String) -> Unit)? = null,
    val onOpenPlanUpsell: ((String) -> Unit)? = null,
    /** A starter task's button under its notes (#938): opens Settings on this page id. */
    val onOpenSettingsPage: ((String) -> Unit)? = null,
    /** Newest 20 agent runs for this task (docs/TASK_FACTORY_SPEC.md §9, #1914). */
    val agentRuns: List<app.septena.core.AgentRun> = emptyList(),
    val onRetryAgentRun: ((String) -> Unit)? = null,
)

/** The block kinds the desktop editor has a renderer for. The registry decides their order (#952). */
internal val DESKTOP_TASK_PAGE_KINDS: Set<String> = setOf(
    TaskPageBlockKinds.HEADER,
    TaskPageBlockKinds.NOTES,
    TaskPageBlockKinds.ATTRIBUTES,
    TaskPageBlockKinds.CHECKLIST,
    TaskPageBlockKinds.ATTACHMENTS,
    TaskPageBlockKinds.REFERENCES,
    TaskPageBlockKinds.CONVERSATION,
    TaskPageBlockKinds.PROVENANCE,
    TaskPageBlockKinds.HISTORY,
)

/** The attributes the desktop editor has a row for. The registry decides their order. */
internal val DESKTOP_TASK_ATTRIBUTE_IDS: Set<String> = setOf(
    RegistryTaskAttributeIds.WHEN,
    RegistryTaskAttributeIds.DEADLINE,
    RegistryTaskAttributeIds.REMINDER,
    RegistryTaskAttributeIds.REPEAT,
    RegistryTaskAttributeIds.LIST,
    RegistryTaskAttributeIds.TAGS,
)

/** The task page blocks the desktop editor shows, in registry order (docs/TASK_PAGE_SPEC.md §1). */
internal fun desktopTaskPageBlocks(languageTag: String = "en"): List<TaskPageBlock> =
    desktopTaskPageBlocksForDepth(TaskPageDepths.PAGE, languageTag)

/** The attribute rows the desktop editor shows, in registry order. */
internal fun desktopTaskAttributes(languageTag: String = "en"): List<TaskAttribute> =
    RegistryCatalog.taskAttributes(languageTag).filter { it.id in DESKTOP_TASK_ATTRIBUTE_IDS }

/** Only secondary dialogs remain modal; all task attributes, conversation, and history live inline (#1524). */
private enum class TaskSecondaryDialog {
    None,
    Waiting,
    Assign,
    Reschedule,
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DesktopTaskEditor(
    task: TaskRecord,
    conversation: DesktopConversation,
    today: LocalDate,
    now: Instant,
    languageTag: String,
    busy: Boolean,
    error: String?,
    onDismiss: () -> Unit,
    onTaskAction: ((String) -> Unit)? = null,
    extras: DesktopTaskExtras = DesktopTaskExtras(),
    hostMode: DesktopTaskPageHostMode = DesktopTaskPageHostMode.Dialog,
    textFlushHolder: DesktopTaskTextFlushHolder? = null,
    onCommitText: (DesktopPendingTaskText) -> Unit = {},
    onSubDialogOpenChange: (Boolean) -> Unit = {},
    openSendBackInitially: Boolean = false,
    modifier: Modifier = Modifier,
    onEdit: (DesktopTaskEdit, () -> Unit) -> Unit,
) {
    var secondaryDialog by remember(task.id) { mutableStateOf(TaskSecondaryDialog.None) }
    var pickerState by remember(task.id) { mutableStateOf(DesktopEmbeddedPickerState()) }
    var editTaskChosen by remember(task.id) { mutableStateOf(false) }
    var rescheduleDay by remember(task.id) { mutableStateOf<LocalDate?>(null) }

    val latestSubDialogChange by rememberUpdatedState(onSubDialogOpenChange)
    LaunchedEffect(secondaryDialog) { latestSubDialogChange(secondaryDialog != TaskSecondaryDialog.None) }
    DisposableEffect(Unit) { onDispose { latestSubDialogChange(false) } }

    LaunchedEffect(task.id, extras.openPanel, extras.focusChecklistAdd) {
        if (extras.focusChecklistAdd) editTaskChosen = true
        val target = extras.openPanel ?: return@LaunchedEffect
        editTaskChosen = true
        if (target == RegistryTaskAttributeIds.TAGS || (target == RegistryTaskAttributeIds.REMINDER && extras.onSetReminder != null)) {
            pickerState = pickerState.open(target)
        }
        extras.onPanelOpened()
    }

    var title by remember(task.id) { mutableStateOf(task.title) }
    var titleBase by remember(task.id) { mutableStateOf(task.title) }
    var titleFocused by remember(task.id) { mutableStateOf(false) }
    val currentNotes = task.fields[Task.NOTES].stringValue().orEmpty()
    var notes by remember(task.id) { mutableStateOf(currentNotes) }
    var notesBase by remember(task.id) { mutableStateOf(currentNotes) }
    var notesFocused by remember(task.id) { mutableStateOf(false) }
    LaunchedEffect(task.id, task.title) {
        if (!titleFocused || title.trim() == titleBase) {
            title = task.title
            titleBase = task.title
        }
    }
    LaunchedEffect(task.id, currentNotes) {
        if (!notesFocused || notes == notesBase) {
            notes = currentNotes
            notesBase = currentNotes
        }
    }

    val isEditableTask = task.deletedAt == null && task.status == TaskStatus.OPEN
    val canEditText = task.deletedAt == null
    val openQuestion = conversation.question()?.takeIf { isEditableTask }
    val depth = desktopTaskPageDepth(
        isEditableTask = isEditableTask,
        hasOpenQuestion = openQuestion != null,
        needsHumanReview = conversation.state.needsHumanReview,
        editTaskChosen = editTaskChosen,
    )
    val answerChrome = depth == TaskPageDepths.REVIEW
    val blocks = remember(languageTag, depth) { desktopTaskPageBlocksForDepth(depth, languageTag) }
    val attributes = remember(languageTag) { desktopTaskAttributes(languageTag) }
    val promptLeads = desktopPromptLeadsAtDepth(
        depth = depth,
        blocks = blocks,
        hasOpenQuestion = openQuestion != null,
        needsHumanReview = conversation.state.needsHumanReview,
    )
    val conversationInAttributes = desktopConversationInAttributes(blocks)
    val copy = remember(languageTag) { TaskEditorCopy(languageTag) }
    val stepFocus = remember(task.id) { NotesStepFocus() }
    val scrollState = rememberScrollState()
    LaunchedEffect(task.id) { scrollState.scrollTo(0) }

    fun claimPendingTitle(): DesktopPendingTaskText? {
        if (!canEditText) return null
        val clean = title.trim()
        if (clean.isEmpty()) {
            title = titleBase
            return null
        }
        if (clean == titleBase) {
            if (title != clean) title = clean
            return null
        }
        title = clean
        titleBase = clean
        return DesktopPendingTaskText(taskId = task.id, title = clean, notes = null, baseNotes = null)
    }

    fun claimPendingNotes(): DesktopPendingTaskText? {
        if (!canEditText) return null
        if (notes == notesBase) return null
        val previous = notesBase.ifEmpty { null }
        notesBase = notes
        return DesktopPendingTaskText(taskId = task.id, title = null, notes = notes, baseNotes = previous)
    }

    fun claimAllPendingText(): DesktopPendingTaskText? {
        val pendingTitle = claimPendingTitle()
        val pendingNotes = claimPendingNotes()
        if (pendingTitle == null && pendingNotes == null) return null
        return DesktopPendingTaskText(
            taskId = task.id,
            title = pendingTitle?.title,
            notes = pendingNotes?.notes,
            baseNotes = pendingNotes?.baseNotes,
        )
    }

    val latestClaim by rememberUpdatedState(::claimAllPendingText)
    val latestCommitText by rememberUpdatedState(onCommitText)
    val latestPickerState by rememberUpdatedState(pickerState)
    DisposableEffect(task.id, textFlushHolder) {
        val claimer = { latestClaim() }
        val escaper = {
            val (next, consumed) = latestPickerState.handleEscape()
            if (consumed) pickerState = next
            consumed
        }
        textFlushHolder?.claim = claimer
        textFlushHolder?.consumeEscape = escaper
        onDispose {
            if (textFlushHolder?.claim === claimer) textFlushHolder.claim = { null }
            if (textFlushHolder?.consumeEscape === escaper) textFlushHolder.consumeEscape = { false }
            latestClaim()?.let(latestCommitText)
        }
    }

    fun closeWithFlush() {
        claimAllPendingText()?.let(onCommitText)
        onDismiss()
    }

    // Mark agent turns read whenever the conversation is visible on the page.
    LaunchedEffect(task.id, conversation.state.thread.lastOrNull()?.sequence) {
        if (conversation.state.hasStarted || openQuestion != null) {
            app.septena.ui.AgentReads.mark(task.id, conversation.state)
            val seq = app.septena.ui.AgentReads.pending(conversation.state)
            if (isEditableTask && seq != null) onEdit(DesktopTaskEdit.Conversation(ConversationEdit.Read(seq))) {}
        }
    }
    val questionFlow = rememberHeldAnswerFlow(openQuestion) { edit, done -> onEdit(DesktopTaskEdit.Conversation(edit), done) }
    val latestQuestionFlow by rememberUpdatedState(questionFlow)
    DisposableEffect(task.id) { onDispose { latestQuestionFlow.leave {} } }

    val pageBody: @Composable () -> Unit = {
        for (block in blocks) when (block.kind) {
            TaskPageBlockKinds.HEADER -> DesktopTaskHeaderSection(
                task = task,
                title = title,
                onTitleChange = { title = it },
                titleFocused = titleFocused,
                onTitleFocusChanged = { focused ->
                    val was = titleFocused
                    titleFocused = focused
                    if (was && !focused) claimPendingTitle()?.let(onCommitText)
                },
                onCommitTitle = { claimPendingTitle()?.let(onCommitText) },
                answerChrome = answerChrome,
                canEditText = canEditText,
                isEditableTask = isEditableTask,
                today = today,
                languageTag = languageTag,
                busy = busy,
                copy = copy,
                extras = extras,
                onOpenWaiting = { secondaryDialog = TaskSecondaryDialog.Waiting },
                onOpenAssign = { secondaryDialog = TaskSecondaryDialog.Assign },
                promptLeads = promptLeads,
                leadingPrompt = {
                    OutlinedCard(modifier = Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(12.dp)) {
                            DesktopConversationContent(
                                taskId = task.id,
                                conversation = conversation,
                                questionFlow = questionFlow,
                                now = now,
                                languageTag = languageTag,
                                enabled = !busy,
                                isEditableTask = isEditableTask,
                                part = DesktopConversationPart.PROMPT,
                                openSendBackInitially = openSendBackInitially,
                                attachments = extras.attachments,
                                agentRuns = extras.agentRuns,
                                onRetryAgentRun = extras.onRetryAgentRun,
                                onCopyText = extras.onCopyText,
                                onOpenUrl = extras.onOpenUrl,
                                onLoadReviewImage = extras.onLoadReviewImage,
                                onOpenReviewImage = extras.onOpenReviewImage,
                                onAcceptReview = onTaskAction?.let { act ->
                                    {
                                        act(RegistryActionIds.TASK_ACCEPT_REVIEW)
                                        closeWithFlush()
                                    }
                                },
                                onEdit = { edit, done -> onEdit(DesktopTaskEdit.Conversation(edit), done) },
                            )
                        }
                    }
                },
            )
            TaskPageBlockKinds.NOTES -> if (answerChrome) {
                if (notes.isNotBlank()) {
                    OutlinedCard(modifier = Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(12.dp)) {
                            CodeRichText(
                                text = notes,
                                languageTag = languageTag,
                                onCopy = { (extras.onCopyText ?: DesktopAwtActions::copyToClipboard)(it) },
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        }
                    }
                }
            } else {
                DesktopTaskPageBlockView(
                    block = block,
                    task = task,
                    title = title,
                    notes = notes,
                    stepFocus = stepFocus,
                    onNotesChange = { notes = it },
                    languageTag = languageTag,
                    enabled = !busy && task.deletedAt == null,
                    notesEnabled = canEditText,
                    notesModifier = Modifier.onFocusChanged { state ->
                        val wasFocused = notesFocused
                        notesFocused = state.isFocused
                        if (wasFocused && !state.isFocused) claimPendingNotes()?.let(onCommitText)
                    },
                    extras = extras.copy(
                        onOpenSettingsPage = extras.onOpenSettingsPage?.let { open ->
                            { page: String ->
                                closeWithFlush()
                                open(page)
                            }
                        },
                    ),
                )
            }
            TaskPageBlockKinds.CHECKLIST, TaskPageBlockKinds.ATTACHMENTS, TaskPageBlockKinds.REFERENCES ->
                DesktopTaskPageBlockView(
                    block = block,
                    task = task,
                    title = title,
                    notes = notes,
                    stepFocus = stepFocus,
                    onNotesChange = { notes = it },
                    languageTag = languageTag,
                    enabled = !busy && task.deletedAt == null,
                    notesEnabled = canEditText,
                    extras = extras,
                )
            TaskPageBlockKinds.ATTRIBUTES -> {
                DesktopTaskAttributesSection(
                    task = task,
                    attributes = attributes,
                    pickerState = pickerState,
                    onPickerStateChange = { pickerState = it },
                    today = today,
                    now = now,
                    languageTag = languageTag,
                    busy = busy,
                    isEditableTask = isEditableTask,
                    copy = copy,
                    extras = extras,
                    onRequestFixedRepeatReschedule = { day ->
                        rescheduleDay = day
                        secondaryDialog = TaskSecondaryDialog.Reschedule
                    },
                    onEdit = onEdit,
                )
                if (conversationInAttributes) {
                    val discussHeading = RegistryCatalog.taskAttributes(languageTag)
                        .firstOrNull { it.id == RegistryTaskAttributeIds.DISCUSS }?.label
                        ?: blocks.firstOrNull { it.kind == TaskPageBlockKinds.CONVERSATION }
                            ?.let { RegistryCatalog.taskPageBlockHeading(it, languageTag) }
                    OutlinedCard(modifier = Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(12.dp)) {
                            DesktopConversationContent(
                                taskId = task.id,
                                conversation = conversation,
                                questionFlow = questionFlow,
                                now = now,
                                languageTag = languageTag,
                                enabled = !busy,
                                isEditableTask = isEditableTask,
                                heading = discussHeading,
                                part = DesktopConversationPart.ALL,
                                openSendBackInitially = openSendBackInitially,
                                attachments = extras.attachments,
                                agentRuns = extras.agentRuns,
                                onRetryAgentRun = extras.onRetryAgentRun,
                                onCopyText = extras.onCopyText,
                                onOpenUrl = extras.onOpenUrl,
                                onLoadReviewImage = extras.onLoadReviewImage,
                                onOpenReviewImage = extras.onOpenReviewImage,
                                onAcceptReview = onTaskAction?.let { act ->
                                    {
                                        act(RegistryActionIds.TASK_ACCEPT_REVIEW)
                                        closeWithFlush()
                                    }
                                },
                                onEdit = { edit, done -> onEdit(DesktopTaskEdit.Conversation(edit), done) },
                            )
                        }
                    }
                }
            }
            TaskPageBlockKinds.CONVERSATION -> if (!conversationInAttributes) {
                OutlinedCard(modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp)) {
                        DesktopConversationContent(
                            taskId = task.id,
                            conversation = conversation,
                            questionFlow = questionFlow,
                            now = now,
                            languageTag = languageTag,
                            enabled = !busy,
                            isEditableTask = isEditableTask,
                            heading = RegistryCatalog.taskPageBlockHeading(block, languageTag),
                            part = if (promptLeads) DesktopConversationPart.THREAD else DesktopConversationPart.ALL,
                            openSendBackInitially = openSendBackInitially && !promptLeads,
                            attachments = extras.attachments,
                            agentRuns = extras.agentRuns,
                            onRetryAgentRun = extras.onRetryAgentRun,
                            onCopyText = extras.onCopyText,
                            onOpenUrl = extras.onOpenUrl,
                            onLoadReviewImage = extras.onLoadReviewImage,
                            onOpenReviewImage = extras.onOpenReviewImage,
                            onAcceptReview = onTaskAction?.let { act ->
                                {
                                    act(RegistryActionIds.TASK_ACCEPT_REVIEW)
                                    closeWithFlush()
                                }
                            },
                            onEdit = { edit, done -> onEdit(DesktopTaskEdit.Conversation(edit), done) },
                        )
                    }
                }
            }
            TaskPageBlockKinds.PROVENANCE ->
                DesktopProvenanceRow(task, block.label.orEmpty(), languageTag)
            TaskPageBlockKinds.HISTORY -> OutlinedCard(modifier = Modifier.fillMaxWidth()) {
                TaskFoldRow(
                    label = RegistryCatalog.taskPageBlockHeading(block, languageTag).orEmpty(),
                    value = null,
                    valueColor = MaterialTheme.colorScheme.onSurfaceVariant,
                    expanded = pickerState.isOpen(DESKTOP_HISTORY_PICKER_ID),
                    enabled = !busy,
                    icon = { SeptenaGlyph(SeptenaIconKind.Logbook, tint = MaterialTheme.colorScheme.onSurfaceVariant, size = 15.dp) },
                    onToggle = { pickerState = pickerState.toggle(DESKTOP_HISTORY_PICKER_ID) },
                ) {
                    DesktopTaskHistoryBlock(
                        taskId = task.id,
                        languageTag = languageTag,
                        loadHistory = extras.loadHistory,
                    )
                }
            }
            else -> Unit
        }
        if (!answerChrome && (onTaskAction != null || extras.onCopyText != null) && isEditableTask) {
            EditorQuickActions(
                task = task,
                checklistItems = extras.checklistItems,
                copy = copy,
                enabled = !busy,
                onTaskAction = onTaskAction,
                onCopyText = extras.onCopyText,
            )
        }
        EditorError(error)
    }

    if (hostMode == DesktopTaskPageHostMode.Pane) {
        Surface(
            color = MaterialTheme.colorScheme.surface,
            modifier = modifier.fillMaxHeight(),
        ) {
            Column(Modifier.fillMaxHeight()) {
                DesktopTaskEditorTopBar(
                    title = copy.title,
                    closeLabel = copy.closeLabel,
                    showEditTask = answerChrome && canEditText,
                    editTaskLabel = copy.editTaskLabel,
                    enabled = !busy,
                    onEditTask = { editTaskChosen = true },
                    onClose = ::closeWithFlush,
                )
                HorizontalDivider()
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .verticalScroll(scrollState)
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    pageBody()
                }
            }
        }
    } else if (secondaryDialog == TaskSecondaryDialog.None) {
        AlertDialog(
            modifier = Modifier.onPreviewKeyEvent { event ->
                if (!busy && event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                    val (next, consumed) = pickerState.handleEscape()
                    if (consumed) {
                        pickerState = next
                        true
                    } else {
                        closeWithFlush()
                        true
                    }
                } else if (!busy && event.toDesktopShortcut() == DesktopShortcut.Action(DesktopShortcutAction.ToggleInfo)) {
                    closeWithFlush()
                    true
                } else false
            },
            onDismissRequest = {
                if (!busy) {
                    val (next, consumed) = pickerState.handleEscape()
                    if (consumed) pickerState = next else closeWithFlush()
                }
            },
            title = {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(copy.title)
                    if (answerChrome && canEditText) {
                        TextButton(enabled = !busy, onClick = { editTaskChosen = true }) {
                            Text(copy.editTaskLabel)
                        }
                    }
                }
            },
            text = {
                Column(
                    modifier = Modifier.heightIn(max = 520.dp).verticalScroll(scrollState),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    pageBody()
                }
            },
            confirmButton = {
                TextButton(enabled = !busy, onClick = ::closeWithFlush) { Text(copy.label("Done")) }
            },
        )
    }

    val closeSecondary = { secondaryDialog = TaskSecondaryDialog.None }
    when (secondaryDialog) {
        TaskSecondaryDialog.None -> Unit
        TaskSecondaryDialog.Waiting -> DesktopWaitingDialog(
            initialName = DesktopWaiting.waitingOn(task).orEmpty(),
            initialWhen = task.fields[Task.SCHEDULED].stringValue(),
            today = today,
            languageTag = languageTag,
            enabled = !busy,
            error = error,
            onBack = closeSecondary,
            onSave = { name, checkBackDay ->
                extras.onSetWaiting?.invoke(name, checkBackDay)
                closeSecondary()
            },
            onGotItBack = extras.onGotItBack?.let { gotItBack ->
                {
                    gotItBack()
                    closeSecondary()
                }
            },
        )
        TaskSecondaryDialog.Assign -> {
            val share = extras.projectShare
            if (share != null) {
                DesktopAssignTaskDialog(
                    share = share,
                    currentAssigneeId = task.fields[Task.ASSIGNED_TO].stringValue(),
                    languageTag = languageTag,
                    busy = busy,
                    onDismiss = closeSecondary,
                    onPick = { memberId ->
                        extras.onAssignMember?.invoke(memberId)
                        closeSecondary()
                    },
                )
            } else {
                closeSecondary()
            }
        }
        TaskSecondaryDialog.Reschedule -> RescheduleFixedRepeatDialog(
            languageTag = languageTag,
            onPickMode = { mode ->
                val day = rescheduleDay
                rescheduleDay = null
                closeSecondary()
                onEdit(DesktopTaskEdit.When(day, mode)) { pickerState = pickerState.close() }
            },
            onDismiss = {
                rescheduleDay = null
                closeSecondary()
            },
        )
    }
}

@Composable
private fun DesktopTaskEditorTopBar(
    title: String,
    closeLabel: String,
    showEditTask: Boolean,
    editTaskLabel: String,
    enabled: Boolean,
    onEditTask: () -> Unit,
    onClose: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.weight(1f),
        )
        if (showEditTask) {
            TextButton(enabled = enabled, onClick = onEditTask) {
                Text(editTaskLabel)
            }
        }
        IconButton(
            enabled = enabled,
            onClick = onClose,
            modifier = Modifier.semantics { contentDescription = closeLabel },
        ) {
            CloseSmallGlyph(tint = MaterialTheme.colorScheme.onSurfaceVariant, size = 16.dp)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DesktopTaskHeaderSection(
    task: TaskRecord,
    title: String,
    onTitleChange: (String) -> Unit,
    titleFocused: Boolean,
    onTitleFocusChanged: (Boolean) -> Unit,
    onCommitTitle: () -> Unit,
    answerChrome: Boolean,
    canEditText: Boolean,
    isEditableTask: Boolean,
    today: LocalDate,
    languageTag: String,
    busy: Boolean,
    copy: TaskEditorCopy,
    extras: DesktopTaskExtras,
    onOpenWaiting: () -> Unit,
    onOpenAssign: () -> Unit,
    promptLeads: Boolean,
    leadingPrompt: @Composable () -> Unit,
) {
    if (answerChrome) {
        DesktopAnswerHeaderMeta(title = title, listBreadcrumb = extras.listLabel)
    } else {
        OutlinedTextField(
            value = title,
            onValueChange = onTitleChange,
            singleLine = true,
            enabled = canEditText,
            label = { Text(copy.field(RegistryTaskDetail.Fields.TITLE)) },
            modifier = Modifier
                .fillMaxWidth()
                .onFocusChanged { onTitleFocusChanged(it.isFocused) }
                .onPreviewKeyEvent { event ->
                    if (event.type == KeyEventType.KeyDown &&
                        (event.key == Key.Enter || event.key == Key.NumPadEnter) &&
                        !event.isCtrlPressed && !event.isAltPressed && !event.isMetaPressed && !event.isShiftPressed
                    ) {
                        onCommitTitle()
                        true
                    } else false
                },
        )
        val waitingOn = DesktopWaiting.waitingOn(task)
        val waitingSummary = DesktopWaiting.formatLabel(task, today, languageTag)
        if (isEditableTask && (waitingSummary != null || extras.onSetWaiting != null || (extras.projectShare != null && extras.onAssignMember != null))) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.Center,
            ) {
                if (extras.projectShare != null && extras.onAssignMember != null) {
                    val assignedTo = task.fields[Task.ASSIGNED_TO].stringValue()
                    val assignText = if (assignedTo.isNullOrBlank()) {
                        DesktopProjectSharing.assignActionTitle(languageTag)
                    } else {
                        "${DesktopProjectSharing.assignActionTitle(languageTag)}: ${
                            DesktopProjectSharing.assigneeLabel(extras.projectShare, assignedTo, languageTag)
                        }"
                    }
                    OutlinedButton(enabled = !busy, onClick = onOpenAssign) { Text(assignText) }
                }
                if (waitingSummary != null) {
                    Text(
                        text = waitingSummary,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.align(Alignment.CenterVertically),
                    )
                }
                if (extras.onSetWaiting != null) {
                    TextButton(enabled = !busy, onClick = onOpenWaiting) {
                        Text(copy.action(RegistryActionIds.TASK_WAITING_ON))
                    }
                }
                if (waitingOn != null && extras.onGotItBack != null) {
                    TextButton(enabled = !busy, onClick = { extras.onGotItBack.invoke() }) {
                        Text(copy.action(RegistryActionIds.TASK_GOT_IT_BACK))
                    }
                }
            }
        }
    }
    if (promptLeads) {
        leadingPrompt()
    }
}

/**
 * Attribute rows rendered in registry order with embedded inline pickers (ADR 0029, #1524).
 * Only one picker opens at a time; toggling the row folds it closed.
 */
@Composable
private fun DesktopTaskAttributesSection(
    task: TaskRecord,
    attributes: List<TaskAttribute>,
    pickerState: DesktopEmbeddedPickerState,
    onPickerStateChange: (DesktopEmbeddedPickerState) -> Unit,
    today: LocalDate,
    now: Instant,
    languageTag: String,
    busy: Boolean,
    isEditableTask: Boolean,
    copy: TaskEditorCopy,
    extras: DesktopTaskExtras,
    onRequestFixedRepeatReschedule: (LocalDate) -> Unit,
    onEdit: (DesktopTaskEdit, () -> Unit) -> Unit,
) {
    val scheduled = dayFromField(task.fields[Task.SCHEDULED])
    val isToday = task.fields[Task.TODAY].booleanValue() == true
    val whenDay = if (isToday) today else scheduled
    val startTime = task.fields[Task.START_TIME].stringValue()
    val durationMinutes = task.fields[Task.DURATION_MINUTES].longValue()?.toInt()
    val timeSlotText = DesktopTimeSlotHelper.format(task)
    val deadline = dayFromField(task.fields[Task.DEADLINE])
    val reminderAt = task.fields[Task.REMINDER_AT].stringValue()
    val reminderMode = task.fields[Task.REMINDER_MODE].stringValue()
    val reminderText = DesktopReminderTime.format(
        reminderAt = reminderAt,
        reminderMode = reminderMode,
        snoozedUntil = task.fields[Task.REMINDER_SNOOZED_UNTIL].stringValue(),
        today = today,
        languageTag = languageTag,
    ) ?: copy.control(RegistryTaskDetail.Controls.REMINDER_NONE)
    val rule = RecurrenceRules.fromFields(task.fields)
    val paused = task.fields[Task.RECURRENCE_PAUSED].booleanValue() == true
    val canUseFixed = scheduled != null || dayFromField(task.fields[Task.RECURRENCE_ANCHOR_DATE]) != null
    val selectedTagIds = DesktopTags.selectedTagIds(task)
    val selectedTagNames = DesktopTags.selectedTagNames(task, extras.availableTags)
    val tagLabels = remember(languageTag) { desktopTagPickerLabels(languageTag) }
    val accent = MaterialTheme.colorScheme.primary
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant

    OutlinedCard(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.fillMaxWidth()) {
            attributes.forEachIndexed { index, attribute ->
                if (index > 0) HorizontalDivider()
                when (attribute.id) {
                    RegistryTaskAttributeIds.WHEN -> {
                        val whenSummary = when {
                            whenDay != null && timeSlotText != null -> "${copy.dayLabel(whenDay, today)} · $timeSlotText"
                            whenDay != null -> copy.dayLabel(whenDay, today)
                            timeSlotText != null -> timeSlotText
                            else -> copy.control(RegistryTaskDetail.Controls.NO_DATE)
                        }
                        val isSet = whenDay != null || timeSlotText != null
                        TaskFoldRow(
                            label = copy.field(RegistryTaskDetail.Fields.WHEN),
                            value = whenSummary,
                            valueColor = if (isSet) accent else mutedInk,
                            expanded = pickerState.isOpen(RegistryTaskAttributeIds.WHEN),
                            enabled = !busy,
                            icon = {
                                if (isToday) SeptenaGlyph(SeptenaIconKind.Today, tint = MaterialTheme.colorScheme.secondary, size = 15.dp)
                                else CalendarSmallGlyph(tint = if (isSet) accent else mutedInk, size = 15.dp)
                            },
                            onToggle = { onPickerStateChange(pickerState.toggle(RegistryTaskAttributeIds.WHEN)) },
                        ) {
                            DesktopEmbeddedWhenPicker(
                                initialDay = whenDay,
                                today = today,
                                languageTag = languageTag,
                                enabled = !busy,
                                startTime = startTime,
                                durationMinutes = durationMinutes,
                                onSelectDay = { day ->
                                    if (TaskMutator.needsFixedRepeatReschedulePrompt(task.fields, day.toString())) {
                                        onRequestFixedRepeatReschedule(day)
                                    } else {
                                        onEdit(DesktopTaskEdit.When(day, RescheduleMode.MAKE_EXCEPTION)) {
                                            onPickerStateChange(pickerState.close())
                                        }
                                    }
                                },
                                onClearDay = {
                                    onEdit(DesktopTaskEdit.When(null, RescheduleMode.MAKE_EXCEPTION)) {
                                        onPickerStateChange(pickerState.close())
                                    }
                                },
                                onTimeSlotChange = extras.onSetTimeSlot?.let { setSlot ->
                                    { nextStart, nextDuration ->
                                        setSlot(nextStart, nextDuration, nextStart?.let { ZoneId.systemDefault().id })
                                    }
                                },
                            )
                        }
                    }
                    RegistryTaskAttributeIds.DEADLINE -> TaskFoldRow(
                        label = copy.field(RegistryTaskDetail.Fields.DEADLINE),
                        value = copy.dayLabel(deadline, today),
                        valueColor = if (deadline != null) MaterialTheme.colorScheme.onSurface else mutedInk,
                        expanded = pickerState.isOpen(RegistryTaskAttributeIds.DEADLINE),
                        enabled = !busy,
                        icon = { DeadlineFlagGlyph(tint = mutedInk, size = 15.dp) },
                        onToggle = { onPickerStateChange(pickerState.toggle(RegistryTaskAttributeIds.DEADLINE)) },
                    ) {
                        DesktopEmbeddedDeadlinePicker(
                            initialDay = deadline,
                            today = today,
                            languageTag = languageTag,
                            enabled = !busy,
                            onSelectDay = { day ->
                                onEdit(DesktopTaskEdit.Deadline(day)) {
                                    onPickerStateChange(pickerState.close())
                                }
                            },
                            onClearDay = {
                                onEdit(DesktopTaskEdit.Deadline(null)) {
                                    onPickerStateChange(pickerState.close())
                                }
                            },
                        )
                    }
                    RegistryTaskAttributeIds.REMINDER -> TaskFoldRow(
                        label = attribute.label,
                        value = reminderText,
                        valueColor = if (reminderAt != null) accent else mutedInk,
                        expanded = pickerState.isOpen(RegistryTaskAttributeIds.REMINDER),
                        enabled = !busy && extras.onSetReminder != null,
                        icon = { BellSmallGlyph(tint = if (reminderAt != null) accent else mutedInk, size = 15.dp) },
                        onToggle = { onPickerStateChange(pickerState.toggle(RegistryTaskAttributeIds.REMINDER)) },
                    ) {
                        DesktopEmbeddedReminderPicker(
                            initialReminderAt = reminderAt,
                            initialReminderMode = reminderMode,
                            now = now,
                            languageTag = languageTag,
                            enabled = !busy,
                            onSave = { nextAt, nextMode ->
                                extras.onSetReminder?.invoke(nextAt, nextMode)
                                onPickerStateChange(pickerState.close())
                            },
                        )
                    }
                    RegistryTaskAttributeIds.REPEAT -> {
                        val repeatLabel = rule?.let { "${it.interval} ${copy.units[it.unit].orEmpty()}" }.orEmpty()
                        TaskFoldRow(
                            label = copy.field(RegistryTaskDetail.Fields.REPEAT),
                            value = repeatLabel,
                            valueColor = if (rule != null) accent else mutedInk,
                            expanded = pickerState.isOpen(RegistryTaskAttributeIds.REPEAT),
                            enabled = !busy,
                            icon = { RepeatSmallGlyph(tint = if (rule != null) accent else mutedInk, size = 15.dp) },
                            onToggle = { onPickerStateChange(pickerState.toggle(RegistryTaskAttributeIds.REPEAT)) },
                        ) {
                            DesktopEmbeddedRepeatPicker(
                                original = rule,
                                originallyPaused = paused,
                                canUseFixed = canUseFixed,
                                languageTag = languageTag,
                                enabled = !busy,
                                onSave = { edit ->
                                    onEdit(edit) { onPickerStateChange(pickerState.close()) }
                                },
                            )
                        }
                    }
                    RegistryTaskAttributeIds.LIST -> TaskFoldRow(
                        label = attribute.label,
                        value = extras.listLabel,
                        valueColor = MaterialTheme.colorScheme.onSurface,
                        expanded = false,
                        enabled = !busy && isEditableTask && extras.onMoveTask != null,
                        icon = { SeptenaGlyph(SeptenaIconKind.Area, tint = mutedInk, size = 15.dp) },
                        onToggle = {
                            onPickerStateChange(pickerState.close())
                            extras.onMoveTask?.invoke()
                        },
                    ) {}
                    RegistryTaskAttributeIds.TAGS -> {
                        val tagsSummary = selectedTagNames.joinToString(", ").ifEmpty { tagLabels.emptyTitle }
                        TaskFoldRow(
                            label = attribute.label,
                            value = tagsSummary,
                            valueColor = if (selectedTagNames.isNotEmpty()) MaterialTheme.colorScheme.onSurface else mutedInk,
                            expanded = pickerState.isOpen(RegistryTaskAttributeIds.TAGS),
                            enabled = !busy && (extras.onToggleTag != null || extras.onCreateAndAssignTag != null),
                            icon = { TagSmallGlyph(tint = if (selectedTagNames.isNotEmpty()) accent else mutedInk, size = 15.dp) },
                            onToggle = { onPickerStateChange(pickerState.toggle(RegistryTaskAttributeIds.TAGS)) },
                        ) {
                            DesktopEmbeddedTagsPicker(
                                availableTags = extras.availableTags,
                                selectedTagIds = selectedTagIds,
                                languageTag = languageTag,
                                enabled = !busy,
                                onToggleTag = extras.onToggleTag,
                                onCreateAndAssignTag = extras.onCreateAndAssignTag,
                            )
                        }
                    }
                    else -> Unit
                }
            }
        }
    }
}

/**
 * One task page block that the task editor and the Do screen's Details share (docs/DO_SPEC.md §4,
 * #1509): notes, the checklist, attachments and references. One renderer per block, never a copy.
 * The caller owns the notes text and when it saves; other kinds draw nothing.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DesktopTaskPageBlockView(
    block: TaskPageBlock,
    task: TaskRecord,
    title: String,
    notes: String,
    onNotesChange: (String) -> Unit,
    languageTag: String,
    enabled: Boolean,
    notesEnabled: Boolean,
    extras: DesktopTaskExtras,
    notesModifier: Modifier = Modifier,
    /** Shared by the notes and checklist blocks of one task: ↓ and ↑ between them (#355). */
    stepFocus: NotesStepFocus,
) {
    val notesLabel = remember(languageTag) { TaskEditorCopy(languageTag).field(RegistryTaskDetail.Fields.NOTES) }
    when (block.kind) {
        TaskPageBlockKinds.NOTES -> Column {
            val interaction = remember { MutableInteractionSource() }
            val hasSteps = extras.checklistItems.isNotEmpty() && extras.onRenameChecklistItem != null && enabled
            BasicTextField(
                value = stepFocus.value(notes),
                onValueChange = {
                    stepFocus.field = it
                    if (it.text != notes) onNotesChange(it.text)
                },
                onTextLayout = { stepFocus.layout = it },
                minLines = 3,
                maxLines = 6,
                enabled = notesEnabled,
                textStyle = LocalTextStyle.current.copy(color = MaterialTheme.colorScheme.onSurface),
                cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                interactionSource = interaction,
                modifier = notesModifier
                    .then(stepFocus.notesModifier(hasSteps))
                    .fillMaxWidth()
                    .padding(top = 8.dp),
                decorationBox = { field ->
                    OutlinedTextFieldDefaults.DecorationBox(
                        value = notes,
                        innerTextField = field,
                        enabled = notesEnabled,
                        singleLine = false,
                        visualTransformation = VisualTransformation.None,
                        interactionSource = interaction,
                        label = { Text(notesLabel) },
                    )
                },
            )
            FencedCodeBlocksStrip(
                text = notes,
                languageTag = languageTag,
                onCopy = { (extras.onCopyText ?: DesktopAwtActions::copyToClipboard)(it) },
            )
            val starterAction = remember(task.title, languageTag) { RegistryCatalog.starterTaskAction(task.title, languageTag) }
            val openSettingsPage = extras.onOpenSettingsPage
            if (starterAction != null && openSettingsPage != null) {
                OutlinedButton(enabled = enabled, onClick = { openSettingsPage(starterAction.settingsPage) }) {
                    Text(starterAction.label)
                }
            }
        }
        TaskPageBlockKinds.CHECKLIST -> DesktopChecklistSection(
            taskId = task.id,
            heading = RegistryCatalog.taskPageBlockHeading(block, languageTag).orEmpty(),
            items = extras.checklistItems,
            languageTag = languageTag,
            enabled = enabled,
            onAdd = extras.onAddChecklistItem,
            onToggle = extras.onToggleChecklistItem,
            onRename = extras.onRenameChecklistItem,
            onDelete = extras.onDeleteChecklistItem,
            focusNewItem = extras.focusChecklistAdd,
            onNewItemFocused = extras.onChecklistAddFocused,
            firstStepModifier = stepFocus.firstStepModifier(notes),
        )
        TaskPageBlockKinds.ATTACHMENTS -> DesktopTaskAttachmentsSection(
            heading = RegistryCatalog.taskPageBlockHeading(block, languageTag).orEmpty(),
            items = extras.attachments,
            languageTag = languageTag,
            enabled = enabled,
            fileSyncInPlan = extras.fileSyncInPlan,
            onAttachFile = extras.onAttachFile,
            onOpenAttachment = extras.onOpenAttachment,
            onDownloadAttachment = extras.onDownloadAttachment,
            onRemoveAttachment = extras.onRemoveAttachment,
            onOpenPlanUpsell = extras.onOpenPlanUpsell,
        )
        TaskPageBlockKinds.REFERENCES -> DesktopTaskReferencesSection(
            taskId = task.id,
            heading = RegistryCatalog.taskPageBlockHeading(block, languageTag).orEmpty(),
            taskTitle = title,
            taskNotes = notes,
            references = extras.references,
            liveTaskIds = extras.liveTaskIds,
            languageTag = languageTag,
            enabled = enabled,
            onAddReference = extras.onAddReference,
            onRemoveReference = extras.onRemoveReference,
            onOpenUrl = extras.onOpenUrl,
            onOpenTask = extras.onOpenTask,
            onCopyText = extras.onCopyText,
        )
        else -> Unit
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EditorQuickActions(
    task: TaskRecord,
    checklistItems: List<DesktopChecklistItem>,
    copy: TaskEditorCopy,
    enabled: Boolean,
    onTaskAction: ((String) -> Unit)?,
    onCopyText: ((String) -> Unit)?,
) {
    val onToday = task.fields[Task.TODAY].booleanValue() == true
    val isStarred = task.fields[Task.STARRED].booleanValue() == true
    val buttonPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
    FlowRow(
        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (onTaskAction != null) {
            val actions = listOf(
                RegistryActionIds.TASK_TOGGLE_TODAY to copy.action(
                    RegistryActionIds.TASK_TOGGLE_TODAY,
                    if (onToday) "removeTitle" else "addTitle",
                ),
                RegistryActionIds.TASK_TOGGLE_STAR to copy.action(
                    RegistryActionIds.TASK_TOGGLE_STAR,
                    if (isStarred) "removeTitle" else "addTitle",
                ),
                RegistryActionIds.TASK_MOVE to copy.action(RegistryActionIds.TASK_MOVE),
                RegistryActionIds.TASK_DUPLICATE to copy.action(RegistryActionIds.TASK_DUPLICATE),
            )
            for ((actionId, label) in actions) {
                OutlinedButton(
                    enabled = enabled,
                    contentPadding = buttonPadding,
                    onClick = { onTaskAction(actionId) },
                ) {
                    Text(label)
                }
            }
        }
        if (onCopyText != null || onTaskAction != null) {
            OutlinedButton(
                enabled = enabled,
                contentPadding = buttonPadding,
                onClick = {
                    if (onCopyText != null) {
                        onCopyText(formatTaskShareText(task, checklistItems))
                    } else {
                        onTaskAction?.invoke(RegistryActionIds.TASK_COPY)
                    }
                },
            ) {
                Text(copy.action(RegistryActionIds.TASK_COPY))
            }
        }
        if (onTaskAction != null) {
            TextButton(
                enabled = enabled,
                contentPadding = buttonPadding,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
                onClick = { onTaskAction(RegistryActionIds.TASK_DELETE) },
            ) {
                Text(copy.action(RegistryActionIds.TASK_DELETE))
            }
        }
    }
}

/**
 * The When picker behind Later on the Do screen and the Do bar (docs/DO_SPEC.md §2.3).
 */
@Composable
internal fun DesktopDoLaterDialog(
    title: String,
    today: LocalDate,
    taskOnToday: Boolean,
    languageTag: String,
    enabled: Boolean,
    onBack: () -> Unit,
    onPick: (LocalDate?) -> Unit,
    /** The deadline day when it alone holds the task on Today (`TaskViewRules.deadlineReasonDay`). */
    deadlineReasonDay: String? = null,
) {
    val copy = remember(languageTag) { TaskEditorCopy(languageTag) }
    val reason = remember(deadlineReasonDay, languageTag) {
        deadlineReasonDay?.let { day ->
            runCatching { LocalDate.parse(day.take(10)) }.getOrNull()?.let { date ->
                val shown = date.format(
                    java.time.format.DateTimeFormatter.ofLocalizedDate(java.time.format.FormatStyle.MEDIUM)
                        .withLocale(java.util.Locale.forLanguageTag(languageTag)),
                )
                RegistryCatalog.dateBoardDeadlineReason(shown, languageTag)
            }
        }
    }
    DateEditor(
        title = title,
        initialDay = null,
        today = today,
        copy = copy,
        enabled = enabled,
        error = null,
        onBack = onBack,
        onPick = onPick,
        quickDays = DesktopDoScreenRules.laterQuickDays(today, taskOnToday),
        clearLabel = copy.clearWhenLabel,
        reason = reason,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DateEditor(
    title: String,
    initialDay: LocalDate?,
    today: LocalDate,
    copy: TaskEditorCopy,
    enabled: Boolean,
    error: String?,
    onBack: () -> Unit,
    quickDays: List<LocalDate> = listOf(today, today.plusDays(1)),
    clearLabel: String? = null,
    reason: String? = null,
    onPick: (LocalDate?) -> Unit,
) {
    val displayed = initialDay ?: today
    val state = rememberDatePickerState(
        initialSelectedDateMillis = initialDay?.atStartOfDay(ZoneOffset.UTC)?.toInstant()?.toEpochMilli(),
        initialDisplayedMonthMillis = displayed.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
        yearRange = minOf(1900, displayed.year)..maxOf(2100, displayed.year),
    )
    DatePickerDialog(
        modifier = Modifier.onPreviewKeyEvent { event ->
            if (enabled && event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                onBack()
                true
            } else false
        },
        onDismissRequest = { if (enabled) onBack() },
        confirmButton = {
            val selection = state.selectedDateMillis
            TextButton(enabled = enabled && selection != null, onClick = {
                selection?.let { onPick(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()) }
            }) { Text(copy.control(RegistryTaskDetail.Controls.SELECT_DATE)) }
        },
        dismissButton = {
            TextButton(enabled = enabled, onClick = onBack) { Text(copy.control(RegistryTaskDetail.Controls.CANCEL)) }
        },
    ) {
        Column(modifier = Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
            Text(title, modifier = Modifier.padding(start = 24.dp, top = 12.dp), style = MaterialTheme.typography.titleMedium)
            androidx.compose.animation.AnimatedVisibility(visible = reason != null, enter = expandVertically() + fadeIn()) {
                Text(
                    reason.orEmpty(),
                    modifier = Modifier.padding(start = 24.dp, end = 24.dp, top = 4.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            DatePicker(state = state, title = null)
            Row(Modifier.padding(horizontal = 12.dp)) {
                quickDays.forEach { day ->
                    TextButton(enabled = enabled, onClick = { onPick(day) }) {
                        Text(if (day == today) copy.todayTitle else copy.tomorrowTitle)
                    }
                }
                TextButton(enabled = enabled && (initialDay != null || clearLabel != null), onClick = { onPick(null) }) {
                    Text(clearLabel ?: copy.control(RegistryTaskDetail.Controls.NO_DATE))
                }
            }
            EditorError(error)
        }
    }
}

@Composable
private fun EditorError(error: String?) {
    error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
}

private class TaskEditorCopy(private val languageTag: String) {
    private val surface = RegistryCatalog.surface(RegistryTaskDetail.ID)
    private val convoCopy = RegistryCatalog.surface(RegistryTaskPageBlockIds.TASK_PAGE_CONVERSATION)?.fields
    val title = label(surface?.get("title").stringValue().orEmpty())
    val closeLabel = label("Close")
    val editTaskLabel = label(convoCopy?.get("editTaskTitle").stringValue().orEmpty())
    val todayTitle = RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag).orEmpty()
    val tomorrowTitle = RegistryCatalog.tomorrowLabel(languageTag)
    val clearWhenLabel = RegistryCatalog.dateBoardRows(
        RegistryTaskAttributeIds.WHEN,
        RegistryPlatformIds.WINDOWS,
        languageTag,
    ).firstOrNull { it.kind == DateBoardRowKinds.CLEAR }?.label.orEmpty()
    val units = (surface?.get("repeatUnits") as? JsonValue.ArrayValue)?.values.orEmpty()
        .mapNotNull { it as? JsonValue.ObjectValue }
        .associate { it["value"].stringValue().orEmpty() to label(it["title"].stringValue().orEmpty()) }

    fun field(id: String): String = nested("fields", id)
    fun control(id: String): String = nested("controls", id)
    fun action(id: String, field: String = "title"): String =
        RegistryCatalog.actionTitle(id, field = field, languageTag = languageTag).orEmpty()
    fun label(value: String): String = RegistryCatalog.localizedString(value, languageTag) ?: value
    fun dayLabel(day: LocalDate?, today: LocalDate): String =
        day?.let { formatUpcomingDayHeader(it, today, languageTag) } ?: control(RegistryTaskDetail.Controls.NO_DATE)

    private fun nested(key: String, id: String): String =
        label((surface?.get(key) as? JsonValue.ObjectValue)?.get(id).stringValue().orEmpty())
}

private fun dayFromField(field: JsonValue?): LocalDate? =
    field.stringValue()?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() }
