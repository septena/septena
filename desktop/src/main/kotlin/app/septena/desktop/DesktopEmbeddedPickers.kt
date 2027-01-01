package app.septena.desktop

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.RecurrenceRule
import app.septena.core.RegistryCatalog
import app.septena.core.TaskTimeSlot
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.stringValue
import app.septena.ui.FoldedBoardRow
import app.septena.ui.TaskDateBoard
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit

/** Picker id used for the inline expandable History block so opening it folds any open attribute picker. */
internal const val DESKTOP_HISTORY_PICKER_ID: String = RegistryTaskAttributeIds.HISTORY

/**
 * Single-open state machine for embedded attribute pickers on the desktop task page
 * (ADR 0029, `docs/TASK_PAGE_SPEC.md` §3, #1524). At most one picker is open at a time,
 * toggling the open row folds it closed, and Escape closes an open picker before closing the pane.
 */
internal data class DesktopEmbeddedPickerState(
    val openId: String? = null,
) {
    val isOpen: Boolean get() = openId != null

    fun isOpen(id: String): Boolean = openId == id

    fun toggle(id: String): DesktopEmbeddedPickerState =
        copy(openId = if (openId == id) null else id)

    fun open(id: String): DesktopEmbeddedPickerState =
        if (openId == id) this else copy(openId = id)

    fun close(): DesktopEmbeddedPickerState =
        if (openId == null) this else copy(openId = null)

    /** Closes the open embedded picker if one is active; returns `(nextState, consumed)`. */
    fun handleEscape(): Pair<DesktopEmbeddedPickerState, Boolean> =
        if (openId != null) copy(openId = null) to true else this to false
}

/** Embedded When picker under the When attribute row using shared [TaskDateBoard] (#1511, #1524). */
@Composable
internal fun DesktopEmbeddedWhenPicker(
    initialDay: LocalDate?,
    today: LocalDate,
    languageTag: String,
    enabled: Boolean,
    startTime: String?,
    durationMinutes: Int?,
    onSelectDay: (LocalDate) -> Unit,
    onClearDay: () -> Unit,
    onTimeSlotChange: ((String?, Int?) -> Unit)? = null,
    onRepeat: (() -> Unit)? = null,
    repeatValue: String? = null,
    folded: List<FoldedBoardRow> = emptyList(),
) {
    TaskDateBoard(
        attribute = RegistryTaskAttributeIds.WHEN,
        initialDay = initialDay?.toString(),
        today = today,
        languageTag = languageTag,
        enabled = enabled,
        onSelect = { iso ->
            runCatching { LocalDate.parse(iso.take(10)) }.getOrNull()?.let(onSelectDay)
        },
        onClear = onClearDay,
        startTime = startTime,
        durationMinutes = durationMinutes,
        onTimeSlotChange = onTimeSlotChange,
        onRepeat = onRepeat,
        repeatValue = repeatValue,
        folded = folded,
        platform = RegistryPlatformIds.WINDOWS,
    )
}

/** Embedded Deadline picker under the Deadline attribute row using shared [TaskDateBoard] (#1524). */
@Composable
internal fun DesktopEmbeddedDeadlinePicker(
    initialDay: LocalDate?,
    today: LocalDate,
    languageTag: String,
    enabled: Boolean,
    onSelectDay: (LocalDate) -> Unit,
    onClearDay: () -> Unit,
) {
    TaskDateBoard(
        attribute = RegistryTaskAttributeIds.DEADLINE,
        initialDay = initialDay?.toString(),
        today = today,
        languageTag = languageTag,
        enabled = enabled,
        onSelect = { iso ->
            runCatching { LocalDate.parse(iso.take(10)) }.getOrNull()?.let(onSelectDay)
        },
        onClear = onClearDay,
        platform = RegistryPlatformIds.WINDOWS,
    )
}

/** Embedded Reminder picker rendered inline under the Reminder attribute row (#1524). */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun DesktopEmbeddedReminderPicker(
    initialReminderAt: String?,
    initialReminderMode: String?,
    now: Instant,
    languageTag: String,
    enabled: Boolean,
    onSave: (reminderAt: String?, mode: String?) -> Unit,
) {
    fun localized(key: String): String = RegistryCatalog.localizedString(key, languageTag) ?: key
    val detailControls = remember(languageTag) {
        (RegistryCatalog.surface(RegistryTaskDetail.ID)?.get("controls") as? JsonValue.ObjectValue)?.fields.orEmpty()
    }
    fun control(id: String): String = localized(detailControls[id].stringValue().orEmpty())

    val zone = remember { ZoneId.systemDefault() }
    val nowLocal = remember(now) { LocalDateTime.ofInstant(now, zone).truncatedTo(ChronoUnit.MINUTES) }
    val presets = remember(nowLocal) { DesktopReminderTime.presets(nowLocal) }
    val currentLocal = remember(initialReminderAt, initialReminderMode) {
        initialReminderAt?.let { DesktopReminderTime.resolve(it, initialReminderMode, zone) }
            ?.let { LocalDateTime.ofInstant(it, zone) }
    }
    val initialLocal = currentLocal ?: presets.firstOrNull()?.second ?: nowLocal.plusHours(1)

    val dateState = rememberDatePickerState(
        initialSelectedDateMillis = initialLocal.toLocalDate().atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
    )
    var timeText by remember(initialReminderAt) {
        mutableStateOf(TaskTimeSlot.hhmm(initialLocal.hour, initialLocal.minute))
    }
    var fixed by remember(initialReminderAt, initialReminderMode) {
        mutableStateOf(initialReminderMode == RegistryEntityEnums.ReminderMode.FIXED)
    }
    var showCalendar by remember { mutableStateOf(false) }
    val parsedTime = DesktopTimeSlotHelper.parseTimeInput(timeText)
    val selectedDay = dateState.selectedDateMillis
        ?.let { Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate() }
        ?: initialLocal.toLocalDate()
    val calendarRowLabel = remember(languageTag) {
        RegistryCatalog.dateBoardRows(RegistryTaskAttributeIds.WHEN, RegistryPlatformIds.WINDOWS, languageTag)
            .firstOrNull { it.kind == app.septena.core.DateBoardRowKinds.CALENDAR }
            ?.label
            .orEmpty()
    }

    fun commitAt(at: LocalDateTime) {
        val mode = if (fixed) RegistryEntityEnums.ReminderMode.FIXED else RegistryEntityEnums.ReminderMode.FLOATING
        onSave(DesktopReminderTime.wireValue(at, mode, zone), mode)
    }

    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            for ((controlId, presetAt) in presets) {
                FilterChip(
                    selected = false,
                    enabled = enabled,
                    onClick = { commitAt(presetAt) },
                    label = { Text(control(controlId)) },
                )
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedTextField(
                value = timeText,
                onValueChange = { value -> timeText = value.filter { it.isDigit() || it == ':' }.take(5) },
                singleLine = true,
                enabled = enabled,
                isError = parsedTime == null,
                placeholder = { Text(TaskTimeSlot.DEFAULT_START_TIME) },
                modifier = Modifier.weight(1f),
            )
            OutlinedButton(enabled = enabled, onClick = { showCalendar = !showCalendar }) {
                Text(calendarRowLabel.ifEmpty { selectedDay.toString() })
            }
        }
        if (showCalendar) {
            DatePicker(state = dateState, title = null, showModeToggle = false)
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(control(RegistryTaskDetail.Controls.REMINDER_FIXED_TIME_ZONE), style = MaterialTheme.typography.bodyMedium)
            Switch(checked = fixed, onCheckedChange = { fixed = it }, enabled = enabled)
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (initialReminderAt != null) {
                TextButton(enabled = enabled, onClick = { onSave(null, null) }) {
                    Text(control(RegistryTaskDetail.Controls.REMINDER_CLEAR))
                }
            }
            Button(
                enabled = enabled && parsedTime != null,
                onClick = {
                    val hm = TaskTimeSlot.parse(parsedTime) ?: return@Button
                    commitAt(LocalDateTime.of(selectedDay, LocalTime.of(hm.first, hm.second)))
                },
            ) {
                Text(control(RegistryTaskDetail.Controls.REMINDER_SET))
            }
        }
    }
}

/** Embedded Repeat editor rendered inline under the Repeat attribute row (#1524). */
@Composable
internal fun DesktopEmbeddedRepeatPicker(
    original: RecurrenceRule?,
    originallyPaused: Boolean,
    canUseFixed: Boolean,
    languageTag: String,
    enabled: Boolean,
    onSave: (DesktopTaskEdit.Repeat) -> Unit,
) {
    val surface = remember(languageTag) { RegistryCatalog.surface(RegistryTaskDetail.ID) }
    fun localized(value: String): String = RegistryCatalog.localizedString(value, languageTag) ?: value
    fun nested(key: String, id: String): String =
        localized((surface?.get(key) as? JsonValue.ObjectValue)?.get(id).stringValue().orEmpty())
    val units = remember(languageTag) {
        (surface?.get("repeatUnits") as? JsonValue.ArrayValue)?.values.orEmpty()
            .mapNotNull { it as? JsonValue.ObjectValue }
            .associate { it["value"].stringValue().orEmpty() to localized(it["title"].stringValue().orEmpty()) }
    }
    val missedCopy = remember(languageTag) { RegistryCatalog.surface(RegistrySurfaceIds.MISSED_REPEAT)?.fields.orEmpty() }
    val missedChoices = remember(languageTag) {
        (missedCopy["options"] as? JsonValue.ArrayValue)?.values.orEmpty()
            .mapNotNull { value ->
                val fields = (value as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
                val id = fields["id"].stringValue() ?: return@mapNotNull null
                val title = fields["title"].stringValue() ?: return@mapNotNull null
                id to localized(title)
            }
    }

    val base = original ?: RecurrenceRule(RegistryEntityEnums.RecurrenceUnit.WEEK)
    var unit by remember(original) { mutableStateOf(base.unit) }
    var interval by remember(original) { mutableStateOf(base.interval.toString()) }
    var afterCompletion by remember(original) { mutableStateOf(base.afterCompletion) }
    var missed by remember(original) { mutableStateOf(base.missed ?: RegistryEntityEnums.RecurrenceMissed.KEEP_ONE_OPEN) }
    var paused by remember(original, originallyPaused) { mutableStateOf(originallyPaused) }
    var unitMenuOpen by remember { mutableStateOf(false) }
    var missedMenuOpen by remember { mutableStateOf(false) }
    val intervalValue = interval.toIntOrNull()?.takeIf { it in 1..99 }

    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                value = interval,
                onValueChange = { interval = it.filter(Char::isDigit).take(2) },
                label = { Text(nested("fields", RegistryTaskDetail.Fields.INTERVAL)) },
                modifier = Modifier.weight(1f),
                singleLine = true,
                enabled = enabled,
            )
            Column {
                OutlinedButton(enabled = enabled, onClick = { unitMenuOpen = true }) { Text(units[unit].orEmpty()) }
                DropdownMenu(expanded = unitMenuOpen, onDismissRequest = { unitMenuOpen = false }) {
                    for ((value, label) in units) {
                        DropdownMenuItem(text = { Text(label) }, onClick = {
                            unit = value
                            unitMenuOpen = false
                        })
                    }
                }
            }
        }
        EmbeddedToggleRow(
            label = nested("fields", RegistryTaskDetail.Fields.AFTER_COMPLETION),
            value = afterCompletion,
            enabled = enabled,
            onChange = { afterCompletion = it },
        )
        if (!afterCompletion && !canUseFixed) {
            Text(
                nested("controls", RegistryTaskDetail.Controls.NO_SCHEDULE_FOR_FIXED),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (!afterCompletion && canUseFixed && missedChoices.isNotEmpty()) {
            val missedLabel = localized(missedCopy["label"].stringValue().orEmpty())
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(missedLabel, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                Column {
                    TextButton(enabled = enabled, onClick = { missedMenuOpen = true }) {
                        Text(missedChoices.firstOrNull { it.first == missed }?.second.orEmpty())
                    }
                    DropdownMenu(expanded = missedMenuOpen, onDismissRequest = { missedMenuOpen = false }) {
                        for ((id, title) in missedChoices) {
                            DropdownMenuItem(text = { Text(title) }, onClick = {
                                missed = id
                                missedMenuOpen = false
                            })
                        }
                    }
                }
            }
        }
        EmbeddedToggleRow(
            label = RegistryCatalog.actionTitle(
                RegistryActionIds.TASK_PAUSE_RESUME_REPEAT,
                field = if (paused) "activeTitle" else "title",
                languageTag = languageTag,
            ).orEmpty(),
            value = paused,
            enabled = enabled,
            onChange = { paused = it },
        )
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (original != null) {
                TextButton(enabled = enabled, onClick = { onSave(DesktopTaskEdit.Repeat(null, false)) }) {
                    Text(localized("Remove"))
                }
            }
            Button(
                enabled = enabled && intervalValue != null && (afterCompletion || canUseFixed),
                onClick = {
                    if (intervalValue != null) {
                        onSave(
                            DesktopTaskEdit.Repeat(
                                base.copy(
                                    unit = unit,
                                    interval = intervalValue,
                                    afterCompletion = afterCompletion,
                                    missed = if (afterCompletion) null else missed,
                                ),
                                paused,
                            ),
                        )
                    }
                },
            ) {
                Text(localized("Save"))
            }
        }
    }
}

@Composable
private fun EmbeddedToggleRow(label: String, value: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .toggleable(value, enabled = enabled, role = Role.Checkbox, onValueChange = onChange),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(checked = value, enabled = enabled, onCheckedChange = null)
        Text(label, style = MaterialTheme.typography.bodyMedium)
    }
}

/** Embedded Tags picker rendered inline under the Tags attribute row (#1524). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DesktopEmbeddedTagsPicker(
    availableTags: List<DesktopTag>,
    selectedTagIds: List<String>,
    languageTag: String,
    enabled: Boolean,
    onToggleTag: ((String, Boolean) -> Unit)?,
    onCreateAndAssignTag: ((String) -> Unit)?,
) {
    val labels = remember(languageTag) { desktopTagPickerLabels(languageTag) }
    var filter by remember { mutableStateOf("") }
    val trimmed = filter.trim()
    val filtered = availableTags.filter { trimmed.isEmpty() || it.name.contains(trimmed, ignoreCase = true) }
    val exactMatch = availableTags.any { it.name.equals(trimmed, ignoreCase = true) }
    val canCreate = enabled && onCreateAndAssignTag != null && trimmed.isNotEmpty() && !exactMatch && DesktopTags.canAddMore(selectedTagIds)

    fun submitCreate() {
        if (!canCreate) return
        onCreateAndAssignTag?.invoke(trimmed)
        filter = ""
    }

    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        OutlinedTextField(
            value = filter,
            onValueChange = { filter = it.take(DesktopTags.nameMaxLength) },
            singleLine = true,
            enabled = enabled,
            label = { Text(labels.filterPlaceholder) },
            modifier = Modifier
                .fillMaxWidth()
                .onPreviewKeyEvent { event ->
                    if (event.type == KeyEventType.KeyDown && event.key == Key.Enter) {
                        submitCreate()
                        true
                    } else false
                },
        )
        if (filtered.isNotEmpty()) {
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                for (tag in filtered) {
                    val selected = tag.id in selectedTagIds
                    FilterChip(
                        selected = selected,
                        enabled = enabled && onToggleTag != null && (selected || DesktopTags.canAddMore(selectedTagIds)),
                        onClick = { onToggleTag?.invoke(tag.id, !selected) },
                        label = { Text(tag.name) },
                    )
                }
            }
        } else if (availableTags.isEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(labels.emptyTitle, style = MaterialTheme.typography.bodyMedium)
                Text(
                    labels.emptyDetail,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        if (canCreate) {
            OutlinedButton(onClick = ::submitCreate, enabled = enabled) {
                Text(labels.addTitle)
            }
        }
    }
}
