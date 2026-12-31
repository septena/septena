package app.septena.core

import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import java.time.Instant
import java.time.LocalDate
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine

/** Parity tests for [PlaceNotes.replacingBrief], [PlaceNotes.diffLines], [NotesProposal], and proposal undo (#1024). */
class PlaceNotesTest {
    fun runAll() {
        splitAndHasLog()
        replacingBriefWithoutLog()
        replacingBriefWithLog()
        replacingBriefWithTrailingLogHeading()
        diffLinesComparesBriefAndCollapsesContext()
        proposalParsingAndDisplayAgent()
        acceptRejectAndUndoUseSingleWrites()
        println("PlaceNotes tests passed")
    }

    private fun splitAndHasLog() {
        assertEquals("" to null, PlaceNotes.split(null), "null note splits to empty brief and null log")
        assertEquals("" to null, PlaceNotes.split(""), "empty note splits to empty brief and null log")
        assertEquals("Goal only" to null, PlaceNotes.split("Goal only"), "note without ## Log has null log")
        assertEquals("## Logbook\nx" to null, PlaceNotes.split("## Logbook\nx"), "## Logbook is not ## Log")
        assertEquals(
            "Goal\n\n" to "\n### 2026-12-01 · Claude\nEntry",
            PlaceNotes.split("Goal\n\n## Log\n### 2026-12-01 · Claude\nEntry"),
            "splits at first exact ## Log line",
        )
        assertEquals(
            "Goal\n" to "\nentry",
            PlaceNotes.split("Goal\n## Log  \t\nentry"),
            "allows trailing spaces and tabs on ## Log",
        )
        assertEquals(
            "Goal\n\n" to "",
            PlaceNotes.split("Goal\n\n## Log"),
            "handles trailing ## Log heading with nothing after it",
        )
        assertEquals(
            "Goal\n" to "\nfirst\n## Log\nsecond",
            PlaceNotes.split("Goal\n## Log\nfirst\n## Log\nsecond"),
            "splits at the first ## Log only",
        )
        assertEquals(false, PlaceNotes.hasLog("Goal only"), "hasLog is false without ## Log")
        assertEquals(true, PlaceNotes.hasLog("Goal\n## Log"), "hasLog is true with ## Log")
    }

    private fun replacingBriefWithoutLog() {
        assertEquals("New brief", PlaceNotes.replacingBrief(null, "New brief"), "null current")
        assertEquals("New brief", PlaceNotes.replacingBrief("", "New brief\n\n"), "empty current trims trailing newlines")
        assertEquals("New brief", PlaceNotes.replacingBrief("Old brief", "New brief   \n"), "replaces plain brief")
        assertEquals("New brief", PlaceNotes.replacingBrief("## Logbook\nOld", "New brief"), "replaces ## Logbook as brief")
        assertEquals("", PlaceNotes.replacingBrief("Old brief", "   \n"), "blank proposed brief yields empty string")
    }

    private fun replacingBriefWithLog() {
        val current = "Old goal\n\n## Log\n### 2026-12-01 · Claude\nDecided X.\n"
        assertEquals(
            "Updated goal\nLine 2\n\n## Log\n### 2026-12-01 · Claude\nDecided X.\n",
            PlaceNotes.replacingBrief(current, "Updated goal\r\nLine 2\r\n"),
            "preserves ## Log and normalizes CRLF in proposed brief",
        )
        assertEquals(
            "New\n\n## Log\r\n- item",
            PlaceNotes.replacingBrief("Old\r\n## Log\r\n- item", "New"),
            "preserves CRLF log content verbatim",
        )
    }

    private fun replacingBriefWithTrailingLogHeading() {
        assertEquals(
            "New goal\n\n## Log",
            PlaceNotes.replacingBrief("Old goal\n\n## Log", "New goal"),
            "preserves trailing ## Log with nothing after it",
        )
        assertEquals(
            "New goal\n\n## Log",
            PlaceNotes.replacingBrief("Old goal\n## Log  \t", "New goal"),
            "preserves trailing ## Log with trailing whitespace",
        )
        assertEquals(
            "## Log\nEntry",
            PlaceNotes.replacingBrief("Old goal\n\n## Log\nEntry", "   \n"),
            "empty proposed brief keeps ## Log without leading blank lines",
        )
        assertEquals(
            "## Log",
            PlaceNotes.replacingBrief("Old goal\n\n## Log", ""),
            "empty proposed brief with trailing ## Log",
        )
    }

    private fun diffLinesComparesBriefAndCollapsesContext() {
        assertEquals(
            emptyList<NotesDiffLine>(),
            PlaceNotes.diffLines("Same\n\n## Log\nEntry", "Same"),
            "identical brief produces empty diff",
        )
        val diff = PlaceNotes.diffLines(
            "L1\nL2\nL3\nL4\nL5\nL6\n\n## Log\nUntouched",
            "L1 changed\nL2\nL3\nL4\nL5\nL6 changed",
        )
        assertEquals(
            listOf(
                NotesDiffLine.Kind.REMOVED to "L1",
                NotesDiffLine.Kind.ADDED to "L1 changed",
                NotesDiffLine.Kind.CONTEXT to "L2",
                NotesDiffLine.Kind.SEPARATOR to "…",
                NotesDiffLine.Kind.CONTEXT to "L5",
                NotesDiffLine.Kind.REMOVED to "L6",
                NotesDiffLine.Kind.ADDED to "L6 changed",
            ),
            diff.map { it.kind to it.text },
            "diff ignores ## Log and collapses unchanged middle lines",
        )
    }

    private fun proposalParsingAndDisplayAgent() {
        val proposalJson = JsonValue.ObjectValue(
            linkedMapOf(
                "body" to JsonValue.StringValue("New brief"),
                "agent" to JsonValue.StringValue("claude"),
                "at" to JsonValue.StringValue("2026-12-30T10:00:00Z"),
                "why" to JsonValue.StringValue("Captured decision"),
            ),
        )
        val project = SyncRecord(
            entity = RegistryEntityNames.PROJECT,
            id = "p1",
            fields = mapOf(RegistryEntityFields.Project.NOTES_PROPOSAL to proposalJson),
        )
        val parsed = NotesProposal.of(project)
        assertEquals(
            NotesProposal("New brief", "claude", "2026-12-30T10:00:00Z", "Captured decision"),
            parsed,
            "decodes project notesProposal",
        )
        assertEquals("Claude", parsed!!.displayAgent(), "maps claude to provenance fallback name")
        assertEquals(
            "Claude Code",
            parsed.copy(agent = "Claude Code").displayAgent(),
            "preserves named agent label",
        )
        assertEquals("Claude", parsed.copy(agent = "   ").displayAgent(), "maps blank agent to fallback name")
    }

    private fun acceptRejectAndUndoUseSingleWrites() {
        val clock = object : DayClock {
            private val now = Instant.parse("2026-12-31T12:00:00Z")
            private val day = LocalDate.of(2026, 12, 31)
            override fun today(): LocalDate = day
            override fun now(): Instant = now
            override fun today(at: Instant): LocalDate = day
        }
        val ids = object : TaskIdGenerator {
            private var n = 0
            override fun nextTaskId(): String = "id${++n}"
            override fun nextClientOpId(): String = "op_test_${++n}"
        }
        val store = object : TaskStore {
            val rows = linkedMapOf<Pair<String, String>, SyncRecord>()
            val ops = mutableListOf<SyncOperation>()
            override suspend fun record(entity: String, id: String): SyncRecord? = rows[entity to id]
            override suspend fun records(entity: String): List<SyncRecord> =
                rows.entries.filter { it.key.first == entity }.map { it.value }
            override suspend fun turns(taskId: String): List<SyncTurn> = emptyList()
            override suspend fun writeLocalAndEnqueue(record: SyncRecord, operation: SyncOperation, notBefore: Instant) {
                rows[record.entity to record.id] = record
                ops += operation
            }
            override suspend fun writeLocalAndEnqueueAll(writes: List<LocalWrite>) {
                for (w in writes) writeLocalAndEnqueue(w.record, w.operation, w.notBefore)
            }
            override suspend fun appendTurnAndEnqueue(taskId: String, turn: Map<String, JsonValue>, operation: SyncOperation.AppendTurn) = Unit
            override suspend fun claimPendingOperations(limit: Int, now: Instant): List<QueuedOperation> = emptyList()
            override suspend fun applyPushResults(results: List<SyncOperationResult>, at: Instant) = Unit
            override suspend fun notSyncedOperations(): List<RejectedSyncOperation> = emptyList()
            override suspend fun retryNotSynced(clientOpId: String, replacementClientOpId: String) = Unit
            override suspend fun applyPullPage(page: SyncPullPage, at: Instant) = Unit
            override suspend fun syncCursor(): Long = 0L
            override suspend fun resetForFullPull() = Unit
        }
        val taskMutator = TaskMutator(store, clock, ids)
        val entityMutator = RegistryEntityMutator(store, clock, ids)
        val undo = TaskUndoHistory()

        val proposalJson = JsonValue.ObjectValue(
            linkedMapOf(
                "body" to JsonValue.StringValue("Updated brief"),
                "agent" to JsonValue.StringValue("Claude Code"),
                "at" to JsonValue.StringValue("2026-12-31T11:00:00Z"),
                "why" to JsonValue.StringValue("New milestone"),
            ),
        )
        val initialNotes = "Old brief\n\n## Log\n### 2026-12-30 · Claude\nNote"
        store.rows[RegistryEntityNames.PROJECT to "p1"] = SyncRecord(
            entity = RegistryEntityNames.PROJECT,
            id = "p1",
            fields = linkedMapOf(
                RegistryEntityFields.Project.TITLE to JsonValue.StringValue("Launch"),
                RegistryEntityFields.Project.STATUS to JsonValue.StringValue("active"),
                RegistryEntityFields.Project.NOTES to JsonValue.StringValue(initialNotes),
                RegistryEntityFields.Project.NOTES_PROPOSAL to proposalJson,
            ),
        )

        runSync {
            val before = store.record(RegistryEntityNames.PROJECT, "p1")!!
            val proposal = NotesProposal.of(before)!!
            val merged = PlaceNotes.replacingBrief(
                before.fields[RegistryEntityFields.Project.NOTES].stringValue(),
                proposal.body,
            )
            val after = entityMutator.update(
                RegistryEntityNames.PROJECT,
                "p1",
                linkedMapOf(
                    RegistryEntityFields.Project.NOTES to JsonValue.StringValue(merged),
                    RegistryEntityFields.Project.NOTES_PROPOSAL to JsonValue.Null,
                ),
            )!!
            undo.recordEntityEdit(before, after)

            assertEquals(1, store.ops.size, "Accept emits ONE sync write")
            assertEquals("Updated brief\n\n## Log\n### 2026-12-30 · Claude\nNote", after.fields[RegistryEntityFields.Project.NOTES].stringValue(), "Accept merges brief and keeps log")
            assertEquals(null, NotesProposal.of(after), "Accept clears notesProposal")

            assertEquals(true, undo.undo(taskMutator, entityMutator = entityMutator), "Undo replays entity edit")
            val restored = store.record(RegistryEntityNames.PROJECT, "p1")!!
            assertEquals(initialNotes, restored.fields[RegistryEntityFields.Project.NOTES].stringValue(), "Undo restores original notes")
            assertEquals(proposal, NotesProposal.of(restored), "Undo restores notesProposal")
            assertEquals(2, store.ops.size, "Undo emits ONE sync write")
        }
    }

    private fun <T> runSync(block: suspend () -> T): T {
        var result: Result<T>? = null
        val latch = CountDownLatch(1)
        block.startCoroutine(object : Continuation<T> {
            override val context = EmptyCoroutineContext
            override fun resumeWith(value: Result<T>) {
                result = value
                latch.countDown()
            }
        })
        check(latch.await(10, TimeUnit.SECONDS)) { "Suspending operation did not complete" }
        return result!!.getOrThrow()
    }
}
