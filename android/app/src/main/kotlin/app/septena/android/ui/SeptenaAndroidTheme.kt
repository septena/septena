package app.septena.android.ui

import android.os.Build
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.LocalActivity
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material.ripple.RippleAlpha
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LocalRippleConfiguration
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RippleConfiguration
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.TaskRowItem
import app.septena.core.generated.RegistryClearedMotion
import app.septena.core.generated.RegistryCheckbox
import app.septena.core.generated.RegistryCompletionMotion
import app.septena.core.generated.RegistryInsertionMark
import app.septena.core.generated.RegistryLeaveMotion
import app.septena.core.generated.RegistryRemoteMomentMotion
import app.septena.core.generated.RegistrySymbolMotion
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.generated.RegistryTaskRowIds
import app.septena.core.generated.RegistryPointerHover
import app.septena.android.SeptenaAndroidApp
import app.septena.ui.ClearedMotionConfig
import app.septena.ui.CompletionMotionConfig
import app.septena.ui.LeaveMotionConfig
import app.septena.ui.RemoteMomentMotionConfig
import app.septena.ui.LocalCompletionMotion
import app.septena.ui.LocalSymbolMotion
import app.septena.ui.SymbolMotionConfig
import app.septena.ui.LocalTaskHaptics
import app.septena.ui.LocalMagicPlusColor
import app.septena.ui.LocalSelectionWashAlpha
import app.septena.ui.LocalTaskRowAnatomy
import app.septena.ui.LocalTaskRowSwipe
import app.septena.ui.TaskRowAnatomy
import app.septena.ui.TaskRowFace
import app.septena.ui.TaskRowPart
import app.septena.ui.TaskRowPartKind
import app.septena.ui.registryThemeColors
import app.septena.ui.withRegistryAccent
import app.septena.ui.withRegistryInk
import app.septena.ui.withRegistrySurfaces

/** The appearance store, for the Settings picker. Null outside [SeptenaAndroidTheme]. */
val LocalAppearanceStore = staticCompositionLocalOf<AppearanceStore?> { null }

/** The applied appearance, for surfaces that draw with it (header texture, picker). */
val LocalAppearance = staticCompositionLocalOf { AppearanceState.defaults() }

/** True when the applied appearance is dark (after the user's mode choice). */
val LocalSeptenaDarkTheme = staticCompositionLocalOf { false }

/** Fill and glyph ink for the Magic Plus orb (Persimmon under Colorful, else the chosen accent). */
data class MagicPlusColors(val fill: Color, val ink: Color)

val LocalMagicPlusColors = staticCompositionLocalOf { MagicPlusColors(Color.Unspecified, Color.Unspecified) }

/**
 * Material 3 shell theme driven by the user's appearance choices
 * (ADR 0019): the fruit accent from registry/tokens.json, light or dark mode,
 * and the text size step.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SeptenaAndroidTheme(store: AppearanceStore, content: @Composable () -> Unit) {
    val appearance by store.state.collectAsStateWithLifecycle()
    val darkTheme = when (appearance.mode) {
        AppearanceState.MODE_LIGHT -> false
        AppearanceState.MODE_DARK -> true
        else -> isSystemInDarkTheme()
    }
    val themeColors = remember(darkTheme, appearance.accentId) {
        registryThemeColors(darkTheme, appearance.accentId)
    }
    val colors = remember(darkTheme, themeColors) {
        // The app UI is the same on every platform (docs/PLATFORM_CHROME.md rule 2): no
        // wallpaper (dynamic) colors. Surfaces, ink and accent all come from the registry.
        val baseColors = if (darkTheme) darkColorScheme() else lightColorScheme()
        // Error / destructive red: the app's one soft red (tokens.json overdueRed),
        // not Material's default red.
        baseColors.withRegistrySurfaces(darkTheme).withRegistryAccent(themeColors).withRegistryInk(darkTheme)
            .copy(error = app.septena.ui.overdueRed(darkTheme))
    }

    // The status and navigation bars stay completely transparent so the Header Wash
    // and canvas fill edge-to-edge, while bar icons follow the chosen appearance mode.
    val activity = LocalActivity.current as? ComponentActivity
    LaunchedEffect(activity, darkTheme) {
        activity?.enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(
                android.graphics.Color.TRANSPARENT,
                android.graphics.Color.TRANSPARENT,
            ) { darkTheme },
            navigationBarStyle = SystemBarStyle.auto(
                android.graphics.Color.TRANSPARENT,
                android.graphics.Color.TRANSPARENT,
            ) { darkTheme },
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            activity?.window?.isNavigationBarContrastEnforced = false
        }
    }

    // The step scales on top of the system font size, as iPhone offsets
    // Dynamic Type: a large system size stays large and is only nudged.
    val density = LocalDensity.current
    val scaledDensity = Density(density.density, density.fontScale * textScaleFactor(appearance.textSizeStep))

    // The task row anatomy (surfaces.json `taskRow`, ADR 0068), read once.
    val taskRowAnatomy = remember { registryTaskRowAnatomy() }
    // The task-row swipe slots (actions.json `swipeActions`, ADR 0083), in the app language.
    val languageTag = LocalConfiguration.current.locales[0].toLanguageTag()
    val taskRowSwipe = remember(languageTag) { registryTaskRowSwipe(languageTag) }
    val completionMotion = rememberCompletionMotion()
    val systemAnimations = rememberSystemAnimationsOn()
    val symbolMotion = remember(systemAnimations) { registrySymbolMotion(reduceMotion = !systemAnimations) }
    val haptics = rememberSeptenaHaptics()

    CompositionLocalProvider(
        LocalDensity provides scaledDensity,
        LocalAppearanceStore provides store,
        LocalAppearance provides appearance,
        LocalSeptenaDarkTheme provides darkTheme,
        LocalMagicPlusColors provides MagicPlusColors(themeColors.magicPlus, themeColors.magicPlusInk),
        LocalMagicPlusColor provides themeColors.magicPlus.copy(
            alpha = if (darkTheme) RegistryInsertionMark.ALPHA_DARK else RegistryInsertionMark.ALPHA_LIGHT,
        ),
        LocalSelectionWashAlpha provides themeColors.selectionAlpha,
        LocalTaskRowAnatomy provides taskRowAnatomy,
        LocalTaskRowSwipe provides taskRowSwipe,
        LocalCompletionMotion provides completionMotion,
        LocalSymbolMotion provides symbolMotion,
        LocalTaskHaptics provides haptics,
    ) {
        MaterialTheme(colorScheme = colors) {
            // Pointer hover (mouse, trackpad, ChromeOS) on every clickable:
            // the ripple's hover state layer uses the shared token, so hover
            // matches iPad, Mac and web (#851). Press, focus and drag keep
            // the Material 3 defaults.
            CompositionLocalProvider(
                LocalRippleConfiguration provides RippleConfiguration(
                    color = themeColors.accent,
                    rippleAlpha = if (darkTheme) SeptenaRippleAlphaDark else SeptenaRippleAlphaLight,
                ),
                content = content,
            )
        }
    }
}

/**
 * Material 3 default state-layer alphas, with hover from `registry/tokens.json`.
 * The ripple takes the accent as its color, so hover is an accent wash like the
 * other platforms, not a neutral gray.
 */
private val SeptenaRippleAlphaLight = RippleAlpha(
    draggedAlpha = 0.16f,
    focusedAlpha = 0.10f,
    hoveredAlpha = RegistryPointerHover.ALPHA_LIGHT,
    pressedAlpha = 0.10f,
)
private val SeptenaRippleAlphaDark = RippleAlpha(
    draggedAlpha = 0.16f,
    focusedAlpha = 0.10f,
    hoveredAlpha = RegistryPointerHover.ALPHA_DARK,
    pressedAlpha = 0.10f,
)

/** Text size factor for a step, from tokens.json `textScale`. */
internal fun textScaleFactor(step: Int): Float {
    val scale = RegistryCatalog.document("tokens").fields["textScale"] as? JsonValue.ObjectValue
    val steps = (scale?.fields?.get("steps") as? JsonValue.ArrayValue)?.values.orEmpty()
    val match = steps.mapNotNull { it as? JsonValue.ObjectValue }
        .firstOrNull { (it.fields["step"] as? JsonValue.IntegerValue)?.value?.toInt() == step }
    return when (val factor = match?.fields?.get("factor")) {
        is JsonValue.DecimalValue -> factor.value.toFloat()
        is JsonValue.IntegerValue -> factor.value.toFloat()
        else -> 1f
    }
}

/**
 * The canonical completion motion (`RegistryCompletionMotion`, `RegistryClearedMotion`).
 * Decorative motion is off when the "Completion animations" setting is off or the
 * system animator scale is 0 (Remove animations), read again on each resume.
 */
@Composable
private fun rememberCompletionMotion(): CompletionMotionConfig {
    val context = LocalContext.current
    val deviceSettings = remember(context) {
        (context.applicationContext as? SeptenaAndroidApp)?.let { it.graph.deviceSettings }
    }
    val settingsVersion = deviceSettings?.changes?.collectAsState()?.value
    val systemAnimations = rememberSystemAnimationsOn()
    val settingOn = remember(settingsVersion, deviceSettings) {
        deviceSettings?.bool(RegistrySettingKeys.LOGGING_ANIMATIONS_ENABLED) ?: true
    }
    val enabled = systemAnimations && settingOn
    return remember(enabled, systemAnimations) {
        CompletionMotionConfig(
            fadeOutMs = RegistryCompletionMotion.FADE_OUT_MS,
            checkPopMs = RegistryCompletionMotion.CHECK_POP_MS,
            pulseRingMs = RegistryCompletionMotion.PULSE_RING_MS,
            popFromScale = RegistryCompletionMotion.POP_FROM_SCALE,
            popPeakScale = RegistryCompletionMotion.POP_PEAK_SCALE,
            markFromScale = RegistryCompletionMotion.MARK_FROM_SCALE,
            markPeakScale = RegistryCompletionMotion.MARK_PEAK_SCALE,
            ringFromScale = RegistryCompletionMotion.RING_FROM_SCALE,
            ringToScale = RegistryCompletionMotion.RING_TO_SCALE,
            ringOpacity = RegistryCompletionMotion.RING_OPACITY,
            animationsEnabled = enabled,
            cleared = ClearedMotionConfig(
                sparkCount = RegistryClearedMotion.SPARK_COUNT,
                travelMs = RegistryClearedMotion.TRAVEL_MS,
                corePopMs = RegistryClearedMotion.CORE_POP_MS,
                minDistance = RegistryClearedMotion.MIN_DISTANCE,
                maxDistance = RegistryClearedMotion.MAX_DISTANCE,
                gravity = RegistryClearedMotion.GRAVITY,
                minSparkSize = RegistryClearedMotion.MIN_SPARK_SIZE,
                maxSparkSize = RegistryClearedMotion.MAX_SPARK_SIZE,
                spinDegrees = RegistryClearedMotion.SPIN_DEGREES,
                coreDiameter = RegistryClearedMotion.CORE_DIAMETER,
                corePeakScale = RegistryClearedMotion.CORE_PEAK_SCALE,
                coreOpacity = RegistryClearedMotion.CORE_OPACITY,
            ),
            leave = registryLeaveMotion(reduceMotion = !systemAnimations),
            remoteMoment = registryRemoteMomentMotion(reduceMotion = !systemAnimations),
        )
    }
}

/**
 * False when the system animator scale is 0 (Remove animations), Android's Reduce Motion.
 * Read again on each resume.
 */
@Composable
fun rememberSystemAnimationsOn(): Boolean {
    val context = LocalContext.current
    val lifecycleState by LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState()
    return remember(lifecycleState) {
        android.provider.Settings.Global.getFloat(
            context.contentResolver,
            android.provider.Settings.Global.ANIMATOR_DURATION_SCALE,
            1f,
        ) > 0f
    }
}

/** Symbol motion from `RegistrySymbolMotion` (`tokens.json` `motion.symbols`, docs/DesignSpec.md §9). */
internal fun registrySymbolMotion(reduceMotion: Boolean) = SymbolMotionConfig(
    popMs = RegistrySymbolMotion.POP_DURATION_MS,
    popPeakScale = RegistrySymbolMotion.POP_PEAK_SCALE,
    shakeMs = RegistrySymbolMotion.SHAKE_DURATION_MS,
    shakeDegrees = RegistrySymbolMotion.SHAKE_DEGREES,
    drawMs = RegistrySymbolMotion.DRAW_DURATION_MS,
    drawFromScale = RegistrySymbolMotion.DRAW_FROM_SCALE,
    breatheMs = RegistrySymbolMotion.BREATHE_DURATION_MS,
    breatheMinScale = RegistrySymbolMotion.BREATHE_MIN_SCALE,
    breatheMinOpacity = RegistrySymbolMotion.BREATHE_MIN_OPACITY,
    reduceMotion = reduceMotion,
)

/** The leave motion from `RegistryLeaveMotion` (`tokens.json` `motion.leave`). */
internal fun registryLeaveMotion(reduceMotion: Boolean) = LeaveMotionConfig(
    markInMs = RegistryLeaveMotion.MARK_IN_MS,
    holdMs = RegistryLeaveMotion.HOLD_MS,
    exitMs = RegistryLeaveMotion.EXIT_MS,
    slideDistance = RegistryLeaveMotion.SLIDE_DISTANCE,
    liftScale = RegistryLeaveMotion.LIFT_SCALE,
    deleteExitMs = RegistryLeaveMotion.DELETE_EXIT_MS,
    dissolveMs = RegistryLeaveMotion.DISSOLVE_MS,
    collapseOverlap = RegistryLeaveMotion.COLLAPSE_OVERLAP,
    reduceMotion = reduceMotion,
)

/** The agent-reply dot pop and the hand-back slide from `RegistryRemoteMomentMotion` (`tokens.json` `motion.remoteMoment`). */
internal fun registryRemoteMomentMotion(reduceMotion: Boolean) = RemoteMomentMotionConfig(
    dotPopMs = RegistryRemoteMomentMotion.DOT_POP_MS,
    dotFromScale = RegistryRemoteMomentMotion.DOT_FROM_SCALE,
    dotPeakScale = RegistryRemoteMomentMotion.DOT_PEAK_SCALE,
    handBackMs = RegistryRemoteMomentMotion.HAND_BACK_MS,
    handBackDistance = RegistryRemoteMomentMotion.HAND_BACK_DISTANCE,
    reduceMotion = reduceMotion,
)

/** The task row anatomy from the registry (`RegistryCatalog.taskRow`, ADR 0068), for the shared row. */
internal fun registryTaskRowAnatomy(): TaskRowAnatomy {
    val spec = RegistryCatalog.taskRow()
    fun TaskRowItem.part() = TaskRowPart(
        kind = taskRowPartKind(id),
        form = form,
        face = if (face == "mono") TaskRowFace.Mono else TaskRowFace.Sans,
        material = material,
        color = color,
        alertColor = alertColor,
        opacity = opacity,
        titleTone = titleTone,
        boxOpacity = boxOpacity,
    )
    return TaskRowAnatomy(
        boxMarks = spec.boxMarks.map { it.part() },
        titleEnd = spec.titleEnd.map { it.part() },
        trailing = spec.trailing.map { it.part() },
        proposalDash = RegistryCheckbox.PROPOSAL_DASH,
        proposalGap = RegistryCheckbox.PROPOSAL_GAP,
        acceptCloseMs = RegistryCheckbox.ACCEPT_CLOSE_MS,
        acceptCloseCurve = listOf(
            RegistryCheckbox.ACCEPT_CLOSE_CURVE_X1,
            RegistryCheckbox.ACCEPT_CLOSE_CURVE_Y1,
            RegistryCheckbox.ACCEPT_CLOSE_CURVE_X2,
            RegistryCheckbox.ACCEPT_CLOSE_CURVE_Y2,
        ),
    )
}

/** The row part kind for registry id [id] (`RegistryTaskRowIds`); an unknown id draws nothing. */
internal fun taskRowPartKind(id: String): TaskRowPartKind = when (id) {
    RegistryTaskRowIds.TASK_ROW_BOX_TODAY -> TaskRowPartKind.BoxToday
    RegistryTaskRowIds.TASK_ROW_BOX_FADED -> TaskRowPartKind.BoxFaded
    RegistryTaskRowIds.TASK_ROW_NOTES -> TaskRowPartKind.Notes
    RegistryTaskRowIds.TASK_ROW_RESTORE -> TaskRowPartKind.Restore
    RegistryTaskRowIds.TASK_ROW_FADED_ACTIONS -> TaskRowPartKind.FadedActions
    RegistryTaskRowIds.TASK_ROW_ACCEPT -> TaskRowPartKind.Accept
    RegistryTaskRowIds.TASK_ROW_FILING_SUGGESTION -> TaskRowPartKind.FilingSuggestion
    RegistryTaskRowIds.TASK_ROW_TRACKED -> TaskRowPartKind.Tracked
    RegistryTaskRowIds.TASK_ROW_TRACKED_LINK -> TaskRowPartKind.TrackedLink
    RegistryTaskRowIds.TASK_ROW_WAITING -> TaskRowPartKind.Waiting
    RegistryTaskRowIds.TASK_ROW_ASSIGNEE -> TaskRowPartKind.Assignee
    RegistryTaskRowIds.TASK_ROW_COMPLETED -> TaskRowPartKind.Completed
    RegistryTaskRowIds.TASK_ROW_CANCELLED -> TaskRowPartKind.Cancelled
    RegistryTaskRowIds.TASK_ROW_DEADLINE -> TaskRowPartKind.Deadline
    RegistryTaskRowIds.TASK_ROW_SCHEDULED -> TaskRowPartKind.Scheduled
    RegistryTaskRowIds.TASK_ROW_TIME -> TaskRowPartKind.Time
    RegistryTaskRowIds.TASK_ROW_CHECKLIST -> TaskRowPartKind.Checklist
    RegistryTaskRowIds.TASK_ROW_TAGS -> TaskRowPartKind.Tags
    RegistryTaskRowIds.TASK_ROW_ATTACHMENTS -> TaskRowPartKind.Attachments
    RegistryTaskRowIds.TASK_ROW_REMINDER -> TaskRowPartKind.Reminder
    RegistryTaskRowIds.TASK_ROW_REPEAT -> TaskRowPartKind.Repeat
    RegistryTaskRowIds.TASK_ROW_STARRED -> TaskRowPartKind.Starred
    else -> TaskRowPartKind.Unknown
}
