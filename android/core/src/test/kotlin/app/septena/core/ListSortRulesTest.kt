package app.septena.core

/**
 * Sort By Last touched through the Kotlin wrapper ([ListSortRules]) and the pinned core:
 * list-sort.json `touched`. Proves the wrapper passes `touchedAt` to the core.
 */
class ListSortRulesTest {
    fun touchedVectors() {
        val cases = (ConformanceFixtures.load("list-sort.json").fields["touched"] as JsonValue.ArrayValue).values
        assertTrue(cases.isNotEmpty(), "list-sort.json has touched vectors")
        for (raw in cases) {
            val case = raw as JsonValue.ObjectValue
            val name = case.fields["name"].stringValue().orEmpty()
            val sort = requireNotNull(case.fields["sort"].stringValue())
            val tasks = (case.fields["tasks"] as JsonValue.ArrayValue).values.map { value ->
                val task = value as JsonValue.ObjectValue
                TaskSnapshot(
                    id = requireNotNull(task.fields["id"].stringValue()),
                    title = task.fields["title"].stringValue().orEmpty(),
                    status = requireNotNull(task.fields["status"].stringValue()),
                    created = task.fields["created"].stringValue(),
                    createdAt = task.fields["createdAt"].stringValue(),
                    today = task.fields["today"].booleanValue() == true,
                    touchedAt = task.fields["touchedAt"].stringValue(),
                )
            }
            val expected = (case.fields["expected"] as JsonValue.ArrayValue).values.map { requireNotNull(it.stringValue()) }
            assertEquals(expected, ListSortRules.sortedIds(tasks, sort), "touched: $name")
        }
    }
}
