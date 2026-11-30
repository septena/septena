package app.septena.android.ui

import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.SnackbarVisuals
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import app.septena.core.generated.RegistryRules
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * The app's snackbar host, for a screen drawn above the list (the task page) that shows
 * its own toast: "Answered" with Undo (docs/AGENT_QUESTIONS_SPEC.md §4). Null outside it.
 */
internal val LocalToastHost = staticCompositionLocalOf<SnackbarHostState?> { null }

/** A snackbar with no Material timeout: [showToast] dismisses it. */
private class ToastVisuals(
    override val message: String,
    override val actionLabel: String?,
    override val withDismissAction: Boolean,
) : SnackbarVisuals {
    override val duration: SnackbarDuration = SnackbarDuration.Indefinite
}

/**
 * Shows a snackbar for exactly `RegistryRules.TOAST_DURATION_SECONDS`, the length every
 * Septena toast stays on screen. Material's Short and Long are 4 s and 10 s, so the
 * snackbar is Indefinite and a timer dismisses it. The timer starts when this snackbar
 * shows, not while it waits behind another one.
 */
suspend fun SnackbarHostState.showToast(
    message: String,
    actionLabel: String? = null,
    withDismissAction: Boolean = false,
): SnackbarResult = coroutineScope {
    val visuals = ToastVisuals(message, actionLabel, withDismissAction)
    val timer = launch {
        val shown = snapshotFlow { currentSnackbarData }.first { it?.visuals === visuals }
        delay(RegistryRules.TOAST_DURATION_SECONDS * 1_000L)
        shown?.dismiss()
    }
    try {
        showSnackbar(visuals)
    } finally {
        timer.cancel()
    }
}
