package app.septena.desktop

import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.RecurrenceRule
import app.septena.core.ReviewGroupIds
import app.septena.core.SyncOperation
import app.septena.core.SyncRecord
import app.septena.core.TaskConversation
import app.septena.core.TaskRefRecord
import app.septena.core.TaskStatus
import app.septena.core.asTaskRecord
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.stringValue
import app.septena.desktop.workspace.assumeCoreNatives
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant
import java.time.LocalDate

class DesktopTaskListsTest {
    private class MutableClock(
        var currentNow: Instant = Instant.parse("2026-11-26T12:00:00Z"),
    ) : DayClock {
        override fun now(): Instant = currentNow
        override fun today(): LocalDate = LocalDate.ofInstant(currentNow, java.time.ZoneOffset.UTC)
    }

    private lateinit var tempDir: Path

    @Before
    fun setUp() {
        assumeCoreNatives()
        tempDir = Files.createTempDirectory("septena-desktop-lists-test-")
    }

    @After
    fun tearDown() {
        if (::tempDir.isInitialized && Files.exists(tempDir)) {
            tempDir.toFile().deleteRecursively()
        }
    }

    @Test
    fun smartListsAndPlaceCounts() = runBlocking {
        val clock = MutableClock()
        val fixture = FixtureTransport(clock)
        SpikeWorkspace(tempDir.resolve("lists.db"), fixture, clock).use { workspace ->
            workspace.sync()

            val area = workspace.addArea("Focus")
            val project = workspace.addProject("Release", area)
            val section = workspace.addSection("Checks", project)

            val areaTask = workspace.add("Area task", area)
            val projectTask = workspace.add("Project task", project)
            val sectionTask = workspace.add("Section task", section)
            val inboxTodayTask = workspace.add("Inbox today task")
            workspace.toggleToday(inboxTodayTask.id)
            workspace.toggleStar(projectTask.id)
            workspace.setRepeat(
                sectionTask.id,
                RecurrenceRule(RegistryEntityEnums.RecurrenceUnit.DAY, interval = 1, afterCompletion = false),
                paused = false,
            )

            val doneTask = workspace.add("Finished task")
            workspace.complete(doneTask.id)
            val cancelledTask = workspace.add("Dropped task")
            workspace.cancel(cancelledTask.id)
            val trashedTask = workspace.add("Trashed task")
            // Sync so the task is remoteKnown; deleting an unsynced draft purges it immediately.
            workspace.sync()
            workspace.delete(trashedTask.id)

            val lists = workspace.lists("en")
            assertEquals(
                listOf(
                    RegistryDestinationIds.TODAY,
                    RegistryDestinationIds.REVIEW,
                    RegistryDestinationIds.UPCOMING,
                    RegistryDestinationIds.ANYTIME,
                    RegistryDestinationIds.STARRED,
                    RegistryDestinationIds.REPEATING,
                    RegistryDestinationIds.LOGBOOK,
                    RegistryDestinationIds.RECENTLY_DELETED,
                ),
                desktopDestinations,
            )

            // Inbox + Today
            assertTrue(lists.inbox.any { it.id == "seedtask0001" })
            assertTrue(lists.inbox.any { it.id == inboxTodayTask.id })
            assertEquals(
                lists.inbox.size + lists.rows(RegistryDestinationIds.TODAY).size,
                lists.counts[DesktopLocation.Smart(RegistryDestinationIds.TODAY)],
            )

            // Upcoming
            val upcoming = lists.rows(RegistryDestinationIds.UPCOMING)
            assertEquals(listOf("seedtask0002"), upcoming.map { it.id })
            assertEquals("day:2026-11-27", upcoming.single().group?.key)
            assertEquals(1, lists.counts[DesktopLocation.Smart(RegistryDestinationIds.UPCOMING)])

            // Anytime, Starred, Repeating
            assertTrue(lists.rows(RegistryDestinationIds.ANYTIME).any { it.id == areaTask.id })
            assertEquals(listOf(projectTask.id), lists.rows(RegistryDestinationIds.STARRED).map { it.id })
            assertEquals(1, lists.counts[DesktopLocation.Smart(RegistryDestinationIds.STARRED)])
            assertEquals(listOf(sectionTask.id), lists.rows(RegistryDestinationIds.REPEATING).map { it.id })
            assertEquals(1, lists.counts[DesktopLocation.Smart(RegistryDestinationIds.REPEATING)])

            // Logbook & Recently Deleted
            val logbookIds = lists.rows(RegistryDestinationIds.LOGBOOK).map { it.id }.toSet()
            assertEquals(setOf(doneTask.id, cancelledTask.id), logbookIds)
            assertEquals(2, lists.counts[DesktopLocation.Smart(RegistryDestinationIds.LOGBOOK)])
            assertEquals(
                listOf(trashedTask.id),
                lists.rows(RegistryDestinationIds.RECENTLY_DELETED).map { it.id },
            )
            assertEquals(1, lists.counts[DesktopLocation.Smart(RegistryDestinationIds.RECENTLY_DELETED)])

            // Places counts
            assertEquals(1, lists.counts[area])
            assertEquals(2, lists.counts[project])
            assertEquals(1, lists.counts[section])
        }
    }

    @Test
    fun reviewGroupsAndBadgeCounts() = runBlocking {
        val clock = MutableClock()
        val fixture = FixtureTransport(clock)
        SpikeWorkspace(tempDir.resolve("review.db"), fixture, clock).use { workspace ->
            workspace.sync()

            // Initially only seedtask0001 (Questions) is in Review.
            val initial = workspace.lists("en")
            assertTrue(initial.hasReviewItems)
            assertEquals(1, initial.reviewBadgeCount)
            assertEquals(1, initial.counts[DesktopLocation.Smart(RegistryDestinationIds.REVIEW)])

            // Push Finished work, Waiting, and Faded tasks through the fixture transport.
            val finishedId = "revfinished1"
            val waitingId = "revwaiting01"
            val fadedId = "revfaded0001"
            val stamp = "2026-11-26T10:00:00Z"
            fixture.push(
                listOf(
                    SyncOperation.Upsert(
                        "op-fin-task",
                        RegistryEntityNames.TASK,
                        finishedId,
                        mapOf(
                            RegistryEntityFields.Task.TITLE to JsonValue.StringValue("Finished work item"),
                            RegistryEntityFields.Task.STATUS to JsonValue.StringValue(RegistryEntityEnums.TaskStatus.OPEN),
                            RegistryEntityFields.Task.CREATED to JsonValue.StringValue("2026-11-26"),
                            RegistryEntityFields.Task.CREATED_AT to JsonValue.StringValue(stamp),
                            RegistryEntityFields.Task.SOURCE to JsonValue.StringValue(RegistryEntityEnums.TaskSource.MCP),
                        ),
                    ),
                    SyncOperation.Upsert(
                        "op-fin-convo",
                        RegistryEntityNames.CONVO,
                        finishedId,
                        mapOf(
                            RegistryEntityFields.Convo.ASSIGNEE to JsonValue.StringValue(RegistryEntityEnums.ConvoAssignee.CLAUDE),
                            RegistryEntityFields.Convo.END_STATE to JsonValue.StringValue(RegistryEntityEnums.ConvoEndState.NEEDS_VERIFY),
                            RegistryEntityFields.Convo.END_STATE_AT to JsonValue.StringValue(stamp),
                        ),
                    ),
                    SyncOperation.Upsert(
                        "op-wait-task",
                        RegistryEntityNames.TASK,
                        waitingId,
                        mapOf(
                            RegistryEntityFields.Task.TITLE to JsonValue.StringValue("Waiting on Anna"),
                            RegistryEntityFields.Task.STATUS to JsonValue.StringValue(RegistryEntityEnums.TaskStatus.OPEN),
                            RegistryEntityFields.Task.CREATED to JsonValue.StringValue("2026-11-20"),
                            RegistryEntityFields.Task.CREATED_AT to JsonValue.StringValue("2026-11-20T10:00:00Z"),
                            RegistryEntityFields.Task.WAITING_ON to JsonValue.StringValue("Anna"),
                            RegistryEntityFields.Task.WAITING_SINCE to JsonValue.StringValue("2026-11-20"),
                        ),
                    ),
                    SyncOperation.Upsert(
                        "op-fade-task",
                        RegistryEntityNames.TASK,
                        fadedId,
                        mapOf(
                            RegistryEntityFields.Task.TITLE to JsonValue.StringValue("Faded task"),
                            RegistryEntityFields.Task.STATUS to JsonValue.StringValue(RegistryEntityEnums.TaskStatus.OPEN),
                            RegistryEntityFields.Task.CREATED to JsonValue.StringValue("2026-11-01"),
                            RegistryEntityFields.Task.CREATED_AT to JsonValue.StringValue("2026-11-01T10:00:00Z"),
                            RegistryEntityFields.Task.FADED_AT to JsonValue.StringValue("2026-11-20T10:00:00Z"),
                        ),
                    ),
                ),
            )
            workspace.sync()

            val lists = workspace.lists("en")
            val reviewRows = lists.rows(RegistryDestinationIds.REVIEW)
            assertTrue(lists.hasReviewItems)
            assertEquals(listOf("seedtask0001", finishedId, waitingId, fadedId), reviewRows.map { it.id })
            assertEquals(
                listOf(
                    ReviewGroupIds.QUESTIONS,
                    ReviewGroupIds.FINISHED,
                    ReviewGroupIds.WAITING,
                    ReviewGroupIds.FADED,
                ),
                reviewRows.map { it.group?.key },
            )
            assertEquals(listOf("Questions", "Finished work", "Waiting", "Faded"), reviewRows.map { it.group?.title })
            assertTrue(reviewRows.first().hasOpenQuestion)
            assertTrue(reviewRows[1].isInReview)
            assertEquals(4, lists.counts[DesktopLocation.Smart(RegistryDestinationIds.REVIEW)])
            assertEquals(2, lists.reviewBadgeCount)

            // Answer question and close/clear review items -> hasReviewItems becomes false.
            val prompt = checkNotNull(workspace.conversation("seedtask0001").question())
            workspace.changeConversation("seedtask0001", ConversationEdit.Answer(prompt.sequence, "Installer"))
            workspace.complete("seedtask0001")
            workspace.acceptReview(finishedId)
            workspace.delete(waitingId)
            workspace.letGoFaded(fadedId)

            val cleared = workspace.lists("en")
            assertFalse(cleared.hasReviewItems)
            assertEquals(0, cleared.reviewBadgeCount)
            assertEquals(0, cleared.counts[DesktopLocation.Smart(RegistryDestinationIds.REVIEW)])
        }
    }

    @Test
    fun trackedReviewRowsCarryTheNewestIssueLink() {
        val clock = MutableClock()
        fun task(id: String) = SyncRecord(
            entity = RegistryEntityNames.TASK,
            id = id,
            fields = mapOf(
                RegistryEntityFields.Task.TITLE to JsonValue.StringValue("Task $id"),
                RegistryEntityFields.Task.STATUS to JsonValue.StringValue(RegistryEntityEnums.TaskStatus.OPEN),
                RegistryEntityFields.Task.CREATED to JsonValue.StringValue("2026-11-26"),
                RegistryEntityFields.Task.CREATED_AT to JsonValue.StringValue("2026-11-26T10:00:00Z"),
            ),
        )
        fun issueRef(id: String, taskId: String, number: Int, title: String, createdAt: String) = TaskRefRecord(
            id = id,
            taskId = taskId,
            key = "issue:septena/septena#$number",
            kind = "issue",
            role = RegistryEntityEnums.TaskRefRole.ABOUT,
            title = title,
            subtitle = null,
            date = null,
            url = null,
            rawId = null,
            account = null,
            position = 0.0,
            createdAt = createdAt,
        )
        val trackedId = "revtracked01"
        val finishedId = "revfinished2"
        val records = listOf(task(trackedId), task(finishedId))
        val refs = mapOf(
            trackedId to listOf(
                issueRef("ref_old", trackedId, 11, "Older issue", "2026-11-20T10:00:00Z"),
                issueRef("ref_new", trackedId, 12, "Newest issue", "2026-11-25T10:00:00Z"),
            ),
            finishedId to listOf(issueRef("ref_fin", finishedId, 13, "Finished issue", "2026-11-25T10:00:00Z")),
        )
        val conversations = mapOf(
            trackedId to TaskConversation(endState = RegistryEntityEnums.ConvoEndState.DECOMPOSED),
            finishedId to TaskConversation(
                assignee = RegistryEntityEnums.ConvoAssignee.CLAUDE,
                endState = RegistryEntityEnums.ConvoEndState.NEEDS_VERIFY,
                endStateAt = "2026-11-26T10:00:00Z",
            ),
        )

        val lists = desktopTaskLists(
            records = records,
            places = desktopPlaces(emptyList(), emptyList(), records),
            clock = clock,
            languageTag = "en",
            conversations = conversations,
            taskRefs = refs,
        )

        val reviewRows = lists.rows(RegistryDestinationIds.REVIEW)
        val tracked = reviewRows.single { it.id == trackedId }
        assertEquals(ReviewGroupIds.TRACKED, tracked.group?.key)
        assertEquals("https://github.com/septena/septena/issues/12", tracked.trackedLinkUrl)
        assertEquals("Newest issue", tracked.trackedLinkTitle)

        val finished = reviewRows.single { it.id == finishedId }
        assertEquals(ReviewGroupIds.FINISHED, finished.group?.key)
        assertNull(finished.trackedLinkUrl)
        assertNull(finished.trackedLinkTitle)
    }

    @Test
    fun taskMutationsAndUndo() = runBlocking {
        val clock = MutableClock()
        val fixture = FixtureTransport(clock)
        SpikeWorkspace(tempDir.resolve("mutations.db"), fixture, clock).use { workspace ->
            workspace.sync()
            val task = workspace.add("Task to mutate", workspace.addProject("Proj", null))

            // toggleToday + undo
            val onToday = checkNotNull(workspace.toggleToday(task.id))
            assertTrue(onToday.fields[RegistryEntityFields.Task.TODAY].booleanValue() == true)
            assertTrue(workspace.undo())
            assertFalse(checkNotNull(workspace.task(task.id)).fields[RegistryEntityFields.Task.TODAY].booleanValue() == true)

            // toggleStar + undo
            val starred = checkNotNull(workspace.toggleStar(task.id))
            assertTrue(starred.fields[RegistryEntityFields.Task.STARRED].booleanValue() == true)
            assertTrue(workspace.undo())
            assertFalse(checkNotNull(workspace.task(task.id)).fields[RegistryEntityFields.Task.STARRED].booleanValue() == true)

            // duplicate + undo (unsynced copy is dropped immediately on delete)
            val copy = checkNotNull(workspace.duplicate(task.id))
            assertNotEquals(task.id, copy.id)
            assertEquals(task.title, copy.title)
            assertNotNull(workspace.task(copy.id))
            assertNull(checkNotNull(workspace.task(copy.id)).deletedAt)
            assertTrue(workspace.undo())
            assertNull(workspace.task(copy.id))

            // cancel + undo
            val cancelled = checkNotNull(workspace.cancel(task.id))
            assertEquals(TaskStatus.CANCELLED, cancelled.status)
            assertTrue(workspace.lists("en").rows(RegistryDestinationIds.LOGBOOK).any { it.id == task.id && it.isCancelled })
            assertTrue(workspace.undo())
            assertEquals(TaskStatus.OPEN, checkNotNull(workspace.task(task.id)).asTaskRecord().status)
            assertTrue(workspace.lists("en").rows(RegistryDestinationIds.LOGBOOK).none { it.id == task.id })

            // Sync so task is remoteKnown; soft delete moves it to Recently Deleted.
            workspace.sync()

            // delete + undo
            val deleted = checkNotNull(workspace.delete(task.id))
            assertNotNull(deleted.deletedAt)
            assertTrue(workspace.lists("en").rows(RegistryDestinationIds.RECENTLY_DELETED).any { it.id == task.id })
            assertTrue(workspace.undo())
            assertNull(checkNotNull(workspace.task(task.id)).deletedAt)
            assertTrue(workspace.lists("en").rows(RegistryDestinationIds.RECENTLY_DELETED).none { it.id == task.id })

            // restore + undo
            checkNotNull(workspace.delete(task.id))
            val restored = checkNotNull(workspace.restore(task.id))
            assertNull(restored.deletedAt)
            assertTrue(workspace.undo())
            assertNotNull(checkNotNull(workspace.task(task.id)).deletedAt)

            // purge
            assertTrue(workspace.purge(task.id))
            assertNull(workspace.task(task.id))
            assertTrue(workspace.lists("en").rows(RegistryDestinationIds.RECENTLY_DELETED).none { it.id == task.id })
        }
    }

    @Test
    fun reviewAndFadedActionsWithUndo() = runBlocking {
        val clock = MutableClock()
        val fixture = FixtureTransport(clock)
        SpikeWorkspace(tempDir.resolve("review-actions.db"), fixture, clock).use { workspace ->
            workspace.sync()

            val finishedId = "actfinish001"
            val fadedKeepId = "actkeepfade1"
            val fadedDropId = "actdropfade1"
            val stamp = "2026-11-26T10:00:00Z"
            fixture.push(
                listOf(
                    SyncOperation.Upsert(
                        "op-a-fin-t",
                        RegistryEntityNames.TASK,
                        finishedId,
                        mapOf(
                            RegistryEntityFields.Task.TITLE to JsonValue.StringValue("Accept me"),
                            RegistryEntityFields.Task.STATUS to JsonValue.StringValue(RegistryEntityEnums.TaskStatus.OPEN),
                            RegistryEntityFields.Task.CREATED to JsonValue.StringValue("2026-11-26"),
                            RegistryEntityFields.Task.CREATED_AT to JsonValue.StringValue(stamp),
                            RegistryEntityFields.Task.SOURCE to JsonValue.StringValue(RegistryEntityEnums.TaskSource.MCP),
                        ),
                    ),
                    SyncOperation.Upsert(
                        "op-a-fin-c",
                        RegistryEntityNames.CONVO,
                        finishedId,
                        mapOf(
                            RegistryEntityFields.Convo.ASSIGNEE to JsonValue.StringValue(RegistryEntityEnums.ConvoAssignee.CLAUDE),
                            RegistryEntityFields.Convo.END_STATE to JsonValue.StringValue(RegistryEntityEnums.ConvoEndState.NEEDS_VERIFY),
                            RegistryEntityFields.Convo.END_STATE_AT to JsonValue.StringValue(stamp),
                        ),
                    ),
                    SyncOperation.Upsert(
                        "op-a-keep",
                        RegistryEntityNames.TASK,
                        fadedKeepId,
                        mapOf(
                            RegistryEntityFields.Task.TITLE to JsonValue.StringValue("Keep faded"),
                            RegistryEntityFields.Task.STATUS to JsonValue.StringValue(RegistryEntityEnums.TaskStatus.OPEN),
                            RegistryEntityFields.Task.CREATED to JsonValue.StringValue("2026-11-01"),
                            RegistryEntityFields.Task.CREATED_AT to JsonValue.StringValue("2026-11-01T10:00:00Z"),
                            RegistryEntityFields.Task.FADED_AT to JsonValue.StringValue("2026-11-20T10:00:00Z"),
                        ),
                    ),
                    SyncOperation.Upsert(
                        "op-a-drop",
                        RegistryEntityNames.TASK,
                        fadedDropId,
                        mapOf(
                            RegistryEntityFields.Task.TITLE to JsonValue.StringValue("Let go faded"),
                            RegistryEntityFields.Task.STATUS to JsonValue.StringValue(RegistryEntityEnums.TaskStatus.OPEN),
                            RegistryEntityFields.Task.CREATED to JsonValue.StringValue("2026-11-01"),
                            RegistryEntityFields.Task.CREATED_AT to JsonValue.StringValue("2026-11-01T10:00:00Z"),
                            RegistryEntityFields.Task.FADED_AT to JsonValue.StringValue("2026-11-20T10:00:00Z"),
                        ),
                    ),
                ),
            )
            workspace.sync()

            // acceptReview + undo
            val accepted = checkNotNull(workspace.acceptReview(finishedId))
            assertEquals(TaskStatus.DONE, accepted.status)
            assertNotNull(accepted.fields[RegistryEntityFields.Task.ACKNOWLEDGED_AT].stringValue())
            assertTrue(workspace.lists("en").rows(RegistryDestinationIds.LOGBOOK).any { it.id == finishedId })
            assertTrue(workspace.lists("en").rows(RegistryDestinationIds.REVIEW).none { it.id == finishedId })
            assertTrue(workspace.undo())
            assertEquals(TaskStatus.OPEN, checkNotNull(workspace.task(finishedId)).asTaskRecord().status)
            assertTrue(workspace.lists("en").rows(RegistryDestinationIds.REVIEW).any { it.id == finishedId })

            // keepFaded + undo
            val kept = checkNotNull(workspace.keepFaded(fadedKeepId))
            assertNull(kept.fields[RegistryEntityFields.Task.FADED_AT].stringValue())
            assertTrue(workspace.lists("en").rows(RegistryDestinationIds.ANYTIME).any { it.id == fadedKeepId })
            assertTrue(workspace.lists("en").rows(RegistryDestinationIds.REVIEW).none { it.id == fadedKeepId })
            assertTrue(workspace.undo())
            assertNotNull(checkNotNull(workspace.task(fadedKeepId)).fields[RegistryEntityFields.Task.FADED_AT].stringValue())
            assertTrue(workspace.lists("en").rows(RegistryDestinationIds.REVIEW).any { it.id == fadedKeepId })

            // letGoFaded + undo
            val dropped = checkNotNull(workspace.letGoFaded(fadedDropId))
            assertEquals(TaskStatus.CANCELLED, dropped.status)
            assertEquals("faded", dropped.fields[RegistryEntityFields.Task.DROP_REASON].stringValue())
            assertTrue(workspace.lists("en").rows(RegistryDestinationIds.LOGBOOK).any { it.id == fadedDropId })
            assertTrue(workspace.undo())
            assertEquals(TaskStatus.OPEN, checkNotNull(workspace.task(fadedDropId)).asTaskRecord().status)
            assertTrue(workspace.lists("en").rows(RegistryDestinationIds.REVIEW).any { it.id == fadedDropId })
        }
    }

    @Test
    fun repeatingCompleteAndCancelRetractSpawnedOnUndo() = runBlocking {
        val clock = MutableClock()
        val fixture = FixtureTransport(clock)
        SpikeWorkspace(tempDir.resolve("repeat.db"), fixture, clock).use { workspace ->
            workspace.sync()

            val task = workspace.add("Daily habit")
            workspace.setRepeat(
                task.id,
                RecurrenceRule(RegistryEntityEnums.RecurrenceUnit.DAY, interval = 1, afterCompletion = false),
                paused = false,
            )

            // complete spawns next occurrence; undo reopens original and retracts spawned occurrence
            checkNotNull(workspace.complete(task.id))
            val afterCompleteRepeating = workspace.lists("en").rows(RegistryDestinationIds.REPEATING)
            assertEquals(1, afterCompleteRepeating.size)
            val spawnedAfterCompleteId = afterCompleteRepeating.single().id
            assertNotEquals(task.id, spawnedAfterCompleteId)

            assertTrue(workspace.undo())
            assertNull(workspace.task(spawnedAfterCompleteId))
            assertEquals(TaskStatus.OPEN, checkNotNull(workspace.task(task.id)).asTaskRecord().status)

            // cancel spawns next occurrence; undo reopens original and retracts spawned occurrence
            checkNotNull(workspace.cancel(task.id))
            val afterCancelRepeating = workspace.lists("en").rows(RegistryDestinationIds.REPEATING)
            assertEquals(1, afterCancelRepeating.size)
            val spawnedAfterCancelId = afterCancelRepeating.single().id
            assertNotEquals(task.id, spawnedAfterCancelId)

            assertTrue(workspace.undo())
            assertNull(workspace.task(spawnedAfterCancelId))
            assertEquals(TaskStatus.OPEN, checkNotNull(workspace.task(task.id)).asTaskRecord().status)
        }
    }

    @Test
    fun logbookAndRecentlyDeletedSortNewestFirst() = runBlocking {
        val clock = MutableClock(Instant.parse("2026-11-26T10:00:00Z"))
        val fixture = FixtureTransport(clock)
        SpikeWorkspace(tempDir.resolve("sorting.db"), fixture, clock).use { workspace ->
            workspace.sync()

            val firstDone = workspace.add("First done")
            val secondDone = workspace.add("Second done")
            val firstDeleted = workspace.add("First deleted")
            val secondDeleted = workspace.add("Second deleted")
            // Sync so deleted tasks are remoteKnown and land in Recently Deleted.
            workspace.sync()

            clock.currentNow = Instant.parse("2026-11-26T11:00:00Z")
            workspace.complete(firstDone.id)
            workspace.delete(firstDeleted.id)

            clock.currentNow = Instant.parse("2026-11-26T12:00:00Z")
            workspace.cancel(secondDone.id)
            workspace.delete(secondDeleted.id)

            val lists = workspace.lists("en")
            assertEquals(listOf(secondDone.id, firstDone.id), lists.rows(RegistryDestinationIds.LOGBOOK).map { it.id })
            assertEquals(
                listOf(secondDeleted.id, firstDeleted.id),
                lists.rows(RegistryDestinationIds.RECENTLY_DELETED).map { it.id },
            )
        }
    }
}
