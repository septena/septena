package app.septena.desktop

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.septena.core.DayClock
import app.septena.core.DoResolution
import app.septena.core.DoRules
import app.septena.core.DoSession
import app.septena.core.DoSessionMutator
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.TaskMutator
import app.septena.core.TaskRecord
import app.septena.core.TaskSnapshot
import app.septena.core.TaskStore
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.sharedcore.RescheduleMode
import app.septena.ui.CheckmarkGlyph
import app.septena.ui.ClockSmallGlyph
import app.septena.ui.DoGlyph
import app.septena.ui.DoStopGlyph
import app.septena.ui.TaskListItem
import app.septena.ui.registryPlural
import kotlinx.coroutines.delay
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.util.prefs.Preferences

/** Active Do focus session projected for desktop UI rendering. */
internal data class DesktopDoState(
    val sessionId: String,
    val taskId: String,
    val title: String,
    val startedAt: Instant,
    val plannedMinutes: Int?,
    val plannedEnd: Instant?,
    val staleAt: Instant,
    val isStale: Boolean,
) {
    /**
     * Whole minutes shown on the Do focus bar: counts down to [plannedEnd] when set,
     * otherwise counts up from [startedAt].
     */
    fun minutes(now: Instant): Long = when {
        plannedEnd != null && now.isBefore(plannedEnd) ->
            (Duration.between(now, plannedEnd).toMillis() + 59_999) / 60_000
        else -> Duration.between(startedAt, now).toMinutes().coerceAtLeast(0)
    }

    /**
     * How far the Do screen's ring is drawn, 0 to 1: it empties over a planned length, or fills once
     * an hour past it or with no length (docs/DO_SPEC.md §4).
     */
    fun ringFill(now: Instant): Float {
        val end = plannedEnd
        if (end != null && now.isBefore(end)) {
            val total = Duration.between(startedAt, end).toMillis()
            if (total <= 0) return 0f
            return (Duration.between(now, end).toMillis().toFloat() / total).coerceIn(0f, 1f)
        }
        val hour = 3_600_000L
        return Math.floorMod(Duration.between(startedAt, now).toMillis(), hour).toFloat() / hour
    }
}

/** A Do that just ended here: [startedAt] is the cutoff for agent requests that came in during it. */
internal data class DesktopDoEnded(
    val startedAt: Instant,
    val endedAt: Instant,
)

/** What the Do screen reads beside the Do itself: the task's checklist, its Do rows and its own duration. */
internal data class DesktopDoScreenData(
    val taskId: String,
    val steps: List<DesktopChecklistItem>,
    val history: List<DoSession>,
    val durationMinutes: Int?,
)

/**
 * The Do screen's reads over the rows (docs/DO_SPEC.md §4, issue #604). The Do rules stay in the core;
 * these only pick what the screen shows, as web `lib/doing.ts` does.
 */
internal object DesktopDoScreenRules {
    /** The registry lengths and the task's own duration (1 to the planned maximum), in order. */
    fun lengthChoices(presets: List<Int>, own: Int?): List<Int> {
        val choices = presets.toMutableList()
        if (own != null && own in 1..RegistryEntityLimits.DO_PLANNED_MINUTES_MAX.toInt() && own !in choices) {
            choices += own
        }
        return choices.distinct().sorted()
    }

    /** The task's first open checklist step, in checklist order. */
    fun firstOpenStep(steps: List<DesktopChecklistItem>): DesktopChecklistItem? =
        steps.filterNot(DesktopChecklistItem::checked).minByOrNull(DesktopChecklistItem::position)

    /** "Where you stopped": the note of the task's latest row that has one. */
    fun lastNote(history: List<DoSession>): String? =
        history.sortedByDescending(DoSession::startedAt)
            .firstNotNullOfOrNull { session -> session.note?.trim()?.takeIf(String::isNotEmpty) }

    /** The count line shows from the second Do of the task (the open one counts), and only without a note. */
    fun showsCount(history: List<DoSession>): Boolean = lastNote(history) == null && history.size >= 2

    /** After Done: the next open task on Today, not started (issue #604 item 7). */
    fun nextTodayTask(
        todayRows: List<TaskListItem>,
        snapshots: Map<String, TaskSnapshot>,
        exceptId: String,
    ): TaskListItem? = todayRows.firstOrNull { row ->
        val task = snapshots[row.id]
        row.id != exceptId && task != null && task.deletedAt == null && !task.isHeading &&
            task.status == RegistryEntityEnums.TaskStatus.OPEN
    }

    /**
     * Later's quick days (docs/DO_SPEC.md §2.3), as web `DateBoardPopover` with `startsTomorrow`: a task
     * already in Today gets no Today, because Today is no move.
     */
    fun laterQuickDays(today: LocalDate, taskOnToday: Boolean): List<LocalDate> =
        if (taskOnToday) listOf(today.plusDays(1)) else listOf(today, today.plusDays(1))

    /** Only a saved date ends the Do. Clearing When keeps it (docs/DO_SPEC.md §2.3, web `onClear`). */
    fun laterEndsDo(day: LocalDate?): Boolean = day != null

    /**
     * The Do this window shows in full after a read, as web `SeptenaApp`: the stored id stays until the
     * rows have loaded and the open Do is another one or none. A stale Do keeps its id; the screen
     * shows only while the Do is not stale.
     */
    fun keptFullSession(stored: String?, loaded: Boolean, currentSessionId: String?): String? =
        if (stored != null && loaded && currentSessionId != stored) null else stored

    /**
     * Updates the post-Do-exit window across transitions of the open Do (docs/DO_SPEC.md §4).
     * Any open Do clears it; an active Do transitioning to none records its start and end unless
     * an explicit exit already did. A stale Do lapsing silently does not raise the notice.
     */
    fun nextEnded(
        previous: DesktopDoState?,
        current: DesktopDoState?,
        existing: DesktopDoEnded?,
        now: Instant,
    ): DesktopDoEnded? = when {
        current != null -> null
        previous != null && !previous.isStale -> existing ?: DesktopDoEnded(previous.startedAt, now)
        else -> existing
    }

    /** Counts open agent requests that arrived at or after [ended]'s start. */
    fun needsYouCount(requestTimes: List<Instant>, ended: DesktopDoEnded?): Int {
        val since = ended?.startedAt ?: return 0
        return requestTimes.count { !it.isBefore(since) }
    }
}

/**
 * The Do this device shows in full, kept across a restart in the user's Java preferences, as web keeps
 * it in `localStorage` (`septena.do.fullSession`). Local state, never synced (docs/DO_SPEC.md §4).
 */
internal class DesktopDoFullSessionStore {
    private val node = runCatching { Preferences.userRoot().node("app/septena/windows") }.getOrNull()

    fun read(): String? = runCatching { node?.get(KEY, null) }.getOrNull()?.takeIf(String::isNotBlank)

    fun write(sessionId: String?) {
        runCatching {
            if (sessionId == null) node?.remove(KEY) else node?.put(KEY, sessionId)
        }
    }

    private companion object {
        const val KEY = "do.fullSession"
    }
}

/** Localized strings and planned length presets for the Do surface (`surfaces.json` `doing`). */
internal class DesktopDoCopy(private val languageTag: String) {
    private val surface = RegistryCatalog.surface(RegistrySurfaceIds.DOING)

    val lengths: List<Int>
        get() = (surface?.fields?.get("lengths") as? JsonValue.ArrayValue)?.values.orEmpty()
            .mapNotNull { it.longValue()?.toInt() }

    val lengthTitle: String get() = text("screen", "length", "title")
    val noLengthTitle: String get() = text("screen", "length", "noneTitle", "title")
    val stopNoteTitle: String get() = text("stopNote", "title")
    val stopNoteSave: String get() = text("stopNote", "confirmTitle")
    val stopNoteSkip: String get() = text("stopNote", "dismissTitle")
    val openExit: String get() = text("openExit", "label")
    val lastTimeTitle: String get() = text("screen", "lastTime", "title")
    val firstStepPrompt: String get() = text("screen", "firstStep", "title")
    val capturePlaceholder: String get() = text("screen", "capture", "placeholder")
    val afterDoneTitle: String get() = text("screen", "afterDone", "title")
    val afterDoneEmptyTitle: String get() = text("screen", "afterDone", "empty", "title")
    val detailsTitle: String get() = text("screen", "details", "title")

    /** The task page block kinds Details shows, in order (`screen.details.blocks`, #1509). */
    val detailsBlocks: List<String>
        get() = (node("screen", "details", "blocks") as? JsonValue.ArrayValue)?.values.orEmpty()
            .mapNotNull { it.stringValue() }

    /** "3 times on this" (`doing.screen.count`). */
    fun countLine(count: Int): String {
        val forms = (node("screen", "count", "format") as? JsonValue.ObjectValue) ?: return count.toString()
        return registryPlural(forms, count, languageTag)
    }

    fun notice(title: String): String = text("notice", "format").replace("{title}", title)

    fun stale(title: String): String = text("stale", "format").replace("{title}", title)

    fun lengthOption(minutes: Int): String =
        text("screen", "length", "option", "format").replace("{count}", minutes.toString())

    fun plannedEnd(minutes: Int): String = plural("plannedEnd", minutes)

    fun needsYou(count: Int): String = plural("needsYou", count)

    fun exit(exit: String): String = text("exits", exit, "label")

    private fun text(vararg path: String): String {
        val raw = node(*path).stringValue().orEmpty()
        return RegistryCatalog.localizedString(raw, languageTag) ?: raw
    }

    private fun plural(key: String, count: Int): String {
        val forms = (node(key, "format") as? JsonValue.ObjectValue) ?: return count.toString()
        return registryPlural(forms, count, languageTag)
    }

    private fun node(vararg path: String): JsonValue? {
        var value: JsonValue? = surface
        for (key in path) value = (value as? JsonValue.ObjectValue)?.fields?.get(key)
        return value
    }
}

/**
 * Coordinates desktop Do session resolution and mutations through [DoSessionMutator] and [DoRules].
 */
internal class DesktopDoController(
    private val store: TaskStore,
    private val sessions: DoSessionMutator,
    private val tasks: TaskMutator,
    private val clock: DayClock,
) {
    /** False when the linked core has no Do rules. */
    val isAvailable: Boolean by lazy { DoRules.resolve(emptyList(), clock.now()) != null }

    /** Resolves the current open Do session for this device, or null if none is active. */
    suspend fun resolveCurrent(): DesktopDoState? {
        val current = sessions.resolve()?.current ?: return null
        return stateOf(current)
    }

    /**
     * Starts a Do session on [taskId] (ending any previously open session) and returns the
     * resolved state, or null when the task cannot be done or Do rules are unavailable.
     */
    suspend fun begin(taskId: String, plannedMinutes: Int? = null): DesktopDoState? {
        val current = resolveCurrent()
        if (current != null && current.taskId == taskId && !current.isStale) {
            return current
        }
        sessions.begin(taskId, tasks, plannedMinutes) ?: return null
        return resolveCurrent()
    }

    /** Confirms "Still on it" on a stale Do session and returns the refreshed state. */
    suspend fun confirm(sessionId: String): DesktopDoState? {
        if (!sessions.confirm(sessionId)) return null
        return resolveCurrent()
    }

    /** Updates the planned length (null counts up) on [sessionId] and returns the refreshed state. */
    suspend fun setLength(sessionId: String, minutes: Int?): DesktopDoState? {
        if (!sessions.setLength(sessionId, minutes)) return null
        return resolveCurrent()
    }

    /** Completes [doing]'s task and closes its open Do session. */
    suspend fun completeTask(doing: DesktopDoState): TaskRecord? {
        val completed = tasks.complete(doing.taskId) ?: return null
        // Close the open Do session even when TaskMutator was built without doSessions.
        sessions.taskClosed(doing.taskId)
        return completed
    }

    /** The rows the Do screen reads for [taskId]. */
    suspend fun screenData(taskId: String): DesktopDoScreenData {
        val task = store.record(RegistryEntityNames.TASK, taskId)
        return DesktopDoScreenData(
            taskId = taskId,
            steps = DesktopChecklists.list(store, taskId),
            history = sessions.history(taskId),
            durationMinutes = task?.fields?.get(RegistryEntityFields.Task.DURATION_MINUTES)?.longValue()?.toInt(),
        )
    }

    /** Stops [sessionId] for now (`doExit = stopped`). */
    suspend fun stop(sessionId: String): Boolean =
        sessions.end(sessionId, RegistryEntityEnums.DoExit.STOPPED)

    /** Saves an optional stop note ("Where did you stop?"). */
    suspend fun setNote(sessionId: String, note: String): Boolean =
        sessions.setNote(sessionId, note)

    /** Moves [doing]'s task to [day] (or clears When when null); a dated move ends the Do (`later`). */
    suspend fun later(
        doing: DesktopDoState,
        day: LocalDate?,
        mode: RescheduleMode = RescheduleMode.MAKE_EXCEPTION,
    ): Boolean {
        tasks.setWhen(doing.taskId, day?.toString(), mode) ?: return false
        if (!DesktopDoScreenRules.laterEndsDo(day)) return true
        return sessions.end(doing.sessionId, RegistryEntityEnums.DoExit.LATER)
    }

    private suspend fun stateOf(current: DoResolution.Current): DesktopDoState? {
        val session = sessions.session(current.id) ?: return null
        val task = store.record(RegistryEntityNames.TASK, session.taskId)?.takeIf { it.deletedAt == null }
            ?: return null
        return DesktopDoState(
            sessionId = session.id,
            taskId = session.taskId,
            title = task.fields[RegistryEntityFields.Task.TITLE].stringValue().orEmpty(),
            startedAt = current.startedAt,
            plannedMinutes = session.plannedMinutes,
            plannedEnd = current.plannedEnd,
            staleAt = current.staleAt,
            isStale = current.isStale,
        )
    }
}

/**
 * Top focus bar shown while a Do session is active on desktop.
 * Displays the active task and elapsed/remaining time, or asks "Still on it?" when stale.
 */
@Composable
internal fun DesktopDoBar(
    doing: DesktopDoState?,
    languageTag: String,
    nowProvider: () -> Instant = { Instant.now() },
    busy: Boolean = false,
    onConfirm: (DesktopDoState) -> Unit,
    onComplete: (DesktopDoState) -> Unit,
    onStop: (DesktopDoState) -> Unit,
    /** Later: opens When for the task (docs/DO_SPEC.md §5, as the web notice menu). */
    onLater: ((DesktopDoState) -> Unit)? = null,
    onSetLength: ((DesktopDoState, Int?) -> Unit)? = null,
    onOpenTask: ((String) -> Unit)? = null,
    /** Do Here: the title opens the Do screen on this device (docs/DO_SPEC.md §5). */
    onShowScreen: ((DesktopDoState) -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    if (doing == null) return
    val copy = remember(languageTag) { DesktopDoCopy(languageTag) }
    var now by remember(doing.sessionId, doing.startedAt) { mutableStateOf(nowProvider()) }
    var lengthMenuOpen by remember(doing.sessionId) { mutableStateOf(false) }

    LaunchedEffect(doing.sessionId, doing.startedAt) {
        while (true) {
            now = nowProvider()
            val into = Math.floorMod(now.toEpochMilli() - doing.startedAt.toEpochMilli(), 60_000L)
            delay(60_000L - into + 20L)
        }
    }

    Surface(
        shape = RoundedCornerShape(12.dp),
        tonalElevation = 2.dp,
        modifier = modifier.fillMaxWidth(),
    ) {
        if (doing.isStale) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
            ) {
                DoGlyph(tint = MaterialTheme.colorScheme.primary, size = 18.dp)
                // surface-part: doing.noticeStale
                Text(
                    text = copy.stale(doing.title),
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Button(enabled = !busy, onClick = { onConfirm(doing) }) {
                    Text(doActionLabel(RegistryActionIds.DO_CONFIRM, languageTag))
                }
                OutlinedButton(enabled = !busy, onClick = { onComplete(doing) }) {
                    Text(doActionLabel(RegistryActionIds.DO_DONE, languageTag))
                }
                TextButton(enabled = !busy, onClick = { onStop(doing) }) {
                    Text(doActionLabel(RegistryActionIds.DO_STOP, languageTag))
                }
            }
        } else {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
            ) {
                DoGlyph(tint = MaterialTheme.colorScheme.primary, size = 18.dp)
                // surface-part: doing.notice (a click on the title is Do Here)
                // surface-part: doing.noticeDoHere
                Text(
                    text = copy.notice(doing.title),
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier
                        .weight(1f)
                        .then(
                            when {
                                onShowScreen != null -> Modifier.clickable(
                                    enabled = !busy,
                                    onClickLabel = doActionLabel(RegistryActionIds.DO_HERE, languageTag),
                                ) { onShowScreen(doing) }
                                onOpenTask != null -> Modifier.clickable(enabled = !busy) { onOpenTask(doing.taskId) }
                                else -> Modifier
                            },
                        ),
                )
                Box {
                    val minutesText = copy.lengthOption(doing.minutes(now).toInt())
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        modifier = Modifier
                            .then(
                                if (onSetLength != null) {
                                    Modifier.clickable(enabled = !busy, onClickLabel = copy.lengthTitle) {
                                        lengthMenuOpen = true
                                    }
                                } else Modifier,
                            )
                            .padding(horizontal = 6.dp, vertical = 4.dp),
                    ) {
                        ClockSmallGlyph(tint = MaterialTheme.colorScheme.onSurfaceVariant, size = 14.dp)
                        Text(
                            text = minutesText,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (onSetLength != null) {
                        DropdownMenu(expanded = lengthMenuOpen, onDismissRequest = { lengthMenuOpen = false }) {
                            Text(
                                text = copy.lengthTitle,
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
                            )
                            (listOf<Int?>(null) + copy.lengths).forEach { minutes ->
                                DropdownMenuItem(
                                    text = { Text(minutes?.let(copy::lengthOption) ?: copy.noLengthTitle) },
                                    trailingIcon = if (minutes == doing.plannedMinutes) {
                                        { CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp) }
                                    } else null,
                                    onClick = {
                                        lengthMenuOpen = false
                                        onSetLength(doing, minutes)
                                    },
                                )
                            }
                        }
                    }
                }
                // surface-part: doing.noticeDone
                Button(enabled = !busy, onClick = { onComplete(doing) }) {
                    CheckmarkGlyph(tint = MaterialTheme.colorScheme.onPrimary, size = 14.dp)
                    Spacer(Modifier.padding(start = 4.dp))
                    Text(doActionLabel(RegistryActionIds.DO_DONE, languageTag))
                }
                // surface-part: doing.noticeStop
                OutlinedButton(enabled = !busy, onClick = { onStop(doing) }) {
                    DoStopGlyph(tint = MaterialTheme.colorScheme.onSurface, size = 14.dp)
                    Spacer(Modifier.padding(start = 4.dp))
                    Text(doActionLabel(RegistryActionIds.DO_STOP, languageTag))
                }
                // surface-part: doing.noticeLater
                if (onLater != null) {
                    TextButton(enabled = !busy, onClick = { onLater(doing) }) {
                        Text(doActionLabel(RegistryActionIds.DO_LATER, languageTag))
                    }
                }
            }
        }
    }
}

// surface-part: doing.needsYou
/**
 * Post-Do-exit notice shown when agent requests arrived during the Do (docs/DO_SPEC.md §4).
 * Clicking the line or Review opens Review; Dismiss closes the notice.
 */
@Composable
internal fun DesktopDoNeedsYouBar(
    count: Int,
    languageTag: String,
    onOpenReview: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (count <= 0) return
    val copy = remember(languageTag) { DesktopDoCopy(languageTag) }
    val message = remember(languageTag, count) { copy.needsYou(count) }
    val reviewLabel = remember(languageTag) {
        RegistryCatalog.destinationTitle(RegistryDestinationIds.REVIEW, languageTag).orEmpty()
    }
    val dismissLabel = remember(languageTag) { noticeDismissTitle(languageTag) }
    Surface(
        shape = RoundedCornerShape(12.dp),
        tonalElevation = 1.dp,
        modifier = modifier.fillMaxWidth(),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
        ) {
            Text(
                text = message,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .weight(1f)
                    .clickable(onClickLabel = reviewLabel, onClick = onOpenReview),
            )
            TextButton(onClick = onDismiss) {
                Text(dismissLabel)
            }
            Button(onClick = onOpenReview) {
                Text(reviewLabel)
            }
        }
    }
}

// surface-part: doing.stopNote
/** Optional stop-note prompt after stopping a Do session (`surfaces.json` `doing.stopNote`). */
@Composable
internal fun DesktopDoStopNoteDialog(
    sessionId: String,
    languageTag: String,
    busy: Boolean = false,
    onSaveNote: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val copy = remember(languageTag) { DesktopDoCopy(languageTag) }
    var note by remember(sessionId) { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(copy.stopNoteTitle) },
        text = {
            OutlinedTextField(
                value = note,
                onValueChange = { note = it.take(RegistryEntityLimits.DO_NOTE_MAX.toInt()) },
                enabled = !busy,
                maxLines = 4,
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = copy.stopNoteTitle },
            )
        },
        confirmButton = {
            Button(enabled = !busy && note.isNotBlank(), onClick = { onSaveNote(note) }) {
                Text(copy.stopNoteSave)
            }
        },
        dismissButton = {
            TextButton(enabled = !busy, onClick = onDismiss) {
                Text(copy.stopNoteSkip)
            }
        },
    )
}

internal fun doActionLabel(actionId: String, languageTag: String): String =
    RegistryCatalog.actionTitle(actionId, languageTag = languageTag).orEmpty()
