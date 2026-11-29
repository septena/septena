package app.septena.core

/**
 * The once-a-day budget of the Inbox zero motion (docs/INBOX_ZERO_MOTION_SPEC.md §2a).
 * Device scope, never synced: each device keeps its own budget.
 */
interface InboxZeroBudget {
    /** The `DayClock.today` day (YYYY-MM-DD) on which the motion last started, or null. */
    var lastPlayedDay: String?

    companion object {
        /** The device-local storage key, the same on every platform. */
        const val LAST_PLAYED_DAY_KEY = "septena.ui.inboxZeroMotionLastDay"
    }
}

/**
 * Trigger, daily budget and interruption state machine of the Inbox zero motion
 * (docs/INBOX_ZERO_MOTION_SPEC.md §2, §2a, §5, §6). A port of Apple's
 * `InboxZeroMotionTracker` (`SeptenaCore/InboxZeroMotion.swift`): keep the two in step.
 * Plain Kotlin, no Android types.
 */
class InboxZeroMotionTracker(private val budget: InboxZeroBudget) {
    enum class Phase { Idle, Checkmark }

    data class Outcome(
        /** Start the filled tray → check mark → empty tray motion. */
        val playVisualMotion: Boolean = false,
        /** Play the inboxCleared haptic: §2 fired, the budget is free and the setting is on. */
        val playHaptic: Boolean = false,
        /** Announce "Inbox clear": every time §2 fires (§2a, §6). */
        val announce: Boolean = false,
        /** Stop a running motion at once: undo, a new capture, or leaving Today (§5). */
        val cancelInFlightMotion: Boolean = false,
    )

    var phase: Phase = Phase.Idle
        private set
    private var lastObservedCount: Int? = null
    private var lastObservedInboxIds: Set<String> = emptySet()
    private val pendingGestureIds = mutableSetOf<String>()
    private var suppressedByDayFlourish = false

    /**
     * Records a user gesture on rows (complete, cancel, move or file, move to Today,
     * schedule, delete). Only ids in the Inbox are kept, so a gesture on another Today
     * row never triggers Inbox zero. [clearedToday] is true when the same gesture also
     * clears Today: then only the day-cleared comet plays (§2).
     */
    fun recordGesture(ids: Collection<String>, currentInboxIds: Set<String>? = null, clearedToday: Boolean = false) {
        if (lastObservedCount == null && currentInboxIds != null && currentInboxIds.isNotEmpty()) {
            lastObservedInboxIds = currentInboxIds
            lastObservedCount = currentInboxIds.size
        }
        val activeInbox = currentInboxIds ?: lastObservedInboxIds
        val matched = ids.filter { it in activeInbox }
        if (matched.isNotEmpty()) {
            pendingGestureIds += matched
            if (clearedToday) suppressedByDayFlourish = true
        } else if (clearedToday && pendingGestureIds.isNotEmpty()) {
            suppressedByDayFlourish = true
        }
    }

    /** Drops recorded gestures, for example when the user unchecks a row while it settles. */
    fun cancelGesture(ids: Collection<String>) {
        pendingGestureIds -= ids.toSet()
        if (pendingGestureIds.isEmpty()) suppressedByDayFlourish = false
    }

    /**
     * Evaluates the Inbox after a reload, a settle end or a filter change. [today] is the
     * `DayClock` day (YYYY-MM-DD). [reduceMotion] is true when the system turned animations off.
     */
    fun observe(
        isToday: Boolean,
        inboxIds: Set<String>,
        filterActive: Boolean,
        isCollapsed: Boolean,
        today: String,
        settingEnabled: Boolean,
        reduceMotion: Boolean,
    ): Outcome {
        // §2 item 1 and §5: only on Today; leaving Today drops a running motion.
        if (!isToday) {
            val wasRunning = phase == Phase.Checkmark
            phase = Phase.Idle
            lastObservedCount = null
            lastObservedInboxIds = emptySet()
            clearPending()
            return Outcome(cancelInFlightMotion = wasRunning)
        }
        val newCount = inboxIds.size

        // §5: undo or a new capture brings a row back during the motion: stop it, no reverse.
        if (phase == Phase.Checkmark && newCount >= 1) {
            phase = Phase.Idle
            remember(inboxIds)
            prunePending(inboxIds)
            return Outcome(cancelInFlightMotion = true)
        }

        // §2: the first observation (load, filter switch) never triggers.
        val previousCount = lastObservedCount
        if (previousCount == null) {
            remember(inboxIds)
            clearPending()
            return Outcome()
        }

        // §2: a filter (star filter) hides rows, so 0 shown rows is not Inbox zero.
        if (filterActive) {
            remember(inboxIds)
            if (newCount == 0) clearPending() else prunePending(inboxIds)
            return Outcome()
        }

        if (previousCount >= 1 && newCount == 0) {
            val eligible = pendingGestureIds.isNotEmpty() && !isCollapsed && !suppressedByDayFlourish
            remember(emptySet())
            clearPending()
            if (!eligible) return Outcome()
            // §2a and §6: the announcement posts every time; the budget gates the rest.
            if (!settingEnabled || budget.lastPlayedDay == today) return Outcome(announce = true)
            // A run uses the day's budget when it starts, also when undo cancels it.
            budget.lastPlayedDay = today
            if (reduceMotion) return Outcome(announce = true, playHaptic = true)
            phase = Phase.Checkmark
            return Outcome(announce = true, playHaptic = true, playVisualMotion = true)
        }

        remember(inboxIds)
        // Keep gestures on rows that still settle armed until their row leaves.
        prunePending(inboxIds)
        return Outcome()
    }

    /** Ends the check-mark hold; the header returns to rest. */
    fun finishMotion() {
        phase = Phase.Idle
    }

    /** Stops a running motion at once. Returns true when one ran. */
    fun cancelMotion(): Boolean {
        clearPending()
        val wasRunning = phase == Phase.Checkmark
        phase = Phase.Idle
        return wasRunning
    }

    private fun remember(inboxIds: Set<String>) {
        lastObservedCount = inboxIds.size
        lastObservedInboxIds = inboxIds
    }

    private fun prunePending(inboxIds: Set<String>) {
        pendingGestureIds.retainAll(inboxIds)
        if (pendingGestureIds.isEmpty()) suppressedByDayFlourish = false
    }

    private fun clearPending() {
        pendingGestureIds.clear()
        suppressedByDayFlourish = false
    }
}
