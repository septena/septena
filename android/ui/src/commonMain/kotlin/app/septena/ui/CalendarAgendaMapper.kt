package app.septena.ui

import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryCalendarEvent
import app.septena.core.stringValue
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/**
 * Projects server-provided [RegistryCalendarEvent] rows (`GET /v1/calendar/events`) into
 * [CalendarAgendaRow] items for Today and Upcoming (`docs/TASK_TIMES_AND_ICAL_SPEC.md` §5.2).
 *
 * Shared between Desktop and Android so hidden-title filtering, multi-day all-day expansion
 * (exclusive `end`), timezone conversion, and ordering live in one place.
 */
object CalendarAgendaMapper {
    fun toAgendaRows(
        events: List<RegistryCalendarEvent>,
        startDay: LocalDate,
        dayCount: Int,
        hiddenTitles: Set<String> = emptySet(),
        includeDayLabel: Boolean = false,
        languageTag: String = Locale.getDefault().toLanguageTag(),
        zoneId: ZoneId = ZoneId.systemDefault(),
    ): List<CalendarAgendaRow> {
        if (dayCount <= 0 || events.isEmpty()) return emptyList()
        val endDay = startDay.plusDays(dayCount.toLong() - 1L)
        val hiddenLower = hiddenTitles.mapTo(HashSet()) { it.trim().lowercase() }
        val locale = Locale.forLanguageTag(languageTag)
        val timeFmt = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale)
        val dayFmt = DateTimeFormatter.ofPattern("EEE, MMM d", locale)

        val rows = mutableListOf<CalendarAgendaRow>()
        val fallbackTitle = fallbackEventTitle(languageTag)
        for (event in events) {
            if (event.calendarTitle.trim().lowercase() in hiddenLower) continue
            val cleanTitle = event.title.trim().ifEmpty { fallbackTitle }
            if (event.allDay) {
                val firstDay = parseDay(event.start) ?: continue
                val exclusiveEnd = parseDay(event.end)
                val lastDay = if (exclusiveEnd != null && exclusiveEnd.isAfter(firstDay)) {
                    exclusiveEnd.minusDays(1)
                } else {
                    firstDay
                }
                val clampedStart = maxOf(firstDay, startDay)
                val clampedEnd = minOf(lastDay, endDay)
                var day = clampedStart
                while (!day.isAfter(clampedEnd)) {
                    val rowId = if (firstDay == lastDay) event.id else "${event.id}:$day"
                    val dayStartMillis = day.atStartOfDay(zoneId).toInstant().toEpochMilli()
                    val dayEndMillis = day.plusDays(1).atStartOfDay(zoneId).toInstant().toEpochMilli()
                    rows += CalendarAgendaRow(
                        id = rowId,
                        title = cleanTitle,
                        timeLabel = null,
                        isAllDay = true,
                        dayLabel = if (includeDayLabel) dayFmt.format(day) else null,
                        dayIso = day.toString(),
                        beginMillis = dayStartMillis,
                        endMillis = dayEndMillis,
                    )
                    day = day.plusDays(1)
                }
            } else {
                val startInstant = parseInstant(event.start) ?: continue
                val endInstant = parseInstant(event.end) ?: startInstant
                val zonedStart = startInstant.atZone(zoneId)
                val eventDay = zonedStart.toLocalDate()
                if (eventDay.isBefore(startDay) || eventDay.isAfter(endDay)) continue
                val beginMillis = startInstant.toEpochMilli()
                val endMillis = endInstant.toEpochMilli().coerceAtLeast(beginMillis)
                rows += CalendarAgendaRow(
                    id = event.id,
                    title = cleanTitle,
                    timeLabel = timeFmt.format(zonedStart),
                    isAllDay = false,
                    dayLabel = if (includeDayLabel) dayFmt.format(eventDay) else null,
                    dayIso = eventDay.toString(),
                    beginMillis = beginMillis,
                    endMillis = endMillis,
                )
            }
        }

        return rows
            .distinctBy { it.id }
            .sortedWith(
                compareBy<CalendarAgendaRow>(
                    { it.dayIso.orEmpty() },
                    { if (it.isAllDay) 0 else 1 },
                    { it.beginMillis ?: 0L },
                    { it.title.lowercase() },
                    { it.id },
                ),
            )
    }

    private fun fallbackEventTitle(languageTag: String): String {
        val messages = RegistryCatalog.document("surfaces").fields["webMessages"] as? JsonValue.ObjectValue
        val entry = messages?.fields?.get("calendarEventFallback") as? JsonValue.ObjectValue
        val raw = entry?.fields?.get("label").stringValue().orEmpty()
        return if (raw.isNotEmpty()) RegistryCatalog.localizedString(raw, languageTag) ?: raw else ""
    }

    private fun parseDay(raw: String): LocalDate? =
        runCatching { LocalDate.parse(raw.trim().take(10)) }.getOrNull()

    private fun parseInstant(raw: String): Instant? {
        val trimmed = raw.trim()
        return runCatching { Instant.parse(trimmed) }.getOrNull()
            ?: runCatching { OffsetDateTime.parse(trimmed).toInstant() }.getOrNull()
    }
}
