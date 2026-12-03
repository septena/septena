package app.septena.android.ui

import app.septena.core.Leave
import app.septena.core.LeaveCause
import app.septena.core.LeaveDestination
import app.septena.core.TaskLeave
import app.septena.core.TaskLeaveEntry
import app.septena.ui.TaskLeaveMark
import app.septena.ui.TaskListItem
import java.time.LocalDate
import java.util.Locale

/**
 * [this] row, drawn while it leaves (docs/TASK_LEAVE_MOTION_SPEC.md §4): a settle cause shows the
 * stamp and settles; every other cause names its destination in the chip and exits its way.
 * [areaTitle], [areaEmoji] and [projectTitle] name a place as the sidebar does; [projectIsChecklist]
 * picks the project's glyph (#1061).
 */
internal fun TaskListItem.leaving(
    entry: TaskLeaveEntry,
    today: LocalDate,
    areaTitle: (String) -> String?,
    areaEmoji: (String) -> String?,
    projectTitle: (String) -> String?,
    projectIsChecklist: (String) -> Boolean = { false },
    languageTag: String = Locale.getDefault().toLanguageTag(),
): TaskListItem {
    if (entry.settles) {
        return copy(
            isCompleted = entry.cause == LeaveCause.DONE,
            isCancelled = entry.cause == LeaveCause.CANCELLED,
            isSettling = true,
            isFadingOut = entry.exiting,
            leave = null,
        )
    }
    val chip = if (entry.marked) {
        TaskLeave.chip(Leave(entry.cause, entry.destination), today, languageTag, areaTitle, areaEmoji, projectTitle)
    } else {
        null
    }
    return copy(
        leave = TaskLeaveMark.of(
            cause = entry.cause.wire,
            exiting = entry.exiting,
            chipKind = chip?.kind?.wire,
            chipLabel = chip?.label,
            chipEmoji = chip?.emoji,
            chipIsChecklist = (entry.destination as? LeaveDestination.Place)?.projectId?.let(projectIsChecklist) == true,
            // A local gesture already has its toast; a remote leave is announced (spec §4.1).
            announcement = chip?.takeIf { entry.remote }?.let { TaskLeave.announcement(it, languageTag) },
        ),
    )
}
