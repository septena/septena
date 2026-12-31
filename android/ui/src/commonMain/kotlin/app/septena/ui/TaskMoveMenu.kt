package app.septena.ui

import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.sp
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryPlacesScreenIds
import app.septena.core.stringValue

/**
 * The glyph of a place (Inbox, area, project, section) wherever a list names one: the
 * sidebar, the filing pill, the row menu's Move submenu. A project picks its glyph through
 * [ProjectGlyph], so a checklist project draws the dashed ring everywhere (#1061).
 */
sealed interface PlaceGlyph {
    data object Inbox : PlaceGlyph
    data class Area(val emoji: String? = null) : PlaceGlyph
    data class Project(val isChecklist: Boolean, val progress: Float = 0f) : PlaceGlyph

    /** A project section: no glyph, as on Apple. */
    data object None : PlaceGlyph
}

/** Draws [glyph] in [size]. */
@Composable
fun PlaceGlyphView(glyph: PlaceGlyph, tint: Color, size: Dp, modifier: Modifier = Modifier) {
    when (glyph) {
        PlaceGlyph.Inbox -> SeptenaGlyph(kind = SeptenaIconKind.Inbox, tint = tint, size = size, modifier = modifier)
        is PlaceGlyph.Area -> if (glyph.emoji != null) {
            Text(text = glyph.emoji, fontSize = (size.value * 0.85f).sp, lineHeight = size.value.sp, modifier = modifier)
        } else {
            AreaDotGlyph(tint = tint, size = size, modifier = modifier)
        }
        is PlaceGlyph.Project -> ProjectGlyph(
            isChecklist = glyph.isChecklist,
            progress = glyph.progress,
            tint = tint,
            size = size,
            modifier = modifier,
        )
        PlaceGlyph.None -> Unit
    }
}

/** One destination of the row menu's Move submenu (docs/TASK_ROW_MENU_SPEC.md). */
data class TaskMoveTarget(
    val kind: Kind,
    /** The area, project or section id; null for Inbox and for No Section. */
    val id: String?,
    val title: String,
    val glyph: PlaceGlyph,
) {
    enum class Kind { Inbox, Area, Project, Section }

    /** The [TaskListItem.placeKey] of a task filed here; null for a section. */
    val placeKey: String?
        get() = when (kind) {
            Kind.Inbox -> taskPlaceKey(null, null)
            Kind.Area -> taskPlaceKey(id, null)
            Kind.Project -> taskPlaceKey(null, id)
            Kind.Section -> null
        }
}

/** Where a task is filed: `project:<id>`, `area:<id>` (no project), or `inbox`. */
fun taskPlaceKey(areaId: String?, projectId: String?): String = when {
    projectId != null -> "project:$projectId"
    areaId != null -> "area:$areaId"
    else -> "inbox"
}

/**
 * What the row menu's Move submenu lists, in the order of docs/TASK_ROW_MENU_SPEC.md:
 * the sections of the current project (project pages only), Inbox, areas and top-level
 * projects, then Move… for the full picker. The host provides it through
 * [LocalTaskMoveMenu]; without one, Move… opens the picker straight away.
 */
data class TaskMoveMenu(
    val inbox: TaskMoveTarget,
    /** Areas, then top-level projects, in sidebar order. */
    val places: List<TaskMoveTarget>,
    /** No Section, then each section of the project. Empty off a project page. */
    val sections: List<TaskMoveTarget> = emptyList(),
    val onMove: (taskId: String, target: TaskMoveTarget) -> Unit,
) {
    /** Inbox, areas and projects, without the place that holds the task already (#1860). */
    fun destinations(placeKey: String?): List<TaskMoveTarget> =
        (listOf(inbox) + places).filter { placeKey == null || it.placeKey != placeKey }
}

val LocalTaskMoveMenu = compositionLocalOf<TaskMoveMenu?> { null }

/**
 * The registry menu slot `filingSuggestion` (`task.row`): "Move to <list>" for an Inbox
 * row with a filing suggestion. The row menu and the filing pill name it the same way.
 */
const val FILING_SUGGESTION_MENU_ID = "slot:filingSuggestion"

/** "Move to <list>": the filing pill's words and the row menu item's title (Apple uses the same). */
fun filingSuggestionLabel(title: String): String = "Move to $title"

/** "Suggested: <list>": the Move submenu's suggestion row (Apple uses the same). */
fun suggestedMoveLabel(title: String): String = "Suggested: $title"

/** The localized title of the No Section row from the registry (`placesScreen.labels.noSection`). */
fun noSectionTitle(languageTag: String = "en"): String {
    val raw = RegistryCatalog.surface(RegistryPlacesScreenIds.NO_SECTION)?.fields?.get("label").stringValue().orEmpty()
    return RegistryCatalog.localizedString(raw, languageTag) ?: raw
}

/** The Move submenu destination a filing pill names; null for a pill without an id. */
val FilingSuggestionPill.moveTarget: TaskMoveTarget?
    get() = id?.let {
        TaskMoveTarget(if (isArea) TaskMoveTarget.Kind.Area else TaskMoveTarget.Kind.Project, it, title, glyph)
    }

/** The glyph of the list a filing pill names. */
val FilingSuggestionPill.glyph: PlaceGlyph
    get() = if (isArea) PlaceGlyph.Area(emoji) else PlaceGlyph.Project(isChecklist, progress)
