package app.septena.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.septena.core.DateBoardGroups
import app.septena.core.DateBoardRowKinds
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.TaskTimeSlot
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.stringValue
import app.septena.sharedcore.RescheduleMode
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

/**
 * Registry-driven confirmation prompt when rescheduling a fixed repeating task
 * (`rescheduleFixedRepeat`, TASK_DATES_SPEC §4, #573): "Only This Task" or
 * "Update Schedule", plus Cancel.
 */
@Composable
fun RescheduleFixedRepeatDialog(
    languageTag: String,
    onPickMode: (RescheduleMode) -> Unit,
    onDismiss: () -> Unit,
) {
    val copy = remember(languageTag) { rescheduleFixedRepeatCopy(languageTag) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(copy.title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (copy.message.isNotBlank()) {
                    Text(copy.message)
                }
                TextButton(
                    onClick = { onPickMode(RescheduleMode.MAKE_EXCEPTION) },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(copy.exceptionTitle)
                }
                TextButton(
                    onClick = { onPickMode(RescheduleMode.UPDATE_RULE) },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(copy.updateRuleTitle)
                }
            }
        },
        confirmButton = {},
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(copy.cancelTitle)
            }
        },
    )
}

private data class ReschedulePromptCopy(
    val title: String,
    val message: String,
    val exceptionTitle: String,
    val updateRuleTitle: String,
    val cancelTitle: String,
)

private fun rescheduleFixedRepeatCopy(languageTag: String): ReschedulePromptCopy {
    val prompt = RegistryCatalog.surface(RegistryPromptIds.RESCHEDULE_FIXED_REPEAT)?.fields.orEmpty()
    val rawTitle = prompt["title"].stringValue().orEmpty()
    val rawMessage = prompt["message"].stringValue().orEmpty()
    val optionTitles = (prompt["options"] as? JsonValue.ArrayValue)?.values.orEmpty()
        .mapNotNull { (it as? JsonValue.ObjectValue)?.fields?.get("title")?.stringValue() }
    val promptsRoot = RegistryCatalog.document("surfaces").fields["prompts"] as? JsonValue.ObjectValue
    val rawCancel = promptsRoot?.fields?.get("cancelTitle").stringValue().orEmpty()
    fun loc(raw: String): String = RegistryCatalog.localizedString(raw, languageTag) ?: raw
    return ReschedulePromptCopy(
        title = loc(rawTitle),
        message = loc(rawMessage),
        exceptionTitle = loc(optionTitles.getOrNull(0).orEmpty()),
        updateRuleTitle = loc(optionTitles.getOrNull(1).orEmpty()),
        cancelTitle = loc(rawCancel),
    )
}

/**
 * One attribute folded into the When picker that has no `taskDateBoard` row of its own
 * (Deadline, Remind; registry `foldsInto`, docs/TASK_DISCLOSURE_SPEC.md §3). Activating
 * it hands over to that attribute's own control.
 */
class FoldedBoardRow(
    val id: String,
    val label: String,
    val value: String?,
    /** The value's color: the overdue red for a due deadline; null draws it muted. */
    val valueColor: Color?,
    val icon: @Composable (Color) -> Unit,
    val onActivate: () -> Unit,
)

/** Today and the next six days: the same window as the Apple strips. */
private const val STRIP_DAYS = 7L

/**
 * Portable date board shared by Android and Desktop (ADR 0029, #1511, #1524):
 * a seven-day strip starting today, then the registry's rows in three groups with
 * a divider between them: pick (the strip, Pick another date), refine (on When:
 * Add time / inline start-time + duration controls) and remove (Clear).
 */
@Composable
fun TaskDateBoard(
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
    /** When only: the Repeat row hides without a handler (the task page has its own Repeat row). */
    onRepeat: (() -> Unit)? = null,
    repeatValue: String? = null,
    /** When only, in the quick editor: the folded rows, which close the refine group. */
    folded: List<FoldedBoardRow> = emptyList(),
    /**
     * When only, from a list command: every task is already in Today, so Today
     * is no move. The strip starts at tomorrow (docs/TASK_ROW_MENU_SPEC.md).
     */
    startsTomorrow: Boolean = false,
    /**
     * When only, from a list command on one task: the deadline day that alone
     * puts the task in Today. The board names it as the reason. The task page
     * has its own Deadline row and passes none.
     */
    deadlineReasonDay: String? = null,
    /** Optional platform id for capability-filtered board rows (defaults to Android when null). */
    platform: String? = null,
    /** Optional platform-specific time picker dialog (Android passes Material3 TimePicker; desktop edits inline). */
    timePickerDialog: (@Composable (initialTime: String, onDismiss: () -> Unit, onConfirm: (String) -> Unit) -> Unit)? = null,
) {
    val current = remember(initialDay) { initialDay?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() } }
    val rows = remember(attribute, platform, languageTag, onTimeSlotChange != null, onRepeat != null) {
        val all = if (platform != null) {
            RegistryCatalog.dateBoardRows(attribute, platform = platform, languageTag = languageTag)
        } else {
            RegistryCatalog.dateBoardRows(attribute, languageTag = languageTag)
        }
        all.filter { row ->
            when (row.kind) {
                DateBoardRowKinds.REPEAT_RULE -> onRepeat != null
                DateBoardRowKinds.TIME -> onTimeSlotChange != null
                else -> true
            }
        }
    }
    val locale = remember(languageTag) { Locale.forLanguageTag(languageTag) }
    val isBeyondStrip = current != null && (current < today || current >= today.plusDays(STRIP_DAYS))
    var showsCalendar by remember { mutableStateOf(false) }
    var showTimeControls by remember(startTime) { mutableStateOf(startTime != null) }
    var timeEditorOpen by remember { mutableStateOf(false) }
    val dividerColor = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.35f)
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant

    val reasonDate = remember(deadlineReasonDay) {
        deadlineReasonDay?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() }
    }
    AnimatedVisibility(
        visible = attribute == RegistryTaskAttributeIds.WHEN && reasonDate != null,
        enter = expandVertically() + fadeIn(),
    ) {
        Text(
            text = reasonDate?.let { RegistryCatalog.dateBoardDeadlineReason(formatShortBoardDay(it, locale), languageTag) }.orEmpty(),
            style = MaterialTheme.typography.labelMedium,
            color = mutedInk,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
        )
    }

    DayStrip(
        today = today,
        firstOffset = if (startsTomorrow) 1L else 0L,
        current = current,
        locale = locale,
        todayLabel = RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag).orEmpty(),
        enabled = enabled,
        onSelect = { onSelect(it.toString()) },
    )
    var previousGroup = DateBoardGroups.PICK
    var foldedDrawn = folded.isEmpty()

    rows.forEach { row ->
        if (!foldedDrawn && row.group == DateBoardGroups.REMOVE) {
            if (previousGroup != DateBoardGroups.REFINE) {
                HorizontalDivider(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 4.dp),
                    thickness = 0.5.dp,
                    color = dividerColor,
                )
                previousGroup = DateBoardGroups.REFINE
            }
            FoldedBoardRows(folded = folded, enabled = enabled, mutedInk = mutedInk)
            foldedDrawn = true
        }
        if (row.group != previousGroup) {
            HorizontalDivider(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 4.dp),
                thickness = 0.5.dp,
                color = dividerColor,
            )
            previousGroup = row.group
        }
        when (row.kind) {
            DateBoardRowKinds.CALENDAR -> {
                val label = current?.takeIf { isBeyondStrip }
                    ?.let { RegistryCatalog.dateBoardCalendarLabel(formatShortBoardDay(it, locale), languageTag) }
                    ?: row.label
                BoardRow(
                    label = label,
                    enabled = enabled,
                    icon = { CalendarSmallGlyph(tint = mutedInk, size = 15.dp) },
                    onClick = { showsCalendar = !showsCalendar },
                )
                if (showsCalendar) MonthCalendar(current, enabled, onSelect)
            }
            DateBoardRowKinds.TIME -> if (onTimeSlotChange != null) {
                val timeControlsOpen = showTimeControls || startTime != null
                if (!timeControlsOpen) {
                    BoardRow(
                        label = row.label,
                        enabled = enabled,
                        icon = { ClockSmallGlyph(tint = mutedInk, size = 15.dp) },
                        onClick = {
                            showTimeControls = true
                            onTimeSlotChange(TaskTimeSlot.DEFAULT_START_TIME, durationMinutes)
                        },
                    )
                } else {
                    TimeSlotControls(
                        startTime = startTime ?: TaskTimeSlot.DEFAULT_START_TIME,
                        durationMinutes = durationMinutes,
                        languageTag = languageTag,
                        enabled = enabled,
                        inlineTimeEditorOpen = timePickerDialog == null && timeEditorOpen,
                        onOpenTimePicker = { timeEditorOpen = !timeEditorOpen },
                        onCommitInlineTime = { picked ->
                            timeEditorOpen = false
                            onTimeSlotChange(picked, durationMinutes)
                        },
                        onSelectDuration = { presetMinutes ->
                            val next = if (durationMinutes == presetMinutes) null else presetMinutes
                            onTimeSlotChange(startTime ?: TaskTimeSlot.DEFAULT_START_TIME, next)
                        },
                        onClearTime = {
                            showTimeControls = false
                            timeEditorOpen = false
                            onTimeSlotChange(null, null)
                        },
                    )
                }
            }
            DateBoardRowKinds.REPEAT_RULE -> if (onRepeat != null) {
                BoardRow(
                    label = row.label,
                    enabled = enabled,
                    icon = { RepeatSmallGlyph(tint = mutedInk, size = 14.dp) },
                    onClick = onRepeat,
                    value = repeatValue,
                )
            }
            DateBoardRowKinds.CLEAR -> BoardRow(
                label = row.label,
                enabled = enabled,
                icon = { CloseSmallGlyph(tint = mutedInk, size = 14.dp) },
                onClick = onClear,
            )
            else -> Unit
        }
    }
    if (!foldedDrawn) {
        if (previousGroup != DateBoardGroups.REFINE) {
            HorizontalDivider(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 4.dp),
                thickness = 0.5.dp,
                color = dividerColor,
            )
        }
        FoldedBoardRows(folded = folded, enabled = enabled, mutedInk = mutedInk)
    }

    if (timeEditorOpen && timePickerDialog != null && onTimeSlotChange != null) {
        timePickerDialog(
            startTime ?: TaskTimeSlot.DEFAULT_START_TIME,
            { timeEditorOpen = false },
            { picked ->
                timeEditorOpen = false
                onTimeSlotChange(picked, durationMinutes)
            },
        )
    }
}

@Composable
private fun FoldedBoardRows(
    folded: List<FoldedBoardRow>,
    enabled: Boolean,
    mutedInk: Color,
) {
    folded.forEach { row ->
        BoardRow(
            label = row.label,
            enabled = enabled,
            icon = { row.icon(mutedInk) },
            onClick = row.onActivate,
            value = row.value,
            valueColor = row.valueColor,
        )
    }
}

@Composable
private fun BoardRow(
    label: String,
    enabled: Boolean,
    icon: @Composable () -> Unit,
    onClick: () -> Unit,
    value: String? = null,
    valueColor: Color? = null,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.width(22.dp),
        ) {
            icon()
        }
        Spacer(modifier = Modifier.width(10.dp))
        Text(
            text = label,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (value != null) {
            Spacer(modifier = Modifier.width(8.dp))
            Text(
                text = value,
                fontSize = 13.sp,
                lineHeight = 18.sp,
                color = valueColor ?: MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun TimeSlotControls(
    startTime: String,
    durationMinutes: Int?,
    languageTag: String,
    enabled: Boolean,
    inlineTimeEditorOpen: Boolean,
    onOpenTimePicker: () -> Unit,
    onCommitInlineTime: (String) -> Unit,
    onSelectDuration: (Int) -> Unit,
    onClearTime: () -> Unit,
) {
    val accent = MaterialTheme.colorScheme.primary
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant
    val timeCopy = remember(languageTag) {
        val timeObj = (RegistryCatalog.surface(RegistrySurfaceIds.TASK_DATE_BOARD)?.fields?.get("time") as? JsonValue.ObjectValue)?.fields
        fun loc(key: String): String {
            val raw = timeObj?.get(key).stringValue().orEmpty()
            return RegistryCatalog.localizedString(raw, languageTag) ?: raw
        }
        loc("label") to loc("clearTitle")
    }
    val timeLabel = timeCopy.first
    val clearLabel = timeCopy.second
    val setLabel = remember(languageTag) {
        val surface = RegistryCatalog.surface(RegistryTaskDetail.ID)
        val raw = (surface?.fields?.get("controls") as? JsonValue.ObjectValue)
            ?.fields?.get(RegistryTaskDetail.Controls.REMINDER_SET).stringValue().orEmpty()
        RegistryCatalog.localizedString(raw, languageTag) ?: raw
    }
    var timeInput by remember(startTime, inlineTimeEditorOpen) { mutableStateOf(startTime) }
    val parsedInline = remember(timeInput) { parseFlexibleTime(timeInput) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.width(22.dp),
            ) {
                ClockSmallGlyph(tint = accent, size = 15.dp)
            }
            Spacer(modifier = Modifier.width(10.dp))
            Text(
                text = timeLabel,
                fontSize = 15.sp,
                lineHeight = 20.sp,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.weight(1f),
            )
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(accent.copy(alpha = 0.14f))
                    .clickable(enabled = enabled, role = Role.Button, onClick = onOpenTimePicker)
                    .padding(horizontal = 10.dp, vertical = 5.dp),
            ) {
                Text(
                    text = TaskTimeSlot.format(startTime, durationMinutes) ?: startTime,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = accent,
                )
            }
            Spacer(modifier = Modifier.width(10.dp))
            Text(
                text = clearLabel,
                fontSize = 13.sp,
                color = mutedInk,
                modifier = Modifier
                    .clip(RoundedCornerShape(6.dp))
                    .clickable(enabled = enabled, role = Role.Button, onClick = onClearTime)
                    .padding(horizontal = 6.dp, vertical = 4.dp),
            )
        }

        if (inlineTimeEditorOpen) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 32.dp),
            ) {
                OutlinedTextField(
                    value = timeInput,
                    onValueChange = { raw -> timeInput = raw.filter { it.isDigit() || it == ':' }.take(5) },
                    singleLine = true,
                    enabled = enabled,
                    isError = parsedInline == null,
                    placeholder = { Text(TaskTimeSlot.DEFAULT_START_TIME) },
                    modifier = Modifier.weight(1f),
                )
                TextButton(
                    enabled = enabled && parsedInline != null,
                    onClick = { parsedInline?.let(onCommitInlineTime) },
                ) {
                    Text(setLabel)
                }
            }
        }

        Row(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 32.dp),
        ) {
            TaskTimeSlot.quickDurations.forEach { preset ->
                val isSelected = durationMinutes == preset.minutes
                Box(
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(
                            if (isSelected) accent.copy(alpha = 0.16f) else Color.Transparent,
                        )
                        .border(
                            width = 0.75.dp,
                            color = if (isSelected) accent.copy(alpha = 0.50f) else mutedInk.copy(alpha = 0.30f),
                            shape = CircleShape,
                        )
                        .clickable(enabled = enabled, role = Role.Button) { onSelectDuration(preset.minutes) }
                        .padding(horizontal = 11.dp, vertical = 4.dp),
                ) {
                    Text(
                        text = preset.label,
                        fontSize = 12.5.sp,
                        fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                        color = if (isSelected) accent else mutedInk,
                    )
                }
            }
        }
    }
}

private val flexibleTimePattern = Regex("""^(\d{1,2}):(\d{2})$""")

private fun parseFlexibleTime(raw: String): String? {
    val match = flexibleTimePattern.matchEntire(raw.trim()) ?: return null
    val hour = match.groupValues[1].toIntOrNull() ?: return null
    val minute = match.groupValues[2].toIntOrNull() ?: return null
    if (hour !in 0..23 || minute !in 0..59) return null
    return TaskTimeSlot.hhmm(hour, minute).takeIf { TaskTimeSlot.parse(it) != null }
}

@Composable
private fun DayStrip(
    today: LocalDate,
    firstOffset: Long,
    current: LocalDate?,
    locale: Locale,
    todayLabel: String,
    enabled: Boolean,
    onSelect: (LocalDate) -> Unit,
) {
    val accent = MaterialTheme.colorScheme.primary
    val fullDayFormatter = remember(locale) { DateTimeFormatter.ofPattern("EEEE, MMM d", locale) }
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        for (offset in firstOffset until firstOffset + STRIP_DAYS) {
            val day = today.plusDays(offset)
            val isCurrent = day == current
            val ground = when {
                isCurrent -> accent.copy(alpha = 0.16f)
                day.dayOfWeek == DayOfWeek.SATURDAY || day.dayOfWeek == DayOfWeek.SUNDAY ->
                    MaterialTheme.colorScheme.onSurface.copy(alpha = 0.045f)
                else -> Color.Transparent
            }
            val description = fullDayFormatter.format(day)
            Column(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(10.dp))
                    .background(ground)
                    .clickable(enabled = enabled, role = Role.Button) { onSelect(day) }
                    .semantics {
                        contentDescription = description
                        selected = isCurrent
                    }
                    .padding(vertical = 8.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    text = if (offset == 0L) todayLabel else day.dayOfWeek.getDisplayName(TextStyle.SHORT, locale),
                    style = MaterialTheme.typography.labelSmall,
                    color = if (isCurrent) accent else MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.clearAndSetSemantics {},
                )
                Text(
                    text = day.dayOfMonth.toString(),
                    style = MaterialTheme.typography.titleMedium.copy(
                        fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal,
                    ),
                    color = if (isCurrent) accent else MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.clearAndSetSemantics {},
                )
            }
        }
    }
}

/** The month calendar, for a day past the strip. A pick of a day commits it. */
@Composable
@OptIn(ExperimentalMaterial3Api::class)
private fun MonthCalendar(current: LocalDate?, enabled: Boolean, onSelect: (String) -> Unit) {
    val initialMillis = remember(current) { current?.atStartOfDay(ZoneOffset.UTC)?.toInstant()?.toEpochMilli() }
    val datePickerState = rememberDatePickerState(initialSelectedDateMillis = initialMillis)
    val selectedMillis = datePickerState.selectedDateMillis
    LaunchedEffect(selectedMillis) {
        if (enabled && selectedMillis != null && selectedMillis != initialMillis) {
            onSelect(Instant.ofEpochMilli(selectedMillis).atZone(ZoneOffset.UTC).toLocalDate().toString())
        }
    }
    DatePicker(
        state = datePickerState,
        title = null,
        showModeToggle = false,
    )
}

private fun formatShortBoardDay(day: LocalDate, locale: Locale): String =
    DateTimeFormatter.ofPattern("EEE, MMM d", locale).format(day)
