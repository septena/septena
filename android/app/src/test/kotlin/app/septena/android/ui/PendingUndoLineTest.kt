package app.septena.android.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PendingUndoLineTest {
    @Test
    fun anArmedLineIsTakenOnce() {
        val line = PendingUndoLine()
        line.arm("Moved to Home", nowMs = 1_000, latestEditId = 3)
        assertEquals("Moved to Home", line.take(nowMs = 1_500))
        assertNull(line.take(nowMs = 1_600))
    }

    @Test
    fun aMoveThatRecordedNoUndoEntryNeverArmsALaterEdit() {
        val line = PendingUndoLine()
        line.arm("Moved to Home", nowMs = 1_000, latestEditId = 3)
        line.settle(latestEditId = 3)
        assertNull(line.take(nowMs = 1_200))
    }

    @Test
    fun aMoveThatRecordedAnEntryKeepsItsLine() {
        val line = PendingUndoLine()
        line.arm("Moved to Home", nowMs = 1_000, latestEditId = 3)
        line.settle(latestEditId = 4)
        assertEquals("Moved to Home", line.take(nowMs = 1_200))
    }

    @Test
    fun aStaleLineIsDropped() {
        val line = PendingUndoLine(windowMs = 5_000)
        line.arm("Moved to Home", nowMs = 1_000, latestEditId = 3)
        assertNull(line.take(nowMs = 6_001))
    }

    @Test
    fun theMovedMessageHasAOneAndAnOtherForm() {
        assertEquals("Moved to Home", movedToastMessage(1, "Home", "en"))
        assertEquals("Moved 3 tasks to Home", movedToastMessage(3, "Home", "en"))
    }
}
