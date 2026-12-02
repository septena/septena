package app.septena.core

import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistrySettingKeys
import app.septena.sharedcore.invokeJson
import java.time.LocalDate
import java.time.ZoneId

/** One `stat_days` row: a content-free count for one local day and metric (docs/USER_STATS_SPEC.md §4.1). */
data class StatRow(val day: String, val metric: String, val count: Long)

data class StatDelta(val day: String, val metric: String, val delta: Long)

/** The day a write counts on and the device's current UTC offset. */
data class StatClock(val localDay: String, val utcOffsetSeconds: Int) {
    companion object {
        /** The device clock: the app day of [clock] and the zone's offset now. */
        fun device(clock: DayClock, zone: ZoneId = ZoneId.systemDefault()): StatClock {
            val now = clock.now()
            return StatClock(clock.today(now).toString(), zone.rules.getOffset(now).totalSeconds)
        }
    }
}

/** One week of `summarizeStats`: `totals` by metric id. */
data class StatWeek(val start: String, val end: String, val totals: Map<String, Long>) {
    fun total(metric: String): Long = totals[metric] ?: 0L
}

/** The one quiet note of a summary: a `registry/stats.json` note id and its number params. */
data class StatNote(val id: String, val params: Map<String, Long>)

/** One month of `summarizeStats` (`month` is `YYYY-MM`): `totals` by metric id. */
data class StatMonth(val month: String, val totals: Map<String, Long>) {
    fun total(metric: String): Long = totals[metric] ?: 0L
}

/** How many of the last [weeks] weeks had a sweep. */
data class RecentSweeps(val count: Long, val weeks: Long)

/**
 * The core's `summarizeStats` answer: newest week first, newest month first, all-time
 * [foundations] by metric id, and at most one quiet note.
 */
data class StatSummary(
    val weeks: List<StatWeek>,
    val note: StatNote?,
    val months: List<StatMonth> = emptyList(),
    val foundations: Map<String, Long> = emptyMap(),
    val recentSweeps: RecentSweeps = RecentSweeps(0, 0),
) {
    fun foundation(metric: String): Long = foundations[metric] ?: 0L
}

/**
 * The user stats rules of the shared core (`stats.rs`, `registry/conformance/stats.json`). This file
 * only builds the JSON the core reads and decodes its answer: every count, clamp and week comes from
 * the core, never from Kotlin.
 */
object UserStats {
    /** The [TaskStore.hasPulled] key of the one full pull that brings the whole `stat_days` table. */
    const val PULL_KEY = "stat_days"

    /** The two primary metrics of the Weekly Reflection (`registry/stats.json` `metrics`). */
    const val METRIC_DONE = "done"
    const val METRIC_LET_GO = "let_go"

    /** The actor of this device's own writes. */
    const val ACTOR_USER = "user"

    /** The deltas of one task write. [before] and [after] are [taskRow]s, null for an insert or a purge. */
    fun classifyTaskTransition(
        before: JsonValue.ObjectValue?,
        after: JsonValue.ObjectValue?,
        clock: StatClock,
        actor: String = ACTOR_USER,
    ): List<StatDelta> = deltas(
        invokeJson(
            "classifyTaskTransition",
            JsonValue.ObjectValue(
                mapOf(
                    "before" to (before ?: JsonValue.Null),
                    "after" to (after ?: JsonValue.Null),
                    "actor" to JsonValue.StringValue(actor),
                    "localDay" to JsonValue.StringValue(clock.localDay),
                    "utcOffsetSeconds" to JsonValue.IntegerValue(clock.utcOffsetSeconds.toLong()),
                ),
            ).canonicalJson(),
        ),
    )

    /** The deltas of one `fadeSweptAt` settings write (a weekly sweep). */
    fun classifySettingsTransition(
        beforeSweptAt: String?,
        afterSweptAt: String?,
        clock: StatClock,
        actor: String = ACTOR_USER,
    ): List<StatDelta> {
        fun settings(value: String?) = JsonValue.ObjectValue(
            value?.let { mapOf(RegistrySettingKeys.FADE_SWEPT_AT to JsonValue.StringValue(it)) }.orEmpty(),
        )
        return deltas(
            invokeJson(
                "classifySettingsTransition",
                JsonValue.ObjectValue(
                    mapOf(
                        "before" to settings(beforeSweptAt),
                        "after" to settings(afterSweptAt),
                        "actor" to JsonValue.StringValue(actor),
                        "localDay" to JsonValue.StringValue(clock.localDay),
                        "utcOffsetSeconds" to JsonValue.IntegerValue(clock.utcOffsetSeconds.toLong()),
                    ),
                ).canonicalJson(),
            ),
        )
    }

    /** [rows] with [deltas] folded in: clamped at 0, rows at 0 dropped, sorted. */
    fun applyStatDeltas(rows: List<StatRow>, deltas: List<StatDelta>): List<StatRow> {
        val input = JsonValue.ObjectValue(
            mapOf(
                "rows" to JsonValue.ArrayValue(rows.map(::rowJson)),
                "deltas" to JsonValue.ArrayValue(
                    deltas.map {
                        JsonValue.ObjectValue(
                            mapOf(
                                "day" to JsonValue.StringValue(it.day),
                                "metric" to JsonValue.StringValue(it.metric),
                                "delta" to JsonValue.IntegerValue(it.delta),
                            ),
                        )
                    },
                ),
            ),
        )
        return rows(JsonValue.parse(invokeJson("applyStatDeltas", input.canonicalJson())))
    }

    /**
     * The weekly and monthly totals, the foundations and at most one note, from the core's
     * `summarizeStats`. Null [weeks] or [months] take the core's defaults.
     */
    fun summarize(
        rows: List<StatRow>,
        today: LocalDate,
        weekEndsOn: Int = WEEK_ENDS_ON_SUNDAY,
        weeks: Int? = null,
        months: Int? = null,
    ): StatSummary {
        val fields = linkedMapOf<String, JsonValue>(
            "rows" to JsonValue.ArrayValue(rows.map(::rowJson)),
            "today" to JsonValue.StringValue(today.toString()),
            "weekEndsOn" to JsonValue.IntegerValue(weekEndsOn.toLong()),
        )
        weeks?.let { fields["weeks"] = JsonValue.IntegerValue(it.toLong()) }
        months?.let { fields["months"] = JsonValue.IntegerValue(it.toLong()) }
        val input = JsonValue.ObjectValue(fields)
        val out = JsonValue.parse(invokeJson("summarizeStats", input.canonicalJson())) as JsonValue.ObjectValue
        val weekList = (out.fields["weeks"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { raw ->
            val week = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
            StatWeek(
                start = week.fields["start"].stringValue() ?: return@mapNotNull null,
                end = week.fields["end"].stringValue() ?: return@mapNotNull null,
                totals = numbers(week.fields["totals"]),
            )
        }
        val note = (out.fields["note"] as? JsonValue.ObjectValue)?.let { raw ->
            raw.fields["id"].stringValue()?.let { StatNote(it, numbers(raw.fields["params"])) }
        }
        val monthList = (out.fields["months"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { raw ->
            val month = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
            StatMonth(
                month = month.fields["month"].stringValue() ?: return@mapNotNull null,
                totals = numbers(month.fields["totals"]),
            )
        }
        val sweeps = out.fields["recentSweeps"] as? JsonValue.ObjectValue
        return StatSummary(
            weeks = weekList,
            note = note,
            months = monthList,
            foundations = numbers(out.fields["foundations"]),
            recentSweeps = RecentSweeps(
                count = sweeps?.fields?.get("count").longValue() ?: 0L,
                weeks = sweeps?.fields?.get("weeks").longValue() ?: 0L,
            ),
        )
    }

    /**
     * The task row the rules read: the stored field names, `deletedAt` from the record and `endState`
     * from the task's conversation. Absent fields stay absent.
     */
    fun taskRow(record: SyncRecord, endState: String?): JsonValue.ObjectValue {
        val fields = linkedMapOf<String, JsonValue>("id" to JsonValue.StringValue(record.id))
        for (key in TASK_FIELDS) {
            val value = record.fields[key] ?: continue
            if (value != JsonValue.Null) fields[key] = value
        }
        record.deletedAt?.let { fields["deletedAt"] = JsonValue.StringValue(it) }
        endState?.let { fields[RegistryEntityFields.Convo.END_STATE] = JsonValue.StringValue(it) }
        return JsonValue.ObjectValue(fields)
    }

    /**
     * The deltas of one local write of [record] over [previous] (the stored row before the write).
     * Tasks, conversation end states and `fadeSweptAt` count; every other write counts nothing.
     * [convoEndState] reads the stored end state of a task; [taskRecord] the stored task row.
     */
    fun deltasForWrite(
        record: SyncRecord,
        previous: SyncRecord?,
        isPurge: Boolean,
        clock: StatClock,
        convoEndState: (String) -> String?,
        taskRecord: (String) -> SyncRecord?,
    ): List<StatDelta> = when (record.entity) {
        RegistryEntityNames.TASK -> {
            val endState = convoEndState(record.id)
            classifyTaskTransition(
                before = previous?.let { taskRow(it, endState) },
                after = if (isPurge) null else taskRow(record, endState),
                clock = clock,
            )
        }
        RegistryEntityNames.CONVO -> {
            val before = previous?.fields?.get(RegistryEntityFields.Convo.END_STATE).stringValue()
            val after = record.fields[RegistryEntityFields.Convo.END_STATE].stringValue()
            val task = if (before != after) taskRecord(record.id) else null
            if (task == null) {
                emptyList()
            } else {
                classifyTaskTransition(taskRow(task, before), taskRow(task, after), clock)
            }
        }
        RegistryEntityNames.SETTING -> if (record.id == RegistrySettingKeys.FADE_SWEPT_AT) {
            classifySettingsTransition(
                beforeSweptAt = previous?.fields?.get(RegistryEntityFields.Setting.VALUE).stringValue(),
                afterSweptAt = record.fields[RegistryEntityFields.Setting.VALUE].stringValue(),
                clock = clock,
            )
        } else {
            emptyList()
        }
        else -> emptyList()
    }

    fun rowJson(row: StatRow): JsonValue.ObjectValue = JsonValue.ObjectValue(
        mapOf(
            "day" to JsonValue.StringValue(row.day),
            "metric" to JsonValue.StringValue(row.metric),
            "count" to JsonValue.IntegerValue(row.count),
        ),
    )

    /** The `[{day, metric, count}]` rows of [value]; malformed rows and counts below 1 are left out. */
    fun rows(value: JsonValue?): List<StatRow> =
        (value as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { raw ->
            val row = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
            val day = row.fields["day"].stringValue() ?: return@mapNotNull null
            val metric = row.fields["metric"].stringValue() ?: return@mapNotNull null
            val count = row.fields["count"].longValue() ?: return@mapNotNull null
            if (count < 1 || runCatching { LocalDate.parse(day) }.isFailure) null else StatRow(day, metric, count)
        }

    private fun deltas(json: String): List<StatDelta> =
        (JsonValue.parse(json) as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { raw ->
            val row = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
            StatDelta(
                day = row.fields["day"].stringValue() ?: return@mapNotNull null,
                metric = row.fields["metric"].stringValue() ?: return@mapNotNull null,
                delta = row.fields["delta"].longValue() ?: return@mapNotNull null,
            )
        }

    private fun numbers(value: JsonValue?): Map<String, Long> =
        (value as? JsonValue.ObjectValue)?.fields.orEmpty()
            .mapNotNull { (key, v) -> v.longValue()?.let { key to it } }
            .toMap()

    /** ISO weekday the week ends on (`registry/stats.json` `rules.defaultWeekEndsOn`). */
    const val WEEK_ENDS_ON_SUNDAY = 7

    private val TASK_FIELDS = listOf(
        RegistryEntityFields.Task.KIND,
        RegistryEntityFields.Task.STATUS,
        RegistryEntityFields.Task.DROP_REASON,
        RegistryEntityFields.Task.COMPLETED_AT,
        RegistryEntityFields.Task.CREATED,
        RegistryEntityFields.Task.CREATED_AT,
        RegistryEntityFields.Task.FADED_AT,
        RegistryEntityFields.Task.DEFER_COUNT,
        RegistryEntityFields.Task.SOURCE,
    )
}
