package app.septena.core

import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import java.time.LocalDate

/**
 * Why a task left a visible list (docs/TASK_LEAVE_MOTION_SPEC.md §3). Presentation state of the
 * shell, not a task rule, so it lives here and not in the Rust core. The same rule runs in Swift
 * (`TaskLeave.swift`) and TypeScript (`leave.ts`); all three run
 * `registry/shell-conformance/leave-cause.json`.
 */
enum class LeaveCause(val wire: String) {
    /** A proposal (dashed box) the user dropped or deleted: it dissolves (spec §4). */
    DISMISSED("dismissed"),
    DELETED("deleted"),
    DONE("done"),
    FADED("faded"),
    CANCELLED("cancelled"),
    TODAY("today"),
    LATER("later"),
    ANYTIME("anytime"),
    MOVED("moved"),
    NONE("none"),
    ;

    /** Done and cancelled keep the completion stamp and its settle (spec §4). */
    val settles: Boolean get() = this == DONE || this == CANCELLED

    /** The row names its destination in a chip before it exits (spec §4.1). */
    val marks: Boolean get() = this == LATER || this == ANYTIME || this == TODAY || this == MOVED
}

/** Where a task went, for the destination chip (spec §3 table, Destination column). */
sealed interface LeaveDestination {
    data object Today : LeaveDestination
    data object Anytime : LeaveDestination
    data class Day(val date: LocalDate) : LeaveDestination
    /** The project, else the area, else the Inbox (both null). */
    data class Place(val areaId: String?, val projectId: String?) : LeaveDestination
}

data class Leave(val cause: LeaveCause, val destination: LeaveDestination? = null)

/** The fields of a task the rule reads. `hasFadedAt` is compared for presence only. */
data class LeaveRow(
    val status: String,
    val today: Boolean = false,
    val scheduled: LocalDate? = null,
    val areaId: String? = null,
    val projectId: String? = null,
    val deleted: Boolean = false,
    val hasFadedAt: Boolean = false,
    val dropReason: String? = null,
    /** The list drew the row as an agent proposal (a dashed box). Read from `before` only. */
    val proposal: Boolean = false,
    /** An arrived deadline holds the task on Today, unless the user planned past it or another member has the task. */
    val deadline: LocalDate? = null,
    val deferredDeadline: LocalDate? = null,
    val assignedToOther: Boolean = false,
) {
    companion object {
        fun of(task: TaskSnapshot, dropReason: String? = null): LeaveRow = LeaveRow(
            status = task.status,
            today = task.today,
            scheduled = day(task.scheduled),
            areaId = task.area,
            projectId = task.project,
            deleted = task.deletedAt != null,
            hasFadedAt = task.fadedAt != null,
            dropReason = dropReason,
            deadline = day(task.deadline),
            deferredDeadline = day(task.deferredDeadline),
            assignedToOther = task.assignedToOther,
        )

        private fun day(value: String?): LocalDate? =
            value?.take(10)?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

        /** The store row [record] (with its parsed [task] when the caller has one), or null when it is no task. */
        fun of(record: SyncRecord, task: TaskSnapshot? = null): LeaveRow? {
            val snapshot = task ?: runCatching { TaskSnapshot.from(record) }.getOrNull() ?: return null
            return of(snapshot, record.fields[RegistryEntityFields.Task.DROP_REASON].stringValue())
                .copy(deleted = record.deletedAt != null || snapshot.deletedAt != null)
        }
    }
}

object TaskLeave {
    private const val DROP_REASON_FADED = "faded"

    /** [before] is the row as the list drew it; [after] the store row after the change, null when gone. First match wins. */
    fun classify(before: LeaveRow, after: LeaveRow?, today: LocalDate): Leave {
        // Rule 0: a proposal the user turned down (dropped or deleted) dissolves. One let go by the fade stays faded.
        if (before.proposal) {
            if (after == null || after.deleted) return Leave(LeaveCause.DISMISSED)
            if (after.status == RegistryEntityEnums.TaskStatus.CANCELLED && after.dropReason != DROP_REASON_FADED) {
                return Leave(LeaveCause.DISMISSED)
            }
        }
        if (after == null || after.deleted) return Leave(LeaveCause.DELETED)
        if (after.status == RegistryEntityEnums.TaskStatus.DONE) return Leave(LeaveCause.DONE)
        if (after.status == RegistryEntityEnums.TaskStatus.CANCELLED) {
            return Leave(if (after.dropReason == DROP_REASON_FADED) LeaveCause.FADED else LeaveCause.CANCELLED)
        }
        if (after.hasFadedAt && !before.hasFadedAt) return Leave(LeaveCause.FADED)
        val dayBefore = day(before, today)
        val dayAfter = day(after, today)
        if (dayBefore != dayAfter) {
            if (dayAfter == null) return Leave(LeaveCause.ANYTIME, LeaveDestination.Anytime)
            if (dayAfter == today) return Leave(LeaveCause.TODAY, LeaveDestination.Today)
            return Leave(LeaveCause.LATER, LeaveDestination.Day(dayAfter))
        }
        // Rule 9 with spec §5.8: Keep from Faded, and Restore from Deleted or the Logbook, are moves to the task's list.
        val restored = before.deleted || (before.status != RegistryEntityEnums.TaskStatus.OPEN && after.status == RegistryEntityEnums.TaskStatus.OPEN)
        if (before.areaId != after.areaId || before.projectId != after.projectId || (before.hasFadedAt && !after.hasFadedAt) || restored) {
            return Leave(LeaveCause.MOVED, LeaveDestination.Place(after.areaId, after.projectId))
        }
        return Leave(LeaveCause.NONE)
    }

    /**
     * Today when the Today pin is set, the date is today or past, or an arrived deadline holds it there;
     * else the earlier of the future date and the future deadline (the day Upcoming files it under); else none.
     */
    fun day(row: LeaveRow, today: LocalDate): LocalDate? {
        if (row.today || isHeldByDeadline(row, today)) return today
        if (row.scheduled != null && !row.scheduled.isAfter(today)) return today
        val deadline = row.deadline?.takeIf { !row.assignedToOther && it.isAfter(today) }
        return listOfNotNull(row.scheduled, deadline).minOrNull()
    }

    private fun isHeldByDeadline(row: LeaveRow, today: LocalDate): Boolean {
        val deadline = row.deadline ?: return false
        val deferred = row.scheduled != null && row.deferredDeadline == deadline
        return !row.assignedToOther && !deferred && !deadline.isAfter(today)
    }

    /**
     * The chip of [leave] (spec §4.1), or null when the cause shows none. [areaTitle], [areaEmoji]
     * and [projectTitle] look a place up as the sidebar names it.
     */
    fun chip(
        leave: Leave,
        today: LocalDate,
        languageTag: String,
        areaTitle: (String) -> String?,
        areaEmoji: (String) -> String? = { null },
        projectTitle: (String) -> String?,
    ): LeaveChip? {
        if (!leave.cause.marks) return null
        return when (val destination = leave.destination ?: return null) {
            LeaveDestination.Today -> LeaveChip(
                LeaveChip.Kind.TODAY,
                RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag).orEmpty(),
            )
            LeaveDestination.Anytime -> LeaveChip(
                LeaveChip.Kind.ANYTIME,
                RegistryCatalog.destinationTitle(RegistryDestinationIds.ANYTIME, languageTag).orEmpty(),
            )
            is LeaveDestination.Day -> LeaveChip(
                LeaveChip.Kind.UPCOMING,
                formatUpcomingDayHeader(destination.date, today, languageTag),
            )
            is LeaveDestination.Place -> {
                val project = destination.projectId?.let { id -> projectTitle(id)?.let { id to it } }
                val area = destination.areaId?.let { id -> areaTitle(id)?.let { id to it } }
                when {
                    project != null -> LeaveChip(LeaveChip.Kind.PROJECT, project.second)
                    area != null -> LeaveChip(LeaveChip.Kind.AREA, area.second, emoji = areaEmoji(area.first))
                    else -> LeaveChip(
                        LeaveChip.Kind.INBOX,
                        RegistryCatalog.destinationTitle(RegistryDestinationIds.INBOX, languageTag).orEmpty(),
                    )
                }
            }
        }
    }

    /** The words a screen reader says for a remote leave (spec §4.1): the `moved` toast with the chip label. */
    fun announcement(chip: LeaveChip, languageTag: String): String {
        val format = RegistryCatalog.toastFormat(TOAST_MOVED, languageTag) ?: return chip.label
        return format.replace("{destination}", chip.label)
    }

    private const val TOAST_MOVED = "moved"
}

/** What the destination chip draws: the destination's icon (or area emoji) and its label. */
data class LeaveChip(val kind: Kind, val label: String, val emoji: String? = null) {
    enum class Kind(val wire: String) {
        TODAY("today"),
        ANYTIME("anytime"),
        UPCOMING("upcoming"),
        INBOX("inbox"),
        AREA("area"),
        PROJECT("project"),
    }
}
