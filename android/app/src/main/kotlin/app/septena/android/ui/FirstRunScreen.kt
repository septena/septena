package app.septena.android.ui

import app.septena.ui.FruitAccents
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.clearAndSetSemantics
import app.septena.ui.CloseSmallGlyph
import app.septena.ui.RegistryIconGlyph
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.graphics.Color
import kotlinx.coroutines.withTimeoutOrNull
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.android.StarterProject
import app.septena.android.Welcome
import app.septena.android.WelcomeFacts
import app.septena.android.WelcomeScreen
import app.septena.android.TourCard
import app.septena.transport.QrEncoder
import app.septena.core.generated.RegistryFirstRunStepIds
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.stringValue
import app.septena.ui.ChevronLeftGlyph
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

// The first run on Android, as on iOS and the Mac (`SeptenaFirstRunView`, reworked 2026-11-29): a welcome
// with two ways in, Create account and Sign in, each opening its account step with the sign-in methods in
// place. Septena needs an account, so the welcome has no skip. After sign-in a new account sees the beta
// screen (every new account is in the beta, ADR 0078), then the agent step, then Your other devices (ADR 0076), then Today. An account that
// already exists sees "Welcome back", and an account the server does not enroll goes to the agent step or
// Today. The flow
// wears Persimmon whatever accent the user picked. Every step, its copy, its platforms and what each button
// does come from registry/surfaces.json `firstRun`. This file renders a step by its `kind` and runs the
// closed set of button actions the registry may name; it holds no copy of its own (ADR 0015).

private data class FirstRunButton(val title: String, val action: String)

private data class FirstRunPoint(val title: String, val detail: String)

private data class FirstRunStep(
    val id: String,
    val kind: String,
    val title: String,
    val body: String,
    val footnote: String?,
    val returningTitle: String?,
    val returningBody: String?,
    val skipWhen: String?,
    val requires: String?,
    val platforms: List<String>,
    val featureId: String?,
    val primary: FirstRunButton?,
    val secondary: FirstRunButton?,
    val afterDone: FirstRunButton? = null,
    /** The line under the QR code of the `devices` step (`qr.detail`). */
    val qrDetail: String? = null,
    /** Copy for the `letters` opt-in step. */
    val letters: FirstRunLetters? = null,
    /** Quiet text buttons under the primary one. */
    val links: List<FirstRunButton>,
    /** Lines for this platform only. */
    val hints: List<String>,
    val points: List<FirstRunPoint>,
    /** The agent rows of the `connectAgent` step. */
    val choices: List<FirstRunChoice>,
    /** The card that replaces the agent rows when an agent connects (`connected`). */
    val connected: FirstRunConnected? = null,
) {
    val isAccount: Boolean get() = kind == "account" || kind == "createAccount"
}

private data class FirstRunConnected(val title: String, val body: String, val tip: String, val fallbackAgent: String)

private data class FirstRunLetters(
    val toggle: String,
    val toggleDetail: String,
    val placeholder: String,
    val submit: String,
    val sending: String,
    val sent: String,
    val badEmail: String,
    val failed: String,
)

internal data class FirstRunChoice(
    val id: String,
    /** The provider logo id (`icons.json` `agentLogos`). */
    val logo: String?,
    val title: String,
    val detail: String,
    val action: String,
    val value: String?,
)

/**
 * The first-run button actions Android runs. The account steps' sign-in action needs no entry: those steps
 * render the sign-in panel in place of a primary button. The Apple importers never reach a button here.
 */
// First-run action ids, not the Get started step that shares the name `importTasks`.
private val SUPPORTED_ACTIONS = setOf("next", "finish", "createAccount", "showSignIn", "importTasks", "startLocal") // septena-lint:allow registry-id-literal

/** The step kinds this file draws. */
private val RENDERED_KINDS = setOf("greeting", "intro", "createAccount", "account", "connectAgent", "devices", "letters", "beta", "finish", "tour") // septena-lint:allow registry-id-literal

private val firstRun: JsonValue.ObjectValue?
    get() = RegistryCatalog.document("surfaces").fields["firstRun"] as? JsonValue.ObjectValue

/** Every way to connect an agent: the connect step's choices. Settings ▸ Agents lists them too. */
internal fun connectAgentChoices(languageTag: String): List<FirstRunChoice> =
    firstRunSteps(languageTag).firstOrNull { it.id == RegistryFirstRunStepIds.CONNECT_AGENT }?.choices.orEmpty()

/** The connect step's body: what a connected agent does. Settings ▸ Agents shows it above the buttons. */
internal fun connectAgentExplainer(languageTag: String): String =
    firstRunSteps(languageTag).firstOrNull { it.id == RegistryFirstRunStepIds.CONNECT_AGENT }?.body.orEmpty()

internal class AgentDirectory(val id: String, val name: String, val logo: String?, val url: String)

/** The agents whose own directory lists Septena (`firstRun.connectAgent.directories`), in registry order. */
internal fun listedAgentDirectories(): List<AgentDirectory> {
    val connect = firstRun?.fields?.get("connectAgent") as? JsonValue.ObjectValue // septena-lint:allow registry-id-literal
    return (connect?.fields?.get("directories") as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { raw ->
        val fields = (raw as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
        AgentDirectory(
            id = fields["id"].stringValue() ?: return@mapNotNull null,
            name = fields["name"].stringValue() ?: return@mapNotNull null,
            logo = fields["logo"].stringValue(),
            // An entry that is not listed has no url.
            url = fields["url"].stringValue() ?: return@mapNotNull null,
        )
    }
}

private fun firstRunSteps(languageTag: String): List<FirstRunStep> {
    fun text(value: JsonValue?): String = registryText(value.stringValue(), languageTag)
    fun optText(value: JsonValue?): String? = value.stringValue()?.let { registryText(it, languageTag) }
    fun strings(value: JsonValue?): List<String> =
        (value as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull(JsonValue?::stringValue)
    fun button(value: JsonValue?): FirstRunButton? {
        val fields = (value as? JsonValue.ObjectValue)?.fields ?: return null
        val action = fields["action"].stringValue() ?: return null
        return FirstRunButton(text(fields["title"]), action)
    }
    val steps = (firstRun?.fields?.get("steps") as? JsonValue.ArrayValue)?.values.orEmpty()
    return steps.mapNotNull { raw ->
        val f = (raw as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
        FirstRunStep(
            id = f["id"].stringValue() ?: return@mapNotNull null,
            kind = f["kind"].stringValue().orEmpty(),
            title = text(f["title"]),
            body = text(f["body"]),
            footnote = optText(f["footnote"]),
            returningTitle = optText(f["returningTitle"]),
            returningBody = optText(f["returningBody"]),
            skipWhen = f["skipWhen"].stringValue(),
            requires = f["requires"].stringValue(),
            platforms = strings(f["platforms"]),
            featureId = f["featureId"].stringValue(),
            primary = button(f["primary"]),
            secondary = button(f["secondary"]),
            afterDone = button(f["afterDone"]),
            qrDetail = ((f["qr"] as? JsonValue.ObjectValue)?.fields?.get("detail")).stringValue()?.let { registryText(it, languageTag) },
            letters = (f["letters"] as? JsonValue.ObjectValue)?.fields?.let { lt ->
                FirstRunLetters(
                    toggle = text(lt["toggle"]),
                    toggleDetail = text(lt["toggleDetail"]),
                    placeholder = text(lt["placeholder"]),
                    submit = text(lt["submit"]),
                    sending = text(lt["sending"]),
                    sent = text(lt["sent"]),
                    badEmail = text(lt["badEmail"]),
                    failed = text(lt["failed"]),
                )
            },
            links = (f["links"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull(::button),
            hints = (f["hints"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { hint ->
                val h = (hint as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
                val on = strings(h["platforms"])
                if (on.isNotEmpty() && RegistryPlatformIds.ANDROID !in on) null else text(h["detail"])
            },
            choices = (f["choices"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { choice ->
                val c = (choice as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
                FirstRunChoice(
                    id = c["id"].stringValue() ?: return@mapNotNull null,
                    logo = c["logo"].stringValue(),
                    title = text(c["title"]),
                    detail = text(c["detail"]),
                    action = c["action"].stringValue() ?: return@mapNotNull null,
                    value = c["value"].stringValue(),
                )
            },
            connected = (f["connected"] as? JsonValue.ObjectValue)?.fields?.let { c ->
                FirstRunConnected(text(c["title"]), text(c["body"]), text(c["tip"]), text(c["fallbackAgent"]))
            },
            points = (f["points"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { point ->
                val p = (point as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
                val on = strings(p["platforms"])
                if (on.isNotEmpty() && RegistryPlatformIds.ANDROID !in on) return@mapNotNull null
                FirstRunPoint(text(p["title"]), text(p["detail"]))
            },
        )
    }
}

/** Whether this step shows on Android in the current state (`applies` on iOS). */
private fun FirstRunStep.applies(signedIn: Boolean, betaMember: Boolean): Boolean {
    if (platforms.isNotEmpty() && RegistryPlatformIds.ANDROID !in platforms) return false
    featureId?.let { id ->
        if (RegistryCatalog.capabilityStatus(id) !in setOf("ships", "partial")) return false
    }
    if (skipWhen == "signedIn" && signedIn) return false
    if (requires == "signedIn" && !signedIn) return false
    if (requires == "betaMember" && !betaMember) return false
    if (kind !in RENDERED_KINDS) return false
    return true
}

private fun firstRunChrome(id: String, languageTag: String): String {
    val chrome = (firstRun?.fields?.get("chrome") as? JsonValue.ArrayValue)?.values.orEmpty()
    val entry = chrome.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id }
        as? JsonValue.ObjectValue
    return registryText(entry?.fields?.get("label").stringValue(), languageTag)
}

/** The one-time line after the first task saved on Today (`firstRun.firstSaveCue`). */
internal fun firstSaveCueText(languageTag: String): String =
    registryText(firstRun?.fields?.get("firstSaveCue").stringValue(), languageTag)

/** The line on Today for the first day after the first run (`firstRun.todayCue`). */
internal fun todayCueText(languageTag: String): String =
    registryText(firstRun?.fields?.get("todayCue").stringValue(), languageTag)

private fun lettersUrl(): String =
    firstRun?.fields?.get("lettersUrl").stringValue().orEmpty()

/** One welcome case and the facts it was built from, as one string, so a recreated screen builds the same list. */
private fun welcomeKey(path: String, facts: WelcomeFacts): String =
    listOf(path, facts.signedIn, facts.betaMember, facts.welcomeSeen, facts.agentConnected).joinToString(",")

/**
 * The screens of one welcome case, in order (`firstRun.paths`, spec §3.2): the case's steps, each dropped when
 * it is not for Android, its feature does not ship here, or its `requires` or `skipWhen` says so. The tour
 * step becomes one screen per card whose feature ships.
 */
private fun welcomeScreens(key: String, steps: List<FirstRunStep>, languageTag: String): List<WelcomeScreen> {
    val parts = key.split(",")
    if (parts.size != 5) return emptyList()
    val facts = WelcomeFacts(
        signedIn = parts[1].toBoolean(),
        betaMember = parts[2].toBoolean(),
        welcomeSeen = parts[3].toBoolean(),
        agentConnected = parts[4].toBoolean(),
    )
    fun ships(featureId: String?): Boolean =
        featureId.isNullOrEmpty() || RegistryCatalog.capabilityStatus(featureId) in setOf("ships", "partial")
    return Welcome.path(parts[0]).flatMap { id ->
        val step = steps.firstOrNull { it.id == id } ?: return@flatMap emptyList()
        if (step.platforms.isNotEmpty() && RegistryPlatformIds.ANDROID !in step.platforms) return@flatMap emptyList()
        if (!ships(step.featureId)) return@flatMap emptyList()
        if (step.requires != null && !facts.holds(step.requires)) return@flatMap emptyList()
        if (step.skipWhen != null && facts.holds(step.skipWhen)) return@flatMap emptyList()
        if (step.kind !in RENDERED_KINDS) return@flatMap emptyList()
        if (step.id == RegistryFirstRunStepIds.TOUR) {
            Welcome.cards(languageTag).filter { ships(it.featureId) }.map { WelcomeScreen.Tour(it) }
        } else {
            listOf(WelcomeScreen.Step(step.id))
        }
    }
}

/** How long the first run waits for the pull after sign-in before it goes on. */
private const val SIGN_IN_PULL_WAIT_MS = 15_000L

/** The first-run flow. Finishing or closing it stamps the first run as done (`FirstRunState.markComplete`). */
@Composable
fun FirstRunScreen(graph: AndroidAppGraph) {
    val dark = LocalSeptenaDarkTheme.current
    val brand = FruitAccents.persimmon.color(dark)
    val brandInk = FruitAccents.persimmon.check(dark)
    // Persimmon on every control of the flow, whatever accent the user picked.
    MaterialTheme(
        colorScheme = MaterialTheme.colorScheme.copy(
            primary = brand,
            onPrimary = brandInk,
            secondary = brand,
            onSecondary = brandInk,
        ),
    ) {
        FirstRunContent(graph, brand)
    }
}

@Composable
private fun FirstRunContent(graph: AndroidAppGraph, brand: Color) {
    val languageTag = LocalConfiguration.current.locales[0].toLanguageTag()
    val scope = rememberCoroutineScope()
    val signedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
    val beta by graph.beta.state.collectAsStateWithLifecycle()
    val steps = remember(languageTag) { firstRunSteps(languageTag) }
    var currentId by rememberSaveable { mutableStateOf(steps.firstOrNull()?.id.orEmpty()) }
    val history = remember { mutableStateListOf<String>() }
    /** Sign-in found an account that already finished its first run. */
    var returning by rememberSaveable { mutableStateOf(false) }
    var checkingAccount by remember { mutableStateOf(false) }
    /** "Bring in your tasks": the import section in place of the step. */
    var importing by rememberSaveable { mutableStateOf(false) }
    // The welcome (ADR 0087): the screens of one case, one at a time. Null before the person picks a way in.
    var welcomeKey by rememberSaveable { mutableStateOf<String?>(null) }
    var welcomeIndex by rememberSaveable { mutableStateOf(0) }
    val welcome = remember(welcomeKey, languageTag) { welcomeKey?.let { welcomeScreens(it, steps, languageTag) } }
    val welcomeScreen = welcome?.getOrNull(welcomeIndex)
    val tourCard: TourCard? = (welcomeScreen as? WelcomeScreen.Tour)?.card
    val shownId = when (welcomeScreen) {
        is WelcomeScreen.Tour -> RegistryFirstRunStepIds.TOUR
        is WelcomeScreen.Step -> welcomeScreen.id
        null -> currentId
    }
    val baseStep = steps.firstOrNull { it.id == shownId } ?: return
    val step = if (tourCard != null) {
        baseStep.copy(
            title = tourCard.title,
            body = tourCard.body,
            primary = FirstRunButton(Welcome.chrome("tourNext", languageTag), "next"), // septena-lint:allow registry-id-literal
        )
    } else {
        baseStep
    }

    val backTitle = RegistryCatalog.surface(RegistryTaskDetail.ID)
        ?.fields?.get("controls")?.let { it as? JsonValue.ObjectValue }?.fields?.get("back")
        .stringValue().let { registryText(it, languageTag) }

    fun show(id: String) {
        if (id == currentId) return
        val target = steps.firstOrNull { it.id == id }
        // Switching between the two account steps replaces the step, so Back still returns to the welcome.
        val swaps = step.isAccount && target?.isAccount == true
        if (!swaps) history.add(currentId)
        currentId = id
    }

    fun finish() {
        // A new user gets one line after the first task saved on Today.
        val newUser = !returning
        // Finishing without an account is local mode (ADR 0077): no synced stamp, no agent step.
        val local = !graph.credentials.signedIn.value
        if (newUser) {
            graph.firstRun.armFirstSaveCue()
            graph.firstRun.armTodayCue()
        }
        scope.launch {
            withContext(Dispatchers.IO) {
                // Every new account gets the starter project once (#812, ADR 0079), beta members too: their
                // checklist sits in the Today card, never in the list. Read before the stamp: `onboardedAt`
                // counts as prior use; the tasks and projects an agent made before the first open do not
                // (#1584). Seed before the stamp too: the stamp closes this screen.
                if (newUser && !graph.firstRun.accountIsOnboarded()) {
                    if (local) {
                        // The mark lets the first sign-in drop the project untouched from an account that
                        // already had its welcome (#943).
                        runCatching { StarterProject.seed(graph, languageTag, includeAgentTask = false) }
                            .getOrNull()?.let { graph.firstRun.writeStarterMark(it) }
                    } else {
                        val agentCount = withTimeoutOrNull(2_000L) {
                            runCatching { graph.access.access().agentCount }.getOrNull()
                        } ?: 0
                        runCatching { StarterProject.seed(graph, languageTag, includeAgentTask = agentCount == 0) }
                    }
                }
                graph.firstRun.markComplete(graph, local = local)
            }
        }
    }

    // The next step that applies in the current state. A new account never lands on "Welcome back" (the
    // `finish` step): when no other step is left, the first run ends.
    fun moveWelcome(index: Int) {
        val screens = welcome ?: return
        if (index < 0) return
        if (index >= screens.size) {
            finish()
            return
        }
        welcomeIndex = index
    }

    /** Opens one welcome case. A case with no screen left ends the first run. */
    fun startWelcome(path: String, facts: WelcomeFacts) {
        val key = welcomeKey(path, facts)
        if (welcomeScreens(key, steps, languageTag).isEmpty()) {
            finish()
            return
        }
        history.clear()
        welcomeIndex = 0
        welcomeKey = key
    }

    /** The account has an agent. No answer within 2 s means no agent yet. */
    suspend fun agentConnected(): Boolean =
        withTimeoutOrNull(2_000L) {
            withContext(Dispatchers.IO) { runCatching { graph.access.access().agentCount }.getOrNull() }
        }?.let { it > 0 } ?: false

    fun advance() {
        if (welcome != null) {
            moveWelcome(welcomeIndex + 1)
            return
        }
        val index = steps.indexOfFirst { it.id == currentId }
        if (index < 0) return
        val next = steps.drop(index + 1).firstOrNull { it.applies(graph.credentials.signedIn.value, beta != null) }
        if (next == null || next.kind == "finish") finish() else show(next.id)
    }

    // Signed in: pull and read the beta state, each bounded, then the beta screen for a new account (its
    // Continue leads on to the agent step), "Welcome back" for an account that already exists, else the
    // agent step or Today.
    suspend fun continueSignedIn() {
        if (checkingAccount) return
        checkingAccount = true
        runCatching { withTimeoutOrNull(SIGN_IN_PULL_WAIT_MS) { withContext(Dispatchers.IO) { graph.sync.syncAndWait() } } }
        val member = graph.beta.refreshAndWait(signedIn = true) != null
        // Only a finished first run makes the account established. An account made through agent sign-in
        // holds its agent's tasks before its first app open, and it is new (#1584).
        val onboarded = withContext(Dispatchers.IO) { graph.firstRun.accountIsOnboarded() }
        val established = onboarded
        checkingAccount = false
        returning = established
        val hasAgent = agentConnected()
        // The beta screen is for the account's first run only: an onboarded account gets "Welcome back" (as on web).
        startWelcome(
            if (established) "newDevice" else "newAccount",
            WelcomeFacts(
                signedIn = true,
                betaMember = member && !onboarded,
                welcomeSeen = graph.firstRun.welcomeSeen(),
                agentConnected = hasAgent,
            ),
        )
    }

    // Settings ▸ About ▸ Show Welcome Again while signed in: the whole welcome, tour included (`paths.replay`).
    suspend fun startReplay() {
        if (checkingAccount) return
        checkingAccount = true
        val hasAgent = agentConnected()
        checkingAccount = false
        returning = true
        startWelcome(
            "replay",
            WelcomeFacts(signedIn = true, betaMember = beta != null, welcomeSeen = false, agentConnected = hasAgent),
        )
    }

    // "Start without an account" (ADR 0077): nothing signs in. The local path shows the tour once per device.
    fun startLocal() {
        if (graph.credentials.signedIn.value) {
            scope.launch { continueSignedIn() }
            return
        }
        returning = false
        startWelcome(
            "local",
            WelcomeFacts(signedIn = false, betaMember = false, welcomeSeen = graph.firstRun.welcomeSeen(), agentConnected = false),
        )
    }

    fun openAccountStep(kind: String) {
        // Already signed in (Show Welcome Again): skip to what follows sign-in.
        if (graph.credentials.signedIn.value) {
            scope.launch { continueSignedIn() }
            return
        }
        steps.firstOrNull { it.kind == kind }?.let { show(it.id) }
    }

    fun perform(action: String) {
        when (action) {
            "next" -> advance()
            "finish" -> finish()
            "startLocal" -> startLocal()
            "createAccount" -> openAccountStep("createAccount")
            "showSignIn" -> openAccountStep("account")
            "importTasks" -> importing = true // septena-lint:allow registry-id-literal
        }
    }

    LaunchedEffect(Unit) {
        if (welcomeKey == null && graph.credentials.signedIn.value && graph.firstRun.replayForced()) startReplay()
    }

    LaunchedEffect(signedIn, step.kind) {
        if (!signedIn || !step.isAccount) return@LaunchedEffect
        continueSignedIn()
    }

    // Back skips a step that no longer applies: an account step once signed in would only advance again.
    fun previousIndex(): Int =
        history.indexOfLast { id -> steps.firstOrNull { it.id == id }?.applies(signedIn, beta != null) == true }
    val canGoBack = importing ||
        (welcome == null && step.kind !in setOf("finish", "beta") && step.id != RegistryFirstRunStepIds.CONNECT_AGENT && !checkingAccount && previousIndex() >= 0)
    fun goBack() {
        if (importing) {
            importing = false
            return
        }
        val index = previousIndex()
        if (index < 0) return
        val target = history[index]
        while (history.size > index) history.removeAt(history.lastIndex)
        currentId = target
    }
    BackHandler(enabled = canGoBack, onBack = ::goBack)
    BackHandler(enabled = !importing && welcome != null && welcomeIndex > 0) { moveWelcome(welcomeIndex - 1) }

    val isIntro = step.kind == "intro" || step.id == RegistryFirstRunStepIds.GREETING || step.id == RegistryFirstRunStepIds.DONE
    Box(modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        if (!importing) BrandWashBackdrop(fadeHeight = if (isIntro) 520.dp else 300.dp)
        Column(modifier = Modifier.fillMaxSize()) {
            Row(
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (welcome != null && !importing) {
                    WelcomeTopBar(
                        count = welcome.size,
                        index = welcomeIndex,
                        brand = brand,
                        skipTitle = Welcome.chrome("tourSkip", languageTag), // septena-lint:allow registry-id-literal
                        closeTitle = firstRunChrome("close", languageTag),
                        onSkip = { moveWelcome(Welcome.skipTarget(welcome, welcomeIndex)) },
                        onClose = ::finish,
                    )
                    return@Row
                }
                if (canGoBack) {
                    IconButton(
                        onClick = ::goBack,
                        modifier = Modifier.semantics { contentDescription = backTitle },
                    ) {
                        ChevronLeftGlyph(tint = MaterialTheme.colorScheme.onSurface)
                    }
                }
                Spacer(Modifier.weight(1f))
                // Septena needs an account (mz, 2026-11-29), so the welcome has no close while signed out.
                // Signed in (Settings ▸ About ▸ Show Welcome Again) it closes, and closing counts as finished.
                if (signedIn && step.kind !in setOf("finish", "beta") && step.id != RegistryFirstRunStepIds.CONNECT_AGENT) {
                    TextButton(onClick = ::finish) { Text(firstRunChrome("close", languageTag)) }
                }
            }
            if (importing) {
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                ) {
                    BackupImportSection(graph, languageTag)
                }
                return@Column
            }
            // The agent, devices and letters steps swap their primary button once the person has acted (`afterDone`).
            var interacted by remember(step.id, welcomeIndex) { mutableStateOf(false) }
            var lettersOptIn by remember(step.id, welcomeIndex) { mutableStateOf(false) }
            var lettersEmail by rememberSaveable(step.id) { mutableStateOf("") }
            var lettersStatus by remember(step.id) { mutableStateOf(LettersStatus.IDLE) }
            val scope = rememberCoroutineScope()

            fun submitLetters() {
                val trimmed = lettersEmail.trim()
                val endpoint = lettersUrl()
                if (trimmed.isEmpty() || endpoint.isEmpty() || lettersStatus == LettersStatus.SENDING) return
                lettersStatus = LettersStatus.SENDING
                scope.launch {
                    val code = withContext(Dispatchers.IO) {
                        runCatching {
                            val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                                requestMethod = "POST"
                                connectTimeout = 15_000
                                readTimeout = 15_000
                                doOutput = true
                                setRequestProperty("Content-Type", "application/json")
                            }
                            try {
                                val body = JSONObject()
                                    .put("email", trimmed)
                                    .put("source", "onboarding:android")
                                    .toString()
                                conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                                conn.responseCode
                            } finally {
                                conn.disconnect()
                            }
                        }.getOrElse { 0 }
                    }
                    lettersStatus = when (code) {
                        in 200..299 -> {
                            interacted = true
                            LettersStatus.SENT
                        }
                        400 -> LettersStatus.BAD_EMAIL
                        else -> LettersStatus.FAILED
                    }
                }
            }

            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 24.dp, vertical = 16.dp),
                verticalArrangement = if (isIntro) {
                    Arrangement.spacedBy(24.dp, Alignment.CenterVertically)
                } else {
                    Arrangement.spacedBy(20.dp)
                },
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                // The welcome wears the Upright Compass, the app's own icon, never a generic glyph.
                if (isIntro) SeptenaCompassMark(size = 112.dp)
                val title = if (returning) step.returningTitle ?: step.title else step.title
                val body = if (returning) step.returningBody ?: step.body else step.body
                Text(
                    title,
                    style = if (isIntro) MaterialTheme.typography.displaySmall else MaterialTheme.typography.headlineMedium,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center,
                )
                if (body.isNotEmpty()) {
                    Text(
                        body,
                        style = if (isIntro) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                    )
                }
                for (hint in step.hints) {
                    Text(hint, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                when {
                    tourCard != null -> TourContent(tourCard, languageTag)
                    step.isAccount -> AccountStepContent(graph, languageTag, checkingAccount, step.kind == "createAccount")
                    step.kind == "beta" -> BetaPoints(step.points, brand)
                    step.id == RegistryFirstRunStepIds.CONNECT_AGENT ->
                        ConnectAgentContent(graph, step, languageTag, brand) { interacted = true }
                    step.id == RegistryFirstRunStepIds.OTHER_DEVICES -> DevicesContent(step.qrDetail, languageTag) { interacted = true }
                    step.id == RegistryFirstRunStepIds.LETTERS -> step.letters?.let {
                        LettersOptInCard(
                            letters = it,
                            optIn = lettersOptIn,
                            email = lettersEmail,
                            status = lettersStatus,
                            onToggleOptIn = { checked ->
                                lettersOptIn = checked
                                if (!checked && (lettersStatus == LettersStatus.BAD_EMAIL || lettersStatus == LettersStatus.FAILED)) {
                                    lettersStatus = LettersStatus.IDLE
                                }
                            },
                            onEmailChange = { next ->
                                lettersEmail = next
                                if (lettersStatus == LettersStatus.BAD_EMAIL || lettersStatus == LettersStatus.FAILED) {
                                    lettersStatus = LettersStatus.IDLE
                                }
                            },
                            onSubmit = ::submitLetters,
                        )
                    }
                }
            }
            val lettersSendActive =
                step.id == RegistryFirstRunStepIds.LETTERS && step.letters != null && lettersOptIn && lettersStatus != LettersStatus.SENT
            val isLastScreen = welcome != null && welcomeIndex == welcome.size - 1
            val openTodayTitle = steps.last().primary?.title
            val primaryTitleOverride = when {
                lettersSendActive -> if (lettersStatus == LettersStatus.SENDING) step.letters?.sending else step.letters?.submit
                // The welcome's primary button (spec §3.6): Next on a tour card, the step's own words on a step.
                // A finish button that is not on the last screen says Continue and moves on.
                tourCard != null -> if (isLastScreen) openTodayTitle else Welcome.chrome("tourNext", languageTag) // septena-lint:allow registry-id-literal
                welcome != null && isLastScreen ->
                    if (interacted) openTodayTitle else step.primary?.title ?: openTodayTitle
                welcome != null && step.primary?.action == "finish" -> Welcome.chrome("tourContinue", languageTag) // septena-lint:allow registry-id-literal
                interacted && (step.id == RegistryFirstRunStepIds.CONNECT_AGENT || step.id == RegistryFirstRunStepIds.OTHER_DEVICES || step.id == RegistryFirstRunStepIds.LETTERS) -> step.afterDone?.title
                else -> null
            }
            val primaryEnabled = !checkingAccount && (!lettersSendActive || (lettersStatus != LettersStatus.SENDING && lettersEmail.trim().isNotEmpty()))
            val primaryClickOverride: (() -> Unit)? = if (lettersSendActive) ::submitLetters else null
            // VoiceOver-style announcement and focus on every screen of the welcome (spec §3.7).
            val view = LocalView.current
            val primaryFocus = remember { FocusRequester() }
            if (welcome != null) {
                val progress = Welcome.progress(welcomeIndex + 1, welcome.size, languageTag)
                val shownTitle = if (returning) step.returningTitle ?: step.title else step.title
                LaunchedEffect(welcomeKey, welcomeIndex) {
                    view.announceForAccessibility("$progress: $shownTitle")
                    runCatching { primaryFocus.requestFocus() }
                }
            }
            StepButtons(
                step = step,
                checkingAccount = checkingAccount,
                primaryTitleOverride = primaryTitleOverride,
                primaryEnabled = primaryEnabled,
                primaryClickOverride = primaryClickOverride,
                primaryFocus = primaryFocus,
                // "Start without an account" hides once this device held an account (ADR 0077).
                hideLocal = graph.credentials.lastUserId() != null,
                backTitle = if (welcome != null && welcomeIndex > 0) firstRunChrome("back", languageTag) else null,
                onBack = { moveWelcome(welcomeIndex - 1) },
                perform = ::perform,
            )
        }
    }
}

/** The welcome's top row: one dot per screen (hidden from TalkBack, which hears "Step n of N"), Skip and Close. */
@Composable
private fun RowScope.WelcomeTopBar(
    count: Int,
    index: Int,
    brand: Color,
    skipTitle: String,
    closeTitle: String,
    onSkip: () -> Unit,
    onClose: () -> Unit,
) {
    Row(
        modifier = Modifier.padding(start = 16.dp).clearAndSetSemantics { },
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (dot in 0 until count) {
            Box(
                modifier = Modifier
                    .size(6.dp)
                    .background(if (dot == index) brand else brand.copy(alpha = 0.28f), CircleShape),
            )
        }
    }
    Spacer(Modifier.weight(1f))
    TextButton(onClick = onSkip) { Text(skipTitle) }
    IconButton(onClick = onClose, modifier = Modifier.semantics { contentDescription = closeTitle }) {
        CloseSmallGlyph(tint = MaterialTheme.colorScheme.onSurface)
    }
}

/** One tour card: its small live view, then the link to the anatomy page (spec §3.1, §3.5). */
@Composable
private fun TourContent(card: TourCard, languageTag: String) {
    val uriHandler = LocalUriHandler.current
    Column(
        modifier = Modifier.widthIn(max = 460.dp).fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        TourMini(card, languageTag)
        if (card.url.isNotEmpty()) {
            TextButton(onClick = { runCatching { uriHandler.openUri(card.url) } }) { Text(Welcome.linkTitle(languageTag)) }
        }
    }
}

/** An account step: every way in, nothing else. A new account leaves out device approval. */
@Composable
private fun AccountStepContent(graph: AndroidAppGraph, languageTag: String, checkingAccount: Boolean, newAccount: Boolean) {
    if (checkingAccount) {
        CircularProgressIndicator()
    } else {
        Box(modifier = Modifier.widthIn(max = 460.dp).fillMaxWidth()) {
            SignInMethodsPanel(
                graph = graph,
                languageTag = languageTag,
                forNewAccount = newAccount,
                showSubheading = false,
            )
        }
    }
}

/** How often the agent step asks the server for a new connection. Same as web and Apple. */
private const val CONNECT_POLL_MS = 3_000L

/**
 * The `connectAgent` step. It watches the account while it is open: the first answer from the server is the
 * baseline, and the first agent after it replaces the rows with the connected card. A failed read never sets
 * the baseline, or an agent the account already had would count as new.
 */
@Composable
private fun ConnectAgentContent(
    graph: AndroidAppGraph,
    step: FirstRunStep,
    languageTag: String,
    brand: Color,
    onInteract: () -> Unit,
) {
    val signedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
    var agent by remember(step.id) { mutableStateOf<String?>(null) }
    LaunchedEffect(step.id, signedIn) {
        if (!signedIn || step.connected == null) return@LaunchedEffect
        var baseline: Set<String>? = null
        while (agent == null) {
            val connections = withContext(Dispatchers.IO) { runCatching { graph.access.access().connections }.getOrNull() }
            val known = baseline
            if (connections != null && known == null) {
                baseline = connections.map { it.id }.toSet()
            } else if (connections != null && known != null) {
                connections.firstOrNull { it.id !in known }?.let {
                    agent = it.name.trim().ifEmpty { step.connected.fallbackAgent }
                    onInteract()
                }
            }
            if (agent == null) delay(CONNECT_POLL_MS)
        }
    }
    AnimatedContent(targetState = agent, label = "agentStep") { name ->
        if (name != null && step.connected != null) {
            AgentConnectedCard(step.connected, name, languageTag, brand)
        } else {
            AgentChoices(graph, step.choices, signedIn, languageTag, onInteract)
        }
    }
}

/** An agent just connected: its name, the first message with Copy, and the Always allow line. */
@Composable
private fun AgentConnectedCard(connected: FirstRunConnected, agent: String, languageTag: String, brand: Color) {
    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    val prompt = firstRunFirstPrompt(languageTag)
    Surface(
        shape = RoundedCornerShape(16.dp),
        tonalElevation = 1.dp,
        modifier = Modifier.widthIn(max = 460.dp).fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            ) {
                RegistryIconGlyph(material = RegistryCatalog.iconMaterial("onboarding.done"), tint = brand, size = 20.dp)
                Text(
                    connected.title.replace("{agent}", agent),
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            Text(
                connected.body.replace("{agent}", agent),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(prompt, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                OutlinedButton(
                    onClick = {
                        copyToClipboard(context, connected.title.replace("{agent}", agent), prompt)
                        copied = true
                    },
                ) {
                    Text(settingsCopy(CLAUDE_CONNECTOR, if (copied) "copied" else "copy", languageTag))
                }
            }
            Text(
                connected.tip,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** The first message to a new agent (`firstRun.prompts.first`). */
private fun firstRunFirstPrompt(languageTag: String): String {
    val firstRun = RegistryCatalog.document("surfaces").fields["firstRun"] as? JsonValue.ObjectValue
    val prompts = firstRun?.fields?.get("prompts") as? JsonValue.ObjectValue
    return registryText(prompts?.fields?.get("first").stringValue(), languageTag)
}

/**
 * One row per way to connect an agent: Claude opens its directory, the others copy their text. Under them,
 * the field that approves an agent's connection code, so nobody has to find it in Settings first.
 */
@Composable
private fun AgentChoices(
    graph: AndroidAppGraph,
    choices: List<FirstRunChoice>,
    signedIn: Boolean,
    languageTag: String,
    onInteract: () -> Unit,
) {
    val context = LocalContext.current
    var copied by remember { mutableStateOf<String?>(null) }
    Surface(
        shape = RoundedCornerShape(16.dp),
        tonalElevation = 1.dp,
        modifier = Modifier.widthIn(max = 460.dp).fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            for (choice in choices) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    AgentLogoMark(choice.logo)
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(choice.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                        Text(
                            choice.detail,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    val opens = choice.action == "openClaudeDirectory"
                    OutlinedButton(
                        onClick = {
                            onInteract()
                            if (opens) {
                                openClaudeDirectory(context)
                            } else {
                                copyToClipboard(context, choice.title, choice.value ?: connectorUrl())
                                copied = choice.id
                            }
                        },
                    ) {
                        val id = if (opens) "open" else if (copied == choice.id) "copied" else "copy"
                        Text(settingsCopy(CLAUDE_CONNECTOR, id, languageTag))
                    }
                }
            }
            if (signedIn) {
                HorizontalDivider()
                Text(
                    settingsCopy(CLAUDE_CONNECTOR, "approveHeader", languageTag),
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                PairingCodeField(graph = graph, signedIn = true, languageTag = languageTag, onApproved = onInteract)
            }
        }
    }
}

/**
 * The `devices` step: the link to every app (`firstRun.getUrl`) with Copy, and above it, on a screen wide
 * enough for a second device to scan, its QR code. A phone shows the link alone, as on web and Apple.
 */
@Composable
private fun DevicesContent(qrDetail: String?, languageTag: String, onInteract: () -> Unit) {
    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    val url = getAppUrl()
    val link = url.removePrefix("https://")
    val qr = remember(url) { QrEncoder.encode(url) }
    val wide = LocalConfiguration.current.screenWidthDp >= LARGE_SCREEN_DP
    Surface(
        shape = RoundedCornerShape(16.dp),
        tonalElevation = 1.dp,
        modifier = Modifier.widthIn(max = 460.dp).fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (wide && qr != null) {
                SignInQrImage(qr)
                qrDetail?.let {
                    Text(
                        it,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                    )
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    link,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                OutlinedButton(
                    onClick = {
                        onInteract()
                        copyToClipboard(context, link, url)
                        copied = true
                    },
                ) { Text(settingsCopy(CLAUDE_CONNECTOR, if (copied) "copied" else "copy", languageTag)) }
            }
        }
    }
}

private enum class LettersStatus { IDLE, SENDING, SENT, BAD_EMAIL, FAILED }

@Composable
private fun LettersOptInCard(
    letters: FirstRunLetters,
    optIn: Boolean,
    email: String,
    status: LettersStatus,
    onToggleOptIn: (Boolean) -> Unit,
    onEmailChange: (String) -> Unit,
    onSubmit: () -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(16.dp),
        tonalElevation = 1.dp,
        modifier = Modifier.widthIn(max = 460.dp).fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (status == LettersStatus.SENT) {
                Text(letters.sent, style = MaterialTheme.typography.bodyMedium)
            } else {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .toggleable(
                            value = optIn,
                            role = Role.Checkbox,
                            onValueChange = onToggleOptIn,
                        ),
                    verticalAlignment = Alignment.Top,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Checkbox(
                        checked = optIn,
                        onCheckedChange = null,
                        modifier = Modifier.padding(top = 2.dp),
                    )
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(letters.toggle, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                        Text(
                            letters.toggleDetail,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                if (optIn) {
                    OutlinedTextField(
                        value = email,
                        onValueChange = onEmailChange,
                        placeholder = { Text(letters.placeholder) },
                        singleLine = true,
                        enabled = status != LettersStatus.SENDING,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Send),
                        keyboardActions = KeyboardActions(onSend = { onSubmit() }),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (status == LettersStatus.BAD_EMAIL || status == LettersStatus.FAILED) {
                        Text(
                            text = if (status == LettersStatus.BAD_EMAIL) letters.badEmail else letters.failed,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

/** A tablet or an unfolded foldable: wide enough to show the QR code for a phone camera. */
private const val LARGE_SCREEN_DP = 600

/** The beta screen's points, each behind a Persimmon dot, on one quiet card. */
@Composable
private fun BetaPoints(points: List<FirstRunPoint>, brand: Color) {
    Surface(
        shape = RoundedCornerShape(16.dp),
        tonalElevation = 1.dp,
        modifier = Modifier.widthIn(max = 460.dp).fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            for (point in points) {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    Box(
                        modifier = Modifier
                            .padding(top = 7.dp)
                            .size(8.dp)
                            .background(brand, CircleShape),
                    )
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(point.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                        Text(
                            point.detail,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun StepButtons(
    step: FirstRunStep,
    checkingAccount: Boolean,
    primaryTitleOverride: String?,
    primaryEnabled: Boolean,
    primaryClickOverride: (() -> Unit)?,
    primaryFocus: FocusRequester,
    hideLocal: Boolean,
    backTitle: String?,
    onBack: () -> Unit,
    perform: (String) -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        // An account step's buttons are the sign-in methods in its content.
        if (!step.isAccount) {
            step.primary?.takeIf { it.action in SUPPORTED_ACTIONS }?.let { primary ->
                Button(
                    onClick = { primaryClickOverride?.invoke() ?: perform(primary.action) },
                    enabled = primaryEnabled,
                    contentPadding = ButtonDefaults.ContentPadding,
                    modifier = Modifier.widthIn(max = 400.dp).fillMaxWidth().heightIn(min = 52.dp).focusRequester(primaryFocus),
                ) { Text(primaryTitleOverride ?: primary.title, style = MaterialTheme.typography.titleMedium) }
            }
        }
        step.secondary?.takeIf { it.action in SUPPORTED_ACTIONS }?.let { secondary ->
            OutlinedButton(
                onClick = { perform(secondary.action) },
                enabled = !checkingAccount,
                modifier = Modifier.widthIn(max = 400.dp).fillMaxWidth().heightIn(min = 52.dp),
            ) { Text(secondary.title, style = MaterialTheme.typography.titleMedium) }
        }
        if (checkingAccount && step.kind == "intro") CircularProgressIndicator()
        backTitle?.let { TextButton(onClick = onBack, enabled = !checkingAccount) { Text(it) } }
        for (link in step.links.filter { it.action in SUPPORTED_ACTIONS && (it.action != "startLocal" || !hideLocal) }) { // septena-lint:allow registry-id-literal
            TextButton(onClick = { perform(link.action) }, enabled = !checkingAccount) { Text(link.title) }
        }
        step.footnote?.let {
            Text(
                it,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                modifier = Modifier.widthIn(max = 400.dp),
            )
        }
    }
}
