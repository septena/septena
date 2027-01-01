package app.septena.transport

import app.septena.core.JsonValue
import app.septena.core.StatRow
import app.septena.core.SyncOperation
import app.septena.core.SyncHttpFailure
import app.septena.core.SyncPullPage
import app.septena.core.SyncPushResponse
import app.septena.core.SyncTransport
import app.septena.core.SyncWireCodec
import app.septena.core.UserStats
import app.septena.core.booleanValue
import java.io.IOException
import java.net.HttpURLConnection
import java.util.concurrent.ExecutorService

/** Credentials are supplied by the app layer, where refresh tokens live in the Android Keystore. */
interface SyncCredentials {
    suspend fun accessToken(): String?

    /** Must serialize single-use refreshes and return the replacement access token. */
    suspend fun refreshAfterUnauthorized(): String?
}

class SyncHttpException(statusCode: Int, responseBody: String) : SyncHttpFailure(statusCode, responseBody)

class SyncAuthenticationException : IOException("Sign in to sync this device")

/**
 * HTTP 402 from the sync routes: the server does not sync this device under the account's plan
 * (`device_not_syncing`). No plan caps devices since ADR 0091, so a current server never sends it;
 * the app shows its sync status line, never this message.
 */
class SyncSubscriptionRequiredException : IOException("This device is not syncing")

/** HTTP adapter shared by Android and future JVM clients; endpoint payloads stay in `SyncWireCodec`. */
class UrlConnectionSyncTransport(
    private val credentials: SyncCredentials,
    private val clientVersion: String,
    private val baseUrl: String = DEFAULT_BASE_URL,
    private val executor: ExecutorService = JsonHttp.executor,
    /** `X-Septena-Client`: the desktop hosts pass their own (#802); Android keeps the default. */
    private val identity: ClientIdentity = ClientIdentity.ANDROID,
) : SyncTransport {
    override suspend fun push(operations: List<SyncOperation>): SyncPushResponse {
        val body = SyncWireCodec.encodePushBody(operations)
        return SyncWireCodec.decodePushResponse(request("/v1/sync/push", "POST", body))
    }

    override suspend fun pull(
        since: Long,
        limit: Int,
        includeSettings: Boolean,
        includeChecklists: Boolean,
        includeTags: Boolean,
        includeRefs: Boolean,
        includeDoSessions: Boolean,
    ): SyncPullPage {
        require(since >= 0) { "Sync cursor cannot be negative" }
        require(limit > 0) { "Sync page limit must be positive" }
        val path = "/v1/sync/pull?" + listOf(
            "since=$since",
            "limit=$limit",
            "settings=${includeSettings.flag()}",
            "checklists=${includeChecklists.flag()}",
            "tags=${includeTags.flag()}",
            "refs=${includeRefs.flag()}",
            "doSessions=${includeDoSessions.flag()}",
            "repeatWindows=1",
            // The account's user stats, read-only (docs/USER_STATS_SPEC.md §5.1).
            "statDays=1",
            // Offers to move an agent one level (ADR 0098).
            "levelOffers=1",
            // Newest 20 agent runs per task (#1914).
            "agentRuns=1",
        ).joinToString("&")
        return SyncWireCodec.decodePullPage(request(path, "GET", body = null))
    }

    /**
     * `POST /v1/stats/seed`: this device's own counts from before it had an account (§5.1). The
     * server takes it once, and only while the account has no stats of its own; `false` is an
     * ignored seed, not a failure.
     */
    suspend fun seedStatDays(rows: List<StatRow>): Boolean {
        val body = JsonValue.ObjectValue(
            mapOf("rows" to JsonValue.ArrayValue(rows.map(UserStats::rowJson))),
        ).canonicalJson()
        val response = JsonValue.parse(request("/v1/stats/seed", "POST", body)) as? JsonValue.ObjectValue
        return response?.fields?.get("seeded").booleanValue() == true
    }

    private suspend fun request(path: String, method: String, body: String?): String {
        val firstToken = credentials.accessToken() ?: throw SyncAuthenticationException()
        val first = perform(path, method, body, firstToken)
        val final = if (first.statusCode == HttpURLConnection.HTTP_UNAUTHORIZED) {
            val renewed = credentials.refreshAfterUnauthorized() ?: throw SyncAuthenticationException()
            perform(path, method, body, renewed)
        } else {
            first
        }
        if (final.statusCode == HTTP_PAYMENT_REQUIRED) throw SyncSubscriptionRequiredException()
        if (final.statusCode !in 200..299) throw SyncHttpException(final.statusCode, final.body)
        return final.body
    }

    private suspend fun perform(path: String, method: String, body: String?, token: String): HttpResponse =
        JsonHttp.send(baseUrl, path, method, body, clientVersion, bearer = token, pool = executor, identity = identity)

    private fun Boolean.flag(): Int = if (this) 1 else 0

    companion object {
        const val DEFAULT_BASE_URL = JsonHttp.DEFAULT_BASE_URL
        private const val HTTP_PAYMENT_REQUIRED = 402
    }
}
