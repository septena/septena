package app.septena.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.septena.core.RegistryCatalog
import app.septena.core.TaskPageBlockKinds
import app.septena.core.TaskPageDepths
import app.septena.core.generated.RegistryTaskAttributeIds

/**
 * Pure portable building blocks shared by Android and Desktop for the task page's
 * embedded attribute rows and the inline row foldout (`TaskPageDepths.INLINE`, ADR 0029, #1524).
 */

/** The attributes the inline foldout has controls for (`docs/TASK_DISCLOSURE_SPEC.md`). */
val INLINE_FOLD_CONTROLS: Set<String> = setOf(
    RegistryTaskAttributeIds.WHEN,
    RegistryTaskAttributeIds.DEADLINE,
    RegistryTaskAttributeIds.REMINDER,
    RegistryTaskAttributeIds.REPEAT,
    RegistryTaskAttributeIds.STAR,
    RegistryTaskAttributeIds.LIST,
    RegistryTaskAttributeIds.TAGS,
    RegistryTaskAttributeIds.CHECKLIST,
    RegistryTaskAttributeIds.ATTACHMENTS,
    RegistryTaskAttributeIds.DISCUSS,
)

/**
 * Resolves which block kinds show at `TaskPageDepths.INLINE` for one task from the registry
 * (`inlineWhenSet`, `inlineWhenStarted`), shared by Android and Desktop.
 */
fun inlineFoldBlockKinds(
    languageTag: String,
    conversationStarted: Boolean,
    hasChecklist: Boolean,
    hasAttachments: Boolean,
    revealed: Set<String> = emptySet(),
    platform: String? = null,
): Set<String> {
    val shownKinds = buildSet {
        addAll(revealed)
        if (hasChecklist) add(TaskPageBlockKinds.CHECKLIST)
        if (hasAttachments) add(TaskPageBlockKinds.ATTACHMENTS)
        add(TaskPageBlockKinds.REFERENCES)
    }
    val blocks = if (platform != null) {
        RegistryCatalog.taskPageBlocks(
            depth = TaskPageDepths.INLINE,
            platform = platform,
            languageTag = languageTag,
            conversationStarted = conversationStarted,
            shownKinds = shownKinds,
        )
    } else {
        RegistryCatalog.taskPageBlocks(
            depth = TaskPageDepths.INLINE,
            languageTag = languageTag,
            conversationStarted = conversationStarted,
            shownKinds = shownKinds,
        )
    }
    return blocks.mapTo(LinkedHashSet()) { it.kind }
}

/**
 * Expandable attribute row for embedded pickers and inline blocks on the task page.
 * A tap folds the row's content open in place; a second tap folds it closed (Cancel).
 */
@Composable
fun TaskFoldRow(
    label: String,
    value: String?,
    valueColor: Color,
    expanded: Boolean,
    enabled: Boolean,
    icon: @Composable () -> Unit,
    onToggle: () -> Unit,
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant
    val dividerColor = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.35f)
    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .clickable(enabled = enabled || expanded, role = Role.Button, onClick = onToggle)
                .padding(horizontal = TaskCardMetrics.ContentInset, vertical = 11.dp),
        ) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.width(TaskCardMetrics.LeadingColumnWidth),
            ) {
                icon()
            }
            Spacer(modifier = Modifier.width(TaskCardMetrics.IconTextGap))
            Text(
                text = label,
                fontSize = 15.sp,
                lineHeight = 20.sp,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(modifier = Modifier.width(12.dp))
            if (!value.isNullOrEmpty()) {
                Text(
                    text = value,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    color = valueColor,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                    textAlign = TextAlign.End,
                )
            } else {
                Spacer(modifier = Modifier.weight(1f))
            }
            Spacer(modifier = Modifier.width(8.dp))
            if (trailing != null) {
                trailing()
            } else if (expanded) {
                ChevronDownGlyph(tint = mutedInk.copy(alpha = 0.65f), size = 14.dp)
            } else {
                ChevronRightGlyph(tint = mutedInk.copy(alpha = 0.55f), size = 13.dp)
            }
        }
        if (expanded) {
            HorizontalDivider(
                modifier = Modifier.padding(horizontal = TaskCardMetrics.ContentInset),
                thickness = 0.5.dp,
                color = dividerColor,
            )
            Column(
                modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
                content = content,
            )
        }
    }
}

/** Pill for one set attribute in the inline row foldout (`TaskPageDepths.INLINE`). */
@Composable
fun InlineAttributePill(
    label: String,
    isSet: Boolean,
    isActive: Boolean,
    isDark: Boolean,
    enabled: Boolean,
    tint: Color,
    icon: @Composable (Color) -> Unit,
    onClick: () -> Unit,
) {
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant
    val bg = when {
        isActive -> tint.copy(alpha = if (isDark) 0.24f else 0.16f)
        isSet -> tint.copy(alpha = if (isDark) 0.16f else 0.11f)
        isDark -> Color.White.copy(alpha = 0.08f)
        else -> MaterialTheme.colorScheme.onSurface.copy(alpha = 0.055f)
    }
    val rim = when {
        isActive || isSet -> tint.copy(alpha = if (isDark) 0.36f else 0.26f)
        isDark -> Color.White.copy(alpha = 0.11f)
        else -> MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)
    }
    val contentTint = if (isSet || isActive) tint else mutedInk
    Surface(
        color = bg,
        shape = CircleShape,
        modifier = Modifier
            .clip(CircleShape)
            .border(0.6.dp, rim, CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
        ) {
            icon(contentTint)
            Text(
                text = label,
                fontSize = 12.5.sp,
                lineHeight = 15.sp,
                fontWeight = if (isSet || isActive) FontWeight.Medium else FontWeight.Normal,
                color = if (isSet || isActive) MaterialTheme.colorScheme.onSurface else mutedInk,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** The When pill: combines When day/time, deadline flag, reminder bell, and repeat mark in one capsule. */
@Composable
fun WhenSummaryPill(
    label: String,
    isDark: Boolean,
    enabled: Boolean,
    tint: Color,
    onClick: () -> Unit,
    content: @Composable () -> Unit,
) {
    Surface(
        color = tint.copy(alpha = if (isDark) 0.16f else 0.11f),
        shape = CircleShape,
        modifier = Modifier
            .clip(CircleShape)
            .border(0.6.dp, tint.copy(alpha = if (isDark) 0.36f else 0.26f), CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
        ) {
            content()
        }
    }
}

@Composable
fun InlinePillText(text: String, color: Color? = null) {
    Text(
        text = text,
        fontSize = 12.5.sp,
        lineHeight = 15.sp,
        fontWeight = FontWeight.Medium,
        color = color ?: MaterialTheme.colorScheme.onSurface,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

/** An attribute's glyph: the shell's own glyph where it has one, else the registry icon. */
@Composable
fun InlineAttributeGlyph(id: String, icon: String, tint: Color, size: Dp) {
    when (id) {
        RegistryTaskAttributeIds.WHEN -> CalendarSmallGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.DEADLINE -> DeadlineFlagGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.REMINDER -> BellSmallGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.REPEAT -> RepeatSmallGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.STAR -> StarGlyph(filled = false, tint = tint, size = size)
        RegistryTaskAttributeIds.LIST -> SeptenaGlyph(kind = SeptenaIconKind.Area, tint = tint, size = size)
        RegistryTaskAttributeIds.TAGS -> TagSmallGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.CHECKLIST -> ChecklistSmallGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.ATTACHMENTS -> AttachmentSmallGlyph(tint = tint, size = size)
        RegistryTaskAttributeIds.DISCUSS -> AgentSparkleBubbleGlyph(tint = tint, size = size)
        else -> RegistryIconGlyph(material = RegistryCatalog.iconMaterial(icon), tint = tint, size = size)
    }
}
