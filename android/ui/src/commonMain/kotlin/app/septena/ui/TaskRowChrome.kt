package app.septena.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import kotlin.math.hypot
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.unit.em
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import kotlinx.coroutines.launch
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * Shared leading-grid and card geometry matching iOS `TaskCardMetrics` + `Theme`:
 * one center X (`HeaderLeading + LeadingColumnWidth / 2`) for the Today sun,
 * section icons, area emojis, project rings, and task checkboxes; and one text X
 * (`HeaderLeading + LeadingColumnWidth + IconTextGap`) for the screen title,
 * area/project group headers, and task titles.
 */
object TaskCardMetrics {
    val Margin: Dp = 16.dp
    val ContentInset: Dp = 12.dp
    val HeaderLeading: Dp = Margin + ContentInset
    val LeadingColumnWidth: Dp = 28.dp
    val IconTextGap: Dp = 10.dp
    val Radius: Dp = 14.dp
    val GroupGap: Dp = 10.dp
    val TitleInsetInCard: Dp = ContentInset + LeadingColumnWidth + IconTextGap
}

/** A row's position inside a continuous glass-ish task card (mirrors iOS `TaskCardPosition`). */
enum class TaskCardPosition {
    Solo,
    Top,
    Middle,
    Bottom;

    fun shape(): RoundedCornerShape {
        val top = if (this == Top || this == Solo) TaskCardMetrics.Radius else 0.dp
        val bottom = if (this == Bottom || this == Solo) TaskCardMetrics.Radius else 0.dp
        return RoundedCornerShape(topStart = top, topEnd = top, bottomEnd = bottom, bottomStart = bottom)
    }

    val hasBottomDivider: Boolean get() = this == Top || this == Middle
    val trailingGap: Dp get() = if (this == Bottom || this == Solo) TaskCardMetrics.GroupGap else 0.dp
}

fun cardPosition(index: Int, count: Int): TaskCardPosition = when {
    count <= 1 -> TaskCardPosition.Solo
    index == 0 -> TaskCardPosition.Top
    index == count - 1 -> TaskCardPosition.Bottom
    else -> TaskCardPosition.Middle
}

/** Icon family for list headers, group headers, nav dropdown, and sidebar. */
enum class SeptenaIconKind {
    None,
    Today,
    Inbox,
    Review,
    Agent,
    Upcoming,
    Repeating,
    Anytime,
    Starred,
    Faded,
    Logbook,
    RecentlyDeleted,
    Area,
    Project,
    /** A checklist project (`checklistMode != null`): the dashed checklist ring ([ProjectChecklistGlyph]). */
    ChecklistProject,
    People,
    Settings,
    /** Waiting (`list.waiting`): an hourglass. */
    Waiting,
}

/** Group header shown above a card of related tasks (area, project, Inbox band, agent stage, or Review group). */
data class TaskGroupHeader(
    val key: String,
    val title: String,
    val iconKind: SeptenaIconKind = SeptenaIconKind.None,
    val emoji: String? = null,
    val targetLocationKey: String? = null,
    /** Row count after the title, for a group that can fold. */
    val count: Int? = null,
    /** A second line under the title in secondary ink (Review: `destinations.json` `groups[].detail`). */
    val detail: String? = null,
)

/**
 * Translucent glass-ish card slice matching iOS `TaskCardChrome`: continuous
 * rounded corners on the outer card edges, frosted surface over the canvas &
 * Header Wash, crisp hairline rim, top specular sheen, and inset row dividers.
 */
@Composable
fun TaskCardSlice(
    position: TaskCardPosition,
    isSelected: Boolean,
    isDark: Boolean,
    hasActiveTexture: Boolean,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val shape = position.shape()
    val cardFill = when {
        isSelected -> MaterialTheme.colorScheme.primary.copy(alpha = SELECTION_WASH_ALPHA)
        // A card is `paper` (tokens.json `surface`), the same tone in the scenes and on iPhone.
        isDark -> MaterialTheme.colorScheme.surface.copy(alpha = if (hasActiveTexture) 0.74f else 0.86f)
        else -> MaterialTheme.colorScheme.surface.copy(alpha = if (hasActiveTexture) 0.76f else 0.90f)
    }
    val rimColor = when {
        isSelected -> MaterialTheme.colorScheme.primary.copy(alpha = 0.28f)
        isDark -> Color.White.copy(alpha = if (hasActiveTexture) 0.10f else 0.07f)
        hasActiveTexture -> Color.White.copy(alpha = 0.65f)
        else -> MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.40f)
    }
    val topSheen = if (!isSelected && (position == TaskCardPosition.Top || position == TaskCardPosition.Solo)) {
        Color.White.copy(alpha = if (isDark) 0.12f else 0.72f)
    } else {
        Color.Transparent
    }
    val dividerColor = MaterialTheme.colorScheme.outlineVariant.copy(alpha = if (isDark) 0.34f else 0.45f)

    Box(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = TaskCardMetrics.Margin)
            .padding(bottom = position.trailingGap)
            .clip(shape)
            .background(cardFill, shape)
            .border(width = 0.65.dp, color = rimColor, shape = shape)
            .drawWithContent {
                drawContent()
                if (topSheen.alpha > 0f) {
                    drawLine(
                        color = topSheen,
                        start = Offset(0f, 0.5.dp.toPx()),
                        end = Offset(size.width, 0.5.dp.toPx()),
                        strokeWidth = 0.75.dp.toPx(),
                    )
                }
                if (position.hasBottomDivider && !isSelected) {
                    val y = size.height - 0.35.dp.toPx()
                    drawLine(
                        color = dividerColor,
                        start = Offset(TaskCardMetrics.TitleInsetInCard.toPx(), y),
                        end = Offset(size.width - TaskCardMetrics.ContentInset.toPx(), y),
                        strokeWidth = 0.5.dp.toPx(),
                    )
                }
            },
    ) {
        content()
    }
}

/**
 * Standard completion motion parameters (`registry/tokens.json` `motion.completion`).
 * Populated by the Android host from `RegistryCompletionMotion`; the defaults equal
 * the token values so previews and tests draw the same motion.
 *
 * [popPeakScale] and [markPeakScale] are the overshoot peaks for surfaces that draw
 * the pop as keyframes. The Compose checkbox reaches its peak through the spring, as
 * the Apple checkbox does.
 *
 * [animationsEnabled] is false when the "Completion animations" setting is off or the
 * system turned animations off; then no decorative motion plays.
 */
data class CompletionMotionConfig(
    val fadeOutMs: Int = 350,
    val checkPopMs: Int = 280,
    val pulseRingMs: Int = 400,
    val popFromScale: Float = 0.55f,
    val popPeakScale: Float = 1.14f,
    val markFromScale: Float = 0.25f,
    val markPeakScale: Float = 1.12f,
    val ringFromScale: Float = 0.9f,
    val ringToScale: Float = 1.9f,
    val ringOpacity: Float = 0.55f,
    val animationsEnabled: Boolean = true,
    val cleared: ClearedMotionConfig = ClearedMotionConfig(),
    /** The leave motion (`motion.leave`), with its own Reduce Motion flag. */
    val leave: LeaveMotionConfig = LeaveMotionConfig(),
    /** The agent-reply dot pop and the hand-back slide (`motion.remoteMoment`), with their own Reduce Motion flag. */
    val remoteMoment: RemoteMomentMotionConfig = RemoteMomentMotionConfig(),
)

/**
 * The day-cleared burst (`registry/tokens.json` `motion.cleared`). Populated by the
 * Android host from `RegistryClearedMotion`; the defaults equal the token values.
 * Distances, sizes and the core diameter are in dp. The `minDoneToday` floor is
 * applied by the view model, not by the drawing.
 */
data class ClearedMotionConfig(
    val sparkCount: Int = 40,
    val travelMs: Int = 1100,
    val corePopMs: Int = 400,
    val minDistance: Int = 90,
    val maxDistance: Int = 220,
    val gravity: Int = 40,
    val minSparkSize: Int = 4,
    val maxSparkSize: Int = 10,
    val spinDegrees: Int = 260,
    val coreDiameter: Int = 90,
    val corePeakScale: Float = 1.9f,
    val coreOpacity: Float = 0.9f,
)

val LocalCompletionMotion = staticCompositionLocalOf { CompletionMotionConfig() }

/**
 * The one mark in a row's box (ADR 0068): the faded box wins over the Today sun. The list row,
 * the Review row and the inline foldout all read it here, so a mark never drops when a row opens (#1091).
 */
internal fun TaskListItem.rowBoxMark(
    anatomy: TaskRowAnatomy,
    showTodayIndicator: Boolean,
    showFadedIndicator: Boolean,
): TaskRowPart? =
    anatomy.boxMark(TaskRowPartKind.BoxFaded)?.takeIf { showsFadedMark(showFadedIndicator) }
        ?: anatomy.boxMark(TaskRowPartKind.BoxToday)?.takeIf { showsTodayMark(showTodayIndicator) }

/** What a row draws in and on its checkbox, for a shell outside this module (the inline foldout, #1091). */
class TaskBoxMarks(
    val boxOpacity: Float,
    val dashed: Boolean,
    val cornerDot: Boolean,
    val innerMark: (@Composable () -> Unit)?,
)

/** The same box marks the list row draws for [this] task, read from the registry anatomy. */
@Composable
fun TaskListItem.taskBoxMarks(
    showTodayIndicator: Boolean,
    showFadedIndicator: Boolean,
    todayTint: Color,
    isDark: Boolean,
): TaskBoxMarks {
    val ink = TaskRowInk(
        muted = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.80f),
        todayAccent = todayTint,
        overdueRed = overdueRed(isDark),
    )
    val mark = rowBoxMark(LocalTaskRowAnatomy.current, showTodayIndicator, showFadedIndicator)
    return TaskBoxMarks(
        boxOpacity = mark?.boxOpacity ?: 1f,
        dashed = isProposal && !isCompleted && !isCancelled,
        cornerDot = hasUnreadContext && AgentReads.unread(id, providerSequence),
        innerMark = mark.innerMarkOrNull(ink),
    )
}

/** The glyph a [rowBoxMark] draws inside the empty box, or null when the row has no mark. */
internal fun TaskRowPart?.innerMarkOrNull(ink: TaskRowInk): (@Composable () -> Unit)? {
    val mark = this?.takeIf { it.material != null } ?: return null
    return {
        RegistryIconGlyph(
            material = mark.material,
            tint = ink.token(mark.color).copy(alpha = mark.opacity),
            size = 9.dp,
        )
    }
}

/**
 * Custom iOS-aligned checkbox: slightly smaller (`17.dp`) and calmer, lower-contrast
 * stroke than Material's default Checkbox, optically centered inside
 * [TaskCardMetrics.LeadingColumnWidth]. Plays the canonical `.stamp` pop + outward
 * pulse ring on a live check (`docs/DesignSpec.md` §9).
 */
@Composable
fun SeptenaTaskCheckbox(
    checked: Boolean,
    enabled: Boolean,
    accessibilityLabel: String,
    isDark: Boolean,
    isSelectionCircle: Boolean = false,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
    /** A mark centered inside the empty box (the Today sun, ADR 0068); hidden once checked. */
    innerMark: (@Composable () -> Unit)? = null,
    /** Alpha of the empty box outline (the faded box, registry `boxOpacity`); the checked box stays full. */
    boxOpacity: Float = 1f,
    /** An agent proposal: the empty box outline is dashed (tokens.json `checkbox`). */
    dashed: Boolean = false,
    /** Unread agent context on a committed task: the haloed corner dot (docs/TASK_ROW_LANGUAGE_SPEC.md §3.1). */
    cornerDot: Boolean = false,
    /** Set when an agent just replied: the corner dot pops in ([UnreadCornerDot]). */
    cornerDotPoppedAt: RemoteMomentMark? = null,
    /**
     * The task id, for the accept motion ([ProposalAcceptMotion]): when this box was dashed and now
     * is not, the dashes close into a solid line. Null for a box that is never a proposal.
     */
    proposalId: String? = null,
    /** False for a done or cancelled task: its box never plays the accept close. */
    isOpen: Boolean = !checked,
) {
    val motion = LocalCompletionMotion.current
    val anatomy = LocalTaskRowAnatomy.current
    // The accept close: 0 is the dashed box, 1 the solid one. Reduce Motion turns it solid at once.
    val close = proposalId?.let { ProposalAcceptMotion.observe(it, dashed, isOpen, anatomy.acceptCloseMs) }
    val closeProgress = remember { Animatable(1f) }
    var playedClose by remember { mutableStateOf<ProposalAcceptMotion.Close?>(null) }
    LaunchedEffect(close) {
        if (close == null || motion.leave.reduceMotion) {
            closeProgress.snapTo(1f)
            playedClose = close
            return@LaunchedEffect
        }
        val total = anatomy.acceptCloseMs
        val elapsed = close.elapsedMs.coerceIn(0L, total.toLong()).toInt()
        closeProgress.snapTo(elapsed.toFloat() / total)
        playedClose = close
        val curve = anatomy.acceptCloseCurve
        val easing = if (curve.size == 4) CubicBezierEasing(curve[0], curve[1], curve[2], curve[3]) else FastOutSlowInEasing
        closeProgress.animateTo(1f, tween(durationMillis = (total - elapsed).coerceAtLeast(1), easing = easing))
    }
    val fillColor = MaterialTheme.colorScheme.primary
    val checkColor = MaterialTheme.colorScheme.onPrimary
    val strokeColor = MaterialTheme.colorScheme.onSurface.copy(
        alpha = when {
            !enabled && !checked -> 0.16f
            isDark -> 0.34f
            else -> 0.28f
        },
    )
    val fillScale by animateFloatAsState(
        targetValue = if (checked) 1f else motion.popFromScale,
        animationSpec = if (!motion.animationsEnabled) {
            snap()
        } else if (checked) {
            spring(dampingRatio = 0.55f, stiffness = Spring.StiffnessMedium)
        } else {
            tween(durationMillis = (motion.checkPopMs * 0.7f).toInt().coerceAtLeast(100))
        },
        label = "checkboxFillScale",
    )
    // The check mark pops from its own, smaller scale (Apple `markFromScale`).
    val markScale by animateFloatAsState(
        targetValue = if (checked) 1f else motion.markFromScale,
        animationSpec = if (!motion.animationsEnabled) {
            snap()
        } else if (checked) {
            spring(dampingRatio = 0.55f, stiffness = Spring.StiffnessMedium)
        } else {
            tween(durationMillis = (motion.checkPopMs * 0.7f).toInt().coerceAtLeast(100))
        },
        label = "checkboxMarkScale",
    )
    val fillAlpha by animateFloatAsState(
        targetValue = if (checked) 1f else 0f,
        animationSpec = if (!motion.animationsEnabled) snap() else tween(durationMillis = 160),
        label = "checkboxFillAlpha",
    )
    val ringScale = remember { Animatable(1f) }
    val ringAlpha = remember { Animatable(0f) }
    var wasChecked by remember { mutableStateOf(checked) }
    LaunchedEffect(checked, motion.animationsEnabled, isSelectionCircle) {
        val becameChecked = !wasChecked && checked
        wasChecked = checked
        if (becameChecked && motion.animationsEnabled && !isSelectionCircle) {
            ringScale.snapTo(motion.ringFromScale)
            ringAlpha.snapTo(motion.ringOpacity)
            launch {
                ringScale.animateTo(
                    targetValue = motion.ringToScale,
                    animationSpec = tween(durationMillis = motion.pulseRingMs, easing = FastOutSlowInEasing),
                )
            }
            launch {
                ringAlpha.animateTo(
                    targetValue = 0f,
                    animationSpec = tween(durationMillis = motion.pulseRingMs, easing = FastOutSlowInEasing),
                )
            }
        } else if (!checked) {
            ringScale.snapTo(1f)
            ringAlpha.snapTo(0f)
        }
    }

    val interactionSource = remember { MutableInteractionSource() }
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .width(TaskCardMetrics.LeadingColumnWidth)
            .height(30.dp)
            .semantics { contentDescription = accessibilityLabel }
            .clickable(
                enabled = enabled,
                role = Role.Checkbox,
                interactionSource = interactionSource,
                indication = null,
                onClick = onToggle,
            ),
    ) {
        Canvas(modifier = Modifier.size(17.dp)) {
            val strokePx = 1.35.dp.toPx()
            val inset = strokePx / 2f
            val boxSize = Size(size.width - strokePx, size.height - strokePx)
            val corner = CornerRadius(4.5.dp.toPx(), 4.5.dp.toPx())
            if (ringAlpha.value > 0.01f && !isSelectionCircle) {
                scale(scale = ringScale.value) {
                    drawRoundRect(
                        color = fillColor.copy(alpha = ringAlpha.value),
                        topLeft = Offset(inset, inset),
                        size = boxSize,
                        cornerRadius = corner,
                        style = Stroke(width = 1.5.dp.toPx()),
                    )
                }
            }
            if (isSelectionCircle) {
                val radius = (size.minDimension - strokePx) / 2f
                val center = Offset(size.width / 2f, size.height / 2f)
                if (fillAlpha < 0.99f) {
                    drawCircle(
                        color = strokeColor.copy(alpha = strokeColor.alpha * (1f - fillAlpha)),
                        radius = radius,
                        center = center,
                        style = Stroke(width = strokePx),
                    )
                }
                if (fillAlpha > 0.01f) {
                    scale(scale = fillScale) {
                        drawCircle(color = fillColor.copy(alpha = fillAlpha), radius = size.minDimension / 2f, center = center)
                    }
                }
            } else {
                if (fillAlpha < 0.99f) {
                    // row-mark: taskRow.box.open, taskRow.box.proposal, taskRow.box.faded
                    // Dashed for a proposal; after an accept the gap shrinks to 0 (the dash grows by as much).
                    val progress = when {
                        dashed -> 0f
                        close != null && playedClose !== close && !motion.leave.reduceMotion -> 0f
                        else -> closeProgress.value
                    }
                    val dash = if (progress < 1f && anatomy.proposalDash > 0f && anatomy.proposalGap > 0f) {
                        val gapPx = anatomy.proposalGap.dp.toPx()
                        PathEffect.dashPathEffect(floatArrayOf(anatomy.proposalDash.dp.toPx() + gapPx * progress, gapPx * (1f - progress)))
                    } else {
                        null
                    }
                    drawRoundRect(
                        color = strokeColor.copy(alpha = strokeColor.alpha * boxOpacity * (1f - fillAlpha)),
                        topLeft = Offset(inset, inset),
                        size = boxSize,
                        cornerRadius = corner,
                        style = Stroke(width = strokePx, pathEffect = dash),
                    )
                }
                // row-mark: taskRow.box.done
                if (fillAlpha > 0.01f) {
                    scale(scale = fillScale) {
                        drawRoundRect(color = fillColor.copy(alpha = fillAlpha), cornerRadius = corner)
                    }
                }
            }
            if (fillAlpha > 0.05f) {
                scale(scale = markScale) {
                    val checkPath = Path().apply {
                        moveTo(size.width * 0.26f, size.height * 0.52f)
                        lineTo(size.width * 0.43f, size.height * 0.69f)
                        lineTo(size.width * 0.75f, size.height * 0.33f)
                    }
                    drawPath(
                        path = checkPath,
                        color = checkColor.copy(alpha = fillAlpha),
                        style = Stroke(width = 1.8.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round),
                    )
                }
            }
        }
        // row-mark: taskRow.box.today (innerMark), taskRow.box.unread
        if (innerMark != null && !checked) innerMark()
        if (cornerDot && !checked && !isSelectionCircle) UnreadCornerDot(poppedAt = cornerDotPoppedAt)
    }
}

/**
 * Section/Area/Project group header aligned to the shared leading grid:
 * icon/emoji centers over task checkboxes; larger semibold title starts at the
 * exact task-title X (mirrors iOS `groupHeaderBody` + `sectionGroupHeaderTitleStyle`).
 * A header with [isExpanded] folds its group instead of opening a list.
 */
@Composable
fun TaskGroupHeaderRow(
    header: TaskGroupHeader,
    modifier: Modifier = Modifier,
    isExpanded: Boolean? = null,
    onClick: (() -> Unit)? = null,
    /** Draws the leading glyph in place of [TaskGroupHeader.iconKind] (the Inbox zero motion). */
    leading: (@Composable () -> Unit)? = null,
) {
    val clickableModifier = if (onClick != null) {
        Modifier
            .clickable(onClick = onClick)
            .semantics {
                when (isExpanded) {
                    true -> collapse { onClick(); true }
                    false -> expand { onClick(); true }
                    null -> Unit
                }
            }
    } else {
        Modifier
    }
    Row(
        // A header with a subtitle keeps its glyph on the title line.
        verticalAlignment = if (header.detail.isNullOrBlank()) Alignment.CenterVertically else Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(TaskCardMetrics.IconTextGap),
        modifier = modifier
            .fillMaxWidth()
            .then(clickableModifier)
            .padding(
                start = TaskCardMetrics.HeaderLeading,
                end = TaskCardMetrics.Margin,
                top = 18.dp,
                bottom = 7.dp,
            ),
    ) {
        val hasLeadingGlyph = leading != null || header.emoji != null || header.iconKind != SeptenaIconKind.None
        if (hasLeadingGlyph) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.width(TaskCardMetrics.LeadingColumnWidth),
            ) {
                if (leading != null) {
                    leading()
                } else if (header.emoji != null) {
                    Text(
                        text = header.emoji,
                        fontSize = 18.sp,
                        lineHeight = 20.sp,
                    )
                } else {
                    SeptenaGlyph(
                        kind = header.iconKind,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        size = if (header.iconKind.isProject) 16.dp else 18.dp,
                    )
                }
            }
        }
        Column(modifier = Modifier.weight(1f)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                Text(
                    text = header.title,
                    fontSize = 18.sp,
                    lineHeight = 22.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                header.count?.let { count ->
                    Text(
                        text = count.toString(),
                        fontSize = 15.sp,
                        lineHeight = 22.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (onClick != null) {
                    val chevronTint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.55f)
                    if (isExpanded == true) {
                        ChevronDownGlyph(tint = chevronTint, size = 13.dp)
                    } else {
                        ChevronRightGlyph(tint = chevronTint, size = 13.dp)
                    }
                }
            }
            header.detail?.takeIf(String::isNotBlank)?.let { detail ->
                Text(
                    text = detail,
                    fontSize = 14.sp,
                    lineHeight = 19.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/**
 * Canonical iOS-aligned task row inside a glass-ish card slice:
 * - Leading checkbox centered vertically with the title line on the shared grid.
 * - Full iOS trailing metadata order: Today/Faded pill -> Deadline/Date ->
 *   Checklist `done/total` -> Reminder bell+time -> Repeat -> Gold Star ->
 *   Notes -> Attachment -> Dialogue-with-sparkles agent provenance -> subtle `⋮`.
 * - Quiet second line aligned to the title X for subtitle (project/area) and
 *   compact outlined tag pills so titles never crush on narrow phones.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TaskCardRow(
    task: TaskListItem,
    position: TaskCardPosition,
    completeTitle: String,
    canComplete: Boolean,
    todayTitle: String,
    todayTint: Color,
    fadedTitle: String,
    showTodayIndicator: Boolean,
    showFadedIndicator: Boolean,
    isDark: Boolean,
    hasActiveTexture: Boolean,
    onComplete: (String) -> Unit,
    onOpenTask: (String) -> Unit,
    rowMenuGroups: List<List<TaskRowMenuAction>>,
    rowMenuAccessibilityLabel: String,
    selection: TaskSelection,
    onTaskAction: (String, String) -> Unit,
    dropModifier: Modifier = Modifier,
    canReorder: Boolean = false,
    orderedDragIds: List<String> = emptyList(),
    /** Opens the list the subtitle names ([TaskListItem.subtitleTargetKey]). Null keeps it plain text. */
    onOpenSubtitle: ((String) -> Unit)? = null,
) {
    // The row draws its parts from the registry anatomy (surfaces.json `taskRow`, ADR 0068).
    val anatomy = LocalTaskRowAnatomy.current
    // One mark in the box (ADR 0068): the faded box wins over the Today sun. The sun
    // hides when the red Today deadline shows (#854).
    val boxMark = task.rowBoxMark(anatomy, showTodayIndicator, showFadedIndicator)
    var menuExpanded by remember(task.id) { mutableStateOf(false) }
    val selecting = selection.isActive
    val selected = task.id in selection.selectedIds
    val highlighted = selection.isHighlighted(task.id)
    val reorderDrag = LocalTaskReorderDrag.current
    val isBeingDragged = reorderDrag != null && reorderDrag.isDragging && task.id in reorderDrag.draggedIds
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.80f)
    val overdueRed = app.septena.ui.overdueRed(isDark)
    val ink = TaskRowInk(muted = mutedInk, todayAccent = todayTint, overdueRed = overdueRed)
    val showSubtitleLine = task.subtitle != null || task.assigneeName != null || task.waitingText != null || task.trackedNote != null || task.trackedLinkUrl != null || task.tagNames.isNotEmpty()
    val hasLeadingSlot = selecting || canComplete || task.isCompleted

    val motion = LocalCompletionMotion.current
    val rowAlpha by animateFloatAsState(
        targetValue = when {
            task.isFadingOut -> 0f
            isBeingDragged -> 0.32f
            else -> task.opacity
        },
        animationSpec = if (!motion.animationsEnabled) {
            snap()
        } else {
            tween(durationMillis = if (task.isFadingOut) motion.fadeOutMs else 150)
        },
        label = "taskRowAlpha",
    )

    // The system swipe (ADR 0083): Material's SwipeToDismissBox, slots from the registry.
    // A leaving or dragged row does not swipe.
    TaskRowSwipeBox(
        position = position,
        enabled = task.leave == null && !isBeingDragged && selection.enabled,
        isSelected = highlighted,
        isDark = isDark,
        onAction = { actionId -> onTaskAction(task.id, actionId) },
        modifier = dropModifier,
    ) {
        TaskCardSlice(
            position = position,
            isSelected = highlighted,
            isDark = isDark,
            hasActiveTexture = hasActiveTexture,
            modifier = Modifier.alpha(if (task.isFadingOut) rowAlpha else 1f).taskLeaveExit(task.leave),
        ) {
            Box {
                // A leaving row is not selectable and opens nothing (docs/TASK_LEAVE_MOTION_SPEC.md §5.5).
                val rowInteraction = if (task.leave != null) {
                    Modifier
                } else if (canReorder && reorderDrag != null) {
                    Modifier.draggableTaskRow(
                        taskId = task.id,
                        taskTitle = task.title,
                        selection = selection,
                        orderedDragIds = orderedDragIds,
                        drag = reorderDrag,
                        onOpen = onOpenTask,
                        onMenu = { if (rowMenuGroups.isNotEmpty()) menuExpanded = true },
                    )
                } else {
                    Modifier.selectableTaskRow(
                        taskId = task.id,
                        selection = selection,
                        onOpen = onOpenTask,
                        onMenu = { if (rowMenuGroups.isNotEmpty()) menuExpanded = true },
                    )
                }
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .alpha(if (task.isFadingOut) 1f else rowAlpha)
                        .then(rowInteraction)
                        .padding(
                            horizontal = TaskCardMetrics.ContentInset,
                            vertical = 10.dp,
                        ),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (hasLeadingSlot) {
                            if (selecting) {
                                SeptenaTaskCheckbox(
                                    checked = selected,
                                    enabled = true,
                                    accessibilityLabel = selection.toggleLabel,
                                    isDark = isDark,
                                    isSelectionCircle = true,
                                    onToggle = { selection.onToggle(task.id) },
                                )
                            } else {
                                SeptenaTaskCheckbox(
                                    checked = task.isCompleted,
                                    enabled = canComplete && task.leave == null && (!task.isCompleted || task.isSettling),
                                    accessibilityLabel = completeTitle,
                                    isDark = isDark,
                                    onToggle = { if (!task.isCompleted || task.isSettling) onComplete(task.id) },
                                    boxOpacity = boxMark?.boxOpacity ?: 1f,
                                    dashed = task.isProposal && !task.isCompleted && !task.isCancelled,
                                    cornerDot = task.hasUnreadContext && AgentReads.unread(task.id, task.providerSequence),
                                    cornerDotPoppedAt = task.agentRepliedAt,
                                    proposalId = task.id.takeIf { task.leave == null },
                                    isOpen = !task.isCompleted && !task.isCancelled,
                                    innerMark = boxMark.innerMarkOrNull(ink),
                                )
                            }
                            Spacer(modifier = Modifier.width(TaskCardMetrics.IconTextGap))
                        }

                        // Notes glyph sits inline at the end of the title's last line
                        // (`taskRow.titleEnd`), never at the right edge. Skip AnnotatedString
                        // + InlineTextContent map allocation on the common path (`!task.hasNotes`).
                        val titleStyle = MaterialTheme.typography.bodyLarge.copy(
                            fontSize = 16.sp,
                            lineHeight = 21.sp,
                            // A cancelled row strikes its title while it settles (docs/TASK_LEAVE_MOTION_SPEC.md §4).
                            textDecoration = if (task.isCompleted || (task.isCancelled && task.isSettling)) {
                                TextDecoration.LineThrough
                            } else {
                                TextDecoration.None
                            },
                        )
                        val titleColor = when {
                            // A done title and a faded title (`titleTone: secondary`) draw the secondary ink
                            // (`onSurfaceVariant`, tokens.json `ink.secondary`), as on Apple.
                            task.isCompleted -> MaterialTheme.colorScheme.onSurfaceVariant
                            boxMark?.titleTone == TITLE_TONE_SECONDARY -> MaterialTheme.colorScheme.onSurfaceVariant
                            else -> MaterialTheme.colorScheme.onSurface
                        }
                        val titleEnd = if (task.hasNotes) {
                            anatomy.titleEnd.filter { it.kind == TaskRowPartKind.Notes }
                        } else {
                            emptyList()
                        }
                        if (titleEnd.isEmpty()) {
                            Text(
                                text = task.title,
                                style = titleStyle,
                                color = titleColor,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                        } else {
                            val titleText = buildAnnotatedString {
                                append(task.title)
                                titleEnd.forEach { part ->
                                    appendInlineContent(part.kind.name, alternateText = " ")
                                }
                            }
                            val titleInline = titleEnd.associate { part ->
                                part.kind.name to InlineTextContent(
                                    Placeholder(
                                        width = 1.2.em,
                                        height = 1.em,
                                        placeholderVerticalAlign = PlaceholderVerticalAlign.Center,
                                    ),
                                ) {
                                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.CenterEnd) {
                                        RegistryIconGlyph(
                                            material = part.material,
                                            tint = ink.token(part.color),
                                            size = 11.dp,
                                        )
                                    }
                                }
                            }
                            Text(
                                text = titleText,
                                inlineContent = titleInline,
                                style = titleStyle,
                                color = titleColor,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                        }

                        // Trailing cluster in registry order (`taskRow.trailing`); the row menu lives on long-press.
                        // A leaving row shows its destination chip in its place (docs/TASK_LEAVE_MOTION_SPEC.md §4.1).
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(start = 8.dp),
                        ) {
                            TaskLeaveTrailing(mark = task.leave, todayTint = todayTint, mutedTint = mutedInk) {
                                anatomy.trailing.forEach { part ->
                                    if (part.kind !in TaskRowPartKind.secondLine) {
                                        TaskRowTrailingItem(
                                            part = part,
                                            task = task,
                                            ink = ink,
                                            isDark = isDark,
                                        )
                                    }
                                }
                            }
                        }
                    }

                    if (showSubtitleLine) {
                        val startPad = if (hasLeadingSlot) {
                            TaskCardMetrics.LeadingColumnWidth + TaskCardMetrics.IconTextGap
                        } else {
                            0.dp
                        }
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(start = startPad, top = 3.dp),
                        ) {
                            task.subtitle?.let { sub ->
                                // The area / project name is its own target: it opens that list,
                                // the rest of the row opens the task (#842). Off while selecting.
                                val subtitleTarget = task.subtitleTargetKey
                                val openSubtitle = if (subtitleTarget != null && onOpenSubtitle != null && !selecting) {
                                    Modifier.clickable(role = Role.Button) { onOpenSubtitle(subtitleTarget) }
                                } else {
                                    Modifier
                                }
                                Text(
                                    text = sub,
                                    fontSize = 12.5.sp,
                                    lineHeight = 16.sp,
                                    color = mutedInk,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.align(Alignment.CenterVertically).then(openSubtitle),
                                )
                            }
                            // Tracked, its link, waiting, assignee, tags and the filing pill: registry order, on this meta line.
                            anatomy.trailing.forEach { part ->
                                when (part.kind) {
                                    TaskRowPartKind.Tracked, TaskRowPartKind.TrackedLink -> {
                                        Box(modifier = Modifier.align(Alignment.CenterVertically)) {
                                            TaskRowTrackedItem(part, task, ink, isDark, selecting)
                                        }
                                    }
                                    TaskRowPartKind.Waiting, TaskRowPartKind.Assignee -> {
                                        val text = if (part.kind == TaskRowPartKind.Waiting) task.waitingText else task.assigneeName
                                        if (text != null) {
                                            Box(modifier = Modifier.align(Alignment.CenterVertically)) {
                                                TaskRowPillItem(part, text, iconTint = ink.token(part.color), isDark = isDark)
                                            }
                                        }
                                    }
                                    TaskRowPartKind.Tags -> {
                                        val visibleTags = task.tagNames.take(2)
                                        val overflowCount = (task.tagNames.size - visibleTags.size).coerceAtLeast(0)
                                        visibleTags.forEach { tag ->
                                            TagOutlineChip(text = tag, tint = mutedInk)
                                        }
                                        // The +N count is a count: mono.
                                        if (overflowCount > 0) {
                                            Text(
                                                text = "+$overflowCount",
                                                style = taskRowMetaStyle(TaskRowFace.Mono, fontSize = 11.sp, lineHeight = 14.sp),
                                                color = mutedInk,
                                                modifier = Modifier.align(Alignment.CenterVertically),
                                            )
                                        }
                                    }
                                    // Every other part draws in the trailing cluster, not on this line.
                                    else -> Unit
                                }
                            }
                        }
                    }
                }

                if (rowMenuGroups.isNotEmpty() && (!selecting || selection.longPressOpensMenu)) {
                    TaskRowContextMenu(
                        expanded = menuExpanded,
                        onDismissRequest = { menuExpanded = false },
                        isDark = isDark,
                        rowMenuGroups = rowMenuGroups,
                        task = task,
                        selection = selection,
                        accessibilityLabel = rowMenuAccessibilityLabel,
                        onTaskAction = onTaskAction,
                    )
                }
            }
        }
    }
}

@Composable
private fun Modifier.draggableTaskRow(
    taskId: String,
    taskTitle: String,
    selection: TaskSelection,
    orderedDragIds: List<String>,
    drag: TaskReorderDragState,
    onOpen: (String) -> Unit,
    onMenu: () -> Unit,
): Modifier {
    // While an inline editor is open the row is dimmed and a tap only folds it (InlineEditDim.kt).
    if (LocalInlineEditDim.current.isActive) return this
    val density = LocalDensity.current.density
    val dragSlopPx = with(LocalDensity.current) { 10.dp.toPx() }
    val haptics = LocalTaskHaptics.current
    // Plain non-snapshot holder so onGloballyPositioned during scroll never
    // triggers Compose snapshot invalidations on every visible row.
    val rowOriginRef = remember(taskId) { RowOriginHolder() }
    val keyFocus = remember { FocusRequester() }
    // Drag over a new drop target: selection (docs/HAPTICS_SPEC.md §2).
    val hapticTick: () -> Unit = { haptics?.selection() }
    val dragIds = if (selection.isActive && taskId in selection.selectedIds && orderedDragIds.isNotEmpty()) {
        orderedDragIds
    } else {
        listOf(taskId)
    }

    return this
        .focusRequester(keyFocus)
        .onPreviewKeyEvent { event ->
            if (event.type == KeyEventType.KeyDown && event.key == Key.Enter && !selection.isActive) {
                onOpen(taskId)
                true
            } else {
                false
            }
        }
        .onGloballyPositioned { coords -> rowOriginRef.origin = coords.positionInRoot() }
        .pointerInput(taskId, taskTitle, selection.isActive, dragIds, drag) {
            val touchSlop = viewConfiguration.touchSlop
            val longPressTimeout = viewConfiguration.longPressTimeoutMillis
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                val downPos = down.position
                val isMouse = down.type == PointerType.Mouse
                var longPressed = false
                var dragging = false
                var dragStartPos = downPos

                // Phase 1: wait for long-press timeout; vertical touch scroll wins immediately on movement,
                // while a mouse drag starts immediately once the pointer moves past touchSlop.
                val beforeLongPress = withTimeoutOrNull(longPressTimeout) {
                    while (true) {
                        val event = awaitPointerEvent()
                        val change = event.changes.firstOrNull { it.id == down.id } ?: return@withTimeoutOrNull "cancel"
                        if (!change.pressed) return@withTimeoutOrNull "tap"
                        if (hypot(change.position.x - downPos.x, change.position.y - downPos.y) > touchSlop) {
                            if (isMouse) {
                                dragStartPos = change.position
                                change.consume()
                                return@withTimeoutOrNull "mouse-drag"
                            }
                            return@withTimeoutOrNull "scroll"
                        }
                    }
                }
                when (beforeLongPress) {
                    "tap" -> {
                        if (isMouse) runCatching { keyFocus.requestFocus() }
                        selection.rowTapped(taskId, isMouse, onOpen)
                        return@awaitEachGesture
                    }
                    "scroll", "cancel" -> return@awaitEachGesture
                    "mouse-drag" -> {
                        dragging = true
                        drag.beginDrag(
                            ids = dragIds,
                            primaryTitle = taskTitle,
                            location = rowOriginRef.origin + dragStartPos,
                            density = density,
                            onHapticTick = hapticTick,
                        )
                    }
                    null -> {
                        // Long-press timeout elapsed while pointer held stationary!
                        longPressed = true
                        haptics?.press()
                    }
                }

                // Phase 2: drag active (mouse) or held past long-press (touch/mouse).
                try {
                    while (longPressed || dragging) {
                        val event = awaitPointerEvent()
                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                        if (!change.pressed) {
                            if (dragging) {
                                change.consume()
                                drag.endDrag(rowOriginRef.origin + change.position, density)
                            } else {
                                if (selection.isActive && !selection.longPressOpensMenu) selection.onToggle(taskId) else onMenu()
                            }
                            break
                        }
                        val moved = hypot(change.position.x - downPos.x, change.position.y - downPos.y)
                        if (!dragging && moved >= dragSlopPx) {
                            dragging = true
                            drag.beginDrag(
                                ids = dragIds,
                                primaryTitle = taskTitle,
                                location = rowOriginRef.origin + change.position,
                                density = density,
                                onHapticTick = hapticTick,
                            )
                        }
                        if (dragging) {
                            change.consume()
                            drag.updateDrag(rowOriginRef.origin + change.position, density, hapticTick)
                        }
                    }
                } finally {
                    if (dragging && drag.isDragging) drag.cancel()
                }
            }
        }
}

private class RowOriginHolder {
    var origin: Offset = Offset.Zero
}

@Composable
private fun TagOutlineChip(text: String, tint: Color) {
    Box(
        modifier = Modifier
            .border(0.75.dp, tint.copy(alpha = 0.35f), CircleShape)
            .padding(horizontal = 6.dp, vertical = 1.dp),
    ) {
        Text(
            text = text,
            fontSize = 11.sp,
            lineHeight = 14.sp,
            color = tint,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * The row menu of [task]. It targets the selection when the row is in a selection of two
 * or more (iOS `SelectionActionTarget.resolve`, #1120), else the row only.
 */
@Composable
private fun TaskRowContextMenu(
    expanded: Boolean,
    onDismissRequest: () -> Unit,
    isDark: Boolean,
    rowMenuGroups: List<List<TaskRowMenuAction>>,
    task: TaskListItem,
    selection: TaskSelection,
    accessibilityLabel: String,
    onTaskAction: (String, String) -> Unit,
) {
    val targetIds = selection.menuTarget(task.id)
    val selectionGroups = selection.selectionMenuGroups
    if (targetIds != null && selectionGroups != null) {
        val selected = selection.selectedTasks
        SeptenaContextMenu(
            expanded = expanded,
            onDismissRequest = onDismissRequest,
            isDark = isDark,
            groups = selectionGroups,
            task = task,
            accessibilityLabel = accessibilityLabel,
            onAction = { actionId -> selection.onSelectionAction(targetIds, actionId) },
            // An action shows when it applies to one selected task at least (Got It Back: one waits).
            appliesTo = { action -> selected.isEmpty() || selected.any(action::appliesTo) },
            // Unstar only when every selected task is starred (iOS).
            isStarred = selected.isNotEmpty() && selected.all { it.isStarred },
            // Move opens the list picker for the selection: the submenu files one task.
            opensMoveSubmenu = false,
        )
    } else {
        SeptenaContextMenu(
            expanded = expanded,
            onDismissRequest = onDismissRequest,
            isDark = isDark,
            groups = rowMenuGroups,
            task = task,
            accessibilityLabel = accessibilityLabel,
            onAction = { actionId -> onTaskAction(task.id, actionId) },
        )
    }
}

/**
 * iOS-style floating context menu (`UIContextMenu`): wider (`248.dp`), compact
 * `38.dp` rows, `14.dp` rounded glass-ish container, recessed `6.dp` section
 * separators, hairline inner dividers, and trailing icons on every action.
 * [task] null: a menu that targets no task (the sidebar's area and project menus);
 * every action shows and Move ▸ opens like any other submenu.
 */
@Composable
fun SeptenaContextMenu(
    expanded: Boolean,
    onDismissRequest: () -> Unit,
    isDark: Boolean,
    groups: List<List<TaskRowMenuAction>>,
    task: TaskListItem?,
    accessibilityLabel: String,
    onAction: (String) -> Unit,
    /** Which actions show; the default reads [task] alone. */
    appliesTo: (TaskRowMenuAction) -> Boolean = { task == null || it.appliesTo(task) },
    /** Star or Unstar, and the filled star glyph. */
    isStarred: Boolean = task?.isStarred == true,
    /** False: Move… runs its action instead of opening the destinations submenu. */
    opensMoveSubmenu: Boolean = true,
) {
    val menuBg = if (isDark) {
        MaterialTheme.colorScheme.surfaceContainerHigh
    } else {
        Color(0xF7FFFFFF)
    }
    val separatorBand = if (isDark) {
        Color.Black.copy(alpha = 0.28f)
    } else {
        MaterialTheme.colorScheme.onSurface.copy(alpha = 0.06f)
    }
    val rowDivider = MaterialTheme.colorScheme.outlineVariant.copy(alpha = if (isDark) 0.32f else 0.42f)
    val destructiveRed = overdueRed(isDark)

    val moveMenu = LocalTaskMoveMenu.current?.takeIf { opensMoveSubmenu && task != null }
    // Move ▸, Set ▸ and More ▸ open in place: the menu shows the submenu with a back row
    // (Compose has no nested menu). Null: the first level.
    var showingMove by remember { mutableStateOf(false) }
    var openSubmenu by remember { mutableStateOf<TaskRowMenuAction?>(null) }
    LaunchedEffect(expanded) {
        if (!expanded) {
            showingMove = false
            openSubmenu = null
        }
    }
    val ink = MaterialTheme.colorScheme.onSurface
    val iconTint = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.85f)

    @Composable
    fun band() = Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(6.dp)
            .background(separatorBand),
    )

    @Composable
    fun menuRow(label: String, color: Color, onClick: () -> Unit, trailing: (@Composable () -> Unit)?) = Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 9.dp),
    ) {
        Text(
            text = label,
            fontSize = 15.5.sp,
            lineHeight = 20.sp,
            color = color,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (trailing != null) {
            Spacer(modifier = Modifier.width(12.dp))
            Box(contentAlignment = Alignment.Center, modifier = Modifier.size(20.dp)) { trailing() }
        }
    }

    @Composable
    fun actionRows(group: List<TaskRowMenuAction>) {
        group.forEachIndexed { itemIndex, action ->
            if (itemIndex > 0) {
                HorizontalDivider(thickness = 0.5.dp, color = rowDivider)
            }
            val filing = task?.filingSuggestion?.takeIf { action.needsFilingSuggestion }
            val opensMove = action.moveSubmenuTitle != null && moveMenu != null
            val opensSubmenu = action.submenu != null
            val label = when {
                filing != null -> filingSuggestionLabel(filing.title)
                opensMove -> action.moveSubmenuTitle.orEmpty()
                action.selectedTitle != null || action.unselectedTitle != null ->
                    if (isStarred) action.selectedTitle ?: action.title
                    else action.unselectedTitle ?: action.title
                else -> action.title
            }
            val rowInk = if (action.isDestructive) destructiveRed else ink
            val rowIconTint = if (action.isDestructive) destructiveRed else iconTint
            menuRow(
                label,
                rowInk,
                onClick = {
                    when {
                        opensMove -> showingMove = true
                        opensSubmenu -> openSubmenu = action
                        else -> {
                            onDismissRequest()
                            onAction(action.id)
                        }
                    }
                },
                trailing = when {
                    opensMove || opensSubmenu -> { { ChevronRightGlyph(tint = rowIconTint, size = 14.dp) } }
                    filing != null -> { { RegistryIconGlyph(material = filing.arrowMaterial, tint = rowIconTint, size = 15.dp) } }
                    action.icon != TaskMenuActionIcon.None -> {
                        {
                            TaskMenuActionGlyph(
                                icon = action.icon,
                                tint = rowIconTint,
                                isStarFilled = isStarred,
                                size = 17.dp,
                            )
                        }
                    }
                    else -> null
                },
            )
        }
    }

    DropdownMenu(
        expanded = expanded,
        onDismissRequest = onDismissRequest,
        shape = RoundedCornerShape(14.dp),
        containerColor = menuBg,
        tonalElevation = 0.dp,
        shadowElevation = 10.dp,
        modifier = Modifier
            .width(248.dp)
            .semantics { contentDescription = accessibilityLabel },
    ) {
        val shown = groups
            .map { group -> group.filter(appliesTo) }
            .filter { it.isNotEmpty() }
        val moveAction = shown.flatten().firstOrNull { it.moveSubmenuTitle != null }
        if (showingMove && moveMenu != null && moveAction != null && task != null) {
            // The Move submenu (docs/TASK_ROW_MENU_SPEC.md): sections, Inbox, areas and
            // top-level projects, then Move… for the full picker.
            menuRow(moveAction.moveSubmenuTitle.orEmpty(), ink, onClick = { showingMove = false }) {
                ChevronLeftGlyph(tint = iconTint, size = 16.dp)
            }
            // Move… is first (the registry order, #1665): the full picker stays one tap away
            // however many areas and projects follow.
            menuRow(
                moveAction.title,
                ink,
                onClick = {
                    onDismissRequest()
                    onAction(moveAction.id)
                },
            ) {
                TaskMenuActionGlyph(icon = moveAction.icon, tint = iconTint, isStarFilled = isStarred, size = 17.dp)
            }
            val suggested = task.moveSuggestion?.takeIf { task.filingSuggestion == null }?.moveTarget
            val placeGroups = listOf(
                listOfNotNull(suggested),
                moveMenu.sections,
                moveMenu.destinations(task.placeKey),
            ).filter { it.isNotEmpty() }
            placeGroups.forEach { targets ->
                band()
                targets.forEachIndexed { index, target ->
                    if (index > 0) HorizontalDivider(thickness = 0.5.dp, color = rowDivider)
                    menuRow(
                        if (target === suggested) suggestedMoveLabel(target.title) else target.title,
                        ink,
                        onClick = {
                            onDismissRequest()
                            moveMenu.onMove(task.id, target)
                        },
                        trailing = if (target.glyph == PlaceGlyph.None) null else {
                            { PlaceGlyphView(glyph = target.glyph, tint = iconTint, size = 16.dp) }
                        },
                    )
                }
            }
            return@DropdownMenu
        }
        val submenu = openSubmenu
        if (submenu != null) {
            menuRow(submenu.title, ink, onClick = { openSubmenu = null }) {
                ChevronLeftGlyph(tint = iconTint, size = 16.dp)
            }
            submenu.submenu.orEmpty()
                .map { group -> group.filter(appliesTo) }
                .filter { it.isNotEmpty() }
                .forEach { group ->
                    band()
                    actionRows(group)
                }
            return@DropdownMenu
        }
        shown.forEachIndexed { groupIndex, group ->
            if (groupIndex > 0) band()
            actionRows(group)
        }
    }
}

@Composable
internal fun TaskMenuActionGlyph(
    icon: TaskMenuActionIcon,
    tint: Color,
    isStarFilled: Boolean,
    size: Dp,
) {
    when (icon) {
        TaskMenuActionIcon.None -> Unit
        TaskMenuActionIcon.Do -> DoGlyph(tint = tint, size = size)
        TaskMenuActionIcon.When -> CalendarSmallGlyph(tint = tint, size = size)
        TaskMenuActionIcon.Move -> SeptenaGlyph(kind = SeptenaIconKind.Area, tint = tint, size = size)
        TaskMenuActionIcon.Deadline -> DeadlineFlagGlyph(tint = tint, size = size)
        TaskMenuActionIcon.Star -> StarGlyph(filled = isStarFilled, tint = tint, size = size)
        TaskMenuActionIcon.Select -> ChecklistSmallGlyph(tint = tint, size = size)
        TaskMenuActionIcon.Delete -> SeptenaGlyph(kind = SeptenaIconKind.RecentlyDeleted, tint = tint, size = size)
        TaskMenuActionIcon.Restore -> RepeatSmallGlyph(tint = tint, size = size)
        TaskMenuActionIcon.Check -> CheckmarkGlyph(tint = tint, size = size)
        TaskMenuActionIcon.Assign -> PersonSmallGlyph(tint = tint, size = size)
        TaskMenuActionIcon.Tags -> TagSmallGlyph(tint = tint, size = size)
        TaskMenuActionIcon.Reminder -> BellSmallGlyph(tint = tint, size = size)
        TaskMenuActionIcon.Repeat -> RepeatSmallGlyph(tint = tint, size = size)
        TaskMenuActionIcon.Open -> Canvas(modifier = Modifier.size(size)) {
            val w = this.size.width
            val h = this.size.height
            val stroke = (w * 0.095f).coerceAtLeast(1.3.dp.toPx())
            drawRoundRect(
                color = tint,
                topLeft = Offset(w * 0.14f, h * 0.24f),
                size = Size(w * 0.62f, h * 0.62f),
                cornerRadius = CornerRadius(w * 0.14f, w * 0.14f),
                style = Stroke(width = stroke),
            )
            drawLine(tint, Offset(w * 0.46f, h * 0.54f), Offset(w * 0.86f, h * 0.14f), strokeWidth = stroke, cap = StrokeCap.Round)
            val arrow = Path().apply {
                moveTo(w * 0.62f, h * 0.14f)
                lineTo(w * 0.86f, h * 0.14f)
                lineTo(w * 0.86f, h * 0.38f)
            }
            drawPath(arrow, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        TaskMenuActionIcon.AddReference -> Canvas(modifier = Modifier.size(size)) {
            val w = this.size.width
            val h = this.size.height
            val stroke = (w * 0.095f).coerceAtLeast(1.3.dp.toPx())
            // Two chain links on a diagonal, and a plus (iOS `link.badge.plus`).
            val links = Path().apply {
                moveTo(w * 0.40f, h * 0.34f)
                lineTo(w * 0.52f, h * 0.22f)
                quadraticTo(w * 0.66f, h * 0.10f, w * 0.78f, h * 0.22f)
                quadraticTo(w * 0.90f, h * 0.34f, w * 0.78f, h * 0.48f)
                lineTo(w * 0.68f, h * 0.58f)
                moveTo(w * 0.32f, h * 0.42f)
                lineTo(w * 0.22f, h * 0.52f)
                quadraticTo(w * 0.10f, h * 0.66f, w * 0.22f, h * 0.78f)
                quadraticTo(w * 0.34f, h * 0.90f, w * 0.48f, h * 0.78f)
                moveTo(w * 0.36f, h * 0.64f)
                lineTo(w * 0.62f, h * 0.38f)
            }
            drawPath(links, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
            drawLine(tint, Offset(w * 0.76f, h * 0.66f), Offset(w * 0.76f, h * 0.94f), strokeWidth = stroke, cap = StrokeCap.Round)
            drawLine(tint, Offset(w * 0.62f, h * 0.80f), Offset(w * 0.90f, h * 0.80f), strokeWidth = stroke, cap = StrokeCap.Round)
        }
        TaskMenuActionIcon.Duplicate -> Canvas(modifier = Modifier.size(size)) {
            val w = this.size.width
            val h = this.size.height
            val stroke = (w * 0.095f).coerceAtLeast(1.3.dp.toPx())
            val r = CornerRadius(w * 0.12f, w * 0.12f)
            drawRoundRect(
                color = tint,
                topLeft = Offset(w * 0.32f, h * 0.32f),
                size = Size(w * 0.56f, h * 0.56f),
                cornerRadius = r,
                style = Stroke(width = stroke),
            )
            val back = Path().apply {
                moveTo(w * 0.32f, h * 0.68f)
                lineTo(w * 0.18f, h * 0.68f)
                quadraticTo(w * 0.12f, h * 0.68f, w * 0.12f, h * 0.62f)
                lineTo(w * 0.12f, h * 0.18f)
                quadraticTo(w * 0.12f, h * 0.12f, w * 0.18f, h * 0.12f)
                lineTo(w * 0.62f, h * 0.12f)
                quadraticTo(w * 0.68f, h * 0.12f, w * 0.68f, h * 0.18f)
                lineTo(w * 0.68f, h * 0.32f)
            }
            drawPath(back, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        TaskMenuActionIcon.Share -> Canvas(modifier = Modifier.size(size)) {
            val w = this.size.width
            val h = this.size.height
            val stroke = (w * 0.095f).coerceAtLeast(1.3.dp.toPx())
            drawLine(tint, Offset(w * 0.50f, h * 0.60f), Offset(w * 0.50f, h * 0.14f), strokeWidth = stroke, cap = StrokeCap.Round)
            val arrow = Path().apply {
                moveTo(w * 0.32f, h * 0.32f)
                lineTo(w * 0.50f, h * 0.14f)
                lineTo(w * 0.68f, h * 0.32f)
            }
            drawPath(arrow, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
            val box = Path().apply {
                moveTo(w * 0.30f, h * 0.42f)
                lineTo(w * 0.18f, h * 0.42f)
                lineTo(w * 0.18f, h * 0.86f)
                lineTo(w * 0.82f, h * 0.86f)
                lineTo(w * 0.82f, h * 0.42f)
                lineTo(w * 0.70f, h * 0.42f)
            }
            drawPath(box, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        TaskMenuActionIcon.Cancel -> Canvas(modifier = Modifier.size(size)) {
            val w = this.size.width
            val h = this.size.height
            val stroke = (w * 0.10f).coerceAtLeast(1.4.dp.toPx())
            drawLine(tint, Offset(w * 0.24f, h * 0.24f), Offset(w * 0.76f, h * 0.76f), strokeWidth = stroke, cap = StrokeCap.Round)
            drawLine(tint, Offset(w * 0.76f, h * 0.24f), Offset(w * 0.24f, h * 0.76f), strokeWidth = stroke, cap = StrokeCap.Round)
        }
    }
}

// MARK: - Crisp KMP Canvas glyphs (matches iOS SF Symbols cleanly without extra dependencies)

/**
 * Dialogue bubble with sparkles (`text.bubble.badge.sparkles` on iOS) for
 * agent-authored task provenance.
 */
@Composable
fun AgentSparkleBubbleGlyph(
    tint: Color,
    size: Dp = 15.dp,
    modifier: Modifier = Modifier,
) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.095f).coerceAtLeast(1.1.dp.toPx())

        // Speech bubble body occupying lower-left ~78% so sparkles sit cleanly top-right.
        val left = w * 0.08f
        val top = h * 0.22f
        val right = w * 0.78f
        val bottom = h * 0.78f
        val r = w * 0.14f
        val bubble = Path().apply {
            moveTo(left + r, top)
            lineTo(right - r, top)
            quadraticTo(right, top, right, top + r)
            lineTo(right, bottom - r)
            quadraticTo(right, bottom, right - r, bottom)
            lineTo(left + w * 0.26f, bottom)
            lineTo(left + w * 0.08f, h * 0.93f)
            lineTo(left + w * 0.12f, bottom)
            lineTo(left + r, bottom)
            quadraticTo(left, bottom, left, bottom - r)
            lineTo(left, top + r)
            quadraticTo(left, top, left + r, top)
            close()
        }
        drawPath(
            path = bubble,
            color = tint,
            style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round),
        )

        // Two tiny dialogue text bars inside bubble.
        val lineStroke = (stroke * 0.85f).coerceAtLeast(1.dp.toPx())
        drawLine(
            color = tint,
            start = Offset(left + w * 0.14f, top + (bottom - top) * 0.38f),
            end = Offset(right - w * 0.14f, top + (bottom - top) * 0.38f),
            strokeWidth = lineStroke,
            cap = StrokeCap.Round,
        )
        drawLine(
            color = tint,
            start = Offset(left + w * 0.14f, top + (bottom - top) * 0.65f),
            end = Offset(right - w * 0.28f, top + (bottom - top) * 0.65f),
            strokeWidth = lineStroke,
            cap = StrokeCap.Round,
        )

        // Primary 4-point sparkle at top-right.
        drawFourPointSparkle(
            center = Offset(w * 0.80f, h * 0.22f),
            radius = w * 0.17f,
            color = tint,
        )
        // Tiny companion sparkle beside it.
        drawFourPointSparkle(
            center = Offset(w * 0.58f, h * 0.11f),
            radius = w * 0.09f,
            color = tint,
        )
    }
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawFourPointSparkle(
    center: Offset,
    radius: Float,
    color: Color,
) {
    val inner = radius * 0.28f
    val path = Path().apply {
        moveTo(center.x, center.y - radius)
        quadraticTo(center.x + inner * 0.4f, center.y - inner * 0.4f, center.x + radius, center.y)
        quadraticTo(center.x + inner * 0.4f, center.y + inner * 0.4f, center.x, center.y + radius)
        quadraticTo(center.x - inner * 0.4f, center.y + inner * 0.4f, center.x - radius, center.y)
        quadraticTo(center.x - inner * 0.4f, center.y - inner * 0.4f, center.x, center.y - radius)
        close()
    }
    drawPath(path = path, color = color, style = Fill)
}

@Composable
fun StarGlyph(
    filled: Boolean,
    tint: Color,
    size: Dp = 20.dp,
    modifier: Modifier = Modifier,
) {
    Canvas(modifier = modifier.size(size)) {
        val cx = this.size.width / 2f
        val cy = this.size.height / 2f
        val outerR = this.size.minDimension * 0.45f
        val innerR = outerR * 0.43f
        val path = Path()
        for (i in 0 until 10) {
            val angle = -PI / 2.0 + i * (PI / 5.0)
            val r = if (i % 2 == 0) outerR else innerR
            val x = cx + (cos(angle) * r).toFloat()
            val y = cy + (sin(angle) * r).toFloat()
            if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
        }
        path.close()
        if (filled) {
            drawPath(path = path, color = tint, style = Fill)
        } else {
            val stroke = (this.size.minDimension * 0.085f).coerceAtLeast(1.3.dp.toPx())
            drawPath(
                path = path,
                color = tint,
                style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round),
            )
        }
    }
}

@Composable
fun DeadlineFlagGlyph(tint: Color, size: Dp = 12.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.12f).coerceAtLeast(1.1.dp.toPx())
        drawLine(tint, Offset(w * 0.22f, h * 0.14f), Offset(w * 0.22f, h * 0.90f), strokeWidth = stroke, cap = StrokeCap.Round)
        val flag = Path().apply {
            moveTo(w * 0.22f, h * 0.16f)
            lineTo(w * 0.84f, h * 0.16f)
            lineTo(w * 0.70f, h * 0.38f)
            lineTo(w * 0.84f, h * 0.58f)
            lineTo(w * 0.22f, h * 0.58f)
            close()
        }
        drawPath(flag, color = tint, style = Fill)
    }
}

@Composable
fun ClockSmallGlyph(tint: Color, size: Dp = 12.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val cx = this.size.width / 2f
        val cy = this.size.height / 2f
        val r = this.size.minDimension * 0.40f
        val stroke = (this.size.minDimension * 0.11f).coerceAtLeast(1.1.dp.toPx())
        drawCircle(tint, radius = r, center = Offset(cx, cy), style = Stroke(width = stroke))
        drawLine(tint, Offset(cx, cy), Offset(cx, cy - r * 0.56f), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(tint, Offset(cx, cy), Offset(cx + r * 0.42f, cy + r * 0.22f), strokeWidth = stroke, cap = StrokeCap.Round)
    }
}

/** A person (iOS `person`): who does a task in a shared project. */
@Composable
fun PersonSmallGlyph(tint: Color, size: Dp = 12.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = Stroke(width = (w * 0.10f).coerceAtLeast(1.2.dp.toPx()), cap = StrokeCap.Round, join = StrokeJoin.Round)
        drawCircle(tint, radius = w * 0.19f, center = Offset(w * 0.5f, h * 0.30f), style = stroke)
        val shoulders = Path().apply {
            moveTo(w * 0.14f, h * 0.88f)
            quadraticTo(w * 0.16f, h * 0.60f, w * 0.5f, h * 0.60f)
            quadraticTo(w * 0.84f, h * 0.60f, w * 0.86f, h * 0.88f)
            close()
        }
        drawPath(shoulders, tint, style = stroke)
    }
}

/** Two people (iOS `person.2.fill`, icons.json `project.shared`): the mark of a shared project. */
@Composable
fun PeopleGlyph(tint: Color, size: Dp = 14.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        fun person(center: Float, scale: Float, color: Color) {
            drawCircle(color, radius = w * 0.17f * scale, center = Offset(w * center, h * 0.34f))
            val half = w * 0.30f * scale
            val shoulders = Path().apply {
                moveTo(w * center - half, h * 0.84f)
                quadraticTo(w * center - half, h * 0.57f, w * center, h * 0.57f)
                quadraticTo(w * center + half, h * 0.57f, w * center + half, h * 0.84f)
                close()
            }
            drawPath(shoulders, color)
        }
        person(center = 0.71f, scale = 0.82f, color = tint.copy(alpha = tint.alpha * 0.6f))
        person(center = 0.36f, scale = 1f, color = tint)
    }
}

@Composable
fun TagSmallGlyph(tint: Color, size: Dp = 14.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.095f).coerceAtLeast(1.2.dp.toPx())
        val tag = Path().apply {
            moveTo(w * 0.14f, h * 0.14f)
            lineTo(w * 0.52f, h * 0.14f)
            lineTo(w * 0.88f, h * 0.50f)
            lineTo(w * 0.50f, h * 0.88f)
            lineTo(w * 0.14f, h * 0.52f)
            close()
        }
        drawPath(tag, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
        drawCircle(tint, radius = w * 0.075f, center = Offset(w * 0.34f, h * 0.34f))
    }
}

@Composable
fun PlusSmallGlyph(tint: Color, size: Dp = 14.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.12f).coerceAtLeast(1.4.dp.toPx())
        drawLine(tint, Offset(w * 0.50f, h * 0.18f), Offset(w * 0.50f, h * 0.82f), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(tint, Offset(w * 0.18f, h * 0.50f), Offset(w * 0.82f, h * 0.50f), strokeWidth = stroke, cap = StrokeCap.Round)
    }
}

@Composable
fun CloseSmallGlyph(tint: Color, size: Dp = 14.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.12f).coerceAtLeast(1.4.dp.toPx())
        drawLine(tint, Offset(w * 0.24f, h * 0.24f), Offset(w * 0.76f, h * 0.76f), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(tint, Offset(w * 0.76f, h * 0.24f), Offset(w * 0.24f, h * 0.76f), strokeWidth = stroke, cap = StrokeCap.Round)
    }
}

@Composable
fun CalendarSmallGlyph(tint: Color, size: Dp = 12.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.11f).coerceAtLeast(1.dp.toPx())
        drawRoundRect(
            color = tint,
            topLeft = Offset(w * 0.12f, h * 0.22f),
            size = Size(w * 0.76f, h * 0.66f),
            cornerRadius = CornerRadius(w * 0.14f, w * 0.14f),
            style = Stroke(width = stroke),
        )
        drawLine(tint, Offset(w * 0.14f, h * 0.44f), Offset(w * 0.86f, h * 0.44f), strokeWidth = stroke)
        drawLine(tint, Offset(w * 0.34f, h * 0.10f), Offset(w * 0.34f, h * 0.28f), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(tint, Offset(w * 0.66f, h * 0.10f), Offset(w * 0.66f, h * 0.28f), strokeWidth = stroke, cap = StrokeCap.Round)
    }
}

@Composable
fun ChecklistSmallGlyph(tint: Color, size: Dp = 12.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.12f).coerceAtLeast(1.dp.toPx())
        // Top check + line.
        val check = Path().apply {
            moveTo(w * 0.10f, h * 0.32f)
            lineTo(w * 0.22f, h * 0.44f)
            lineTo(w * 0.40f, h * 0.20f)
        }
        drawPath(check, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
        drawLine(tint, Offset(w * 0.50f, h * 0.32f), Offset(w * 0.90f, h * 0.32f), strokeWidth = stroke, cap = StrokeCap.Round)
        // Bottom dot + line.
        drawCircle(tint, radius = w * 0.08f, center = Offset(w * 0.24f, h * 0.72f))
        drawLine(tint, Offset(w * 0.50f, h * 0.72f), Offset(w * 0.90f, h * 0.72f), strokeWidth = stroke, cap = StrokeCap.Round)
    }
}

@Composable
fun BellSmallGlyph(tint: Color, size: Dp = 12.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val bell = Path().apply {
            moveTo(w * 0.50f, h * 0.12f)
            cubicTo(w * 0.26f, h * 0.12f, w * 0.22f, h * 0.34f, w * 0.22f, h * 0.56f)
            lineTo(w * 0.12f, h * 0.74f)
            lineTo(w * 0.88f, h * 0.74f)
            lineTo(w * 0.78f, h * 0.56f)
            cubicTo(w * 0.78f, h * 0.34f, w * 0.74f, h * 0.12f, w * 0.50f, h * 0.12f)
            close()
        }
        drawPath(bell, tint, style = Fill)
        drawCircle(tint, radius = w * 0.11f, center = Offset(w * 0.50f, h * 0.84f))
    }
}

@Composable
fun RepeatSmallGlyph(tint: Color, size: Dp = 12.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.12f).coerceAtLeast(1.1.dp.toPx())
        val pad = w * 0.16f
        drawArc(
            color = tint,
            startAngle = -50f,
            sweepAngle = 290f,
            useCenter = false,
            topLeft = Offset(pad, pad),
            size = Size(w - pad * 2f, h - pad * 2f),
            style = Stroke(width = stroke, cap = StrokeCap.Round),
        )
        // Arrowhead near top-right.
        val head = Path().apply {
            moveTo(w * 0.64f, h * 0.14f)
            lineTo(w * 0.84f, h * 0.22f)
            lineTo(w * 0.74f, h * 0.40f)
        }
        drawPath(head, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

@Composable
fun NotesSmallGlyph(tint: Color, size: Dp = 12.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.12f).coerceAtLeast(1.1.dp.toPx())
        drawLine(tint, Offset(w * 0.12f, h * 0.24f), Offset(w * 0.88f, h * 0.24f), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(tint, Offset(w * 0.12f, h * 0.50f), Offset(w * 0.88f, h * 0.50f), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(tint, Offset(w * 0.12f, h * 0.76f), Offset(w * 0.60f, h * 0.76f), strokeWidth = stroke, cap = StrokeCap.Round)
    }
}

@Composable
fun AttachmentSmallGlyph(tint: Color, size: Dp = 12.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.11f).coerceAtLeast(1.dp.toPx())
        val clip = Path().apply {
            moveTo(w * 0.68f, h * 0.34f)
            lineTo(w * 0.36f, h * 0.66f)
            quadraticTo(w * 0.24f, h * 0.78f, w * 0.36f, h * 0.86f)
            quadraticTo(w * 0.46f, h * 0.92f, w * 0.56f, h * 0.82f)
            lineTo(w * 0.84f, h * 0.54f)
            quadraticTo(w * 0.94f, h * 0.40f, w * 0.80f, h * 0.26f)
            quadraticTo(w * 0.66f, h * 0.12f, w * 0.52f, h * 0.26f)
            lineTo(w * 0.24f, h * 0.54f)
        }
        drawPath(clip, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

@Composable
fun ChevronDownGlyph(tint: Color, size: Dp = 16.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.13f).coerceAtLeast(1.5.dp.toPx())
        val path = Path().apply {
            moveTo(w * 0.22f, h * 0.36f)
            lineTo(w * 0.50f, h * 0.66f)
            lineTo(w * 0.78f, h * 0.36f)
        }
        drawPath(path, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

@Composable
fun ChevronUpGlyph(tint: Color, size: Dp = 16.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.13f).coerceAtLeast(1.5.dp.toPx())
        val path = Path().apply {
            moveTo(w * 0.22f, h * 0.64f)
            lineTo(w * 0.50f, h * 0.34f)
            lineTo(w * 0.78f, h * 0.64f)
        }
        drawPath(path, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

/** Open full task page (registry icon `action.open` / `open_in_full`): two diagonal expand arrows. */
@Composable
fun OpenTaskPageGlyph(tint: Color, size: Dp = 16.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.10f).coerceAtLeast(1.3.dp.toPx())
        val arrows = Path().apply {
            // Upper-right arrowhead + shaft
            moveTo(w * 0.54f, h * 0.16f)
            lineTo(w * 0.84f, h * 0.16f)
            lineTo(w * 0.84f, h * 0.46f)
            moveTo(w * 0.84f, h * 0.16f)
            lineTo(w * 0.56f, h * 0.44f)
            // Lower-left arrowhead + shaft
            moveTo(w * 0.46f, h * 0.84f)
            lineTo(w * 0.16f, h * 0.84f)
            lineTo(w * 0.16f, h * 0.54f)
            moveTo(w * 0.16f, h * 0.84f)
            lineTo(w * 0.44f, h * 0.56f)
        }
        drawPath(arrows, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

@Composable
fun ChevronRightGlyph(tint: Color, size: Dp = 14.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.14f).coerceAtLeast(1.4.dp.toPx())
        val path = Path().apply {
            moveTo(w * 0.34f, h * 0.20f)
            lineTo(w * 0.68f, h * 0.50f)
            lineTo(w * 0.34f, h * 0.80f)
        }
        drawPath(path, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

/** The move-to arrow (registry icon `action.move_to`, Material `arrow_forward`). */
@Composable
fun ArrowRightGlyph(tint: Color, size: Dp = 12.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.13f).coerceAtLeast(1.2.dp.toPx())
        val path = Path().apply {
            moveTo(w * 0.18f, h * 0.50f)
            lineTo(w * 0.80f, h * 0.50f)
            moveTo(w * 0.54f, h * 0.24f)
            lineTo(w * 0.80f, h * 0.50f)
            lineTo(w * 0.54f, h * 0.76f)
        }
        drawPath(path, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

/** The tracked mark (registry icon `list.tracked`, Material `open_in_new`): a square with an arrow leaving its corner. */
@Composable
fun OpenInNewGlyph(tint: Color, size: Dp = 12.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.12f).coerceAtLeast(1.2.dp.toPx())
        val style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round)
        val box = Path().apply {
            moveTo(w * 0.44f, h * 0.20f)
            lineTo(w * 0.20f, h * 0.20f)
            lineTo(w * 0.20f, h * 0.80f)
            lineTo(w * 0.80f, h * 0.80f)
            lineTo(w * 0.80f, h * 0.56f)
        }
        val arrow = Path().apply {
            moveTo(w * 0.58f, h * 0.20f)
            lineTo(w * 0.80f, h * 0.20f)
            lineTo(w * 0.80f, h * 0.42f)
            moveTo(w * 0.80f, h * 0.20f)
            lineTo(w * 0.46f, h * 0.54f)
        }
        drawPath(box, tint, style = style)
        drawPath(arrow, tint, style = style)
    }
}

/** Plain `+` for add rows (the area page's New Project line), matching iOS SF Symbol `plus`. */
@Composable
fun PlusGlyph(tint: Color, size: Dp = 14.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.12f).coerceAtLeast(1.4.dp.toPx())
        drawLine(tint, Offset(w * 0.18f, h * 0.5f), Offset(w * 0.82f, h * 0.5f), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(tint, Offset(w * 0.5f, h * 0.18f), Offset(w * 0.5f, h * 0.82f), strokeWidth = stroke, cap = StrokeCap.Round)
    }
}

@Composable
fun ChevronLeftGlyph(tint: Color, size: Dp = 22.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.10f).coerceAtLeast(2.dp.toPx())
        val path = Path().apply {
            moveTo(w * 0.62f, h * 0.20f)
            lineTo(w * 0.32f, h * 0.50f)
            lineTo(w * 0.62f, h * 0.80f)
        }
        drawPath(path, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

/** Circular project progress glyph matching iOS `ProjectProgressIcon`: ring + inner pie fill. */
@Composable
fun ProjectProgressRingGlyph(
    progress: Float,
    tint: Color,
    size: Dp = 17.dp,
    modifier: Modifier = Modifier,
) {
    Canvas(modifier = modifier.size(size)) {
        val stroke = (this.size.minDimension * 0.105f).coerceAtLeast(1.4.dp.toPx())
        val radius = this.size.minDimension * 0.40f
        val center = Offset(this.size.width / 2f, this.size.height / 2f)
        drawCircle(color = tint, radius = radius, center = center, style = Stroke(width = stroke))
        val clamped = progress.coerceIn(0f, 1f)
        if (clamped > 0.01f) {
            val innerPad = (this.size.minDimension / 2f) - (radius - stroke * 1.15f)
            val innerDiameter = (this.size.minDimension - innerPad * 2f).coerceAtLeast(0f)
            drawArc(
                color = tint,
                startAngle = -90f,
                sweepAngle = clamped * 360f,
                useCenter = true,
                topLeft = Offset(innerPad, innerPad),
                size = Size(innerDiameter, innerDiameter),
            )
        }
    }
}

/**
 * A checklist project's glyph: [ProjectProgressRingGlyph]'s circle, stroke and
 * tint, broken into 7 equal dashes. A checklist has no progress, so it never
 * fills. Apple and web draw the same `ProjectChecklistIcon`.
 */
@Composable
fun ProjectChecklistGlyph(
    tint: Color,
    size: Dp = 17.dp,
    modifier: Modifier = Modifier,
) {
    Canvas(modifier = modifier.size(size)) {
        val stroke = (this.size.minDimension * 0.105f).coerceAtLeast(1.4.dp.toPx())
        val radius = this.size.minDimension * 0.40f
        val segments = 7
        val segment = 360f / segments
        val sweep = segment * 0.6f
        repeat(segments) { index ->
            drawArc(
                color = tint,
                startAngle = -90f + segment * index - sweep / 2f,
                sweepAngle = sweep,
                useCenter = false,
                topLeft = Offset(center.x - radius, center.y - radius),
                size = Size(radius * 2f, radius * 2f),
                style = Stroke(width = stroke, cap = StrokeCap.Butt),
            )
        }
    }
}

/**
 * The glyph kind a project draws on every surface (#1061, docs/PROJECT_CHECKLIST_SPEC.md):
 * the dashed checklist ring for a checklist project, the ring otherwise. Every surface that
 * draws a project picks its glyph here, never with its own checklist check.
 */
fun projectIconKind(isChecklist: Boolean): SeptenaIconKind =
    if (isChecklist) SeptenaIconKind.ChecklistProject else SeptenaIconKind.Project

/** True for both project glyph kinds ([projectIconKind]). */
val SeptenaIconKind.isProject: Boolean
    get() = this == SeptenaIconKind.Project || this == SeptenaIconKind.ChecklistProject

/**
 * A project's glyph where the ring shows progress (sidebar, place pages, filing pill, Move
 * menu): the dashed checklist ring for a checklist project, which has no progress
 * (#1061), else [ProjectProgressRingGlyph] with [progress].
 */
@Composable
fun ProjectGlyph(
    isChecklist: Boolean,
    progress: Float,
    tint: Color,
    size: Dp = 17.dp,
    modifier: Modifier = Modifier,
) {
    if (isChecklist) {
        ProjectChecklistGlyph(tint = tint, size = size, modifier = modifier)
    } else {
        ProjectProgressRingGlyph(progress = progress, tint = tint, size = size, modifier = modifier)
    }
}

/** Muted filled dot for an Area with no custom emoji, matching iOS `AreaIcon`. */
@Composable
fun AreaDotGlyph(tint: Color, size: Dp = 18.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        drawCircle(
            color = tint,
            radius = this.size.minDimension * 0.22f,
            center = Offset(this.size.width / 2f, this.size.height / 2f),
        )
    }
}

/** Do (registry icon `action.do`): a play sign in a ring, never a checkmark. */
@Composable
fun DoGlyph(tint: Color, size: Dp = 16.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.095f).coerceAtLeast(1.3.dp.toPx())
        drawCircle(tint, radius = (w - stroke) * 0.46f, style = Stroke(width = stroke))
        val play = Path().apply {
            moveTo(w * 0.41f, h * 0.33f)
            lineTo(w * 0.70f, h * 0.50f)
            lineTo(w * 0.41f, h * 0.67f)
            close()
        }
        drawPath(play, tint)
    }
}

/** Stop for Now (registry icon `action.do_stop`): a pause sign in a ring. */
@Composable
fun DoStopGlyph(tint: Color, size: Dp = 16.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.095f).coerceAtLeast(1.3.dp.toPx())
        drawCircle(tint, radius = (w - stroke) * 0.46f, style = Stroke(width = stroke))
        for (x in listOf(0.41f, 0.59f)) {
            drawLine(tint, Offset(w * x, h * 0.36f), Offset(w * x, h * 0.64f), strokeWidth = stroke, cap = StrokeCap.Round)
        }
    }
}

/** Do Here (registry icon `action.do_here`): two arrows to the corners. */
@Composable
fun DoHereGlyph(tint: Color, size: Dp = 16.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.095f).coerceAtLeast(1.3.dp.toPx())
        val arrows = Path().apply {
            moveTo(w * 0.56f, h * 0.16f)
            lineTo(w * 0.84f, h * 0.16f)
            lineTo(w * 0.84f, h * 0.44f)
            moveTo(w * 0.44f, h * 0.84f)
            lineTo(w * 0.16f, h * 0.84f)
            lineTo(w * 0.16f, h * 0.56f)
            moveTo(w * 0.84f, h * 0.16f)
            lineTo(w * 0.16f, h * 0.84f)
        }
        drawPath(arrows, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

/** Show List (registry icon `action.do_show_list`). */
@Composable
fun DoShowListGlyph(tint: Color, size: Dp = 20.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.095f).coerceAtLeast(1.4.dp.toPx())
        for (y in listOf(0.26f, 0.50f, 0.74f)) {
            drawCircle(tint, radius = stroke * 0.75f, center = Offset(w * 0.16f, h * y))
            drawLine(tint, Offset(w * 0.34f, h * y), Offset(w * 0.88f, h * y), strokeWidth = stroke, cap = StrokeCap.Round)
        }
    }
}

@Composable
fun MoreDotsGlyph(tint: Color, size: Dp = 16.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val cx = this.size.width / 2f
        val r = (this.size.minDimension * 0.085f).coerceAtLeast(1.2.dp.toPx())
        drawCircle(tint, radius = r, center = Offset(cx, this.size.height * 0.24f))
        drawCircle(tint, radius = r, center = Offset(cx, this.size.height * 0.50f))
        drawCircle(tint, radius = r, center = Offset(cx, this.size.height * 0.76f))
    }
}

@Composable
fun CheckmarkGlyph(tint: Color, size: Dp = 16.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.13f).coerceAtLeast(1.6.dp.toPx())
        val path = Path().apply {
            moveTo(w * 0.18f, h * 0.52f)
            lineTo(w * 0.42f, h * 0.74f)
            lineTo(w * 0.84f, h * 0.26f)
        }
        drawPath(path, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

/** Destination / section / place icon matching iOS SF Symbols cleanly across KMP. */
@Composable
fun SeptenaGlyph(
    kind: SeptenaIconKind,
    tint: Color,
    size: Dp = 20.dp,
    modifier: Modifier = Modifier,
) {
    when (kind) {
        SeptenaIconKind.None -> Spacer(modifier = modifier.size(size))
        SeptenaIconKind.Starred -> StarGlyph(filled = true, tint = tint, size = size, modifier = modifier)
        SeptenaIconKind.Upcoming -> CalendarSmallGlyph(tint = tint, size = size, modifier = modifier)
        SeptenaIconKind.Repeating -> RepeatSmallGlyph(tint = tint, size = size, modifier = modifier)
        SeptenaIconKind.Agent -> AgentSparkleBubbleGlyph(tint = tint, size = size, modifier = modifier)
        SeptenaIconKind.People -> PeopleGlyph(tint = tint, size = size, modifier = modifier)
        SeptenaIconKind.Logbook -> CheckmarkGlyph(tint = tint, size = size, modifier = modifier)
        SeptenaIconKind.Today -> Canvas(modifier = modifier.size(size)) {
            val cx = this.size.width / 2f
            val cy = this.size.height / 2f
            val coreR = this.size.minDimension * 0.23f
            val innerRay = this.size.minDimension * 0.34f
            val outerRay = this.size.minDimension * 0.46f
            val stroke = (this.size.minDimension * 0.095f).coerceAtLeast(1.4.dp.toPx())
            drawCircle(tint, radius = coreR, center = Offset(cx, cy))
            for (i in 0 until 8) {
                val a = i * (PI / 4.0)
                val ca = cos(a).toFloat()
                val sa = sin(a).toFloat()
                drawLine(
                    color = tint,
                    start = Offset(cx + ca * innerRay, cy + sa * innerRay),
                    end = Offset(cx + ca * outerRay, cy + sa * outerRay),
                    strokeWidth = stroke,
                    cap = StrokeCap.Round,
                )
            }
        }
        SeptenaIconKind.Inbox -> InboxTrayGlyph(full = false, tint = tint, size = size, modifier = modifier)
        SeptenaIconKind.Review -> Canvas(modifier = modifier.size(size)) {
            val w = this.size.width
            val h = this.size.height
            val stroke = (w * 0.09f).coerceAtLeast(1.4.dp.toPx())
            val eye = Path().apply {
                moveTo(w * 0.10f, h * 0.50f)
                quadraticTo(w * 0.50f, h * 0.14f, w * 0.90f, h * 0.50f)
                quadraticTo(w * 0.50f, h * 0.86f, w * 0.10f, h * 0.50f)
                close()
            }
            drawPath(eye, tint, style = Stroke(width = stroke, join = StrokeJoin.Round))
            drawCircle(tint, radius = w * 0.14f, center = Offset(w * 0.50f, h * 0.50f))
        }
        SeptenaIconKind.Anytime -> Canvas(modifier = modifier.size(size)) {
            val w = this.size.width
            val h = this.size.height
            val stroke = (w * 0.09f).coerceAtLeast(1.4.dp.toPx())
            drawRoundRect(
                color = tint,
                topLeft = Offset(w * 0.14f, h * 0.38f),
                size = Size(w * 0.72f, h * 0.44f),
                cornerRadius = CornerRadius(w * 0.12f, w * 0.12f),
                style = Stroke(width = stroke),
            )
            drawLine(tint, Offset(w * 0.24f, h * 0.26f), Offset(w * 0.76f, h * 0.26f), strokeWidth = stroke, cap = StrokeCap.Round)
            drawLine(tint, Offset(w * 0.32f, h * 0.15f), Offset(w * 0.68f, h * 0.15f), strokeWidth = stroke, cap = StrokeCap.Round)
        }
        SeptenaIconKind.Faded -> Canvas(modifier = modifier.size(size)) {
            val stroke = (this.size.minDimension * 0.095f).coerceAtLeast(1.4.dp.toPx())
            val dash = (this.size.minDimension * 0.18f).coerceAtLeast(3.dp.toPx())
            drawCircle(
                color = tint,
                radius = this.size.minDimension * 0.38f,
                center = Offset(this.size.width / 2f, this.size.height / 2f),
                style = Stroke(
                    width = stroke,
                    cap = StrokeCap.Round,
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(dash, dash * 0.85f)),
                ),
            )
        }
        SeptenaIconKind.RecentlyDeleted -> Canvas(modifier = modifier.size(size)) {
            val w = this.size.width
            val h = this.size.height
            val stroke = (w * 0.09f).coerceAtLeast(1.4.dp.toPx())
            drawLine(tint, Offset(w * 0.18f, h * 0.26f), Offset(w * 0.82f, h * 0.26f), strokeWidth = stroke, cap = StrokeCap.Round)
            drawLine(tint, Offset(w * 0.38f, h * 0.16f), Offset(w * 0.62f, h * 0.16f), strokeWidth = stroke, cap = StrokeCap.Round)
            val bin = Path().apply {
                moveTo(w * 0.26f, h * 0.26f)
                lineTo(w * 0.31f, h * 0.84f)
                lineTo(w * 0.69f, h * 0.84f)
                lineTo(w * 0.74f, h * 0.26f)
            }
            drawPath(bin, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        SeptenaIconKind.Area -> Canvas(modifier = modifier.size(size)) {
            val w = this.size.width
            val h = this.size.height
            val stroke = (w * 0.09f).coerceAtLeast(1.4.dp.toPx())
            val folder = Path().apply {
                moveTo(w * 0.12f, h * 0.26f)
                lineTo(w * 0.42f, h * 0.26f)
                lineTo(w * 0.50f, h * 0.36f)
                lineTo(w * 0.88f, h * 0.36f)
                lineTo(w * 0.88f, h * 0.78f)
                lineTo(w * 0.12f, h * 0.78f)
                close()
            }
            drawPath(folder, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        SeptenaIconKind.ChecklistProject -> ProjectChecklistGlyph(tint = tint, size = size, modifier = modifier)
        SeptenaIconKind.Project -> Canvas(modifier = modifier.size(size)) {
            val stroke = (this.size.minDimension * 0.11f).coerceAtLeast(1.5.dp.toPx())
            drawCircle(
                color = tint,
                radius = this.size.minDimension * 0.38f,
                center = Offset(this.size.width / 2f, this.size.height / 2f),
                style = Stroke(width = stroke),
            )
        }
        SeptenaIconKind.Waiting -> Canvas(modifier = modifier.size(size)) {
            val w = this.size.width
            val h = this.size.height
            val stroke = (w * 0.09f).coerceAtLeast(1.4.dp.toPx())
            drawLine(tint, Offset(w * 0.26f, h * 0.14f), Offset(w * 0.74f, h * 0.14f), strokeWidth = stroke, cap = StrokeCap.Round)
            drawLine(tint, Offset(w * 0.26f, h * 0.86f), Offset(w * 0.74f, h * 0.86f), strokeWidth = stroke, cap = StrokeCap.Round)
            val glass = Path().apply {
                moveTo(w * 0.32f, h * 0.14f)
                lineTo(w * 0.32f, h * 0.26f)
                lineTo(w * 0.50f, h * 0.50f)
                lineTo(w * 0.32f, h * 0.74f)
                lineTo(w * 0.32f, h * 0.86f)
                moveTo(w * 0.68f, h * 0.14f)
                lineTo(w * 0.68f, h * 0.26f)
                lineTo(w * 0.50f, h * 0.50f)
                lineTo(w * 0.68f, h * 0.74f)
                lineTo(w * 0.68f, h * 0.86f)
            }
            drawPath(glass, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        SeptenaIconKind.Settings -> Canvas(modifier = modifier.size(size)) {
            val stroke = (this.size.minDimension * 0.085f).coerceAtLeast(1.4.dp.toPx())
            val cx = this.size.width / 2f
            val cy = this.size.height / 2f
            val innerR = this.size.minDimension * 0.16f
            val midR = this.size.minDimension * 0.30f
            val outerR = this.size.minDimension * 0.44f
            drawCircle(tint, radius = innerR, center = Offset(cx, cy), style = Stroke(width = stroke))
            drawCircle(tint, radius = midR, center = Offset(cx, cy), style = Stroke(width = stroke))
            for (i in 0 until 8) {
                val a = i * (PI / 4.0)
                val ca = cos(a).toFloat()
                val sa = sin(a).toFloat()
                drawLine(
                    tint,
                    Offset(cx + ca * midR, cy + sa * midR),
                    Offset(cx + ca * outerR, cy + sa * outerR),
                    strokeWidth = stroke * 1.15f,
                    cap = StrokeCap.Round,
                )
            }
        }
    }
}

/**
 * The one Review row (docs/REVIEW_SPEC.md §2, #854), for every Review group but Faded (Tracked adds its issue link): the standard
 * task checkbox, the title (2 lines), the context line ([ReviewRowContent.contextMaxLines] lines),
 * and the meta line "Area › Project · {age}". Checking the box is a plain completion; on Finished
 * work it is Accept. Finished work adds Accept (filled) and Send back (outlined) at the regular
 * Material size on their own line; Send back opens the task page with its field focused, the row
 * never embeds a text field. No trailing chips.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ReviewTaskCardRow(
    task: TaskListItem,
    position: TaskCardPosition,
    completeTitle: String,
    canComplete: Boolean,
    acceptTitle: String,
    sendBackTitle: String,
    isDark: Boolean,
    hasActiveTexture: Boolean,
    rowMenuGroups: List<List<TaskRowMenuAction>>,
    rowMenuAccessibilityLabel: String,
    selection: TaskSelection,
    onOpenTask: (String) -> Unit,
    onComplete: (String) -> Unit,
    onAccept: ((String) -> Unit)?,
    onSendBack: ((String) -> Unit)?,
    onLoadReviewImage: (suspend (attachmentId: String, maxPixel: Int) -> ImageBitmap?)? = null,
    onOpenReviewImage: ((attachmentId: String) -> Unit)? = null,
    onTaskAction: (String, String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val review = task.reviewRow ?: return
    var menuExpanded by remember(task.id) { mutableStateOf(false) }
    val selecting = selection.isActive
    val isSelected = task.id in selection.selectedIds
    val highlighted = selection.isHighlighted(task.id)
    val secondaryInk = MaterialTheme.colorScheme.onSurfaceVariant
    val ink = TaskRowInk(muted = secondaryInk, todayAccent = secondaryInk, overdueRed = app.septena.ui.overdueRed(isDark))

    TaskRowSwipeBox(
        position = position,
        enabled = task.leave == null && selection.enabled,
        isSelected = highlighted,
        isDark = isDark,
        onAction = { actionId -> onTaskAction(task.id, actionId) },
        modifier = modifier,
    ) {
        TaskCardSlice(
            position = position,
            isSelected = highlighted,
            isDark = isDark,
            hasActiveTexture = hasActiveTexture,
            modifier = Modifier.alpha(if (task.isFadingOut) 0f else 1f).taskLeaveExit(task.leave),
        ) {
            Box(modifier = Modifier.fillMaxWidth()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .then(
                            if (!review.opens) Modifier else Modifier.selectableTaskRow(
                                taskId = task.id,
                                selection = selection,
                                onOpen = onOpenTask,
                                onMenu = { if (rowMenuGroups.isNotEmpty()) menuExpanded = true },
                            ),
                        )
                        .padding(horizontal = TaskCardMetrics.ContentInset, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.Top,
                    ) {
                        // Decision-first Review row (docs/REVIEW_SPEC.md §2.1): no leading
                        // checkbox outside multi-select mode so the full card width serves
                        // the question or hand-off note.
                        if (selecting) {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier.width(TaskCardMetrics.LeadingColumnWidth).heightIn(min = 21.dp),
                            ) {
                                SeptenaTaskCheckbox(
                                    checked = isSelected,
                                    enabled = true,
                                    accessibilityLabel = selection.toggleLabel,
                                    isDark = isDark,
                                    isSelectionCircle = true,
                                    onToggle = { selection.onToggle(task.id) },
                                )
                            }
                            Spacer(modifier = Modifier.width(TaskCardMetrics.IconTextGap))
                        }
                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            val hasPills = review.agentLabel != null || review.questionHeader != null || review.urgentDeadline != null || review.starred
                            if (hasPills) {
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    review.agentLabel?.let { label ->
                                        Text(
                                            text = label,
                                            fontSize = 11.sp,
                                            lineHeight = 14.sp,
                                            color = secondaryInk,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier
                                                .background(MaterialTheme.colorScheme.onSurface.copy(alpha = 0.06f), RoundedCornerShape(999.dp))
                                                .padding(horizontal = 8.dp, vertical = 2.dp),
                                        )
                                    }
                                    review.questionHeader?.let { header ->
                                        Text(
                                            text = header,
                                            fontSize = 11.sp,
                                            lineHeight = 14.sp,
                                            color = MaterialTheme.colorScheme.primary,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier
                                                .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.12f), RoundedCornerShape(999.dp))
                                                .padding(horizontal = 8.dp, vertical = 2.dp),
                                        )
                                    }
                                    review.urgentDeadline?.let { due ->
                                        Text(
                                            text = due,
                                            fontSize = 11.sp,
                                            lineHeight = 14.sp,
                                            color = MaterialTheme.colorScheme.error,
                                            maxLines = 1,
                                            modifier = Modifier
                                                .background(MaterialTheme.colorScheme.error.copy(alpha = 0.12f), RoundedCornerShape(999.dp))
                                                .padding(horizontal = 8.dp, vertical = 2.dp),
                                        )
                                    }
                                }
                            }
                            val decisionHeadline = review.headline
                            Text(
                                text = decisionHeadline ?: task.title,
                                style = MaterialTheme.typography.bodyLarge.copy(fontSize = 16.sp, lineHeight = 22.sp),
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = if (decisionHeadline != null) Int.MAX_VALUE else 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                            val secondaryText = if (decisionHeadline != null) {
                                if (review.linkUrl != null && task.title.trim().startsWith("http", ignoreCase = true)) null else task.title
                            } else {
                                review.context
                            }
                            secondaryText?.takeIf(String::isNotBlank)?.let { context ->
                                Text(
                                    text = context,
                                    fontSize = 14.sp,
                                    lineHeight = 19.sp,
                                    color = secondaryInk,
                                    maxLines = if (decisionHeadline != null) 1 else review.contextMaxLines.coerceAtLeast(1),
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            if (review.meta.isNotBlank()) {
                                Text(
                                    text = review.meta,
                                    fontSize = 12.5.sp,
                                    lineHeight = 16.sp,
                                    color = secondaryInk,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            // Review ▸ Tracked (ADR 0066): the note and its link are registry pills, in registry order.
                            if (task.trackedNote != null || task.trackedLinkUrl != null) {
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    LocalTaskRowAnatomy.current.trailing.forEach { part ->
                                        if (part.kind == TaskRowPartKind.Tracked || part.kind == TaskRowPartKind.TrackedLink) {
                                            TaskRowTrackedItem(part, task, ink, isDark, selecting)
                                        }
                                    }
                                }
                            } else {
                                review.linkUrl?.let { url ->
                                    val uriHandler = LocalUriHandler.current
                                    Text(
                                        text = review.linkTitle?.takeIf(String::isNotBlank) ?: url,
                                        fontSize = 13.sp,
                                        lineHeight = 18.sp,
                                        color = MaterialTheme.colorScheme.primary,
                                        textDecoration = TextDecoration.Underline,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = if (selecting) {
                                            Modifier
                                        } else {
                                            Modifier.clickable(role = Role.Button) { runCatching { uriHandler.openUri(url) } }
                                        },
                                    )
                                }
                            }
                            review.artifactTitle?.takeIf(String::isNotBlank)?.let { artifact ->
                                Text(
                                    text = artifact,
                                    fontSize = 12.5.sp,
                                    lineHeight = 16.sp,
                                    color = secondaryInk,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier
                                        .padding(top = 2.dp)
                                        .background(MaterialTheme.colorScheme.onSurface.copy(alpha = 0.05f), RoundedCornerShape(8.dp))
                                        .padding(horizontal = 8.dp, vertical = 4.dp),
                                )
                            }
                            review.singleActionLabel?.let { label ->
                                val actionId = review.singleActionId
                                if (actionId != null) {
                                    OutlinedButton(
                                        onClick = { onTaskAction(task.id, actionId) },
                                        modifier = Modifier.padding(top = 4.dp),
                                    ) {
                                        Text(label)
                                    }
                                }
                            }
                        }
                    }

                    review.imagePreview?.let { preview ->
                        ReviewImagePreview(
                            preview = preview,
                            onLoadImage = onLoadReviewImage,
                            onOpenImage = onOpenReviewImage,
                            onOpenTask = { onOpenTask(task.id) },
                        )
                    }

                    // Same order on every surface: Accept first, Send back second.
                    if (review.showsActions && onAccept != null && onSendBack != null && !selecting) {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(start = TaskCardMetrics.LeadingColumnWidth + TaskCardMetrics.IconTextGap),
                        ) {
                            // Regular Material 3 size; the buttons keep the 48dp minimum touch target.
                            Button(onClick = { onAccept(task.id) }) {
                                Text(acceptTitle)
                            }
                            OutlinedButton(onClick = { onSendBack(task.id) }) {
                                Text(sendBackTitle)
                            }
                        }
                    }
                }

                if (rowMenuGroups.isNotEmpty()) {
                    TaskRowContextMenu(
                        expanded = menuExpanded,
                        onDismissRequest = { menuExpanded = false },
                        isDark = isDark,
                        rowMenuGroups = rowMenuGroups,
                        task = task,
                        selection = selection,
                        accessibilityLabel = rowMenuAccessibilityLabel,
                        onTaskAction = onTaskAction,
                    )
                }
            }
        }
    }
}

/** Registry `titleTone` value for the secondary text color. */
private const val TITLE_TONE_SECONDARY = "secondary"

/**
 * The Tracked pills of a row (`taskRow.tracked`, `taskRow.trackedLink`): the end-state note, and the
 * issue link, which opens in the browser (a tap while selecting picks the row instead).
 */
@Composable
private fun TaskRowTrackedItem(part: TaskRowPart, task: TaskListItem, ink: TaskRowInk, isDark: Boolean, selecting: Boolean) {
    // row-mark: taskRow.tracked, taskRow.trackedLink
    val pillWidth = Modifier.widthIn(max = 260.dp)
    when (part.kind) {
        TaskRowPartKind.Tracked -> task.trackedNote?.takeIf(String::isNotBlank)?.let { note ->
            Box(modifier = pillWidth) { TaskRowPillItem(part, note, iconTint = ink.token(part.color), isDark = isDark) }
        }
        TaskRowPartKind.TrackedLink -> task.trackedLinkUrl?.let { url ->
            val uriHandler = LocalUriHandler.current
            val open = if (selecting) {
                Modifier
            } else {
                Modifier.clickable(role = Role.Button) { runCatching { uriHandler.openUri(url) } }
            }
            Box(modifier = pillWidth.then(open)) {
                TaskRowPillItem(part, task.trackedLinkTitle?.takeIf(String::isNotBlank) ?: url, iconTint = ink.token(part.color), isDark = isDark)
            }
        }
        else -> Unit
    }
}
