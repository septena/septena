package app.septena.android.widgets

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import android.widget.RemoteViewsService
import app.septena.android.R
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryTaskRowIds
import kotlinx.coroutines.runBlocking
import kotlin.math.roundToInt

/** The scrolling rows of a Tasks widget (#535): a collection on every Android version from the minimum. */
class TasksWidgetService : RemoteViewsService() {
    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory =
        TasksWidgetFactory(
            applicationContext,
            intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID),
        )
}

/** The row part only the roomy density draws: the place line, the Inbox band header, wrapping titles. */
private const val ROOMY_ITEM = "place"

private sealed interface WidgetItem {
    data class Task(val row: WidgetTaskRow) : WidgetItem
    data class Band(val count: Int) : WidgetItem
    data class More(val count: Int) : WidgetItem
}

internal class TasksWidgetFactory(
    private val context: Context,
    private val appWidgetId: Int,
) : RemoteViewsService.RemoteViewsFactory {
    private var items: List<WidgetItem> = emptyList()
    private var state: TasksWidgetState? = null

    override fun onCreate() = Unit

    override fun onDataSetChanged() {
        val manager = AppWidgetManager.getInstance(context)
        val loaded = runCatching {
            runBlocking { SeptenaWidgetUpdater.stateFor(context, manager, appWidgetId) }
        }.getOrNull()
        state = loaded
        val snapshot = loaded?.snapshot
        items = if (loaded == null || snapshot == null || !loaded.showsRows) {
            emptyList()
        } else {
            buildList {
                var bandAdded = false
                for (row in snapshot.rows) {
                    // The Inbox band sits first on Today, with a header above its rows.
                    if (row.inInbox && !bandAdded) {
                        add(WidgetItem.Band(snapshot.inboxCount))
                        bandAdded = true
                    }
                    add(WidgetItem.Task(row))
                }
                if (snapshot.overflowCount > 0) add(WidgetItem.More(snapshot.overflowCount))
            }
        }
    }

    override fun onDestroy() {
        items = emptyList()
    }

    override fun getCount(): Int = items.size

    override fun getViewTypeCount(): Int = 3

    override fun hasStableIds(): Boolean = false

    override fun getItemId(position: Int): Long = position.toLong()

    override fun getLoadingView(): RemoteViews? = null

    override fun getViewAt(position: Int): RemoteViews? {
        val current = state ?: return null
        val snapshot = current.snapshot ?: return null
        return when (val item = items.getOrNull(position) ?: return null) {
            is WidgetItem.Task -> taskRow(current, snapshot, item.row)
            is WidgetItem.Band -> band(current, item.count)
            is WidgetItem.More -> more(current, snapshot, item.count)
        }
    }

    private fun taskRow(state: TasksWidgetState, snapshot: WidgetSnapshot, row: WidgetTaskRow): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_task_row)
        val palette = state.palette
        val night = palette.night
        val factor = state.textFactor
        val density = WidgetDensities.of(state.config.density)
        val items = density.rowItems
        val d = context.resources.displayMetrics.density

        val secondaryTone = row.isDone || row.isFaded
        views.setTextViewText(R.id.widget_row_title, row.title)
        views.textColor(
            R.id.widget_row_title,
            if (secondaryTone) palette.pair { it.inkSecondary } else palette.pair { it.inkPrimary },
            night,
        )
        views.setTextViewTextSize(R.id.widget_row_title, TypedValue.COMPLEX_UNIT_SP, 14f * factor)
        // Roomy rows let a long title wrap; compact rows keep one line.
        views.setInt(R.id.widget_row_title, "setMaxLines", if (ROOMY_ITEM in items) 2 else 1)

        // Row spacing is the density's spacing token (tokens.json `spacing`).
        val spacingDp = RegistryCatalog.document("tokens").fields["spacing"].let { spacing ->
            (spacing as? app.septena.core.JsonValue.ObjectValue)?.fields?.get(density.rowSpacing).let {
                when (it) {
                    is app.septena.core.JsonValue.IntegerValue -> it.value.toFloat()
                    is app.septena.core.JsonValue.DecimalValue -> it.value.toFloat()
                    else -> 4f
                }
            }
        }
        val pad = ((3f + spacingDp / 2f) * d).roundToInt()
        views.setViewPadding(R.id.widget_row_text, 0, pad, 0, pad)
        views.setViewPadding(R.id.widget_row_trailing, 0, pad, 0, pad)

        val showFaded = RegistryTaskRowIds.TASK_ROW_BOX_FADED in items && row.isFaded && !row.isDone
        val showToday = RegistryTaskRowIds.TASK_ROW_BOX_TODAY in items && row.showsTodayMark && !row.isDone
        val kind = when {
            row.isDone -> WidgetBitmaps.Box.DONE
            row.isProposal -> WidgetBitmaps.Box.PROPOSAL
            else -> WidgetBitmaps.Box.OPEN
        }
        views.setImageViewBitmap(
            R.id.widget_row_box,
            boxBitmap(kind, showFaded, showToday, palette),
        )

        val subtitle = row.subtitle
        if (ROOMY_ITEM in items && subtitle != null) {
            views.setViewVisibility(R.id.widget_row_subtitle_line, View.VISIBLE)
            views.setTextViewText(R.id.widget_row_subtitle, subtitle.text)
            views.textColor(R.id.widget_row_subtitle, palette.pair { it.inkSecondary }, night)
            views.setTextViewTextSize(R.id.widget_row_subtitle, TypedValue.COMPLEX_UNIT_SP, 11.5f * factor)
            views.setViewVisibility(R.id.widget_row_subtitle_glyph, if (subtitle.isProject) View.VISIBLE else View.GONE)
            views.tint(R.id.widget_row_subtitle_glyph, palette.pair { it.inkSecondary }, night)
        } else {
            views.setViewVisibility(R.id.widget_row_subtitle_line, View.GONE)
        }

        val showDeadline = RegistryTaskRowIds.TASK_ROW_DEADLINE in items && row.deadlineText != null
        val showScheduled = RegistryTaskRowIds.TASK_ROW_SCHEDULED in items && row.scheduledText != null && !showDeadline
        val showTime = RegistryTaskRowIds.TASK_ROW_TIME in items && row.timeText != null
        views.setViewVisibility(
            R.id.widget_row_trailing,
            if (showDeadline || showScheduled || showTime) View.VISIBLE else View.GONE,
        )
        if (showDeadline) {
            // A red deadline is still a date: mono with its flag, only the color turns red.
            val tone = if (row.deadlineRed) palette.pair { it.overdueRed } else palette.pair { it.inkSecondary }
            views.setViewVisibility(R.id.widget_row_deadline_line, View.VISIBLE)
            views.setTextViewText(R.id.widget_row_deadline, row.deadlineText)
            views.textColor(R.id.widget_row_deadline, tone, night)
            views.setTextViewTextSize(R.id.widget_row_deadline, TypedValue.COMPLEX_UNIT_SP, 11.5f * factor)
            views.tint(R.id.widget_row_deadline_glyph, tone, night)
        } else {
            views.setViewVisibility(R.id.widget_row_deadline_line, View.GONE)
        }
        if (showScheduled) {
            views.setViewVisibility(R.id.widget_row_scheduled_line, View.VISIBLE)
            views.setTextViewText(R.id.widget_row_scheduled, row.scheduledText)
            views.textColor(R.id.widget_row_scheduled, palette.pair { it.inkSecondary }, night)
            views.setTextViewTextSize(R.id.widget_row_scheduled, TypedValue.COMPLEX_UNIT_SP, 11.5f * factor)
            views.tint(R.id.widget_row_scheduled_glyph, palette.pair { it.inkSecondary }, night)
        } else {
            views.setViewVisibility(R.id.widget_row_scheduled_line, View.GONE)
        }
        if (showTime) {
            views.setViewVisibility(R.id.widget_row_time_line, View.VISIBLE)
            views.setTextViewText(R.id.widget_row_time, row.timeText)
            views.textColor(R.id.widget_row_time, palette.pair { it.inkSecondary }, night)
            views.setTextViewTextSize(R.id.widget_row_time, TypedValue.COMPLEX_UNIT_SP, 11.5f * factor)
            views.tint(R.id.widget_row_time_glyph, palette.pair { it.inkSecondary }, night)
        } else {
            views.setViewVisibility(R.id.widget_row_time_line, View.GONE)
        }

        if (RegistryTaskRowIds.TASK_ROW_STARRED in items && row.isStarred) {
            views.setViewVisibility(R.id.widget_row_star, View.VISIBLE)
            views.tint(R.id.widget_row_star, palette.pair { it.todayAccent }, night)
        } else {
            views.setViewVisibility(R.id.widget_row_star, View.GONE)
        }

        // The box completes (reopens a done row); a proposal's box only opens the task (no write).
        val boxAction = when {
            row.isProposal -> SeptenaWidgetIntents.ROW_OPEN
            row.isDone -> SeptenaWidgetIntents.ROW_REOPEN
            else -> SeptenaWidgetIntents.ROW_COMPLETE
        }
        views.setOnClickFillInIntent(R.id.widget_row_box, fillIn(row.id, snapshot, boxAction))
        views.setOnClickFillInIntent(R.id.widget_row_text, fillIn(row.id, snapshot, SeptenaWidgetIntents.ROW_OPEN))
        views.setOnClickFillInIntent(R.id.widget_row_trailing, fillIn(row.id, snapshot, SeptenaWidgetIntents.ROW_OPEN))
        return views
    }

    private val boxCache = HashMap<String, android.graphics.Bitmap>()

    private fun boxBitmap(kind: WidgetBitmaps.Box, faded: Boolean, todayMark: Boolean, palette: WidgetPalette): android.graphics.Bitmap {
        val dark = palette.night
        val key = "$kind|$faded|$todayMark|$dark|${palette.now.accent}"
        return boxCache.getOrPut(key) {
            WidgetBitmaps.box(context, kind, faded, todayMark, palette.now, dark)
        }
    }

    private fun fillIn(taskId: String, snapshot: WidgetSnapshot, action: String) = Intent().apply {
        putExtra(SeptenaWidgetIntents.EXTRA_TASK_ID, taskId)
        putExtra(SeptenaWidgetIntents.EXTRA_DESTINATION_ID, snapshot.destinationId)
        putExtra(SeptenaWidgetIntents.EXTRA_ROW_ACTION, action)
    }

    /** The Inbox band: a header with the count in roomy density, a divider alone in compact. */
    private fun band(state: TasksWidgetState, count: Int): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_task_band)
        val palette = state.palette
        val night = palette.night
        val roomy = ROOMY_ITEM in WidgetDensities.of(state.config.density).rowItems
        if (roomy) {
            val title = RegistryCatalog.destinationTitle(RegistryDestinationIds.INBOX, state.languageTag).orEmpty()
            views.setViewVisibility(R.id.widget_band_label, View.VISIBLE)
            views.setTextViewText(R.id.widget_band_label, "$title  $count")
            views.textColor(R.id.widget_band_label, palette.pair { it.inkSecondary }, night)
            views.setTextViewTextSize(R.id.widget_band_label, TypedValue.COMPLEX_UNIT_SP, 12.5f * state.textFactor)
        } else {
            views.setViewVisibility(R.id.widget_band_label, View.GONE)
        }
        views.fill(R.id.widget_band_divider, palette.pair { withAlpha(it.inkSecondary, 0.3f) }, night)
        return views
    }

    private fun more(state: TasksWidgetState, snapshot: WidgetSnapshot, count: Int): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_task_more)
        val palette = state.palette
        views.setTextViewText(R.id.widget_more_label, SeptenaWidgetUpdater.moreText(count, state.languageTag))
        views.textColor(R.id.widget_more_label, palette.pair { it.inkSecondary }, palette.night)
        views.setTextViewTextSize(R.id.widget_more_label, TypedValue.COMPLEX_UNIT_SP, 12.5f * state.textFactor)
        views.setOnClickFillInIntent(
            R.id.widget_more_label,
            Intent().putExtra(SeptenaWidgetIntents.EXTRA_DESTINATION_ID, snapshot.destinationId)
                .putExtra(SeptenaWidgetIntents.EXTRA_ROW_ACTION, SeptenaWidgetIntents.ROW_OPEN),
        )
        return views
    }
}
