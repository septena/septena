package app.septena.desktop

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.septena.core.JsonValue
import app.septena.core.RecurrenceRules
import app.septena.core.RegistryCatalog
import app.septena.core.TaskMutator
import app.septena.core.TaskPageBlockKinds
import app.septena.core.TaskRecord
import app.septena.core.TaskStatus
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityFields.Task
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.sharedcore.RescheduleMode
import app.septena.ui.BellSmallGlyph
import app.septena.ui.CalendarSmallGlyph
import app.septena.ui.ChevronUpGlyph
import app.septena.ui.DeadlineFlagGlyph
import app.septena.ui.FencedCodeBlocksStrip
import app.septena.ui.FoldedBoardRow
import app.septena.ui.INLINE_FOLD_CONTROLS
import app.septena.ui.InlineAttributeGlyph
import app.septena.ui.InlineAttributePill
import app.septena.ui.InlinePillText
import app.septena.ui.MoreDotsGlyph
import app.septena.ui.NotesStepFocus
import app.septena.ui.OpenTaskPageGlyph
import app.septena.ui.RepeatSmallGlyph
import app.septena.ui.RescheduleFixedRepeatDialog
import app.septena.ui.SeptenaGlyph
import app.septena.ui.SeptenaIconKind
import app.septena.ui.SeptenaTaskCheckbox
import app.septena.ui.StarGlyph
import app.septena.ui.TagSmallGlyph
import app.septena.ui.TaskCardMetrics
import app.septena.ui.TaskCardPosition
import app.septena.ui.TaskCardSlice
import app.septena.ui.WhenSummaryPill
import app.septena.ui.formatShortLocalDay
import app.septena.ui.inlineFoldBlockKinds
import app.septena.ui.overdueRed
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** How double-click / Return opens a task row on desktop (`docs/TASK_PAGE_SPEC.md` §2, #1524). */
internal enum class DesktopRowOpenTarget {
    InlineFoldout,
    TaskPage,
}

/**
 * Decides whether activating a task row expands it inline (`TaskPageDepths.INLINE`)
 * or opens it in the task page pane/dialog (`TaskPageDepths.REVIEW` / `PAGE`).
 */
internal fun desktopRowOpenTarget(
    hasOpenQuestion: Boolean,
    isInReview: Boolean,
    isPaneOpen: Boolean,
): DesktopRowOpenTarget = when {
    hasOpenQuestion || isInReview -> DesktopRowOpenTarget.TaskPage
    isPaneOpen -> DesktopRowOpenTarget.TaskPage
    else -> DesktopRowOpenTarget.InlineFoldout
}

/**
 * Desktop expand-in-place row foldout (`TaskPageDepths.INLINE`, ADR 0029, #1524), built on the
 * portable chrome shared with Android (`TaskInlineFoldoutChrome.kt` and `TaskDateBoard.kt`).
 * Folding or opening the full page flushes pending text edits first.
 */
@Composable
internal fun DesktopTaskInlineFoldout(
    state: OpenTaskEditorState,
    position: TaskCardPosition,
    isDark: Boolean,
    today: LocalDate,
    now: Instant,
    languageTag: String,
    busy: Boolean,
    extras: DesktopTaskExtras,
    flushHolder: DesktopTaskTextFlushHolder,
    onComplete: (String) -> Unit,
    onOpenFullPage: () -> Unit,
    onCollapse: () -> Unit,
    onTaskAction: (String) -> Unit,
    onCommitText: (DesktopPendingTaskText) -> Unit,
    onEdit: (DesktopTaskEdit, () -> Unit) -> Unit,
    modifier: Modifier = Modifier,
) {
    val task = state.task
    val conversation = state.conversation
    val isEditableTask = task.deletedAt == null && task.status == TaskStatus.OPEN
    val canEdit = !busy && task.deletedAt == null
    val isCompleted = task.status == TaskStatus.DONE

    var title by remember(task.id) { mutableStateOf(task.title) }
    var titleBase by remember(task.id) { mutableStateOf(task.title) }
    var titleFocused by remember(task.id) { mutableStateOf(false) }
    val currentNotes = task.fields[Task.NOTES].stringValue().orEmpty()
    var notes by remember(task.id) { mutableStateOf(currentNotes) }
    var notesBase by remember(task.id) { mutableStateOf(currentNotes) }
    var notesFocused by remember(task.id) { mutableStateOf(false) }
    var pickerState by remember(task.id) { mutableStateOf(DesktopEmbeddedPickerState()) }
    var revealed by remember(task.id) { mutableStateOf(emptySet<String>()) }
    var pendingRescheduleDay by remember(task.id) { mutableStateOf<LocalDate?>(null) }
    val stepFocus = remember(task.id) { NotesStepFocus() }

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

    fun claimPending(): DesktopPendingTaskText? {
        if (task.deletedAt != null) return null
        val cleanTitle = title.trim()
        val nextTitle = if (cleanTitle.isNotEmpty() && cleanTitle != titleBase) {
            title = cleanTitle
            titleBase = cleanTitle
            cleanTitle
        } else null
        val nextNotes = if (notes != notesBase) {
            val prev = notesBase.ifEmpty { null }
            notesBase = notes
            notes to prev
        } else null
        if (nextTitle == null && nextNotes == null) return null
        return DesktopPendingTaskText(task.id, nextTitle, nextNotes?.first, nextNotes?.second)
    }

    val latestClaim by rememberUpdatedState(::claimPending)
    val latestCommit by rememberUpdatedState(onCommitText)
    val latestPickerState by rememberUpdatedState(pickerState)
    DisposableEffect(task.id, flushHolder) {
        val claimer = { latestClaim() }
        val escaper = {
            val (next, consumed) = latestPickerState.handleEscape()
            if (consumed) pickerState = next
            consumed
        }
        flushHolder.claim = claimer
        flushHolder.consumeEscape = escaper
        onDispose {
            if (flushHolder.claim === claimer) flushHolder.claim = { null }
            if (flushHolder.consumeEscape === escaper) flushHolder.consumeEscape = { false }
            latestClaim()?.let(latestCommit)
        }
    }

    fun flushAnd(then: () -> Unit) {
        claimPending()?.let(onCommitText)
        then()
    }

    val openQuestion = conversation.question()?.takeIf { isEditableTask }
    val questionFlow = rememberHeldAnswerFlow(openQuestion) { edit, done -> onEdit(DesktopTaskEdit.Conversation(edit), done) }
    val latestQuestionFlow by rememberUpdatedState(questionFlow)
    DisposableEffect(task.id) { onDispose { latestQuestionFlow.leave {} } }

    val blockKinds = remember(
        languageTag,
        conversation.state.hasStarted,
        extras.checklistItems.isNotEmpty(),
        extras.attachments.isNotEmpty(),
        revealed,
    ) {
        inlineFoldBlockKinds(
            languageTag = languageTag,
            conversationStarted = conversation.state.hasStarted,
            hasChecklist = extras.checklistItems.isNotEmpty(),
            hasAttachments = extras.attachments.isNotEmpty(),
            revealed = revealed,
            platform = RegistryPlatformIds.WINDOWS,
        )
    }

    val accent = MaterialTheme.colorScheme.primary
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant
    val openLabel = remember(languageTag) { RegistryCatalog.actionTitle(RegistryActionIds.TASK_OPEN, languageTag = languageTag).orEmpty() }
    val doneLabel = remember(languageTag) { RegistryCatalog.actionTitle(RegistryActionIds.DO_DONE, languageTag = languageTag).orEmpty() }
    val completeLabel = remember(languageTag) { RegistryCatalog.actionTitle(RegistryActionIds.TASK_TOGGLE_COMPLETE, languageTag = languageTag).orEmpty() }
    val fieldLabels = remember(languageTag) {
        val fields = (RegistryCatalog.surface(RegistryTaskDetail.ID)?.fields?.get("fields") as? JsonValue.ObjectValue)?.fields
        fun loc(id: String): String {
            val raw = fields?.get(id).stringValue().orEmpty()
            return RegistryCatalog.localizedString(raw, languageTag) ?: raw
        }
        loc(RegistryTaskDetail.Fields.TITLE) to loc(RegistryTaskDetail.Fields.NOTES)
    }

    pendingRescheduleDay?.let { day ->
        RescheduleFixedRepeatDialog(
            languageTag = languageTag,
            onPickMode = { mode ->
                pendingRescheduleDay = null
                onEdit(DesktopTaskEdit.When(day, mode)) { pickerState = pickerState.close() }
            },
            onDismiss = { pendingRescheduleDay = null },
        )
    }

    TaskCardSlice(
        position = position,
        isSelected = false,
        isDark = isDark,
        hasActiveTexture = false,
        modifier = modifier,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = TaskCardMetrics.ContentInset, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (TaskPageBlockKinds.HEADER in blockKinds) {
                DesktopInlineHeaderRow(
                    title = title,
                    titlePlaceholder = fieldLabels.first,
                    isCompleted = isCompleted,
                    isDark = isDark,
                    canEdit = canEdit,
                    busy = busy,
                    completeLabel = completeLabel,
                    openLabel = openLabel,
                    doneLabel = doneLabel,
                    onTitleChange = { title = it.take(RegistryEntityLimits.TITLE_MAX.toInt()) },
                    onTitleFocusChanged = { focused ->
                        val was = titleFocused
                        titleFocused = focused
                        if (was && !focused) claimPending()?.let(onCommitText)
                    },
                    onToggleComplete = { flushAnd { onComplete(task.id) } },
                    onOpenFullPage = { flushAnd(onOpenFullPage) },
                    onCollapse = { flushAnd(onCollapse) },
                )
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = TaskCardMetrics.LeadingColumnWidth + TaskCardMetrics.IconTextGap),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (TaskPageBlockKinds.NOTES in blockKinds) {
                    DesktopInlineNotesField(
                        notes = notes,
                        placeholder = fieldLabels.second,
                        stepFocus = stepFocus,
                        hasSteps = extras.checklistItems.isNotEmpty(),
                        canEdit = canEdit,
                        languageTag = languageTag,
                        onNotesChange = { notes = it.take(RegistryEntityLimits.NOTES_MAX.toInt()) },
                        onFocusChanged = { focused ->
                            val was = notesFocused
                            notesFocused = focused
                            if (was && !focused) claimPending()?.let(onCommitText)
                        },
                        onCopyCode = { (extras.onCopyText ?: DesktopAwtActions::copyToClipboard)(it) },
                    )
                }

                if (TaskPageBlockKinds.CHECKLIST in blockKinds) {
                    DesktopChecklistSection(
                        taskId = task.id,
                        heading = "",
                        items = extras.checklistItems,
                        languageTag = languageTag,
                        enabled = canEdit,
                        onAdd = extras.onAddChecklistItem,
                        onToggle = extras.onToggleChecklistItem,
                        onRename = extras.onRenameChecklistItem,
                        onDelete = extras.onDeleteChecklistItem,
                        firstStepModifier = stepFocus.firstStepModifier(notes),
                    )
                }

                if (TaskPageBlockKinds.ATTRIBUTES in blockKinds) {
                    DesktopInlineAttributeBar(
                        task = task,
                        isDark = isDark,
                        today = today,
                        languageTag = languageTag,
                        canEdit = canEdit,
                        busy = busy,
                        openLabel = openLabel,
                        pickerState = pickerState,
                        extras = extras,
                        onPickerStateChange = { pickerState = it },
                        onRevealBlock = { revealed = revealed + it },
                        onOpenFullPage = { flushAnd(onOpenFullPage) },
                        onTaskAction = onTaskAction,
                    )
                }

                if (pickerState.isOpen) {
                    DesktopInlinePickerHost(
                        task = task,
                        isDark = isDark,
                        today = today,
                        now = now,
                        languageTag = languageTag,
                        canEdit = canEdit,
                        pickerState = pickerState,
                        extras = extras,
                        onPickerStateChange = { pickerState = it },
                        onRequestFixedRepeatReschedule = { pendingRescheduleDay = it },
                        onEdit = onEdit,
                    )
                }

                if (TaskPageBlockKinds.CONVERSATION in blockKinds) {
                    OutlinedCard(modifier = Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(10.dp)) {
                            DesktopConversationContent(
                                taskId = task.id,
                                conversation = conversation,
                                questionFlow = questionFlow,
                                now = now,
                                languageTag = languageTag,
                                enabled = !busy,
                                isEditableTask = isEditableTask,
                                extras = extras,
                                onAcceptReview = { onTaskAction(RegistryActionIds.TASK_ACCEPT_REVIEW) },
                                onEdit = { edit, done -> onEdit(DesktopTaskEdit.Conversation(edit), done) },
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DesktopInlineHeaderRow(
    title: String,
    titlePlaceholder: String,
    isCompleted: Boolean,
    isDark: Boolean,
    canEdit: Boolean,
    busy: Boolean,
    completeLabel: String,
    openLabel: String,
    doneLabel: String,
    onTitleChange: (String) -> Unit,
    onTitleFocusChanged: (Boolean) -> Unit,
    onToggleComplete: () -> Unit,
    onOpenFullPage: () -> Unit,
    onCollapse: () -> Unit,
) {
    val accent = MaterialTheme.colorScheme.primary
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        SeptenaTaskCheckbox(
            checked = isCompleted,
            enabled = canEdit,
            accessibilityLabel = completeLabel,
            isDark = isDark,
            onToggle = onToggleComplete,
        )
        Spacer(Modifier.width(TaskCardMetrics.IconTextGap))
        Box(Modifier.weight(1f)) {
            if (title.isEmpty()) {
                Text(titlePlaceholder, fontSize = 16.sp, color = mutedInk.copy(alpha = 0.55f))
            }
            BasicTextField(
                value = title,
                onValueChange = onTitleChange,
                enabled = canEdit,
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyLarge.copy(
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Medium,
                    color = if (isCompleted) mutedInk.copy(alpha = 0.72f) else MaterialTheme.colorScheme.onSurface,
                    textDecoration = if (isCompleted) TextDecoration.LineThrough else TextDecoration.None,
                ),
                cursorBrush = SolidColor(accent),
                modifier = Modifier
                    .fillMaxWidth()
                    .semantics { contentDescription = titlePlaceholder }
                    .onFocusChanged { onTitleFocusChanged(it.isFocused) }
                    .onPreviewKeyEvent { e ->
                        if (e.type == KeyEventType.KeyDown &&
                            (e.key == Key.Enter || e.key == Key.NumPadEnter) &&
                            !e.isCtrlPressed && !e.isAltPressed && !e.isMetaPressed && !e.isShiftPressed
                        ) {
                            onCollapse()
                            true
                        } else false
                    },
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(
                onClick = onOpenFullPage,
                enabled = !busy,
                modifier = Modifier.size(32.dp).semantics { contentDescription = openLabel },
            ) {
                OpenTaskPageGlyph(tint = mutedInk, size = 16.dp)
            }
            IconButton(
                onClick = onCollapse,
                enabled = !busy,
                modifier = Modifier.size(32.dp).semantics { contentDescription = doneLabel },
            ) {
                ChevronUpGlyph(tint = mutedInk, size = 15.dp)
            }
        }
    }
}

@Composable
private fun DesktopInlineNotesField(
    notes: String,
    placeholder: String,
    stepFocus: NotesStepFocus,
    hasSteps: Boolean,
    canEdit: Boolean,
    languageTag: String,
    onNotesChange: (String) -> Unit,
    onFocusChanged: (Boolean) -> Unit,
    onCopyCode: (String) -> Unit,
) {
    val accent = MaterialTheme.colorScheme.primary
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant
    Box(Modifier.fillMaxWidth()) {
        if (notes.isEmpty()) {
            Text(placeholder, fontSize = 14.sp, color = mutedInk.copy(alpha = 0.55f))
        }
        BasicTextField(
            value = stepFocus.value(notes),
            onValueChange = {
                stepFocus.field = it
                if (it.text != notes) onNotesChange(it.text)
            },
            onTextLayout = { stepFocus.layout = it },
            enabled = canEdit,
            minLines = 1,
            maxLines = 5,
            textStyle = MaterialTheme.typography.bodyMedium.copy(color = MaterialTheme.colorScheme.onSurface),
            cursorBrush = SolidColor(accent),
            modifier = Modifier
                .fillMaxWidth()
                .semantics { contentDescription = placeholder }
                .then(stepFocus.notesModifier(hasSteps = hasSteps))
                .onFocusChanged { onFocusChanged(it.isFocused) },
        )
    }
    FencedCodeBlocksStrip(
        text = notes,
        languageTag = languageTag,
        onCopy = onCopyCode,
    )
}

@Composable
private fun DesktopInlineAttributeBar(
    task: TaskRecord,
    isDark: Boolean,
    today: LocalDate,
    languageTag: String,
    canEdit: Boolean,
    busy: Boolean,
    openLabel: String,
    pickerState: DesktopEmbeddedPickerState,
    extras: DesktopTaskExtras,
    onPickerStateChange: (DesktopEmbeddedPickerState) -> Unit,
    onRevealBlock: (String) -> Unit,
    onOpenFullPage: () -> Unit,
    onTaskAction: (String) -> Unit,
) {
    val accent = MaterialTheme.colorScheme.primary
    val todayGold = MaterialTheme.colorScheme.secondary
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant
    val dueRed = overdueRed(isDark)
    val isToday = task.fields[Task.TODAY].booleanValue() == true
    val isStarred = task.fields[Task.STARRED].booleanValue() == true
    val scheduled = task.fields[Task.SCHEDULED].stringValue()?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() }
    val whenDay = if (isToday) today else scheduled
    val timeSlotText = DesktopTimeSlotHelper.format(task)
    val deadline = task.fields[Task.DEADLINE].stringValue()?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() }
    val deadlineOverdue = deadline != null && !deadline.isAfter(today)
    val reminderAt = task.fields[Task.REMINDER_AT].stringValue()
    val rule = RecurrenceRules.fromFields(task.fields)
    val selectedTagNames = DesktopTags.selectedTagNames(task, extras.availableTags)

    val todayLabel = remember(languageTag) { RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag).orEmpty() }
    val tomorrowLabel = remember(languageTag) { RegistryCatalog.tomorrowLabel(languageTag) }
    val whenShort = remember(whenDay, timeSlotText, today, languageTag) {
        val dayText = whenDay?.let { formatShortLocalDay(it, today, todayLabel, tomorrowLabel, languageTag) }
        listOfNotNull(dayText, timeSlotText).joinToString(" · ").takeIf { it.isNotEmpty() }
    }
    val deadlineShort = remember(deadline, today, languageTag) {
        deadline?.let { formatShortLocalDay(it, today, todayLabel, tomorrowLabel, languageTag) }
    }
    val iconAttributes = remember(languageTag) {
        RegistryCatalog.inlineAttributes("icon", languageTag = languageTag).filter { it.id in INLINE_FOLD_CONTROLS }
    }
    var moreOpen by remember(task.id) { mutableStateOf(false) }

    val hasTimeValue = whenShort != null || deadlineShort != null || reminderAt != null || rule != null
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(
            modifier = Modifier.weight(1f).horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (hasTimeValue) {
                WhenSummaryPill(
                    label = RegistryCatalog.taskAttributes(languageTag)
                        .firstOrNull { it.id == RegistryTaskAttributeIds.WHEN }?.label.orEmpty(),
                    isDark = isDark,
                    enabled = canEdit,
                    tint = accent,
                    onClick = { onPickerStateChange(pickerState.toggle(RegistryTaskAttributeIds.WHEN)) },
                ) {
                    if (whenShort != null) {
                        if (isToday) SeptenaGlyph(SeptenaIconKind.Today, tint = todayGold, size = 13.dp)
                        else CalendarSmallGlyph(tint = accent, size = 13.dp)
                        InlinePillText(whenShort)
                    }
                    if (deadlineShort != null) {
                        DeadlineFlagGlyph(tint = if (deadlineOverdue) dueRed else accent, size = 12.dp)
                        InlinePillText(deadlineShort, color = if (deadlineOverdue) dueRed else null)
                    }
                    if (reminderAt != null) BellSmallGlyph(tint = accent, size = 12.dp)
                    if (rule != null) RepeatSmallGlyph(tint = accent, size = 12.dp)
                }
            }
            if (extras.listLabel.isNotBlank() && extras.onMoveTask != null) {
                InlineAttributePill(
                    label = extras.listLabel,
                    isSet = true,
                    isActive = false,
                    isDark = isDark,
                    enabled = canEdit,
                    tint = accent,
                    icon = { tint -> SeptenaGlyph(SeptenaIconKind.Area, tint = tint, size = 13.dp) },
                    onClick = { extras.onMoveTask.invoke() },
                )
            }
            selectedTagNames.forEach { tagName ->
                InlineAttributePill(
                    label = tagName,
                    isSet = true,
                    isActive = pickerState.isOpen(RegistryTaskAttributeIds.TAGS),
                    isDark = isDark,
                    enabled = canEdit,
                    tint = accent,
                    icon = { tint -> TagSmallGlyph(tint = tint, size = 12.dp) },
                    onClick = { onPickerStateChange(pickerState.toggle(RegistryTaskAttributeIds.TAGS)) },
                )
            }
            if (isStarred) {
                IconButton(
                    onClick = { onTaskAction(RegistryActionIds.TASK_TOGGLE_STAR) },
                    enabled = canEdit,
                    modifier = Modifier.size(28.dp),
                ) {
                    StarGlyph(filled = true, tint = todayGold, size = 14.dp)
                }
            }
        }
        iconAttributes.forEach { attr ->
            IconButton(
                onClick = {
                    when (attr.id) {
                        RegistryTaskAttributeIds.WHEN -> onPickerStateChange(pickerState.toggle(RegistryTaskAttributeIds.WHEN))
                        RegistryTaskAttributeIds.TAGS -> onPickerStateChange(pickerState.toggle(RegistryTaskAttributeIds.TAGS))
                        RegistryTaskAttributeIds.CHECKLIST -> onRevealBlock(TaskPageBlockKinds.CHECKLIST)
                        RegistryTaskAttributeIds.DISCUSS -> onRevealBlock(TaskPageBlockKinds.CONVERSATION)
                    }
                },
                enabled = canEdit,
                modifier = Modifier.size(30.dp).semantics { contentDescription = attr.label },
            ) {
                InlineAttributeGlyph(attr.id, attr.icon, tint = mutedInk, size = 15.dp)
            }
        }
        Box {
            IconButton(onClick = { moreOpen = true }, enabled = !busy, modifier = Modifier.size(30.dp)) {
                MoreDotsGlyph(tint = mutedInk, size = 15.dp)
            }
            DropdownMenu(expanded = moreOpen, onDismissRequest = { moreOpen = false }) {
                DropdownMenuItem(text = { Text(openLabel) }, onClick = { moreOpen = false; onOpenFullPage() })
                DropdownMenuItem(
                    text = { Text(RegistryCatalog.actionTitle(RegistryActionIds.TASK_TOGGLE_STAR, if (isStarred) "removeTitle" else "addTitle", languageTag).orEmpty()) },
                    onClick = { moreOpen = false; onTaskAction(RegistryActionIds.TASK_TOGGLE_STAR) },
                )
                DropdownMenuItem(
                    text = { Text(RegistryCatalog.actionTitle(RegistryActionIds.TASK_MOVE, languageTag = languageTag).orEmpty()) },
                    onClick = { moreOpen = false; extras.onMoveTask?.invoke() },
                )
                DropdownMenuItem(
                    text = { Text(RegistryCatalog.actionTitle(RegistryActionIds.TASK_DELETE, languageTag = languageTag).orEmpty(), color = MaterialTheme.colorScheme.error) },
                    onClick = { moreOpen = false; onTaskAction(RegistryActionIds.TASK_DELETE) },
                )
            }
        }
    }
}

@Composable
private fun DesktopInlinePickerHost(
    task: TaskRecord,
    isDark: Boolean,
    today: LocalDate,
    now: Instant,
    languageTag: String,
    canEdit: Boolean,
    pickerState: DesktopEmbeddedPickerState,
    extras: DesktopTaskExtras,
    onPickerStateChange: (DesktopEmbeddedPickerState) -> Unit,
    onRequestFixedRepeatReschedule: (LocalDate) -> Unit,
    onEdit: (DesktopTaskEdit, () -> Unit) -> Unit,
) {
    val scheduled = task.fields[Task.SCHEDULED].stringValue()?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() }
    val whenDay = if (task.fields[Task.TODAY].booleanValue() == true) today else scheduled
    val deadline = task.fields[Task.DEADLINE].stringValue()?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() }
    val deadlineOverdue = deadline != null && !deadline.isAfter(today)
    val reminderAt = task.fields[Task.REMINDER_AT].stringValue()
    val reminderMode = task.fields[Task.REMINDER_MODE].stringValue()
    val rule = RecurrenceRules.fromFields(task.fields)
    val paused = task.fields[Task.RECURRENCE_PAUSED].booleanValue() == true
    val canUseFixed = scheduled != null || task.fields[Task.RECURRENCE_ANCHOR_DATE].stringValue() != null
    val todayLabel = remember(languageTag) { RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag).orEmpty() }
    val tomorrowLabel = remember(languageTag) { RegistryCatalog.tomorrowLabel(languageTag) }
    val deadlineShort = deadline?.let { formatShortLocalDay(it, today, todayLabel, tomorrowLabel, languageTag) }
    val dueRed = overdueRed(isDark)

    HorizontalDivider()
    when (pickerState.openId) {
        RegistryTaskAttributeIds.WHEN -> {
            val attrs = remember(languageTag) { RegistryCatalog.taskAttributes(languageTag) }
            val foldedRows = buildList {
                add(
                    FoldedBoardRow(
                        id = RegistryTaskAttributeIds.DEADLINE,
                        label = attrs.firstOrNull { it.id == RegistryTaskAttributeIds.DEADLINE }?.label.orEmpty(),
                        value = deadlineShort,
                        valueColor = if (deadlineOverdue) dueRed else null,
                        icon = { tint -> DeadlineFlagGlyph(tint = tint, size = 14.dp) },
                        onActivate = { onPickerStateChange(pickerState.open(RegistryTaskAttributeIds.DEADLINE)) },
                    ),
                )
                if (extras.onSetReminder != null) {
                    add(
                        FoldedBoardRow(
                            id = RegistryTaskAttributeIds.REMINDER,
                            label = attrs.firstOrNull { it.id == RegistryTaskAttributeIds.REMINDER }?.label.orEmpty(),
                            value = DesktopReminderTime.format(
                                reminderAt = reminderAt,
                                reminderMode = reminderMode,
                                snoozedUntil = task.fields[Task.REMINDER_SNOOZED_UNTIL].stringValue(),
                                today = today,
                                languageTag = languageTag,
                            ),
                            valueColor = null,
                            icon = { tint -> BellSmallGlyph(tint = tint, size = 14.dp) },
                            onActivate = { onPickerStateChange(pickerState.open(RegistryTaskAttributeIds.REMINDER)) },
                        ),
                    )
                }
            }
            DesktopEmbeddedWhenPicker(
                initialDay = whenDay,
                today = today,
                languageTag = languageTag,
                enabled = canEdit,
                startTime = task.fields[Task.START_TIME].stringValue(),
                durationMinutes = task.fields[Task.DURATION_MINUTES].longValue()?.toInt(),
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
                    { nextStart, nextDur -> setSlot(nextStart, nextDur, nextStart?.let { ZoneId.systemDefault().id }) }
                },
                onRepeat = { onPickerStateChange(pickerState.open(RegistryTaskAttributeIds.REPEAT)) },
                folded = foldedRows,
            )
        }
        RegistryTaskAttributeIds.DEADLINE -> DesktopEmbeddedDeadlinePicker(
            initialDay = deadline,
            today = today,
            languageTag = languageTag,
            enabled = canEdit,
            onSelectDay = { day -> onEdit(DesktopTaskEdit.Deadline(day)) { onPickerStateChange(pickerState.close()) } },
            onClearDay = { onEdit(DesktopTaskEdit.Deadline(null)) { onPickerStateChange(pickerState.close()) } },
        )
        RegistryTaskAttributeIds.REMINDER -> DesktopEmbeddedReminderPicker(
            initialReminderAt = reminderAt,
            initialReminderMode = reminderMode,
            now = now,
            languageTag = languageTag,
            enabled = canEdit,
            onSave = { nextAt, nextMode ->
                extras.onSetReminder?.invoke(nextAt, nextMode)
                onPickerStateChange(pickerState.close())
            },
        )
        RegistryTaskAttributeIds.REPEAT -> DesktopEmbeddedRepeatPicker(
            original = rule,
            originallyPaused = paused,
            canUseFixed = canUseFixed,
            languageTag = languageTag,
            enabled = canEdit,
            onSave = { edit -> onEdit(edit) { onPickerStateChange(pickerState.close()) } },
        )
        RegistryTaskAttributeIds.TAGS -> DesktopEmbeddedTagsPicker(
            availableTags = extras.availableTags,
            selectedTagIds = DesktopTags.selectedTagIds(task),
            languageTag = languageTag,
            enabled = canEdit,
            onToggleTag = extras.onToggleTag,
            onCreateAndAssignTag = extras.onCreateAndAssignTag,
        )
    }
}
