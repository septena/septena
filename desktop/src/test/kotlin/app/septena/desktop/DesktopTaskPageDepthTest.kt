package app.septena.desktop

import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.QueuedOperation
import app.septena.core.RegistryCatalog
import app.septena.core.RejectedSyncOperation
import app.septena.core.SyncOperation
import app.septena.core.SyncOperationResult
import app.septena.core.SyncPullPage
import app.septena.core.SyncRecord
import app.septena.core.SyncTurn
import app.septena.core.TaskPageBlockKinds
import app.septena.core.TaskPageDepths
import app.septena.core.TaskStore
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.stringValue
import app.septena.desktop.platform.ClientIdentity
import app.septena.ui.inlineFoldBlockKinds
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant
import java.time.LocalDate

class DesktopTaskPageDepthTest {
    private class FixedClock(
        private val currentNow: Instant = Instant.parse("2027-01-01T12:00:00Z"),
        private val currentToday: LocalDate = LocalDate.of(2027, 1, 1),
    ) : DayClock {
        override fun now(): Instant = currentNow
        override fun today(): LocalDate = currentToday
        override fun today(at: Instant): LocalDate = currentToday
    }

    private class InMemoryStore : TaskStore {
        val rows = linkedMapOf<Pair<String, String>, SyncRecord>()
        val turnsByTask = linkedMapOf<String, MutableList<SyncTurn>>()

        override suspend fun record(entity: String, id: String): SyncRecord? = rows[entity to id]

        override suspend fun records(entity: String): List<SyncRecord> =
            rows.values.filter { it.entity == entity }

        override suspend fun turns(taskId: String): List<SyncTurn> =
            turnsByTask[taskId].orEmpty().toList()

        override suspend fun writeLocalAndEnqueue(
            record: SyncRecord,
            operation: SyncOperation,
            notBefore: Instant,
        ) {
            rows[record.entity to record.id] = record
        }

        override suspend fun appendTurnAndEnqueue(
            taskId: String,
            turn: Map<String, JsonValue>,
            operation: SyncOperation.AppendTurn,
        ) {
            val list = turnsByTask.getOrPut(taskId) { mutableListOf() }
            list += SyncTurn(
                taskId = taskId,
                sequence = (list.size + 1).toLong(),
                fields = turn,
                isPending = true,
            )
        }

        override suspend fun claimPendingOperations(limit: Int, now: Instant): List<QueuedOperation> = emptyList()

        override suspend fun applyPushResults(results: List<SyncOperationResult>, at: Instant) = Unit

        override suspend fun notSyncedOperations(): List<RejectedSyncOperation> = emptyList()

        override suspend fun retryNotSynced(clientOpId: String, replacementClientOpId: String) = Unit

        override suspend fun applyPullPage(page: SyncPullPage, at: Instant) = Unit

        override suspend fun syncCursor(): Long = 0L

        override suspend fun resetForFullPull() = Unit
    }

    @Test
    fun embeddedPickerStateAllowsSingleOpenAndEscapeClosesPickerFirst() {
        var state = DesktopEmbeddedPickerState()
        assertFalse(state.isOpen)

        // Escape with no picker open is not consumed so the host closes the pane.
        val (unchanged, consumedEmpty) = state.handleEscape()
        assertFalse(consumedEmpty)
        assertNull(unchanged.openId)

        // Tapping When opens it.
        state = state.toggle(RegistryTaskAttributeIds.WHEN)
        assertTrue(state.isOpen(RegistryTaskAttributeIds.WHEN))
        assertFalse(state.isOpen(RegistryTaskAttributeIds.TAGS))

        // Tapping Tags while When is open switches directly (single open at a time).
        state = state.toggle(RegistryTaskAttributeIds.TAGS)
        assertFalse(state.isOpen(RegistryTaskAttributeIds.WHEN))
        assertTrue(state.isOpen(RegistryTaskAttributeIds.TAGS))

        // Tapping History folds Tags and opens History inline.
        state = state.toggle(DESKTOP_HISTORY_PICKER_ID)
        assertFalse(state.isOpen(RegistryTaskAttributeIds.TAGS))
        assertTrue(state.isOpen(DESKTOP_HISTORY_PICKER_ID))

        // Tapping the open row folds it closed.
        state = state.toggle(DESKTOP_HISTORY_PICKER_ID)
        assertFalse(state.isOpen)

        // Escape consumes and closes an open picker before closing the pane.
        state = state.open(RegistryTaskAttributeIds.REMINDER)
        assertTrue(state.isOpen(RegistryTaskAttributeIds.REMINDER))
        val (afterEscape, consumed) = state.handleEscape()
        assertTrue(consumed)
        assertFalse(afterEscape.isOpen)
    }

    @Test
    fun conversationLivesInAttributesAtPageDepthAndLeadsAtReviewDepth() {
        val pageBlocks = desktopTaskPageBlocksForDepth(TaskPageDepths.PAGE, "en")
        assertTrue(desktopConversationInAttributes(pageBlocks))
        assertFalse(
            desktopPromptLeadsAtDepth(
                depth = TaskPageDepths.PAGE,
                blocks = pageBlocks,
                hasOpenQuestion = true,
                needsHumanReview = false,
            ),
        )

        val reviewBlocks = desktopTaskPageBlocksForDepth(TaskPageDepths.REVIEW, "en")
        assertEquals(
            listOf(
                TaskPageBlockKinds.HEADER,
                TaskPageBlockKinds.NOTES,
                TaskPageBlockKinds.CONVERSATION,
                TaskPageBlockKinds.PROVENANCE,
            ),
            reviewBlocks.map { it.kind },
        )
        assertFalse(desktopConversationInAttributes(reviewBlocks))
        assertTrue(
            desktopPromptLeadsAtDepth(
                depth = TaskPageDepths.REVIEW,
                blocks = reviewBlocks,
                hasOpenQuestion = true,
                needsHumanReview = false,
            ),
        )
        assertTrue(
            desktopPromptLeadsAtDepth(
                depth = TaskPageDepths.REVIEW,
                blocks = reviewBlocks,
                hasOpenQuestion = false,
                needsHumanReview = true,
            ),
        )
        assertFalse(
            desktopPromptLeadsAtDepth(
                depth = TaskPageDepths.REVIEW,
                blocks = reviewBlocks,
                hasOpenQuestion = false,
                needsHumanReview = false,
            ),
        )
    }

    @Test
    fun reviewDepthOpensForOpenQuestionsAndSwitchesToPageOnEditTask() {
        // Open agent question opens at Review / Answer depth.
        assertEquals(
            TaskPageDepths.REVIEW,
            desktopTaskPageDepth(
                isEditableTask = true,
                hasOpenQuestion = true,
                needsHumanReview = false,
                editTaskChosen = false,
            ),
        )
        // Human review task opens at Review depth.
        assertEquals(
            TaskPageDepths.REVIEW,
            desktopTaskPageDepth(
                isEditableTask = true,
                hasOpenQuestion = false,
                needsHumanReview = true,
                editTaskChosen = false,
            ),
        )
        // Choosing "Edit Task" switches to full PAGE depth.
        assertEquals(
            TaskPageDepths.PAGE,
            desktopTaskPageDepth(
                isEditableTask = true,
                hasOpenQuestion = true,
                needsHumanReview = false,
                editTaskChosen = true,
            ),
        )
        // Plain open task without question or review opens at full PAGE depth.
        assertEquals(
            TaskPageDepths.PAGE,
            desktopTaskPageDepth(
                isEditableTask = true,
                hasOpenQuestion = false,
                needsHumanReview = false,
                editTaskChosen = false,
            ),
        )
        // Completed / non-editable tasks stay on PAGE depth.
        assertEquals(
            TaskPageDepths.PAGE,
            desktopTaskPageDepth(
                isEditableTask = false,
                hasOpenQuestion = true,
                needsHumanReview = true,
                editTaskChosen = false,
            ),
        )
    }

    @Test
    fun inlineDepthRespectsRegistryDisclosureAndRowOpenRouting() {
        // Plain task with no open pane expands inline; question/review or open pane goes to TaskPage.
        assertEquals(
            DesktopRowOpenTarget.InlineFoldout,
            desktopRowOpenTarget(hasOpenQuestion = false, isInReview = false, isPaneOpen = false),
        )
        assertEquals(
            DesktopRowOpenTarget.TaskPage,
            desktopRowOpenTarget(hasOpenQuestion = true, isInReview = false, isPaneOpen = false),
        )
        assertEquals(
            DesktopRowOpenTarget.TaskPage,
            desktopRowOpenTarget(hasOpenQuestion = false, isInReview = true, isPaneOpen = false),
        )
        assertEquals(
            DesktopRowOpenTarget.TaskPage,
            desktopRowOpenTarget(hasOpenQuestion = false, isInReview = false, isPaneOpen = true),
        )

        // Empty inline task hides checklist, attachments, and unstarted conversation.
        val emptyInline = inlineFoldBlockKinds(
            languageTag = "en",
            conversationStarted = false,
            hasChecklist = false,
            hasAttachments = false,
            platform = RegistryPlatformIds.WINDOWS,
        )
        assertTrue(TaskPageBlockKinds.HEADER in emptyInline)
        assertTrue(TaskPageBlockKinds.NOTES in emptyInline)
        assertTrue(TaskPageBlockKinds.ATTRIBUTES in emptyInline)
        assertFalse(TaskPageBlockKinds.CHECKLIST in emptyInline)
        assertFalse(TaskPageBlockKinds.CONVERSATION in emptyInline)
        assertFalse(TaskPageBlockKinds.HISTORY in emptyInline)

        // Started conversation and populated checklist appear inline.
        val activeInline = inlineFoldBlockKinds(
            languageTag = "en",
            conversationStarted = true,
            hasChecklist = true,
            hasAttachments = false,
            platform = RegistryPlatformIds.WINDOWS,
        )
        assertTrue(TaskPageBlockKinds.CHECKLIST in activeInline)
        assertTrue(TaskPageBlockKinds.CONVERSATION in activeInline)
    }

    @Test
    fun sendBackReviewAppendsTurnAndReopensConversationForAgent() = runBlocking {
        val store = InMemoryStore()
        val workspace = DesktopTaskWorkspace(
            store = store,
            activeTasks = { store.records(RegistryEntityNames.TASK) },
            clock = FixedClock(),
            identity = ClientIdentity(
                platformId = RegistryPlatformIds.WINDOWS,
                userAgent = "septena-windows",
                defaultDeviceName = "Septena Test",
            ),
        )
        val created = workspace.add("Verify release notes")
        store.rows[RegistryEntityNames.CONVO to created.id] = SyncRecord(
            entity = RegistryEntityNames.CONVO,
            id = created.id,
            fields = mapOf(
                RegistryEntityFields.Convo.END_STATE to JsonValue.StringValue(RegistryEntityEnums.ConvoEndState.NEEDS_VERIFY),
                RegistryEntityFields.Convo.END_STATE_NOTE to JsonValue.StringValue("Draft ready"),
            ),
        )
        assertTrue(workspace.conversation(created.id).state.needsHumanReview)

        workspace.changeConversation(created.id, ConversationEdit.SendBack("Please include Linux notes too."))
        val updated = workspace.conversation(created.id)
        assertFalse(updated.state.needsHumanReview)
        assertEquals(RegistryEntityEnums.ConvoEndState.OPEN, updated.state.endState)
        assertEquals(RegistryEntityEnums.ConvoAssignee.CLAUDE, updated.state.assignee)
        assertEquals(1, updated.turns.size)
        assertEquals("Please include Linux notes too.", updated.turns.single().fields["note"].stringValue())
    }

    @Test
    fun desktopTaskEditorMatchesRegistryBlockAndAttributeConformance() {
        val registryBlocks = RegistryCatalog.taskPageBlocks(TaskPageDepths.PAGE, RegistryPlatformIds.WINDOWS)
        assertEquals(
            registryBlocks.filter { it.kind in DESKTOP_TASK_PAGE_KINDS }.map { it.id },
            desktopTaskPageBlocks().map { it.id },
        )
        val registryAttributes = RegistryCatalog.taskAttributes().map { it.id }
        assertEquals(
            registryAttributes.filter { it in DESKTOP_TASK_ATTRIBUTE_IDS },
            desktopTaskAttributes().map { it.id },
        )

        val candidate = Path.of("src/main/kotlin/app/septena/desktop/DesktopTaskEditor.kt")
        val source = if (Files.exists(candidate)) candidate else Path.of("desktop").resolve(candidate)
        assertTrue("DesktopTaskEditor.kt not found at $source", Files.exists(source))
        val text = Files.readString(source)
        val kindBranches = Regex("""TaskPageBlockKinds\.([A-Z_]+) ->""")
            .findAll(text)
            .map { it.groupValues[1].lowercase() }
            .toSet()
        assertEquals(DESKTOP_TASK_PAGE_KINDS, kindBranches)

        val attributeBranches = Regex("""RegistryTaskAttributeIds\.([A-Z_]+) ->""")
            .findAll(text)
            .map { it.groupValues[1].lowercase() }
            .toSet()
        assertEquals(DESKTOP_TASK_ATTRIBUTE_IDS, attributeBranches)
    }
}
