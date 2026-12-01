package app.septena.android.widgets

import app.septena.android.ui.formatShortLocalDay
import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.ProjectShare
import app.septena.core.RegistryCatalog
import app.septena.core.SyncRecord
import app.septena.core.TaskConversation
import app.septena.core.TaskFadeRules
import app.septena.core.TaskProvenance
import app.septena.core.TaskSnapshot
import app.septena.core.TaskStore
import app.septena.core.TaskTimeSlot
import app.septena.core.TaskViewMembership
import app.septena.core.TaskViewRules
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryWidgets
import java.time.Instant
import java.time.LocalDate
import java.util.Locale

/** What the subtitle line of a row says: an area (its emoji, or the filler dot) or a project (its glyph). */
internal data class WidgetSubtitle(val text: String, val isProject: Boolean)

internal data class WidgetTaskRow(
    val id: String,
    val title: String,
    val subtitle: WidgetSubtitle? = null,
    /** The deadline label (Today, Overdue, or a short date) and whether it is red. */
    val deadlineText: String? = null,
    val deadlineRed: Boolean = false,
    /** The When day (`taskRow.scheduled`): shown for a day after today when the row has no deadline, as the app does. */
    val scheduledText: String? = null,
    /** The start time slot, `09:30–10:00`. */
    val timeText: String? = null,
    val isStarred: Boolean = false,
    /** The Today sun in the box: on Today, and the list is not Today. */
    val showsTodayMark: Boolean = false,
    val isFaded: Boolean = false,
    /** An agent proposal in the Inbox band: dashed box, a tap opens the task. */
    val isProposal: Boolean = false,
    /** A task done today, shown with "Show completed today": a checked box, a tap reopens it. */
    val isDone: Boolean = false,
    /** In the Inbox band, which sits first on Today. */
    val inInbox: Boolean = false,
)

/** Which glyph heads the widget: a list glyph, a project hash, or the area emoji. */
internal enum class WidgetGlyph { TODAY, UPCOMING, ANYTIME, STARRED, PROJECT, EMOJI }

internal data class WidgetSnapshot(
    /** The list key the app opens: a destination id, `area:<id>` or `project:<id>`. */
    val destinationId: String,
    val title: String,
    val glyph: WidgetGlyph = WidgetGlyph.TODAY,
    val emoji: String? = null,
    /** Open tasks in the list. */
    val totalCount: Int,
    val rows: List<WidgetTaskRow>,
    val overflowCount: Int,
    val emptyLabel: String,
    val inboxCount: Int = 0,
)

/** Today Progress: tasks done today and tasks still on Today. */
internal data class TodayProgress(val done: Int, val left: Int) {
    /** done / (done + left), 0 when Today is empty. */
    val fraction: Double get() = if (done + left > 0) done.toDouble() / (done + left) else 0.0
}

/** The density rows of registry/widgets.json: which parts of the task row a widget draws. */
internal object WidgetDensities {
    fun of(id: String): app.septena.core.generated.RegistryWidgetDensity =
        RegistryWidgets.DENSITIES.firstOrNull { it.id == id } ?: RegistryWidgets.DENSITIES.first()
}

/**
 * The When day of a row (`taskRow.scheduled`, registry/widgets.json `rowItems`), by the app's rule
 * (`dateItemID` in the task row): a row with a deadline shows the deadline instead; the Today sun
 * already says "today"; on Today only a day after today is news. Null shows no day.
 */
internal fun scheduledLabel(
    schedDay: LocalDate?,
    dueDay: LocalDate?,
    today: LocalDate,
    listIsToday: Boolean,
    showsTodayMark: Boolean,
    format: (LocalDate) -> String,
): String? {
    if (schedDay == null || dueDay != null) return null
    val coveredByTodayMark = showsTodayMark && !schedDay.isAfter(today)
    if (coveredByTodayMark) return null
    return if (!listIsToday || schedDay.isAfter(today)) format(schedDay) else null
}

internal object SeptenaWidgetLoader {
    /** The filler dot of an area without an emoji. */
    private const val AREA_FILLER = "\u2022"

    /** The Today list: the preset of the old Today widget. */
    suspend fun loadToday(
        store: TaskStore,
        clock: DayClock,
        languageTag: String = Locale.getDefault().toLanguageTag(),
        maxRows: Int = RegistryWidgets.MAX_ITEMS_PER_LIST.toInt(),
        membershipFor: (TaskSnapshot, LocalDate, Instant) -> TaskViewMembership = TaskViewRules::membership,
    ): WidgetSnapshot = loadList(
        store, clock, TasksWidgetConfig.preset(RegistryDestinationIds.TODAY), languageTag, maxRows, membershipFor,
    )

    /** The Upcoming list: the preset of the old Upcoming widget. */
    suspend fun loadUpcoming(
        store: TaskStore,
        clock: DayClock,
        languageTag: String = Locale.getDefault().toLanguageTag(),
        maxRows: Int = RegistryWidgets.MAX_ITEMS_PER_LIST.toInt(),
        membershipFor: (TaskSnapshot, LocalDate, Instant) -> TaskViewMembership = TaskViewRules::membership,
    ): WidgetSnapshot = loadList(
        store, clock, TasksWidgetConfig.preset(RegistryDestinationIds.UPCOMING), languageTag, maxRows, membershipFor,
    )

    /**
     * The rows of one widget: its list (any smart list, a project or an area), its tag, and its
     * options. Rows follow the app's list rules: the core's membership, a tracked task out of a
     * place, Inbox first on Today. At most [maxRows] rows (`maxItemsPerList`); the rest is
     * `overflowCount`.
     */
    suspend fun loadList(
        store: TaskStore,
        clock: DayClock,
        config: TasksWidgetConfig,
        languageTag: String = Locale.getDefault().toLanguageTag(),
        maxRows: Int = RegistryWidgets.MAX_ITEMS_PER_LIST.toInt(),
        membershipFor: (TaskSnapshot, LocalDate, Instant) -> TaskViewMembership = TaskViewRules::membership,
    ): WidgetSnapshot {
        val now = clock.now()
        val today = clock.today(now)
        val target = config.target
        val todayLabel = RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag)
            ?.takeIf(String::isNotBlank).orEmpty()
        val overdueLabel = RegistryCatalog.taskDateBoardOverdueLabel(languageTag)
        val tomorrowLabel = RegistryCatalog.tomorrowLabel(languageTag)
        val allDone = RegistryCatalog.localizedString(RegistryWidgets.COPY_ALL_DONE, languageTag)
            ?: RegistryWidgets.COPY_ALL_DONE
        val showPlace = !config.hideSubtitle && WidgetDensities.of(config.density).rowItems.contains(PLACE_ITEM)

        val areas = store.records(RegistryEntityNames.AREA).filter { it.deletedAt == null }.associateBy(SyncRecord::id)
        val projects = store.records(RegistryEntityNames.PROJECT).filter { it.deletedAt == null }.associateBy(SyncRecord::id)
        fun areaTitle(id: String?) = id?.let(areas::get)?.fields?.get(RegistryEntityFields.Area.TITLE).text()
        fun projectTitle(id: String?) = id?.let(projects::get)?.fields?.get(RegistryEntityFields.Project.TITLE).text()

        data class Candidate(
            val row: WidgetTaskRow,
            val day: LocalDate?,
            val startTime: String,
            val pos: Double,
        )

        val shares = ProjectShare.byProject(store)
        // The conversation end state: a tracked task (ADR 0066) is out of the lists the core says.
        val endStates = TaskConversation.endStates(store.records(RegistryEntityNames.CONVO))
        val candidates = mutableListOf<Candidate>()
        val doneToday = mutableListOf<Pair<String, WidgetTaskRow>>()
        val todayIso = today.toString()
        for (record in store.records(RegistryEntityNames.TASK)) {
            if (record.deletedAt != null) continue
            val snap = runCatching { TaskSnapshot.from(record, shares, endStates[record.id]) }.getOrNull() ?: continue
            if (snap.isHeading) continue
            if (config.tag != null && !record.hasTag(config.tag)) continue

            val subtitle = if (showPlace) subtitleFor(target, snap, ::areaTitle, ::projectTitle) { id ->
                id?.let(areas::get)?.fields?.get(RegistryEntityFields.Area.EMOJI).text()
            } else {
                null
            }

            if (snap.status == RegistryEntityEnums.TaskStatus.DONE) {
                // Done today shows after the open rows with "Show completed today". Upcoming and
                // Anytime are lists of what is still ahead, so they show none.
                val completedAt = record.fields[RegistryEntityFields.Task.COMPLETED_AT].text().orEmpty()
                if (!config.showCompleted || !completedAt.startsWith(todayIso)) continue
                if (!doneBelongs(target, snap)) continue
                doneToday += (completedAt to WidgetTaskRow(id = record.id, title = snap.title, subtitle = subtitle, isDone = true))
                continue
            }
            if (snap.status != RegistryEntityEnums.TaskStatus.OPEN) continue

            val membership = membershipFor(snap, today, now)
            val faded = TaskFadeRules.isFaded(snap.fadedAt)
            val listed = when (target.kind) {
                WidgetListTarget.SMART ->
                    !(target.id == RegistryDestinationIds.UPCOMING && faded) &&
                        TaskViewRules.matchesView(snap, membership, target.id)
                // A tracked task is out of its area and project list (ADR 0066).
                WidgetListTarget.PROJECT -> snap.project == target.id && !membership.isTracked && !faded
                else -> snap.area == target.id && !membership.isTracked && !faded
            }
            if (!listed) continue

            val inInbox = target.isToday && membership.inTodayInbox
            val isProposal = TaskProvenance.isInboxProposal(membership.inTriageBand, snap.source)
            val dueDay = snap.deadline?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() }
            val (deadlineText, deadlineRed) = when {
                membership.dueState == TaskViewRules.DUE_OVERDUE -> overdueLabel to membership.deadlineRed
                membership.dueState == TaskViewRules.DUE_TODAY -> todayLabel to membership.deadlineRed
                dueDay != null -> formatShortLocalDay(dueDay, today, todayLabel, tomorrowLabel, languageTag) to false
                else -> null to false
            }
            val schedDay = snap.scheduled?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() }
            val showsTodayMark = !target.isToday && membership.isOnToday && !faded && !isProposal
            val scheduledText = scheduledLabel(schedDay, dueDay, today, target.isToday, showsTodayMark) { day ->
                formatShortLocalDay(day, today, todayLabel, tomorrowLabel, languageTag)
            }
            val todayPos = record.fields[RegistryEntityFields.Task.TODAY_POSITION].asDouble()
            val pos = (if (target.isToday) todayPos else null)
                ?: record.fields[RegistryEntityFields.Task.POSITION].asDouble()
                ?: Double.MAX_VALUE
            candidates += Candidate(
                row = WidgetTaskRow(
                    id = record.id,
                    title = snap.title,
                    subtitle = subtitle,
                    deadlineText = deadlineText,
                    deadlineRed = deadlineRed,
                    scheduledText = scheduledText,
                    timeText = TaskTimeSlot.format(snap.startTime, snap.durationMinutes),
                    isStarred = snap.starred,
                    showsTodayMark = showsTodayMark,
                    isFaded = faded,
                    isProposal = isProposal,
                    inInbox = inInbox,
                ),
                day = schedDay,
                startTime = snap.startTime ?: "99:99",
                pos = pos,
            )
        }

        val order = if (target.kind == WidgetListTarget.SMART && target.id == RegistryDestinationIds.UPCOMING) {
            compareBy<Candidate>({ it.day ?: LocalDate.MAX }, { it.startTime }, { it.pos }, { it.row.title.lowercase() })
        } else {
            compareBy<Candidate>({ if (it.row.inInbox) 0 else 1 }, { it.pos }, { it.row.title.lowercase() })
        }
        val open = candidates.sortedWith(order).map(Candidate::row)
        val done = doneToday.sortedWith(compareBy({ it.first }, { it.second.title.lowercase() })).map { it.second }
        val all = open + done
        val shown = all.take(maxRows)

        val title: String
        val glyph: WidgetGlyph
        var emoji: String? = null
        val emptyLabel: String
        when {
            target.kind == WidgetListTarget.SMART -> {
                title = RegistryCatalog.destinationTitle(target.id, languageTag)?.takeIf(String::isNotBlank).orEmpty()
                glyph = when (target.id) {
                    RegistryDestinationIds.UPCOMING -> WidgetGlyph.UPCOMING
                    RegistryDestinationIds.ANYTIME -> WidgetGlyph.ANYTIME
                    RegistryDestinationIds.STARRED -> WidgetGlyph.STARRED
                    else -> WidgetGlyph.TODAY
                }
                emptyLabel = if (target.isToday) {
                    allDone
                } else {
                    RegistryCatalog.destinationEmptyTitle(target.id, languageTag)?.takeIf(String::isNotBlank) ?: allDone
                }
            }
            target.kind == WidgetListTarget.PROJECT -> {
                title = projectTitle(target.id).orEmpty()
                glyph = WidgetGlyph.PROJECT
                emptyLabel = allDone
            }
            else -> {
                title = areaTitle(target.id).orEmpty()
                glyph = WidgetGlyph.EMOJI
                emoji = areas[target.id]?.fields?.get(RegistryEntityFields.Area.EMOJI).text() ?: AREA_FILLER
                emptyLabel = allDone
            }
        }
        return WidgetSnapshot(
            destinationId = if (target.kind == WidgetListTarget.SMART) target.id else target.key,
            title = title,
            glyph = glyph,
            emoji = emoji,
            totalCount = open.size,
            rows = shown,
            overflowCount = (all.size - shown.size).coerceAtLeast(0),
            emptyLabel = emptyLabel,
            inboxCount = open.count { it.inInbox },
        )
    }

    /** The subtitle: the project, else the area, as the app draws it; an area list shows only projects, a project list nothing. */
    private fun subtitleFor(
        target: WidgetListTarget,
        snap: TaskSnapshot,
        areaTitle: (String?) -> String?,
        projectTitle: (String?) -> String?,
        areaEmoji: (String?) -> String?,
    ): WidgetSubtitle? {
        val project = projectTitle(snap.project)
        val area = areaTitle(snap.area)
        return when {
            target.kind == WidgetListTarget.PROJECT -> null
            project != null -> WidgetSubtitle(project, isProject = true)
            target.kind != WidgetListTarget.SMART -> null
            area != null -> WidgetSubtitle("${areaEmoji(snap.area) ?: AREA_FILLER} $area", isProject = false)
            else -> null
        }
    }

    /** Whether a task done today belongs to the widget's list: its place, or Starred; Today takes all. */
    private fun doneBelongs(target: WidgetListTarget, snap: TaskSnapshot): Boolean = when {
        target.kind == WidgetListTarget.SMART -> when (target.id) {
            RegistryDestinationIds.TODAY -> true
            RegistryDestinationIds.STARRED -> snap.starred
            else -> false
        }
        target.kind == WidgetListTarget.PROJECT -> snap.project == target.id
        else -> snap.area == target.id
    }

    private fun SyncRecord.hasTag(tagId: String): Boolean =
        (fields[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)?.values.orEmpty()
            .any { (it as? JsonValue.StringValue)?.value == tagId }

    private const val PLACE_ITEM = "place"

    private fun JsonValue?.text(): String? = (this as? JsonValue.StringValue)?.value?.takeIf(String::isNotBlank)

    /**
     * Today Progress (same ring as the Apple widget and watch complication):
     * left is the Today widget's count; done is every task whose
     * `completedAt` (local wall-clock time) falls on today. Cancelled tasks
     * do not count.
     */
    suspend fun loadTodayProgress(
        store: TaskStore,
        clock: DayClock,
        membershipFor: (TaskSnapshot, LocalDate, Instant) -> TaskViewMembership = TaskViewRules::membership,
    ): TodayProgress {
        val left = loadToday(store, clock, maxRows = 0, membershipFor = membershipFor).totalCount
        val today = clock.today(clock.now()).toString()
        val done = store.records(RegistryEntityNames.TASK).count { record ->
            record.deletedAt == null &&
                (record.fields[RegistryEntityFields.Task.STATUS] as? JsonValue.StringValue)?.value == RegistryEntityEnums.TaskStatus.DONE &&
                (record.fields[RegistryEntityFields.Task.COMPLETED_AT] as? JsonValue.StringValue)?.value?.startsWith(today) == true
        }
        return TodayProgress(done = done, left = left)
    }

    private fun JsonValue?.asDouble(): Double? = when (this) {
        is JsonValue.IntegerValue -> value.toDouble()
        is JsonValue.DecimalValue -> value
        else -> null
    }
}
