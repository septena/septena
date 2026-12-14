package app.septena.android.ui

import org.junit.Assert.assertNull
import org.junit.Test

class TaskHistoryEdgeTest {
    @Test
    fun noPlanHasAHistoryEdge() {
        // ADR 0091 §1: every plan reads all history, so plans.json has no `history_edge` moment.
        assertNull(historyEdgeUpsell("history_edge", "en"))
    }

    @Test
    fun historyEdgeIgnoresAbsentOrOtherUpsells() {
        assertNull(historyEdgeUpsell(null, "en"))
        assertNull(historyEdgeUpsell("second_device", "en"))
    }
}
