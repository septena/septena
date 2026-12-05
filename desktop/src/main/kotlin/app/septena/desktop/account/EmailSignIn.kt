package app.septena.desktop.account

import app.septena.transport.EmailStartResult
import app.septena.transport.EmailVerifyResult
import app.septena.transport.SeptenaAuthClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withTimeout

/** A sign-in error. Each one has its line in sign-in.json `errors` ([signInErrorText]). */
sealed interface SignInError {
    data object InvalidEmail : SignInError
    data class WrongCode(val attemptsLeft: Int) : SignInError
    data object TooManyTries : SignInError
    data object CodeExpired : SignInError
    data object RateLimited : SignInError
    data object Network : SignInError
}

sealed interface EmailSignInStep {
    data object EnterEmail : EmailSignInStep
    data class EnterCode(val email: String, val codeLength: Int, val expiresAtMs: Long) : EmailSignInStep
    data class SignedIn(val account: AdoptedAccount) : EmailSignInStep
}

data class EmailSignInState(
    val step: EmailSignInStep = EmailSignInStep.EnterEmail,
    val busy: Boolean = false,
    val error: SignInError? = null,
)

/**
 * Sign-in by a code sent by email (#169), the same flow and errors as Android `EmailSignInPanel`: address,
 * Send code, the code, Sign in. A new address creates an account. Every request ends on success, failure or
 * [requestTimeoutMs]. Show it only when [desktopSignInMethods] lists `email`.
 */
class EmailSignIn(
    private val auth: SeptenaAuthClient,
    private val session: AccountSession,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val requestTimeoutMs: Long = 30_000L,
) {
    private val _state = MutableStateFlow(EmailSignInState())
    val state: StateFlow<EmailSignInState> = _state.asStateFlow()

    suspend fun sendCode(address: String) {
        if (_state.value.busy) return
        val email = address.trim()
        if (!looksLikeEmail(email)) {
            _state.value = _state.value.copy(error = SignInError.InvalidEmail)
            return
        }
        _state.value = _state.value.copy(busy = true, error = null)
        _state.value = when (val result = request { auth.startEmail(email) }) {
            is EmailStartResult.Sent -> if (result.codeLength in 4..12 && result.expiresInSeconds > 0) {
                EmailSignInState(EmailSignInStep.EnterCode(email, result.codeLength, nowMs() + result.expiresInSeconds * 1000L))
            } else {
                failed(SignInError.Network)
            }
            EmailStartResult.InvalidEmail -> failed(SignInError.InvalidEmail)
            is EmailStartResult.RateLimited -> failed(SignInError.RateLimited)
            // 503 (email off, or the email did not go out) reads as "can't reach Septena", as on Android.
            is EmailStartResult.Unavailable, null -> failed(SignInError.Network)
        }
    }

    /** Asks for a new code for the address already entered. */
    suspend fun resend() {
        val step = _state.value.step as? EmailSignInStep.EnterCode ?: return
        sendCode(step.email)
    }

    suspend fun verify(code: String) {
        val current = _state.value
        val step = current.step as? EmailSignInStep.EnterCode ?: return
        val entered = code.trim()
        if (current.busy || entered.length != step.codeLength || entered.any { !it.isDigit() }) return
        if (nowMs() > step.expiresAtMs) {
            _state.value = current.copy(error = SignInError.CodeExpired)
            return
        }
        _state.value = current.copy(busy = true, error = null)
        _state.value = when (val result = request { auth.verifyEmail(step.email, entered) }) {
            is EmailVerifyResult.SignedIn -> try {
                EmailSignInState(EmailSignInStep.SignedIn(session.adopt(result.tokens)))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failed(SignInError.Network)
            }
            is EmailVerifyResult.WrongCode -> failed(SignInError.WrongCode(result.attemptsLeft))
            EmailVerifyResult.Expired -> failed(SignInError.CodeExpired)
            EmailVerifyResult.TooManyAttempts -> failed(SignInError.TooManyTries)
            null -> failed(SignInError.Network)
        }
    }

    /** Use a different email: back to the address field. */
    fun differentEmail() {
        if (_state.value.busy) return
        _state.value = EmailSignInState()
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
        /** A loose shape check before the server's own, the same as Android `looksLikeEmail`. */
        fun looksLikeEmail(text: String): Boolean {
            val at = text.indexOf('@')
            return at > 0 && at == text.lastIndexOf('@') && text.none(Char::isWhitespace) &&
                text.indexOf('.', at + 2) in (at + 2) until text.length - 1
        }
    }
}
