package app.septena.android.ui

import android.graphics.Bitmap
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.android.R
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.stringValue
import app.septena.ui.FruitAccents
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// Beta feedback (docs/SUPPORT_SPEC.md §11.2): for a beta tester only, a small floating button on
// every main screen and the Settings ▸ Beta row. Both open Contact Support in beta mode with a
// picture of the screen the tester was on. The registry action `app.betaFeedback` is the Mac Help
// menu item; Android has no Help menu, so the button and the Settings row are its entry points.

/** The Settings surface id (`settings.json` page `beta`). */
internal const val BETA_FEEDBACK = "beta_feedback"

/**
 * Where the person is, for diagnostics (§11.3): the screen (a destination id, never a title) and
 * the id of the open task. The home screen writes it; the support form reads it.
 */
internal class SupportWhere {
    @Volatile var screen: String? = null
    @Volatile var openTaskId: String? = null
}

/** The drawable for a registry icon id, from its Material Symbols name (registry/icons.json). */
internal fun registryIconRes(iconId: String): Int? {
    val icons = RegistryCatalog.document("icons").fields["icons"] as? JsonValue.ObjectValue
    val material = (icons?.fields?.get(iconId) as? JsonValue.ObjectValue)?.fields?.get("material").stringValue()
    return when (material) {
        "send" -> R.drawable.ic_feedback_send
        else -> null
    }
}

private const val FEEDBACK_ICON = "settings.feedback"

/**
 * Opens Contact Support with a picture of the window as it is now. [beforeCapture] runs first
 * and [afterCapture] after, so a caller can keep itself out of the picture.
 */
@Composable
internal fun rememberSupportOpener(
    beforeCapture: () -> Unit = {},
    afterCapture: () -> Unit = {},
    onOpen: (Bitmap?) -> Unit,
): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val before by rememberUpdatedState(beforeCapture)
    val after by rememberUpdatedState(afterCapture)
    val open by rememberUpdatedState(onOpen)
    return remember(context, scope) {
        {
            scope.launch {
                before()
                // Two frames: the hidden caller is off the screen before the copy.
                withFrameNanos { }
                withFrameNanos { }
                val shot = context.findActivity()?.let { captureWindow(it) }
                after()
                open(shot)
            }
            Unit
        }
    }
}

/** The form in a full-screen dialog, as Contact Support opens from Settings. */
@Composable
internal fun SupportFormDialog(
    graph: AndroidAppGraph,
    beta: Boolean,
    screenshot: Bitmap?,
    onClose: () -> Unit,
    diagnosticsOnOpen: Boolean = false,
) {
    val languageTag = androidx.compose.ui.platform.LocalConfiguration.current.locales[0].toLanguageTag()
    val signedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
    val syncState by graph.sync.state.collectAsStateWithLifecycle()
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        ContactSupportScreen(
            graph = graph,
            signedIn = signedIn,
            syncState = syncState,
            languageTag = languageTag,
            onClose = onClose,
            beta = beta,
            initialScreenshot = screenshot,
            diagnosticsOnOpen = diagnosticsOnOpen,
        )
    }
}

/**
 * The floating feedback button: a tester's, while `betaFeedbackButton` is on. It sits at the
 * bottom leading corner, away from the add-task orb (bottom trailing). A long press offers
 * Hide, which turns the setting off and says once where to turn it back on. [stepAside] hides
 * the button (selection, snackbar, keyboard, Do) but keeps an open form.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun BetaFeedbackButton(
    graph: AndroidAppGraph,
    snackbarHostState: SnackbarHostState,
    languageTag: String,
    stepAside: Boolean,
    modifier: Modifier = Modifier,
) {
    val beta by graph.beta.state.collectAsStateWithLifecycle()
    val changes by graph.deviceSettings.changes.collectAsStateWithLifecycle()
    val signedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
    // The button shows on every screen, so it reads the beta state itself (Today also refreshes it).
    LaunchedEffect(signedIn) { graph.beta.refresh(signedIn) }
    val shown = remember(changes) { graph.deviceSettings.bool(RegistrySettingKeys.BETA_FEEDBACK_BUTTON) }
    var capturing by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }
    var formShot by remember { mutableStateOf<Bitmap?>(null) }
    var formOpen by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val open = rememberSupportOpener(
        beforeCapture = { capturing = true },
        afterCapture = { capturing = false },
        onOpen = { shot ->
            formShot = shot
            formOpen = true
        },
    )

    if (formOpen) {
        SupportFormDialog(graph, beta = true, screenshot = formShot, onClose = {
            formOpen = false
            formShot = null
        })
    }
    if (beta == null || !shown || stepAside) return

    val label = supportCopy(SupportCopy.betaButtonLabel, languageTag)
    Box(modifier = modifier.alpha(if (capturing) 0f else 1f)) {
        // A filled Jabuticaba disc, as on web and Apple: the grey disc was too easy to miss
        // (testing session, 2026-12-04). The press shows no highlight: a ripple drew a lit
        // square around the circle.
        val dark = LocalSeptenaDarkTheme.current
        val fruit = FruitAccents.resolve("jabuticaba")
        Surface(
            shape = CircleShape,
            color = fruit.color(dark),
            contentColor = fruit.check(dark),
            shadowElevation = 4.dp,
            modifier = Modifier
                .size(40.dp)
                .clip(CircleShape)
                .semantics { contentDescription = label }
                .combinedClickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClickLabel = label,
                    onClick = open,
                    onLongClick = { menuOpen = true },
                ),
        ) {
            Box(contentAlignment = Alignment.Center) {
                registryIconRes(FEEDBACK_ICON)?.let { res ->
                    Icon(painterResource(res), contentDescription = null, modifier = Modifier.size(18.dp))
                }
            }
        }
        DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
            DropdownMenuItem(
                text = { Text(supportCopy(SupportCopy.betaButtonHide, languageTag)) },
                onClick = {
                    menuOpen = false
                    scope.launch {
                        val definition = RegistryCatalog.setting(RegistrySettingKeys.BETA_FEEDBACK_BUTTON)
                            ?: return@launch
                        val saved = runCatching {
                            withContext(Dispatchers.IO) {
                                graph.deviceSettings.write(
                                    RegistrySettingKeys.BETA_FEEDBACK_BUTTON,
                                    definition,
                                    JsonValue.BooleanValue(false),
                                )
                            }
                        }.isSuccess
                        if (saved) snackbarHostState.showToast(supportCopy(SupportCopy.betaButtonHidden, languageTag))
                    }
                },
            )
        }
    }
}

/** Settings ▸ Beta ▸ Send Beta Feedback (surface `beta_feedback`): the same form in beta mode. */
@Composable
internal fun BetaFeedbackRow(label: String?, detail: String?, env: SettingsSurfaceEnv) {
    val title = label ?: return
    var formShot by remember { mutableStateOf<Bitmap?>(null) }
    var formOpen by remember { mutableStateOf(false) }
    val open = rememberSupportOpener { shot ->
        formShot = shot
        formOpen = true
    }
    ListItem(
        headlineContent = { Text(title, color = MaterialTheme.colorScheme.primary) },
        supportingContent = detail?.let { { Text(it) } },
        modifier = Modifier.fillMaxWidth().clickable(onClick = open),
    )
    if (formOpen) {
        SupportFormDialog(env.graph, beta = true, screenshot = formShot, onClose = {
            formOpen = false
            formShot = null
        })
    }
}
