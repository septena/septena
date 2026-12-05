package app.septena.core

import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import java.time.Instant

/**
 * The `septena_export_version: 1` backup writers: JSON, Markdown and CSV (feature `data.import-export`, #370).
 * Pure code over a [TaskStore], shared by Android and the desktop, and the same files as Apple
 * `SeptenaDataTransfer.swift`. The import side stays with each app.
 */
object TaskExportCodec {
    const val ENVELOPE_VERSION = 1L
    const val DO_SESSION_TABLE = "do_session"
    const val DO_SESSION_TASK_KEY = "taskID"
    const val STAT_DAYS_TABLE = "stat_days"

    /** [statDays]: the device's `stat_days` table (DATA_EXPORT_SPEC.md §3.1), as it is. */
    suspend fun exportJson(
        store: TaskStore,
        now: Instant,
        appVersion: String = "0.1.0",
        statDays: List<StatRow> = emptyList(),
    ): String {
        val areas = store.records(RegistryEntityNames.AREA).filter { it.deletedAt == null }
        val projects = store.records(RegistryEntityNames.PROJECT).filter { it.deletedAt == null }
        val tasks = store.records(RegistryEntityNames.TASK).filter { it.deletedAt == null }
        val checklistItems = store.records(RegistryEntityNames.CHECKLIST_ITEM).filter { it.deletedAt == null }
        val taskRefs = store.records(RegistryEntityNames.TASK_REF).filter { it.deletedAt == null }
        val doSessions = store.records(RegistryEntityNames.DO_SESSION).filter { it.deletedAt == null }
        val tags = store.records(RegistryEntityNames.TAG).filter { it.deletedAt == null }

        fun rowObject(r: SyncRecord): JsonValue.ObjectValue {
            val map = linkedMapOf<String, JsonValue>("id" to JsonValue.StringValue(r.id))
            r.fields.forEach { (k, v) -> if (v !== JsonValue.Null) map[k] = v }
            r.updatedAt?.let { map["updatedAt"] = JsonValue.StringValue(it) }
            return JsonValue.ObjectValue(map)
        }

        val tables = linkedMapOf<String, JsonValue>(
            "area" to JsonValue.ArrayValue(areas.map(::rowObject)),
            "project" to JsonValue.ArrayValue(projects.map(::rowObject)),
            "task" to JsonValue.ArrayValue(tasks.map(::rowObject)),
            "checklist_item" to JsonValue.ArrayValue(checklistItems.map(::rowObject)),
            "task_ref" to JsonValue.ArrayValue(taskRefs.map(::rowObject)),
            DO_SESSION_TABLE to JsonValue.ArrayValue(doSessions.map(::doSessionObject)),
            "tag" to JsonValue.ArrayValue(tags.map(::rowObject)),
            STAT_DAYS_TABLE to JsonValue.ArrayValue(statDays.map(UserStats::rowJson)),
        )
        return JsonValue.ObjectValue(
            linkedMapOf(
                "septena_export_version" to JsonValue.IntegerValue(ENVELOPE_VERSION),
                "section" to JsonValue.StringValue("tasks"),
                "exported_at" to JsonValue.StringValue(WireTimestamp.format(now)),
                "app_version" to JsonValue.StringValue(appVersion),
                "tables" to JsonValue.ObjectValue(tables),
            ),
        ).canonicalJson()
    }

    /** The keys of Apple's `doSessionDict`. */
    private fun doSessionObject(r: SyncRecord): JsonValue.ObjectValue {
        val map = linkedMapOf<String, JsonValue>("id" to JsonValue.StringValue(r.id))
        for ((field, value) in r.fields) {
            if (value === JsonValue.Null) continue
            when (field) {
                RegistryEntityFields.DoSession.TASK_ID -> map[DO_SESSION_TASK_KEY] = value
                RegistryEntityFields.DoSession.LAPSED ->
                    map[field] = JsonValue.BooleanValue(DoSession.from(r)?.lapsed == true)
                else -> map[field] = value
            }
        }
        return JsonValue.ObjectValue(map)
    }

    suspend fun exportMarkdown(store: TaskStore): String {
        val areas = store.records(RegistryEntityNames.AREA).filter { it.deletedAt == null }
        val projects = store.records(RegistryEntityNames.PROJECT).filter { it.deletedAt == null }
        val tasks = store.records(RegistryEntityNames.TASK).filter { it.deletedAt == null }
        val areaTitles = areas.associate { it.id to (it.fields[RegistryEntityFields.Area.TITLE].stringValue() ?: it.id) }
        val projectTitles = projects.associate { it.id to (it.fields[RegistryEntityFields.Project.TITLE].stringValue() ?: it.id) }

        val sb = StringBuilder()
        sb.appendLine("# Septena Tasks")
        sb.appendLine()
        val grouped = tasks.groupBy { r ->
            val proj = r.fields[RegistryEntityFields.Task.PROJECT].stringValue()?.let(projectTitles::get)
            val area = r.fields[RegistryEntityFields.Task.AREA].stringValue()?.let(areaTitles::get)
            when {
                area != null && proj != null -> "$area › $proj"
                proj != null -> proj
                area != null -> area
                // The exported file is English on every device, as the Apple export is.
                else -> "Inbox" // septena-lint:allow registry-owned-literal
            }
        }
        for ((section, rows) in grouped) {
            sb.appendLine("## $section")
            sb.appendLine()
            for (r in rows) {
                val status = r.fields[RegistryEntityFields.Task.STATUS].stringValue()
                val mark = if (status == RegistryEntityEnums.TaskStatus.DONE) "x" else " "
                val title = r.fields[RegistryEntityFields.Task.TITLE].stringValue().orEmpty()
                val meta = listOfNotNull(
                    r.fields[RegistryEntityFields.Task.SCHEDULED].stringValue()?.let { "when:$it" },
                    r.fields[RegistryEntityFields.Task.DEADLINE].stringValue()?.let { "due:$it" },
                ).joinToString(" ")
                val suffix = if (meta.isEmpty()) "" else " ($meta)"
                sb.appendLine("- [$mark] $title$suffix")
                val notes = r.fields[RegistryEntityFields.Task.NOTES].stringValue()?.trim().orEmpty()
                if (notes.isNotEmpty()) {
                    notes.lines().forEach { line -> sb.appendLine("  > $line") }
                }
            }
            sb.appendLine()
        }
        return sb.toString()
    }

    suspend fun exportCsv(store: TaskStore): String {
        val areas = store.records(RegistryEntityNames.AREA).filter { it.deletedAt == null }
            .associate { it.id to (it.fields[RegistryEntityFields.Area.TITLE].stringValue() ?: it.id) }
        val projects = store.records(RegistryEntityNames.PROJECT).filter { it.deletedAt == null }
            .associate { it.id to (it.fields[RegistryEntityFields.Project.TITLE].stringValue() ?: it.id) }
        val tasks = store.records(RegistryEntityNames.TASK).filter { it.deletedAt == null }

        val sb = StringBuilder()
        sb.appendLine("id,title,status,area,project,today,scheduled,deadline,starred,notes")
        for (r in tasks) {
            val f = r.fields
            val cols = listOf(
                r.id,
                f[RegistryEntityFields.Task.TITLE].stringValue().orEmpty(),
                f[RegistryEntityFields.Task.STATUS].stringValue().orEmpty(),
                f[RegistryEntityFields.Task.AREA].stringValue()?.let(areas::get).orEmpty(),
                f[RegistryEntityFields.Task.PROJECT].stringValue()?.let(projects::get).orEmpty(),
                (f[RegistryEntityFields.Task.TODAY].booleanValue() == true).toString(),
                f[RegistryEntityFields.Task.SCHEDULED].stringValue().orEmpty(),
                f[RegistryEntityFields.Task.DEADLINE].stringValue().orEmpty(),
                (f[RegistryEntityFields.Task.STARRED].booleanValue() == true).toString(),
                f[RegistryEntityFields.Task.NOTES].stringValue().orEmpty(),
            )
            sb.appendLine(cols.joinToString(",", transform = ::csvEscape))
        }
        return sb.toString()
    }

    fun csvEscape(value: String): String {
        if (!value.any { it == ',' || it == '"' || it == '\n' || it == '\r' }) return value
        return "\"" + value.replace("\"", "\"\"") + "\""
    }
}
