package app.septena.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin
import kotlin.random.Random

/** SwiftUI `.easeOut`, the curve of the Apple burst. */
private val BurstEaseOut = CubicBezierEasing(0f, 0f, 0.58f, 1f)

/** One spark: its end offset (dp, positive y is down), size (dp), end spin and shape. */
private class BurstSpark(
    val endX: Float,
    val endY: Float,
    val size: Float,
    val endRotation: Float,
    val isSquare: Boolean,
)

private fun makeSparks(cleared: ClearedMotionConfig): List<BurstSpark> {
    val minD = cleared.minDistance.toFloat()
    val maxD = max(cleared.maxDistance, cleared.minDistance).toFloat()
    val minS = cleared.minSparkSize.toFloat()
    val maxS = max(cleared.maxSparkSize, cleared.minSparkSize).toFloat()
    val spin = cleared.spinDegrees.toFloat()
    return List(cleared.sparkCount.coerceAtLeast(0)) { index ->
        val angle = Random.nextDouble(0.0, 2 * PI)
        val distance = minD + Random.nextFloat() * (maxD - minD)
        BurstSpark(
            endX = (cos(angle) * distance).toFloat(),
            endY = (sin(angle) * distance).toFloat() + cleared.gravity,
            size = minS + Random.nextFloat() * (maxS - minS),
            endRotation = -spin + Random.nextFloat() * 2 * spin,
            isSquare = index % 2 == 0,
        )
    }
}

/**
 * The day-cleared burst (Apple `DayClearedBurst`): a bright ring punches out from the
 * center while sparks fly out, drift down, spin and fade. Timings, distances and
 * sizes come from [CompletionMotionConfig.cleared] (`registry/tokens.json`
 * `motion.cleared`). Android has no day dial, so the burst centers on this overlay.
 *
 * Plays once each time [trigger] goes up while this overlay is on screen. The value it
 * first composes with never plays, so returning to the list does not replay it. The
 * overlay draws only and takes no pointer input, so touches reach the list below. It
 * draws nothing when [CompletionMotionConfig.animationsEnabled] is false.
 */
@Composable
fun DayClearedBurst(
    trigger: Int,
    color: Color,
    modifier: Modifier = Modifier,
) {
    val motion = LocalCompletionMotion.current
    val cleared = motion.cleared
    // Both start finished, so nothing draws until a trigger.
    val travel = remember { Animatable(1f) }
    val core = remember { Animatable(1f) }
    val sparks = remember { mutableStateOf(emptyList<BurstSpark>()) }
    val firstTrigger = remember { trigger }

    LaunchedEffect(trigger) {
        if (trigger == firstTrigger || !motion.animationsEnabled) return@LaunchedEffect
        sparks.value = makeSparks(cleared)
        travel.snapTo(0f)
        core.snapTo(0f)
        launch {
            travel.animateTo(1f, tween(durationMillis = cleared.travelMs, easing = BurstEaseOut))
        }
        launch {
            core.animateTo(1f, tween(durationMillis = cleared.corePopMs, easing = BurstEaseOut))
        }
    }

    if (!motion.animationsEnabled) return
    Canvas(modifier = modifier) {
        val t = travel.value
        val c = core.value
        if (t >= 1f && c >= 1f) return@Canvas
        val center = Offset(size.width / 2f, size.height / 2f)

        // The core ring: scale 0.2 to the peak, opacity from the token to 0.
        if (c < 1f) {
            val scale = 0.2f + (cleared.corePeakScale - 0.2f) * c
            val ringAlpha = cleared.coreOpacity * (1f - c)
            val strokeWidth = 4.dp.toPx() * scale
            val radius = cleared.coreDiameter.dp.toPx() / 2f * scale
            drawCircle(
                color = color.copy(alpha = ringAlpha.coerceIn(0f, 1f)),
                radius = radius,
                center = center,
                style = Stroke(width = strokeWidth),
            )
        }

        // The sparks: from the center to their end offset, spinning and fading out.
        if (t < 1f) {
            val alpha = (1f - t).coerceIn(0f, 1f)
            val corner = CornerRadius(1.5.dp.toPx())
            for (spark in sparks.value) {
                val sparkCenter = Offset(
                    center.x + spark.endX.dp.toPx() * t,
                    center.y + spark.endY.dp.toPx() * t,
                )
                val side = spark.size.dp.toPx()
                val sparkColor = color.copy(alpha = alpha)
                if (spark.isSquare) {
                    rotate(degrees = spark.endRotation * t, pivot = sparkCenter) {
                        drawRoundRect(
                            color = sparkColor,
                            topLeft = Offset(sparkCenter.x - side / 2f, sparkCenter.y - side / 2f),
                            size = Size(side, side),
                            cornerRadius = corner,
                        )
                    }
                } else {
                    drawCircle(color = sparkColor, radius = side / 2f, center = sparkCenter)
                }
            }
        }
    }
}
