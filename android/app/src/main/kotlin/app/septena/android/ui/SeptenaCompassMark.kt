package app.septena.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.cos
import kotlin.math.sin

/**
 * The Upright Compass, Septena's app icon, as a vector (#814): the default Obsidian shell with the
 * Persimmon pointer and check, drawn from the same 1024-unit geometry as `SeptenaCompassIconView` on
 * Apple and `scripts/dial-svg.mjs`. The face follows light and dark mode, as the icon does.
 */
@Composable
internal fun SeptenaCompassMark(size: Dp = 96.dp, modifier: Modifier = Modifier) {
    val dark = LocalSeptenaDarkTheme.current
    Canvas(modifier = modifier.size(size)) {
        val s = this.size.minDimension
        val sc = s / 1024f
        val cx = this.size.width / 2f
        val cy = this.size.height / 2f
        val corner = CornerRadius(s * 0.2237f, s * 0.2237f)

        // 1. Obsidian shell.
        drawRoundRect(
            brush = Brush.linearGradient(
                listOf(Color(0xFF3B3C46), Color(0xFF27272E), Color(0xFF15151A)),
                start = Offset(s * 0.16f, s * 0.02f),
                end = Offset(s * 0.84f, s),
            ),
            cornerRadius = corner,
        )
        // 2. Recessed moat (r = 416).
        drawCircle(
            brush = Brush.linearGradient(
                listOf(Color(0xFF07070A), Color(0xFF0F1015), Color(0xFF181920)),
                start = Offset(cx - 100 * sc, cy - 416 * sc),
                end = Offset(cx + 100 * sc, cy + 416 * sc),
            ),
            radius = 416 * sc,
            center = Offset(cx, cy),
        )
        // 3. Dial plate (r = 354).
        val face = if (dark) {
            listOf(Color(0xFF2E2F38), Color(0xFF22232B), Color(0xFF17181E))
        } else {
            listOf(Color.White, Color(0xFFFFFDF8), Color(0xFFF1EDE4))
        }
        drawCircle(
            brush = Brush.radialGradient(face, center = Offset(cx - 57 * sc, cy - 143 * sc), radius = 354 * sc * 1.44f),
            radius = 354 * sc,
            center = Offset(cx, cy),
        )
        drawCircle(
            color = Color.White.copy(alpha = if (dark) 0.18f else 0.94f),
            radius = 354 * sc,
            center = Offset(cx, cy),
            style = Stroke(width = maxOf(0.5f, 5 * sc)),
        )

        // 4. Six ticks, the upright North pointer and the check.
        val step = 360.0 / 7.0
        val tick = (if (dark) Color(0xFFC7C9D4) else Color(0xFF6A6770)).copy(alpha = if (dark) 0.34f else 0.28f)
        for (i in 1 until 7) {
            val rad = Math.toRadians(-90.0 + i * step)
            drawLine(
                color = tick,
                start = Offset(cx + (cos(rad) * 260 * sc).toFloat(), cy + (sin(rad) * 260 * sc).toFloat()),
                end = Offset(cx + (cos(rad) * 310 * sc).toFloat(), cy + (sin(rad) * 310 * sc).toFloat()),
                strokeWidth = 24 * sc,
                cap = StrokeCap.Round,
            )
        }
        fun polar(deg: Double, r: Float) = Offset(
            cx + (cos(Math.toRadians(deg)) * r).toFloat(),
            cy + (sin(Math.toRadians(deg)) * r).toFloat(),
        )
        val accent = listOf(Color(0xFFFF7738), Color(0xFFE05212), Color(0xFF99380C))
        val north = Path().apply {
            val a = polar(-90.0, 336 * sc)
            moveTo(a.x, a.y)
            polar(-90.0 + 11.2, 238 * sc).let { lineTo(it.x, it.y) }
            polar(-90.0, 260 * sc).let { lineTo(it.x, it.y) }
            polar(-90.0 - 11.2, 238 * sc).let { lineTo(it.x, it.y) }
            close()
        }
        drawPath(
            north,
            brush = Brush.linearGradient(accent, start = Offset(cx - 40 * sc, cy - 336 * sc), end = Offset(cx + 40 * sc, cy - 238 * sc)),
        )
        val ox = cx - s / 2f
        val oy = cy - s / 2f
        val check = Path().apply {
            moveTo(ox + 377 * sc, oy + 511 * sc)
            lineTo(ox + 460 * sc, oy + 598 * sc)
            lineTo(ox + 639 * sc, oy + 426 * sc)
        }
        drawPath(
            check,
            brush = Brush.linearGradient(accent, start = Offset(ox + 377 * sc, oy + 426 * sc), end = Offset(ox + 639 * sc, oy + 598 * sc)),
            style = Stroke(width = 64 * sc, cap = StrokeCap.Round, join = StrokeJoin.Round),
        )
    }
}
