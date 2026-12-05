package app.septena.desktop.workspace

import app.septena.android.sync.SyncState
import app.septena.core.SystemDayClock
import app.septena.core.TaskMutator
import app.septena.core.UuidTaskIdGenerator
import app.septena.core.generated.RegistryEntityNames
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.nio.file.Files

/** Sync through the workspaces against an in-memory server. Needs the core natives (Linux and Windows CI). */
class DesktopWorkspacesTest {
    private val paths = TempPaths()
    private val active = MutableStateFlow<String?>("account-a")
    private val credentials = FakeCredentials()
    private val servers = mutableMapOf<String, FakeServer>()
    private var connector: LiveSocketConnector? = null
    private val opened = mutableListOf<DesktopWorkspaces>()

    @Before fun natives() = assumeCoreNatives()

    @After fun cleanUp() = runBlocking {
        opened.forEach { it.close() }
        if (Files.exists(paths.root)) paths.deleteAll()
    }

    private fun server(accountId: String) = servers.getOrPut(accountId) { FakeServer() }

    private fun workspaces() = DesktopWorkspaces(
        paths = paths,
        credentials = credentials,
        activeAccount = active,
        linkFor = { accountId, _ -> SyncLink(server(accountId), connector) },
        clock = SystemDayClock(),
    ).also(opened::add)

    private suspend fun AccountWorkspace.addTask(title: String): String {
        val task = TaskMutator(store, clock, UuidTaskIdGenerator(), sourceClient = "Septena test").create(title)
        noteLocalChange()
        return task.id
    }

    private suspend fun AccountWorkspace.outbox() = withStore { it.outboxCount() }

    @Test fun outboxSurvivesRestartAndPushesAfterReconnect() = runBlocking {
        val server = server("account-a")
        server.mode = FakeServer.Mode.Offline
        val first = workspaces().open("account-a")
        val id = first.addTask("Written offline")
        first.sync.syncAndWait()
        assertTrue(first.syncState.value is SyncState.Failed)
        assertEquals(1, first.outbox())
        opened.single().close()

        server.mode = FakeServer.Mode.Online
        val reopened = workspaces().open("account-a")
        reopened.sync.syncAndWait()
        assertTrue(reopened.syncState.value is SyncState.Synced)
        assertEquals(0, reopened.outbox())
        assertEquals(listOf(id), server.rows(RegistryEntityNames.TASK).map { it.id })
    }

    @Test fun unauthorizedKeepsTheOutboxUntilSignedInAgain() = runBlocking {
        val server = server("account-a")
        server.mode = FakeServer.Mode.Unauthorized
        val workspace = workspaces().open("account-a")
        workspace.addTask("Needs sign-in")
        workspace.sync.syncAndWait()
        assertEquals(SyncState.NeedsSignIn, workspace.syncState.value)
        assertEquals(1, workspace.outbox())

        server.mode = FakeServer.Mode.Online
        workspace.sync.syncAndWait()
        assertEquals(0, workspace.outbox())
        assertEquals(1, server.rows(RegistryEntityNames.TASK).size)
    }

    @Test fun paymentRequiredMeansNotSyncingAndKeepsTheOutbox() = runBlocking {
        val server = server("account-a")
        server.mode = FakeServer.Mode.PaymentRequired
        val workspace = workspaces().open("account-a")
        workspace.addTask("Second device")
        workspace.sync.syncAndWait()
        assertEquals(SyncState.NotSyncing, workspace.syncState.value)
        assertEquals(1, workspace.outbox())
        assertTrue(server.rows(RegistryEntityNames.TASK).isEmpty())
    }

    @Test fun lostAcknowledgementIsResentWithoutADuplicate() = runBlocking {
        val server = server("account-a")
        val workspace = workspaces().open("account-a")
        workspace.sync.syncAndWait()
        server.mode = FakeServer.Mode.LoseAcknowledgement
        workspace.addTask("Sent twice, stored once")
        workspace.sync.syncAndWait()
        // Settle any sync the local change started, then sync once more for the resend.
        workspace.sync.syncAndWait()

        assertEquals(0, workspace.outbox())
        assertEquals(1, server.upsertsApplied.get())
        assertEquals(1, server.rows(RegistryEntityNames.TASK).size)
        assertEquals(1, workspace.store.records(RegistryEntityNames.TASK).size)
    }

    @Test fun switchingAccountsOpensASeparateDatabaseAndKeepsThePreviousOutbox() = runBlocking {
        server("account-a").mode = FakeServer.Mode.Offline
        val workspaces = workspaces()
        val a = workspaces.open("account-a")
        a.addTask("Account A, unsent")
        a.sync.syncAndWait()

        active.value = "account-b"
        val b = workspaces.open("account-b")
        assertTrue(a.isClosed)
        assertEquals(b, workspaces.current.value)
        b.sync.syncAndWait()
        assertTrue(b.store.records(RegistryEntityNames.TASK).isEmpty())
        assertTrue(server("account-b").rows(RegistryEntityNames.TASK).isEmpty())
        assertEquals(AccountSummary(tasks = 1, unsent = 1), workspaces.summary("account-a"))

        try {
            workspaces.discard("account-b")
            fail("The open account's data must not be removed")
        } catch (_: IllegalStateException) {
        }
        workspaces.discard("account-a")
        assertFalse(Files.exists(workspaces.databasePath("account-a")))
        assertEquals(AccountSummary(0, 0), workspaces.summary("account-a"))
    }

    @Test fun onlyOneSyncRunsAtATime() = runBlocking {
        val server = server("account-a")
        val gate = CompletableDeferred<Unit>()
        server.pullGate = gate
        val workspace = workspaces().open("account-a")
        waitUntil { server.pullsEntered.get() >= 1 }
        repeat(5) { workspace.sync.requestSync() }
        workspace.addTask("Written during a sync")
        gate.complete(Unit)
        workspace.sync.syncAndWait()

        assertEquals(1, server.maxConcurrentPulls.get())
        assertEquals(0, workspace.outbox())
        assertEquals(1, server.rows(RegistryEntityNames.TASK).size)
    }

    @Test fun closeJoinsTheRunningSyncAndTheLiveSocketBeforeTheDriverCloses() = runBlocking {
        val server = server("account-a")
        server.pullGate = CompletableDeferred() // Never opens: the sync hangs in a pull.
        val socketEnded = CompletableDeferred<Unit>()
        connector = { onConnected, _ ->
            onConnected()
            try {
                awaitCancellation()
            } finally {
                socketEnded.complete(Unit)
            }
        }
        val workspaces = workspaces()
        val workspace = workspaces.open("account-a")
        waitUntil { server.pullsEntered.get() >= 1 && workspace.isLiveConnected?.value == true }

        withTimeout(10_000) { workspaces.close() }
        assertTrue(socketEnded.isCompleted)
        assertTrue(workspace.isClosed)
        // No handle stays open: the whole account tree can go, on Windows too.
        paths.deleteAll()
        assertFalse(Files.exists(paths.root))
    }
}
