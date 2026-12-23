package app.septena.core

import java.io.File
import java.time.LocalDate

/** Runs `registry/shell-conformance/leave-cause.json` against [TaskLeave] (docs/TASK_LEAVE_MOTION_SPEC.md §3). */
class TaskLeaveTest {
    fun conformanceVectors() {
        val fixture = JsonValue.parse(File("../../registry/shell-conformance/leave-cause.json").readText()).asObject()
        val today = LocalDate.parse(fixture.requiredString("today"))
        val cases = fixture.arrayAt("cases")
        check(cases.isNotEmpty()) { "leave-cause.json has no cases" }
        for (value in cases) {
            val case = value.asObject()
            val name = case.requiredString("name")
            val before = row(case.objectAt("before"))
            val after = (case.fields["after"] as? JsonValue.ObjectValue)?.let(::row)
            val leave = TaskLeave.classify(before, after, today)
            val expected = case.objectAt("expected")
            assertEquals(expected.requiredString("cause"), leave.cause.wire, "$name: cause")
            assertEquals(destination(expected.fields["destination"] as? JsonValue.ObjectValue), leave.destination, "$name: destination")
        }
        println("TaskLeave: ${cases.size} cases passed")
    }

    private fun row(json: JsonValue.ObjectValue) = LeaveRow(
        status = json.requiredString("status"),
        today = json.booleanAt("today") == true,
        scheduled = json.stringAt("scheduled")?.let(LocalDate::parse),
        areaId = json.stringAt("areaId"),
        projectId = json.stringAt("projectId"),
        deleted = json.booleanAt("deleted") == true,
        hasFadedAt = json.stringAt("fadedAt") != null,
        dropReason = json.stringAt("dropReason"),
        proposal = json.booleanAt("proposal") == true,
        deadline = json.stringAt("deadline")?.let(LocalDate::parse),
        deferredDeadline = json.stringAt("deferredDeadline")?.let(LocalDate::parse),
        assignedToOther = json.booleanAt("assignedToOther") == true,
    )

    private fun destination(json: JsonValue.ObjectValue?): LeaveDestination? = when (json?.requiredString("kind")) {
        null -> null
        "today" -> LeaveDestination.Today
        "anytime" -> LeaveDestination.Anytime
        "day" -> LeaveDestination.Day(LocalDate.parse(json.requiredString("date")))
        "place" -> LeaveDestination.Place(json.stringAt("areaId"), json.stringAt("projectId"))
        else -> error("unknown destination kind ${json.stringAt("kind")}")
    }
}
