package app.septena.core

import app.septena.core.generated.RegistryCompletionMotion
import app.septena.core.generated.RegistryLeaveMotion
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * One row that is leaving a list (docs/TASK_LEAVE_MOTION_SPEC.md §4): the completion settle for
 * [LeaveCause.DONE] and [LeaveCause.CANCELLED], the mark, hold and exit for every other cause.
 */
data class TaskLeaveEntry(
    val cause: LeaveCause,
    val destination: LeaveDestination? = null,
    /** The exit beat: the settle's fade, or the cause's slide, lift, fade or dissolve. */
    val exiting: Boolean = false,
    /** False when more than `leave.batchCap` rows left in one change: no chip, no hold (spec §5.1). */
    val marked: Boolean = true,
    /** The change came from another device or an agent: silent, with an announcement (spec §6). */
    val remote: Boolean = false,
    /** Review group held while settling in Review so accepted rows stay in place. */
    val reviewGroupId: String? = null,
) {
    val settles: Boolean get() = cause.settles

    /** The settle's final fade (the name the completion settle used). */
    val fadingOut: Boolean get() = exiting
}

data class TaskLeaveState(val entries: Map<String, TaskLeaveEntry> = emptyMap()) {
    fun isSettling(id: String): Boolean = entries[id]?.settles == true
    fun isFadingOut(id: String): Boolean = entries[id]?.let { it.settles && it.exiting } == true

    /** Rows that leave with a motion other than the settle; the list pins them at their old slot. */
    fun leaving(id: String): TaskLeaveEntry? = entries[id]?.takeUnless(TaskLeaveEntry::settles)

    val settlingIds: Set<String> get() = entries.filterValues(TaskLeaveEntry::settles).keys

    /**
     * Rows that started a ghost check since [before]: an open row another device checked off,
     * settling on screen. A cancel is not one. The list plays one `ghostCheck` haptic for them
     * (docs/HAPTICS_SPEC.md §3.1).
     */
    fun ghostChecksSince(before: TaskLeaveState): Set<String> =
        entries.filter { (id, entry) -> entry.cause == LeaveCause.DONE && entry.remote && id !in before.entries }.keys
}

/**
 * The completion settle and the leave motion (docs/DesignSpec.md §9, TASK_LEAVE_MOTION_SPEC.md).
 * Matches Apple `SettleStore` / `LeaveStore` and web `settle.ts`. A settling row lingers for
 * [settleDelayMs], then fades over [fadeOutMs]. A leaving row holds its chip for
 * `leave.markInMs + leave.holdMs` (none when unmarked), then exits over its cause's duration.
 * The list drops the row when its entry ends. Undo or a re-tap cancels the entry.
 *
 * Android and Windows share it. [reduceMotion] reads the system setting (Android: animator
 * scale 0) so the plain fade's timing replaces the slide, lift and dissolve (spec §5.6).
 */
class TaskLeaveStore(
    private val scope: CoroutineScope,
    private val settleDelayMs: Long = RegistryCompletionMotion.SETTLE_DELAY_MS,
    private val fadeOutMs: Long = RegistryCompletionMotion.FADE_OUT_MS.toLong(),
    private val timings: LeaveTimings = LeaveTimings(),
    private val reduceMotion: () -> Boolean = { false },
    private val nanoTime: () -> Long = System::nanoTime,
) {
    private val _state = MutableStateFlow(TaskLeaveState())
    val state: StateFlow<TaskLeaveState> = _state.asStateFlow()

    private val lock = Any()
    private val jobs = mutableMapOf<String, Job>()
    /** Ids a local gesture changed, with when, so the list knows a leave was local (spec §6). */
    private val local = mutableMapOf<String, Long>()

    fun isSettling(id: String): Boolean = _state.value.isSettling(id)

    /** The completion settle of [id] (a local check, or a remote completion's ghost check). */
    fun settle(id: String, reviewGroupId: String? = null, cause: LeaveCause = LeaveCause.DONE, remote: Boolean = false) {
        run(id, TaskLeaveEntry(cause = cause, remote = remote, reviewGroupId = reviewGroupId), settleDelayMs, fadeOutMs)
    }

    /**
     * Rows that left a list in one change. Settle causes settle; the others hold and exit. More
     * than `leave.batchCap` rows: no row is marked and no row holds (spec §5.1).
     */
    fun leave(leaves: Map<String, Leave>) {
        if (leaves.isEmpty()) return
        val marked = leaves.size <= timings.batchCap
        for ((id, leave) in leaves) {
            val remote = !takeLocal(id)
            if (leave.cause.settles) {
                settle(id, cause = leave.cause, remote = remote)
                continue
            }
            val marks = marked && leave.cause.marks
            val hold = if (marks) timings.markInMs + timings.holdMs else 0L
            run(
                id,
                TaskLeaveEntry(leave.cause, leave.destination, marked = marks, remote = remote),
                hold,
                timings.exitDuration(leave.cause, reduceMotion()),
            )
        }
    }

    /** A local gesture is about to change [ids]; a leave they make within a few seconds is local. */
    fun noteLocal(ids: Collection<String>) {
        val now = nanoTime()
        synchronized(lock) {
            local.entries.removeAll { now - it.value > LOCAL_WINDOW_NANOS }
            ids.forEach { local[it] = now }
        }
    }

    private fun takeLocal(id: String): Boolean = synchronized(lock) {
        val at = local.remove(id) ?: return@synchronized false
        nanoTime() - at <= LOCAL_WINDOW_NANOS
    }

    private fun run(id: String, entry: TaskLeaveEntry, holdMs: Long, exitMs: Long) {
        synchronized(lock) {
            jobs.remove(id)?.cancel()
            // An unmarked leave has no hold: it starts in its exit beat.
            _state.update { it.copy(entries = it.entries + (id to entry.copy(exiting = holdMs <= 0))) }
            jobs[id] = scope.launch {
                if (holdMs > 0) {
                    delay(holdMs)
                    _state.update { current ->
                        val existing = current.entries[id] ?: return@update current
                        current.copy(entries = current.entries + (id to existing.copy(exiting = true)))
                    }
                }
                delay(exitMs)
                synchronized(lock) { jobs.remove(id) }
                _state.update { current ->
                    if (id !in current.entries) current else current.copy(entries = current.entries - id)
                }
            }
        }
    }

    /** Ends [id]'s settle or leave at once; the row stays when the task is back in the list. */
    fun cancel(id: String) {
        synchronized(lock) {
            jobs.remove(id)?.cancel()
            _state.update { current ->
                if (id !in current.entries) current else current.copy(entries = current.entries - id)
            }
        }
    }

    /** Switching lists ends every leave at once (spec §5.4). */
    fun clearAll() {
        synchronized(lock) {
            if (jobs.isEmpty() && _state.value.entries.isEmpty()) return
            jobs.values.forEach(Job::cancel)
            jobs.clear()
            _state.value = TaskLeaveState()
        }
    }

    private companion object {
        const val LOCAL_WINDOW_NANOS = 5_000_000_000L
    }
}

/** `registry/tokens.json` `motion.leave` (RegistryLeaveMotion). */
data class LeaveTimings(
    val markInMs: Long = RegistryLeaveMotion.MARK_IN_MS.toLong(),
    val holdMs: Long = RegistryLeaveMotion.HOLD_MS.toLong(),
    val exitMs: Long = RegistryLeaveMotion.EXIT_MS.toLong(),
    val deleteExitMs: Long = RegistryLeaveMotion.DELETE_EXIT_MS.toLong(),
    val dissolveMs: Long = RegistryLeaveMotion.DISSOLVE_MS.toLong(),
    val batchCap: Int = RegistryLeaveMotion.BATCH_CAP,
    val collapseOverlap: Float = RegistryLeaveMotion.COLLAPSE_OVERLAP,
) {
    /**
     * How long the exit runs (spec §4): delete is short, a fade dissolves first, Reduce Motion is a
     * plain fade. A slide, lift or delete collapses its slot from [collapseOverlap] of the exit on,
     * over the exit's own length, so the row stays in the list until that collapse ends.
     */
    fun exitDuration(cause: LeaveCause, reduceMotion: Boolean): Long = when {
        reduceMotion -> exitMs
        cause == LeaveCause.DELETED -> withCollapse(deleteExitMs)
        cause == LeaveCause.FADED || cause == LeaveCause.DISMISSED -> dissolveMs + exitMs
        else -> withCollapse(exitMs)
    }

    private fun withCollapse(exit: Long): Long = (exit * collapseOverlap).toLong() + exit
}
