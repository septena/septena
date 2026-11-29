package app.septena.android.ui

import android.icu.text.DisplayContext
import android.icu.text.RelativeDateTimeFormatter
import android.icu.util.ULocale
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.ReviewGroupIds
import app.septena.core.SyncTurn
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.ui.SeptenaIconKind
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.Locale

/**
 * The copy of the one Review row (docs/REVIEW_SPEC.md §2, #854), from registry/surfaces.json
 * `reviewRow`: the age on the meta line per group, and the context line's line limit.
 */
internal object ReviewRowCopy {
    /** The context line shows at most this many lines. */
    fun contextMaxLines(): Int =
        RegistryCatalog.surface(RegistrySurfaceIds.REVIEW_ROW)?.fields?.get("contextMaxLines").longValue()?.toInt()
            ?: DEFAULT_CONTEXT_MAX_LINES

    /** "asked 4 hours ago" for [group], or null when the group has no age format. */
    fun age(group: String, ago: String, languageTag: String): String? {
        val age = RegistryCatalog.surface(RegistrySurfaceIds.REVIEW_ROW)?.fields?.get("age") as? JsonValue.ObjectValue
        val node = age?.fields?.get(group) as? JsonValue.ObjectValue
        val raw = node?.fields?.get("format").stringValue() ?: return null
        val format = RegistryCatalog.localizedString(raw, languageTag) ?: raw
        return format.replace("{ago}", ago)
    }

    /** The group's icon, drawn in the row's checkbox column and on the group header. */
    fun iconKind(group: String): SeptenaIconKind = when (group) {
        ReviewGroupIds.QUESTIONS -> SeptenaIconKind.Questions
        ReviewGroupIds.FINISHED -> SeptenaIconKind.HandedOver
        ReviewGroupIds.WAITING -> SeptenaIconKind.Waiting
        ReviewGroupIds.WORKING -> SeptenaIconKind.Working
        ReviewGroupIds.QUEUED -> SeptenaIconKind.Queued
        ReviewGroupIds.STOPPED -> SeptenaIconKind.Stopped
        ReviewGroupIds.FADED -> SeptenaIconKind.Faded
        else -> SeptenaIconKind.None
    }

    /** The newest provider turn of [turns], or null. */
    fun newestProviderTurn(turns: List<SyncTurn>): SyncTurn? =
        turns.filter { it.fields["role"].stringValue() == "provider" }.maxByOrNull(SyncTurn::sequence)

    /** A provider turn's text: its question, else its note. */
    fun turnText(turn: SyncTurn?): String? =
        (turn?.fields?.get("question").stringValue() ?: turn?.fields?.get("note").stringValue())
            ?.trim()?.takeIf(String::isNotEmpty)

    fun turnTime(turn: SyncTurn?): Instant? =
        turn?.fields?.get("ts").stringValue()?.let { runCatching { Instant.parse(it) }.getOrNull() }

    /** The full relative time, "4 hours ago", "yesterday" (never "4 hr."). */
    fun relative(at: Instant, now: Instant, locale: Locale = Locale.getDefault()): String {
        val f = formatter(locale)
        val seconds = Duration.between(at, now).seconds.coerceAtLeast(0)
        val days = seconds / 86_400
        return when {
            seconds < 60 -> f.format(seconds.toDouble(), RelativeDateTimeFormatter.Direction.LAST, RelativeDateTimeFormatter.RelativeUnit.SECONDS)
            seconds < 3_600 -> f.format((seconds / 60).toDouble(), RelativeDateTimeFormatter.Direction.LAST, RelativeDateTimeFormatter.RelativeUnit.MINUTES)
            seconds < 86_400 -> f.format((seconds / 3_600).toDouble(), RelativeDateTimeFormatter.Direction.LAST, RelativeDateTimeFormatter.RelativeUnit.HOURS)
            else -> daysAgo(days, f)
        }
    }

    /** Days since [since] (`YYYY-MM-DD`): "today", "yesterday", "5 days ago". Null when it does not parse. */
    fun daysSince(since: String?, today: LocalDate, locale: Locale = Locale.getDefault()): String? {
        val start = since?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() } ?: return null
        val days = ChronoUnit.DAYS.between(start, today).coerceAtLeast(0)
        val f = formatter(locale)
        return if (days == 0L) {
            f.format(RelativeDateTimeFormatter.Direction.THIS, RelativeDateTimeFormatter.AbsoluteUnit.DAY)
        } else {
            daysAgo(days, f)
        }
    }

    private fun daysAgo(days: Long, f: RelativeDateTimeFormatter): String = when {
        days <= 1 -> f.format(RelativeDateTimeFormatter.Direction.LAST, RelativeDateTimeFormatter.AbsoluteUnit.DAY)
        days < 7 -> f.format(days.toDouble(), RelativeDateTimeFormatter.Direction.LAST, RelativeDateTimeFormatter.RelativeUnit.DAYS)
        days < 30 -> f.format((days / 7).toDouble(), RelativeDateTimeFormatter.Direction.LAST, RelativeDateTimeFormatter.RelativeUnit.WEEKS)
        days < 365 -> f.format((days / 30).toDouble(), RelativeDateTimeFormatter.Direction.LAST, RelativeDateTimeFormatter.RelativeUnit.MONTHS)
        else -> f.format((days / 365).toDouble(), RelativeDateTimeFormatter.Direction.LAST, RelativeDateTimeFormatter.RelativeUnit.YEARS)
    }

    private fun formatter(locale: Locale): RelativeDateTimeFormatter =
        RelativeDateTimeFormatter.getInstance(
            ULocale.forLocale(locale),
            null,
            RelativeDateTimeFormatter.Style.LONG,
            DisplayContext.CAPITALIZATION_NONE,
        )

    private const val DEFAULT_CONTEXT_MAX_LINES = 2
}
