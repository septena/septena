package app.septena.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.TimeSource

/**
 * The two remote moments (docs/HAPTICS_SPEC.md §3.1, `registry/tokens.json` `motion.remoteMoment`):
 * an agent reply pops the row's unread corner dot, a hand-back slides the row into Review ▸
 * Finished work. Populated by the host from `RegistryRemoteMomentMotion`; the defaults equal the
 * token values. [reduceMotion] is the system Reduce Motion (Android: animator scale 0): the dot
 * and the row appear at rest.
 */
data class RemoteMomentMotionConfig(
    val dotPopMs: Int = 420,
    val dotFromScale: Float = 0.1f,
    val dotPeakScale: Float = 1.4f,
    val handBackMs: Int = 460,
    val handBackDistance: Int = 28,
    val reduceMotion: Boolean = false,
)

/** When a remote moment was marked. A row composed later than this window draws at rest (a scroll back is not a moment). */
typealias RemoteMomentMark = TimeSource.Monotonic.ValueTimeMark

/** A new mark for a moment the view model just found. */
fun remoteMomentMark(): RemoteMomentMark = TimeSource.Monotonic.markNow()

private val FRESH_WINDOW = 1500.milliseconds

private fun RemoteMomentMark?.isFresh(): Boolean = this != null && elapsedNow() < FRESH_WINDOW

/**
 * The unread-context corner dot (docs/TASK_ROW_LANGUAGE_SPEC.md §3.1): a 7 dp accent dot with a
 * 1.5 dp halo in the card color, centered on the top-trailing corner of the 17 dp box. When
 * [poppedAt] is fresh it pops in from `dotFromScale` through `dotPeakScale` to rest.
 */
@Composable
internal fun UnreadCornerDot(poppedAt: RemoteMomentMark?, modifier: Modifier = Modifier) {
    val motion = LocalCompletionMotion.current.remoteMoment
    val pops = poppedAt.isFresh() && !motion.reduceMotion
    val scale = remember { Animatable(if (pops) motion.dotFromScale else 1f) }
    LaunchedEffect(poppedAt) {
        if (!poppedAt.isFresh() || motion.reduceMotion) {
            scale.snapTo(1f)
            return@LaunchedEffect
        }
        scale.snapTo(motion.dotFromScale)
        scale.animateTo(
            targetValue = 1f,
            animationSpec = keyframes {
                durationMillis = motion.dotPopMs
                motion.dotFromScale at 0 using FastOutSlowInEasing
                motion.dotPeakScale at (motion.dotPopMs * 0.55f).toInt() using FastOutSlowInEasing
            },
        )
    }
    val from = motion.dotFromScale
    Box(modifier = modifier.size(17.dp), contentAlignment = Alignment.TopEnd) {
        Box(
            modifier = Modifier
                .offset(x = 4.25.dp, y = (-4.25).dp)
                .size(8.5.dp)
                .graphicsLayer {
                    scaleX = scale.value
                    scaleY = scale.value
                    // Fully opaque by the time the dot reaches its resting size on the way up.
                    alpha = ((scale.value - from) / (1f - from)).coerceIn(0f, 1f)
                }
                // The halo: a 1.5 dp ring in the card color around the accent dot (iOS strokes the 7 pt dot).
                .background(MaterialTheme.colorScheme.surface, CircleShape)
                .padding(1.5.dp)
                .background(MaterialTheme.colorScheme.primary, CircleShape),
        )
    }
}

/**
 * The hand-back slide (`motion.remoteMoment`): a row an agent just handed back comes in from the
 * leading edge by `handBackDistance` dp and fades in over `handBackMs`. Mirrors in RTL.
 */
@Composable
fun Modifier.handBackSlideIn(handedBackAt: RemoteMomentMark?): Modifier {
    val motion = LocalCompletionMotion.current.remoteMoment
    val slides = handedBackAt.isFresh() && !motion.reduceMotion
    val progress = remember(handedBackAt) { Animatable(if (slides) 0f else 1f) }
    LaunchedEffect(handedBackAt) {
        if (progress.value < 1f) {
            progress.animateTo(1f, tween(motion.handBackMs, easing = FastOutSlowInEasing))
        }
    }
    val distancePx = with(LocalDensity.current) { motion.handBackDistance.dp.toPx() }
    val leading = if (LocalLayoutDirection.current == LayoutDirection.Rtl) 1f else -1f
    return graphicsLayer {
        val p = progress.value
        translationX = leading * distancePx * (1f - p)
        alpha = p
    }
}
