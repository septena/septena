package app.septena.desktop

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalWindowInfo
import app.septena.transport.SupportDiagnostics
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
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import app.septena.ui.ChecklistSuggestion
import app.septena.ui.NotesProposalCard
import app.septena.ui.checklistAddTyped
import app.septena.core.AgentAccessCopy
import app.septena.core.Leave
import app.septena.core.LeaveCause
import app.septena.core.LevelOffer
import app.septena.core.ProjectShare
import app.septena.android.sync.SyncState
import app.septena.core.RegistryCatalog
import app.septena.core.TaskLeave
import app.septena.core.TaskLeaveEntry
import app.septena.core.TaskLeaveStore
import app.septena.core.TaskLeaveTracker
import app.septena.core.generated.RegistryCheckbox
import app.septena.core.generated.RegistryCompletionMotion
import app.septena.core.generated.RegistryLeaveMotion
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistryRemoteMomentMotion
import app.septena.core.generated.RegistrySymbolMotion
import app.septena.core.QuickFindSearch
import app.septena.core.QuickFindTarget
import app.septena.core.SystemDayClock
import app.septena.core.TaskRowItem
import app.septena.core.TaskSnapshot
import app.septena.core.TaskViewRules
import app.septena.core.TaskRecord
import app.septena.core.TaskRefRecord
import app.septena.core.asTaskRecord
import app.septena.core.formatUpcomingDayHeader
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryMovePicker
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryPlacesScreenIds
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistryTaskRowIds
import app.septena.core.stringValue
import app.septena.ui.CollapsibleTaskGroup
import app.septena.ui.noSectionTitle
import app.septena.ui.overdueRed
import app.septena.ui.registryThemeColors
import app.septena.ui.withRegistryAccent
import app.septena.ui.withRegistryInk
import app.septena.ui.withRegistrySurfaces
import app.septena.ui.CompletionMotionConfig
import app.septena.ui.LeaveMotionConfig
import app.septena.ui.RemoteMomentMotionConfig
import app.septena.ui.LocalCompletionMotion
import app.septena.ui.LocalMagicPlusColor
import app.septena.ui.LocalSymbolMotion
import app.septena.ui.LocalTaskReorderDrag
import app.septena.ui.SymbolMotionConfig
import app.septena.ui.TaskDragStackOverlay
import app.septena.ui.TaskLeaveMark
import app.septena.ui.TaskListItem
import app.septena.ui.TaskReorderDragState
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
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.map
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.window.ApplicationScope
import app.septena.store.SqlDelightTaskStore
import app.septena.transport.SeptenaAccessClient
import app.septena.transport.SeptenaAuthClient
import app.septena.transport.SeptenaBetaClient
import app.septena.transport.SeptenaCalendarClient
import app.septena.transport.SeptenaShareClient
import app.septena.transport.SeptenaSupportClient
import app.septena.transport.SeptenaTaskBackendClient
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.awt.Dimension
import java.awt.GraphicsEnvironment
import java.awt.event.WindowEvent
import java.awt.event.WindowFocusListener
import java.io.IOException
import java.nio.file.Files
import java.time.Instant
import java.time.LocalDate
import java.util.Locale
import javax.imageio.ImageIO

/** Starts the window on the in-process test server instead of the live account (SpikeSmoke, CI and demos). */
internal const val FIXTURE_FLAG = "--fixture"

fun main(args: Array<String>) {
    val receipts = runCatching { java.util.prefs.Preferences.userRoot().node("app/septena/agentReads") }.getOrNull()
    app.septena.ui.AgentReads.load = { id -> runCatching { receipts?.getLong(id, 0L) ?: 0L }.getOrDefault(0L) }
    app.septena.ui.AgentReads.save = { id, seq -> runCatching { receipts?.putLong(id, seq) }; Unit }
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
            val windowActivated = remember {
                MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
            }
            val updatePreferences: (DesktopPreferences) -> Unit = { next ->
                preferences = next
                scope.launch(Dispatchers.IO) { runCatching { prefsStore.save(next) } }
            }
            DesktopWindow(
                preferences = preferences,
                onExit = { exitApplication() },
                raise = inbox?.callbacks?.map { },
                onWindowActivated = { windowActivated.tryEmit(Unit) },
            ) { shortcutSignal, isDarkTheme, onBusyChange, onModalChange ->
                LiveDesktop(
                    host,
                    auth,
                    session,
                    shell,
                    inbox,
                    windowActivated,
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
                        DesktopSyncMode.Fixture(transport, workspace, openExternalUrl = host.system::openExternalUrl),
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

internal fun loadDesktopWindowIcon(): BitmapPainter? = runCatching {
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
    val width = minOf(1160, bounds.width - 24).coerceAtLeast(640)
    val height = minOf(740, bounds.height - 24).coerceAtLeast(480)
    width to height
}.getOrElse { 1160 to 720 }

/** The app window with the theme, the task row anatomy, icon, min size, and desktop shortcuts. */
@Composable
private fun ApplicationScope.DesktopWindow(
    preferences: DesktopPreferences,
    onExit: () -> Unit,
    /** Each value brings the window to the front: the browser handed the sign-in back. */
    raise: Flow<Unit>? = null,
    onWindowActivated: (() -> Unit)? = null,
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
    val menuState = remember { DesktopMenuState() }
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
        DesktopHelpMenuBar(menuState)
        if (onWindowActivated != null) {
            DisposableEffect(window, onWindowActivated) {
                var hadInitialFocus = false
                val listener = object : WindowFocusListener {
                    override fun windowGainedFocus(e: WindowEvent?) {
                        if (!hadInitialFocus) {
                            hadInitialFocus = true
                            return
                        }
                        onWindowActivated()
                    }
                    override fun windowLostFocus(e: WindowEvent?) = Unit
                }
                window.addWindowFocusListener(listener)
                onDispose { window.removeWindowFocusListener(listener) }
            }
        }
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
                .withRegistrySurfaces(isDark)
                .withRegistryAccent(registryThemeColors(isDark, preferences.accentId))
                .withRegistryInk(isDark)
                .copy(error = overdueRed(isDark)) // tokens.json overdueRed: the app's one soft red
        }
        // The plan brand (docs/PREMIUM_LANGUAGE.md): Persimmon under Colorful, the chosen fruit otherwise.
        val planBrand = remember(isDark, preferences.accentId) { DesktopPlanBrand.resolve(isDark, preferences.accentId) }
        val baseDensity = LocalDensity.current
        val scaledDensity = remember(baseDensity, preferences.textSizeStep) {
            Density(baseDensity.density, baseDensity.fontScale * preferences.textScaleFactor())
        }
        MaterialTheme(colorScheme = inkColors) {
            CompositionLocalProvider(
                LocalDensity provides scaledDensity,
                LocalTaskRowAnatomy provides taskRowAnatomy,
                LocalCompletionMotion provides completionMotion,
                LocalSymbolMotion provides symbolMotion,
                LocalDesktopPlanBrand provides planBrand,
                LocalDesktopMenuState provides menuState,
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
    windowActivated: Flow<Unit>,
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
    // True once the sign-in screen showed in this run: an account that opens after it signed in here, and the
    // first run treats it as a new sign-in. A saved session at launch skips the screen (#1533).
    var signedInThisRun by remember { mutableStateOf(false) }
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
            LaunchedEffect(Unit) {
                onModalChange(false)
                signedInThisRun = true
            }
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
            // A device that never ended the first run starts at the welcome (#1533). A failure line or a backup
            // offer needs the plain screen, so it never hides behind the welcome.
            var stage by remember { mutableStateOf(if (preferences.welcomeSeenAt == null) WelcomeStage.Welcome else WelcomeStage.Plain) }
            val shownStage = if (failure != null || backupOf != null) WelcomeStage.Plain else stage
            val welcomeStep = welcomeSignInStep(shownStage, languageTag)
            FirstRunTheme(isDarkTheme, enabled = shownStage != WelcomeStage.Plain) {
                if (shownStage == WelcomeStage.Welcome) {
                    DesktopWelcomeScreen(languageTag) { stage = it }
                } else {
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
                            heading = welcomeStep?.title,
                            subheading = welcomeStep?.body,
                            newAccount = shownStage == WelcomeStage.Create,
                            footer = { welcomeStep?.let { WelcomeSignInFooter(it, languageTag) { next -> stage = next } } },
                        ) { adopted -> scope.launch { shell.signedIn(adopted) } }
                    }
                }
            }
            if (current is ShellState.Switching) {
                AccountSwitchDialog(current.summary, languageTag) { answer -> scope.launch { shell.answerSwitch(answer) } }
            }
        }
        is ShellState.Open -> key(current.workspace) {
            val account = current.workspace
            val clientVersion = desktopClientVersion()
            val accessClient = remember(account) {
                SeptenaAccessClient(session, clientVersion, identity = host.identity)
            }
            val supportClient = remember(account) {
                SeptenaSupportClient(session, clientVersion)
            }
            val taskBackendClient = remember(account) {
                SeptenaTaskBackendClient(session, clientVersion)
            }
            val shareClient = remember(accessClient) {
                SeptenaShareClient(accessClient)
            }
            val tasks = remember(account, taskBackendClient) {
                DesktopTaskWorkspace(
                    store = account.store,
                    activeTasks = { account.withStore { it.activeTasks() } },
                    clock = account.clock,
                    identity = host.identity,
                    attachmentRoot = account.databasePath.parent.resolve("attachments"),
                    attachmentBackend = taskBackendClient,
                    importLedgerRoot = account.databasePath.parent.resolve("imports"),
                )
            }
            DesktopTasks(
                tasks,
                DesktopSyncMode.Live(
                    account = account,
                    signOut = { scope.launch { shell.signOut() } },
                    deleteAccount = { shell.deleteAccount { taskBackendClient.deleteAccount() } },
                    exportBackup = { format, now ->
                        shell.exportBackup(account.accountId, format, now, clientVersion)
                    },
                    accessClient = accessClient,
                    supportClient = supportClient,
                    taskBackendClient = taskBackendClient,
                    shareClient = shareClient,
                    openExternalUrl = host.system::openExternalUrl,
                    platformId = host.identity.platformId,
                ),
                shortcutSignal,
                isDarkTheme,
                preferences,
                onPreferencesChange,
                computerName() ?: host.identity.defaultDeviceName,
                onBusyChange,
                onModalChange,
                windowActivated = windowActivated,
            )
            DesktopFirstRunHost(
                workspace = tasks,
                account = account,
                accessClient = accessClient,
                platformId = host.identity.platformId,
                languageTag = languageTag,
                isDarkTheme = isDarkTheme,
                signedInThisRun = signedInThisRun,
                preferences = preferences,
                onPreferencesChange = onPreferencesChange,
                openUrl = DesktopAwtActions::openExternalUrl,
                copyToClipboard = DesktopAwtActions::copyToClipboard,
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
    class Fixture(
        val transport: FixtureTransport,
        val workspace: SpikeWorkspace,
        val openExternalUrl: (String) -> Unit = DesktopAwtActions::openExternalUrl,
    ) : DesktopSyncMode

    /** [signOut] is Sign Out, and the re-approval a sync that needs sign-in (401) asks for. */
    class Live(
        val account: AccountWorkspace,
        val signOut: () -> Unit,
        /** Delete Account: the server call, then this device's data. Throws when the server did not confirm. */
        val deleteAccount: suspend () -> Unit,
        val exportBackup: suspend (BackupFormat, Instant) -> String?,
        val accessClient: SeptenaAccessClient,
        val supportClient: SeptenaSupportClient,
        val taskBackendClient: SeptenaTaskBackendClient,
        val shareClient: SeptenaShareClient = SeptenaShareClient(accessClient),
        val calendarClient: SeptenaCalendarClient = SeptenaCalendarClient(accessClient),
        val openExternalUrl: (String) -> Unit = DesktopAwtActions::openExternalUrl,
        /** The platform id the beta read names (`windows` or `linux`). */
        val platformId: String = RegistryPlatformIds.WINDOWS,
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
    /** Checklist add-field suggestions for the typed text (#896); null when the field has none. */
    val suggest: (suspend (String) -> List<ChecklistSuggestion>?)? = null,
    val save: suspend (String) -> DesktopLocation?,
)

internal data class OpenTaskEditorState(
    val task: TaskRecord,
    val conversation: DesktopConversation,
    val checklistItems: List<DesktopChecklistItem>,
    val availableTags: List<DesktopTag>,
    val references: List<TaskRefRecord>,
    val liveTaskIds: Set<String>,
    val projectShare: ProjectShare?,
    val attachments: List<DesktopAttachmentItem>,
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
    windowActivated: Flow<Unit>? = null,
) {
    // One picture of the window for Contact Support and beta feedback (docs/SUPPORT_SPEC.md §11.1).
    val capture = rememberDesktopWindowCapture()
    CompositionLocalProvider(LocalDesktopWindowCapture provides capture) {
        DesktopTasksContent(
            workspace, mode, shortcutSignal, isDarkTheme, preferences, onPreferencesChange,
            deviceName, onBusyChange, onModalChange, windowActivated,
        )
    }
}

@Stable
private class DesktopTasksModalState {
    var editor by mutableStateOf<NameEditor?>(null)
    var editingTask by mutableStateOf<OpenTaskEditorState?>(null)
    /** Task currently expanded inline in the list (`TaskPageDepths.INLINE`, ADR 0029, #1524). */
    var inlineTask by mutableStateOf<OpenTaskEditorState?>(null)
    /** True when Send Back opened the task page so the Send Back prompt opens immediately. */
    var openSendBackInitially by mutableStateOf(false)
    /** The one row a mouse click selected: double-click/Return opens it, and an open wide pane follows it (#1414, #1523). */
    var focusedTaskId by mutableStateOf<String?>(null)
    var taskPageHostMode by mutableStateOf(DesktopTaskPageHostMode.Pane)
    /** True while a secondary modal dialog opened from the task page (Waiting, Assign, Reschedule) is active. */
    var taskSubDialogOpen by mutableStateOf(false)
    val textFlushHolder = DesktopTaskTextFlushHolder()
    val inlineFlushHolder = DesktopTaskTextFlushHolder()
    val taskPageMutex = Mutex()
    var openTaskSeq: Long = 0L
    var inlineTaskSeq: Long = 0L
    /** Ctrl+Shift+C opened the editor: its checklist new-step field takes focus once (#1481). */
    var focusChecklistAdd by mutableStateOf(false)
    var openEditorPanel by mutableStateOf<String?>(null)
    var movingTask by mutableStateOf<String?>(null)
    var batchMoving by mutableStateOf<Set<String>?>(null)
    var quickFind by mutableStateOf<QuickFindSearch?>(null)
    var showSettings by mutableStateOf(false)
    /** The Settings page a starter task's button opened (#938), or null. */
    var settingsPage by mutableStateOf<String?>(null)
    var showShortcuts by mutableStateOf(false)
    var showFadeSweep by mutableStateOf(false)
    var stopNoteSessionId by mutableStateOf<String?>(null)
    /** After Done: the id of the next open task on Today, or null for the empty line. */
    var doAfterDone by mutableStateOf<DesktopDoAfterDonePanel?>(null)
    var doLaterFor by mutableStateOf<DesktopDoState?>(null)
    var showNewProjectDialog by mutableStateOf(false)
    var newProjectInitialAreaId by mutableStateOf<String?>(null)
    var newProjectInitialChecklistMode by mutableStateOf<String?>(null)
    var editingPlaceNotes by mutableStateOf<DesktopLocation?>(null)
    var movingProjectId by mutableStateOf<String?>(null)
    var deletingPlace by mutableStateOf<Pair<DesktopLocation, DesktopDeletePrompt>?>(null)
    var sharingProjectId by mutableStateOf<String?>(null)
    var showJoinShareDialog by mutableStateOf(false)
    var assigningTaskId by mutableStateOf<String?>(null)
    var planSheetRequest by mutableStateOf<Pair<String?, DesktopPlanTier?>?>(null)
    var sidebarMenuFor by mutableStateOf<DesktopLocation?>(null)
    var headerPlaceMenuOpen by mutableStateOf(false)
    var betaOpenRequest by mutableStateOf(0)
    var betaFormOpen by mutableStateOf(false)

    fun isAnyBlockingDialogOpen(): Boolean =
        editor != null ||
            (editingTask != null && (taskPageHostMode == DesktopTaskPageHostMode.Dialog || taskSubDialogOpen)) ||
            movingTask != null ||
            batchMoving != null ||
            quickFind != null ||
            showSettings ||
            showShortcuts ||
            showFadeSweep ||
            stopNoteSessionId != null ||
            showNewProjectDialog ||
            editingPlaceNotes != null ||
            movingProjectId != null ||
            deletingPlace != null ||
            sharingProjectId != null ||
            showJoinShareDialog ||
            assigningTaskId != null ||
            planSheetRequest != null

    fun isAnyOpen(doFullHere: Boolean): Boolean =
        doFullHere || betaFormOpen || doAfterDone != null || doLaterFor != null || isAnyBlockingDialogOpen()
}

private interface DesktopWorkRunner {
    fun <T> run(
        action: suspend () -> T,
        refresh: Boolean = true,
        writes: Boolean = refresh,
        onSuccess: (T) -> Unit = {},
    )
}

private class DesktopTasksActions(
    val work: DesktopWorkRunner,
    val loadEditorState: suspend (String) -> OpenTaskEditorState,
    val openEditor: (NameEditor) -> Unit,
    val openTask: (String, QuickFindTarget.Task?) -> Unit,
    val openTaskSendBack: (String) -> Unit,
    val openInlineTask: (String) -> Unit,
    val closeInlineTask: () -> Unit,
    val closeTaskPage: () -> Unit,
    val commitTaskText: (DesktopPendingTaskText) -> Unit,
    val applyTaskEdit: (TaskRecord, DesktopTaskEdit, () -> Unit) -> Unit,
    val openQuickFind: () -> Unit,
    val openNewTaskEditor: () -> Unit,
    val openPlaceRename: (DesktopLocation) -> Unit,
    val openPlaceDelete: (DesktopLocation) -> Unit,
    val taskExtras: (
        state: OpenTaskEditorState,
        focusAdd: Boolean,
        onAddFocused: () -> Unit,
        openPanel: String?,
        onPanelOpened: () -> Unit,
        onRefreshed: (OpenTaskEditorState) -> Unit,
    ) -> DesktopTaskExtras,
    val handleTaskAction: (id: String, action: String, refreshOpenEditor: Boolean) -> Unit,
    val handleBatchAction: (ids: Set<String>, action: String) -> Unit,
    val answerLevelOffer: (LevelOffer, Boolean) -> Unit,
    val onStatusChange: (String) -> Unit,
    val onErrorClear: () -> Unit,
    val onDestinationChange: (DesktopLocation) -> Unit,
    val onDoingChange: (DesktopDoState?) -> Unit,
    val onFullDoSessionChange: (String?) -> Unit,
    val onDoDetailsChange: (OpenTaskEditorState?) -> Unit,
    val onToggleOnline: () -> Unit,
    val supportDiagnostics: () -> SupportDiagnostics,
)

@Composable
private fun DesktopTasksContent(
    workspace: DesktopTaskWorkspace,
    mode: DesktopSyncMode,
    shortcutSignal: Pair<Int, DesktopShortcut>?,
    isDarkTheme: Boolean,
    preferences: DesktopPreferences,
    onPreferencesChange: (DesktopPreferences) -> Unit,
    deviceName: String,
    onBusyChange: (Boolean) -> Unit,
    onModalChange: (Boolean) -> Unit,
    windowActivated: Flow<Unit>? = null,
) {
    val scope = rememberCoroutineScope()
    val languageTag = remember { Locale.getDefault().toLanguageTag() }
    val today = DesktopLocation.Smart(RegistryDestinationIds.TODAY)
    var destination by remember { mutableStateOf<DesktopLocation>(today) }
    var lists by remember { mutableStateOf(DesktopTaskLists()) }
    val modals = remember { DesktopTasksModalState() }
    LaunchedEffect(modals.showSettings) { if (!modals.showSettings) modals.settingsPage = null }
    var doing by remember { mutableStateOf<DesktopDoState?>(null) }
    // The Do this window shows in full (docs/DO_SPEC.md §4). Local state, never synced; it is kept
    // across a restart, as web keeps it in localStorage.
    val fullDoSessionStore = remember { DesktopDoFullSessionStore() }
    var fullDoSession by remember { mutableStateOf(fullDoSessionStore.read()) }
    var doScreenData by remember { mutableStateOf<DesktopDoScreenData?>(null) }
    /** The task page state behind the Do screen's Details (#1509): the editor's own reads. */
    var doDetails by remember { mutableStateOf<OpenTaskEditorState?>(null) }
    val selectionController = remember { DesktopSelectionController() }
    val selectedIds by selectionController.selectedIds.collectAsState()
    // The sync line reads the registry (surfaces.json `desktopSync`, settings `syncStatus`, #1222).
    val savedStatus = localized("Saved on this device", languageTag)
    var status by remember { mutableStateOf(localized("Syncing…", languageTag)) }
    var error by remember { mutableStateOf<String?>(null) }
    var online by remember { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    var loaded by remember { mutableStateOf(false) }
    val undo by workspace.undoState.collectAsState()
    val live = mode as? DesktopSyncMode.Live
    val openExternalUrl = live?.openExternalUrl ?: (mode as DesktopSyncMode.Fixture).openExternalUrl
    val planModel = remember(live?.accessClient) { live?.accessClient?.let(::DesktopPlanModel) }
    val calendarModel = remember(live?.calendarClient) { live?.calendarClient?.let(::DesktopCalendarModel) }
    var calendarNowMillis by remember { mutableStateOf(System.currentTimeMillis()) }
    var currentToday by remember { mutableStateOf(workspace.today()) }
    // Beta feedback (spec §11.2): a tester has the floating button, the Settings ▸ Beta rows and Ctrl+Alt+F.
    val betaModel = remember(live?.accessClient) {
        live?.let { DesktopBetaModel(SeptenaBetaClient(it.accessClient), it.platformId) }
    }
    val betaStatus = betaModel?.state?.collectAsState()
    val betaMember = betaStatus?.value != null
    val supportKey = remember(live?.supportClient) { generateDesktopSupportKey() }
    LaunchedEffect(betaModel) { betaModel?.refresh() }
    val windowInfo = LocalWindowInfo.current
    // The live account's sync (Android `SyncController`): its state for the sync line and notices, and a
    // version that moves after every sync and local write, so pulled changes show without a click.
    val liveSync = live?.account?.syncState?.collectAsState()
    val liveData = live?.account?.sync?.dataVersion?.collectAsState()
    val refusedWrite = live?.account?.sync?.refusedWrite?.collectAsState()
    // The completion settle and the leave motion (docs/TASK_LEAVE_MOTION_SPEC.md): rows that left the
    // list since the last draw stay pinned at their slot while they leave.
    val leaveStore = remember { TaskLeaveStore(scope) }
    val leaveState by leaveStore.state.collectAsState()
    val leaveTracker = remember { TaskLeaveTracker<TaskListItem>(TaskListItem::id) }
    var shown by remember { mutableStateOf<Pair<DesktopLocation, List<List<TaskListItem>>>?>(null) }

    val doFullHere = doing?.let { !it.isStale && it.sessionId == fullDoSession } == true
    val anyModalOpen = modals.isAnyOpen(doFullHere)
    LaunchedEffect(anyModalOpen) { onModalChange(anyModalOpen) }

    // What Contact Support sends with diagnostics (spec §11.3). The desktop keeps no app log, so `appLog` stays empty.
    fun supportDiagnostics(): SupportDiagnostics = desktopSupportDiagnostics(
        platformId = live?.platformId ?: RegistryPlatformIds.WINDOWS,
        appVersion = desktopClientVersion(),
        signedIn = live != null,
        syncState = liveSync?.value,
        screen = when (val place = destination) {
            is DesktopLocation.Smart -> place.id
            is DesktopLocation.Area -> "area"
            is DesktopLocation.Project -> "project"
            is DesktopLocation.Section -> "section"
        },
        openTaskId = modals.editingTask?.task?.id,
        isDark = isDarkTheme,
        windowSize = windowInfo.containerSize.let { "${it.width}x${it.height}px" },
        pendingWrites = runCatching { (workspace.taskStore as? SqlDelightTaskStore)?.outboxCount()?.toLong() }.getOrNull(),
        online = online,
    )

    // Help ▸ Send Beta Feedback… (registry action app.betaFeedback): the window's menu bar shows it to a tester.
    val menuState = LocalDesktopMenuState.current
    val canOpenBeta by rememberUpdatedState(loaded && !busy && !anyModalOpen)
    DisposableEffect(menuState, betaMember) {
        menuState?.betaFeedback = if (betaMember) {
            { if (canOpenBeta) modals.betaOpenRequest++ }
        } else null
        onDispose { menuState?.betaFeedback = null }
    }

    suspend fun loadEditorState(id: String): OpenTaskEditorState {
        val task = workspace.task(id)?.takeIf { it.deletedAt == null }
            ?: throw ShownFailure(localized("Task is no longer available.", languageTag))
        val projectId = task.fields[RegistryEntityFields.Task.PROJECT].stringValue()
        return OpenTaskEditorState(
            task = task.asTaskRecord(),
            conversation = workspace.conversation(id),
            checklistItems = workspace.checklistItems(id),
            availableTags = workspace.tags(),
            references = workspace.references(id),
            liveTaskIds = workspace.liveTaskIds(),
            projectShare = projectId?.let { workspace.projectShare(it) },
            attachments = workspace.attachments(id),
        )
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
        val openTaskId = modals.editingTask?.task?.id
        val inlineTaskId = modals.inlineTask?.task?.id
        scope.launch {
            try {
                val (result, refreshed) = withContext(Dispatchers.IO) {
                    val result = action()
                    if (writes) live?.account?.noteLocalChange()
                    val failedRuns = live?.account?.agentRuns?.failedRunsByTask().orEmpty()
                    val payload = if (refresh) {
                        val openState = openTaskId?.let { id -> runCatching { loadEditorState(id) }.getOrNull() }
                        val inlineState = inlineTaskId?.let { id ->
                            if (id == openTaskId) openState else runCatching { loadEditorState(id) }.getOrNull()
                        }
                        Pair(
                            workspace.lists(languageTag, failedRuns) to workspace.resolveDo(),
                            openState to inlineState,
                        )
                    } else null
                    result to payload
                }
                if (refreshed != null) {
                    val (rows, currentDo) = refreshed.first
                    val (refreshedEditor, refreshedInline) = refreshed.second
                    lists = rows
                    doing = currentDo
                    selectionController.retain(rows.snapshotsById.keys)
                    if (modals.focusedTaskId !in rows.snapshotsById.keys) modals.focusedTaskId = null
                    if (openTaskId != null && modals.editingTask?.task?.id == openTaskId) {
                        modals.editingTask = refreshedEditor
                    }
                    if (inlineTaskId != null && modals.inlineTask?.task?.id == inlineTaskId) {
                        modals.inlineTask = refreshedInline
                    }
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
        modals.editor = value
    }

    fun commitTaskText(pending: DesktopPendingTaskText) {
        if (pending.title == null && pending.notes == null) return
        scope.launch {
            try {
                val refreshed = modals.taskPageMutex.withLock {
                    withContext(Dispatchers.IO) {
                        pending.title?.let { workspace.saveTitle(pending.taskId, it) }
                        pending.notes?.let { workspace.saveNotes(pending.taskId, it, pending.baseNotes) }
                        live?.account?.noteLocalChange()
                        val failedRuns = live?.account?.agentRuns?.failedRunsByTask().orEmpty()
                        val rows = workspace.lists(languageTag, failedRuns)
                        val currentDo = workspace.resolveDo()
                        val openId = modals.editingTask?.task?.id
                        val inlineId = modals.inlineTask?.task?.id
                        val openState = openId?.let { id -> runCatching { loadEditorState(id) }.getOrNull() }
                        val inlineState = inlineId?.let { id ->
                            if (id == openId) openState else runCatching { loadEditorState(id) }.getOrNull()
                        }
                        Triple(rows, currentDo, Pair(openId to openState, inlineId to inlineState))
                    }
                }
                lists = refreshed.first
                doing = refreshed.second
                val (openPair, inlinePair) = refreshed.third
                val (openId, openState) = openPair
                val (inlineId, inlineState) = inlinePair
                if (openId != null && modals.editingTask?.task?.id == openId) {
                    modals.editingTask = openState
                }
                if (inlineId != null && modals.inlineTask?.task?.id == inlineId) {
                    modals.inlineTask = inlineState
                }
                status = savedStatus
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                error = failureText(failure, languageTag)
            }
        }
    }

    fun closeTaskPage() {
        val pending = modals.textFlushHolder.claim()
        modals.editingTask = null
        modals.openSendBackInitially = false
        modals.taskSubDialogOpen = false
        if (pending != null) commitTaskText(pending)
    }

    fun closeInlineTask() {
        val pending = modals.inlineFlushHolder.claim()
        modals.inlineTask = null
        if (pending != null) commitTaskText(pending)
    }

    fun openInlineTask(id: String) {
        if (modals.inlineTask?.task?.id == id) {
            closeInlineTask()
            return
        }
        val pendingInline = modals.inlineFlushHolder.claim()
        modals.focusedTaskId = id
        val seq = ++modals.inlineTaskSeq
        error = null
        scope.launch {
            try {
                val (selected, refreshed) = modals.taskPageMutex.withLock {
                    withContext(Dispatchers.IO) {
                        var payload: Pair<DesktopTaskLists, DesktopDoState?>? = null
                        if (pendingInline != null && (pendingInline.title != null || pendingInline.notes != null)) {
                            pendingInline.title?.let { workspace.saveTitle(pendingInline.taskId, it) }
                            pendingInline.notes?.let { workspace.saveNotes(pendingInline.taskId, it, pendingInline.baseNotes) }
                            live?.account?.noteLocalChange()
                            val failedRuns = live?.account?.agentRuns?.failedRunsByTask().orEmpty()
                            payload = workspace.lists(languageTag, failedRuns) to workspace.resolveDo()
                        }
                        loadEditorState(id) to payload
                    }
                }
                if (refreshed != null) {
                    lists = refreshed.first
                    doing = refreshed.second
                    status = savedStatus
                }
                if (modals.inlineTaskSeq == seq) {
                    modals.inlineTask = selected
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                if (modals.inlineTaskSeq == seq) error = failureText(failure, languageTag)
            }
        }
    }

    fun openTask(id: String, hit: QuickFindTarget.Task? = null, sendBack: Boolean = false) {
        // Opening the full page folds and flushes any open inline editor first (docs/TASK_PAGE_SPEC.md §2).
        val pendingInline = modals.inlineFlushHolder.claim()
        modals.inlineTask = null
        val pending = modals.textFlushHolder.claim()
        modals.focusedTaskId = id
        modals.openSendBackInitially = sendBack
        val seq = ++modals.openTaskSeq
        error = null
        scope.launch {
            try {
                val (selected, refreshed) = modals.taskPageMutex.withLock {
                    withContext(Dispatchers.IO) {
                        var payload: Pair<DesktopTaskLists, DesktopDoState?>? = null
                        val flushes = listOfNotNull(pendingInline, pending)
                            .filter { it.title != null || it.notes != null }
                        if (flushes.isNotEmpty()) {
                            for (item in flushes) {
                                item.title?.let { workspace.saveTitle(item.taskId, it) }
                                item.notes?.let { workspace.saveNotes(item.taskId, it, item.baseNotes) }
                            }
                            live?.account?.noteLocalChange()
                            val failedRuns = live?.account?.agentRuns?.failedRunsByTask().orEmpty()
                            payload = workspace.lists(languageTag, failedRuns) to workspace.resolveDo()
                        }
                        loadEditorState(id) to payload
                    }
                }
                if (refreshed != null) {
                    lists = refreshed.first
                    doing = refreshed.second
                    status = savedStatus
                }
                if (modals.openTaskSeq == seq) {
                    hit?.let { target -> quickFindTaskLocation(target, selected.task, lists)?.let { destination = it } }
                    modals.editingTask = selected
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                if (modals.openTaskSeq == seq) error = failureText(failure, languageTag)
            }
        }
    }

    fun toggleTaskInfo(fallbackTaskId: String? = null) {
        if (!loaded || busy) return
        val nextId = toggleDesktopTaskPageInfo(
            openTaskId = modals.editingTask?.task?.id,
            selectedTaskId = fallbackTaskId ?: selectedIds.singleOrNull() ?: modals.inlineTask?.task?.id ?: modals.focusedTaskId,
        )
        if (nextId == null) {
            if (modals.editingTask != null) closeTaskPage()
        } else if (destination != DesktopLocation.Smart(RegistryDestinationIds.RECENTLY_DELETED)) {
            openTask(nextId)
        }
    }

    fun applyTaskEdit(task: TaskRecord, change: DesktopTaskEdit, done: () -> Unit) {
        leaveStore.noteLocal(listOf(task.id))
        work({
            when (change) {
                is DesktopTaskEdit.Text -> workspace.saveText(task, change.title, change.notes)
                is DesktopTaskEdit.When -> workspace.setWhen(task.id, change.day, change.mode)
                is DesktopTaskEdit.Deadline -> workspace.setDeadline(task.id, change.day)
                is DesktopTaskEdit.Repeat -> workspace.setRepeat(task.id, change.rule, change.paused)
                is DesktopTaskEdit.Conversation -> workspace.changeConversation(task.id, change.edit)
            }
            loadEditorState(task.id)
        }) { updated ->
            if (modals.editingTask?.task?.id == task.id) modals.editingTask = updated
            if (modals.inlineTask?.task?.id == task.id) modals.inlineTask = updated
            status = savedStatus
            done()
        }
    }

    fun openQuickFind() {
        if (!loaded || modals.isAnyBlockingDialogOpen()) return
        work({ workspace.quickFindSnapshot() }, refresh = false) { modals.quickFind = it }
    }

    val levelOffers by (live?.account?.levelOffers?.offers ?: remember { MutableStateFlow(emptyList()) }).collectAsState()
    val agentRuns by (live?.account?.agentRuns?.runs ?: remember { MutableStateFlow(emptyList()) }).collectAsState()

    /** Allow or Not now on a level offer (ADR 0098). The server decides; the row leaves when it answered. */
    fun answerLevelOffer(offer: LevelOffer, allow: Boolean) {
        val session = live ?: return
        work({ session.accessClient.answerLevelOffer(offer, allow) }, refresh = false) { saved ->
            session.account.levelOffers.answered(offer.id)
            session.account.sync.requestSync()
            if (allow && !saved) status = AgentAccessCopy.load(languageTag).offer.ended
        }
    }

    /** Retries a failed agent start (`POST /v1/tasks/:id/runs/:runId/retry`, #1914). */
    fun retryAgentRun(taskId: String, runId: String? = null) {
        val session = live ?: return
        val targetRunId = runId ?: session.account.agentRuns.latestFailedRun(taskId)?.id ?: return
        val runsCopy = AgentAccessCopy.load(languageTag).runs
        work({ session.accessClient.retryAgentRun(taskId, targetRunId) }, refresh = false) { result ->
            when (result) {
                is app.septena.transport.SeptenaAccessClient.AgentRunRetryResult.Ok -> {
                    session.account.agentRuns.upsert(result.run)
                    status = runsCopy.retrying
                    session.account.sync.requestSync()
                }
                app.septena.transport.SeptenaAccessClient.AgentRunRetryResult.Paused ->
                    status = runsCopy.paused
                app.septena.transport.SeptenaAccessClient.AgentRunRetryResult.Stopped ->
                    status = runsCopy.stopped
                app.septena.transport.SeptenaAccessClient.AgentRunRetryResult.Stale ->
                    session.account.sync.requestSync()
            }
        }
    }

    // The desktop sidebar always lists every destination, so Review stays when a level offer is its only row (REVIEW_SPEC §2.3).
    val sidebarDestinations = desktopDestinations
    LaunchedEffect(live?.account, languageTag) {
        val account = live?.account ?: return@LaunchedEffect
        val title = RegistryCatalog.destinationTitle(RegistryDestinationIds.REVIEW, languageTag).orEmpty()
        var tray: java.awt.TrayIcon? = null
        try {
            account.reviewAlerts.collect { alert ->
                status = listOf(title, alert.title).filter(String::isNotBlank).joinToString(" · ")
                runCatching {
                    if (java.awt.SystemTray.isSupported()) {
                        val icon = tray ?: DesktopHost::class.java.getResourceAsStream("/app-icon.png")?.use {
                            java.awt.TrayIcon(ImageIO.read(it), title).also { icon ->
                                icon.isImageAutoSize = true
                                icon.addActionListener {
                                    scope.launch { destination = DesktopLocation.Smart(RegistryDestinationIds.REVIEW) }
                                }
                                java.awt.SystemTray.getSystemTray().add(icon)
                                tray = icon
                            }
                        }
                        icon?.displayMessage(title, alert.title, java.awt.TrayIcon.MessageType.INFO)
                    }
                }
            }
        } finally {
            tray?.let { java.awt.SystemTray.getSystemTray().remove(it) }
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
    val isUpcoming = smart?.id == RegistryDestinationIds.UPCOMING
    val newTaskTitle = actionTitle(RegistryActionIds.APP_NEW_TASK, languageTag)
    val canAdd = loaded && (place != null || smart?.let { RegistryCatalog.destinationSupportsInlineCreate(it.id) } == true)

    fun openNewTaskEditor() {
        if (!canAdd || busy) return
        val target = destination
        openEditor(NameEditor(
            newTaskTitle,
            localized("Title", languageTag),
            localized("Add", languageTag),
            suggest = { typed -> workspace.checklistSuggestions(target, typed, languageTag) },
        ) { title ->
            workspace.add(title, target)
            null
        })
    }

    fun openPlaceDelete(target: DesktopLocation) {
        val prompt = when (target) {
            is DesktopLocation.Area -> {
                val areaTitle = lists.places.place(target)?.title.orEmpty()
                val projectsInArea = lists.places.projects.filter { it.areaId == target.id }
                val projectIds = projectsInArea.mapTo(HashSet()) { (it.location as DesktopLocation.Project).id }
                val taskCount = lists.snapshotsById.values.count {
                    it.deletedAt == null && !it.isHeading && it.status == RegistryEntityEnums.TaskStatus.OPEN &&
                        (it.area == target.id || it.project in projectIds)
                }
                DesktopPlaceActions.deleteAreaPrompt(areaTitle, projectsInArea.size, taskCount, languageTag)
            }
            is DesktopLocation.Project -> {
                val projTitle = lists.places.place(target)?.title.orEmpty()
                val taskCount = lists.snapshotsById.values.count {
                    it.deletedAt == null && !it.isHeading && it.status == RegistryEntityEnums.TaskStatus.OPEN &&
                        it.project == target.id
                }
                DesktopPlaceActions.deleteProjectPrompt(projTitle, taskCount, languageTag)
            }
            is DesktopLocation.Section -> DesktopPlaceActions.deleteSectionPrompt(languageTag)
            is DesktopLocation.Smart -> return
        }
        modals.deletingPlace = target to prompt
    }

    fun openPlaceRename(target: DesktopLocation) {
        val currentTitle = lists.places.place(target)?.title.orEmpty()
        val prompt = when (target) {
            is DesktopLocation.Area -> RegistryPromptIds.RENAME_AREA
            is DesktopLocation.Project -> RegistryPromptIds.RENAME_PROJECT
            is DesktopLocation.Section -> RegistryPromptIds.RENAME_SECTION
            is DesktopLocation.Smart -> return
        }
        openEditor(placeEditor(prompt, languageTag, currentTitle) { title ->
            workspace.renamePlace(target, title)
            null
        })
    }

    /**
     * The task page's handlers for one open task: the editor and the Do screen's Details share them
     * (docs/DO_SPEC.md §4, #1509). [onRefreshed] gets the task read again after each write.
     */
    fun taskExtras(
        state: OpenTaskEditorState,
        focusAdd: Boolean = false,
        onAddFocused: () -> Unit = {},
        openPanel: String? = null,
        onPanelOpened: () -> Unit = {},
        onRefreshed: (OpenTaskEditorState) -> Unit,
    ): DesktopTaskExtras {
        val task = state.task
        return DesktopTaskExtras(
            focusChecklistAdd = focusAdd,
            onChecklistAddFocused = onAddFocused,
            openPanel = openPanel,
            onPanelOpened = onPanelOpened,
            agentRuns = agentRuns.filter { it.taskId == task.id },
            onRetryAgentRun = { runId -> retryAgentRun(task.id, runId) },
            checklistItems = state.checklistItems,
            onAddChecklistItem = { itemTitle ->
                work({
                    workspace.addChecklistItem(task.id, itemTitle)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            onToggleChecklistItem = { itemId, checked ->
                work({
                    workspace.toggleChecklistItem(itemId, checked)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            onRenameChecklistItem = { itemId, itemTitle ->
                work({
                    workspace.renameChecklistItem(itemId, itemTitle)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            onDeleteChecklistItem = { itemId ->
                work({
                    workspace.deleteChecklistItem(itemId)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            availableTags = state.availableTags,
            onToggleTag = { tagId, selected ->
                work({
                    workspace.toggleTag(task.id, tagId, selected)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            onCreateAndAssignTag = { rawName ->
                work({
                    workspace.createAndAssignTag(task.id, rawName)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            onSetTimeSlot = { startTime, durationMinutes, timeZone ->
                work({
                    workspace.setTimeSlot(task.id, startTime, durationMinutes, timeZone)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            onSetReminder = { reminderAt, reminderMode ->
                work({
                    workspace.setReminder(task.id, reminderAt, reminderMode)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            listLabel = desktopTaskListLabel(task, lists.places, languageTag),
            onMoveTask = {
                if (!busy) {
                    error = null
                    modals.movingTask = task.id
                }
            },
            onSetWaiting = { name, checkBackDay ->
                leaveStore.noteLocal(listOf(task.id))
                work({
                    workspace.setWaiting(task.id, name, checkBackDay)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            onGotItBack = {
                leaveStore.noteLocal(listOf(task.id))
                work({
                    workspace.gotItBack(task.id)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            references = state.references,
            liveTaskIds = state.liveTaskIds,
            onAddReference = { input ->
                val (res, updated) = withContext(Dispatchers.IO) {
                    val res = workspace.addReference(task.id, input)
                    if (res is app.septena.core.TaskRefAddResult.Added) {
                        live?.account?.noteLocalChange()
                        val failedRuns = live?.account?.agentRuns?.failedRunsByTask().orEmpty()
                        res to (workspace.lists(languageTag, failedRuns) to loadEditorState(task.id))
                    } else {
                        res to null
                    }
                }
                if (updated != null) {
                    lists = updated.first
                    onRefreshed(updated.second)
                    status = savedStatus
                }
                res
            },
            onRemoveReference = { refId ->
                work({
                    workspace.removeReference(refId)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            onOpenUrl = openExternalUrl,
            onOpenTask = { refTaskId -> openTask(refTaskId) },
            onCopyText = { text -> DesktopAwtActions.copyToClipboard(text) },
            loadHistory = live?.let { l ->
                { tid -> loadTaskHistory(l.taskBackendClient, workspace.taskStore, tid) }
            },
            projectShare = state.projectShare,
            onAssignMember = { memberId ->
                work({
                    workspace.assignTask(task.id, memberId)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            attachments = state.attachments,
            fileSyncInPlan = planModel?.let { model ->
                if (model.plan == null) null else model.isPlusOrHigher || (model.attachmentsGb ?: 0.0) > 0.0
            },
            onAttachFile = { path ->
                work({
                    workspace.attachFile(task.id, path)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            onOpenAttachment = { item ->
                val path = withContext(Dispatchers.IO) { workspace.openAttachment(item.record) }
                DesktopAwtActions.openFile(path)
            },
            onDownloadAttachment = { item, destinationPath ->
                withContext(Dispatchers.IO) { workspace.downloadAttachment(item.record, destinationPath) }
                status = savedStatus
            },
            onRemoveAttachment = { item ->
                work({
                    workspace.removeAttachment(item.record)
                    loadEditorState(task.id)
                }) { refreshed ->
                    onRefreshed(refreshed)
                    status = savedStatus
                }
            },
            onLoadReviewImage = workspace::loadReviewImage,
            onOpenReviewImage = { id ->
                scope.launch { workspace.openReviewImage(id) }
            },
            onOpenPlanUpsell = { upsellId ->
                modals.planSheetRequest = upsellId to DesktopPlanRegistry.recommendedTier(upsellId, planModel?.plan)
            },
            onOpenSettingsPage = { page ->
                modals.settingsPage = page
                modals.showSettings = true
            },
        )
    }

    fun handleTaskAction(id: String, action: String, refreshOpenEditor: Boolean = false) {
        if (busy) return
        when (action) {
            RegistryActionIds.TASK_OPEN -> {
                if (smart?.id != RegistryDestinationIds.RECENTLY_DELETED) openTask(id)
            }
            RegistryActionIds.TASK_TOGGLE_INFO -> {
                toggleTaskInfo(id)
            }
            app.septena.core.AgentRun.RETRY_ACTION_ID -> {
                retryAgentRun(id)
            }
            RegistryActionIds.TASK_DO -> {
                work({ workspace.beginDo(id) }) { started ->
                    if (started != null) {
                        doing = started
                        // A start shows the Do screen here (docs/DO_SPEC.md §4).
                        if (!started.isStale) fullDoSession = started.sessionId
                        modals.doAfterDone = null
                    }
                    status = savedStatus
                }
            }
            RegistryActionIds.TASK_SELECT -> {
                selectionController.select(id)
            }
            RegistryActionIds.TASK_MOVE -> {
                error = null
                modals.movingTask = id
            }
            RegistryActionIds.TASK_TOGGLE_TODAY -> {
                leaveStore.noteLocal(listOf(id))
                work({
                    workspace.toggleToday(id)
                    if (refreshOpenEditor) loadEditorState(id) else null
                }) { refreshed ->
                    if (refreshed != null) modals.editingTask = refreshed
                    status = savedStatus
                }
            }
            RegistryActionIds.TASK_TOGGLE_STAR -> work({
                workspace.toggleStar(id)
                if (refreshOpenEditor) loadEditorState(id) else null
            }) { refreshed ->
                if (refreshed != null) modals.editingTask = refreshed
                status = savedStatus
            }
            RegistryActionIds.TASK_DUPLICATE -> work({ workspace.duplicate(id) }) {
                if (refreshOpenEditor) modals.editingTask = null
                status = savedStatus
            }
            RegistryActionIds.TASK_CANCEL -> {
                leaveStore.noteLocal(listOf(id))
                work({ workspace.cancel(id) }) {
                    if (modals.editingTask?.task?.id == id) modals.editingTask = null
                    if (modals.inlineTask?.task?.id == id) modals.inlineTask = null
                    status = savedStatus
                }
            }
            RegistryActionIds.TASK_DELETE -> {
                leaveStore.noteLocal(listOf(id))
                work({ workspace.delete(id) }) {
                    if (modals.editingTask?.task?.id == id) modals.editingTask = null
                    if (modals.inlineTask?.task?.id == id) modals.inlineTask = null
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
                work({ workspace.keepFadedWithUndo(id) }) { status = savedStatus }
            }
            RegistryActionIds.TASK_LET_GO_FADED -> {
                leaveStore.noteLocal(listOf(id))
                work({ workspace.letGoFadedWithUndo(id) }) { status = savedStatus }
            }
            RegistryActionIds.TASK_TOGGLE_COMPLETE -> {
                leaveStore.noteLocal(listOf(id))
                work({ workspace.reopen(id) }) { status = savedStatus }
            }
            ASSIGN_ROW_ACTION_ID -> {
                modals.assigningTaskId = id
            }
        }
    }

    fun handleBatchAction(ids: Set<String>, action: String) {
        if (busy || ids.isEmpty()) return
        when (action) {
            RegistryActionIds.TASK_MOVE -> modals.batchMoving = ids
            RegistryActionIds.TASK_TOGGLE_TODAY -> {
                val visible = (if (isToday) lists.todayAgendaTasks + lists.inbox else emptyList()) + lists.rows(destination)
                val allOnToday = visible.filter { it.id in ids }.all { it.isOnToday }
                leaveStore.noteLocal(ids)
                work({ workspace.batchSetToday(ids, !allOnToday) }) {
                    selectionController.clear()
                    status = savedStatus
                }
            }
            RegistryActionIds.TASK_TOGGLE_STAR -> {
                val visible = (if (isToday) lists.todayAgendaTasks + lists.inbox else emptyList()) + lists.rows(destination)
                val allStarred = visible.filter { it.id in ids }.all { it.isStarred }
                work({ workspace.batchSetStarred(ids, !allStarred) }) {
                    selectionController.clear()
                    status = savedStatus
                }
            }
            RegistryActionIds.TASK_TOGGLE_COMPLETE -> {
                val reopen = smart?.id == RegistryDestinationIds.LOGBOOK
                leaveStore.noteLocal(ids)
                work({ workspace.batchComplete(ids, reopen = reopen) }) {
                    selectionController.clear()
                    status = savedStatus
                }
            }
            RegistryActionIds.TASK_CANCEL -> {
                leaveStore.noteLocal(ids)
                work({ workspace.batchCancel(ids) }) {
                    selectionController.clear()
                    status = savedStatus
                }
            }
            RegistryActionIds.TASK_DELETE -> {
                leaveStore.noteLocal(ids)
                work({ workspace.batchDelete(ids) }) {
                    selectionController.clear()
                    status = savedStatus
                }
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
    LaunchedEffect(planModel) {
        planModel?.refresh()
    }
    // Tick wall clock each minute for Today's ended-event strikethrough and midnight day rollover,
    // refreshing server calendar events on day change and at most once every 5 minutes (#1537).
    LaunchedEffect(calendarModel, preferences.showCalendarEvents) {
        while (true) {
            val nowMs = System.currentTimeMillis()
            val dayNow = workspace.today()
            calendarNowMillis = nowMs
            if (dayNow != currentToday) currentToday = dayNow
            if (calendarModel != null && preferences.showCalendarEvents) {
                calendarModel.refreshEventsIfNeeded(today = dayNow, nowMillis = nowMs)
            }
            delay(60_000L)
        }
    }
    LaunchedEffect(calendarModel, destination, preferences.showCalendarEvents, currentToday) {
        if (calendarModel != null && preferences.showCalendarEvents && (isToday || isUpcoming)) {
            calendarModel.refreshEventsIfNeeded(today = currentToday, nowMillis = System.currentTimeMillis())
        }
    }
    if (windowActivated != null && planModel != null) {
        LaunchedEffect(windowActivated, planModel) {
            windowActivated.collect {
                planModel.refreshOnWindowActivated()
            }
        }
    }
    if (windowActivated != null && calendarModel != null) {
        LaunchedEffect(windowActivated, calendarModel, preferences.showCalendarEvents) {
            windowActivated.collect {
                if (preferences.showCalendarEvents) {
                    val dayNow = workspace.today()
                    if (dayNow != currentToday) currentToday = dayNow
                    calendarModel.refreshEventsIfNeeded(today = dayNow, nowMillis = System.currentTimeMillis())
                }
            }
        }
    }
    // A sync pulled rows or a write landed: read the lists again. Never blocks the controls.
    LaunchedEffect(liveData?.value, agentRuns) {
        if (live == null || !loaded) return@LaunchedEffect
        try {
            val fileSyncInPlan = planModel?.let { model ->
                if (model.plan == null) null else model.isPlusOrHigher || (model.attachmentsGb ?: 0.0) > 0.0
            }
            val failedRuns = live.account.agentRuns.failedRunsByTask()
            val openTaskId = modals.editingTask?.task?.id
            val inlineTaskId = modals.inlineTask?.task?.id
            val (syncTriple, refreshedPair) = withContext(Dispatchers.IO) {
                val rows = workspace.lists(languageTag, failedRuns)
                val currentDo = workspace.resolveDo()
                val uploaded = workspace.syncAttachments(fileSyncInPlan)
                val editor = openTaskId?.let { id -> runCatching { loadEditorState(id) }.getOrNull() }
                val inline = inlineTaskId?.let { id ->
                    if (id == openTaskId) editor else runCatching { loadEditorState(id) }.getOrNull()
                }
                Triple(rows, currentDo, uploaded) to (editor to inline)
            }
            val (rows, currentDo, uploadedAttachments) = syncTriple
            val (refreshedEditor, refreshedInline) = refreshedPair
            lists = rows
            doing = currentDo
            selectionController.retain(rows.snapshotsById.keys)
            if (modals.focusedTaskId !in rows.snapshotsById.keys) modals.focusedTaskId = null
            if (openTaskId != null && modals.editingTask?.task?.id == openTaskId) {
                modals.editingTask = refreshedEditor
            }
            if (inlineTaskId != null && modals.inlineTask?.task?.id == inlineTaskId) {
                modals.inlineTask = refreshedInline
            }
            if (destination !is DesktopLocation.Smart && rows.places.place(destination) == null) destination = today
            if (uploadedAttachments) live.account.sync.requestSync()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The workspace closed (sign-out, revocation): the window leaves this screen.
        }
    }
    // A Do that ended anywhere takes the screen with it. Before the first read the id waits, so a
    // restart reopens the screen of a Do that is still open.
    LaunchedEffect(loaded, doing?.sessionId, fullDoSession) {
        fullDoSession = DesktopDoScreenRules.keptFullSession(fullDoSession, loaded, doing?.sessionId)
    }
    LaunchedEffect(fullDoSession) { fullDoSessionStore.write(fullDoSession) }
    // The Do screen's checklist, Do rows and length, read again after every write and pull.
    LaunchedEffect(doFullHere, doing?.taskId, lists) {
        val taskId = doing?.taskId
        if (!doFullHere || taskId == null) return@LaunchedEffect
        try {
            doScreenData = withContext(Dispatchers.IO) { workspace.doScreenData(taskId) }
            doDetails = withContext(Dispatchers.IO) { loadEditorState(taskId) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The workspace closed: the window leaves this screen.
        }
    }

    val reorderDrag = remember { TaskReorderDragState() }
    // Switching lists ends every leave at once (spec §5.4) and clears multi-select and drag targets.
    LaunchedEffect(destination) {
        leaveStore.clearAll()
        selectionController.clear()
        modals.focusedTaskId = null
        reorderDrag.reset()
    }
    LaunchedEffect(lists, destination, leaveState) {
        val location = destination
        val natural = listOf(
            if (location == today) lists.inbox else emptyList(),
            lists.rows(location),
            if (location == today) lists.todayAgendaTasks else emptyList(),
        )
        val day = workspace.today()
        shown = location to leaveTracker.update(
            listKey = location,
            natural = natural,
            naturalRows = lists.leaveRows,
            today = day,
            store = leaveStore,
            pinned = { it.leave != null || it.isSettling },
            after = { id -> withContext(Dispatchers.IO) { workspace.leaveRow(id) } },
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
                    work({ modals.taskPageMutex.withLock { workspace.undo() } }) { changed -> if (changed) status = savedStatus }
                }
                DesktopShortcutAction.ToggleInfo -> toggleTaskInfo()
                DesktopShortcutAction.Settings -> if (loaded && !busy) modals.showSettings = true
                DesktopShortcutAction.TextSizeIncrease -> onPreferencesChange(
                    preferences.copy(
                        textSizeStep = (preferences.clampedTextSizeStep() + 1)
                            .coerceAtMost(DesktopPreferences.MAX_TEXT_SIZE_STEP),
                    ),
                )
                DesktopShortcutAction.TextSizeDecrease -> onPreferencesChange(
                    preferences.copy(
                        textSizeStep = (preferences.clampedTextSizeStep() - 1)
                            .coerceAtLeast(DesktopPreferences.MIN_TEXT_SIZE_STEP),
                    ),
                )
                DesktopShortcutAction.TextSizeReset -> onPreferencesChange(preferences.copy(textSizeStep = 0))
                DesktopShortcutAction.KeyboardShortcuts -> if (loaded && !busy) modals.showShortcuts = true
                DesktopShortcutAction.AddChecklistItem -> if (loaded && !busy) {
                    val targetId = selectedIds.singleOrNull() ?: modals.editingTask?.task?.id ?: modals.focusedTaskId
                    if (targetId != null) {
                        work({ loadEditorState(targetId) }, refresh = false) { selected ->
                            val open = selected.task.deletedAt == null &&
                                selected.task.fields[RegistryEntityFields.Task.STATUS].stringValue() == RegistryEntityEnums.TaskStatus.OPEN
                            if (open) {
                                modals.focusChecklistAdd = true
                                modals.editingTask = selected
                            }
                        }
                    }
                }
                DesktopShortcutAction.OpenTags, DesktopShortcutAction.OpenReminder -> if (loaded && !busy) {
                    val targetId = selectedIds.singleOrNull() ?: modals.editingTask?.task?.id ?: modals.focusedTaskId
                    if (targetId != null) {
                        val attribute = if (shortcut.action == DesktopShortcutAction.OpenTags) {
                            RegistryTaskAttributeIds.TAGS
                        } else {
                            RegistryTaskAttributeIds.REMINDER
                        }
                        work({ loadEditorState(targetId) }, refresh = false) { selected ->
                            val open = selected.task.deletedAt == null &&
                                selected.task.fields[RegistryEntityFields.Task.STATUS].stringValue() == RegistryEntityEnums.TaskStatus.OPEN
                            if (open) {
                                modals.openEditorPanel = attribute
                                modals.editingTask = selected
                            }
                        }
                    }
                }
                DesktopShortcutAction.BetaFeedback -> if (loaded && !busy && betaMember) modals.betaOpenRequest++
                DesktopShortcutAction.StartDo -> if (loaded && !busy) {
                    val targetId = selectedIds.firstOrNull()
                        ?: (if (isToday) lists.todayAgendaTasks.firstOrNull()?.id else null)
                        ?: lists.inbox.firstOrNull()?.id
                        ?: lists.rows(destination).firstOrNull()?.id
                    if (targetId != null) {
                        handleTaskAction(targetId, RegistryActionIds.TASK_DO)
                    }
                }
            }
            is DesktopShortcut.SelectDestinationIndex -> {
                sidebarDestinations.getOrNull(shortcut.index)?.let { destination = DesktopLocation.Smart(it) }
            }
        }
    }

    val workRunner = object : DesktopWorkRunner {
        override fun <T> run(action: suspend () -> T, refresh: Boolean, writes: Boolean, onSuccess: (T) -> Unit) {
            work(action, refresh, writes, onSuccess)
        }
    }
    val actions = DesktopTasksActions(
        work = workRunner,
        loadEditorState = ::loadEditorState,
        openEditor = ::openEditor,
        openTask = { id, hit -> openTask(id, hit, sendBack = false) },
        openTaskSendBack = { id -> openTask(id, null, sendBack = true) },
        openInlineTask = ::openInlineTask,
        closeInlineTask = ::closeInlineTask,
        closeTaskPage = ::closeTaskPage,
        commitTaskText = ::commitTaskText,
        applyTaskEdit = ::applyTaskEdit,
        openQuickFind = ::openQuickFind,
        openNewTaskEditor = ::openNewTaskEditor,
        openPlaceRename = ::openPlaceRename,
        openPlaceDelete = ::openPlaceDelete,
        taskExtras = ::taskExtras,
        handleTaskAction = ::handleTaskAction,
        handleBatchAction = ::handleBatchAction,
        answerLevelOffer = ::answerLevelOffer,
        onStatusChange = { status = it },
        onErrorClear = { error = null },
        onDestinationChange = { destination = it },
        onDoingChange = { doing = it },
        onFullDoSessionChange = { fullDoSession = it },
        onDoDetailsChange = { doDetails = it },
        onToggleOnline = {
            if (mode is DesktopSyncMode.Fixture) {
                online = !online
                mode.transport.online = online
                error = null
                status = localized(if (online) "Online" else "Offline", languageTag)
            }
        },
        supportDiagnostics = ::supportDiagnostics,
    )

    // The pinned sections for this list; until they are built, the store's rows.
    val sections = shown?.takeIf { it.first == destination }?.second
    val rows = sections?.getOrNull(1) ?: lists.rows(destination)
    val inbox = sections?.getOrNull(0) ?: if (isToday) lists.inbox else emptyList()
    val agendaTasks = sections?.getOrNull(2) ?: if (isToday) lists.todayAgendaTasks else emptyList()

    // The Do screen and the After Done panel lie over the list, which keeps its state below.
    CompositionLocalProvider(
        LocalTaskReorderDrag provides reorderDrag,
        LocalMagicPlusColor provides MaterialTheme.colorScheme.primary,
    ) {
        Box(
            (LocalDesktopWindowCapture.current?.record(Modifier.fillMaxSize()) ?: Modifier.fillMaxSize())
                .onPreviewKeyEvent { event ->
                    if (!busy &&
                        !modals.isAnyBlockingDialogOpen() &&
                        event.type == KeyEventType.KeyDown &&
                        event.key == Key.Escape &&
                        !event.isCtrlPressed && !event.isAltPressed && !event.isMetaPressed && !event.isShiftPressed
                    ) {
                        // Escape closes an open embedded picker first, then an inline foldout, then the trailing pane (#1524).
                        if (modals.taskPageHostMode == DesktopTaskPageHostMode.Pane &&
                            modals.editingTask != null &&
                            modals.textFlushHolder.consumeEscape()
                        ) {
                            true
                        } else if (modals.inlineTask != null) {
                            if (!modals.inlineFlushHolder.consumeEscape()) closeInlineTask()
                            true
                        } else if (modals.taskPageHostMode == DesktopTaskPageHostMode.Pane && modals.editingTask != null) {
                            closeTaskPage()
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    }
                },
        ) {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val windowWidthDp = maxWidth.value.toInt()
                val hostMode = desktopTaskPageHostMode(windowWidthDp)
                LaunchedEffect(hostMode) { modals.taskPageHostMode = hostMode }
                Row(Modifier.fillMaxSize()) {
                    DesktopTasksSidebar(
                        sidebarDestinations = sidebarDestinations,
                        outline = outline,
                        destination = destination,
                        lists = lists,
                        loaded = loaded,
                        busy = busy,
                        hasLiveAccount = live != null,
                        languageTag = languageTag,
                        savedStatus = savedStatus,
                        workspace = workspace,
                        modals = modals,
                        actions = actions,
                    )
                    VerticalDivider()
                    DesktopTasksMainColumn(
                        input = DesktopMainColumnInput(
                            workspace = workspace,
                            mode = mode,
                            live = live,
                            liveSync = liveSync?.value,
                            openExternalUrl = openExternalUrl,
                            destination = destination,
                            smart = smart,
                            place = place,
                            project = project,
                            isToday = isToday,
                            isUpcoming = isUpcoming,
                            lists = lists,
                            inbox = inbox,
                            rows = rows,
                            agendaTasks = agendaTasks,
                            calendarModel = calendarModel,
                            calendarNowMillis = calendarNowMillis,
                            currentToday = currentToday,
                            showCalendarEvents = preferences.showCalendarEvents,
                            selectionController = selectionController,
                            selectedIds = selectedIds,
                            leaveStore = leaveStore,
                            levelOffers = levelOffers,
                            doing = doing,
                            undoCanUndo = undo.canUndo,
                            canAdd = canAdd,
                            newTaskTitle = newTaskTitle,
                            loaded = loaded,
                            busy = busy,
                            online = online,
                            status = status,
                            savedStatus = savedStatus,
                            error = error,
                            isDarkTheme = isDarkTheme,
                            languageTag = languageTag,
                        ),
                        modals = modals,
                        actions = actions,
                        modifier = Modifier.weight(1f),
                    )
                    val openTaskState = modals.editingTask
                    if (hostMode == DesktopTaskPageHostMode.Pane && openTaskState != null) {
                        DesktopTaskPaneHost(
                            state = openTaskState,
                            windowWidthDp = windowWidthDp,
                            today = workspace.today(),
                            now = workspace.now(),
                            languageTag = languageTag,
                            busy = busy,
                            error = error,
                            textFlushHolder = modals.textFlushHolder,
                            onDismiss = ::closeTaskPage,
                            onTaskAction = { actionId -> handleTaskAction(openTaskState.task.id, actionId, true) },
                            extras = taskExtras(
                                openTaskState,
                                modals.focusChecklistAdd,
                                { modals.focusChecklistAdd = false },
                                modals.openEditorPanel,
                                { modals.openEditorPanel = null },
                            ) { refreshed -> modals.editingTask = refreshed },
                            onCommitText = ::commitTaskText,
                            onSubDialogOpenChange = { modals.taskSubDialogOpen = it },
                            openSendBackInitially = modals.openSendBackInitially,
                            onEdit = { change, done -> applyTaskEdit(openTaskState.task, change, done) },
                        )
                    }
                }
            }
            DesktopDoOverlay(
                doing = doing,
                doFullHere = doFullHere,
                doScreenData = doScreenData,
                doDetails = doDetails,
                today = today,
                lists = lists,
                leaveStore = leaveStore,
                workspace = workspace,
                languageTag = languageTag,
                isDarkTheme = isDarkTheme,
                busy = busy,
                savedStatus = savedStatus,
                modals = modals,
                actions = actions,
            )
            TaskDragStackOverlay(
                drag = reorderDrag,
                isDark = isDarkTheme,
                modifier = Modifier.fillMaxSize(),
            )
        }
    }

    DesktopTaskDialogs(
        workspace = workspace,
        lists = lists,
        outline = outline,
        today = today,
        project = project,
        leaveStore = leaveStore,
        selectionController = selectionController,
        busy = busy,
        error = error,
        savedStatus = savedStatus,
        languageTag = languageTag,
        modals = modals,
        actions = actions,
    )

    DesktopAccountAndSettingsDialogs(
        workspace = workspace,
        mode = mode,
        live = live,
        liveSync = liveSync?.value,
        liveDataVersion = liveData?.value ?: 0L,
        refusedWrite = refusedWrite?.value,
        lists = lists,
        destination = destination,
        today = today,
        preferences = preferences,
        onPreferencesChange = onPreferencesChange,
        deviceName = deviceName,
        status = status,
        savedStatus = savedStatus,
        isDarkTheme = isDarkTheme,
        languageTag = languageTag,
        anyModalOpen = anyModalOpen,
        betaModel = betaModel,
        betaMember = betaMember,
        supportKey = supportKey,
        planModel = planModel,
        calendarModel = calendarModel,
        openExternalUrl = openExternalUrl,
        modals = modals,
        actions = actions,
    )
}

@Composable
private fun DesktopTasksSidebar(
    sidebarDestinations: List<String>,
    outline: List<DesktopPlace>,
    destination: DesktopLocation,
    lists: DesktopTaskLists,
    loaded: Boolean,
    busy: Boolean,
    hasLiveAccount: Boolean,
    languageTag: String,
    savedStatus: String,
    workspace: DesktopTaskWorkspace,
    modals: DesktopTasksModalState,
    actions: DesktopTasksActions,
) {
    Column(Modifier.width(228.dp).padding(8.dp)) {
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            items(sidebarDestinations, key = { "smart:$it" }) { id ->
                val target = DesktopLocation.Smart(id)
                val count = if (id == RegistryDestinationIds.REVIEW) lists.reviewBadgeCount.takeIf { it > 0 } ?: lists.counts[target]
                else lists.counts[target]
                NavigationDrawerItem(
                    selected = target == destination,
                    onClick = { actions.onDestinationChange(target) },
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
                val itemProjectId = (item.location as? DesktopLocation.Project)?.id
                val isItemChecklist = itemProjectId != null && itemProjectId in lists.checklistProjectIds
                Box {
                    NavigationDrawerItem(
                        selected = item.location == destination,
                        onClick = { actions.onDestinationChange(item.location) },
                        label = { Text(item.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        badge = {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(2.dp),
                            ) {
                                if (count != null && count > 0) {
                                    Text(count.toString())
                                }
                                TextButton(
                                    enabled = loaded && !busy,
                                    contentPadding = PaddingValues(horizontal = 4.dp, vertical = 0.dp),
                                    onClick = { modals.sidebarMenuFor = item.location },
                                ) { Text("⋯") }
                            }
                        },
                        modifier = Modifier.padding(start = placeIndent(item).dp).height(40.dp),
                    )
                    if (modals.sidebarMenuFor == item.location) {
                        DesktopPlaceContextMenu(
                            expanded = true,
                            location = item.location,
                            isChecklist = isItemChecklist,
                            languageTag = languageTag,
                            onDismissRequest = { modals.sidebarMenuFor = null },
                            onRename = { actions.openPlaceRename(item.location) },
                            onDelete = { actions.openPlaceDelete(item.location) },
                            isShared = itemProjectId != null && itemProjectId in lists.projectShares,
                            onNewProjectInArea = (item.location as? DesktopLocation.Area)?.let { areaLoc ->
                                {
                                    modals.newProjectInitialAreaId = areaLoc.id
                                    modals.newProjectInitialChecklistMode = null
                                    modals.showNewProjectDialog = true
                                }
                            },
                            onMoveProject = itemProjectId?.let { pid -> { modals.movingProjectId = pid } },
                            onShareProject = if (hasLiveAccount) {
                                itemProjectId?.let { pid -> { modals.sharingProjectId = pid } }
                            } else null,
                            onUseAsChecklist = itemProjectId?.let { pid ->
                                { actions.work.run({ workspace.toggleProjectChecklistMode(pid) }) { actions.onStatusChange(savedStatus) } }
                            },
                            onMarkProjectDone = itemProjectId?.let { pid ->
                                { actions.work.run({ workspace.markProjectDone(pid) }) { actions.onStatusChange(savedStatus) } }
                            },
                            onCancelProject = itemProjectId?.let { pid ->
                                { actions.work.run({ workspace.cancelProject(pid) }) { actions.onStatusChange(savedStatus) } }
                            },
                        )
                    }
                }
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
                actions.openEditor(placeEditor(RegistryPromptIds.NEW_AREA, languageTag, save = workspace::addArea))
            }) { Text(actionTitle(RegistryActionIds.SIDEBAR_NEW_AREA, languageTag)) }
            TextButton(enabled = loaded && !busy, onClick = {
                modals.newProjectInitialAreaId = (destination as? DesktopLocation.Area)?.id
                modals.newProjectInitialChecklistMode = null
                modals.showNewProjectDialog = true
            }) { Text(actionTitle(RegistryActionIds.SIDEBAR_NEW_PROJECT, languageTag)) }
            if (hasLiveAccount) {
                TextButton(enabled = loaded && !busy, onClick = { modals.showJoinShareDialog = true }) {
                    Text(actionTitle(RegistryActionIds.SIDEBAR_JOIN_SHARED, languageTag))
                }
            }
            TextButton(enabled = loaded && !busy, onClick = { modals.showSettings = true }) {
                Text(actionTitle(RegistryActionIds.APP_SETTINGS, languageTag).removeSuffix("…"))
            }
        }
    }
}

private fun desktopAutoVerifiedReopener(
    smart: DesktopLocation.Smart?,
    live: DesktopSyncMode.Live?,
): (suspend (String) -> Unit)? {
    if (smart?.id != RegistryDestinationIds.REVIEW || live == null) return null
    return { taskId ->
        withContext(Dispatchers.IO) {
            live.taskBackendClient.reopenTask(taskId)
            live.account.sync.syncAndWait()
        }
    }
}

private class DesktopMainColumnInput(
    val workspace: DesktopTaskWorkspace,
    val mode: DesktopSyncMode,
    val live: DesktopSyncMode.Live?,
    val liveSync: SyncState?,
    val openExternalUrl: (String) -> Unit,
    val destination: DesktopLocation,
    val smart: DesktopLocation.Smart?,
    val place: DesktopPlace?,
    val project: DesktopLocation.Project?,
    val isToday: Boolean,
    val isUpcoming: Boolean,
    val lists: DesktopTaskLists,
    val inbox: List<TaskListItem>,
    val rows: List<TaskListItem>,
    val agendaTasks: List<TaskListItem>,
    val calendarModel: DesktopCalendarModel?,
    val calendarNowMillis: Long,
    val currentToday: LocalDate,
    val showCalendarEvents: Boolean,
    val selectionController: DesktopSelectionController,
    val selectedIds: Set<String>,
    val leaveStore: TaskLeaveStore,
    val levelOffers: List<LevelOffer>,
    val doing: DesktopDoState?,
    val undoCanUndo: Boolean,
    val canAdd: Boolean,
    val newTaskTitle: String,
    val loaded: Boolean,
    val busy: Boolean,
    val online: Boolean,
    val status: String,
    val savedStatus: String,
    val error: String?,
    val isDarkTheme: Boolean,
    val languageTag: String,
)

@Composable
private fun DesktopTasksMainColumn(
    input: DesktopMainColumnInput,
    modals: DesktopTasksModalState,
    actions: DesktopTasksActions,
    modifier: Modifier = Modifier,
) {
    val scope = rememberCoroutineScope()
    val workspace = input.workspace
    val live = input.live
    val destination = input.destination
    val smart = input.smart
    val place = input.place
    val project = input.project
    val isToday = input.isToday
    val isUpcoming = input.isUpcoming
    val lists = input.lists
    val languageTag = input.languageTag
    val savedStatus = input.savedStatus
    val busy = input.busy
    // A Checklist's Checked group starts expanded (#860).
    var checkedExpanded by remember { mutableStateOf(true) }
    val calendarRows = remember(
        input.calendarModel?.events,
        input.showCalendarEvents,
        isToday,
        isUpcoming,
        input.currentToday,
        lists.calendarHiddenTitles,
        languageTag,
    ) {
        if (input.calendarModel == null || !input.showCalendarEvents) {
            emptyList()
        } else if (isToday) {
            input.calendarModel.todayRows(input.currentToday, lists.calendarHiddenTitles, languageTag)
        } else if (isUpcoming) {
            input.calendarModel.upcomingRows(input.currentToday, lists.calendarHiddenTitles, languageTag)
        } else {
            emptyList()
        }
    }
    val visibleRows = remember(isToday, input.agendaTasks, input.inbox, input.rows) {
        (if (isToday) input.agendaTasks + input.inbox else emptyList()) + input.rows
    }
    val selectionSummary = remember(input.selectedIds, visibleRows, smart?.id) {
        input.selectionController.summary(visibleRows, smart?.id)
    }
    // The one row a mouse click selected: double-click/Return opens it, and an open wide pane follows it (#1414, #1523).
    val focusedTaskId = modals.focusedTaskId
    val taskSelection = remember(input.selectedIds, visibleRows, smart?.id, languageTag, focusedTaskId) {
        input.selectionController.toTaskSelection(
            visibleTasks = visibleRows,
            destinationId = smart?.id,
            languageTag = languageTag,
            onSelectionAction = actions.handleBatchAction,
        ).copy(
            focusedId = focusedTaskId,
            onFocus = { id ->
                modals.focusedTaskId = id
                val nextId = followDesktopTaskPageSelection(
                    mode = modals.taskPageHostMode,
                    openTaskId = modals.editingTask?.task?.id,
                    focusedTaskId = id,
                    multiSelectActive = input.selectedIds.isNotEmpty(),
                )
                if (nextId != null && nextId != modals.editingTask?.task?.id && smart?.id != RegistryDestinationIds.RECENTLY_DELETED) {
                    actions.openTask(nextId, null)
                }
            },
        )
    }
    val currentSort = remember(destination, lists.sortPreferences) {
        lists.sortPreferences.sortFor(DesktopListSort.sortKey(destination))
    }
    val todaySettleIn = rememberDesktopTodaySettleIn(
        isToday = isToday,
        loaded = input.loaded,
        rowCount = if (isToday) input.agendaTasks.size + input.inbox.size + input.rows.size else 0,
        today = { workspace.today().toString() },
    )
    val rowMenuGroups = remember(smart?.id, languageTag) {
        desktopRowMenuGroups(smart?.id, languageTag)
    }
    val headerTitle = place?.title ?: smart?.let { RegistryCatalog.destinationTitle(it.id, languageTag) }.orEmpty()
    val sweepDue = remember(isToday, input.loaded, lists.lastFadeSweepAt, lists.dismissedFadeSweepWeek, lists.fadedSweepItems) {
        isToday && input.loaded && DesktopFadeSweepRules.isSweepDue(
            now = workspace.now(),
            lastSweepAt = lists.lastFadeSweepAt,
            dismissedWeek = lists.dismissedFadeSweepWeek,
            fadedDates = lists.fadedSweepItems.mapNotNull { it.fadedAt },
        )
    }

    Column(modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        DesktopTasksHeaderAndToolbar(
            input = input,
            headerTitle = headerTitle,
            currentSort = currentSort,
            modals = modals,
            actions = actions,
        )
        DesktopDoBar(
            doing = input.doing,
            languageTag = languageTag,
            nowProvider = workspace::now,
            busy = busy,
            onConfirm = { active -> actions.work.run({ workspace.confirmDo(active.sessionId) }) { actions.onDoingChange(it) } },
            onComplete = { active ->
                input.leaveStore.noteLocal(listOf(active.taskId))
                actions.work.run({ workspace.completeDo(active) }) { actions.onStatusChange(savedStatus) }
            },
            onStop = { active ->
                actions.work.run({ workspace.stopDo(active.sessionId) }) { stopped ->
                    if (stopped) modals.stopNoteSessionId = active.sessionId
                }
            },
            onLater = { active -> modals.doLaterFor = active },
            onSetLength = { active, minutes ->
                actions.work.run({ workspace.setDoLength(active.sessionId, minutes) }) { actions.onDoingChange(it) }
            },
            onOpenTask = { taskId -> actions.openTask(taskId, null) },
            onShowScreen = { active ->
                if (!active.isStale) {
                    modals.doAfterDone = null
                    actions.onFullDoSessionChange(active.sessionId)
                }
            },
        )
        if (sweepDue) {
            DesktopFadeSweepBanner(
                count = lists.fadedSweepItems.size,
                languageTag = languageTag,
                onReview = { modals.showFadeSweep = true },
                onDismiss = { actions.work.run({ workspace.dismissFadeSweepForCurrentWeek() }) },
            )
        }
        if (place != null) {
            val currentProjectId = project?.id
            val currentProjectShare = currentProjectId?.let { lists.projectShares[it] }
            if (currentProjectShare != null && currentProjectId != null) {
                DesktopSharedProjectStrip(
                    share = currentProjectShare,
                    languageTag = languageTag,
                    enabled = !busy,
                    onClick = { modals.sharingProjectId = currentProjectId },
                )
            }
            val notesTarget = when (val loc = place.location) {
                is DesktopLocation.Section -> DesktopLocation.Project(loc.projectId)
                else -> loc
            }
            lists.placeNotesProposals[notesTarget]?.let { proposal ->
                NotesProposalCard(
                    proposal = proposal,
                    currentNotes = lists.placeNotes[notesTarget].orEmpty(),
                    languageTag = languageTag,
                    isDark = input.isDarkTheme,
                    enabled = !busy,
                    onAccept = {
                        actions.work.run({ workspace.acceptPlaceNotesProposal(notesTarget) }) {
                            actions.onStatusChange(savedStatus)
                        }
                    },
                    onReject = {
                        actions.work.run({ workspace.rejectPlaceNotesProposal(notesTarget) }) {
                            actions.onStatusChange(savedStatus)
                        }
                    },
                )
            }
            DesktopPlaceNotesCard(
                notes = lists.placeNotes[notesTarget].orEmpty(),
                isArea = notesTarget is DesktopLocation.Area,
                languageTag = languageTag,
                enabled = !busy,
                onEditClick = { modals.editingPlaceNotes = notesTarget },
            )
        }
        DesktopSelectionBar(
            summary = selectionSummary,
            languageTag = languageTag,
            busy = busy,
            onCommand = { cmd ->
                when (cmd) {
                    DesktopSelectionCommand.ToggleSelectAll ->
                        input.selectionController.toggleSelectAll(visibleRows.map(TaskListItem::id))
                    DesktopSelectionCommand.Clear -> input.selectionController.clear()
                    is DesktopSelectionCommand.SetToday -> {
                        input.leaveStore.noteLocal(input.selectedIds)
                        actions.work.run({ workspace.batchSetToday(input.selectedIds, cmd.enabled) }) {
                            input.selectionController.clear()
                            actions.onStatusChange(savedStatus)
                        }
                    }
                    is DesktopSelectionCommand.SetStarred -> {
                        actions.work.run({ workspace.batchSetStarred(input.selectedIds, cmd.starred) }) {
                            input.selectionController.clear()
                            actions.onStatusChange(savedStatus)
                        }
                    }
                    DesktopSelectionCommand.Move -> modals.batchMoving = input.selectedIds
                    DesktopSelectionCommand.Complete -> {
                        val reopen = smart?.id == RegistryDestinationIds.LOGBOOK
                        input.leaveStore.noteLocal(input.selectedIds)
                        actions.work.run({ workspace.batchComplete(input.selectedIds, reopen = reopen) }) {
                            input.selectionController.clear()
                            actions.onStatusChange(savedStatus)
                        }
                    }
                    DesktopSelectionCommand.Delete -> {
                        input.leaveStore.noteLocal(input.selectedIds)
                        actions.work.run({ workspace.batchDelete(input.selectedIds) }) {
                            input.selectionController.clear()
                            actions.onStatusChange(savedStatus)
                        }
                    }
                }
            },
        )
        TaskHomeContent(
            decisionLanguage = languageTag,
            decisionHistory = if (smart?.id == RegistryDestinationIds.REVIEW && live != null) live.taskBackendClient::decisions else null,
            onReopenAutoVerified = desktopAutoVerifiedReopener(smart, live),
            completeTitle = actionTitle(RegistryActionIds.TASK_TOGGLE_COMPLETE, languageTag),
            emptyTitle = emptyTitleFor(destination, languageTag),
            emptyDescription = smart?.let { RegistryCatalog.destinationEmptyDetail(it.id, languageTag) }.orEmpty(),
            inboxBandTitle = RegistryCatalog.destinationTitle(RegistryDestinationIds.INBOX, languageTag).orEmpty(),
            todayTitle = RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag).orEmpty(),
            todayTint = MaterialTheme.colorScheme.secondary,
            showFadedIndicator = true,
            isDarkTheme = input.isDarkTheme,
            hasLoaded = input.loaded,
            isToday = isToday,
            isUpcoming = isUpcoming,
            upcomingDayLabelForIso = if (isUpcoming) {
                { iso ->
                    runCatching { LocalDate.parse(iso) }.getOrNull()
                        ?.let { formatUpcomingDayHeader(it, input.currentToday, languageTag) }
                        ?: iso
                }
            } else null,
            inboxTasks = input.inbox,
            tasks = input.rows,
            agendaTasks = input.agendaTasks,
            calendarEvents = calendarRows,
            calendarNowMillis = input.calendarNowMillis,
            todayIso = input.currentToday.toString(),
            onDropOnAgenda = if (isToday || isUpcoming) {
                { ids, aboveKey, belowKey, dayIso ->
                    input.leaveStore.noteLocal(ids)
                    actions.work.run({
                        workspace.dropOnAgenda(
                            ids = ids,
                            aboveKey = aboveKey,
                            belowKey = belowKey,
                            dayIso = dayIso,
                            calendarEvents = calendarRows,
                        )
                    }) { wrote ->
                        if (wrote) {
                            input.selectionController.clear()
                            actions.onStatusChange(savedStatus)
                        }
                    }
                }
            } else null,
            canQuickAdd = input.canAdd,
            canComplete = smart?.id != RegistryDestinationIds.RECENTLY_DELETED,
            errorMessage = input.error,
            rowMenuGroups = rowMenuGroups,
            rowMenuAccessibilityLabel = surfaceLabel(RegistrySurfaceIds.TASK_ROW_MENU, "accessibilityLabel", languageTag),
            listKey = destination,
            selection = taskSelection,
            settleIn = todaySettleIn,
            reviewAcceptTitle = actionTitle(RegistryActionIds.TASK_ACCEPT_REVIEW, languageTag),
            reviewSendBackTitle = actionTitle(RegistryActionIds.TASK_SEND_BACK_REVIEW, languageTag),
            onAcceptReview = { id -> actions.handleTaskAction(id, RegistryActionIds.TASK_ACCEPT_REVIEW, false) },
            onSendBackReview = { id -> actions.openTaskSendBack(id) },
            onLoadReviewImage = workspace::loadReviewImage,
            onOpenReviewImage = { id ->
                scope.launch { workspace.openReviewImage(id) }
            },
            levelOffers = if (smart?.id == RegistryDestinationIds.REVIEW) input.levelOffers else emptyList(),
            onAnswerLevelOffer = actions.answerLevelOffer,
            expandedTaskId = modals.inlineTask?.task?.id,
            expandedTaskContent = modals.inlineTask?.let { inlineState ->
                { _, position, rowModifier ->
                    DesktopTaskInlineFoldout(
                        state = inlineState,
                        position = position,
                        isDark = input.isDarkTheme,
                        today = workspace.today(),
                        now = workspace.now(),
                        languageTag = languageTag,
                        busy = busy,
                        extras = actions.taskExtras(
                            inlineState,
                            false,
                            {},
                            null,
                            {},
                        ) { refreshed -> modals.inlineTask = refreshed },
                        flushHolder = modals.inlineFlushHolder,
                        onComplete = { taskId ->
                            actions.closeInlineTask()
                            input.leaveStore.noteLocal(listOf(taskId))
                            actions.work.run({ workspace.complete(taskId) }) { actions.onStatusChange(savedStatus) }
                        },
                        onOpenFullPage = { actions.openTask(inlineState.task.id, null) },
                        onCollapse = actions.closeInlineTask,
                        onTaskAction = { actionId -> actions.handleTaskAction(inlineState.task.id, actionId, false) },
                        onCommitText = actions.commitTaskText,
                        onEdit = { change, done -> actions.applyTaskEdit(inlineState.task, change, done) },
                        modifier = rowModifier,
                    )
                }
            },
            onComplete = { id ->
                if (smart?.id == RegistryDestinationIds.LOGBOOK) {
                    input.leaveStore.noteLocal(listOf(id))
                    actions.work.run({ workspace.reopen(id) }) { actions.onStatusChange(savedStatus) }
                } else {
                    input.leaveStore.noteLocal(listOf(id))
                    if (input.leaveStore.isSettling(id)) {
                        // A second tap during the settle keeps the row (DesignSpec §9).
                        input.leaveStore.cancel(id)
                        actions.work.run({ workspace.reopen(id) }) { actions.onStatusChange(savedStatus) }
                    } else {
                        actions.work.run({
                            if (!workspace.isChecklistRow(id)) input.leaveStore.settle(id)
                            workspace.complete(id) ?: throw ShownFailure(localized("Task is no longer available.", languageTag))
                        }) { actions.onStatusChange(savedStatus) }
                    }
                }
            },
            onOpenTask = { id ->
                if (smart?.id != RegistryDestinationIds.RECENTLY_DELETED) {
                    val row = visibleRows.firstOrNull { it.id == id }
                    val target = desktopRowOpenTarget(
                        hasOpenQuestion = row?.hasOpenQuestion == true,
                        isInReview = row?.isInReview == true,
                        isPaneOpen = modals.taskPageHostMode == DesktopTaskPageHostMode.Pane && modals.editingTask != null,
                    )
                    when (target) {
                        DesktopRowOpenTarget.InlineFoldout -> actions.openInlineTask(id)
                        DesktopRowOpenTarget.TaskPage -> actions.openTask(id, null)
                    }
                }
            },
            onTaskAction = { id, action -> actions.handleTaskAction(id, action, false) },
            onOpenGroupTarget = project?.let { current -> { id -> actions.onDestinationChange(DesktopLocation.Section(current.id, id)) } },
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

@Composable
private fun DesktopTasksHeaderAndToolbar(
    input: DesktopMainColumnInput,
    headerTitle: String,
    currentSort: String,
    modals: DesktopTasksModalState,
    actions: DesktopTasksActions,
) {
    val workspace = input.workspace
    val live = input.live
    val liveSync = input.liveSync
    val destination = input.destination
    val smart = input.smart
    val place = input.place
    val project = input.project
    val lists = input.lists
    val loaded = input.loaded
    val busy = input.busy
    val languageTag = input.languageTag
    val savedStatus = input.savedStatus
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(headerTitle, style = MaterialTheme.typography.headlineSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (live == null || liveSync == null) {
                Text(input.status, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            } else {
                val getHelpKey = remember { generateDesktopSupportKey() }
                LiveSyncNotice(
                    liveSync, languageTag, onSignIn = live.signOut,
                    getHelp = {
                        DesktopGetHelpButton(live.supportClient, getHelpKey, languageTag, onOpenUrl = { url -> input.openExternalUrl(url); true })
                    },
                )
            }
            if (loaded && lists.agentsPaused) {
                TextButton(enabled = !busy, onClick = { actions.work.run({ workspace.setAgentsPaused(false) }) }) {
                    Text(
                        RegistryCatalog.actionTitle(RegistryActionIds.APP_PAUSE_AGENTS, "activeTitle", languageTag).orEmpty(),
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
        }
        if (input.canAdd) {
            Button(enabled = !busy, onClick = actions.openNewTaskEditor) { Text(input.newTaskTitle) }
        }
    }
    @OptIn(ExperimentalLayoutApi::class)
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        TextButton(enabled = loaded && !busy, onClick = actions.openQuickFind) {
            Text(actionTitle(RegistryActionIds.APP_QUICK_FIND, languageTag))
        }
        TextButton(enabled = !busy && input.undoCanUndo, onClick = {
            actions.work.run({ modals.taskPageMutex.withLock { workspace.undo() } }) { changed ->
                if (changed) actions.onStatusChange(savedStatus)
            }
        }) { Text(actionTitle(RegistryActionIds.APP_UNDO, languageTag)) }
        DesktopListSortMenu(
            location = destination,
            currentSort = currentSort,
            languageTag = languageTag,
            enabled = loaded && !busy,
            onSelectSort = { sort ->
                actions.work.run({ workspace.setListSort(destination, sort) }) { actions.onStatusChange(savedStatus) }
            },
        )
        if (smart?.id == RegistryDestinationIds.REVIEW && lists.fadedSweepItems.isNotEmpty()) {
            val sweepLabel = remember(lists.fadedSweepItems.size, languageTag) {
                DesktopFadeSweepRules.weeklyNoticeCopy(lists.fadedSweepItems.size, languageTag).reviewLabel
            }
            OutlinedButton(enabled = !busy, onClick = { modals.showFadeSweep = true }) {
                Text(sweepLabel)
            }
        }
        if (project != null) {
            TextButton(enabled = !busy, onClick = {
                actions.openEditor(placeEditor(RegistryPromptIds.NEW_SECTION, languageTag) { title ->
                    workspace.addSection(title, project)
                })
            }) { Text(actionTitle(RegistryActionIds.SECTION_NEW, languageTag)) }
        }
        if (place != null) {
            val currentPlaceProjectId = (place.location as? DesktopLocation.Project)?.id
            val isCurrentChecklist = currentPlaceProjectId != null && currentPlaceProjectId in lists.checklistProjectIds
            Box {
                TextButton(enabled = !busy, onClick = { modals.headerPlaceMenuOpen = true }) {
                    Text("⋯")
                }
                DesktopPlaceContextMenu(
                    expanded = modals.headerPlaceMenuOpen,
                    location = place.location,
                    isChecklist = isCurrentChecklist,
                    languageTag = languageTag,
                    onDismissRequest = { modals.headerPlaceMenuOpen = false },
                    onRename = { actions.openPlaceRename(place.location) },
                    onDelete = { actions.openPlaceDelete(place.location) },
                    isShared = currentPlaceProjectId != null && currentPlaceProjectId in lists.projectShares,
                    onNewProjectInArea = (place.location as? DesktopLocation.Area)?.let { areaLoc ->
                        {
                            modals.newProjectInitialAreaId = areaLoc.id
                            modals.newProjectInitialChecklistMode = null
                            modals.showNewProjectDialog = true
                        }
                    },
                    onMoveProject = currentPlaceProjectId?.let { pid -> { modals.movingProjectId = pid } },
                    onShareProject = if (live != null) {
                        currentPlaceProjectId?.let { pid -> { modals.sharingProjectId = pid } }
                    } else null,
                    onUseAsChecklist = currentPlaceProjectId?.let { pid ->
                        { actions.work.run({ workspace.toggleProjectChecklistMode(pid) }) { actions.onStatusChange(savedStatus) } }
                    },
                    onMarkProjectDone = currentPlaceProjectId?.let { pid ->
                        { actions.work.run({ workspace.markProjectDone(pid) }) { actions.onStatusChange(savedStatus) } }
                    },
                    onCancelProject = currentPlaceProjectId?.let { pid ->
                        { actions.work.run({ workspace.cancelProject(pid) }) { actions.onStatusChange(savedStatus) } }
                    },
                )
            }
        }
        val mode = input.mode
        if (mode is DesktopSyncMode.Fixture) {
            TextButton(enabled = !busy, onClick = actions.onToggleOnline) {
                Text(localized(if (input.online) "Go Offline" else "Go Online", languageTag))
            }
            TextButton(enabled = !busy, onClick = {
                actions.work.run({ mode.workspace.sync() }, writes = false) {
                    actions.onStatusChange(sentStatus(it.pushedOperations, languageTag))
                }
            }) { Text(localized("Sync", languageTag)) }
        }
    }
}

@Composable
private fun DesktopDoOverlay(
    doing: DesktopDoState?,
    doFullHere: Boolean,
    doScreenData: DesktopDoScreenData?,
    doDetails: OpenTaskEditorState?,
    today: DesktopLocation.Smart,
    lists: DesktopTaskLists,
    leaveStore: TaskLeaveStore,
    workspace: DesktopTaskWorkspace,
    languageTag: String,
    isDarkTheme: Boolean,
    busy: Boolean,
    savedStatus: String,
    modals: DesktopTasksModalState,
    actions: DesktopTasksActions,
) {
    if (doing != null && doFullHere) {
        DesktopDoScreen(
            doing = doing,
            data = doScreenData,
            languageTag = languageTag,
            isDark = isDarkTheme,
            busy = busy,
            nowProvider = workspace::now,
            onShowList = { actions.onFullDoSessionChange(null) },
            onDone = {
                val next = DesktopDoScreenRules.nextTodayTask(lists.rows(today), lists.snapshotsById, doing.taskId)
                leaveStore.noteLocal(listOf(doing.taskId))
                actions.work.run({ workspace.completeDo(doing) }) {
                    actions.onFullDoSessionChange(null)
                    modals.doAfterDone = DesktopDoAfterDonePanel(next?.id)
                    actions.onStatusChange(savedStatus)
                }
            },
            onStop = {
                actions.work.run({ workspace.stopDo(doing.sessionId) }) { stopped ->
                    if (stopped) {
                        actions.onFullDoSessionChange(null)
                        modals.stopNoteSessionId = doing.sessionId
                    }
                }
            },
            onLater = { modals.doLaterFor = doing },
            onSetLength = { minutes ->
                actions.work.run({ workspace.setDoLength(doing.sessionId, minutes) }) { actions.onDoingChange(it) }
            },
            onAddStep = { title ->
                actions.work.run({ workspace.addChecklistItem(doing.taskId, title) }) { actions.onStatusChange(savedStatus) }
            },
            // Capture is a plain Inbox task (docs/DO_SPEC.md §4).
            onCapture = { text ->
                actions.work.run({ workspace.add(text) }) { actions.onStatusChange(savedStatus) }
            },
            // Details (#1509): the task page's own blocks and handlers, read again after each write.
            details = doDetails?.takeIf { it.task.id == doing.taskId },
            detailsExtras = { state ->
                actions.taskExtras(state, false, {}, null, {}) { refreshed -> actions.onDoDetailsChange(refreshed) }
            },
            onSaveNotes = { state, notes ->
                leaveStore.noteLocal(listOf(state.task.id))
                actions.work.run({
                    workspace.saveText(state.task, state.task.title, notes)
                    actions.loadEditorState(state.task.id)
                }) { refreshed ->
                    actions.onDoDetailsChange(refreshed)
                    actions.onStatusChange(savedStatus)
                }
            },
        )
    } else {
        modals.doAfterDone?.let { panel ->
            val next = panel.nextTaskId?.let { id ->
                lists.rows(today).firstOrNull { it.id == id }?.takeIf {
                    lists.snapshotsById[id]?.status == RegistryEntityEnums.TaskStatus.OPEN
                }
            }
            DesktopDoAfterDone(
                next = next,
                languageTag = languageTag,
                busy = busy,
                onDoNext = { id -> actions.handleTaskAction(id, RegistryActionIds.TASK_DO, false) },
                onShowList = { modals.doAfterDone = null },
            )
        }
    }
}

@Composable
private fun DesktopTaskDialogs(
    workspace: DesktopTaskWorkspace,
    lists: DesktopTaskLists,
    outline: List<DesktopPlace>,
    today: DesktopLocation.Smart,
    project: DesktopLocation.Project?,
    leaveStore: TaskLeaveStore,
    selectionController: DesktopSelectionController,
    busy: Boolean,
    error: String?,
    savedStatus: String,
    languageTag: String,
    modals: DesktopTasksModalState,
    actions: DesktopTasksActions,
) {
    val scope = rememberCoroutineScope()
    modals.quickFind?.let { search ->
        DesktopQuickFind(search, languageTag, onClose = { modals.quickFind = null }) { target ->
            modals.quickFind = null
            when (target) {
                is QuickFindTarget.Area -> actions.onDestinationChange(DesktopLocation.Area(target.areaId))
                is QuickFindTarget.Project -> actions.onDestinationChange(DesktopLocation.Project(target.projectId))
                is QuickFindTarget.Task -> actions.openTask(target.taskId, target)
            }
        }
    }
    modals.editor?.let { edit ->
        EditNameDialog(
            edit, busy, error, languageTag,
            onDismiss = { modals.editor = null },
            onPick = { picked ->
                // A checked row reopens; an active row is already on the list, so the dialog closes (#896).
                if (picked.isChecked) {
                    actions.work.run({ workspace.reopenChecklistRow(picked.taskId) }) {
                        modals.editor = null
                        actions.onStatusChange(savedStatus)
                    }
                } else {
                    modals.editor = null
                }
            },
        ) { value ->
            actions.work.run({ edit.save(value) }) { next ->
                if (next != null) actions.onDestinationChange(next)
                modals.editor = null
                actions.onStatusChange(savedStatus)
            }
        }
    }
    if (modals.taskPageHostMode == DesktopTaskPageHostMode.Dialog && modals.movingTask == null) {
        modals.editingTask?.let { state ->
            val task = state.task
            DesktopTaskEditor(
                task = task,
                conversation = state.conversation,
                today = workspace.today(),
                now = workspace.now(),
                languageTag = languageTag,
                busy = busy,
                error = error,
                onDismiss = actions.closeTaskPage,
                onTaskAction = { actionId -> actions.handleTaskAction(task.id, actionId, true) },
                extras = actions.taskExtras(
                    state,
                    modals.focusChecklistAdd,
                    { modals.focusChecklistAdd = false },
                    modals.openEditorPanel,
                    { modals.openEditorPanel = null },
                ) { refreshed -> modals.editingTask = refreshed },
                hostMode = DesktopTaskPageHostMode.Dialog,
                textFlushHolder = modals.textFlushHolder,
                onCommitText = actions.commitTaskText,
                onSubDialogOpenChange = { modals.taskSubDialogOpen = it },
                openSendBackInitially = modals.openSendBackInitially,
                onEdit = { change, done -> actions.applyTaskEdit(task, change, done) },
            )
        }
    }
    val currentProjectSections = project?.let { lists.places.sections[it.id].orEmpty() }.orEmpty()
    modals.movingTask?.let { id ->
        val showsInbox = remember(id) { !lists.allInInbox(setOf(id)) }
        val moveProjectId = lists.snapshotsById[id]?.project ?: project?.id
        val moveSections = moveProjectId?.let { lists.places.sections[it].orEmpty() }.orEmpty()
        MoveTaskDialog(
            places = outline,
            showsInbox = showsInbox,
            busy = busy,
            error = error,
            languageTag = languageTag,
            currentProjectId = moveProjectId,
            currentSections = moveSections,
            onDismiss = { modals.movingTask = null },
        ) { place ->
            leaveStore.noteLocal(listOf(id))
            actions.work.run({ workspace.move(id, place.location) }) {
                // The toolbar's Undo reverses the move; the dialog holds a moment on the picked row.
                actions.onStatusChange(movedStatus(1, place.title, languageTag))
                scope.launch {
                    delay(RegistryMovePicker.SELECTED_HOLD_MS)
                    modals.movingTask = null
                }
            }
        }
    }
    modals.batchMoving?.let { ids ->
        val showsInbox = remember(ids) { !lists.allInInbox(ids) }
        MoveTaskDialog(
            places = outline,
            showsInbox = showsInbox,
            busy = busy,
            error = error,
            languageTag = languageTag,
            currentProjectId = project?.id,
            currentSections = currentProjectSections,
            onDismiss = { modals.batchMoving = null },
        ) { place ->
            leaveStore.noteLocal(ids)
            actions.work.run({ workspace.batchMove(ids, place.location) }) {
                selectionController.clear()
                actions.onStatusChange(movedStatus(ids.size, place.title, languageTag))
                scope.launch {
                    delay(RegistryMovePicker.SELECTED_HOLD_MS)
                    modals.batchMoving = null
                }
            }
        }
    }
    modals.doLaterFor?.let { active ->
        val reasonDay by produceState<String?>(null, active.taskId) {
            value = workspace.task(active.taskId)?.let { record ->
                TaskViewRules.deadlineReasonDay(TaskSnapshot.from(record), workspace.today(), Instant.now())
            }
        }
        DesktopDoLaterDialog(
            deadlineReasonDay = reasonDay,
            title = actionTitle(RegistryActionIds.DO_LATER, languageTag),
            today = workspace.today(),
            taskOnToday = lists.rows(today).any { it.id == active.taskId },
            languageTag = languageTag,
            enabled = !busy,
            onBack = { modals.doLaterFor = null },
            onPick = { day ->
                leaveStore.noteLocal(listOf(active.taskId))
                actions.work.run({ workspace.laterDo(active, day) }) { saved ->
                    modals.doLaterFor = null
                    if (saved && DesktopDoScreenRules.laterEndsDo(day)) actions.onFullDoSessionChange(null)
                    actions.onStatusChange(savedStatus)
                }
            },
        )
    }
    modals.stopNoteSessionId?.let { sessionId ->
        DesktopDoStopNoteDialog(
            sessionId = sessionId,
            languageTag = languageTag,
            busy = busy,
            onSaveNote = { note ->
                actions.work.run({ workspace.setDoNote(sessionId, note) }) {
                    modals.stopNoteSessionId = null
                    actions.onStatusChange(savedStatus)
                }
            },
            onDismiss = { modals.stopNoteSessionId = null },
        )
    }
    if (modals.showFadeSweep) {
        DesktopFadeSweepDialog(
            items = lists.fadedSweepItems,
            languageTag = languageTag,
            busy = busy,
            onKeep = { id ->
                leaveStore.noteLocal(listOf(id))
                actions.work.run({ workspace.keepFadedWithUndo(id) }) { actions.onStatusChange(savedStatus) }
            },
            onLetGo = { id ->
                leaveStore.noteLocal(listOf(id))
                actions.work.run({ workspace.letGoFadedWithUndo(id) }) { actions.onStatusChange(savedStatus) }
            },
            onLetRestGo = { ids ->
                leaveStore.noteLocal(ids)
                actions.work.run({ workspace.letRestGoFaded(ids) }) { actions.onStatusChange(savedStatus) }
            },
            onMarkCompleted = {
                actions.work.run({ workspace.markFadeSweepCompleted() })
            },
            onDismiss = { modals.showFadeSweep = false },
        )
    }
    if (modals.showNewProjectDialog) {
        DesktopNewProjectDialog(
            areas = lists.places.areas,
            initialAreaId = modals.newProjectInitialAreaId,
            languageTag = languageTag,
            busy = busy,
            initialChecklistMode = modals.newProjectInitialChecklistMode,
            onDismiss = { modals.showNewProjectDialog = false },
            onCreate = { title, areaId, checklistMode ->
                actions.work.run({ workspace.addProjectOrChecklist(title, areaId, checklistMode) }) { next ->
                    actions.onDestinationChange(next)
                    modals.showNewProjectDialog = false
                    actions.onStatusChange(savedStatus)
                }
            },
        )
    }
    modals.editingPlaceNotes?.let { notesTarget ->
        val currentPlaceNotes = lists.placeNotes[notesTarget].orEmpty()
        DesktopPlaceNotesDialog(
            initialNotes = currentPlaceNotes,
            isArea = notesTarget is DesktopLocation.Area,
            languageTag = languageTag,
            busy = busy,
            error = error,
            onDismiss = { modals.editingPlaceNotes = null },
            onSave = { nextNotes ->
                actions.work.run({ workspace.savePlaceNotes(notesTarget, nextNotes, currentPlaceNotes) }) {
                    modals.editingPlaceNotes = null
                    actions.onStatusChange(savedStatus)
                }
            },
        )
    }
    modals.movingProjectId?.let { projectId ->
        val currentAreaId = lists.places.place(DesktopLocation.Project(projectId))?.areaId
        DesktopMoveProjectToAreaDialog(
            areas = lists.places.areas,
            currentAreaId = currentAreaId,
            languageTag = languageTag,
            busy = busy,
            onDismiss = { modals.movingProjectId = null },
            onPick = { targetAreaId ->
                actions.work.run({ workspace.moveProjectToArea(projectId, targetAreaId) }) {
                    modals.movingProjectId = null
                    actions.onStatusChange(savedStatus)
                }
            },
        )
    }
    modals.deletingPlace?.let { (target, prompt) ->
        DesktopDeletePlaceDialog(
            prompt = prompt,
            busy = busy,
            onDismiss = { modals.deletingPlace = null },
            onConfirm = {
                actions.work.run({
                    when (target) {
                        is DesktopLocation.Area -> workspace.deleteArea(target.id)
                        is DesktopLocation.Project -> workspace.deleteProject(target.id)
                        is DesktopLocation.Section -> workspace.deleteSection(target.id)
                        is DesktopLocation.Smart -> Unit
                    }
                }) {
                    modals.deletingPlace = null
                    actions.onStatusChange(savedStatus)
                }
            },
        )
    }
    modals.assigningTaskId?.let { taskId ->
        val snapshot = lists.snapshotsById[taskId]
        val projectShare = snapshot?.project?.let { lists.projectShares[it] }
        if (projectShare != null) {
            DesktopAssignTaskDialog(
                share = projectShare,
                currentAssigneeId = snapshot.assignedTo,
                languageTag = languageTag,
                busy = busy,
                onDismiss = { modals.assigningTaskId = null },
                onPick = { memberId ->
                    modals.assigningTaskId = null
                    leaveStore.noteLocal(listOf(taskId))
                    actions.work.run({ workspace.assignTask(taskId, memberId) }) { actions.onStatusChange(savedStatus) }
                },
            )
        } else {
            modals.assigningTaskId = null
        }
    }
}

@Composable
private fun DesktopAccountAndSettingsDialogs(
    workspace: DesktopTaskWorkspace,
    mode: DesktopSyncMode,
    live: DesktopSyncMode.Live?,
    liveSync: SyncState?,
    liveDataVersion: Long,
    refusedWrite: app.septena.core.RefusedWriteNotice?,
    lists: DesktopTaskLists,
    destination: DesktopLocation,
    today: DesktopLocation.Smart,
    preferences: DesktopPreferences,
    onPreferencesChange: (DesktopPreferences) -> Unit,
    deviceName: String,
    status: String,
    savedStatus: String,
    isDarkTheme: Boolean,
    languageTag: String,
    anyModalOpen: Boolean,
    betaModel: DesktopBetaModel?,
    betaMember: Boolean,
    supportKey: String,
    planModel: DesktopPlanModel?,
    calendarModel: DesktopCalendarModel?,
    openExternalUrl: (String) -> Unit,
    modals: DesktopTasksModalState,
    actions: DesktopTasksActions,
) {
    val scope = rememberCoroutineScope()
    DesktopBetaFeedbackLayer(
        model = betaModel,
        supportClient = live?.supportClient,
        supportKey = supportKey,
        languageTag = languageTag,
        isDarkTheme = isDarkTheme,
        buttonShown = preferences.betaFeedbackButton,
        stepAside = anyModalOpen,
        openRequest = modals.betaOpenRequest,
        onFormOpenChange = { modals.betaFormOpen = it },
        diagnostics = actions.supportDiagnostics,
        onHide = { onPreferencesChange(preferences.copy(betaFeedbackButton = false)) },
        onOpenUrl = { url ->
            openExternalUrl(url)
            true
        },
    )
    refusedWrite?.let { notice ->
        RefusedWriteDialog(notice, languageTag) { live?.account?.sync?.acknowledgeRefusedWrite() }
    }
    if (modals.showShortcuts) {
        DesktopShortcutsDialog(
            languageTag = languageTag,
            onDismiss = { modals.showShortcuts = false },
        )
    }
    if (modals.showSettings) {
        DesktopSettingsDialog(
            languageTag = languageTag,
            preferences = preferences,
            onPreferencesChange = onPreferencesChange,
            syncState = liveSync,
            fixtureStatus = if (live == null) status else null,
            onSyncNow = if (live != null) {
                {
                    actions.onErrorClear()
                    live.account.sync.requestSync()
                }
            } else {
                {
                    actions.work.run({ (mode as DesktopSyncMode.Fixture).workspace.sync() }, writes = false) {
                        actions.onStatusChange(sentStatus(it.pushedOperations, languageTag))
                    }
                }
            },
            agentsPaused = lists.agentsPaused,
            onToggleAgentsPaused = { pause -> actions.work.run({ workspace.setAgentsPaused(pause) }) },
            agentIndexOptIn = lists.agentIndexOptIn,
            onToggleAgentIndexOptIn = { optedIn -> actions.work.run({ workspace.setAgentIndexOptIn(optedIn) }) },
            personalBrief = lists.personalBrief,
            onSavePersonalBrief = { text -> actions.work.run({ workspace.setPersonalBrief(text) }) },
            agentAreas = lists.places.areas.mapNotNull { place ->
                (place.location as? DesktopLocation.Area)?.let { DesktopAgentArea(it.id, place.title) }
            },
            exportBackup = live?.exportBackup,
            onSignOut = live?.let {
                {
                    modals.showSettings = false
                    it.signOut()
                }
            },
            appVersion = desktopClientVersion(),
            deviceName = deviceName,
            onDismiss = { modals.showSettings = false; modals.settingsPage = null },
            initialPage = modals.settingsPage,
            onDeleteAccount = live?.deleteAccount,
            taskStore = workspace.taskStore,
            attachmentStore = workspace.attachmentStore,
            workspace = workspace,
            platformId = live?.platformId ?: RegistryPlatformIds.WINDOWS,
            onImportCompleted = {
                actions.work.run({ Unit }, writes = true) { actions.onStatusChange(savedStatus) }
            },
            accessClient = live?.accessClient,
            calendarClient = live?.calendarClient,
            calendarHiddenTitles = lists.calendarHiddenTitles,
            onToggleCalendarHidden = { title, hidden ->
                actions.work.run({
                    workspace.setCalendarHidden(title, hidden)
                }) {
                    actions.onStatusChange(savedStatus)
                    if (!hidden && calendarModel != null && live != null) {
                        scope.launch {
                            runCatching { withContext(Dispatchers.IO) { live.account.sync.syncAndWait() } }
                            calendarModel.refreshEventsIfNeeded(
                                today = workspace.today(),
                                nowMillis = System.currentTimeMillis(),
                                force = true,
                            )
                        }
                    }
                }
            },
            onCalendarSourcesChanged = {
                if (calendarModel != null) {
                    scope.launch {
                        calendarModel.refreshEventsIfNeeded(
                            today = workspace.today(),
                            nowMillis = System.currentTimeMillis(),
                            force = true,
                        )
                    }
                }
            },
            supportClient = live?.supportClient,
            supportKey = supportKey,
            supportDiagnostics = actions.supportDiagnostics,
            betaMember = betaMember,
            onSendBetaFeedback = {
                modals.showSettings = false
                modals.betaOpenRequest++
            },
            onCopyToClipboard = DesktopAwtActions::copyToClipboard,
            onOpenUrl = { url ->
                openExternalUrl(url)
                true
            },
            onOpenKeyboardShortcuts = {
                modals.showSettings = false
                modals.showShortcuts = true
            },
            planModel = planModel,
            onOpenPlanSheet = { upsellId, initialTier ->
                modals.planSheetRequest = upsellId to initialTier
            },
        )
    }
    modals.sharingProjectId?.let { sharedProjectId ->
        DesktopShareProjectDialog(
            projectId = sharedProjectId,
            taskStore = workspace.taskStore,
            shareClient = live?.shareClient,
            languageTag = languageTag,
            dataVersion = liveDataVersion,
            onBeforeCreate = live?.let { l -> { l.account.sync.syncAndWait() } },
            onAfterMutation = {
                live?.account?.sync?.requestSync()
                actions.work.run({ Unit }, writes = false)
            },
            onOpenPlanUpsell = { upsellId ->
                modals.sharingProjectId = null
                modals.planSheetRequest = upsellId to DesktopPlanRegistry.recommendedTier(upsellId, planModel?.plan)
            },
            onDismiss = { modals.sharingProjectId = null },
            onEnded = {
                if ((destination as? DesktopLocation.Project)?.id == sharedProjectId ||
                    (destination as? DesktopLocation.Section)?.projectId == sharedProjectId
                ) {
                    actions.onDestinationChange(today)
                }
            },
        )
    }
    if (modals.showJoinShareDialog) {
        DesktopJoinShareDialog(
            taskStore = workspace.taskStore,
            shareClient = live?.shareClient,
            languageTag = languageTag,
            onJoined = {
                live?.account?.sync?.requestSync()
                actions.work.run({ Unit }, writes = false)
            },
            onDismiss = { modals.showJoinShareDialog = false },
        )
    }
    modals.planSheetRequest?.let { (upsellId, initialTier) ->
        DesktopPlanSheet(
            model = planModel,
            upsellId = upsellId,
            initialTier = initialTier,
            languageTag = languageTag,
            onOpenUrl = { url ->
                openExternalUrl(url)
                true
            },
            onDismiss = { modals.planSheetRequest = null },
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
                RegistryActionIds.TASK_OPEN,
                actionTitle(RegistryActionIds.TASK_OPEN, languageTag),
                icon = TaskMenuActionIcon.Open,
            ),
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
                RegistryActionIds.TASK_OPEN,
                actionTitle(RegistryActionIds.TASK_OPEN, languageTag),
                icon = TaskMenuActionIcon.Open,
            ),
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
                RegistryActionIds.TASK_DO,
                actionTitle(RegistryActionIds.TASK_DO, languageTag),
                icon = TaskMenuActionIcon.Do,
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
            TaskRowMenuAction(
                ASSIGN_ROW_ACTION_ID,
                DesktopProjectSharing.assignActionTitle(languageTag),
                needsAssignees = true,
                icon = TaskMenuActionIcon.Assign,
            ),
            TaskRowMenuAction(
                RegistryActionIds.TASK_SELECT,
                actionTitle(RegistryActionIds.TASK_SELECT, languageTag),
                icon = TaskMenuActionIcon.Select,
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
    onPick: (ChecklistSuggestion) -> Unit = {},
    onSave: (String) -> Unit,
) {
    var title by remember(edit) { mutableStateOf(edit.initialValue) }
    val focus = remember(edit) { FocusRequester() }
    val canSave = !busy && title.isNotBlank() && title.trim() != edit.initialValue
    LaunchedEffect(edit) { focus.requestFocus() }
    // Checklist add-field suggestions (#896): the core's matches, then Add "...". Typing alone changes nothing.
    var matches by remember(edit) { mutableStateOf<List<ChecklistSuggestion>?>(null) }
    LaunchedEffect(edit, title) {
        val suggest = edit.suggest
        matches = if (suggest == null) null else withContext(Dispatchers.IO) { runCatching { suggest(title) }.getOrNull() }
    }
    // Escape hides the list first; typing shows it again.
    var listDismissed by remember(edit) { mutableStateOf(false) }
    LaunchedEffect(title) { listDismissed = false }
    val showSuggestions = matches != null && title.isNotBlank() && !listDismissed
    val rowCount = if (showSuggestions) matches.orEmpty().size + 1 else 0
    // The row Return picks. Add "..." is last and starts selected, so Return adds as before.
    var highlighted by remember(edit) { mutableStateOf(0) }
    LaunchedEffect(matches) { highlighted = rowCount - 1 }
    fun pickHighlighted() {
        val list = matches.orEmpty()
        val row = highlighted.coerceIn(0, rowCount - 1)
        if (row < list.size) onPick(list[row]) else onSave(title)
    }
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
                                Key.Enter -> when {
                                    busy -> false
                                    showSuggestions -> { pickHighlighted(); true }
                                    canSave -> { onSave(title); true }
                                    else -> false
                                }
                                Key.DirectionDown -> if (showSuggestions) { highlighted = (highlighted + 1).coerceAtMost(rowCount - 1); true } else false
                                Key.DirectionUp -> if (showSuggestions) { highlighted = (highlighted - 1).coerceAtLeast(0); true } else false
                                Key.Escape -> when {
                                    busy -> false
                                    showSuggestions -> { listDismissed = true; true }
                                    else -> { onDismiss(); true }
                                }
                                else -> false
                            }
                        },
                )
                if (showSuggestions) {
                    val list = matches.orEmpty()
                    val addLabel = checklistAddTyped(title.trim(), languageTag)
                    val labels = list.map { it.label } + addLabel
                    Column {
                        labels.forEachIndexed { index, label ->
                            val isAdd = index == list.size
                            ListItem(
                                headlineContent = { Text(label) },
                                modifier = Modifier
                                    .clickable(enabled = !busy) { if (isAdd) onSave(title) else onPick(list[index]) }
                                    .background(
                                        if (index == highlighted) MaterialTheme.colorScheme.primary.copy(alpha = 0.12f) else Color.Transparent,
                                    ),
                            )
                        }
                    }
                }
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
    /** False when every task is in the Inbox already (#1860). */
    showsInbox: Boolean,
    busy: Boolean,
    error: String?,
    languageTag: String,
    /** Current project id and its sections; non-empty adds a Sections group at the top. */
    currentProjectId: String? = null,
    currentSections: List<DesktopPlace> = emptyList(),
    onDismiss: () -> Unit,
    onMove: (DesktopPlace) -> Unit,
) {
    // The row just picked: shown selected while the move runs and the dialog holds (#1665).
    var picked by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(error) { if (error != null) picked = null }
    val inbox = DesktopPlace(
        DesktopLocation.Smart(RegistryDestinationIds.INBOX),
        RegistryCatalog.destinationTitle(RegistryDestinationIds.INBOX, languageTag).orEmpty(),
    )
    val sectionGroup = if (currentProjectId != null && currentSections.isNotEmpty()) {
        listOf(
            "current-section:none" to DesktopPlace(
                DesktopLocation.Project(currentProjectId),
                noSectionTitle(languageTag),
            ),
        ) + currentSections.map { section -> "current-section:${section.location.key()}" to section }
    } else {
        emptyList()
    }
    val sectionsHeading = surfaceLabel(RegistryPlacesScreenIds.SECTIONS_HEADING, "label", languageTag)
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(actionTitle(RegistryActionIds.TASK_MOVE, languageTag)) },
        text = {
            Column {
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                LazyColumn(Modifier.heightIn(max = 320.dp)) {
                    if (sectionGroup.isNotEmpty()) {
                        if (sectionsHeading.isNotEmpty()) {
                            item(key = "group:sections") {
                                Text(
                                    text = sectionsHeading,
                                    style = MaterialTheme.typography.titleSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.padding(top = 4.dp, bottom = 4.dp),
                                )
                            }
                        }
                        items(sectionGroup, key = { it.first }) { (key, destination) ->
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = RegistryMovePicker.ROW_HEIGHT.dp)
                                    .clickable(enabled = !busy && picked == null) {
                                        picked = key
                                        onMove(destination)
                                    }
                                    .padding(start = 0.dp, end = 8.dp),
                            ) {
                                Text(destination.title, modifier = Modifier.weight(1f))
                                if (picked == key) Text("\u2713")
                            }
                        }
                        item(key = "group:sections-divider") {
                            HorizontalDivider(modifier = Modifier.padding(vertical = 4.dp))
                        }
                    }
                    items(listOfNotNull(inbox.takeIf { showsInbox }) + places, key = { it.location.key() }) { destination ->
                        val key = destination.location.key()
                        // Rows sit with no gap, `movePicker.rowHeight` tall (registry tokens.json).
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = RegistryMovePicker.ROW_HEIGHT.dp)
                                .clickable(enabled = !busy && picked == null) {
                                    picked = key
                                    onMove(destination)
                                }
                                .padding(start = placeIndent(destination).dp, end = 8.dp),
                        ) {
                            Text(destination.title, modifier = Modifier.weight(1f))
                            if (picked == key) Text("\u2713")
                        }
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

/** A failure whose message is already registry text in the person's language. */
private class ShownFailure(message: String) : IllegalStateException(message)

/** The error line for a failed change: registry text only, never a raw exception message (#1222). */
private fun failureText(failure: Exception, languageTag: String): String = when (failure) {
    is ShownFailure -> failure.message.orEmpty()
    is IOException -> localized("Can't reach Septena. Check your connection and try again.", languageTag)
    else -> localized("Could not save changes.", languageTag)
}

/** The status line after a move (surfaces.json `toasts.templates.movedBulk`): the toolbar's Undo reverses it. */
private fun movedStatus(count: Int, destination: String, languageTag: String): String = when (count) {
    1 -> localized("Moved to {destination}", languageTag)
    else -> localized("Moved {count} tasks to {destination}", languageTag).replace("{count}", count.toString())
}.replace("{destination}", destination)

/** The sync line after a manual sync (surfaces.json `desktopSync.sentOne` and `sentOther`). */
private fun sentStatus(count: Int, languageTag: String): String = when (count) {
    0 -> localized("Synced", languageTag)
    1 -> localized("1 change sent", languageTag)
    else -> localized("{count} changes sent", languageTag).replace("{count}", count.toString())
}

private const val ASSIGN_ROW_ACTION_ID = "assign"

/** The Checked group title (registry `checklistProjects.checked`). */
private fun checklistChecked(languageTag: String): String {
    val raw = RegistryCatalog.surface(RegistrySurfaceIds.CHECKLIST_PROJECTS)?.fields?.get("checked").stringValue().orEmpty()
    return RegistryCatalog.localizedString(raw, languageTag) ?: raw
}

