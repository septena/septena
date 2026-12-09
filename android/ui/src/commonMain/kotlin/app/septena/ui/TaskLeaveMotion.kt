package app.septena.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt

/**
 * The leave motion (docs/TASK_LEAVE_MOTION_SPEC.md §4, `registry/tokens.json` `motion.leave`).
 * Populated by the host from `RegistryLeaveMotion`; the defaults equal the token values.
 */
data class LeaveMotionConfig(
    val markInMs: Int = 160,
    val holdMs: Int = 700,
    val exitMs: Int = 360,
    val slideDistance: Int = 32,
    val liftScale: Float = 0.96f,
    val deleteExitMs: Int = 220,
    val dissolveMs: Int = 700,
    /** Share of the exit that plays before the slot collapses (`motion.leave.collapseOverlap`). */
    val collapseOverlap: Float = 0.6f,
    /** The system Reduce Motion (Android: animator scale 0): the chip shows, the row only fades (spec §5.6). */
    val reduceMotion: Boolean = false,
)

/** How a leaving row goes (spec §4): the way its destination lies. */
enum class TaskLeaveExit {
    /** Later and Anytime: toward the trailing edge. */
    Forward,
    /** Today: toward the leading edge. */
    Back,
    /** A move between places: scale down and fade, no direction. */
    Lift,
    /** Delete: a short fade and collapse. */
    Delete,
    /** Faded: dissolve in place, then collapse. */
    Dissolve,
    /** Any other leave: fade and collapse. */
    Fade,
}

enum class TaskLeaveChipKind { Today, Anytime, Upcoming, Inbox, Area, Project }

/** The destination chip: the destination's icon (or area emoji) and its label (spec §4.1). */
data class TaskLeaveChip(
    val kind: TaskLeaveChipKind,
    val label: String,
    val emoji: String? = null,
    /** A checklist project draws the dashed checklist ring ([projectIconKind], #1061). */
    val isChecklist: Boolean = false,
)

/**
 * A row pinned in its list while it leaves. [chip] is null for causes with no mark, and when more
 * rows left at once than `leave.batchCap`. [announcement] is set for a leave from another device:
 * TalkBack reads it once.
 */
data class TaskLeaveMark(
    val exit: TaskLeaveExit,
    val exiting: Boolean,
    val chip: TaskLeaveChip? = null,
    val announcement: String? = null,
) {
    companion object {
        /**
         * The mark for a core leave cause (`LeaveCause.wire`) and chip kind (`LeaveChip.Kind.wire`).
         * The one mapping both hosts use, so Android and Windows draw the same leave.
         */
        fun of(
            cause: String,
            exiting: Boolean,
            chipKind: String? = null,
            chipLabel: String? = null,
            chipEmoji: String? = null,
            chipIsChecklist: Boolean = false,
            announcement: String? = null,
        ): TaskLeaveMark {
            val exit = when (cause) {
                "later", "anytime" -> TaskLeaveExit.Forward
                "today" -> TaskLeaveExit.Back
                "moved" -> TaskLeaveExit.Lift
                "deleted" -> TaskLeaveExit.Delete
                "faded", "dismissed" -> TaskLeaveExit.Dissolve
                else -> TaskLeaveExit.Fade
            }
            val kind = when (chipKind) {
                "today" -> TaskLeaveChipKind.Today
                "anytime" -> TaskLeaveChipKind.Anytime
                "upcoming" -> TaskLeaveChipKind.Upcoming
                "inbox" -> TaskLeaveChipKind.Inbox
                "area" -> TaskLeaveChipKind.Area
                "project" -> TaskLeaveChipKind.Project
                else -> null
            }
            val chip = if (kind != null && chipLabel != null) TaskLeaveChip(kind, chipLabel, chipEmoji, chipIsChecklist) else null
            return TaskLeaveMark(exit, exiting, chip, announcement?.takeIf { chip != null })
        }
    }
}

/**
 * The exit of a leaving row: it slides, lifts, fades or dissolves while it collapses, all on
 * the ease-in curve over the cause's duration, so the rows below rise with it. Reduce Motion:
 * a plain fade over `leave.exitMs`, with no slide, scale or animated collapse (spec §5.6).
 */
@Composable
fun Modifier.taskLeaveExit(mark: TaskLeaveMark?): Modifier =
    if (mark == null) this else then(leaveExitModifier(mark))

@Composable
private fun leaveExitModifier(mark: TaskLeaveMark): Modifier {
    val motion = LocalCompletionMotion.current
    val leave = motion.leave
    val reduce = motion.leave.reduceMotion
    val progress = remember { Animatable(0f) }
    val dissolve = remember { Animatable(0f) }
    // The slot's height, apart from the exit: the rows below close the gap on a smooth
    // curve while the row is still on its way out, so exit and collapse read as one move.
    val collapse = remember { Animatable(0f) }
    LaunchedEffect(mark.exiting, mark.exit, reduce) {
        if (!mark.exiting) {
            progress.snapTo(0f)
            dissolve.snapTo(0f)
            collapse.snapTo(0f)
            return@LaunchedEffect
        }
        when {
            reduce -> progress.animateTo(1f, tween(leave.exitMs, easing = LinearEasing))
            mark.exit == TaskLeaveExit.Dissolve -> {
                dissolve.animateTo(1f, tween(leave.dissolveMs, easing = LinearEasing))
                collapse.animateTo(1f, tween(leave.exitMs, easing = FastOutSlowInEasing))
            }
            else -> {
                val exitMs = if (mark.exit == TaskLeaveExit.Delete) leave.deleteExitMs else leave.exitMs
                launch { progress.animateTo(1f, tween(exitMs, easing = FastOutLinearInEasing)) }
                collapse.animateTo(
                    1f,
                    tween(exitMs, delayMillis = (exitMs * leave.collapseOverlap).toInt(), easing = FastOutSlowInEasing),
                )
            }
        }
    }
    val trailing = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1f else 1f
    val slidePx = with(LocalDensity.current) { leave.slideDistance.dp.toPx() }
    return Modifier
        .layout { measurable, constraints ->
            val placeable = measurable.measure(constraints)
            val kept = if (reduce) 1f else 1f - collapse.value
            layout(placeable.width, (placeable.height * kept).roundToInt()) { placeable.placeRelative(0, 0) }
        }
        // Clip only the collapse: a slide may pass the row's sides.
        .drawWithContent {
            clipRect(left = -size.width, right = size.width * 2, top = 0f, bottom = size.height) {
                this@drawWithContent.drawContent()
            }
        }
        .graphicsLayer {
            val p = progress.value
            alpha = if (!reduce && mark.exit == TaskLeaveExit.Dissolve) 1f - dissolve.value else 1f - p
            if (!reduce) {
                when (mark.exit) {
                    TaskLeaveExit.Forward -> translationX = trailing * slidePx * p
                    TaskLeaveExit.Back -> translationX = -trailing * slidePx * p
                    TaskLeaveExit.Lift -> {
                        val scale = 1f - (1f - leave.liftScale) * p
                        scaleX = scale
                        scaleY = scale
                    }
                    else -> Unit
                }
            }
        }
}

/**
 * The row's trailing cluster, with the destination chip drawn over it while the row leaves
 * (spec §4.1). The cluster keeps its layout width, so the title never rewraps. The chip comes in over `leave.markInMs`, travelling the last 6 dp from the side
 * the row will exit toward, and goes back out the same way when Undo keeps the row.
 */
@Composable
fun RowScope.TaskLeaveTrailing(
    mark: TaskLeaveMark?,
    todayTint: Color,
    mutedTint: Color,
    trailing: @Composable () -> Unit,
) {
    val motion = LocalCompletionMotion.current
    val reduce = motion.leave.reduceMotion
    val chip = mark?.chip
    var shown by remember { mutableStateOf(mark?.takeIf { it.chip != null }) }
    if (chip != null) shown = mark
    val markInMs = motion.leave.markInMs
    val travel = with(LocalDensity.current) { 6.dp.roundToPx() }
    val trailingSign = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1 else 1
    // Forward chips come from the leading side; Today chips from the trailing side; lift chips do not travel.
    val from = when (shown?.exit) {
        TaskLeaveExit.Forward -> -travel * trailingSign
        TaskLeaveExit.Back -> travel * trailingSign
        else -> 0
    }.takeUnless { reduce } ?: 0
    // The cluster keeps its place in layout (invisible) while the chip shows, so the title column keeps its
    // width and never rewraps (§4.1). The chip draws over the slot's trailing edge and takes no layout width.
    val clusterAlpha by animateFloatAsState(
        targetValue = if (chip == null) 1f else 0f,
        animationSpec = if (reduce) snap() else tween(markInMs),
        label = "leaveClusterAlpha",
    )
    Box {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier
                .graphicsLayer { alpha = clusterAlpha }
                .then(if (chip != null) Modifier.clearAndSetSemantics { }.then(ConsumeAllPointers) else Modifier),
        ) {
            trailing()
        }
        Box(Modifier.matchParentSize().wrapContentWidth(Alignment.End, unbounded = true)) {
            LeaveChipSlot(chip != null, shown, reduce, markInMs, from, todayTint, mutedTint)
        }
    }
}

/** While the chip shows, the invisible cluster takes no taps: the parent consumes each event first. */
private val ConsumeAllPointers = Modifier.pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) {
            awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() }
        }
    }
}

/**
 * The chip's fade and travel. A plain function, not a RowScope extension, so it calls the
 * scope-free AnimatedVisibility (the RowScope one cannot run inside the Box above).
 */
@Composable
private fun LeaveChipSlot(
    visible: Boolean,
    shown: TaskLeaveMark?,
    reduce: Boolean,
    markInMs: Int,
    from: Int,
    todayTint: Color,
    mutedTint: Color,
) {
    AnimatedVisibility(
        visible = visible,
        enter = if (reduce) fadeIn(snap()) else fadeIn(tween(markInMs)) + slideInHorizontally(tween(markInMs)) { from },
        exit = if (reduce) fadeOut(snap()) else fadeOut(tween(markInMs)) + slideOutHorizontally(tween(markInMs)) { from },
    ) {
        shown?.let { current -> current.chip?.let { LeaveChipView(it, current.announcement, todayTint, mutedTint) } }
    }
}

@Composable
private fun LeaveChipView(chip: TaskLeaveChip, announcement: String?, todayTint: Color, mutedTint: Color) {
    // The destination's tint as the sidebar draws it: Today in its tint, every other list muted.
    val tint = if (chip.kind == TaskLeaveChipKind.Today) todayTint else mutedTint
    val announce = if (announcement != null) {
        Modifier.semantics {
            liveRegion = LiveRegionMode.Polite
            contentDescription = announcement
        }
    } else {
        Modifier
    }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        modifier = announce
            .widthIn(max = 168.dp)
            .background(tint.copy(alpha = 0.12f), RoundedCornerShape(50))
            .padding(horizontal = 7.dp, vertical = 2.dp),
    ) {
        if (chip.emoji != null) {
            Text(text = chip.emoji, fontSize = 11.sp, lineHeight = 14.sp)
        } else {
            SeptenaGlyph(
                kind = when (chip.kind) {
                    TaskLeaveChipKind.Today -> SeptenaIconKind.Today
                    TaskLeaveChipKind.Anytime -> SeptenaIconKind.Anytime
                    TaskLeaveChipKind.Upcoming -> SeptenaIconKind.Upcoming
                    TaskLeaveChipKind.Inbox -> SeptenaIconKind.Inbox
                    TaskLeaveChipKind.Area -> SeptenaIconKind.Area
                    TaskLeaveChipKind.Project -> projectIconKind(chip.isChecklist)
                },
                tint = tint,
                size = 12.dp,
            )
        }
        Text(
            text = chip.label,
            fontSize = 12.sp,
            lineHeight = 15.sp,
            color = tint,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
