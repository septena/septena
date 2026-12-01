package app.septena.core

import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistrySettingKeys

/** The Kotlin wrapper of the user stats rules against registry/conformance/stats.json. */
class UserStatsTest {
    private val fixture = ConformanceFixtures.load("stats.json")

    private fun cases(name: String): List<JsonValue.ObjectValue> =
        (fixture.fields[name] as JsonValue.ArrayValue).values.map { it as JsonValue.ObjectValue }

    fun applyVectors() {
        for (case in cases("applyStatDeltas")) {
            val input = case.fields["input"] as JsonValue.ObjectValue
            val deltas = (input.fields["deltas"] as JsonValue.ArrayValue).values.map {
                val d = it as JsonValue.ObjectValue
                StatDelta(d.fields["day"].stringValue()!!, d.fields["metric"].stringValue()!!, d.fields["delta"].longValue()!!)
            }
            assertEquals(
                UserStats.rows(case.fields["expected"]),
                UserStats.applyStatDeltas(UserStats.rows(input.fields["rows"]), deltas),
                "applyStatDeltas: ${case.fields["name"].stringValue()}",
            )
        }
    }

    fun summarizeVectors() {
        for (case in cases("summarizeStats")) {
            val input = case.fields["input"] as JsonValue.ObjectValue
            val expected = case.fields["expected"] as JsonValue.ObjectValue
            if ("error" in expected.fields) continue
            val summary = UserStats.summarize(
                UserStats.rows(input.fields["rows"]),
                java.time.LocalDate.parse(input.fields["today"].stringValue()!!),
                input.fields["weekEndsOn"].longValue()?.toInt() ?: UserStats.WEEK_ENDS_ON_SUNDAY,
                weeks = input.fields["weeks"].longValue()?.toInt(),
                months = input.fields["months"].longValue()?.toInt(),
            )
            val name = case.fields["name"].stringValue()
            // The Logbook Rhythm reads the foundations, the recent sweeps and the newest month (ST3, #818).
            (expected.fields["foundations"] as? JsonValue.ObjectValue)?.fields?.forEach { (metric, value) ->
                assertEquals(value.longValue() ?: 0L, summary.foundation(metric), "foundation $metric: $name")
            }
            (expected.fields["recentSweeps"] as? JsonValue.ObjectValue)?.let { sweeps ->
                assertEquals(sweeps.fields["count"].longValue(), summary.recentSweeps.count, "recentSweeps: $name")
            }
            (expected.fields["months"] as? JsonValue.ArrayValue)?.values?.let { months ->
                assertEquals(months.size, summary.months.size, "months: $name")
                val first = months.firstOrNull() as? JsonValue.ObjectValue
                if (first != null) assertEquals(first.fields["month"].stringValue(), summary.months.first().month, "month: $name")
            }
            val firstWeek = (expected.fields["weeks"] as? JsonValue.ArrayValue)?.values?.firstOrNull() as? JsonValue.ObjectValue
            if (firstWeek != null) {
                assertEquals(firstWeek.fields["start"].stringValue(), summary.weeks.first().start, "week start: $name")
                val totals = firstWeek.fields["totals"] as JsonValue.ObjectValue
                for (metric in listOf(UserStats.METRIC_DONE, UserStats.METRIC_LET_GO)) {
                    assertEquals(totals.fields[metric].longValue() ?: 0L, summary.weeks.first().total(metric), "$metric: $name")
                }
            }
            if ("note" in expected.fields) {
                assertEquals(
                    (expected.fields["note"] as? JsonValue.ObjectValue)?.fields?.get("id").stringValue(),
                    summary.note?.id,
                    "note: $name",
                )
            }
        }
    }

    /** A completion and a sweep through the write path the store calls. */
    fun writeDeltas() {
        val clock = StatClock("2026-11-27", 0)
        val open = SyncRecord(
            RegistryEntityNames.TASK, "t1",
            mapOf(
                "status" to JsonValue.StringValue("open"),
                "created" to JsonValue.StringValue("2026-11-20"),
            ),
        )
        val done = open.copy(
            fields = open.fields + mapOf(
                "status" to JsonValue.StringValue("done"),
                "completedAt" to JsonValue.StringValue("2026-11-27T09:00:00Z"),
            ),
        )
        val deltas = UserStats.deltasForWrite(done, open, isPurge = false, clock = clock, convoEndState = { null }, taskRecord = { null })
        assertEquals(listOf(StatDelta("2026-11-27", UserStats.METRIC_DONE, 1)), deltas, "a completion counts done")
        val sweep = SyncRecord(
            RegistryEntityNames.SETTING, RegistrySettingKeys.FADE_SWEPT_AT,
            mapOf("value" to JsonValue.StringValue("2026-11-27T18:00:00Z")),
        )
        assertEquals(
            listOf(StatDelta("2026-11-27", "sweep", 1)),
            UserStats.deltasForWrite(sweep, null, isPurge = false, clock = clock, convoEndState = { null }, taskRecord = { null }),
            "a sweep counts",
        )
    }
}
