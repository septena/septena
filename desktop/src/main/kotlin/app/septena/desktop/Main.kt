package app.septena.desktop

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import app.septena.core.Leave
import app.septena.core.LeaveCause
import app.septena.core.LeaveRow
import app.septena.core.RegistryCatalog
import app.septena.core.TaskLeave
import app.septena.core.TaskLeaveEntry
import app.septena.core.TaskLeaveStore
import app.septena.core.TaskLeaveTracker
import app.septena.core.generated.RegistryCheckbox
import app.septena.core.generated.RegistryCompletionMotion
import app.septena.core.generated.RegistryLeaveMotion
import app.septena.core.generated.RegistryRemoteMomentMotion
import app.septena.core.generated.RegistrySymbolMotion
import app.septena.core.QuickFindSearch
import app.septena.core.QuickFindTarget
import app.septena.core.SystemDayClock
import app.septena.core.TaskRowItem
import app.septena.core.TaskRecord
import app.septena.core.asTaskRecord
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryPlacesScreenIds
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.generated.RegistryTaskRowIds
import app.septena.core.stringValue
import app.septena.ui.CollapsibleTaskGroup
import app.septena.ui.FruitAccents
import app.septena.ui.overdueRed
import app.septena.ui.registryThemeColors
import app.septena.ui.withRegistryAccent
import app.septena.ui.withRegistryInk
import app.septena.ui.CompletionMotionConfig
import app.septena.ui.LeaveMotionConfig
import app.septena.ui.RemoteMomentMotionConfig
import app.septena.ui.LocalCompletionMotion
import app.septena.ui.LocalSymbolMotion
import app.septena.ui.SymbolMotionConfig
import app.septena.ui.TaskLeaveMark
import app.septena.ui.TaskListItem
import app.septena.ui.LocalTaskRowAnatomy
import app.septena.ui.TaskRowAnatomy
import app.septena.ui.TaskRowFace
import app.septena.ui.TaskRowPart
import app.septena.ui.TaskRowPartKind
import app.septena.ui.TaskGroupHeader
import app.septena.ui.TaskHomeContent
import app.septena.ui.TaskMenuActionIcon
import app.septena.ui.TaskRowMenuAction
import app.septena.desktop.platform.AuthCallback
import app.septena.desktop.platform.AuthCallbackInbox
import app.septena.desktop.platform.DesktopHost
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.window.ApplicationScope
import app.septena.transport.SeptenaAuthClient
import app.septena.desktop.account.AccountSession
import app.septena.desktop.account.DeviceApproval
import app.septena.desktop.account.EmailSignIn
import app.septena.desktop.account.ProviderSignIn
import app.septena.desktop.account.desktopAuthClient
import app.septena.desktop.account.loadDesktopSignInMethods
import app.septena.desktop.account.signInText
import app.septena.desktop.platform.linux.LinuxWindowClass
import app.septena.desktop.workspace.AccountWorkspace
import app.septena.desktop.workspace.BackupFormat
import app.septena.desktop.workspace.DesktopWorkspaces
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.awt.Dimension
import java.awt.GraphicsEnvironment
import java.io.IOException
import java.nio.file.Files
import java.time.Instant
import java.util.Locale
import javax.imageio.ImageIO

/** Starts the window on the in-process test server instead of the live account (SpikeSmoke, CI and demos). */
internal const val FIXTURE_FLAG = "--fixture"

fun main(args: Array<String>) {
    val host = DesktopHost.current()
    // The browser's sign-in return starts a second launch with the URL (#1339). It goes to the window that
    // started the sign-in, and this launch ends. With no window open it starts the app as usual; the code is
    // then not used, because no sign-in waits for it.
    val callbackUrl = args.firstOrNull(AuthCallback::isCallbackArgument)
    if (callbackUrl != null && AuthCallbackInbox.forward(AuthCallbackInbox.socketPath(host.paths), callbackUrl)) return
    LinuxWindowClass.apply()
    if (FIXTURE_FLAG in args) runFixture(host) else runLive(host)
}

/**
 * The live app (#805): the saved account opens its own database and syncs with api.septena.app; signed
 * out, the window shows the sign-in screen. Quitting closes the workspace and keeps the session.
 */
private fun runLive(host: DesktopHost) {
    val clientVersion = desktopClientVersion()
    val prefsStore = preferencesStore(host)
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val auth = desktopAuthClient(host, clientVersion)
    val session = AccountSession.create(host, auth)
    val shell = DesktopAccountShell(session, DesktopWorkspaces.live(host, session, clientVersion, scope), scope)
    // Provider sign-in needs a launcher to claim `septena://` and the inbox for the return; without either
    // the sign-in screen shows email and device approval only.
    val inbox = if (host.urlScheme != null) AuthCallbackInbox.open(AuthCallbackInbox.socketPath(host.paths)) else null
    shell.start()
    try {
        application(exitProcessOnExit = false) {
            var preferences by remember { mutableStateOf(prefsStore.load()) }
            val updatePreferences: (DesktopPreferences) -> Unit = { next ->
                preferences = next
                scope.launch(Dispatchers.IO) { runCatching { prefsStore.save(next) } }
            }
            DesktopWindow(
                preferences = preferences,
                onExit = { exitApplication() },
                raise = inbox?.callbacks?.map { },
            ) { shortcutSignal, isDarkTheme, onBusyChange, onModalChange ->
                LiveDesktop(
                    host,
                    auth,
                    session,
                    shell,
                    inbox,
                    shortcutSignal,
                    isDarkTheme,
                    preferences,
                    updatePreferences,
                    onBusyChange,
                    onModalChange,
                )
            }
        }
    } finally {
        inbox?.close()
        runBlocking { shell.close() }
        scope.cancel()
    }
}

/** The fixture window: a temporary database on the in-process test server, removed on exit. */
private fun runFixture(host: DesktopHost) {
    val directory = Files.createTempDirectory("septena-spike-")
    val clock = SystemDayClock()
    val transport = FixtureTransport(clock)
    val prefsStore = preferencesStore(host)
    try {
        SpikeWorkspace(directory.resolve("tasks.db"), transport, clock, host.identity).use { workspace ->
            application(exitProcessOnExit = false) {
                var preferences by remember { mutableStateOf(prefsStore.load()) }
                val scope = rememberCoroutineScope()
                val updatePreferences: (DesktopPreferences) -> Unit = { next ->
                    preferences = next
                    scope.launch(Dispatchers.IO) { runCatching { prefsStore.save(next) } }
                }
                DesktopWindow(preferences, onExit = { exitApplication() }) { shortcutSignal, isDarkTheme, onBusyChange, onModalChange ->
                    DesktopTasks(
                        workspace,
                        DesktopSyncMode.Fixture(transport, workspace),
                        shortcutSignal,
                        isDarkTheme,
                        preferences,
                        updatePreferences,
                        computerName() ?: host.identity.defaultDeviceName,
                        onBusyChange,
                        onModalChange,
                    )
                }
            }
        }
    } finally {
        directory.toFile().deleteRecursively()
    }
}

private fun preferencesStore(host: DesktopHost): DesktopPreferencesStore =
    DesktopPreferencesStore(host.paths.cacheDirectory().resolveSibling("preferences.properties"))

private fun loadDesktopWindowIcon(): BitmapPainter? = runCatching {
    DesktopHost::class.java.getResourceAsStream("/app-icon.png")?.use { stream ->
        ImageIO.read(stream)?.toComposeImageBitmap()?.let(::BitmapPainter)
    }
}.getOrNull()

/**
 * The client version the backend sees (`X-Septena-Client-Version`): the repo `VERSION`, which the build
 * passes as the `septena.version` system property (desktop/build.gradle.kts).
 */
internal fun desktopClientVersion(): String =
    System.getProperty("septena.version")?.trim()?.takeIf { it.isNotEmpty() } ?: "0.0.0"

/** The computer name the approving device shows next to the host label, when the system has one. */
private fun computerName(): String? =
    System.getenv("COMPUTERNAME")?.takeIf { it.isNotBlank() }
        ?: System.getenv("HOSTNAME")?.takeIf { it.isNotBlank() }
        ?: runCatching { java.net.InetAddress.getLocalHost().hostName }.getOrNull()

private fun defaultWindowSize(): Pair<Int, Int> = runCatching {
    val bounds = GraphicsEnvironment.getLocalGraphicsEnvironment().maximumWindowBounds
    val width = minOf(980, bounds.width - 24).coerceAtLeast(640)
    val height = minOf(700, bounds.height - 24).coerceAtLeast(480)
    width to height
}.getOrElse { 980 to 680 }

/** The app window with the theme, the task row anatomy, icon, min size, and desktop shortcuts. */
@Composable
private fun ApplicationScope.DesktopWindow(
    preferences: DesktopPreferences,
    onExit: () -> Unit,
    /** Each value brings the window to the front: the browser handed the sign-in back. */
    raise: Flow<Unit>? = null,
    content: @Composable (
        shortcutSignal: Pair<Int, DesktopShortcut>?,
        isDarkTheme: Boolean,
        onBusyChange: (Boolean) -> Unit,
        onModalChange: (Boolean) -> Unit,
    ) -> Unit,
) {
    var busy by remember { mutableStateOf(false) }
    var modalOpen by remember { mutableStateOf(false) }
    var shortcutSeq by remember { mutableStateOf(0) }
    var shortcutSignal by remember { mutableStateOf<Pair<Int, DesktopShortcut>?>(null) }
    val (initialWidth, initialHeight) = remember { defaultWindowSize() }
    val windowState = rememberWindowState(width = initialWidth.dp, height = initialHeight.dp)
    val windowIcon = remember { loadDesktopWindowIcon() }
    Window(
        onCloseRequest = onExit,
        state = windowState,
        icon = windowIcon,
        title = "Septena",
        onPreviewKeyEvent = { event ->
            val shortcut = if (!busy && !modalOpen) event.toDesktopShortcut() else null
            if (shortcut != null) {
                shortcutSeq++
                shortcutSignal = shortcutSeq to shortcut
                true
            } else {
                false
            }
        },
    ) {
        LaunchedEffect(Unit) { window.minimumSize = Dimension(640, 480) }
        if (raise != null) {
            LaunchedEffect(raise) {
                raise.collect {
                    if (window.extendedState and java.awt.Frame.ICONIFIED != 0) {
                        window.extendedState = window.extendedState and java.awt.Frame.ICONIFIED.inv()
                    }
                    window.toFront()
                    window.requestFocus()
                }
            }
        }
        // The task row anatomy (surfaces.json `taskRow`, ADR 0068), read once.
        val taskRowAnatomy = remember { registryTaskRowAnatomy() }
        val completionMotion = remember { registryCompletionMotion() }
        val symbolMotion = remember { registrySymbolMotion(reduceMotion = false) }
        // The Android theme colors, from registry/tokens.json (`app.septena.ui.RegistryTheme`):
        // the fruit accent, the Today glyph and the ink tones.
        val systemDark = isSystemInDarkTheme()
        val isDark = when (preferences.appearanceMode) {
            DesktopAppearanceMode.System -> systemDark
            DesktopAppearanceMode.Light -> false
            DesktopAppearanceMode.Dark -> true
        }
        val inkColors = remember(isDark, preferences.accentId) {
            (if (isDark) darkColorScheme() else lightColorScheme())
                .withRegistryAccent(registryThemeColors(isDark, preferences.accentId))
                .withRegistryInk(isDark)
                .copy(error = overdueRed(isDark)) // tokens.json overdueRed: the app's one soft red
        }
        MaterialTheme(colorScheme = inkColors) {
            CompositionLocalProvider(
                LocalTaskRowAnatomy provides taskRowAnatomy,
                LocalCompletionMotion provides completionMotion,
                LocalSymbolMotion provides symbolMotion,
            ) {
                Surface(Modifier.fillMaxSize()) {
                    content(shortcutSignal, isDark, { busy = it }, { modalOpen = it })
                }
            }
        }
    }
}

/** The live window: the sign-in screen, the account-switch question, or the signed-in account's tasks. */
@Composable
private fun LiveDesktop(
    host: DesktopHost,
    auth: SeptenaAuthClient,
    session: AccountSession,
    shell: DesktopAccountShell,
    inbox: AuthCallbackInbox?,
    shortcutSignal: Pair<Int, DesktopShortcut>?,
    isDarkTheme: Boolean,
    preferences: DesktopPreferences,
    onPreferencesChange: (DesktopPreferences) -> Unit,
    onBusyChange: (Boolean) -> Unit,
    onModalChange: (Boolean) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val languageTag = remember { Locale.getDefault().toLanguageTag() }
    val state by shell.state.collectAsState()
    when (val current = state) {
        ShellState.Starting -> Column(
            Modifier.fillMaxSize(),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            CircularProgressIndicator()
            Text(signInText(languageTag, "copy", "loading"), Modifier.padding(top = 12.dp))
        }
        is ShellState.SignIn, is ShellState.Switching -> {
            LaunchedEffect(Unit) { onModalChange(false) }
            val methods by produceState<List<String>?>(null) {
                value = loadDesktopSignInMethods(auth, host.identity.platformId, providers = inbox != null)
            }
            val device = remember { DeviceApproval(auth, session, DeviceApproval.clientName(host.identity, computerName())) }
            val email = remember { EmailSignIn(auth, session) }
            val provider = remember { ProviderSignIn(auth, session) }
            if (inbox != null) {
                LaunchedEffect(provider) { inbox.callbacks.collect { provider.receive(it) } }
            }
            val failure = (current as? ShellState.SignIn)?.failure
            val backupOf = (current as? ShellState.SignIn)?.backupOf
            Column(Modifier.fillMaxSize()) {
                if (backupOf != null) {
                    DesktopBackupExport(languageTag) { format, now ->
                        shell.exportBackup(backupOf, format, now, desktopClientVersion())
                    }
                }
                if (failure == ShellFailure.OpenFailed) {
                    TextButton(onClick = { scope.launch { shell.retryOpen() } }, modifier = Modifier.padding(16.dp)) {
                        Text(localized("Try again", languageTag))
                    }
                }
                DesktopSignInScreen(
                    methods = methods,
                    device = device,
                    email = email,
                    provider = provider,
                    failure = failure?.let { shellFailureText(it, languageTag) },
                    languageTag = languageTag,
                    openUrl = host.system::openExternalUrl,
                    openProvider = { url ->
                        host.urlScheme?.register()
                        host.system.openExternalUrl(url)
                    },
                ) { adopted -> scope.launch { shell.signedIn(adopted) } }
            }
            if (current is ShellState.Switching) {
                AccountSwitchDialog(current.summary, languageTag) { answer -> scope.launch { shell.answerSwitch(answer) } }
            }
        }
        is ShellState.Open -> key(current.workspace) {
            val account = current.workspace
            val tasks = remember(account) {
                DesktopTaskWorkspace(account.store, { account.withStore { it.activeTasks() } }, account.clock, host.identity)
            }
            DesktopTasks(
                tasks,
                DesktopSyncMode.Live(
                    account = account,
                    signOut = { scope.launch { shell.signOut() } },
                    exportBackup = { format, now ->
                        shell.exportBackup(account.accountId, format, now, desktopClientVersion())
                    },
                ),
                shortcutSignal,
                isDarkTheme,
                preferences,
                onPreferencesChange,
                computerName() ?: host.identity.defaultDeviceName,
                onBusyChange,
                onModalChange,
            )
        }
    }
}

/** The line above the sign-in screen after a failed switch or open. */
private fun shellFailureText(failure: ShellFailure, languageTag: String): String = when (failure) {
    ShellFailure.ReplaceFailed -> accountSwitchCopy("failedReplace", languageTag)
    ShellFailure.OpenFailed -> desktopSyncText("openFailed", languageTag)
}

/** The sync side of the task window: the in-process test server, or the signed-in account. */
internal sealed interface DesktopSyncMode {
    class Fixture(val transport: FixtureTransport, val workspace: SpikeWorkspace) : DesktopSyncMode

    /** [signOut] is Sign Out, and the re-approval a sync that needs sign-in (401) asks for. */
    class Live(
        val account: AccountWorkspace,
        val signOut: () -> Unit,
        val exportBackup: suspend (BackupFormat, Instant) -> String?,
    ) : DesktopSyncMode
}

/** Symbol motion from `RegistrySymbolMotion` (`tokens.json` `motion.symbols`, docs/DesignSpec.md §9). */
internal fun registrySymbolMotion(reduceMotion: Boolean) = SymbolMotionConfig(
    popMs = RegistrySymbolMotion.POP_DURATION_MS,
    popPeakScale = RegistrySymbolMotion.POP_PEAK_SCALE,
    shakeMs = RegistrySymbolMotion.SHAKE_DURATION_MS,
    shakeDegrees = RegistrySymbolMotion.SHAKE_DEGREES,
    drawMs = RegistrySymbolMotion.DRAW_DURATION_MS,
    drawFromScale = RegistrySymbolMotion.DRAW_FROM_SCALE,
    breatheMs = RegistrySymbolMotion.BREATHE_DURATION_MS,
    breatheMinScale = RegistrySymbolMotion.BREATHE_MIN_SCALE,
    breatheMinOpacity = RegistrySymbolMotion.BREATHE_MIN_OPACITY,
    reduceMotion = reduceMotion,
)

/**
 * The completion settle and leave motion from the registry (`tokens.json` `motion.completion`,
 * `motion.leave`), as Android supplies them (docs/TASK_LEAVE_MOTION_SPEC.md §9).
 */
private fun registryCompletionMotion() = CompletionMotionConfig(
    fadeOutMs = RegistryCompletionMotion.FADE_OUT_MS,
    checkPopMs = RegistryCompletionMotion.CHECK_POP_MS,
    pulseRingMs = RegistryCompletionMotion.PULSE_RING_MS,
    leave = LeaveMotionConfig(
        markInMs = RegistryLeaveMotion.MARK_IN_MS,
        holdMs = RegistryLeaveMotion.HOLD_MS,
        exitMs = RegistryLeaveMotion.EXIT_MS,
        slideDistance = RegistryLeaveMotion.SLIDE_DISTANCE,
        liftScale = RegistryLeaveMotion.LIFT_SCALE,
        deleteExitMs = RegistryLeaveMotion.DELETE_EXIT_MS,
        dissolveMs = RegistryLeaveMotion.DISSOLVE_MS,
    ),
    remoteMoment = RemoteMomentMotionConfig(
        dotPopMs = RegistryRemoteMomentMotion.DOT_POP_MS,
        dotFromScale = RegistryRemoteMomentMotion.DOT_FROM_SCALE,
        dotPeakScale = RegistryRemoteMomentMotion.DOT_PEAK_SCALE,
        handBackMs = RegistryRemoteMomentMotion.HAND_BACK_MS,
        handBackDistance = RegistryRemoteMomentMotion.HAND_BACK_DISTANCE,
    ),
)

/** [this] row while it leaves: a settle cause settles, the others show the chip and exit (spec §4). */
private fun TaskListItem.leaving(
    entry: TaskLeaveEntry,
    lists: DesktopTaskLists,
    today: java.time.LocalDate,
    languageTag: String,
): TaskListItem {
    if (entry.settles) {
        return copy(
            isCompleted = entry.cause == LeaveCause.DONE,
            isCancelled = entry.cause == LeaveCause.CANCELLED,
            isSettling = true,
            isFadingOut = entry.exiting,
        )
    }
    val chip = if (entry.marked) {
        TaskLeave.chip(
            Leave(entry.cause, entry.destination),
            today,
            languageTag,
            areaTitle = { lists.places.place(DesktopLocation.Area(it))?.title },
            projectTitle = { lists.places.place(DesktopLocation.Project(it))?.title },
        )
    } else {
        null
    }
    return copy(
        leave = TaskLeaveMark.of(
            cause = entry.cause.wire,
            exiting = entry.exiting,
            chipKind = chip?.kind?.wire,
            chipLabel = chip?.label,
            chipEmoji = chip?.emoji,
            announcement = chip?.takeIf { entry.remote }?.let { TaskLeave.announcement(it, languageTag) },
        ),
    )
}

/** The task row anatomy from the registry (`RegistryCatalog.taskRow`, ADR 0068), for the shared row. */
private fun registryTaskRowAnatomy(): TaskRowAnatomy {
    val spec = RegistryCatalog.taskRow()
    fun TaskRowItem.part() = TaskRowPart(
        kind = taskRowPartKind(id),
        form = form,
        face = if (face == "mono") TaskRowFace.Mono else TaskRowFace.Sans,
        material = material,
        color = color,
        alertColor = alertColor,
        opacity = opacity,
        titleTone = titleTone,
        boxOpacity = boxOpacity,
    )
    return TaskRowAnatomy(
        boxMarks = spec.boxMarks.map { it.part() },
        titleEnd = spec.titleEnd.map { it.part() },
        trailing = spec.trailing.map { it.part() },
        proposalDash = RegistryCheckbox.PROPOSAL_DASH,
        proposalGap = RegistryCheckbox.PROPOSAL_GAP,
        acceptCloseMs = RegistryCheckbox.ACCEPT_CLOSE_MS,
        acceptCloseCurve = listOf(
            RegistryCheckbox.ACCEPT_CLOSE_CURVE_X1,
            RegistryCheckbox.ACCEPT_CLOSE_CURVE_Y1,
            RegistryCheckbox.ACCEPT_CLOSE_CURVE_X2,
            RegistryCheckbox.ACCEPT_CLOSE_CURVE_Y2,
        ),
    )
}

/** The row part kind for registry id [id] (`RegistryTaskRowIds`); an unknown id draws nothing. */
private fun taskRowPartKind(id: String): TaskRowPartKind = when (id) {
    RegistryTaskRowIds.TASK_ROW_BOX_TODAY -> TaskRowPartKind.BoxToday
    RegistryTaskRowIds.TASK_ROW_BOX_FADED -> TaskRowPartKind.BoxFaded
    RegistryTaskRowIds.TASK_ROW_NOTES -> TaskRowPartKind.Notes
    RegistryTaskRowIds.TASK_ROW_RESTORE -> TaskRowPartKind.Restore
    RegistryTaskRowIds.TASK_ROW_FADED_ACTIONS -> TaskRowPartKind.FadedActions
    RegistryTaskRowIds.TASK_ROW_ACCEPT -> TaskRowPartKind.Accept
    RegistryTaskRowIds.TASK_ROW_TRACKED -> TaskRowPartKind.Tracked
    RegistryTaskRowIds.TASK_ROW_TRACKED_LINK -> TaskRowPartKind.TrackedLink
    RegistryTaskRowIds.TASK_ROW_WAITING -> TaskRowPartKind.Waiting
    RegistryTaskRowIds.TASK_ROW_ASSIGNEE -> TaskRowPartKind.Assignee
    RegistryTaskRowIds.TASK_ROW_COMPLETED -> TaskRowPartKind.Completed
    RegistryTaskRowIds.TASK_ROW_CANCELLED -> TaskRowPartKind.Cancelled
    RegistryTaskRowIds.TASK_ROW_DEADLINE -> TaskRowPartKind.Deadline
    RegistryTaskRowIds.TASK_ROW_SCHEDULED -> TaskRowPartKind.Scheduled
    RegistryTaskRowIds.TASK_ROW_TIME -> TaskRowPartKind.Time
    RegistryTaskRowIds.TASK_ROW_CHECKLIST -> TaskRowPartKind.Checklist
    RegistryTaskRowIds.TASK_ROW_TAGS -> TaskRowPartKind.Tags
    RegistryTaskRowIds.TASK_ROW_ATTACHMENTS -> TaskRowPartKind.Attachments
    RegistryTaskRowIds.TASK_ROW_REMINDER -> TaskRowPartKind.Reminder
    RegistryTaskRowIds.TASK_ROW_REPEAT -> TaskRowPartKind.Repeat
    RegistryTaskRowIds.TASK_ROW_STARRED -> TaskRowPartKind.Starred
    else -> TaskRowPartKind.Unknown
}

private data class NameEditor(
    val title: String,
    val fieldLabel: String,
    val confirmTitle: String,
    val initialValue: String = "",
    val save: suspend (String) -> DesktopLocation?,
)

@Composable
internal fun DesktopTasks(
    workspace: DesktopTaskWorkspace,
    mode: DesktopSyncMode,
    shortcutSignal: Pair<Int, DesktopShortcut>?,
    isDarkTheme: Boolean,
    preferences: DesktopPreferences,
    onPreferencesChange: (DesktopPreferences) -> Unit,
    deviceName: String,
    onBusyChange: (Boolean) -> Unit,
    onModalChange: (Boolean) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val languageTag = remember { Locale.getDefault().toLanguageTag() }
    val today = DesktopLocation.Smart(RegistryDestinationIds.TODAY)
    var destination by remember { mutableStateOf<DesktopLocation>(today) }
    var lists by remember { mutableStateOf(DesktopTaskLists()) }
    var editor by remember { mutableStateOf<NameEditor?>(null) }
    var editingTask by remember { mutableStateOf<Pair<TaskRecord, DesktopConversation>?>(null) }
    var movingTask by remember { mutableStateOf<String?>(null) }
    var quickFind by remember { mutableStateOf<QuickFindSearch?>(null) }
    var showSettings by remember { mutableStateOf(false) }
    // The sync line reads the registry (surfaces.json `desktopSync`, settings `syncStatus`, #1222).
    val savedStatus = localized("Saved on this device", languageTag)
    var status by remember { mutableStateOf(localized("Syncing…", languageTag)) }
    var error by remember { mutableStateOf<String?>(null) }
    var online by remember { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    var loaded by remember { mutableStateOf(false) }
    // A Checklist's Checked group starts expanded (#860).
    var checkedExpanded by remember { mutableStateOf(true) }
    val undo by workspace.undoState.collectAsState()
    val live = mode as? DesktopSyncMode.Live
    // The live account's sync (Android `SyncController`): its state for the sync line and notices, and a
    // version that moves after every sync and local write, so pulled changes show without a click.
    val liveSync = live?.account?.syncState?.collectAsState()
    val liveData = live?.account?.sync?.dataVersion?.collectAsState()
    // The completion settle and the leave motion (docs/TASK_LEAVE_MOTION_SPEC.md): rows that left the
    // list since the last draw stay pinned at their slot while they leave.
    val leaveStore = remember { TaskLeaveStore(scope) }
    val leaveState by leaveStore.state.collectAsState()
    val leaveTracker = remember { TaskLeaveTracker<TaskListItem>(TaskListItem::id) }
    var shown by remember { mutableStateOf<Pair<DesktopLocation, List<List<TaskListItem>>>?>(null) }

    LaunchedEffect(editor, editingTask, movingTask, quickFind, showSettings) {
        onModalChange(editor != null || editingTask != null || movingTask != null || quickFind != null || showSettings)
    }

    /**
     * Runs [action] off the window thread, then reloads the lists when [refresh]. On the live account a
     * [writes] action is a local change: it goes into the outbox and up with the next sync.
     */
    fun <T> work(action: suspend () -> T, refresh: Boolean = true, writes: Boolean = refresh, onSuccess: (T) -> Unit = {}) {
        if (busy) return
        busy = true
        onBusyChange(true)
        error = null
        scope.launch {
            try {
                val (result, rows) = withContext(Dispatchers.IO) {
                    val result = action()
                    if (writes) live?.account?.noteLocalChange()
                    result to if (refresh) workspace.lists(languageTag) else null
                }
                if (rows != null) {
                    lists = rows
                    if (destination !is DesktopLocation.Smart && rows.places.place(destination) == null) {
                        destination = today
                    }
                    loaded = true
                }
                onSuccess(result)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                error = failureText(failure, languageTag)
            } finally {
                busy = false
                onBusyChange(false)
            }
        }
    }

    fun openEditor(value: NameEditor) {
        error = null
        editor = value
    }

    fun openTask(id: String, hit: QuickFindTarget.Task? = null) {
        work({
            val task = workspace.task(id)?.takeIf { it.deletedAt == null }
                ?: throw ShownFailure(localized("Task is no longer available.", languageTag))
            task.asTaskRecord() to workspace.conversation(id)
        }, refresh = false) { selected ->
            hit?.let { target -> quickFindTaskLocation(target, selected.first, lists)?.let { destination = it } }
            editingTask = selected
        }
    }

    fun openQuickFind() {
        if (!loaded || editor != null || editingTask != null || movingTask != null || quickFind != null || showSettings) return
        work({ workspace.quickFindSnapshot() }, refresh = false) { quickFind = it }
    }

    val sidebarDestinations = remember(lists.hasReviewItems, destination) {
        desktopDestinations.filter {
            it != RegistryDestinationIds.REVIEW ||
                lists.hasReviewItems ||
                destination == DesktopLocation.Smart(RegistryDestinationIds.REVIEW)
        }
    }
    val smart = destination as? DesktopLocation.Smart
    val place = lists.places.place(destination)
    val project = when (val selected = destination) {
        is DesktopLocation.Project -> selected
        is DesktopLocation.Section -> DesktopLocation.Project(selected.projectId)
        else -> null
    }
    val outline = lists.places.outline()
    val isToday = destination == today
    val newTaskTitle = actionTitle(RegistryActionIds.APP_NEW_TASK, languageTag)
    val canAdd = loaded && (place != null || smart?.let { RegistryCatalog.destinationSupportsInlineCreate(it.id) } == true)

    fun openNewTaskEditor() {
        if (!canAdd || busy) return
        val target = destination
        openEditor(NameEditor(newTaskTitle, localized("Title", languageTag), localized("Add", languageTag)) { title ->
            workspace.add(title, target)
            null
        })
    }

    fun handleTaskAction(id: String, action: String, refreshOpenEditor: Boolean = false) {
        if (busy) return
        when (action) {
            RegistryActionIds.TASK_MOVE -> {
                error = null
                if (refreshOpenEditor) editingTask = null
                movingTask = id
            }
            RegistryActionIds.TASK_TOGGLE_TODAY -> {
                leaveStore.noteLocal(listOf(id))
                work({
                    workspace.toggleToday(id)
                    if (refreshOpenEditor) workspace.task(id)?.let { it.asTaskRecord() to workspace.conversation(id) } else null
                }) { refreshed ->
                    if (refreshed != null) editingTask = refreshed
                    status = savedStatus
                }
            }
            RegistryActionIds.TASK_TOGGLE_STAR -> work({
                workspace.toggleStar(id)
                if (refreshOpenEditor) workspace.task(id)?.let { it.asTaskRecord() to workspace.conversation(id) } else null
            }) { refreshed ->
                if (refreshed != null) editingTask = refreshed
                status = savedStatus
            }
            RegistryActionIds.TASK_DUPLICATE -> work({ workspace.duplicate(id) }) {
                if (refreshOpenEditor) editingTask = null
                status = savedStatus
            }
            RegistryActionIds.TASK_CANCEL -> {
                leaveStore.noteLocal(listOf(id))
                work({ workspace.cancel(id) }) {
                    if (editingTask?.first?.id == id) editingTask = null
                    status = savedStatus
                }
            }
            RegistryActionIds.TASK_DELETE -> {
                leaveStore.noteLocal(listOf(id))
                work({ workspace.delete(id) }) {
                    if (editingTask?.first?.id == id) editingTask = null
                    status = savedStatus
                }
            }
            RegistryActionIds.TASK_RESTORE -> {
                leaveStore.noteLocal(listOf(id))
                work({ workspace.restore(id) }) { status = savedStatus }
            }
            RegistryActionIds.TASK_DELETE_PERMANENTLY -> {
                leaveStore.noteLocal(listOf(id))
                work({ workspace.purge(id) }) { status = savedStatus }
            }
            RegistryActionIds.TASK_ACCEPT_REVIEW -> {
                leaveStore.noteLocal(listOf(id))
                work({ workspace.acceptReview(id) }) { status = savedStatus }
            }
            RegistryActionIds.TASK_KEEP_FADED -> {
                leaveStore.noteLocal(listOf(id))
                work({ workspace.keepFaded(id) }) { status = savedStatus }
            }
            RegistryActionIds.TASK_LET_GO_FADED -> {
                leaveStore.noteLocal(listOf(id))
                work({ workspace.letGoFaded(id) }) { status = savedStatus }
            }
            RegistryActionIds.TASK_TOGGLE_COMPLETE -> {
                leaveStore.noteLocal(listOf(id))
                work({ workspace.reopen(id) }) { status = savedStatus }
            }
        }
    }

    LaunchedEffect(Unit) {
        when (mode) {
            is DesktopSyncMode.Fixture -> work({ mode.workspace.sync() }) { status = localized("Synced", languageTag) }
            // The workspace already asked for a sync when it opened; the lists come from the database now.
            is DesktopSyncMode.Live -> work({ Unit }, writes = false)
        }
    }
    // A sync pulled rows or a write landed: read the lists again. Never blocks the controls.
    LaunchedEffect(liveData?.value) {
        if (live == null || !loaded) return@LaunchedEffect
        try {
            val rows = withContext(Dispatchers.IO) { workspace.lists(languageTag) }
            lists = rows
            if (destination !is DesktopLocation.Smart && rows.places.place(destination) == null) destination = today
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The workspace closed (sign-out, revocation): the window leaves this screen.
        }
    }
    // Switching lists ends every leave at once (spec §5.4).
    LaunchedEffect(destination) { leaveStore.clearAll() }
    LaunchedEffect(lists, destination, leaveState) {
        val location = destination
        val natural = listOf(if (location == today) lists.inbox else emptyList(), lists.rows(location))
        val day = workspace.today()
        shown = location to leaveTracker.update(
            listKey = location,
            natural = natural,
            naturalRows = lists.leaveRows,
            today = day,
            store = leaveStore,
            pinned = { it.leave != null || it.isSettling },
            after = { id -> withContext(Dispatchers.IO) { workspace.task(id) }?.let { LeaveRow.of(it) } },
            mark = { item, entry -> item.leaving(entry, lists, day, languageTag) },
        )
    }
    LaunchedEffect(shortcutSignal) {
        val shortcut = shortcutSignal?.second ?: return@LaunchedEffect
        when (shortcut) {
            is DesktopShortcut.Action -> when (shortcut.action) {
                DesktopShortcutAction.QuickFind -> openQuickFind()
                DesktopShortcutAction.NewTask -> openNewTaskEditor()
                DesktopShortcutAction.Undo -> if (!busy && undo.canUndo) {
                    work({ workspace.undo() }) { changed -> if (changed) status = savedStatus }
                }
                DesktopShortcutAction.Settings -> if (loaded && !busy) showSettings = true
            }
            is DesktopShortcut.SelectDestinationIndex -> {
                sidebarDestinations.getOrNull(shortcut.index)?.let { destination = DesktopLocation.Smart(it) }
            }
        }
    }

    // The pinned sections for this list; until they are built, the store's rows.
    val sections = shown?.takeIf { it.first == destination }?.second
    val rows = sections?.getOrNull(1) ?: lists.rows(destination)
    val inbox = sections?.getOrNull(0) ?: if (isToday) lists.inbox else emptyList()
    val todaySettleIn = rememberDesktopTodaySettleIn(
        isToday = isToday,
        loaded = loaded,
        rowCount = if (isToday) inbox.size + rows.size else 0,
        today = { workspace.today().toString() },
    )
    val rowMenuGroups = remember(smart?.id, languageTag) {
        desktopRowMenuGroups(smart?.id, languageTag)
    }
    val headerTitle = place?.title ?: smart?.let { RegistryCatalog.destinationTitle(it.id, languageTag) }.orEmpty()

    Row(Modifier.fillMaxSize()) {
        Column(Modifier.width(216.dp).padding(8.dp)) {
            LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                items(sidebarDestinations, key = { "smart:$it" }) { id ->
                    val target = DesktopLocation.Smart(id)
                    val count = if (id == RegistryDestinationIds.REVIEW) lists.reviewBadgeCount.takeIf { it > 0 } ?: lists.counts[target]
                    else lists.counts[target]
                    NavigationDrawerItem(
                        selected = target == destination,
                        onClick = { destination = target },
                        label = { Text(RegistryCatalog.destinationTitle(id, languageTag).orEmpty(), maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        badge = count?.takeIf { it > 0 }?.let { { Text(it.toString()) } },
                        modifier = Modifier.height(40.dp),
                    )
                }
                if (outline.isNotEmpty()) {
                    item(key = "sidebar-divider") { HorizontalDivider(Modifier.padding(vertical = 6.dp)) }
                }
                items(outline, key = { it.location.key() }) { item ->
                    val count = lists.counts[item.location]
                    NavigationDrawerItem(
                        selected = item.location == destination,
                        onClick = { destination = item.location },
                        label = { Text(item.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        badge = count?.takeIf { it > 0 }?.let { { Text(it.toString()) } },
                        modifier = Modifier.padding(start = placeIndent(item).dp).height(40.dp),
                    )
                }
            }
            HorizontalDivider(Modifier.padding(vertical = 4.dp))
            @OptIn(ExperimentalLayoutApi::class)
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(2.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                TextButton(enabled = loaded && !busy, onClick = {
                    openEditor(placeEditor(RegistryPromptIds.NEW_AREA, languageTag, save = workspace::addArea))
                }) { Text(actionTitle(RegistryActionIds.SIDEBAR_NEW_AREA, languageTag)) }
                TextButton(enabled = loaded && !busy, onClick = {
                    val area = destination as? DesktopLocation.Area
                    openEditor(placeEditor(RegistryPromptIds.NEW_PROJECT, languageTag) { title ->
                        workspace.addProject(title, area)
                    })
                }) { Text(actionTitle(RegistryActionIds.SIDEBAR_NEW_PROJECT, languageTag)) }
                TextButton(enabled = loaded && !busy, onClick = { showSettings = true }) {
                    Text(actionTitle(RegistryActionIds.APP_SETTINGS, languageTag).removeSuffix("…"))
                }
            }
        }
        VerticalDivider()
        Column(Modifier.weight(1f).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(headerTitle, style = MaterialTheme.typography.headlineSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val syncState = liveSync?.value
                    if (live == null || syncState == null) {
                        Text(status, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else {
                        LiveSyncNotice(syncState, languageTag, onSignIn = live.signOut, onSyncThisDevice = live.account::syncThisDevice)
                    }
                    if (loaded && lists.agentsPaused) {
                        TextButton(enabled = !busy, onClick = { work({ workspace.setAgentsPaused(false) }) }) {
                            Text(
                                RegistryCatalog.actionTitle(RegistryActionIds.APP_PAUSE_AGENTS, "activeTitle", languageTag).orEmpty(),
                                color = MaterialTheme.colorScheme.primary,
                            )
                        }
                    }
                }
                if (canAdd) {
                    Button(enabled = !busy, onClick = ::openNewTaskEditor) { Text(newTaskTitle) }
                }
            }
            @OptIn(ExperimentalLayoutApi::class)
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                TextButton(enabled = loaded && !busy, onClick = { openQuickFind() }) {
                    Text(actionTitle(RegistryActionIds.APP_QUICK_FIND, languageTag))
                }
                TextButton(enabled = !busy && undo.canUndo, onClick = {
                    work({ workspace.undo() }) { changed ->
                        if (changed) status = savedStatus
                    }
                }) { Text(actionTitle(RegistryActionIds.APP_UNDO, languageTag)) }
                if (project != null) {
                    TextButton(enabled = !busy, onClick = {
                        openEditor(placeEditor(RegistryPromptIds.NEW_SECTION, languageTag) { title ->
                            workspace.addSection(title, project)
                        })
                    }) { Text(actionTitle(RegistryActionIds.SECTION_NEW, languageTag)) }
                }
                if (place != null) {
                    TextButton(enabled = !busy, onClick = {
                        val prompt = when (place.location) {
                            is DesktopLocation.Area -> RegistryPromptIds.RENAME_AREA
                            is DesktopLocation.Project -> RegistryPromptIds.RENAME_PROJECT
                            is DesktopLocation.Section -> RegistryPromptIds.RENAME_SECTION
                            is DesktopLocation.Smart -> error("Expected an area, project, or section")
                        }
                        openEditor(placeEditor(prompt, languageTag, place.title) { title ->
                            workspace.renamePlace(place.location, title)
                            null
                        })
                    }) { Text(localized("Rename", languageTag)) }
                }
                if (mode is DesktopSyncMode.Fixture) {
                    TextButton(enabled = !busy, onClick = {
                        online = !online
                        mode.transport.online = online
                        error = null
                        status = localized(if (online) "Online" else "Offline", languageTag)
                    }) { Text(localized(if (online) "Go Offline" else "Go Online", languageTag)) }
                    TextButton(enabled = !busy, onClick = {
                        work({ mode.workspace.sync() }, writes = false) { status = sentStatus(it.pushedOperations, languageTag) }
                    }) { Text(localized("Sync", languageTag)) }
                }
            }
            TaskHomeContent(
                completeTitle = actionTitle(RegistryActionIds.TASK_TOGGLE_COMPLETE, languageTag),
                emptyTitle = emptyTitleFor(destination, languageTag),
                emptyDescription = smart?.let { RegistryCatalog.destinationEmptyDetail(it.id, languageTag) }.orEmpty(),
                inboxBandTitle = RegistryCatalog.destinationTitle(RegistryDestinationIds.INBOX, languageTag).orEmpty(),
                todayTitle = RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag).orEmpty(),
                todayTint = MaterialTheme.colorScheme.secondary,
                showFadedIndicator = true,
                isDarkTheme = isDarkTheme,
                hasLoaded = loaded,
                isToday = isToday,
                isUpcoming = smart?.id == RegistryDestinationIds.UPCOMING,
                inboxTasks = inbox,
                tasks = rows,
                canQuickAdd = canAdd,
                canComplete = smart?.id != RegistryDestinationIds.RECENTLY_DELETED,
                errorMessage = error,
                rowMenuGroups = rowMenuGroups,
                rowMenuAccessibilityLabel = surfaceLabel(RegistrySurfaceIds.TASK_ROW_MENU, "accessibilityLabel", languageTag),
                listKey = destination,
                settleIn = todaySettleIn,
                reviewAcceptTitle = actionTitle(RegistryActionIds.TASK_ACCEPT_REVIEW, languageTag),
                onAcceptReview = { id -> handleTaskAction(id, RegistryActionIds.TASK_ACCEPT_REVIEW) },
                onComplete = { id ->
                    if (smart?.id == RegistryDestinationIds.LOGBOOK) {
                        leaveStore.noteLocal(listOf(id))
                        work({ workspace.reopen(id) }) { status = savedStatus }
                    } else {
                        leaveStore.noteLocal(listOf(id))
                        if (leaveStore.isSettling(id)) {
                            // A second tap during the settle keeps the row (DesignSpec §9).
                            leaveStore.cancel(id)
                            work({ workspace.reopen(id) }) { status = savedStatus }
                        } else {
                            work({
                                if (!workspace.isChecklistRow(id)) leaveStore.settle(id)
                                workspace.complete(id) ?: throw ShownFailure(localized("Task is no longer available.", languageTag))
                            }) { status = savedStatus }
                        }
                    }
                },
                onOpenTask = { id ->
                    if (smart?.id != RegistryDestinationIds.RECENTLY_DELETED) openTask(id)
                },
                onTaskAction = { id, action -> handleTaskAction(id, action) },
                onOpenGroupTarget = project?.let { current -> { id -> destination = DesktopLocation.Section(current.id, id) } },
                // One Checked group after a Checklist's rows, with the list's foldable group (#860).
                collapsibleGroups = listOfNotNull((destination as? DesktopLocation.Project)
                    ?.let { lists.checkedByProject[it.id] }
                    ?.takeIf { it.isNotEmpty() }
                    ?.let { checked ->
                        CollapsibleTaskGroup(
                            header = TaskGroupHeader(
                                key = "checklist-checked",
                                title = checklistChecked(languageTag),
                                count = checked.size,
                            ),
                            tasks = checked,
                            isExpanded = checkedExpanded,
                            onToggle = { checkedExpanded = !checkedExpanded },
                        )
                    }),
            )
        }
    }

    quickFind?.let { search ->
        DesktopQuickFind(search, languageTag, onClose = { quickFind = null }) { target ->
            quickFind = null
            when (target) {
                is QuickFindTarget.Area -> destination = DesktopLocation.Area(target.areaId)
                is QuickFindTarget.Project -> destination = DesktopLocation.Project(target.projectId)
                is QuickFindTarget.Task -> openTask(target.taskId, target)
            }
        }
    }
    editor?.let { edit ->
        EditNameDialog(edit, busy, error, languageTag, onDismiss = { editor = null }) { value ->
            work({ edit.save(value) }) { next ->
                if (next != null) destination = next
                editor = null
                status = savedStatus
            }
        }
    }
    editingTask?.let { (task, thread) ->
        DesktopTaskEditor(
            task = task,
            conversation = thread,
            today = workspace.today(),
            now = workspace.now(),
            languageTag = languageTag,
            busy = busy,
            error = error,
            onDismiss = { editingTask = null },
            onTaskAction = { actionId -> handleTaskAction(task.id, actionId, refreshOpenEditor = true) },
        ) { change, done ->
            leaveStore.noteLocal(listOf(task.id))
            work({
                val updated = when (change) {
                    is DesktopTaskEdit.Text -> workspace.saveText(task, change.title, change.notes)
                    is DesktopTaskEdit.When -> workspace.setWhen(task.id, change.day, change.mode)
                    is DesktopTaskEdit.Deadline -> workspace.setDeadline(task.id, change.day)
                    is DesktopTaskEdit.Repeat -> workspace.setRepeat(task.id, change.rule, change.paused)
                    is DesktopTaskEdit.Conversation -> {
                        workspace.changeConversation(task.id, change.edit)
                        checkNotNull(workspace.task(task.id)).asTaskRecord()
                    }
                }
                updated to workspace.conversation(task.id)
            }) { updated ->
                editingTask = updated
                status = savedStatus
                done()
            }
        }
    }
    movingTask?.let { id ->
        MoveTaskDialog(outline, busy, error, languageTag, onDismiss = { movingTask = null }) { target ->
            leaveStore.noteLocal(listOf(id))
            work({ workspace.move(id, target) }) {
                movingTask = null
                status = savedStatus
            }
        }
    }
    if (showSettings) {
        DesktopSettingsDialog(
            languageTag = languageTag,
            preferences = preferences,
            onPreferencesChange = onPreferencesChange,
            syncState = liveSync?.value,
            fixtureStatus = if (live == null) status else null,
            onSyncNow = if (live != null) {
                {
                    error = null
                    live.account.sync.requestSync()
                }
            } else {
                {
                    work({ (mode as DesktopSyncMode.Fixture).workspace.sync() }, writes = false) {
                        status = sentStatus(it.pushedOperations, languageTag)
                    }
                }
            },
            agentsPaused = lists.agentsPaused,
            onToggleAgentsPaused = { pause -> work({ workspace.setAgentsPaused(pause) }) },
            exportBackup = live?.exportBackup,
            onSignOut = live?.let {
                {
                    showSettings = false
                    it.signOut()
                }
            },
            appVersion = desktopClientVersion(),
            deviceName = deviceName,
            onDismiss = { showSettings = false },
            onSyncThisDevice = live?.account?.let { it::syncThisDevice },
        )
    }
}

private fun desktopRowMenuGroups(smartId: String?, languageTag: String): List<List<TaskRowMenuAction>> = when (smartId) {
    RegistryDestinationIds.RECENTLY_DELETED -> listOf(
        listOf(
            TaskRowMenuAction(
                RegistryActionIds.TASK_RESTORE,
                actionTitle(RegistryActionIds.TASK_RESTORE, languageTag),
                icon = TaskMenuActionIcon.Restore,
            ),
            TaskRowMenuAction(
                RegistryActionIds.TASK_DELETE_PERMANENTLY,
                actionTitle(RegistryActionIds.TASK_DELETE_PERMANENTLY, languageTag),
                isDestructive = true,
                icon = TaskMenuActionIcon.Delete,
            ),
        ),
    )
    RegistryDestinationIds.LOGBOOK -> listOf(
        listOf(
            TaskRowMenuAction(
                RegistryActionIds.TASK_TOGGLE_COMPLETE,
                actionTitle(RegistryActionIds.TASK_RESTORE, languageTag),
                icon = TaskMenuActionIcon.Restore,
            ),
            TaskRowMenuAction(
                RegistryActionIds.TASK_DELETE,
                actionTitle(RegistryActionIds.TASK_DELETE, languageTag),
                isDestructive = true,
                icon = TaskMenuActionIcon.Delete,
            ),
        ),
    )
    else -> listOf(
        listOf(
            TaskRowMenuAction(
                RegistryActionIds.TASK_ACCEPT_REVIEW,
                actionTitle(RegistryActionIds.TASK_ACCEPT_REVIEW, languageTag),
                needsReview = true,
                icon = TaskMenuActionIcon.Check,
            ),
            TaskRowMenuAction(
                RegistryActionIds.TASK_KEEP_FADED,
                actionTitle(RegistryActionIds.TASK_KEEP_FADED, languageTag),
                needsFaded = true,
                icon = TaskMenuActionIcon.Check,
            ),
            TaskRowMenuAction(
                RegistryActionIds.TASK_LET_GO_FADED,
                actionTitle(RegistryActionIds.TASK_LET_GO_FADED, languageTag),
                isDestructive = true,
                needsFaded = true,
                icon = TaskMenuActionIcon.Cancel,
            ),
            TaskRowMenuAction(
                RegistryActionIds.TASK_TOGGLE_TODAY,
                actionTitle(RegistryActionIds.TASK_TOGGLE_TODAY, languageTag),
                icon = TaskMenuActionIcon.When,
            ),
            TaskRowMenuAction(
                RegistryActionIds.TASK_TOGGLE_STAR,
                actionTitle(RegistryActionIds.TASK_TOGGLE_STAR, languageTag),
                selectedTitle = RegistryCatalog.actionTitle(RegistryActionIds.TASK_TOGGLE_STAR, "removeTitle", languageTag)?.takeIf { it.isNotEmpty() },
                unselectedTitle = RegistryCatalog.actionTitle(RegistryActionIds.TASK_TOGGLE_STAR, "addTitle", languageTag)?.takeIf { it.isNotEmpty() },
                icon = TaskMenuActionIcon.Star,
            ),
            TaskRowMenuAction(
                RegistryActionIds.TASK_MOVE,
                actionTitle(RegistryActionIds.TASK_MOVE, languageTag),
                icon = TaskMenuActionIcon.Move,
            ),
        ),
        listOf(
            TaskRowMenuAction(
                RegistryActionIds.TASK_DUPLICATE,
                actionTitle(RegistryActionIds.TASK_DUPLICATE, languageTag),
                icon = TaskMenuActionIcon.Duplicate,
            ),
            TaskRowMenuAction(
                RegistryActionIds.TASK_CANCEL,
                actionTitle(RegistryActionIds.TASK_CANCEL, languageTag),
                icon = TaskMenuActionIcon.Cancel,
            ),
            TaskRowMenuAction(
                RegistryActionIds.TASK_DELETE,
                actionTitle(RegistryActionIds.TASK_DELETE, languageTag),
                isDestructive = true,
                icon = TaskMenuActionIcon.Delete,
            ),
        ),
    )
}

@Composable
private fun EditNameDialog(
    edit: NameEditor,
    busy: Boolean,
    error: String?,
    languageTag: String,
    onDismiss: () -> Unit,
    onSave: (String) -> Unit,
) {
    var title by remember(edit) { mutableStateOf(edit.initialValue) }
    val focus = remember(edit) { FocusRequester() }
    val canSave = !busy && title.isNotBlank() && title.trim() != edit.initialValue
    LaunchedEffect(edit) { focus.requestFocus() }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(edit.title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    enabled = !busy,
                    singleLine = true,
                    label = { Text(edit.fieldLabel) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .focusRequester(focus)
                        .onPreviewKeyEvent { event ->
                            if (event.type != KeyEventType.KeyDown || event.isCtrlPressed || event.isAltPressed || event.isMetaPressed) {
                                return@onPreviewKeyEvent false
                            }
                            when (event.key) {
                                Key.Enter -> if (canSave) { onSave(title); true } else false
                                Key.Escape -> if (!busy) { onDismiss(); true } else false
                                else -> false
                            }
                        },
                )
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            Button(enabled = canSave, onClick = { onSave(title) }) { Text(edit.confirmTitle) }
        },
        dismissButton = {
            TextButton(enabled = !busy, onClick = onDismiss) { Text(localized("Cancel", languageTag)) }
        },
    )
}

@Composable
private fun MoveTaskDialog(
    places: List<DesktopPlace>,
    busy: Boolean,
    error: String?,
    languageTag: String,
    onDismiss: () -> Unit,
    onMove: (DesktopLocation) -> Unit,
) {
    val inbox = DesktopPlace(
        DesktopLocation.Smart(RegistryDestinationIds.INBOX),
        RegistryCatalog.destinationTitle(RegistryDestinationIds.INBOX, languageTag).orEmpty(),
    )
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(actionTitle(RegistryActionIds.TASK_MOVE, languageTag)) },
        text = {
            Column {
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                LazyColumn(Modifier.heightIn(max = 320.dp)) {
                    items(listOf(inbox) + places, key = { it.location.key() }) { destination ->
                        ListItem(
                            headlineContent = { Text(destination.title) },
                            modifier = Modifier
                                .clickable(enabled = !busy) { onMove(destination.location) }
                                .padding(start = placeIndent(destination).dp),
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = !busy, onClick = onDismiss) { Text(localized("Cancel", languageTag)) }
        },
    )
}

private fun placeIndent(place: DesktopPlace): Int = when {
    place.location is DesktopLocation.Section -> 28
    place.areaId != null -> 14
    else -> 0
}

private fun emptyTitleFor(location: DesktopLocation, languageTag: String): String = when (location) {
    is DesktopLocation.Smart -> RegistryCatalog.destinationEmptyTitle(location.id, languageTag).orEmpty()
    is DesktopLocation.Area -> surfaceLabel(RegistryPlacesScreenIds.EMPTY_AREA_TASKS, "title", languageTag)
    is DesktopLocation.Project -> surfaceLabel(RegistryPlacesScreenIds.EMPTY_PROJECT_TASKS, "title", languageTag)
    is DesktopLocation.Section -> surfaceLabel(RegistryPlacesScreenIds.EMPTY_SECTION_TASKS, "title", languageTag)
}

private fun placeEditor(
    prompt: String,
    languageTag: String,
    initialValue: String = "",
    save: suspend (String) -> DesktopLocation?,
): NameEditor = NameEditor(
    title = surfaceLabel(prompt, "title", languageTag),
    fieldLabel = surfaceLabel(prompt, "placeholder", languageTag),
    confirmTitle = surfaceLabel(prompt, "confirmTitle", languageTag),
    initialValue = initialValue,
    save = save,
)

private fun surfaceLabel(id: String, field: String, languageTag: String): String =
    RegistryCatalog.surface(id)?.get(field).stringValue()?.let { localized(it, languageTag) }.orEmpty()

private fun actionTitle(id: String, languageTag: String): String =
    RegistryCatalog.actionTitle(id, languageTag = languageTag).orEmpty()

private fun localized(label: String, languageTag: String): String =
    RegistryCatalog.localizedString(label, languageTag) ?: label

/** A failure whose message is already registry text in the person's language. */
private class ShownFailure(message: String) : IllegalStateException(message)

/** The error line for a failed change: registry text only, never a raw exception message (#1222). */
private fun failureText(failure: Exception, languageTag: String): String = when (failure) {
    is ShownFailure -> failure.message.orEmpty()
    is IOException -> localized("Can't reach Septena. Check your connection and try again.", languageTag)
    else -> localized("Could not save changes.", languageTag)
}

/** The sync line after a manual sync (surfaces.json `desktopSync.sentOne` and `sentOther`). */
private fun sentStatus(count: Int, languageTag: String): String = when (count) {
    0 -> localized("Synced", languageTag)
    1 -> localized("1 change sent", languageTag)
    else -> localized("{count} changes sent", languageTag).replace("{count}", count.toString())
}

/** The Checked group title (registry `checklistProjects.checked`). */
private fun checklistChecked(languageTag: String): String {
    val raw = RegistryCatalog.surface(RegistrySurfaceIds.CHECKLIST_PROJECTS)?.fields?.get("checked").stringValue().orEmpty()
    return RegistryCatalog.localizedString(raw, languageTag) ?: raw
}
