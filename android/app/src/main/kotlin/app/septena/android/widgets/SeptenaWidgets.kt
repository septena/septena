package app.septena.android.widgets

import android.app.KeyguardManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.appwidget.AppWidgetProviderInfo
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import app.septena.android.MainActivity
import app.septena.android.R
import app.septena.android.SeptenaAndroidApp
import app.septena.android.search.SeptenaDeepLinks
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryWidgets
import app.septena.transport.SeptenaShareClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** Deep-link action delivered from a home-screen widget into [MainActivity]. */
sealed interface WidgetLaunchAction {
    data class OpenDestination(val destinationId: String) : WidgetLaunchAction
    data class OpenTask(val taskId: String, val destinationId: String?) : WidgetLaunchAction
    data class QuickAdd(val today: Boolean) : WidgetLaunchAction

    /** An invite link (`septask://join/<token>`): asks before it joins. */
    data class JoinShare(val token: String) : WidgetLaunchAction
}

object SeptenaWidgetIntents {
    const val ACTION_COMPLETE_TASK = "app.septena.android.widgets.ACTION_COMPLETE_TASK"
    const val EXTRA_TASK_ID = "app.septena.android.widgets.EXTRA_TASK_ID"
    const val EXTRA_DESTINATION_ID = "app.septena.android.widgets.EXTRA_DESTINATION_ID"
    const val EXTRA_QUICK_ADD_TODAY = "app.septena.android.widgets.EXTRA_QUICK_ADD_TODAY"

    /** Opens the Do screen when a Do is open (the Do widget and the Do tile). [MainActivity] reads it. */
    const val EXTRA_OPEN_DO = "app.septena.android.widgets.EXTRA_OPEN_DO"

    /** Done and Stop for now on the Do widget (spec §8.2). */
    const val ACTION_DO_DONE = "app.septena.android.widgets.ACTION_DO_DONE"
    const val ACTION_DO_STOP = "app.septena.android.widgets.ACTION_DO_STOP"
    const val EXTRA_SESSION_ID = "app.septena.android.widgets.EXTRA_SESSION_ID"

    /** The collection's one click template: a row's box or body adds `EXTRA_ROW_ACTION` as its fill-in. */
    const val ACTION_ROW_TAP = "app.septena.android.widgets.ACTION_ROW_TAP"
    const val EXTRA_ROW_ACTION = "app.septena.android.widgets.EXTRA_ROW_ACTION"
    const val ROW_COMPLETE = "complete"
    const val ROW_REOPEN = "reopen"
    const val ROW_OPEN = "open"

    /** How long a check-off waits for the push to reach the server (spec §4.6). */
    const val CHECK_OFF_SYNC_LIMIT_MS = 8_000L

    /** Quick Entry, as the Quick Add tile and the Quick Add widget open it. */
    fun quickAddIntent(context: Context): Intent =
        Intent(context, MainActivity::class.java).putExtra(EXTRA_QUICK_ADD_TODAY, false)

    fun todayIntent(context: Context): Intent =
        Intent(context, MainActivity::class.java).putExtra(EXTRA_DESTINATION_ID, RegistryDestinationIds.TODAY)

    /** The Do screen; [MainActivity] opens Today when no Do is open. */
    fun doIntent(context: Context): Intent = todayIntent(context).putExtra(EXTRA_OPEN_DO, true)

    fun parseLaunchAction(intent: Intent?): WidgetLaunchAction? {
        if (intent == null) return null
        intent.dataString?.let(SeptenaShareClient::inviteToken)?.let { return WidgetLaunchAction.JoinShare(it) }
        intent.dataString?.let(SeptenaDeepLinks::parse)?.let { return it }
        val taskId = intent.getStringExtra(EXTRA_TASK_ID)
        val destId = intent.getStringExtra(EXTRA_DESTINATION_ID)
        if (!taskId.isNullOrBlank()) {
            return WidgetLaunchAction.OpenTask(taskId, destId)
        }
        if (intent.hasExtra(EXTRA_QUICK_ADD_TODAY)) {
            return WidgetLaunchAction.QuickAdd(intent.getBooleanExtra(EXTRA_QUICK_ADD_TODAY, true))
        }
        if (!destId.isNullOrBlank()) {
            return WidgetLaunchAction.OpenDestination(destId)
        }
        return null
    }
}

/** Updates its widgets on the system's fallback refresh, after a sync at most once per interval. */
abstract class TasksListWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        val pending = goAsync()
        widgetScope.launch {
            try {
                SeptenaWidgetUpdater.updateTasks(context, appWidgetManager, appWidgetIds)
                SeptenaWidgetUpdater.syncOnFallbackUpdate(context)
            } finally {
                pending.finish()
            }
        }
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: android.os.Bundle,
    ) {
        val pending = goAsync()
        widgetScope.launch {
            try {
                SeptenaWidgetUpdater.updateTasks(context, appWidgetManager, intArrayOf(appWidgetId))
            } finally {
                pending.finish()
            }
        }
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        TasksWidgetPrefs.remove(context, appWidgetIds)
    }
}

/** The configurable Tasks widget. */
class TasksWidgetProvider : TasksListWidgetProvider()

/** Placed Today widgets keep working: the Tasks widget with the Today list fixed. */
class TodayWidgetProvider : TasksListWidgetProvider()

/** Placed Upcoming widgets keep working: the Tasks widget with the Upcoming list fixed. */
class UpcomingWidgetProvider : TasksListWidgetProvider()

class TodayProgressWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        val pending = goAsync()
        widgetScope.launch {
            try {
                SeptenaWidgetUpdater.updateTodayProgress(context, appWidgetManager, appWidgetIds)
            } finally {
                pending.finish()
            }
        }
    }
}

class SeptenaWidgetActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val rowAction = when (intent.action) {
            SeptenaWidgetIntents.ACTION_COMPLETE_TASK -> SeptenaWidgetIntents.ROW_COMPLETE
            SeptenaWidgetIntents.ACTION_ROW_TAP -> intent.getStringExtra(SeptenaWidgetIntents.EXTRA_ROW_ACTION)
            else -> null
        } ?: return
        val taskId = intent.getStringExtra(SeptenaWidgetIntents.EXTRA_TASK_ID)
        val destinationId = intent.getStringExtra(SeptenaWidgetIntents.EXTRA_DESTINATION_ID)
        if (rowAction == SeptenaWidgetIntents.ROW_OPEN || taskId == null) {
            context.startActivity(
                Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    taskId?.let { putExtra(SeptenaWidgetIntents.EXTRA_TASK_ID, it) }
                    destinationId?.let { putExtra(SeptenaWidgetIntents.EXTRA_DESTINATION_ID, it) }
                },
            )
            return
        }
        val pending = goAsync()
        widgetScope.launch {
            try {
                val app = context.applicationContext as? SeptenaAndroidApp ?: return@launch
                val changed = if (rowAction == SeptenaWidgetIntents.ROW_REOPEN) {
                    app.graph.reopenTask(taskId)
                    true
                } else {
                    app.graph.completeTask(taskId)
                }
                app.graph.sync.noteLocalChange()
                SeptenaWidgetUpdater.refreshAll(context)
                if (changed) {
                    // The write reaches the server before the process can end (spec §4.6). A push that
                    // does not finish in time stays in the outbox, as every Android write does.
                    withTimeoutOrNull(SeptenaWidgetIntents.CHECK_OFF_SYNC_LIMIT_MS) { app.graph.sync.syncAndWait() }
                    SeptenaWidgetUpdater.refreshAll(context)
                }
            } finally {
                pending.finish()
            }
        }
    }
}

/** What one placed Tasks widget draws now. */
internal data class TasksWidgetState(
    val config: TasksWidgetConfig,
    val snapshot: WidgetSnapshot?,
    val palette: WidgetPalette,
    val textFactor: Float,
    val languageTag: String,
    /** Replaces the rows: signed out, or redacted on a locked lock-screen host. */
    val message: String?,
    val showsRows: Boolean,
)

object SeptenaWidgetUpdater {
    suspend fun refreshAll(context: Context) {
        val manager = AppWidgetManager.getInstance(context)
        val taskIds = listOf(TasksWidgetProvider::class.java, TodayWidgetProvider::class.java, UpcomingWidgetProvider::class.java)
            .flatMap { manager.getAppWidgetIds(ComponentName(context, it)).toList() }
            .toIntArray()
        if (taskIds.isNotEmpty()) {
            updateTasks(context, manager, taskIds)
        }
        val progressIds = manager.getAppWidgetIds(ComponentName(context, TodayProgressWidgetProvider::class.java))
        if (progressIds.isNotEmpty()) {
            updateTodayProgress(context, manager, progressIds)
        }
        val quickAddIds = manager.getAppWidgetIds(ComponentName(context, QuickAddWidgetProvider::class.java))
        if (quickAddIds.isNotEmpty()) {
            QuickAddWidgetRenderer.update(context, manager, quickAddIds)
        }
        val doIds = manager.getAppWidgetIds(ComponentName(context, DoWidgetProvider::class.java))
        if (doIds.isNotEmpty()) {
            DoWidgetRenderer.update(context, manager, doIds)
        }
    }

    /** The sync on a fallback refresh: at most once per `pushFallbackRefreshMinutes`. */
    internal suspend fun syncOnFallbackUpdate(context: Context) {
        val app = context.applicationContext as? SeptenaAndroidApp ?: return
        val now = System.currentTimeMillis()
        if (!app.graph.credentials.signedIn.value || !TasksWidgetPrefs.fallbackSyncDue(context, now)) return
        TasksWidgetPrefs.noteFallbackSync(context, now)
        withTimeoutOrNull(SeptenaWidgetIntents.CHECK_OFF_SYNC_LIMIT_MS) { app.graph.sync.syncAndWait() }
        refreshAll(context)
    }

    /** Whether a lock-screen host shows the widget while the device is locked: rows are hidden (spec §4.4). */
    private fun isRedacted(context: Context, manager: AppWidgetManager, appWidgetId: Int): Boolean {
        val category = manager.getAppWidgetOptions(appWidgetId)
            .getInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY, AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN)
        if (category != AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD) return false
        return (context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager)?.isKeyguardLocked == true
    }

    private fun plural(copy: Map<String, String>, count: Int, languageTag: String): String {
        val template = copy[if (count == 1) "one" else "other"] ?: return count.toString()
        val localized = RegistryCatalog.localizedString(template, languageTag) ?: template
        return localized.replace("{count}", count.toString())
    }

    internal fun moreText(count: Int, languageTag: String): String = plural(RegistryWidgets.COPY_MORE, count, languageTag)

    /** Loads what a widget draws. Called by the update and by the collection's data refresh. */
    internal suspend fun stateFor(context: Context, manager: AppWidgetManager, appWidgetId: Int): TasksWidgetState {
        val app = context.applicationContext as SeptenaAndroidApp
        val config = TasksWidgetPrefs.resolve(context, manager, appWidgetId)
        val appearance = app.graph.appearance.state.value
        val palette = WidgetPalette.resolve(context, appearance.accentId)
        val factor = widgetTextFactor(appearance.textSizeStep)
        val languageTag = context.resources.configuration.locales[0].toLanguageTag()
        if (!app.graph.credentials.signedIn.value) {
            val text = RegistryCatalog.localizedString(RegistryWidgets.COPY_SIGNED_OUT, languageTag)
                ?: RegistryWidgets.COPY_SIGNED_OUT
            return TasksWidgetState(config, null, palette, factor, languageTag, text, false)
        }
        val snapshot = SeptenaWidgetLoader.loadList(app.graph.taskStore, app.graph.clock, config, languageTag)
        if (isRedacted(context, manager, appWidgetId)) {
            val count = plural(RegistryWidgets.COPY_REDACTED_TODAY, snapshot.totalCount, languageTag)
            val unlock = RegistryCatalog.localizedString(RegistryWidgets.COPY_UNLOCK_TO_SEE, languageTag)
                ?: RegistryWidgets.COPY_UNLOCK_TO_SEE
            return TasksWidgetState(config, snapshot, palette, factor, languageTag, "$count\n$unlock", false)
        }
        return TasksWidgetState(config, snapshot, palette, factor, languageTag, snapshot.emptyLabel.takeIf { snapshot.rows.isEmpty() }, true)
    }

    internal suspend fun updateTasks(context: Context, manager: AppWidgetManager, ids: IntArray) {
        if (ids.isEmpty() || context.applicationContext !is SeptenaAndroidApp) return
        for (id in ids) {
            val state = stateFor(context, manager, id)
            manager.updateAppWidget(id, buildTasksViews(context, id, state))
        }
        manager.notifyAppWidgetViewDataChanged(ids, R.id.widget_list)
    }

    internal fun activityIntent(context: Context, requestCode: Int, intent: Intent): PendingIntent =
        PendingIntent.getActivity(
            context,
            requestCode,
            intent.apply { flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

    /** The header, the empty label and the collection of one widget. The rows come from [TasksWidgetService]. */
    private fun buildTasksViews(context: Context, appWidgetId: Int, state: TasksWidgetState): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_task_list)
        val palette = state.palette
        val night = palette.night
        val snapshot = state.snapshot
        val factor = state.textFactor

        val glyph = snapshot?.glyph ?: WidgetGlyph.TODAY
        if (glyph == WidgetGlyph.EMOJI) {
            views.setViewVisibility(R.id.widget_header_icon, View.GONE)
            views.setViewVisibility(R.id.widget_header_emoji, View.VISIBLE)
            views.setTextViewText(R.id.widget_header_emoji, snapshot?.emoji.orEmpty())
        } else {
            views.setViewVisibility(R.id.widget_header_emoji, View.GONE)
            views.setViewVisibility(R.id.widget_header_icon, View.VISIBLE)
            views.setImageViewResource(
                R.id.widget_header_icon,
                when (glyph) {
                    WidgetGlyph.UPCOMING -> R.drawable.ic_widget_calendar
                    WidgetGlyph.ANYTIME -> R.drawable.ic_widget_layers
                    WidgetGlyph.STARRED -> R.drawable.ic_widget_star
                    WidgetGlyph.PROJECT -> R.drawable.ic_widget_hash
                    else -> R.drawable.ic_widget_sun
                },
            )
            // The multicolor glyph rule: with Colorful the Today sun keeps its own color, every other glyph is the accent.
            views.tint(
                R.id.widget_header_icon,
                if (glyph == WidgetGlyph.TODAY) palette.pair { it.todayGlyph } else palette.pair { it.accent },
                night,
            )
        }
        views.setTextViewText(R.id.widget_header_title, snapshot?.title ?: context.getString(R.string.widget_tasks_name))
        views.textColor(R.id.widget_header_title, palette.pair { it.inkPrimary }, night)
        views.setTextViewTextSize(R.id.widget_header_title, TypedValue.COMPLEX_UNIT_SP, 16f * factor)
        if (snapshot != null && state.showsRows && snapshot.totalCount > 0) {
            views.setViewVisibility(R.id.widget_header_count, View.VISIBLE)
            views.setTextViewText(R.id.widget_header_count, snapshot.totalCount.toString())
            views.textColor(R.id.widget_header_count, palette.pair { it.inkSecondary }, night)
            views.setTextViewTextSize(R.id.widget_header_count, TypedValue.COMPLEX_UNIT_SP, 13f * factor)
        } else {
            views.setViewVisibility(R.id.widget_header_count, View.GONE)
        }
        views.setImageViewBitmap(R.id.widget_add_button, WidgetBitmaps.addButton(context, palette.now))

        val listKey = snapshot?.destinationId ?: RegistryDestinationIds.TODAY
        val openList = activityIntent(
            context,
            appWidgetId * 10 + 1,
            Intent(context, MainActivity::class.java).putExtra(SeptenaWidgetIntents.EXTRA_DESTINATION_ID, listKey),
        )
        views.setOnClickPendingIntent(R.id.widget_header, openList)
        views.setOnClickPendingIntent(
            R.id.widget_add_button,
            activityIntent(
                context,
                appWidgetId * 10 + 2,
                Intent(context, MainActivity::class.java)
                    .putExtra(SeptenaWidgetIntents.EXTRA_QUICK_ADD_TODAY, state.config.target.isToday)
                    .putExtra(SeptenaWidgetIntents.EXTRA_DESTINATION_ID, listKey),
            ),
        )

        views.setTextViewText(R.id.widget_empty_label, state.message.orEmpty())
        views.textColor(R.id.widget_empty_label, palette.pair { it.inkSecondary }, night)
        views.setTextViewTextSize(R.id.widget_empty_label, TypedValue.COMPLEX_UNIT_SP, 13.5f * factor)
        views.setOnClickPendingIntent(R.id.widget_empty_label, openList)

        val service = Intent(context, TasksWidgetService::class.java).apply {
            putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
            data = Uri.parse(toUri(Intent.URI_INTENT_SCHEME))
        }
        views.setRemoteAdapter(R.id.widget_list, service)
        views.setEmptyView(R.id.widget_list, R.id.widget_empty_label)
        val template = Intent(context, SeptenaWidgetActionReceiver::class.java).apply {
            action = SeptenaWidgetIntents.ACTION_ROW_TAP
        }
        views.setPendingIntentTemplate(
            R.id.widget_list,
            PendingIntent.getBroadcast(
                context,
                appWidgetId * 10 + 3,
                template,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
            ),
        )
        return views
    }

    /** One ring of done / (done + left); the count left in the middle, a check when clear. */
    internal suspend fun updateTodayProgress(context: Context, manager: AppWidgetManager, ids: IntArray) {
        if (ids.isEmpty()) return
        val app = context.applicationContext as? SeptenaAndroidApp ?: return
        val progress = SeptenaWidgetLoader.loadTodayProgress(app.graph.taskStore, app.graph.clock)
        val appearance = app.graph.appearance.state.value
        val palette = WidgetPalette.resolve(context, appearance.accentId)
        val night = palette.night
        val factor = widgetTextFactor(appearance.textSizeStep)
        // The ring wears todayAccent under Colorful and the accent under a fruit.
        val ring = palette.pair { it.todayGlyph }
        val density = context.resources.displayMetrics.density
        for (id in ids) {
            val options = manager.getAppWidgetOptions(id)
            val sideDp = minOf(
                options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 110),
                options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 110),
            ).coerceIn(60, 200)
            val views = RemoteViews(context.packageName, R.layout.widget_today_progress)
            views.setImageViewBitmap(
                R.id.widget_progress_ring,
                WidgetBitmaps.ring((sideDp * density).toInt(), progress.fraction, ring.pick(night)),
            )
            views.textColor(R.id.widget_progress_title, palette.pair { it.inkPrimary }, night)
            views.setTextViewTextSize(R.id.widget_progress_title, TypedValue.COMPLEX_UNIT_SP, 15f * factor)
            views.textColor(R.id.widget_progress_left, palette.pair { it.inkPrimary }, night)
            views.setTextViewTextSize(R.id.widget_progress_left, TypedValue.COMPLEX_UNIT_SP, 21f * factor)
            views.textColor(R.id.widget_progress_caption, palette.pair { it.inkSecondary }, night)
            views.setTextViewTextSize(R.id.widget_progress_caption, TypedValue.COMPLEX_UNIT_SP, 12f * factor)
            views.tint(R.id.widget_progress_north, ring, night)
            views.tint(R.id.widget_progress_check, palette.pair { it.inkPrimary }, night)
            if (progress.left > 0) {
                views.setViewVisibility(R.id.widget_progress_check, View.GONE)
                views.setViewVisibility(R.id.widget_progress_left, View.VISIBLE)
                views.setTextViewText(R.id.widget_progress_left, progress.left.toString())
            } else {
                views.setViewVisibility(R.id.widget_progress_left, View.GONE)
                views.setViewVisibility(R.id.widget_progress_check, View.VISIBLE)
            }
            val caption = when {
                progress.left > 0 -> context.getString(R.string.widget_progress_done_of, progress.done, progress.done + progress.left)
                progress.done > 0 -> context.getString(R.string.widget_progress_all_clear)
                else -> context.getString(R.string.widget_progress_empty)
            }
            views.setTextViewText(R.id.widget_progress_caption, caption)
            views.setOnClickPendingIntent(
                R.id.widget_progress_root,
                activityIntent(
                    context,
                    3001,
                    Intent(context, MainActivity::class.java)
                        .putExtra(SeptenaWidgetIntents.EXTRA_DESTINATION_ID, RegistryDestinationIds.TODAY),
                ),
            )
            manager.updateAppWidget(id, views)
        }
    }
}

internal val widgetScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
