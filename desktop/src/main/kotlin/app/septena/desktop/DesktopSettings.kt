package app.septena.desktop

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.septena.android.sync.SyncState
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.SyncedSettings
import app.septena.core.SyncedSettingsMutator
import app.septena.core.TaskIdGenerator
import app.septena.core.TaskStore
import app.septena.core.UuidTaskIdGenerator
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryLinks
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.stringValue
import app.septena.desktop.workspace.BackupFormat
import app.septena.transport.SeptenaAccessClient
import app.septena.transport.SeptenaSupportClient
import app.septena.transport.SupportDiagnostics
import app.septena.ui.FruitAccent
import app.septena.ui.FruitAccents
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.nio.charset.StandardCharsets
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.time.Instant
import java.util.Properties
import kotlin.math.roundToInt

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

/** Local desktop appearance and display preferences. */
internal data class DesktopPreferences(
    val appearanceMode: DesktopAppearanceMode = DesktopAppearanceMode.System,
    val accentId: String = FruitAccents.all.first().id,
    val textSizeStep: Int = 0,
    val todayShowCompleted: Boolean = true,
    val tasksShowFaded: Boolean = true,
    val sidebarCounts: Boolean = true,
    val tasksTitleLines: Int = DEFAULT_TITLE_LINES,
    /**
     * `welcomeSeenAt` (`firstRun.deviceCompletionSetting`, device scope): when the first run ended on this
     * device. Unset means this device still owes the welcome (#1533). Sign-out keeps it.
     */
    val welcomeSeenAt: String? = null,
) {
    /** Clamps [textSizeStep] into `-2..4`. */
    fun clampedTextSizeStep(): Int = textSizeStep.coerceIn(MIN_TEXT_SIZE_STEP, MAX_TEXT_SIZE_STEP)

    /** Typography scale multiplier for [textSizeStep]. */
    fun textScaleFactor(): Float = when (clampedTextSizeStep()) {
        -2 -> 0.85f
        -1 -> 0.92f
        0 -> 1.0f
        1 -> 1.08f
        2 -> 1.16f
        3 -> 1.25f
        4 -> 1.35f
        else -> 1.0f
    }

    /** Clamps [tasksTitleLines] into `1..3`. */
    fun clampedTitleLines(): Int = tasksTitleLines.coerceIn(MIN_TITLE_LINES, MAX_TITLE_LINES)

    companion object {
        const val MIN_TEXT_SIZE_STEP = -2
        const val MAX_TEXT_SIZE_STEP = 4
        const val MIN_TITLE_LINES = 1
        const val MAX_TITLE_LINES = 3
        const val DEFAULT_TITLE_LINES = 2
    }
}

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
        val step = properties.getProperty(KEY_TEXT_SIZE_STEP)?.trim()?.toIntOrNull()
            ?.coerceIn(DesktopPreferences.MIN_TEXT_SIZE_STEP, DesktopPreferences.MAX_TEXT_SIZE_STEP)
            ?: 0
        val showCompleted = properties.getProperty(KEY_TODAY_SHOW_COMPLETED)?.trim()?.toBooleanStrictOrNull() ?: true
        val showFaded = properties.getProperty(KEY_TASKS_SHOW_FADED)?.trim()?.toBooleanStrictOrNull() ?: true
        val sidebarCounts = properties.getProperty(KEY_SIDEBAR_COUNTS)?.trim()?.toBooleanStrictOrNull() ?: true
        val titleLines = properties.getProperty(KEY_TASKS_TITLE_LINES)?.trim()?.toIntOrNull()
            ?.coerceIn(DesktopPreferences.MIN_TITLE_LINES, DesktopPreferences.MAX_TITLE_LINES)
            ?: DesktopPreferences.DEFAULT_TITLE_LINES
        return DesktopPreferences(
            appearanceMode = mode,
            accentId = accentId,
            textSizeStep = step,
            todayShowCompleted = showCompleted,
            tasksShowFaded = showFaded,
            sidebarCounts = sidebarCounts,
            tasksTitleLines = titleLines,
            welcomeSeenAt = properties.getProperty(KEY_WELCOME_SEEN_AT)?.trim()?.takeIf { it.isNotEmpty() },
        )
    }

    /** Saves [preferences] to [path], creating parent directories and replacing atomically. */
    fun save(preferences: DesktopPreferences) {
        val properties = Properties().apply {
            setProperty(KEY_APPEARANCE_MODE, preferences.appearanceMode.wire)
            setProperty(KEY_ACCENT_ID, FruitAccents.resolve(preferences.accentId).id)
            setProperty(KEY_TEXT_SIZE_STEP, preferences.clampedTextSizeStep().toString())
            setProperty(KEY_TODAY_SHOW_COMPLETED, preferences.todayShowCompleted.toString())
            setProperty(KEY_TASKS_SHOW_FADED, preferences.tasksShowFaded.toString())
            setProperty(KEY_SIDEBAR_COUNTS, preferences.sidebarCounts.toString())
            setProperty(KEY_TASKS_TITLE_LINES, preferences.clampedTitleLines().toString())
            preferences.welcomeSeenAt?.let { setProperty(KEY_WELCOME_SEEN_AT, it) }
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
        const val KEY_TEXT_SIZE_STEP = "textSizeStep"
        const val KEY_WELCOME_SEEN_AT = "welcomeSeenAt"
        const val KEY_TODAY_SHOW_COMPLETED = "todayShowCompleted"
        const val KEY_TASKS_SHOW_FADED = "tasksShowFaded"
        const val KEY_SIDEBAR_COUNTS = "sidebarCounts"
        const val KEY_TASKS_TITLE_LINES = "tasksTitleLines"
    }
}

/** Combined desktop display settings state across synced (`TASKS_SHOW_AGING`) and device-local keys. */
internal data class DesktopDisplaySettings(
    val tasksShowAging: Boolean = true,
    val todayShowCompleted: Boolean = true,
    val tasksShowFaded: Boolean = true,
    val sidebarCounts: Boolean = true,
    val tasksTitleLines: Int = DesktopPreferences.DEFAULT_TITLE_LINES,
) {
    val clampedTitleLines: Int
        get() = tasksTitleLines.coerceIn(DesktopPreferences.MIN_TITLE_LINES, DesktopPreferences.MAX_TITLE_LINES)
}

/**
 * Reads and writes desktop display settings:
 * - `TASKS_SHOW_AGING` uses [SyncedSettings] / [SyncedSettingsMutator] against [store].
 * - `TODAY_SHOW_COMPLETED`, `TASKS_SHOW_FADED`, `SIDEBAR_COUNTS`, and `TASKS_TITLE_LINES` are
 *   device-scoped settings backed by [DesktopPreferencesStore] / [DesktopPreferences].
 */
internal class DesktopSyncedDisplaySettings(
    private val store: TaskStore? = null,
    private val preferencesStore: DesktopPreferencesStore? = null,
    private val platform: String = RegistryPlatformIds.WINDOWS,
    private val ids: TaskIdGenerator = UuidTaskIdGenerator(),
) {
    private val synced = store?.let { SyncedSettings(it, platform) }
    private val mutator = store?.let { SyncedSettingsMutator(it, ids, platform) }

    suspend fun load(
        fallbackPreferences: DesktopPreferences = preferencesStore?.load() ?: DesktopPreferences(),
    ): DesktopDisplaySettings {
        val showAging = synced?.value(RegistrySettingKeys.TASKS_SHOW_AGING)?.booleanValue() ?: true
        return DesktopDisplaySettings(
            tasksShowAging = showAging,
            todayShowCompleted = fallbackPreferences.todayShowCompleted,
            tasksShowFaded = fallbackPreferences.tasksShowFaded,
            sidebarCounts = fallbackPreferences.sidebarCounts,
            tasksTitleLines = fallbackPreferences.clampedTitleLines(),
        )
    }

    suspend fun setTasksShowAging(enabled: Boolean): Boolean {
        val writer = mutator ?: return false
        writer.set(RegistrySettingKeys.TASKS_SHOW_AGING, JsonValue.BooleanValue(enabled))
        return true
    }

    suspend fun value(key: String, preferences: DesktopPreferences = preferencesStore?.load() ?: DesktopPreferences()): JsonValue =
        when (key) {
            RegistrySettingKeys.TASKS_SHOW_AGING ->
                synced?.value(key) ?: JsonValue.BooleanValue(true)
            RegistrySettingKeys.TODAY_SHOW_COMPLETED ->
                JsonValue.BooleanValue(preferences.todayShowCompleted)
            RegistrySettingKeys.TASKS_SHOW_FADED ->
                JsonValue.BooleanValue(preferences.tasksShowFaded)
            RegistrySettingKeys.SIDEBAR_COUNTS ->
                JsonValue.BooleanValue(preferences.sidebarCounts)
            RegistrySettingKeys.TASKS_TITLE_LINES ->
                JsonValue.IntegerValue(preferences.clampedTitleLines().toLong())
            else -> throw IllegalArgumentException("Unsupported desktop display setting '$key'")
        }

    suspend fun set(
        key: String,
        value: JsonValue,
        currentPreferences: DesktopPreferences = preferencesStore?.load() ?: DesktopPreferences(),
    ): DesktopPreferences {
        val next = when (key) {
            RegistrySettingKeys.TASKS_SHOW_AGING -> {
                val flag = (value as? JsonValue.BooleanValue)?.value
                    ?: throw IllegalArgumentException("Expected boolean for '$key'")
                setTasksShowAging(flag)
                currentPreferences
            }
            RegistrySettingKeys.TODAY_SHOW_COMPLETED -> {
                val flag = (value as? JsonValue.BooleanValue)?.value
                    ?: throw IllegalArgumentException("Expected boolean for '$key'")
                currentPreferences.copy(todayShowCompleted = flag)
            }
            RegistrySettingKeys.TASKS_SHOW_FADED -> {
                val flag = (value as? JsonValue.BooleanValue)?.value
                    ?: throw IllegalArgumentException("Expected boolean for '$key'")
                currentPreferences.copy(tasksShowFaded = flag)
            }
            RegistrySettingKeys.SIDEBAR_COUNTS -> {
                val flag = (value as? JsonValue.BooleanValue)?.value
                    ?: throw IllegalArgumentException("Expected boolean for '$key'")
                currentPreferences.copy(sidebarCounts = flag)
            }
            RegistrySettingKeys.TASKS_TITLE_LINES -> {
                val lines = (value as? JsonValue.IntegerValue)?.value?.toInt()
                    ?: throw IllegalArgumentException("Expected integer for '$key'")
                currentPreferences.copy(
                    tasksTitleLines = lines.coerceIn(
                        DesktopPreferences.MIN_TITLE_LINES,
                        DesktopPreferences.MAX_TITLE_LINES,
                    ),
                )
            }
            else -> throw IllegalArgumentException("Unsupported desktop display setting '$key'")
        }
        if (next != currentPreferences) {
            preferencesStore?.save(next)
        }
        return next
    }
}

/** The Settings ▸ Agents page id (`registry/settings.json` `pages`). */
private const val AGENTS_PAGE_ID = "agents"

/**
 * Desktop settings dialog covering account sync, display settings, appearance & text size,
 * connected agents & devices, calendar feed, data transfer, shortcuts, and support.
 */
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
    taskStore: TaskStore? = null,
    displaySettings: DesktopDisplaySettings? = null,
    onDisplaySettingsChange: ((DesktopDisplaySettings) -> Unit)? = null,
    onTasksShowAgingChange: (suspend (Boolean) -> Unit)? = null,
    exportData: (suspend (DesktopTransferFormat, Instant) -> String?)? = null,
    onApplyImport: (suspend (DesktopTransferPreview) -> Int)? = null,
    onImportCompleted: (() -> Unit)? = null,
    accessClient: SeptenaAccessClient? = null,
    supportClient: SeptenaSupportClient? = null,
    supportKey: String? = null,
    supportDiagnostics: (() -> SupportDiagnostics?)? = null,
    onCopyToClipboard: (String) -> Boolean = DesktopAwtActions::copyToClipboard,
    onOpenUrl: (String) -> Boolean = DesktopAwtActions::openExternalUrl,
    onSaveExportFile: (suspend (suggestedName: String, content: String) -> Boolean)? = null,
    onPickImportJson: (suspend () -> String?)? = null,
    onOpenKeyboardShortcuts: (() -> Unit)? = null,
    planModel: DesktopPlanModel? = null,
    onOpenPlanSheet: ((upsellId: String?, initialTier: DesktopPlanTier?) -> Unit)? = null,
    /** Scrolls to this page's section on open (a starter task's button, #938). Only Agents has one today. */
    initialPage: String? = null,
    /** Delete Account (#1534): throws when the server did not confirm. Null in the fixture window, which has no account. */
    onDeleteAccount: (suspend () -> Unit)? = null,
) {
    val scope = rememberCoroutineScope()
    val scrollState = rememberScrollState()
    var agentsSectionTop by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(initialPage, agentsSectionTop) {
        val top = agentsSectionTop
        if (initialPage == AGENTS_PAGE_ID && top != null) scrollState.animateScrollTo(top)
    }
    val dialogTitle = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.APP_SETTINGS, languageTag = languageTag)
            .orEmpty()
            .removeSuffix("…")
            .ifEmpty { localized("Settings", languageTag) }
    }
    val modeOptions = remember(languageTag) { appearanceModeOptions(languageTag) }
    val titleLinesOptions = remember(languageTag) { titleLinesSettingOptions(languageTag) }
    val systemDark = isSystemInDarkTheme()
    val isDark = when (preferences.appearanceMode) {
        DesktopAppearanceMode.System -> systemDark
        DesktopAppearanceMode.Light -> false
        DesktopAppearanceMode.Dark -> true
    }

    val syncedDisplayModel = remember(taskStore) { DesktopSyncedDisplaySettings(store = taskStore) }
    var loadedAging by remember(taskStore) { mutableStateOf(displaySettings?.tasksShowAging ?: true) }
    LaunchedEffect(taskStore, displaySettings) {
        if (displaySettings != null) {
            loadedAging = displaySettings.tasksShowAging
        } else if (taskStore != null) {
            runCatching {
                withContext(Dispatchers.IO) { syncedDisplayModel.load(preferences).tasksShowAging }
            }.onSuccess { loadedAging = it }
        }
    }
    val activeDisplay = displaySettings ?: DesktopDisplaySettings(
        tasksShowAging = loadedAging,
        todayShowCompleted = preferences.todayShowCompleted,
        tasksShowFaded = preferences.tasksShowFaded,
        sidebarCounts = preferences.sidebarCounts,
        tasksTitleLines = preferences.clampedTitleLines(),
    )

    fun updateDeviceDisplay(nextPrefs: DesktopPreferences) {
        onPreferencesChange(nextPrefs)
        onDisplaySettingsChange?.invoke(
            activeDisplay.copy(
                todayShowCompleted = nextPrefs.todayShowCompleted,
                tasksShowFaded = nextPrefs.tasksShowFaded,
                sidebarCounts = nextPrefs.sidebarCounts,
                tasksTitleLines = nextPrefs.clampedTitleLines(),
            ),
        )
    }

    var showShortcutsDialog by remember { mutableStateOf(false) }
    var planSheetRequest by remember { mutableStateOf<Pair<String?, DesktopPlanTier?>?>(null) }
    val resolvedPlanModel = remember(planModel, accessClient) { planModel ?: accessClient?.let(::DesktopPlanModel) }
    val resolvedSupportKey = remember(supportKey) { supportKey ?: generateDesktopSupportKey() }

    val resolvedExport: (suspend (DesktopTransferFormat, Instant) -> String?)? = remember(exportData, taskStore, exportBackup, appVersion) {
        when {
            exportData != null -> exportData
            taskStore != null -> { format, now -> format.export(taskStore, now, appVersion = appVersion) }
            exportBackup != null -> { format, now ->
                val backupFormat = when (format) {
                    DesktopTransferFormat.JSON -> BackupFormat.Json
                    DesktopTransferFormat.MARKDOWN -> BackupFormat.Markdown
                    DesktopTransferFormat.CSV -> BackupFormat.Csv
                }
                exportBackup(backupFormat, now)
            }
            else -> null
        }
    }
    val resolvedImport: (suspend (DesktopTransferPreview) -> Int)? = remember(onApplyImport, taskStore, syncState) {
        onApplyImport ?: taskStore?.let { store ->
            { preview ->
                DesktopDataTransferCodec.applyImport(
                    store = store,
                    envelope = preview,
                    signedIn = syncState != null,
                )
            }
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(dialogTitle) },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 540.dp)
                    .verticalScroll(scrollState),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                SettingsSection(desktopSettingsPageTitle("account", "Account", languageTag)) {
                    if (syncState != null) {
                        LiveSyncNotice(
                            state = syncState,
                            languageTag = languageTag,
                            onSignIn = onSignOut ?: {},
                            getHelp = supportClient?.let { client ->
                                {
                                    DesktopGetHelpButton(
                                        client = client,
                                        supportKey = resolvedSupportKey,
                                        languageTag = languageTag,
                                        signedIn = true,
                                        diagnosticsProvider = supportDiagnostics,
                                        onOpenUrl = onOpenUrl,
                                    )
                                }
                            },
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
                    if (onDeleteAccount != null) {
                        DesktopDeleteAccountRow(languageTag, onDeleteAccount)
                    }
                }

                if (resolvedPlanModel != null) {
                    HorizontalDivider()
                    // The plan row wears the plan's mark, as on Android (Settings, the plan status row).
                    SettingsSection(
                        title = desktopSettingsPageTitle("plus", plansText(languageTag, "name"), languageTag),
                        leading = {
                            PlanMark(if (resolvedPlanModel.currentBenefitTier == DesktopPlanTier.PRO) DesktopPlanTier.PRO else DesktopPlanTier.PLUS, 22.dp)
                        },
                    ) {
                        DesktopPlanSettingsSection(
                            model = resolvedPlanModel,
                            languageTag = languageTag,
                            onOpenSheet = { upsellId, initialTier ->
                                if (onOpenPlanSheet != null) {
                                    onOpenPlanSheet(upsellId, initialTier)
                                } else {
                                    planSheetRequest = upsellId to initialTier
                                }
                            },
                            onOpenUrl = onOpenUrl,
                        )
                    }
                }

                HorizontalDivider()

                SettingsSection(desktopSettingsPageTitle("general", "General", languageTag)) {
                    DisplayToggleRow(
                        label = settingItemLabel("general", RegistrySettingKeys.TODAY_SHOW_COMPLETED, languageTag),
                        detail = settingItemDetail("general", RegistrySettingKeys.TODAY_SHOW_COMPLETED, languageTag),
                        checked = activeDisplay.todayShowCompleted,
                        onCheckedChange = { checked ->
                            updateDeviceDisplay(preferences.copy(todayShowCompleted = checked))
                        },
                    )
                    if (taskStore != null || onTasksShowAgingChange != null || displaySettings != null) {
                        DisplayToggleRow(
                            label = settingItemLabel("general", RegistrySettingKeys.TASKS_SHOW_AGING, languageTag),
                            detail = settingItemDetail("general", RegistrySettingKeys.TASKS_SHOW_AGING, languageTag),
                            checked = activeDisplay.tasksShowAging,
                            onCheckedChange = { checked ->
                                loadedAging = checked
                                onDisplaySettingsChange?.invoke(activeDisplay.copy(tasksShowAging = checked))
                                scope.launch {
                                    try {
                                        if (onTasksShowAgingChange != null) {
                                            onTasksShowAgingChange(checked)
                                        } else {
                                            withContext(Dispatchers.IO) { syncedDisplayModel.setTasksShowAging(checked) }
                                        }
                                    } catch (cancelled: CancellationException) {
                                        throw cancelled
                                    } catch (_: Exception) {
                                        loadedAging = !checked
                                    }
                                }
                            },
                        )
                    }
                    DisplayToggleRow(
                        label = settingItemLabel("general", RegistrySettingKeys.TASKS_SHOW_FADED, languageTag),
                        detail = settingItemDetail("general", RegistrySettingKeys.TASKS_SHOW_FADED, languageTag),
                        checked = activeDisplay.tasksShowFaded,
                        onCheckedChange = { checked ->
                            updateDeviceDisplay(preferences.copy(tasksShowFaded = checked))
                        },
                    )
                    DisplayToggleRow(
                        label = settingItemLabel("general", RegistrySettingKeys.SIDEBAR_COUNTS, languageTag),
                        detail = settingItemDetail("general", RegistrySettingKeys.SIDEBAR_COUNTS, languageTag),
                        checked = activeDisplay.sidebarCounts,
                        onCheckedChange = { checked ->
                            updateDeviceDisplay(preferences.copy(sidebarCounts = checked))
                        },
                    )
                    Text(
                        settingItemLabel("appearance", RegistrySettingKeys.TASKS_TITLE_LINES, languageTag),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        for ((lines, label) in titleLinesOptions) {
                            AppearanceModeOption(
                                label = label,
                                selected = activeDisplay.clampedTitleLines == lines,
                                onClick = { updateDeviceDisplay(preferences.copy(tasksTitleLines = lines)) },
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                }

                HorizontalDivider()

                SettingsSection(desktopSettingsPageTitle("appearance", "Appearance", languageTag)) {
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

                    val currentStep = preferences.clampedTextSizeStep()
                    val decreaseDesc = RegistryCatalog.actionTitle(
                        RegistryActionIds.APP_TEXT_SIZE_DECREASE,
                        languageTag = languageTag,
                    ).orEmpty()
                    val increaseDesc = RegistryCatalog.actionTitle(
                        RegistryActionIds.APP_TEXT_SIZE_INCREASE,
                        languageTag = languageTag,
                    ).orEmpty()
                    val resetLabel = RegistryCatalog.actionTitle(
                        RegistryActionIds.APP_TEXT_SIZE_RESET,
                        languageTag = languageTag,
                    ).orEmpty()
                    Text(
                        settingItemLabel("appearance", RegistrySettingKeys.TEXT_SIZE_STEP, languageTag),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        OutlinedButton(
                            enabled = currentStep > DesktopPreferences.MIN_TEXT_SIZE_STEP,
                            onClick = {
                                onPreferencesChange(
                                    preferences.copy(textSizeStep = (currentStep - 1).coerceAtLeast(DesktopPreferences.MIN_TEXT_SIZE_STEP)),
                                )
                            },
                            modifier = Modifier.semantics { contentDescription = decreaseDesc },
                        ) {
                            Text("-")
                        }
                        Text(
                            "${(preferences.textScaleFactor() * 100f).roundToInt()}%",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        OutlinedButton(
                            enabled = currentStep < DesktopPreferences.MAX_TEXT_SIZE_STEP,
                            onClick = {
                                onPreferencesChange(
                                    preferences.copy(textSizeStep = (currentStep + 1).coerceAtMost(DesktopPreferences.MAX_TEXT_SIZE_STEP)),
                                )
                            },
                            modifier = Modifier.semantics { contentDescription = increaseDesc },
                        ) {
                            Text("+")
                        }
                        Spacer(Modifier.weight(1f))
                        TextButton(
                            enabled = currentStep != 0,
                            onClick = { onPreferencesChange(preferences.copy(textSizeStep = 0)) },
                        ) {
                            Text(resetLabel)
                        }
                    }
                }

                if (onToggleAgentsPaused != null || accessClient != null) {
                    HorizontalDivider()
                    SettingsSection(
                        desktopSettingsPageTitle(AGENTS_PAGE_ID, "Agents", languageTag),
                        modifier = Modifier.onGloballyPositioned { agentsSectionTop = it.positionInParent().y.toInt() },
                    ) {
                        if (onToggleAgentsPaused != null) {
                            val pauseLabel = RegistryCatalog.actionTitle(
                                RegistryActionIds.APP_PAUSE_AGENTS,
                                field = if (agentsPaused) "activeTitle" else "title",
                                languageTag = languageTag,
                            ).orEmpty()
                            OutlinedButton(onClick = { onToggleAgentsPaused(!agentsPaused) }) {
                                Text(pauseLabel)
                            }
                        }
                        DesktopConnectedAccessSection(client = accessClient, languageTag = languageTag)
                    }
                }

                if (accessClient != null) {
                    HorizontalDivider()
                    DesktopCalendarFeedSection(
                        client = accessClient,
                        languageTag = languageTag,
                        onCopyToClipboard = onCopyToClipboard,
                        onOpenUrl = onOpenUrl,
                    )
                }

                if (resolvedExport != null || resolvedImport != null) {
                    HorizontalDivider()
                    SettingsSection(desktopSettingsPageTitle("privacy", "Privacy & Data", languageTag)) {
                        DesktopDataTransferSection(
                            languageTag = languageTag,
                            exportData = resolvedExport,
                            applyImport = resolvedImport,
                            onSaveExportFile = onSaveExportFile,
                            onPickImportJson = onPickImportJson,
                            onImportCompleted = onImportCompleted,
                        )
                    }
                }

                HorizontalDivider()

                SettingsSection(desktopSettingsPageTitle("about", "About", languageTag)) {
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
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = {
                            if (onOpenKeyboardShortcuts != null) {
                                onOpenKeyboardShortcuts()
                            } else {
                                showShortcutsDialog = true
                            }
                        }) {
                            Text(
                                RegistryCatalog.actionTitle(
                                    RegistryActionIds.APP_KEYBOARD_SHORTCUTS,
                                    languageTag = languageTag,
                                ).orEmpty().ifEmpty { localized("Keyboard Shortcuts", languageTag) },
                            )
                        }
                    }
                    DesktopContactSupportRow(
                        client = supportClient,
                        supportKey = resolvedSupportKey,
                        languageTag = languageTag,
                        signedIn = syncState != null,
                        diagnosticsProvider = supportDiagnostics,
                        onOpenUrl = onOpenUrl,
                    )
                    DesktopExternalLinkRow(
                        title = desktopSettingsSurfaceText("open_community", "label", "Community", languageTag),
                        detail = desktopSettingsSurfaceText("open_community", "detail", "Talk with other people who use Septena", languageTag),
                        onClick = { onOpenUrl(RegistryLinks.COMMUNITY) },
                    )
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text(localized("Done", languageTag))
            }
        },
    )

    if (showShortcutsDialog) {
        DesktopShortcutsDialog(
            languageTag = languageTag,
            onDismiss = { showShortcutsDialog = false },
        )
    }
    planSheetRequest?.let { (upsellId, initialTier) ->
        DesktopPlanSheet(
            model = resolvedPlanModel,
            upsellId = upsellId,
            initialTier = initialTier,
            languageTag = languageTag,
            onOpenUrl = onOpenUrl,
            onDismiss = { planSheetRequest = null },
        )
    }
}

@Composable
private fun DisplayToggleRow(
    label: String,
    detail: String?,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onCheckedChange(!checked) }
            .padding(vertical = 2.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
            Text(label, style = MaterialTheme.typography.bodyMedium)
            if (!detail.isNullOrBlank()) {
                Text(
                    detail,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}

@Composable
private fun SettingsSection(
    title: String,
    modifier: Modifier = Modifier,
    leading: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            leading?.invoke()
            Text(
                title,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.primary,
            )
        }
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

private fun titleLinesSettingOptions(languageTag: String): List<Pair<Int, String>> {
    val options = (RegistryCatalog.setting(RegistrySettingKeys.TASKS_TITLE_LINES)?.fields?.get("options") as? JsonValue.ArrayValue)
        ?.values.orEmpty()
        .mapNotNull { it as? JsonValue.ObjectValue }
        .mapNotNull { option ->
            val value = option.fields["value"].stringValue()?.toIntOrNull() ?: return@mapNotNull null
            val title = option.fields["title"].stringValue() ?: return@mapNotNull null
            value to localized(title, languageTag)
        }
    return options.ifEmpty {
        listOf(
            1 to localized("One", languageTag),
            2 to localized("Two", languageTag),
            3 to localized("Three", languageTag),
        )
    }
}

private fun settingItemObject(pageId: String, key: String): JsonValue.ObjectValue? {
    val pages = (RegistryCatalog.document("settings").fields["pages"] as? JsonValue.ArrayValue)
        ?.values.orEmpty().mapNotNull { it as? JsonValue.ObjectValue }
    val page = pages.firstOrNull { it.fields["id"].stringValue() == pageId } ?: return null
    val sections = (page.fields["sections"] as? JsonValue.ArrayValue)
        ?.values.orEmpty().mapNotNull { it as? JsonValue.ObjectValue }
    for (section in sections) {
        val items = (section.fields["items"] as? JsonValue.ArrayValue)
            ?.values.orEmpty().mapNotNull { it as? JsonValue.ObjectValue }
        val match = items.firstOrNull { it.fields["key"].stringValue() == key }
        if (match != null) return match
    }
    return null
}

private fun settingItemLabel(pageId: String, key: String, languageTag: String): String {
    val raw = settingItemObject(pageId, key)?.fields?.get("label")?.stringValue() ?: key
    return localized(raw, languageTag)
}

private fun settingItemDetail(pageId: String, key: String, languageTag: String): String? =
    settingItemObject(pageId, key)?.fields?.get("detail")?.stringValue()?.let { localized(it, languageTag) }

internal fun desktopSettingsPageTitle(pageId: String, fallback: String, languageTag: String): String {
    val pages = (RegistryCatalog.document("settings").fields["pages"] as? JsonValue.ArrayValue)
        ?.values.orEmpty()
        .mapNotNull { it as? JsonValue.ObjectValue }
    val title = pages.firstOrNull { it.fields["id"].stringValue() == pageId }
        ?.fields?.get("title")?.stringValue()
        ?: fallback
    return localized(title, languageTag)
}

/** The [field] (`label` or `detail`) of About-page item [surface] in `settings.json`, localized. */
internal fun desktopSettingsSurfaceText(surface: String, field: String, fallback: String, languageTag: String): String {
    val text = (RegistryCatalog.document("settings").fields["pages"] as? JsonValue.ArrayValue)
        ?.values.orEmpty()
        .asSequence()
        .mapNotNull { it as? JsonValue.ObjectValue }
        .flatMap { (it.fields["sections"] as? JsonValue.ArrayValue)?.values.orEmpty().asSequence() }
        .mapNotNull { it as? JsonValue.ObjectValue }
        .flatMap { (it.fields["items"] as? JsonValue.ArrayValue)?.values.orEmpty().asSequence() }
        .mapNotNull { it as? JsonValue.ObjectValue }
        .firstOrNull { it.fields["surface"].stringValue() == surface }
        ?.fields?.get(field)?.stringValue()
        ?: fallback
    return localized(text, languageTag)
}

/** A row that opens a web page in the browser, as Android's About links do. */
@Composable
private fun DesktopExternalLinkRow(title: String, detail: String?, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyMedium)
            if (!detail.isNullOrBlank()) {
                Text(
                    detail,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        Text("↗", color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

internal fun localized(label: String, languageTag: String): String =
    RegistryCatalog.localizedString(label, languageTag) ?: label
