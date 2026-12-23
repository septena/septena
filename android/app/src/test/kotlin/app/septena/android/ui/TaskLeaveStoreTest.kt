package app.septena.android.ui

import app.septena.core.JsonValue
import app.septena.core.Leave
import app.septena.core.LeaveCause
import app.septena.core.LeaveDestination
import app.septena.core.LeaveRow
import app.septena.core.LeaveTimings
import app.septena.core.TaskLeave
import app.septena.core.TaskLeaveStore
import app.septena.core.TaskLeaveTracker
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryCompletionMotion
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.stringValue
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate

class TaskLeaveStoreTest {
    private val fast = LeaveTimings(markInMs = 20, holdMs = 40, exitMs = 60, deleteExitMs = 30, dissolveMs = 30, batchCap = 2)

    @Test
    fun registryTokensMatchStandardTimings() {
        assertEquals(3000L, RegistryCompletionMotion.SETTLE_DELAY_MS)
        assertEquals(350, RegistryCompletionMotion.FADE_OUT_MS)
        assertEquals(280, RegistryCompletionMotion.CHECK_POP_MS)
        assertEquals(400, RegistryCompletionMotion.PULSE_RING_MS)
    }

    @Test
    fun settlesFadesAndClearsInOrder() = runBlocking {
        val store = TaskLeaveStore(this, settleDelayMs = 60L, fadeOutMs = 60L)
        store.settle("t1", reviewGroupId = "finished")
        assertTrue(store.state.value.isSettling("t1"))
        assertFalse(store.state.value.isFadingOut("t1"))
        assertEquals("finished", store.state.value.entries["t1"]?.reviewGroupId)

        delay(90L)
        assertTrue(store.state.value.isSettling("t1"))
        assertTrue(store.state.value.isFadingOut("t1"))

        delay(90L)
        assertFalse(store.state.value.isSettling("t1"))
        assertFalse(store.state.value.isFadingOut("t1"))
    }

    @Test
    fun cancelAbortsFadeOut() = runBlocking {
        val store = TaskLeaveStore(this, settleDelayMs = 60L, fadeOutMs = 60L)
        store.settle("t1")
        delay(20L)
        store.cancel("t1")
        assertFalse(store.state.value.isSettling("t1"))
        delay(140L)
        assertFalse(store.state.value.isSettling("t1"))
    }

    @Test
    fun markedLeaveHoldsThenExits() = runBlocking {
        val store = TaskLeaveStore(this, timings = fast)
        store.noteLocal(listOf("t1"))
        store.leave(mapOf("t1" to Leave(LeaveCause.LATER, LeaveDestination.Day(LocalDate.of(2026, 12, 2)))))
        val entry = store.state.value.leaving("t1")!!
        assertTrue(entry.marked)
        assertFalse(entry.remote)
        assertFalse(entry.exiting)
        delay(80L)
        assertTrue(store.state.value.leaving("t1")!!.exiting)
        // The exit (60) plus its collapse from 0.6 of the exit on: 96 ms after the hold.
        delay(120L)
        assertNull(store.state.value.leaving("t1"))
    }

    @Test
    fun moreThanBatchCapRowsAreNotMarked() = runBlocking {
        val store = TaskLeaveStore(this, timings = fast)
        store.leave((1..3).associate { "t$it" to Leave(LeaveCause.ANYTIME, LeaveDestination.Anytime) })
        for (i in 1..3) {
            val entry = store.state.value.leaving("t$i")!!
            assertFalse(entry.marked)
            assertTrue(entry.remote)
            assertTrue(entry.exiting)
        }
        store.clearAll()
    }

    @Test
    fun remoteCompletionSettles() = runBlocking {
        val store = TaskLeaveStore(this, settleDelayMs = 40L, fadeOutMs = 40L, timings = fast)
        store.leave(mapOf("t1" to Leave(LeaveCause.DONE)))
        assertTrue(store.state.value.isSettling("t1"))
        assertTrue(store.state.value.entries["t1"]!!.remote)
        store.clearAll()
    }

    @Test
    fun trackerPinsALeavingRowAtItsSlotAndUndoKeepsIt() = runBlocking {
        val store = TaskLeaveStore(this, timings = fast)
        val tracker = TaskLeaveTracker<Pair<String, Boolean>> { it.first }
        val today = LocalDate.of(2026, 12, 1)
        val open = LeaveRow(status = RegistryEntityEnums.TaskStatus.OPEN, today = true)
        val rows = mapOf("a" to open, "b" to open, "c" to open)
        suspend fun update(ids: List<String>, store: TaskLeaveStore, after: (String) -> LeaveRow?) = tracker.update(
            listKey = "today",
            natural = listOf(ids.map { it to false }),
            naturalRows = rows.filterKeys { it in ids },
            today = today,
            store = store,
            pinned = { it.second },
            after = after,
            mark = { row, _ -> row.first to true },
        ).single()

        update(listOf("a", "b", "c"), store) { null }
        val moved = open.copy(today = false, scheduled = LocalDate.of(2026, 12, 2))
        val shown = update(listOf("a", "c"), store) { moved }
        assertEquals(listOf("a" to false, "b" to true, "c" to false), shown)
        assertEquals(LeaveCause.LATER, store.state.value.leaving("b")!!.cause)

        // Undo puts the task back: the leave ends and the row stays.
        assertEquals(listOf("a", "b", "c"), update(listOf("a", "b", "c"), store) { open }.map { it.first })
        assertNull(store.state.value.leaving("b"))
        store.clearAll()
    }

    @Test
    fun leaveCauseConformanceVectors() {
        val fixture = JsonValue.parse(fixtureFile().readText()) as JsonValue.ObjectValue
        val today = LocalDate.parse(fixture["today"].stringValue())
        val cases = (fixture["cases"] as JsonValue.ArrayValue).values.map { it as JsonValue.ObjectValue }
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val name = case["name"].stringValue()
            val leave = TaskLeave.classify(row(case["before"] as JsonValue.ObjectValue), (case["after"] as? JsonValue.ObjectValue)?.let(::row), today)
            val expected = case["expected"] as JsonValue.ObjectValue
            assertEquals("$name: cause", expected["cause"].stringValue(), leave.cause.wire)
            val destination = (expected["destination"] as? JsonValue.ObjectValue)?.let { json ->
                when (json["kind"].stringValue()) {
                    "today" -> LeaveDestination.Today
                    "anytime" -> LeaveDestination.Anytime
                    "day" -> LeaveDestination.Day(LocalDate.parse(json["date"].stringValue()))
                    else -> LeaveDestination.Place(json["areaId"].stringValue(), json["projectId"].stringValue())
                }
            }
            assertEquals("$name: destination", destination, leave.destination)
        }
    }

    private fun row(json: JsonValue.ObjectValue) = LeaveRow(
        status = json["status"].stringValue()!!,
        today = json["today"].booleanValue() == true,
        scheduled = json["scheduled"].stringValue()?.let(LocalDate::parse),
        areaId = json["areaId"].stringValue(),
        projectId = json["projectId"].stringValue(),
        deleted = json["deleted"].booleanValue() == true,
        hasFadedAt = json["fadedAt"].stringValue() != null,
        dropReason = json["dropReason"].stringValue(),
        proposal = json["proposal"].booleanValue() == true,
        deadline = json["deadline"].stringValue()?.let(LocalDate::parse),
        deferredDeadline = json["deferredDeadline"].stringValue()?.let(LocalDate::parse),
        assignedToOther = json["assignedToOther"].booleanValue() == true,
    )

    /** The vectors from the repo root, wherever Gradle runs the test from. */
    private fun fixtureFile(): File {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            val file = File(dir, "registry/shell-conformance/leave-cause.json")
            if (file.exists()) return file
            dir = dir.parentFile
        }
        error("leave-cause.json not found")
    }
}
