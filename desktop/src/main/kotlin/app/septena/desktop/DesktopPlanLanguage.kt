package app.septena.desktop

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonColors
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.stringValue
import app.septena.ui.HeaderWashEngine
import app.septena.ui.HeaderWashParams
import app.septena.ui.registryThemeColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// The premium language (docs/PREMIUM_LANGUAGE.md), the Windows and Linux side of iOS
// `PlanLanguage.swift` and Android `PlanLanguage.kt`: the plan mark, the wordmark, the plan head,
// the benefit rows and the plan wash every paid surface draws with. The brand color is the
// Magic Plus color: Persimmon under Colorful, the chosen fruit otherwise.

/** The brand color pair for plan surfaces (Android `LocalMagicPlusColors`), and the mode. */
internal data class DesktopPlanBrand(val fill: Color, val ink: Color, val dark: Boolean) {
    companion object {
        fun resolve(dark: Boolean, accentId: String): DesktopPlanBrand {
            val theme = registryThemeColors(dark, accentId)
            return DesktopPlanBrand(fill = theme.magicPlus, ink = theme.magicPlusInk, dark = dark)
        }
    }
}

/** Provided by the window theme (`DesktopWindow`); the default is Colorful in light mode. */
internal val LocalDesktopPlanBrand = staticCompositionLocalOf { DesktopPlanBrand.resolve(dark = false, accentId = "") }

/** The plan's tier for a plans.json upsell (`upsells[].plan`). */
internal fun DesktopPlanUpsell.tier(): DesktopPlanTier =
    if (plan == DesktopPlanTier.PRO.id) DesktopPlanTier.PRO else DesktopPlanTier.PLUS

/** The plan sheet button for [tier]: "See Plus" or "See Pro" (plans.json `paywall`). */
internal fun seePlanLabel(tier: DesktopPlanTier, languageTag: String): String =
    plansText(languageTag, "paywall", if (tier == DesktopPlanTier.PRO) "seePro" else "seePlus")

/**
 * The glyphs of the premium language (icons.json `plans.*` and `project.shared`, Material Symbols,
 * Apache 2.0). The paths are the ones Android draws from `res/drawable/ic_plan_*.xml`.
 */
internal val planGlyphPaths = mapOf(
    "plans.plus" to "M19,13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z",
    "plans.pro" to "M18.6,6.62c-1.44,0 -2.8,0.56 -3.77,1.53L12,10.66 10.48,12h0.01L7.8,14.39c-0.64,0.64 -1.49,0.99 -2.4,0.99 " +
        "-1.87,0 -3.39,-1.51 -3.39,-3.38S3.53,8.62 5.4,8.62c0.91,0 1.76,0.35 2.44,1.03l1.13,1 1.51,-1.34L9.22,8.2C8.2,7.18 " +
        "6.84,6.62 5.4,6.62 2.42,6.62 0,9.04 0,12s2.42,5.38 5.4,5.38c1.44,0 2.8,-0.56 3.77,-1.53l2.83,-2.5 0.01,0.01L13.52,12" +
        "h-0.01l2.69,-2.39c0.64,-0.64 1.49,-0.99 2.4,-0.99 1.87,0 3.39,1.51 3.39,3.38s-1.52,3.38 -3.39,3.38c-0.9,0 " +
        "-1.76,-0.35 -2.44,-1.03l-1.14,-1.01 -1.51,1.34 1.27,1.12c1.02,1.01 2.37,1.57 3.82,1.57 2.98,0 5.4,-2.41 " +
        "5.4,-5.38s-2.42,-5.37 -5.4,-5.37z",
    "plans.devices" to "M4,6h18V4H4c-1.1,0 -2,0.9 -2,2v11H0v3h14v-3H4V6zM23,8h-6c-0.55,0 -1,0.45 -1,1v10c0,0.55 0.45,1 " +
        "1,1h6c0.55,0 1,-0.45 1,-1V9c0,-0.55 -0.45,-1 -1,-1zM22,17h-4v-7h4v7z",
    "plans.agents" to "M21,6h-2v9H6v2c0,0.55 0.45,1 1,1h11l4,4V7c0,-0.55 -0.45,-1 -1,-1zM17,12V3c0,-0.55 -0.45,-1 -1,-1H3c" +
        "-0.55,0 -1,0.45 -1,1v14l4,-4h10c0.55,0 1,-0.45 1,-1z",
    "plans.files" to "M16.5,6v11.5c0,2.21 -1.79,4 -4,4s-4,-1.79 -4,-4V5c0,-1.38 1.12,-2.5 2.5,-2.5s2.5,1.12 2.5,2.5v10.5c0," +
        "0.55 -0.45,1 -1,1s-1,-0.45 -1,-1V6H10v9.5c0,1.38 1.12,2.5 2.5,2.5s2.5,-1.12 2.5,-2.5V5c0,-2.21 -1.79,-4 -4,-4S7," +
        "2.79 7,5v12.5c0,3.04 2.46,5.5 5.5,5.5s5.5,-2.46 5.5,-5.5V6h-1.5z",
    "plans.history" to "M13,3c-4.97,0 -9,4.03 -9,9L1,12l3.89,3.89 0.07,0.14L9,12L6,12c0,-3.87 3.13,-7 7,-7s7,3.13 7,7 " +
        "-3.13,7 -7,7c-1.93,0 -3.68,-0.79 -4.94,-2.06l-1.42,1.42C8.27,19.99 10.51,21 13,21c4.97,0 9,-4.03 9,-9s-4.03,-9 " +
        "-9,-9zM12,8v5l4.28,2.54 0.72,-1.21 -3.5,-2.08L13.5,8L12,8z",
    "project.shared" to "M16,11c1.66,0 2.99,-1.34 2.99,-3S17.66,5 16,5c-1.66,0 -3,1.34 -3,3s1.34,3 3,3zM8,11c1.66,0 2.99," +
        "-1.34 2.99,-3S9.66,5 8,5C6.34,5 5,6.34 5,8s1.34,3 3,3zM8,13c-2.33,0 -7,1.17 -7,3.5L1,19h14v-2.5c0,-2.33 -4.67," +
        "-3.5 -7,-3.5zM16,13c-0.29,0 -0.62,0.02 -0.97,0.05 1.16,0.84 1.97,1.97 1.97,3.45L17,19h6v-2.5c0,-2.33 -4.67,-3.5 " +
        "-7,-3.5z",
)

private val planGlyphCache = mutableMapOf<String, ImageVector>()

/** The glyph for a registry icon id the premium language uses; an unknown id draws the Plus glyph. */
internal fun planGlyph(iconId: String): ImageVector = synchronized(planGlyphCache) {
    val id = if (iconId in planGlyphPaths) iconId else "plans.plus"
    planGlyphCache.getOrPut(id) {
        ImageVector.Builder(name = id, defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
            .addPath(pathData = addPathNodes(planGlyphPaths.getValue(id)), fill = SolidColor(Color.Black))
            .build()
    }
}

/** The plan's tile: Plus is a brand tile with an ink glyph, Pro a text-color tile with a brand glyph. */
@Composable
internal fun PlanMark(tier: DesktopPlanTier, size: Dp = 44.dp) {
    val brand = LocalDesktopPlanBrand.current
    val text = MaterialTheme.colorScheme.onSurface
    val (fill, glyph) = when (tier) {
        DesktopPlanTier.PLUS -> brand.fill to brand.ink
        DesktopPlanTier.PRO -> text to brand.fill
    }
    Box(
        modifier = Modifier.size(size).background(fill, RoundedCornerShape(size * 0.27f)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            planGlyph(if (tier == DesktopPlanTier.PRO) "plans.pro" else "plans.plus"),
            contentDescription = null,
            tint = glyph,
            modifier = Modifier.size(size * 0.56f),
        )
    }
}

/** "Septena Plus" / "Septena Pro": the product name in the text color, the plan name in the brand color. */
@Composable
internal fun PlanWordmark(
    tier: DesktopPlanTier,
    languageTag: String,
    style: TextStyle = MaterialTheme.typography.titleLarge,
) {
    val name = DesktopPlanRegistry.tierName(tier, languageTag)
    val full = DesktopPlanRegistry.card(tier.id, languageTag)?.title ?: name
    val product = full.replace(name, "").trim()
    val brand = LocalDesktopPlanBrand.current.fill
    Text(
        buildAnnotatedString {
            if (product.isNotEmpty()) append("$product ")
            withStyle(SpanStyle(color = brand)) { append(name) }
        },
        style = style,
        fontWeight = FontWeight.Bold,
        color = MaterialTheme.colorScheme.onSurface,
    )
}

/** The plan's head: mark, wordmark and one line under it (the card line or the plan's date). */
@Composable
internal fun PlanHead(tier: DesktopPlanTier, line: String?, languageTag: String, markSize: Dp = 48.dp) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        PlanMark(tier, markSize)
        Column {
            PlanWordmark(tier, languageTag, if (markSize >= 48.dp) MaterialTheme.typography.titleLarge else MaterialTheme.typography.titleMedium)
            if (!line.isNullOrEmpty()) {
                Text(line, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

/** One benefit: a soft brand-tinted tile with a brand glyph, a semibold title, one line of detail. The text wraps. */
@Composable
internal fun PlanBenefitRow(benefit: DesktopPlanBenefit) {
    val brand = LocalDesktopPlanBrand.current
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier = Modifier
                .size(30.dp)
                .background(brand.fill.copy(alpha = if (brand.dark) 0.16f else 0.12f), RoundedCornerShape(8.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(planGlyph(benefit.icon), contentDescription = null, tint = brand.fill, modifier = Modifier.size(18.dp))
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(benefit.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
            Text(benefit.detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** A plan call to action: the brand fill with its ink, never the primary accent. */
@Composable
internal fun planButtonColors(): ButtonColors {
    val brand = LocalDesktopPlanBrand.current
    return ButtonDefaults.buttonColors(containerColor = brand.fill, contentColor = brand.ink)
}

/** The plan's link and text-button color: the brand fill. */
@Composable
internal fun planTextButtonColors(): ButtonColors =
    ButtonDefaults.textButtonColors(contentColor = LocalDesktopPlanBrand.current.fill)

/**
 * A quiet plan notice (a limit, the second device, the end of the trial, the memory edge): the plan's
 * mark, the plans.json upsell title and detail, then [actions]. It wears no wash: contextual notices
 * stay untextured (docs/PREMIUM_LANGUAGE.md "Wash").
 */
@Composable
internal fun PlanNoticeCard(
    tier: DesktopPlanTier,
    title: String,
    detail: String,
    modifier: Modifier = Modifier,
    actions: @Composable ColumnScope.() -> Unit = {},
) {
    Surface(
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        modifier = modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.Top,
        ) {
            PlanMark(tier, 28.dp)
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                actions()
            }
        }
    }
}

/** The "See Plus" / "See Pro" button of a plan notice, in the brand color. */
@Composable
internal fun SeePlanButton(tier: DesktopPlanTier, languageTag: String, filled: Boolean = false, onClick: () -> Unit) {
    if (filled) {
        Button(onClick = onClick, colors = planButtonColors()) { Text(seePlanLabel(tier, languageTag)) }
    } else {
        TextButton(onClick = onClick, colors = planTextButtonColors()) { Text(seePlanLabel(tier, languageTag)) }
    }
}

/**
 * The procedural `topography` wash (`seed: 7`) behind destination paid surfaces (the plan page and the
 * plan sheet), as Android `PlanWashBackdrop`: Plus a warm brand wash (intensity 62), Pro a deeper ink top
 * tint with brand contours (intensity 48). It drifts while the window has focus.
 */
@Composable
internal fun PlanWash(isPro: Boolean, modifier: Modifier = Modifier, fadeHeight: Dp = 160.dp) {
    val brand = LocalDesktopPlanBrand.current
    val dark = brand.dark
    val ink = MaterialTheme.colorScheme.onSurface
    val tint = if (isPro) {
        Brush.verticalGradient(
            0f to ink.copy(alpha = if (dark) 0.11f else 0.08f),
            0.55f to brand.fill.copy(alpha = if (dark) 0.06f else 0.04f),
            1f to Color.Transparent,
        )
    } else {
        Brush.verticalGradient(
            0f to brand.fill.copy(alpha = if (dark) 0.16f else 0.10f),
            1f to Color.Transparent,
        )
    }
    Box(modifier = modifier.fillMaxWidth().clipToBounds()) {
        Box(modifier = Modifier.fillMaxSize().background(tint))
        PlanWashCanvas(accent = brand.fill, dark = dark, intensity = if (isPro) 48 else 62, fadeHeight = fadeHeight)
    }
}

@Composable
private fun PlanWashCanvas(accent: Color, dark: Boolean, intensity: Int, fadeHeight: Dp) {
    val animate = LocalWindowInfo.current.isWindowFocused
    var accumulatedPhase by remember { mutableDoubleStateOf(0.0) }
    BoxWithConstraints(modifier = Modifier.fillMaxWidth().height(fadeHeight + 24.dp)) {
        val widthDp = maxWidth.value
        val heightDp = maxHeight.value
        val scale = min(LocalDensity.current.density, 2f)
        fun params(phase: Double) = HeaderWashParams(
            style = HeaderWashEngine.TOPOGRAPHY,
            isDark = dark,
            accent = accent,
            intensity = intensity,
            seed = PLAN_WASH_SEED,
            phase = phase,
            fadeHeight = fadeHeight.value,
            mini = false,
        )
        val bitmap = if (animate) {
            var frame by remember { mutableStateOf<ImageBitmap?>(null) }
            LaunchedEffect(accent, dark, intensity, widthDp, heightDp, scale) {
                val start = System.nanoTime()
                val base = accumulatedPhase
                try {
                    while (isActive) {
                        val phase = base + (System.nanoTime() - start) / 1e9
                        frame = withContext(Dispatchers.Default) { renderPlanWash(params(phase), widthDp, heightDp, scale) }
                        delay(PLAN_WASH_FRAME_MS)
                    }
                } finally {
                    accumulatedPhase = base + (System.nanoTime() - start) / 1e9
                }
            }
            frame
        } else {
            val still = params(accumulatedPhase)
            produceState<ImageBitmap?>(null, still, widthDp, heightDp, scale) {
                value = withContext(Dispatchers.Default) { renderPlanWash(still, widthDp, heightDp, scale) }
            }.value
        }
        Canvas(modifier = Modifier.fillMaxSize()) {
            bitmap?.let { drawImage(it, dstSize = IntSize(size.width.roundToInt(), size.height.roundToInt())) }
        }
    }
}

/** Renders one wash frame into a new bitmap at [pixelsPerDp] pixels per dp (Android `renderHeaderWash`). */
private fun renderPlanWash(params: HeaderWashParams, widthDp: Float, heightDp: Float, pixelsPerDp: Float): ImageBitmap? {
    val pw = max(1, (widthDp * pixelsPerDp).roundToInt())
    val ph = max(1, (heightDp * pixelsPerDp).roundToInt())
    if (pw > 4096 || ph > 4096) return null
    val bitmap = ImageBitmap(pw, ph)
    val size = Size(pw.toFloat(), ph.toFloat())
    CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, androidx.compose.ui.graphics.Canvas(bitmap), size) {
        scale(pixelsPerDp, pixelsPerDp, pivot = Offset.Zero) {
            with(HeaderWashEngine) { drawHeaderWash(Size(widthDp, heightDp), params) }
        }
    }
    return bitmap
}

private const val PLAN_WASH_SEED = 7
private const val PLAN_WASH_FRAME_MS = 1000L / 15

/** A secondary plan button (another price, the pass, Manage): an outline with brand text. */
@Composable
internal fun planOutlinedButtonColors(): ButtonColors =
    ButtonDefaults.outlinedButtonColors(contentColor = LocalDesktopPlanBrand.current.fill)

/** The dismiss word of a notice (surfaces.json `notices.dismissTitle`, Android `noticeDismissTitle`). */
internal fun noticeDismissTitle(languageTag: String): String {
    val notices = RegistryCatalog.document("surfaces").fields["notices"] as? JsonValue.ObjectValue
    val english = notices?.fields?.get("dismissTitle").stringValue().orEmpty()
    return RegistryCatalog.localizedString(english, languageTag) ?: english
}
