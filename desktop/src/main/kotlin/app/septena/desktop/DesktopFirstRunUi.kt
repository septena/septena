package app.septena.desktop

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.septena.core.JsonValue
import app.septena.core.WireTimestamp
import app.septena.transport.QrEncoder
import app.septena.transport.SeptenaAccessClient
import app.septena.ui.FruitAccents
import app.septena.desktop.workspace.AccountWorkspace
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.net.HttpURLConnection
import java.net.URL

// The first run's screens on Windows and Linux (#1533): the welcome before sign-in, and the modal after it.
// The steps, their words and their order come from registry/surfaces.json `firstRun` through
// [DesktopFirstRun]; this file draws a step by its `kind` and runs the closed set of actions the registry
// may name. It holds no copy of its own (ADR 0015).

/** Which screen the signed-out window shows (#1533). */
internal enum class WelcomeStage {
    /** The welcome: Create account and Sign in. */
    Welcome,

    /** The sign-in screen with the create-account step's words. */
    Create,

    /** The sign-in screen with the sign-in step's words. */
    SignIn,

    /** The plain sign-in screen: this device already saw the welcome. */
    Plain,
}

/** The first run wears Persimmon on every control, whatever accent the person picked (spec §3.1). */
@Composable
internal fun FirstRunTheme(isDarkTheme: Boolean, enabled: Boolean = true, content: @Composable () -> Unit) {
    if (!enabled) {
        content()
        return
    }
    val brand = FruitAccents.persimmon.color(isDarkTheme)
    val brandInk = FruitAccents.persimmon.check(isDarkTheme)
    MaterialTheme(
        colorScheme = MaterialTheme.colorScheme.copy(primary = brand, onPrimary = brandInk, secondary = brand, onSecondary = brandInk),
        typography = MaterialTheme.typography,
        shapes = MaterialTheme.shapes,
        content = content,
    )
}

/** The welcome (`firstRun.steps` `welcome`): Create account and Sign in. Both lead to the sign-in screen. */
@Composable
internal fun DesktopWelcomeScreen(languageTag: String, onStage: (WelcomeStage) -> Unit) {
    val step = remember(languageTag) { DesktopFirstRun.step("intro", languageTag) } ?: run {
        LaunchedEffect(Unit) { onStage(WelcomeStage.Plain) }
        return
    }
    fun perform(action: String) {
        when (action) {
            "createAccount" -> onStage(WelcomeStage.Create) // septena-lint:allow registry-id-literal
            "showSignIn" -> onStage(WelcomeStage.SignIn) // septena-lint:allow registry-id-literal
        }
    }
    Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 440.dp).fillMaxWidth().padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(step.title, style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
            if (step.body.isNotEmpty()) {
                Text(
                    step.body,
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
            }
            step.primary?.takeIf { it.action in DesktopFirstRun.SUPPORTED_ACTIONS }?.let { primary ->
                Button(onClick = { perform(primary.action) }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text(primary.title, style = MaterialTheme.typography.titleMedium)
                }
            }
            step.secondary?.takeIf { it.action in DesktopFirstRun.SUPPORTED_ACTIONS }?.let { secondary ->
                OutlinedButton(onClick = { perform(secondary.action) }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text(secondary.title, style = MaterialTheme.typography.titleMedium)
                }
            }
            for (link in step.links.filter { it.action in DesktopFirstRun.SUPPORTED_ACTIONS }) {
                TextButton(onClick = { perform(link.action) }) { Text(link.title) }
            }
        }
    }
}

/** The words of the sign-in screen for [stage] (the create-account or the account step), or null for the plain screen. */
internal fun welcomeSignInStep(stage: WelcomeStage, languageTag: String): FirstRunStep? = when (stage) {
    WelcomeStage.Create -> DesktopFirstRun.step("createAccount", languageTag) // septena-lint:allow registry-id-literal
    WelcomeStage.SignIn -> DesktopFirstRun.step("account", languageTag) // septena-lint:allow registry-id-literal
    else -> null
}

/** The quiet buttons under the sign-in screen's methods: the step's link to the other way in, and Back to the welcome. */
@Composable
internal fun WelcomeSignInFooter(step: FirstRunStep, languageTag: String, onStage: (WelcomeStage) -> Unit) {
    for (link in step.links.filter { it.action in DesktopFirstRun.SUPPORTED_ACTIONS }) {
        TextButton(onClick = {
            when (link.action) {
                "createAccount" -> onStage(WelcomeStage.Create) // septena-lint:allow registry-id-literal
                "showSignIn" -> onStage(WelcomeStage.SignIn) // septena-lint:allow registry-id-literal
            }
        }) { Text(link.title) }
    }
    TextButton(onClick = { onStage(WelcomeStage.Welcome) }) { Text(DesktopFirstRun.chrome("back", languageTag)) }
}

/** What the gate decided to show: the case, its steps, and what the account already holds. */
private class FirstRunRun(val case: FirstRunCase, val steps: List<FirstRunStep>, val agentCount: Int)

/**
 * The first run after sign-in (#1533): decides once per account whether this device owes a first run
 * ([FirstRunGate]), shows its steps in a modal (Back and Skip, one screen at a time), and at the end seeds
 * the starter project for a new account and stamps `onboardedAt` and this device's `welcomeSeenAt`. Closing
 * the modal (Escape) counts as finishing. Draws nothing when there is nothing to show.
 */
@Composable
internal fun DesktopFirstRunHost(
    workspace: DesktopTaskWorkspace,
    account: AccountWorkspace,
    accessClient: SeptenaAccessClient,
    platformId: String,
    languageTag: String,
    isDarkTheme: Boolean,
    signedInThisRun: Boolean,
    preferences: DesktopPreferences,
    onPreferencesChange: (DesktopPreferences) -> Unit,
    openUrl: (String) -> Boolean,
    copyToClipboard: (String) -> Boolean,
) {
    val scope = rememberCoroutineScope()
    val latestPreferences by rememberUpdatedState(preferences)
    val latestChange by rememberUpdatedState(onPreferencesChange)
    var run by remember(account) { mutableStateOf<FirstRunRun?>(null) }

    suspend fun stampDevice() {
        if (latestPreferences.welcomeSeenAt == null) {
            latestChange(latestPreferences.copy(welcomeSeenAt = WireTimestamp.format(account.clock.now())))
        }
    }

    suspend fun stampAccount() {
        if (workspace.onboardedAt() != null) return
        runCatching { workspace.stampOnboarded() }.onSuccess { account.noteLocalChange() }
    }

    LaunchedEffect(account) {
        val gate = FirstRunGate(
            onboardedAt = workspace::onboardedAt,
            established = workspace::accountIsEstablished,
            pull = { FirstRunGate.bounded { account.sync.syncAndWait() } },
        )
        when (val verdict = gate.resolve(signedInThisRun, latestPreferences.welcomeSeenAt != null)) {
            FirstRunVerdict.None, FirstRunVerdict.Undecided -> Unit
            is FirstRunVerdict.StampOnly -> {
                stampDevice()
                if (verdict.stampAccount) stampAccount()
            }
            is FirstRunVerdict.Show -> {
                // The account's connections, read once with a 2 s bound; no answer means "not connected" (spec §3.2).
                val agents = withTimeoutOrNull(2_000L) { runCatching { accessClient.access().agentCount }.getOrNull() } ?: 0
                val steps = DesktopFirstRun.path(verdict.case, platformId, agentConnected = agents > 0, languageTag = languageTag)
                val shown = FirstRunRun(verdict.case, steps, agents)
                if (steps.isEmpty()) {
                    // Nothing to show: the account is still set up once, with its starter project.
                    finishRun(shown, workspace, account, languageTag, ::stampDevice, ::stampAccount)
                } else {
                    run = shown
                }
            }
        }
    }

    val current = run ?: return
    FirstRunDialog(
        run = current,
        accessClient = accessClient,
        platformId = platformId,
        languageTag = languageTag,
        isDarkTheme = isDarkTheme,
        openUrl = openUrl,
        copyToClipboard = copyToClipboard,
        onFinish = {
            run = null
            scope.launch {
                withContext(NonCancellable) {
                    finishRun(current, workspace, account, languageTag, ::stampDevice, ::stampAccount)
                }
            }
        },
    )
}

/**
 * The end of the first run, for the last button, Skip on the last screen, and Escape alike. A new account gets
 * the starter project once (the seed comes before the stamp, as on Android: `onboardedAt` counts as prior use).
 */
private suspend fun finishRun(
    run: FirstRunRun,
    workspace: DesktopTaskWorkspace,
    account: AccountWorkspace,
    languageTag: String,
    stampDevice: suspend () -> Unit,
    stampAccount: suspend () -> Unit,
) {
    if (run.case == FirstRunCase.NewAccount && workspace.onboardedAt() == null) {
        runCatching { workspace.seedStarterProject(languageTag, includeAgentTask = run.agentCount == 0) }
        account.noteLocalChange()
    }
    stampAccount()
    stampDevice()
}

@Composable
private fun FirstRunDialog(
    run: FirstRunRun,
    accessClient: SeptenaAccessClient,
    platformId: String,
    languageTag: String,
    isDarkTheme: Boolean,
    openUrl: (String) -> Boolean,
    copyToClipboard: (String) -> Boolean,
    onFinish: () -> Unit,
) {
    var index by remember(run) { mutableStateOf(0) }
    val step = run.steps[index]
    val last = index == run.steps.lastIndex
    var interacted by remember(step.id) { mutableStateOf(false) }
    var lettersOptIn by remember(step.id) { mutableStateOf(false) }
    var lettersEmail by remember(step.id) { mutableStateOf("") }
    var lettersStatus by remember(step.id) { mutableStateOf(LettersStatus.Idle) }
    val scope = rememberCoroutineScope()

    fun advance() {
        if (last) onFinish() else index += 1
    }

    fun submitLetters() {
        val address = lettersEmail.trim()
        val endpoint = DesktopFirstRun.lettersUrl()
        if (address.isEmpty() || endpoint.isEmpty() || lettersStatus == LettersStatus.Sending) return
        lettersStatus = LettersStatus.Sending
        scope.launch {
            val code = withContext(Dispatchers.IO) { postLetters(endpoint, address, platformId) }
            lettersStatus = when (code) {
                in 200..299 -> LettersStatus.Sent.also { interacted = true }
                400 -> LettersStatus.BadEmail
                else -> LettersStatus.Failed
            }
        }
    }

    FirstRunTheme(isDarkTheme) {
        // Escape ends the welcome at once and stamps the flags as the last button does (spec §3.1).
        Dialog(onDismissRequest = onFinish, properties = DialogProperties(dismissOnClickOutside = false)) {
            Surface(shape = RoundedCornerShape(20.dp), tonalElevation = 3.dp, modifier = Modifier.widthIn(max = 540.dp).fillMaxWidth()) {
                Column(Modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    val progress = DesktopFirstRun.tourChrome("tourProgress", languageTag)
                        .replace("{n}", (index + 1).toString()).replace("{total}", run.steps.size.toString())
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        if (index > 0) {
                            TextButton(onClick = { index -= 1 }) { Text(DesktopFirstRun.chrome("back", languageTag)) }
                        }
                        Spacer(Modifier.weight(1f))
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier.semantics { contentDescription = progress },
                        ) {
                            for (dot in run.steps.indices) {
                                Box(
                                    Modifier.size(8.dp).background(
                                        if (dot == index) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant,
                                        CircleShape,
                                    ),
                                )
                            }
                        }
                        Spacer(Modifier.weight(1f))
                        TextButton(onClick = ::advance) { Text(DesktopFirstRun.tourChrome("tourSkip", languageTag)) }
                    }
                    Column(
                        Modifier.heightIn(max = 520.dp).verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(16.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        if (step.kind == "greeting" || step.kind == "finish") {
                            remember { loadDesktopWindowIcon() }?.let { icon ->
                                androidx.compose.foundation.Image(icon, null, Modifier.size(104.dp))
                            }
                        }
                        Text(step.title, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
                        if (step.body.isNotEmpty()) {
                            Text(
                                step.body,
                                style = MaterialTheme.typography.bodyLarge,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                textAlign = TextAlign.Center,
                            )
                        }
                        when (step.kind) {
                            "connectAgent" -> AgentChoices(step, accessClient, languageTag, openUrl, copyToClipboard) { interacted = true } // septena-lint:allow registry-id-literal
                            "devices" -> DevicesContent(step, languageTag, copyToClipboard) { interacted = true } // septena-lint:allow registry-id-literal
                            "letters" -> step.letters?.let { // septena-lint:allow registry-id-literal
                                LettersCard(
                                    letters = it,
                                    optIn = lettersOptIn,
                                    email = lettersEmail,
                                    status = lettersStatus,
                                    onOptIn = { checked ->
                                        lettersOptIn = checked
                                        if (!checked) lettersStatus = LettersStatus.Idle
                                    },
                                    onEmail = { next ->
                                        lettersEmail = next
                                        if (lettersStatus == LettersStatus.BadEmail || lettersStatus == LettersStatus.Failed) {
                                            lettersStatus = LettersStatus.Idle
                                        }
                                    },
                                    onSubmit = ::submitLetters,
                                )
                            }
                        }
                        step.footnote?.let {
                            Text(
                                it,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                textAlign = TextAlign.Center,
                            )
                        }
                    }
                    val sending = step.kind == "letters" && step.letters != null && lettersOptIn && lettersStatus != LettersStatus.Sent // septena-lint:allow registry-id-literal
                    val title = when {
                        sending -> if (lettersStatus == LettersStatus.Sending) step.letters?.sending else step.letters?.submit
                        interacted -> step.afterDone?.title
                        // A finish button that is not the last screen of its path says Continue (spec §3.1).
                        step.primary?.action == "finish" && !last -> DesktopFirstRun.tourChrome("tourContinue", languageTag) // septena-lint:allow registry-id-literal
                        else -> null
                    } ?: step.primary?.title
                    Button(
                        enabled = !sending || (lettersStatus != LettersStatus.Sending && lettersEmail.trim().isNotEmpty()),
                        onClick = { if (sending) submitLetters() else advance() },
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    ) { Text(title.orEmpty(), style = MaterialTheme.typography.titleMedium) }
                }
            }
        }
    }
}

/** One row per way to connect an agent: Claude opens its directory, the others copy their text. */
@Composable
private fun AgentChoices(
    step: FirstRunStep,
    accessClient: SeptenaAccessClient,
    languageTag: String,
    openUrl: (String) -> Boolean,
    copyToClipboard: (String) -> Boolean,
    onInteract: () -> Unit,
) {
    var copied by remember { mutableStateOf<String?>(null) }
    // The step confirms when the connection arrives (spec §4.1 B5): the agent's name, and the first message to send it.
    var connectedAgent by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(accessClient) {
        while (connectedAgent == null) {
            val access = withContext(Dispatchers.IO) { runCatching { accessClient.access() }.getOrNull() }
            access?.connections?.firstOrNull()?.let { connectedAgent = it.name }
            if (connectedAgent == null) delay(3_000L)
        }
    }
    val agent = connectedAgent
    if (agent != null && step.connected != null) {
        Surface(shape = RoundedCornerShape(16.dp), tonalElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(step.connected.title.replace("{agent}", agent), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                Text(step.connected.body.replace("{agent}", agent), style = MaterialTheme.typography.bodyMedium)
                val prompt = DesktopFirstRun.firstPrompt(languageTag)
                SelectionContainer { Text(prompt, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium) }
                OutlinedButton(onClick = {
                    onInteract()
                    if (copyToClipboard(prompt)) copied = PROMPT_COPIED
                }) { Text(settingsCopy(CLAUDE_CONNECTOR, if (copied == PROMPT_COPIED) "copied" else "copy", languageTag)) }
                Text(step.connected.tip, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        return
    }
    Surface(shape = RoundedCornerShape(16.dp), tonalElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            for (choice in step.choices) {
                AgentChoiceRow(choice, copied == choice.id, languageTag, openUrl, copyToClipboard, onInteract) { copied = choice.id }
            }
        }
    }
}

/** One way to connect an agent: what to do, and Open (its directory) or Copy (the server address or a command). */
@Composable
private fun AgentChoiceRow(
    choice: FirstRunChoice,
    copied: Boolean,
    languageTag: String,
    openUrl: (String) -> Boolean,
    copyToClipboard: (String) -> Boolean,
    onInteract: () -> Unit,
    onCopied: () -> Unit,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(choice.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            Text(choice.detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        val opens = choice.action == "openClaudeDirectory" // septena-lint:allow registry-id-literal
        OutlinedButton(onClick = {
            onInteract()
            if (opens) {
                openUrl(DesktopFirstRun.claudeDirectoryUrl())
            } else if (copyToClipboard(choice.value ?: DesktopFirstRun.connectorUrl())) {
                onCopied()
            }
        }) {
            Text(settingsCopy(CLAUDE_CONNECTOR, if (opens) "open" else if (copied) "copied" else "copy", languageTag))
        }
    }
}

/**
 * "Connect your agent" at the top of Settings, Agents (section `directories`, #1271): what a connected agent
 * does, one button per agent whose own directory lists Septena, and every other agent behind Other agents.
 */
@Composable
internal fun DesktopConnectAgentSection(
    languageTag: String,
    openUrl: (String) -> Boolean,
    copyToClipboard: (String) -> Boolean,
) {
    val step = remember(languageTag) {
        DesktopFirstRun.steps(languageTag).firstOrNull { it.kind == "connectAgent" } // septena-lint:allow registry-id-literal
    } ?: return
    val directories = remember { DesktopFirstRun.listedDirectories() }
    val others = remember(step) { step.choices.filter { choice -> directories.none { it.id == choice.id } } }
    var showOthers by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(step.title, style = MaterialTheme.typography.labelMedium)
        Text(step.body, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            for (directory in directories) {
                Button(onClick = { openUrl(directory.url) }) {
                    Text(settingsCopy(CLAUDE_CONNECTOR, "connectDirectory", languageTag).replace("{name}", directory.name))
                }
            }
            OutlinedButton(onClick = { showOthers = !showOthers }) {
                Text(settingsCopy(CLAUDE_CONNECTOR, "otherAgents", languageTag))
            }
        }
        AnimatedVisibility(showOthers) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                for (choice in others) {
                    AgentChoiceRow(choice, copied == choice.id, languageTag, openUrl, copyToClipboard, onInteract = {}) { copied = choice.id }
                }
            }
        }
    }
}

private const val PROMPT_COPIED = "prompt"

/** The settings copy owner of the connector buttons (`copy.claude_connector`: open, copy, copied). */
private const val CLAUDE_CONNECTOR = "claude_connector"

/** The `devices` step: the QR code to the get page for a second device to scan, and the link with Copy. */
@Composable
private fun DevicesContent(step: FirstRunStep, languageTag: String, copyToClipboard: (String) -> Boolean, onInteract: () -> Unit) {
    var copied by remember { mutableStateOf(false) }
    val url = DesktopFirstRun.getUrl()
    val link = url.removePrefix("https://")
    val qr = remember(url) { QrEncoder.encode(url) }
    Surface(shape = RoundedCornerShape(16.dp), tonalElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
        Column(
            Modifier.padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (qr != null) {
                SignInQrImage(qr)
                step.qrDetail?.let {
                    Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(link, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                OutlinedButton(onClick = {
                    onInteract()
                    if (copyToClipboard(url)) copied = true
                }) { Text(settingsCopy(CLAUDE_CONNECTOR, if (copied) "copied" else "copy", languageTag)) }
            }
        }
    }
}

private enum class LettersStatus { Idle, Sending, Sent, BadEmail, Failed }

@Composable
private fun LettersCard(
    letters: FirstRunLetters,
    optIn: Boolean,
    email: String,
    status: LettersStatus,
    onOptIn: (Boolean) -> Unit,
    onEmail: (String) -> Unit,
    onSubmit: () -> Unit,
) {
    Surface(shape = RoundedCornerShape(16.dp), tonalElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (status == LettersStatus.Sent) {
                Text(letters.sent, style = MaterialTheme.typography.bodyMedium)
                return@Column
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top) {
                Checkbox(checked = optIn, onCheckedChange = onOptIn)
                Column(Modifier.padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(letters.toggle, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                    Text(letters.toggleDetail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (optIn) {
                OutlinedTextField(
                    value = email,
                    onValueChange = onEmail,
                    placeholder = { Text(letters.placeholder) },
                    singleLine = true,
                    enabled = status != LettersStatus.Sending,
                    modifier = Modifier.fillMaxWidth(),
                )
                if (status == LettersStatus.Sending) CircularProgressIndicator(Modifier.size(20.dp))
                if (status == LettersStatus.BadEmail || status == LettersStatus.Failed) {
                    Text(
                        if (status == LettersStatus.BadEmail) letters.badEmail else letters.failed,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

/** Posts the opt-in to the letters list (`firstRun.lettersUrl`). Returns the status code, or 0 when the request failed. */
private fun postLetters(endpoint: String, email: String, platformId: String): Int = runCatching {
    val connection = (URL(endpoint).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 15_000
        readTimeout = 15_000
        doOutput = true
        setRequestProperty("Content-Type", "application/json")
    }
    try {
        val body = JsonValue.ObjectValue(
            mapOf(
                "email" to JsonValue.StringValue(email),
                "source" to JsonValue.StringValue("onboarding:$platformId"),
            ),
        ).canonicalJson()
        connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        connection.responseCode
    } finally {
        connection.disconnect()
    }
}.getOrElse { 0 }
