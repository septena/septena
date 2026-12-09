package app.septena.ui

import app.septena.core.JsonValue
import app.septena.core.ProjectChecklistRules
import app.septena.core.RegistryCatalog
import app.septena.core.SyncRecord
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.stringValue

// Checklist add-field suggestions (#860, #896): one model for Android and the desktop app.

/** One add-field suggestion of a Checklist draft: a checked row to reopen, or an active row. */
data class ChecklistSuggestion(val taskId: String, val label: String, val isChecked: Boolean)

/** A string of surfaces.json `checklistProjects`, localized. */
fun checklistCopy(key: String, languageTag: String): String {
    val raw = RegistryCatalog.surface(RegistrySurfaceIds.CHECKLIST_PROJECTS)?.fields?.get(key).stringValue().orEmpty()
    return RegistryCatalog.localizedString(raw, languageTag) ?: raw
}

/** The last suggestion: Add "<typed text>" (registry `checklistProjects.addTyped`). */
fun checklistAddTyped(typed: String, languageTag: String): String =
    checklistCopy("addTyped", languageTag).replace("{title}", typed)

/** True when [project] is a live Checklist (`checklistMode` set). */
fun isChecklistProject(project: SyncRecord?): Boolean =
    project != null && project.deletedAt == null &&
        project.fields[RegistryEntityFields.Project.CHECKLIST_MODE].stringValue() != null

/**
 * The core's matches for [query] in Checklist [project], from [allRows] (every task
 * record), labelled "Greek yogurt · Dairy" for a checked row and "Milk · On list" for
 * an active one. Null when [project] is not a Checklist.
 */
fun checklistSuggestions(
    project: SyncRecord?,
    allRows: List<SyncRecord>,
    query: String,
    languageTag: String,
): List<ChecklistSuggestion>? {
    if (!isChecklistProject(project)) return null
    val projectId = project!!.id
    val typed = query.trim()
    if (typed.isEmpty()) return emptyList()
    val rows = allRows
        .filter {
            it.deletedAt == null && it.fields[RegistryEntityFields.Task.PROJECT].stringValue() == projectId
        }
        .sortedBy { it.fields[RegistryEntityFields.Task.POSITION].positionValue() ?: Double.MAX_VALUE }
    val byId = rows.associateBy(SyncRecord::id)
    val onList = checklistCopy("onList", languageTag)
    return ProjectChecklistRules.layout(rows, typed).matches.mapNotNull { id ->
        val row = byId[id] ?: return@mapNotNull null
        val title = row.fields[RegistryEntityFields.Task.TITLE].stringValue().orEmpty()
        val checked = row.fields[RegistryEntityFields.Task.STATUS].stringValue() ==
            RegistryEntityEnums.TaskStatus.CHECKLIST_CHECKED
        val group = row.fields[RegistryEntityFields.Task.HEADING].stringValue()
            ?.let { byId[it]?.fields?.get(RegistryEntityFields.Task.TITLE).stringValue() }
        val detail = if (checked) group else onList
        ChecklistSuggestion(id, detail?.let { "$title · $it" } ?: title, checked)
    }
}

/** A numeric `position` field as a Double. */
fun JsonValue?.positionValue(): Double? = when (this) {
    is JsonValue.IntegerValue -> value.toDouble()
    is JsonValue.DecimalValue -> value
    else -> null
}
