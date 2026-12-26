package app.septena.desktop

import app.septena.desktop.account.AccountSession
import app.septena.desktop.account.AccountState
import app.septena.desktop.account.AdoptedAccount
import app.septena.desktop.workspace.AccountSummary
import app.septena.desktop.workspace.AccountWorkspace
import app.septena.desktop.workspace.BackupFormat
import app.septena.desktop.workspace.DesktopWorkspaces
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.Instant

/** What the live desktop window shows. */
sealed interface ShellState {
    /** The saved session is being read and its workspace opened. */
    data object Starting : ShellState

    /**
     * Signed out: the sign-in screen. [failure] is a line to show above it. [backupOf] is the account whose
     * tasks stay on this device after Export a Backup First: the screen offers its backup files.
     */
    data class SignIn(val failure: ShellFailure? = null, val backupOf: String? = null) : ShellState

    /** Another account signed in and the previous one has tasks or unsent changes here: ask first. */
    data class Switching(val adopted: AdoptedAccount, val summary: AccountSummary) : ShellState

    /** Signed in, with the account's own database open and syncing. */
    data class Open(val workspace: AccountWorkspace) : ShellState
}

/** The answer to the account-switch question: the same three answers as Android (`AccountSwitchChoice`). */
enum class SwitchAnswer { Cancel, ExportFirst, Replace }

enum class ShellFailure {
    /** Replace could not remove the previous account's data, so nothing was replaced (`accountSwitch.failedReplace`). */
    ReplaceFailed,

    /** The account database could not be opened. */
    OpenFailed,
}

/**
 * The live desktop's account flow (#805): it connects the account session (#801) to the account
 * workspaces (#802) and tells the window what to show.
 *
 * - **Start.** A saved session restores its account and opens that account's database. No session shows
 *   the sign-in screen.
 * - **Sign-in.** After [AccountSession.adopt], the sign-in screen calls [signedIn]. The same account (or
 *   the first one on this device) opens at once. Another account asks Android's account-switch question
 *   when the previous account has tasks or unsent changes on this device: Replace removes that data
 *   ([DesktopWorkspaces.discard]), Cancel signs the new account out and keeps it, and Export a Backup
 *   First does the same and then offers the previous account's backup files on the sign-in screen
 *   ([exportBackup]).
 * - **Sign Out.** The workspace closes first (sync stopped and joined, driver closed), then the session
 *   ends. The account's database and unsent changes stay on disk and sync again at its next sign-in.
 * - **Revocation.** A refresh that gets `invalid_grant` (the account was deleted on another device, or its
 *   session was revoked) closes the workspace, removes the account's database and unsent changes
 *   ([DesktopWorkspaces.discard]) and shows the sign-in screen, as Apple, web and Android do (#1596). A
 *   failed removal is logged and the sign-in screen still shows.
 *
 * Every change runs under one lock, so a sign-out never races an open or a switch.
 */
class DesktopAccountShell(
    private val session: AccountSession,
    private val workspaces: DesktopWorkspaces,
    private val scope: CoroutineScope,
) {
    private val lock = Mutex()
    private val _state = MutableStateFlow<ShellState>(ShellState.Starting)
    val state: StateFlow<ShellState> = _state.asStateFlow()
    private var watcher: Job? = null

    /** Restores the saved account, then follows the session: a sign-out or revocation shows the sign-in screen. */
    fun start() {
        if (watcher != null) return
        watcher = scope.launch {
            // A delete that stopped half way (#1534): finish it before any workspace opens.
            finishPendingWipes()
            session.state.collect { account ->
                when (account) {
                    is AccountState.SignedIn -> lock.withLock {
                        // Only the saved session at start opens from here; a new sign-in goes through [signedIn].
                        if (_state.value == ShellState.Starting) openLocked(account.userId)
                    }
                    is AccountState.SignedOut -> lock.withLock {
                        // A rapid signOut() + signedIn() can leave a stale SignedOut emission queued on the
                        // collector after the new account has already signed in and opened (#1868).
                        if (session.state.value !is AccountState.SignedOut) return@withLock
                        val shown = _state.value
                        if (shown == ShellState.Starting || shown is ShellState.Open) {
                            workspaces.close()
                            // The session names the revoked account, so its data goes also when the
                            // revocation arrives at start, before any workspace opened.
                            account.revokedUserId?.let { discardRevoked(it) }
                            _state.value = ShellState.SignIn()
                        }
                    }
                }
            }
        }
    }

    /** The sign-in screen stored a session for [adopted]. */
    suspend fun signedIn(adopted: AdoptedAccount) = lock.withLock {
        val previous = adopted.previousUserId
        if (!adopted.switchedAccount || previous == null) {
            openLocked(adopted.userId)
            return@withLock
        }
        workspaces.close()
        if (_state.value is ShellState.Open) _state.value = ShellState.Starting
        val summary = try {
            workspaces.summary(previous)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        }
        if (summary == null) {
            // The previous database cannot be read. Each account has its own file, so keeping it loses
            // nothing: the new account opens and the previous data stays on disk (fail closed).
            openLocked(adopted.userId)
        } else if (summary.isEmpty) {
            // Nothing to lose, as on Android: the previous account's empty database goes without a question.
            runCatching { workspaces.discard(previous) }
            openLocked(adopted.userId)
        } else {
            _state.value = ShellState.Switching(adopted, summary)
        }
    }

    /** The answer to the account-switch question. */
    suspend fun answerSwitch(answer: SwitchAnswer) = lock.withLock {
        val asked = _state.value as? ShellState.Switching ?: return@withLock
        val previous = asked.adopted.previousUserId ?: return@withLock
        if (answer != SwitchAnswer.Replace) {
            // Cancel and Export keep this device's tasks: the new account signs out, the previous data stays.
            _state.value = ShellState.SignIn(backupOf = previous.takeIf { answer == SwitchAnswer.ExportFirst })
            endSession()
            return@withLock
        }
        try {
            workspaces.discard(previous)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            _state.value = ShellState.SignIn(ShellFailure.ReplaceFailed)
            endSession()
            return@withLock
        }
        openLocked(asked.adopted.userId)
    }

    /**
     * Delete Account (#1534). Sync pauses first, so that no push in flight writes rows back after the server
     * emptied the account. [deleteOnServer] is `DELETE /v1/account`. When it throws, nothing local changes,
     * sync runs again, and this throws the same error: the person stays signed in. Once it returns, the
     * account is gone and this never throws: the workspace closes, the account is marked for removal on
     * disk, the session goes, the sign-in screen shows, and the account's data goes. A removal that fails
     * stays marked, and the next launch finishes it ([finishPendingWipes]).
     */
    suspend fun deleteAccount(deleteOnServer: suspend () -> Unit) = lock.withLock {
        val open = (_state.value as? ShellState.Open)?.workspace ?: throw IllegalStateException("No account is open")
        open.sync.pause()
        try {
            deleteOnServer()
        } catch (error: Throwable) {
            open.sync.resume()
            throw error
        }
        withContext(NonCancellable) {
            val accountId = open.accountId
            try {
                workspaces.markWipePending(accountId)
            } catch (error: Exception) {
                logWipeFailure(error)
            }
            workspaces.close()
            _state.value = ShellState.SignIn()
            try {
                session.forgetDeletedAccount()
            } catch (error: Exception) {
                logWipeFailure(error)
            }
            finishPendingWipes()
        }
    }

    /** The backup file of [accountId]'s tasks (Export a Backup First), or null when it has no data on this device. */
    suspend fun exportBackup(accountId: String, format: BackupFormat, now: Instant, appVersion: String): String? =
        workspaces.exportBackup(accountId, format, now, appVersion)

    /** Sign Out, and the re-approval a sync that needs sign-in asks for: close the workspace, then end the session. */
    suspend fun signOut() = lock.withLock {
        workspaces.close()
        _state.value = ShellState.SignIn()
        endSession()
    }

    /** Opens the workspace again after [ShellFailure.OpenFailed]. */
    suspend fun retryOpen() = lock.withLock {
        val userId = session.signedInUserId
        if (userId == null) _state.value = ShellState.SignIn() else openLocked(userId)
    }

    /** App quit: stop following the session and close the workspace. The session stays saved. */
    suspend fun close() {
        watcher?.cancel()
        watcher = null
        lock.withLock { workspaces.close() }
    }

    private suspend fun openLocked(userId: String) {
        if (session.signedInUserId != userId) {
            _state.value = ShellState.SignIn()
            return
        }
        _state.value = try {
            ShellState.Open(workspaces.open(userId))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            ShellState.SignIn(ShellFailure.OpenFailed)
        }
    }

    /** Removes the data of every account marked for removal. A failure is logged and the mark stays. */
    private suspend fun finishPendingWipes() {
        try {
            workspaces.finishPendingWipes()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            logWipeFailure(error)
        }
    }

    private fun logWipeFailure(error: Exception) {
        System.err.println("Septena could not remove the local data of a deleted account: ${error::class.java.simpleName}")
    }

    /** Removes a revoked account's local data. A failure is logged (no token, no account id) and never blocks sign-in. */
    private suspend fun discardRevoked(accountId: String) {
        try {
            workspaces.discard(accountId)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            System.err.println("Septena could not remove the local data of a signed-out account: ${error::class.java.simpleName}")
        }
    }

    private suspend fun endSession() {
        try {
            session.signOut()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The vault refused the delete. The screen already shows sign-in; the next start reads the vault again.
        }
    }
}
