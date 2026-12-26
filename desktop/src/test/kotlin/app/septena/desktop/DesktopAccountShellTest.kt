package app.septena.desktop

import app.septena.core.SystemDayClock
import app.septena.core.TaskMutator
import app.septena.core.UuidTaskIdGenerator
import app.septena.transport.AuthResponse
import app.septena.transport.SessionTokens
import app.septena.core.generated.RegistryEntityNames
import app.septena.desktop.account.AccountPointer
import app.septena.desktop.account.AccountSession
import app.septena.desktop.account.AccountState
import app.septena.desktop.account.Harness
import app.septena.desktop.account.SignOutReason
import app.septena.desktop.workspace.AccountWorkspace
import app.septena.desktop.workspace.BackupFormat
import app.septena.desktop.workspace.DesktopWorkspaces
import app.septena.desktop.workspace.FakeServer
import app.septena.desktop.workspace.PendingWipes
import app.septena.desktop.workspace.SyncLink
import app.septena.desktop.workspace.TempPaths
import app.septena.desktop.workspace.assumeCoreNatives
import app.septena.desktop.workspace.waitUntil
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.IOException
import java.nio.file.Files
import java.time.Instant

/** The live shell's account flow (#805) against a fake auth server and in-memory sync servers. */
class DesktopAccountShellTest {
    private val harness = Harness().apply { server.on("/v1/auth/signout") { AuthResponse(204, "") } }
    private val paths = TempPaths()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val servers = mutableMapOf<String, FakeServer>()
    private val shells = mutableListOf<DesktopAccountShell>()

    @Before fun natives() = assumeCoreNatives()

    @After fun cleanUp() = runBlocking<Unit> {
        shells.forEach { it.close() }
        scope.cancel()
        if (Files.exists(paths.root)) paths.deleteAll()
    }

    private fun tokens(user: String) = SessionTokens("access-$user-0000", "refresh-$user-0000", 3600, user)

    private fun shell(session: AccountSession): Pair<DesktopAccountShell, DesktopWorkspaces> {
        val workspaces = DesktopWorkspaces(
            paths = paths,
            credentials = session,
            activeAccount = session.state
                .map { (it as? AccountState.SignedIn)?.userId }
                .stateIn(scope, SharingStarted.Eagerly, session.signedInUserId),
            linkFor = { accountId, _ -> SyncLink(servers.getOrPut(accountId) { FakeServer() }) },
            clock = SystemDayClock(),
        )
        return DesktopAccountShell(session, workspaces, scope).also(shells::add) to workspaces
    }

    private suspend fun DesktopAccountShell.awaitOpen(accountId: String? = null): AccountWorkspace =
        withTimeout(10_000) {
            (state.first { it is ShellState.Open && (accountId == null || it.workspace.accountId == accountId) } as ShellState.Open).workspace
        }

    private suspend fun AccountWorkspace.addTask(title: String) {
        TaskMutator(store, clock, UuidTaskIdGenerator(), sourceClient = "Septena test").create(title)
        noteLocalChange()
    }

    @Test fun signedOutStartShowsSignIn() = runBlocking<Unit> {
        val (shell, _) = shell(harness.session())
        shell.start()
        waitUntil { shell.state.value is ShellState.SignIn }
        assertEquals(ShellState.SignIn(), shell.state.value)
    }

    @Test fun savedSessionOpensItsOwnDatabaseAtStart() = runBlocking<Unit> {
        harness.session().adopt(tokens("user-a"))
        val (shell, workspaces) = shell(harness.session())
        shell.start()
        val open = shell.awaitOpen()
        assertEquals("user-a", open.accountId)
        assertEquals(workspaces.databasePath("user-a"), open.databasePath)
    }

    @Test fun signOutClosesTheWorkspaceAndKeepsItsData() = runBlocking<Unit> {
        val session = harness.session()
        session.adopt(tokens("user-a"))
        val (shell, workspaces) = shell(session)
        shell.start()
        val open = shell.awaitOpen()
        open.addTask("Kept after sign-out")
        shell.signOut()
        assertEquals(ShellState.SignIn(), shell.state.value)
        assertTrue(open.isClosed)
        assertTrue(session.state.value is AccountState.SignedOut)
        assertTrue(Files.exists(workspaces.databasePath("user-a")))
        assertEquals(1, workspaces.summary("user-a").tasks)
    }

    @Test fun revokedSessionReturnsToSignIn() = runBlocking<Unit> {
        val session = harness.session()
        session.adopt(tokens("user-a"))
        val (shell, _) = shell(session)
        shell.start()
        val open = shell.awaitOpen()
        // Any sign-out the shell did not start (revocation ends the session the same way).
        session.signOut()
        waitUntil { shell.state.value is ShellState.SignIn }
        assertTrue(open.isClosed)
    }

    @Test fun revocationRemovesTheAccountDataAndShowsSignIn() = runBlocking<Unit> {
        val session = harness.session()
        session.adopt(tokens("user-a"))
        val (shell, workspaces) = shell(session)
        shell.start()
        val open = shell.awaitOpen()
        open.addTask("Gone after revocation")
        assertTrue(Files.exists(workspaces.databasePath("user-a")))
        // The account was deleted on another device: the next refresh gets invalid_grant (#1596).
        harness.server.on("/v1/auth/refresh") { AuthResponse(401, """{"error":"invalid_grant"}""") }
        assertNull(session.refreshAfterUnauthorized())
        waitUntil { shell.state.value is ShellState.SignIn }
        assertEquals(ShellState.SignIn(), shell.state.value)
        assertTrue(open.isClosed)
        assertEquals(AccountState.SignedOut(null, SignOutReason.Revoked, revokedUserId = "user-a"), session.state.value)
        assertFalse(Files.exists(workspaces.databasePath("user-a")))
        assertEquals(0, workspaces.summary("user-a").tasks)
    }

    @Test fun revocationAtStartRemovesTheAccountDataBeforeAnyWorkspaceOpens() = runBlocking<Unit> {
        val first = harness.session()
        first.adopt(tokens("user-a"))
        val (before, workspaces) = shell(first)
        before.start()
        before.awaitOpen().addTask("Gone after revocation at start")
        before.close()
        assertTrue(Files.exists(workspaces.databasePath("user-a")))

        // The account was deleted while the app was closed: the first refresh at launch gets invalid_grant,
        // before the shell has opened a workspace (#1596).
        val relaunched = harness.session()
        harness.server.on("/v1/auth/refresh") { AuthResponse(401, """{"error":"invalid_grant"}""") }
        assertNull(relaunched.accessToken())
        val (shell, _) = shell(relaunched)
        assertEquals(ShellState.Starting, shell.state.value)
        shell.start()
        waitUntil { shell.state.value is ShellState.SignIn }
        assertEquals(ShellState.SignIn(), shell.state.value)
        assertFalse(Files.exists(workspaces.databasePath("user-a")))
    }

    @Test fun anotherAccountWithLocalTasksAsksAndReplaceRemovesThePreviousData() = runBlocking<Unit> {
        val session = harness.session()
        val (shell, workspaces) = shell(session)
        shell.start()
        waitUntil { shell.state.value is ShellState.SignIn }
        shell.signedIn(session.adopt(tokens("user-a")))
        shell.awaitOpen().addTask("Belongs to A")
        shell.signOut()

        shell.signedIn(session.adopt(tokens("user-b")))
        val asked = shell.state.value as ShellState.Switching
        assertEquals("user-a", asked.adopted.previousUserId)
        assertEquals(1, asked.summary.tasks)

        shell.answerSwitch(SwitchAnswer.Replace)
        assertEquals("user-b", shell.awaitOpen("user-b").accountId)
        assertFalse(Files.exists(workspaces.databasePath("user-a")))
    }

    @Test fun cancelKeepsThePreviousDataAndSignsTheNewAccountOut() = runBlocking<Unit> {
        val session = harness.session()
        val (shell, workspaces) = shell(session)
        shell.start()
        waitUntil { shell.state.value is ShellState.SignIn }
        shell.signedIn(session.adopt(tokens("user-a")))
        shell.awaitOpen().addTask("Belongs to A")
        shell.signOut()

        shell.signedIn(session.adopt(tokens("user-b")))
        assertTrue(shell.state.value is ShellState.Switching)
        shell.answerSwitch(SwitchAnswer.Cancel)
        assertEquals(ShellState.SignIn(), shell.state.value)
        assertTrue(session.state.value is AccountState.SignedOut)
        assertEquals(1, workspaces.summary("user-a").tasks)
    }

    @Test fun exportFirstKeepsThePreviousDataSignsTheNewAccountOutAndWritesTheBackup() = runBlocking<Unit> {
        val session = harness.session()
        val (shell, workspaces) = shell(session)
        shell.start()
        waitUntil { shell.state.value is ShellState.SignIn }
        shell.signedIn(session.adopt(tokens("user-a")))
        shell.awaitOpen().addTask("Belongs to A")
        shell.signOut()

        shell.signedIn(session.adopt(tokens("user-b")))
        assertTrue(shell.state.value is ShellState.Switching)
        shell.answerSwitch(SwitchAnswer.ExportFirst)
        assertEquals(ShellState.SignIn(backupOf = "user-a"), shell.state.value)
        assertTrue(session.state.value is AccountState.SignedOut)
        assertEquals(1, workspaces.summary("user-a").tasks)

        val now = Instant.parse("2026-12-06T10:00:00Z")
        val json = shell.exportBackup("user-a", BackupFormat.Json, now, "1.2.3")!!
        assertTrue(json.contains("septena_export_version"))
        assertTrue(json.contains("Belongs to A"))
        assertTrue(json.contains("1.2.3"))
        assertTrue(shell.exportBackup("user-a", BackupFormat.Markdown, now, "1.2.3")!!.contains("- [ ] Belongs to A"))
        assertTrue(shell.exportBackup("user-a", BackupFormat.Csv, now, "1.2.3")!!.contains("Belongs to A"))
        assertEquals("septena-tasks-2026-12-06.md", BackupFormat.Markdown.fileName(now))
        // The export left the database in place and closed.
        assertEquals(1, workspaces.summary("user-a").tasks)
        assertNull(shell.exportBackup("user-never", BackupFormat.Json, now, "1.2.3"))
    }

    @Test fun anotherAccountWithNothingLocalOpensWithoutAsking() = runBlocking<Unit> {
        val session = harness.session()
        val (shell, workspaces) = shell(session)
        shell.start()
        waitUntil { shell.state.value is ShellState.SignIn }
        shell.signedIn(session.adopt(tokens("user-a")))
        shell.awaitOpen()
        shell.signOut()

        shell.signedIn(session.adopt(tokens("user-b")))
        assertEquals("user-b", shell.awaitOpen("user-b").accountId)
        assertFalse(Files.exists(workspaces.databasePath("user-a")))
    }

    @Test fun theSameAccountReopensItsData() = runBlocking<Unit> {
        val session = harness.session()
        val (shell, workspaces) = shell(session)
        shell.start()
        waitUntil { shell.state.value is ShellState.SignIn }
        shell.signedIn(session.adopt(tokens("user-a")))
        shell.awaitOpen().addTask("Still here")
        shell.signOut()

        shell.signedIn(session.adopt(tokens("user-a")))
        val reopened = shell.awaitOpen("user-a")
        assertEquals("user-a", reopened.accountId)
        assertEquals(1, workspaces.summary("user-a").tasks)
    }

    private fun attachmentFile(workspaces: DesktopWorkspaces, accountId: String) =
        workspaces.databasePath(accountId).parent.resolve("attachments").resolve("task-1").resolve("photo.png")

    @Test fun deleteAccountRemovesTheDataTheSessionAndShowsSignIn() = runBlocking<Unit> {
        val session = harness.session()
        session.adopt(tokens("user-a"))
        val (shell, workspaces) = shell(session)
        shell.start()
        val open = shell.awaitOpen()
        open.addTask("Gone after delete")
        val attachment = attachmentFile(workspaces, "user-a")
        Files.createDirectories(attachment.parent)
        Files.write(attachment, byteArrayOf(1, 2, 3))
        var serverCalls = 0
        shell.deleteAccount { serverCalls++ }
        assertEquals(1, serverCalls)
        assertEquals(ShellState.SignIn(), shell.state.value)
        assertTrue(open.isClosed)
        assertEquals(AccountState.SignedOut(null, SignOutReason.Deleted), session.state.value)
        assertNull(harness.store().load("user-a"))
        assertEquals(AccountPointer(null, null), harness.store().pointer())
        assertFalse(Files.exists(workspaces.databasePath("user-a")))
        assertFalse(Files.exists(attachment))
        assertFalse(workspaces.isWipePending("user-a"))
        assertEquals(0, workspaces.summary("user-a").tasks)
    }

    @Test fun failedServerCallWipesNothingAndStaysSignedIn() = runBlocking<Unit> {
        val session = harness.session()
        session.adopt(tokens("user-a"))
        val (shell, workspaces) = shell(session)
        shell.start()
        val open = shell.awaitOpen()
        open.addTask("Kept after a failed delete")
        val attachment = attachmentFile(workspaces, "user-a")
        Files.createDirectories(attachment.parent)
        Files.write(attachment, byteArrayOf(1))
        try {
            shell.deleteAccount { throw IOException("The server cannot be reached") }
            fail("A failed server call must throw")
        } catch (_: IOException) {
        }
        assertTrue(shell.state.value is ShellState.Open)
        assertFalse(open.isClosed)
        assertEquals(AccountState.SignedIn("user-a"), session.state.value)
        assertTrue(Files.exists(workspaces.databasePath("user-a")))
        assertTrue(Files.exists(attachment))
        assertFalse(workspaces.isWipePending("user-a"))
        assertEquals(1, open.summary().tasks)
        // Sync runs again after the failure.
        open.addTask("Written after the failure")
        waitUntil { servers.getValue("user-a").rows(RegistryEntityNames.TASK).size == 2 }
    }

    @Test fun aPendingWipeIsFinishedAtTheNextStart() = runBlocking<Unit> {
        val session = harness.session()
        val (first, workspaces) = shell(session)
        val seeded = workspaces.open("user-a")
        seeded.addTask("Left behind by a stopped delete")
        workspaces.close()
        val attachment = attachmentFile(workspaces, "user-a")
        Files.createDirectories(attachment.parent)
        Files.write(attachment, byteArrayOf(1))
        // The app stopped after the mark and before the removal.
        workspaces.markWipePending("user-a")
        assertTrue(workspaces.isWipePending("user-a"))
        val (second, again) = shell(harness.session())
        second.start()
        waitUntil { second.state.value is ShellState.SignIn }
        waitUntil { !again.isWipePending("user-a") }
        assertFalse(Files.exists(again.databasePath("user-a")))
        assertFalse(Files.exists(attachment))
        first.close()
    }

    @Test fun noSignInIsStoredForAnAccountThatWaitsForItsRemoval() = runBlocking<Unit> {
        val pending = PendingWipes(paths).apply { add("user-a") }
        val session = AccountSession(harness.store(), harness.auth, harness.clock::now, removalPending = { it in pending })
        try {
            session.adopt(tokens("user-a"))
            fail("A pending removal must block the sign-in")
        } catch (_: IllegalStateException) {
        }
        assertNull(harness.store().load("user-a"))
        assertTrue(session.state.value is AccountState.SignedOut)
        // Another account is not blocked.
        assertEquals("user-b", session.adopt(tokens("user-b")).userId)
    }
}
