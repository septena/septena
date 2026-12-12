package app.septena.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The face of a task row item (ADR 0068): a date, a time or a count is mono; a state word is sans. */
enum class TaskRowFace { Mono, Sans }

/**
 * One part of the task row (surfaces.json `taskRow`, ADR 0068): a box mark, a
 * title-end glyph or a trailing item. [material] is the registry icon's
 * Material Symbols name (icons.json). [color] and [alertColor] name
 * tokens.json colors; no [color] means the muted text color.
 */
data class TaskRowPart(
    val kind: TaskRowPartKind,
    val form: String? = null,
    val face: TaskRowFace = TaskRowFace.Sans,
    val material: String? = null,
    val color: String? = null,
    val alertColor: String? = null,
    /** Alpha of the part (registry `opacity`, default 1). */
    val opacity: Float = 1f,
    /** The title's text tone while this box mark shows (registry `titleTone`), or null. */
    val titleTone: String? = null,
    /** Alpha of the box outline while this box mark shows (registry `boxOpacity`, default 1). */
    val boxOpacity: Float = 1f,
)

/**
 * The task row anatomy from the registry, each list in registry order. The
 * shells read it with `RegistryCatalog.taskRow()` and provide it through
 * [LocalTaskRowAnatomy]. The row holds no list of its own: an empty anatomy
 * draws no marks and no trailing items.
 */
data class TaskRowAnatomy(
    val boxMarks: List<TaskRowPart> = emptyList(),
    val titleEnd: List<TaskRowPart> = emptyList(),
    val trailing: List<TaskRowPart> = emptyList(),
    /** Dash and gap, in dp, of a proposal box outline (tokens.json `checkbox`); 0 draws it solid. */
    val proposalDash: Float = 0f,
    val proposalGap: Float = 0f,
    /** The accept motion (tokens.json `checkbox.acceptCloseMs`): the dashes close over this many ms; 0 turns solid at once. */
    val acceptCloseMs: Int = 0,
    /** The accept motion's cubic Bezier (x1, y1, x2, y2), tokens.json `checkbox.acceptCloseCurve`. */
    val acceptCloseCurve: List<Float> = emptyList(),
) {
    fun boxMark(kind: TaskRowPartKind): TaskRowPart? = boxMarks.firstOrNull { it.kind == kind }
}

val LocalTaskRowAnatomy = staticCompositionLocalOf { TaskRowAnatomy() }

/**
 * The task row parts (surfaces.json `taskRow`, ADR 0068), one renderer each.
 * The shell maps each registry id (`RegistryTaskRowIds`) to a kind; an id it
 * does not know is [Unknown] and draws nothing. Kinds with no row renderer
 * here (Restore, FadedActions, Accept) also draw
 * nothing: those actions live in the row menu and the Review row.
 */
enum class TaskRowPartKind {
    BoxToday,
    BoxFaded,
    Notes,
    Restore,
    FadedActions,
    Accept,
    /** The Inbox "Move to" pill (`taskRow.filingSuggestion`), on the meta line. */
    FilingSuggestion,
    Tracked,
    TrackedLink,
    Waiting,
    Assignee,
    Completed,
    Cancelled,
    Deadline,
    Scheduled,
    Time,
    Checklist,
    Tags,
    Attachments,
    Reminder,
    Repeat,
    Starred,
    Unknown,
    ;

    companion object {
        /**
         * Trailing parts this shell draws on the row's second line, after the
         * area or project name, in registry order. Placement is geometry, which
         * the registry leaves to the shell (ADR 0068).
         */
        val secondLine: Set<TaskRowPartKind> = setOf(Tracked, TrackedLink, Waiting, Assignee, Tags, FilingSuggestion)
    }
}

/**
 * Today mark inside the checkbox (ADR 0068 §3): on every list but Today, an
 * open, committed task that is on Today. No mark on a done, cancelled, proposal
 * or faded row, and none when the red Today deadline already shows (#854). A deleted
 * task is never `isOnToday`: the core's membership gives deleted rows none (#1091).
 */
fun TaskListItem.showsTodayMark(showTodayIndicator: Boolean): Boolean =
    showTodayIndicator && isOnToday && !isCompleted && !isCancelled && !isProposal && !isFaded && !deadlineIsToday

/**
 * Faded mark inside the checkbox (ADR 0068): where the list shows faded tasks,
 * an open, committed task that faded. It takes the place of the Today sun
 * ([showsTodayMark] is false for a faded task), and the title drops to the
 * mark's `titleTone`.
 */
fun TaskListItem.showsFadedMark(showFadedIndicator: Boolean): Boolean =
    showFadedIndicator && isFaded && !isCompleted && !isCancelled && !isProposal

/** The colors a row resolves tokens.json color names against. */
internal data class TaskRowInk(
    val muted: Color,
    val todayAccent: Color,
    val overdueRed: Color,
) {
    /** The color for tokens.json name [token]; an unknown or missing name is [muted]. */
    fun token(token: String?): Color = when (token) {
        TODAY_ACCENT -> todayAccent
        OVERDUE_RED -> overdueRed
        else -> muted
    }

    private companion object {
        const val TODAY_ACCENT = "todayAccent"
        const val OVERDUE_RED = "overdueRed"
    }
}

/** The row meta text style for [face]: mono is the monospace face with tabular figures. */
internal fun taskRowMetaStyle(face: TaskRowFace, fontSize: TextUnit = 12.sp, lineHeight: TextUnit = 14.sp): TextStyle =
    when (face) {
        TaskRowFace.Mono -> TextStyle(
            fontSize = fontSize,
            lineHeight = lineHeight,
            fontFamily = FontFamily.Monospace,
            fontFeatureSettings = "tnum",
        )
        TaskRowFace.Sans -> TextStyle(fontSize = fontSize, lineHeight = lineHeight)
    }

/**
 * The glyph for a registry icon, by its Material Symbols name (icons.json
 * `material`). The shell draws its own canvas glyphs; a name with no glyph
 * here draws nothing.
 */
@Composable
fun RegistryIconGlyph(material: String?, tint: Color, size: Dp, modifier: Modifier = Modifier) {
    when (material) {
        "wb_sunny" -> SeptenaGlyph(kind = SeptenaIconKind.Today, tint = tint, size = size, modifier = modifier)
        "blur_circular" -> SeptenaGlyph(kind = SeptenaIconKind.Faded, tint = tint, size = size, modifier = modifier)
        "hourglass_empty" -> SeptenaGlyph(kind = SeptenaIconKind.Waiting, tint = tint, size = size, modifier = modifier)
        "person" -> PersonSmallGlyph(tint = tint, size = size, modifier = modifier)
        "check_circle" -> CheckmarkGlyph(tint = tint, size = size, modifier = modifier)
        "flag" -> DeadlineFlagGlyph(tint = tint, size = size, modifier = modifier)
        "event" -> CalendarSmallGlyph(tint = tint, size = size, modifier = modifier)
        "schedule" -> ClockSmallGlyph(tint = tint, size = size, modifier = modifier)
        "checklist" -> ChecklistSmallGlyph(tint = tint, size = size, modifier = modifier)
        "attach_file" -> AttachmentSmallGlyph(tint = tint, size = size, modifier = modifier)
        "notifications" -> BellSmallGlyph(tint = tint, size = size, modifier = modifier)
        "repeat" -> RepeatSmallGlyph(tint = tint, size = size, modifier = modifier)
        "star" -> StarGlyph(filled = true, tint = tint, size = size, modifier = modifier)
        "notes" -> NotesSmallGlyph(tint = tint, size = size, modifier = modifier)
        "open_in_new" -> OpenInNewGlyph(tint = tint, size = size, modifier = modifier)
        "arrow_forward" -> ArrowRightGlyph(tint = tint, size = size, modifier = modifier)
        // The added-by-agent mark (task.added_by_agent): the dialogue bubble with sparkles.
        "chat" -> AgentSparkleBubbleGlyph(tint = tint, size = size, modifier = modifier)
        else -> Unit
    }
}

/** Plain form: an optional glyph and a text, in the part's face. */
@Composable
internal fun TaskRowPlainItem(part: TaskRowPart, text: String?, tint: Color, showsIcon: Boolean = true) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        if (showsIcon) RegistryIconGlyph(material = part.material, tint = tint, size = 11.dp)
        if (text != null) {
            Text(text = text, style = taskRowMetaStyle(part.face), color = tint, maxLines = 1)
        }
    }
}

/** Glyph form: the glyph alone; [description] is its accessibility text. */
@Composable
internal fun TaskRowGlyphItem(part: TaskRowPart, tint: Color, description: String? = null, size: Dp = 12.dp) {
    val semantics = if (description != null) Modifier.semantics { contentDescription = description } else Modifier
    Box(modifier = semantics) {
        RegistryIconGlyph(material = part.material, tint = tint, size = size)
    }
}

/** Pill form: a glass capsule with the glyph and a text in the part's face. */
@Composable
internal fun TaskRowPillItem(part: TaskRowPart, text: String, iconTint: Color, isDark: Boolean) {
    val bg = if (isDark) Color.White.copy(alpha = 0.08f) else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.05f)
    val border = if (isDark) Color.White.copy(alpha = 0.12f) else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)
    Surface(
        color = bg,
        shape = CircleShape,
        modifier = Modifier.border(0.5.dp, border, CircleShape),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp),
            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
        ) {
            RegistryIconGlyph(material = part.material, tint = iconTint, size = 10.dp)
            Text(
                text = text,
                style = taskRowMetaStyle(part.face, fontSize = 11.sp, lineHeight = 13.sp),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * One trailing item of the row, by registry id (ADR 0068). An id with no
 * renderer here, or whose condition does not hold, draws nothing. The
 * second-line items ([TaskRowPartKind.secondLine]) draw in the row's meta line.
 */
@Composable
internal fun TaskRowTrailingItem(
    part: TaskRowPart,
    task: TaskListItem,
    ink: TaskRowInk,
    isDark: Boolean,
) {
    val tint = ink.token(part.color)
    when (part.kind) {
        // Done (or checked off): the day it was done, with the check.
        TaskRowPartKind.Completed -> if (task.isCompleted) {
            task.completedDateText?.let { TaskRowPlainItem(part, it, tint) }
        }
        // Cancelled, let go or deleted while open: the day, no check.
        TaskRowPartKind.Cancelled -> if (!task.isCompleted) {
            task.completedDateText?.let { TaskRowPlainItem(part, it, tint) }
        }
        // A red deadline is still a date: flag and mono stay, only the color turns red.
        TaskRowPartKind.Deadline -> task.deadlineText?.let {
            TaskRowPlainItem(part, it, if (task.deadlineIsRed) ink.token(part.alertColor) else tint)
        }
        TaskRowPartKind.Scheduled -> task.scheduledText?.let { TaskRowPlainItem(part, it, tint) }
        TaskRowPartKind.Time -> if (!task.isCompleted) {
            task.timeSlotText?.let { TaskRowPlainItem(part, it, tint) }
        }
        TaskRowPartKind.Checklist -> if (task.checklistTotal > 0) {
            TaskRowPlainItem(part, "${task.checklistDone}/${task.checklistTotal}", tint)
        }
        TaskRowPartKind.Attachments -> if (task.attachmentCount > 0) {
            TaskRowPlainItem(part, task.attachmentCount.toString(), tint)
        }
        // The bell and its time, in the part's face (mono: it is a time), as on Apple.
        TaskRowPartKind.Reminder -> task.reminderText?.let { reminder ->
            TaskRowPlainItem(part, reminder, if (task.reminderIsPastDue) ink.token(part.alertColor) else tint)
        }
        TaskRowPartKind.Repeat -> if (task.isRepeating) TaskRowGlyphItem(part, tint)
        TaskRowPartKind.Starred -> if (task.isStarred) TaskRowGlyphItem(part, tint)
        else -> Unit
    }
}
