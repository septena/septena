package app.septena.desktop

import androidx.compose.ui.graphics.ImageBitmap
import app.septena.ui.ChecklistSuggestion
import app.septena.ui.checklistSuggestions as sharedChecklistSuggestions
import app.cash.sqldelight.driver.jdbc.sqlite.JdbcSqliteDriver
import app.septena.core.DayClock
import app.septena.core.ConversationMutator
import app.septena.core.AgentAnswer
import app.septena.core.AgentQuestions
import app.septena.core.DoSessionMutator
import app.septena.core.JsonValue
import app.septena.core.LeaveRow
import app.septena.core.ListSortPreferences
import app.septena.core.NotesBase
import app.septena.core.ProjectShare
import app.septena.core.QuickFindSearch
import app.septena.core.RecurrenceRule
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryEntityMutator
import app.septena.core.SyncChange
import app.septena.core.SyncOperation
import app.septena.core.SyncOperationResult
import app.septena.core.SyncPullPage
import app.septena.core.SyncPushResponse
import app.septena.core.SyncRecord
import app.septena.core.SyncResultStatus
import app.septena.core.SyncTransport
import app.septena.core.SyncedSettings
import app.septena.core.SyncedSettingsMutator
import app.septena.core.SystemDayClock
import app.septena.core.TaskConversation
import app.septena.core.TaskMutator
import app.septena.core.TaskProvenance
import app.septena.core.TaskRecord
import app.septena.core.TaskRefAddResult
import app.septena.core.TaskRefMutator
import app.septena.core.TaskRefRecord
import app.septena.core.TaskStore
import app.septena.core.TaskSnapshot
import app.septena.core.TaskSyncEngine
import app.septena.core.TaskTimeSlot
import app.septena.core.TaskUndoHistory
import app.septena.core.TaskViewRules
import app.septena.core.UuidTaskIdGenerator
import app.septena.core.WireTimestamp
import app.septena.core.asSyncRecord
import app.septena.core.asTaskRecord
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.importing.ImportApplier
import app.septena.core.importing.ImportExisting
import app.septena.core.importing.ImportFillRecord
import app.septena.core.importing.ImportLedger
import app.septena.core.importing.ImportLedgerBatch
import app.septena.core.importing.ImportPlan
import app.septena.core.importing.ImportUndoResult
import app.septena.core.stringValue
import app.septena.store.SqlDelightTaskStore
import app.septena.ui.AgendaDropRow
import app.septena.ui.AgendaOrder
import app.septena.ui.CalendarAgendaRow
import app.septena.ui.TaskRowMetadataCatalog
import app.septena.store.db.SeptenaDatabase
import app.septena.sharedcore.RescheduleMode
import app.septena.desktop.platform.ClientIdentity
import app.septena.desktop.platform.DesktopHost
import app.septena.transport.SeptenaTaskBackendClient
import java.util.Locale
import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path
import java.time.LocalDate
import java.time.ZoneId

/**
 * The task operations of the desktop window over one account database (#805): lists, the editor,
 * places, Quick Find and conversations, through the shared mutators. The window runs on the live
 * account workspace ([app.septena.desktop.workspace.AccountWorkspace], whose [store] keeps every call
 * on its database thread) or, with `--fixture` and in the smoke check, on [SpikeWorkspace].
 */
internal open class DesktopTaskWorkspace(
    private val store: TaskStore,
    /** Open and trashed tasks, without the Logbook (`SqlDelightTaskStore.activeTasks`). */
    private val activeTasks: suspend () -> List<SyncRecord>,
    private val clock: DayClock,
    identity: ClientIdentity,
    attachmentRoot: Path? = null,
    attachmentBackend: SeptenaTaskBackendClient? = null,
    importLedgerRoot: Path? = null,
) {
    private val ids = UuidTaskIdGenerator()
    private val doSessionMutator = DoSessionMutator(store, clock, ids)
    private val mutator = TaskMutator(store, clock, ids, doSessions = doSessionMutator, sourceClient = identity.defaultDeviceName)
    private val entityMutator = RegistryEntityMutator(store, clock, ids)
    private val refMutator = TaskRefMutator(store, clock, ids)
    private val conversationMutator = ConversationMutator(store, ids)
    private val settings = SyncedSettings(store, RegistryPlatformIds.WINDOWS)
    private val settingsMutator = SyncedSettingsMutator(store, ids, RegistryPlatformIds.WINDOWS)
    private val undoHistory = TaskUndoHistory()
    private val doController = DesktopDoController(store, doSessionMutator, mutator, clock)
    private val resolvedAttachmentRoot: Path by lazy {
        attachmentRoot ?: Files.createTempDirectory("septena-desktop-attachments-")
    }
    private val resolvedImportLedgerRoot: Path by lazy {
        importLedgerRoot ?: Files.createTempDirectory("septena-desktop-imports-")
    }
    val attachmentStore: DesktopTaskAttachmentStore by lazy {
        DesktopTaskAttachmentStore(resolvedAttachmentRoot, store, entityMutator, clock, attachmentBackend)
    }
    val importLedger: ImportLedger by lazy {
        ImportLedger(resolvedImportLedgerRoot.toFile())
    }
    val taskStore: TaskStore get() = store
    val undoState = undoHistory.state

    /** Snapshot [app.septena.core.importing.ImportPlanner.plan] needs for Move in (#1536). */
    suspend fun importExisting(): ImportExisting =
        ImportApplier.existing(store, importLedger)

    /** Applies a Move in [plan] through the shared mutators, ledger, and single-step undo history (#1536). */
    suspend fun applyImportPlan(
        plan: ImportPlan,
        onProgress: ((Double) -> Unit)? = null,
    ): ImportLedgerBatch = ImportApplier.apply(
        plan = plan,
        store = store,
        ledger = importLedger,
        taskMutator = mutator,
        entityMutator = entityMutator,
        taskRefMutator = refMutator,
        clock = clock,
        undoHistory = undoHistory,
        onProgress = onProgress,
    )

    /** Undoes a Move in batch from the ledger: removes untouched created rows, keeps edited rows and non-empty containers. */
    suspend fun undoImportBatch(batchId: String): ImportUndoResult =
        ImportApplier.undo(
            batchId = batchId,
            store = store,
            ledger = importLedger,
            taskMutator = mutator,
            entityMutator = entityMutator,
        )

    /** Preview of preserved fields that can be filled in for [batch]. */
    suspend fun fillImportPreview(batch: ImportLedgerBatch): ImportFillRecord =
        ImportApplier.fillPreview(batch, store, clock)

    /** Writes preserved checklist/tag/star fields from [batch] onto still-live imported tasks. */
    suspend fun fillImportBatch(batchId: String): ImportFillRecord =
        ImportApplier.fillMapped(
            batchId = batchId,
            store = store,
            ledger = importLedger,
            taskMutator = mutator,
            entityMutator = entityMutator,
            clock = clock,
        )

    /** Every Move in batch recorded on this device for this workspace, newest first. */
    fun pastImportBatches(): List<ImportLedgerBatch> = importLedger.all()

    /** Loads one Move in batch from the ledger. */
    fun loadImportBatch(batchId: String): ImportLedgerBatch = importLedger.load(batchId)

    /** The synced first-run stamp (`onboardedAt`): set once the account finished a first run on any device (#1533). */
    suspend fun onboardedAt(): String? =
        runCatching { settings.rawValue(RegistrySettingKeys.ONBOARDED_AT).stringValue() }.getOrNull()

    /** Records that the account finished a first run. Call [onboardedAt] first: the stamp is written once. */
    suspend fun stampOnboarded() {
        settingsMutator.set(RegistrySettingKeys.ONBOARDED_AT, JsonValue.StringValue(WireTimestamp.format(clock.now())))
    }

    /** True when the account holds a name, a task, an area or a project: it was used before the first run existed. */
    suspend fun accountIsEstablished(): Boolean {
        if (onboardedAt() != null) return true
        if (!runCatching { settings.rawValue(RegistrySettingKeys.WELCOME_NAME).stringValue() }.getOrNull().isNullOrBlank()) return true
        return listOf(RegistryEntityNames.TASK, RegistryEntityNames.AREA, RegistryEntityNames.PROJECT).any { entity ->
            store.records(entity).any { it.deletedAt == null }
        }
    }

    /** Seeds the "Welcome to Septena" project once, for a new account (#1533, [DesktopStarterProject]). */
    suspend fun seedStarterProject(languageTag: String, includeAgentTask: Boolean) {
        DesktopStarterProject.seed(mutator, entityMutator, conversationMutator, clock, languageTag, includeAgentTask)
    }

    suspend fun lists(
        languageTag: String,
        failedRunsByTask: Map<String, app.septena.core.AgentRun> = emptyMap(),
    ): DesktopTaskLists {
        val active = activeTasks()
        val allTasks = store.records(RegistryEntityNames.TASK)
        val records = (active + allTasks).distinctBy(SyncRecord::id)
        val areaRecords = store.records(RegistryEntityNames.AREA)
        val projectRecords = store.records(RegistryEntityNames.PROJECT)
        val checked = records.filter {
            it.deletedAt == null &&
                it.fields[RegistryEntityFields.Task.STATUS].stringValue() == RegistryEntityEnums.TaskStatus.CHECKLIST_CHECKED
        }
        val archived = records.filter {
            it.deletedAt == null &&
                it.fields[RegistryEntityFields.Task.STATUS].stringValue() in logbookStatuses
        }
        val catalog = TaskRowMetadataCatalog.load(store)
        val conversations = store.records(RegistryEntityNames.CONVO).filter { it.deletedAt == null }
            .mapNotNull { record ->
                runCatching { TaskConversation.from(record, store.turns(record.id)) }.getOrNull()?.let { record.id to it }
            }.toMap()
        val taskRefs = store.records(RegistryEntityNames.TASK_REF).mapNotNull(TaskRefRecord::from).groupBy(TaskRefRecord::taskId)
        val attachmentsByTask = store.records(RegistryEntityNames.ATTACHMENT)
            .filter { it.deletedAt == null }
            .groupBy { it.fields[RegistryEntityFields.Attachment.TASK_ID].stringValue().orEmpty() }
        val sortPreferences = DesktopListSort.loadPreferences(settings)
        val lastFadeSweepAt = DesktopFadeSweepMutator.lastSweepAt(settings)
        val dismissedFadeSweepWeek = DesktopFadeSweepMutator.dismissedSweepWeek(settings)
        return desktopTaskLists(
            records = active,
            places = desktopPlaces(areaRecords, projectRecords, active),
            clock = clock,
            languageTag = languageTag,
            checkedRecords = checked,
            catalog = catalog,
            conversations = conversations,
            taskRefs = taskRefs,
            attachmentsByTask = attachmentsByTask,
            attachmentStore = attachmentStore,
            archivedRecords = archived,
            sortPreferences = sortPreferences,
            areaRecords = areaRecords,
            projectRecords = projectRecords,
            lastFadeSweepAt = lastFadeSweepAt,
            dismissedFadeSweepWeek = dismissedFadeSweepWeek,
            failedRunsByTask = failedRunsByTask,
        ).copy(
            agentsPaused = settings.value(RegistrySettingKeys.AGENTS_PAUSED).booleanValue() == true,
            agentIndexOptIn = settings.value(RegistrySettingKeys.AGENT_INDEX_OPT_IN).booleanValue() == true,
            personalBrief = settings.value(RegistrySettingKeys.PERSONAL_BRIEF).stringValue().orEmpty(),
            calendarHiddenTitles = calendarHiddenTitles(),
            upsellsSeen = upsellsSeen(),
        )
    }

    private suspend fun places(tasks: List<SyncRecord>? = null) =
        desktopPlaces(store.records(RegistryEntityNames.AREA), store.records(RegistryEntityNames.PROJECT), tasks ?: activeTasks())

    suspend fun task(id: String) = store.record(RegistryEntityNames.TASK, id)

    /** The store row of [id] as the leave rule reads it (docs/TASK_LEAVE_MOTION_SPEC.md §3). */
    suspend fun leaveRow(id: String): LeaveRow? =
        task(id)?.let { LeaveRow.of(it, TaskSnapshot.from(it, ProjectShare.byProject(store))) }

    suspend fun conversation(id: String): DesktopConversation {
        val record = store.record(RegistryEntityNames.CONVO, id) ?: SyncRecord(RegistryEntityNames.CONVO, id, emptyMap())
        val turns = store.turns(id)
        return DesktopConversation(TaskConversation.from(record, turns), turns, record = record)
    }

    suspend fun changeConversation(id: String, edit: ConversationEdit) {
        val task = checkNotNull(task(id)).asTaskRecord()
        require(task.deletedAt == null && task.status == app.septena.core.TaskStatus.OPEN)
        val current = conversation(id)
        when (edit) {
            is ConversationEdit.Read -> conversationMutator.markRead(id, edit.sequence)
            is ConversationEdit.Stop -> {
                require(current.canStop(clock.now()))
                if ((current.state.stoppedAt != null) != edit.stopped) {
                    conversationMutator.setStopped(id, edit.stopped, clock.now())
                }
            }
            is ConversationEdit.Answer -> {
                val value = edit.text.trim()
                val single = if (edit.other) AgentAnswer(emptyList(), value) else AgentAnswer(listOf(value))
                answer(id, current, edit.sequence, listOf(single))
            }
            is ConversationEdit.Answers -> answer(id, current, edit.sequence, edit.answers)
            is ConversationEdit.Reply -> {
                require(current.question() == null)
                val reply = edit.text.trim()
                require(reply.isNotEmpty())
                appendUserTurn(id, RegistryEntityEnums.ConvoTurnStep.WORK, mapOf("note" to JsonValue.StringValue(reply)))
            }
            is ConversationEdit.SendBack -> {
                val note = edit.note.trim()
                require(note.isNotEmpty())
                appendUserTurn(id, RegistryEntityEnums.ConvoTurnStep.WORK, mapOf("note" to JsonValue.StringValue(note)))
                conversationMutator.update(
                    id,
                    mapOf(
                        RegistryEntityFields.Convo.END_STATE to JsonValue.StringValue(RegistryEntityEnums.ConvoEndState.OPEN),
                        RegistryEntityFields.Convo.END_STATE_NOTE to JsonValue.Null,
                        RegistryEntityFields.Convo.STOPPED_AT to JsonValue.Null,
                        RegistryEntityFields.Convo.ASSIGNEE to JsonValue.StringValue(RegistryEntityEnums.ConvoAssignee.CLAUDE),
                    ),
                )
            }
        }
    }

    /**
     * Answers the open question: one answer for each of its questions (ADR 0071). The turn
     * carries `answers` when the question has `questions`, and the legacy `chosen` and `otherText`.
     */
    private suspend fun answer(id: String, current: DesktopConversation, sequence: Long, answers: List<AgentAnswer>) {
        // These messages are diagnostics. The window shows registry text instead (failureText in Main.kt, #1222).
        val question = checkNotNull(current.question()) { "This question has already been answered." }
        require(question.sequence == sequence) { "The agent has asked a different question." }
        val asked = AgentQuestions.questions(question.fields)
        require(answers.size == asked.size && answers.none(AgentAnswer::isEmpty)) { "Every question needs an answer." }
        answers.forEachIndexed { index, answer ->
            val labels = asked[index].options.map { it.label }
            require(answer.chosen.all { it in labels }) { "An answer is not one of the options." }
            require(asked[index].multiSelect || answer.chosen.size <= 1) { "This question takes one answer." }
        }
        conversationMutator.appendUserTurn(
            id,
            AgentQuestions.answerTurn(question.fields, question.sequence, answers, WireTimestamp.format(clock.now())),
        )
        mutator.touch(id)
    }

    private suspend fun appendUserTurn(id: String, step: String, answer: Map<String, JsonValue>) {
        conversationMutator.appendUserTurn(id, answer + mapOf(
            "role" to JsonValue.StringValue(RegistryEntityEnums.ConvoTurnRole.USER),
            "step" to JsonValue.StringValue(step),
            "ts" to JsonValue.StringValue(WireTimestamp.format(clock.now())),
        ))
        mutator.touch(id)
    }

    suspend fun setAgentsPaused(paused: Boolean) {
        settingsMutator.set(RegistrySettingKeys.AGENTS_PAUSED, JsonValue.BooleanValue(paused))
    }

    suspend fun setAgentIndexOptIn(optedIn: Boolean) {
        settingsMutator.set(RegistrySettingKeys.AGENT_INDEX_OPT_IN, JsonValue.BooleanValue(optedIn))
    }

    suspend fun setPersonalBrief(text: String) {
        settingsMutator.set(RegistrySettingKeys.PERSONAL_BRIEF, JsonValue.StringValue(text))
    }

    private suspend fun calendarHiddenTitles(): Set<String> =
        (settings.value(RegistrySettingKeys.CALENDAR_HIDDEN_TITLES) as? JsonValue.ArrayValue)
            ?.values
            ?.mapNotNull { it.stringValue() }
            ?.toSet()
            .orEmpty()

    /** Updates the synced `calendarHiddenTitles` setting (`docs/TASK_TIMES_AND_ICAL_SPEC.md` §5.2). */
    suspend fun setCalendarHiddenTitles(titles: Set<String>) {
        val sorted = titles.map(String::trim).filter(String::isNotEmpty).distinct().sorted()
            .map { JsonValue.StringValue(it) }
        settingsMutator.set(RegistrySettingKeys.CALENDAR_HIDDEN_TITLES, JsonValue.ArrayValue(sorted))
    }

    /** Toggles one calendar title in the synced `calendarHiddenTitles` setting. */
    suspend fun setCalendarHidden(title: String, hidden: Boolean) {
        val current = calendarHiddenTitles()
        val next = if (hidden) current + title else current - title
        if (next != current) setCalendarHiddenTitles(next)
    }

    private suspend fun upsellsSeen(): Set<String> =
        (settings.value(RegistrySettingKeys.UPSELLS_SEEN) as? JsonValue.ArrayValue)
            ?.values
            ?.mapNotNull { it.stringValue() }
            ?.toSet()
            .orEmpty()

    /** Records a plan notice as seen on the account, so it stays away on every device (Android `markUpsellSeen`). */
    suspend fun markUpsellSeen(id: String) {
        val current = upsellsSeen()
        if (id in current) return
        val updated = (current + id).sorted().map { JsonValue.StringValue(it) }
        settingsMutator.set(RegistrySettingKeys.UPSELLS_SEEN, JsonValue.ArrayValue(updated))
    }

    suspend fun checklistItems(taskId: String): List<DesktopChecklistItem> =
        DesktopChecklists.list(store, taskId)

    suspend fun addChecklistItem(taskId: String, title: String): DesktopChecklistItem? =
        DesktopChecklists.add(store, entityMutator, clock, taskId, title)

    suspend fun toggleChecklistItem(itemId: String, checked: Boolean): SyncRecord? =
        DesktopChecklists.toggleChecked(entityMutator, clock, itemId, checked)

    suspend fun renameChecklistItem(itemId: String, title: String): SyncRecord? =
        DesktopChecklists.rename(entityMutator, itemId, title)

    suspend fun deleteChecklistItem(itemId: String): SyncRecord? =
        DesktopChecklists.delete(entityMutator, itemId)

    suspend fun tags(): List<DesktopTag> = DesktopTags.list(store)

    suspend fun toggleTag(taskId: String, tagId: String, selected: Boolean): TaskRecord? =
        editTaskOrNull(taskId) { DesktopTags.toggleTag(store, mutator, taskId, tagId, selected) }

    suspend fun createAndAssignTag(taskId: String, rawName: String): Pair<DesktopTag, TaskRecord?>? {
        val before = task(taskId) ?: return null
        val result = DesktopTags.createAndAssignTag(store, mutator, entityMutator, taskId, rawName) ?: return null
        result.second?.let { after -> undoHistory.recordEdits(listOf(before to after.asSyncRecord())) }
        return result
    }

    suspend fun setTimeSlot(id: String, startTime: String?, durationMinutes: Int?, timeZone: String?): TaskRecord? =
        editTaskOrNull(id) { mutator.setTimeSlot(id, startTime, durationMinutes?.toLong(), timeZone) }

    /**
     * Drops one or more tasks onto an Agenda gap on [dayIso] (`YYYY-MM-DD`), computing sequential
     * start times via [AgendaOrder.dropStarts], moving/scheduling to [dayIso] when needed, and
     * writing `setTimeSlot` in a single undo entry (`docs/AGENDA_SCHEDULING_SPEC.md` §5, #1628).
     * Rejects headings, completed/deleted tasks, and Inbox proposals.
     */
    suspend fun dropOnAgenda(
        ids: List<String>,
        aboveKey: String?,
        belowKey: String?,
        dayIso: String,
        calendarEvents: List<CalendarAgendaRow>,
        zoneId: ZoneId = ZoneId.systemDefault(),
    ): Boolean {
        val uniqueIds = ids.distinct()
        if (uniqueIds.isEmpty()) return false
        val parsedDay = runCatching { LocalDate.parse(dayIso) }.getOrNull() ?: return false
        val dayStartMillis = parsedDay.atStartOfDay(zoneId).toInstant().toEpochMilli()
        val eventsByKey = calendarEvents.associateBy { "cal:${it.id}" }

        val now = clock.now()
        val today = clock.today(now)
        val todayIso = today.toString()

        val validSnapshots = uniqueIds.mapNotNull { id ->
            val record = store.record(RegistryEntityNames.TASK, id) ?: return@mapNotNull null
            if (record.deletedAt != null) return@mapNotNull null
            val snapshot = TaskSnapshot.from(record)
            if (snapshot.kind == RegistryEntityEnums.TaskKind.HEADING) return@mapNotNull null
            if (snapshot.status != RegistryEntityEnums.TaskStatus.OPEN) return@mapNotNull null
            val membership = TaskViewRules.membership(snapshot, today, now)
            if (TaskProvenance.isInboxProposal(membership.inTriageBand, snapshot.source)) return@mapNotNull null
            Triple(record, snapshot, membership)
        }
        if (validSnapshots.size != uniqueIds.size || validSnapshots.isEmpty()) return false

        suspend fun resolveDropRow(key: String?): AgendaDropRow? {
            if (key == null) return null
            if (key.startsWith("cal:")) {
                val event = eventsByKey[key] ?: return null
                return AgendaOrder.dropRow(event, dayStartMillis)
            }
            if (key.startsWith("agenda-task:")) {
                val taskId = key.removePrefix("agenda-task:")
                val record = store.record(RegistryEntityNames.TASK, taskId) ?: return null
                val snap = TaskSnapshot.from(record)
                val (h, m) = TaskTimeSlot.parse(snap.startTime) ?: return null
                return AgendaDropRow.Task(start = h * 60 + m, durationMinutes = snap.durationMinutes)
            }
            return null
        }

        val above = resolveDropRow(aboveKey)
        val below = resolveDropRow(belowKey)
        val starts = AgendaOrder.dropStarts(
            above = above,
            below = below,
            durations = validSnapshots.map { it.second.durationMinutes },
        )
        val isToday = dayIso == todayIso
        data class PlannedDrop(val before: SyncRecord, val snap: TaskSnapshot, val hhmm: String, val duration: Int)
        val planned = validSnapshots.zip(starts).mapNotNull { (triple, startMinute) ->
            val (record, snap, membership) = triple
            val hhmm = TaskTimeSlot.hhmm(startMinute / 60, startMinute % 60)
            val duration = snap.durationMinutes?.takeIf { it > 0 } ?: AgendaOrder.DEFAULT_DURATION_MINUTES
            val needsTodayMove = isToday && snap.scheduled != null && snap.scheduled != todayIso
            val needsDayMove = !isToday && snap.scheduled != dayIso
            val needsTimeWrite = needsTodayMove || needsDayMove ||
                snap.startTime != hhmm ||
                snap.durationMinutes != duration ||
                (isToday && !membership.isOnToday)
            if (!needsTimeWrite) null else PlannedDrop(record, snap, hhmm, duration)
        }
        if (planned.isEmpty()) return false

        for (item in planned) {
            val id = item.snap.id
            if (isToday) {
                if (item.snap.scheduled != null && item.snap.scheduled != todayIso) {
                    mutator.setWhen(id, todayIso)
                }
            } else if (item.snap.scheduled != dayIso) {
                mutator.setWhen(id, dayIso)
            }
            mutator.setTimeSlot(id, item.hhmm, item.duration.toLong(), item.snap.timeZone)
        }
        undoHistory.recordEdits(planned.map { it.before to task(it.snap.id) })
        return true
    }

    suspend fun setReminder(id: String, reminderAt: String?, mode: String?): TaskRecord? =
        editTaskOrNull(id) { mutator.setReminder(id, reminderAt, mode) }

    suspend fun setWaiting(id: String, name: String, day: LocalDate?): TaskRecord? =
        editTaskOrNull(id) { mutator.setWaiting(id, name, day?.toString(), changesWhen = true) }

    suspend fun gotItBack(id: String): TaskRecord? =
        editTaskOrNull(id) { mutator.gotItBack(id) }

    suspend fun references(taskId: String): List<TaskRefRecord> =
        DesktopTaskReferences.list(store, taskId)

    suspend fun liveTaskIds(): Set<String> = DesktopTaskReferences.liveTaskIds(store)

    suspend fun addReference(taskId: String, input: String): TaskRefAddResult =
        DesktopTaskReferences.add(refMutator, taskId, input)

    suspend fun removeReference(refId: String): SyncRecord? =
        DesktopTaskReferences.remove(entityMutator, refId)

    suspend fun attachments(taskId: String): List<DesktopAttachmentItem> =
        attachmentStore.items(taskId)

    suspend fun attachFile(taskId: String, source: Path, contentType: String? = null): SyncRecord =
        attachmentStore.attachFile(taskId, source, contentType)

    suspend fun removeAttachment(record: SyncRecord): SyncRecord? =
        attachmentStore.remove(record)

    suspend fun openAttachment(record: SyncRecord): Path =
        attachmentStore.openableFile(record)

    suspend fun loadReviewImage(attachmentId: String, maxPixel: Int): ImageBitmap? =
        DesktopReviewImageLoader.loadPreview(store, attachmentStore, attachmentId, maxPixel)

    suspend fun openReviewImage(attachmentId: String): Boolean =
        DesktopReviewImageLoader.openFullImage(store, attachmentStore, attachmentId)

    suspend fun downloadAttachment(record: SyncRecord, destination: Path): Path =
        attachmentStore.downloadTo(record, destination)

    suspend fun syncAttachments(fileSyncInPlan: Boolean? = null): Boolean =
        attachmentStore.afterSync(fileSyncInPlan)

    suspend fun projectShare(projectId: String): ProjectShare? =
        DesktopProjectSharing.projectShare(store, projectId)

    suspend fun assignTask(taskId: String, memberId: String?): TaskRecord? =
        editTaskOrNull(taskId) { DesktopProjectSharing.assignTask(mutator, taskId, memberId) }

    suspend fun resolveDo(): DesktopDoState? =
        if (doController.isAvailable) doController.resolveCurrent() else null

    suspend fun beginDo(taskId: String, plannedMinutes: Int? = null): DesktopDoState? =
        doController.begin(taskId, plannedMinutes)

    suspend fun confirmDo(sessionId: String): DesktopDoState? =
        doController.confirm(sessionId)

    suspend fun setDoLength(sessionId: String, minutes: Int?): DesktopDoState? =
        doController.setLength(sessionId, minutes)

    suspend fun completeDo(doing: DesktopDoState): TaskRecord? =
        closeTask(doing.taskId) { doController.completeTask(doing) }

    suspend fun stopDo(sessionId: String): Boolean =
        doController.stop(sessionId)

    suspend fun setDoNote(sessionId: String, note: String): Boolean =
        doController.setNote(sessionId, note)

    suspend fun doScreenData(taskId: String): DesktopDoScreenData =
        doController.screenData(taskId)

    /** Later on a Do: the task moves to [day] and the Do ends as `later`; null clears When and keeps the Do. */
    suspend fun laterDo(doing: DesktopDoState, day: LocalDate?): Boolean =
        doController.later(doing, day)

    suspend fun setListSort(location: DesktopLocation, sort: String): ListSortPreferences =
        DesktopListSort.setSort(store, settings, settingsMutator, location, sort)

    suspend fun batchSetToday(ids: Collection<String>, enabled: Boolean) {
        DesktopSelectionBatch.setToday(ids, enabled, store, mutator, undoHistory)
    }

    suspend fun batchSetStarred(ids: Collection<String>, starred: Boolean) {
        DesktopSelectionBatch.setStarred(ids, starred, store, mutator, undoHistory)
    }

    suspend fun batchMove(ids: Collection<String>, target: DesktopLocation) {
        requirePlace(target)
        DesktopSelectionBatch.move(ids, target, store, mutator, undoHistory)
    }

    suspend fun batchComplete(ids: Collection<String>, reopen: Boolean = false) {
        DesktopSelectionBatch.complete(ids, store, mutator, undoHistory, reopen = reopen)
    }

    suspend fun batchDelete(ids: Collection<String>) {
        DesktopSelectionBatch.delete(ids, store, mutator, undoHistory)
    }

    suspend fun batchCancel(ids: Collection<String>) {
        DesktopSelectionBatch.cancel(ids, store, mutator, undoHistory)
    }

    suspend fun savePlaceNotes(location: DesktopLocation, notes: String, baseNotes: String? = null): SyncRecord? =
        DesktopPlaceNotes.saveNotes(entityMutator, location, notes, baseNotes)

    suspend fun acceptPlaceNotesProposal(location: DesktopLocation): SyncRecord? =
        DesktopPlaceNotes.acceptProposal(store, entityMutator, undoHistory, location)

    suspend fun rejectPlaceNotesProposal(location: DesktopLocation): SyncRecord? =
        DesktopPlaceNotes.rejectProposal(store, entityMutator, undoHistory, location)

    suspend fun addProjectOrChecklist(title: String, areaId: String?, checklistMode: String?): DesktopLocation.Project {
        if (areaId != null) requirePlace(DesktopLocation.Area(areaId))
        val created = DesktopProjectChecklist.createProjectOrChecklist(store, entityMutator, clock, title, areaId, checklistMode)
        return DesktopLocation.Project(created.id)
    }

    suspend fun toggleProjectChecklistMode(projectId: String): SyncRecord? =
        DesktopProjectChecklist.toggleProjectChecklistMode(store, entityMutator, projectId)

    suspend fun moveProjectToArea(projectId: String, areaId: String?): SyncRecord? {
        if (areaId != null) requirePlace(DesktopLocation.Area(areaId))
        return DesktopPlaceActions.moveProjectToArea(entityMutator, projectId, areaId)
    }

    suspend fun markProjectDone(projectId: String): SyncRecord? =
        DesktopPlaceActions.markProjectDone(entityMutator, clock, projectId)

    suspend fun cancelProject(projectId: String): SyncRecord? =
        DesktopPlaceActions.cancelProject(entityMutator, clock, projectId)

    suspend fun deleteArea(areaId: String): SyncRecord? =
        DesktopPlaceActions.deleteArea(entityMutator, areaId)

    suspend fun deleteProject(projectId: String): SyncRecord? =
        DesktopPlaceActions.deleteProject(entityMutator, projectId)

    suspend fun deleteSection(sectionId: String): TaskRecord? =
        DesktopPlaceActions.deleteSection(mutator, sectionId)

    suspend fun keepFadedWithUndo(id: String): TaskRecord? =
        DesktopFadeSweepMutator.keep(id, store, mutator, undoHistory)

    suspend fun letGoFadedWithUndo(id: String): TaskRecord? =
        DesktopFadeSweepMutator.letGo(id, store, mutator, undoHistory)

    suspend fun letRestGoFaded(ids: List<String>): List<TaskRecord> =
        DesktopFadeSweepMutator.letRestGo(ids, store, mutator, undoHistory)

    suspend fun markFadeSweepCompleted() {
        DesktopFadeSweepMutator.markSweepCompleted(settingsMutator, clock.now())
    }

    suspend fun dismissFadeSweepForCurrentWeek() {
        DesktopFadeSweepMutator.dismissSweepForCurrentWeek(settingsMutator, clock.now())
    }

    suspend fun quickFindSnapshot(): QuickFindSearch =
        QuickFindSearch(store, clock, includeArchivedProjects = false).snapshot()

    fun today(): LocalDate = clock.today(clock.now())
    fun now() = clock.now()

    suspend fun saveText(original: TaskRecord, title: String, notes: String): TaskRecord {
        val cleanTitle = title.trim()
        require(cleanTitle.isNotEmpty())
        val originalNotes = original.fields[RegistryEntityFields.Task.NOTES].stringValue()
        val changes = buildMap {
            if (cleanTitle != original.title) put(RegistryEntityFields.Task.TITLE, JsonValue.StringValue(cleanTitle))
            if (notes != originalNotes.orEmpty()) put(RegistryEntityFields.Task.NOTES, JsonValue.stringOrNull(notes.ifEmpty { null }))
        }
        return editTask(original.id) {
            if (changes.isEmpty()) task(original.id)?.asTaskRecord()
            else mutator.updateFields(original.id, changes, notesBase = NotesBase(originalNotes))
        }
    }

    /** Writes a title blur edit through the shared mutator with one undo step (#1523). */
    suspend fun saveTitle(id: String, title: String): TaskRecord? {
        val current = task(id)?.takeIf { it.deletedAt == null }?.asTaskRecord() ?: return null
        val cleanTitle = title.trim()
        require(cleanTitle.isNotEmpty())
        if (cleanTitle == current.title) return current
        return editTask(id) {
            mutator.updateFields(id, mapOf(RegistryEntityFields.Task.TITLE to JsonValue.StringValue(cleanTitle)))
        }
    }

    /** Writes a notes blur edit through the shared mutator with one undo step (#1523). */
    suspend fun saveNotes(id: String, notes: String, baseNotes: String? = null): TaskRecord? {
        val current = task(id)?.takeIf { it.deletedAt == null }?.asTaskRecord() ?: return null
        val currentNotes = current.fields[RegistryEntityFields.Task.NOTES].stringValue()
        val normalized = notes.ifEmpty { null }
        if (normalized == currentNotes) return current
        return editTask(id) {
            mutator.updateFields(
                id,
                mapOf(RegistryEntityFields.Task.NOTES to JsonValue.stringOrNull(normalized)),
                notesBase = NotesBase(baseNotes ?: currentNotes),
            )
        }
    }

    suspend fun setWhen(id: String, day: LocalDate?, mode: RescheduleMode): TaskRecord {
        val current = checkNotNull(task(id))
        val series = current.fields[RegistryEntityFields.Task.RECURRENCE_SERIES_ID].stringValue() ?: id
        val before = if (mode == RescheduleMode.UPDATE_RULE) {
            (activeTasks().filter { row ->
                row.deletedAt == null && row.fields[RegistryEntityFields.Task.RECURRENCE_SERIES_ID].stringValue() == series
            } + current).distinctBy(SyncRecord::id)
        } else listOf(current)
        val updated = checkNotNull(mutator.setWhen(id, day?.toString(), mode))
        undoHistory.recordEdits(before.map { it to task(it.id) })
        return updated
    }

    suspend fun setDeadline(id: String, day: LocalDate?): TaskRecord =
        editTask(id) { mutator.setDeadline(id, day?.toString()) }

    suspend fun setRepeat(id: String, rule: RecurrenceRule?, paused: Boolean): TaskRecord =
        editTask(id) { mutator.setRepeat(id, rule, paused) }

    suspend fun undo(): Boolean = undoHistory.undo(mutator, entityMutator = entityMutator)

    private suspend fun editTask(id: String, write: suspend () -> TaskRecord?): TaskRecord {
        val before = checkNotNull(task(id))
        val after = checkNotNull(write())
        undoHistory.recordEdits(listOf(before to after.asSyncRecord()))
        return after
    }

    private suspend fun editTaskOrNull(id: String, write: suspend () -> TaskRecord?): TaskRecord? {
        val before = task(id) ?: return null
        val after = write() ?: return null
        undoHistory.recordEdits(listOf(before to after.asSyncRecord()))
        return after
    }

    private suspend fun closeTask(id: String, write: suspend () -> TaskRecord?): TaskRecord? {
        val before = task(id) ?: return null
        val nextId = mutator.nextOccurrenceId(id)
        val result = write() ?: return null
        val after = task(id) ?: result.asSyncRecord()
        val spawned = nextId?.let { task(it) }
        undoHistory.recordEdits(listOf(before to after), listOfNotNull(spawned))
        return after.asTaskRecord()
    }

    suspend fun toggleToday(id: String): TaskRecord? {
        val current = task(id) ?: return null
        val isToday = current.fields[RegistryEntityFields.Task.TODAY].booleanValue() == true
        return editTaskOrNull(id) { mutator.setToday(id, !isToday) }
    }

    suspend fun toggleStar(id: String): TaskRecord? {
        val current = task(id) ?: return null
        val isStarred = current.fields[RegistryEntityFields.Task.STARRED].booleanValue() == true
        return editTaskOrNull(id) { mutator.setStarred(id, !isStarred) }
    }

    suspend fun duplicate(id: String): TaskRecord? {
        val created = mutator.duplicate(id) ?: return null
        undoHistory.recordCreated(created.asSyncRecord())
        return created
    }

    suspend fun cancel(id: String): TaskRecord? = closeTask(id) { mutator.cancel(id) }

    suspend fun delete(id: String): TaskRecord? = editTaskOrNull(id) { mutator.delete(id) }

    suspend fun restore(id: String): TaskRecord? = editTaskOrNull(id) { mutator.restore(id) }

    suspend fun purge(id: String): Boolean = mutator.purge(id)

    suspend fun acceptReview(id: String): TaskRecord? = closeTask(id) { mutator.acceptReview(id) }

    suspend fun keepFaded(id: String): TaskRecord? = editTaskOrNull(id) { mutator.keepFaded(id) }

    suspend fun letGoFaded(id: String): TaskRecord? = editTaskOrNull(id) { mutator.letGoFaded(id) }

    suspend fun add(title: String, location: DesktopLocation = DesktopLocation.Smart(RegistryDestinationIds.INBOX)): TaskRecord {
        requirePlace(location)
        return when (location) {
            is DesktopLocation.Smart -> mutator.create(title, today = location.id == RegistryDestinationIds.TODAY)
            is DesktopLocation.Area -> mutator.create(title, area = location.id)
            is DesktopLocation.Project -> mutator.create(title, project = location.id).also { created ->
                // A new Checklist item with no section joins the core's suggested group (#860).
                mutator.placeChecklistItem(created.id, created.title) { group ->
                    RegistryCatalog.checklistGroupTitle(group, Locale.getDefault().toLanguageTag())
                }
            }
            is DesktopLocation.Section -> mutator.create(title, project = location.projectId, heading = location.id)
        }
    }

    suspend fun addArea(title: String): DesktopLocation.Area {
        val position = store.records(RegistryEntityNames.AREA).count { it.deletedAt == null }.toLong()
        val record = entityMutator.create(
            RegistryEntityNames.AREA,
            mapOf(
                RegistryEntityFields.Area.TITLE to JsonValue.StringValue(title.trim()),
                RegistryEntityFields.Area.POSITION to JsonValue.IntegerValue(position),
            ),
        )
        return DesktopLocation.Area(record.id)
    }

    suspend fun addProject(title: String, area: DesktopLocation.Area?): DesktopLocation.Project {
        if (area != null) requirePlace(area)
        val position = store.records(RegistryEntityNames.PROJECT).count {
            it.deletedAt == null &&
                it.fields[RegistryEntityFields.Project.STATUS].stringValue() == RegistryEntityEnums.ProjectStatus.ACTIVE &&
                it.fields[RegistryEntityFields.Project.AREA].stringValue() == area?.id
        }.toLong()
        val fields = buildMap {
            put(RegistryEntityFields.Project.TITLE, JsonValue.StringValue(title.trim()))
            put(RegistryEntityFields.Project.STATUS, JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.ACTIVE))
            put(RegistryEntityFields.Project.POSITION, JsonValue.IntegerValue(position))
            area?.let { put(RegistryEntityFields.Project.AREA, JsonValue.StringValue(it.id)) }
        }
        return DesktopLocation.Project(entityMutator.create(RegistryEntityNames.PROJECT, fields).id)
    }

    suspend fun addSection(title: String, project: DesktopLocation.Project): DesktopLocation.Section {
        requirePlace(project)
        val places = places()
        val position = (places.sections[project.id].orEmpty().mapNotNull(DesktopPlace::position).maxOrNull() ?: -1.0) + 1
        val heading = mutator.createHeading(title, project.id, position)
        return DesktopLocation.Section(project.id, heading.id)
    }

    suspend fun renamePlace(location: DesktopLocation, title: String) {
        requirePlace(location)
        when (location) {
            is DesktopLocation.Area -> checkNotNull(entityMutator.update(
                RegistryEntityNames.AREA,
                location.id,
                mapOf(RegistryEntityFields.Area.TITLE to JsonValue.StringValue(title.trim())),
            ))
            is DesktopLocation.Project -> checkNotNull(entityMutator.update(
                RegistryEntityNames.PROJECT,
                location.id,
                mapOf(RegistryEntityFields.Project.TITLE to JsonValue.StringValue(title.trim())),
            ))
            is DesktopLocation.Section -> checkNotNull(mutator.rename(location.id, title))
            is DesktopLocation.Smart -> error("Cannot rename a smart list")
        }
    }

    suspend fun move(id: String, location: DesktopLocation) {
        requirePlace(location)
        val record = checkNotNull(task(id))
        val source = TaskSnapshot.from(record)
        check(!source.isHeading && source.deletedAt == null && source.status == RegistryEntityEnums.TaskStatus.OPEN)
        val heading = record.fields[RegistryEntityFields.Task.HEADING].stringValue()
        val moved = when (location) {
            is DesktopLocation.Smart -> {
                require(location.id == RegistryDestinationIds.INBOX)
                mutator.moveToList(id, area = null, project = null)
            }
            is DesktopLocation.Area -> mutator.moveToList(id, area = location.id, project = null)
            is DesktopLocation.Project -> {
                if (source.project == location.id && heading != null) {
                    mutator.updateFields(id, mapOf(RegistryEntityFields.Task.HEADING to JsonValue.Null))
                } else {
                    mutator.moveToList(id, area = null, project = location.id)
                }
            }
            is DesktopLocation.Section -> {
                if (source.project == location.projectId && heading == location.id) return
                mutator.updateFields(id, mapOf(
                    RegistryEntityFields.Task.AREA to JsonValue.Null,
                    RegistryEntityFields.Task.PROJECT to JsonValue.StringValue(location.projectId),
                    RegistryEntityFields.Task.HEADING to JsonValue.StringValue(location.id),
                ))
            }
        }
        checkNotNull(moved)
    }

    private suspend fun requirePlace(location: DesktopLocation) {
        when (location) {
            is DesktopLocation.Smart -> Unit
            is DesktopLocation.Area -> {
                val area = store.record(RegistryEntityNames.AREA, location.id)
                require(area != null && area.deletedAt == null)
            }
            is DesktopLocation.Project -> {
                val project = store.record(RegistryEntityNames.PROJECT, location.id)
                require(project != null && project.deletedAt == null &&
                    project.fields[RegistryEntityFields.Project.STATUS].stringValue() == RegistryEntityEnums.ProjectStatus.ACTIVE)
            }
            is DesktopLocation.Section -> {
                requirePlace(DesktopLocation.Project(location.projectId))
                val heading = task(location.id)?.let(TaskSnapshot::from)
                require(heading != null && heading.isHeading && heading.project == location.projectId &&
                    heading.deletedAt == null && heading.status == RegistryEntityEnums.TaskStatus.OPEN)
            }
        }
    }

    suspend fun rename(id: String, title: String) = mutator.rename(id, title)
    /**
     * The row checkbox. A Checklist row checks and reopens with the core patch
     * as one undo step, so Undo brings back the date it cleared (#860).
     */
    suspend fun complete(id: String): TaskRecord? {
        if (!mutator.isChecklistRow(id)) return closeTask(id) { mutator.complete(id) }
        val checked = task(id)?.fields?.get(RegistryEntityFields.Task.STATUS).stringValue() ==
            RegistryEntityEnums.TaskStatus.CHECKLIST_CHECKED
        return editTaskOrNull(id) { if (checked) mutator.reopen(id) else mutator.complete(id) }
    }
    /**
     * The Checklist add-field suggestions for [query] in the project behind [location] (#896):
     * the core's matches, shared with Android. Null when [location] is not in a Checklist.
     */
    suspend fun checklistSuggestions(location: DesktopLocation, query: String, languageTag: String): List<ChecklistSuggestion>? {
        val projectId = when (location) {
            is DesktopLocation.Project -> location.id
            is DesktopLocation.Section -> location.projectId
            else -> return null
        }
        return sharedChecklistSuggestions(
            project = store.record(RegistryEntityNames.PROJECT, projectId),
            allRows = store.records(RegistryEntityNames.TASK),
            query = query,
            languageTag = languageTag,
        )
    }

    /** Reopens a checked Checklist row from a suggestion, with the core patch as one undo step. */
    suspend fun reopenChecklistRow(id: String): TaskRecord? = editTaskOrNull(id) { mutator.reopen(id) }

    /** Reopens a row checked during its settle (a second tap on the box). */
    suspend fun reopen(id: String): TaskRecord? = mutator.reopen(id)

    /** A Checklist row moves to Checked at once, with no settle (#860). */
    suspend fun isChecklistRow(id: String): Boolean = mutator.isChecklistRow(id)

    suspend fun rejected() = store.notSyncedOperations()
}

/**
 * The fixture workspace: its own SQLite file and the in-process [FixtureTransport]. The window uses it
 * with `--fixture`; the smoke check (`SpikeSmoke`) and CI use it, so they need no network.
 */
internal class SpikeWorkspace private constructor(
    private val driver: JdbcSqliteDriver,
    sqlStore: SqlDelightTaskStore,
    transport: FixtureTransport,
    clock: DayClock,
    identity: ClientIdentity,
    attachmentRoot: Path,
    importLedgerRoot: Path,
) : DesktopTaskWorkspace(
    sqlStore,
    { sqlStore.activeTasks() },
    clock,
    identity,
    attachmentRoot,
    importLedgerRoot = importLedgerRoot,
), AutoCloseable {
    constructor(
        path: Path,
        transport: FixtureTransport,
        clock: DayClock = SystemDayClock(),
        identity: ClientIdentity = DesktopHost.current().identity,
    ) : this(
        openDatabase(path),
        transport,
        clock,
        identity,
        path.toAbsolutePath().parent.resolve("attachments-${path.fileName}"),
        path.toAbsolutePath().parent.resolve("imports-${path.fileName}"),
    )

    private constructor(
        driver: JdbcSqliteDriver,
        transport: FixtureTransport,
        clock: DayClock,
        identity: ClientIdentity,
        attachmentRoot: Path,
        importLedgerRoot: Path,
    ) : this(
        driver,
        SqlDelightTaskStore(SeptenaDatabase(driver)),
        transport,
        clock,
        identity,
        attachmentRoot,
        importLedgerRoot,
    )

    private val syncEngine = TaskSyncEngine(sqlStore, transport, clock)

    suspend fun sync() = syncEngine.sync()

    override fun close() = driver.close()
}

private fun openDatabase(path: Path): JdbcSqliteDriver {
    val create = Files.notExists(path)
    val driver = JdbcSqliteDriver("jdbc:sqlite:${path.toAbsolutePath()}")
    try {
        if (create) SeptenaDatabase.Schema.create(driver)
        return driver
    } catch (failure: Throwable) {
        driver.close()
        throw failure
    }
}

/** In-process fixture. Its rows, acknowledgements, and connectivity stay inside the spike. */
internal class FixtureTransport(clock: DayClock = SystemDayClock()) : SyncTransport {
    var online = true
    private val changes = mutableListOf<SyncChange>()
    private val records = mutableMapOf<Pair<String, String>, SyncRecord>()
    private val results = mutableMapOf<String, SyncOperationResult>()
    private val turnSequences = mutableMapOf<String, Long>()

    init {
        val now = clock.now()
        val today = clock.today(now)
        val stamp = WireTimestamp.format(now)
        listOf(
            TaskRecord("seedtask0001", TaskRecord.createFields(
                title = "Example task from sync",
                created = today.toString(),
                createdAt = stamp,
                sourceClient = "Spike fixture",
            ), revision = 1),
            TaskRecord("seedtask0002", TaskRecord.createFields(
                title = "Example scheduled task",
                created = today.toString(),
                createdAt = stamp,
                scheduled = today.plusDays(1).toString(),
                sourceClient = "Spike fixture",
            ), revision = 1),
        ).forEach { recordChange(it.asSyncRecord()) }
        recordChange(SyncRecord(RegistryEntityNames.CONVO, "seedtask0001", mapOf(
            RegistryEntityFields.Convo.ASSIGNEE to JsonValue.StringValue(RegistryEntityEnums.ConvoAssignee.CLAUDE),
        ), revision = 1))
        recordTurn("seedtask0001", mapOf(
            "role" to JsonValue.StringValue(RegistryEntityEnums.ConvoTurnRole.PROVIDER),
            "step" to JsonValue.StringValue(RegistryEntityEnums.ConvoTurnStep.CONFIRM),
            "question" to JsonValue.StringValue("Which part should I check first?"),
            "options" to JsonValue.ArrayValue(listOf("Installer", "Task lists").map(JsonValue::StringValue)),
            "ts" to JsonValue.StringValue(stamp),
        ))
        recordChange(SyncRecord(RegistryEntityNames.AREA, "seedarea0001", mapOf(
            RegistryEntityFields.Area.TITLE to JsonValue.StringValue("Example area"),
        ), revision = 1))
        recordChange(SyncRecord(RegistryEntityNames.PROJECT, "seedproj0001", mapOf(
            RegistryEntityFields.Project.TITLE to JsonValue.StringValue("Example project"),
            RegistryEntityFields.Project.STATUS to JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.ACTIVE),
            RegistryEntityFields.Project.AREA to JsonValue.StringValue("seedarea0001"),
        ), revision = 1))
        recordChange(TaskRecord("seedhead0001", TaskRecord.createFields(
            title = "Example section",
            created = today.toString(),
            createdAt = stamp,
            project = "seedproj0001",
            kind = RegistryEntityEnums.TaskKind.HEADING,
            sourceClient = "Spike fixture",
        ), revision = 1).asSyncRecord())
    }

    fun pushedCount() = results.size

    override suspend fun push(operations: List<SyncOperation>): SyncPushResponse {
        if (!online) throw IOException("Fixture is offline")
        val applied = operations.map { operation ->
            results.getOrPut(operation.clientOpId) {
                when (operation) {
                    is SyncOperation.Upsert -> {
                        val previous = records[operation.entity to operation.id]
                        val revision = (previous?.revision ?: 0L) + 1L
                        recordChange(SyncRecord(operation.entity, operation.id, previous?.fields.orEmpty() + operation.fields, revision))
                        SyncOperationResult(operation.clientOpId, SyncResultStatus.APPLIED, revision, changes.size.toLong())
                    }
                    is SyncOperation.AppendTurn -> SyncOperationResult(
                        operation.clientOpId, SyncResultStatus.APPLIED, sequence = recordTurn(operation.taskId, operation.turn),
                    )
                    is SyncOperation.Delete -> error("The fixture does not accept deletes")
                }
            }
        }
        return SyncPushResponse(changes.size.toLong(), applied)
    }

    override suspend fun pull(
        since: Long,
        limit: Int,
        includeSettings: Boolean,
        includeChecklists: Boolean,
        includeTags: Boolean,
        includeRefs: Boolean,
        includeDoSessions: Boolean,
    ): SyncPullPage {
        if (!online) throw IOException("Fixture is offline")
        val page = changes.drop(since.toInt()).take(limit)
        val next = since + page.size
        return SyncPullPage(changes = page, nextSince = next, hasMore = next < changes.size)
    }

    private fun recordChange(record: SyncRecord) {
        records[record.entity to record.id] = record
        changes += SyncChange(
            record.entity,
            record.fields + mapOf(
                "id" to JsonValue.StringValue(record.id),
                "rev" to JsonValue.IntegerValue(requireNotNull(record.revision)),
            ),
        )
    }

    private fun recordTurn(taskId: String, turn: Map<String, JsonValue>): Long {
        val sequence = (turnSequences[taskId] ?: 0L) + 1L
        turnSequences[taskId] = sequence
        changes += SyncChange("turn", turn + mapOf(
            "taskId" to JsonValue.StringValue(taskId),
            "seq" to JsonValue.IntegerValue(sequence),
        ))
        return sequence
    }
}
