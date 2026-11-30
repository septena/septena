package app.septena.core

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.LocalDate

/**
 * Finds the rows that left a list and pins them while they leave (docs/TASK_LEAVE_MOTION_SPEC.md
 * §5.5, §6). Android and Windows rebuild a list from the store with no ids of what changed
 * (`dataVersion`), so the list diffs the rows it drew last against the rows it builds now, reads
 * the store for each vanished id and runs [TaskLeave.classify]. Local gestures and changes from
 * another device take the same path; [TaskLeaveStore.noteLocal] tells them apart.
 *
 * A list is a few sections (the Inbox band, the rows, folded groups); [T] is the shell's row.
 * One rebuild runs at a time; the store reads happen before any state changes, so a rebuild
 * cancelled mid-way (a newer one replaced it) leaves nothing half done.
 */
class TaskLeaveTracker<T>(private val id: (T) -> String) {
    private var key: Any? = null
    private var drawn: List<List<T>> = emptyList()
    private var rows: Map<String, LeaveRow> = emptyMap()
    private val mutex = Mutex()

    /** Forget what the list drew: a list switch, or a return from the background (spec §5.3). */
    fun reset() {
        // A rebuild in flight sees the reset on its next run; tryLock keeps this non-blocking.
        if (mutex.tryLock()) {
            try {
                clear()
            } finally {
                mutex.unlock()
            }
        } else {
            resetPending = true
        }
    }

    @Volatile private var resetPending = false

    private fun clear() {
        key = null
        drawn = emptyList()
        rows = emptyMap()
        resetPending = false
    }

    /**
     * One rebuild of list [listKey]. [natural] are the sections the store gives now, without
     * leaving rows; [naturalRows] are their tasks as the rule reads them. [pinned] tells a row the
     * list drew only because it was leaving or settling, which never leaves twice.
     * [after] reads a vanished task from the store (null when gone). Starts the leaves in
     * [store], cancels a leave whose task came back (Undo), and returns the sections to draw,
     * with every leaving row at the slot it held, marked by [mark].
     */
    suspend fun update(
        listKey: Any,
        natural: List<List<T>>,
        naturalRows: Map<String, LeaveRow>,
        today: LocalDate,
        store: TaskLeaveStore,
        pinned: (T) -> Boolean,
        after: suspend (String) -> LeaveRow?,
        mark: (T, TaskLeaveEntry) -> T,
    ): List<List<T>> = mutex.withLock {
        if (resetPending) clear()
        val sameList = key == listKey && drawn.isNotEmpty()
        val present = natural.flatMapTo(HashSet()) { section -> section.map(id) }
        // Read the store first: nothing below suspends, so a cancelled rebuild changes nothing.
        val vanished = LinkedHashMap<String, LeaveRow?>()
        if (sameList) {
            val entries = store.state.value.entries
            for (section in drawn) for (row in section) {
                val rowId = id(row)
                if (rowId in present || pinned(row) || rowId in entries || rowId !in rows) continue
                vanished[rowId] = after(rowId)
            }
        }
        val state = store.state.value
        // Undo, or another device took the change back: the row stays (spec §5.2).
        state.entries.forEach { (leavingId, entry) -> if (!entry.settles && leavingId in present) store.cancel(leavingId) }
        val gone = LinkedHashMap<String, Leave>()
        for ((rowId, afterRow) in vanished) {
            if (rowId in state.entries) continue
            gone[rowId] = TaskLeave.classify(rows.getValue(rowId), afterRow, today)
        }
        store.leave(gone)
        val entries = store.state.value.entries
        val result = if (sameList) {
            natural.mapIndexed { index, section ->
                pin(drawn.getOrNull(index).orEmpty(), section) { rowId ->
                    if (rowId in present) null else entries[rowId]
                }.let { pinnedSection -> pinnedSection.map { row -> if (id(row) in present) row else mark(row, entries.getValue(id(row))) } }
            }
        } else {
            natural
        }
        val keptRows = HashMap(naturalRows)
        for (section in result) for (row in section) {
            val rowId = id(row)
            if (rowId !in keptRows) rows[rowId]?.let { keptRows[rowId] = it }
        }
        key = listKey
        drawn = result
        rows = keptRows
        result
    }

    /** [next] with each row of [previous] that [entry] keeps, placed after its nearest surviving neighbour. */
    private fun pin(previous: List<T>, next: List<T>, entry: (String) -> TaskLeaveEntry?): List<T> {
        if (previous.isEmpty()) return next
        val nextIds = next.mapTo(HashSet(), id)
        val out = next.toMutableList()
        var anchor: String? = null
        for (row in previous) {
            val rowId = id(row)
            if (rowId in nextIds) {
                anchor = rowId
                continue
            }
            if (entry(rowId) == null) continue
            val at = anchor?.let { a -> out.indexOfFirst { id(it) == a } + 1 } ?: 0
            out.add(at, row)
            anchor = rowId
        }
        return out
    }
}
