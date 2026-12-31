package app.septena.desktop

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import app.septena.core.AgentAccessCopy
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryCountPhraseIds
import app.septena.core.generated.RegistryDeviceLogos
import app.septena.core.generated.RegistryLinks
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.stringValue
import app.septena.transport.AccessDevice
import app.septena.transport.AccountAccess
import app.septena.transport.AgentConnection
import app.septena.transport.IcalFeed
import app.septena.transport.SeptenaAccessClient
import app.septena.transport.SeptenaSupportClient
import app.septena.transport.SupportDiagnostics
import app.septena.transport.SupportMessage
import app.septena.transport.SupportScreenshot
import app.septena.transport.SupportSendException
import app.septena.ui.countPhrase
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.security.SecureRandom
import java.text.DateFormat
import java.util.Base64
import java.util.Date
import java.util.UUID

/** State holder for Connected Agents & Devices backed by [SeptenaAccessClient]. */
internal class DesktopAccessModel(
    private val client: SeptenaAccessClient,
    private val scope: CoroutineScope,
) {
    var access by mutableStateOf<AccountAccess?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    suspend fun refresh() {
        loading = true
        try {
            access = withContext(Dispatchers.IO) { client.access() }
            error = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure.message ?: failure.toString()
        } finally {
            loading = false
        }
    }

    fun renameAgent(agent: AgentConnection, name: String) = perform {
        client.renameAgent(agent.id, name.trim().ifEmpty { null })
    }

    fun disconnectAgent(agent: AgentConnection) = perform {
        client.disconnect(agent.id)
    }

    fun signOutDevice(device: AccessDevice) = perform {
        client.signOutDevice(device.sid)
    }

    /** Runs one access change (ADR 0096), then reloads the agents. */
    fun changeAccess(action: suspend () -> Unit) = perform(action)

    private fun perform(action: suspend () -> Unit) {
        scope.launch {
            var failed: String? = null
            try {
                withContext(Dispatchers.IO) { action() }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                failed = failure.message ?: failure.toString()
            }
            refresh()
            if (failed != null) error = failed
        }
    }
}

/**
 * Connected Agents & Devices management section (`SeptenaAccessClient`).
 * Gracefully hidden when [client] is null (e.g., `--fixture` mode).
 */
@Composable
internal fun DesktopConnectedAccessSection(
    client: SeptenaAccessClient?,
    languageTag: String,
    /** The live areas in sidebar order, for an agent's Lists (ADR 0096). */
    agentAreas: List<DesktopAgentArea> = emptyList(),
    /** True while Pause all agents is on; that state shows first (#1916). */
    allAgentsPaused: Boolean = false,
) {
    if (client == null) return
    val scope = rememberCoroutineScope()
    val model = remember(client) { DesktopAccessModel(client, scope) }
    var renamingAgent by remember { mutableStateOf<AgentConnection?>(null) }
    var draftAgentName by remember { mutableStateOf("") }
    var disconnectingAgent by remember { mutableStateOf<AgentConnection?>(null) }
    var signingOutDevice by remember { mutableStateOf<AccessDevice?>(null) }
    var openAgentId by remember { mutableStateOf<String?>(null) }
    val accessCopy = remember(languageTag) { AgentAccessCopy.load(languageTag) }

    LaunchedEffect(client) { model.refresh() }

    val renamePrompt = remember(languageTag) { desktopRegistryPrompt(RegistryPromptIds.RENAME_AGENT, languageTag) }
    val disconnectLabel = remember(languageTag) {
        desktopRegistryPrompt(RegistryPromptIds.DISCONNECT_AGENT, languageTag).confirmTitle
    }
    val signOutTitle = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.ACCOUNT_SIGN_OUT, languageTag = languageTag).orEmpty()
    }
    val access = model.access

    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // Connected agents
        Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    settingsCopy("access_agents", "title", languageTag),
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.primary,
                )
                if (access != null) {
                    // No plan limits agents (ADR 0091 §1): the header counts them, with no slots.
                    Text(
                        countPhrase(RegistryCountPhraseIds.AGENTS, access.agentCount, languageTag),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else if (model.loading) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                }
            }

            access?.connections.orEmpty().forEach { agent ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(agent.name, style = MaterialTheme.typography.bodyMedium)
                        Text(
                            listOfNotNull(
                                accessCopy.pause.paused.takeIf { agent.paused },
                                desktopAgentDetailLine(agent, languageTag),
                            ).joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        TextButton(onClick = { openAgentId = if (openAgentId == agent.id) null else agent.id }) {
                            Text(accessCopy.accessTitle)
                        }
                        TextButton(onClick = {
                            draftAgentName = agent.name
                            renamingAgent = agent
                        }) {
                            Text(renamePrompt.title)
                        }
                        TextButton(onClick = { disconnectingAgent = agent }) {
                            Text(disconnectLabel, color = MaterialTheme.colorScheme.error)
                        }
                    }
                }
                if (openAgentId == agent.id) {
                    DesktopAgentAccessPanel(
                        agent = agent,
                        client = client,
                        areas = agentAreas,
                        languageTag = languageTag,
                        allAgentsPaused = allAgentsPaused,
                        onChange = model::changeAccess,
                    )
                }
            }
        }

        HorizontalDivider()

        // Signed-in devices
        Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    desktopSettingsPageTitle("devices_access", "Devices", languageTag),
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.primary,
                )
                if (access != null) {
                    // No plan limits devices (ADR 0091 §1): the header counts them, with no slots.
                    Text(
                        countPhrase(RegistryCountPhraseIds.DEVICES, access.devices.size, languageTag),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            access?.devices.orEmpty().forEach { device ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(desktopDeviceName(device.client, languageTag), style = MaterialTheme.typography.bodyMedium)
                        Text(
                            desktopDeviceActiveLine(device, languageTag),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (device.current) {
                        Text(
                            settingsCopy("access_devices", "currentDevice", languageTag),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    } else {
                        TextButton(onClick = { signingOutDevice = device }) {
                            Text(signOutTitle, color = MaterialTheme.colorScheme.error)
                        }
                    }
                }
            }
        }

        model.error?.let { msg ->
            Text(
                msg,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
            )
        }
    }

    renamingAgent?.let { agent ->
        AlertDialog(
            onDismissRequest = { renamingAgent = null },
            title = { Text(renamePrompt.title) },
            text = {
                OutlinedTextField(
                    value = draftAgentName,
                    onValueChange = { draftAgentName = it.take(MAX_DESKTOP_AGENT_NAME) },
                    label = { Text(renamePrompt.placeholder) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    renamingAgent = null
                    model.renameAgent(agent, draftAgentName)
                }) {
                    Text(renamePrompt.confirmTitle)
                }
            },
            dismissButton = {
                TextButton(onClick = { renamingAgent = null }) {
                    Text(desktopPromptCancelTitle(languageTag))
                }
            },
        )
    }

    disconnectingAgent?.let { agent ->
        val prompt = desktopRegistryPrompt(RegistryPromptIds.DISCONNECT_AGENT, languageTag, name = agent.name)
        AlertDialog(
            onDismissRequest = { disconnectingAgent = null },
            title = { Text(prompt.title) },
            text = { Text(prompt.message) },
            confirmButton = {
                TextButton(onClick = {
                    disconnectingAgent = null
                    model.disconnectAgent(agent)
                }) {
                    Text(prompt.confirmTitle, color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { disconnectingAgent = null }) {
                    Text(desktopPromptCancelTitle(languageTag))
                }
            },
        )
    }

    signingOutDevice?.let { device ->
        val title = settingsCopy("access_devices", "signOutTitle", languageTag)
            .replace("{name}", desktopDeviceName(device.client, languageTag))
        AlertDialog(
            onDismissRequest = { signingOutDevice = null },
            title = { Text(title) },
            text = { Text(settingsCopy("access_devices", "signOutMessage", languageTag)) },
            confirmButton = {
                TextButton(onClick = {
                    signingOutDevice = null
                    model.signOutDevice(device)
                }) {
                    Text(signOutTitle, color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { signingOutDevice = null }) {
                    Text(desktopPromptCancelTitle(languageTag))
                }
            },
        )
    }
}

/**
 * Private Calendar `.ics` feed controls (`SeptenaAccessClient`).
 * Gracefully hidden when [client] is null (e.g., `--fixture` mode).
 */
@Composable
internal fun DesktopCalendarFeedSection(
    client: SeptenaAccessClient?,
    languageTag: String,
    onCopyToClipboard: (String) -> Boolean = DesktopAwtActions::copyToClipboard,
    onOpenUrl: (String) -> Boolean = DesktopAwtActions::openExternalUrl,
) {
    if (client == null) return
    val scope = rememberCoroutineScope()
    var feed by remember { mutableStateOf<IcalFeed?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var copied by remember { mutableStateOf(false) }
    var confirmRotate by remember { mutableStateOf(false) }

    fun copy(id: String) = settingsCopy("calendar_detail", id, languageTag)

    LaunchedEffect(client) {
        try {
            feed = withContext(Dispatchers.IO) { client.icalFeed() }
            error = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure.message ?: failure.toString()
        }
    }

    fun updateFeed(enabled: Boolean? = null, scopeValue: String? = null, rotate: Boolean? = null) {
        if (busy) return
        scope.launch {
            busy = true
            copied = false
            try {
                feed = withContext(Dispatchers.IO) {
                    client.updateIcalFeed(enabled = enabled, scope = scopeValue, rotate = rotate)
                }
                error = null
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                error = failure.message ?: failure.toString()
            } finally {
                busy = false
            }
        }
    }

    val current = feed
    val enabled = current?.enabled == true

    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            copy("feedHeader"),
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.primary,
        )
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(copy("feedToggle"), style = MaterialTheme.typography.bodyMedium)
            Switch(
                checked = enabled,
                enabled = current != null && !busy,
                onCheckedChange = { updateFeed(enabled = it) },
            )
        }

        if (current != null && enabled) {
            Text(
                copy("include"),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            listOf(ICAL_SCOPE_ALL to copy("scopeAll"), ICAL_SCOPE_TIMED to copy("scopeTimed")).forEach { (value, label) ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(enabled = !busy) { updateFeed(scopeValue = value) },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(
                        selected = current.scope == value,
                        enabled = !busy,
                        onClick = { updateFeed(scopeValue = value) },
                    )
                    Text(label, style = MaterialTheme.typography.bodyMedium)
                }
            }

            current.webcalUrl?.let { webcal ->
                SelectionContainer {
                    Text(
                        webcal,
                        fontFamily = FontFamily.Monospace,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        enabled = !busy,
                        onClick = { copied = onCopyToClipboard(webcal) },
                    ) {
                        Text(
                            if (copied) settingsCopy("sync_account_status", "copied", languageTag)
                            else copy("copyUrl"),
                        )
                    }
                    OutlinedButton(
                        enabled = !busy,
                        onClick = { onOpenUrl(webcal) },
                    ) {
                        Text(copy("openInCalendar"))
                    }
                    TextButton(
                        enabled = !busy,
                        onClick = { confirmRotate = true },
                    ) {
                        Text(copy("rotate"), color = MaterialTheme.colorScheme.error)
                    }
                }
            }
        }

        error?.let { msg ->
            Text(msg, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        }

        Text(
            copy("feedFooter"),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }

    if (confirmRotate) {
        AlertDialog(
            onDismissRequest = { confirmRotate = false },
            title = { Text(copy("rotateTitle")) },
            text = { Text(copy("rotateMessage")) },
            confirmButton = {
                TextButton(onClick = {
                    confirmRotate = false
                    updateFeed(rotate = true)
                }) {
                    Text(copy("rotate"), color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmRotate = false }) {
                    Text(desktopPromptCancelTitle(languageTag))
                }
            },
        )
    }
}

/**
 * Entry row/button for Contact Support (`SeptenaSupportClient`).
 * Gracefully hidden when [client] is null (e.g., `--fixture` mode).
 */
@Composable
internal fun DesktopContactSupportRow(
    client: SeptenaSupportClient?,
    supportKey: String,
    languageTag: String,
    signedIn: Boolean = true,
    diagnosticsProvider: (() -> SupportDiagnostics?)? = null,
    /** An account in the beta always sends diagnostics (spec §11.2). */
    tester: Boolean = false,
    onOpenUrl: (String) -> Boolean = DesktopAwtActions::openExternalUrl,
) {
    if (client == null) return
    val capture = LocalDesktopWindowCapture.current
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    var shot by remember { mutableStateOf<ImageBitmap?>(null) }
    var unread by remember { mutableStateOf(0) }

    LaunchedEffect(client, supportKey, open) {
        if (!open) {
            unread = runCatching {
                withContext(Dispatchers.IO) { client.conversation(supportKey).unread }
            }.getOrDefault(unread)
        }
    }

    val unreadDesc = desktopSupportCopy(DesktopSupportCopyId.unreadReply, languageTag)
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        OutlinedButton(onClick = {
            // The picture of the window as it is now, taken before the form opens (spec §11.1).
            scope.launch {
                shot = capture?.capture()
                open = true
            }
        }) {
            Text(desktopSupportTitle(languageTag))
        }
        if (unread > 0) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .background(MaterialTheme.colorScheme.primary, CircleShape)
                    .semantics { contentDescription = unreadDesc },
            )
        }
    }

    if (open) {
        DesktopContactSupportDialog(
            client = client,
            supportKey = supportKey,
            languageTag = languageTag,
            signedIn = signedIn,
            diagnosticsProvider = diagnosticsProvider,
            tester = tester,
            initialScreenshot = shot,
            onOpenUrl = onOpenUrl,
            onDismiss = {
                open = false
                shot = null
            },
        )
    }
}

/**
 * Get help on an error notice (docs/SUPPORT_SPEC.md §12): opens Contact Support with diagnostics on.
 * The message carries the request id of the last failed request (`SupportRequestId`, in the client).
 */
@Composable
internal fun DesktopGetHelpButton(
    client: SeptenaSupportClient,
    supportKey: String,
    languageTag: String,
    signedIn: Boolean = true,
    diagnosticsProvider: (() -> SupportDiagnostics?)? = null,
    onOpenUrl: (String) -> Boolean = DesktopAwtActions::openExternalUrl,
) {
    var open by remember { mutableStateOf(false) }
    TextButton(onClick = { open = true }) {
        Text(desktopSupportCopy(DesktopSupportCopyId.getHelp, languageTag))
    }
    if (open) {
        DesktopContactSupportDialog(
            client = client,
            supportKey = supportKey,
            languageTag = languageTag,
            signedIn = signedIn,
            diagnosticsProvider = diagnosticsProvider,
            onOpenUrl = onOpenUrl,
            diagnosticsOnOpen = true,
            onDismiss = { open = false },
        )
    }
}

private sealed interface DesktopSupportSendState {
    data object Idle : DesktopSupportSendState
    data object Sending : DesktopSupportSendState
    data object Sent : DesktopSupportSendState
    data class Failed(val reason: SupportSendException.Reason) : DesktopSupportSendState
}

/**
 * Contact Support conversation & message dialog (`SeptenaSupportClient`).
 */
@Composable
internal fun DesktopContactSupportDialog(
    client: SeptenaSupportClient,
    supportKey: String,
    languageTag: String,
    signedIn: Boolean = true,
    diagnosticsProvider: (() -> SupportDiagnostics?)? = null,
    /** Beta feedback (spec §11.2): its own title and placeholder, and diagnostics always on. */
    beta: Boolean = false,
    /** An account in the beta, opening the plain form: diagnostics are always on, the title stays. */
    tester: Boolean = false,
    /** The picture of the window the form opened over (spec §11.1). */
    initialScreenshot: ImageBitmap? = null,
    onOpenUrl: (String) -> Boolean = DesktopAwtActions::openExternalUrl,
    /** Get help on an error notice opens the form with diagnostics on. */
    diagnosticsOnOpen: Boolean = false,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val alwaysDiagnostics = (beta || tester) && diagnosticsProvider != null
    var screenshot by remember { mutableStateOf(initialScreenshot) }
    var encoded by remember { mutableStateOf<SupportScreenshot?>(null) }
    var tooLarge by remember { mutableStateOf(false) }
    var messages by remember { mutableStateOf<List<SupportMessage>>(emptyList()) }
    var text by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var includeDiagnostics by remember { mutableStateOf(diagnosticsOnOpen) }
    var sendState by remember { mutableStateOf<DesktopSupportSendState>(DesktopSupportSendState.Idle) }
    var loadingHistory by remember { mutableStateOf(true) }

    fun copy(id: DesktopSupportCopyId) = desktopSupportCopy(id, languageTag)

    LaunchedEffect(screenshot) {
        val image = screenshot
        encoded = null
        if (image == null) return@LaunchedEffect
        val bytes = encodeDesktopScreenshot(image)
        if (bytes == null) {
            tooLarge = true
            screenshot = null
        } else {
            encoded = bytes
        }
    }

    LaunchedEffect(client, supportKey) {
        loadingHistory = true
        runCatching {
            withContext(Dispatchers.IO) {
                val conv = client.conversation(supportKey)
                messages = conv.messages
                if (conv.unread > 0) client.markRead(supportKey)
            }
        }
        loadingHistory = false
    }

    val needsEmail = !signedIn
    // A picture still being encoded is not sent without it: Send waits for the bytes.
    val canSend = sendState != DesktopSupportSendState.Sending &&
        (screenshot == null || encoded != null) &&
        text.isNotBlank() &&
        (!needsEmail || email.isNotBlank())

    fun send() {
        if (!canSend) return
        sendState = DesktopSupportSendState.Sending
        scope.launch {
            val result = runCatching {
                withContext(Dispatchers.IO) {
                    val diagnostics = if (includeDiagnostics || alwaysDiagnostics) diagnosticsProvider?.invoke() else null
                    client.send(
                        messageId = UUID.randomUUID().toString().lowercase(),
                        text = text.trim().take(SeptenaSupportClient.MESSAGE_MAX_CHARS),
                        email = if (needsEmail) email.trim() else null,
                        diagnostics = diagnostics,
                        supportKey = supportKey,
                        screenshot = encoded.takeIf { screenshot != null },
                    )
                }
            }
            result.onSuccess { stored ->
                if (messages.none { it.id == stored.id }) {
                    messages = messages + stored
                }
                text = ""
                screenshot = null
                sendState = DesktopSupportSendState.Sent
            }.onFailure { failure ->
                val reason = (failure as? SupportSendException)?.reason ?: SupportSendException.Reason.FAILED
                sendState = DesktopSupportSendState.Failed(reason)
            }
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (beta) copy(DesktopSupportCopyId.betaTitle) else desktopSupportTitle(languageTag)) },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 460.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (loadingHistory && messages.isEmpty()) {
                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                } else if (messages.isEmpty()) {
                    Text(
                        copy(DesktopSupportCopyId.noMessages),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    messages.forEach { message ->
                        DesktopSupportMessageRow(message, languageTag)
                    }
                }

                HorizontalDivider()

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onOpenUrl(RegistryLinks.HELP) }
                        .padding(vertical = 4.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            copy(DesktopSupportCopyId.helpLink),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.primary,
                        )
                        Text(
                            copy(DesktopSupportCopyId.helpHint),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Text("↗", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }

                OutlinedTextField(
                    value = text,
                    onValueChange = {
                        text = it.take(SeptenaSupportClient.MESSAGE_MAX_CHARS)
                        if (sendState != DesktopSupportSendState.Sending) {
                            sendState = DesktopSupportSendState.Idle
                        }
                    },
                    label = { Text(copy(DesktopSupportCopyId.messageLabel)) },
                    placeholder = {
                        Text(copy(if (beta) DesktopSupportCopyId.betaPlaceholder else DesktopSupportCopyId.messagePlaceholder))
                    },
                    minLines = 3,
                    maxLines = 8,
                    modifier = Modifier.fillMaxWidth(),
                )

                if (needsEmail) {
                    OutlinedTextField(
                        value = email,
                        onValueChange = { email = it },
                        label = { Text(copy(DesktopSupportCopyId.emailFieldLabel)) },
                        supportingText = { Text(copy(DesktopSupportCopyId.emailDetail)) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                DesktopScreenshotSection(
                    screenshot = screenshot,
                    canAddWindow = initialScreenshot != null,
                    tooLarge = tooLarge,
                    languageTag = languageTag,
                    onAddWindow = {
                        tooLarge = false
                        screenshot = initialScreenshot
                    },
                    onChoose = {
                        scope.launch {
                            val path = withContext(Dispatchers.IO) {
                                DesktopAwtActions.chooseOpenFile(copy(DesktopSupportCopyId.screenshotChoose))
                            } ?: return@launch
                            val picked = decodePickedImage(path)
                            if (picked != null) {
                                tooLarge = false
                                screenshot = picked
                            }
                        }
                    },
                    onRemove = {
                        tooLarge = false
                        screenshot = null
                    },
                )

                if (alwaysDiagnostics) {
                    Text(
                        copy(DesktopSupportCopyId.betaDiagnosticsDetail),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else if (diagnosticsProvider != null) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { includeDiagnostics = !includeDiagnostics },
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                            Text(copy(DesktopSupportCopyId.diagnosticsLabel), style = MaterialTheme.typography.bodyMedium)
                            Text(
                                copy(DesktopSupportCopyId.diagnosticsDetail),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Switch(checked = includeDiagnostics, onCheckedChange = { includeDiagnostics = it })
                    }
                }

                Button(
                    onClick = ::send,
                    enabled = canSend,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    if (sendState == DesktopSupportSendState.Sending) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(8.dp))
                        Text(copy(DesktopSupportCopyId.sending))
                    } else {
                        Text(copy(DesktopSupportCopyId.send))
                    }
                }

                when (val state = sendState) {
                    DesktopSupportSendState.Sent -> Text(
                        copy(DesktopSupportCopyId.sent),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    is DesktopSupportSendState.Failed -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        val reason = when (state.reason) {
                            SupportSendException.Reason.EMAIL_REQUIRED -> copy(DesktopSupportCopyId.emailRequired)
                            SupportSendException.Reason.RATE_LIMITED -> copy(DesktopSupportCopyId.tooManyMessages)
                            SupportSendException.Reason.FAILED -> copy(DesktopSupportCopyId.sendFailed)
                        }
                        Text(reason, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                        TextButton(onClick = ::send, enabled = canSend) {
                            Text(copy(DesktopSupportCopyId.sendAgain))
                        }
                    }
                    DesktopSupportSendState.Idle, DesktopSupportSendState.Sending -> Unit
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text(copy(DesktopSupportCopyId.closeTitle))
            }
        },
    )
}

/**
 * The screenshot row (spec §11.1): a thumbnail with Remove and Choose Image, or Add Screenshot and Choose
 * Image when none is attached. One image per message.
 */
@Composable
private fun DesktopScreenshotSection(
    screenshot: ImageBitmap?,
    canAddWindow: Boolean,
    tooLarge: Boolean,
    languageTag: String,
    onAddWindow: () -> Unit,
    onChoose: () -> Unit,
    onRemove: () -> Unit,
) {
    fun copy(id: DesktopSupportCopyId) = desktopSupportCopy(id, languageTag)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (screenshot != null) {
            Image(
                bitmap = screenshot,
                contentDescription = copy(DesktopSupportCopyId.screenshotAdd),
                contentScale = ContentScale.Fit,
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 160.dp)
                    .clip(MaterialTheme.shapes.small)
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.small),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton(onClick = onRemove) { Text(copy(DesktopSupportCopyId.screenshotRemove)) }
                TextButton(onClick = onChoose) { Text(copy(DesktopSupportCopyId.screenshotChoose)) }
            }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (canAddWindow) TextButton(onClick = onAddWindow) { Text(copy(DesktopSupportCopyId.screenshotAdd)) }
                TextButton(onClick = onChoose) { Text(copy(DesktopSupportCopyId.screenshotChoose)) }
            }
        }
        Text(
            copy(DesktopSupportCopyId.screenshotDetail),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (tooLarge) {
            Text(
                copy(DesktopSupportCopyId.screenshotTooLarge),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
            )
        }
    }
}

@Composable
private fun DesktopSupportMessageRow(message: SupportMessage, languageTag: String) {
    val who = if (message.isReply) {
        val septena = desktopSupportCopy(DesktopSupportCopyId.fromSeptena, languageTag)
        message.authorName?.let { "$septena · $it" } ?: septena
    } else {
        desktopSupportCopy(DesktopSupportCopyId.fromYou, languageTag)
    }
    val time = remember(message.createdAtMs) {
        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(message.createdAtMs))
    }
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(
                who,
                style = MaterialTheme.typography.labelMedium,
                color = if (message.isReply) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                time,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Text(message.text, style = MaterialTheme.typography.bodySmall)
    }
}

/** Generates a 43-character base64url Contact Support key matching Android `SupportKeyStore`. */
internal fun generateDesktopSupportKey(): String {
    val bytes = ByteArray(32).also(SecureRandom()::nextBytes)
    return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
}

private fun desktopDeviceName(client: String?, languageTag: String): String {
    val lower = client?.lowercase().orEmpty()
    val id = when {
        client == "septask-ios" || client == "septena-ios" || lower.contains("ios") || lower.contains("iphone") || lower.contains("ipad") -> "deviceApplePhone"
        client == "septask-mac" || client == "septena-mac" || lower.contains("mac") -> "deviceMac"
        client == "septask-watch" || client == "septena-watch" || lower.contains("watch") -> "deviceWatch"
        lower.contains("android") -> "deviceAndroid"
        lower.contains("web") || lower.contains("browser") -> "deviceBrowser"
        lower.contains("windows") || lower == "win" || lower.startsWith("win32") ||
            lower.contains("linux") || lower.contains("orb") || lower.contains("tinyseptena") -> {
            return RegistryDeviceLogos.markFor(client).name
        }
        !client.isNullOrEmpty() -> return client
        else -> "deviceUnknown"
    }
    return settingsCopy("access_devices", id, languageTag)
}

private fun desktopDeviceActiveLine(device: AccessDevice, languageTag: String): String =
    settingsCopy("access_devices", "active", languageTag)
        .replace("{time}", desktopRelativeOrFormattedTime(device.lastSeenMs))

private fun desktopAgentDetailLine(agent: AgentConnection, languageTag: String): String {
    val used = settingsCopy("access_agents", "lastUsed", languageTag)
        .replace("{time}", desktopRelativeOrFormattedTime(agent.lastUsedMs))
    return if (agent.name == agent.clientName || agent.clientName.isBlank()) used else "${agent.clientName} · $used"
}

private fun desktopRelativeOrFormattedTime(ms: Long): String =
    DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(ms))

private data class DesktopAccessPrompt(
    val title: String,
    val message: String,
    val placeholder: String,
    val confirmTitle: String,
)

private fun desktopRegistryPrompt(id: String, languageTag: String, name: String = ""): DesktopAccessPrompt {
    val fields = RegistryCatalog.surface(id)?.fields.orEmpty()
    fun text(key: String) = fields[key].stringValue()?.let { localized(it, languageTag) }.orEmpty().replace("{name}", name)
    return DesktopAccessPrompt(text("title"), text("message"), text("placeholder"), text("confirmTitle"))
}

@Suppress("EnumEntryName")
internal enum class DesktopSupportCopyId {
    helpHint, helpLink, messageLabel, messagePlaceholder, emailFieldLabel, emailDetail, diagnosticsLabel,
    diagnosticsDetail, send, sending, sent, sendFailed, sendAgain, noMessages, fromYou, fromSeptena,
    emailRequired, tooManyMessages, unreadReply, closeTitle, getHelp,
    screenshotAdd, screenshotChoose, screenshotRemove, screenshotDetail, screenshotTooLarge,
    betaTitle, betaPlaceholder, betaDiagnosticsDetail, betaButtonLabel, betaButtonHide, betaButtonHidden,
}

private fun desktopSupportTitle(languageTag: String): String {
    val surface = RegistryCatalog.document("surfaces").fields["support"] as? JsonValue.ObjectValue
    val raw = surface?.fields?.get("title").stringValue().orEmpty()
    return if (raw.isNotEmpty()) localized(raw, languageTag) else localized("Contact Support", languageTag)
}

internal fun desktopSupportCopy(id: DesktopSupportCopyId, languageTag: String): String {
    val surface = RegistryCatalog.document("surfaces").fields["support"] as? JsonValue.ObjectValue
    val entries = (surface?.fields?.get("copy") as? JsonValue.ArrayValue)?.values.orEmpty()
    val entry = entries.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id.name }
        as? JsonValue.ObjectValue
    val raw = entry?.fields?.get("label").stringValue() ?: return id.name
    return localized(raw, languageTag)
}

private const val MAX_DESKTOP_AGENT_NAME = 40
private const val ICAL_SCOPE_ALL = "all"
private const val ICAL_SCOPE_TIMED = "timed"
