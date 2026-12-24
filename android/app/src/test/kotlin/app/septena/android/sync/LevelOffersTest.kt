package app.septena.android.sync

import app.septena.core.AgentAccessCopy
import app.septena.core.LevelOffer
import app.septena.core.LevelOfferBoard
import app.septena.core.SyncWireCodec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Level offers on the wire and in Review (ADR 0098). */
class LevelOffersTest {
    private fun page(extra: String) = SyncWireCodec.decodePullPage("""{"changes":[],"nextSince":4,"hasMore":false$extra}""")

    private fun offer(id: String = "o1", direction: String = "up", from: String = "suggest", to: String = "standard") =
        """{"id":"$id","connection":"conn-0001","agent":"Ada {days}","direction":"$direction","from":"$from","to":"$to","count":24,"days":30,"at":"2026-12-23T08:00:00.000Z"}"""

    @Test
    fun `a page without the key changes nothing and a broken offer is left out`() {
        assertNull(page("").levelOffers)
        assertEquals(emptyList<LevelOffer>(), page(""","levelOffers":"later"""").levelOffers)
        assertEquals(listOf("o1"), page(""","levelOffers":[7,{"id":"o2"},${offer()}]""").levelOffers?.map(LevelOffer::id))
    }

    @Test
    fun `the row names the agent, the record and both levels`() {
        val copy = AgentAccessCopy.load("en")
        val levels = copy.levels
        val up = page(""","levelOffers":[${offer(from = levels[0].id, to = levels[1].id)}]""").levelOffers!!.single()
        val lines = copy.offerLines(up)!!
        assertEquals("Ada {days} made 24 changes in 30 days. You undid none.", lines.record)
        assertTrue(levels[1].title in lines.next && levels[1].detail in lines.next)
        assertEquals("Now: ${levels[0].title}", lines.now)
        assertNull(copy.offerLines(up.copy(to = "later-level")))
        assertNull(copy.offerLines(up.copy(direction = "sideways")))
    }

    @Test
    fun `an answered offer does not come back with a pull that was already on its way`() {
        val board = LevelOfferBoard()
        val offers = page(""","levelOffers":[${offer()}]""").levelOffers!!
        board.replace(offers)
        board.answered("o1")
        board.replace(offers)
        assertEquals(emptyList<LevelOffer>(), board.offers.value)
    }
}
