package app.septena.android.ui

import android.content.Context
import android.media.AudioAttributes
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import app.septena.core.generated.RegistryHapticBeat
import app.septena.core.generated.RegistryHapticPattern
import app.septena.core.generated.RegistryHaptics
import app.septena.ui.LocalTaskHaptics
import app.septena.ui.TaskHaptics
import kotlinx.coroutines.flow.Flow

/**
 * One haptic, by meaning (docs/HAPTICS_SPEC.md §2): an event verb or a composed pattern.
 * A view model emits these at the gesture; the screen plays them with [SeptenaHaptics].
 */
sealed interface HapticCue {
    /** A [RegistryHaptics] event id (press, selection, commit, threshold, success, warning). */
    data class Event(val id: String) : HapticCue
    data class Pattern(val pattern: RegistryHapticPattern) : HapticCue
}

/**
 * The Android haptic player: the six verbs and the composed patterns of
 * `registry/tokens.json` `haptics`. Verbs play through [View.performHapticFeedback]
 * with the constant the registry names, so the system touch-feedback setting
 * applies. Patterns play as [VibrationEffect.Composition] with touch usage
 * when the device supports the primitives, else the pattern's fallback event.
 */
class SeptenaHaptics(private val view: View) : TaskHaptics {
    private val vibrator: Vibrator? = vibratorOf(view.context)

    override fun press() = event(RegistryHaptics.PRESS)
    override fun selection() = event(RegistryHaptics.SELECTION)
    override fun commit() = event(RegistryHaptics.COMMIT)
    override fun threshold() = event(RegistryHaptics.THRESHOLD)
    override fun success() = event(RegistryHaptics.SUCCESS)
    override fun warning() = event(RegistryHaptics.WARNING)

    fun play(cue: HapticCue) = when (cue) {
        is HapticCue.Event -> event(cue.id)
        is HapticCue.Pattern -> play(cue.pattern)
    }

    /** Plays the event [id] with the HapticFeedbackConstants name in `RegistryHaptics.EVENT_FEEDBACK`. */
    fun event(id: String) {
        val name = RegistryHaptics.EVENT_FEEDBACK[id] ?: return
        val constant = feedbackConstant(name) ?: return
        view.performHapticFeedback(constant)
    }

    /** Plays [pattern] as composed primitives, or its fallback event on a device without them. */
    fun play(pattern: RegistryHapticPattern) {
        val effect = composition(pattern)
        if (effect == null || !touchFeedbackOn()) {
            if (effect == null) event(pattern.fallback)
            return
        }
        val played = runCatching {
            val target = vibrator ?: error("no vibrator")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                target.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH))
            } else {
                // Before API 33 the audio usage selects the touch vibration channel.
                @Suppress("DEPRECATION")
                target.vibrate(
                    effect,
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION).build(),
                )
            }
        }.isSuccess
        if (!played) event(pattern.fallback)
    }

    /**
     * The pattern as a composition: a transient beat is CLICK (sharp) or TICK (soft), a
     * continuous beat is SLOW_RISE. Intensity is the scale; atMs sets the delay after the
     * previous primitive ends. Null when the API or the device cannot play it.
     */
    private fun composition(pattern: RegistryHapticPattern): VibrationEffect? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
        val target = vibrator ?: return null
        if (!target.hasVibrator() || pattern.beats.isEmpty()) return null
        val primitives = pattern.beats.map(::primitiveOf)
        val distinct = primitives.distinct().toIntArray()
        if (!target.areAllPrimitivesSupported(*distinct)) return null
        val durations: Map<Int, Int> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            distinct.zip(target.getPrimitiveDurations(*distinct).toList()).toMap()
        } else {
            emptyMap()
        }
        val composition = VibrationEffect.startComposition()
        var previousEndMs = 0
        pattern.beats.sortedBy(RegistryHapticBeat::atMs).forEach { beat ->
            val primitive = primitiveOf(beat)
            val delay = (beat.atMs - previousEndMs).coerceAtLeast(0)
            composition.addPrimitive(primitive, beat.intensity.coerceIn(0f, 1f), delay)
            previousEndMs = maxOf(previousEndMs, beat.atMs) + (durations[primitive] ?: 0)
        }
        return runCatching { composition.compose() }.getOrNull()
    }

    private fun primitiveOf(beat: RegistryHapticBeat): Int = when {
        beat.continuous -> VibrationEffect.Composition.PRIMITIVE_SLOW_RISE
        beat.sharpness >= SHARP_BEAT -> VibrationEffect.Composition.PRIMITIVE_CLICK
        else -> VibrationEffect.Composition.PRIMITIVE_TICK
    }

    /**
     * API 33+ applies the touch-feedback setting to USAGE_TOUCH itself. Before that,
     * the vibrator ignores it, so read the setting here.
     */
    private fun touchFeedbackOn(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return true
        @Suppress("DEPRECATION")
        return Settings.System.getInt(view.context.contentResolver, Settings.System.HAPTIC_FEEDBACK_ENABLED, 1) != 0
    }

    private companion object {
        /** A transient beat at this sharpness or above plays CLICK, below it TICK. */
        const val SHARP_BEAT = 0.5f

        fun vibratorOf(context: Context): Vibrator? =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                context.getSystemService(VibratorManager::class.java)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                context.getSystemService(Vibrator::class.java)
            }

        /**
         * The HapticFeedbackConstants value for a registry name. A constant newer than the
         * device falls back to the nearest older one of the same meaning.
         */
        fun feedbackConstant(name: String): Int? {
            val sdk = Build.VERSION.SDK_INT
            return when (name) {
                "VIRTUAL_KEY" -> HapticFeedbackConstants.VIRTUAL_KEY
                "KEYBOARD_TAP" -> HapticFeedbackConstants.KEYBOARD_TAP
                "LONG_PRESS" -> HapticFeedbackConstants.LONG_PRESS
                "CLOCK_TICK" -> HapticFeedbackConstants.CLOCK_TICK
                "CONTEXT_CLICK" -> HapticFeedbackConstants.CONTEXT_CLICK
                "TEXT_HANDLE_MOVE" -> if (sdk >= Build.VERSION_CODES.O_MR1) {
                    HapticFeedbackConstants.TEXT_HANDLE_MOVE
                } else {
                    HapticFeedbackConstants.CLOCK_TICK
                }
                "CONFIRM" -> if (sdk >= Build.VERSION_CODES.R) {
                    HapticFeedbackConstants.CONFIRM
                } else {
                    HapticFeedbackConstants.CONTEXT_CLICK
                }
                "REJECT" -> if (sdk >= Build.VERSION_CODES.R) {
                    HapticFeedbackConstants.REJECT
                } else {
                    HapticFeedbackConstants.LONG_PRESS
                }
                "GESTURE_START" -> if (sdk >= Build.VERSION_CODES.R) {
                    HapticFeedbackConstants.GESTURE_START
                } else {
                    HapticFeedbackConstants.VIRTUAL_KEY
                }
                "GESTURE_END" -> if (sdk >= Build.VERSION_CODES.R) {
                    HapticFeedbackConstants.GESTURE_END
                } else {
                    HapticFeedbackConstants.CONTEXT_CLICK
                }
                "GESTURE_THRESHOLD_ACTIVATE" -> if (sdk >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE
                } else {
                    HapticFeedbackConstants.LONG_PRESS
                }
                "SEGMENT_TICK" -> if (sdk >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    HapticFeedbackConstants.SEGMENT_TICK
                } else {
                    HapticFeedbackConstants.CLOCK_TICK
                }
                "TOGGLE_ON" -> if (sdk >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    HapticFeedbackConstants.TOGGLE_ON
                } else {
                    HapticFeedbackConstants.CLOCK_TICK
                }
                "TOGGLE_OFF" -> if (sdk >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    HapticFeedbackConstants.TOGGLE_OFF
                } else {
                    HapticFeedbackConstants.CLOCK_TICK
                }
                "DRAG_START" -> if (sdk >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    HapticFeedbackConstants.DRAG_START
                } else {
                    HapticFeedbackConstants.LONG_PRESS
                }
                else -> null
            }
        }
    }
}

/** The completion pattern of a task by where it was done (Apple `TaskCelebration.completed`). */
fun completionPattern(isToday: Boolean, clearedToday: Boolean): RegistryHapticPattern = when {
    clearedToday -> RegistryHaptics.DAY_CLEARED
    isToday -> RegistryHaptics.TASK_DONE_TODAY
    else -> RegistryHaptics.TASK_DONE
}

/** The haptic player the theme provides, or one for this view outside the theme. */
@Composable
fun rememberSeptenaHaptics(): SeptenaHaptics {
    val provided = LocalTaskHaptics.current as? SeptenaHaptics
    val view = LocalView.current
    return provided ?: remember(view) { SeptenaHaptics(view) }
}

/**
 * Plays the live-moment cues of [cues] (docs/HAPTICS_SPEC.md §3.1) while this screen is resumed,
 * so the app buzzes only in the foreground with the list on screen. A cue emitted while the
 * screen is not resumed has no collector and drops.
 */
@Composable
fun LiveHapticsEffect(cues: Flow<HapticCue>, haptics: SeptenaHaptics) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(cues, haptics, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { cues.collect(haptics::play) }
    }
}
