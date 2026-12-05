package app.septena.desktop

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalWindowInfo
import app.septena.core.generated.RegistryTodaySettleIn
import app.septena.ui.LocalCompletionMotion
import app.septena.ui.TodaySettleInBudget
import app.septena.ui.TodaySettleInConfig
import app.septena.ui.TodaySettleInGate
import app.septena.ui.TodaySettleInRun
import java.util.prefs.Preferences

/** The Today settle-in day in the user's Java preferences (docs/TODAY_SETTLE_IN_SPEC.md). Not synced. */
private class DesktopTodaySettleInBudget : TodaySettleInBudget {
    private val node = Preferences.userRoot().node("app/septena/windows")

    override var lastPlayedDay: String?
        get() = node.get(TodaySettleInBudget.LAST_PLAYED_DAY_KEY, null)
        set(value) {
            if (value == null) node.remove(TodaySettleInBudget.LAST_PLAYED_DAY_KEY)
            else node.put(TodaySettleInBudget.LAST_PLAYED_DAY_KEY, value)
        }
}

/**
 * The once-a-day Today settle-in. The window gaining focus (launch, or coming back to the
 * front) arms it; it plays when Today has loaded its rows, once per day on this device. A
 * list switch drops the arm and any run.
 */
@Composable
internal fun rememberDesktopTodaySettleIn(
    isToday: Boolean,
    loaded: Boolean,
    rowCount: Int,
    today: () -> String,
): TodaySettleInRun {
    val run = remember {
        TodaySettleInRun(
            TodaySettleInConfig(
                staggerMs = RegistryTodaySettleIn.STAGGER_MS,
                durationMs = RegistryTodaySettleIn.DURATION_MS,
                maxRows = RegistryTodaySettleIn.MAX_ROWS,
                riseDistance = RegistryTodaySettleIn.RISE_DISTANCE,
                armMs = RegistryTodaySettleIn.ARM_MS,
            ),
        )
    }
    val gate = remember { TodaySettleInGate(run.config, DesktopTodaySettleInBudget()) }
    val animationsEnabled = LocalCompletionMotion.current.animationsEnabled
    val focused = LocalWindowInfo.current.isWindowFocused
    var armTick by remember { mutableIntStateOf(0) }
    LaunchedEffect(focused) {
        if (!focused) return@LaunchedEffect
        gate.arm(System.currentTimeMillis())
        armTick += 1
    }
    LaunchedEffect(armTick, isToday, rowCount, loaded) {
        if (!isToday) {
            gate.disarm()
            run.stop()
            return@LaunchedEffect
        }
        if (!loaded || gate.armedAtMs == null) return@LaunchedEffect
        val plays = gate.consume(
            nowMs = System.currentTimeMillis(),
            isToday = true,
            rowCount = rowCount,
            reduceMotion = !animationsEnabled,
            today = today(),
        )
        if (plays) run.start()
    }
    return run
}
