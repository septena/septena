package app.septena.android.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.StatSummary
import app.septena.core.UserStats
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.stringValue
import app.septena.ui.FruitAccents
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Logbook Rhythm (docs/USER_STATS_SPEC.md §6.2, ST3 #818), the same card as web
 * `LogbookRhythmCard.tsx`. Collapsed, it is the ST2 Weekly Reflection header. A tap opens
 * Foundations, Recent weeks and a Details disclosure. Every number comes from the core's
 * `summarizeStats`. No streak, no target, no red, no comparison with an earlier week.
 */

/** Weeks in Recent weeks (§6.2). */
internal const val RHYTHM_WEEKS = 12

internal data class RhythmWeek(val start: LocalDate, val done: Long, val letGo: Long, val label: String)

internal data class RhythmCounts(val capturedByYou: Long, val capturedByAgents: Long, val moved: Long)

internal data class LogbookRhythm(
    val done: Long,
    val letGo: Long,
    val sweeps: Long,
    /** Shown only above 0: nothing counts wrap-ups until Daily Review ships. */
    val wrapUps: Long,
    val recentSweepsCount: Long,
    val recentSweepsWeeks: Long,
    /** Oldest first, so the newest week sits on the right. */
    val weeks: List<RhythmWeek>,
    /** The largest Done or Let go in [weeks]: the one shared scale, 0 when all are empty. */
    val scaleMax: Long,
    val week: RhythmCounts,
    val month: RhythmCounts,
)

/** The registry copy of the `logbookRhythm` surface, with the two series labels of `weeklyReflection`. */
internal class LogbookRhythmCopy(private val fields: Map<String, JsonValue>, private val languageTag: String) {
    private fun text(group: String?, key: String, vararg params: Pair<String, Any>): String {
        val source = if (group == null) fields else (fields[group] as? JsonValue.ObjectValue)?.fields.orEmpty()
        var value = registryText(source[key].stringValue(), languageTag)
        for ((name, param) in params) value = value.replace("{$name}", param.toString())
        return value
    }

    fun expandTitle() = text(null, "expandTitle")
    fun collapseTitle() = text(null, "collapseTitle")
    fun foundations(key: String, vararg params: Pair<String, Any>) = text("foundations", key, *params)
    fun recentWeeks(key: String, vararg params: Pair<String, Any>) = text("recentWeeks", key, *params)
    fun details(key: String) = text("details", key)

    /** The fill of one Recent weeks series: the registry names the fruit and the side of it per appearance. */
    fun markColor(metric: String, isDark: Boolean, fallback: Color): Color {
        val mark = (fields["marks"] as? JsonValue.ArrayValue)?.values.orEmpty()
            .mapNotNull { (it as? JsonValue.ObjectValue)?.fields }
            .firstOrNull { it["metric"].stringValue() == metric } ?: return fallback
        val fruit = FruitAccents.all.firstOrNull { it.id == mark["fruit"].stringValue() } ?: return fallback
        val variant = mark[if (isDark) "darkVariant" else "lightVariant"].stringValue()
        return if (variant == "dark") fruit.dark else fruit.light
    }

    companion object {
        fun fromRegistry(languageTag: String) = LogbookRhythmCopy(
            RegistryCatalog.surface(RegistrySurfaceIds.LOGBOOK_RHYTHM)?.fields.orEmpty(),
            languageTag,
        )
    }
}

/** Short month and day ("Nov 24") in the app language. */
internal fun rhythmShortDate(day: LocalDate, languageTag: String): String {
    val locale = Locale.forLanguageTag(languageTag)
    val pattern = android.text.format.DateFormat.getBestDateTimePattern(locale, "MMMd")
    return day.format(DateTimeFormatter.ofPattern(pattern, locale))
}

/** The view model of the open card, from one `summarizeStats` answer. */
internal fun logbookRhythm(summary: StatSummary, copy: LogbookRhythmCopy, languageTag: String): LogbookRhythm {
    fun counts(totals: Map<String, Long>?) = RhythmCounts(
        capturedByYou = totals?.get(METRIC_CREATED) ?: 0L,
        capturedByAgents = totals?.get(METRIC_CREATED_AGENT) ?: 0L,
        moved = totals?.get(METRIC_DEFERRED) ?: 0L,
    )
    val weeks = summary.weeks.reversed().map { w ->
        val start = LocalDate.parse(w.start)
        val done = w.total(UserStats.METRIC_DONE)
        val letGo = w.total(UserStats.METRIC_LET_GO)
        RhythmWeek(
            start = start,
            done = done,
            letGo = letGo,
            label = copy.recentWeeks("weekLabel", "date" to rhythmShortDate(start, languageTag), "done" to done, "letGo" to letGo),
        )
    }
    return LogbookRhythm(
        done = summary.foundation(UserStats.METRIC_DONE),
        letGo = summary.foundation(UserStats.METRIC_LET_GO),
        sweeps = summary.foundation(METRIC_SWEEP),
        wrapUps = summary.foundation(METRIC_WRAP_UP),
        recentSweepsCount = summary.recentSweeps.count,
        recentSweepsWeeks = summary.recentSweeps.weeks,
        weeks = weeks,
        scaleMax = weeks.maxOfOrNull { maxOf(it.done, it.letGo) } ?: 0L,
        week = counts(summary.weeks.firstOrNull()?.totals),
        month = counts(summary.months.firstOrNull()?.totals),
    )
}

// registry/stats.json metric ids the Rhythm reads besides done and let_go.
private const val METRIC_SWEEP = "sweep"
private const val METRIC_WRAP_UP = "wrap_up"
private const val METRIC_CREATED = "created"
private const val METRIC_CREATED_AGENT = "created_agent"
private const val METRIC_DEFERRED = "deferred"

/** The open card's numbers, read again after every local write and every sync; null while closed. */
@Composable
private fun rememberLogbookRhythm(graph: AndroidAppGraph, languageTag: String, open: Boolean): LogbookRhythm? {
    val dataVersion by graph.sync.dataVersion.collectAsStateWithLifecycle()
    val rhythm by produceState<LogbookRhythm?>(null, graph, languageTag, dataVersion, open) {
        value = if (!open) {
            null
        } else {
            withContext(Dispatchers.IO) {
                runCatching {
                    val summary = UserStats.summarize(
                        graph.taskStore.statDays(),
                        graph.clock.today(graph.clock.now()),
                        weeks = RHYTHM_WEEKS,
                        months = 1,
                    )
                    logbookRhythm(summary, LogbookRhythmCopy.fromRegistry(languageTag), languageTag)
                }.getOrNull()
            }
        }
    }
    return rhythm
}

/**
 * The Logbook's Weekly Reflection card. It always opens collapsed: the open state is not synced
 * or stored. The whole ST2 part is the toggle; its label is `expandTitle` / `collapseTitle`.
 */
@Composable
internal fun LogbookRhythmCard(
    graph: AndroidAppGraph,
    reflection: WeeklyReflection,
    languageTag: String,
    isDark: Boolean,
    modifier: Modifier = Modifier,
) {
    var open by remember { mutableStateOf(false) }
    val copy = remember(languageTag) { LogbookRhythmCopy.fromRegistry(languageTag) }
    val rhythm = rememberLogbookRhythm(graph, languageTag, open)
    val toggleTitle = if (open) copy.collapseTitle() else copy.expandTitle()
    val shape = RoundedCornerShape(12.dp)
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(MaterialTheme.colorScheme.surface)
            .border(1.dp, hairline(), shape),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(onClickLabel = toggleTitle, role = Role.Button) { open = !open }
                .semantics { stateDescription = toggleTitle }
                .padding(horizontal = 16.dp, vertical = 12.dp),
        ) {
            WeeklyReflectionHeader(reflection = reflection, languageTag = languageTag, modifier = Modifier.padding(end = 20.dp))
            Chevron(
                open = open,
                size = 16.dp,
                color = tertiaryInk(),
                modifier = Modifier.align(Alignment.TopEnd),
            )
        }
        if (open && rhythm != null) {
            HorizontalDivider(color = hairline())
            RhythmBody(rhythm, copy, languageTag, isDark)
        }
    }
}

@Composable
private fun hairline(): Color = MaterialTheme.colorScheme.outlineVariant

/** Tertiary ink: the secondary ink at half strength (Apple `tertiaryLabel`, web `--text-tertiary`). */
@Composable
private fun tertiaryInk(): Color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f)

/** A small chevron that points down when closed and up when open. */
@Composable
private fun Chevron(open: Boolean, size: Dp, color: Color, modifier: Modifier = Modifier) {
    val turn by animateFloatAsState(if (open) 180f else 0f, label = "chevron")
    Canvas(modifier = modifier.size(size).rotate(turn)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = 1.5.dp.toPx()
        drawLine(color, Offset(w * 0.25f, h * 0.38f), Offset(w * 0.5f, h * 0.63f), stroke, StrokeCap.Round)
        drawLine(color, Offset(w * 0.5f, h * 0.63f), Offset(w * 0.75f, h * 0.38f), stroke, StrokeCap.Round)
    }
}

@Composable
private fun SectionTitle(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.Medium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(bottom = 8.dp),
    )
}

@Composable
private fun RhythmBody(rhythm: LogbookRhythm, copy: LogbookRhythmCopy, languageTag: String, isDark: Boolean) {
    val labels = remember(languageTag) { WeeklyReflectionCopy.fromRegistry(languageTag) }
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Column {
            SectionTitle(copy.foundations("title"))
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                FoundationCell(rhythm.done, labels.doneLabel, null, Modifier.weight(1f))
                FoundationCell(rhythm.letGo, labels.letGoLabel, null, Modifier.weight(1f))
                FoundationCell(
                    rhythm.sweeps,
                    copy.foundations("sweepsLabel"),
                    copy.foundations("recentSweeps", "count" to rhythm.recentSweepsCount, "weeks" to rhythm.recentSweepsWeeks),
                    Modifier.weight(1f),
                )
                if (rhythm.wrapUps > 0) {
                    FoundationCell(rhythm.wrapUps, copy.foundations("wrapUpsLabel"), null, Modifier.weight(1f))
                }
            }
            Text(
                text = copy.foundations("footer"),
                style = MaterialTheme.typography.labelSmall,
                color = tertiaryInk(),
                modifier = Modifier.padding(top = 8.dp),
            )
        }
        Column {
            SectionTitle(copy.recentWeeks("title"))
            RecentWeeksChart(
                rhythm = rhythm,
                copy = copy,
                languageTag = languageTag,
                doneLabel = labels.doneLabel,
                letGoLabel = labels.letGoLabel,
                doneColor = copy.markColor(UserStats.METRIC_DONE, isDark, MaterialTheme.colorScheme.onSurfaceVariant),
                letGoColor = copy.markColor(UserStats.METRIC_LET_GO, isDark, MaterialTheme.colorScheme.onSurfaceVariant),
            )
        }
        RhythmDetails(rhythm, copy)
    }
}

/** Number over label, with an optional tertiary note under the label. */
@Composable
private fun FoundationCell(value: Long, label: String, note: String?, modifier: Modifier) {
    Column(modifier = modifier.semantics(mergeDescendants = true) {}) {
        Text(
            text = value.toString(),
            style = MaterialTheme.typography.titleLarge.copy(fontFeatureSettings = "tnum"),
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Text(text = label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        note?.let {
            Text(
                text = it,
                style = MaterialTheme.typography.labelSmall,
                color = tertiaryInk(),
                modifier = Modifier.padding(top = 2.dp),
            )
        }
    }
}

// Chart geometry in units (web `RecentWeeksChart`): each week is an equal slot with two bars.
private const val BAR_W = 7f
private const val PAIR_GAP = 2f
private const val SLOT = 2 * BAR_W + PAIR_GAP + 10f
private const val PLOT_H = 56f
private const val MIN_BAR_H = 2f
private const val RADIUS = 2f
private val CHART_HEIGHT = 64.dp

/**
 * Done and Let go per week as paired thin bars on one shared scale. No axis, no grid, no
 * numbers on bars, no average or target line. An empty week is the baseline alone.
 */
@Composable
private fun RecentWeeksChart(
    rhythm: LogbookRhythm,
    copy: LogbookRhythmCopy,
    languageTag: String,
    doneLabel: String,
    letGoLabel: String,
    doneColor: Color,
    letGoColor: Color,
) {
    var active by remember { mutableStateOf<Int?>(null) }
    val n = rhythm.weeks.size
    val baseline = hairline()
    val chartLabel = copy.recentWeeks("chartLabel", "count" to n)
    Column {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(CHART_HEIGHT)
                .semantics { contentDescription = chartLabel },
        ) {
            Canvas(modifier = Modifier.fillMaxWidth().height(CHART_HEIGHT)) {
                if (n == 0) return@Canvas
                val sx = size.width / (n * SLOT)
                val sy = size.height / (PLOT_H + 1f)
                val baseY = (PLOT_H + 0.5f) * sy
                drawLine(baseline, Offset(0f, baseY), Offset(size.width, baseY), 1.dp.toPx())
                fun barHeight(v: Long): Float =
                    if (v <= 0 || rhythm.scaleMax <= 0) 0f else maxOf(MIN_BAR_H, v.toFloat() / rhythm.scaleMax * PLOT_H)
                rhythm.weeks.forEachIndexed { i, w ->
                    val alpha = if (active != null && active != i) 0.45f else 1f
                    val x = i * SLOT + (SLOT - (2 * BAR_W + PAIR_GAP)) / 2
                    for ((value, left, color) in listOf(
                        Triple(w.done, x, doneColor),
                        Triple(w.letGo, x + BAR_W + PAIR_GAP, letGoColor),
                    )) {
                        val h = barHeight(value)
                        if (h == 0f) continue
                        drawPath(
                            roundedTop(left * sx, (PLOT_H - h) * sy, BAR_W * sx, h * sy, minOf(RADIUS, h) * sy, minOf(RADIUS, h) * sx),
                            color = color.copy(alpha = color.alpha * alpha),
                        )
                    }
                }
            }
            // One target per week: it carries the week's line for screen readers, and a held
            // finger or the pointer on it shows that week in the legend line.
            Row(modifier = Modifier.fillMaxWidth().fillMaxHeight()) {
                rhythm.weeks.forEachIndexed { i, w ->
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxHeight()
                            .semantics { contentDescription = w.label }
                            .pointerInput(i) {
                                detectTapGestures(onPress = {
                                    active = i
                                    tryAwaitRelease()
                                    if (active == i) active = null
                                })
                            }
                            .pointerInput(i) {
                                awaitPointerEventScope {
                                    while (true) {
                                        when (awaitPointerEvent().type) {
                                            PointerEventType.Enter, PointerEventType.Move -> active = i
                                            PointerEventType.Exit -> if (active == i) active = null
                                        }
                                    }
                                }
                            },
                    )
                }
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            val small = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp)
            Text(rhythm.weeks.firstOrNull()?.let { rhythmShortDate(it.start, languageTag) }.orEmpty(), style = small, color = tertiaryInk())
            Text(copy.recentWeeks("thisWeek"), style = small, color = tertiaryInk())
        }
        Box(modifier = Modifier.fillMaxWidth().padding(top = 8.dp).heightIn(min = 16.dp)) {
            val legendStyle = MaterialTheme.typography.labelSmall
            val hovered = active?.let { rhythm.weeks.getOrNull(it) }
            if (hovered != null) {
                Text(
                    hovered.label,
                    style = legendStyle.copy(fontFeatureSettings = "tnum"),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Swatch(doneColor, doneLabel, legendStyle)
                    Swatch(letGoColor, letGoLabel, legendStyle)
                }
            }
        }
    }
}

@Composable
private fun Swatch(color: Color, label: String, style: TextStyle) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(modifier = Modifier.size(8.dp).clip(RoundedCornerShape(2.dp)).background(color))
        Text(label, style = style, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** A bar anchored to the baseline with rounded top corners only (web `roundedTop`). */
private fun roundedTop(x: Float, y: Float, w: Float, h: Float, ry: Float, rx: Float): Path = Path().apply {
    moveTo(x, y + h)
    lineTo(x, y + ry)
    quadraticTo(x, y, x + rx, y)
    lineTo(x + w - rx, y)
    quadraticTo(x + w, y, x + w, y + ry)
    lineTo(x + w, y + h)
    close()
}

/** The quiet Details disclosure: closed by default; open, a three-row table for this week and this month. */
@Composable
private fun RhythmDetails(rhythm: LogbookRhythm, copy: LogbookRhythmCopy) {
    var open by remember { mutableStateOf(false) }
    Column {
        Row(
            modifier = Modifier
                .clip(RoundedCornerShape(6.dp))
                .clickable(role = Role.Button) { open = !open }
                .semantics { stateDescription = if (open) copy.collapseTitle() else copy.expandTitle() }
                .padding(vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(
                copy.details("title"),
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Chevron(open = open, size = 14.dp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (!open) return@Column
        val header = MaterialTheme.typography.labelSmall
        val cell = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum")
        Row(modifier = Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 4.dp)) {
            Spacer(Modifier.weight(1f))
            Text(copy.details("thisWeek"), style = header, color = tertiaryInk(), textAlign = TextAlign.End, modifier = Modifier.width(88.dp))
            Text(copy.details("thisMonth"), style = header, color = tertiaryInk(), textAlign = TextAlign.End, modifier = Modifier.width(88.dp))
        }
        val rows = listOf(
            Triple(copy.details("capturedByYou"), rhythm.week.capturedByYou, rhythm.month.capturedByYou),
            Triple(copy.details("capturedByAgents"), rhythm.week.capturedByAgents, rhythm.month.capturedByAgents),
            Triple(copy.details("moved"), rhythm.week.moved, rhythm.month.moved),
        )
        rows.forEachIndexed { index, (label, week, month) ->
            if (index > 0) HorizontalDivider(color = hairline())
            Row(
                modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp).semantics(mergeDescendants = true) {},
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
                Text(week.toString(), style = cell, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.End, modifier = Modifier.width(88.dp))
                Text(month.toString(), style = cell, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.End, modifier = Modifier.width(88.dp))
            }
        }
    }
}

/**
 * Clear reflection stats (§6 item 4). Signed in: `POST /v1/stats/clear`, then the local table.
 * Signed out: the local table only. Sync pauses meanwhile, so a pull in flight cannot bring the
 * old rows back. A failed request changes nothing and throws. Tasks never change.
 */
internal suspend fun AndroidAppGraph.clearReflectionStats() {
    sync.pause()
    try {
        if (credentials.signedIn.value) taskBackend.clearStats()
        taskStore.clearStatDays()
    } finally {
        sync.resume()
    }
    sync.noteLocalChange()
}

/** The settings surface id of the Clear reflection stats row (registry/settings.json, page `privacy`). */
internal const val CLEAR_REFLECTION_STATS = "clear_reflection_stats"

/** Settings ▸ Privacy & Data, surface `clear_reflection_stats`: the row, its destructive prompt, and the failure line. */
@Composable
internal fun ClearReflectionStatsRow(graph: AndroidAppGraph, languageTag: String) {
    val scope = rememberCoroutineScope()
    var confirming by remember { mutableStateOf(false) }
    var working by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val reflection = RegistryCatalog.surface(RegistrySurfaceIds.WEEKLY_REFLECTION)?.fields.orEmpty()
    val prompt = RegistryCatalog.surface(RegistryPromptIds.CLEAR_REFLECTION_STATS)?.fields.orEmpty()
    fun text(fields: Map<String, JsonValue>, key: String) = registryText(fields[key].stringValue(), languageTag)

    ListItem(
        headlineContent = { Text(text(reflection, "clearTitle")) },
        supportingContent = if (failed) {
            { Text(text(reflection, "clearFailed"), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        } else {
            null
        },
        modifier = Modifier.fillMaxWidth().clickable(enabled = !working) {
            failed = false
            confirming = true
        },
    )
    if (!confirming) return
    AlertDialog(
        onDismissRequest = { if (!working) confirming = false },
        title = { Text(text(prompt, "title")) },
        text = { Text(text(prompt, "message")) },
        confirmButton = {
            TextButton(
                enabled = !working,
                onClick = {
                    working = true
                    scope.launch {
                        val result = runCatching { withContext(Dispatchers.IO + NonCancellable) { graph.clearReflectionStats() } }
                        working = false
                        confirming = false
                        failed = result.isFailure
                    }
                },
            ) {
                Text(text(prompt, "confirmTitle"), color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = {
            TextButton(enabled = !working, onClick = { confirming = false }) { Text(promptCancelTitle(languageTag)) }
        },
    )
}
