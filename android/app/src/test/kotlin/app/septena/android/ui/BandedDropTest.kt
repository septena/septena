package app.septena.android.ui

import app.septena.ui.BandedDrop
import app.septena.ui.TaskListItem
import app.septena.ui.bandedDrop
import app.septena.ui.reorderPositions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A drag on a banded list stays in its band and writes from the unbanded order (ADR 0069). */
class BandedDropTest {
    private fun row(id: String, position: Double, onToday: Boolean = false, faded: Boolean = false) =
        TaskListItem(id = id, title = id, position = position, isOnToday = onToday, isFaded = faded)

    // Manual order: r1 t1 r2 f1 r3. Shown (banded): t1 | r1 r2 r3 | f1.
    private val unbanded = listOf(
        row("r1", 1.0),
        row("t1", 2.0, onToday = true),
        row("r2", 3.0),
        row("f1", 4.0, faded = true),
        row("r3", 5.0),
    )
    private val shown = listOf(unbanded[1], unbanded[0], unbanded[2], unbanded[4], unbanded[3])

    private fun drop(dragged: String, targetIndex: Int, before: Boolean): BandedDrop? = bandedDrop(
        shown = shown,
        unbanded = unbanded,
        id = TaskListItem::id,
        band = TaskListItem::bandIndex,
        group = { it.group?.key },
        draggedIds = listOf(dragged),
        targetIndex = targetIndex,
        before = before,
    )

    @Test
    fun dropInsideTheBandUsesTheUnbandedNeighbors() {
        // r3 dropped before r2 (shown index 2): before r2 in the manual order, between t1 and r2.
        val result = drop("r3", targetIndex = 2, before = true)
        assertEquals(BandedDrop(index = 2, before = true), result)
        val positions = reorderPositions(unbanded.map { it.position }, result!!.index, result.before, 1)
        assertEquals(2.5, positions.single(), 1e-9)
    }

    @Test
    fun dropOnTheTodayBandLandsAtTheTopOfTheOwnBand() {
        // r3 dropped on t1 (above its band): before r1, the first row of the rest band.
        assertEquals(BandedDrop(index = 0, before = true), drop("r3", targetIndex = 0, before = false))
    }

    @Test
    fun dropOnTheFadedBandLandsAtTheBottomOfTheOwnBand() {
        // r1 dropped on f1 (below its band): after r3, the last other row of the rest band.
        assertEquals(BandedDrop(index = 4, before = false), drop("r1", targetIndex = 4, before = true))
    }

    @Test
    fun aTaskAloneInItsBandDoesNotMoveAcrossBands() {
        assertNull(drop("t1", targetIndex = 2, before = true))
    }
}
