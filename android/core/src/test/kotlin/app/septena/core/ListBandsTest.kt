package app.septena.core

/** Bands (ADR 0069) through the Kotlin wrapper and the pinned core: list-sort.json `bands`. */
class ListBandsTest {
    fun bandVectors() {
        val cases = (ConformanceFixtures.load("list-sort.json").fields["bands"] as JsonValue.ArrayValue).values
        assertTrue(cases.isNotEmpty(), "list-sort.json has band vectors")
        for (raw in cases) {
            val case = raw as JsonValue.ObjectValue
            val name = case.fields["name"].stringValue().orEmpty()
            val tasks = (case.fields["tasks"] as JsonValue.ArrayValue).values.map { value ->
                val task = value as JsonValue.ObjectValue
                BandTask(
                    id = requireNotNull(task.fields["id"].stringValue()),
                    onToday = task.fields["onToday"].booleanValue() == true,
                    faded = task.fields["faded"].booleanValue() == true,
                )
            }
            val expected = (case.fields["expected"] as JsonValue.ArrayValue).values.map { requireNotNull(it.stringValue()) }
            assertEquals(expected, ListBands.bandedIds(tasks), "bands: $name")
        }
    }

    fun bandInGroupsKeepsGroupsAndFixedRows() {
        data class Row(val id: String, val group: String, val onToday: Boolean = false, val faded: Boolean = false, val done: Boolean = false)
        val rows = listOf(
            Row("a1", "a"),
            Row("a2", "a", faded = true),
            Row("a3", "a", onToday = true),
            Row("b1", "b", faded = true),
            Row("b2", "b", done = true),
            Row("b3", "b", onToday = true),
        )
        val banded = ListBands.bandInGroups(
            items = rows,
            groupKey = Row::group,
            band = { BandTask(it.id, it.onToday, it.faded) },
            isFixed = Row::done,
        )
        // Group a: Today, rest, faded. Group b: the done row keeps its slot.
        assertEquals(listOf("a3", "a1", "a2", "b3", "b2", "b1"), banded.map(Row::id), "bands inside each group")
        assertEquals(0, ListBands.bandIndex(BandTask("t", onToday = true, faded = false)), "Today band")
        assertEquals(2, ListBands.bandIndex(BandTask("ft", onToday = true, faded = true)), "faded wins over Today")
    }
}
