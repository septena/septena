package app.septena.core.importing

import app.septena.core.JsonValue
import app.septena.core.OrdinalWeekday
import app.septena.core.RecurrenceRule
import app.septena.core.WireTimestamp
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.longValue
import app.septena.core.stringValue
import java.time.Instant
import java.time.OffsetDateTime

/**
 * The internal API of the import engine (ADR 0021, docs/MOVING_IN_SPEC.md §2).
 * Every source adapter produces one [ImportBundle]; the engine accepts nothing
 * else. The wire shape is plain JSON, camelCase, versioned, matching
 * `registry/conformance/import-bundle.schema.json` and Apple's `ImportBundle`.
 */
data class ImportBundle(
    val format: String = FORMAT_NAME,
    val version: Int = CURRENT_VERSION,
    val source: ImportBundleSource,
    val areas: List<ImportArea> = emptyList(),
    val projects: List<ImportProject> = emptyList(),
    val headings: List<ImportHeading> = emptyList(),
    val tasks: List<ImportTask> = emptyList(),
    /** Data the adapter saw but could not put into the bundle at all. */
    val unsupported: List<ImportUnsupported> = emptyList(),
) {
    val isEmpty: Boolean
        get() = areas.isEmpty() && projects.isEmpty() && tasks.isEmpty()

    /**
     * Refuses a bundle this engine cannot read, and one whose source ids
     * collide (the engine keys lineage on them).
     */
    fun validate() {
        if (format != FORMAT_NAME) throw ImportException.NotABundle()
        if (version != CURRENT_VERSION) throw ImportException.UnknownVersion(version)
        val checks = listOf(
            "area" to areas.map(ImportArea::sourceId),
            "project" to projects.map(ImportProject::sourceId),
            "heading" to headings.map(ImportHeading::sourceId),
            "task" to tasks.map(ImportTask::sourceId),
        )
        for ((entity, ids) in checks) {
            if (ids.toSet().size != ids.size) {
                throw ImportException.DuplicateSourceIds(entity)
            }
        }
    }

    companion object {
        const val FORMAT_NAME: String = "septena.import"
        const val CURRENT_VERSION: Int = 1
    }
}

data class ImportBundleSource(
    /** Catalog source id from `registry/import-sources.json`, e.g. `todoist`. */
    val app: String,
    /** `name@version` of the adapter that wrote the bundle. */
    val adapter: String,
    /** A label the user recognises (an account email, a file name). Never a secret. */
    val account: String? = null,
    val exportedAt: Instant,
)

interface ImportPositioned {
    val position: Double?
}

data class ImportArea(
    val sourceId: String,
    val title: String,
    val notes: String? = null,
    val emoji: String? = null,
    override val position: Double? = null,
    val original: Map<String, JsonValue>? = null,
) : ImportPositioned

enum class ImportProjectStatus(val wireValue: String) {
    ACTIVE(RegistryEntityEnums.ProjectStatus.ACTIVE),
    DONE(RegistryEntityEnums.ProjectStatus.DONE),
    CANCELLED(RegistryEntityEnums.ProjectStatus.CANCELLED);

    companion object {
        fun fromWire(value: String): ImportProjectStatus =
            entries.firstOrNull { it.wireValue == value }
                ?: error("Unknown ImportProjectStatus '$value'")
    }
}

data class ImportProject(
    val sourceId: String,
    val title: String,
    /** Owning area, as its `sourceId` in this bundle. */
    val area: String? = null,
    val notes: String? = null,
    val status: ImportProjectStatus = ImportProjectStatus.ACTIVE,
    val completedAt: Instant? = null,
    override val position: Double? = null,
    val original: Map<String, JsonValue>? = null,
) : ImportPositioned

data class ImportHeading(
    val sourceId: String,
    val title: String,
    /** Owning project, as its `sourceId` in this bundle. */
    val project: String,
    override val position: Double? = null,
    val original: Map<String, JsonValue>? = null,
) : ImportPositioned

enum class ImportTaskStatus(val wireValue: String) {
    OPEN(RegistryEntityEnums.TaskStatus.OPEN),
    DONE(RegistryEntityEnums.TaskStatus.DONE),
    CANCELLED(RegistryEntityEnums.TaskStatus.CANCELLED);

    companion object {
        fun fromWire(value: String): ImportTaskStatus =
            entries.firstOrNull { it.wireValue == value }
                ?: error("Unknown ImportTaskStatus '$value'")
    }
}

data class ImportChecklistItem(
    val title: String,
    val done: Boolean,
)

data class ImportTaskRefSnapshot(
    val title: String? = null,
    val subtitle: String? = null,
    val date: String? = null,
    val url: String? = null,
    val rawId: String? = null,
    val account: String? = null,
) {
    fun toJsonFields(): Map<String, JsonValue> = linkedMapOf<String, JsonValue>().apply {
        title?.let { put("title", JsonValue.StringValue(it)) }
        subtitle?.let { put("subtitle", JsonValue.StringValue(it)) }
        date?.let { put("date", JsonValue.StringValue(it)) }
        url?.let { put("url", JsonValue.StringValue(it)) }
        rawId?.let { put("rawId", JsonValue.StringValue(it)) }
        account?.let { put("account", JsonValue.StringValue(it)) }
    }
}

data class ImportTaskRef(
    /** A reference key, a web URL or a `message://` link. */
    val key: String,
    /** Null means `about`. */
    val role: String? = null,
    val snapshot: ImportTaskRefSnapshot? = null,
)

enum class ImportReminderMode(val wireValue: String) {
    FLOATING(RegistryEntityEnums.ReminderMode.FLOATING),
    FIXED(RegistryEntityEnums.ReminderMode.FIXED);

    companion object {
        fun fromWire(value: String): ImportReminderMode =
            entries.firstOrNull { it.wireValue == value }
                ?: error("Unknown ImportReminderMode '$value'")
    }
}

data class ImportReminder(
    /** Wall-clock `YYYY-MM-DDTHH:MM` (floating) or UTC `YYYY-MM-DDTHH:MM:SSZ` (fixed). */
    val fireAt: String,
    val mode: ImportReminderMode = ImportReminderMode.FLOATING,
)

data class ImportRecurrence(
    val unit: String,
    val interval: Int = 1,
    val afterCompletion: Boolean = false,
    val weekdays: List<Int>? = null,
    val monthDay: Int? = null,
    val ordinalWeekday: OrdinalWeekday? = null,
) {
    fun toRecurrenceRule(): RecurrenceRule = RecurrenceRule(
        unit = unit,
        interval = interval,
        afterCompletion = afterCompletion,
        weekdays = weekdays,
        monthDay = monthDay,
        ordinalWeekday = ordinalWeekday,
    )
}

data class ImportTask(
    val sourceId: String,
    val title: String,
    val notes: String? = null,
    /** Owning containers, as `sourceId`s in this bundle. */
    val area: String? = null,
    val project: String? = null,
    val heading: String? = null,
    val status: ImportTaskStatus = ImportTaskStatus.OPEN,
    val trashed: Boolean = false,
    val today: Boolean = false,
    /** `YYYY-MM-DD`: the day the user plans to work on it. */
    val scheduled: String? = null,
    /** `YYYY-MM-DD`: the day it is owed. */
    val deadline: String? = null,
    val completedAt: Instant? = null,
    val createdAt: Instant? = null,
    override val position: Double? = null,
    val reminder: ImportReminder? = null,
    val recurrence: ImportRecurrence? = null,
    val checklist: List<ImportChecklistItem>? = null,
    val tags: List<String>? = null,
    val starred: Boolean? = null,
    val sourceURL: String? = null,
    val refs: List<ImportTaskRef>? = null,
    val original: Map<String, JsonValue>? = null,
) : ImportPositioned

data class ImportUnsupported(
    val entity: String,
    val field: String,
    val count: Int,
    val note: String? = null,
)

sealed class ImportException(message: String) : Exception(message) {
    class NotABundle : ImportException("This file is not a Septena import.")
    class UnknownVersion(val version: Int) :
        ImportException("This import was made by a newer version of Septena (format $version).")
    class DuplicateSourceIds(val entity: String) :
        ImportException("The import contains the same $entity twice.")
    class EmptySource : ImportException("There is nothing to import.")
    class BatchNotFound : ImportException("That import could not be found on this device.")
    class LegacyBatchNotUndoable :
        ImportException("This import ran before Septena kept a record of imports, so it cannot be undone.")
}

/**
 * Wire JSON encoder and decoder for [ImportBundle] and its sub-structures.
 * Produces deterministic sorted-key JSON via [JsonValue.canonicalJson],
 * matching Swift's `ImportBundle.encoder` / `ImportBundle.decoder`.
 */
object ImportBundleCodec {
    fun encode(bundle: ImportBundle): String = toJson(bundle).canonicalJson()

    fun decode(json: String): ImportBundle {
        val root = JsonValue.parse(json) as? JsonValue.ObjectValue
            ?: throw ImportException.NotABundle()
        return fromJson(root)
    }

    fun toJson(bundle: ImportBundle): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf(
            "format" to JsonValue.StringValue(bundle.format),
            "version" to JsonValue.IntegerValue(bundle.version.toLong()),
            "source" to sourceToJson(bundle.source),
            "areas" to JsonValue.ArrayValue(bundle.areas.map(::areaToJson)),
            "projects" to JsonValue.ArrayValue(bundle.projects.map(::projectToJson)),
            "headings" to JsonValue.ArrayValue(bundle.headings.map(::headingToJson)),
            "tasks" to JsonValue.ArrayValue(bundle.tasks.map(::taskToJson)),
            "unsupported" to JsonValue.ArrayValue(bundle.unsupported.map(::unsupportedToJson)),
        ),
    )

    fun fromJson(obj: JsonValue.ObjectValue): ImportBundle {
        val format = obj["format"].stringValue() ?: ""
        val version = obj["version"].longValue()?.toInt() ?: 0
        val source = sourceFromJson(obj.reqObject("source"))
        val areas = obj.optArray("areas").map { areaFromJson(it.reqObj()) }
        val projects = obj.optArray("projects").map { projectFromJson(it.reqObj()) }
        val headings = obj.optArray("headings").map { headingFromJson(it.reqObj()) }
        val tasks = obj.optArray("tasks").map { taskFromJson(it.reqObj()) }
        val unsupported = obj.optArray("unsupported").map { unsupportedFromJson(it.reqObj()) }
        return ImportBundle(
            format = format,
            version = version,
            source = source,
            areas = areas,
            projects = projects,
            headings = headings,
            tasks = tasks,
            unsupported = unsupported,
        )
    }

    internal fun sourceToJson(source: ImportBundleSource): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf<String, JsonValue>(
            "app" to JsonValue.StringValue(source.app),
            "adapter" to JsonValue.StringValue(source.adapter),
            "exportedAt" to JsonValue.StringValue(WireTimestamp.format(source.exportedAt)),
        ).apply {
            source.account?.let { put("account", JsonValue.StringValue(it)) }
        },
    )

    internal fun sourceFromJson(obj: JsonValue.ObjectValue): ImportBundleSource = ImportBundleSource(
        app = obj.reqString("app"),
        adapter = obj.reqString("adapter"),
        account = obj["account"].stringValue(),
        exportedAt = parseInstant(obj.reqString("exportedAt")),
    )

    internal fun areaToJson(area: ImportArea): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf<String, JsonValue>(
            "sourceId" to JsonValue.StringValue(area.sourceId),
            "title" to JsonValue.StringValue(area.title),
        ).apply {
            area.notes?.let { put("notes", JsonValue.StringValue(it)) }
            area.emoji?.let { put("emoji", JsonValue.StringValue(it)) }
            area.position?.let { put("position", JsonValue.DecimalValue(it)) }
            area.original?.let { put("original", JsonValue.ObjectValue(it)) }
        },
    )

    internal fun areaFromJson(obj: JsonValue.ObjectValue): ImportArea = ImportArea(
        sourceId = obj.reqString("sourceId"),
        title = obj.reqString("title"),
        notes = obj["notes"].stringValue(),
        emoji = obj["emoji"].stringValue(),
        position = obj["position"].doubleValue(),
        original = (obj["original"] as? JsonValue.ObjectValue)?.fields,
    )

    internal fun projectToJson(project: ImportProject): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf<String, JsonValue>(
            "sourceId" to JsonValue.StringValue(project.sourceId),
            "title" to JsonValue.StringValue(project.title),
            "status" to JsonValue.StringValue(project.status.wireValue),
        ).apply {
            project.area?.let { put("area", JsonValue.StringValue(it)) }
            project.notes?.let { put("notes", JsonValue.StringValue(it)) }
            project.completedAt?.let { put("completedAt", JsonValue.StringValue(WireTimestamp.format(it))) }
            project.position?.let { put("position", JsonValue.DecimalValue(it)) }
            project.original?.let { put("original", JsonValue.ObjectValue(it)) }
        },
    )

    internal fun projectFromJson(obj: JsonValue.ObjectValue): ImportProject = ImportProject(
        sourceId = obj.reqString("sourceId"),
        title = obj.reqString("title"),
        area = obj["area"].stringValue(),
        notes = obj["notes"].stringValue(),
        status = obj["status"].stringValue()?.let(ImportProjectStatus::fromWire) ?: ImportProjectStatus.ACTIVE,
        completedAt = obj["completedAt"].stringValue()?.let(::parseInstant),
        position = obj["position"].doubleValue(),
        original = (obj["original"] as? JsonValue.ObjectValue)?.fields,
    )

    internal fun headingToJson(heading: ImportHeading): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf<String, JsonValue>(
            "sourceId" to JsonValue.StringValue(heading.sourceId),
            "title" to JsonValue.StringValue(heading.title),
            "project" to JsonValue.StringValue(heading.project),
        ).apply {
            heading.position?.let { put("position", JsonValue.DecimalValue(it)) }
            heading.original?.let { put("original", JsonValue.ObjectValue(it)) }
        },
    )

    internal fun headingFromJson(obj: JsonValue.ObjectValue): ImportHeading = ImportHeading(
        sourceId = obj.reqString("sourceId"),
        title = obj.reqString("title"),
        project = obj.reqString("project"),
        position = obj["position"].doubleValue(),
        original = (obj["original"] as? JsonValue.ObjectValue)?.fields,
    )

    internal fun checklistItemToJson(item: ImportChecklistItem): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf(
            "title" to JsonValue.StringValue(item.title),
            "done" to JsonValue.BooleanValue(item.done),
        ),
    )

    internal fun checklistItemFromJson(obj: JsonValue.ObjectValue): ImportChecklistItem = ImportChecklistItem(
        title = obj.reqString("title"),
        done = obj["done"].booleanValue() == true,
    )

    internal fun taskRefSnapshotToJson(snapshot: ImportTaskRefSnapshot): JsonValue.ObjectValue =
        JsonValue.ObjectValue(snapshot.toJsonFields())

    internal fun taskRefSnapshotFromJson(obj: JsonValue.ObjectValue): ImportTaskRefSnapshot = ImportTaskRefSnapshot(
        title = obj["title"].stringValue(),
        subtitle = obj["subtitle"].stringValue(),
        date = obj["date"].stringValue(),
        url = obj["url"].stringValue(),
        rawId = obj["rawId"].stringValue(),
        account = obj["account"].stringValue(),
    )

    internal fun taskRefToJson(ref: ImportTaskRef): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf<String, JsonValue>(
            "key" to JsonValue.StringValue(ref.key),
        ).apply {
            ref.role?.let { put("role", JsonValue.StringValue(it)) }
            ref.snapshot?.let { put("snapshot", taskRefSnapshotToJson(it)) }
        },
    )

    internal fun taskRefFromJson(obj: JsonValue.ObjectValue): ImportTaskRef = ImportTaskRef(
        key = obj.reqString("key"),
        role = obj["role"].stringValue(),
        snapshot = (obj["snapshot"] as? JsonValue.ObjectValue)?.let(::taskRefSnapshotFromJson),
    )

    internal fun reminderToJson(reminder: ImportReminder): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf(
            "fireAt" to JsonValue.StringValue(reminder.fireAt),
            "mode" to JsonValue.StringValue(reminder.mode.wireValue),
        ),
    )

    internal fun reminderFromJson(obj: JsonValue.ObjectValue): ImportReminder = ImportReminder(
        fireAt = obj.reqString("fireAt"),
        mode = obj["mode"].stringValue()?.let(ImportReminderMode::fromWire) ?: ImportReminderMode.FLOATING,
    )

    internal fun recurrenceToJson(recurrence: ImportRecurrence): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf<String, JsonValue>(
            "unit" to JsonValue.StringValue(recurrence.unit),
            "interval" to JsonValue.IntegerValue(recurrence.interval.toLong()),
            "afterCompletion" to JsonValue.BooleanValue(recurrence.afterCompletion),
        ).apply {
            recurrence.weekdays?.let { days ->
                put("weekdays", JsonValue.ArrayValue(days.map { JsonValue.IntegerValue(it.toLong()) }))
            }
            recurrence.monthDay?.let { put("monthDay", JsonValue.IntegerValue(it.toLong())) }
            recurrence.ordinalWeekday?.let { ord ->
                put(
                    "ordinalWeekday",
                    JsonValue.ObjectValue(
                        linkedMapOf(
                            "ordinal" to JsonValue.IntegerValue(ord.ordinal.toLong()),
                            "weekday" to JsonValue.IntegerValue(ord.weekday.toLong()),
                        ),
                    ),
                )
            }
        },
    )

    internal fun recurrenceFromJson(obj: JsonValue.ObjectValue): ImportRecurrence = ImportRecurrence(
        unit = obj.reqString("unit"),
        interval = obj["interval"].longValue()?.toInt() ?: 1,
        afterCompletion = obj["afterCompletion"].booleanValue() == true,
        weekdays = (obj["weekdays"] as? JsonValue.ArrayValue)?.values?.mapNotNull { it.longValue()?.toInt() },
        monthDay = obj["monthDay"].longValue()?.toInt(),
        ordinalWeekday = (obj["ordinalWeekday"] as? JsonValue.ObjectValue)?.let { ord ->
            val o = ord["ordinal"].longValue()?.toInt()
            val w = ord["weekday"].longValue()?.toInt()
            if (o != null && w != null) OrdinalWeekday(o, w) else null
        },
    )

    internal fun taskToJson(task: ImportTask): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf<String, JsonValue>(
            "sourceId" to JsonValue.StringValue(task.sourceId),
            "title" to JsonValue.StringValue(task.title),
            "status" to JsonValue.StringValue(task.status.wireValue),
            "trashed" to JsonValue.BooleanValue(task.trashed),
            "today" to JsonValue.BooleanValue(task.today),
        ).apply {
            task.notes?.let { put("notes", JsonValue.StringValue(it)) }
            task.area?.let { put("area", JsonValue.StringValue(it)) }
            task.project?.let { put("project", JsonValue.StringValue(it)) }
            task.heading?.let { put("heading", JsonValue.StringValue(it)) }
            task.scheduled?.let { put("scheduled", JsonValue.StringValue(it)) }
            task.deadline?.let { put("deadline", JsonValue.StringValue(it)) }
            task.completedAt?.let { put("completedAt", JsonValue.StringValue(WireTimestamp.format(it))) }
            task.createdAt?.let { put("createdAt", JsonValue.StringValue(WireTimestamp.format(it))) }
            task.position?.let { put("position", JsonValue.DecimalValue(it)) }
            task.reminder?.let { put("reminder", reminderToJson(it)) }
            task.recurrence?.let { put("recurrence", recurrenceToJson(it)) }
            task.checklist?.let { list -> put("checklist", JsonValue.ArrayValue(list.map(::checklistItemToJson))) }
            task.tags?.let { list -> put("tags", JsonValue.ArrayValue(list.map(JsonValue::StringValue))) }
            task.starred?.let { put("starred", JsonValue.BooleanValue(it)) }
            task.sourceURL?.let { put("sourceURL", JsonValue.StringValue(it)) }
            task.refs?.let { list -> put("refs", JsonValue.ArrayValue(list.map(::taskRefToJson))) }
            task.original?.let { put("original", JsonValue.ObjectValue(it)) }
        },
    )

    internal fun taskFromJson(obj: JsonValue.ObjectValue): ImportTask = ImportTask(
        sourceId = obj.reqString("sourceId"),
        title = obj.reqString("title"),
        notes = obj["notes"].stringValue(),
        area = obj["area"].stringValue(),
        project = obj["project"].stringValue(),
        heading = obj["heading"].stringValue(),
        status = obj["status"].stringValue()?.let(ImportTaskStatus::fromWire) ?: ImportTaskStatus.OPEN,
        trashed = obj["trashed"].booleanValue() == true,
        today = obj["today"].booleanValue() == true,
        scheduled = obj["scheduled"].stringValue(),
        deadline = obj["deadline"].stringValue(),
        completedAt = obj["completedAt"].stringValue()?.let(::parseInstant),
        createdAt = obj["createdAt"].stringValue()?.let(::parseInstant),
        position = obj["position"].doubleValue(),
        reminder = (obj["reminder"] as? JsonValue.ObjectValue)?.let(::reminderFromJson),
        recurrence = (obj["recurrence"] as? JsonValue.ObjectValue)?.let(::recurrenceFromJson),
        checklist = (obj["checklist"] as? JsonValue.ArrayValue)?.values?.map { checklistItemFromJson(it.reqObj()) },
        tags = (obj["tags"] as? JsonValue.ArrayValue)?.values?.mapNotNull(JsonValue?::stringValue),
        starred = obj["starred"].booleanValue(),
        sourceURL = obj["sourceURL"].stringValue(),
        refs = (obj["refs"] as? JsonValue.ArrayValue)?.values?.map { taskRefFromJson(it.reqObj()) },
        original = (obj["original"] as? JsonValue.ObjectValue)?.fields,
    )

    internal fun unsupportedToJson(item: ImportUnsupported): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf<String, JsonValue>(
            "entity" to JsonValue.StringValue(item.entity),
            "field" to JsonValue.StringValue(item.field),
            "count" to JsonValue.IntegerValue(item.count.toLong()),
        ).apply {
            item.note?.let { put("note", JsonValue.StringValue(it)) }
        },
    )

    internal fun unsupportedFromJson(obj: JsonValue.ObjectValue): ImportUnsupported = ImportUnsupported(
        entity = obj.reqString("entity"),
        field = obj.reqString("field"),
        count = obj["count"].longValue()?.toInt() ?: 0,
        note = obj["note"].stringValue(),
    )

    internal fun parseInstant(raw: String): Instant = OffsetDateTime.parse(raw).toInstant()
}

internal fun JsonValue?.doubleValue(): Double? = when (this) {
    is JsonValue.IntegerValue -> value.toDouble()
    is JsonValue.DecimalValue -> value
    else -> null
}

internal fun JsonValue.reqObj(): JsonValue.ObjectValue =
    this as? JsonValue.ObjectValue ?: error("Expected JSON object")

internal fun JsonValue.ObjectValue.reqString(key: String): String =
    this[key].stringValue() ?: error("Missing required string '$key'")

internal fun JsonValue.ObjectValue.reqObject(key: String): JsonValue.ObjectValue =
    this[key] as? JsonValue.ObjectValue ?: error("Missing required object '$key'")

internal fun JsonValue.ObjectValue.optArray(key: String): List<JsonValue> =
    (this[key] as? JsonValue.ArrayValue)?.values.orEmpty()
