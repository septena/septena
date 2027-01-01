package app.septena.desktop

import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.type

/** Desktop window actions triggered by Ctrl-based keyboard shortcuts. */
internal enum class DesktopShortcutAction {
    QuickFind,
    NewTask,
    Undo,
    Settings,
    TextSizeIncrease,
    TextSizeDecrease,
    TextSizeReset,
    KeyboardShortcuts,
    StartDo,
    /** task.toggleInfo (Ctrl+Alt+I): shows or hides the task page pane/dialog (#1523). */
    ToggleInfo,
    /** task.addChecklistItem (Ctrl+Shift+C): the selected task's editor with the new-step field focused (#1481). */
    AddChecklistItem,
    /** task.tags (Ctrl+Shift+T): the selected task's editor with the Tags picker open (#1508). */
    OpenTags,
    /** task.reminder (Ctrl+Alt+R): the selected task's editor with the Reminder dialog open (#1508). */
    OpenReminder,
    /** app.betaFeedback (Ctrl+Alt+F): beta feedback for a tester. */
    BetaFeedback,
}

/** Resolved desktop keyboard shortcut: an app action or a smart-list index (0..8). */
internal sealed interface DesktopShortcut {
    data class Action(val action: DesktopShortcutAction) : DesktopShortcut
    data class SelectDestinationIndex(val index: Int) : DesktopShortcut
}

private val destinationIndexByKey: Map<Key, Int> = mapOf(
    Key.One to 0,
    Key.Two to 1,
    Key.Three to 2,
    Key.Four to 3,
    Key.Five to 4,
    Key.Six to 5,
    Key.Seven to 6,
    Key.Eight to 7,
    Key.Nine to 8,
    Key.NumPad1 to 0,
    Key.NumPad2 to 1,
    Key.NumPad3 to 2,
    Key.NumPad4 to 3,
    Key.NumPad5 to 4,
    Key.NumPad6 to 5,
    Key.NumPad7 to 6,
    Key.NumPad8 to 7,
    Key.NumPad9 to 8,
)

/** Maps a Compose [KeyEvent] to a [DesktopShortcut], or null if the event is unhandled. */
internal fun KeyEvent.toDesktopShortcut(): DesktopShortcut? = desktopShortcutFor(
    key = key,
    type = type,
    isCtrlPressed = isCtrlPressed,
    isAltPressed = isAltPressed,
    isMetaPressed = isMetaPressed,
    isShiftPressed = isShiftPressed,
    isQuickFind = opensQuickFind(),
)

/** Pure shortcut resolver taking extracted key and modifier state. */
internal fun desktopShortcutFor(
    key: Key,
    type: KeyEventType = KeyEventType.KeyDown,
    isCtrlPressed: Boolean = true,
    isAltPressed: Boolean = false,
    isMetaPressed: Boolean = false,
    isShiftPressed: Boolean = false,
    isQuickFind: Boolean = false,
): DesktopShortcut? {
    if (type == KeyEventType.KeyDown && isCtrlPressed && isAltPressed && !isMetaPressed && !isShiftPressed) {
        when (key) {
            Key.I -> return DesktopShortcut.Action(DesktopShortcutAction.ToggleInfo)
            Key.R -> return DesktopShortcut.Action(DesktopShortcutAction.OpenReminder)
            Key.F -> return DesktopShortcut.Action(DesktopShortcutAction.BetaFeedback)
            else -> Unit
        }
    }
    if (type != KeyEventType.KeyDown || !isCtrlPressed || isAltPressed || isMetaPressed) return null
    if (isQuickFind) return DesktopShortcut.Action(DesktopShortcutAction.QuickFind)
    if (isShiftPressed) {
        return when (key) {
            Key.Equals, Key.Plus, Key.NumPadAdd -> DesktopShortcut.Action(DesktopShortcutAction.TextSizeIncrease)
            Key.Slash -> DesktopShortcut.Action(DesktopShortcutAction.KeyboardShortcuts)
            Key.C -> DesktopShortcut.Action(DesktopShortcutAction.AddChecklistItem)
            Key.T -> DesktopShortcut.Action(DesktopShortcutAction.OpenTags)
            else -> null
        }
    }
    return when (key) {
        Key.N -> DesktopShortcut.Action(DesktopShortcutAction.NewTask)
        Key.Z -> DesktopShortcut.Action(DesktopShortcutAction.Undo)
        Key.Comma -> DesktopShortcut.Action(DesktopShortcutAction.Settings)
        Key.Equals, Key.Plus, Key.NumPadAdd -> DesktopShortcut.Action(DesktopShortcutAction.TextSizeIncrease)
        Key.Minus, Key.NumPadSubtract -> DesktopShortcut.Action(DesktopShortcutAction.TextSizeDecrease)
        Key.Zero, Key.NumPad0 -> DesktopShortcut.Action(DesktopShortcutAction.TextSizeReset)
        Key.Slash -> DesktopShortcut.Action(DesktopShortcutAction.KeyboardShortcuts)
        Key.J -> DesktopShortcut.Action(DesktopShortcutAction.StartDo)
        else -> destinationIndexByKey[key]?.let(DesktopShortcut::SelectDestinationIndex)
    }
}
