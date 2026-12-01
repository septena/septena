package app.septena.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.UserStats
import app.septena.core.booleanValue
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.stringValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The Weekly Reflection of this week (docs/USER_STATS_SPEC.md §6, #56): Done and Let go as two equal
 * numbers, and at most one quiet note. Every number and the note come from the core's
 * `summarizeStats` over the local `stat_days` table; this file only renders them.
 */
data class WeeklyReflection(val done: Long, val letGo: Long, val note: String?)

/** The registry copy of the `weeklyReflection` surface. */
internal data class WeeklyReflectionCopy(
    val doneLabel: String,
    val letGoLabel: String,
    private val notes: Map<String, String>,
) {
    /** The note's text with its params filled in, or null when the registry has no text for it. */
    fun note(id: String, params: Map<String, Long>): String? {
        var text = notes[id]?.takeIf(String::isNotBlank) ?: return null
        for ((key, value) in params) text = text.replace("{$key}", value.toString())
        return text
    }

    companion object {
        fun fromRegistry(languageTag: String): WeeklyReflectionCopy {
            val surface = RegistryCatalog.surface(RegistrySurfaceIds.WEEKLY_REFLECTION)?.fields.orEmpty()
            val notes = (surface["notes"] as? JsonValue.ArrayValue)?.values.orEmpty()
                .mapNotNull { it as? JsonValue.ObjectValue }
                .mapNotNull { note ->
                    val id = note.fields["id"].stringValue() ?: return@mapNotNull null
                    id to registryText(note.fields["text"].stringValue(), languageTag)
                }
                .toMap()
            return WeeklyReflectionCopy(
                doneLabel = registryText(surface["doneLabel"].stringValue(), languageTag),
                letGoLabel = registryText(surface["letGoLabel"].stringValue(), languageTag),
                notes = notes,
            )
        }
    }
}

/** This week's reflection, or null while `showReflectionStats` is off (the counts stay). */
internal suspend fun AndroidAppGraph.weeklyReflection(copy: WeeklyReflectionCopy): WeeklyReflection? {
    val shows = syncedSettings.value(RegistrySettingKeys.SHOW_REFLECTION_STATS).booleanValue() ?: true
    if (!shows) return null
    val summary = UserStats.summarize(taskStore.statDays(), clock.today(clock.now()))
    val week = summary.weeks.firstOrNull()
    return WeeklyReflection(
        done = week?.total(UserStats.METRIC_DONE) ?: 0L,
        letGo = week?.total(UserStats.METRIC_LET_GO) ?: 0L,
        note = summary.note?.let { copy.note(it.id, it.params) },
    )
}

/** Reads the reflection again after every local write and every sync. */
@Composable
internal fun rememberWeeklyReflection(graph: AndroidAppGraph, languageTag: String): WeeklyReflection? {
    val dataVersion by graph.sync.dataVersion.collectAsStateWithLifecycle()
    val reflection by produceState<WeeklyReflection?>(null, graph, languageTag, dataVersion) {
        value = withContext(Dispatchers.IO) {
            runCatching { graph.weeklyReflection(WeeklyReflectionCopy.fromRegistry(languageTag)) }.getOrNull()
        }
    }
    return reflection
}

/**
 * The header at the top of the weekly sweep sheet and of the Logbook: Done and Let go side by side
 * with the same weight and style, then the note line when there is one. No red, no arrows, no
 * comparison with an earlier week. A quiet week shows its zeros calmly.
 */
@Composable
internal fun WeeklyReflectionHeader(
    reflection: WeeklyReflection,
    languageTag: String,
    modifier: Modifier = Modifier,
) {
    val copy = WeeklyReflectionCopy.fromRegistry(languageTag)
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            ReflectionFigure(reflection.done, copy.doneLabel, Modifier.weight(1f))
            ReflectionFigure(reflection.letGo, copy.letGoLabel, Modifier.weight(1f))
        }
        reflection.note?.let {
            Text(
                text = it,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** One standalone figure: the hero number over its label (DesignSpec §3: tabular figures). */
@Composable
private fun ReflectionFigure(value: Long, label: String, modifier: Modifier) {
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            text = value.toString(),
            style = MaterialTheme.typography.headlineSmall.copy(fontFeatureSettings = "tnum"),
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Text(
            text = label,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
