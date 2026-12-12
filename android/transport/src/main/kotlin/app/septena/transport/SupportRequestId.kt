package app.septena.transport

/**
 * The id of the last failed request (docs/SUPPORT_SPEC.md §12). Every answer of the backend
 * carries `X-Request-Id`. The transport keeps the id of the last answer with status 400 or higher
 * for 10 minutes, in memory only, so Get help can send it with the message.
 */
object SupportRequestId {
    const val HEADER = "X-Request-Id"
    const val WINDOW_MS = 10 * 60 * 1000L

    /** Same shape as the backend's `REQUEST_ID_PATTERN`. */
    private val WELL_FORMED = Regex("^req_[A-Za-z0-9_-]{8,40}$")

    private val lock = Any()
    private var lastId: String? = null
    private var lastAtMs: Long = 0L

    /** Notes the id of an answer with status 400 or higher. Other answers and malformed ids change nothing. */
    fun note(status: Int, requestId: String?, nowMs: Long = System.currentTimeMillis()) {
        if (status < 400 || requestId == null || !WELL_FORMED.matches(requestId)) return
        synchronized(lock) {
            lastId = requestId
            lastAtMs = nowMs
        }
    }

    /** The id of the last failed request in the past 10 minutes, or null. */
    fun current(nowMs: Long = System.currentTimeMillis()): String? = synchronized(lock) {
        lastId?.takeIf { nowMs - lastAtMs <= WINDOW_MS }
    }

    /** Forgets the id. For tests. */
    fun clear() = synchronized(lock) { lastId = null; lastAtMs = 0L }
}
