package app.septena.core

import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames
import app.septena.sharedcore.PullPageDecision
import app.septena.sharedcore.PullPageHeader
import app.septena.sharedcore.PushOutcome
import app.septena.sharedcore.PushPlan
import app.septena.sharedcore.checkPullPage
import app.septena.sharedcore.planPushResponse

/**
 * [rejectedOperations]: writes this sync could not save (refused by the server or by local checks).
 * [refusal]: the one notice those refusals raise ([WriteRefusals]); null when none does.
 */
data class SyncSummary(
    val pushedOperations: Int,
    val pulledPages: Int,
    val rejectedOperations: Int = 0,
    val refusal: RefusedWriteNotice? = null,
)

/** Shared pull/push orchestration. Store and transport adapters remain replaceable for JVM conformance. */
class TaskSyncEngine(
    private val store: TaskStore,
    private val transport: SyncTransport,
    private val clock: DayClock,
    private val levelOffers: LevelOfferBoard = LevelOfferBoard(),
    private val agentRuns: AgentRunBoard = AgentRunBoard(),
    private val onAlert: (ReviewAlert) -> Unit = {},
) {
    suspend fun sync(): SyncSummary {
        val batchLimit = RegistryEntityLimits.MAX_OPS_PER_PUSH.toInt()
        var pushedCount = 0
        var pulledPages = 0
        rejectedCount = 0
        rejectedResults.clear()

        while (true) {
            val queued = store.claimPendingOperations(batchLimit, clock.now())
            if (queued.isEmpty()) {
                if (pushedCount == 0) pulledPages += pullUntilCaughtUp()
                break
            }

            require(queued.size <= batchLimit) { "Store returned more operations than the registry batch limit" }
            val operations = queued.sortedBy(QueuedOperation::sequence).map(QueuedOperation::operation)
            pushOperations(operations)
            pushedCount += operations.size
            pulledPages += pullUntilCaughtUp()
        }

        return SyncSummary(
            pushedOperations = pushedCount,
            pulledPages = pulledPages,
            rejectedOperations = rejectedCount,
            refusal = WriteRefusals.notice(rejectedResults),
        )
    }

    /**
     * Pulls without pushing. The first sign-in from local mode reads the account before the outbox drains,
     * so the app can drop an untouched starter project from an account that already had its welcome
     * (ADR 0077 §2, #943).
     */
    suspend fun pullOnly(): Int = pullUntilCaughtUp()

    private var rejectedCount = 0
    private val rejectedResults = mutableListOf<SyncOperationResult>()

    /** Every push result goes through here, so a refused write is counted once. */
    private suspend fun applyResults(results: List<SyncOperationResult>) {
        val rejected = results.filter { it.status == SyncResultStatus.REJECTED }
        rejectedCount += rejected.size
        rejectedResults += rejected
        store.applyPushResults(results, clock.now())
    }

    private suspend fun pushOperations(operations: List<SyncOperation>) {
        if (operations.isEmpty()) return

        val rejected = mutableListOf<SyncOperationResult>()
        val valid = operations.filter { operation ->
            try {
                SyncWireCodec.encodeOperation(operation)
                true
            } catch (error: RuntimeException) {
                rejected += SyncOperationResult(
                    clientOpId = operation.clientOpId,
                    status = SyncResultStatus.REJECTED,
                    reason = error.message?.takeIf(String::isNotBlank) ?: "The operation failed local validation",
                )
                false
            }
        }
        if (rejected.isNotEmpty()) applyResults(rejected)
        pushValidatedOperations(valid)
    }

    /**
     * Sends one batch. What to do with the answer is the shared core's
     * decision (`planPushResponse`, sync-engine.json): apply the results, or
     * on a 400 split the batch until the bad operation stands alone and mark
     * only it rejected, with the server's reason.
     */
    private suspend fun pushValidatedOperations(operations: List<SyncOperation>) {
        if (operations.isEmpty()) return
        val sentIds = operations.map(SyncOperation::clientOpId)
        val response = try {
            transport.push(operations)
        } catch (failure: SyncHttpFailure) {
            act(planPushResponse(sentIds, PushOutcome.HttpFailure(failure.statusCode.toUShort(), failure.responseBody)), operations, failure)
            return
        }
        when (val plan = planPushResponse(sentIds, PushOutcome.Response(response.results.map(SyncOperationResult::clientOpId)))) {
            PushPlan.ApplyResults -> applyResults(response.results)
            else -> act(plan, operations, null)
        }
    }

    private suspend fun act(plan: PushPlan, operations: List<SyncOperation>, failure: SyncHttpFailure?) {
        when (plan) {
            PushPlan.ApplyResults -> error("A push failure cannot apply results")
            is PushPlan.RejectOne -> applyResults(
                listOf(SyncOperationResult(plan.clientOpId, SyncResultStatus.REJECTED, reason = plan.reason)),
            )
            is PushPlan.Bisect -> {
                val split = plan.splitAt.toInt()
                pushValidatedOperations(operations.subList(0, split))
                pushValidatedOperations(operations.subList(split, operations.size))
            }
            is PushPlan.Propagate -> throw failure ?: SyncHttpFailure(plan.status.toInt(), "")
            is PushPlan.Fail -> throw IllegalArgumentException(plan.reason)
        }
    }

    /**
     * Pulls until caught up. Each page's fate (apply, continue, reset once,
     * fail) is the shared core's decision (`checkPullPage`, sync-engine.json).
     */
    private suspend fun pullUntilCaughtUp(): Int {
        val pageLimit = RegistryEntityLimits.MAX_PULL.toInt()
        var pages = 0
        var resets = 0u
        // The server skips Do rows for a client that did not ask for them. Read
        // everything once, so the rows another device wrote arrive.
        val readAll = !store.hasPulled(RegistryEntityNames.DO_SESSION)
        if (readAll) {
            store.rewindCursor()
        } else if (!store.hasPulled(UserStats.PULL_KEY)) {
            // The server resends `statDays` only when the rows change after
            // `since` (§5.1). A device that synced before reads the whole table
            // once from a one-row page at 0; its rows and cursor stay as they are.
            transport.pull(0, 1).statDays?.let { store.applyPulledStatDays(it) }
            store.markPulled(UserStats.PULL_KEY)
        }
        var cursor = store.syncCursor()
        val notify = cursor > 0
        suspend fun apply(page: SyncPullPage) {
            store.applyPullPage(page, clock.now())
            page.levelOffers?.let(levelOffers::replace)
            page.agentRuns?.let(agentRuns::replace)
            if (notify && resets == 0u) page.alerts.forEach { runCatching { onAlert(it) } }
        }
        while (true) {
            val page = transport.pull(cursor, pageLimit)
            when (val decision = checkPullPage(cursor, PullPageHeader(page.resetRequired, page.nextSince, page.hasMore), resets)) {
                PullPageDecision.Apply -> {
                    apply(page)
                    if (readAll) {
                        store.markPulled(RegistryEntityNames.DO_SESSION)
                        store.markPulled(UserStats.PULL_KEY)
                    }
                    return pages + 1
                }
                is PullPageDecision.ApplyAndContinue -> {
                    apply(page)
                    pages++
                    cursor = decision.nextCursor
                }
                PullPageDecision.Reset -> {
                    resets++
                    store.resetForFullPull()
                    cursor = store.syncCursor()
                }
                is PullPageDecision.Fail -> throw IllegalArgumentException(decision.reason)
            }
        }
    }
}
