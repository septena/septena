package app.septena.desktop

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.stringValue

internal data class DesktopShortcutItem(
    val actionId: String,
    val title: String,
    val shortcut: String,
)

internal data class DesktopShortcutGroup(
    val id: String,
    val title: String,
    val items: List<DesktopShortcutItem>,
)

/**
 * Builds the desktop keyboard shortcuts catalogue from `registry/actions.json` (`shortcutsSheet`
 * plus desktop Text Size and Undo shortcuts), formatted with `Ctrl+...` keycaps.
 */
internal object DesktopShortcutsCatalogue {
    fun groups(
        languageTag: String = "en",
        platform: String = RegistryPlatformIds.WINDOWS,
    ): List<DesktopShortcutGroup> {
        val actionsDoc = RegistryCatalog.document("actions")
        val actionsMap = (actionsDoc.fields["actions"] as? JsonValue.ObjectValue)?.fields.orEmpty()
        val sheet = (actionsDoc.fields["shortcutsSheet"] as? JsonValue.ArrayValue)?.values.orEmpty()
            .mapNotNull { it as? JsonValue.ObjectValue }

        val out = mutableListOf<DesktopShortcutGroup>()
        val seenIds = hashSetOf<String>()

        for (group in sheet) {
            val id = group.fields["id"].stringValue() ?: continue
            val rawTitle = group.fields["title"].stringValue() ?: continue
            val actionIds = (group.fields["actionIds"] as? JsonValue.ArrayValue)?.values.orEmpty()
                .mapNotNull { it.stringValue() }
            val items = mutableListOf<DesktopShortcutItem>()
            for (actionId in actionIds) {
                val action = actionsMap[actionId] as? JsonValue.ObjectValue ?: continue
                val entries = shortcutEntries(actionId, action, languageTag, platform)
                if (entries.isNotEmpty()) {
                    seenIds += actionId
                    items += entries
                }
            }
            if (id == "general" && RegistryActionIds.APP_UNDO !in seenIds) {
                val undoTitle = RegistryCatalog.actionTitle(RegistryActionIds.APP_UNDO, languageTag = languageTag)
                if (!undoTitle.isNullOrBlank()) {
                    seenIds += RegistryActionIds.APP_UNDO
                    items += DesktopShortcutItem(
                        actionId = RegistryActionIds.APP_UNDO,
                        title = undoTitle,
                        shortcut = formatChord(listOf("primary"), "z"),
                    )
                }
            }
            if (items.isNotEmpty()) {
                out += DesktopShortcutGroup(
                    id = id,
                    title = localized(rawTitle, languageTag),
                    items = items,
                )
            }
        }

        val textSizeActionIds = listOf(
            RegistryActionIds.APP_TEXT_SIZE_INCREASE,
            RegistryActionIds.APP_TEXT_SIZE_DECREASE,
            RegistryActionIds.APP_TEXT_SIZE_RESET,
        )
        val viewItems = textSizeActionIds.mapNotNull { actionId ->
            if (actionId in seenIds) return@mapNotNull null
            val action = actionsMap[actionId] as? JsonValue.ObjectValue ?: return@mapNotNull null
            shortcutEntries(actionId, action, languageTag, platform).firstOrNull()
        }
        if (viewItems.isNotEmpty()) {
            out += DesktopShortcutGroup(
                id = "textSize",
                title = localized("Text Size", languageTag),
                items = viewItems,
            )
        }
        return out
    }

    private fun shortcutEntries(
        actionId: String,
        action: JsonValue.ObjectValue,
        languageTag: String,
        platform: String,
    ): List<DesktopShortcutItem> {
        val availability = action.fields["availability"] as? JsonValue.ObjectValue
        val allowedPlatforms = (availability?.fields?.get("platforms") as? JsonValue.ArrayValue)
            ?.values.orEmpty().mapNotNull { it.stringValue() }
        if (allowedPlatforms.isNotEmpty() && platform !in allowedPlatforms) return emptyList()

        val shortcut = action.fields["shortcut"] as? JsonValue.ObjectValue ?: return emptyList()
        val rawTitle = action.fields["desktopTitle"].stringValue()
            ?: action.fields["title"].stringValue()
            ?: return emptyList()
        val title = localized(rawTitle, languageTag)

        val results = mutableListOf<DesktopShortcutItem>()
        formatSpec(shortcut, platform)?.let { chord ->
            results += DesktopShortcutItem(actionId = actionId, title = title, shortcut = chord)
        }
        val alternates = (shortcut.fields["alternates"] as? JsonValue.ArrayValue)?.values.orEmpty()
            .mapNotNull { it as? JsonValue.ObjectValue }
        for (alt in alternates) {
            formatSpec(alt, platform)?.let { chord ->
                results += DesktopShortcutItem(actionId = actionId, title = title, shortcut = chord)
            }
        }
        return results
    }

    private fun formatSpec(spec: JsonValue.ObjectValue, platform: String): String? {
        val excluded = (spec.fields["excludePlatforms"] as? JsonValue.ArrayValue)
            ?.values.orEmpty().mapNotNull { it.stringValue() }
        if (platform in excluded) return null
        val key = spec.fields["key"].stringValue() ?: return null
        val modifiers = (spec.fields["modifiers"] as? JsonValue.ArrayValue)
            ?.values.orEmpty().mapNotNull { it.stringValue() }
        return formatChord(modifiers, key)
    }

    internal fun formatChord(modifiers: List<String>, key: String): String {
        val caps = mutableListOf<String>()
        for (mod in modifiers) {
            val cap = when (mod.lowercase()) {
                "primary", "ctrl" -> "Ctrl"
                "shift" -> "Shift"
                "alt" -> "Alt"
                else -> null
            }
            if (cap != null && cap !in caps) caps += cap
        }
        val keyCap = when (key.lowercase()) {
            "return" -> "Enter"
            "delete" -> "Delete"
            "space" -> "Space"
            else -> if (key.length == 1) key.uppercase() else key
        }
        caps += keyCap
        return caps.joinToString("+")
    }
}

/**
 * Keyboard Shortcuts cheatsheet dialog driven by `registry/actions.json`.
 */
@Composable
internal fun DesktopShortcutsDialog(
    languageTag: String,
    onDismiss: () -> Unit,
    platform: String = RegistryPlatformIds.WINDOWS,
) {
    val title = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.APP_KEYBOARD_SHORTCUTS, languageTag = languageTag)
            ?.takeIf(String::isNotBlank)
            ?: localized("Keyboard Shortcuts", languageTag)
    }
    val groups = remember(languageTag, platform) {
        DesktopShortcutsCatalogue.groups(languageTag = languageTag, platform = platform)
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 480.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                groups.forEachIndexed { idx, group ->
                    if (idx > 0) HorizontalDivider()
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            group.title,
                            style = MaterialTheme.typography.titleSmall,
                            color = MaterialTheme.colorScheme.primary,
                        )
                        group.items.forEach { item ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    item.title,
                                    style = MaterialTheme.typography.bodySmall,
                                    modifier = Modifier.weight(1f).padding(end = 12.dp),
                                )
                                ShortcutKeycap(item.shortcut)
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text(localized("Done", languageTag))
            }
        },
    )
}

@Composable
private fun ShortcutKeycap(label: String) {
    val shape = RoundedCornerShape(6.dp)
    Box(
        modifier = Modifier
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f))
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
            .padding(horizontal = 8.dp, vertical = 3.dp),
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelSmall,
            fontFamily = FontFamily.Monospace,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
