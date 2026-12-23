package app.septena.desktop

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import app.septena.ui.ChevronDownGlyph
import app.septena.core.stringValue
import app.septena.core.generated.RegistryEntityFields.Task
import app.septena.core.TaskPageBlockKinds
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.septena.core.generated.RegistryActionIds
import app.septena.ui.CheckmarkGlyph
import app.septena.ui.ChevronLeftGlyph
import app.septena.ui.DoGlyph
import app.septena.ui.NotesStepFocus
import app.septena.ui.DoStopGlyph
import app.septena.ui.TaskListItem
import kotlinx.coroutines.delay
import java.time.Instant

// The Do screen (docs/DO_SPEC.md §4, issue #604): one task now, the list away. It follows the web
// screen (`web/src/components/DoScreen.tsx`). Every word comes from the registry (`surfaces.json`
// `doing`, `actions.json` `do.*`). The Do rules stay in the core.

/**
 * The full-window layer that holds the Do screen and the After Done panel. Esc is Show List: it
 * leaves the screen and keeps the Do.
 */
@Composable
private fun DoLayer(onShowList: () -> Unit, onToggleDetails: (() -> Unit)? = null, content: @Composable () -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    Surface(
        color = MaterialTheme.colorScheme.background,
        modifier = Modifier
            .fillMaxSize()
            .onPreviewKeyEvent { event ->
                when {
                    event.type != KeyEventType.KeyDown -> false
                    event.key == Key.Escape -> {
                        onShowList()
                        true
                    }
                    // do.toggleDetails (registry/actions.json): Ctrl+Alt+J opens and closes Details.
                    onToggleDetails != null && event.key == Key.J && event.isCtrlPressed && event.isAltPressed &&
                        !event.isShiftPressed && !event.isMetaPressed -> {
                        onToggleDetails()
                        true
                    }
                    else -> false
                }
            }
            .focusRequester(focus)
            .focusable(),
    ) {
        BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
            val minHeight = maxHeight
            Column(
                verticalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .heightIn(min = minHeight)
                    .widthIn(max = 576.dp)
                    .fillMaxWidth()
                    .padding(horizontal = 24.dp, vertical = 24.dp),
            ) {
                content()
            }
        }
    }
}

@Composable
private fun ShowListButton(languageTag: String, onShowList: () -> Unit) {
    TextButton(onClick = onShowList) {
        ChevronLeftGlyph(tint = MaterialTheme.colorScheme.onSurfaceVariant, size = 14.dp)
        Spacer(Modifier.width(4.dp))
        Text(
            text = doActionLabel(RegistryActionIds.DO_SHOW_LIST, languageTag),
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** The thin ring around the time. It empties over a planned length, or fills once an hour. Never red. */
@Composable
private fun TimeRing(fill: Float, label: String, onClick: () -> Unit, content: @Composable () -> Unit) {
    val shown by animateFloatAsState(fill, animationSpec = tween(900, easing = LinearEasing))
    val track = MaterialTheme.colorScheme.outlineVariant
    val accent = MaterialTheme.colorScheme.primary
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(192.dp)
            .clip(CircleShape)
            .clickable(onClickLabel = label, onClick = onClick)
            .semantics { contentDescription = label },
    ) {
        Canvas(Modifier.fillMaxSize().padding(4.dp)) {
            val stroke = 1.5.dp.toPx()
            val inset = stroke / 2
            val arcSize = Size(size.width - stroke, size.height - stroke)
            drawArc(track, 0f, 360f, false, Offset(inset, inset), arcSize, style = Stroke(stroke))
            drawArc(accent, -90f, 360f * shown, false, Offset(inset, inset), arcSize, style = Stroke(stroke))
        }
        content()
    }
}

/** A one-line field that hands its text over on Enter and clears. */
private fun Modifier.submitOnEnter(text: () -> String, onSubmit: (String) -> Unit): Modifier =
    onPreviewKeyEvent { event ->
        if (event.type != KeyEventType.KeyDown || (event.key != Key.Enter && event.key != Key.NumPadEnter)) {
            return@onPreviewKeyEvent false
        }
        val value = text().trim()
        if (value.isNotEmpty()) onSubmit(value)
        true
    }

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun DesktopDoScreen(
    doing: DesktopDoState,
    data: DesktopDoScreenData?,
    languageTag: String,
    isDark: Boolean,
    busy: Boolean,
    nowProvider: () -> Instant,
    onShowList: () -> Unit,
    onDone: () -> Unit,
    onStop: () -> Unit,
    onLater: () -> Unit,
    onSetLength: (Int?) -> Unit,
    onAddStep: (String) -> Unit,
    onCapture: (String) -> Unit,
    details: OpenTaskEditorState?,
    detailsExtras: (OpenTaskEditorState) -> DesktopTaskExtras,
    onSaveNotes: (OpenTaskEditorState, String) -> Unit,
) {
    val copy = remember(languageTag) { DesktopDoCopy(languageTag) }
    var now by remember(doing.sessionId) { mutableStateOf(nowProvider()) }
    var lengthsOpen by remember(doing.sessionId) { mutableStateOf(doing.plannedMinutes == null) }
    var stepDraft by remember(doing.sessionId) { mutableStateOf("") }
    var capture by remember(doing.sessionId) { mutableStateOf("") }
    // Details start closed each time a Do starts; the open state is not kept (#1509).
    var detailsOpen by remember(doing.sessionId) { mutableStateOf(false) }
    val chevronTurn by animateFloatAsState(if (detailsOpen) 180f else 0f)

    // Whole minutes are shown; the ring moves each second.
    LaunchedEffect(doing.sessionId) {
        while (true) {
            now = nowProvider()
            delay(1_000L)
        }
    }
    // A length picked on another device closes the chips here too.
    LaunchedEffect(doing.plannedMinutes) {
        if (doing.plannedMinutes != null) lengthsOpen = false
    }

    val screen = data?.takeIf { it.taskId == doing.taskId }
    val history = screen?.history.orEmpty()
    val note = DesktopDoScreenRules.lastNote(history)
    // With no checklist, Details shows the one line that adds a first step in its place.
    val noChecklist = details?.checklistItems?.isEmpty() == true
    val pageBlocks = remember(languageTag) { desktopTaskPageBlocks(languageTag) }
    val detailBlocks = remember(languageTag) {
        copy.detailsBlocks.mapNotNull { kind -> pageBlocks.firstOrNull { it.kind == kind } }
    }
    val extras = details?.let(detailsExtras)
    val savedNotes = details?.task?.fields?.get(Task.NOTES).stringValue().orEmpty()
    var notesDraft by remember(details?.task?.id, savedNotes) { mutableStateOf(savedNotes) }
    val stepFocus = remember(details?.task?.id) { NotesStepFocus() }
    val lengths = DesktopDoScreenRules.lengthChoices(copy.lengths, screen?.durationMinutes)

    fun pickLength(value: Int?) {
        onSetLength(value)
        lengthsOpen = false
    }

    DoLayer(onShowList, onToggleDetails = { detailsOpen = !detailsOpen }) {
        Column(verticalArrangement = Arrangement.spacedBy(24.dp)) {
            // surface-part: doing.showList (Escape is DoLayer)
            ShowListButton(languageTag, onShowList)

            // surface-part: doing.title
            Text(
                text = doing.title,
                style = MaterialTheme.typography.headlineMedium,
                fontWeight = FontWeight.SemiBold,
            )

            // surface-part: doing.details (the control; Ctrl+Alt+J is DoLayer)
            TextButton(
                onClick = { detailsOpen = !detailsOpen },
                modifier = Modifier.semantics {
                    contentDescription = doActionLabel(RegistryActionIds.DO_TOGGLE_DETAILS, languageTag)
                },
            ) {
                Text(
                    text = copy.detailsTitle,
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.width(4.dp))
                ChevronDownGlyph(
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    size = 14.dp,
                    modifier = Modifier.rotate(chevronTurn),
                )
            }

            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp),
                modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
            ) {
                // surface-part: doing.time
                TimeRing(
                    fill = doing.ringFill(now),
                    label = copy.lengthTitle,
                    onClick = { lengthsOpen = !lengthsOpen },
                ) {
                    Text(
                        text = copy.lengthOption(doing.minutes(now).toInt()),
                        style = MaterialTheme.typography.headlineLarge,
                        fontWeight = FontWeight.Light,
                    )
                }
                // surface-part: doing.lengths
                AnimatedVisibility(
                    visible = lengthsOpen,
                    enter = expandVertically() + fadeIn(),
                    exit = shrinkVertically() + fadeOut(),
                ) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        lengths.forEach { value ->
                            FilterChip(
                                selected = doing.plannedMinutes == value,
                                enabled = !busy,
                                onClick = { pickLength(value) },
                                label = { Text(copy.lengthOption(value)) },
                            )
                        }
                        if (doing.plannedMinutes != null) {
                            FilterChip(
                                selected = false,
                                enabled = !busy,
                                onClick = { pickLength(null) },
                                label = { Text(copy.noLengthTitle) },
                            )
                        }
                    }
                }
            }

            // The details open in place below the time, so the time stays in view (#1509).
            AnimatedVisibility(
                visible = detailsOpen,
                enter = expandVertically() + fadeIn(),
                exit = shrinkVertically() + fadeOut(),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.fillMaxWidth()) {
                    // surface-part: doing.lastTime
                    if (note != null) {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(
                                text = copy.lastTimeTitle,
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Text(text = note, style = MaterialTheme.typography.bodyMedium)
                        }
                    } else if (DesktopDoScreenRules.showsCount(history)) {
                        Text(
                            text = copy.countLine(history.size),
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    // surface-part: doing.detailsBlocks (the task page's own blocks, DesktopTaskPageBlockView)
                    if (details != null && extras != null) {
                        for (block in detailBlocks) {
                            if (block.kind == TaskPageBlockKinds.CHECKLIST && noChecklist) {
                                // surface-part: doing.firstStep
                                BasicTextField(
                                    value = stepDraft,
                                    onValueChange = { stepDraft = it.take(DesktopChecklists.titleMaxLength) },
                                    enabled = !busy,
                                    singleLine = true,
                                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                                    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .semantics { contentDescription = copy.firstStepPrompt }
                                        .submitOnEnter({ stepDraft }) { title ->
                                            onAddStep(title)
                                            stepDraft = ""
                                        },
                                    decorationBox = { field ->
                                        Box {
                                            if (stepDraft.isEmpty()) {
                                                Text(
                                                    text = copy.firstStepPrompt,
                                                    style = MaterialTheme.typography.bodyLarge,
                                                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f),
                                                )
                                            }
                                            field()
                                        }
                                    },
                                )
                            } else {
                                DesktopTaskPageBlockView(
                                    block = block,
                                    task = details.task,
                                    title = details.task.title,
                                    notes = notesDraft,
                                    stepFocus = stepFocus,
                                    onNotesChange = { notesDraft = it },
                                    languageTag = languageTag,
                                    enabled = !busy && details.task.deletedAt == null,
                                    notesEnabled = !busy,
                                    extras = extras,
                                    // Notes save when the field loses focus, as the task page's fields do.
                                    notesModifier = Modifier.onFocusChanged { focus ->
                                        if (!focus.isFocused && notesDraft != savedNotes) onSaveNotes(details, notesDraft)
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }

        Column(
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.padding(top = 24.dp),
        ) {
            // surface-part: doing.capture
            OutlinedTextField(
                value = capture,
                onValueChange = { capture = it },
                enabled = !busy,
                singleLine = true,
                placeholder = { Text(copy.capturePlaceholder) },
                modifier = Modifier
                    .fillMaxWidth()
                    .semantics { contentDescription = copy.capturePlaceholder }
                    .submitOnEnter({ capture }) { text ->
                        onCapture(text)
                        capture = ""
                    },
            )
            // surface-part: doing.done
            Button(enabled = !busy, onClick = onDone, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                CheckmarkGlyph(tint = MaterialTheme.colorScheme.onPrimary, size = 16.dp)
                Spacer(Modifier.width(6.dp))
                Text(doActionLabel(RegistryActionIds.DO_DONE, languageTag), fontWeight = FontWeight.SemiBold)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                // surface-part: doing.stop
                FilledTonalButton(enabled = !busy, onClick = onStop, modifier = Modifier.weight(1f)) {
                    DoStopGlyph(tint = MaterialTheme.colorScheme.onSecondaryContainer, size = 14.dp)
                    Spacer(Modifier.width(4.dp))
                    Text(doActionLabel(RegistryActionIds.DO_STOP, languageTag))
                }
                // surface-part: doing.later
                FilledTonalButton(enabled = !busy, onClick = onLater, modifier = Modifier.weight(1f)) {
                    Text(doActionLabel(RegistryActionIds.DO_LATER, languageTag))
                }
            }
        }
    }
}

/** The After Done panel: the next open task on Today picked at Done, or null for the empty line. */
internal data class DesktopDoAfterDonePanel(val nextTaskId: String?)

// surface-part: doing.afterDone
/** After Done: one line, then one next task from Today, not started (issue #604 item 7). */
@Composable
internal fun DesktopDoAfterDone(
    next: TaskListItem?,
    languageTag: String,
    busy: Boolean,
    onDoNext: (String) -> Unit,
    onShowList: () -> Unit,
) {
    val copy = remember(languageTag) { DesktopDoCopy(languageTag) }
    DoLayer(onShowList) {
        Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
            ShowListButton(languageTag, onShowList)
            Spacer(Modifier.heightIn(min = 40.dp))
            Text(
                text = if (next != null) copy.afterDoneTitle else copy.afterDoneEmptyTitle,
                style = MaterialTheme.typography.titleLarge,
            )
            if (next != null) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    tonalElevation = 2.dp,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                    ) {
                        Text(
                            text = next.title,
                            style = MaterialTheme.typography.bodyLarge,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        FilledTonalButton(enabled = !busy, onClick = { onDoNext(next.id) }) {
                            DoGlyph(tint = MaterialTheme.colorScheme.onSecondaryContainer, size = 16.dp)
                            Spacer(Modifier.width(6.dp))
                            Text(doActionLabel(RegistryActionIds.TASK_DO, languageTag))
                        }
                    }
                }
            }
        }
    }
}
