package app.septena.ui

import app.septena.core.TaskTimeSlot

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
 * The Agenda order rule (docs/AGENDA_SCHEDULING_SPEC.md §4), the same as Apple `AgendaOrder`
 * in `SeptenaCore/CalendarBridge.swift`.
 */
object AgendaOrder {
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
}
