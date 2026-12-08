package app.septena.android.widgets

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import app.septena.android.SeptenaAndroidApp
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Done and Stop for now on the Do widget. Both call the actions the app uses, then wait for the
 * push to reach the server (spec §4.6). A push that does not finish in time stays in the outbox.
 */
class DoWidgetActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action
        if (action != SeptenaWidgetIntents.ACTION_DO_DONE && action != SeptenaWidgetIntents.ACTION_DO_STOP) return
        val sessionId = intent.getStringExtra(SeptenaWidgetIntents.EXTRA_SESSION_ID) ?: return
        val pending = goAsync()
        widgetScope.launch {
            try {
                val app = context.applicationContext as? SeptenaAndroidApp ?: return@launch
                val doing = app.graph.doing
                doing.refresh()
                // The Do can have ended on another device since the widget drew it: then nothing changes.
                val current = doing.ui.value.current?.takeIf { it.sessionId == sessionId }
                if (current != null) {
                    if (action == SeptenaWidgetIntents.ACTION_DO_DONE) {
                        app.graph.completeTask(current.taskId)
                        doing.refresh()
                    } else {
                        doing.stopNow(current)
                    }
                    app.graph.sync.noteLocalChange()
                }
                SeptenaWidgetUpdater.refreshAll(context)
                if (current != null) {
                    withTimeoutOrNull(SeptenaWidgetIntents.CHECK_OFF_SYNC_LIMIT_MS) { app.graph.sync.syncAndWait() }
                    SeptenaWidgetUpdater.refreshAll(context)
                }
            } finally {
                pending.finish()
            }
        }
    }
}
