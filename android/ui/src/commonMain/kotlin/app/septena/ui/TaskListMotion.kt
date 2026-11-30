package app.septena.ui

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

private const val SHIFT_MILLIS = 320
private const val FADE_IN_MILLIS = 200

/**
 * The one motion of a task list: rows, headers and empty states slide together on one curve.
 * Put it on EVERY item that can move. An item without it jumps while its neighbors slide.
 * A row that leaves with no leave motion of its own fades out over `leave.exitMs`.
 * The system "Remove animations" setting turns it off.
 *
 * It also carries the inline-edit dim ([inlineEditDimmed]): pass
 * `dimsForInlineEdit = false` only on the open editor itself.
 */
@Composable
fun LazyItemScope.taskListMotion(dimsForInlineEdit: Boolean = true): Modifier {
    val motion = Modifier.animateItem(
        fadeInSpec = tween(FADE_IN_MILLIS),
        placementSpec = tween(SHIFT_MILLIS, easing = FastOutSlowInEasing),
        // A leave with no cause shown fades over `leave.exitMs` (docs/TASK_LEAVE_MOTION_SPEC.md §4.2).
        fadeOutSpec = tween(LocalCompletionMotion.current.leave.exitMs),
    )
    return if (dimsForInlineEdit) motion.inlineEditDimmed() else motion
}
