package app.septena.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * An offer to move one agent a level up or down (ADR 0098, docs/REVIEW_SPEC.md §2.3). The server
 * decides it and sends the open ones with every pull; the person answers in Review. The level
 * changes only on that answer.
 */
data class LevelOffer(
    val id: String,
    /** The connection the offer is about. */
    val connection: String,
    val agent: String,
    /** `up` or `down`. */
    val direction: String,
    val from: String,
    val to: String,
    val count: Long,
    val days: Long,
) {
    companion object {
        /** The offers in a pull page. One this build cannot read is left out, never an error. */
        fun list(value: JsonValue): List<LevelOffer> = (value as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { raw ->
            val row = (raw as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
            LevelOffer(
                id = row["id"].stringValue() ?: return@mapNotNull null,
                connection = row["connection"].stringValue() ?: return@mapNotNull null,
                agent = row["agent"].stringValue() ?: return@mapNotNull null,
                direction = row["direction"].stringValue() ?: return@mapNotNull null,
                from = row["from"].stringValue() ?: return@mapNotNull null,
                to = row["to"].stringValue() ?: return@mapNotNull null,
                count = row["count"].longValue() ?: return@mapNotNull null,
                days = row["days"].longValue() ?: return@mapNotNull null,
            )
        }
    }
}

/** The lines of one offer's Review row, localized. */
data class LevelOfferLines(val record: String, val next: String, val now: String)

/**
 * The open offers of the signed-in account, as the last pull sent them. In memory only: an answer
 * needs the server, and the next pull brings them back.
 */
class LevelOfferBoard {
    private val shown = MutableStateFlow<List<LevelOffer>>(emptyList())
    private val answered = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    val offers: StateFlow<List<LevelOffer>> = shown.asStateFlow()

    /** A pull that started before an answer can still carry the answered offer. */
    fun replace(offers: List<LevelOffer>) {
        shown.value = offers.filterNot { it.id in answered }
    }

    fun answered(id: String) {
        answered += id
        shown.update { offers -> offers.filterNot { it.id == id } }
    }

    fun clear() {
        shown.value = emptyList()
        answered.clear()
    }
}
