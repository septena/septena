package app.septena.core

import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.sharedcore.conversationState
import app.septena.sharedcore.deriveConversation
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import app.septena.sharedcore.ConversationState as CoreConversationState
import app.septena.sharedcore.ConversationTurn as CoreConversationTurn
import app.septena.sharedcore.TaskConversation as CoreTaskConversation

data class ConversationTurn(
    val sequence: Long,
    val role: String,
    val options: List<String>? = null,
    val confidence: Double? = null,
)

/** Single-call snapshot of the core's conversation predicates for one timestamp. */
data class ConversationSnapshotState(
    val isTerminal: Boolean,
    val needsHumanReview: Boolean,
    val awaitsHuman: Boolean,
    val isClaimed: Boolean,
    val agentStage: String?,
    /** The Review group an open task is in because of its conversation ([ReviewGroupIds]), or null. */
    val reviewGroup: String?,
    /** The last turn is a provider turn that asks and has no answer yet (ADR 0071: the Answer page). */
    val hasOpenProviderQuestion: Boolean = false,
)

data class TaskConversation(
    val confirmedIntent: String? = null,
    val thread: List<ConversationTurn> = emptyList(),
    val artifactExists: Boolean = false,
    val handoffExists: Boolean = false,
    val endState: String? = null,
    val endStateNote: String? = null,
    val assignee: String? = null,
    val stoppedAt: String? = null,
    val claimUntil: String? = null,
    /**
     * When `endState` last changed (`convos.endStateAt`). Server-owned: the app
     * reads it for "{ago}" on the agent prompt and never writes it. Kotlin-side
     * only; the core's conversation rules do not use it.
     */
    val endStateAt: String? = null,
    /** When the last turn was written. Kotlin-side only, like [endStateAt]. */
    val lastTurnAt: String? = null,
    val convoSeenSeq: Long = 0,
    /** Structured verification receipt for `agent_verified_done` (#1842). */
    val verificationReceipt: VerificationReceipt? = null,
) {
    /** The core's predicates (`convo.rs`), memoized per `(CoreTaskConversation, 15s bucket)`. */
    private fun state(now: Instant = Instant.now()): CoreConversationState {
        val core = toCore()
        val key = ConvoStateKey(core, now.epochSecond / 15L)
        convoStateCache[key]?.let { return it }
        val computed = conversationState(core, now.toString())
        if (convoStateCache.size >= CONVO_STATE_CACHE_LIMIT) convoStateCache.clear()
        convoStateCache[key] = computed
        return computed
    }

    /** Evaluates all core conversation predicates in one FFI call. */
    fun evaluate(now: Instant = Instant.now()): ConversationSnapshotState {
        val s = state(now)
        return ConversationSnapshotState(
            isTerminal = s.isTerminal,
            needsHumanReview = s.needsHumanReview,
            awaitsHuman = s.awaitsHuman,
            isClaimed = s.isClaimed,
            agentStage = s.agentStage,
            reviewGroup = s.reviewGroup,
            hasOpenProviderQuestion = s.hasOpenProviderQuestion,
        )
    }

    val isTerminal: Boolean get() = state().isTerminal
    val isAutoVerified: Boolean get() = endState == RegistryEntityEnums.ConvoEndState.AGENT_VERIFIED_DONE
    val needsHumanReview: Boolean get() = state().needsHumanReview
    val hasOpenProviderQuestion: Boolean get() = state().hasOpenProviderQuestion
    val awaitsHuman: Boolean get() = state().awaitsHuman
    val hasStarted: Boolean get() = state().hasStarted

    /** An agent holds a live claim on the task (it is working now). */
    fun isClaimed(now: Instant = Instant.now()): Boolean = state(now).isClaimed

    /**
     * An agent owes the next move: the task is assigned to one or one holds a live claim, no question
     * waits on the person, and the talk is not over. Stopped counts too, so Resume stays in reach. Same
     * rule as Swift `TaskConvo.showsAgentStatus`: with nobody to come, no surface says "Waiting".
     */
    fun showsAgentStatus(now: Instant = Instant.now()): Boolean =
        !isTerminal && !hasOpenProviderQuestion &&
            (stoppedAt != null || assignee == RegistryEntityEnums.ConvoAssignee.CLAUDE || isClaimed(now))

    /** The Agent list stage (queued, working, yourTurn, stopped, review, done), or null when not agent work. */
    fun agentStage(now: Instant = Instant.now()): String? = state(now).agentStage

    /** The agent holds the turn (the row shows "working") or a live claim: the task does not fade. */
    fun isAgentTurn(now: Instant = Instant.now()): Boolean =
        isClaimed(now) || deriveConversation(toCore(), now.toString()).badge == "working"

    fun isPendingReasoning(now: Instant = Instant.now()): Boolean =
        deriveConversation(toCore(), now.toString()).pendingReasoning

    internal fun toCore() = CoreTaskConversation(
        confirmedIntent = confirmedIntent,
        thread = thread.map { CoreConversationTurn(it.sequence, it.role, it.options, it.confidence) },
        artifactExists = artifactExists,
        handoffExists = handoffExists,
        endState = endState,
        endStateNote = endStateNote,
        assignee = assignee,
        stoppedAt = stoppedAt,
        claimUntil = claimUntil,
    )

    companion object {
        private data class ConvoStateKey(
            val convo: CoreTaskConversation,
            val nowBucket: Long,
        )

        private const val CONVO_STATE_CACHE_LIMIT = 2048
        private val convoStateCache = ConcurrentHashMap<ConvoStateKey, CoreConversationState>()

        /**
         * The `endState` of every live conversation, by task id (a conversation's id is its task's).
         * [TaskSnapshot.endState] and [TaskFadeRules] take it so the core sees Tracked (ADR 0066).
         */
        fun endStates(records: Iterable<SyncRecord>): Map<String, String> = buildMap {
            for (record in records) {
                if (record.deletedAt != null) continue
                record.fields[RegistryEntityFields.Convo.END_STATE].stringValue()?.let { put(record.id, it) }
            }
        }

        /** The conversation hands the task to the user to check. The end state alone decides it, so no turns are read. */
        fun needsHumanReview(record: SyncRecord): Boolean =
            record.deletedAt == null && record.fields["endState"].stringValue() != null &&
                from(record, emptyList()).needsHumanReview

        fun from(record: SyncRecord, turns: List<SyncTurn>): TaskConversation {
            require(record.entity == "convo") { "Expected a conversation record" }
            val fields = record.fields
            return TaskConversation(
                confirmedIntent = fields["confirmedIntent"].stringValue(),
                thread = turns.sortedBy(SyncTurn::sequence).map { turn ->
                    val values = turn.fields
                    ConversationTurn(
                        sequence = turn.sequence,
                        role = values["role"].stringValue().orEmpty(),
                        options = (values["options"] as? JsonValue.ArrayValue)?.values?.mapNotNull { it.stringValue() },
                        confidence = when (val value = values["confidence"]) {
                            is JsonValue.IntegerValue -> value.value.toDouble()
                            is JsonValue.DecimalValue -> value.value
                            else -> null
                        },
                    )
                },
                artifactExists = fields["artifact"]?.let { it !== JsonValue.Null } == true,
                handoffExists = fields["handoff"]?.let { it !== JsonValue.Null } == true,
                endState = fields["endState"].stringValue(),
                endStateNote = fields["endStateNote"].stringValue(),
                assignee = fields["assignee"].stringValue(),
                convoSeenSeq = fields[RegistryEntityFields.Convo.CONVO_SEEN_SEQ].longValue() ?: 0L,
                stoppedAt = fields["stoppedAt"].stringValue(),
                // The core reads a claim only when it has a claimant (`convo.rs`, `is_claimed`).
                claimUntil = fields["claimUntil"].stringValue().takeIf { fields["claimedBy"].stringValue() != null },
                endStateAt = fields[RegistryEntityFields.Convo.END_STATE_AT].stringValue(),
                lastTurnAt = turns.maxByOrNull(SyncTurn::sequence)?.fields?.get("ts").stringValue(),
                verificationReceipt = VerificationReceipt.fromJson(fields[RegistryEntityFields.Convo.VERIFICATION_RECEIPT]),
            )
        }

        /** Effective verification mode for a task: task overrides project, default is `human` (#1842). */
        fun effectiveVerificationMode(task: SyncRecord, project: SyncRecord?): String {
            val taskMode = task.fields[RegistryEntityFields.Task.VERIFICATION_MODE].stringValue()
            if (taskMode == RegistryEntityEnums.VerificationMode.AUTO || taskMode == RegistryEntityEnums.VerificationMode.HUMAN) {
                return taskMode
            }
            val projectMode = project?.fields?.get(RegistryEntityFields.Project.VERIFICATION_MODE).stringValue()
            if (projectMode == RegistryEntityEnums.VerificationMode.AUTO || projectMode == RegistryEntityEnums.VerificationMode.HUMAN) {
                return projectMode
            }
            return RegistryEntityEnums.VerificationMode.HUMAN
        }
    }
}

data class ConversationProjection(
    val stage: String,
    val badge: String?,
    val nextAction: String,
    val pendingReasoning: Boolean,
)

/** The conversation projection, from the shared core (`convo.rs`, ADR 0025 C1 #247). */
object ConversationRules {
    fun derive(conversation: TaskConversation, now: Instant): ConversationProjection {
        val p = deriveConversation(conversation.toCore(), now.toString())
        return ConversationProjection(p.stage, p.badge, p.nextAction, p.pendingReasoning)
    }
}
