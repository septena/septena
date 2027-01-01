package app.septena.desktop

import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.TaskTimeSlot
import app.septena.core.generated.RegistryCalendarEvent
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.transport.CalendarEventsResult
import app.septena.ui.AgendaDropRow
import app.septena.ui.AgendaOrder
import app.septena.ui.CalendarAgendaMapper
import app.septena.ui.CalendarAgendaRow
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

class DesktopCalendarTest {
    private val tempDir = Files.createTempDirectory("septena-desktop-calendar-test-")

    private class FixedClock(private val instant: Instant) : DayClock {
        override fun today(): LocalDate = instant.atZone(ZoneOffset.UTC).toLocalDate()
        override fun now(): Instant = instant
        override fun today(at: Instant): LocalDate = at.atZone(ZoneOffset.UTC).toLocalDate()
    }

    @After
    fun cleanUp() {
        tempDir.toFile().deleteRecursively()
    }

    private fun agendaDropFixture(): File {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            val file = File(dir, "registry/shell-conformance/agenda-drop.json")
            if (file.isFile) return file
            dir = dir.parentFile
        }
        error("Could not locate registry/shell-conformance/agenda-drop.json")
    }

    @Test
    fun mapperExpandsMultiDayAllDayFiltersHiddenAndGroupsByDay() {
        val events = listOf(
            RegistryCalendarEvent(
                id = "s1:offsite@2026-12-20",
                title = "Offsite",
                start = "2026-12-20",
                end = "2026-12-23",
                allDay = true,
                calendarTitle = "Work",
                color = "#3b82f6",
            ),
            RegistryCalendarEvent(
                id = "s1:standup@2026-12-20T09:00:00Z",
                title = "Standup",
                start = "2026-12-20T09:00:00Z",
                end = "2026-12-20T09:30:00Z",
                allDay = false,
                calendarTitle = "Work",
                color = null,
            ),
            RegistryCalendarEvent(
                id = "s2:secret@2026-12-20T11:00:00Z",
                title = "Hidden Event",
                start = "2026-12-20T11:00:00Z",
                end = "2026-12-20T12:00:00Z",
                allDay = false,
                calendarTitle = "Birthdays",
                color = null,
            ),
            RegistryCalendarEvent(
                id = "s1:nextday@2026-12-21T14:00:00Z",
                title = "Design Review",
                start = "2026-12-21T14:00:00Z",
                end = "2026-12-21T15:00:00Z",
                allDay = false,
                calendarTitle = "Work",
                color = null,
            ),
        )

        val today = LocalDate.of(2026, 12, 20)
        val todayRows = CalendarAgendaMapper.toAgendaRows(
            events = events,
            startDay = today,
            dayCount = 1,
            hiddenTitles = setOf("birthdays"),
            includeDayLabel = false,
            languageTag = "en-US",
            zoneId = ZoneOffset.UTC,
        )
        assertEquals(listOf("Offsite", "Standup"), todayRows.map(CalendarAgendaRow::title))
        assertTrue(todayRows[0].isAllDay)
        assertNull(todayRows[0].timeLabel)
        assertFalse(todayRows[1].isAllDay)
        assertEquals("2026-12-20", todayRows[1].dayIso)
        // Ended-event detection strikes through once nowMillis passes endMillis.
        assertFalse(todayRows[1].hasEnded(Instant.parse("2026-12-20T09:15:00Z").toEpochMilli()))
        assertTrue(todayRows[1].hasEnded(Instant.parse("2026-12-20T09:30:00Z").toEpochMilli()))
        assertFalse(todayRows[0].hasEnded(Instant.parse("2026-12-20T23:59:00Z").toEpochMilli()))

        val upcomingRows = CalendarAgendaMapper.toAgendaRows(
            events = events,
            startDay = today.plusDays(1),
            dayCount = 30,
            hiddenTitles = setOf("Birthdays"),
            includeDayLabel = true,
            languageTag = "en-US",
            zoneId = ZoneOffset.UTC,
        )
        // Offsite spans Dec 21 and Dec 22 (end 2026-12-23 is exclusive), plus Design Review on Dec 21.
        assertEquals(
            listOf(
                "2026-12-21" to "Offsite",
                "2026-12-21" to "Design Review",
                "2026-12-22" to "Offsite",
            ),
            upcomingRows.map { it.dayIso to it.title },
        )
    }

    @Test
    fun calendarModelRefreshesOnDayChangeAndAtMostEveryFiveMinutes() = runBlocking {
        var calls = 0
        var lastWindow: Pair<String, String>? = null
        val model = DesktopCalendarModel { from, to ->
            calls += 1
            lastWindow = from to to
            CalendarEventsResult(
                events = listOf(
                    RegistryCalendarEvent(
                        id = "e:$calls",
                        title = "Call $calls",
                        start = "${from}T10:00:00Z",
                        end = "${from}T10:30:00Z",
                        allDay = false,
                        calendarTitle = "Work",
                        color = null,
                    ),
                ),
                errors = emptyList(),
            )
        }

        val day1 = LocalDate.of(2026, 12, 20)
        val t0 = 1_700_000_000_000L
        assertTrue(model.refreshEventsIfNeeded(day1, t0))
        assertEquals(1, calls)
        assertEquals("2026-12-20" to "2027-01-19", lastWindow)

        // Within 5 minutes on the same day: throttled.
        assertFalse(model.refreshEventsIfNeeded(day1, t0 + 4 * 60_000L))
        assertEquals(1, calls)

        // At 5 minutes: refreshes.
        assertTrue(model.refreshEventsIfNeeded(day1, t0 + 5 * 60_000L))
        assertEquals(2, calls)

        // Day rollover refreshes immediately even 10 seconds later.
        val day2 = day1.plusDays(1)
        assertTrue(model.refreshEventsIfNeeded(day2, t0 + 5 * 60_000L + 10_000L))
        assertEquals(3, calls)
        assertEquals("2026-12-21" to "2027-01-20", lastWindow)

        // Force refresh bypasses the 5-minute window (e.g., after adding/removing a calendar).
        assertTrue(model.refreshEventsIfNeeded(day2, t0 + 5 * 60_000L + 11_000L, force = true))
        assertEquals(4, calls)
    }

    @Test
    fun todayTimedTasksMoveToAgendaAndDropAssignsTimeWithSingleUndo() = runBlocking {
        val clock = FixedClock(Instant.parse("2026-12-20T08:00:00Z"))
        val transport = FixtureTransport(clock)
        SpikeWorkspace(tempDir.resolve("agenda.db"), transport, clock).use { workspace ->
            val untimed = workspace.add("Untimed Today task", DesktopLocation.Smart(RegistryDestinationIds.TODAY))
            val timed = workspace.add("Existing timed task", DesktopLocation.Smart(RegistryDestinationIds.TODAY))
            workspace.setTimeSlot(timed.id, "09:00", 30, null)

            val before = workspace.lists("en-US")
            assertEquals(listOf(timed.id), before.todayAgendaTasks.map { it.id })
            val visibleUntimedToday = before.inbox + before.rows(RegistryDestinationIds.TODAY)
            assertTrue(visibleUntimedToday.none { it.id == timed.id })
            assertTrue(visibleUntimedToday.any { it.id == untimed.id })
            // Sidebar count for Today includes Agenda tasks + Inbox + remaining Today rows.
            assertEquals(
                before.todayAgendaTasks.size + before.inbox.size + before.rows(RegistryDestinationIds.TODAY).size,
                before.counts[DesktopLocation.Smart(RegistryDestinationIds.TODAY)],
            )

            // Drop untimed task after a calendar event ending at 10:07 -> rounds up to 10:10, default 30m.
            val event = CalendarAgendaRow(
                id = "ev1",
                title = "Standup",
                isAllDay = false,
                dayIso = "2026-12-20",
                beginMillis = Instant.parse("2026-12-20T09:30:00Z").toEpochMilli(),
                endMillis = Instant.parse("2026-12-20T10:07:00Z").toEpochMilli(),
            )
            val wrote = workspace.dropOnAgenda(
                ids = listOf(untimed.id),
                aboveKey = "cal:ev1",
                belowKey = null,
                dayIso = "2026-12-20",
                calendarEvents = listOf(event),
                zoneId = ZoneOffset.UTC,
            )
            assertTrue(wrote)
            val updated = workspace.task(untimed.id)!!
            assertEquals("10:10", updated.fields[RegistryEntityFields.Task.START_TIME].stringValue())
            assertEquals(30L, updated.fields[RegistryEntityFields.Task.DURATION_MINUTES].longValue())

            // Dropping onto an Upcoming day schedules the task for that day AND sets the start time,
            // and a single undo restores both.
            val upcomingDay = "2026-12-22"
            val upcomingEvent = CalendarAgendaRow(
                id = "ev2",
                title = "Lunch",
                isAllDay = false,
                dayIso = upcomingDay,
                beginMillis = Instant.parse("2026-12-22T12:00:00Z").toEpochMilli(),
                endMillis = Instant.parse("2026-12-22T12:45:00Z").toEpochMilli(),
            )
            assertTrue(
                workspace.dropOnAgenda(
                    ids = listOf(untimed.id),
                    aboveKey = "cal:ev2",
                    belowKey = null,
                    dayIso = upcomingDay,
                    calendarEvents = listOf(upcomingEvent),
                    zoneId = ZoneOffset.UTC,
                ),
            )
            val moved = workspace.task(untimed.id)!!
            assertEquals(upcomingDay, moved.fields[RegistryEntityFields.Task.SCHEDULED].stringValue())
            assertEquals("12:45", moved.fields[RegistryEntityFields.Task.START_TIME].stringValue())

            assertTrue(workspace.undo())
            val undone = workspace.task(untimed.id)!!
            assertNull(undone.fields[RegistryEntityFields.Task.SCHEDULED].stringValue())
            assertEquals("10:10", undone.fields[RegistryEntityFields.Task.START_TIME].stringValue())
        }
    }

    @Test
    fun agendaDropMatchesGoldenConformanceVectors() {
        val root = JsonValue.parse(agendaDropFixture().readText()) as JsonValue.ObjectValue
        fun parseMinute(hhmm: String): Int {
            val (h, m) = TaskTimeSlot.parse(hhmm) ?: error("Invalid HH:MM: $hhmm")
            return h * 60 + m
        }
        fun parseRow(value: JsonValue?): AgendaDropRow? {
            val obj = value as? JsonValue.ObjectValue ?: return null
            return when (val kind = obj.fields["kind"].stringValue()) {
                "allDay" -> AgendaDropRow.AllDay
                "event" -> AgendaDropRow.Event(
                    start = parseMinute(obj.fields["start"].stringValue()!!),
                    end = parseMinute(obj.fields["end"].stringValue()!!),
                )
                "task" -> AgendaDropRow.Task(
                    start = parseMinute(obj.fields["start"].stringValue()!!),
                    durationMinutes = obj.fields["durationMinutes"].longValue()?.toInt(),
                )
                else -> error("Unknown kind: $kind")
            }
        }

        val cases = (root.fields["cases"] as JsonValue.ArrayValue).values
        assertTrue(cases.isNotEmpty())
        for (item in cases) {
            val c = item as JsonValue.ObjectValue
            val name = c.fields["name"].stringValue()!!
            val expectedMinute = c.fields["expectedMinute"].longValue()!!.toInt()
            val expectedHhmm = c.fields["expected"].stringValue()!!
            val actualMinute = AgendaOrder.dropStart(parseRow(c.fields["above"]), parseRow(c.fields["below"]))
            assertEquals(name, expectedMinute, actualMinute)
            assertEquals(name, expectedHhmm, TaskTimeSlot.hhmm(actualMinute / 60, actualMinute % 60))
        }

        val sequences = (root.fields["sequences"] as JsonValue.ArrayValue).values
        assertTrue(sequences.isNotEmpty())
        for (item in sequences) {
            val s = item as JsonValue.ObjectValue
            val name = s.fields["name"].stringValue()!!
            val durations = (s.fields["durations"] as JsonValue.ArrayValue).values.map { it.longValue()?.toInt() }
            val expected = (s.fields["expected"] as JsonValue.ArrayValue).values.map { it.stringValue()!! }
            val actual = AgendaOrder.dropStarts(parseRow(s.fields["above"]), parseRow(s.fields["below"]), durations)
                .map { TaskTimeSlot.hhmm(it / 60, it % 60) }
            assertEquals(name, expected, actual)
        }
    }

    @Test
    fun calendarHiddenTitlesAndShowCalendarEventsSettingPersist() = runBlocking {
        val prefsPath = tempDir.resolve("prefs.properties")
        val prefsStore = DesktopPreferencesStore(prefsPath)
        assertTrue(prefsStore.load().showCalendarEvents)
        prefsStore.save(DesktopPreferences(showCalendarEvents = false))
        assertFalse(prefsStore.load().showCalendarEvents)

        val clock = FixedClock(Instant.parse("2026-12-20T08:00:00Z"))
        SpikeWorkspace(tempDir.resolve("hidden.db"), FixtureTransport(clock), clock).use { workspace ->
            workspace.setCalendarHidden("Holidays", true)
            workspace.setCalendarHidden("Birthdays", true)
            assertEquals(setOf("Birthdays", "Holidays"), workspace.lists("en-US").calendarHiddenTitles)
            workspace.setCalendarHidden("Holidays", false)
            assertEquals(setOf("Birthdays"), workspace.lists("en-US").calendarHiddenTitles)
        }
    }

    @Test
    fun validCalendarAddressSchemeChecksHttpsAndWebcalOnly() {
        assertTrue(isValidCalendarAddressScheme("https://calendar.google.com/basic.ics"))
        assertTrue(isValidCalendarAddressScheme("WEBCAL://p12-caldav.icloud.com/published/2/abc"))
        assertFalse(isValidCalendarAddressScheme("http://example.com/cal.ics"))
        assertFalse(isValidCalendarAddressScheme("file:///tmp/a.ics"))
        assertFalse(isValidCalendarAddressScheme(""))
    }
}
