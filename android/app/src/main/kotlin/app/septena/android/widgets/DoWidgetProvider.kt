package app.septena.android.widgets

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.app.PendingIntent
import android.os.SystemClock
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import app.septena.android.R
import app.septena.android.SeptenaAndroidApp
import kotlinx.coroutines.launch

/** The Do widget (spec §8.2), 2x1 and wider: the task you do now, the time on it, Done and Stop for now. */
class DoWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        val pending = goAsync()
        widgetScope.launch {
            try {
                (context.applicationContext as? SeptenaAndroidApp)?.graph?.doing?.refresh()
                DoWidgetRenderer.update(context, appWidgetManager, appWidgetIds)
            } finally {
                pending.finish()
            }
        }
    }
}

internal object DoWidgetRenderer {
    private const val REQUEST_OPEN = 5201
    private const val REQUEST_DONE = 5202
    private const val REQUEST_STOP = 5203

    /** Draws the Do that the app holds now. The caller refreshes the Do first when it needs the latest. */
    fun update(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val app = context.applicationContext as? SeptenaAndroidApp ?: return
        val graph = app.graph
        val appearance = graph.appearance.state.value
        val palette = WidgetPalette.resolve(context, appearance.accentId)
        val night = palette.night
        val factor = widgetTextFactor(appearance.textSizeStep)
        val languageTag = context.resources.configuration.locales[0].toLanguageTag()
        val signedIn = graph.credentials.signedIn.value
        val doing = if (signedIn) graph.doing.ui.value.current else null
        val accent = palette.pair { it.accent }
        for (id in ids) {
            val views = RemoteViews(context.packageName, R.layout.widget_do)
            if (doing == null) {
                views.setViewVisibility(R.id.widget_do_content, View.GONE)
                views.setViewVisibility(R.id.widget_do_empty, View.VISIBLE)
                views.setTextViewText(
                    R.id.widget_do_empty_label,
                    if (signedIn) WidgetControlCopy.nothingInDo(languageTag) else WidgetControlCopy.signedOut(languageTag),
                )
                views.textColor(R.id.widget_do_empty_label, palette.pair { it.inkSecondary }, night)
                views.setTextViewTextSize(R.id.widget_do_empty_label, TypedValue.COMPLEX_UNIT_SP, 13.5f * factor)
                views.tint(R.id.widget_do_empty_icon, accent, night)
                views.setOnClickPendingIntent(
                    R.id.widget_do_root,
                    SeptenaWidgetUpdater.activityIntent(context, REQUEST_OPEN, SeptenaWidgetIntents.todayIntent(context)),
                )
            } else {
                views.setViewVisibility(R.id.widget_do_empty, View.GONE)
                views.setViewVisibility(R.id.widget_do_content, View.VISIBLE)
                views.setTextViewText(R.id.widget_do_title, doing.title)
                views.textColor(R.id.widget_do_title, palette.pair { it.inkPrimary }, night)
                views.setTextViewTextSize(R.id.widget_do_title, TypedValue.COMPLEX_UNIT_SP, 14f * factor)
                views.tint(R.id.widget_do_icon, accent, night)
                // The Chronometer counts up from the start of the Do, with no further update.
                val sinceStart = (graph.clock.now().toEpochMilli() - doing.startedAt.toEpochMilli()).coerceAtLeast(0)
                views.setChronometer(R.id.widget_do_elapsed, SystemClock.elapsedRealtime() - sinceStart, null, true)
                views.textColor(R.id.widget_do_elapsed, palette.pair { it.inkSecondary }, night)
                views.setTextViewTextSize(R.id.widget_do_elapsed, TypedValue.COMPLEX_UNIT_SP, 13f * factor)
                views.setTextViewText(R.id.widget_do_done, WidgetControlCopy.doneTitle(languageTag))
                views.setTextViewText(R.id.widget_do_stop, WidgetControlCopy.stopTitle(languageTag))
                for (button in intArrayOf(R.id.widget_do_done, R.id.widget_do_stop)) {
                    views.textColor(button, accent, night)
                    views.setTextViewTextSize(button, TypedValue.COMPLEX_UNIT_SP, 13f * factor)
                }
                views.setOnClickPendingIntent(R.id.widget_do_done, action(context, SeptenaWidgetIntents.ACTION_DO_DONE, REQUEST_DONE, doing.sessionId))
                views.setOnClickPendingIntent(R.id.widget_do_stop, action(context, SeptenaWidgetIntents.ACTION_DO_STOP, REQUEST_STOP, doing.sessionId))
                views.setOnClickPendingIntent(
                    R.id.widget_do_root,
                    SeptenaWidgetUpdater.activityIntent(context, REQUEST_OPEN, SeptenaWidgetIntents.doIntent(context)),
                )
            }
            manager.updateAppWidget(id, views)
        }
    }

    private fun action(context: Context, action: String, requestCode: Int, sessionId: String): PendingIntent =
        PendingIntent.getBroadcast(
            context,
            requestCode,
            Intent(context, DoWidgetActionReceiver::class.java).setAction(action)
                .putExtra(SeptenaWidgetIntents.EXTRA_SESSION_ID, sessionId),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
}
