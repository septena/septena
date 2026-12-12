package app.septena.android.ui

/**
 * The line the next undo toast shows in place of the generic one ("Moved to <list>", #1665).
 * A move arms it with the id of the latest undo entry. It is taken once, within [windowMs].
 * [settle] drops it when no new undo entry exists after the move ran, so a move that wrote
 * nothing (same destination, failed write) never lends its line to a later edit.
 */
internal class PendingUndoLine(private val windowMs: Long = 5_000L) {
    private var line: String? = null
    private var armedAtMs = 0L
    private var editIdAtArm = 0L

    fun arm(text: String, nowMs: Long, latestEditId: Long) {
        line = text
        armedAtMs = nowMs
        editIdAtArm = latestEditId
    }

    /** The armed line when still fresh; clears it either way. */
    fun take(nowMs: Long): String? {
        val text = line?.takeIf { nowMs - armedAtMs < windowMs }
        line = null
        return text
    }

    /** Call once the move has had time to write: no new undo entry means no move happened. */
    fun settle(latestEditId: Long) {
        if (latestEditId == editIdAtArm) line = null
    }
}
