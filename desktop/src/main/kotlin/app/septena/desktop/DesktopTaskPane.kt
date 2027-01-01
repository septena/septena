package app.septena.desktop

import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.width
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.septena.core.RegistryCatalog
import app.septena.core.TaskRecord
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityFields.Task
import app.septena.core.stringValue
import java.time.Instant
import java.time.LocalDate

/**
 * Wide window breakpoint (`1024.dp`, matching web's `WIDE_TASK_PANE_MIN_WIDTH` and
 * `docs/TASK_PAGE_SPEC.md` §2) where the task page docks as a trailing pane beside the list.
 */
internal const val WIDE_TASK_PANE_MIN_WIDTH_DP: Int = 1024

/** How the desktop window hosts the task page (ADR 0029, `docs/TASK_PAGE_SPEC.md` §2). */
internal enum class DesktopTaskPageHostMode {
    Pane,
    Dialog,
}

/** Wide windows dock the task page beside the list; narrow windows keep a dialog host. */
internal fun desktopTaskPageHostMode(windowWidthDp: Int): DesktopTaskPageHostMode =
    if (windowWidthDp >= WIDE_TASK_PANE_MIN_WIDTH_DP) DesktopTaskPageHostMode.Pane else DesktopTaskPageHostMode.Dialog

/** Trailing pane width in dp for a wide window. */
internal fun desktopTaskPaneWidthDp(windowWidthDp: Int): Int =
    if (windowWidthDp >= 1280) 400 else 360

/**
 * On a wide window ([DesktopTaskPageHostMode.Pane]), an open task page follows single-row
 * selection in the list (`docs/TASK_PAGE_SPEC.md` §2). Below the breakpoint, while closed,
 * or during multi-select, the open task id stays unchanged.
 */
internal fun followDesktopTaskPageSelection(
    mode: DesktopTaskPageHostMode,
    openTaskId: String?,
    focusedTaskId: String?,
    multiSelectActive: Boolean,
): String? {
    if (mode != DesktopTaskPageHostMode.Pane || openTaskId == null) return openTaskId
    if (multiSelectActive || focusedTaskId == null) return openTaskId
    return focusedTaskId
}

/**
 * Computes the next open task id when `task.toggleInfo` (`Ctrl+Alt+I`) runs:
 * hides the pane/dialog if open, otherwise opens the currently selected task.
 */
internal fun toggleDesktopTaskPageInfo(
    openTaskId: String?,
    selectedTaskId: String?,
): String? = if (openTaskId != null) null else selectedTaskId

/** Formats the task's List attribute summary (Area · Project · Section, or Inbox when unfiled). */
internal fun desktopTaskListLabel(
    task: TaskRecord,
    places: DesktopPlaces,
    languageTag: String,
): String {
    val projectId = task.fields[Task.PROJECT].stringValue()
    val headingId = task.fields[Task.HEADING].stringValue()
    val areaId = task.fields[Task.AREA].stringValue()
    if (projectId != null) {
        val project = places.place(DesktopLocation.Project(projectId))
        val area = project?.areaId?.let { places.place(DesktopLocation.Area(it)) }
        val section = headingId?.let { places.place(DesktopLocation.Section(projectId, it)) }
        val joined = listOfNotNull(area?.title, project?.title, section?.title)
            .filter(String::isNotBlank)
            .joinToString(" · ")
        if (joined.isNotEmpty()) return joined
    }
    if (areaId != null) {
        val area = places.place(DesktopLocation.Area(areaId))
        if (!area?.title.isNullOrBlank()) return area!!.title
    }
    return RegistryCatalog.destinationTitle(RegistryDestinationIds.INBOX, languageTag).orEmpty()
}

/** Uncommitted title and/or notes text claimed on blur, task switch, or pane close. */
internal data class DesktopPendingTaskText(
    val taskId: String,
    val title: String?,
    val notes: String?,
    val baseNotes: String?,
)

/** Allows the window host to synchronously claim dirty editor text or dismiss an open embedded picker on Escape. */
@Stable
internal class DesktopTaskTextFlushHolder {
    var claim: () -> DesktopPendingTaskText? = { null }
    var consumeEscape: () -> Boolean = { false }
}

/**
 * Docked trailing task page pane beside the main list (`docs/TASK_PAGE_SPEC.md` §2).
 * Extracted into its own composable to keep `DesktopTasksContent` locals compact.
 */
@Composable
internal fun DesktopTaskPaneHost(
    state: OpenTaskEditorState,
    windowWidthDp: Int,
    today: LocalDate,
    now: Instant,
    languageTag: String,
    busy: Boolean,
    error: String?,
    textFlushHolder: DesktopTaskTextFlushHolder,
    onDismiss: () -> Unit,
    onTaskAction: (String) -> Unit,
    extras: DesktopTaskExtras,
    onCommitText: (DesktopPendingTaskText) -> Unit,
    onSubDialogOpenChange: (Boolean) -> Unit,
    openSendBackInitially: Boolean = false,
    onEdit: (DesktopTaskEdit, () -> Unit) -> Unit,
) {
    VerticalDivider()
    DesktopTaskEditor(
        task = state.task,
        conversation = state.conversation,
        today = today,
        now = now,
        languageTag = languageTag,
        busy = busy,
        error = error,
        onDismiss = onDismiss,
        onTaskAction = onTaskAction,
        extras = extras,
        hostMode = DesktopTaskPageHostMode.Pane,
        textFlushHolder = textFlushHolder,
        onCommitText = onCommitText,
        onSubDialogOpenChange = onSubDialogOpenChange,
        openSendBackInitially = openSendBackInitially,
        modifier = Modifier.width(desktopTaskPaneWidthDp(windowWidthDp).dp).fillMaxHeight(),
        onEdit = onEdit,
    )
}
