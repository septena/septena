package app.septena.core.importing

import java.util.Locale

/**
 * Todoist keeps a repeating task's rule only as the words the user typed
 * (`due.string`, e.g. `"every! 2 weeks"`); the API gives no structured rule.
 * This reads the English forms Todoist documents into a Septena repeat. A rule
 * it does not understand returns null: the task imports once and the report
 * counts it under Repeats.
 */
data class TodoistRepeat(
    val unit: Unit,
    val interval: Int = 1,
    /** Todoist `every!`: the next date counts from the completion day. */
    val afterCompletion: Boolean = false,
    /** 1 = Sunday ... 7 = Saturday. */
    val weekdays: List<Int>? = null,
    /** 1..31, or -1 for the last day of the month. */
    val monthDay: Int? = null,
    /** 1..4 or -1, e.g. "every last friday". */
    val ordinal: Int? = null,
    /** 1 = Sunday ... 7 = Saturday. */
    val ordinalWeekday: Int? = null,
) {
    enum class Unit(val wireValue: String) {
        DAY("day"),
        WEEK("week"),
        MONTH("month"),
        YEAR("year");

        companion object {
            fun fromWire(value: String): Unit =
                entries.firstOrNull { it.wireValue == value }
                    ?: error("Unknown TodoistRepeat.Unit '$value'")
        }
    }
}

object TodoistRepeatParser {
    private val STRIP_MARKERS = listOf(
        " at ", " @ ", " starting ", " from ", " until ", " ending ", " for ",
    )
    private val WEEKDAY_PREFIXES = listOf("sun", "mon", "tue", "wed", "thu", "fri", "sat")
    private val MONTH_PREFIXES = listOf(
        "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
    )
    private val DAY_SUFFIXES = setOf("st", "nd", "rd", "th")

    fun parse(raw: String): TodoistRepeat? {
        var text = raw.lowercase(Locale.ROOT).trim()
        for (marker in STRIP_MARKERS) {
            val idx = text.indexOf(marker)
            if (idx >= 0) text = text.substring(0, idx)
        }
        text = text.trim()

        when (text) {
            "daily" -> return TodoistRepeat(unit = TodoistRepeat.Unit.DAY)
            "weekly" -> return TodoistRepeat(unit = TodoistRepeat.Unit.WEEK)
            "monthly" -> return TodoistRepeat(unit = TodoistRepeat.Unit.MONTH)
            "yearly", "annually" -> return TodoistRepeat(unit = TodoistRepeat.Unit.YEAR)
        }

        var afterCompletion = false
        when {
            text.startsWith("every!") -> {
                afterCompletion = true
                text = text.drop(6)
            }
            text.startsWith("every") -> {
                text = text.drop(5)
            }
            text.startsWith("ev!") -> {
                afterCompletion = true
                text = text.drop(3)
            }
            text.startsWith("ev ") -> {
                text = text.drop(2)
            }
            else -> return null
        }
        text = text.trim()
        val parsed = rule(text) ?: return null
        return if (afterCompletion) {
            // A fixed-day rule cannot count from completion in Septena.
            parsed.copy(
                afterCompletion = true,
                weekdays = null,
                monthDay = null,
                ordinal = null,
                ordinalWeekday = null,
            )
        } else {
            parsed.copy(afterCompletion = false)
        }
    }

    private fun rule(text: String): TodoistRepeat? {
        val words = text.split(' ', ',').filter { it.isNotEmpty() && it != "and" }
        val first = words.firstOrNull() ?: return null

        // "day", "week", "month", "year" (optionally plural).
        if (words.size == 1) {
            unit(first)?.let { return TodoistRepeat(unit = it) }
        }
        if (words == listOf("workday") || words == listOf("weekday") ||
            words == listOf("workdays") || words == listOf("weekdays")
        ) {
            return TodoistRepeat(unit = TodoistRepeat.Unit.WEEK, weekdays = listOf(2, 3, 4, 5, 6))
        }
        if (words == listOf("weekend") || words == listOf("weekends")) {
            return TodoistRepeat(unit = TodoistRepeat.Unit.WEEK, weekdays = listOf(1, 7))
        }
        // "other day", "other week", ...
        if (words.size == 2 && first == "other") {
            unit(words[1])?.let { return TodoistRepeat(unit = it, interval = 2) }
        }
        // "3 days", "2 weeks".
        if (words.size == 2) {
            val n = first.toIntOrNull()
            if (n != null && n > 0) {
                unit(words[1])?.let { return TodoistRepeat(unit = it, interval = n) }
            }
        }

        // "monday", "mon, fri", "tue and thu".
        val days = words.mapNotNull(::weekday)
        if (days.isNotEmpty() && days.size == words.size) {
            return TodoistRepeat(unit = TodoistRepeat.Unit.WEEK, weekdays = days.toSet().sorted())
        }
        // "other monday".
        if (words.size == 2 && first == "other") {
            weekday(words[1])?.let {
                return TodoistRepeat(unit = TodoistRepeat.Unit.WEEK, interval = 2, weekdays = listOf(it))
            }
        }
        // "last day" (of the month).
        if (words == listOf("last", "day")) {
            return TodoistRepeat(unit = TodoistRepeat.Unit.MONTH, monthDay = -1)
        }
        // "15th", "1st", "15".
        if (words.size == 1) {
            dayOfMonth(first)?.let { return TodoistRepeat(unit = TodoistRepeat.Unit.MONTH, monthDay = it) }
        }
        // "3rd friday", "last friday", "1st monday".
        if (words.size == 2) {
            val ord = ordinal(first)
            val day = weekday(words[1])
            if (ord != null && day != null) {
                return TodoistRepeat(unit = TodoistRepeat.Unit.MONTH, ordinal = ord, ordinalWeekday = day)
            }
        }
        // "jan 1", "1 jan", "january 1st": a yearly date.
        if (words.size == 2) {
            if (month(first) != null) {
                dayOfMonth(words[1])?.let { return TodoistRepeat(unit = TodoistRepeat.Unit.YEAR, monthDay = it) }
            }
            if (month(words[1]) != null) {
                dayOfMonth(first)?.let { return TodoistRepeat(unit = TodoistRepeat.Unit.YEAR, monthDay = it) }
            }
        }
        return null
    }

    private fun unit(word: String): TodoistRepeat.Unit? = when (word) {
        "day", "days" -> TodoistRepeat.Unit.DAY
        "week", "weeks" -> TodoistRepeat.Unit.WEEK
        "month", "months" -> TodoistRepeat.Unit.MONTH
        "year", "years" -> TodoistRepeat.Unit.YEAR
        else -> null
    }

    private fun weekday(word: String): Int? {
        for ((index, prefix) in WEEKDAY_PREFIXES.withIndex()) {
            if (word.startsWith(prefix)) return index + 1
        }
        return null
    }

    private fun month(word: String): Int? {
        for ((index, prefix) in MONTH_PREFIXES.withIndex()) {
            if (word.startsWith(prefix)) return index + 1
        }
        return null
    }

    private fun ordinal(word: String): Int? = when (word) {
        "1st", "first" -> 1
        "2nd", "second" -> 2
        "3rd", "third" -> 3
        "4th", "fourth" -> 4
        "last" -> -1
        else -> null
    }

    private fun dayOfMonth(word: String): Int? {
        val digits = word.takeWhile { it.isDigit() }
        if (digits.isEmpty()) return null
        val n = digits.toIntOrNull() ?: return null
        if (n !in 1..31) return null
        val rest = word.drop(digits.length)
        return if (rest.isEmpty() || rest in DAY_SUFFIXES) n else null
    }
}
