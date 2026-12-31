package app.septena.android.ui

import app.septena.core.JsonValue
import app.septena.core.TaskTimeSlot
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.ui.AgendaDropRow
import app.septena.ui.AgendaEntry
import app.septena.ui.AgendaOrder
import app.septena.ui.CalendarAgendaRow
import app.septena.ui.TaskListItem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Runs `registry/shell-conformance/agenda-drop.json` against [AgendaOrder.dropStart]
 * and [AgendaOrder.dropStarts] (`docs/AGENDA_SCHEDULING_SPEC.md` §5).
 * Swift runs the exact same fixture in `SeptenaCoreTests/AgendaDropTests.swift`.
 */
class AgendaDropConformanceTest {
    private fun fixtureFile(): File {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            val file = File(dir, "registry/shell-conformance/agenda-drop.json")
            if (file.isFile) return file
            dir = dir.parentFile
        }
        error("Could not locate registry/shell-conformance/agenda-drop.json")
    }

    private fun parseMinute(hhmm: String): Int {
        val (h, m) = TaskTimeSlot.parse(hhmm) ?: error("Invalid HH:MM: $hhmm")
        return h * 60 + m
    }

    private fun parseRow(value: JsonValue?): AgendaDropRow? {
        val obj = value as? JsonValue.ObjectValue ?: return null
        return when (val kind = obj.fields["kind"].stringValue()) {
            "allDay" -> AgendaDropRow.AllDay
            "event" -> AgendaDropRow.Event(
                start = parseMinute(obj.fields["start"].stringValue() ?: error("Missing event start")),
                end = parseMinute(obj.fields["end"].stringValue() ?: error("Missing event end")),
            )
            "task" -> AgendaDropRow.Task(
                start = parseMinute(obj.fields["start"].stringValue() ?: error("Missing task start")),
                durationMinutes = obj.fields["durationMinutes"].longValue()?.toInt(),
            )
            else -> error("Unknown AgendaDropRow kind: $kind")
        }
    }

    @Test
    fun singleDropConformance() {
        val root = JsonValue.parse(fixtureFile().readText()) as JsonValue.ObjectValue
        assertEquals(1L, root.fields["version"].longValue())
        val cases = (root.fields["cases"] as JsonValue.ArrayValue).values
        assertTrue("agenda-drop.json must contain cases", cases.isNotEmpty())
        for (item in cases) {
            val c = item as JsonValue.ObjectValue
            val name = c.fields["name"].stringValue()!!
            val above = parseRow(c.fields["above"])
            val below = parseRow(c.fields["below"])
            val expectedMinute = c.fields["expectedMinute"].longValue()!!.toInt()
            val expectedHhmm = c.fields["expected"].stringValue()!!
            val actualMinute = AgendaOrder.dropStart(above, below)
            assertEquals("$name: minute", expectedMinute, actualMinute)
            assertEquals("$name: hhmm", expectedHhmm, TaskTimeSlot.hhmm(actualMinute / 60, actualMinute % 60))
        }
    }

    @Test
    fun sequentialDropConformance() {
        val root = JsonValue.parse(fixtureFile().readText()) as JsonValue.ObjectValue
        val sequences = (root.fields["sequences"] as JsonValue.ArrayValue).values
        assertTrue("agenda-drop.json must contain sequences", sequences.isNotEmpty())
        for (item in sequences) {
            val s = item as JsonValue.ObjectValue
            val name = s.fields["name"].stringValue()!!
            val above = parseRow(s.fields["above"])
            val below = parseRow(s.fields["below"])
            val durations = (s.fields["durations"] as JsonValue.ArrayValue).values
                .map { it.longValue()?.toInt() }
            val expected = (s.fields["expected"] as JsonValue.ArrayValue).values
                .map { it.stringValue()!! }
            val actual = AgendaOrder.dropStarts(above, below, durations)
                .map { TaskTimeSlot.hhmm(it / 60, it % 60) }
            assertEquals(name, expected, actual)
        }
    }

    @Test
    fun dropNeighborKeysSkipsAllDayEventsAndDraggedTasks() {
        val allDay = AgendaEntry.Event(CalendarAgendaRow(id = "ad1", title = "Holiday", isAllDay = true))
        val event1 = AgendaEntry.Event(CalendarAgendaRow(id = "e1", title = "Standup", isAllDay = false))
        val task1 = AgendaEntry.Task(TaskListItem(id = "t1", title = "Write spec", agendaMinute = 600))
        val event2 = AgendaEntry.Event(CalendarAgendaRow(id = "e2", title = "Lunch", isAllDay = false))
        val entries = listOf(allDay, event1, task1, event2)

        assertEquals(null to "cal:e1", AgendaOrder.dropNeighborKeys(entries, gap = 0, draggedIds = emptySet()))
        assertEquals(null to "cal:e1", AgendaOrder.dropNeighborKeys(entries, gap = 1, draggedIds = emptySet()))
        assertEquals("cal:e1" to "cal:e2", AgendaOrder.dropNeighborKeys(entries, gap = 3, draggedIds = setOf("t1")))
        assertEquals("cal:e2" to null, AgendaOrder.dropNeighborKeys(entries, gap = 4, draggedIds = setOf("t1")))
    }
}
