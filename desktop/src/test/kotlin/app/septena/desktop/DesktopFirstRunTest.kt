package app.septena.desktop

import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import java.nio.file.Files

class DesktopFirstRunTest {
    private val tempDir = Files.createTempDirectory("septena-desktop-first-run-test-")

    @After fun cleanUp() {
        tempDir.toFile().deleteRecursively()
    }

    private fun gate(
        onboarded: Boolean,
        established: Boolean = false,
        answers: Boolean = true,
        knownLocally: Boolean = onboarded,
        onPull: () -> Unit = {},
    ): FirstRunGate {
        var known = knownLocally
        return FirstRunGate(
            onboardedAt = { if (known) "2026-12-01T10:00:00Z" else null },
            established = { established },
            pull = {
                onPull()
                if (answers) known = onboarded
                answers
            },
        )
    }

    @Test fun aNewAccountSignedInThisRunGetsTheNewAccountPath() = runBlocking<Unit> {
        assertEquals(FirstRunVerdict.Show(FirstRunCase.NewAccount), gate(onboarded = false).resolve(signedInThisRun = true, deviceSeen = false))
    }

    @Test fun anOnboardedAccountOnAnUnseenDeviceGetsTheNewDevicePath() = runBlocking<Unit> {
        assertEquals(FirstRunVerdict.Show(FirstRunCase.NewDevice), gate(onboarded = true).resolve(signedInThisRun = true, deviceSeen = false))
    }

    @Test fun anOnboardedAccountOnASeenDeviceShowsNothing() = runBlocking<Unit> {
        assertEquals(FirstRunVerdict.None, gate(onboarded = true).resolve(signedInThisRun = true, deviceSeen = true))
    }

    @Test fun aSavedSessionOnASeenDeviceShowsNothingAndAsksNoOne() = runBlocking<Unit> {
        var pulled = false
        val verdict = gate(onboarded = false, onPull = { pulled = true }).resolve(signedInThisRun = false, deviceSeen = true)
        assertEquals(FirstRunVerdict.None, verdict)
        assertEquals(false, pulled)
    }

    @Test fun aSavedSessionThatPredatesTheFirstRunIsStampedNotWelcomed() = runBlocking<Unit> {
        assertEquals(FirstRunVerdict.StampOnly(stampAccount = false), gate(onboarded = true).resolve(signedInThisRun = false, deviceSeen = false))
        assertEquals(
            FirstRunVerdict.StampOnly(stampAccount = true),
            gate(onboarded = false, established = true).resolve(signedInThisRun = false, deviceSeen = false),
        )
        assertEquals(
            FirstRunVerdict.Show(FirstRunCase.NewAccount),
            gate(onboarded = false, established = false).resolve(signedInThisRun = false, deviceSeen = false),
        )
    }

    @Test fun noAnswerFromThePullDecidesNothing() = runBlocking<Unit> {
        assertEquals(
            FirstRunVerdict.Undecided,
            gate(onboarded = true, knownLocally = false, answers = false).resolve(signedInThisRun = true, deviceSeen = false),
        )
    }

    @Test fun aKnownAnswerIsNotPulledAgain() = runBlocking<Unit> {
        var pulled = false
        gate(onboarded = true, onPull = { pulled = true }).resolve(signedInThisRun = true, deviceSeen = false)
        assertEquals(false, pulled)
    }

    @Test fun theNewAccountPathHasTheStepsThisAppDraws() {
        for (platform in listOf("windows", "linux")) {
            val ids = DesktopFirstRun.path(FirstRunCase.NewAccount, platform, agentConnected = false, languageTag = "en").map { it.id }
            assertEquals(listOf("greeting", "connectAgent", "otherDevices", "letters"), ids)
        }
    }

    @Test fun theNewDevicePathHasTheStepsThisAppDraws() {
        for (platform in listOf("windows", "linux")) {
            val ids = DesktopFirstRun.path(FirstRunCase.NewDevice, platform, agentConnected = false, languageTag = "en").map { it.id }
            assertEquals(listOf("done", "connectAgent", "otherDevices"), ids)
        }
    }

    @Test fun aConnectedAgentDropsTheConnectStep() {
        val ids = DesktopFirstRun.path(FirstRunCase.NewAccount, "windows", agentConnected = true, languageTag = "en").map { it.id }
        assertEquals(listOf("greeting", "otherDevices", "letters"), ids)
    }

    @Test fun theWelcomeSeenFlagSurvivesARestart() {
        val store = DesktopPreferencesStore(tempDir.resolve("preferences.properties"))
        store.save(DesktopPreferences(welcomeSeenAt = "2026-12-15T09:00:00Z"))
        assertEquals("2026-12-15T09:00:00Z", store.load().welcomeSeenAt)
        store.save(DesktopPreferences())
        assertEquals(null, store.load().welcomeSeenAt)
    }
}
