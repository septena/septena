package app.septena.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class TaskRowTapTest {
    private class Log {
        val opened = mutableListOf<String>()
        val focused = mutableListOf<String>()
        val toggled = mutableListOf<String>()
    }

    private fun selection(log: Log, selected: Set<String> = emptySet(), withFocus: Boolean = true) = TaskSelection(
        selectedIds = selected,
        enabled = selected.isNotEmpty(),
        onToggle = { log.toggled += it },
        onFocus = if (withFocus) ({ id: String -> log.focused += id }) else null,
    )

    @Test
    fun touchTapOpens() {
        val log = Log()
        selection(log).rowTapped("touch-a", isMouse = false) { log.opened += it }
        assertEquals(listOf("touch-a"), log.opened)
        assertEquals(emptyList<String>(), log.focused)
    }

    @Test
    fun mouseWithoutFocusHostOpens() {
        val log = Log()
        selection(log, withFocus = false).rowTapped("nofocus-a", isMouse = true) { log.opened += it }
        assertEquals(listOf("nofocus-a"), log.opened)
    }

    @Test
    fun singleMouseClickSelects() {
        val log = Log()
        selection(log).rowTapped("single-a", isMouse = true) { log.opened += it }
        assertEquals(listOf("single-a"), log.focused)
        assertEquals(emptyList<String>(), log.opened)
    }

    @Test
    fun doubleClickInsideWindowOpens() {
        val log = Log()
        val s = selection(log)
        s.rowTapped("double-a", isMouse = true) { log.opened += it }
        s.rowTapped("double-a", isMouse = true) { log.opened += it }
        assertEquals(listOf("double-a"), log.focused)
        assertEquals(listOf("double-a"), log.opened)
    }

    @Test
    fun secondClickOutsideWindowSelectsAgain() {
        val log = Log()
        val s = selection(log)
        s.rowTapped("slow-a", isMouse = true) { log.opened += it }
        Thread.sleep(RowClickClock.window.inWholeMilliseconds + 100)
        s.rowTapped("slow-a", isMouse = true) { log.opened += it }
        assertEquals(listOf("slow-a", "slow-a"), log.focused)
        assertEquals(emptyList<String>(), log.opened)
    }

    @Test
    fun clicksOnTwoRowsDoNotOpen() {
        val log = Log()
        val s = selection(log)
        s.rowTapped("two-a", isMouse = true) { log.opened += it }
        s.rowTapped("two-b", isMouse = true) { log.opened += it }
        assertEquals(emptyList<String>(), log.opened)
        assertEquals(listOf("two-a", "two-b"), log.focused)
    }

    @Test
    fun multiSelectTapToggles() {
        val log = Log()
        selection(log, selected = setOf("multi-a")).rowTapped("multi-b", isMouse = true) { log.opened += it }
        assertEquals(listOf("multi-b"), log.toggled)
        assertEquals(emptyList<String>(), log.opened)
        assertEquals(emptyList<String>(), log.focused)
    }
}
