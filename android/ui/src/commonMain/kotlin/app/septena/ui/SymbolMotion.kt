package app.septena.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.tween
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.graphics.graphicsLayer
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * Symbol motion (`registry/tokens.json` `motion.symbols`, docs/DesignSpec.md §9).
 * Apple plays an SF Symbol effect per moment; Compose plays the nearest
 * equivalent `kind` on the icon: `pop` (bounce), `shake` (wiggle), `draw`
 * (draw-on) and `breathe`. The host fills this from `RegistrySymbolMotion`;
 * the defaults equal the token values. [reduceMotion] is the system setting:
 * when it is on, no symbol moves.
 */
data class SymbolMotionConfig(
    val popMs: Int = 420,
    val popPeakScale: Float = 1.22f,
    val shakeMs: Int = 520,
    val shakeDegrees: Float = 14f,
    val drawMs: Int = 520,
    val drawFromScale: Float = 0.6f,
    val breatheMs: Int = 1600,
    val breatheMinScale: Float = 0.88f,
    val breatheMinOpacity: Float = 0.55f,
    val reduceMotion: Boolean = false,
)

val LocalSymbolMotion = staticCompositionLocalOf { SymbolMotionConfig() }

private fun SymbolMotionConfig.durationOf(kind: String): Int = when (kind) {
    "shake" -> shakeMs
    "draw" -> drawMs
    "breathe" -> breatheMs
    else -> popMs
}

/**
 * Plays the moment on the icon. [kind] and [trigger] come from the moment
 * (`RegistrySymbolMotion.STAR.kind`, `.trigger`):
 * - `change`: once each time [value] changes, never on first composition.
 *   With [whenTrue], only when [value] turns `true`.
 * - `appear`: once when the icon enters composition.
 * - `active`: for as long as [active] is true.
 */
fun Modifier.symbolMotion(
    kind: String,
    trigger: String,
    value: Any? = null,
    whenTrue: Boolean = false,
    active: Boolean = false,
): Modifier = composed {
    val config = LocalSymbolMotion.current
    // An `appear` moment plays once per place in the screen: a row that
    // scrolls out and back keeps this, so it does not play again.
    val played = rememberSaveable { mutableStateOf(false) }
    val hiddenAtStart = kind == "draw" && trigger == "appear" && !config.reduceMotion && !played.value
    val progress = remember { Animatable(if (hiddenAtStart) 0f else 1f) }
    val first = remember { mutableListOf(value) }
    val duration = config.durationOf(kind)

    when (trigger) {
        "active" -> LaunchedEffect(active, config.reduceMotion) {
            if (active && !config.reduceMotion) {
                progress.snapTo(0f)
                progress.animateTo(1f, infiniteRepeatable(tween(duration, easing = LinearEasing), RepeatMode.Restart))
            } else {
                progress.snapTo(1f)
            }
        }
        "appear" -> LaunchedEffect(Unit) {
            if (config.reduceMotion || played.value) {
                progress.snapTo(1f)
                return@LaunchedEffect
            }
            played.value = true
            progress.snapTo(0f)
            progress.animateTo(1f, tween(duration, easing = LinearEasing))
        }
        else -> LaunchedEffect(value) {
            val previous = first[0]
            first[0] = value
            if (previous == value || config.reduceMotion) return@LaunchedEffect
            if (whenTrue && value != true) return@LaunchedEffect
            progress.snapTo(0f)
            progress.animateTo(1f, tween(duration, easing = LinearEasing))
        }
    }

    graphicsLayer {
        val t = progress.value
        when (kind) {
            "shake" -> {
                rotationZ = config.shakeDegrees * sin(t * 4f * PI.toFloat()) * (1f - t)
            }
            "draw" -> {
                val e = 1f - (1f - t) * (1f - t)
                alpha = e
                val s = config.drawFromScale + (1f - config.drawFromScale) * e
                scaleX = s
                scaleY = s
            }
            "breathe" -> {
                val wave = ((1f - cos(t * 2f * PI.toFloat())) / 2f)
                val s = 1f - (1f - config.breatheMinScale) * wave
                scaleX = s
                scaleY = s
                alpha = 1f - (1f - config.breatheMinOpacity) * wave
            }
            else -> {
                val s = 1f + (config.popPeakScale - 1f) * sin(t * PI.toFloat())
                scaleX = s
                scaleY = s
            }
        }
    }
}
