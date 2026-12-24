package app.septena.core

/**
 * Which places a Move list leaves out: the place every selected task is already in. One rule
 * for the row menu's Move submenu. Mirrors Apple `SeptenaCore` `TaskMovePlaces`, web
 * `lib/taskMovePlaces.ts` and the desktop move dialog. A project holds its tasks with no area
 * of their own, so an area is "where the task is" only when no project is set.
 */
object TaskMovePlaces {
    /** Where a task is filed: an area, a project, or neither (the Inbox). */
    data class Filing(val area: String?, val project: String?)

    /** Inbox is the place of an unfiled task, on Today or not. */
    fun hidesInbox(filings: List<Filing>): Boolean =
        filings.isNotEmpty() && filings.all { it.area == null && it.project == null }

    fun hidesArea(id: String, filings: List<Filing>): Boolean =
        filings.isNotEmpty() && filings.all { it.project == null && it.area == id }

    fun hidesProject(id: String, filings: List<Filing>): Boolean =
        filings.isNotEmpty() && filings.all { it.project == id }
}
