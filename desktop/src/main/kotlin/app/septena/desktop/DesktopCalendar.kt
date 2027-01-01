package app.septena.desktop

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import app.septena.core.generated.RegistryCalendarEvent
import app.septena.core.generated.RegistryRules
import app.septena.transport.AccessHttpException
import app.septena.transport.CalendarEventsResult
import app.septena.transport.CalendarSource
import app.septena.transport.CalendarSourceError
import app.septena.transport.SeptenaCalendarClient
import app.septena.ui.CalendarAgendaMapper
import app.septena.ui.CalendarAgendaRow
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.ZoneId

/**
 * Fetches and caches server-provided calendar events (`GET /v1/calendar/events`) for Today and
 * Upcoming (`docs/TASK_TIMES_AND_ICAL_SPEC.md` §5.2, #1537).
 *
 * Refreshes when the day rolls over and at most once every [MIN_REFRESH_INTERVAL_MS] (5 minutes),
 * unless [force] is set (for example, immediately after adding/removing a calendar source or
 * toggling visibility in Settings ▸ Calendar).
 */
internal class DesktopCalendarModel(
    private val fetchEvents: suspend (from: String, to: String) -> CalendarEventsResult,
) {
    constructor(client: SeptenaCalendarClient) : this(client::events)

    var events by mutableStateOf<List<RegistryCalendarEvent>>(emptyList())
        private set
    var errors by mutableStateOf<List<CalendarSourceError>>(emptyList())
        private set
    var fetchedAtMillis by mutableStateOf<Long?>(null)
        private set
    var fetchedDay by mutableStateOf<LocalDate?>(null)
        private set
    var loading by mutableStateOf(false)
        private set

    /** True when the cache is cold, the day changed, [MIN_REFRESH_INTERVAL_MS] elapsed, or [force] is set. */
    fun shouldRefresh(nowMillis: Long, today: LocalDate, force: Boolean = false): Boolean {
        if (force) return true
        val lastDay = fetchedDay ?: return true
        if (lastDay != today) return true
        val lastAt = fetchedAtMillis ?: return true
        return (nowMillis - lastAt) >= MIN_REFRESH_INTERVAL_MS
    }

    /**
     * Loads `[today, today + UPCOMING_CALENDAR_DAYS]` when [shouldRefresh] allows it.
     * Network failures leave any previously fetched events in place and never throw.
     */
    suspend fun refreshEventsIfNeeded(
        today: LocalDate,
        nowMillis: Long,
        force: Boolean = false,
    ): Boolean {
        if (loading || !shouldRefresh(nowMillis, today, force)) return false
        loading = true
        return try {
            val from = today.toString()
            val to = today.plusDays(RegistryRules.UPCOMING_CALENDAR_DAYS).toString()
            val result = withContext(Dispatchers.IO) { fetchEvents(from, to) }
            events = result.events
            errors = result.errors
            fetchedDay = today
            fetchedAtMillis = nowMillis
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            false
        } finally {
            loading = false
        }
    }

    /** Projects cached events onto Today's Agenda rows, respecting synced [hiddenTitles]. */
    fun todayRows(
        today: LocalDate,
        hiddenTitles: Set<String>,
        languageTag: String,
        zoneId: ZoneId = ZoneId.systemDefault(),
    ): List<CalendarAgendaRow> = CalendarAgendaMapper.toAgendaRows(
        events = events,
        startDay = today,
        dayCount = 1,
        hiddenTitles = hiddenTitles,
        includeDayLabel = false,
        languageTag = languageTag,
        zoneId = zoneId,
    )

    /** Projects cached events onto Upcoming's next 30 day buckets, respecting synced [hiddenTitles]. */
    fun upcomingRows(
        today: LocalDate,
        hiddenTitles: Set<String>,
        languageTag: String,
        zoneId: ZoneId = ZoneId.systemDefault(),
    ): List<CalendarAgendaRow> = CalendarAgendaMapper.toAgendaRows(
        events = events,
        startDay = today.plusDays(1),
        dayCount = RegistryRules.UPCOMING_CALENDAR_DAYS.toInt(),
        hiddenTitles = hiddenTitles,
        includeDayLabel = true,
        languageTag = languageTag,
        zoneId = zoneId,
    )

    companion object {
        const val MIN_REFRESH_INTERVAL_MS: Long = 5 * 60 * 1000L
    }
}

/**
 * Settings ▸ Calendar subscribed calendar sources section (`GET/POST/DELETE /v1/calendar/sources`).
 * Displays the registry privacy note stating that Septena's server reads the calendar, allows
 * pasting an `https://` or `webcal://` private address, toggling hidden calendars via the synced
 * `calendarHiddenTitles` setting, and removing sources.
 */
@Composable
internal fun DesktopCalendarSourcesSection(
    client: SeptenaCalendarClient,
    hiddenTitles: Set<String>,
    showCalendarEvents: Boolean,
    languageTag: String,
    onToggleHidden: ((title: String, hidden: Boolean) -> Unit)?,
    onSourcesChanged: (() -> Unit)?,
) {
    val scope = rememberCoroutineScope()
    var sources by remember { mutableStateOf<List<CalendarSource>>(emptyList()) }
    var loaded by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var address by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var removing by remember { mutableStateOf<CalendarSource?>(null) }

    fun copy(id: String) = settingsCopy(CALENDAR_SURFACE, id, languageTag)

    LaunchedEffect(client) {
        loaded = false
        try {
            sources = withContext(Dispatchers.IO) { client.listSources() }
            error = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            error = copy("loadSourcesFailed")
        } finally {
            loaded = true
        }
    }

    fun submitSource() {
        if (busy) return
        val trimmed = address.trim()
        if (!isValidCalendarAddressScheme(trimmed)) {
            error = copy("sourcesInvalidUrl")
            return
        }
        scope.launch {
            busy = true
            error = null
            try {
                val added = withContext(Dispatchers.IO) { client.addSource(trimmed) }
                sources = sources + added
                address = ""
                onSourcesChanged?.invoke()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (http: AccessHttpException) {
                error = when (http.errorCode) {
                    "duplicate_calendar_source" -> copy("duplicateSource")
                    "calendar_source_limit_reached" -> copy("sourceLimitReached").replace("{max}", MAX_CALENDAR_SOURCES.toString())
                    else -> http.serverMessage?.takeIf(String::isNotBlank) ?: copy("addSourceFailed")
                }
            } catch (_: Exception) {
                error = copy("addSourceFailed")
            } finally {
                busy = false
            }
        }
    }

    fun confirmRemove(source: CalendarSource) {
        if (busy) return
        scope.launch {
            busy = true
            error = null
            try {
                withContext(Dispatchers.IO) { client.deleteSource(source.id) }
                sources = sources.filterNot { it.id == source.id }
                onSourcesChanged?.invoke()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                error = copy("removeSourceFailed")
            } finally {
                busy = false
            }
        }
    }

    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            copy("sourcesHeader"),
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
            copy("sourcesPrivacy"),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )

        OutlinedTextField(
            value = address,
            onValueChange = {
                address = it
                if (error != null) error = null
            },
            label = { Text(copy("sourceUrlPlaceholder")) },
            singleLine = true,
            enabled = !busy,
            modifier = Modifier.fillMaxWidth(),
        )
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedButton(
                enabled = !busy && address.isNotBlank(),
                onClick = ::submitSource,
            ) {
                Text(if (busy) copy("addingSource") else copy("addSource"))
            }
            if (!loaded) {
                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
            }
        }

        if (loaded && sources.isEmpty()) {
            Text(
                copy("sourcesEmpty"),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            sources.forEach { source ->
                val visible = source.title !in hiddenTitles
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        modifier = Modifier.weight(1f),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        parseHexColor(source.color)?.let { swatch ->
                            Box(
                                modifier = Modifier
                                    .size(10.dp)
                                    .clip(CircleShape)
                                    .background(swatch),
                            )
                        }
                        Text(source.title, style = MaterialTheme.typography.bodyMedium)
                    }
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (onToggleHidden != null) {
                            Switch(
                                checked = visible,
                                enabled = showCalendarEvents && !busy,
                                onCheckedChange = { on -> onToggleHidden(source.title, !on) },
                            )
                        }
                        TextButton(
                            enabled = !busy,
                            onClick = { removing = source },
                        ) {
                            Text(copy("removeSource"), color = MaterialTheme.colorScheme.error)
                        }
                    }
                }
            }
        }

        error?.let { msg ->
            Text(msg, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        }
    }

    removing?.let { source ->
        AlertDialog(
            onDismissRequest = { removing = null },
            title = { Text(copy("sourcesRemoveTitle")) },
            text = { Text(copy("sourcesRemoveMessage").replace("{name}", source.title)) },
            confirmButton = {
                TextButton(onClick = {
                    removing = null
                    confirmRemove(source)
                }) {
                    Text(copy("removeSource"), color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { removing = null }) {
                    Text(desktopPromptCancelTitle(languageTag))
                }
            },
        )
    }
}

internal fun isValidCalendarAddressScheme(raw: String): Boolean {
    val trimmed = raw.trim()
    return trimmed.startsWith("https://", ignoreCase = true) ||
        trimmed.startsWith("webcal://", ignoreCase = true)
}

internal fun parseHexColor(raw: String?): Color? {
    val clean = raw?.trim()?.removePrefix("#") ?: return null
    if (clean.length != 6) return null
    val rgb = clean.toIntOrNull(16) ?: return null
    return Color(0xFF000000.toInt() or rgb)
}

private const val CALENDAR_SURFACE = "calendar_detail"
private const val MAX_CALENDAR_SOURCES = 10
