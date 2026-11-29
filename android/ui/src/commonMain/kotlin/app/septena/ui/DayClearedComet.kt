package app.septena.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * The day-cleared comet, screen-sweep form (Apple `ArcFlourish` in
 * `Septena/Shell/UI/CommitMotion.swift`): a head travels a half circle from the
 * left, over the top, to the right, with a crisp trail over a soft glow trail.
 * Timings and shape come from [CompletionMotionConfig.cleared]
 * (`registry/tokens.json` `motion.cleared`).
 *
 * Plays once each time [trigger] goes up while this overlay is on screen. The value it
 * first composes with never plays, so returning to the list does not replay it. The overlay draws only
 * and takes no pointer input, so touches reach the list below. It draws nothing
 * when [CompletionMotionConfig.animationsEnabled] is false.
 */
@Composable
fun DayClearedComet(
    trigger: Int,
    color: Color,
    modifier: Modifier = Modifier,
) {
    val motion = LocalCompletionMotion.current
    val cleared = motion.cleared
    val progress = remember { Animatable(0f) }
    val alpha = remember { Animatable(0f) }
    val firstTrigger = remember { trigger }

    LaunchedEffect(trigger) {
        if (trigger == firstTrigger || !motion.animationsEnabled) return@LaunchedEffect
        progress.snapTo(0f)
        alpha.snapTo(0f)
        val travel = cleared.sweepTravelMs
        launch {
            progress.animateTo(1f, tween(durationMillis = travel, easing = FastOutSlowInEasing))
        }
        launch {
            alpha.animateTo(1f, tween(durationMillis = cleared.fadeInMs, easing = FastOutLinearInEasing))
            delay((travel - cleared.fadeOutLeadMs - cleared.fadeInMs).coerceAtLeast(0).toLong())
            alpha.animateTo(0f, tween(durationMillis = cleared.fadeOutMs, easing = LinearOutSlowInEasing))
        }
    }

    if (!motion.animationsEnabled) return
    Canvas(modifier = modifier) {
        val a = alpha.value
        if (a <= 0.001f) return@Canvas
        val t = progress.value
        val radius = min(size.width, size.height) * cleared.sweepRadiusFraction
        val center = Offset(size.width / 2f, size.height / 2f)
        fun point(s: Float): Offset {
            val theta = PI * (1.0 - s)
            return Offset(
                center.x + (cos(theta) * radius).toFloat(),
                center.y - (sin(theta) * radius).toFloat(),
            )
        }
        val start = max(0f, t - cleared.sweepTail)
        val steps = 24
        val trail = Path().apply {
            for (k in 0..steps) {
                val p = point(start + (t - start) * k / steps)
                if (k == 0) moveTo(p.x, p.y) else lineTo(p.x, p.y)
            }
        }
        // Soft glow underlay, then the crisp trail, then the head.
        drawPath(
            path = trail,
            color = color.copy(alpha = a * 0.5f),
            style = Stroke(width = 7.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round),
        )
        drawPath(
            path = trail,
            color = color.copy(alpha = a * 0.9f),
            style = Stroke(width = 3.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round),
        )
        drawCircle(color = color.copy(alpha = a), radius = 11.dp.toPx(), center = point(t))
    }
}
