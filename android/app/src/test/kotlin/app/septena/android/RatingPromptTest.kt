package app.septena.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Pacing tests for the unfiltered native rating prompt (`standards/ratings.md` §5). */
class RatingPromptTest {
    private val t0 = 1_800_000_000_000L
    private val hour = 3_600_000L
    private val day = 86_400_000L

    private fun makeController(
        store: InMemoryRatingPromptStore = InMemoryRatingPromptStore(),
        config: RatingPromptConfig = RatingPromptConfig(),
    ) = RatingPromptController(store = store, config = config, zoneId = RatingPromptController.UTC)

    @Test
    fun doesNotPromptBeforeInstallAgeAndActiveDays() {
        val controller = makeController()
        controller.noteLaunch(now = t0)

        for (i in 0 until 5) {
            assertFalse(controller.recordSatisfaction(now = t0 + i * 60_000L))
        }
        assertFalse(controller.recordSatisfaction(now = t0 + 2 * day))
        assertTrue(controller.recordSatisfaction(now = t0 + 3 * day))
    }

    @Test
    fun requiresMinimumEventsAndDistinctActiveDays() {
        val controller = makeController()
        controller.noteLaunch(now = t0)

        val day4 = t0 + 4 * day
        for (i in 0 until 5) {
            assertFalse(controller.recordSatisfaction(now = day4 + i * 60_000L))
        }
        assertTrue(controller.recordSatisfaction(now = t0 + 5 * day))
    }

    @Test
    fun respectsCooldownWindow() {
        val controller = makeController()
        controller.noteLaunch(now = t0)

        for (i in 0 until 4) {
            controller.recordSatisfaction(now = t0 + i * 60_000L)
        }
        val firstTrigger = t0 + 3 * day
        assertTrue(controller.recordSatisfaction(now = firstTrigger))
        assertFalse(controller.recordSatisfaction(now = firstTrigger + 59 * day))
        assertTrue(controller.recordSatisfaction(now = firstTrigger + 60 * day))
    }

    @Test
    fun respectsErrorQuietWindow() {
        val controller = makeController()
        controller.noteLaunch(now = t0)

        for (i in 0 until 4) {
            controller.recordSatisfaction(now = t0 + i * 60_000L)
        }
        val day4 = t0 + 4 * day
        controller.recordError(now = day4)

        assertFalse(controller.recordSatisfaction(now = day4 + 23 * hour))
        assertTrue(controller.recordSatisfaction(now = day4 + 24 * hour))
    }

    @Test
    fun suppressedModeNeverPromptsOrConsumesCooldown() {
        val store = InMemoryRatingPromptStore()
        val controller = makeController(store = store)
        controller.noteLaunch(now = t0)

        for (i in 0 until 4) {
            controller.recordSatisfaction(now = t0 + i * 60_000L, suppressed = true)
        }
        val day4 = t0 + 4 * day
        assertFalse(controller.recordSatisfaction(now = day4, suppressed = true))
        assertNull(store.lastPromptAtMs)
        assertTrue(controller.recordSatisfaction(now = day4 + 60_000L, suppressed = false))
    }

    @Test
    fun pendingRequestKeepsEmittingUntilConsumed() {
        val controller = makeController()
        controller.noteLaunch(now = t0)
        for (i in 0 until 4) controller.recordSatisfaction(now = t0 + i * 60_000L)

        assertTrue(controller.recordSatisfaction(now = t0 + 4 * day))
        // A second tap inside the settle window is not eligible itself, but the request stays pending.
        assertFalse(controller.recordSatisfaction(now = t0 + 4 * day + 1_000L))
        assertTrue(controller.consumePending())
        assertFalse(controller.consumePending())
    }

    @Test
    fun errorOrCancelDuringSettleDropsTheRequest() {
        val controller = makeController()
        controller.noteLaunch(now = t0)
        for (i in 0 until 4) controller.recordSatisfaction(now = t0 + i * 60_000L)

        assertTrue(controller.recordSatisfaction(now = t0 + 4 * day))
        controller.recordError(now = t0 + 4 * day + 500L)
        assertFalse(controller.consumePending())

        assertFalse(controller.recordSatisfaction(now = t0 + 5 * day))
        controller.cancelPending()
        assertFalse(controller.consumePending())
    }
}
