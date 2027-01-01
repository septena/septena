package app.septena.desktop

import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryActionIds
import app.septena.core.stringValue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DesktopShortcutsTest {
    @Test fun actionShortcutsRequireCtrlWithoutAltMetaOrShift() {
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.NewTask),
            desktopShortcutFor(Key.N),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.Undo),
            desktopShortcutFor(Key.Z),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.Settings),
            desktopShortcutFor(Key.Comma),
        )
        assertNull(desktopShortcutFor(Key.N, isShiftPressed = true))
        assertNull(desktopShortcutFor(Key.Z, isShiftPressed = true))
        assertNull(desktopShortcutFor(Key.Comma, isShiftPressed = true))
        assertNull(desktopShortcutFor(Key.N, isCtrlPressed = false))
        assertNull(desktopShortcutFor(Key.N, isAltPressed = true))
        assertNull(desktopShortcutFor(Key.N, isMetaPressed = true))
        assertNull(desktopShortcutFor(Key.N, type = KeyEventType.KeyUp))
        assertNull(desktopShortcutFor(Key.A))
    }

    @Test fun quickFindShortcutTakesPrecedenceIncludingShiftedAlternate() {
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.QuickFind),
            desktopShortcutFor(Key.K, isQuickFind = true),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.QuickFind),
            desktopShortcutFor(Key.F, isShiftPressed = true, isQuickFind = true),
        )
        assertNull(
            desktopShortcutFor(Key.K, type = KeyEventType.KeyUp, isQuickFind = true),
        )
        assertNull(
            desktopShortcutFor(Key.K, isAltPressed = true, isQuickFind = true),
        )
        assertNull(
            desktopShortcutFor(Key.K, isMetaPressed = true, isQuickFind = true),
        )
        assertNull(
            desktopShortcutFor(Key.K, isCtrlPressed = false, isQuickFind = true),
        )
    }

    @Test fun numberAndNumPadKeysMapToDestinationIndicesZeroThroughEight() {
        val numberKeys = listOf(
            Key.One, Key.Two, Key.Three, Key.Four, Key.Five, Key.Six, Key.Seven, Key.Eight, Key.Nine,
        )
        val numPadKeys = listOf(
            Key.NumPad1, Key.NumPad2, Key.NumPad3, Key.NumPad4, Key.NumPad5,
            Key.NumPad6, Key.NumPad7, Key.NumPad8, Key.NumPad9,
        )
        numberKeys.forEachIndexed { index, key ->
            assertEquals(DesktopShortcut.SelectDestinationIndex(index), desktopShortcutFor(key))
            assertNull(desktopShortcutFor(key, isShiftPressed = true))
        }
        numPadKeys.forEachIndexed { index, key ->
            assertEquals(DesktopShortcut.SelectDestinationIndex(index), desktopShortcutFor(key))
            assertNull(desktopShortcutFor(key, isShiftPressed = true))
        }
    }

    @Test fun registryQuickFindShortcutMatchesPrimaryKAndShiftPrimaryF() {
        val shortcut = RegistryCatalog.action(RegistryActionIds.APP_QUICK_FIND)?.get("shortcut") as JsonValue.ObjectValue
        assertEquals("k", shortcut["key"].stringValue())
        val alternates = (shortcut["alternates"] as JsonValue.ArrayValue).values.filterIsInstance<JsonValue.ObjectValue>()
        assertTrue(
            alternates.any { entry ->
                val modifiers = (entry["modifiers"] as JsonValue.ArrayValue).values.mapNotNull { it.stringValue() }.toSet()
                entry["key"].stringValue() == "f" && modifiers == setOf("primary", "shift")
            },
        )
    }

    @Test fun newTextSizeShortcutsAndActionsResolveCleanly() {
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.TextSizeIncrease),
            desktopShortcutFor(Key.Equals),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.TextSizeIncrease),
            desktopShortcutFor(Key.Equals, isShiftPressed = true),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.TextSizeIncrease),
            desktopShortcutFor(Key.Plus),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.TextSizeIncrease),
            desktopShortcutFor(Key.NumPadAdd),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.TextSizeDecrease),
            desktopShortcutFor(Key.Minus),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.TextSizeDecrease),
            desktopShortcutFor(Key.NumPadSubtract),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.TextSizeReset),
            desktopShortcutFor(Key.Zero),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.TextSizeReset),
            desktopShortcutFor(Key.NumPad0),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.KeyboardShortcuts),
            desktopShortcutFor(Key.Slash),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.KeyboardShortcuts),
            desktopShortcutFor(Key.Slash, isShiftPressed = true),
        )
        assertNull(desktopShortcutFor(Key.B, isShiftPressed = true))
        assertNull(desktopShortcutFor(Key.B, isShiftPressed = false))
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.StartDo),
            desktopShortcutFor(Key.J),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.AddChecklistItem),
            desktopShortcutFor(Key.C, isShiftPressed = true),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.OpenTags),
            desktopShortcutFor(Key.T, isShiftPressed = true),
        )
        assertNull(desktopShortcutFor(Key.T, isShiftPressed = false))
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.ToggleInfo),
            desktopShortcutFor(Key.I, isAltPressed = true),
        )
        assertNull(desktopShortcutFor(Key.I))
        assertNull(desktopShortcutFor(Key.I, isAltPressed = true, isShiftPressed = true))
        assertNull(desktopShortcutFor(Key.I, isAltPressed = true, isMetaPressed = true))
        assertNull(desktopShortcutFor(Key.I, isCtrlPressed = false, isAltPressed = true))
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.OpenReminder),
            desktopShortcutFor(Key.R, isAltPressed = true),
        )
        assertEquals(
            DesktopShortcut.Action(DesktopShortcutAction.BetaFeedback),
            desktopShortcutFor(Key.F, isAltPressed = true),
        )
        assertNull(desktopShortcutFor(Key.F))
        assertNull(desktopShortcutFor(Key.F, isAltPressed = true, isShiftPressed = true))
        assertNull(desktopShortcutFor(Key.R))
        assertNull(desktopShortcutFor(Key.R, isAltPressed = true, isShiftPressed = true))
        assertNull(desktopShortcutFor(Key.R, isAltPressed = true, isMetaPressed = true))
    }
}
