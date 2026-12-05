package app.septena.desktop.workspace

import app.septena.core.SyncTransport
import app.septena.transport.ClientIdentity
import app.septena.transport.LiveSocketOutcome
import app.septena.transport.SeptenaAccessClient
import app.septena.transport.SyncCredentials
import app.septena.transport.SyncLiveSocket
import app.septena.transport.UrlConnectionSyncTransport

/** Opens `/v1/sync/ws` and listens until it closes: [SyncLiveSocket.connectAndListen], or a test fake. */
typealias LiveSocketConnector = suspend (onConnected: () -> Unit, onRevNudge: (Long) -> Unit) -> LiveSocketOutcome

/**
 * The backend side of one account's workspace: the push/pull transport and, when the account has live
 * sync, the socket. [LiveSyncLink] builds the real one; tests and the fixture shell pass their own.
 */
class SyncLink(
    val transport: SyncTransport,
    val connectSocket: LiveSocketConnector? = null,
    /** Moves the free account's sync slot to this device (`POST /v1/entitlement/device`), or null with no backend. */
    val claimSyncDevice: (suspend () -> Unit)? = null,
)

/** The live backend through `android/transport`, with the host's client identity (#802). */
object LiveSyncLink {
    fun create(
        credentials: SyncCredentials,
        identity: ClientIdentity,
        clientVersion: String,
        baseUrl: String = UrlConnectionSyncTransport.DEFAULT_BASE_URL,
    ): SyncLink {
        val socket = SyncLiveSocket(credentials, clientVersion, identity = identity, baseUrl = baseUrl)
        val access = SeptenaAccessClient(credentials, clientVersion, baseUrl, identity)
        return SyncLink(
            transport = UrlConnectionSyncTransport(credentials, clientVersion, baseUrl = baseUrl, identity = identity),
            connectSocket = socket::connectAndListen,
            claimSyncDevice = access::claimSyncDevice,
        )
    }
}

/**
 * Gives tokens only while [accountId] is the signed-in account. The account layer hands out the token of
 * whoever is signed in now, so without this check a sync that was still running for the previous account
 * could push that account's outbox into the new one. A token that arrives after the account changed is
 * dropped: the request then fails as signed out, and the work stays in this account's outbox.
 */
internal class AccountScopedCredentials(
    private val accountId: String,
    private val credentials: SyncCredentials,
    private val activeAccount: () -> String?,
) : SyncCredentials {
    override suspend fun accessToken(): String? = scoped { credentials.accessToken() }

    override suspend fun refreshAfterUnauthorized(): String? = scoped { credentials.refreshAfterUnauthorized() }

    private inline fun scoped(read: () -> String?): String? {
        if (activeAccount() != accountId) return null
        val token = read()
        return token.takeIf { activeAccount() == accountId }
    }
}
