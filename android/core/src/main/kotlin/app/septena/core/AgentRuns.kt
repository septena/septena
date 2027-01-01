package app.septena.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * One agent run record (`agentRuns=1`, docs/TASK_FACTORY_SPEC.md §9, #1914).
 * Server-owned operational state: clients display runs under the thread on the
 * task page and surface failed starts in Review under Needs you with Try again.
 */
data class AgentRun(
    val id: String,
    val taskId: String,
    val causeRev: Long?,
    val agentName: String?,
    /** `starting`, `started`, `finished`, or `failed`. */
    val state: String,
    val reason: String?,
    val httpStatus: Int?,
    val startedAt: String,
    val endedAt: String?,
) {
    companion object {
        const val RETRY_ACTION_ID: String = "septena.agentRun.retry"

        fun fromObject(row: Map<String, JsonValue>): AgentRun? = AgentRun(
            id = row["id"].stringValue() ?: return null,
            taskId = row["taskId"].stringValue() ?: return null,
            causeRev = row["causeRev"].longValue(),
            agentName = row["agentName"].stringValue(),
            state = row["state"].stringValue() ?: return null,
            reason = row["reason"].stringValue(),
            httpStatus = row["httpStatus"].longValue()?.toInt(),
            startedAt = row["startedAt"].stringValue() ?: return null,
            endedAt = row["endedAt"].stringValue(),
        )

        /** The runs in a pull page. One this build cannot read is skipped, never an error. */
        fun list(value: JsonValue): List<AgentRun> = (value as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { raw ->
            val row = (raw as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
            fromObject(row)
        }
    }
}

/**
 * The signed-in account's agent runs, as the last pull sent them (newest 20 per task).
 * In memory only: the next pull replaces them.
 */
class AgentRunBoard {
    private val shown = MutableStateFlow<List<AgentRun>>(emptyList())

    val runs: StateFlow<List<AgentRun>> = shown.asStateFlow()

    fun runsFor(taskId: String): List<AgentRun> = shown.value.filter { it.taskId == taskId }

    fun latestFailedRun(taskId: String): AgentRun? =
        shown.value.firstOrNull { it.taskId == taskId }?.takeIf { it.state == "failed" }

    fun failedRunsByTask(): Map<String, AgentRun> {
        val out = LinkedHashMap<String, AgentRun>()
        val seen = HashSet<String>()
        for (run in shown.value) {
            if (seen.add(run.taskId) && run.state == "failed") {
                out[run.taskId] = run
            }
        }
        return out
    }

    fun replace(fresh: List<AgentRun>) {
        shown.value = fresh
    }

    fun upsert(run: AgentRun) {
        shown.update { existing ->
            val others = existing.filterNot { it.taskId == run.taskId }
            val sameTask = existing.filter { it.taskId == run.taskId && it.id != run.id }
            others + (listOf(run) + sameTask).take(20)
        }
    }

    fun clear() {
        shown.value = emptyList()
    }
}
