package app.septena.ui

import kotlin.time.TimeSource

/**
 * The accept motion of a proposal box (docs/TASK_ROW_LANGUAGE_SPEC.md §3.1.1): when a dashed box turns
 * solid on an open task, the dashes close into a solid line over `checkbox.acceptCloseMs`
 * ([TaskRowAnatomy.acceptCloseMs]). The flip comes from the data (a gesture here, another device, an
 * agent), and a row can be composed again in a new section when it crosses from the Inbox band into
 * Today, so the state is kept per task id here, not in one composable. The same rule as Swift
 * `ProposalAcceptMotion` and web `proposalAccept.ts`.
 */
object ProposalAcceptMotion {
    /** One close in flight. The same instance comes back for every draw of the task while it plays. */
    class Close internal constructor(private val start: TimeSource.Monotonic.ValueTimeMark) {
        val elapsedMs: Long get() = start.elapsedNow().inWholeMilliseconds
    }

    private val dashed = HashSet<String>()
    private val closing = HashMap<String, Close>()

    /**
     * Records the box form of task [id] and returns its close while it plays. [isDashed] is the box's
     * proposal form; [isOpen] is false for a done or cancelled task (those have their own motion).
     */
    fun observe(id: String, isDashed: Boolean, isOpen: Boolean, durationMs: Int): Close? = synchronized(this) {
        if (isDashed) {
            dashed += id
            closing -= id
            return null
        }
        if (dashed.remove(id) && isOpen && durationMs > 0) closing[id] = Close(TimeSource.Monotonic.markNow())
        val close = closing[id] ?: return null
        if (close.elapsedMs >= durationMs) {
            closing -= id
            return null
        }
        close
    }
}
