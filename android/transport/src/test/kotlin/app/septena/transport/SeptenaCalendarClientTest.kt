package app.septena.transport

import app.septena.core.generated.RegistryCalendarEvent
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.net.InetSocketAddress
import java.nio.charset.StandardCharsets

class SeptenaCalendarClientTest {
    private lateinit var server: HttpServer
    private lateinit var baseUrl: String
    private val requests = mutableListOf<RecordedRequest>()
    private var nextResponse: Pair<Int, String> = 200 to "{}"

    private data class RecordedRequest(
        val method: String,
        val path: String,
        val query: String?,
        val auth: String?,
        val body: String,
    )

    private val credentials = object : SyncCredentials {
        override suspend fun accessToken(): String = "test-token"
        override suspend fun refreshAfterUnauthorized(): String? = null
    }

    @Before
    fun startServer() {
        requests.clear()
        server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/") { exchange ->
            val body = exchange.requestBody.readBytes().toString(StandardCharsets.UTF_8)
            requests += RecordedRequest(
                method = exchange.requestMethod,
                path = exchange.requestURI.rawPath,
                query = exchange.requestURI.rawQuery,
                auth = exchange.requestHeaders.getFirst("Authorization"),
                body = body,
            )
            val (status, responseBody) = nextResponse
            val bytes = responseBody.toByteArray(StandardCharsets.UTF_8)
            exchange.responseHeaders.set("Content-Type", "application/json")
            if (status == 204) {
                exchange.sendResponseHeaders(status, -1)
            } else {
                exchange.sendResponseHeaders(status, bytes.size.toLong())
                exchange.responseBody.use { it.write(bytes) }
            }
            exchange.close()
        }
        server.start()
        baseUrl = "http://127.0.0.1:${server.address.port}"
    }

    @After
    fun stopServer() {
        server.stop(0)
    }

    private fun client(): SeptenaCalendarClient =
        SeptenaCalendarClient(SeptenaAccessClient(credentials, "0.9.9", baseUrl = baseUrl))

    @Test
    fun parseEventsResponseHandlesTimedAllDayAndErrors() {
        val json = """
            {
              "events": [
                {
                  "id": "calsrc_1:u1@2026-12-20",
                  "title": "Offsite",
                  "start": "2026-12-20",
                  "end": "2026-12-22",
                  "allDay": true,
                  "calendarTitle": "Work",
                  "color": "#3b82f6"
                },
                {
                  "id": "calsrc_1:u2@2026-12-20T14:00:00Z",
                  "title": "Standup",
                  "start": "2026-12-20T14:00:00Z",
                  "end": "2026-12-20T14:30:00Z",
                  "allDay": false,
                  "calendarTitle": "Work",
                  "color": null
                }
              ],
              "errors": [
                {
                  "sourceId": "calsrc_2",
                  "calendarTitle": "Family",
                  "code": "timeout",
                  "message": "The calendar server took too long to respond."
                }
              ]
            }
        """.trimIndent()

        val result = SeptenaCalendarClient.parseEventsResponse(json)
        assertEquals(2, result.events.size)
        assertEquals(
            RegistryCalendarEvent(
                id = "calsrc_1:u1@2026-12-20",
                title = "Offsite",
                start = "2026-12-20",
                end = "2026-12-22",
                allDay = true,
                calendarTitle = "Work",
                color = "#3b82f6",
            ),
            result.events[0],
        )
        assertEquals("Work", result.events[1].calendarTitle)
        assertNull(result.events[1].color)
        assertEquals(false, result.events[1].allDay)

        assertEquals(1, result.errors.size)
        assertEquals("calsrc_2", result.errors[0].sourceId)
        assertEquals("Family", result.errors[0].calendarTitle)
        assertEquals("timeout", result.errors[0].code)
    }

    @Test
    fun listAddUpdateDeleteSourcesAndFetchEvents() = runBlocking {
        val cal = client()

        nextResponse = 200 to """
            {"sources":[{"id":"calsrc_a","title":"Personal","color":"#10b981","createdAt":"2026-12-20T00:00:00Z","updatedAt":"2026-12-20T00:00:00Z"}]}
        """.trimIndent()
        val listed = cal.listSources()
        assertEquals(1, listed.size)
        assertEquals("calsrc_a", listed[0].id)
        assertEquals("Personal", listed[0].title)
        assertEquals("#10b981", listed[0].color)
        assertEquals("GET", requests.last().method)
        assertEquals("/v1/calendar/sources", requests.last().path)
        assertEquals("Bearer test-token", requests.last().auth)

        nextResponse = 201 to """
            {"id":"calsrc_b","title":"Work","color":null,"createdAt":"2026-12-20T01:00:00Z","updatedAt":"2026-12-20T01:00:00Z"}
        """.trimIndent()
        val added = cal.addSource("webcal://example.com/work.ics", title = "Work")
        assertEquals("calsrc_b", added.id)
        assertEquals("POST", requests.last().method)
        assertTrue(requests.last().body.contains("webcal://example.com/work.ics"))

        nextResponse = 200 to """
            {"id":"calsrc_b","title":"Team","color":"#ff0000","createdAt":"2026-12-20T01:00:00Z","updatedAt":"2026-12-20T02:00:00Z"}
        """.trimIndent()
        val updated = cal.updateSource("calsrc_b", title = "Team", color = "#ff0000")
        assertEquals("Team", updated.title)
        assertEquals("#ff0000", updated.color)
        assertEquals("PATCH", requests.last().method)
        assertEquals("/v1/calendar/sources/calsrc_b", requests.last().path)

        nextResponse = 204 to ""
        cal.deleteSource("calsrc_b")
        assertEquals("DELETE", requests.last().method)
        assertEquals("/v1/calendar/sources/calsrc_b", requests.last().path)

        nextResponse = 200 to """
            {"events":[{"id":"calsrc_a:e1@2026-12-20T09:00:00Z","title":"Sync","start":"2026-12-20T09:00:00Z","end":"2026-12-20T09:30:00Z","allDay":false,"calendarTitle":"Personal","color":"#10b981"}],"errors":[]}
        """.trimIndent()
        val fetched = cal.events("2026-12-20", "2027-01-19")
        assertEquals(1, fetched.events.size)
        assertEquals("Sync", fetched.events[0].title)
        assertEquals("GET", requests.last().method)
        assertEquals("/v1/calendar/events", requests.last().path)
        assertEquals("from=2026-12-20&to=2027-01-19", requests.last().query)
    }

    @Test
    fun addSourceErrorSurfacesStatusAndErrorCode() = runBlocking {
        nextResponse = 409 to """{"error":"duplicate_calendar_source"}"""
        try {
            client().addSource("https://example.com/cal.ics")
            fail("Expected AccessHttpException")
        } catch (err: AccessHttpException) {
            assertEquals(409, err.statusCode)
            assertEquals("duplicate_calendar_source", err.errorCode)
        }
    }
}
