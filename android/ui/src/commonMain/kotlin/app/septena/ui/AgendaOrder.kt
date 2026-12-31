package app.septena.ui

import app.septena.core.TaskTimeSlot
import kotlin.math.ceil
import kotlin.math.floor

/** One Agenda line: a calendar event or a timed task. */
sealed interface AgendaEntry {
    val key: String

    data class Event(val event: CalendarAgendaRow) : AgendaEntry {
        override val key: String get() = "cal:${event.id}"
    }

    data class Task(val task: TaskListItem) : AgendaEntry {
        override val key: String get() = "agenda-task:${task.id}"
    }
}

/**
 * Pure representation of one Agenda row for computing a drop start time
 * (`docs/AGENDA_SCHEDULING_SPEC.md` §5). Mirrors Swift `AgendaDropRow`.
 */
sealed interface AgendaDropRow {
    val isAllDay: Boolean get() = this is AllDay
    val startMinute: Int?
        get() = when (this) {
            AllDay -> null
            is Event -> start
            is Task -> start
        }

    data object AllDay : AgendaDropRow
    data class Event(val start: Int, val end: Int) : AgendaDropRow
    data class Task(val start: Int, val durationMinutes: Int?) : AgendaDropRow
}

/**
 * The Agenda order and drop-time rule (`docs/AGENDA_SCHEDULING_SPEC.md` §4–5),
 * the same as Apple `AgendaOrder` in `SeptenaCore/AgendaDrop.swift` and `CalendarBridge.swift`.
 */
object AgendaOrder {
    /** Default duration (minutes) when a dropped task or preceding timed task has none. */
    const val DEFAULT_DURATION_MINUTES: Int = 30

    /** Fallback start minute (`09:00`) when the Agenda has no timed rows. */
    const val FALLBACK_START_MINUTE: Int = 9 * 60

    /** Latest start minute a drop can assign (`23:55`). */
    const val MAX_DROP_MINUTE: Int = 23 * 60 + 55

    /**
     * A task's minute of the day when it joins today's Agenda: it has a start time, and no date
     * or the date [todayIso]. A task carried over from an earlier day keeps its group.
     */
    fun minute(startTime: String?, scheduled: String?, todayIso: String): Int? {
        if (scheduled != null && scheduled != todayIso) return null
        val (h, m) = TaskTimeSlot.parse(startTime) ?: return null
        return h * 60 + m
    }

    /** An Upcoming task's minute on [dayIso]: it is scheduled for that day and has a start time. */
    fun minuteOnDay(task: TaskListItem, dayIso: String): Int? =
        task.startMinute?.takeIf { task.scheduledDay == dayIso }

    /** Today's tasks that sit in the Agenda: timed, and not an Inbox proposal. */
    fun timedTasks(tasks: List<TaskListItem>): List<TaskListItem> =
        tasks.filter { it.agendaMinute != null && !it.isProposal }

    /**
     * All-day events first, then events and timed tasks by start minute. At the same minute an
     * event goes first. Ties keep their input order.
     */
    fun merge(events: List<CalendarAgendaRow>, tasks: List<TaskListItem>, dayStartMillis: Long): List<AgendaEntry> {
        data class Keyed(val allDay: Int, val minute: Int, val kind: Int, val index: Int, val entry: AgendaEntry)
        val keyed = mutableListOf<Keyed>()
        events.forEachIndexed { i, event ->
            val minute = if (event.isAllDay) {
                0
            } else {
                (((event.beginMillis ?: dayStartMillis) - dayStartMillis) / 60_000L).toInt().coerceAtLeast(0)
            }
            keyed += Keyed(if (event.isAllDay) 0 else 1, minute, 0, i, AgendaEntry.Event(event))
        }
        tasks.forEachIndexed { i, task ->
            keyed += Keyed(1, task.agendaMinute ?: task.startMinute ?: 0, 1, i, AgendaEntry.Task(task))
        }
        return keyed
            .sortedWith(compareBy<Keyed>({ it.allDay }, { it.minute }, { it.kind }, { it.index }))
            .map { it.entry }
    }

    /**
     * Start minute of the day for a task dropped in the gap between [above] and [below]
     * (either may be null).
     *
     * Rules (`docs/AGENDA_SCHEDULING_SPEC.md` §5):
     * - All-day events count as no row.
     * - Row above is an event: its end minute. Row above is a timed task: its start plus its
     *   duration (30 when it has none).
     * - Round up to the next multiple of 5.
     * - No timed row above: the timed row below's start minus 30, floored at 0 (rounded up to 5),
     *   or `09:00` when there is no timed row below.
     * - Clamp the result to `23:55`.
     */
    fun dropStart(above: AgendaDropRow?, below: AgendaDropRow?): Int {
        val timedAbove = above?.takeUnless { it.isAllDay }
        val timedBelow = below?.takeUnless { it.isAllDay }

        val raw = when (timedAbove) {
            is AgendaDropRow.Event -> timedAbove.end
            is AgendaDropRow.Task -> {
                val dur = timedAbove.durationMinutes?.takeIf { it > 0 } ?: DEFAULT_DURATION_MINUTES
                timedAbove.start + dur
            }
            AgendaDropRow.AllDay, null -> {
                val nextStart = timedBelow?.startMinute ?: return FALLBACK_START_MINUTE
                (nextStart - DEFAULT_DURATION_MINUTES).coerceAtLeast(0)
            }
        }

        val nonNegative = raw.coerceAtLeast(0)
        val rounded = ((nonNegative + 4) / 5) * 5
        return rounded.coerceAtMost(MAX_DROP_MINUTE)
    }

    /**
     * Sequential start minutes for a batch of dropped tasks with their existing durations
     * (`null` = default 30m). The first task starts at [dropStart]; each following task starts
     * at the end of the previous one (rounded up to 5 and clamped to `23:55`).
     */
    fun dropStarts(
        above: AgendaDropRow?,
        below: AgendaDropRow?,
        durations: List<Int?>,
    ): List<Int> {
        if (durations.isEmpty()) return emptyList()
        val starts = ArrayList<Int>(durations.size)
        var current = dropStart(above, below)
        for (dur in durations) {
            starts += current
            val effective = dur?.takeIf { it > 0 } ?: DEFAULT_DURATION_MINUTES
            current = dropStart(AgendaDropRow.Task(current, effective), null)
        }
        return starts
    }

    /** Project a [CalendarAgendaRow] onto [AgendaDropRow] relative to [dayStartMillis]. */
    fun dropRow(event: CalendarAgendaRow, dayStartMillis: Long): AgendaDropRow {
        if (event.isAllDay) return AgendaDropRow.AllDay
        val startMs = (event.beginMillis ?: dayStartMillis) - dayStartMillis
        val endMs = (event.endMillis ?: event.beginMillis ?: dayStartMillis) - dayStartMillis
        val start = floor(startMs / 60_000.0).toInt().coerceAtLeast(0)
        val end = ceil(endMs / 60_000.0).toInt().coerceAtLeast(start)
        return AgendaDropRow.Event(start = start, end = end)
    }

    /**
     * Nearest non-all-day Agenda row keys above and below [gap] (`0..entries.size`), skipping
     * any task currently being dragged.
     */
    fun dropNeighborKeys(
        entries: List<AgendaEntry>,
        gap: Int,
        draggedIds: Set<String>,
    ): Pair<String?, String?> {
        val clamped = gap.coerceIn(0, entries.size)
        fun isTimedNeighbor(entry: AgendaEntry): Boolean = when (entry) {
            is AgendaEntry.Event -> !entry.event.isAllDay
            is AgendaEntry.Task -> entry.task.id !in draggedIds
        }
        val aboveKey = entries.subList(0, clamped).lastOrNull(::isTimedNeighbor)?.key
        val belowKey = entries.subList(clamped, entries.size).firstOrNull(::isTimedNeighbor)?.key
        return aboveKey to belowKey
    }
}
