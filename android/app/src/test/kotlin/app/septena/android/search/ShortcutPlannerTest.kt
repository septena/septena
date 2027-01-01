package app.septena.android.search

import app.septena.android.widgets.WidgetLaunchAction
import app.septena.core.generated.RegistryDestinationIds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ShortcutPlannerTest {
    @Test
    fun plansTodayAndNewTaskWhenNoDoIsActive() {
        val shortcuts = ShortcutPlanner.plan(
            todayLabel = "Today",
            newTaskLabel = "New Task",
            doFallbackLabel = "Do",
            activeDoTitle = null,
            isDoActive = false,
        )

        assertEquals(2, shortcuts.size)
        assertEquals(ShortcutPlanner.ID_TODAY, shortcuts[0].id)
        assertEquals("Today", shortcuts[0].shortLabel)
        assertEquals(ShortcutAction.TODAY, shortcuts[0].action)
        assertEquals(0, shortcuts[0].rank)

        assertEquals(ShortcutPlanner.ID_NEW_TASK, shortcuts[1].id)
        assertEquals("New Task", shortcuts[1].shortLabel)
        assertEquals(ShortcutAction.NEW_TASK, shortcuts[1].action)
        assertEquals(1, shortcuts[1].rank)
    }

    @Test
    fun includesCurrentDoShortcutWhenActive() {
        val shortcuts = ShortcutPlanner.plan(
            todayLabel = "Today",
            newTaskLabel = "New Task",
            doFallbackLabel = "Do",
            activeDoTitle = "Write release notes",
            isDoActive = true,
        )

        assertEquals(3, shortcuts.size)
        val doShortcut = shortcuts[2]
        assertEquals(ShortcutPlanner.ID_CURRENT_DO, doShortcut.id)
        assertEquals("Write release notes", doShortcut.shortLabel)
        assertEquals("Write release notes", doShortcut.longLabel)
        assertEquals(ShortcutAction.CURRENT_DO, doShortcut.action)
        assertEquals(2, doShortcut.rank)
    }

    @Test
    fun truncatesLongActiveDoTitleAndFallsBackWhenBlank() {
        val longTitle = "Finalize the quarterly Android launch readiness checklist and review notes"
        val withLong = ShortcutPlanner.plan(
            todayLabel = "Today",
            newTaskLabel = "New Task",
            doFallbackLabel = "Do",
            activeDoTitle = longTitle,
            isDoActive = true,
        )
        assertEquals(25, withLong[2].shortLabel.length)
        assertEquals('\u2026', withLong[2].shortLabel.last())
        assertEquals(60, withLong[2].longLabel.length)
        assertEquals('\u2026', withLong[2].longLabel.last())

        val withBlank = ShortcutPlanner.plan(
            todayLabel = "Today",
            newTaskLabel = "New Task",
            doFallbackLabel = "Do",
            activeDoTitle = "   ",
            isDoActive = true,
        )
        assertEquals("Do", withBlank[2].shortLabel)
    }

    @Test
    fun mapsLaunchActionsToShortcutIdsForUsageReporting() {
        assertEquals(
            ShortcutPlanner.ID_TODAY,
            SeptenaShortcuts.shortcutIdForLaunch(
                explicitId = ShortcutPlanner.ID_TODAY,
                action = null,
                openDo = false,
            ),
        )
        assertEquals(
            ShortcutPlanner.ID_CURRENT_DO,
            SeptenaShortcuts.shortcutIdForLaunch(
                explicitId = null,
                action = WidgetLaunchAction.OpenDestination(RegistryDestinationIds.TODAY),
                openDo = true,
            ),
        )
        assertEquals(
            ShortcutPlanner.ID_NEW_TASK,
            SeptenaShortcuts.shortcutIdForLaunch(
                explicitId = null,
                action = WidgetLaunchAction.QuickAdd(today = false),
                openDo = false,
            ),
        )
        assertEquals(
            ShortcutPlanner.ID_TODAY,
            SeptenaShortcuts.shortcutIdForLaunch(
                explicitId = null,
                action = WidgetLaunchAction.OpenDestination(RegistryDestinationIds.TODAY),
                openDo = false,
            ),
        )
        assertNull(
            SeptenaShortcuts.shortcutIdForLaunch(
                explicitId = null,
                action = WidgetLaunchAction.OpenTask("t1", null),
                openDo = false,
            ),
        )
    }
}
