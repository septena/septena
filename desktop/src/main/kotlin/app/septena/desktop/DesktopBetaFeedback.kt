package app.septena.desktop

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.PointerMatcher
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.onClick
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.input.pointer.PointerButton
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.FrameWindowScope
import androidx.compose.ui.window.MenuBar
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryActionIds
import app.septena.core.stringValue
import app.septena.android.sync.SyncState
import app.septena.transport.BetaStatus
import app.septena.transport.SeptenaBetaClient
import app.septena.transport.SeptenaSupportClient
import app.septena.transport.SupportDiagnostics
import app.septena.transport.SupportScreenshot
import app.septena.ui.FruitAccents
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.nio.file.Path
import java.util.Locale
import java.util.TimeZone
import javax.imageio.ImageIO

// Beta feedback on Windows and Linux (docs/SUPPORT_SPEC.md §11.1 and §11.2): a picture of the app's own
// window as Contact Support opens, a floating button for a tester, the Settings ▸ Beta rows and the
// shortcut `app.betaFeedback` (Ctrl+Alt+F). The desktop window has no menu bar, so the shortcut and the
// Settings row stand in for Help ▸ Send Beta Feedback on the Mac.

/** The window as a picture, with no system permission: the window content records itself into [layer]. */
internal class DesktopWindowCapture(private val layer: GraphicsLayer) {
    /** Marks the content that the picture holds. The beta button sits outside it, so it is never in the picture. */
    fun record(modifier: Modifier): Modifier = modifier.drawWithContent {
        layer.record { this@drawWithContent.drawContent() }
        drawLayer(layer)
    }

    /** The window as it is now, or null when the layer holds nothing yet. */
    suspend fun capture(): ImageBitmap? =
        runCatching { layer.toImageBitmap() }.getOrNull()?.takeIf { it.width > 0 && it.height > 0 }
}

internal val LocalDesktopWindowCapture = staticCompositionLocalOf<DesktopWindowCapture?> { null }

@Composable
internal fun rememberDesktopWindowCapture(): DesktopWindowCapture {
    val layer = rememberGraphicsLayer()
    return remember(layer) { DesktopWindowCapture(layer) }
}

/** The longest side a picked image keeps. A photo can be far larger than the 5 MB limit. */
private const val PICKED_IMAGE_MAX_SIDE = 4096

/**
 * The bytes to send: PNG, or JPEG when the PNG is over the limit. Null when the JPEG is over the limit
 * too (the form then shows `screenshotTooLarge`). Encoding again drops a picked photo's metadata.
 */
internal suspend fun encodeDesktopScreenshot(image: ImageBitmap): SupportScreenshot? = withContext(Dispatchers.Default) {
    val limit = SeptenaSupportClient.SCREENSHOT_MAX_BYTES
    val awt = image.toAwtImage()
    val png = ByteArrayOutputStream()
    if (ImageIO.write(awt, "png", png) && png.size() in 1..limit) {
        return@withContext SupportScreenshot("image/png", png.toByteArray())
    }
    // JPEG has no alpha channel: draw the picture on an opaque copy first.
    val opaque = BufferedImage(awt.width, awt.height, BufferedImage.TYPE_INT_RGB)
    opaque.createGraphics().apply {
        drawImage(awt, 0, 0, null)
        dispose()
    }
    val jpeg = ByteArrayOutputStream()
    if (ImageIO.write(opaque, "jpg", jpeg) && jpeg.size() in 1..limit) {
        return@withContext SupportScreenshot("image/jpeg", jpeg.toByteArray())
    }
    null
}

/** An image the sender picked, decoded again so it can be encoded without its metadata. Null when it is not an image. */
internal suspend fun decodePickedImage(path: Path): ImageBitmap? = withContext(Dispatchers.IO) {
    runCatching {
        val source = ImageIO.read(path.toFile()) ?: return@runCatching null
        val longest = maxOf(source.width, source.height)
        if (longest <= PICKED_IMAGE_MAX_SIDE) return@runCatching source.toComposeImageBitmap()
        val scale = PICKED_IMAGE_MAX_SIDE.toDouble() / longest
        val width = (source.width * scale).toInt().coerceAtLeast(1)
        val height = (source.height * scale).toInt().coerceAtLeast(1)
        val scaled = BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB)
        scaled.createGraphics().apply {
            setRenderingHint(java.awt.RenderingHints.KEY_INTERPOLATION, java.awt.RenderingHints.VALUE_INTERPOLATION_BILINEAR)
            drawImage(source, 0, 0, width, height, null)
            dispose()
        }
        scaled.toComposeImageBitmap()
    }.getOrNull()
}

/**
 * The tester's beta state (`GET /v1/beta`). [state] is null for a non-tester, a signed-out app or a read
 * that never answered. The button shows on every screen, so it reads the state itself.
 */
internal class DesktopBetaModel(private val client: SeptenaBetaClient, private val platformId: String) {
    private val _state = MutableStateFlow<BetaStatus?>(null)
    val state: StateFlow<BetaStatus?> = _state.asStateFlow()

    suspend fun refresh() {
        _state.value = withContext(Dispatchers.IO) {
            runCatching { withTimeoutOrNull(READ_TIMEOUT_MS) { client.status(platform = platformId) } }.getOrNull()
        }
    }

    private companion object {
        const val READ_TIMEOUT_MS = 8_000L
    }
}

/** Where the person is, for diagnostics (§11.3): a destination id, never a title. */
internal fun desktopSupportDiagnostics(
    platformId: String,
    appVersion: String,
    signedIn: Boolean,
    syncState: SyncState?,
    screen: String?,
    openTaskId: String?,
    isDark: Boolean,
    windowSize: String?,
    pendingWrites: Long?,
    online: Boolean,
): SupportDiagnostics = SupportDiagnostics(
    platform = platformId,
    osVersion = "${System.getProperty("os.name").orEmpty()} ${System.getProperty("os.version").orEmpty()}".trim(),
    deviceModel = System.getProperty("os.arch"),
    appVersion = appVersion,
    build = null,
    signedIn = signedIn,
    lastSyncAt = (syncState as? SyncState.Synced)?.at?.toString(),
    lastSyncError = (syncState as? SyncState.Failed)?.message,
    locale = Locale.getDefault().toLanguageTag(),
    timeZone = TimeZone.getDefault().id,
    screen = screen,
    openTaskId = openTaskId,
    freeDiskMB = runCatching { java.io.File(System.getProperty("user.home").orEmpty()).usableSpace / (1024L * 1024L) }.getOrNull(),
    appearance = if (isDark) "dark" else "light",
    windowSize = windowSize,
    pendingWrites = pendingWrites,
    extra = mapOf("online" to online),
)

/** Material Symbols "send", the registry icon `settings.feedback` (material "send"). */
private val feedbackGlyph: ImageVector by lazy {
    ImageVector.Builder(
        name = "settings.feedback",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).addPath(
        pathData = addPathNodes("M2.01,21L23,12 2.01,3 2,10l15,2 -15,2z"),
        fill = SolidColor(androidx.compose.ui.graphics.Color.Black),
    ).build()
}

/**
 * The beta feedback layer: the floating button of a tester, the note after Hide, and the form in beta mode.
 * Settings and the shortcut open the form through [openRequest] (each new value opens it once).
 * The button sits at the bottom trailing corner: the sidebar holds the bottom leading one.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun DesktopBetaFeedbackLayer(
    model: DesktopBetaModel?,
    supportClient: SeptenaSupportClient?,
    supportKey: String,
    languageTag: String,
    isDarkTheme: Boolean,
    buttonShown: Boolean,
    /** Another dialog or the Do screen is open: the button steps aside but an open form stays. */
    stepAside: Boolean,
    openRequest: Int,
    /** The form is open: the window pauses its shortcuts, as it does for every dialog. */
    onFormOpenChange: (Boolean) -> Unit,
    diagnostics: () -> SupportDiagnostics?,
    onHide: () -> Unit,
    onOpenUrl: (String) -> Boolean,
) {
    if (model == null || supportClient == null) return
    val capture = LocalDesktopWindowCapture.current
    val status by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    var menuOpen by remember { mutableStateOf(false) }
    var formShot by remember { mutableStateOf<ImageBitmap?>(null) }
    var formOpen by remember { mutableStateOf(false) }
    var hiddenNote by remember { mutableStateOf(false) }

    fun openForm() {
        scope.launch {
            formShot = capture?.capture()
            formOpen = true
        }
    }
    var lastRequest by remember { mutableStateOf(openRequest) }
    LaunchedEffect(openRequest, status) {
        if (openRequest != lastRequest && status != null) openForm()
        lastRequest = openRequest
    }
    LaunchedEffect(formOpen) { onFormOpenChange(formOpen) }
    LaunchedEffect(hiddenNote) {
        if (hiddenNote) {
            delay(HIDDEN_NOTE_MS)
            hiddenNote = false
        }
    }

    if (formOpen) {
        DesktopContactSupportDialog(
            client = supportClient,
            supportKey = supportKey,
            languageTag = languageTag,
            diagnosticsProvider = diagnostics,
            beta = true,
            initialScreenshot = formShot,
            onOpenUrl = onOpenUrl,
            onDismiss = {
                formOpen = false
                formShot = null
            },
        )
    }
    if (status == null) return

    val label = desktopSupportCopy(DesktopSupportCopyId.betaButtonLabel, languageTag)
    Box(Modifier.fillMaxSize().padding(20.dp), contentAlignment = Alignment.BottomEnd) {
        AnimatedVisibility(
            visible = buttonShown && !stepAside,
            enter = fadeIn() + scaleIn(initialScale = 0.8f),
            exit = fadeOut() + scaleOut(targetScale = 0.8f),
        ) {
            Box {
                // A filled Jabuticaba disc, as on web, Apple and Android: the grey disc was too easy to miss
                // (testing session, 2026-12-04). It has its own colour from tokens.json, not the user's accent.
                val fruit = FruitAccents.betaFeedback
                Surface(
                    shape = CircleShape,
                    color = fruit.color(isDarkTheme),
                    contentColor = fruit.check(isDarkTheme),
                    shadowElevation = 4.dp,
                    modifier = Modifier
                        .size(40.dp)
                        .clip(CircleShape)
                        .semantics { contentDescription = label }
                        .combinedClickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            onClickLabel = label,
                            onClick = ::openForm,
                            onLongClick = { menuOpen = true },
                        )
                        .onClick(matcher = PointerMatcher.mouse(PointerButton.Secondary)) { menuOpen = true },
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(feedbackGlyph, contentDescription = null, modifier = Modifier.size(18.dp))
                    }
                }
                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                    DropdownMenuItem(
                        text = { Text(desktopSupportCopy(DesktopSupportCopyId.betaButtonHide, languageTag)) },
                        onClick = {
                            menuOpen = false
                            onHide()
                            hiddenNote = true
                        },
                    )
                }
            }
        }
        AnimatedVisibility(visible = hiddenNote && !buttonShown, enter = fadeIn(), exit = fadeOut()) {
            Surface(
                shape = MaterialTheme.shapes.medium,
                color = MaterialTheme.colorScheme.inverseSurface,
                contentColor = MaterialTheme.colorScheme.inverseOnSurface,
                shadowElevation = 4.dp,
            ) {
                Text(
                    desktopSupportCopy(DesktopSupportCopyId.betaButtonHidden, languageTag),
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                )
            }
        }
    }
}

private const val HIDDEN_NOTE_MS = 6_000L

/** The window's menu bar state: a tester's Help ▸ Send Beta Feedback… action, or null when there is none. */
internal class DesktopMenuState {
    var betaFeedback: (() -> Unit)? by mutableStateOf(null)
}

internal val LocalDesktopMenuState = staticCompositionLocalOf<DesktopMenuState?> { null }

/** The Help menu title from `registry/actions.json` `menuBar`. */
private fun helpMenuTitle(): String? =
    (RegistryCatalog.document("actions").fields["menuBar"] as? JsonValue.ArrayValue)?.values.orEmpty()
        .mapNotNull { it as? JsonValue.ObjectValue }
        .firstOrNull { it.fields["id"].stringValue() == "help" }
        ?.fields?.get("title").stringValue()

/**
 * The menu bar of the window. It exists only for a tester: Help holds Send Beta Feedback… (registry action
 * `app.betaFeedback`). The shortcut Ctrl+Alt+F is handled by the window, so the item shows none.
 */
@Composable
internal fun FrameWindowScope.DesktopHelpMenuBar(state: DesktopMenuState) {
    val open = state.betaFeedback ?: return
    val languageTag = remember { Locale.getDefault().toLanguageTag() }
    val title = RegistryCatalog.actionTitle(RegistryActionIds.APP_BETA_FEEDBACK, languageTag = languageTag) ?: return
    val menuTitle = helpMenuTitle()?.let { localized(it, languageTag) } ?: return
    MenuBar {
        Menu(menuTitle) {
            Item(title, onClick = open)
        }
    }
}
