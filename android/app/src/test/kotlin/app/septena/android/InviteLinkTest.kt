package app.septena.android

import app.septena.transport.SeptenaShareClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The invite link that opens the app (#560). `MainActivity.handleLaunch` reads the
 * VIEW intent's data through `SeptenaWidgetIntents.parseLaunchAction`, which calls
 * [SeptenaShareClient.inviteToken]: the https app link and the custom schemes must
 * give the same token.
 */
class InviteLinkTest {
    private val token = "sp_" + "a".repeat(32) + "." + "B".repeat(32)

    @Test
    fun httpsAppLinkGivesTheToken() {
        assertEquals(token, SeptenaShareClient.inviteToken("https://api.septena.app/join/$token"))
        assertEquals(token, SeptenaShareClient.inviteToken("https://API.septena.app/join/$token"))
    }

    @Test
    fun customSchemesStillGiveTheToken() {
        assertEquals(token, SeptenaShareClient.inviteToken("septena://join/$token"))
        assertEquals(token, SeptenaShareClient.inviteToken("septask://join/$token"))
    }

    @Test
    fun otherLinksGiveNothing() {
        assertNull(SeptenaShareClient.inviteToken("https://septena.app/join/$token"))
        assertNull(SeptenaShareClient.inviteToken("http://api.septena.app/join/$token"))
        assertNull(SeptenaShareClient.inviteToken("https://api.septena.app/plus/$token"))
        assertNull(SeptenaShareClient.inviteToken("https://api.septena.app/join/not-a-token"))
    }
}
