package app.septena.android.ui

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.android.sync.SyncState
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryLinks
import app.septena.core.stringValue
import app.septena.transport.SeptenaSupportClient
import app.septena.transport.SupportDiagnostics
import app.septena.transport.SupportMessage
import app.septena.transport.SupportScreenshot
import app.septena.transport.SupportSendException
import app.septena.ui.ChevronLeftGlyph
import java.text.DateFormat
import java.util.Date
import java.util.TimeZone
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// Contact Support (ADR 0054, docs/SUPPORT_SPEC.md §4): the same screen, fields, order and words as
// Apple's SupportView. Copy comes from registry surfaces.json `support`.

/** The Settings surface id (`settings.json` `contact_support`). */
internal const val CONTACT_SUPPORT = "contact_support"

/** surfaces.json `support`. */
private val supportSurface: JsonValue.ObjectValue?
    get() = RegistryCatalog.document("surfaces").fields["support"] as? JsonValue.ObjectValue

/** The ids of surfaces.json `support.copy`. */
@Suppress("EnumEntryName")
internal enum class SupportCopy {
    helpHint, helpLink, messageLabel, messagePlaceholder, emailFieldLabel, emailDetail, diagnosticsLabel,
    diagnosticsDetail, send, sending, sent, sendFailed, sendAgain, noMessages, fromYou, fromSeptena,
    emailRequired, tooManyMessages, unreadReply, closeTitle, getHelp,
    screenshotAdd, screenshotChoose, screenshotRemove, screenshotDetail, screenshotTooLarge,
    betaTitle, betaPlaceholder, betaDiagnosticsDetail, betaButtonLabel, betaButtonHide, betaButtonHidden,
}

internal fun supportTitle(languageTag: String): String =
    registryText(supportSurface?.fields?.get("title").stringValue(), languageTag)

internal fun supportCopy(id: SupportCopy, languageTag: String): String {
    val entries = (supportSurface?.fields?.get("copy") as? JsonValue.ArrayValue)?.values.orEmpty()
    val entry = entries.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id.name }
        as? JsonValue.ObjectValue
    return registryText(entry?.fields?.get("label").stringValue(), languageTag)
}

private sealed interface SendState {
    data object Idle : SendState
    data object Sending : SendState
    data object Sent : SendState
    data class Failed(val reason: SupportSendException.Reason) : SendState
}

/**
 * What diagnostics hold (spec §4 and §11.3). Never task content: the screen is a destination id
 * and the open task is its id, never a title. Runs on the IO dispatcher (it counts the outbox).
 *
 * Not filled on Android: `network` (it needs ACCESS_NETWORK_STATE, which the app does not hold),
 * `lastSyncRequestId` and `storeFailures` (Android keeps neither), and `appLog` (the app has no
 * in-memory log of its own yet).
 */
private fun diagnostics(
    context: Context,
    graph: AndroidAppGraph,
    signedIn: Boolean,
    syncState: SyncState,
    plan: AccountPlan?,
    languageTag: String,
): SupportDiagnostics {
    val info = runCatching { context.packageManager.getPackageInfo(context.packageName, 0) }.getOrNull()
    val configuration = context.resources.configuration
    val dark = (configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    return SupportDiagnostics(
        platform = "android",
        osVersion = Build.VERSION.RELEASE,
        deviceModel = Build.MODEL,
        appVersion = info?.versionName,
        build = info?.longVersionCode,
        signedIn = signedIn,
        lastSyncAt = (syncState as? SyncState.Synced)?.at?.toString(),
        lastSyncError = (syncState as? SyncState.Failed)?.message,
        plan = when (plan) {
            null -> null
            AccountPlan.Device -> "device"
            is AccountPlan.Free -> "free"
            is AccountPlan.Trial -> "trial"
            is AccountPlan.Plus -> if (plan.isPro) "pro" else "plus"
        },
        locale = languageTag,
        timeZone = TimeZone.getDefault().id,
        screen = graph.supportWhere.screen,
        openTaskId = graph.supportWhere.openTaskId,
        freeDiskMB = runCatching { context.filesDir.usableSpace / (1024L * 1024L) }.getOrNull(),
        appearance = if (dark) "dark" else "light",
        windowSize = "${configuration.screenWidthDp}x${configuration.screenHeightDp}dp",
        pendingWrites = runCatching { graph.taskStore.outboxCount().toLong() }.getOrNull(),
        extra = mapOf(
            "sdkInt" to Build.VERSION.SDK_INT.toLong(),
            "manufacturer" to Build.MANUFACTURER.orEmpty().take(60),
            "fontScale" to configuration.fontScale.toString(),
            "syncState" to (syncState::class.simpleName ?: "unknown"),
        ),
    )
}

/**
 * Get help on an error notice (docs/SUPPORT_SPEC.md §12): opens Contact Support over the screen with
 * diagnostics on. The message carries the request id of the last failed request (`SupportRequestId`).
 */
@Composable
internal fun GetHelpButton(graph: AndroidAppGraph, languageTag: String, modifier: Modifier = Modifier) {
    var open by rememberSaveable { mutableStateOf(false) }
    var shot by remember { mutableStateOf<Bitmap?>(null) }
    val openForm = rememberSupportOpener { captured ->
        shot = captured
        open = true
    }
    TextButton(onClick = openForm, modifier = modifier) { Text(supportCopy(SupportCopy.getHelp, languageTag)) }
    if (open) {
        SupportFormDialog(graph, beta = false, screenshot = shot, diagnosticsOnOpen = true, onClose = { open = false; shot = null })
    }
}

/** Settings ▸ About ▸ Contact Support: the row, with a dot while a reply is unread. */
@Composable
internal fun ContactSupportRow(label: String?, env: SettingsSurfaceEnv, languageTag: String) {
    val title = label ?: return
    var open by rememberSaveable { mutableStateOf(false) }
    var shot by remember { mutableStateOf<Bitmap?>(null) }
    var unread by remember { mutableStateOf(0) }
    // The form opens with a picture of the screen behind it (spec §11.1).
    val openForm = rememberSupportOpener { captured ->
        shot = captured
        open = true
    }
    LaunchedEffect(open) {
        if (!open) {
            unread = runCatching {
                withContext(Dispatchers.IO) { env.graph.support.conversation(env.graph.supportKeys.key()).unread }
            }.getOrDefault(unread)
        }
    }
    val dotLabel = supportCopy(SupportCopy.unreadReply, languageTag)
    ListItem(
        headlineContent = { Text(title, color = MaterialTheme.colorScheme.primary) },
        trailingContent = if (unread > 0) {
            {
                Box(
                    Modifier
                        .size(8.dp)
                        .background(MaterialTheme.colorScheme.primary, CircleShape)
                        .semantics { contentDescription = dotLabel },
                )
            }
        } else {
            null
        },
        modifier = Modifier.fillMaxWidth().clickable(onClick = openForm),
    )
    if (open) {
        Dialog(
            onDismissRequest = { open = false; shot = null },
            properties = DialogProperties(usePlatformDefaultWidth = false),
        ) {
            ContactSupportScreen(
                env.graph,
                env.signedIn,
                env.syncState,
                languageTag,
                onClose = { open = false; shot = null },
                initialScreenshot = shot,
            )
        }
    }
}

/**
 * The Contact Support form. [beta] is beta feedback (spec §11.2): its own title and placeholder.
 * A tester always sends diagnostics, so the toggle is hidden and `betaDiagnosticsDetail` says so.
 * [initialScreenshot] is the picture of the window the form opened over.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ContactSupportScreen(
    graph: AndroidAppGraph,
    signedIn: Boolean,
    syncState: SyncState,
    languageTag: String,
    onClose: () -> Unit,
    beta: Boolean = false,
    initialScreenshot: Bitmap? = null,
    /** Get help on an error notice opens the form with diagnostics on (spec §12). */
    diagnosticsOnOpen: Boolean = false,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var messages by remember { mutableStateOf<List<SupportMessage>>(emptyList()) }
    var text by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var includeDiagnostics by rememberSaveable { mutableStateOf(diagnosticsOnOpen) }
    var sendState by remember { mutableStateOf<SendState>(SendState.Idle) }
    val tester by graph.beta.state.collectAsStateWithLifecycle()
    val alwaysDiagnostics = beta || tester != null
    val plans = remember(graph) { PlanSettingsModel(graph) }
    LaunchedEffect(signedIn) { runCatching { plans.refresh(signedIn) } }
    // One image per message: the window picture, a picked image, or none.
    var screenshot by remember { mutableStateOf(initialScreenshot) }
    var encoded by remember { mutableStateOf<SupportScreenshot?>(null) }
    var encoding by remember { mutableStateOf(false) }
    var tooLarge by remember { mutableStateOf(false) }
    LaunchedEffect(screenshot) {
        val image = screenshot
        encoded = null
        if (image == null) return@LaunchedEffect
        encoding = true
        val bytes = encodeScreenshot(image)
        encoding = false
        if (bytes == null) {
            tooLarge = true
            screenshot = null
        } else {
            encoded = bytes
        }
    }
    val pickImage = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) {
            scope.launch {
                tooLarge = false
                decodePickedImage(context, uri)?.let { screenshot = it }
            }
        }
    }
    val needsEmail = !signedIn
    fun copy(id: SupportCopy) = supportCopy(id, languageTag)

    LaunchedEffect(Unit) {
        runCatching {
            withContext(Dispatchers.IO) {
                val key = graph.supportKeys.key()
                val conversation = graph.support.conversation(key)
                messages = conversation.messages
                if (conversation.unread > 0) graph.support.markRead(key)
            }
        }
    }

    val canSend = sendState != SendState.Sending && !encoding && text.isNotBlank() && (!needsEmail || email.isNotBlank())

    fun send() {
        if (!canSend) return
        sendState = SendState.Sending
        scope.launch {
            val outcome = runCatching {
                withContext(Dispatchers.IO) {
                    graph.support.send(
                        messageId = UUID.randomUUID().toString().lowercase(),
                        text = text.trim().take(SeptenaSupportClient.MESSAGE_MAX_CHARS),
                        email = if (needsEmail) email.trim() else null,
                        diagnostics = if (alwaysDiagnostics || includeDiagnostics) {
                            diagnostics(context, graph, signedIn, syncState, plans.plan, languageTag)
                        } else {
                            null
                        },
                        supportKey = graph.supportKeys.key(),
                        screenshot = encoded.takeIf { screenshot != null },
                    )
                }
            }
            outcome.onSuccess { stored ->
                if (messages.none { it.id == stored.id }) messages = messages + stored
                text = ""
                screenshot = null
                sendState = SendState.Sent
            }.onFailure { error ->
                sendState = SendState.Failed((error as? SupportSendException)?.reason ?: SupportSendException.Reason.FAILED)
            }
        }
    }

    Scaffold(
        modifier = Modifier.fillMaxSize(),
        topBar = {
            TopAppBar(
                title = { Text(if (beta) copy(SupportCopy.betaTitle) else supportTitle(languageTag)) },
                navigationIcon = {
                    IconButton(
                        onClick = onClose,
                        modifier = Modifier.semantics { contentDescription = copy(SupportCopy.closeTitle) },
                    ) {
                        ChevronLeftGlyph(tint = MaterialTheme.colorScheme.onSurface)
                    }
                },
            )
        },
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(padding)
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (messages.isEmpty()) {
                Text(copy(SupportCopy.noMessages), color = MaterialTheme.colorScheme.onSurfaceVariant)
            } else {
                messages.forEach { message -> SupportMessageRow(message, languageTag) }
            }
            HorizontalDivider()

            ListItem(
                headlineContent = { Text(copy(SupportCopy.helpLink), color = MaterialTheme.colorScheme.primary) },
                supportingContent = { Text(copy(SupportCopy.helpHint)) },
                trailingContent = { Text("↗", color = MaterialTheme.colorScheme.onSurfaceVariant) },
                modifier = Modifier.fillMaxWidth().clickable { openUrl(context, RegistryLinks.HELP) },
            )

            OutlinedTextField(
                value = text,
                onValueChange = {
                    text = it.take(SeptenaSupportClient.MESSAGE_MAX_CHARS)
                    if (sendState != SendState.Sending) sendState = SendState.Idle
                },
                label = { Text(copy(SupportCopy.messageLabel)) },
                placeholder = { Text(copy(if (beta) SupportCopy.betaPlaceholder else SupportCopy.messagePlaceholder)) },
                minLines = 4,
                maxLines = 12,
                modifier = Modifier.fillMaxWidth(),
            )
            if (needsEmail) {
                OutlinedTextField(
                    value = email,
                    onValueChange = { email = it },
                    label = { Text(copy(SupportCopy.emailFieldLabel)) },
                    supportingText = { Text(copy(SupportCopy.emailDetail)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                    modifier = Modifier.fillMaxWidth(),
                )
            }

            ScreenshotSection(
                screenshot = screenshot,
                canAddWindow = initialScreenshot != null,
                tooLarge = tooLarge,
                languageTag = languageTag,
                onAddWindow = { tooLarge = false; screenshot = initialScreenshot },
                onChoose = {
                    pickImage.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                },
                onRemove = { tooLarge = false; screenshot = null },
            )

            if (alwaysDiagnostics) {
                Text(
                    copy(SupportCopy.betaDiagnosticsDetail),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 16.dp),
                )
            } else {
                ListItem(
                    headlineContent = { Text(copy(SupportCopy.diagnosticsLabel)) },
                    supportingContent = { Text(copy(SupportCopy.diagnosticsDetail)) },
                    trailingContent = { Switch(checked = includeDiagnostics, onCheckedChange = { includeDiagnostics = it }) },
                    modifier = Modifier.fillMaxWidth().clickable { includeDiagnostics = !includeDiagnostics },
                )
            }

            Button(onClick = ::send, enabled = canSend, modifier = Modifier.fillMaxWidth()) {
                if (sendState == SendState.Sending) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                    Spacer(Modifier.width(8.dp))
                    Text(copy(SupportCopy.sending))
                } else {
                    Text(copy(SupportCopy.send))
                }
            }

            when (val state = sendState) {
                SendState.Sent -> Text(copy(SupportCopy.sent), color = MaterialTheme.colorScheme.onSurfaceVariant)
                is SendState.Failed -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    val reason = when (state.reason) {
                        SupportSendException.Reason.EMAIL_REQUIRED -> copy(SupportCopy.emailRequired)
                        SupportSendException.Reason.RATE_LIMITED -> copy(SupportCopy.tooManyMessages)
                        SupportSendException.Reason.FAILED -> copy(SupportCopy.sendFailed)
                    }
                    Text(reason, color = MaterialTheme.colorScheme.error)
                    TextButton(onClick = ::send, enabled = canSend) { Text(copy(SupportCopy.sendAgain)) }
                }
                SendState.Idle, SendState.Sending -> Unit
            }
        }
    }
}

/**
 * The screenshot row (spec §11.1): a thumbnail with Remove and Choose Image, or Add Screenshot
 * (the window picture the form opened over) and Choose Image when there is none.
 */
@Composable
private fun ScreenshotSection(
    screenshot: Bitmap?,
    canAddWindow: Boolean,
    tooLarge: Boolean,
    languageTag: String,
    onAddWindow: () -> Unit,
    onChoose: () -> Unit,
    onRemove: () -> Unit,
) {
    fun copy(id: SupportCopy) = supportCopy(id, languageTag)
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (screenshot != null) {
            val image = remember(screenshot) { screenshot.asImageBitmap() }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Image(
                    bitmap = image,
                    contentDescription = copy(SupportCopy.screenshotAdd),
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .height(160.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(8.dp)),
                )
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    TextButton(onClick = onRemove) { Text(copy(SupportCopy.screenshotRemove)) }
                    TextButton(onClick = onChoose) { Text(copy(SupportCopy.screenshotChoose)) }
                }
            }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (canAddWindow) TextButton(onClick = onAddWindow) { Text(copy(SupportCopy.screenshotAdd)) }
                TextButton(onClick = onChoose) { Text(copy(SupportCopy.screenshotChoose)) }
            }
        }
        Text(
            copy(SupportCopy.screenshotDetail),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 12.dp),
        )
        if (tooLarge) {
            Text(
                copy(SupportCopy.screenshotTooLarge),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier.padding(horizontal = 12.dp),
            )
        }
    }
}

@Composable
private fun SupportMessageRow(message: SupportMessage, languageTag: String) {
    val who = if (message.isReply) {
        val septena = supportCopy(SupportCopy.fromSeptena, languageTag)
        message.authorName?.let { "$septena · $it" } ?: septena
    } else {
        supportCopy(SupportCopy.fromYou, languageTag)
    }
    val time = remember(message.createdAtMs) {
        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(message.createdAtMs))
    }
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                who,
                style = MaterialTheme.typography.labelMedium,
                color = if (message.isReply) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            Text(time, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text(message.text)
    }
}
