package app.septena.android.widgets

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.widget.RemoteViews
import app.septena.android.R
import app.septena.android.SeptenaAndroidApp
import kotlinx.coroutines.launch

/** The 1x1 Quick Add widget (spec §8.1): the plus on the accent. A tap opens Quick Entry. */
class QuickAddWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        val pending = goAsync()
        widgetScope.launch {
            try {
                QuickAddWidgetRenderer.update(context, appWidgetManager, appWidgetIds)
            } finally {
                pending.finish()
            }
        }
    }
}

internal object QuickAddWidgetRenderer {
    private const val REQUEST_CODE = 5101
    private const val BUTTON_DP = 48f

    fun update(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val app = context.applicationContext as? SeptenaAndroidApp ?: return
        val palette = WidgetPalette.resolve(context, app.graph.appearance.state.value.accentId)
        for (id in ids) {
            val views = RemoteViews(context.packageName, R.layout.widget_quick_add)
            views.setImageViewBitmap(R.id.widget_quick_add_button, WidgetBitmaps.addButton(context, palette.now, BUTTON_DP))
            views.setOnClickPendingIntent(
                R.id.widget_quick_add_root,
                SeptenaWidgetUpdater.activityIntent(context, REQUEST_CODE, SeptenaWidgetIntents.quickAddIntent(context)),
            )
            manager.updateAppWidget(id, views)
        }
    }
}
