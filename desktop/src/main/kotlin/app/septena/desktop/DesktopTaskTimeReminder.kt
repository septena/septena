package app.septena.desktop

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DatePicker
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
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
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.TaskProvenance
import app.septena.core.TaskRecord
import app.septena.core.TaskReminderRules
import app.septena.core.TaskStatus
import app.septena.core.TaskTimeSlot
import app.septena.core.WireTimestamp
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntities
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.ui.formatShortLocalDay
import app.septena.ui.waitingField
import app.septena.ui.waitingLabel
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.time.temporal.ChronoUnit
import java.util.Locale

internal sealed interface TimeSlotValidation {
    data class Valid(val startTime: String?, val durationMinutes: Int?) : TimeSlotValidation
    data object InvalidTime : TimeSlotValidation
    data object InvalidDuration : TimeSlotValidation
    data object DurationWithoutStartTime : TimeSlotValidation
}

/** Validation and formatting helpers for task start time & duration. */
internal object DesktopTimeSlotHelper {
    val minDurationMinutes: Int = RegistryEntities.all[RegistryEntityNames.TASK]
        ?.columns?.get(RegistryEntityFields.Task.DURATION_MINUTES)?.min?.toInt() ?: 5
    val maxDurationMinutes: Int = RegistryEntities.all[RegistryEntityNames.TASK]
        ?.columns?.get(RegistryEntityFields.Task.DURATION_MINUTES)?.max?.toInt() ?: 1440

    private val flexibleTime = Regex("""^(\d{1,2}):(\d{2})$""")

    /** Parses `"HH:mm"` or `"H:mm"` into canonical 24-hour `"HH:MM"`, or null when invalid. */
    fun parseTimeInput(raw: String?): String? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        val match = flexibleTime.matchEntire(trimmed) ?: return null
        val hour = match.groupValues[1].toIntOrNull() ?: return null
        val minute = match.groupValues[2].toIntOrNull() ?: return null
        if (hour !in 0..23 || minute !in 0..59) return null
        val canonical = TaskTimeSlot.hhmm(hour, minute)
        return canonical.takeIf { TaskTimeSlot.parse(it) != null }
    }

    /** Parses duration minutes in [minDurationMinutes]..[maxDurationMinutes], or null when invalid. */
    fun parseDurationMinutes(raw: String?): Int? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        val minutes = trimmed.toIntOrNull() ?: return null
        return minutes.takeIf { it in minDurationMinutes..maxDurationMinutes }
    }

    fun validate(startTimeText: String, durationText: String): TimeSlotValidation {
        val timeTrimmed = startTimeText.trim()
        val durationTrimmed = durationText.trim()
        val parsedTime = if (timeTrimmed.isEmpty()) null else {
            parseTimeInput(timeTrimmed) ?: return TimeSlotValidation.InvalidTime
        }
        val parsedDuration = if (durationTrimmed.isEmpty()) null else {
            parseDurationMinutes(durationTrimmed) ?: return TimeSlotValidation.InvalidDuration
        }
        if (parsedTime == null && parsedDuration != null) {
            return TimeSlotValidation.DurationWithoutStartTime
        }
        return TimeSlotValidation.Valid(parsedTime, parsedDuration)
    }

    fun format(task: TaskRecord): String? {
        val start = task.fields[RegistryEntityFields.Task.START_TIME].stringValue()
        val duration = task.fields[RegistryEntityFields.Task.DURATION_MINUTES].longValue()?.toInt()
        return TaskTimeSlot.format(start, duration)
    }
}

/** Wire formatting, resolution, and arming rules for timed task reminders. */
internal object DesktopReminderTime {
    private val floatingFormat = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm")

    fun resolve(reminderAt: String, mode: String?, zone: ZoneId = ZoneId.systemDefault()): Instant? {
        if (mode == RegistryEntityEnums.ReminderMode.FIXED) {
            return runCatching { Instant.parse(reminderAt) }.getOrNull()
        }
        return runCatching { LocalDateTime.parse(reminderAt.take(16), floatingFormat).atZone(zone).toInstant() }
            .getOrNull()
            ?: runCatching { Instant.parse(reminderAt) }.getOrNull()
    }

    fun wireValue(at: LocalDateTime, mode: String, zone: ZoneId = ZoneId.systemDefault()): String =
        if (mode == RegistryEntityEnums.ReminderMode.FIXED) {
            WireTimestamp.format(at.withSecond(0).withNano(0).atZone(zone).toInstant())
        } else {
            floatingFormat.format(at)
        }

    fun isArmed(task: TaskRecord): Boolean {
        val f = task.fields
        return TaskReminderRules.shouldArm(
            status = task.status.wireValue,
            isDeleted = task.deletedAt != null,
            isHeading = f[RegistryEntityFields.Task.KIND].stringValue() == RegistryEntityEnums.TaskKind.HEADING,
            isUnratifiedProposal = TaskProvenance.isProposal(
                f[RegistryEntityFields.Task.SOURCE].stringValue(),
                f[RegistryEntityFields.Task.ACKNOWLEDGED_AT].stringValue(),
            ),
            reminderAt = f[RegistryEntityFields.Task.REMINDER_AT].stringValue(),
            reminderDismissedAt = f[RegistryEntityFields.Task.REMINDER_DISMISSED_AT].stringValue(),
        )
    }

    fun presets(now: LocalDateTime): List<Pair<String, LocalDateTime>> = buildList {
        add(RegistryTaskDetail.Controls.REMINDER_IN_ONE_HOUR to now.plusHours(1))
        val tonight = now.toLocalDate().atTime(18, 0)
        if (tonight.isAfter(now.plusMinutes(15))) {
            add(RegistryTaskDetail.Controls.REMINDER_TONIGHT to tonight)
        }
        add(RegistryTaskDetail.Controls.REMINDER_TOMORROW to now.toLocalDate().plusDays(1).atTime(9, 0))
    }

    fun format(
        reminderAt: String?,
        reminderMode: String?,
        snoozedUntil: String?,
        today: LocalDate,
        languageTag: String,
        zone: ZoneId = ZoneId.systemDefault(),
    ): String? {
        val raw = reminderAt ?: return null
        val fire = snoozedUntil?.let { runCatching { Instant.parse(it) }.getOrNull() }
            ?: resolve(raw, reminderMode, zone)
            ?: return raw
        val local = fire.atZone(zone)
        val locale = Locale.forLanguageTag(languageTag)
        return if (local.toLocalDate() == today) {
            DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale).format(local)
        } else {
            DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).withLocale(locale).format(local)
        }
    }
}

/** Waiting-on formatting and limits from the registry. */
internal object DesktopWaiting {
    val nameMaxLength: Int = RegistryEntities.all[RegistryEntityNames.TASK]
        ?.columns?.get(RegistryEntityFields.Task.WAITING_ON)?.max?.toInt() ?: 80

    fun defaultCheckBackDays(): Long =
        RegistryCatalog.surface(RegistrySurfaceIds.WAITING)?.fields?.get("defaultCheckBackDays").longValue() ?: 7L

    fun waitingOn(task: TaskRecord): String? =
        task.fields[RegistryEntityFields.Task.WAITING_ON].stringValue()?.trim()?.takeIf(String::isNotEmpty)

    fun waitingSince(task: TaskRecord): String? =
        task.fields[RegistryEntityFields.Task.WAITING_SINCE].stringValue()

    fun formatLabel(task: TaskRecord, today: LocalDate, languageTag: String): String? {
        if (task.deletedAt != null || task.status != TaskStatus.OPEN) return null
        val name = waitingOn(task) ?: return null
        return waitingLabel(name, waitingSince(task), today, languageTag)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DesktopTimeSlotDialog(
    initialStartTime: String?,
    initialDurationMinutes: Int?,
    languageTag: String,
    enabled: Boolean,
    error: String?,
    onBack: () -> Unit,
    onSave: (startTime: String?, durationMinutes: Int?, timeZone: String?) -> Unit,
) {
    fun localized(key: String): String = RegistryCatalog.localizedString(key, languageTag) ?: key
    val detailControls = remember(languageTag) {
        (RegistryCatalog.surface(RegistryTaskDetail.ID)?.get("controls") as? JsonValue.ObjectValue)?.fields.orEmpty()
    }
    fun control(id: String): String = localized(detailControls[id].stringValue().orEmpty())

    val doing = remember(languageTag) {
        RegistryCatalog.surface(RegistrySurfaceIds.DOING)?.fields.orEmpty()
    }
    val lengthObj = ((doing["screen"] as? JsonValue.ObjectValue)?.fields?.get("length") as? JsonValue.ObjectValue)?.fields.orEmpty()
    val lengthTitle = remember(languageTag) { localized(lengthObj["title"].stringValue().orEmpty()) }
    val noLengthTitle = remember(languageTag) {
        localized((lengthObj["noneTitle"] as? JsonValue.ObjectValue)?.fields?.get("title").stringValue().orEmpty())
    }
    val timeBoardTitle = remember(languageTag) {
        RegistryCatalog.dateBoardRows(RegistryTaskAttributeIds.WHEN, RegistryPlatformIds.WINDOWS, languageTag)
            .firstOrNull { it.kind == app.septena.core.DateBoardRowKinds.TIME }
            ?.label
            .orEmpty()
    }
    val saveLabel = remember(languageTag) { localized("Save") }
    val clearLabel = remember(languageTag) { localized("Clear") }
    val cancelLabel = remember(languageTag) { control(RegistryTaskDetail.Controls.CANCEL) }
    val invalidLabel = remember(languageTag) { control(RegistryTaskDetail.Controls.SAVE_ERROR) }

    var startTimeText by remember(initialStartTime) {
        mutableStateOf(initialStartTime ?: TaskTimeSlot.DEFAULT_START_TIME)
    }
    var durationText by remember(initialDurationMinutes) {
        mutableStateOf(initialDurationMinutes?.toString().orEmpty())
    }
    val validation = DesktopTimeSlotHelper.validate(startTimeText, durationText)
    val selectedPreset = DesktopTimeSlotHelper.parseDurationMinutes(durationText)

    AlertDialog(
        modifier = Modifier.onPreviewKeyEvent { event ->
            if (enabled && event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                onBack()
                true
            } else false
        },
        onDismissRequest = { if (enabled) onBack() },
        title = { Text(timeBoardTitle) },
        text = {
            Column(
                modifier = Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedTextField(
                    value = startTimeText,
                    onValueChange = { value ->
                        startTimeText = value.filter { it.isDigit() || it == ':' }.take(5)
                    },
                    singleLine = true,
                    enabled = enabled,
                    isError = validation == TimeSlotValidation.InvalidTime || validation == TimeSlotValidation.DurationWithoutStartTime,
                    placeholder = { Text(TaskTimeSlot.DEFAULT_START_TIME) },
                    modifier = Modifier.fillMaxWidth(),
                )
                Text(lengthTitle, style = MaterialTheme.typography.labelLarge)
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    FilterChip(
                        selected = durationText.isBlank(),
                        enabled = enabled,
                        onClick = { durationText = "" },
                        label = { Text(noLengthTitle) },
                    )
                    for (preset in TaskTimeSlot.quickDurations) {
                        FilterChip(
                            selected = selectedPreset == preset.minutes,
                            enabled = enabled,
                            onClick = {
                                durationText = if (selectedPreset == preset.minutes) "" else preset.minutes.toString()
                            },
                            label = { Text(preset.label) },
                        )
                    }
                }
                OutlinedTextField(
                    value = durationText,
                    onValueChange = { value -> durationText = value.filter(Char::isDigit).take(4) },
                    singleLine = true,
                    enabled = enabled,
                    isError = validation == TimeSlotValidation.InvalidDuration,
                    label = { Text(lengthTitle) },
                    modifier = Modifier.fillMaxWidth(),
                )
                if (initialStartTime != null) {
                    TextButton(enabled = enabled, onClick = { onSave(null, null, null) }) {
                        Text(clearLabel)
                    }
                }
                if (validation !is TimeSlotValidation.Valid) {
                    Text(invalidLabel, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            Button(
                enabled = enabled && validation is TimeSlotValidation.Valid,
                onClick = {
                    if (validation is TimeSlotValidation.Valid) {
                        val zone = validation.startTime?.let { ZoneId.systemDefault().id }
                        onSave(validation.startTime, validation.durationMinutes, zone)
                    }
                },
            ) { Text(saveLabel) }
        },
        dismissButton = {
            TextButton(enabled = enabled, onClick = onBack) { Text(cancelLabel) }
        },
    )
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun DesktopReminderDialog(
    initialReminderAt: String?,
    initialReminderMode: String?,
    now: Instant,
    languageTag: String,
    enabled: Boolean,
    error: String?,
    onBack: () -> Unit,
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
    val parsedTime = DesktopTimeSlotHelper.parseTimeInput(timeText)
    val selectedDay = dateState.selectedDateMillis
        ?.let { Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate() }
        ?: initialLocal.toLocalDate()

    fun commitAt(at: LocalDateTime) {
        val mode = if (fixed) RegistryEntityEnums.ReminderMode.FIXED else RegistryEntityEnums.ReminderMode.FLOATING
        onSave(DesktopReminderTime.wireValue(at, mode, zone), mode)
    }

    AlertDialog(
        modifier = Modifier.onPreviewKeyEvent { event ->
            if (enabled && event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                onBack()
                true
            } else false
        },
        onDismissRequest = { if (enabled) onBack() },
        title = { Text(control(RegistryTaskDetail.Controls.REMINDER_REMIND_AT)) },
        text = {
            Column(
                modifier = Modifier.heightIn(max = 520.dp).verticalScroll(rememberScrollState()),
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
                DatePicker(state = dateState, title = null)
                OutlinedTextField(
                    value = timeText,
                    onValueChange = { value -> timeText = value.filter { it.isDigit() || it == ':' }.take(5) },
                    singleLine = true,
                    enabled = enabled,
                    isError = parsedTime == null,
                    placeholder = { Text(TaskTimeSlot.DEFAULT_START_TIME) },
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(control(RegistryTaskDetail.Controls.REMINDER_FIXED_TIME_ZONE))
                    Switch(checked = fixed, onCheckedChange = { fixed = it }, enabled = enabled)
                }
                if (initialReminderAt != null) {
                    TextButton(enabled = enabled, onClick = { onSave(null, null) }) {
                        Text(control(RegistryTaskDetail.Controls.REMINDER_CLEAR))
                    }
                }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            Button(
                enabled = enabled && parsedTime != null,
                onClick = {
                    val hm = TaskTimeSlot.parse(parsedTime) ?: return@Button
                    commitAt(LocalDateTime.of(selectedDay, LocalTime.of(hm.first, hm.second)))
                },
            ) { Text(control(RegistryTaskDetail.Controls.REMINDER_SET)) }
        },
        dismissButton = {
            TextButton(enabled = enabled, onClick = onBack) {
                Text(control(RegistryTaskDetail.Controls.CANCEL))
            }
        },
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DesktopWaitingDialog(
    initialName: String,
    initialWhen: String?,
    today: LocalDate,
    languageTag: String,
    enabled: Boolean,
    error: String?,
    onBack: () -> Unit,
    onSave: (name: String, checkBackDay: LocalDate?) -> Unit,
    onGotItBack: (() -> Unit)? = null,
) {
    val title = remember(languageTag) { waitingField("sheet.title", languageTag) }
    val placeholder = remember(languageTag) { waitingField("sheet.placeholder", languageTag) }
    val confirmTitle = remember(languageTag) { waitingField("sheet.confirmTitle", languageTag) }
    val checkBackTitle = remember(languageTag) { waitingField("sheet.checkBack.title", languageTag) }
    val noCheckBackTitle = remember(languageTag) { waitingField("sheet.noCheckBack.title", languageTag) }
    val gotItBackTitle = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.TASK_GOT_IT_BACK, languageTag = languageTag).orEmpty()
    }
    val cancelTitle = remember(languageTag) {
        val controls = (RegistryCatalog.surface(RegistryTaskDetail.ID)?.get("controls") as? JsonValue.ObjectValue)?.fields.orEmpty()
        val raw = controls[RegistryTaskDetail.Controls.CANCEL].stringValue().orEmpty()
        RegistryCatalog.localizedString(raw, languageTag) ?: raw
    }
    val todayLabel = remember(languageTag) {
        RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag).orEmpty()
    }
    val tomorrowLabel = remember(languageTag) { RegistryCatalog.tomorrowLabel(languageTag) }

    var name by remember(initialName) { mutableStateOf(initialName) }
    var checkBack by remember(today, initialWhen) {
        mutableStateOf<LocalDate?>(
            initialWhen?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() }
                ?: today.plusDays(DesktopWaiting.defaultCheckBackDays()),
        )
    }
    var calendarOpen by remember { mutableStateOf(false) }

    AlertDialog(
        modifier = Modifier.onPreviewKeyEvent { event ->
            if (enabled && event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                onBack()
                true
            } else false
        },
        onDismissRequest = { if (enabled) onBack() },
        title = { Text(title) },
        text = {
            Column(
                modifier = Modifier.heightIn(max = 500.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it.take(DesktopWaiting.nameMaxLength) },
                    label = { Text(placeholder) },
                    singleLine = true,
                    enabled = enabled,
                    modifier = Modifier.fillMaxWidth(),
                )
                Text(checkBackTitle, style = MaterialTheme.typography.titleSmall)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    val day = checkBack
                    FilterChip(
                        selected = day != null,
                        enabled = enabled,
                        onClick = {
                            if (day == null) {
                                checkBack = today.plusDays(DesktopWaiting.defaultCheckBackDays())
                            } else {
                                calendarOpen = !calendarOpen
                            }
                        },
                        label = {
                            Text(
                                formatShortLocalDay(
                                    day ?: today.plusDays(DesktopWaiting.defaultCheckBackDays()),
                                    today,
                                    todayLabel,
                                    tomorrowLabel,
                                    languageTag,
                                ),
                            )
                        },
                    )
                    FilterChip(
                        selected = day == null,
                        enabled = enabled,
                        onClick = {
                            checkBack = null
                            calendarOpen = false
                        },
                        label = { Text(noCheckBackTitle) },
                    )
                }
                if (calendarOpen) {
                    val initialMillis = (checkBack ?: today.plusDays(DesktopWaiting.defaultCheckBackDays()))
                        .atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
                    val dateState = rememberDatePickerState(initialSelectedDateMillis = initialMillis)
                    val picked = dateState.selectedDateMillis
                    LaunchedEffect(picked) {
                        if (picked != null) {
                            checkBack = Instant.ofEpochMilli(picked).atZone(ZoneOffset.UTC).toLocalDate()
                        }
                    }
                    DatePicker(state = dateState, title = null)
                }
                if (initialName.isNotBlank() && onGotItBack != null) {
                    TextButton(enabled = enabled, onClick = onGotItBack) {
                        Text(gotItBackTitle)
                    }
                }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            Button(
                enabled = enabled && name.isNotBlank(),
                onClick = { onSave(name.trim(), checkBack) },
            ) { Text(confirmTitle) }
        },
        dismissButton = {
            TextButton(enabled = enabled, onClick = onBack) { Text(cancelTitle) }
        },
    )
}
