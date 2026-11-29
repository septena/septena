package app.septena.ui

import androidx.compose.runtime.staticCompositionLocalOf

/**
 * The haptic vocabulary for shared Compose code (docs/HAPTICS_SPEC.md §2).
 * Pick the verb by what the gesture means. The host decides the feel: on
 * Android that is `SeptenaHaptics` in the app module.
 */
interface TaskHaptics {
    /** A touch that starts something: lift a drag, open the composer. */
    fun press()
    /** Choose among options, or move between targets. */
    fun selection()
    /** A write landed: rename, schedule, move, reorder, star, add. */
    fun commit()
    /** A gesture crossed its commit point. */
    fun threshold()
    /** Something finished. */
    fun success()
    /** A destructive or cancelling write: delete, cancel. */
    fun warning()
}

/** The host's haptic player. Null in previews: then shared code plays nothing. */
val LocalTaskHaptics = staticCompositionLocalOf<TaskHaptics?> { null }
