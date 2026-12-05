package app.septena.desktop

import app.septena.core.BandTask
import app.septena.core.DayClock
import app.septena.core.LeaveRow
import app.septena.core.ListBands
import app.septena.core.SyncRecord
import app.septena.core.TaskConversation
import app.septena.core.TaskProvenance
import app.septena.core.TaskSnapshot
import app.septena.core.TaskViewRules
import app.septena.core.formatUpcomingDayHeader
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.stringValue
import app.septena.ui.TaskGroupHeader
import app.septena.ui.TaskListItem
import app.septena.ui.TaskRowMetadataCatalog
import app.septena.ui.buildTaskListItem
import app.septena.ui.withFade
import app.septena.ui.withUnreadContext
import java.time.LocalDate

internal val desktopDestinations = listOf(
    RegistryDestinationIds.TODAY,
    RegistryDestinationIds.UPCOMING,
    RegistryDestinationIds.ANYTIME,
)

internal data class DesktopTaskLists(
    val inbox: List<TaskListItem> = emptyList(),
    val byDestination: Map<String, List<TaskListItem>> = emptyMap(),
    val places: DesktopPlaces = DesktopPlaces(),
    val byPlace: Map<DesktopLocation, List<TaskListItem>> = emptyMap(),
    val agentsPaused: Boolean = false,
    /** A Checklist project's checked rows (#860), shown as one Checked group after its rows. */
    val checkedByProject: Map<String, List<TaskListItem>> = emptyMap(),
    /** Each listed task as the leave rule reads it (docs/TASK_LEAVE_MOTION_SPEC.md §3). */
    val leaveRows: Map<String, LeaveRow> = emptyMap(),
) {
    fun rows(destination: String): List<TaskListItem> = byDestination[destination].orEmpty()

    fun rows(location: DesktopLocation): List<TaskListItem> = when (location) {
        is DesktopLocation.Smart -> rows(location.id)
        else -> byPlace[location].orEmpty()
    }
}

internal fun desktopTaskLists(
    records: List<SyncRecord>,
    places: DesktopPlaces,
    clock: DayClock,
    languageTag: String,
    checkedRecords: List<SyncRecord> = emptyList(),
    catalog: TaskRowMetadataCatalog = TaskRowMetadataCatalog(),
    conversations: Map<String, TaskConversation> = emptyMap(),
    showAging: Boolean = true,
): DesktopTaskLists {
    val now = clock.now()
    val today = clock.today(now)
    val inbox = mutableListOf<TaskListItem>()
    val lists = desktopDestinations.associateWith { mutableListOf<TaskListItem>() }
    val placeTasks = mutableMapOf<DesktopLocation, MutableList<TaskListItem>>()
    val headings = places.sections.values.flatten().associateBy(DesktopPlace::location)
    val leaveRows = HashMap<String, LeaveRow>()

    for (record in records) {
        val task = catalog.snapshot(record)
        if (task.isHeading || task.deletedAt != null || task.status != RegistryEntityEnums.TaskStatus.OPEN) continue
        val membership = TaskViewRules.membership(task, today, now)
        // The dashed box: the same rule as every other platform (`TaskProvenance.isInboxProposal`).
        val isProposal = TaskProvenance.isInboxProposal(membership.inTriageBand, task.source)
        // `proposal`: a dashed row that is dropped or deleted dissolves (cause `dismissed`).
        LeaveRow.of(record, task)?.let { leaveRows[task.id] = it.copy(proposal = isProposal) }
        // The row is the Android row, filled by the shared builder (ADR 0068, septena#1089). The
        // Today list and its inbox band draw no Today indicator, every other list does.
        // The box parts come from the shared Android renderer's inputs, all filled here: the open box,
        // the dashed proposal box (isProposal), the Today sun (isOnToday), the faded box (withFade) and
        // the unread-context dot (withUnreadContext).
        // row-mark: taskRow.box.open, taskRow.box.proposal, taskRow.box.today, taskRow.box.faded, taskRow.box.unread
        val conversation = conversations[task.id]
        val position = record.fields[RegistryEntityFields.Task.POSITION].numberValue()
        fun rowFor(showTodayIndicator: Boolean) = buildTaskListItem(
            record = record,
            snapshot = task,
            membership = membership,
            subtitle = null,
            catalog = catalog,
            today = today,
            now = now,
            showTodayIndicator = showTodayIndicator,
            languageTag = languageTag,
        ).withFade(task, conversation, now, today, showAging)
            .withUnreadContext(conversation, now)
            .copy(position = position)
        val row = rowFor(showTodayIndicator = true)
        val todayRow by lazy { rowFor(showTodayIndicator = false) }

        val projectId = task.project
        val headingId = record.fields[RegistryEntityFields.Task.HEADING].stringValue()
        val section = if (projectId != null && headingId != null) DesktopLocation.Section(projectId, headingId) else null
        val location = section?.takeIf { it in headings }
            ?: projectId?.let(DesktopLocation::Project)
            ?: task.area?.let(DesktopLocation::Area)
        if (location != null) placeTasks.getOrPut(location) { mutableListOf() } += row

        for ((destination, rows) in lists) {
            if (!TaskViewRules.matchesView(task, membership, destination)) continue
            if (destination == RegistryDestinationIds.TODAY && membership.inTodayInbox) {
                inbox += todayRow
            } else {
                val listRow = if (destination == RegistryDestinationIds.TODAY) todayRow else row
                val day = membership.upcomingDay?.takeIf { destination == RegistryDestinationIds.UPCOMING }
                rows += if (day == null) listRow else listRow.copy(
                    group = TaskGroupHeader(
                        key = "day:$day",
                        title = formatUpcomingDayHeader(LocalDate.parse(day), today, languageTag),
                    ),
                )
            }
        }
    }

    // Each place (an area, a project's un-headed tasks, a section) is one group: manual
    // order, then the bands (ADR 0069), Today first and faded last.
    val byPlace = placeTasks.mapValuesTo(mutableMapOf()) { (_, rows) ->
        banded(rows.sortedWith(compareBy({ it.position ?: Double.MAX_VALUE }, { it.title.lowercase() })))
    }
    for ((projectId, sections) in places.sections) {
        val project = DesktopLocation.Project(projectId)
        val unsectioned = byPlace[project].orEmpty()
        byPlace[project] = unsectioned + sections.flatMap { heading ->
            val section = heading.location as DesktopLocation.Section
            val header = TaskGroupHeader(key = section.id, title = heading.title, targetLocationKey = section.id)
            byPlace[section].orEmpty().map { row -> row.copy(group = header) }
        }
    }
    // Checked is a view over status, never a heading (#860 decision 3). A section
    // with no open rows draws no header here, so a Checklist's empty headings hide.
    val checkedByProject = checkedRecords.asSequence()
        .map(TaskSnapshot::from)
        .filter { it.deletedAt == null && !it.isHeading && it.status == RegistryEntityEnums.TaskStatus.CHECKLIST_CHECKED }
        .filter { it.project != null }
        .groupBy({ it.project!! }) { task ->
            // row-mark: taskRow.box.done
            TaskListItem(id = task.id, title = task.title, isCompleted = true, isStarred = task.starred)
        }
    val byDestination = lists.mapValues { (destination, rows) ->
        if (destination in bandedDestinations) banded(rows) else rows
    }
    return DesktopTaskLists(inbox, byDestination, places, byPlace, checkedByProject = checkedByProject, leaveRows = leaveRows)
}

/** The smart lists that band their rows (ADR 0069 §2); area and project pages band too. */
private val bandedDestinations = setOf(RegistryDestinationIds.ANYTIME, RegistryDestinationIds.STARRED)

/** One group in the core's band order (ADR 0069): Today first, the rest, faded last. */
private fun banded(rows: List<TaskListItem>): List<TaskListItem> = ListBands.bandInGroups(
    items = rows,
    groupKey = { it.group?.key },
    band = { BandTask(it.id, onToday = it.isOnToday, faded = it.isFaded) },
)
