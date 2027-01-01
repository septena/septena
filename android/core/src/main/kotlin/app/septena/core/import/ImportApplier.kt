package app.septena.core.importing

import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.RegistryEntityMutator
import app.septena.core.SyncRecord
import app.septena.core.TaskAddedVia
import app.septena.core.TaskMutator
import app.septena.core.TaskRefMutator
import app.septena.core.TaskStore
import app.septena.core.TaskUndoHistory
import app.septena.core.WireTimestamp
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.stringValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.yield

/**
 * Apply, fill and undo (docs/MOVING_IN_SPEC.md §4.3, §4.5, I5). Every write
 * goes through [TaskMutator], [RegistryEntityMutator] and [TaskRefMutator],
 * so imported rows sync, notify and order like any other edit. Pure JVM.
 */
data class ImportUndoResult(
    val deleted: Int = 0,
    /** Created rows left in place because the user changed them since. */
    val keptEdited: Int = 0,
    /** Imported areas/projects left because they now hold the user's own tasks. */
    val keptNonEmpty: Int = 0,
)

data class ImportFillTarget(
    val taskId: String,
    val checklist: List<ImportChecklistItem> = emptyList(),
    val tags: List<String> = emptyList(),
    val starred: Boolean = false,
)

object ImportApplier {
    private const val FINGERPRINT_SEPARATOR = "\u001F"

    /** The snapshot [ImportPlanner.plan] needs. */
    suspend fun existing(store: TaskStore, ledger: ImportLedger): ImportExisting {
        val areas = store.records(RegistryEntityNames.AREA).filter { it.deletedAt == null }
        val projects = store.records(RegistryEntityNames.PROJECT).filter { it.deletedAt == null }
        val tasks = store.records(RegistryEntityNames.TASK).filter { it.deletedAt == null }
        return ImportExisting(
            areas = areas.map {
                ExistingArea(
                    id = it.id,
                    title = it.fields[RegistryEntityFields.Area.TITLE].stringValue().orEmpty(),
                )
            },
            projects = projects.map {
                ExistingProject(
                    id = it.id,
                    title = it.fields[RegistryEntityFields.Project.TITLE].stringValue().orEmpty(),
                    area = it.fields[RegistryEntityFields.Project.AREA].stringValue(),
                )
            },
            liveTaskIds = tasks.mapTo(HashSet()) { it.id },
            liveAreaIds = areas.mapTo(HashSet()) { it.id },
            liveProjectIds = projects.mapTo(HashSet()) { it.id },
            lineage = ledger.lineage(),
        )
    }

    suspend fun apply(
        plan: ImportPlan,
        store: TaskStore,
        ledger: ImportLedger,
        taskMutator: TaskMutator,
        entityMutator: RegistryEntityMutator,
        taskRefMutator: TaskRefMutator,
        clock: DayClock,
        undoHistory: TaskUndoHistory? = null,
        onProgress: ((Double) -> Unit)? = null,
    ): ImportLedgerBatch {
        val source = "import:${plan.source.app}"
        val items = mutableListOf<ImportLedgerItem>()
        val createdRecords = mutableListOf<SyncRecord>()
        var batch = ImportLedgerBatch(
            id = plan.batchId,
            source = plan.source,
            options = plan.options,
            state = ImportBatchState.APPLYING,
            startedAt = clock.now(),
            report = plan.report,
            items = emptyList(),
            bundle = plan.bundle,
        )
        ledger.save(batch)

        val total = (plan.areas.size + plan.projects.size + plan.headings.size + plan.tasks.size).toDouble()
        var done = 0.0
        fun record(item: ImportLedgerItem) {
            items += item
            done += 1.0
            if (total > 0.0) onProgress?.invoke(done / total)
            if (items.size % 50 == 0) {
                batch = batch.copy(items = items.toList())
                ledger.save(batch)
            }
        }

        try {
            val todayString = clock.today(clock.now()).toString()
            for (area in plan.areas) {
                var areaTitle: String? = null
                if (area.action == ImportItemAction.Create) {
                    val fields = linkedMapOf<String, JsonValue>(
                        RegistryEntityFields.Area.TITLE to JsonValue.StringValue(area.title),
                    )
                    area.notes?.let { fields[RegistryEntityFields.Area.CONTEXT] = JsonValue.StringValue(it) }
                    area.emoji?.take(16)?.takeIf(String::isNotBlank)?.let {
                        fields[RegistryEntityFields.Area.EMOJI] = JsonValue.StringValue(it)
                    }
                    val created = entityMutator.create(RegistryEntityNames.AREA, fields, explicitId = area.septenaId)
                    createdRecords += created
                    areaTitle = created.fields[RegistryEntityFields.Area.TITLE].stringValue()
                }
                record(
                    ImportLedgerItem(
                        entity = ImportEntity.AREA,
                        sourceId = area.sourceId,
                        septenaId = area.septenaId,
                        action = area.action,
                        fingerprint = if (area.action == ImportItemAction.Create) areaTitle else null,
                    ),
                )
            }

            for (project in plan.projects) {
                var projectTitle: String? = null
                if (project.action == ImportItemAction.Create) {
                    val fields = linkedMapOf<String, JsonValue>(
                        RegistryEntityFields.Project.TITLE to JsonValue.StringValue(project.title),
                        RegistryEntityFields.Project.STATUS to JsonValue.StringValue(project.status.wireValue),
                        RegistryEntityFields.Project.CREATED to JsonValue.StringValue(todayString),
                    )
                    project.areaSeptenaId?.let {
                        fields[RegistryEntityFields.Project.AREA] = JsonValue.StringValue(it)
                    }
                    project.notes?.let {
                        fields[RegistryEntityFields.Project.NOTES] = JsonValue.StringValue(it)
                    }
                    val created = entityMutator.create(RegistryEntityNames.PROJECT, fields, explicitId = project.septenaId)
                    createdRecords += created
                    projectTitle = created.fields[RegistryEntityFields.Project.TITLE].stringValue()
                }
                record(
                    ImportLedgerItem(
                        entity = ImportEntity.PROJECT,
                        sourceId = project.sourceId,
                        septenaId = project.septenaId,
                        action = project.action,
                        fingerprint = if (project.action == ImportItemAction.Create) projectTitle else null,
                    ),
                )
            }

            // Headings before their member tasks so the link resolves.
            val headingIdBySource = linkedMapOf<String, String>()
            for (heading in plan.headings) {
                val created = taskMutator.createHeading(
                    title = heading.title,
                    project = heading.projectSeptenaId,
                    position = heading.position,
                )
                createdRecords += store.record(RegistryEntityNames.TASK, created.id) ?: continue
                headingIdBySource[heading.sourceId] = created.id
                record(
                    ImportLedgerItem(
                        entity = ImportEntity.HEADING,
                        sourceId = heading.sourceId,
                        septenaId = created.id,
                        action = ImportItemAction.Create,
                        fingerprint = fingerprint(created.id, store),
                    ),
                )
            }

            for (task in plan.tasks) {
                val resolvedHeading = task.headingSourceId?.let(headingIdBySource::get) ?: task.existingHeadingId
                val created = taskMutator.create(
                    title = task.title,
                    area = task.areaSeptenaId,
                    project = task.projectSeptenaId,
                    scheduled = task.scheduled,
                    deadline = task.deadline,
                    today = task.today,
                    notes = task.notes,
                    source = source,
                    heading = resolvedHeading,
                    position = task.position,
                    addedVia = TaskAddedVia.IMPORT,
                )
                task.reminder?.let { reminder ->
                    taskMutator.setReminder(created.id, reminder.fireAt, reminder.mode.wireValue)
                }
                task.recurrence?.let { recurrence ->
                    taskMutator.setRepeat(created.id, recurrence.toRecurrenceRule())
                }
                for (ref in task.refs) {
                    taskRefMutator.add(
                        taskId = created.id,
                        input = ref.key,
                        role = ref.role ?: RegistryEntityEnums.TaskRefRole.ABOUT,
                        snapshot = ref.snapshot?.toJsonFields(),
                    )
                }
                writeMapped(
                    taskId = created.id,
                    checklist = task.checklist,
                    tags = task.tags,
                    starred = task.starred,
                    store = store,
                    taskMutator = taskMutator,
                    entityMutator = entityMutator,
                    clock = clock,
                )
                when (task.status) {
                    ImportTaskStatus.OPEN -> Unit
                    ImportTaskStatus.DONE -> taskMutator.complete(created.id)
                    ImportTaskStatus.CANCELLED -> taskMutator.cancel(created.id)
                }
                if (task.trashed) {
                    taskMutator.delete(created.id)
                }
                store.record(RegistryEntityNames.TASK, created.id)?.let { createdRecords += it }
                record(
                    ImportLedgerItem(
                        entity = ImportEntity.TASK,
                        sourceId = task.sourceId,
                        septenaId = created.id,
                        action = ImportItemAction.Create,
                        fingerprint = fingerprint(created.id, store),
                    ),
                )
                if (items.size % 25 == 0) yield()
            }
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            batch = batch.copy(
                state = ImportBatchState.PARTIAL,
                finishedAt = clock.now(),
                items = items.toList(),
                lastError = error.message ?: error.javaClass.simpleName,
            )
            runCatching { ledger.save(batch) }
            if (createdRecords.isNotEmpty()) {
                undoHistory?.recordCreatedBatch(createdRecords)
            }
            throw error
        }

        batch = batch.copy(
            state = ImportBatchState.APPLIED,
            finishedAt = clock.now(),
            items = items.toList(),
        )
        ledger.save(batch)
        if (createdRecords.isNotEmpty()) {
            undoHistory?.recordCreatedBatch(createdRecords)
        }
        return batch
    }

    /**
     * Writes checklist, tags and star onto a task: checklist items in order,
     * tags matched by name (case-insensitive, trimmed) or created, the star when set.
     */
    suspend fun writeMapped(
        taskId: String,
        checklist: List<ImportChecklistItem>?,
        tags: List<String>?,
        starred: Boolean,
        store: TaskStore,
        taskMutator: TaskMutator,
        entityMutator: RegistryEntityMutator,
        clock: DayClock,
    ) {
        val nowStamp = WireTimestamp.format(clock.now())
        checklist.orEmpty()
            .take(RegistryEntityLimits.MAX_CHECKLIST_ITEMS_PER_TASK.toInt())
            .forEachIndexed { index, item ->
                val title = item.title.trim().take(RegistryEntityLimits.TITLE_MAX.toInt())
                if (title.isEmpty()) return@forEachIndexed
                val fields = linkedMapOf<String, JsonValue>(
                    RegistryEntityFields.ChecklistItem.TASK_ID to JsonValue.StringValue(taskId),
                    RegistryEntityFields.ChecklistItem.TITLE to JsonValue.StringValue(title),
                    RegistryEntityFields.ChecklistItem.CHECKED to JsonValue.BooleanValue(item.done),
                    RegistryEntityFields.ChecklistItem.POSITION to JsonValue.DecimalValue(index.toDouble()),
                    RegistryEntityFields.ChecklistItem.CREATED_AT to JsonValue.StringValue(nowStamp),
                )
                if (item.done) {
                    fields[RegistryEntityFields.ChecklistItem.CHECKED_AT] = JsonValue.StringValue(nowStamp)
                }
                entityMutator.create(RegistryEntityNames.CHECKLIST_ITEM, fields)
            }

        if (!tags.isNullOrEmpty()) {
            val liveTags = store.records(RegistryEntityNames.TAG)
                .filter { it.deletedAt == null }
                .associateBy { it.fields[RegistryEntityFields.Tag.NAME].stringValue()?.trim()?.lowercase().orEmpty() }
                .toMutableMap()
            val tagIds = mutableListOf<String>()
            for (rawName in tags) {
                val trimmed = rawName.trim().take(RegistryEntityLimits.TAG_NAME_MAX.toInt())
                if (trimmed.isEmpty()) continue
                val key = trimmed.lowercase()
                val existingTag = liveTags[key]
                val tag = existingTag ?: entityMutator.create(
                    RegistryEntityNames.TAG,
                    mapOf(RegistryEntityFields.Tag.NAME to JsonValue.StringValue(trimmed)),
                ).also { liveTags[key] = it }
                if (tag.id !in tagIds && tagIds.size < RegistryEntityLimits.MAX_TAGS_PER_TASK.toInt()) {
                    tagIds += tag.id
                }
            }
            if (tagIds.isNotEmpty()) {
                taskMutator.setTags(taskId, tagIds)
            }
        }

        if (starred) {
            taskMutator.setStarred(taskId, true)
        }
    }

    suspend fun fillTargets(batch: ImportLedgerBatch, store: TaskStore): List<ImportFillTarget> {
        if (batch.isLegacy) return emptyList()
        if (batch.state != ImportBatchState.APPLIED && batch.state != ImportBatchState.PARTIAL) return emptyList()
        if (!batch.fills.isNullOrEmpty()) return emptyList()

        val written = batch.report.fields
            .filter { it.disposition == ImportFieldDisposition.MAPPED }
            .mapTo(HashSet()) { it.field }
        val bundleTasks = batch.bundle.tasks.associateBy { it.sourceId }
        val tasksWithChecklist = store.records(RegistryEntityNames.CHECKLIST_ITEM)
            .filter { it.deletedAt == null }
            .mapNotNullTo(HashSet()) { it.fields[RegistryEntityFields.ChecklistItem.TASK_ID].stringValue() }

        val out = mutableListOf<ImportFillTarget>()
        for (item in batch.items) {
            if (item.entity != ImportEntity.TASK || item.action != ImportItemAction.Create) continue
            val source = bundleTasks[item.sourceId] ?: continue
            val row = store.record(RegistryEntityNames.TASK, item.septenaId)
            val current = if (row != null && row.deletedAt == null) {
                val tagList = (row.fields[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)?.values.orEmpty()
                ImportFill.Current(
                    hasChecklist = item.septenaId in tasksWithChecklist,
                    hasTags = tagList.isNotEmpty(),
                    starred = row.fields[RegistryEntityFields.Task.STARRED].booleanValue() == true,
                )
            } else {
                null
            }
            val decision = ImportFill.decide(
                source = ImportFill.Source(
                    checklistCount = source.checklist?.size ?: 0,
                    tagCount = source.tags?.size ?: 0,
                    starred = source.starred == true,
                ),
                current = current,
                alreadyWritten = written,
            )
            if (!decision.any) continue
            out += ImportFillTarget(
                taskId = item.septenaId,
                checklist = if (decision.checklist) source.checklist.orEmpty() else emptyList(),
                tags = if (decision.tags) source.tags.orEmpty() else emptyList(),
                starred = decision.star,
            )
        }
        return out
    }

    suspend fun fillPreview(batch: ImportLedgerBatch, store: TaskStore, clock: DayClock): ImportFillRecord =
        countFill(fillTargets(batch, store), clock)

    suspend fun fillMapped(
        batchId: String,
        store: TaskStore,
        ledger: ImportLedger,
        taskMutator: TaskMutator,
        entityMutator: RegistryEntityMutator,
        clock: DayClock,
    ): ImportFillRecord {
        val batch = ledger.load(batchId)
        val targets = fillTargets(batch, store)
        for (target in targets) {
            writeMapped(
                taskId = target.taskId,
                checklist = target.checklist,
                tags = target.tags,
                starred = target.starred,
                store = store,
                taskMutator = taskMutator,
                entityMutator = entityMutator,
                clock = clock,
            )
        }
        val record = countFill(targets, clock)
        if (!record.isEmpty) {
            ledger.save(batch.copy(fills = batch.fills.orEmpty() + record))
        }
        return record
    }

    private fun countFill(targets: List<ImportFillTarget>, clock: DayClock): ImportFillRecord = ImportFillRecord(
        date = clock.now(),
        checklists = targets.count { it.checklist.isNotEmpty() },
        tags = targets.count { it.tags.isNotEmpty() },
        stars = targets.count { it.starred },
    )

    /**
     * Deletes (to Recently Deleted) what the batch created and the user has
     * not touched. Never purges, never deletes a merged container, never
     * deletes a container that now holds the user's own rows.
     */
    suspend fun undo(
        batchId: String,
        store: TaskStore,
        ledger: ImportLedger,
        taskMutator: TaskMutator,
        entityMutator: RegistryEntityMutator,
    ): ImportUndoResult {
        val batch = ledger.load(batchId)
        if (batch.isLegacy) throw ImportException.LegacyBatchNotUndoable()
        if (batch.state == ImportBatchState.UNDONE) return ImportUndoResult()

        var deleted = 0
        var keptEdited = 0
        var keptNonEmpty = 0
        val kept = mutableListOf<String>()
        val created = batch.items.filter { it.action == ImportItemAction.Create }
        val createdIds = created.mapTo(HashSet()) { it.septenaId }

        // Tasks first, headings after (deleting a heading dissolves its members).
        for (entity in listOf(ImportEntity.TASK, ImportEntity.HEADING)) {
            for (item in created) {
                if (item.entity != entity) continue
                val fp = fingerprint(item.septenaId, store) ?: continue
                if (fp == item.fingerprint) {
                    taskMutator.delete(item.septenaId)
                    deleted += 1
                } else {
                    keptEdited += 1
                    kept += item.septenaId
                }
            }
        }

        val liveTasks = store.records(RegistryEntityNames.TASK).filter { it.deletedAt == null }
        val projects = store.records(RegistryEntityNames.PROJECT)
        val areas = store.records(RegistryEntityNames.AREA)

        for (item in created) {
            if (item.entity != ImportEntity.PROJECT) continue
            val project = projects.firstOrNull { it.id == item.septenaId } ?: continue
            if (project.deletedAt != null) continue
            val holdsUserTasks = liveTasks.any {
                it.fields[RegistryEntityFields.Task.PROJECT].stringValue() == item.septenaId &&
                    it.id !in createdIds
            }
            if (holdsUserTasks) {
                keptNonEmpty += 1
                kept += item.septenaId
                continue
            }
            if (project.fields[RegistryEntityFields.Project.TITLE].stringValue() != item.fingerprint) {
                keptEdited += 1
                kept += item.septenaId
                continue
            }
            entityMutator.delete(RegistryEntityNames.PROJECT, item.septenaId)
            deleted += 1
        }

        for (item in created) {
            if (item.entity != ImportEntity.AREA) continue
            val area = areas.firstOrNull { it.id == item.septenaId } ?: continue
            if (area.deletedAt != null) continue
            val holdsTasks = liveTasks.any {
                it.fields[RegistryEntityFields.Task.AREA].stringValue() == item.septenaId &&
                    it.id !in createdIds
            }
            val holdsProjects = projects.any {
                it.deletedAt == null &&
                    it.fields[RegistryEntityFields.Project.AREA].stringValue() == item.septenaId &&
                    (it.id !in createdIds || it.id in kept)
            }
            if (holdsTasks || holdsProjects) {
                keptNonEmpty += 1
                kept += item.septenaId
                continue
            }
            if (area.fields[RegistryEntityFields.Area.TITLE].stringValue() != item.fingerprint) {
                keptEdited += 1
                kept += item.septenaId
                continue
            }
            entityMutator.delete(RegistryEntityNames.AREA, item.septenaId)
            deleted += 1
        }

        ledger.save(
            batch.copy(
                state = ImportBatchState.UNDONE,
                keptOnUndo = kept,
            ),
        )
        return ImportUndoResult(deleted = deleted, keptEdited = keptEdited, keptNonEmpty = keptNonEmpty)
    }

    /** The fields a user edit would change, as the store holds them now. Nil when gone or deleted. */
    suspend fun fingerprint(taskId: String, store: TaskStore): String? {
        val row = store.record(RegistryEntityNames.TASK, taskId) ?: return null
        if (row.deletedAt != null) return null
        val f = row.fields
        return listOf(
            f[RegistryEntityFields.Task.TITLE].stringValue().orEmpty(),
            f[RegistryEntityFields.Task.NOTES].stringValue().orEmpty(),
            f[RegistryEntityFields.Task.STATUS].stringValue().orEmpty(),
            f[RegistryEntityFields.Task.SCHEDULED].stringValue().orEmpty(),
            f[RegistryEntityFields.Task.DEADLINE].stringValue().orEmpty(),
            if (f[RegistryEntityFields.Task.TODAY].booleanValue() == true) "1" else "0",
            f[RegistryEntityFields.Task.AREA].stringValue().orEmpty(),
            f[RegistryEntityFields.Task.PROJECT].stringValue().orEmpty(),
            f[RegistryEntityFields.Task.HEADING].stringValue().orEmpty(),
        ).joinToString(FINGERPRINT_SEPARATOR)
    }
}
