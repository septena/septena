package app.septena.android.ui

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import app.septena.android.AndroidAppGraph
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryTodaySettleIn
import app.septena.ui.TodaySettleInBudget
import app.septena.ui.TodaySettleInConfig
import app.septena.ui.TodaySettleInGate
import app.septena.ui.TodaySettleInRun

/**
 * The Today settle-in day in its own SharedPreferences file
 * (docs/TODAY_SETTLE_IN_SPEC.md). Not the device-settings file: a write there
 * reloads every open list.
 */
class AndroidTodaySettleInBudget(context: Context) : TodaySettleInBudget {
    private val preferences = context.getSharedPreferences("septena-today-settle-in", Context.MODE_PRIVATE)

    override var lastPlayedDay: String?
        get() = preferences.getString(TodaySettleInBudget.LAST_PLAYED_DAY_KEY, null)
        set(value) {
            preferences.edit().putString(TodaySettleInBudget.LAST_PLAYED_DAY_KEY, value).apply()
        }
}

/** `registry/tokens.json` `motion.todaySettleIn`. */
fun registryTodaySettleIn() = TodaySettleInConfig(
    staggerMs = RegistryTodaySettleIn.STAGGER_MS,
    durationMs = RegistryTodaySettleIn.DURATION_MS,
    maxRows = RegistryTodaySettleIn.MAX_ROWS,
    riseDistance = RegistryTodaySettleIn.RISE_DISTANCE,
    armMs = RegistryTodaySettleIn.ARM_MS,
)

/**
 * The once-a-day Today settle-in. The app coming to the foreground (ON_START)
 * arms it; it plays when Today has loaded its rows, with system animations on,
 * once per day on this device. A list switch drops the arm and any run.
 */
@Composable
internal fun rememberTodaySettleIn(
    graph: AndroidAppGraph,
    state: TaskHomeUiState,
    destinationId: String?,
): TodaySettleInRun {
    val context = LocalContext.current
    val run = remember { TodaySettleInRun(registryTodaySettleIn()) }
    val gate = remember { TodaySettleInGate(run.config, AndroidTodaySettleInBudget(context.applicationContext)) }
    val systemAnimationsOn = rememberSystemAnimationsOn()
    var armTick by remember { mutableIntStateOf(0) }
    LifecycleEventEffect(Lifecycle.Event.ON_START) {
        gate.arm(System.currentTimeMillis())
        armTick += 1
    }
    val isToday = destinationId == RegistryDestinationIds.TODAY
    val rowCount = if (isToday) state.inboxTasks.size + state.tasks.size else 0
    LaunchedEffect(armTick, isToday, rowCount, state.hasLoaded) {
        if (!isToday) {
            gate.disarm()
            run.stop()
            return@LaunchedEffect
        }
        // The placeholder state before the first load is not the list.
        if (!state.hasLoaded || gate.armedAtMs == null) return@LaunchedEffect
        val plays = gate.consume(
            nowMs = System.currentTimeMillis(),
            isToday = true,
            rowCount = rowCount,
            reduceMotion = !systemAnimationsOn,
            today = graph.clock.today(graph.clock.now()).toString(),
        )
        if (plays) run.start()
    }
    return run
}
