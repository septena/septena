package app.septena.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * The Inbox header icon during the Inbox zero motion (docs/INBOX_ZERO_MOTION_SPEC.md §3).
 * [Rest] shows the filled tray while the Inbox has rows and the empty tray when it has none.
 */
enum class InboxHeaderMotion {
    Rest,
    /** The check mark draws on and holds. */
    Checkmark,
    /** The empty tray replaces the check mark; then the header leaves. */
    Settling,
}

private enum class InboxGlyphState { Full, Check, Empty }

/** Replace transition of the header glyph, the Compose match of the SF Symbols `.replace` effect. */
private const val REPLACE_MS = 220
private const val DRAW_ON_MS = 320

/**
 * The Inbox header glyph: filled tray, check mark, empty tray. It changes with a
 * fade-and-scale replace, and the check mark draws itself on. The host plays the
 * motion only when motion is allowed, so this composable does not gate it again.
 */
@Composable
fun InboxHeaderGlyph(
    motion: InboxHeaderMotion,
    hasRows: Boolean,
    tint: Color,
    size: Dp = 18.dp,
) {
    val state = when (motion) {
        InboxHeaderMotion.Checkmark -> InboxGlyphState.Check
        InboxHeaderMotion.Settling -> InboxGlyphState.Empty
        InboxHeaderMotion.Rest -> if (hasRows) InboxGlyphState.Full else InboxGlyphState.Empty
    }
    AnimatedContent(
        targetState = state,
        transitionSpec = {
            (fadeIn(tween(REPLACE_MS)) + scaleIn(tween(REPLACE_MS), initialScale = 0.6f)) togetherWith
                (fadeOut(tween(REPLACE_MS)) + scaleOut(tween(REPLACE_MS), targetScale = 0.6f))
        },
        label = "inboxHeaderGlyph",
    ) { glyph ->
        when (glyph) {
            InboxGlyphState.Full -> InboxTrayGlyph(full = true, tint = tint, size = size)
            InboxGlyphState.Empty -> InboxTrayGlyph(full = false, tint = tint, size = size)
            InboxGlyphState.Check -> DrawOnCheckGlyph(tint = tint, size = size)
        }
    }
}

/** The Inbox tray. [full] adds two sheets inside it (SF Symbols `tray.full`). */
@Composable
fun InboxTrayGlyph(full: Boolean, tint: Color, size: Dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.09f).coerceAtLeast(1.4.dp.toPx())
        val style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round)
        val tray = Path().apply {
            moveTo(w * 0.20f, h * 0.24f)
            lineTo(w * 0.80f, h * 0.24f)
            lineTo(w * 0.90f, h * 0.56f)
            lineTo(w * 0.90f, h * 0.80f)
            lineTo(w * 0.10f, h * 0.80f)
            lineTo(w * 0.10f, h * 0.56f)
            close()
        }
        drawPath(tray, tint, style = style)
        val dip = Path().apply {
            moveTo(w * 0.12f, h * 0.56f)
            lineTo(w * 0.35f, h * 0.56f)
            lineTo(w * 0.42f, h * 0.67f)
            lineTo(w * 0.58f, h * 0.67f)
            lineTo(w * 0.65f, h * 0.56f)
            lineTo(w * 0.88f, h * 0.56f)
        }
        drawPath(dip, tint, style = style)
        if (full) {
            val sheet = stroke * 0.85f
            drawLine(tint, Offset(w * 0.32f, h * 0.36f), Offset(w * 0.68f, h * 0.36f), strokeWidth = sheet, cap = StrokeCap.Round)
            drawLine(tint, Offset(w * 0.28f, h * 0.46f), Offset(w * 0.72f, h * 0.46f), strokeWidth = sheet, cap = StrokeCap.Round)
        }
    }
}

/** A check mark that draws itself from its first stroke to its last (SF Symbols draw-on). */
@Composable
private fun DrawOnCheckGlyph(tint: Color, size: Dp) {
    val progress = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        progress.animateTo(1f, tween(DRAW_ON_MS, easing = FastOutSlowInEasing))
    }
    Canvas(modifier = Modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = (w * 0.11f).coerceAtLeast(1.6.dp.toPx())
        val path = Path().apply {
            moveTo(w * 0.20f, h * 0.52f)
            lineTo(w * 0.42f, h * 0.74f)
            lineTo(w * 0.82f, h * 0.28f)
        }
        val measure = PathMeasure().apply { setPath(path, false) }
        val segment = Path()
        measure.getSegment(0f, measure.length * progress.value, segment, true)
        drawPath(segment, tint, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}
