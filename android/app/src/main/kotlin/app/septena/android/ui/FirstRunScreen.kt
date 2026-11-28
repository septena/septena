package app.septena.android.ui

import androidx.activity.compose.BackHandler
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.android.StarterProject
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.stringValue
import app.septena.ui.ChevronLeftGlyph
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// The first run on Android, as on iOS (`SeptaskFirstRunView`, #814): one Arrival beat (the Upright Compass
// over the brand wash, Open Today, and quiet Sign in / Import links), the account step only when the user
// asks for it, and "Welcome back" only for an account that already exists. Every step, its copy, its
// platforms and what each button does come from registry/surfaces.json `firstRun`. This file renders a step
// by its `kind` and runs the closed set of button actions the registry may name; it holds no copy of its own
// (ADR 0015).

private data class FirstRunButton(val title: String, val action: String)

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
    /** Quiet text buttons under the primary one. */
    val links: List<FirstRunButton>,
    /** Lines for this platform only. */
    val hints: List<String>,
)

/**
 * The first-run button actions Android runs. The account step's sign-in action needs no entry: that step
 * renders the sign-in panel in place of its primary button. The Apple importers never reach a button here.
 */
// First-run action ids, not the Get started step that shares the name `importTasks`.
private val SUPPORTED_ACTIONS = setOf("next", "finish", "showSignIn", "importTasks") // septena-lint:allow registry-id-literal

/** The step kinds this file draws. */
private val RENDERED_KINDS = setOf("intro", "account", "finish")

private val firstRun: JsonValue.ObjectValue?
    get() = RegistryCatalog.document("surfaces").fields["firstRun"] as? JsonValue.ObjectValue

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
            links = (f["links"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull(::button),
            hints = (f["hints"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { hint ->
                val h = (hint as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
                val on = strings(h["platforms"])
                if (on.isNotEmpty() && RegistryPlatformIds.ANDROID !in on) null else text(h["detail"])
            },
        )
    }
}

/** Whether this step shows on Android in the current sign-in state (`applies` on iOS). */
private fun FirstRunStep.applies(signedIn: Boolean): Boolean {
    if (platforms.isNotEmpty() && RegistryPlatformIds.ANDROID !in platforms) return false
    featureId?.let { id ->
        if (RegistryCatalog.capabilityStatus(id) !in setOf("ships", "partial")) return false
    }
    if (skipWhen == "signedIn" && signedIn) return false
    if (requires == "signedIn" && !signedIn) return false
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

/** The first-run flow. Finishing or closing it stamps the first run as done (`FirstRunState.markComplete`). */
@Composable
fun FirstRunScreen(graph: AndroidAppGraph) {
    val languageTag = LocalConfiguration.current.locales[0].toLanguageTag()
    val scope = rememberCoroutineScope()
    val signedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
    val steps = remember(languageTag) { firstRunSteps(languageTag) }
    var currentId by rememberSaveable { mutableStateOf(steps.firstOrNull()?.id.orEmpty()) }
    val history = remember { mutableStateListOf<String>() }
    /** Sign-in found an account that already finished its first run. */
    var returning by rememberSaveable { mutableStateOf(false) }
    var checkingAccount by remember { mutableStateOf(false) }
    /** "Bring in your tasks": the import section in place of the step. */
    var importing by rememberSaveable { mutableStateOf(false) }
    val step = steps.firstOrNull { it.id == currentId } ?: return

    val backTitle = RegistryCatalog.surface(RegistryTaskDetail.ID)
        ?.fields?.get("controls")?.let { it as? JsonValue.ObjectValue }?.fields?.get("back")
        .stringValue().let { registryText(it, languageTag) }

    fun show(id: String) {
        if (id == currentId) return
        history.add(currentId)
        currentId = id
    }

    fun advance() {
        val index = steps.indexOfFirst { it.id == currentId }
        if (index < 0) return
        val next = steps.drop(index + 1).firstOrNull { it.applies(graph.credentials.signedIn.value) } ?: steps.last()
        show(next.id)
    }

    fun finish() {
        // A new user gets one line after the first task saved on Today.
        val newUser = !returning
        if (newUser) graph.firstRun.armFirstSaveCue()
        scope.launch {
            withContext(Dispatchers.IO) {
                // A new account gets the starter project once (#812). Read before the stamp: `onboardedAt`
                // counts as prior use. Seed before the stamp too: the stamp closes this screen.
                if (newUser && !graph.firstRun.accountIsEstablished()) {
                    runCatching { StarterProject.seed(graph, languageTag) }
                }
                graph.firstRun.markComplete(graph)
            }
        }
    }

    fun perform(action: String) {
        when (action) {
            "next" -> advance()
            "finish" -> finish()
            "showSignIn" -> steps.firstOrNull { it.kind == "account" }?.let { show(it.id) }
            "importTasks" -> importing = true // septena-lint:allow registry-id-literal
        }
    }

    // Signed in on the account step: pull, then jump to the "Welcome back" finish when the account already
    // finished its first run on another device or already holds tasks. A new account goes straight to Today.
    LaunchedEffect(signedIn, step.kind) {
        if (!signedIn || step.kind != "account") return@LaunchedEffect
        checkingAccount = true
        runCatching { withContext(Dispatchers.IO) { graph.sync.syncAndWait() } }
        val established = withContext(Dispatchers.IO) { graph.firstRun.accountIsEstablished() }
        checkingAccount = false
        if (established) {
            returning = true
            show(steps.last().id)
        } else {
            finish()
        }
    }

    // Back skips a step that no longer applies: the account step once signed in would only advance again.
    fun previousIndex(): Int = history.indexOfLast { id -> steps.firstOrNull { it.id == id }?.applies(signedIn) == true }
    val canGoBack = importing || (step.kind != "finish" && previousIndex() >= 0)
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

    Box(modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        if (step.kind == "intro" && !importing) BrandWashBackdrop(fadeHeight = 360.dp)
        Column(modifier = Modifier.fillMaxSize()) {
            Row(
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (canGoBack) {
                    IconButton(
                        onClick = ::goBack,
                        modifier = Modifier.semantics { contentDescription = backTitle },
                    ) {
                        ChevronLeftGlyph(tint = MaterialTheme.colorScheme.onSurface)
                    }
                }
                Spacer(Modifier.weight(1f))
                // Closing counts as finished, so the first run never traps the user (as on iOS).
                // Settings ▸ About ▸ Show Welcome Again brings it back.
                if (step.kind != "finish") {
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
                    DataTransferSection(graph, languageTag)
                }
                return@Column
            }
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 24.dp, vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                // The Upright Compass, the app's own icon, never a generic glyph.
                if (step.kind == "intro") SeptenaCompassMark(size = 96.dp)
                val title = if (returning) step.returningTitle ?: step.title else step.title
                val body = if (returning) step.returningBody ?: step.body else step.body
                Text(
                    title,
                    style = MaterialTheme.typography.headlineMedium,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center,
                )
                if (body.isNotEmpty()) {
                    Text(
                        body,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                    )
                }
                for (hint in step.hints) {
                    Text(hint, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (step.kind == "account") {
                    AccountStepContent(graph, languageTag, checkingAccount, step.primary?.title)
                }
            }
            StepButtons(step, checkingAccount, ::perform)
        }
    }
}

/** The account step: the trial as the Plus plan the user meets in Settings (docs/PREMIUM_LANGUAGE.md), then every way in. */
@Composable
private fun AccountStepContent(graph: AndroidAppGraph, languageTag: String, checkingAccount: Boolean, startTitle: String?) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        tonalElevation = 1.dp,
        modifier = Modifier.widthIn(max = 460.dp).fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            PlanHead(PlanTier.PLUS, plansText(languageTag, "trial", "title"), languageTag, markSize = 44.dp)
            for (benefit in planBenefits(PlanTier.PLUS, languageTag)) PlanBenefitRow(benefit)
            Text(
                plansText(languageTag, "trial", "detail"),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
    if (checkingAccount) {
        CircularProgressIndicator()
    } else {
        Box(modifier = Modifier.widthIn(max = 460.dp).fillMaxWidth()) {
            SignInMethodsPanel(
                graph = graph,
                languageTag = languageTag,
                deviceStartTitle = startTitle ?: deviceSignInCopy("start", languageTag),
            )
        }
    }
}

@Composable
private fun StepButtons(
    step: FirstRunStep,
    checkingAccount: Boolean,
    perform: (String) -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        // The account step's primary button is the sign-in panel's own first button.
        if (step.kind != "account") {
            step.primary?.takeIf { it.action in SUPPORTED_ACTIONS }?.let { primary ->
                Button(
                    onClick = { perform(primary.action) },
                    modifier = Modifier.widthIn(max = 400.dp).fillMaxWidth(),
                ) { Text(primary.title) }
            }
        }
        step.secondary?.takeIf { it.action in SUPPORTED_ACTIONS }?.let { secondary ->
            TextButton(onClick = { perform(secondary.action) }, enabled = !checkingAccount) { Text(secondary.title) }
        }
        for (link in step.links.filter { it.action in SUPPORTED_ACTIONS }) {
            TextButton(onClick = { perform(link.action) }) { Text(link.title) }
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
