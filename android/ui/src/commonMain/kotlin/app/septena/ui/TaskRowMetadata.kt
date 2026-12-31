package app.septena.ui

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
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames as EntityNames
import app.septena.core.stringValue
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

// The row's secondary metadata, built once for every Compose platform: Android and Windows
// both fill `TaskListItem` here (ADR 0068, septena#1089). Windows compiles android/ui.

/** Preloaded per-task secondary metadata (checklist counts, tag names, attachments, shared projects) for one list render. */
data class TaskRowMetadataCatalog(
    val checklistCounts: Map<String, Pair<Int, Int>> = emptyMap(),
    val tagNames: Map<String, String> = emptyMap(),
    /** How many live files each task has, by task id. */
    val attachmentCounts: Map<String, Int> = emptyMap(),
    /** The shared projects, by project id. */
    val shares: Map<String, ProjectShare> = emptyMap(),
    /** Tasks an agent handed over for the user to check. */
    val reviewTaskIds: Set<String> = emptySet(),
    /** Tasks whose agent asks and waits for the answer; the caller fills it from the core's conversation state. */
    val questionTaskIds: Set<String> = emptySet(),
    /** The conversation `endState` of each task, by task id ([TaskConversation.endStates]). */
    val endStates: Map<String, String> = emptyMap(),
) {
    /** The task as the rules read it, with its shared project and conversation end state. */
    fun snapshot(record: SyncRecord): TaskSnapshot = TaskSnapshot.from(record, shares, endStates[record.id])

    companion object {
        suspend fun load(store: TaskStore): TaskRowMetadataCatalog {
            val checklist = mutableMapOf<String, Pair<Int, Int>>()
            for (row in store.records(EntityNames.CHECKLIST_ITEM)) {
                if (row.deletedAt != null) continue
                val taskId = row.fields[RegistryEntityFields.ChecklistItem.TASK_ID].stringValue() ?: continue
                val checked = row.fields[RegistryEntityFields.ChecklistItem.CHECKED].booleanValue() == true
                val prev = checklist[taskId] ?: (0 to 0)
                checklist[taskId] = (prev.first + if (checked) 1 else 0) to (prev.second + 1)
            }
            val tags = buildMap {
                for (row in store.records(EntityNames.TAG)) {
                    if (row.deletedAt != null) continue
                    val name = row.fields[RegistryEntityFields.Tag.NAME].stringValue()?.takeIf(String::isNotBlank)
                        ?: continue
                    put(row.id, name)
                }
            }
            val attachments = mutableMapOf<String, Int>()
            for (row in store.records(EntityNames.ATTACHMENT)) {
                if (row.deletedAt != null) continue
                val taskId = row.fields[RegistryEntityFields.Attachment.TASK_ID].stringValue() ?: continue
                attachments[taskId] = (attachments[taskId] ?: 0) + 1
            }
            val convos = store.records(EntityNames.CONVO)
            return TaskRowMetadataCatalog(
                checklistCounts = checklist,
                tagNames = tags,
                attachmentCounts = attachments,
                shares = ProjectShare.byProject(store),
                reviewTaskIds = convos
                    .filter { TaskConversation.needsHumanReview(it) }
                    .mapTo(HashSet(), SyncRecord::id),
                endStates = TaskConversation.endStates(convos),
            )
        }
    }
}

/** Builds a rich iOS-parity [TaskListItem] using core [TaskViewMembership] rules and store metadata. */
fun buildTaskListItem(
    record: SyncRecord,
    snapshot: TaskSnapshot,
    membership: TaskViewMembership,
    subtitle: String?,
    catalog: TaskRowMetadataCatalog,
    today: LocalDate,
    now: Instant,
    showTodayIndicator: Boolean,
    isLogbook: Boolean = false,
    showsOwnAssignee: Boolean = false,
    languageTag: String = Locale.getDefault().toLanguageTag(),
    zoneId: ZoneId = ZoneId.systemDefault(),
    subtitleTargetKey: String? = null,
): TaskListItem {
    val isOpen = snapshot.status == RegistryEntityEnums.TaskStatus.OPEN
    val isDeleted = snapshot.deletedAt != null
    val isFaded = TaskFadeRules.isFaded(snapshot.fadedAt)

    val todayLabel = RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag)
        ?.takeIf(String::isNotBlank).orEmpty()
    val tomorrowLabel = RegistryCatalog.tomorrowLabel(languageTag)
    val overdueLabel = RegistryCatalog.taskDateBoardOverdueLabel(languageTag)

    // Deadline / Scheduled / Completed date — matches iOS `TaskRow.trailingDate`.
    // A deadline always carries its flag (ADR 0068): red today or overdue, muted otherwise.
    var deadlineText: String? = null
    var deadlineIsRed = false
    var deadlineIsToday = false
    var scheduledText: String? = null
    var completedDateText: String? = null

    if (isLogbook || isDeleted || snapshot.status != RegistryEntityEnums.TaskStatus.OPEN) {
        val archiveAt = if (isDeleted) {
            record.deletedAt ?: record.fields[RegistryEntityFields.Task.COMPLETED_AT].stringValue()
        } else {
            record.fields[RegistryEntityFields.Task.COMPLETED_AT].stringValue()
        }
        completedDateText = archiveAt?.let { formatShortInstantDay(it, today, todayLabel, tomorrowLabel, languageTag, zoneId) }
    } else {
        val dueDay = snapshot.deadline?.let { parseIsoDay(it) }
        if (dueDay != null) {
            when (membership.dueState) {
                TaskViewRules.DUE_TODAY -> {
                    deadlineText = todayLabel
                    deadlineIsToday = true
                    deadlineIsRed = membership.deadlineRed
                }
                TaskViewRules.DUE_OVERDUE -> {
                    deadlineText = overdueLabel
                    deadlineIsRed = membership.deadlineRed
                }
                else -> {
                    deadlineText = formatShortLocalDay(dueDay, today, todayLabel, tomorrowLabel, languageTag)
                    deadlineIsRed = false
                }
            }
        } else {
            val schedDay = snapshot.scheduled?.let { parseIsoDay(it) }
            if (schedDay != null) {
                // The Today sun in the box (ADR 0068) already says "today".
                val coveredByTodayMark = showTodayIndicator && membership.isOnToday && !isFaded && !schedDay.isAfter(today)
                if (!coveredByTodayMark && (showTodayIndicator || schedDay.isAfter(today))) {
                    scheduledText = formatShortLocalDay(schedDay, today, todayLabel, tomorrowLabel, languageTag)
                }
            }
        }
    }

    // Checklist progress (`done/total`).
    val (checklistDone, checklistTotal) = catalog.checklistCounts[record.id] ?: (0 to 0)

    // Resolved live tags.
    val tagIds = (record.fields[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)
        ?.values?.mapNotNull { it.stringValue() }.orEmpty()
    val tagNames = tagIds.mapNotNull(catalog.tagNames::get)

    // Active timed reminder badge (only for open, non-deleted, non-dismissed tasks).
    var reminderText: String? = null
    var reminderIsPastDue = false
    if (isOpen && !isDeleted) {
        val reminderAt = record.fields[RegistryEntityFields.Task.REMINDER_AT].stringValue()
        val dismissedAt = record.fields[RegistryEntityFields.Task.REMINDER_DISMISSED_AT].stringValue()
        if (reminderAt != null && dismissedAt == null) {
            val snoozed = record.fields[RegistryEntityFields.Task.REMINDER_SNOOZED_UNTIL].stringValue()
            val effectiveRaw = snoozed ?: reminderAt
            val triggerInstant = runCatching { Instant.parse(effectiveRaw) }.getOrNull()
            if (triggerInstant != null) {
                reminderText = formatCompactReminder(triggerInstant, today, languageTag, zoneId)
                reminderIsPastDue = triggerInstant.isBefore(now)
            }
        }
    }

    val hasNotes = !record.fields[RegistryEntityFields.Task.NOTES].stringValue().isNullOrBlank()
    val attachmentCount = catalog.attachmentCounts[record.id] ?: 0
    val agent = if (TaskProvenance.isAgentAuthored(snapshot.source)) {
        TaskProvenance.addedByName(snapshot.source, snapshot.sourceClient)
    } else {
        null
    }

    val timeSlotText = if (isOpen && !isDeleted) {
        TaskTimeSlot.format(snapshot.startTime, snapshot.durationMinutes)
    } else {
        null
    }

    // "Waiting on Anna · 5 days" (docs/REVIEW_SPEC.md §6): only an open task waits.
    val isWaiting = isOpen && !isDeleted && snapshot.isWaiting
    val waitingText = if (isWaiting) {
        snapshot.effectiveWaitingOn?.let { who ->
            waitingLabel(who, snapshot.effectiveWaitingSince, today, languageTag)
        }
    } else {
        null
    }

    val share = snapshot.project?.let(catalog.shares::get)
    val waitingCoversAssignee = waitingText != null && snapshot.waitingOn.isNullOrBlank() && snapshot.sharedWaitingOn != null
    val assignedId = record.fields[RegistryEntityFields.Task.ASSIGNED_TO].stringValue()
    val assignee = if (waitingCoversAssignee || share == null || assignedId.isNullOrBlank()) {
        null
    } else if (assignedId == share.me) {
        if (showsOwnAssignee) sharingCopyText("you", languageTag) else null
    } else {
        share.member(assignedId)?.name
    }

    return TaskListItem(
        id = record.id,
        title = snapshot.title,
        agentName = agent,
        canAssign = share != null,
        assigneeName = assignee,
        isWaiting = isWaiting,
        waitingText = waitingText,
        subtitle = subtitle,
        subtitleTargetKey = subtitleTargetKey,
        placeKey = taskPlaceKey(snapshot.area, snapshot.project),
        isCompleted = snapshot.status == RegistryEntityEnums.TaskStatus.DONE ||
            snapshot.status == RegistryEntityEnums.TaskStatus.CHECKLIST_CHECKED,
        isOnToday = membership.isOnToday,
        isStarred = snapshot.starred,
        isFaded = isFaded,
        isInReview = isOpen && record.id in catalog.reviewTaskIds,
        hasOpenQuestion = isOpen && record.id in catalog.questionTaskIds,
        deadlineText = deadlineText,
        deadlineIsRed = deadlineIsRed,
        deadlineIsToday = deadlineIsToday,
        scheduledText = scheduledText,
        completedDateText = completedDateText,
        timeSlotText = timeSlotText,
        agendaMinute = if (isOpen && !isDeleted) {
            AgendaOrder.minute(snapshot.startTime, snapshot.scheduled, today.toString())
        } else {
            null
        },
        startMinute = if (isOpen && !isDeleted) {
            TaskTimeSlot.parse(snapshot.startTime)?.let { (h, m) -> h * 60 + m }
        } else {
            null
        },
        durationMinutes = snapshot.durationMinutes,
        scheduledDay = snapshot.scheduled,
        checklistDone = checklistDone,
        checklistTotal = checklistTotal,
        tagNames = tagNames,
        reminderText = reminderText,
        reminderIsPastDue = reminderIsPastDue,
        isRepeating = snapshot.recurrenceUnit != null,
        hasNotes = hasNotes,
        attachmentCount = attachmentCount,
        isCancelled = snapshot.status == RegistryEntityEnums.TaskStatus.CANCELLED,
        isProposal = TaskProvenance.isInboxProposal(membership.inTriageBand, snapshot.source),
    )
}

/**
 * Row opacity from the core's fade fill (fade.rs), as on iOS: an
 * untouched open task fades over the fade window. Agent work, waiting
 * conversations, dated, deadline and repeating tasks never fade.
 */
fun TaskListItem.withFade(
    snapshot: TaskSnapshot,
    conversation: TaskConversation?,
    now: Instant,
    today: LocalDate,
): TaskListItem {
    // A waiting task never fades (docs/REVIEW_SPEC.md §6).
    if (snapshot.isWaiting) return this
    val isProposal = TaskProvenance.isProposal(snapshot.source, snapshot.acknowledgedAt)
    val fill = runCatching {
        TaskFadeRules.fadeFill(
            isOpen = snapshot.status == RegistryEntityEnums.TaskStatus.OPEN,
            isHeading = snapshot.isHeading,
            isDeleted = snapshot.deletedAt != null,
            isFaded = TaskFadeRules.isFaded(snapshot.fadedAt),
            deadline = snapshot.deadline,
            scheduled = snapshot.scheduled,
            hasRecurrence = snapshot.recurrenceUnit != null,
            isAgentTurn = conversation?.isAgentTurn(now) == true,
            isAssignedToClaude = conversation?.assignee == RegistryEntityEnums.ConvoAssignee.CLAUDE,
            showsAgentCue = isProposal,
            touchedAt = snapshot.touchedAt?.let { runCatching { Instant.parse(it) }.getOrNull() },
            createdAt = snapshot.createdAt?.let { runCatching { Instant.parse(it) }.getOrNull() },
            created = snapshot.created,
            now = now,
            today = today.toString(),
            isAwaitingHuman = conversation?.awaitsHuman == true,
            isProposal = isProposal,
            endState = conversation?.endState ?: snapshot.endState,
            isStarred = snapshot.starred,
        )
    }.getOrNull()
    return copy(opacity = TaskFadeRules.rowOpacity(fill).toFloat())
}

private fun parseIsoDay(raw: String): LocalDate? =
    runCatching { LocalDate.parse(raw.take(10)) }.getOrNull()

fun formatShortLocalDay(
    day: LocalDate,
    today: LocalDate,
    todayLabel: String,
    tomorrowLabel: String,
    languageTag: String,
): String = when (day) {
    today -> todayLabel
    today.plusDays(1) -> tomorrowLabel
    else -> {
        val locale = Locale.forLanguageTag(languageTag)
        val pattern = if (day.year == today.year) "MMM d" else "MMM d, yyyy"
        DateTimeFormatter.ofPattern(pattern, locale).format(day)
    }
}

private fun formatShortInstantDay(
    isoInstant: String,
    today: LocalDate,
    todayLabel: String,
    tomorrowLabel: String,
    languageTag: String,
    zoneId: ZoneId,
): String? {
    val day = runCatching { Instant.parse(isoInstant).atZone(zoneId).toLocalDate() }.getOrNull()
        ?: parseIsoDay(isoInstant)
        ?: return null
    return formatShortLocalDay(day, today, todayLabel, tomorrowLabel, languageTag)
}

fun formatCompactReminder(
    instant: Instant,
    today: LocalDate,
    languageTag: String,
    zoneId: ZoneId,
): String {
    val locale = Locale.forLanguageTag(languageTag)
    val zoned = instant.atZone(zoneId)
    val timeText = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale).format(zoned)
    val day = zoned.toLocalDate()
    return if (day == today) {
        timeText
    } else {
        val dateText = DateTimeFormatter.ofPattern("MMM d", locale).format(day)
        "$dateText, $timeText"
    }
}

/** Local receipts cover the interval before the next sync. */
object AgentReads {
    private val seen = androidx.compose.runtime.mutableStateMapOf<String, Long>()
    var load: (String) -> Long = { 0L }
    var save: (String, Long) -> Unit = { _, _ -> }

    fun unread(id: String, sequence: Long): Boolean =
        sequence > 0 && sequence > (seen[id] ?: load(id))

    fun pending(conversation: TaskConversation): Long? =
        conversation.thread.maxByOrNull { it.sequence }?.takeIf {
            it.role == RegistryEntityEnums.ConvoTurnRole.PROVIDER && it.sequence > conversation.convoSeenSeq
        }?.sequence

    fun mark(id: String, conversation: TaskConversation) {
        val turn = conversation.thread.maxByOrNull { it.sequence } ?: return
        if (turn.role != RegistryEntityEnums.ConvoTurnRole.PROVIDER || !unread(id, turn.sequence)) return
        seen[id] = turn.sequence
        save(id, turn.sequence)
    }
}

@Suppress("UNUSED_PARAMETER")
fun TaskListItem.withUnreadContext(conversation: TaskConversation?, now: Instant): TaskListItem {
    if (conversation == null || reviewRow != null || isCompleted || isCancelled || isProposal) return this
    val last = conversation.thread.maxByOrNull { it.sequence } ?: return this
    if (last.role != RegistryEntityEnums.ConvoTurnRole.PROVIDER) return this
    return copy(hasUnreadContext = last.sequence > conversation.convoSeenSeq && AgentReads.unread(id, last.sequence), providerSequence = last.sequence)
}
