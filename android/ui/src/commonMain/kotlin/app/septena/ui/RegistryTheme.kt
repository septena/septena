package app.septena.ui

import androidx.compose.material3.ColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.booleanValue
import app.septena.core.generated.RegistryIconIds
import app.septena.core.generated.RegistryInk
import app.septena.core.generated.RegistrySurface
import app.septena.core.stringValue

// The theme colors every Compose platform builds from registry/tokens.json (Android and
// Windows share this file; Windows compiles android/ui). One source: no second copy.

/** Resolved theme colors for one fruit accent in one mode. */
data class RegistryThemeColors(
    val accent: Color,
    val onAccent: Color,
    /** Color of the Today glyph: gold under Colorful, the accent under every other fruit. */
    val todayGlyph: Color,
    /** Accent wash behind a selected item (tokens.json `selection`). */
    val selectionAlpha: Float,
    /** Fill for the Magic Plus orb: Persimmon under Colorful, else the chosen accent (iOS `magicPlusSwiftUIColor`). */
    val magicPlus: Color,
    /** Paired glyph ink on the Magic Plus orb (iOS `magicPlusInkSwiftUIColor`). */
    val magicPlusInk: Color,
)

/** One accent from registry/tokens.json `fruitAccents`. */
data class FruitAccent(
    val id: String,
    val name: String,
    val light: Color,
    val dark: Color,
    val checkLight: Color,
    val checkDark: Color,
    val multicolor: Boolean,
) {
    fun color(dark: Boolean): Color = if (dark) this.dark else light
    fun check(dark: Boolean): Color = if (dark) checkDark else checkLight
}

object FruitAccents {
    val all: List<FruitAccent> by lazy {
        val tokens = RegistryCatalog.document("tokens")
        (tokens.fields["fruitAccents"] as? JsonValue.ArrayValue)?.values.orEmpty()
            .mapNotNull { it as? JsonValue.ObjectValue }
            .map { fruit ->
                FruitAccent(
                    id = requireNotNull(fruit.fields["id"].stringValue()) { "Accent without id" },
                    name = fruit.fields["name"].stringValue().orEmpty(),
                    light = registryColor(fruit.fields["light"]),
                    dark = registryColor(fruit.fields["dark"]),
                    checkLight = registryColor(fruit.fields["checkLight"]),
                    checkDark = registryColor(fruit.fields["checkDark"]),
                    multicolor = fruit.fields["multicolor"].booleanValue() ?: false,
                )
            }
            .also { require(it.isNotEmpty()) { "Missing fruitAccents in registry/tokens.json" } }
    }

    /**
     * Persimmon, the Septena mark. The welcome, the sign-in steps and the beta screen always wear
     * it, whatever accent the user picked (Apple `onboardingSwiftUIColor`).
     */
    val persimmon: FruitAccent by lazy { all.firstOrNull { it.id == "persimmon" } ?: all.first() }

    /**
     * The beta feedback button's own fruit, from `betaFeedbackButton.accent` in registry/tokens.json
     * (docs/SUPPORT_SPEC.md §11.2). It does not follow the user's accent.
     */
    val betaFeedback: FruitAccent by lazy {
        val id = (RegistryCatalog.document("tokens").fields["betaFeedbackButton"] as? JsonValue.ObjectValue)
            ?.fields?.get("accent").stringValue()
        resolve(id.orEmpty())
    }

    /** The chosen accent, or the first one (Colorful) for an unknown id. */
    fun resolve(id: String): FruitAccent = all.firstOrNull { it.id == id } ?: all.first()
}

/** Accent, on-accent, Today and selection colors from registry/tokens.json. Unit-tested (F3, #344). */
fun registryThemeColors(darkTheme: Boolean, accentId: String): RegistryThemeColors {
    val tokens = RegistryCatalog.document("tokens")
    val fruit = FruitAccents.resolve(accentId)
    val accent = fruit.color(darkTheme)
    val tokenColors = tokens.fields["colors"] as? JsonValue.ObjectValue
        ?: error("Missing semantic colors in registry/tokens.json")
    // tokens.json `multicolorGlyphs`: under the multicolor fruit a glyph keeps
    // its semantic color (the Today sun in gold); every other fruit tints it.
    val glyphs = (tokens.fields["multicolorGlyphs"] as? JsonValue.ObjectValue)
        ?.fields?.get("glyphs") as? JsonValue.ObjectValue
    val todayKey = glyphs?.fields?.get(RegistryIconIds.LIST_TODAY).stringValue()
    val todayGlyph = if (fruit.multicolor && todayKey != null) registryColor(tokenColors.fields[todayKey]) else accent
    val selection = tokens.fields["selection"] as? JsonValue.ObjectValue
    val alphaKey = if (darkTheme) "emphasizedAlphaDark" else "emphasizedAlphaLight"
    val alpha = (selection?.fields?.get(alphaKey) as? JsonValue.DecimalValue)?.value?.toFloat() ?: 0.22f
    // Under Colorful, the Magic Plus orb wears brand Persimmon so it reads as Septena,
    // not as a stock blue button (matches Apple `AppearancePreferences.brandFruit`).
    val brandFruit = if (fruit.multicolor) {
        FruitAccents.all.firstOrNull { it.id == "persimmon" } ?: fruit
    } else {
        fruit
    }
    return RegistryThemeColors(
        accent = accent,
        onAccent = fruit.check(darkTheme),
        todayGlyph = todayGlyph,
        selectionAlpha = alpha,
        magicPlus = brandFruit.color(darkTheme),
        magicPlusInk = brandFruit.check(darkTheme),
    )
}

fun ColorScheme.withRegistryAccent(theme: RegistryThemeColors): ColorScheme {
    // Selected and emphasized containers are an accent wash with normal ink
    // (docs/DesignSpec.md §4.5), never a solid bar with white text.
    val wash = theme.accent.copy(alpha = theme.selectionAlpha).compositeOver(surface)
    return copy(
        primary = theme.accent,
        onPrimary = theme.onAccent,
        primaryContainer = wash,
        onPrimaryContainer = onSurface,
        secondary = theme.todayGlyph,
        // Black ink on the Today gold; the accent pairs with its own check ink.
        onSecondary = if (theme.todayGlyph == theme.accent) theme.onAccent else Color.Black,
        secondaryContainer = wash,
        onSecondaryContainer = onSurface,
        tertiary = theme.accent,
        onTertiary = theme.onAccent,
        tertiaryContainer = wash,
        onTertiaryContainer = onSurface,
    )
}

/**
 * Text tones from registry/tokens.json `ink`, the same values the Apple label colors have:
 * `onSurface` is primary, `onSurfaceVariant` is secondary. The Material defaults (and the
 * dynamic scheme) are a darker gray than the other platforms.
 */
fun ColorScheme.withRegistryInk(darkTheme: Boolean): ColorScheme {
    val primary = Color(if (darkTheme) RegistryInk.PRIMARY_DARK else RegistryInk.PRIMARY_LIGHT)
    val secondary = Color(if (darkTheme) RegistryInk.SECONDARY_DARK else RegistryInk.SECONDARY_LIGHT)
    return copy(onSurface = primary, onBackground = primary, onSurfaceVariant = secondary)
}

/**
 * Surface tones from registry/tokens.json `surface`, the same values the Apple grouped
 * system colors have: the page is `canvas`, cards and rows are `paper`, menus, dialogs and
 * sheets are `raised`, dividers are `line`, idle outlines are `control`. Material's own
 * surfaces (and the wallpaper's dynamic ones) tint every one of these, so no role keeps them.
 */
fun ColorScheme.withRegistrySurfaces(darkTheme: Boolean): ColorScheme {
    fun tone(light: Long, dark: Long) = Color(if (darkTheme) dark else light)
    val canvas = tone(RegistrySurface.CANVAS_LIGHT, RegistrySurface.CANVAS_DARK)
    val paper = tone(RegistrySurface.PAPER_LIGHT, RegistrySurface.PAPER_DARK)
    val raised = tone(RegistrySurface.RAISED_LIGHT, RegistrySurface.RAISED_DARK)
    val line = tone(RegistrySurface.LINE_LIGHT, RegistrySurface.LINE_DARK)
    val control = tone(RegistrySurface.CONTROL_LIGHT, RegistrySurface.CONTROL_DARK)
    return copy(
        background = canvas,
        surface = paper,
        surfaceBright = paper,
        surfaceDim = canvas,
        surfaceContainerLowest = paper,
        surfaceContainerLow = canvas,
        surfaceContainer = raised,
        surfaceContainerHigh = raised,
        surfaceContainerHighest = raised,
        // A filled field or chip sits on paper: the canvas tone in light mode, raised in dark.
        surfaceVariant = if (darkTheme) raised else canvas,
        // No accent tint on elevated surfaces: a menu is `raised`, whatever the fruit.
        surfaceTint = Color.Transparent,
        outline = control,
        outlineVariant = line,
    )
}

fun registryColor(value: JsonValue?): Color {
    val hex = requireNotNull(value.stringValue()) { "Missing color token" }.removePrefix("#")
    val rgb = requireNotNull(hex.toLongOrNull(16)) { "Invalid color token '#$hex'" }
    // Color(Long) reads 0xAARRGGBB in sRGB. Color(ULong) is the packed internal
    // form, whose low bits name the color space: 0xFF…RRGGBB there read as
    // color space 63 and crashed at launch (ArrayIndexOutOfBounds, index 63).
    return Color(0xFF000000L or rgb)
}

