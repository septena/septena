package app.septena.desktop

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistrySignInMarks
import app.septena.core.generated.RegistrySignInMethodIds
import app.septena.core.stringValue
import app.septena.transport.SignInQr
import app.septena.desktop.account.AdoptedAccount
import app.septena.desktop.account.DeviceApproval
import app.septena.desktop.account.DeviceApprovalState
import app.septena.desktop.account.EmailSignIn
import app.septena.desktop.account.EmailSignInStep
import app.septena.desktop.account.PROVIDER_METHOD_IDS
import app.septena.desktop.account.ProviderSignIn
import app.septena.desktop.account.ProviderSignInStep
import app.septena.desktop.account.SignInError
import app.septena.desktop.account.deviceApprovalText
import app.septena.desktop.account.deviceSignInCopy
import app.septena.desktop.account.signInErrorText
import app.septena.desktop.account.signInMethodIcon
import app.septena.desktop.account.signInMethodName
import app.septena.desktop.account.signInMethodTitle
import app.septena.desktop.account.signInText
import app.septena.desktop.workspace.AccountSummary
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The desktop sign-in screen (#805), the same screen as Android `SignInMethodsPanel`: the heading, the
 * methods the server has on in sign-in.json order (the providers in the system browser (#1339), email code,
 * then "I use Septena on another device"), and the Terms line. Every line comes from `registry/sign-in.json`
 * and surfaces.json `deviceSignIn`. [methods] is null while `/v1/auth/methods` loads. [openProvider] claims
 * the return URL and opens the browser. [onSignedIn] runs after the session is stored.
 */
@Composable
internal fun DesktopSignInScreen(
    methods: List<String>?,
    device: DeviceApproval,
    email: EmailSignIn,
    provider: ProviderSignIn,
    failure: String?,
    languageTag: String,
    openUrl: (String) -> Unit,
    openProvider: (String) -> Unit,
    /** The first run's own title and line for this screen (#1533); null shows the sign-in heading and subheading. */
    heading: String? = null,
    subheading: String? = null,
    /** A new account leaves out device approval, as on Android (`forNewAccount`). */
    newAccount: Boolean = false,
    /** Quiet buttons under the Terms line: the other way in, and Back to the welcome. */
    footer: @Composable ColumnScope.() -> Unit = {},
    onSignedIn: (AdoptedAccount) -> Unit,
) {
    val providerState by provider.state.collectAsState()
    LaunchedEffect(providerState.step) {
        val step = providerState.step
        if (step is ProviderSignInStep.SignedIn) {
            onSignedIn(step.account)
            // The result code is spent: back to the methods, so a later sign-in on this screen reports again.
            provider.cancel()
        }
    }
    Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = 440.dp).fillMaxWidth().padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text(heading ?: signInText(languageTag, "copy", "heading"), style = MaterialTheme.typography.headlineSmall)
            failure?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            if (methods == null || providerState.busy) {
                CircularProgressIndicator()
                return@Column
            }
            val existing = providerState.step as? ProviderSignInStep.ExistingAccount
            if (existing != null) {
                ExistingAccountPanel(provider, existing, providerState.error, languageTag)
                return@Column
            }
            val shown = if (newAccount) methods.filter { it != RegistrySignInMethodIds.DEVICE } else methods
            val hasPrimary = shown.any { it != RegistrySignInMethodIds.DEVICE }
            if (hasPrimary) Text(subheading ?: signInText(languageTag, "copy", "subheading"))
            providerState.error?.let { Text(signInErrorText(it, languageTag), color = MaterialTheme.colorScheme.error) }
            for (id in shown) {
                when (id) {
                    in PROVIDER_METHOD_IDS -> OutlinedButton(
                        onClick = { provider.start(id, openProvider) },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        SignInProviderMark(id)
                        Spacer(Modifier.width(8.dp))
                        Text(signInMethodTitle(id, languageTag))
                    }
                    RegistrySignInMethodIds.EMAIL -> EmailSignInPanel(email, languageTag, onSignedIn)
                    RegistrySignInMethodIds.DEVICE -> DeviceSignInPanel(
                        device = device,
                        languageTag = languageTag,
                        startTitle = if (hasPrimary) signInMethodTitle(id, languageTag) else deviceSignInCopy("start", languageTag),
                        secondary = hasPrimary,
                        onSignedIn = onSignedIn,
                    )
                }
            }
            // Any account-creating method shows the Terms line under it (ADR 0047, #564).
            if (hasPrimary) SignInTermsLine(languageTag, openUrl)
            footer()
        }
    }
}

/**
 * A provider's own mark (`icons.json` `signInMarks`), as Android `SignInProviderMark`: Apple in the text
 * color, Google and Microsoft in their own colors.
 */
@Composable
private fun SignInProviderMark(methodId: String) {
    val token = signInMethodIcon(methodId) ?: return
    val mark = RegistrySignInMarks.markFor(token) ?: return
    val ink = MaterialTheme.colorScheme.onSurface
    val vector = remember(token, ink) {
        val builder = ImageVector.Builder(name = token, defaultWidth = 18.dp, defaultHeight = 18.dp, viewportWidth = 24f, viewportHeight = 24f)
        for (layer in mark.layers) {
            val fill = layer.argb?.let { Color(it.toInt()) } ?: ink
            builder.addPath(pathData = addPathNodes(layer.path), fill = SolidColor(fill))
        }
        builder.build()
    }
    Image(painter = rememberVectorPainter(vector), contentDescription = null, modifier = Modifier.size(18.dp))
}

/**
 * No silent linking (ADR 0047 decision 5), as Android `CollisionLinkPanel`: the provider's email already has
 * an account, so the emailed code signs in to it and adds the provider. Without a link token the screen says
 * how to add the provider by hand. Copy from sign-in.json `existingAccount`.
 */
@Composable
private fun ExistingAccountPanel(
    provider: ProviderSignIn,
    step: ProviderSignInStep.ExistingAccount,
    error: SignInError?,
    languageTag: String,
) {
    val scope = rememberCoroutineScope()
    var code by remember(step) { mutableStateOf("") }
    val name = signInMethodName(step.provider)
    fun fill(text: String) = text.replace("{email}", step.email).replace("{provider}", name)
    fun submit() { scope.launch { provider.verifyExistingAccount(code) } }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(signInText(languageTag, "existingAccount", "title"), style = MaterialTheme.typography.titleMedium)
        Text(fill(signInText(languageTag, "existingAccount", "detail")))
        if (step.linkToken != null) {
            OutlinedTextField(
                value = code,
                onValueChange = { typed -> code = typed.filter(Char::isDigit).take(ProviderSignIn.LINK_CODE_LENGTH) },
                label = { Text(signInText(languageTag, "email", "codeLabel")) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { submit() }),
                modifier = Modifier.fillMaxWidth(),
            )
            Button(enabled = code.length == ProviderSignIn.LINK_CODE_LENGTH, onClick = ::submit) {
                Text(signInText(languageTag, "email", "signIn")) // septena-lint:allow registry-id-literal
            }
        } else {
            Text(
                fill(signInText(languageTag, "existingAccount", "manualDetail")),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        error?.let { Text(signInErrorText(it, languageTag), color = MaterialTheme.colorScheme.error) }
        TextButton(onClick = { provider.cancel() }) { Text(signInText(languageTag, "manage", "cancel")) }
    }
}

/** Device approval (ADR 0016), as Android `DeviceSignInPanel`: the button, then the QR, the code and the wait. */
@Composable
private fun DeviceSignInPanel(
    device: DeviceApproval,
    languageTag: String,
    startTitle: String,
    secondary: Boolean,
    onSignedIn: (AdoptedAccount) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val state by device.state.collectAsState()
    var running by remember { mutableStateOf(false) }

    fun start() {
        if (running) return
        running = true
        scope.launch {
            try {
                val result = device.run()
                if (result is DeviceApprovalState.SignedIn) onSignedIn(result.account)
            } finally {
                running = false
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        when (val current = state) {
            DeviceApprovalState.Idle, DeviceApprovalState.Cancelled, is DeviceApprovalState.SignedIn ->
                // Below the email form the device way in is the second choice: an outlined button.
                if (secondary) {
                    OutlinedButton(enabled = !running, onClick = ::start) { Text(startTitle) }
                } else {
                    Button(enabled = !running, onClick = ::start) { Text(startTitle) }
                }
            DeviceApprovalState.Requesting -> Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                CircularProgressIndicator()
                Text(deviceSignInCopy("generating", languageTag))
            }
            is DeviceApprovalState.ShowingCode -> {
                Text(deviceSignInCopy("approve", languageTag))
                current.qr?.let { SignInQrImage(it) }
                Text(current.displayCode, style = MaterialTheme.typography.displaySmall, fontFamily = FontFamily.Monospace)
                Text(deviceSignInCopy("lifetime", languageTag))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    CircularProgressIndicator()
                    Text(deviceSignInCopy("awaiting", languageTag))
                }
                SignInCountdown(current.expiresAtMs, languageTag)
            }
            DeviceApprovalState.Expired, DeviceApprovalState.Declined, DeviceApprovalState.Unreachable -> {
                deviceApprovalText(current, languageTag)?.let { Text(it) }
                Button(enabled = !running, onClick = ::start) { Text(deviceSignInCopy("retry", languageTag)) }
            }
        }
    }
}

/** surfaces.json `deviceSignIn.countdown`: the time left on the shown code as m:ss, ticking each second. */
@Composable
private fun SignInCountdown(expiresAtMs: Long, languageTag: String) {
    val left by produceState(initialValue = secondsLeft(expiresAtMs), expiresAtMs) {
        while (true) {
            value = secondsLeft(expiresAtMs)
            if (value == 0L) break
            delay(1000L)
        }
    }
    val time = "%d:%02d".format(left / 60, left % 60)
    Text(deviceSignInCopy("countdown", languageTag).replace("{time}", time), style = MaterialTheme.typography.bodySmall)
}

private fun secondsLeft(deadlineMs: Long) = ((deadlineMs - System.currentTimeMillis()) / 1000L).coerceAtLeast(0L)

/**
 * The sign-in QR from the backend's module matrix, as Android draws it: black on white with the 4-module
 * quiet zone in both themes, since not every scanner reads an inverted QR. The code below it is the same.
 */
@Composable
internal fun SignInQrImage(qr: SignInQr) {
    Canvas(modifier = Modifier.size(220.dp)) {
        val quiet = 4
        val module = size.minDimension / (qr.size + quiet * 2)
        drawRect(Color.White)
        for (row in 0 until qr.size) {
            for (col in 0 until qr.size) {
                if (!qr.isDark(row, col)) continue
                drawRect(
                    Color.Black,
                    topLeft = Offset((col + quiet) * module, (row + quiet) * module),
                    // A hair of overlap so no seam shows between neighbouring modules.
                    size = Size(module + 0.5f, module + 0.5f),
                )
            }
        }
    }
}

/** Sign-in by a code sent by email (#169), as Android `EmailSignInPanel`: address, Send code, the code, Sign in. */
@Composable
private fun EmailSignInPanel(email: EmailSignIn, languageTag: String, onSignedIn: (AdoptedAccount) -> Unit) {
    val scope = rememberCoroutineScope()
    val state by email.state.collectAsState()
    var address by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    val busy = state.busy

    LaunchedEffect(state.step) {
        when (val step = state.step) {
            is EmailSignInStep.SignedIn -> {
                onSignedIn(step.account)
                // The code is spent: the form starts over, so a later sign-in on this screen reports again.
                address = ""
                email.differentEmail()
            }
            is EmailSignInStep.EnterCode -> code = ""
            EmailSignInStep.EnterEmail -> Unit
        }
    }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        when (val step = state.step) {
            EmailSignInStep.EnterEmail, is EmailSignInStep.SignedIn -> {
                OutlinedTextField(
                    value = address,
                    onValueChange = { address = it },
                    label = { Text(signInText(languageTag, "email", "emailLabel")) },
                    placeholder = { Text(signInText(languageTag, "email", "emailPlaceholder")) },
                    singleLine = true,
                    enabled = !busy,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Send, autoCorrectEnabled = false),
                    keyboardActions = KeyboardActions(onSend = { scope.launch { email.sendCode(address) } }),
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(enabled = !busy && address.isNotBlank(), onClick = { scope.launch { email.sendCode(address) } }) {
                    Text(signInText(languageTag, "email", "sendCode"))
                }
            }
            is EmailSignInStep.EnterCode -> {
                Text(signInText(languageTag, "email", "codeSent").replace("{email}", step.email))
                OutlinedTextField(
                    value = code,
                    onValueChange = { typed -> code = typed.filter(Char::isDigit).take(step.codeLength) },
                    label = { Text(signInText(languageTag, "email", "codeLabel")) },
                    singleLine = true,
                    enabled = !busy,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { scope.launch { email.verify(code) } }),
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(enabled = !busy && code.length == step.codeLength, onClick = { scope.launch { email.verify(code) } }) {
                    // A sign-in.json `email` copy key, not the first-run action id it happens to equal.
                    Text(signInText(languageTag, "email", "signIn")) // septena-lint:allow registry-id-literal
                }
                TextButton(enabled = !busy, onClick = { scope.launch { email.resend() } }) {
                    Text(signInText(languageTag, "email", "resend"))
                }
                TextButton(enabled = !busy, onClick = { email.differentEmail() }) {
                    Text(signInText(languageTag, "email", "differentEmail"))
                }
            }
        }
        if (busy) CircularProgressIndicator()
        state.error?.let { Text(signInErrorText(it, languageTag), color = MaterialTheme.colorScheme.error) }
    }
}

/** sign-in.json `copy.terms` with its two links (plans.json `legal`), opened by the host (`xdg-open` on Linux). */
@Composable
private fun SignInTermsLine(languageTag: String, openUrl: (String) -> Unit) {
    val template = signInText(languageTag, "copy", "terms")
    val legal = RegistryCatalog.document("plans").fields["legal"] as? JsonValue.ObjectValue
    val links = listOf(
        "{terms}" to (signInText(languageTag, "copy", "termsLabel") to legal?.fields?.get("terms").stringValue().orEmpty()),
        "{privacy}" to (signInText(languageTag, "copy", "privacyLabel") to legal?.fields?.get("privacy").stringValue().orEmpty()),
    )
    val style = TextLinkStyles(SpanStyle(textDecoration = TextDecoration.Underline))
    val text = buildAnnotatedString {
        var rest = template
        while (rest.isNotEmpty()) {
            val next = links.mapNotNull { link -> rest.indexOf(link.first).takeIf { it >= 0 }?.let { it to link } }
                .minByOrNull { it.first }
            if (next == null) {
                append(rest)
                break
            }
            val (index, link) = next
            val (label, url) = link.second
            append(rest.substring(0, index))
            if (url.isBlank()) append(label) else withLink(LinkAnnotation.Url(url, style) { runCatching { openUrl(url) } }) { append(label) }
            rest = rest.substring(index + link.first.length)
        }
    }
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

/** surfaces.json `accountSwitch`: the question before another account replaces this device's tasks. */
private val accountSwitch: JsonValue.ObjectValue?
    get() = RegistryCatalog.document("surfaces").fields["accountSwitch"] as? JsonValue.ObjectValue

/** One line of surfaces.json `accountSwitch.copy` by id, localized. */
internal fun accountSwitchCopy(id: String, languageTag: String): String {
    val entries = (accountSwitch?.fields?.get("copy") as? JsonValue.ArrayValue)?.values.orEmpty()
    val entry = entries.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id } as? JsonValue.ObjectValue
    val label = entry?.fields?.get("label").stringValue().orEmpty()
    return RegistryCatalog.localizedString(label, languageTag) ?: label
}

/** The question's message: what goes, then how much of it. Same lines as Android `accountSwitchMessage`. */
internal fun accountSwitchMessage(summary: AccountSummary, languageTag: String): String {
    fun count(one: String, other: String, n: Int) =
        if (n == 1) accountSwitchCopy(one, languageTag) else accountSwitchCopy(other, languageTag).replace("{count}", n.toString())
    val lines = mutableListOf(accountSwitchCopy("body", languageTag))
    lines += count("tasksOne", "tasksOther", summary.tasks)
    if (summary.unsent > 0) lines += count("unsentOne", "unsentOther", summary.unsent)
    return lines.joinToString("\n\n")
}

/**
 * The account-switch question, as Android `AccountSwitchDialog`. The three answers stack in Apple's
 * order: Export a Backup First, Replace (destructive), Cancel. Dismissing it is Cancel, which keeps this
 * device's tasks.
 */
@Composable
internal fun AccountSwitchDialog(summary: AccountSummary, languageTag: String, onAnswer: (SwitchAnswer) -> Unit) {
    val title = accountSwitch?.fields?.get("title").stringValue().orEmpty()
    AlertDialog(
        onDismissRequest = { onAnswer(SwitchAnswer.Cancel) },
        title = { Text(RegistryCatalog.localizedString(title, languageTag) ?: title) },
        text = { Text(accountSwitchMessage(summary, languageTag)) },
        confirmButton = {
            Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
                TextButton(onClick = { onAnswer(SwitchAnswer.ExportFirst) }) { Text(accountSwitchCopy("export", languageTag)) }
                TextButton(onClick = { onAnswer(SwitchAnswer.Replace) }) {
                    Text(accountSwitchCopy("replace", languageTag), color = MaterialTheme.colorScheme.error)
                }
                TextButton(onClick = { onAnswer(SwitchAnswer.Cancel) }) { Text(accountSwitchCopy("cancel", languageTag)) }
            }
        },
    )
}
