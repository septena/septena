package app.septena.desktop

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.SyncRecord
import app.septena.core.SyncedSettings
import app.septena.core.SyncedSettingsMutator
import app.septena.core.TaskFadeRules
import app.septena.core.TaskMutator
import app.septena.core.TaskRecord
import app.septena.core.TaskSnapshot
import app.septena.core.TaskStore
import app.septena.core.TaskUndoHistory
import app.septena.core.WireTimestamp
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryNoticeIds
import app.septena.core.generated.RegistryRules
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.stringValue
import app.septena.ui.CheckmarkGlyph
import java.time.DayOfWeek
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import kotlin.math.max

/** One faded task row shown in [DesktopFadeSweepDialog] (`docs/TASK_FADE_SPEC.md` §5). */
internal data class DesktopFadeSweepItem(
    val id: String,
    val title: String,
    val reason: String,
    val fadedAt: Instant?,
)

/** Localized copy for the weekly sweep notice (`surfaces.json` `notices.items[weeklySweep]`). */
internal data class DesktopFadeSweepNoticeCopy(
    val title: String,
    val detail: String,
    val reviewLabel: String,
    val dismissLabel: String,
)

/**
 * Pure date, filtering, and copy rules for the weekly faded sweep matching Android `TaskFadeSweep.kt`.
 */
internal object DesktopFadeSweepRules {
    /** Apple `Calendar.weekday` (1 = Sunday..7 = Saturday) mapped to [DayOfWeek]. */
    fun sweepDayOfWeek(appleWeekday: Int = RegistryRules.FADE_SWEEP_WEEKDAY.toInt()): DayOfWeek = when (appleWeekday) {
        1 -> DayOfWeek.SUNDAY
        2 -> DayOfWeek.MONDAY
        3 -> DayOfWeek.TUESDAY
        4 -> DayOfWeek.WEDNESDAY
        5 -> DayOfWeek.THURSDAY
        6 -> DayOfWeek.FRIDAY
        7 -> DayOfWeek.SATURDAY
        else -> DayOfWeek.SUNDAY
    }

    /** Most recent sweep weekday on or before [now]'s local date. */
    fun mostRecentSweepAnchor(
        now: Instant,
        zoneId: ZoneId = ZoneId.systemDefault(),
        sweepWeekday: Int = RegistryRules.FADE_SWEEP_WEEKDAY.toInt(),
    ): LocalDate {
        val today = now.atZone(zoneId).toLocalDate()
        val target = sweepDayOfWeek(sweepWeekday)
        val delta = (today.dayOfWeek.value - target.value + 7) % 7
        return today.minusDays(delta.toLong())
    }

    /** Whether a faded task belongs to the current sweep (faded since [lastSweepAt]). */
    fun isInCurrentSweep(fadedAt: Instant?, lastSweepAt: Instant?): Boolean {
        if (fadedAt == null) return false
        if (lastSweepAt == null) return true
        return fadedAt.isAfter(lastSweepAt)
    }

    /**
     * Whether the weekly sweep banner is due on Today: on sweep day, not yet swept or dismissed
     * this week, with at least one task faded since [lastSweepAt].
     */
    fun isSweepDue(
        now: Instant,
        lastSweepAt: Instant?,
        dismissedWeek: LocalDate?,
        fadedDates: List<Instant>,
        zoneId: ZoneId = ZoneId.systemDefault(),
        sweepWeekday: Int = RegistryRules.FADE_SWEEP_WEEKDAY.toInt(),
    ): Boolean {
        val today = now.atZone(zoneId).toLocalDate()
        val anchor = mostRecentSweepAnchor(now, zoneId, sweepWeekday)
        if (today != anchor) return false
        val anchorInstant = anchor.atStartOfDay(zoneId).toInstant()
        if (lastSweepAt != null && !lastSweepAt.isBefore(anchorInstant)) return false
        if (dismissedWeek != null && !dismissedWeek.isBefore(anchor)) return false
        return fadedDates.any { isInCurrentSweep(it, lastSweepAt) }
    }

    /** Plain-language one-line reason shown under a faded task in the sweep dialog. */
    fun sweepReason(
        touchedAt: Instant?,
        createdAt: Instant?,
        created: String?,
        listName: String?,
        scheduled: String?,
        now: Instant,
        inboxLabel: String = RegistryCatalog.destinationTitle(RegistryDestinationIds.INBOX).orEmpty(),
        languageTag: String = "en",
        zoneId: ZoneId = ZoneId.systemDefault(),
    ): String {
        val parts = mutableListOf<String>()
        val clock = touchedAt
            ?: createdAt
            ?: created?.take(10)?.let { runCatching { LocalDate.parse(it).atStartOfDay(zoneId).toInstant() }.getOrNull() }
        if (clock != null) {
            val days = max(RegistryRules.FADE_WINDOW_DAYS.toInt(), Duration.between(clock, now).toDays().toInt())
            val fmt = fadeSweepSurfaceText("daysWithoutActivity", languageTag)
            if (fmt.isNotBlank()) parts += fmt.replace("{days}", days.toString())
        }
        parts += fadeSweepSurfaceText(if (!scheduled.isNullOrBlank()) "pastDate" else "noDate", languageTag)
        parts += listName?.takeIf(String::isNotBlank) ?: inboxLabel
        return parts.filter(String::isNotBlank).joinToString(" · ")
    }

    /** Collects open, non-deleted, non-heading faded tasks into sorted [DesktopFadeSweepItem]s. */
    fun collectFadedItems(
        records: Iterable<SyncRecord>,
        places: DesktopPlaces,
        now: Instant,
        languageTag: String = "en",
        zoneId: ZoneId = ZoneId.systemDefault(),
    ): List<DesktopFadeSweepItem> {
        val inboxLabel = RegistryCatalog.destinationTitle(RegistryDestinationIds.INBOX, languageTag).orEmpty()
        return records.asSequence()
            .mapNotNull { record ->
                if (record.deletedAt != null) return@mapNotNull null
                val snapshot = TaskSnapshot.from(record)
                if (snapshot.isHeading || snapshot.status != RegistryEntityEnums.TaskStatus.OPEN) return@mapNotNull null
                val fadedAtRaw = snapshot.fadedAt
                if (!TaskFadeRules.isFaded(fadedAtRaw)) return@mapNotNull null

                val listName = snapshot.project?.let { places.place(DesktopLocation.Project(it))?.title }
                    ?: snapshot.area?.let { places.place(DesktopLocation.Area(it))?.title }
                val fadedAt = parseInstant(fadedAtRaw)
                val touchedAt = parseInstant(snapshot.touchedAt)
                val createdAt = parseInstant(snapshot.createdAt)
                val reason = sweepReason(
                    touchedAt = touchedAt,
                    createdAt = createdAt,
                    created = snapshot.created,
                    listName = listName,
                    scheduled = snapshot.scheduled,
                    now = now,
                    inboxLabel = inboxLabel,
                    languageTag = languageTag,
                    zoneId = zoneId,
                )
                DesktopFadeSweepItem(
                    id = snapshot.id,
                    title = snapshot.title,
                    reason = reason,
                    fadedAt = fadedAt,
                )
            }
            .sortedWith(compareBy<DesktopFadeSweepItem>({ it.fadedAt ?: Instant.MAX }, { it.title.lowercase() }))
            .toList()
    }

    /** Filters [items] to only those faded since [lastSweepAt]. */
    fun currentSweepItems(items: List<DesktopFadeSweepItem>, lastSweepAt: Instant?): List<DesktopFadeSweepItem> =
        items.filter { isInCurrentSweep(it.fadedAt, lastSweepAt) }

    fun weeklyNoticeCopy(count: Int, languageTag: String): DesktopFadeSweepNoticeCopy {
        val notices = RegistryCatalog.document("surfaces").fields["notices"] as? JsonValue.ObjectValue
        val items = (notices?.fields?.get("items") as? JsonValue.ArrayValue)?.values.orEmpty()
        val entry = items.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == RegistryNoticeIds.WEEKLY_SWEEP }
            as? JsonValue.ObjectValue
        val fields = entry?.fields.orEmpty()
        val rawTitle = when (val title = fields["title"]) {
            is JsonValue.StringValue -> title.value
            is JsonValue.ObjectValue -> {
                val key = if (count == 1) "one" else "other"
                title.fields[key].stringValue() ?: title.fields["other"].stringValue()
            }
            else -> null
        }
        val dismissRaw = notices?.fields?.get("dismissTitle").stringValue()
        return DesktopFadeSweepNoticeCopy(
            title = fadeLocalized(rawTitle, languageTag).replace("{count}", count.toString()),
            detail = fadeLocalized(fields["detail"].stringValue(), languageTag).replace("{count}", count.toString()),
            reviewLabel = fadeLocalized(fields["primaryTitle"].stringValue(), languageTag),
            dismissLabel = fadeLocalized(dismissRaw, languageTag),
        )
    }

    private fun parseInstant(raw: String?): Instant? = raw?.let {
        runCatching { Instant.parse(it) }.getOrNull()
            ?: runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull()
    }
}

/**
 * Persistence and batch mutations for the Weekly Faded Sweep.
 */
internal object DesktopFadeSweepMutator {
    suspend fun lastSweepAt(settings: SyncedSettings): Instant? =
        settings.rawValue(RegistrySettingKeys.FADE_SWEPT_AT).stringValue()
            ?.let { runCatching { Instant.parse(it) }.getOrNull() }

    suspend fun markSweepCompleted(settingsMutator: SyncedSettingsMutator, at: Instant) {
        settingsMutator.set(RegistrySettingKeys.FADE_SWEPT_AT, JsonValue.StringValue(WireTimestamp.format(at)))
    }

    suspend fun dismissedSweepWeek(settings: SyncedSettings): LocalDate? =
        settings.rawValue(RegistrySettingKeys.FADE_SWEEP_DISMISSED_ON).stringValue()
            ?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

    suspend fun dismissSweepForCurrentWeek(
        settingsMutator: SyncedSettingsMutator,
        now: Instant,
        zoneId: ZoneId = ZoneId.systemDefault(),
    ) {
        val anchor = DesktopFadeSweepRules.mostRecentSweepAnchor(now, zoneId).toString()
        settingsMutator.set(RegistrySettingKeys.FADE_SWEEP_DISMISSED_ON, JsonValue.StringValue(anchor))
    }

    /** Keeps one faded task (`TASK_KEEP_FADED`), recording an undo step when [undo] is supplied. */
    suspend fun keep(
        id: String,
        store: TaskStore,
        mutator: TaskMutator,
        undo: TaskUndoHistory? = null,
    ): TaskRecord? {
        val before = store.record(RegistryEntityNames.TASK, id) ?: return null
        val updated = mutator.keepFaded(id) ?: return null
        val after = store.record(RegistryEntityNames.TASK, id) ?: updated.let {
            before.copy(fields = it.fields)
        }
        undo?.recordEdits(listOf(before to after))
        return updated
    }

    /** Lets go of one faded task (`TASK_LET_GO_FADED`, `dropReason = "faded"`). */
    suspend fun letGo(
        id: String,
        store: TaskStore,
        mutator: TaskMutator,
        undo: TaskUndoHistory? = null,
    ): TaskRecord? {
        val before = store.record(RegistryEntityNames.TASK, id) ?: return null
        val updated = mutator.letGoFaded(id) ?: return null
        val after = store.record(RegistryEntityNames.TASK, id)
        undo?.recordEdits(listOf(before to after))
        return updated
    }

    /**
     * Cancels all remaining faded tasks in [ids] with `dropReason = "faded"` as one undoable batch.
     */
    suspend fun letRestGo(
        ids: List<String>,
        store: TaskStore,
        mutator: TaskMutator,
        undo: TaskUndoHistory? = null,
    ): List<TaskRecord> {
        if (ids.isEmpty()) return emptyList()
        val distinct = ids.distinct()
        val before = distinct.associateWith { store.record(RegistryEntityNames.TASK, it) }
        val results = mutableListOf<TaskRecord>()
        for (id in distinct) {
            mutator.letGoFaded(id)?.let(results::add)
        }
        val edits = distinct.map { id -> before[id] to store.record(RegistryEntityNames.TASK, id) }
        undo?.recordEdits(edits)
        return results
    }
}

/**
 * Quiet weekly sweep banner card shown on Today when [DesktopFadeSweepRules.isSweepDue] holds.
 */
@Composable
internal fun DesktopFadeSweepBanner(
    count: Int,
    languageTag: String,
    onReview: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val copy = remember(count, languageTag) { DesktopFadeSweepRules.weeklyNoticeCopy(count, languageTag) }
    Surface(
        shape = RoundedCornerShape(12.dp),
        tonalElevation = 1.dp,
        modifier = modifier.fillMaxWidth(),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(2.dp),
                modifier = Modifier.weight(1f),
            ) {
                if (copy.title.isNotBlank()) {
                    Text(
                        text = copy.title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
                if (copy.detail.isNotBlank()) {
                    Text(
                        text = copy.detail,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            TextButton(onClick = onDismiss) {
                Text(copy.dismissLabel)
            }
            Button(onClick = onReview) {
                Text(copy.reviewLabel)
            }
        }
    }
}

/**
 * Weekly Faded Sweep dialog matching Android `TaskFadeSweepSheet`:
 * lists faded tasks with Keep (`TASK_KEEP_FADED`), Let Go (`TASK_LET_GO_FADED`),
 * and "Let the rest go" batch action.
 */
@Composable
internal fun DesktopFadeSweepDialog(
    items: List<DesktopFadeSweepItem>,
    languageTag: String,
    busy: Boolean = false,
    onKeep: (String) -> Unit,
    onLetGo: (String) -> Unit,
    onLetRestGo: (List<String>) -> Unit,
    onMarkCompleted: () -> Unit,
    onDismiss: () -> Unit,
) {
    val remaining = remember(items) { mutableStateListOf<DesktopFadeSweepItem>().apply { addAll(items) } }
    var keptCount by remember(items) { mutableIntStateOf(0) }
    var letGoCount by remember(items) { mutableIntStateOf(0) }
    val keepTitle = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.TASK_KEEP_FADED, languageTag = languageTag).orEmpty()
    }
    val letGoTitle = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.TASK_LET_GO_FADED, languageTag = languageTag).orEmpty()
    }
    fun copy(field: String) = fadeSweepSurfaceText(field, languageTag)

    Dialog(onDismissRequest = { if (!busy) onDismiss() }) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            tonalElevation = 4.dp,
            modifier = Modifier.widthIn(min = 420.dp, max = 560.dp).fillMaxWidth(),
        ) {
            Column(modifier = Modifier.padding(20.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = copy("title"),
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(enabled = !busy, onClick = onDismiss) {
                        Text(copy("dismissTitle"))
                    }
                }

                if (remaining.isEmpty()) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 32.dp),
                    ) {
                        CheckmarkGlyph(tint = MaterialTheme.colorScheme.onSurfaceVariant, size = 32.dp)
                        Text(
                            text = copy(
                                when {
                                    letGoCount > 0 -> "letGoTitle"
                                    keptCount > 0 -> "keptAllTitle"
                                    else -> "emptyTitle"
                                },
                            ),
                            style = MaterialTheme.typography.titleMedium,
                            textAlign = TextAlign.Center,
                        )
                        if (keptCount > 0 && letGoCount == 0) {
                            Text(
                                text = copy("keptAllDetail"),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                textAlign = TextAlign.Center,
                            )
                        }
                    }
                } else {
                    Text(
                        text = copy("intro"),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = 6.dp, bottom = 10.dp),
                    )
                    LazyColumn(
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier.fillMaxWidth().heightIn(max = 360.dp),
                    ) {
                        items(remaining, key = DesktopFadeSweepItem::id) { item ->
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                tonalElevation = 1.dp,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                                ) {
                                    Column(
                                        verticalArrangement = Arrangement.spacedBy(2.dp),
                                        modifier = Modifier.weight(1f),
                                    ) {
                                        Text(
                                            text = item.title,
                                            style = MaterialTheme.typography.bodyMedium,
                                            fontWeight = FontWeight.Medium,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        if (item.reason.isNotBlank()) {
                                            Text(
                                                text = item.reason,
                                                style = MaterialTheme.typography.bodySmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                    }
                                    OutlinedButton(
                                        enabled = !busy,
                                        onClick = {
                                            onKeep(item.id)
                                            remaining.removeAll { it.id == item.id }
                                            keptCount += 1
                                        },
                                    ) {
                                        Text(keepTitle)
                                    }
                                    TextButton(
                                        enabled = !busy,
                                        onClick = {
                                            onLetGo(item.id)
                                            remaining.removeAll { it.id == item.id }
                                            letGoCount += 1
                                        },
                                    ) {
                                        Text(letGoTitle, color = MaterialTheme.colorScheme.error)
                                    }
                                }
                            }
                        }
                    }
                }

                HorizontalDivider(modifier = Modifier.padding(top = 12.dp, bottom = 12.dp))
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    if (remaining.isNotEmpty()) {
                        val remText = if (remaining.size == 1) {
                            copy("remainingOne")
                        } else {
                            copy("remainingOther").replace("{count}", remaining.size.toString())
                        }
                        Text(
                            text = remText,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.weight(1f),
                        )
                        Button(
                            enabled = !busy,
                            onClick = {
                                val ids = remaining.map(DesktopFadeSweepItem::id)
                                onLetRestGo(ids)
                                onMarkCompleted()
                                letGoCount += ids.size
                                remaining.clear()
                            },
                        ) {
                            Text(copy("letRestGoTitle"))
                        }
                    } else {
                        Spacer(modifier = Modifier.weight(1f))
                        Button(
                            enabled = !busy,
                            onClick = {
                                onMarkCompleted()
                                onDismiss()
                            },
                        ) {
                            Text(copy("doneTitle"))
                        }
                    }
                }
            }
        }
    }
}

private fun fadeSweepSurfaceText(field: String, languageTag: String): String {
    val raw = RegistryCatalog.surface(RegistrySurfaceIds.FADE_SWEEP)?.fields?.get(field).stringValue()
    return fadeLocalized(raw, languageTag)
}

private fun fadeLocalized(raw: String?, languageTag: String): String =
    raw?.let { RegistryCatalog.localizedString(it, languageTag) ?: it }.orEmpty()
