package app.septena.windows.account

import app.septena.transport.DevicePollResult
import app.septena.transport.SeptenaAuthClient
import app.septena.transport.SignInQr
import app.septena.transport.ClientIdentity
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

sealed interface DeviceApprovalState {
    data object Idle : DeviceApprovalState
    data object Requesting : DeviceApprovalState

    /** The code to show: [displayCode] to type (`ABCD-EFGH`) and [qr] to scan; null from an older server. */
    data class ShowingCode(val displayCode: String, val qr: SignInQr?, val expiresAtMs: Long) : DeviceApprovalState

    data class SignedIn(val account: AdoptedAccount) : DeviceApprovalState
    data object Expired : DeviceApprovalState
    data object Declined : DeviceApprovalState

    /** The server could not be reached, or it sent an answer this client does not accept. */
    data object Unreachable : DeviceApprovalState
    data object Cancelled : DeviceApprovalState
}

/**
 * Sign-in by device approval (ADR 0016), the same flow as Android `DeviceSignInPanel`: get a code, show the
 * QR and the code, poll until a signed-in device approves, declines, or the code expires. Each [run] is one
 * attempt with a fresh code, so Get a new code is another [run]. Cancelling the coroutine stops the polling
 * and stores nothing.
 */
class DeviceApproval(
    private val auth: SeptenaAuthClient,
    private val session: AccountSession,
    private val clientName: String,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val sleep: suspend (Long) -> Unit = { delay(it) },
) {
    private val _state = MutableStateFlow<DeviceApprovalState>(DeviceApprovalState.Idle)
    val state: StateFlow<DeviceApprovalState> = _state.asStateFlow()

    suspend fun run(): DeviceApprovalState {
        try {
            _state.value = DeviceApprovalState.Requesting
            val started = try {
                AccountValidation.deviceCode(auth.startDevice(clientName))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
            val device = started ?: return finish(DeviceApprovalState.Unreachable)

            val deadline = nowMs() + device.expiresInSeconds * 1000L
            _state.value = DeviceApprovalState.ShowingCode(device.displayCode, device.qr, deadline)
            val interval = device.intervalSeconds.coerceAtLeast(MIN_POLL_SECONDS) * 1000L
            while (nowMs() < deadline) {
                sleep(interval)
                if (nowMs() >= deadline) break
                val result = try {
                    auth.pollDevice(device)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // A dropped poll (network, rate limit) is retried at the next interval, as on Android.
                    continue
                }
                when (result) {
                    DevicePollResult.Pending -> Unit
                    DevicePollResult.Expired -> break
                    DevicePollResult.Denied -> return finish(DeviceApprovalState.Declined)
                    is DevicePollResult.Approved -> {
                        val adopted = try {
                            session.adopt(result.tokens)
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (_: Exception) {
                            return finish(DeviceApprovalState.Unreachable)
                        }
                        return finish(DeviceApprovalState.SignedIn(adopted))
                    }
                }
            }
            return finish(DeviceApprovalState.Expired)
        } catch (cancelled: CancellationException) {
            _state.value = DeviceApprovalState.Cancelled
            throw cancelled
        }
    }

    private fun finish(state: DeviceApprovalState): DeviceApprovalState {
        _state.value = state
        return state
    }

    companion object {
        private const val MIN_POLL_SECONDS = 2L
        private val NAME_DISALLOWED = Regex("[^\\w .()-]")

        /**
         * The name the approving device shows: the host's device label and, when it fits, the computer name.
         * Must match the backend's client-name pattern `[\w .()-]{1,40}`. A wire value, not UI copy.
         */
        fun clientName(identity: ClientIdentity, computerName: String?): String {
            fun clean(text: String) = text.replace(NAME_DISALLOWED, " ").replace(Regex("\\s+"), " ").trim()
            val base = clean(identity.defaultDeviceName).take(MAX_NAME).ifBlank { "Septena" } // septena-lint:allow registry-owned-literal
            val host = computerName?.let(::clean).orEmpty()
            val full = "$base ($host)"
            return if (host.isNotEmpty() && full.length <= MAX_NAME) full else base
        }

        private const val MAX_NAME = 40
    }
}
