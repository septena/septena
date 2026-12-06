package app.septena.desktop.account

import app.septena.desktop.platform.AuthCallback
import app.septena.transport.EmailVerifyResult
import app.septena.transport.OidcRedeemResult
import app.septena.transport.SeptenaAuthClient
import app.septena.transport.SessionTokens
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withTimeout

sealed interface ProviderSignInStep {
    data object Idle : ProviderSignInStep

    /** The browser is open on [provider]'s page; only now does a callback count. */
    data class Waiting(val provider: String, val startedAtMs: Long) : ProviderSignInStep

    /** No silent linking (ADR 0047 decision 5): the provider's email has an account; confirm with the emailed code. */
    data class ExistingAccount(val email: String, val provider: String, val linkToken: String?) : ProviderSignInStep
    data class SignedIn(val account: AdoptedAccount) : ProviderSignInStep
}

data class ProviderSignInState(
    val step: ProviderSignInStep = ProviderSignInStep.Idle,
    val busy: Boolean = false,
    val error: SignInError? = null,
)

/**
 * Sign-in with Apple, Google or Microsoft through the system browser (ADR 0047, #1339), the same flow as
 * Android `SignInMethodsPanel`: [start] opens `GET /v1/auth/oidc/:provider/start` with the
 * `septena://auth/callback` return, [receive] redeems the returned code (`POST /v1/auth/oidc/redeem`), and an
 * account that already has the email asks for the emailed code ([verifyExistingAccount]). A callback that
 * arrives when this screen did not start a sign-in, or later than [waitLimitMs], is ignored, so another
 * program cannot sign this computer in to an account of its choice.
 */
class ProviderSignIn(
    private val auth: SeptenaAuthClient,
    private val session: AccountSession,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val requestTimeoutMs: Long = 30_000L,
    /** The backend keeps the sign-in state 10 minutes and the result code 5 more. */
    private val waitLimitMs: Long = 15 * 60_000L,
) {
    private val _state = MutableStateFlow(ProviderSignInState())
    val state: StateFlow<ProviderSignInState> = _state.asStateFlow()

    /**
     * Opens [provider]'s sign-in page with [open] (claim the URL scheme, then the browser). A failure to open
     * shows the network line and leaves no wait behind.
     */
    fun start(provider: String, open: (String) -> Unit) {
        if (_state.value.busy) return
        val url = auth.oidcStartUrl(provider, AuthCallback.CALLBACK_URL)
        _state.value = try {
            open(url)
            ProviderSignInState(ProviderSignInStep.Waiting(provider, nowMs()))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            ProviderSignInState(error = SignInError.Network)
        }
    }

    /** The browser came back. Redeems the code when this screen is waiting for it. */
    suspend fun receive(callback: AuthCallback) {
        val current = _state.value
        val waiting = current.step as? ProviderSignInStep.Waiting ?: return
        if (current.busy || nowMs() - waiting.startedAtMs > waitLimitMs) return
        if (callback.error != null) {
            // Closing the provider's page is not an error, as on Android.
            val quiet = callback.error == "cancelled" || callback.error == "access_denied"
            _state.value = ProviderSignInState(error = if (quiet) null else SignInError.Network)
            return
        }
        val code = callback.code ?: return
        _state.value = current.copy(busy = true, error = null)
        _state.value = when (val result = request { auth.redeemOidcSignIn(code) }) {
            is OidcRedeemResult.SignedIn -> adopt(result.tokens)
            is OidcRedeemResult.AccountExists ->
                ProviderSignInState(ProviderSignInStep.ExistingAccount(result.email, result.provider, result.linkToken))
            OidcRedeemResult.Expired -> ProviderSignInState(error = SignInError.CodeExpired)
            null -> ProviderSignInState(error = SignInError.Network)
        }
    }

    /** Finishes the existing-account step with the emailed code (`POST /v1/auth/link/complete`). */
    suspend fun verifyExistingAccount(code: String) {
        val current = _state.value
        val step = current.step as? ProviderSignInStep.ExistingAccount ?: return
        val token = step.linkToken ?: return
        val entered = code.trim()
        if (current.busy || entered.length != LINK_CODE_LENGTH || entered.any { !it.isDigit() }) return
        _state.value = current.copy(busy = true, error = null)
        _state.value = when (val result = request { auth.completeCollisionLink(token, entered) }) {
            is EmailVerifyResult.SignedIn -> adopt(result.tokens, keep = step)
            is EmailVerifyResult.WrongCode -> failed(SignInError.WrongCode(result.attemptsLeft))
            EmailVerifyResult.Expired -> failed(SignInError.CodeExpired)
            EmailVerifyResult.TooManyAttempts -> failed(SignInError.TooManyTries)
            null -> failed(SignInError.Network)
        }
    }

    /** Back to the list of methods; a later callback is ignored. */
    fun cancel() {
        if (_state.value.busy) return
        _state.value = ProviderSignInState()
    }

    private suspend fun adopt(tokens: SessionTokens, keep: ProviderSignInStep = ProviderSignInStep.Idle) = try {
        ProviderSignInState(ProviderSignInStep.SignedIn(session.adopt(tokens)))
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        ProviderSignInState(keep, error = SignInError.Network)
    }

    private fun failed(error: SignInError) = _state.value.copy(busy = false, error = error)

    /** One request under the timeout; null on a network failure, a malformed answer or the timeout. */
    private suspend fun <T> request(call: suspend () -> T): T? = try {
        withTimeout(requestTimeoutMs) { call() }
    } catch (_: TimeoutCancellationException) {
        null
    } catch (cancelled: CancellationException) {
        _state.value = _state.value.copy(busy = false)
        throw cancelled
    } catch (_: Exception) {
        null
    }

    companion object {
        /** The emailed link code is six digits, as on Android `CollisionLinkPanel`. */
        const val LINK_CODE_LENGTH = 6
    }
}
