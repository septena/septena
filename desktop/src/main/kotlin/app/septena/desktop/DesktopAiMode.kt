package app.septena.desktop

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.TaskProvenance
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.stringValue

/** The Settings ▸ AI on this device page id (`registry/settings.json` `pages`, feature `ai.reach-dial`). */
internal const val AI_PREFERENCES_PAGE_ID = "ai_preferences"

private const val AI_REACH_SECTION_ID = "reach"
private const val AI_EXPLAINER_SURFACE_ID = "ai_explainer"
private const val AI_MODE_STORAGE_FALLBACK = "septena.ai.mode"
private const val DESKTOP_APP_NAME = "Septena"

/**
 * Where AI runs preference persisted per device on desktop (`registry/settings.json` `keys.aiMode`,
 * storage key `septena.ai.mode`, feature `ai.reach-dial`).
 *
 * Desktop has no on-device model, so the only provider any mode admits is the user's own Claude:
 * [OnDeviceOnly] turns Discuss off; [Auto] and [UseMyClaude] admit Claude (#1530).
 */
internal enum class DesktopAiMode(val wire: String) {
    OnDeviceOnly("onDeviceOnly"),
    Auto("auto"),
    UseMyClaude("useMyClaude");

    /** Whether the user's Claude may take a discussed task: every mode except [OnDeviceOnly] (#1530). */
    val admitsClaude: Boolean
        get() = this != OnDeviceOnly

    companion object {
        /** Default mode from `registry/settings.json` (`auto`). */
        val Default: DesktopAiMode = Auto

        /** Resolves [wire] to a [DesktopAiMode], falling back to [Default]. */
        fun fromWire(wire: String?): DesktopAiMode =
            entries.firstOrNull { it.wire.equals(wire?.trim(), ignoreCase = true) } ?: Default
    }
}

/** One option in the desktop Settings ▸ AI on this device ▸ Where AI runs picker. */
internal data class DesktopAiModeOption(
    val mode: DesktopAiMode,
    val title: String,
    val detail: String,
)

/** Storage key for `aiMode` from `registry/settings.json` (`septena.ai.mode`). */
internal fun desktopAiModeStorageKey(): String =
    RegistryCatalog.setting(RegistrySettingKeys.AI_MODE)?.fields?.get("storageKey").stringValue()
        ?: AI_MODE_STORAGE_FALLBACK

/** Whether [mode] allows the user's connected Claude to take a discussed task (#1530). */
internal fun desktopAiModeAdmitsClaude(mode: DesktopAiMode): Boolean = mode.admitsClaude

/** Whether this device's persisted [DesktopPreferences.aiMode] admits Claude (#1530). */
internal fun DesktopPreferences.aiModeAdmitsClaude(): Boolean = aiMode.admitsClaude

/**
 * Registry detail copy for [mode] on desktop. Desktop has no on-device model, so
 * [DesktopAiMode.OnDeviceOnly] and [DesktopAiMode.Auto] use the registry "no model" copy
 * (`onDeviceOnlyNoModel`, `autoNoModel`), matching Android (`AiModeSettings.kt`).
 */
internal fun desktopAiModeDetail(mode: DesktopAiMode, languageTag: String): String {
    val copyId = when (mode) {
        DesktopAiMode.OnDeviceOnly -> "onDeviceOnlyNoModel"
        DesktopAiMode.Auto -> "autoNoModel"
        DesktopAiMode.UseMyClaude -> DesktopAiMode.UseMyClaude.wire
    }
    return settingsCopy(RegistrySettingKeys.AI_MODE, copyId, languageTag, "app" to DESKTOP_APP_NAME)
}

/** The three `aiMode` options with localized titles and desktop detail lines from `registry/settings.json`. */
internal fun desktopAiModeOptions(languageTag: String): List<DesktopAiModeOption> {
    val options = (RegistryCatalog.setting(RegistrySettingKeys.AI_MODE)?.fields?.get("options") as? JsonValue.ArrayValue)
        ?.values.orEmpty()
        .mapNotNull { raw ->
            val option = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
            val wire = option.fields["value"].stringValue() ?: return@mapNotNull null
            val mode = DesktopAiMode.entries.firstOrNull { it.wire == wire } ?: return@mapNotNull null
            val title = option.fields["title"].stringValue() ?: return@mapNotNull null
            DesktopAiModeOption(
                mode = mode,
                title = localized(title, languageTag),
                detail = desktopAiModeDetail(mode, languageTag),
            )
        }
    return options.ifEmpty {
        DesktopAiMode.entries.map { mode ->
            DesktopAiModeOption(
                mode = mode,
                title = mode.wire,
                detail = desktopAiModeDetail(mode, languageTag),
            )
        }
    }
}

/**
 * Settings ▸ AI on this device (`ai_preferences` page: `reach` and `explainer` sections,
 * feature `ai.reach-dial`).
 */
@Composable
internal fun DesktopAiPreferencesSection(
    mode: DesktopAiMode,
    languageTag: String,
    onSelectMode: (DesktopAiMode) -> Unit,
) {
    val options = remember(languageTag) { desktopAiModeOptions(languageTag) }
    val reachHeader = remember(languageTag) {
        settingSectionHeader(AI_PREFERENCES_PAGE_ID, AI_REACH_SECTION_ID, languageTag)
    }
    val reachFooter = remember(languageTag) {
        settingSectionFooter(AI_PREFERENCES_PAGE_ID, AI_REACH_SECTION_ID, languageTag)
    }
    val explainerLabel = remember(languageTag) {
        settingItemLabel(AI_PREFERENCES_PAGE_ID, AI_EXPLAINER_SURFACE_ID, languageTag)
    }
    var showExplainer by remember { mutableStateOf(false) }

    if (!reachHeader.isNullOrBlank()) {
        Text(reachHeader, style = MaterialTheme.typography.labelMedium)
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        for (option in options) {
            val selected = option.mode == mode
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .selectable(selected = selected, role = Role.RadioButton) { onSelectMode(option.mode) }
                    .padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                RadioButton(selected = selected, onClick = null)
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(option.title, style = MaterialTheme.typography.bodyMedium)
                    Text(
                        option.detail,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
    if (!reachFooter.isNullOrBlank()) {
        Text(
            reachFooter,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button) { showExplainer = !showExplainer }
            .padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            explainerLabel,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.weight(1f),
        )
        Text(
            if (showExplainer) "▾" else "▸",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    if (showExplainer) {
        DesktopAiExplainer(languageTag)
    }
}

/** Surface `ai_explainer`: how a task conversation moves, matching Android `AiExplainer`. */
@Composable
private fun DesktopAiExplainer(languageTag: String) {
    fun copy(id: String) = settingsCopy(AI_EXPLAINER_SURFACE_ID, id, languageTag, "app" to DESKTOP_APP_NAME)
    val selfLabel = remember(languageTag) {
        TaskProvenance.addedByName(source = null, sourceClient = null, languageTag = languageTag)
    }
    val steps = remember(languageTag, selfLabel) {
        listOf(
            "capture" to selfLabel,
            "confirm" to copy("runsOnDevice"),
            "lookUp" to copy("runsOnDevice"),
            "decide" to copy("runsReaches"),
            "work" to copy("runsReaches"),
            "handOff" to selfLabel,
        )
    }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(copy("intro"), style = MaterialTheme.typography.titleSmall)
        Text(copy("flowHeader"), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
        for ((id, runs) in steps) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    "${copy("${id}Title")} · $runs",
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    copy("${id}Detail"),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        Text(
            copy("flowFooter"),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(copy("turnHeader"), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
        Text("● ${copy("turnYours")}", style = MaterialTheme.typography.bodySmall)
        Text("● ${copy("turnAI")}", style = MaterialTheme.typography.bodySmall)
        Text("● ${copy("turnDone")}", style = MaterialTheme.typography.bodySmall)
        Text(copy("localHeader"), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
        Text(
            copy("localBody"),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(copy("privateHeader"), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
        Text(
            copy("privateBody"),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
            copy("closing"),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
