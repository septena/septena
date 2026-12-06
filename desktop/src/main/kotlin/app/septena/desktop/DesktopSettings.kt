package app.septena.desktop

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.septena.android.sync.SyncState
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.stringValue
import app.septena.desktop.workspace.BackupFormat
import app.septena.ui.FruitAccent
import app.septena.ui.FruitAccents
import java.nio.charset.StandardCharsets
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.time.Instant
import java.util.Properties

/** Appearance mode preference persisted locally on desktop. */
internal enum class DesktopAppearanceMode(val wire: String) {
    System("system"),
    Light("light"),
    Dark("dark");

    companion object {
        /** Resolves [wire] to a [DesktopAppearanceMode], falling back to [System]. */
        fun fromWire(wire: String?): DesktopAppearanceMode =
            entries.firstOrNull { it.wire.equals(wire?.trim(), ignoreCase = true) } ?: System
    }
}

/** Local desktop appearance preferences. */
internal data class DesktopPreferences(
    val appearanceMode: DesktopAppearanceMode = DesktopAppearanceMode.System,
    val accentId: String = FruitAccents.all.first().id,
)

/** Properties-backed store for [DesktopPreferences] with atomic file replacement. */
internal class DesktopPreferencesStore(private val path: Path) {
    /** Loads preferences from [path], returning defaults when missing or unreadable. */
    fun load(): DesktopPreferences {
        if (!Files.isRegularFile(path)) return DesktopPreferences()
        val properties = Properties()
        try {
            Files.newBufferedReader(path, StandardCharsets.UTF_8).use { reader ->
                properties.load(reader)
            }
        } catch (_: Exception) {
            return DesktopPreferences()
        }
        val mode = DesktopAppearanceMode.fromWire(properties.getProperty(KEY_APPEARANCE_MODE))
        val rawAccent = properties.getProperty(KEY_ACCENT_ID).orEmpty().trim()
        val accentId = FruitAccents.resolve(rawAccent).id
        return DesktopPreferences(appearanceMode = mode, accentId = accentId)
    }

    /** Saves [preferences] to [path], creating parent directories and replacing atomically. */
    fun save(preferences: DesktopPreferences) {
        val properties = Properties().apply {
            setProperty(KEY_APPEARANCE_MODE, preferences.appearanceMode.wire)
            setProperty(KEY_ACCENT_ID, FruitAccents.resolve(preferences.accentId).id)
        }
        val absolute = path.toAbsolutePath()
        val parent = absolute.parent
        if (parent != null) {
            Files.createDirectories(parent)
        }
        val temp = Files.createTempFile(parent ?: Path.of("."), "preferences-", ".tmp")
        try {
            Files.newBufferedWriter(temp, StandardCharsets.UTF_8).use { writer ->
                properties.store(writer, null)
            }
            try {
                Files.move(temp, absolute, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } catch (_: AtomicMoveNotSupportedException) {
                Files.move(temp, absolute, StandardCopyOption.REPLACE_EXISTING)
            }
        } finally {
            Files.deleteIfExists(temp)
        }
    }

    private companion object {
        const val KEY_APPEARANCE_MODE = "appearanceMode"
        const val KEY_ACCENT_ID = "accentId"
    }
}

/** Desktop settings dialog covering account sync, appearance, agents, backup export, and about info. */
@Composable
internal fun DesktopSettingsDialog(
    languageTag: String,
    preferences: DesktopPreferences,
    onPreferencesChange: (DesktopPreferences) -> Unit,
    syncState: SyncState?,
    fixtureStatus: String?,
    onSyncNow: (() -> Unit)?,
    agentsPaused: Boolean,
    onToggleAgentsPaused: ((Boolean) -> Unit)?,
    exportBackup: (suspend (BackupFormat, Instant) -> String?)?,
    onSignOut: (() -> Unit)?,
    appVersion: String,
    deviceName: String,
    onDismiss: () -> Unit,
    onSyncThisDevice: (suspend () -> Unit)? = null,
) {
    val dialogTitle = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.APP_SETTINGS, languageTag = languageTag)
            .orEmpty()
            .removeSuffix("…")
            .ifEmpty { localized("Settings", languageTag) }
    }
    val modeOptions = remember(languageTag) { appearanceModeOptions(languageTag) }
    val systemDark = isSystemInDarkTheme()
    val isDark = when (preferences.appearanceMode) {
        DesktopAppearanceMode.System -> systemDark
        DesktopAppearanceMode.Light -> false
        DesktopAppearanceMode.Dark -> true
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(dialogTitle) },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 520.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                SettingsSection(settingsPageTitle("account", localized("Account", languageTag), languageTag)) {
                    if (syncState != null) {
                        LiveSyncNotice(
                            state = syncState,
                            languageTag = languageTag,
                            onSignIn = onSignOut ?: {},
                            onSyncThisDevice = onSyncThisDevice ?: {},
                        )
                    } else if (!fixtureStatus.isNullOrBlank()) {
                        Text(
                            fixtureStatus,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (onSyncNow != null || onSignOut != null) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (onSyncNow != null) {
                                OutlinedButton(onClick = onSyncNow) {
                                    Text(localized("Sync", languageTag))
                                }
                            }
                            if (onSignOut != null) {
                                TextButton(onClick = onSignOut) {
                                    Text(
                                        RegistryCatalog.actionTitle(
                                            RegistryActionIds.ACCOUNT_SIGN_OUT,
                                            languageTag = languageTag,
                                        ).orEmpty(),
                                        color = MaterialTheme.colorScheme.error,
                                    )
                                }
                            }
                        }
                    }
                }

                HorizontalDivider()

                SettingsSection(settingsPageTitle("appearance", localized("Appearance", languageTag), languageTag)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        for ((mode, label) in modeOptions) {
                            AppearanceModeOption(
                                label = label,
                                selected = preferences.appearanceMode == mode,
                                onClick = { onPreferencesChange(preferences.copy(appearanceMode = mode)) },
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                    Text(
                        localized("Accent", languageTag),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (row in FruitAccents.all.chunked(3)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                for (fruit in row) {
                                    AccentOption(
                                        fruit = fruit,
                                        label = RegistryCatalog.localizedString(fruit.name, languageTag) ?: fruit.name,
                                        isDark = isDark,
                                        selected = preferences.accentId == fruit.id,
                                        onClick = { onPreferencesChange(preferences.copy(accentId = fruit.id)) },
                                        modifier = Modifier.weight(1f),
                                    )
                                }
                                repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
                            }
                        }
                    }
                }

                if (onToggleAgentsPaused != null) {
                    HorizontalDivider()
                    SettingsSection(settingsPageTitle("agents", localized("Agents", languageTag), languageTag)) {
                        val pauseLabel = RegistryCatalog.actionTitle(
                            RegistryActionIds.APP_PAUSE_AGENTS,
                            field = if (agentsPaused) "activeTitle" else "title",
                            languageTag = languageTag,
                        ).orEmpty()
                        OutlinedButton(onClick = { onToggleAgentsPaused(!agentsPaused) }) {
                            Text(pauseLabel)
                        }
                    }
                }

                if (exportBackup != null) {
                    HorizontalDivider()
                    SettingsSection(settingsPageTitle("data_export", localized("Export", languageTag), languageTag)) {
                        DesktopBackupExport(languageTag, exportBackup)
                    }
                }

                HorizontalDivider()

                SettingsSection(settingsPageTitle("about", localized("About", languageTag), languageTag)) {
                    Text(
                        localized("Version {version}", languageTag).replace("{version}", appVersion),
                        style = MaterialTheme.typography.bodySmall,
                    )
                    if (deviceName.isNotBlank()) {
                        Text(
                            deviceName,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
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
private fun SettingsSection(
    title: String,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            title,
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.primary,
        )
        content()
    }
}

@Composable
private fun AppearanceModeOption(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(8.dp)
    val borderColor = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant
    val containerColor = if (selected) {
        MaterialTheme.colorScheme.primaryContainer
    } else {
        MaterialTheme.colorScheme.surface
    }
    Box(
        modifier = modifier
            .clip(shape)
            .background(containerColor)
            .border(width = if (selected) 1.5.dp else 1.dp, color = borderColor, shape = shape)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun AccentOption(
    fruit: FruitAccent,
    label: String,
    isDark: Boolean,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val swatch = fruit.color(isDark)
    val shape = RoundedCornerShape(8.dp)
    val borderColor = if (selected) swatch else MaterialTheme.colorScheme.outlineVariant
    val containerColor = if (selected) swatch.copy(alpha = 0.14f) else MaterialTheme.colorScheme.surface
    Row(
        modifier = modifier
            .clip(shape)
            .background(containerColor)
            .border(width = if (selected) 2.dp else 1.dp, color = borderColor, shape = shape)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            modifier = Modifier
                .size(14.dp)
                .clip(CircleShape)
                .background(swatch),
        )
        Text(
            label,
            style = MaterialTheme.typography.labelMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

private fun appearanceModeOptions(languageTag: String): List<Pair<DesktopAppearanceMode, String>> {
    val options = (RegistryCatalog.setting(RegistrySettingKeys.APPEARANCE_MODE)?.fields?.get("options") as? JsonValue.ArrayValue)
        ?.values.orEmpty()
        .mapNotNull { it as? JsonValue.ObjectValue }
        .mapNotNull { option ->
            val value = option.fields["value"].stringValue() ?: return@mapNotNull null
            val title = option.fields["title"].stringValue() ?: return@mapNotNull null
            val mode = DesktopAppearanceMode.entries.firstOrNull { it.wire == value } ?: return@mapNotNull null
            mode to localized(title, languageTag)
        }
    return options.ifEmpty {
        DesktopAppearanceMode.entries.map { mode ->
            val label = when (mode) {
                DesktopAppearanceMode.System -> localized("System", languageTag)
                DesktopAppearanceMode.Light -> localized("Light", languageTag)
                DesktopAppearanceMode.Dark -> localized("Dark", languageTag)
            }
            mode to label
        }
    }
}

private fun settingsPageTitle(pageId: String, fallback: String, languageTag: String): String {
    val pages = (RegistryCatalog.document("settings").fields["pages"] as? JsonValue.ArrayValue)
        ?.values.orEmpty()
        .mapNotNull { it as? JsonValue.ObjectValue }
    val title = pages.firstOrNull { it.fields["id"].stringValue() == pageId }
        ?.fields?.get("title")?.stringValue()
        ?: fallback
    return localized(title, languageTag)
}

private fun localized(label: String, languageTag: String): String =
    RegistryCatalog.localizedString(label, languageTag) ?: label
