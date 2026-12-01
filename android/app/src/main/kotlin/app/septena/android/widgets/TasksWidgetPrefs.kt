package app.septena.android.widgets

import android.appwidget.AppWidgetManager
import android.content.Context
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryWidgets

/**
 * Which list a Tasks widget shows. The key is `smart:<destination>`, `project:<id>` or
 * `area:<id>` (the option default in registry/widgets.json is `smart:today`). The same key
 * opens the list in the app.
 */
internal data class WidgetListTarget(val kind: String, val id: String) {
    val key: String get() = "$kind:$id"
    val isToday: Boolean get() = kind == SMART && id == RegistryDestinationIds.TODAY
    val isPlace: Boolean get() = kind in RegistryWidgets.LIST_PLACES

    companion object {
        const val SMART = "smart"
        const val PROJECT = "project"
        const val AREA = "area"

        fun smart(destinationId: String) = WidgetListTarget(SMART, destinationId)

        /** A key the registry allows, else the default list. */
        fun parse(key: String?): WidgetListTarget {
            val parts = key?.split(":", limit = 2).orEmpty()
            if (parts.size == 2 && parts[1].isNotBlank()) {
                val (kind, id) = parts
                if (kind == SMART && id in RegistryWidgets.LIST_DESTINATIONS) return WidgetListTarget(kind, id)
                if (kind in RegistryWidgets.LIST_PLACES) return WidgetListTarget(kind, id)
            }
            return smart(RegistryWidgets.DEFAULT_LIST_DESTINATION)
        }
    }
}

/** The five options of the Tasks widget (registry/widgets.json `options`), for one placed widget. */
internal data class TasksWidgetConfig(
    val list: String,
    val tag: String?,
    val density: String,
    val showCompleted: Boolean,
    val hideSubtitle: Boolean,
) {
    val target: WidgetListTarget get() = WidgetListTarget.parse(list)

    companion object {
        const val OPTION_LIST = "list"
        const val OPTION_TAG = "tag"
        const val OPTION_DENSITY = "density"
        const val OPTION_SHOW_COMPLETED = "showCompleted"
        const val OPTION_HIDE_SUBTITLE = "hideSubtitle"

        private fun default(optionId: String): String? =
            RegistryWidgets.OPTIONS.firstOrNull { it.id == optionId }?.defaultValue

        /** The registry defaults. */
        fun defaults() = TasksWidgetConfig(
            list = WidgetListTarget.parse(default(OPTION_LIST)).key,
            tag = default(OPTION_TAG),
            density = default(OPTION_DENSITY) ?: RegistryWidgets.DENSITIES.first().id,
            showCompleted = default(OPTION_SHOW_COMPLETED) == "true",
            hideSubtitle = default(OPTION_HIDE_SUBTITLE) == "true",
        )

        /** The old Today and Upcoming widgets: one fixed list, every other option at its default. */
        fun preset(destinationId: String) = defaults().copy(list = WidgetListTarget.smart(destinationId).key)
    }
}

/** The options a placed Tasks widget keeps, per `appWidgetId`, in one small preferences file. */
internal object TasksWidgetPrefs {
    private const val FILE = "septena_tasks_widgets"
    private const val KEY_FALLBACK_SYNC_AT = "fallbackSyncAt"

    private fun prefs(context: Context) = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    private fun key(id: Int, option: String) = "w$id.$option"

    /** The saved options, or null when the widget was never configured (a preset or a skipped screen). */
    fun load(context: Context, appWidgetId: Int): TasksWidgetConfig? {
        val p = prefs(context)
        if (!p.contains(key(appWidgetId, TasksWidgetConfig.OPTION_LIST))) return null
        val d = TasksWidgetConfig.defaults()
        return TasksWidgetConfig(
            list = WidgetListTarget.parse(p.getString(key(appWidgetId, TasksWidgetConfig.OPTION_LIST), null)).key,
            tag = p.getString(key(appWidgetId, TasksWidgetConfig.OPTION_TAG), null)?.takeIf(String::isNotBlank),
            density = p.getString(key(appWidgetId, TasksWidgetConfig.OPTION_DENSITY), null)
                ?.takeIf { id -> RegistryWidgets.DENSITIES.any { it.id == id } } ?: d.density,
            showCompleted = p.getBoolean(key(appWidgetId, TasksWidgetConfig.OPTION_SHOW_COMPLETED), d.showCompleted),
            hideSubtitle = p.getBoolean(key(appWidgetId, TasksWidgetConfig.OPTION_HIDE_SUBTITLE), d.hideSubtitle),
        )
    }

    fun save(context: Context, appWidgetId: Int, config: TasksWidgetConfig) {
        prefs(context).edit()
            .putString(key(appWidgetId, TasksWidgetConfig.OPTION_LIST), config.list)
            .putString(key(appWidgetId, TasksWidgetConfig.OPTION_TAG), config.tag.orEmpty())
            .putString(key(appWidgetId, TasksWidgetConfig.OPTION_DENSITY), config.density)
            .putBoolean(key(appWidgetId, TasksWidgetConfig.OPTION_SHOW_COMPLETED), config.showCompleted)
            .putBoolean(key(appWidgetId, TasksWidgetConfig.OPTION_HIDE_SUBTITLE), config.hideSubtitle)
            .apply()
    }

    fun remove(context: Context, appWidgetIds: IntArray) {
        val edit = prefs(context).edit()
        for (id in appWidgetIds) {
            listOf(
                TasksWidgetConfig.OPTION_LIST,
                TasksWidgetConfig.OPTION_TAG,
                TasksWidgetConfig.OPTION_DENSITY,
                TasksWidgetConfig.OPTION_SHOW_COMPLETED,
                TasksWidgetConfig.OPTION_HIDE_SUBTITLE,
            ).forEach { edit.remove(key(id, it)) }
        }
        edit.apply()
    }

    /**
     * The options a widget draws with: the saved ones, else the preset of the provider it belongs
     * to (Today, Upcoming), else the registry defaults.
     */
    fun resolve(context: Context, manager: AppWidgetManager, appWidgetId: Int): TasksWidgetConfig {
        load(context, appWidgetId)?.let { return it }
        return when (manager.getAppWidgetInfo(appWidgetId)?.provider?.className) {
            TodayWidgetProvider::class.java.name -> TasksWidgetConfig.preset(RegistryDestinationIds.TODAY)
            UpcomingWidgetProvider::class.java.name -> TasksWidgetConfig.preset(RegistryDestinationIds.UPCOMING)
            else -> TasksWidgetConfig.defaults()
        }
    }

    /**
     * The fallback refresh (spec §3): the system's `updatePeriodMillis` fires about every
     * `RegistryWidgets.PUSH_FALLBACK_REFRESH_MINUTES`. A sync on that update runs at most once per
     * interval, so many widgets and many launcher refreshes make one sync, not one each.
     */
    fun fallbackSyncDue(context: Context, nowMillis: Long): Boolean {
        val intervalMillis = RegistryWidgets.PUSH_FALLBACK_REFRESH_MINUTES * 60_000L
        val last = prefs(context).getLong(KEY_FALLBACK_SYNC_AT, 0L)
        // A little slack: the system rounds the period, so an update can come a few seconds early.
        return nowMillis - last >= intervalMillis - 60_000L
    }

    fun noteFallbackSync(context: Context, nowMillis: Long) {
        prefs(context).edit().putLong(KEY_FALLBACK_SYNC_AT, nowMillis).apply()
    }
}
