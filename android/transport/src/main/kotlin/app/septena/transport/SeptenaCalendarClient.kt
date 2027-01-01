package app.septena.transport

import app.septena.core.JsonValue
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryCalendarEvent
import app.septena.core.generated.RegistryCalendarEventFields
import app.septena.core.stringValue
import java.net.URLEncoder

/** One subscribed read-only calendar source (`GET /v1/calendar/sources`, docs/TASK_TIMES_AND_ICAL_SPEC.md §5.2). */
data class CalendarSource(
    val id: String,
    val title: String,
    val color: String?,
    val createdAt: String,
    val updatedAt: String,
)

/** Per-source failure returned alongside events by `GET /v1/calendar/events`. */
data class CalendarSourceError(
    val sourceId: String,
    val calendarTitle: String,
    val code: String,
    val message: String,
)

/** Result of `GET /v1/calendar/events?from=&to=`: events in the registry wire shape plus any per-source errors. */
data class CalendarEventsResult(
    val events: List<RegistryCalendarEvent>,
    val errors: List<CalendarSourceError>,
)

/**
 * Subscribed calendar sources and read-only events (`/v1/calendar/sources`, `/v1/calendar/events`,
 * docs/TASK_TIMES_AND_ICAL_SPEC.md §5.2, #253). Shared by desktop and Android.
 * Throws [AccessHttpException] on non-2xx responses and [SyncAuthenticationException] when unauthenticated.
 */
class SeptenaCalendarClient(private val access: SeptenaAccessClient) {
    /** Lists the account's subscribed calendar sources (addresses stay encrypted on the server). */
    suspend fun listSources(): List<CalendarSource> =
        parseSourcesResponse(access.request("/v1/calendar/sources", "GET", body = null))

    /** Subscribes a read-only calendar from an `https://` or `webcal://` address. */
    suspend fun addSource(url: String, title: String? = null, color: String? = null): CalendarSource {
        val fields = buildMap<String, JsonValue> {
            put("url", JsonValue.StringValue(url.trim()))
            title?.trim()?.takeIf(String::isNotEmpty)?.let { put("title", JsonValue.StringValue(it)) }
            color?.trim()?.takeIf(String::isNotEmpty)?.let { put("color", JsonValue.StringValue(it)) }
        }
        return parseSource(
            access.request("/v1/calendar/sources", "POST", JsonValue.ObjectValue(fields).canonicalJson()),
        )
    }

    /** Renames a calendar source or updates/clears its `#RRGGBB` color. */
    suspend fun updateSource(
        id: String,
        title: String? = null,
        color: String? = null,
        clearColor: Boolean = false,
    ): CalendarSource {
        val fields = buildMap<String, JsonValue> {
            title?.trim()?.takeIf(String::isNotEmpty)?.let { put("title", JsonValue.StringValue(it)) }
            if (clearColor) {
                put("color", JsonValue.Null)
            } else {
                color?.trim()?.takeIf(String::isNotEmpty)?.let { put("color", JsonValue.StringValue(it)) }
            }
        }
        require(fields.isNotEmpty()) { "At least one of title or color is required" }
        return parseSource(
            access.request(
                "/v1/calendar/sources/${encodePathSegment(id)}",
                "PATCH",
                JsonValue.ObjectValue(fields).canonicalJson(),
            ),
        )
    }

    /** Removes a subscribed calendar source and evicts its server cache entry. */
    suspend fun deleteSource(id: String) {
        access.request("/v1/calendar/sources/${encodePathSegment(id)}", "DELETE", body = null)
    }

    /**
     * Fetches expanded events from the account's visible calendar sources for `[from, to]`
     * (`YYYY-MM-DD` or ISO-8601 timestamps with zone, max 45 days).
     */
    suspend fun events(from: String, to: String): CalendarEventsResult {
        val query = "from=${encodeQueryValue(from)}&to=${encodeQueryValue(to)}"
        return parseEventsResponse(access.request("/v1/calendar/events?$query", "GET", body = null))
    }

    companion object {
        fun parseSourcesResponse(body: String): List<CalendarSource> {
            val json = JsonValue.parse(body) as? JsonValue.ObjectValue ?: error("Expected a JSON object")
            val array = (json.fields["sources"] as? JsonValue.ArrayValue)?.values.orEmpty()
            return array.mapNotNull { (it as? JsonValue.ObjectValue)?.let(::parseSourceObject) }
        }

        fun parseSource(body: String): CalendarSource {
            val json = JsonValue.parse(body) as? JsonValue.ObjectValue ?: error("Expected a JSON object")
            return parseSourceObject(json) ?: error("Calendar source response is missing required fields")
        }

        fun parseEventsResponse(body: String): CalendarEventsResult {
            val json = JsonValue.parse(body) as? JsonValue.ObjectValue ?: error("Expected a JSON object")
            val events = (json.fields["events"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { raw ->
                val fields = (raw as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
                val id = fields[RegistryCalendarEventFields.ID].stringValue()?.takeIf(String::isNotBlank)
                    ?: return@mapNotNull null
                val title = fields[RegistryCalendarEventFields.TITLE].stringValue().orEmpty()
                val start = fields[RegistryCalendarEventFields.START].stringValue()?.takeIf(String::isNotBlank)
                    ?: return@mapNotNull null
                val end = fields[RegistryCalendarEventFields.END].stringValue()?.takeIf(String::isNotBlank)
                    ?: return@mapNotNull null
                val allDay = fields[RegistryCalendarEventFields.ALL_DAY].booleanValue() ?: false
                val calendarTitle = fields[RegistryCalendarEventFields.CALENDAR_TITLE].stringValue().orEmpty()
                val color = fields[RegistryCalendarEventFields.COLOR].stringValue()?.takeIf(String::isNotBlank)
                RegistryCalendarEvent(
                    id = id,
                    title = title,
                    start = start,
                    end = end,
                    allDay = allDay,
                    calendarTitle = calendarTitle,
                    color = color,
                )
            }
            val errors = (json.fields["errors"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { raw ->
                val fields = (raw as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
                val sourceId = fields["sourceId"].stringValue()?.takeIf(String::isNotBlank) ?: return@mapNotNull null
                CalendarSourceError(
                    sourceId = sourceId,
                    calendarTitle = fields["calendarTitle"].stringValue().orEmpty(),
                    code = fields["code"].stringValue().orEmpty(),
                    message = fields["message"].stringValue().orEmpty(),
                )
            }
            return CalendarEventsResult(events = events, errors = errors)
        }

        private fun parseSourceObject(obj: JsonValue.ObjectValue): CalendarSource? {
            val id = obj.fields["id"].stringValue()?.takeIf(String::isNotBlank) ?: return null
            val title = obj.fields["title"].stringValue()?.takeIf(String::isNotBlank) ?: return null
            return CalendarSource(
                id = id,
                title = title,
                color = obj.fields["color"].stringValue()?.takeIf(String::isNotBlank),
                createdAt = obj.fields["createdAt"].stringValue().orEmpty(),
                updatedAt = obj.fields["updatedAt"].stringValue().orEmpty(),
            )
        }

        private fun encodePathSegment(value: String): String =
            URLEncoder.encode(value, Charsets.UTF_8.name()).replace("+", "%20")

        private fun encodeQueryValue(value: String): String =
            URLEncoder.encode(value, Charsets.UTF_8.name())
    }
}
