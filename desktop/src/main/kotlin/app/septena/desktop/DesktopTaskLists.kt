package app.septena.desktop

import app.septena.core.BandTask
import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.LeaveRow
import app.septena.core.ListBands
import app.septena.core.ListSortPreferences
import app.septena.core.NotesProposal
import app.septena.core.ProjectShare
import app.septena.core.RegistryCatalog
import app.septena.core.ReviewGroupIds
import app.septena.core.ReviewImagePicker
import app.septena.core.SyncRecord
import app.septena.core.TaskConversation
import app.septena.core.TaskProvenance
import app.septena.core.TaskRefRecord
import app.septena.core.TaskRefResolver
import app.septena.core.TaskSnapshot
import app.septena.core.TaskViewRules
import app.septena.core.formatUpcomingDayHeader
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryTaskPageBlockIds
import app.septena.core.stringValue
import app.septena.ui.AgendaOrder
import app.septena.ui.ReviewImagePreviewModel
import app.septena.ui.ReviewRowContent
import app.septena.ui.TaskGroupHeader
import app.septena.ui.TaskListItem
import app.septena.ui.TaskRowMetadataCatalog
import app.septena.ui.buildTaskListItem
import app.septena.ui.withFade
import app.septena.ui.withUnreadContext
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime

internal val desktopDestinations = listOf(
    RegistryDestinationIds.TODAY,
    RegistryDestinationIds.REVIEW,
    RegistryDestinationIds.UPCOMING,
    RegistryDestinationIds.ANYTIME,
    RegistryDestinationIds.STARRED,
    RegistryDestinationIds.REPEATING,
    RegistryDestinationIds.LOGBOOK,
    RegistryDestinationIds.RECENTLY_DELETED,
)

internal data class DesktopTaskLists(
    val inbox: List<TaskListItem> = emptyList(),
    /** Today's timed tasks: they sit in Today's Agenda, not in [inbox] or [byDestination][TODAY] (`docs/AGENDA_SCHEDULING_SPEC.md` §4). */
    val todayAgendaTasks: List<TaskListItem> = emptyList(),
    val byDestination: Map<String, List<TaskListItem>> = emptyMap(),
    val places: DesktopPlaces = DesktopPlaces(),
    val byPlace: Map<DesktopLocation, List<TaskListItem>> = emptyMap(),
    val agentsPaused: Boolean = false,
    /** Opt-in to the content-free daily agent index (synced setting `agentIndexOptIn`, docs/AGENT_INDEX_SPEC.md §2). */
    val agentIndexOptIn: Boolean = false,
    /** The account's Personal Brief (synced setting `personalBrief`, ADR 0094). */
    val personalBrief: String = "",
    /** Calendar titles hidden from Today and Upcoming (synced setting `calendarHiddenTitles`). */
    val calendarHiddenTitles: Set<String> = emptySet(),
    /** Plan notices the account has seen (synced setting `upsellsSeen`): a seen one stays away. */
    val upsellsSeen: Set<String> = emptySet(),
    /** A Checklist project's checked rows (#860), shown as one Checked group after its rows. */
    val checkedByProject: Map<String, List<TaskListItem>> = emptyMap(),
    /** Each listed task as the leave rule reads it (docs/TASK_LEAVE_MOTION_SPEC.md §3). */
    val leaveRows: Map<String, LeaveRow> = emptyMap(),
    val counts: Map<DesktopLocation, Int> = emptyMap(),
    val reviewBadgeCount: Int = 0,
    val sortPreferences: ListSortPreferences = ListSortPreferences(),
    val checklistProjectIds: Set<String> = emptySet(),
    val placeNotes: Map<DesktopLocation, String> = emptyMap(),
    val placeNotesProposals: Map<DesktopLocation, NotesProposal> = emptyMap(),
    val fadedSweepItems: List<DesktopFadeSweepItem> = emptyList(),
    val lastFadeSweepAt: Instant? = null,
    val dismissedFadeSweepWeek: LocalDate? = null,
    val areaRecords: List<SyncRecord> = emptyList(),
    val projectRecords: List<SyncRecord> = emptyList(),
    val snapshotsById: Map<String, TaskSnapshot> = emptyMap(),
    val projectShares: Map<String, ProjectShare> = emptyMap(),
    /** Timestamps of open agent requests waiting on a human decision (for post-Do `doing.needsYou`). */
    val agentRequestTimes: List<Instant> = emptyList(),
) {
    val hasReviewItems: Boolean get() = rows(RegistryDestinationIds.REVIEW).isNotEmpty()

    fun rows(destination: String): List<TaskListItem> = byDestination[destination].orEmpty()

    fun rows(location: DesktopLocation): List<TaskListItem> = when (location) {
        is DesktopLocation.Smart -> rows(location.id)
        else -> byPlace[location].orEmpty()
    }

    /** Every task is filed nowhere, so a move to the Inbox does nothing (#1860). */
    fun allInInbox(ids: Set<String>): Boolean = ids.isNotEmpty() && ids.all { id ->
        snapshotsById[id]?.let { it.area == null && it.project == null } == true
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
    taskRefs: Map<String, List<TaskRefRecord>> = emptyMap(),
    attachmentsByTask: Map<String, List<SyncRecord>> = emptyMap(),
    attachmentStore: DesktopTaskAttachmentStore? = null,
    archivedRecords: List<SyncRecord> = emptyList(),
    sortPreferences: ListSortPreferences = ListSortPreferences(),
    areaRecords: List<SyncRecord> = emptyList(),
    projectRecords: List<SyncRecord> = emptyList(),
    lastFadeSweepAt: Instant? = null,
    dismissedFadeSweepWeek: LocalDate? = null,
    failedRunsByTask: Map<String, app.septena.core.AgentRun> = emptyMap(),
): DesktopTaskLists {
    val now = clock.now()
    val today = clock.today(now)
    val runsCopy = app.septena.core.AgentAccessCopy.load(languageTag).runs
    val convoStates = conversations.mapValues { (_, convo) -> convo.evaluate(now) }
    val effectiveCatalog = if (conversations.isEmpty()) {
        catalog
    } else {
        catalog.copy(
            questionTaskIds = catalog.questionTaskIds + convoStates.filterValues { it.hasOpenProviderQuestion }.keys,
            endStates = conversations.mapNotNull { (id, convo) -> convo.endState?.let { id to it } }.toMap() + catalog.endStates,
        )
    }
    val allRecords = if (archivedRecords.isEmpty()) records else (records + archivedRecords).distinctBy(SyncRecord::id)

    val inbox = mutableListOf<TaskListItem>()
    val lists = desktopDestinations.associateWith { mutableListOf<TaskListItem>() }
    val logbookEntries = mutableListOf<Pair<String, TaskListItem>>()
    val deletedEntries = mutableListOf<Pair<String, TaskListItem>>()
    val placeTasks = mutableMapOf<DesktopLocation, MutableList<TaskListItem>>()
    val headings = places.sections.values.flatten().associateBy(DesktopPlace::location)
    val leaveRows = HashMap<String, LeaveRow>()
    val snapshotsById = HashMap<String, TaskSnapshot>()
    val agentRequestTimes = mutableListOf<Instant>()

    for (record in allRecords) {
        val task = effectiveCatalog.snapshot(record)
        if (task.isHeading) continue
        snapshotsById[task.id] = task
        val position = record.fields[RegistryEntityFields.Task.POSITION].numberValue()
        if (task.deletedAt != null) {
            LeaveRow.of(record, task)?.let { leaveRows[task.id] = it }
            val deletedRow = buildTaskListItem(
                record = record,
                snapshot = task,
                membership = TaskViewRules.INACTIVE_MEMBERSHIP,
                subtitle = null,
                catalog = effectiveCatalog,
                today = today,
                now = now,
                showTodayIndicator = false,
                languageTag = languageTag,
            ).copy(position = position)
            deletedEntries += (record.deletedAt ?: task.deletedAt).orEmpty() to deletedRow
            continue
        }
        if (task.status in logbookStatuses) {
            LeaveRow.of(record, task)?.let { leaveRows[task.id] = it }
            val logbookRow = buildTaskListItem(
                record = record,
                snapshot = task,
                membership = TaskViewRules.INACTIVE_MEMBERSHIP,
                subtitle = null,
                catalog = effectiveCatalog,
                today = today,
                now = now,
                showTodayIndicator = false,
                isLogbook = true,
                languageTag = languageTag,
            ).copy(position = position)
            val sortStamp = record.fields[RegistryEntityFields.Task.COMPLETED_AT].stringValue()
                ?: record.updatedAt
                ?: ""
            logbookEntries += sortStamp to logbookRow
            continue
        }
        if (task.status != RegistryEntityEnums.TaskStatus.OPEN) continue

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
        val convoState = convoStates[task.id]
        val requestedAt = when {
            convoState?.needsHumanReview == true -> conversation?.endStateAt
            convoState?.awaitsHuman == true -> conversation?.lastTurnAt
            else -> null
        }
        requestedAt?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }
            ?.let(agentRequestTimes::add)
        fun rowFor(showTodayIndicator: Boolean, showsOwnAssignee: Boolean = false) = buildTaskListItem(
            record = record,
            snapshot = task,
            membership = membership,
            subtitle = null,
            catalog = effectiveCatalog,
            today = today,
            now = now,
            showTodayIndicator = showTodayIndicator,
            showsOwnAssignee = showsOwnAssignee,
            languageTag = languageTag,
        ).withFade(task, conversation, now, today)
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
        if (location != null) {
            val placeRow = if (projectId != null) rowFor(showTodayIndicator = true, showsOwnAssignee = true) else row
            placeTasks.getOrPut(location) { mutableListOf() } += placeRow
        }

        for ((destination, rows) in lists) {
            when (destination) {
                RegistryDestinationIds.LOGBOOK,
                RegistryDestinationIds.RECENTLY_DELETED -> continue
                RegistryDestinationIds.REVIEW -> {
                    val failedRun = failedRunsByTask[task.id]
                    val groupId = TaskViewRules.reviewGroup(
                        task,
                        convoState?.reviewGroup,
                        convoState?.agentStage,
                        hasFailedStart = failedRun != null,
                    )
                    if (groupId != null) {
                        val trackedLink = if (groupId == ReviewGroupIds.TRACKED) {
                            TaskRefResolver.trackedLink(taskRefs[task.id].orEmpty())
                        } else {
                            null
                        }
                        val reviewRow = when (groupId) {
                            ReviewGroupIds.FINISHED -> {
                                val note = conversation?.endStateNote?.trim()?.takeIf(String::isNotEmpty)
                                val fallback = RegistryCatalog.surface(RegistryTaskPageBlockIds.TASK_PAGE_CONVERSATION)
                                    ?.fields?.get("reviewFallback").stringValue().orEmpty()
                                    .let { raw -> RegistryCatalog.localizedString(raw, languageTag) ?: raw }
                                val pickedImage = ReviewImagePicker.pickFromRecords(attachmentsByTask[task.id].orEmpty())?.let { picked ->
                                    val filename = attachmentStore?.filename(picked.item)
                                        ?: picked.item.fields[RegistryEntityFields.Attachment.FILENAME].stringValue().orEmpty()
                                    val contentType = attachmentStore?.mimeType(picked.item)
                                        ?: picked.item.fields[RegistryEntityFields.Attachment.CONTENT_TYPE].stringValue().orEmpty()
                                    val isElsewhere = if (attachmentStore != null) {
                                        !attachmentStore.hasLocalCopy(picked.item) && !attachmentStore.isUploaded(picked.item)
                                    } else {
                                        picked.item.fields[RegistryEntityFields.Attachment.UPLOADED_AT].stringValue() == null
                                    }
                                    ReviewImagePreviewModel(
                                        attachmentId = picked.item.id,
                                        filename = filename,
                                        contentType = contentType,
                                        extraCount = picked.extraCount,
                                        isElsewhere = isElsewhere,
                                        accessibilityLabel = ReviewImagePicker.accessibilityLabel(filename, languageTag),
                                    )
                                }
                                ReviewRowContent(
                                    context = note ?: fallback,
                                    meta = "",
                                    showsActions = true,
                                    headline = note,
                                    imagePreview = pickedImage,
                                )
                            }
                            ReviewGroupIds.FAILED -> {
                                ReviewRowContent(
                                    context = failedRun?.let(runsCopy::reasonText),
                                    meta = "",
                                    showsActions = false,
                                    singleActionLabel = runsCopy.tryAgain,
                                    singleActionId = app.septena.core.AgentRun.RETRY_ACTION_ID,
                                )
                            }
                            else -> null
                        }
                        rows += row.copy(
                            group = TaskGroupHeader(
                                key = groupId,
                                title = reviewGroupTitle(groupId, languageTag),
                            ),
                            // Review ▸ Tracked: the end-state note and the issue link are the
                            // `taskRow.tracked` and `taskRow.trackedLink` pills.
                            trackedNote = conversations[task.id]?.endStateNote?.trim()?.takeIf(String::isNotEmpty)
                                .takeIf { groupId == ReviewGroupIds.TRACKED },
                            trackedLinkUrl = trackedLink?.second,
                            trackedLinkTitle = trackedLink?.let { (ref, url) -> ref.displayTitle(url) },
                            reviewRow = reviewRow,
                        )
                    }
                }
                else -> {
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
        }
    }

    lists.getValue(RegistryDestinationIds.LOGBOOK) += logbookEntries
        .sortedWith(compareByDescending<Pair<String, TaskListItem>> { it.first }.thenBy { it.second.title.lowercase() })
        .map { it.second }
    lists.getValue(RegistryDestinationIds.RECENTLY_DELETED) += deletedEntries
        .sortedWith(compareByDescending<Pair<String, TaskListItem>> { it.first }.thenBy { it.second.title.lowercase() })
        .map { it.second }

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
    val sortedByPlace = byPlace.mapValues { (location, rows) ->
        val sort = sortPreferences.sortFor(DesktopListSort.sortKey(location))
        DesktopListSort.sortTasks(location, rows, snapshotsById, sort)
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
        val ordered = when (destination) {
            in bandedDestinations -> banded(rows)
            RegistryDestinationIds.REVIEW -> rows.sortedBy { row ->
                val idx = ReviewGroupIds.ORDER.indexOf(row.group?.key)
                if (idx >= 0) idx else Int.MAX_VALUE
            }
            RegistryDestinationIds.UPCOMING -> rows.sortedWith(
                compareBy<TaskListItem>(
                    { it.group?.key ?: "9999-99-99" },
                    { it.position ?: Double.MAX_VALUE },
                    { it.title.lowercase() },
                ),
            )
            else -> rows
        }
        val location = DesktopLocation.Smart(destination)
        val sort = sortPreferences.sortFor(DesktopListSort.sortKey(location))
        if (sort != RegistryEntityEnums.ListSort.MANUAL) {
            DesktopListSort.sortTasks(location, ordered, snapshotsById, sort)
        } else {
            ordered
        }
    }
    val todayRaw = byDestination[RegistryDestinationIds.TODAY].orEmpty()
    val todayAgendaTasks = AgendaOrder.timedTasks(inbox + todayRaw)
    val todayAgendaIds = todayAgendaTasks.mapTo(HashSet()) { it.id }
    val remainingInbox = if (todayAgendaIds.isEmpty()) inbox else inbox.filterNot { it.id in todayAgendaIds }
    val adjustedByDestination = if (todayAgendaIds.isEmpty()) {
        byDestination
    } else {
        byDestination + (RegistryDestinationIds.TODAY to todayRaw.filterNot { it.id in todayAgendaIds })
    }
    val reviewRows = adjustedByDestination[RegistryDestinationIds.REVIEW].orEmpty()
    val reviewBadgeCount = reviewRows.count { it.group?.key in ReviewGroupIds.BADGE }
    val checklistProjectIds = projectRecords
        .filter(DesktopProjectChecklist::isChecklist)
        .mapTo(HashSet(), SyncRecord::id)
    val placeNotes = buildMap {
        for (area in areaRecords) {
            if (area.deletedAt == null) {
                put(DesktopLocation.Area(area.id), DesktopPlaceNotes.readNotes(area))
            }
        }
        for (project in projectRecords) {
            if (project.deletedAt == null &&
                project.fields[RegistryEntityFields.Project.STATUS].stringValue() == RegistryEntityEnums.ProjectStatus.ACTIVE
            ) {
                put(DesktopLocation.Project(project.id), DesktopPlaceNotes.readNotes(project))
            }
        }
    }
    val placeNotesProposals = buildMap {
        for (area in areaRecords) {
            if (area.deletedAt == null) {
                DesktopPlaceNotes.readProposal(area)?.let { put(DesktopLocation.Area(area.id), it) }
            }
        }
        for (project in projectRecords) {
            if (project.deletedAt == null &&
                project.fields[RegistryEntityFields.Project.STATUS].stringValue() == RegistryEntityEnums.ProjectStatus.ACTIVE
            ) {
                DesktopPlaceNotes.readProposal(project)?.let { put(DesktopLocation.Project(project.id), it) }
            }
        }
    }
    val fadedSweepItems = DesktopFadeSweepRules.collectFadedItems(allRecords, places, now, languageTag)
    val counts = buildMap {
        for (id in desktopDestinations) {
            val count = when (id) {
                RegistryDestinationIds.TODAY -> todayAgendaTasks.size + remainingInbox.size + adjustedByDestination[id].orEmpty().size
                RegistryDestinationIds.REVIEW -> reviewRows.size
                else -> adjustedByDestination[id].orEmpty().size
            }
            put(DesktopLocation.Smart(id), count)
        }
        for (area in places.areas) {
            put(area.location, sortedByPlace[area.location].orEmpty().size)
        }
        for (project in places.projects) {
            put(project.location, sortedByPlace[project.location].orEmpty().size)
        }
        for (section in places.sections.values.flatten()) {
            put(section.location, sortedByPlace[section.location].orEmpty().size)
        }
        for ((location, list) in sortedByPlace) {
            putIfAbsent(location, list.size)
        }
    }
    return DesktopTaskLists(
        inbox = remainingInbox,
        todayAgendaTasks = todayAgendaTasks,
        byDestination = adjustedByDestination,
        places = places,
        byPlace = sortedByPlace,
        checkedByProject = checkedByProject,
        leaveRows = leaveRows,
        counts = counts,
        reviewBadgeCount = reviewBadgeCount,
        sortPreferences = sortPreferences,
        checklistProjectIds = checklistProjectIds,
        placeNotes = placeNotes,
        placeNotesProposals = placeNotesProposals,
        fadedSweepItems = fadedSweepItems,
        lastFadeSweepAt = lastFadeSweepAt,
        dismissedFadeSweepWeek = dismissedFadeSweepWeek,
        areaRecords = areaRecords,
        projectRecords = projectRecords,
        snapshotsById = snapshotsById,
        projectShares = effectiveCatalog.shares,
        agentRequestTimes = agentRequestTimes,
    )
}

internal val logbookStatuses = setOf(
    RegistryEntityEnums.TaskStatus.DONE,
    RegistryEntityEnums.TaskStatus.CANCELLED,
)

private fun reviewGroupTitle(groupId: String, languageTag: String): String {
    val groups = (RegistryCatalog.destination(RegistryDestinationIds.REVIEW)?.fields?.get("groups") as? JsonValue.ArrayValue)
        ?.values.orEmpty()
    val raw = groups.firstNotNullOfOrNull { entry ->
        val obj = (entry as? JsonValue.ObjectValue)?.fields ?: return@firstNotNullOfOrNull null
        if (obj["id"].stringValue() == groupId) obj["title"].stringValue() else null
    } ?: groupId
    return RegistryCatalog.localizedString(raw, languageTag) ?: raw
}

/** The smart lists that band their rows (ADR 0069 §2); area and project pages band too. */
private val bandedDestinations = setOf(RegistryDestinationIds.ANYTIME, RegistryDestinationIds.STARRED)

/** One group in the core's band order (ADR 0069): Today first, the rest, faded last. */
private fun banded(rows: List<TaskListItem>): List<TaskListItem> = ListBands.bandInGroups(
    items = rows,
    groupKey = { it.group?.key },
    band = { BandTask(it.id, onToday = it.isOnToday, faded = it.isFaded) },
)
