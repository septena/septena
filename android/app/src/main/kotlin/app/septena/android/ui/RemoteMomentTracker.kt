package app.septena.android.ui

import app.septena.core.ConversationRules
import app.septena.core.TaskConversation
import app.septena.core.generated.RegistryHaptics
import app.septena.ui.RemoteMomentMark
import app.septena.ui.TaskListItem
import app.septena.ui.remoteMomentMark
import java.time.Instant

/**
 * The two remote moments of one list (docs/HAPTICS_SPEC.md §3.1, mz 2026-12-01): an agent
 * replied in a task conversation (the corner dot pops), and an agent handed work back for review
 * (the row slides into Review ▸ Finished work). Compares each rebuild with the last one of the
 * same list. A list's first read (a list switch, a return from the background) finds nothing.
 */
internal class RemoteMomentTracker {
    private data class Seen(val listKey: String, val providerSeq: Map<String, Long>, val finished: Set<String>)

    @Volatile private var last: Seen? = null
    private val repliedAt = HashMap<String, RemoteMomentMark>()
    private val handedBackAt = HashMap<String, RemoteMomentMark>()

    /** The rows of [sections] with their dot and moment marks, and the one haptic this rebuild plays. */
    class Result(val sections: List<List<TaskListItem>>, val haptic: HapticCue?)

    fun reset() {
        last = null
    }

    /**
     * [conversations] are the rebuild's conversations by task id. [finishedGroupKey] is the group
     * key of Review ▸ Finished work when the list is Review, else null.
     */
    @Synchronized
    fun update(
        listKey: String,
        sections: List<List<TaskListItem>>,
        conversations: Map<String, TaskConversation?>,
        finishedGroupKey: String?,
        now: Instant,
    ): Result {
        val withDots = sections.map { rows -> rows.map { it.withUnreadContext(conversations[it.id], now) } }
        val drawn = withDots.flatten()
        val providerSeq = HashMap<String, Long>()
        for (row in drawn) latestProviderSeq(conversations[row.id])?.let { providerSeq[row.id] = it }
        val finished = if (finishedGroupKey == null) emptySet() else {
            drawn.filter { it.group?.key == finishedGroupKey && it.leave == null }.mapTo(HashSet(), TaskListItem::id)
        }
        val previous = last
        last = Seen(listKey, providerSeq, finished)
        val drawnIds = drawn.mapTo(HashSet(), TaskListItem::id)
        repliedAt.keys.retainAll(drawnIds)
        handedBackAt.keys.retainAll(drawnIds)
        var replied = false
        var handedBack = false
        if (previous != null && previous.listKey == listKey) {
            for (row in drawn) {
                if (!row.hasUnreadContext) continue
                val before = previous.providerSeq[row.id] ?: continue
                val after = providerSeq[row.id] ?: continue
                if (after > before) {
                    repliedAt[row.id] = remoteMomentMark()
                    replied = true
                }
            }
            for (id in finished) {
                if (id !in previous.finished) {
                    handedBackAt[id] = remoteMomentMark()
                    handedBack = true
                }
            }
        }
        val marked = if (repliedAt.isEmpty() && handedBackAt.isEmpty()) withDots else withDots.map { rows ->
            rows.map { it.copy(agentRepliedAt = repliedAt[it.id], handedBackAt = handedBackAt[it.id]) }
        }
        // One haptic per rebuild: a hand-back wins over a reply that came with it.
        val haptic = when {
            handedBack -> HapticCue.Pattern(RegistryHaptics.HANDED_BACK)
            replied -> HapticCue.Pattern(RegistryHaptics.AGENT_REPLIED)
            else -> null
        }
        return Result(marked, haptic)
    }

    private fun latestProviderSeq(conversation: TaskConversation?): Long? =
        conversation?.thread?.filter { it.role == "provider" }?.maxOfOrNull { it.sequence }
}

/**
 * The unread-context corner dot (docs/TASK_ROW_LANGUAGE_SPEC.md §3.1), as on iOS: an open,
 * committed task (not a proposal) whose conversation has started and carries a badge.
 * Review rows draw no dot: every Review row has a conversation.
 */
private fun TaskListItem.withUnreadContext(conversation: TaskConversation?, now: Instant): TaskListItem {
    if (conversation == null || reviewRow != null || isCompleted || isCancelled || isProposal) return this
    val dot = runCatching {
        conversation.hasStarted && ConversationRules.derive(conversation, now).badge != null
    }.getOrDefault(false)
    return if (dot) copy(hasUnreadContext = true) else this
}
