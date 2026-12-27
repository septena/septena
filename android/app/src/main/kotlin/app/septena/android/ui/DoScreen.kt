package app.septena.android.ui

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import app.septena.ui.ChevronDownGlyph
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.android.doing.DoAfterDone
import app.septena.android.doing.DoController
import app.septena.android.doing.DoCopy
import app.septena.android.doing.DoState
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryEntityLimits
import app.septena.ui.CalendarSmallGlyph
import app.septena.ui.CheckmarkGlyph
import app.septena.ui.DoGlyph
import app.septena.ui.DoHereGlyph
import app.septena.ui.DoShowListGlyph
import app.septena.ui.DoStopGlyph
import app.septena.ui.PlusSmallGlyph
import app.septena.ui.TaskCardMetrics
import app.septena.ui.TaskCardPosition
import app.septena.ui.TaskCardSlice
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant

/**
 * One task, full over the app, on the device where the user started it
 * (docs/DO_SPEC.md §4, the design of #604, web first). Back and Show List
 * leave the screen, not the Do.
 */
@Composable
internal fun DoScreen(
    graph: AndroidAppGraph,
    doing: DoState,
    quickAddTitle: String,
    onQuickAdd: () -> Unit,
    onOpenTask: (String) -> Unit,
) {
    val languageTag = LocalConfiguration.current.locales[0].toLanguageTag()
    val copy = remember(languageTag) { DoCopy(languageTag) }
    val dataVersion by graph.sync.dataVersion.collectAsStateWithLifecycle()
    val haptics = rememberSeptenaHaptics()
    var lastNote by remember(doing.sessionId) { mutableStateOf<String?>(null) }
    var doCount by remember(doing.sessionId) { mutableIntStateOf(0) }
    var pickingLater by rememberSaveable(doing.sessionId) { mutableStateOf(false) }
    // Details (#1509): closed each time a Do starts; the open state is not kept.
    var detailsOpen by rememberSaveable(doing.sessionId) { mutableStateOf(false) }

    LaunchedEffect(graph, doing.sessionId, dataVersion) {
        val history = withContext(Dispatchers.IO) { graph.doSessions.history(doing.taskId) }
        lastNote = history.firstNotNullOfOrNull { it.note?.trim()?.takeIf(String::isNotEmpty) }
        // The core has no count: the task's rows, the open one included (#604 item 6).
        doCount = history.size
    }
    LaunchedEffect(graph) {
        // The planned length of a Do ran out: success (docs/HAPTICS_SPEC.md §2).
        graph.doing.plannedEndReached.collect { haptics.success() }
    }

    TaskDetailScreen(
        graph = graph,
        taskId = doing.taskId,
        onBack = graph.doing::showList,
        onOpenTask = onOpenTask,
        // do.toggleDetails (Ctrl+Alt+J on a hardware keyboard) opens and closes the details.
        modifier = Modifier.onPreviewKeyEvent { event ->
            if (event.type == KeyEventType.KeyDown && (event.isCtrlPressed || event.isMetaPressed) &&
                event.isAltPressed && !event.isShiftPressed && event.key == Key.J
            ) {
                detailsOpen = !detailsOpen
                true
            } else {
                false
            }
        },
        doPage = DoPage(
            showListTitle = doActionTitle(RegistryActionIds.DO_SHOW_LIST, languageTag),
            actions = {
                IconButton(
                    onClick = onQuickAdd,
                    modifier = Modifier.semantics { contentDescription = quickAddTitle },
                ) {
                    PlusSmallGlyph(tint = MaterialTheme.colorScheme.onSurface, size = 20.dp)
                }
            },
            belowTitle = { task ->
                // surface-part: doing.details
                DoDetailsToggle(
                    title = copy.detailsTitle,
                    open = detailsOpen,
                    actionTitle = doActionTitle(
                        RegistryActionIds.DO_TOGGLE_DETAILS,
                        languageTag,
                        field = if (detailsOpen) "activeTitle" else "title",
                    ),
                    onToggle = { detailsOpen = !detailsOpen },
                )
                DoTime(graph, doing, copy, ownDuration = task.durationMinutes)
            },
            detailsOpen = detailsOpen,
            detailsBlocks = copy.detailsBlocks,
            // surface-part: doing.lastTime
            detailsLead = {
                val note = lastNote
                if (note != null) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = TaskCardMetrics.HeaderLeading, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        Text(
                            text = copy.lastTimeTitle,
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Text(text = note, style = MaterialTheme.typography.bodyLarge)
                    }
                } else if (doCount >= 2) {
                    Text(
                        text = copy.count(doCount),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = TaskCardMetrics.HeaderLeading, vertical = 8.dp),
                    )
                }
            },
            firstStep = { task -> DoFirstStep(task, copy) },
            exits = { save ->
                DoExits(
                    languageTag = languageTag,
                    capturePlaceholder = copy.capturePlaceholder,
                    onCapture = graph.doing::capture,
                    onDone = { save { graph.doing.done(doing, fromScreen = true) } },
                    onStop = { save { graph.doing.stop(doing) } },
                    onLater = { save { pickingLater = true } },
                )
            },
        ),
    )

    if (pickingLater) {
        DoLaterSheet(graph, doing, languageTag, onDismiss = { pickingLater = false })
    }
}

/** The floating Do (docs/DO_SPEC.md §4.2): the title and the time, in picture-in-picture. */
@Composable
internal fun DoFloat(graph: AndroidAppGraph) {
    val ui by graph.doing.ui.collectAsStateWithLifecycle()
    val doing = ui.current?.takeIf { ui.isFullHere }
    val languageTag = LocalConfiguration.current.locales[0].toLanguageTag()
    val copy = remember(languageTag) { DoCopy(languageTag) }
    Surface(modifier = Modifier.fillMaxSize()) {
        if (doing != null) {
            Column(
                modifier = Modifier.padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
            ) {
                Text(
                    text = doing.title,
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = copy.length(doing.minutes(doNow(graph, doing))),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/**
 * In the details of a task with no checklist: one line to type a first step,
 * which adds a checklist step (#604 item 1, #1509). A task with a checklist
 * shows the task page's own checklist there instead.
 */
// surface-part: doing.firstStep
@Composable
private fun DoFirstStep(task: DoPageTask, copy: DoCopy) {
    if (task.hasChecklist || !task.isOpen) return
    val stepStyle = MaterialTheme.typography.titleMedium.copy(color = MaterialTheme.colorScheme.onSurface)
    var draft by rememberSaveable { mutableStateOf("") }
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = TaskCardMetrics.HeaderLeading, vertical = 8.dp),
    ) {
        if (draft.isEmpty()) {
            Text(
                text = copy.firstStepTitle,
                style = stepStyle.copy(color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f)),
            )
        }
        BasicTextField(
            value = draft,
            onValueChange = { draft = it },
            enabled = task.canWrite,
            singleLine = true,
            textStyle = stepStyle,
            cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = {
                if (draft.isNotBlank()) {
                    task.addStep(draft)
                    draft = ""
                }
            }),
            modifier = Modifier
                .fillMaxWidth()
                .semantics { contentDescription = copy.firstStepTitle },
        )
    }
}

/**
 * Details, under the title (#1509): a chevron that turns as the details open
 * and close in place. The time stays in view above them.
 */
@Composable
private fun DoDetailsToggle(title: String, open: Boolean, actionTitle: String, onToggle: () -> Unit) {
    val turn by animateFloatAsState(targetValue = if (open) 180f else 0f, label = "doDetails")
    val ink = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier
            .padding(horizontal = TaskCardMetrics.HeaderLeading - 4.dp)
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClickLabel = actionTitle, onClick = onToggle)
            .padding(horizontal = 4.dp, vertical = 6.dp),
    ) {
        Text(text = title, style = MaterialTheme.typography.labelLarge, color = ink)
        ChevronDownGlyph(tint = ink, size = 14.dp, modifier = Modifier.rotate(turn))
    }
}

/**
 * The time in the center, in a thin ring in the accent color: it empties over
 * a planned length, or fills once an hour. Never red. The length chips show
 * until one is picked; a tap on the time shows them again (#604 items 2, 3).
 */
@Composable
@OptIn(ExperimentalLayoutApi::class)
private fun DoTime(graph: AndroidAppGraph, doing: DoState, copy: DoCopy, ownDuration: Int?) {
    val context = LocalContext.current
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    val now = doNow(graph, doing)
    var lengthsOpen by rememberSaveable(doing.sessionId) { mutableStateOf(doing.plannedMinutes == null) }
    // A length picked on another device closes the chips here too.
    LaunchedEffect(doing.plannedMinutes) { if (doing.plannedMinutes != null) lengthsOpen = false }
    val options = remember(copy, ownDuration) {
        val own = ownDuration?.takeIf { it in 1..RegistryEntityLimits.DO_PLANNED_MINUTES_MAX.toInt() }
        (copy.lengths + listOfNotNull(own)).distinct().sorted()
    }
    val fill by animateFloatAsState(
        targetValue = doing.ringFill(now),
        animationSpec = tween(durationMillis = 900),
        label = "doRing",
    )

    fun pick(minutes: Int?) {
        lengthsOpen = false
        graph.doing.setLength(doing, minutes)
        // Only a length has an end to signal, so only a length asks for alerts.
        if (minutes != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            permission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    val accent = MaterialTheme.colorScheme.primary
    val track = MaterialTheme.colorScheme.outlineVariant
    Column(
        modifier = Modifier.fillMaxWidth().padding(vertical = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // surface-part: doing.time
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .size(192.dp)
                .clip(CircleShape)
                .clickable(onClickLabel = copy.lengthTitle) { lengthsOpen = !lengthsOpen },
        ) {
            Canvas(modifier = Modifier.fillMaxSize().padding(4.dp)) {
                val width = 1.5.dp.toPx()
                drawCircle(color = track, style = Stroke(width = width))
                drawArc(
                    color = accent,
                    startAngle = -90f,
                    sweepAngle = 360f * fill,
                    useCenter = false,
                    style = Stroke(width = width, cap = StrokeCap.Round),
                )
            }
            Text(
                text = copy.length(doing.minutes(now)),
                style = MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.Light),
                color = MaterialTheme.colorScheme.onSurface,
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
                modifier = Modifier.fillMaxWidth().padding(horizontal = TaskCardMetrics.HeaderLeading),
            ) {
                options.forEach { minutes ->
                    FilterChip(
                        selected = doing.plannedMinutes == minutes,
                        onClick = { pick(minutes) },
                        label = { Text(copy.lengthOption(minutes)) },
                    )
                }
                if (doing.plannedMinutes != null) {
                    FilterChip(
                        selected = false,
                        onClick = { pick(null) },
                        label = { Text(copy.noLengthTitle) },
                    )
                }
            }
        }
    }
}

/**
 * The capture field, then Done full width, then Stop for Now and Later smaller
 * below (#604 items 4, 5). What the field takes is a new task in the Inbox.
 */
@Composable
private fun DoExits(
    languageTag: String,
    capturePlaceholder: String,
    onCapture: (String) -> Unit,
    onDone: () -> Unit,
    onStop: () -> Unit,
    onLater: () -> Unit,
) {
    var capture by rememberSaveable { mutableStateOf("") }
    Box(modifier = Modifier.fillMaxWidth().navigationBarsPadding().imePadding(), contentAlignment = Alignment.Center) {
        Column(
            modifier = Modifier
                .widthIn(max = 720.dp)
                .fillMaxWidth()
                .padding(horizontal = TaskCardMetrics.Margin, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            // surface-part: doing.capture
            OutlinedTextField(
                value = capture,
                onValueChange = { capture = it.take(RegistryEntityLimits.TITLE_MAX.toInt()) },
                placeholder = { Text(capturePlaceholder) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = {
                    if (capture.isNotBlank()) {
                        onCapture(capture)
                        capture = ""
                    }
                }),
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = capturePlaceholder },
            )
            // surface-part: doing.done
            Button(onClick = onDone, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) {
                Text(doActionTitle(RegistryActionIds.DO_DONE, languageTag), style = MaterialTheme.typography.titleMedium)
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                // surface-part: doing.stop
                OutlinedButton(onClick = onStop, modifier = Modifier.weight(1f)) {
                    DoStopGlyph(tint = LocalContentColor.current, size = 14.dp)
                    Spacer(modifier = Modifier.padding(start = 6.dp))
                    Text(
                        doActionTitle(RegistryActionIds.DO_STOP, languageTag),
                        style = MaterialTheme.typography.labelMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                // surface-part: doing.later
                OutlinedButton(onClick = onLater, modifier = Modifier.weight(1f)) {
                    CalendarSmallGlyph(tint = LocalContentColor.current, size = 14.dp)
                    Spacer(modifier = Modifier.padding(start = 6.dp))
                    Text(
                        doActionTitle(RegistryActionIds.DO_LATER, languageTag),
                        style = MaterialTheme.typography.labelMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

/**
 * After Done on the Do screen: one line, then one next open task from Today
 * with a Do button. Nothing starts by itself (#604 item 7). Back and Show List
 * go to the list.
 */
// surface-part: doing.afterDone
@Composable
internal fun DoAfterDoneScreen(graph: AndroidAppGraph, afterDone: DoAfterDone) {
    val languageTag = LocalConfiguration.current.locales[0].toLanguageTag()
    val copy = remember(languageTag) { DoCopy(languageTag) }
    val showList = doActionTitle(RegistryActionIds.DO_SHOW_LIST, languageTag)
    BackHandler(onBack = graph.doing::dismissAfterDone)
    // The task page's canvas, so the screen after Done reads as the Do screen it replaces.
    val canvas = if (LocalSeptenaDarkTheme.current) {
        MaterialTheme.colorScheme.background
    } else {
        MaterialTheme.colorScheme.surfaceContainerLow
    }
    Surface(modifier = Modifier.fillMaxSize(), color = canvas) {
        Box(
            modifier = Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding(),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 720.dp)
                    .fillMaxWidth()
                    .padding(horizontal = TaskCardMetrics.Margin, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                IconButton(
                    onClick = graph.doing::dismissAfterDone,
                    modifier = Modifier.semantics { contentDescription = showList },
                ) {
                    DoShowListGlyph(tint = MaterialTheme.colorScheme.onSurface)
                }
                val nextId = afterDone.nextTaskId
                Text(
                    text = if (nextId != null) copy.afterDoneTitle else copy.afterDoneEmpty,
                    style = MaterialTheme.typography.titleLarge,
                    modifier = Modifier.padding(horizontal = TaskCardMetrics.HeaderLeading, vertical = 24.dp),
                )
                if (nextId != null) {
                    TaskCardSlice(
                        position = TaskCardPosition.Solo,
                        isSelected = false,
                        isDark = LocalSeptenaDarkTheme.current,
                        hasActiveTexture = LocalAppearance.current.hasActiveTexture,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(TaskCardMetrics.IconTextGap),
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(start = TaskCardMetrics.ContentInset, end = 6.dp, top = 6.dp, bottom = 6.dp),
                        ) {
                            Text(
                                text = afterDone.nextTitle.orEmpty(),
                                style = MaterialTheme.typography.bodyLarge,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            TextButton(onClick = { graph.doing.begin(nextId) }) {
                                DoGlyph(tint = LocalContentColor.current, size = 16.dp)
                                Spacer(modifier = Modifier.padding(start = 6.dp))
                                Text(doActionTitle(RegistryActionIds.TASK_DO, languageTag))
                            }
                        }
                    }
                }
            }
        }
    }
}

/** Later is the one When picker. Only a saved date ends the Do. */
@Composable
private fun DoLaterSheet(graph: AndroidAppGraph, doing: DoState, languageTag: String, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var pendingDay by remember { mutableStateOf<String?>(null) }

    pendingDay?.let { day ->
        RescheduleFixedRepeatDialog(
            languageTag = languageTag,
            onPickMode = { mode ->
                pendingDay = null
                onDismiss()
                graph.doing.later(doing, day, mode)
            },
            onDismiss = { pendingDay = null },
        )
    }

    // A task already in Today: Today is no move, so the strip starts at
    // tomorrow (docs/TASK_ROW_MENU_SPEC.md).
    val startsTomorrow by produceState(false, doing.taskId) {
        value = withContext(Dispatchers.IO) {
            val now = graph.clock.now()
            val record = graph.taskStore.record(app.septena.core.generated.RegistryEntityNames.TASK, doing.taskId)
                ?: return@withContext false
            val snapshot = runCatching {
                app.septena.core.TaskSnapshot.from(record, app.septena.core.ProjectShare.byProject(graph.taskStore))
            }.getOrNull() ?: return@withContext false
            app.septena.core.TaskViewRules.membership(snapshot, graph.clock.today(now), now).isOnToday
        }
    }

    // The deadline that alone puts the task in Today is named in the picker.
    val deadlineReasonDay by produceState<String?>(null, doing.taskId) {
        value = withContext(Dispatchers.IO) {
            val now = graph.clock.now()
            val record = graph.taskStore.record(app.septena.core.generated.RegistryEntityNames.TASK, doing.taskId)
                ?: return@withContext null
            val snapshot = runCatching {
                app.septena.core.TaskSnapshot.from(record, app.septena.core.ProjectShare.byProject(graph.taskStore))
            }.getOrNull() ?: return@withContext null
            app.septena.core.TaskViewRules.deadlineReasonDay(snapshot, graph.clock.today(now), now)
        }
    }

    TaskWhenSheet(
        today = graph.clock.today(graph.clock.now()),
        languageTag = languageTag,
        startsTomorrow = startsTomorrow,
        deadlineReasonDay = deadlineReasonDay,
        onDismiss = onDismiss,
        onPick = { day ->
            if (day == null) {
                onDismiss()
                graph.doing.later(doing, null)
            } else {
                scope.launch {
                    val needsPrompt = withContext(Dispatchers.IO) {
                        val record = graph.taskStore.record(app.septena.core.generated.RegistryEntityNames.TASK, doing.taskId)
                        record != null && app.septena.core.TaskMutator.needsFixedRepeatReschedulePrompt(record.fields, day)
                    }
                    if (needsPrompt) {
                        pendingDay = day
                    } else {
                        onDismiss()
                        graph.doing.later(doing, day)
                    }
                }
            }
        },
    )
}

/**
 * The notice of a Do that this device does not show in full (§5): one quiet
 * line. A tap offers the exits and Do Here. A stale Do asks once (§2.2).
 */
@Composable
internal fun DoNoticeCard(
    graph: AndroidAppGraph,
    doing: DoState,
    languageTag: String,
    isDark: Boolean,
    hasActiveTexture: Boolean,
    modifier: Modifier = Modifier,
) {
    val copy = remember(languageTag) { DoCopy(languageTag) }
    var menuOpen by remember(doing.sessionId) { mutableStateOf(false) }
    var pickingLater by rememberSaveable(doing.sessionId) { mutableStateOf(false) }
    TaskCardSlice(
        position = TaskCardPosition.Solo,
        isSelected = false,
        isDark = isDark,
        hasActiveTexture = hasActiveTexture,
        modifier = modifier,
    ) {
        if (doing.isStale) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = TaskCardMetrics.ContentInset, vertical = 10.dp),
            ) {
                // surface-part: doing.noticeStale
                Text(text = copy.stale(doing.title), style = MaterialTheme.typography.bodyLarge)
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    DoTextButton(RegistryActionIds.DO_DONE, languageTag) { graph.doing.done(doing) }
                    DoTextButton(RegistryActionIds.DO_STOP, languageTag) { graph.doing.stop(doing) }
                    DoTextButton(RegistryActionIds.DO_CONFIRM, languageTag) { graph.doing.confirm(doing) }
                }
            }
        } else {
            Box {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(TaskCardMetrics.IconTextGap),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { menuOpen = true }
                        .padding(horizontal = TaskCardMetrics.ContentInset, vertical = 12.dp),
                ) {
                    DoGlyph(tint = MaterialTheme.colorScheme.onSurfaceVariant, size = 18.dp)
                    // surface-part: doing.notice
                    Text(
                        text = copy.notice(doing.title),
                        style = MaterialTheme.typography.bodyLarge,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        text = copy.length(doing.minutes(doNow(graph, doing))),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                    val tint = MaterialTheme.colorScheme.onSurfaceVariant
                    // surface-part: doing.noticeDone
                    DoMenuItem(RegistryActionIds.DO_DONE, languageTag, { CheckmarkGlyph(tint = tint) }) {
                        menuOpen = false
                        graph.doing.done(doing)
                    }
                    // surface-part: doing.noticeStop
                    DoMenuItem(RegistryActionIds.DO_STOP, languageTag, { DoStopGlyph(tint = tint) }) {
                        menuOpen = false
                        graph.doing.stop(doing)
                    }
                    // surface-part: doing.noticeLater
                    DoMenuItem(RegistryActionIds.DO_LATER, languageTag, { CalendarSmallGlyph(tint = tint, size = 16.dp) }) {
                        menuOpen = false
                        pickingLater = true
                    }
                    // surface-part: doing.noticeDoHere
                    DoMenuItem(RegistryActionIds.DO_HERE, languageTag, { DoHereGlyph(tint = tint) }) {
                        menuOpen = false
                        graph.doing.showHere()
                    }
                }
            }
        }
    }
    if (pickingLater) {
        DoLaterSheet(graph, doing, languageTag, onDismiss = { pickingLater = false })
    }
}

/** After Stop for Now: one optional line. Closing it is fine. */
// surface-part: doing.stopNote
@Composable
internal fun DoStopNoteDialog(controller: DoController, sessionId: String, languageTag: String) {
    val copy = remember(languageTag) { DoCopy(languageTag) }
    var note by rememberSaveable(sessionId) { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = { controller.answerStopNote(null) },
        title = { Text(copy.stopNoteTitle) },
        text = {
            OutlinedTextField(
                value = note,
                onValueChange = { note = it.take(RegistryEntityLimits.DO_NOTE_MAX.toInt()) },
                maxLines = 4,
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = copy.stopNoteTitle },
            )
        },
        confirmButton = {
            TextButton(onClick = { controller.answerStopNote(note) }, enabled = note.isNotBlank()) {
                Text(copy.stopNoteSave)
            }
        },
        dismissButton = {
            TextButton(onClick = { controller.answerStopNote(null) }) { Text(copy.stopNoteSkip) }
        },
    )
}

@Composable
private fun DoTextButton(actionId: String, languageTag: String, onClick: () -> Unit) {
    TextButton(onClick = onClick) { Text(doActionTitle(actionId, languageTag)) }
}

@Composable
private fun DoMenuItem(actionId: String, languageTag: String, icon: @Composable () -> Unit, onClick: () -> Unit) {
    DropdownMenuItem(text = { Text(doActionTitle(actionId, languageTag)) }, leadingIcon = icon, onClick = onClick)
}

/** The clock of a Do surface: one step a minute, on the minute of the start. */
@Composable
private fun doNow(graph: AndroidAppGraph, doing: DoState): Instant {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var now by remember(doing) { mutableStateOf(graph.clock.now()) }
    LaunchedEffect(doing, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                now = graph.clock.now()
                val into = Math.floorMod(now.toEpochMilli() - doing.startedAt.toEpochMilli(), 60_000L)
                delay(60_000L - into + 20L)
            }
        }
    }
    return now
}

private fun doActionTitle(actionId: String, languageTag: String, field: String = "title"): String =
    RegistryCatalog.actionTitle(actionId, field = field, languageTag = languageTag).orEmpty()
