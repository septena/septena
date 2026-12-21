package app.septena.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue

/**
 * ↓ on the last line of the notes enters the first checklist step, and ↑ on that step goes back to
 * the end of the notes (#355, docs/CHECKLISTS_SPEC.md §4). One instance per open task. The notes
 * field takes [value], hands its changes to [field] and its layout to [layout].
 */
class NotesStepFocus {
    private val notes = FocusRequester()
    private val firstStep = FocusRequester()
    var field by mutableStateOf(TextFieldValue())
    var layout: TextLayoutResult? = null

    /** The field's value for the caller's [text], with the caret this holder remembers. */
    fun value(text: String): TextFieldValue = if (field.text == text) field else field.copy(text = text)

    fun notesModifier(hasSteps: Boolean): Modifier = Modifier
        .focusRequester(notes)
        .onPreviewKeyEvent { event ->
            event.isPlain(Key.DirectionDown) && hasSteps && caretOnLastLine() &&
                runCatching { firstStep.requestFocus() }.isSuccess
        }

    fun firstStepModifier(notesText: String): Modifier = Modifier
        .focusRequester(firstStep)
        .onPreviewKeyEvent { event ->
            if (!event.isPlain(Key.DirectionUp)) return@onPreviewKeyEvent false
            field = TextFieldValue(notesText, TextRange(notesText.length))
            runCatching { notes.requestFocus() }.isSuccess
        }

    /** The last visual line, so a wrapped paragraph moves the caret down as before. */
    private fun caretOnLastLine(): Boolean {
        val result = layout ?: return false
        val selection = field.selection
        if (!selection.collapsed || selection.end > result.layoutInput.text.length) return false
        return result.getLineForOffset(selection.end) == result.lineCount - 1
    }

    private fun KeyEvent.isPlain(arrow: Key): Boolean = type == KeyEventType.KeyDown && key == arrow &&
        !isShiftPressed && !isCtrlPressed && !isAltPressed && !isMetaPressed
}
