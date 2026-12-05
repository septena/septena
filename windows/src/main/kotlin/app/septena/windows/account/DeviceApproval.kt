package app.septena.windows.account

import app.septena.transport.DeviceCode
import app.septena.transport.DevicePollResult
import app.septena.transport.SeptenaAuthClient
import app.septena.transport.SessionTokens
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * What the device-approval screen shows (ADR 0016). Copy comes from surfaces.json `deviceSignIn`;
 * this type only says which step the flow is on.
 */
internal sealed interface DeviceApprovalState {
    data object Idle : DeviceApprovalState

    /** The code and QR to approve on a signed-in device, until [expiresAtMs]. */
    data class Code(val device: DeviceCode, val expiresAtMs: Long) : DeviceApprovalState

    data class Approved(val tokens: SessionTokens) : DeviceApprovalState

    /** The code ran out, or the server no longer knows it. */
    data object Expired : DeviceApprovalState

    /** The other device turned this sign-in down. */
    data object Declined : DeviceApprovalState

    /** Septena could not be reached. */
    data object Unreachable : DeviceApprovalState
}

/**
 * Device approval (ADR 0016): this device asks for a code, a signed-in device approves it, and the
 * poll returns the session. It never creates an account.
 *
 * [request] suspends until the flow ends. Cancelling its coroutine cancels the wait and leaves the
 * state [DeviceApprovalState.Idle]; asking again gets a fresh code.
 */
internal class DeviceApproval(
    private val auth: SeptenaAuthClient,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val sleep: suspend (Long) -> Unit = { delay(it) },
) {
    private val _state = MutableStateFlow<DeviceApprovalState>(DeviceApprovalState.Idle)
    val state: StateFlow<DeviceApprovalState> = _state.asStateFlow()

    /** True while a code is on screen and waiting for the other device. */
    val isWaiting: Boolean get() = _state.value is DeviceApprovalState.Code

    suspend fun request(clientName: String): DeviceApprovalState {
        val device = try {
            auth.startDevice(clientName)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            return end(DeviceApprovalState.Unreachable)
        }
        val expiresAtMs = nowMs() + device.expiresInSeconds * 1000L
        _state.value = DeviceApprovalState.Code(device, expiresAtMs)
        return try {
            var outcome: DeviceApprovalState = DeviceApprovalState.Expired
            while (nowMs() < expiresAtMs) {
                sleep(device.intervalSeconds.coerceAtLeast(MIN_INTERVAL_SECONDS) * 1000L)
                when (val poll = auth.pollDevice(device)) {
                    DevicePollResult.Pending -> Unit
                    DevicePollResult.Expired -> {
                        outcome = DeviceApprovalState.Expired
                        break
                    }
                    DevicePollResult.Denied -> {
                        outcome = DeviceApprovalState.Declined
                        break
                    }
                    is DevicePollResult.Approved -> {
                        outcome = DeviceApprovalState.Approved(poll.tokens)
                        break
                    }
                }
            }
            outcome
        } catch (cancelled: CancellationException) {
            _state.value = DeviceApprovalState.Idle
            throw cancelled
        } catch (_: Exception) {
            DeviceApprovalState.Unreachable
        }.let(::end)
    }

    /** Back to the first step, so the screen can ask for a new code. */
    fun reset() {
        _state.value = DeviceApprovalState.Idle
    }

    private fun end(state: DeviceApprovalState): DeviceApprovalState {
        _state.value = state
        return state
    }

    private companion object {
        const val MIN_INTERVAL_SECONDS = 2L
    }
}
