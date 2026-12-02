package app.septena.android.ui

import app.septena.ui.buildTaskListItem
import app.septena.core.JsonValue
import app.septena.core.SyncRecord
import app.septena.core.TaskSnapshot
import app.septena.core.TaskViewMembership
import app.septena.core.TaskViewRules
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.ui.showsFadedMark
import app.septena.ui.showsTodayMark
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

class TaskRowMetadataTest {
    private val today = LocalDate.of(2026, 11, 24)
    private val now = Instant.parse("2026-11-24T12:00:00Z")

    private fun taskRecord(
        id: String = "t1",
        extra: Map<String, JsonValue> = emptyMap(),
    ): SyncRecord = SyncRecord(
        entity = RegistryEntityNames.TASK,
        id = id,
        fields = mapOf(
            RegistryEntityFields.Task.TITLE to JsonValue.StringValue("Ship update"),
            RegistryEntityFields.Task.STATUS to JsonValue.StringValue(RegistryEntityEnums.TaskStatus.OPEN),
        ) + extra,
    )

    @Test
    fun dueTodayAndOverdueDeadlinesRenderRed() {
        val dueTodayRecord = taskRecord(extra = mapOf(RegistryEntityFields.Task.DEADLINE to JsonValue.StringValue("2026-11-24")))
        val dueTodayItem = buildTaskListItem(
            record = dueTodayRecord,
            snapshot = TaskSnapshot.from(dueTodayRecord),
            membership = TaskViewMembership(
                isUnfiled = false,
                isInboxMember = false,
                inTriageBand = false,
                isOnToday = true,
                inTodayInbox = false,
                daysOnToday = 0,
                matchesView = emptyMap(),
                dueState = TaskViewRules.DUE_TODAY,
                deadlineRed = true,
            ),
            subtitle = null,
            catalog = TaskRowMetadataCatalog(),
            today = today,
            now = now,
            showTodayIndicator = false,
            languageTag = "en-US",
            zoneId = ZoneOffset.UTC,
        )
        assertEquals("Today", dueTodayItem.deadlineText)
        assertTrue(dueTodayItem.deadlineIsRed)
        assertTrue(dueTodayItem.deadlineIsToday)

        val overdueRecord = taskRecord(extra = mapOf(RegistryEntityFields.Task.DEADLINE to JsonValue.StringValue("2026-11-20")))
        val overdueItem = buildTaskListItem(
            record = overdueRecord,
            snapshot = TaskSnapshot.from(overdueRecord),
            membership = TaskViewMembership(
                isUnfiled = false,
                isInboxMember = false,
                inTriageBand = false,
                isOnToday = true,
                inTodayInbox = false,
                daysOnToday = 0,
                matchesView = emptyMap(),
                dueState = TaskViewRules.DUE_OVERDUE,
                deadlineRed = true,
            ),
            subtitle = null,
            catalog = TaskRowMetadataCatalog(),
            today = today,
            now = now,
            showTodayIndicator = false,
            languageTag = "en-US",
            zoneId = ZoneOffset.UTC,
        )
        assertEquals("Overdue", overdueItem.deadlineText)
        assertTrue(overdueItem.deadlineIsRed)
        assertFalse(overdueItem.deadlineIsToday)
    }

    @Test
    fun futureDeadlineIsMutedWithFullMetadata() {
        val record = taskRecord(
            extra = mapOf(
                RegistryEntityFields.Task.DEADLINE to JsonValue.StringValue("2026-11-28"),
                RegistryEntityFields.Task.STARRED to JsonValue.BooleanValue(true),
                RegistryEntityFields.Task.RECURRENCE_UNIT to JsonValue.StringValue(RegistryEntityEnums.RecurrenceUnit.WEEK),
                RegistryEntityFields.Task.NOTES to JsonValue.StringValue("Bring charger"),
                RegistryEntityFields.Task.SOURCE to JsonValue.StringValue(RegistryEntityEnums.TaskSource.MCP),
                RegistryEntityFields.Task.SOURCE_CLIENT to JsonValue.StringValue("Claude"),
                RegistryEntityFields.Task.TAGS to JsonValue.ArrayValue(listOf(JsonValue.StringValue("tag1"))),
                RegistryEntityFields.Task.REMINDER_AT to JsonValue.StringValue("2026-11-24T10:00:00Z"),
                RegistryEntityFields.Task.START_TIME to JsonValue.StringValue("14:00"),
                RegistryEntityFields.Task.DURATION_MINUTES to JsonValue.IntegerValue(60),
            ),
        )
        val item = buildTaskListItem(
            record = record,
            snapshot = TaskSnapshot.from(record),
            membership = TaskViewMembership(
                isUnfiled = false,
                isInboxMember = false,
                inTriageBand = false,
                isOnToday = false,
                inTodayInbox = false,
                daysOnToday = 0,
                matchesView = emptyMap(),
                dueState = null,
                deadlineRed = false,
            ),
            subtitle = "Work",
            catalog = TaskRowMetadataCatalog(
                checklistCounts = mapOf("t1" to (2 to 5)),
                tagNames = mapOf("tag1" to "Urgent"),
                attachmentCounts = mapOf("t1" to 2),
            ),
            today = today,
            now = now,
            showTodayIndicator = true,
            languageTag = "en-US",
            zoneId = ZoneOffset.UTC,
        )
        assertEquals("Nov 28", item.deadlineText)
        assertFalse(item.deadlineIsRed)
        assertNull(item.scheduledText)
        assertEquals("14:00–15:00", item.timeSlotText)
        assertEquals(2, item.checklistDone)
        assertEquals(5, item.checklistTotal)
        assertEquals(listOf("Urgent"), item.tagNames)
        assertTrue(item.isStarred)
        assertTrue(item.isRepeating)
        assertTrue(item.hasNotes)
        assertEquals(2, item.attachmentCount)
        assertEquals("Claude", item.agentName)
        assertTrue(item.reminderIsPastDue)
    }

    @Test
    fun completedTaskHidesTimeSlot() {
        val doneRecord = taskRecord(
            extra = mapOf(
                RegistryEntityFields.Task.STATUS to JsonValue.StringValue(RegistryEntityEnums.TaskStatus.DONE),
                RegistryEntityFields.Task.START_TIME to JsonValue.StringValue("09:30"),
                RegistryEntityFields.Task.DURATION_MINUTES to JsonValue.IntegerValue(30),
            ),
        )
        val item = buildTaskListItem(
            record = doneRecord,
            snapshot = TaskSnapshot.from(doneRecord),
            membership = TaskViewRules.INACTIVE_MEMBERSHIP,
            subtitle = null,
            catalog = TaskRowMetadataCatalog(),
            today = today,
            now = now,
            showTodayIndicator = false,
            isLogbook = true,
            languageTag = "en-US",
            zoneId = ZoneOffset.UTC,
        )
        assertNull(item.timeSlotText)
    }

    private fun onTodayMembership(dueState: String? = null, deadlineRed: Boolean = false) = TaskViewMembership(
        isUnfiled = false,
        isInboxMember = false,
        inTriageBand = false,
        isOnToday = true,
        inTodayInbox = false,
        daysOnToday = 0,
        matchesView = emptyMap(),
        dueState = dueState,
        deadlineRed = deadlineRed,
    )

    private fun onTodayItem(record: SyncRecord, membership: TaskViewMembership = onTodayMembership()) = buildTaskListItem(
        record = record,
        snapshot = TaskSnapshot.from(record),
        membership = membership,
        subtitle = null,
        catalog = TaskRowMetadataCatalog(),
        today = today,
        now = now,
        showTodayIndicator = true,
        languageTag = "en-US",
        zoneId = ZoneOffset.UTC,
    )

    @Test
    fun onTodayTaskShowsTheSunInTheBoxOffToday() {
        val item = onTodayItem(taskRecord(extra = mapOf(RegistryEntityFields.Task.SCHEDULED to JsonValue.StringValue("2026-11-24"))))
        assertTrue(item.showsTodayMark(showTodayIndicator = true))
        // The Today list itself shows no mark.
        assertFalse(item.showsTodayMark(showTodayIndicator = false))
        // The sun already says today, so the scheduled date hides.
        assertNull(item.scheduledText)
    }

    @Test
    fun deadlineTodayHidesTheSun() {
        val record = taskRecord(extra = mapOf(RegistryEntityFields.Task.DEADLINE to JsonValue.StringValue("2026-11-24")))
        val item = onTodayItem(record, onTodayMembership(TaskViewRules.DUE_TODAY, deadlineRed = true))
        assertEquals("Today", item.deadlineText)
        assertFalse(item.showsTodayMark(showTodayIndicator = true))
    }

    @Test
    fun cancelledTaskShowsNoSun() {
        val record = taskRecord(
            extra = mapOf(RegistryEntityFields.Task.STATUS to JsonValue.StringValue(RegistryEntityEnums.TaskStatus.CANCELLED)),
        )
        val item = onTodayItem(record)
        assertTrue(item.isCancelled)
        assertFalse(item.showsTodayMark(showTodayIndicator = true))
    }

    @Test
    fun fadedTaskShowsTheFadedMarkInsteadOfTheSun() {
        val record = taskRecord(extra = mapOf(RegistryEntityFields.Task.FADED_AT to JsonValue.StringValue("2026-11-20T09:00:00Z")))
        val item = onTodayItem(record)
        assertTrue(item.isFaded)
        assertTrue(item.showsFadedMark(showFadedIndicator = true))
        assertFalse(item.showsFadedMark(showFadedIndicator = false))
        assertFalse(item.showsTodayMark(showTodayIndicator = true))
    }

    @Test
    fun doneFadedTaskShowsNoFadedMark() {
        val record = taskRecord(
            extra = mapOf(
                RegistryEntityFields.Task.FADED_AT to JsonValue.StringValue("2026-11-20T09:00:00Z"),
                RegistryEntityFields.Task.STATUS to JsonValue.StringValue(RegistryEntityEnums.TaskStatus.DONE),
            ),
        )
        assertFalse(onTodayItem(record).showsFadedMark(showFadedIndicator = true))
    }
}
