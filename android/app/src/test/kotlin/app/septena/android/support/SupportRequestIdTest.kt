package app.septena.android.support

import app.septena.transport.SupportRequestId
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The request id memory behind Get help (docs/SUPPORT_SPEC.md §12). */
class SupportRequestIdTest {
    private val start = 1_800_000_000_000L

    @After
    fun reset() = SupportRequestId.clear()

    @Test
    fun keepsTheIdOfAFailedAnswer() {
        SupportRequestId.clear()
        SupportRequestId.note(500, "req_abcdefghijklmnop", start)
        assertEquals("req_abcdefghijklmnop", SupportRequestId.current(start + 60_000))
    }

    @Test
    fun ignoresSuccessfulAnswers() {
        SupportRequestId.clear()
        SupportRequestId.note(200, "req_abcdefghijklmnop", start)
        SupportRequestId.note(399, "req_abcdefghijklmnop", start)
        assertNull(SupportRequestId.current(start))
    }

    @Test
    fun forgetsTheIdAfterTenMinutes() {
        SupportRequestId.clear()
        SupportRequestId.note(400, "req_abcdefghijklmnop", start)
        assertEquals("req_abcdefghijklmnop", SupportRequestId.current(start + 600_000))
        assertNull(SupportRequestId.current(start + 600_001))
    }

    @Test
    fun theLastFailureWinsAndMalformedIdsAreIgnored() {
        SupportRequestId.clear()
        SupportRequestId.note(500, "req_firstfirstfirst", start)
        SupportRequestId.note(401, "req_secondsecondsec", start + 5)
        SupportRequestId.note(500, "nope", start + 6)
        SupportRequestId.note(500, null, start + 7)
        assertEquals("req_secondsecondsec", SupportRequestId.current(start + 10))
    }
}
