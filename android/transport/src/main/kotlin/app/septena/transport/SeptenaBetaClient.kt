package app.septena.transport

import app.septena.core.JsonValue
import app.septena.core.booleanValue
import app.septena.core.longValue
import app.septena.core.stringValue

/** One checklist item's state on the server: when the account first used that part, and the hand tick. */
data class BetaItemState(
    val id: String,
    val didAtMs: Long?,
    val ticked: Boolean,
) {
    /** Done when the tester ticked it or the server measured that they used that part of the app. */
    val done: Boolean get() = ticked || didAtMs != null
}

/**
 * A tester's beta state (`GET /v1/beta?checklist=page`, ADR 0079). The checklist sits inside the Today
 * card, never in the tester's list: [items] holds each item's state, in registry order. [projectId] names
 * a "Septena beta" project the server seeded before ADR 0079; the app leaves it alone. Every word on the
 * Today card is in [copy] (`cardTitle`, `cardBody`, `cardOpen`, `cardDismiss`).
 */
data class BetaStatus(
    val projectId: String?,
    val cardDismissedAtMs: Long?,
    val copy: Map<String, String>,
    val items: List<BetaItemState> = emptyList(),
) {
    fun text(id: String): String = copy[id].orEmpty()
}

/**
 * The beta endpoints (`GET /v1/beta`, `POST /v1/beta/progress`). Same bearer and
 * refresh-on-401 rule as [SeptenaAccessClient]. Throws [AccessHttpException].
 */
class SeptenaBetaClient(private val access: SeptenaAccessClient) {
    /**
     * The tester's beta state, or null when the account is not a tester's (`{ member: false }`).
     * `checklist=page`: this app shows the checklist on Today, so the server seeds no project.
     */
    suspend fun status(platform: String = PLATFORM): BetaStatus? =
        parse(access.request("/v1/beta?platform=$platform&checklist=page", "GET", body = null))

    /** Closes the Today card (`{ dismissCard: true }`). Settings ▸ Beta brings it back. */
    suspend fun dismissCard() = progress(mapOf("dismissCard" to JsonValue.BooleanValue(true)))

    /** Brings a closed Today card back (`{ dismissCard: false }`). */
    suspend fun restoreCard() = progress(mapOf("dismissCard" to JsonValue.BooleanValue(false)))

    /** Ticks or unticks one checklist item by hand (`{ item, ticked }`). */
    suspend fun setTick(item: String, ticked: Boolean) =
        progress(mapOf("item" to JsonValue.StringValue(item), "ticked" to JsonValue.BooleanValue(ticked)))

    private suspend fun progress(fields: Map<String, JsonValue>) {
        access.request("/v1/beta/progress", "POST", JsonValue.ObjectValue(fields).canonicalJson())
    }

    companion object {
        const val PLATFORM = "android"

        /** Reads the response; unknown keys are ignored. */
        fun parse(body: String): BetaStatus? {
            val json = JsonValue.parse(body) as? JsonValue.ObjectValue ?: return null
            if (json.fields["member"].booleanValue() != true) return null
            val copy = (json.fields["copy"] as? JsonValue.ObjectValue)?.fields.orEmpty()
                .mapNotNull { (key, value) -> value.stringValue()?.let { key to it } }
                .toMap()
            val items = (json.fields["items"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { raw ->
                val fields = (raw as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
                val id = fields["id"].stringValue()?.takeIf(String::isNotBlank) ?: return@mapNotNull null
                BetaItemState(id, fields["did"].longValue(), fields["ticked"].booleanValue() == true)
            }
            return BetaStatus(
                projectId = json.fields["projectId"].stringValue()?.takeIf(String::isNotBlank),
                cardDismissedAtMs = json.fields["cardDismissedAt"].longValue(),
                copy = copy,
                items = items,
            )
        }
    }
}
