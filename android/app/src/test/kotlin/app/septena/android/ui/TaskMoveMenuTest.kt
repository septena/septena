package app.septena.android.ui

import app.septena.ui.PlaceGlyph
import app.septena.ui.TaskMoveMenu
import app.septena.ui.TaskMoveTarget
import app.septena.ui.taskPlaceKey
import org.junit.Assert.assertEquals
import org.junit.Test

/** The Move submenu leaves out the place that holds the task already (#1860). */
class TaskMoveMenuTest {
    private val inbox = TaskMoveTarget(TaskMoveTarget.Kind.Inbox, null, "Inbox", PlaceGlyph.Inbox)
    private val area = TaskMoveTarget(TaskMoveTarget.Kind.Area, "a1", "Area", PlaceGlyph.Area())
    private val project = TaskMoveTarget(TaskMoveTarget.Kind.Project, "p1", "Project", PlaceGlyph.None)
    private val menu = TaskMoveMenu(inbox = inbox, places = listOf(area, project), onMove = { _, _ -> })

    @Test
    fun leavesOutTheCurrentPlace() {
        assertEquals(listOf(area, project), menu.destinations(taskPlaceKey(null, null)))
        assertEquals(listOf(inbox, project), menu.destinations(taskPlaceKey("a1", null)))
        assertEquals(listOf(inbox, area), menu.destinations(taskPlaceKey(null, "p1")))
    }

    @Test
    fun aProjectTaskIsNotInItsArea() {
        assertEquals(listOf(inbox, area), menu.destinations(taskPlaceKey("a1", "p1")))
    }

    @Test
    fun anUnknownPlaceKeepsEveryDestination() {
        assertEquals(listOf(inbox, area, project), menu.destinations(null))
    }
}
