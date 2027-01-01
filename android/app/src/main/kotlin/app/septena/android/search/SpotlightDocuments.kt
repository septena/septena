package app.septena.android.search

import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.SyncRecord
import app.septena.core.TaskStore
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryRules
import app.septena.core.stringValue
import java.security.MessageDigest
import java.time.Instant
import java.time.LocalDate

/**
 * Pure-JVM representation of a searchable item written into Android AppSearch
 * (docs/SPOTLIGHT_SPEC.md, #1555). Task conversations and project/area briefs
 * never enter this model.
 */
sealed interface SpotlightDocument {
    val docId: String
    val schemaType: String
    val name: String
    val url: String
    val score: Int
    val creationTimestampMillis: Long
    val fingerprint: String

    data class Task(
        val id: String,
        override val name: String,
        val notes: String,
        val checklist: List<String>,
        val tags: List<String>,
        val projectName: String?,
        val areaName: String?,
        val status: String,
        override val url: String,
        override val score: Int,
        override val creationTimestampMillis: Long,
        override val fingerprint: String,
    ) : SpotlightDocument {
        override val docId: String = "${SpotlightIndexPlanner.TASK_ID_PREFIX}$id"
        override val schemaType: String = SpotlightIndexPlanner.SCHEMA_TASK

        /** Combined searchable description (notes + checklist steps) for system UI snippets. */
        val description: String
            get() = buildList {
                if (notes.isNotBlank()) add(notes)
                addAll(checklist.filter(String::isNotBlank))
            }.joinToString("\n")
    }

    data class Project(
        val id: String,
        override val name: String,
        val areaName: String?,
        override val url: String,
        override val score: Int,
        override val creationTimestampMillis: Long,
        override val fingerprint: String,
    ) : SpotlightDocument {
        override val docId: String = "${SpotlightIndexPlanner.PROJECT_ID_PREFIX}$id"
        override val schemaType: String = SpotlightIndexPlanner.SCHEMA_PROJECT
    }

    data class Area(
        val id: String,
        override val name: String,
        override val url: String,
        override val score: Int,
        override val creationTimestampMillis: Long,
        override val fingerprint: String,
    ) : SpotlightDocument {
        override val docId: String = "${SpotlightIndexPlanner.AREA_ID_PREFIX}$id"
        override val schemaType: String = SpotlightIndexPlanner.SCHEMA_AREA
    }
}

/** Incremental changes needed to align the persisted AppSearch index with the store. */
data class SpotlightIndexDiff(
    val toRemove: Set<String>,
    val toUpsert: List<SpotlightDocument>,
) {
    val isEmpty: Boolean get() = toRemove.isEmpty() && toUpsert.isEmpty()

    companion object {
        fun compute(
            previousFingerprints: Map<String, String>,
            desired: Map<String, SpotlightDocument>,
        ): SpotlightIndexDiff {
            val toRemove = previousFingerprints.keys.filterTo(LinkedHashSet()) { it !in desired }
            val toUpsert = desired.values.filter { previousFingerprints[it.docId] != it.fingerprint }
            return SpotlightIndexDiff(toRemove = toRemove, toUpsert = toUpsert)
        }
    }
}

/**
 * Pure-JVM eligibility rules and document builder for Android system search
 * (docs/SPOTLIGHT_SPEC.md, #1555). Matches `SeptenaCore/SeptenaSpotlight.swift`:
 *
 * - Indexes task title, notes, checklist steps, tag names, project name, area name.
 * - Indexes project title + parent area name; area title.
 * - Never indexes task conversations, project briefs/notes, or area briefs/context.
 * - Excludes deleted/trashed items, headings, blank titles, and items in deleted containers.
 * - Includes completed/cancelled tasks and completed projects only within `spotlightCompletedDays`.
 * - Produces an empty snapshot when `spotlightEnabled` is off or when signed out.
 */
object SpotlightIndexPlanner {
    const val SCHEMA_VERSION = 1
    const val NAMESPACE = "septena"

    // AppSearch schema type identifiers (not user-facing copy).
    const val SCHEMA_TASK = "Task" // septena-lint:allow registry-owned-literal
    const val SCHEMA_PROJECT = "Project" // septena-lint:allow registry-owned-literal
    const val SCHEMA_AREA = "Area" // septena-lint:allow registry-owned-literal

    const val TASK_ID_PREFIX = "task:"
    const val PROJECT_ID_PREFIX = "project:"
    const val AREA_ID_PREFIX = "area:"

    private const val SCORE_OPEN_TASK = 20
    private const val SCORE_FINISHED_TASK = 2
    private const val SCORE_ACTIVE_PROJECT = 15
    private const val SCORE_FINISHED_PROJECT = 3
    private const val SCORE_AREA = 15

    suspend fun buildSnapshot(
        store: TaskStore,
        clock: DayClock,
        enabled: Boolean,
        signedIn: Boolean,
        completedDays: Long = RegistryRules.SPOTLIGHT_COMPLETED_DAYS,
    ): Map<String, SpotlightDocument> {
        if (!enabled || !signedIn) return emptyMap()

        val now = clock.now()
        val nowMs = now.toEpochMilli()
        val today = clock.today(now)
        val cutoffDay = today.minusDays(completedDays.coerceAtLeast(0L))

        val areaRecords = store.records(RegistryEntityNames.AREA)
        val projectRecords = store.records(RegistryEntityNames.PROJECT)
        val tagRecords = store.records(RegistryEntityNames.TAG)
        val checklistRecords = store.records(RegistryEntityNames.CHECKLIST_ITEM)
        val taskRecords = store.records(RegistryEntityNames.TASK)

        val deletedAreaIds = areaRecords
            .filter { it.deletedAt != null }
            .mapTo(HashSet()) { it.id }

        val liveAreas = areaRecords.filter { it.deletedAt == null }
        val areaTitles = liveAreas.mapNotNull { record ->
            record.fields[RegistryEntityFields.Area.TITLE].stringValue()
                ?.trim()
                ?.takeIf(String::isNotEmpty)
                ?.let { record.id to it }
        }.toMap()

        val deletedProjectIds = projectRecords
            .filter { record ->
                if (record.deletedAt != null) return@filter true
                val areaId = record.fields[RegistryEntityFields.Project.AREA].stringValue()
                areaId != null && areaId in deletedAreaIds
            }
            .mapTo(HashSet()) { it.id }

        val liveProjects = projectRecords.filter { it.id !in deletedProjectIds }
        val projectTitles = liveProjects.mapNotNull { record ->
            record.fields[RegistryEntityFields.Project.TITLE].stringValue()
                ?.trim()
                ?.takeIf(String::isNotEmpty)
                ?.let { record.id to it }
        }.toMap()
        val projectAreaIds = liveProjects.mapNotNull { record ->
            record.fields[RegistryEntityFields.Project.AREA].stringValue()
                ?.takeIf(String::isNotBlank)
                ?.let { record.id to it }
        }.toMap()

        val tagNames = tagRecords
            .asSequence()
            .filter { it.deletedAt == null }
            .mapNotNull { record ->
                record.fields[RegistryEntityFields.Tag.NAME].stringValue()
                    ?.trim()
                    ?.takeIf(String::isNotEmpty)
                    ?.let { record.id to it }
            }
            .toMap()

        val checklistByTask: Map<String, List<String>> = checklistRecords
            .asSequence()
            .filter { it.deletedAt == null }
            .sortedWith(
                compareBy<SyncRecord>(
                    { it.fields[RegistryEntityFields.ChecklistItem.POSITION].asDouble() ?: Double.MAX_VALUE },
                    { it.id },
                ),
            )
            .mapNotNull { record ->
                val taskId = record.fields[RegistryEntityFields.ChecklistItem.TASK_ID].stringValue()
                    ?.takeIf(String::isNotBlank) ?: return@mapNotNull null
                val title = record.fields[RegistryEntityFields.ChecklistItem.TITLE].stringValue()
                    ?.trim()
                    ?.takeIf(String::isNotEmpty) ?: return@mapNotNull null
                taskId to title
            }
            .groupBy({ it.first }, { it.second })

        val out = LinkedHashMap<String, SpotlightDocument>()

        // Areas: title only (never area context / brief).
        for (record in liveAreas) {
            val title = areaTitles[record.id] ?: continue
            val url = SeptenaDeepLinks.areaUri(record.id)
            val createdMs = parseTimestampMillis(record.updatedAt) ?: nowMs
            val fp = fingerprint(listOf(SCHEMA_AREA, title, url, SCORE_AREA.toString()))
            val doc = SpotlightDocument.Area(
                id = record.id,
                name = title,
                url = url,
                score = SCORE_AREA,
                creationTimestampMillis = createdMs,
                fingerprint = fp,
            )
            out[doc.docId] = doc
        }

        // Projects: title + parent area name (never project notes / brief).
        for (record in liveProjects) {
            val title = projectTitles[record.id] ?: continue
            val status = record.fields[RegistryEntityFields.Project.STATUS].stringValue()
                ?: RegistryEntityEnums.ProjectStatus.ACTIVE
            val completedAt = record.fields[RegistryEntityFields.Project.COMPLETED_AT].stringValue()
            val isFinished = completedAt != null ||
                status == RegistryEntityEnums.ProjectStatus.DONE ||
                status == RegistryEntityEnums.ProjectStatus.CANCELLED
            if (isFinished && !isRecentCompletion(completedAt, cutoffDay, clock)) continue

            val areaName = projectAreaIds[record.id]?.let(areaTitles::get)
            val url = SeptenaDeepLinks.projectUri(record.id)
            val score = if (isFinished) SCORE_FINISHED_PROJECT else SCORE_ACTIVE_PROJECT
            val createdMs = parseTimestampMillis(
                record.fields[RegistryEntityFields.Project.CREATED].stringValue() ?: record.updatedAt,
            ) ?: nowMs
            val fp = fingerprint(listOf(SCHEMA_PROJECT, title, areaName, url, score.toString()))
            val doc = SpotlightDocument.Project(
                id = record.id,
                name = title,
                areaName = areaName,
                url = url,
                score = score,
                creationTimestampMillis = createdMs,
                fingerprint = fp,
            )
            out[doc.docId] = doc
        }

        // Tasks: title, notes, checklist steps, tags, project name, area name (never conversations).
        for (record in taskRecords) {
            if (record.deletedAt != null) continue
            if (record.fields[RegistryEntityFields.Task.KIND].stringValue() == RegistryEntityEnums.TaskKind.HEADING) {
                continue
            }
            val title = record.fields[RegistryEntityFields.Task.TITLE].stringValue()
                ?.trim()
                ?.takeIf(String::isNotEmpty) ?: continue

            val projectId = record.fields[RegistryEntityFields.Task.PROJECT].stringValue()?.takeIf(String::isNotBlank)
            val areaId = record.fields[RegistryEntityFields.Task.AREA].stringValue()?.takeIf(String::isNotBlank)
            if (projectId != null && projectId in deletedProjectIds) continue
            if (areaId != null && areaId in deletedAreaIds) continue

            val status = record.fields[RegistryEntityFields.Task.STATUS].stringValue()
                ?: RegistryEntityEnums.TaskStatus.OPEN
            val isOpen = status == RegistryEntityEnums.TaskStatus.OPEN
            val isFinished = status == RegistryEntityEnums.TaskStatus.DONE ||
                status == RegistryEntityEnums.TaskStatus.CANCELLED
            if (!isOpen && !isFinished) continue
            if (isFinished) {
                val completedAt = record.fields[RegistryEntityFields.Task.COMPLETED_AT].stringValue()
                if (!isRecentCompletion(completedAt, cutoffDay, clock)) continue
            }

            val notes = record.fields[RegistryEntityFields.Task.NOTES].stringValue()?.trim().orEmpty()
            val checklist = checklistByTask[record.id].orEmpty()
            val tags = (record.fields[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)
                ?.values
                .orEmpty()
                .mapNotNull { it.stringValue()?.let(tagNames::get) }
                .distinct()
            val projectName = projectId?.let(projectTitles::get)
            val areaName = areaId?.let(areaTitles::get)
                ?: projectId?.let(projectAreaIds::get)?.let(areaTitles::get)
            val url = SeptenaDeepLinks.taskUri(record.id)
            val score = if (isOpen) SCORE_OPEN_TASK else SCORE_FINISHED_TASK
            val createdMs = parseTimestampMillis(
                record.fields[RegistryEntityFields.Task.CREATED_AT].stringValue()
                    ?: record.fields[RegistryEntityFields.Task.CREATED].stringValue()
                    ?: record.updatedAt,
            ) ?: nowMs

            val parts = buildList<String?> {
                add(SCHEMA_TASK)
                add(title)
                add(notes)
                add(status)
                add(projectName)
                add(areaName)
                add(url)
                add(score.toString())
                addAll(tags)
                addAll(checklist)
            }
            val doc = SpotlightDocument.Task(
                id = record.id,
                name = title,
                notes = notes,
                checklist = checklist,
                tags = tags,
                projectName = projectName,
                areaName = areaName,
                status = status,
                url = url,
                score = score,
                creationTimestampMillis = createdMs,
                fingerprint = fingerprint(parts),
            )
            out[doc.docId] = doc
        }

        return out
    }

    /** True when [completedAt] is present and falls on or after [cutoffDay]. */
    fun isRecentCompletion(completedAt: String?, cutoffDay: LocalDate, clock: DayClock): Boolean {
        if (completedAt.isNullOrBlank()) return false
        val day = runCatching { clock.today(Instant.parse(completedAt)) }.getOrNull()
            ?: runCatching { LocalDate.parse(completedAt.take(10)) }.getOrNull()
            ?: return false
        return !day.isBefore(cutoffDay)
    }

    private fun parseTimestampMillis(raw: String?): Long? {
        if (raw.isNullOrBlank()) return null
        return runCatching { Instant.parse(raw).toEpochMilli() }.getOrNull()
    }

    private fun fingerprint(parts: List<String?>): String {
        val joined = buildString {
            append(SCHEMA_VERSION)
            for (part in parts) {
                append('\u001F')
                append(part.orEmpty())
            }
        }
        val digest = MessageDigest.getInstance("SHA-256").digest(joined.toByteArray(Charsets.UTF_8))
        return buildString(24) {
            for (i in 0 until 12) {
                append("%02x".format(digest[i].toInt() and 0xFF))
            }
        }
    }

    private fun JsonValue?.asDouble(): Double? = when (this) {
        is JsonValue.IntegerValue -> value.toDouble()
        is JsonValue.DecimalValue -> value
        else -> null
    }
}
