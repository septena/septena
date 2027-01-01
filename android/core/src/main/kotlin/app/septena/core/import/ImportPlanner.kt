package app.septena.core.importing

import app.septena.core.generated.RegistryEntityEnums
import app.septena.sharedcore.parseRef
import java.security.SecureRandom
import java.time.LocalDate
import java.util.Locale
import java.util.UUID

/**
 * The dry run (docs/MOVING_IN_SPEC.md §4.1). Pure: bundle + snapshot of what
 * the user already has + options -> plan the applier runs and report the
 * preview shows. No store, no mutators, no source knowledge.
 */
data class ImportOptions(
    val includeCompleted: Boolean = false,
    val includeCancelled: Boolean = false,
    val includeTrashed: Boolean = false,
    /** A source area/project whose title matches a live Septena one maps onto it. */
    val mergeMatchingTitles: Boolean = true,
    /** Retired. Checklists are `mapped` since I5 (#76); kept so older ledgers still decode. */
    val checklistIntoNotes: Boolean = false,
    /** Retired. Tags are `mapped` since I5 (#96); kept so older ledgers still decode. */
    val tagsIntoNotes: Boolean = false,
    /** Re-create items imported before and deleted since. */
    val reimportDeleted: Boolean = false,
)

data class ExistingArea(val id: String, val title: String)

data class ExistingProject(val id: String, val title: String, val area: String?)

/** What the user already has, read once by the caller ([ImportApplier.existing]). */
data class ImportExisting(
    val areas: List<ExistingArea> = emptyList(),
    val projects: List<ExistingProject> = emptyList(),
    val liveTaskIds: Set<String> = emptySet(),
    val liveAreaIds: Set<String> = emptySet(),
    val liveProjectIds: Set<String> = emptySet(),
    /** Prior imports: lineage key -> the Septena id that item became. */
    val lineage: Map<ImportLineageKey, String> = emptyMap(),
)

enum class ImportEntity(val wireValue: String) {
    AREA("area"),
    PROJECT("project"),
    HEADING("heading"),
    TASK("task");

    companion object {
        fun fromWire(value: String): ImportEntity =
            entries.firstOrNull { it.wireValue == value }
                ?: error("Unknown ImportEntity '$value'")
    }
}

enum class ImportItemAction(val wireValue: String) {
    Create("create"),
    Merge("merge");

    companion object {
        fun fromWire(value: String): ImportItemAction =
            entries.firstOrNull { it.wireValue == value }
                ?: error("Unknown ImportItemAction '$value'")
    }
}

/** Identifies one source item across batches. The account keeps two accounts apart. */
data class ImportLineageKey(
    val app: String,
    val account: String?,
    val entity: ImportEntity,
    val sourceId: String,
)

data class ImportPlannedArea(
    val sourceId: String,
    val title: String,
    val notes: String?,
    val emoji: String?,
    val septenaId: String,
    val action: ImportItemAction,
)

data class ImportPlannedProject(
    val sourceId: String,
    val title: String,
    val notes: String?,
    val status: ImportProjectStatus,
    val areaSeptenaId: String?,
    val septenaId: String,
    val action: ImportItemAction,
)

data class ImportPlannedHeading(
    val sourceId: String,
    val title: String,
    val projectSeptenaId: String,
    val position: Double,
)

data class ImportPlannedTask(
    val sourceId: String,
    val title: String,
    val notes: String?,
    val areaSeptenaId: String?,
    val projectSeptenaId: String?,
    /** Resolved at apply time: headings get their ids from `createHeading`. */
    val headingSourceId: String?,
    /** A heading from an earlier batch, already in the store. */
    val existingHeadingId: String?,
    val status: ImportTaskStatus,
    val trashed: Boolean,
    val today: Boolean,
    /** Valid `YYYY-MM-DD`, or null. */
    val scheduled: String?,
    /** Valid `YYYY-MM-DD`, or null. */
    val deadline: String?,
    val position: Double,
    val reminder: ImportReminder?,
    val recurrence: ImportRecurrence?,
    val refs: List<ImportTaskRef> = emptyList(),
    val checklist: List<ImportChecklistItem> = emptyList(),
    val tags: List<String> = emptyList(),
    val starred: Boolean = false,
)

data class ImportEntityCounts(
    val inSource: Int = 0,
    val create: Int = 0,
    val merge: Int = 0,
    /** Imported in an earlier batch and still there. */
    val alreadyImported: Int = 0,
    /** Left out by the options (completed, cancelled, trashed, deleted since). */
    val filtered: Int = 0,
)

data class ImportFieldReport(
    val field: String,
    val disposition: ImportFieldDisposition,
    val count: Int,
    val note: String? = null,
)

data class ImportReport(
    val counts: Map<ImportEntity, ImportEntityCounts> = emptyMap(),
    val fields: List<ImportFieldReport> = emptyList(),
    /** Tasks whose project or heading is not in the bundle; they land in their area or the Inbox. */
    val danglingReferences: Int = 0,
    /** Losses the adapter declared (bundle `unsupported`). */
    val adapterUnsupported: List<ImportUnsupported> = emptyList(),
) {
    val tasksToCreate: Int get() = counts[ImportEntity.TASK]?.create ?: 0
}

data class ImportPlan(
    val batchId: String,
    val source: ImportBundleSource,
    val options: ImportOptions,
    val areas: List<ImportPlannedArea>,
    val projects: List<ImportPlannedProject>,
    val headings: List<ImportPlannedHeading>,
    val tasks: List<ImportPlannedTask>,
    val report: ImportReport,
    /** The bundle the plan came from, for the ledger's originals. */
    val bundle: ImportBundle,
) {
    val hasWork: Boolean
        get() = areas.any { it.action == ImportItemAction.Create } ||
            projects.any { it.action == ImportItemAction.Create } ||
            headings.isNotEmpty() ||
            tasks.isNotEmpty()
}

object ImportPlanner {
    private val DAY_REGEX = Regex("""^\d{4}-\d{2}-\d{2}$""")
    private val SHORTCODE_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"
    private val RANDOM = SecureRandom()

    fun defaultShortcode(): String = buildString(6) {
        repeat(6) { append(SHORTCODE_ALPHABET[RANDOM.nextInt(SHORTCODE_ALPHABET.length)]) }
    }

    fun plan(
        bundle: ImportBundle,
        existing: ImportExisting = ImportExisting(),
        options: ImportOptions = ImportOptions(),
        batchId: String = UUID.randomUUID().toString(),
        idGenerator: () -> String = ::defaultShortcode,
        canParseRef: (String) -> Boolean = { raw -> runCatching { parseRef(raw) }.getOrNull() != null },
    ): ImportPlan {
        bundle.validate()
        if (bundle.isEmpty) throw ImportException.EmptySource()

        val app = bundle.source.app
        val account = bundle.source.account
        fun key(entity: ImportEntity, sourceId: String) =
            ImportLineageKey(app = app, account = account, entity = entity, sourceId = sourceId)

        val takenIds = HashSet<String>().apply {
            existing.areas.forEach { add(it.id) }
            existing.projects.forEach { add(it.id) }
        }
        fun freshId(): String {
            var id = idGenerator()
            while (id in takenIds) id = idGenerator()
            takenIds += id
            return id
        }

        val counts = linkedMapOf<ImportEntity, ImportEntityCounts>()
        var danglingReferences = 0

        // Areas
        var areaCreate = 0
        var areaMerge = 0
        var areaAlready = 0
        var areaFiltered = 0
        val areaIdBySource = linkedMapOf<String, String>()
        val plannedAreas = mutableListOf<ImportPlannedArea>()
        val areasByTitle = linkedMapOf<String, String>()
        for (a in existing.areas) {
            areasByTitle.putIfAbsent(normalized(a.title), a.id)
        }
        for (area in ordered(bundle.areas)) {
            val prior = existing.lineage[key(ImportEntity.AREA, area.sourceId)]
            if (prior != null) {
                if (prior in existing.liveAreaIds) {
                    areaIdBySource[area.sourceId] = prior
                    areaAlready += 1
                    continue
                }
                if (!options.reimportDeleted) {
                    areaFiltered += 1
                    continue
                }
            }
            val match = if (options.mergeMatchingTitles) areasByTitle[normalized(area.title)] else null
            if (match != null) {
                areaIdBySource[area.sourceId] = match
                plannedAreas += ImportPlannedArea(
                    sourceId = area.sourceId,
                    title = area.title,
                    notes = null,
                    emoji = null,
                    septenaId = match,
                    action = ImportItemAction.Merge,
                )
                areaMerge += 1
                continue
            }
            val id = freshId()
            areaIdBySource[area.sourceId] = id
            plannedAreas += ImportPlannedArea(
                sourceId = area.sourceId,
                title = area.title,
                notes = area.notes,
                emoji = area.emoji,
                septenaId = id,
                action = ImportItemAction.Create,
            )
            areaCreate += 1
        }
        counts[ImportEntity.AREA] = ImportEntityCounts(
            inSource = bundle.areas.size,
            create = areaCreate,
            merge = areaMerge,
            alreadyImported = areaAlready,
            filtered = areaFiltered,
        )

        // Projects
        var projCreate = 0
        var projMerge = 0
        var projAlready = 0
        var projFiltered = 0
        val projectIdBySource = linkedMapOf<String, String>()
        val plannedProjects = mutableListOf<ImportPlannedProject>()
        for (project in ordered(bundle.projects)) {
            val areaId = project.area?.let(areaIdBySource::get)
            val prior = existing.lineage[key(ImportEntity.PROJECT, project.sourceId)]
            if (prior != null) {
                if (prior in existing.liveProjectIds) {
                    projectIdBySource[project.sourceId] = prior
                    projAlready += 1
                    continue
                }
                if (!options.reimportDeleted) {
                    projFiltered += 1
                    continue
                }
            }
            if ((project.status == ImportProjectStatus.DONE && !options.includeCompleted) ||
                (project.status == ImportProjectStatus.CANCELLED && !options.includeCancelled)
            ) {
                projFiltered += 1
                continue
            }
            val match = if (options.mergeMatchingTitles) {
                existing.projects.firstOrNull {
                    normalized(it.title) == normalized(project.title) && it.area == areaId
                }
            } else {
                null
            }
            if (match != null) {
                projectIdBySource[project.sourceId] = match.id
                plannedProjects += ImportPlannedProject(
                    sourceId = project.sourceId,
                    title = project.title,
                    notes = null,
                    status = ImportProjectStatus.ACTIVE,
                    areaSeptenaId = match.area,
                    septenaId = match.id,
                    action = ImportItemAction.Merge,
                )
                projMerge += 1
                continue
            }
            val id = freshId()
            projectIdBySource[project.sourceId] = id
            plannedProjects += ImportPlannedProject(
                sourceId = project.sourceId,
                title = project.title,
                notes = project.notes,
                status = project.status,
                areaSeptenaId = areaId,
                septenaId = id,
                action = ImportItemAction.Create,
            )
            projCreate += 1
        }
        counts[ImportEntity.PROJECT] = ImportEntityCounts(
            inSource = bundle.projects.size,
            create = projCreate,
            merge = projMerge,
            alreadyImported = projAlready,
            filtered = projFiltered,
        )

        // Headings
        var headingCreate = 0
        var headingAlready = 0
        var headingFiltered = 0
        val plannedHeadings = mutableListOf<ImportPlannedHeading>()
        val newHeadingSources = HashSet<String>()
        val existingHeadingBySource = linkedMapOf<String, String>()
        ordered(bundle.headings).forEachIndexed { index, heading ->
            val prior = existing.lineage[key(ImportEntity.HEADING, heading.sourceId)]
            if (prior != null) {
                if (prior in existing.liveTaskIds) {
                    existingHeadingBySource[heading.sourceId] = prior
                    headingAlready += 1
                    return@forEachIndexed
                }
                if (!options.reimportDeleted) {
                    headingFiltered += 1
                    return@forEachIndexed
                }
            }
            val projectId = projectIdBySource[heading.project]
            if (projectId == null) {
                headingFiltered += 1
                return@forEachIndexed
            }
            plannedHeadings += ImportPlannedHeading(
                sourceId = heading.sourceId,
                title = heading.title,
                projectSeptenaId = projectId,
                position = heading.position ?: index.toDouble(),
            )
            newHeadingSources += heading.sourceId
            headingCreate += 1
        }
        counts[ImportEntity.HEADING] = ImportEntityCounts(
            inSource = bundle.headings.size,
            create = headingCreate,
            merge = 0,
            alreadyImported = headingAlready,
            filtered = headingFiltered,
        )

        // Tasks
        var taskCreate = 0
        var taskAlready = 0
        var taskFiltered = 0
        val plannedTasks = mutableListOf<ImportPlannedTask>()
        val fieldCounts = linkedMapOf<String, Int>()
        fun saw(field: String) {
            fieldCounts[field] = (fieldCounts[field] ?: 0) + 1
        }

        ordered(bundle.tasks).forEachIndexed { index, task ->
            val prior = existing.lineage[key(ImportEntity.TASK, task.sourceId)]
            if (prior != null) {
                if (prior in existing.liveTaskIds) {
                    taskAlready += 1
                    return@forEachIndexed
                }
                if (!options.reimportDeleted) {
                    taskFiltered += 1
                    return@forEachIndexed
                }
            }
            if ((task.status == ImportTaskStatus.DONE && !options.includeCompleted) ||
                (task.status == ImportTaskStatus.CANCELLED && !options.includeCancelled) ||
                (task.trashed && !options.includeTrashed)
            ) {
                taskFiltered += 1
                return@forEachIndexed
            }

            val projectId = task.project?.let(projectIdBySource::get)
            var areaId = task.area?.let(areaIdBySource::get)
            if (task.project != null && projectId == null) danglingReferences += 1
            if (projectId != null) areaId = null

            var headingSource: String? = null
            var existingHeading: String? = null
            if (task.heading != null) {
                when {
                    task.heading in newHeadingSources -> headingSource = task.heading
                    task.heading in existingHeadingBySource -> existingHeading = existingHeadingBySource[task.heading]
                    else -> danglingReferences += 1
                }
            }

            val noteParts = mutableListOf<String>()
            if (!task.notes.isNullOrEmpty()) noteParts += task.notes
            if (!task.checklist.isNullOrEmpty()) saw("checklist")
            if (!task.tags.isNullOrEmpty()) saw("tags")
            if (task.starred == true) saw("starred")

            val refs = (task.refs ?: emptyList()).toMutableList()
            val url = task.sourceURL
            if (!url.isNullOrEmpty()) {
                if (canParseRef(url)) {
                    refs += ImportTaskRef(key = url, role = RegistryEntityEnums.TaskRefRole.FROM)
                } else {
                    saw("sourceURL")
                    noteParts += url
                }
            }
            if (refs.isNotEmpty()) saw("refs")
            if (task.reminder != null) saw("reminder")
            if (task.recurrence != null) saw("recurrence")
            if (task.completedAt != null && task.status == ImportTaskStatus.DONE) saw("completedAt")

            plannedTasks += ImportPlannedTask(
                sourceId = task.sourceId,
                title = task.title,
                notes = noteParts.takeIf { it.isNotEmpty() }?.joinToString("\n\n"),
                areaSeptenaId = areaId,
                projectSeptenaId = projectId,
                headingSourceId = headingSource,
                existingHeadingId = existingHeading,
                status = task.status,
                trashed = task.trashed,
                today = task.today,
                scheduled = task.scheduled?.let(::normalizeDay),
                deadline = task.deadline?.let(::normalizeDay),
                position = task.position ?: index.toDouble(),
                reminder = task.reminder,
                recurrence = task.recurrence,
                refs = refs,
                checklist = task.checklist.orEmpty(),
                tags = task.tags.orEmpty(),
                starred = task.starred == true,
            )
            taskCreate += 1
        }
        counts[ImportEntity.TASK] = ImportEntityCounts(
            inSource = bundle.tasks.size,
            create = taskCreate,
            merge = 0,
            alreadyImported = taskAlready,
            filtered = taskFiltered,
        )

        val fields = fieldCounts.entries
            .sortedBy { it.key }
            .map { (field, count) ->
                val (disposition, note) = disposition(field, options)
                ImportFieldReport(field = field, disposition = disposition, count = count, note = note)
            }

        val report = ImportReport(
            counts = counts,
            fields = fields,
            danglingReferences = danglingReferences,
            adapterUnsupported = bundle.unsupported,
        )

        return ImportPlan(
            batchId = batchId,
            source = bundle.source,
            options = options,
            areas = plannedAreas,
            projects = plannedProjects,
            headings = plannedHeadings,
            tasks = plannedTasks,
            report = report,
            bundle = bundle,
        )
    }

    /** The disposition table (docs/MOVING_IN_SPEC.md §4.2). */
    fun disposition(field: String, options: ImportOptions): Pair<ImportFieldDisposition, String?> = when {
        field in ImportFill.mappedFields -> ImportFieldDisposition.MAPPED to null
        field == "sourceURL" -> ImportFieldDisposition.TRANSFORMED to "Added to notes as a link."
        field == "refs" -> ImportFieldDisposition.MAPPED to null
        field == "completedAt" -> ImportFieldDisposition.TRANSFORMED to "Completed tasks show the import day in the Logbook."
        else -> ImportFieldDisposition.MAPPED to null
    }

    internal fun normalizeDay(day: String): String? {
        if (!DAY_REGEX.matches(day)) return null
        return runCatching { LocalDate.parse(day).toString() }.getOrNull()
    }

    private fun normalized(title: String): String {
        val parts = mutableListOf<String>()
        val current = StringBuilder()
        for (ch in title) {
            if (ch.isWhitespace()) {
                if (current.isNotEmpty()) {
                    parts += current.toString()
                    current.setLength(0)
                }
            } else {
                current.append(ch)
            }
        }
        if (current.isNotEmpty()) parts += current.toString()
        return parts.joinToString(" ").lowercase(Locale.ROOT)
    }

    /** Source order: by `position`, unpositioned items last, ties kept in bundle order. */
    private fun <T : ImportPositioned> ordered(items: List<T>): List<T> =
        items.withIndex()
            .sortedWith(compareBy({ it.value.position ?: Double.MAX_VALUE }, { it.index }))
            .map { it.value }
}
