package app.septena.ui

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp

/**
 * The once-a-day Today settle-in (docs/TODAY_SETTLE_IN_SPEC.md): the first time the app
 * opens on a calendar day, the Today rows rise and fade into place one after another.
 * The numbers are `registry/tokens.json` `motion.todaySettleIn`; hosts fill them from
 * `RegistryTodaySettleIn`, and the defaults equal the token values.
 */
data class TodaySettleInConfig(
    val staggerMs: Int = 35,
    val durationMs: Int = 380,
    val maxRows: Int = 8,
    /** How far below its place a row starts, in dp. */
    val riseDistance: Int = 10,
    /** How long after the app opens the rows may still arrive and play. */
    val armMs: Int = 3000,
) {
    /** The first [maxRows] rows step by [staggerMs]; every later row starts with them at once. */
    fun delayMs(index: Int): Int = index.coerceIn(0, maxRows) * staggerMs

    val totalMs: Int get() = delayMs(maxRows) + durationMs
}

/** Where this device keeps the day the settle-in last played. Not synced. */
interface TodaySettleInBudget {
    var lastPlayedDay: String?

    companion object {
        const val LAST_PLAYED_DAY_KEY = "septena.ui.todaySettleInLastDay"
    }
}

/**
 * Arm on app open, consume when the Today rows are ready. Only an open arms it, so a list
 * switch never plays the motion. The same rule as Apple `TodaySettleInGate`.
 */
class TodaySettleInGate(
    private val config: TodaySettleInConfig,
    private val budget: TodaySettleInBudget,
) {
    var armedAtMs: Long? = null
        private set

    /** The app opened (launch or return to the foreground). */
    fun arm(nowMs: Long) {
        armedAtMs = nowMs
    }

    fun disarm() {
        armedAtMs = null
    }

    /**
     * True when the settle-in plays now; it then spends the day's budget. A list other than
     * Today, reduced motion or an expired arm disarms. An empty Today keeps the arm: the rows
     * can still be loading.
     */
    fun consume(nowMs: Long, isToday: Boolean, rowCount: Int, reduceMotion: Boolean, today: String): Boolean {
        val armedAt = armedAtMs ?: return false
        if (!isToday || reduceMotion || nowMs - armedAt > config.armMs) {
            armedAtMs = null
            return false
        }
        if (rowCount == 0) return false
        armedAtMs = null
        val spent = runCatching { budget.lastPlayedDay == today }.getOrDefault(false)
        if (spent) return false
        runCatching { budget.lastPlayedDay = today }
        return true
    }
}

/** One settle-in run. Rows read their progress by display index while it runs. */
@Stable
class TodaySettleInRun(val config: TodaySettleInConfig = TodaySettleInConfig()) {
    var isRunning by mutableStateOf(false)
        private set
    private var elapsedMs by mutableLongStateOf(0L)
    internal var runId by mutableIntStateOf(0)
        private set

    fun start() {
        elapsedMs = 0L
        isRunning = true
        runId += 1
    }

    /** Rows show in place at once (a list switch). */
    fun stop() {
        isRunning = false
    }

    internal suspend fun runClock() {
        if (!isRunning) return
        val start = withFrameMillis { it }
        while (isRunning) {
            val now = withFrameMillis { it }
            elapsedMs = now - start
            if (elapsedMs >= config.totalMs) break
        }
        isRunning = false
    }

    /** 0 below its place and invisible, 1 in place. */
    fun progress(index: Int): Float {
        if (!isRunning) return 1f
        val t = ((elapsedMs - config.delayMs(index)).toFloat() / config.durationMs).coerceIn(0f, 1f)
        return SettleEasing.transform(t)
    }
}

private val SettleEasing = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

/** Drives [run]'s clock while it runs. Put it once, beside the list. */
@Composable
fun TodaySettleInClock(run: TodaySettleInRun?) {
    if (run == null) return
    LaunchedEffect(run, run.runId) { run.runClock() }
}

/**
 * The row at display [index] of [run] waits below its place, then rises and fades in. A
 * negative index, no run, or a finished run: the row stays as it is.
 */
@Composable
fun Modifier.todaySettleIn(run: TodaySettleInRun?, index: Int): Modifier {
    if (run == null || index < 0 || !run.isRunning) return this
    val rise = with(LocalDensity.current) { run.config.riseDistance.dp.toPx() }
    return this.graphicsLayer {
        val p = run.progress(index)
        alpha = p
        translationY = (1f - p) * rise
    }
}
