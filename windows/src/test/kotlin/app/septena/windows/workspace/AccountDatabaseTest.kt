package app.septena.windows.workspace

import app.septena.core.SystemDayClock
import app.septena.core.generated.RegistryEntityNames
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.nio.file.Files

/** The account databases on their own, without sync: these need no core natives and run everywhere. */
class AccountDatabaseTest {
    private val paths = TempPaths()
    private val active = MutableStateFlow<String?>("account-a")

    private fun workspace(accountId: String) = AccountWorkspace(
        accountId = accountId,
        databasePath = paths.accountDirectory(accountId).resolve(ACCOUNT_DATABASE_FILE),
        link = SyncLink(UnusedTransport),
        activeAccount = active,
        clock = SystemDayClock(),
    )

    @After fun cleanUp() {
        if (Files.exists(paths.root)) paths.deleteAll()
    }

    @Test fun eachAccountHasItsOwnDatabase() = runBlocking {
        val a = workspace("account-a")
        val b = workspace("account-b")
        try {
            val (record, operation) = taskUpsert("task-a", "Only in A", "s1-" + "a".repeat(32))
            a.store.writeLocalAndEnqueue(record, operation)

            assertNotEquals(a.databasePath, b.databasePath)
            assertEquals("Only in A", a.store.record(RegistryEntityNames.TASK, "task-a")?.title())
            assertNull(b.store.record(RegistryEntityNames.TASK, "task-a"))
            assertEquals(AccountSummary(tasks = 1, unsent = 1), a.summary())
            assertEquals(AccountSummary(tasks = 0, unsent = 0), b.summary())
        } finally {
            a.close()
            b.close()
        }
    }

    @Test fun outboxSurvivesReopen() = runBlocking {
        val first = workspace("account-a")
        val (record, operation) = taskUpsert("task-1", "Written offline", "s1-" + "b".repeat(32))
        first.store.writeLocalAndEnqueue(record, operation)
        first.close()

        val reopened = workspace("account-a")
        try {
            assertEquals(1, reopened.withStore { it.outboxCount() })
            assertEquals("Written offline", reopened.store.record(RegistryEntityNames.TASK, "task-1")?.title())
        } finally {
            reopened.close()
        }
    }

    @Test fun closeReleasesTheDatabaseFile() = runBlocking {
        val workspace = workspace("account-a")
        val (record, operation) = taskUpsert("task-1", "Title", "s1-" + "c".repeat(32))
        workspace.store.writeLocalAndEnqueue(record, operation)
        workspace.close()
        workspace.close() // A second close does nothing.

        assertTrue(workspace.isClosed)
        try {
            workspace.store.records(RegistryEntityNames.TASK)
            fail("A closed workspace must refuse reads")
        } catch (_: WorkspaceClosedException) {
        }
        // Windows refuses to delete a file that a leaked SQLite handle holds open.
        Files.delete(workspace.databasePath)
        paths.deleteAll()
        assertFalse(Files.exists(paths.root))
    }

    @Test fun scopedCredentialsAnswerOnlyForTheirAccount() = runBlocking {
        val credentials = FakeCredentials()
        val scoped = AccountScopedCredentials("account-a", credentials) { active.value }
        assertEquals("token-1", scoped.accessToken())

        active.value = "account-b"
        assertNull(scoped.accessToken())
        assertNull(scoped.refreshAfterUnauthorized())
        assertEquals(0, credentials.refreshes.get())

        active.value = null
        assertNull(scoped.accessToken())
    }
}
