package app.septena.android.search

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import app.septena.android.MainActivity
import app.septena.android.R
import app.septena.android.doing.DoState
import app.septena.android.widgets.SeptenaWidgetIntents
import app.septena.android.widgets.WidgetLaunchAction
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryDestinationIds

/** Pure-JVM specification of one dynamic launcher shortcut. */
enum class ShortcutAction {
    TODAY,
    NEW_TASK,
    CURRENT_DO,
}

data class ShortcutSpec(
    val id: String,
    val shortLabel: String,
    val longLabel: String,
    val action: ShortcutAction,
    val rank: Int,
)

/**
 * Pure-JVM planner for Android dynamic launcher shortcuts (#1555):
 * Today, New task, and (when a live non-stale Do exists) the current Do task.
 */
object ShortcutPlanner {
    const val ID_TODAY = "today"
    const val ID_NEW_TASK = "new_task"
    const val ID_CURRENT_DO = "current_do"

    private const val MAX_SHORT_LABEL = 25
    private const val MAX_LONG_LABEL = 60

    fun plan(
        todayLabel: String,
        newTaskLabel: String,
        doFallbackLabel: String,
        activeDoTitle: String?,
        isDoActive: Boolean,
    ): List<ShortcutSpec> = buildList {
        val today = todayLabel.trim()
        val newTask = newTaskLabel.trim()
        add(
            ShortcutSpec(
                id = ID_TODAY,
                shortLabel = truncate(today, MAX_SHORT_LABEL),
                longLabel = truncate(today, MAX_LONG_LABEL),
                action = ShortcutAction.TODAY,
                rank = 0,
            ),
        )
        add(
            ShortcutSpec(
                id = ID_NEW_TASK,
                shortLabel = truncate(newTask, MAX_SHORT_LABEL),
                longLabel = truncate(newTask, MAX_LONG_LABEL),
                action = ShortcutAction.NEW_TASK,
                rank = 1,
            ),
        )
        if (isDoActive) {
            val doTitle = activeDoTitle?.trim()?.takeIf(String::isNotEmpty)
                ?: doFallbackLabel.trim()
            add(
                ShortcutSpec(
                    id = ID_CURRENT_DO,
                    shortLabel = truncate(doTitle, MAX_SHORT_LABEL),
                    longLabel = truncate(doTitle, MAX_LONG_LABEL),
                    action = ShortcutAction.CURRENT_DO,
                    rank = 2,
                ),
            )
        }
    }

    internal fun truncate(text: String, maxChars: Int): String {
        if (text.length <= maxChars) return text
        if (maxChars <= 1) return text.take(maxChars)
        return text.take(maxChars - 1).trimEnd() + "\u2026"
    }
}

/**
 * Publishes Android dynamic shortcuts via [ShortcutManagerCompat] and reports
 * shortcut usage so the system launcher ranks them accurately (#1555).
 */
object SeptenaShortcuts {
    const val EXTRA_SHORTCUT_ID = "app.septena.android.search.EXTRA_SHORTCUT_ID"

    fun update(context: Context, activeDo: DoState?, showDo: Boolean) {
        runCatching {
            val languageTag = context.resources.configuration.locales[0].toLanguageTag()
            val todayLabel = RegistryCatalog.destinationTitle(RegistryDestinationIds.TODAY, languageTag)
                ?.takeIf(String::isNotBlank)
                ?: context.getString(R.string.widget_today_name)
            val newTaskLabel = RegistryCatalog.actionTitle(RegistryActionIds.APP_NEW_TASK, languageTag = languageTag)
                ?.takeIf(String::isNotBlank)
                ?: context.getString(R.string.widget_add_task)
            val doFallback = context.getString(R.string.widget_do_name)

            val liveDo = activeDo?.takeIf { showDo && !it.isStale }
            val specs = ShortcutPlanner.plan(
                todayLabel = todayLabel,
                newTaskLabel = newTaskLabel,
                doFallbackLabel = doFallback,
                activeDoTitle = liveDo?.title,
                isDoActive = liveDo != null,
            )

            val maxCount = ShortcutManagerCompat.getMaxShortcutCountPerActivity(context)
            val infos = specs.take(maxCount.coerceAtLeast(1)).map { spec ->
                buildShortcut(context, spec)
            }
            ShortcutManagerCompat.setDynamicShortcuts(context, infos)
        }
    }

    fun reportUsed(context: Context, shortcutId: String) {
        runCatching { ShortcutManagerCompat.reportShortcutUsed(context, shortcutId) }
    }

    /** Maps a launch intent's action to the matching dynamic shortcut ID for usage reporting. */
    fun shortcutIdForLaunch(explicitId: String?, action: WidgetLaunchAction?, openDo: Boolean): String? {
        if (!explicitId.isNullOrBlank()) return explicitId
        if (openDo) return ShortcutPlanner.ID_CURRENT_DO
        return when (action) {
            is WidgetLaunchAction.QuickAdd -> ShortcutPlanner.ID_NEW_TASK
            is WidgetLaunchAction.OpenDestination ->
                if (action.destinationId == RegistryDestinationIds.TODAY) ShortcutPlanner.ID_TODAY else null
            else -> null
        }
    }

    private fun buildShortcut(context: Context, spec: ShortcutSpec): ShortcutInfoCompat {
        val (iconRes, intent) = when (spec.action) {
            ShortcutAction.TODAY -> R.drawable.ic_widget_sun to Intent(Intent.ACTION_VIEW, Uri.parse(SeptenaDeepLinks.TODAY_URI), context, MainActivity::class.java)
                .putExtra(SeptenaWidgetIntents.EXTRA_DESTINATION_ID, RegistryDestinationIds.TODAY)
                .putExtra(EXTRA_SHORTCUT_ID, spec.id)
            ShortcutAction.NEW_TASK -> R.drawable.ic_widget_plus to Intent(Intent.ACTION_VIEW, Uri.parse(SeptenaDeepLinks.NEW_TASK_URI), context, MainActivity::class.java)
                .putExtra(SeptenaWidgetIntents.EXTRA_QUICK_ADD_TODAY, false)
                .putExtra(EXTRA_SHORTCUT_ID, spec.id)
            ShortcutAction.CURRENT_DO -> R.drawable.ic_widget_play to Intent(Intent.ACTION_VIEW, Uri.parse(SeptenaDeepLinks.TODAY_URI), context, MainActivity::class.java)
                .putExtra(SeptenaWidgetIntents.EXTRA_DESTINATION_ID, RegistryDestinationIds.TODAY)
                .putExtra(SeptenaWidgetIntents.EXTRA_OPEN_DO, true)
                .putExtra(EXTRA_SHORTCUT_ID, spec.id)
        }
        return ShortcutInfoCompat.Builder(context, spec.id)
            .setShortLabel(spec.shortLabel)
            .setLongLabel(spec.longLabel)
            .setIcon(IconCompat.createWithResource(context, iconRes))
            .setRank(spec.rank)
            .setIntent(intent)
            .build()
    }
}
