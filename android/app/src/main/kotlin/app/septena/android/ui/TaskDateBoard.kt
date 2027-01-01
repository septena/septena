package app.septena.android.ui

import android.text.format.DateFormat
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.TaskTimeSlot
import app.septena.core.generated.RegistryTaskDetail
import app.septena.sharedcore.RescheduleMode
import java.time.LocalDate

/** Shared with desktop via `app.septena.ui.FoldedBoardRow`. */
internal typealias FoldedBoardRow = app.septena.ui.FoldedBoardRow

/** Shared with desktop via `app.septena.ui.RescheduleFixedRepeatDialog`. */
@Composable
internal fun RescheduleFixedRepeatDialog(
    languageTag: String,
    onPickMode: (RescheduleMode) -> Unit,
    onDismiss: () -> Unit,
) {
    app.septena.ui.RescheduleFixedRepeatDialog(
        languageTag = languageTag,
        onPickMode = onPickMode,
        onDismiss = onDismiss,
    )
}

/**
 * Android wrapper around the portable [app.septena.ui.TaskDateBoard] that supplies
 * Android's native Material3 [TimePicker] clock dialog respecting the device 24-hour setting.
 */
@Composable
internal fun TaskDateBoard(
    attribute: String,
    initialDay: String?,
    today: LocalDate,
    languageTag: String,
    enabled: Boolean,
    onSelect: (String) -> Unit,
    onClear: () -> Unit,
    startTime: String? = null,
    durationMinutes: Int? = null,
    onTimeSlotChange: ((String?, Int?) -> Unit)? = null,
    onRepeat: (() -> Unit)? = null,
    repeatValue: String? = null,
    folded: List<FoldedBoardRow> = emptyList(),
    startsTomorrow: Boolean = false,
    deadlineReasonDay: String? = null,
) {
    app.septena.ui.TaskDateBoard(
        attribute = attribute,
        initialDay = initialDay,
        today = today,
        languageTag = languageTag,
        enabled = enabled,
        onSelect = onSelect,
        onClear = onClear,
        startTime = startTime,
        durationMinutes = durationMinutes,
        onTimeSlotChange = onTimeSlotChange,
        onRepeat = onRepeat,
        repeatValue = repeatValue,
        folded = folded,
        startsTomorrow = startsTomorrow,
        deadlineReasonDay = deadlineReasonDay,
        timePickerDialog = { initialTime, onDismiss, onConfirm ->
            AndroidTimeSlotPickerDialog(
                initialTime = initialTime,
                languageTag = languageTag,
                onDismiss = onDismiss,
                onConfirm = onConfirm,
            )
        },
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AndroidTimeSlotPickerDialog(
    initialTime: String,
    languageTag: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    val context = LocalContext.current
    val (initialHour, initialMinute) = remember(initialTime) { TaskTimeSlot.parse(initialTime) ?: (9 to 0) }
    val state = rememberTimePickerState(
        initialHour = initialHour,
        initialMinute = initialMinute,
        is24Hour = DateFormat.is24HourFormat(context),
    )
    val cancelLabel = remember(languageTag) {
        RegistryCatalog.localizedString("Cancel", languageTag).orEmpty()
    }
    val doneLabel = remember(languageTag) {
        val surface = RegistryCatalog.surface(RegistryTaskDetail.ID)
        val raw = (surface?.fields?.get("controls") as? JsonValue.ObjectValue)
            ?.fields?.get(RegistryTaskDetail.Controls.REMINDER_SET)
            ?.let { (it as? JsonValue.StringValue)?.value }
        raw?.let { RegistryCatalog.localizedString(it, languageTag) ?: it }.orEmpty()
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(onClick = { onConfirm(TaskTimeSlot.hhmm(state.hour, state.minute)) }) {
                Text(doneLabel)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(cancelLabel)
            }
        },
        text = {
            TimePicker(state = state)
        },
    )
}
