package app.septena.android.widgets

import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.os.Build
import android.widget.RemoteViews
import androidx.compose.ui.graphics.toArgb
import app.septena.ui.registryColor
import app.septena.ui.registryThemeColors
import app.septena.android.ui.textScaleFactor
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryCheckbox
import app.septena.core.generated.RegistryInk
import app.septena.core.generated.RegistryTaskRowIds
import app.septena.ui.overdueRed
import kotlin.math.roundToInt

/** The colors of one mode, all from registry/tokens.json. */
internal data class ModeColors(
    val accent: Int,
    val onAccent: Int,
    /** The Today glyph: `todayAccent` under Colorful, the accent under a fruit. */
    val todayGlyph: Int,
    val todayAccent: Int,
    val inkPrimary: Int,
    val inkSecondary: Int,
    val overdueRed: Int,
)

/** One color for each mode: the widget picks by the system night mode. */
internal data class DualColor(val light: Int, val dark: Int) {
    fun pick(night: Boolean) = if (night) dark else light
}

/** The light and dark faces of the user's accent, and which one the system shows now. */
internal class WidgetPalette(val light: ModeColors, val dark: ModeColors, val night: Boolean) {
    val now: ModeColors get() = if (night) dark else light

    fun pair(pick: (ModeColors) -> Int) = DualColor(pick(light), pick(dark))

    companion object {
        fun resolve(context: Context, accentId: String): WidgetPalette {
            val night = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                Configuration.UI_MODE_NIGHT_YES
            val todayToken = (RegistryCatalog.document("tokens").fields["colors"] as? JsonValue.ObjectValue)
                ?.fields?.get("todayAccent")
            fun mode(dark: Boolean): ModeColors {
                val theme = registryThemeColors(dark, accentId)
                return ModeColors(
                    accent = theme.accent.toArgb(),
                    onAccent = theme.onAccent.toArgb(),
                    todayGlyph = theme.todayGlyph.toArgb(),
                    todayAccent = registryColor(todayToken).toArgb(),
                    inkPrimary = (if (dark) RegistryInk.PRIMARY_DARK else RegistryInk.PRIMARY_LIGHT).toInt(),
                    inkSecondary = (if (dark) RegistryInk.SECONDARY_DARK else RegistryInk.SECONDARY_LIGHT).toInt(),
                    overdueRed = overdueRed(dark).toArgb(),
                )
            }
            return WidgetPalette(mode(false), mode(true), night)
        }
    }
}

/** The app's text size step (Settings, Text size) as a factor on the widget's base sizes. */
internal fun widgetTextFactor(step: Int): Float = textScaleFactor(step)

internal fun withAlpha(color: Int, factor: Float): Int {
    val a = ((color ushr 24) * factor).roundToInt().coerceIn(0, 255)
    return (a shl 24) or (color and 0x00FFFFFF)
}

/**
 * Colors in a RemoteViews follow the system night mode on Android 14 and later, so a switch
 * between light and dark needs no new update. Older versions get the color of the mode now.
 */
internal fun RemoteViews.textColor(id: Int, color: DualColor, night: Boolean) {
    if (Build.VERSION.SDK_INT >= 34) setColorInt(id, "setTextColor", color.light, color.dark)
    else setTextColor(id, color.pick(night))
}

internal fun RemoteViews.tint(id: Int, color: DualColor, night: Boolean) {
    if (Build.VERSION.SDK_INT >= 34) {
        setColorStateList(id, "setImageTintList", ColorStateList.valueOf(color.light), ColorStateList.valueOf(color.dark))
    } else {
        setInt(id, "setColorFilter", color.pick(night))
    }
}

internal fun RemoteViews.fill(id: Int, color: DualColor, night: Boolean) {
    if (Build.VERSION.SDK_INT >= 34) setColorInt(id, "setBackgroundColor", color.light, color.dark)
    else setInt(id, "setBackgroundColor", color.pick(night))
}

/** The task box and the progress ring, drawn from tokens at the density of the screen. */
internal object WidgetBitmaps {
    enum class Box { OPEN, PROPOSAL, DONE }

    private const val BOX_DP = 17f

    /** The box of the task row anatomy (ADR 0068): outline, dashed proposal, filled done, faded, Today sun. */
    fun box(context: Context, kind: Box, faded: Boolean, todayMark: Boolean, c: ModeColors, dark: Boolean): Bitmap {
        val d = context.resources.displayMetrics.density
        val size = (BOX_DP * d).roundToInt()
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val strokePx = 1.35f * d
        val inset = strokePx / 2f
        val rect = RectF(inset, inset, size - inset, size - inset)
        val corner = 4.5f * d
        val marks = RegistryCatalog.taskRow().boxMarks
        val fadedAlpha = marks.firstOrNull { it.id == RegistryTaskRowIds.TASK_ROW_BOX_FADED }?.boxOpacity ?: 1f
        val sun = marks.firstOrNull { it.id == RegistryTaskRowIds.TASK_ROW_BOX_TODAY }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        if (kind == Box.DONE) {
            paint.style = Paint.Style.FILL
            paint.color = c.accent
            canvas.drawRoundRect(RectF(0f, 0f, size.toFloat(), size.toFloat()), corner, corner, paint)
            val check = Path().apply {
                moveTo(size * 0.26f, size * 0.52f)
                lineTo(size * 0.43f, size * 0.69f)
                lineTo(size * 0.75f, size * 0.33f)
            }
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = 1.8f * d
            paint.strokeCap = Paint.Cap.ROUND
            paint.strokeJoin = Paint.Join.ROUND
            paint.color = c.onAccent
            canvas.drawPath(check, paint)
            return bitmap
        }
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = strokePx
        val outline = if (dark) 0.34f else 0.28f
        paint.color = withAlpha(c.inkPrimary, outline * (if (faded) fadedAlpha else 1f))
        if (kind == Box.PROPOSAL) {
            paint.pathEffect = DashPathEffect(
                floatArrayOf(RegistryCheckbox.PROPOSAL_DASH * d, RegistryCheckbox.PROPOSAL_GAP * d),
                0f,
            )
        }
        canvas.drawRoundRect(rect, corner, corner, paint)
        if (todayMark && !faded && kind == Box.OPEN) {
            val cx = size / 2f
            val cy = size / 2f
            val mark = Paint(Paint.ANTI_ALIAS_FLAG)
            mark.color = withAlpha(c.todayAccent, sun?.opacity ?: 1f)
            mark.style = Paint.Style.FILL
            canvas.drawCircle(cx, cy, 2.1f * d, mark)
            mark.style = Paint.Style.STROKE
            mark.strokeWidth = 1f * d
            mark.strokeCap = Paint.Cap.ROUND
            for (i in 0 until 8) {
                val angle = Math.toRadians(i * 45.0)
                val cos = Math.cos(angle).toFloat()
                val sin = Math.sin(angle).toFloat()
                canvas.drawLine(cx + cos * 3.6f * d, cy + sin * 3.6f * d, cx + cos * 5.0f * d, cy + sin * 5.0f * d, mark)
            }
        }
        return bitmap
    }

    /** The Quick Add button: a filled accent circle with the plus in the accent's check ink. */
    fun addButton(context: Context, c: ModeColors, sizeDp: Float = 26f): Bitmap {
        val d = context.resources.displayMetrics.density
        val size = (sizeDp * d).roundToInt()
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.style = Paint.Style.FILL
        paint.color = c.accent
        canvas.drawCircle(size / 2f, size / 2f, size / 2f, paint)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 2.2f * d
        paint.strokeCap = Paint.Cap.ROUND
        paint.color = c.onAccent
        val arm = size * 0.24f
        canvas.drawLine(size / 2f - arm, size / 2f, size / 2f + arm, size / 2f, paint)
        canvas.drawLine(size / 2f, size / 2f - arm, size / 2f, size / 2f + arm, paint)
        return bitmap
    }

    /** The Today Progress ring: a track and an arc from 12 o'clock, thickness a 11th of the diameter. */
    fun ring(px: Int, fraction: Double, color: Int): Bitmap {
        val bitmap = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val thickness = px / 11f
        val rect = RectF(thickness / 2f, thickness / 2f, px - thickness / 2f, px - thickness / 2f)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = thickness
        paint.color = withAlpha(color, 0.18f)
        canvas.drawArc(rect, 0f, 360f, false, paint)
        if (fraction > 0.0) {
            paint.color = color
            canvas.drawArc(rect, -90f, (fraction * 360.0).toFloat(), false, paint)
        }
        return bitmap
    }
}
