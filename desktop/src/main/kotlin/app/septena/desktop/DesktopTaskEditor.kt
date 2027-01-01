package app.septena.desktop

import androidx.compose.animation.fadeIn
import androidx.compose.animation.expandVertically
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.LocalTextStyle
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.interaction.MutableInteractionSource
import app.septena.ui.CodeRichText
import app.septena.ui.FencedCodeBlocksStrip
import app.septena.ui.NotesStepFocus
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
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.septena.ui.CloseSmallGlyph
import app.septena.core.DateBoardRowKinds
import app.septena.core.JsonValue
import app.septena.core.ProjectShare
import app.septena.core.RecurrenceRule
import app.septena.core.RecurrenceRules
import app.septena.core.RegistryCatalog
import app.septena.core.ReviewImagePicker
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
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields.Task
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.generated.RegistryTaskPageBlockIds
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.sharedcore.RescheduleMode
import app.septena.ui.ReviewImagePreview
import app.septena.ui.ReviewImagePreviewModel
import java.nio.file.Path
import java.time.Instant
import java.time.LocalDate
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
    /** Ctrl+Shift+T or Ctrl+Alt+R opened the editor: the Tags or Reminder panel opens once (#1508). */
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
    RegistryCatalog.taskPageBlocks(TaskPageDepths.PAGE, RegistryPlatformIds.WINDOWS, languageTag)
        .filter { it.kind in DESKTOP_TASK_PAGE_KINDS }

/** The attribute rows the desktop editor shows, in registry order. */
internal fun desktopTaskAttributes(languageTag: String = "en"): List<TaskAttribute> =
    RegistryCatalog.taskAttributes(languageTag).filter { it.id in DESKTOP_TASK_ATTRIBUTE_IDS }

private enum class TaskEditorPanel {
    Details,
    When,
    Deadline,
    TimeSlot,
    Reminder,
    Repeat,
    Tags,
    Waiting,
    Assign,
    Reschedule,
    Conversation,
    History,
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
    modifier: Modifier = Modifier,
    onEdit: (DesktopTaskEdit, () -> Unit) -> Unit,
) {
    var panel by remember(task.id) { mutableStateOf(TaskEditorPanel.Details) }
    val latestSubDialogChange by rememberUpdatedState(onSubDialogOpenChange)
    LaunchedEffect(panel) { latestSubDialogChange(panel != TaskEditorPanel.Details) }
    DisposableEffect(Unit) { onDispose { latestSubDialogChange(false) } }
    LaunchedEffect(task.id, extras.openPanel) {
        when (extras.openPanel) {
            RegistryTaskAttributeIds.TAGS -> panel = TaskEditorPanel.Tags
            RegistryTaskAttributeIds.REMINDER -> if (extras.onSetReminder != null) panel = TaskEditorPanel.Reminder
            else -> return@LaunchedEffect
        }
        extras.onPanelOpened()
    }
    var rescheduleDay by remember(task.id) { mutableStateOf<LocalDate?>(null) }
    var title by remember(task.id) { mutableStateOf(task.title) }
    var titleBase by remember(task.id) { mutableStateOf(task.title) }
    var titleFocused by remember(task.id) { mutableStateOf(false) }
    val currentNotes = task.fields[Task.NOTES].stringValue().orEmpty()
    var notes by remember(task.id) { mutableStateOf(currentNotes) }
    var notesBase by remember(task.id) { mutableStateOf(currentNotes) }
    var notesFocused by remember(task.id) { mutableStateOf(false) }
    // Keep title and notes in sync when Undo or Sync updates the open task externally (#1523).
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
    val stepFocus = remember(task.id) { NotesStepFocus() }
    val scrollState = rememberScrollState()
    LaunchedEffect(task.id) { scrollState.scrollTo(0) }
    val copy = remember(languageTag) { TaskEditorCopy(languageTag) }
    val tagLabels = remember(languageTag) { desktopTagPickerLabels(languageTag) }
    val blocks = remember(languageTag) { desktopTaskPageBlocks(languageTag) }
    val attributes = remember(languageTag) { desktopTaskAttributes(languageTag) }
    val scheduled = dayFromField(task.fields[Task.SCHEDULED])
    val whenDay = if (task.fields[Task.TODAY].booleanValue() == true) today else scheduled
    val startTime = task.fields[Task.START_TIME].stringValue()
    val durationMinutes = task.fields[Task.DURATION_MINUTES].longValue()?.toInt()
    val timeSlotText = DesktopTimeSlotHelper.format(task)
    val deadline = dayFromField(task.fields[Task.DEADLINE])
    val reminderAt = task.fields[Task.REMINDER_AT].stringValue()
    val reminderMode = task.fields[Task.REMINDER_MODE].stringValue()
    val reminderSnoozedUntil = task.fields[Task.REMINDER_SNOOZED_UNTIL].stringValue()
    val reminderText = DesktopReminderTime.format(
        reminderAt = reminderAt,
        reminderMode = reminderMode,
        snoozedUntil = reminderSnoozedUntil,
        today = today,
        languageTag = languageTag,
    ) ?: copy.control(RegistryTaskDetail.Controls.REMINDER_NONE)
    val rule = RecurrenceRules.fromFields(task.fields)
    val paused = task.fields[Task.RECURRENCE_PAUSED].booleanValue() == true
    val canUseFixed = scheduled != null || dayFromField(task.fields[Task.RECURRENCE_ANCHOR_DATE]) != null
    val selectedTagIds = DesktopTags.selectedTagIds(task)
    val selectedTagNames = DesktopTags.selectedTagNames(task, extras.availableTags)
    val waitingOn = DesktopWaiting.waitingOn(task)
    val waitingSummary = DesktopWaiting.formatLabel(task, today, languageTag)
    val isEditableTask = task.deletedAt == null && task.status == TaskStatus.OPEN
    val canEditText = task.deletedAt == null
    val back = { panel = TaskEditorPanel.Details }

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
    DisposableEffect(task.id, textFlushHolder) {
        val claimer = { latestClaim() }
        textFlushHolder?.claim = claimer
        onDispose {
            if (textFlushHolder?.claim === claimer) textFlushHolder.claim = { null }
            latestClaim()?.let(latestCommitText)
        }
    }

    fun closeWithFlush() {
        claimAllPendingText()?.let(onCommitText)
        onDismiss()
    }

    // An open agent question shows in the task itself, not in a second dialog (#1414).
    LaunchedEffect(task.id, conversation.state.thread.lastOrNull()?.sequence, panel) {
        if (panel == TaskEditorPanel.Conversation || conversation.question() != null) {
            app.septena.ui.AgentReads.mark(task.id, conversation.state)
            val seq = app.septena.ui.AgentReads.pending(conversation.state)
            if (isEditableTask && seq != null) onEdit(DesktopTaskEdit.Conversation(ConversationEdit.Read(seq))) {}
        }
    }
    val openQuestion = conversation.question()?.takeIf { isEditableTask }
    val questionFlow = rememberHeldAnswerFlow(openQuestion) { edit, done -> onEdit(DesktopTaskEdit.Conversation(edit), done) }
    // A held answer is written when the task closes: it is never lost.
    val latestQuestionFlow by rememberUpdatedState(questionFlow)
    DisposableEffect(task.id) { onDispose { latestQuestionFlow.leave {} } }
    val done = copy.label("Done")
    val cancel = copy.control(RegistryTaskDetail.Controls.CANCEL)

    val pageBody: @Composable () -> Unit = {
        // The registry owns which blocks show and their order. No section order is written here.
        for (block in blocks) when (block.kind) {
            TaskPageBlockKinds.HEADER -> {
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    singleLine = true,
                    enabled = canEditText,
                    label = { Text(copy.field(RegistryTaskDetail.Fields.TITLE)) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { state ->
                            val wasFocused = titleFocused
                            titleFocused = state.isFocused
                            if (wasFocused && !state.isFocused) {
                                claimPendingTitle()?.let(onCommitText)
                            }
                        }
                        .onPreviewKeyEvent { event ->
                            if (event.type == KeyEventType.KeyDown &&
                                (event.key == Key.Enter || event.key == Key.NumPadEnter) &&
                                !event.isCtrlPressed && !event.isAltPressed && !event.isMetaPressed && !event.isShiftPressed
                            ) {
                                claimPendingTitle()?.let(onCommitText)
                                true
                            } else {
                                false
                            }
                        },
                )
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
                            OutlinedButton(enabled = !busy, onClick = { panel = TaskEditorPanel.Assign }) {
                                Text(assignText)
                            }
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
                            TextButton(enabled = !busy, onClick = { panel = TaskEditorPanel.Waiting }) {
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
            TaskPageBlockKinds.NOTES, TaskPageBlockKinds.CHECKLIST, TaskPageBlockKinds.ATTACHMENTS,
            TaskPageBlockKinds.REFERENCES -> DesktopTaskPageBlockView(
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
                    if (wasFocused && !state.isFocused) {
                        claimPendingNotes()?.let(onCommitText)
                    }
                },
                // The starter button commits pending text, closes the task page, then opens Settings.
                extras = extras.copy(
                    onOpenSettingsPage = extras.onOpenSettingsPage?.let { open ->
                        { page: String ->
                            closeWithFlush()
                            open(page)
                        }
                    },
                ),
            )
            TaskPageBlockKinds.ATTRIBUTES -> for (attribute in attributes) {
                when (attribute.id) {
                    RegistryTaskAttributeIds.WHEN -> {
                        val whenSummary = when {
                            whenDay != null && timeSlotText != null -> "${copy.dayLabel(whenDay, today)} · $timeSlotText"
                            whenDay != null -> copy.dayLabel(whenDay, today)
                            timeSlotText != null -> timeSlotText
                            else -> copy.control(RegistryTaskDetail.Controls.NO_DATE)
                        }
                        EditorAttribute(copy.field(RegistryTaskDetail.Fields.WHEN), whenSummary, !busy) {
                            panel = TaskEditorPanel.When
                        }
                        if (extras.onSetTimeSlot != null || timeSlotText != null) {
                            EditorAttribute(
                                label = copy.addTimeLabel,
                                value = timeSlotText.orEmpty(),
                                enabled = !busy && extras.onSetTimeSlot != null,
                            ) {
                                panel = TaskEditorPanel.TimeSlot
                            }
                        }
                    }
                    RegistryTaskAttributeIds.DEADLINE ->
                        EditorAttribute(copy.field(RegistryTaskDetail.Fields.DEADLINE), copy.dayLabel(deadline, today), !busy) {
                            panel = TaskEditorPanel.Deadline
                        }
                    RegistryTaskAttributeIds.REMINDER ->
                        EditorAttribute(
                            label = attribute.label,
                            value = reminderText,
                            enabled = !busy && extras.onSetReminder != null,
                        ) {
                            panel = TaskEditorPanel.Reminder
                        }
                    RegistryTaskAttributeIds.REPEAT -> {
                        val repeatLabel = rule?.let { "${it.interval} ${copy.units[it.unit].orEmpty()}" }.orEmpty()
                        EditorAttribute(copy.field(RegistryTaskDetail.Fields.REPEAT), repeatLabel, !busy) {
                            panel = TaskEditorPanel.Repeat
                        }
                    }
                    RegistryTaskAttributeIds.LIST -> {
                        EditorAttribute(
                            label = attribute.label,
                            value = extras.listLabel,
                            enabled = !busy && isEditableTask && extras.onMoveTask != null,
                        ) {
                            extras.onMoveTask?.invoke()
                        }
                    }
                    RegistryTaskAttributeIds.TAGS -> {
                        val tagsSummary = selectedTagNames.joinToString(", ").ifEmpty { tagLabels.emptyTitle }
                        EditorAttribute(
                            label = attribute.label,
                            value = tagsSummary,
                            enabled = !busy && (extras.onToggleTag != null || extras.onCreateAndAssignTag != null),
                        ) {
                            panel = TaskEditorPanel.Tags
                        }
                    }
                    else -> Unit
                }
            }
            TaskPageBlockKinds.CONVERSATION -> {
                if (openQuestion != null) {
                    DesktopQuestionCard(openQuestion, questionFlow, languageTag, !busy, !busy && task.status == TaskStatus.OPEN)
                } else if (conversation.state.needsHumanReview && isEditableTask) {
                    val convoCopy = RegistryCatalog.surface(RegistryTaskPageBlockIds.TASK_PAGE_CONVERSATION)?.fields
                    val reviewNote = conversation.state.endStateNote?.takeIf(String::isNotBlank)
                        ?: copy.label(convoCopy?.get("reviewFallback").stringValue().orEmpty())
                    val reviewPreview = remember(extras.attachments, languageTag) {
                        ReviewImagePicker.pickFromRecords(extras.attachments.map(DesktopAttachmentItem::record))?.let { picked ->
                            val item = extras.attachments.firstOrNull { it.record.id == picked.item.id }
                            val filename = item?.filename ?: picked.item.id
                            ReviewImagePreviewModel(
                                attachmentId = picked.item.id,
                                filename = filename,
                                contentType = item?.mimeType.orEmpty(),
                                extraCount = picked.extraCount,
                                isElsewhere = item?.isElsewhere ?: false,
                                accessibilityLabel = ReviewImagePicker.accessibilityLabel(filename, languageTag),
                            )
                        }
                    }
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        CodeRichText(
                            text = reviewNote,
                            languageTag = languageTag,
                            onCopy = { (extras.onCopyText ?: DesktopAwtActions::copyToClipboard)(it) },
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        reviewPreview?.let { preview ->
                            ReviewImagePreview(
                                preview = preview,
                                onLoadImage = extras.onLoadReviewImage,
                                onOpenImage = extras.onOpenReviewImage,
                            )
                        }
                        if (onTaskAction != null) {
                            Button(
                                enabled = !busy,
                                onClick = {
                                    onTaskAction(RegistryActionIds.TASK_ACCEPT_REVIEW)
                                    closeWithFlush()
                                },
                            ) {
                                Text(copy.action(RegistryActionIds.TASK_ACCEPT_REVIEW))
                            }
                        }
                    }
                }
                EditorAttribute(block.label.orEmpty(), "", !busy) { panel = TaskEditorPanel.Conversation }
                if (extras.agentRuns.isNotEmpty()) {
                    DesktopAgentRunsList(
                        runs = extras.agentRuns,
                        languageTag = languageTag,
                        canRetry = !busy && task.status == TaskStatus.OPEN && conversation.state.stoppedAt == null,
                        onRetry = extras.onRetryAgentRun,
                    )
                }
            }
            TaskPageBlockKinds.PROVENANCE ->
                DesktopProvenanceRow(task, block.label.orEmpty(), languageTag)
            TaskPageBlockKinds.HISTORY ->
                EditorAttribute(
                    label = RegistryCatalog.taskPageBlockHeading(block, languageTag).orEmpty(),
                    value = "",
                    enabled = !busy,
                ) { panel = TaskEditorPanel.History }
            else -> Unit
        }
        if ((onTaskAction != null || extras.onCopyText != null) && isEditableTask) {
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
                Row(
                    modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = copy.title,
                        style = MaterialTheme.typography.titleMedium,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(
                        enabled = !busy,
                        onClick = ::closeWithFlush,
                        modifier = Modifier.semantics { contentDescription = copy.closeLabel },
                    ) {
                        CloseSmallGlyph(tint = MaterialTheme.colorScheme.onSurfaceVariant, size = 16.dp)
                    }
                }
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
    } else if (panel == TaskEditorPanel.Details) {
        AlertDialog(
            modifier = Modifier.onPreviewKeyEvent { event ->
                val isCloseKey = (event.type == KeyEventType.KeyDown && event.key == Key.Escape) ||
                    event.toDesktopShortcut() == DesktopShortcut.Action(DesktopShortcutAction.ToggleInfo)
                if (!busy && isCloseKey) {
                    closeWithFlush()
                    true
                } else false
            },
            onDismissRequest = { if (!busy) closeWithFlush() },
            title = { Text(copy.title) },
            text = {
                Column(
                    modifier = Modifier.heightIn(max = 520.dp).verticalScroll(scrollState),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    pageBody()
                }
            },
            confirmButton = {
                TextButton(enabled = !busy, onClick = ::closeWithFlush) { Text(done) }
            },
        )
    }

    when (panel) {
        TaskEditorPanel.Details -> Unit
        TaskEditorPanel.When, TaskEditorPanel.Deadline -> {
            val editingWhen = panel == TaskEditorPanel.When
            DateEditor(
                title = copy.field(if (editingWhen) RegistryTaskDetail.Fields.WHEN else RegistryTaskDetail.Fields.DEADLINE),
                initialDay = if (editingWhen) whenDay else deadline,
                today = today,
                copy = copy,
                enabled = !busy,
                error = error,
                onBack = back,
            ) { day ->
                if (!editingWhen) {
                    onEdit(DesktopTaskEdit.Deadline(day), back)
                } else if (TaskMutator.needsFixedRepeatReschedulePrompt(task.fields, day?.toString())) {
                    rescheduleDay = day
                    panel = TaskEditorPanel.Reschedule
                } else {
                    onEdit(DesktopTaskEdit.When(day, RescheduleMode.MAKE_EXCEPTION), back)
                }
            }
        }
        TaskEditorPanel.TimeSlot -> DesktopTimeSlotDialog(
            initialStartTime = startTime,
            initialDurationMinutes = durationMinutes,
            languageTag = languageTag,
            enabled = !busy,
            error = error,
            onBack = back,
        ) { nextStart, nextDuration, nextZone ->
            extras.onSetTimeSlot?.invoke(nextStart, nextDuration, nextZone)
            back()
        }
        TaskEditorPanel.Reminder -> DesktopReminderDialog(
            initialReminderAt = reminderAt,
            initialReminderMode = reminderMode,
            now = now,
            languageTag = languageTag,
            enabled = !busy,
            error = error,
            onBack = back,
        ) { nextAt, nextMode ->
            extras.onSetReminder?.invoke(nextAt, nextMode)
            back()
        }
        TaskEditorPanel.Repeat -> RepeatEditor(rule, paused, canUseFixed, copy, !busy, error, back) { edit ->
            onEdit(edit, back)
        }
        TaskEditorPanel.Tags -> DesktopTagsPickerDialog(
            availableTags = extras.availableTags,
            selectedTagIds = selectedTagIds,
            languageTag = languageTag,
            enabled = !busy,
            error = error,
            onToggleTag = extras.onToggleTag,
            onCreateAndAssignTag = extras.onCreateAndAssignTag,
            onBack = back,
        )
        TaskEditorPanel.Waiting -> DesktopWaitingDialog(
            initialName = waitingOn.orEmpty(),
            initialWhen = task.fields[Task.SCHEDULED].stringValue(),
            today = today,
            languageTag = languageTag,
            enabled = !busy,
            error = error,
            onBack = back,
            onSave = { name, checkBackDay ->
                extras.onSetWaiting?.invoke(name, checkBackDay)
                back()
            },
            onGotItBack = extras.onGotItBack?.let { gotItBack ->
                {
                    gotItBack()
                    back()
                }
            },
        )
        TaskEditorPanel.Assign -> {
            val share = extras.projectShare
            if (share != null) {
                DesktopAssignTaskDialog(
                    share = share,
                    currentAssigneeId = task.fields[Task.ASSIGNED_TO].stringValue(),
                    languageTag = languageTag,
                    busy = busy,
                    onDismiss = back,
                    onPick = { memberId ->
                        extras.onAssignMember?.invoke(memberId)
                        back()
                    },
                )
            } else {
                back()
            }
        }
        TaskEditorPanel.Conversation -> DesktopConversationDialog(
            conversation, now, languageTag, !busy, task.status == TaskStatus.OPEN, error, back,
            agentRuns = extras.agentRuns,
            onRetryAgentRun = extras.onRetryAgentRun,
        ) { edit, done -> onEdit(DesktopTaskEdit.Conversation(edit), done) }
        TaskEditorPanel.History -> DesktopTaskHistoryDialog(
            taskId = task.id,
            title = attributes.firstOrNull { it.id == RegistryTaskAttributeIds.HISTORY }?.label
                ?: RegistryCatalog.taskAttributes(languageTag).firstOrNull { it.id == RegistryTaskAttributeIds.HISTORY }?.label.orEmpty(),
            languageTag = languageTag,
            enabled = !busy,
            loadHistory = extras.loadHistory,
            onBack = back,
        )
        TaskEditorPanel.Reschedule -> {
            val prompt = RegistryCatalog.surface(RegistryPromptIds.RESCHEDULE_FIXED_REPEAT)
            val options = (prompt?.get("options") as? JsonValue.ArrayValue)?.values.orEmpty()
                .mapNotNull { it as? JsonValue.ObjectValue }
                .associate { it["id"].stringValue().orEmpty() to copy.label(it["title"].stringValue().orEmpty()) }
            AlertDialog(
                onDismissRequest = { if (!busy) back() },
                title = { Text(copy.label(prompt?.get("title").stringValue().orEmpty())) },
                text = {
                    Column {
                        Text(copy.label(prompt?.get("message").stringValue().orEmpty()))
                        EditorError(error)
                    }
                },
                confirmButton = {
                    Button(enabled = !busy, onClick = {
                        onEdit(DesktopTaskEdit.When(rescheduleDay, RescheduleMode.UPDATE_RULE), back)
                    }) { Text(options["updateRule"].orEmpty()) }
                },
                dismissButton = {
                    Row {
                        TextButton(enabled = !busy, onClick = back) { Text(cancel) }
                        TextButton(enabled = !busy, onClick = {
                            onEdit(DesktopTaskEdit.When(rescheduleDay, RescheduleMode.MAKE_EXCEPTION), back)
                        }) { Text(options["exception"].orEmpty()) }
                    }
                },
            )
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
            // An OutlinedTextField drawn by hand: it gives no text layout, and ↓ needs the last line.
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
            // A starter task's button under its notes (#938), found by the task's saved title.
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

@Composable
private fun EditorAttribute(label: String, value: String, enabled: Boolean, onClick: () -> Unit) {
    OutlinedButton(enabled = enabled, onClick = onClick, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(label)
            if (value.isNotEmpty()) Text(value)
        }
    }
}

/**
 * The When picker behind Later on the Do screen and the Do bar (docs/DO_SPEC.md §2.3). It offers what
 * web's When board offers there: the quick days ([DesktopDoScreenRules.laterQuickDays]), another date,
 * and Clear (Anytime). A picked day moves the task and ends the Do; Clear empties When and keeps the Do;
 * closing the picker keeps the Do. It reuses the editor's When picker.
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
    /** When set, the clear button shows this label and works with no day set (Later on a Do). */
    clearLabel: String? = null,
    /** One line under the title: why the task is on Today (only the list-opened When picker passes it). */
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
            // The day loads after the dialog opens, so the line opens its own space.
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
private fun RepeatEditor(
    original: RecurrenceRule?,
    originallyPaused: Boolean,
    canUseFixed: Boolean,
    copy: TaskEditorCopy,
    enabled: Boolean,
    error: String?,
    onBack: () -> Unit,
    onSave: (DesktopTaskEdit.Repeat) -> Unit,
) {
    val base = original ?: RecurrenceRule(RegistryEntityEnums.RecurrenceUnit.WEEK)
    var unit by remember { mutableStateOf(base.unit) }
    var interval by remember { mutableStateOf(base.interval.toString()) }
    var afterCompletion by remember { mutableStateOf(base.afterCompletion) }
    var paused by remember { mutableStateOf(originallyPaused) }
    var menuOpen by remember { mutableStateOf(false) }
    val intervalValue = interval.toIntOrNull()?.takeIf { it in 1..99 }
    AlertDialog(
        modifier = Modifier.onPreviewKeyEvent { event ->
            if (enabled && event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                onBack()
                true
            } else false
        },
        onDismissRequest = { if (enabled) onBack() },
        title = { Text(copy.field(RegistryTaskDetail.Fields.REPEAT)) },
        text = {
            Column(
                modifier = Modifier.heightIn(max = 520.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = interval,
                        onValueChange = { interval = it.filter(Char::isDigit).take(2) },
                        label = { Text(copy.field(RegistryTaskDetail.Fields.INTERVAL)) },
                        modifier = Modifier.weight(1f),
                        singleLine = true,
                        enabled = enabled,
                    )
                    Column {
                        OutlinedButton(enabled = enabled, onClick = { menuOpen = true }) { Text(copy.units[unit].orEmpty()) }
                        DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                            for ((value, label) in copy.units) {
                                DropdownMenuItem(text = { Text(label) }, onClick = {
                                    unit = value
                                    menuOpen = false
                                })
                            }
                        }
                    }
                }
                EditorToggle(copy.field(RegistryTaskDetail.Fields.AFTER_COMPLETION), afterCompletion, enabled) {
                    afterCompletion = it
                }
                if (!afterCompletion && !canUseFixed) Text(copy.control(RegistryTaskDetail.Controls.NO_SCHEDULE_FOR_FIXED))
                EditorToggle(copy.action(RegistryActionIds.TASK_PAUSE_RESUME_REPEAT), paused, enabled) { paused = it }
                if (original != null) {
                    TextButton(enabled = enabled, onClick = { onSave(DesktopTaskEdit.Repeat(null, false)) }) {
                        Text(copy.label("Remove"))
                    }
                }
                EditorError(error)
            }
        },
        confirmButton = {
            Button(enabled = enabled && intervalValue != null && (afterCompletion || canUseFixed), onClick = {
                if (intervalValue != null) onSave(
                    DesktopTaskEdit.Repeat(base.copy(unit = unit, interval = intervalValue, afterCompletion = afterCompletion), paused),
                )
            }) { Text(copy.label("Save")) }
        },
        dismissButton = {
            TextButton(enabled = enabled, onClick = onBack) { Text(copy.control(RegistryTaskDetail.Controls.CANCEL)) }
        },
    )
}

@Composable
private fun EditorToggle(label: String, value: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().toggleable(value, enabled = enabled, role = Role.Checkbox, onValueChange = onChange),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(checked = value, enabled = enabled, onCheckedChange = null, modifier = Modifier.padding(8.dp))
        Text(label)
    }
}

@Composable
private fun EditorError(error: String?) {
    error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
}

private class TaskEditorCopy(private val languageTag: String) {
    private val surface = RegistryCatalog.surface(RegistryTaskDetail.ID)
    val title = label(surface?.get("title").stringValue().orEmpty())
    val closeLabel = label("Close")
    val todayTitle = RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag).orEmpty()
    val tomorrowTitle = RegistryCatalog.tomorrowLabel(languageTag)
    val addTimeLabel = RegistryCatalog.dateBoardRows(
        RegistryTaskAttributeIds.WHEN,
        RegistryPlatformIds.WINDOWS,
        languageTag,
    ).firstOrNull { it.kind == DateBoardRowKinds.TIME }?.label.orEmpty()
    /** The When board's clear row, "Clear (Anytime)" (`taskDateBoard.rows` `dateBoard.clear`), as on web. */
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
