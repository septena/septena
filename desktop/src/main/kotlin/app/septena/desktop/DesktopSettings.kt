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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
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
import app.septena.core.TaskStore
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryLinks
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.stringValue
import app.septena.desktop.workspace.BackupFormat
import app.septena.transport.SeptenaAccessClient
import app.septena.transport.SeptenaCalendarClient
import app.septena.transport.SeptenaSupportClient
import app.septena.transport.SupportDiagnostics
import app.septena.ui.FruitAccent
import app.septena.ui.FruitAccents
import app.septena.ui.PersonalBriefEditor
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
    /**
     * `welcomeSeenAt` (`firstRun.deviceCompletionSetting`, device scope): when the first run ended on this
     * device. Unset means this device still owes the welcome (#1533). Sign-out keeps it.
     */
    val welcomeSeenAt: String? = null,
    /** `betaFeedbackButton` (device setting, default on): the floating beta feedback button. */
    val betaFeedbackButton: Boolean = true,
    /** `tasksShowCalendarEvents` (device setting, default on): show calendar events in Today and Upcoming. */
    val showCalendarEvents: Boolean = true,
    /** `aiMode` (`septena.ai.mode`, device setting, default `auto`): where AI may run (#1531). */
    val aiMode: DesktopAiMode = DesktopAiMode.Default,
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

    companion object {
        const val MIN_TEXT_SIZE_STEP = -2
        const val MAX_TEXT_SIZE_STEP = 4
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
        val betaFeedbackButton = properties.getProperty(KEY_BETA_FEEDBACK_BUTTON)?.trim()?.toBooleanStrictOrNull() ?: true
        val showCalendarEvents = properties.getProperty(KEY_SHOW_CALENDAR_EVENTS)?.trim()?.toBooleanStrictOrNull() ?: true
        val aiMode = DesktopAiMode.fromWire(properties.getProperty(desktopAiModeStorageKey()))
        return DesktopPreferences(
            appearanceMode = mode,
            accentId = accentId,
            textSizeStep = step,
            welcomeSeenAt = properties.getProperty(KEY_WELCOME_SEEN_AT)?.trim()?.takeIf { it.isNotEmpty() },
            betaFeedbackButton = betaFeedbackButton,
            showCalendarEvents = showCalendarEvents,
            aiMode = aiMode,
        )
    }

    /** Saves [preferences] to [path], creating parent directories and replacing atomically. */
    fun save(preferences: DesktopPreferences) {
        val properties = Properties().apply {
            setProperty(KEY_APPEARANCE_MODE, preferences.appearanceMode.wire)
            setProperty(KEY_ACCENT_ID, FruitAccents.resolve(preferences.accentId).id)
            setProperty(KEY_TEXT_SIZE_STEP, preferences.clampedTextSizeStep().toString())
            preferences.welcomeSeenAt?.let { setProperty(KEY_WELCOME_SEEN_AT, it) }
            setProperty(KEY_BETA_FEEDBACK_BUTTON, preferences.betaFeedbackButton.toString())
            setProperty(KEY_SHOW_CALENDAR_EVENTS, preferences.showCalendarEvents.toString())
            setProperty(desktopAiModeStorageKey(), preferences.aiMode.wire)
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
        const val KEY_BETA_FEEDBACK_BUTTON = "betaFeedbackButton"
        const val KEY_SHOW_CALENDAR_EVENTS = RegistrySettingKeys.TASKS_SHOW_CALENDAR_EVENTS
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
    agentIndexOptIn: Boolean = false,
    onToggleAgentIndexOptIn: ((Boolean) -> Unit)? = null,
    exportBackup: (suspend (BackupFormat, Instant) -> String?)?,
    onSignOut: (() -> Unit)?,
    appVersion: String,
    deviceName: String,
    onDismiss: () -> Unit,
    taskStore: TaskStore? = null,
    attachmentStore: DesktopTaskAttachmentStore? = null,
    workspace: DesktopTaskWorkspace? = null,
    platformId: String = RegistryPlatformIds.WINDOWS,
    exportData: (suspend (DesktopTransferFormat, Instant) -> String?)? = null,
    onApplyImport: (suspend (DesktopTransferPreview) -> Int)? = null,
    onImportCompleted: (() -> Unit)? = null,
    accessClient: SeptenaAccessClient? = null,
    calendarClient: SeptenaCalendarClient? = null,
    calendarHiddenTitles: Set<String> = emptySet(),
    onToggleCalendarHidden: ((title: String, hidden: Boolean) -> Unit)? = null,
    onCalendarSourcesChanged: (() -> Unit)? = null,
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
    /** The live areas in sidebar order, for an agent's Lists (ADR 0096). */
    agentAreas: List<DesktopAgentArea> = emptyList(),
    personalBrief: String = "",
    onSavePersonalBrief: ((String) -> Unit)? = null,
    /** True for an account in the beta (`GET /v1/beta`): shows the Beta section and always sends diagnostics. */
    betaMember: Boolean = false,
    onSendBetaFeedback: (() -> Unit)? = null,
) {
    val scrollState = rememberScrollState()
    var agentsSectionTop by remember { mutableStateOf<Int?>(null) }
    var aiPreferencesSectionTop by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(initialPage, agentsSectionTop, aiPreferencesSectionTop) {
        val target = when (initialPage) {
            AGENTS_PAGE_ID -> agentsSectionTop
            AI_PREFERENCES_PAGE_ID -> aiPreferencesSectionTop
            else -> null
        }
        if (target != null) scrollState.animateScrollTo(target)
    }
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
                    attachments = attachmentStore,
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

                HorizontalDivider()
                SettingsSection(
                    desktopSettingsPageTitle(AI_PREFERENCES_PAGE_ID, "", languageTag),
                    modifier = Modifier.onGloballyPositioned { aiPreferencesSectionTop = it.positionInParent().y.toInt() },
                ) {
                    DesktopAiPreferencesSection(
                        mode = preferences.aiMode,
                        languageTag = languageTag,
                        onSelectMode = { next -> onPreferencesChange(preferences.copy(aiMode = next)) },
                    )
                }

                if (onToggleAgentsPaused != null || accessClient != null) {
                    HorizontalDivider()
                    SettingsSection(
                        desktopSettingsPageTitle(AGENTS_PAGE_ID, "Agents", languageTag),
                        modifier = Modifier.onGloballyPositioned { agentsSectionTop = it.positionInParent().y.toInt() },
                    ) {
                        // An agent reaches the list through the server, so it needs an account.
                        if (accessClient != null) {
                            DesktopConnectAgentSection(languageTag, openUrl = onOpenUrl, copyToClipboard = onCopyToClipboard)
                        }
                        // An agent reads the brief from the server, so it needs an account (`visibility: signedIn`).
                        if (onSavePersonalBrief != null && accessClient != null) {
                            val briefTitle = settingItemLabel(AGENTS_PAGE_ID, RegistrySettingKeys.PERSONAL_BRIEF, languageTag)
                            Text(briefTitle, style = MaterialTheme.typography.labelMedium)
                            PersonalBriefEditor(
                                saved = personalBrief,
                                label = briefTitle,
                                placeholder = settingItemDetail(AGENTS_PAGE_ID, RegistrySettingKeys.PERSONAL_BRIEF, languageTag).orEmpty(),
                                languageTag = languageTag,
                                onSave = onSavePersonalBrief,
                            )
                        }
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
                        DesktopConnectedAccessSection(
                            client = accessClient,
                            languageTag = languageTag,
                            agentAreas = agentAreas,
                            allAgentsPaused = agentsPaused,
                        )
                    }
                }

                HorizontalDivider()
                SettingsSection(desktopSettingsPageTitle("calendar", "Calendar", languageTag)) {
                    DisplayToggleRow(
                        label = settingsCopy("calendar_detail", "deviceToggle", languageTag),
                        detail = settingsCopy("calendar_detail", "deviceToggleDetail", languageTag),
                        checked = preferences.showCalendarEvents,
                        onCheckedChange = { checked ->
                            onPreferencesChange(preferences.copy(showCalendarEvents = checked))
                        },
                    )
                    if (calendarClient != null) {
                        DesktopCalendarSourcesSection(
                            client = calendarClient,
                            hiddenTitles = calendarHiddenTitles,
                            showCalendarEvents = preferences.showCalendarEvents,
                            languageTag = languageTag,
                            onToggleHidden = onToggleCalendarHidden,
                            onSourcesChanged = onCalendarSourcesChanged,
                        )
                    } else {
                        Text(
                            settingsCopy("calendar_detail", "sourcesSignIn", languageTag),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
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
                }

                if ((onToggleAgentIndexOptIn != null && accessClient != null) || resolvedExport != null || resolvedImport != null || workspace != null) {
                    HorizontalDivider()
                    SettingsSection(desktopSettingsPageTitle("privacy", "Privacy & Data", languageTag)) {
                        if (onToggleAgentIndexOptIn != null && accessClient != null) {
                            settingSectionHeader("privacy", "agent_index", languageTag)?.let { header ->
                                Text(header, style = MaterialTheme.typography.labelMedium)
                            }
                            DisplayToggleRow(
                                label = settingItemLabel("privacy", RegistrySettingKeys.AGENT_INDEX_OPT_IN, languageTag),
                                detail = settingItemDetail("privacy", RegistrySettingKeys.AGENT_INDEX_OPT_IN, languageTag),
                                checked = agentIndexOptIn,
                                onCheckedChange = onToggleAgentIndexOptIn,
                            )
                            if (workspace != null || resolvedExport != null || resolvedImport != null) {
                                HorizontalDivider()
                            }
                        }
                        if (workspace != null) {
                            DesktopImportSourcesSection(
                                workspace = workspace,
                                platformId = platformId,
                                languageTag = languageTag,
                                onOpenUrl = onOpenUrl,
                                onDataChanged = onImportCompleted,
                            )
                        }
                        if (workspace != null && (resolvedExport != null || resolvedImport != null)) {
                            HorizontalDivider()
                        }
                        if (resolvedExport != null || resolvedImport != null) {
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
                }

                if (betaMember && onSendBetaFeedback != null) {
                    HorizontalDivider()
                    SettingsSection(desktopSettingsPageTitle("beta", "Beta", languageTag)) {
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            OutlinedButton(onClick = onSendBetaFeedback) {
                                Text(settingItemLabel("beta", "beta_feedback", languageTag))
                            }
                            settingItemDetail("beta", "beta_feedback", languageTag)?.let { detail ->
                                Text(
                                    detail,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                        DisplayToggleRow(
                            label = settingItemLabel("beta", RegistrySettingKeys.BETA_FEEDBACK_BUTTON, languageTag),
                            detail = settingItemDetail("beta", RegistrySettingKeys.BETA_FEEDBACK_BUTTON, languageTag),
                            checked = preferences.betaFeedbackButton,
                            onCheckedChange = { checked -> onPreferencesChange(preferences.copy(betaFeedbackButton = checked)) },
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
                        tester = betaMember,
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

internal fun settingSectionHeader(pageId: String, sectionId: String, languageTag: String): String? =
    settingSectionField(pageId, sectionId, "header", languageTag)

internal fun settingSectionFooter(pageId: String, sectionId: String, languageTag: String): String? =
    settingSectionField(pageId, sectionId, "footer", languageTag)

private fun settingSectionField(pageId: String, sectionId: String, field: String, languageTag: String): String? {
    val pages = (RegistryCatalog.document("settings").fields["pages"] as? JsonValue.ArrayValue)
        ?.values.orEmpty().mapNotNull { it as? JsonValue.ObjectValue }
    val page = pages.firstOrNull { it.fields["id"].stringValue() == pageId } ?: return null
    val sections = (page.fields["sections"] as? JsonValue.ArrayValue)
        ?.values.orEmpty().mapNotNull { it as? JsonValue.ObjectValue }
    val value = sections.firstOrNull { it.fields["id"].stringValue() == sectionId }
        ?.fields?.get(field)?.stringValue()
        ?: return null
    return localized(value, languageTag)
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
        val match = items.firstOrNull { it.fields["key"].stringValue() == key || it.fields["surface"].stringValue() == key }
        if (match != null) return match
    }
    return null
}

internal fun settingItemLabel(pageId: String, key: String, languageTag: String): String {
    val raw = settingItemObject(pageId, key)?.fields?.get("label")?.stringValue() ?: key
    return localized(raw, languageTag)
}

internal fun settingItemDetail(pageId: String, key: String, languageTag: String): String? =
    settingItemObject(pageId, key)?.fields?.get("detail")?.stringValue()?.let { localized(it, languageTag) }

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
