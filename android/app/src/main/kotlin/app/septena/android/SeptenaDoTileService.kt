package app.septena.android

import android.graphics.drawable.Icon
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import app.septena.android.widgets.SeptenaWidgetIntents
import app.septena.android.widgets.WidgetControlCopy
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Quick Settings tile "Do" (spec §8.3). While a Do is open the tile is active, shows the task title
 * and opens the Do screen. Otherwise it opens Today.
 */
class SeptenaDoTileService : TileService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var following: Job? = null
    private var doOpen = false

    override fun onStartListening() {
        super.onStartListening()
        val graph = (applicationContext as? SeptenaAndroidApp)?.graph ?: return
        following?.cancel()
        following = scope.launch {
            graph.doing.refresh()
            graph.doing.ui.collect { ui -> draw(ui.current?.title) }
        }
    }

    override fun onStopListening() {
        following?.cancel()
        following = null
        super.onStopListening()
    }

    override fun onDestroy() {
        scope.coroutineContext[Job]?.cancel()
        super.onDestroy()
    }

    private fun draw(doTitle: String?) {
        doOpen = doTitle != null
        val title = WidgetControlCopy.controlTitle(WidgetControlCopy.DO, languageTag())
        qsTile?.apply {
            label = doTitle ?: title
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) subtitle = if (doTitle != null) title else null
            icon = Icon.createWithResource(this@SeptenaDoTileService, R.drawable.ic_widget_play)
            state = if (doTitle != null) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
            updateTile()
        }
    }

    override fun onClick() {
        super.onClick()
        val intent = if (doOpen) SeptenaWidgetIntents.doIntent(this) else SeptenaWidgetIntents.todayIntent(this)
        launchAndCollapse(intent, REQUEST_CODE)
    }

    private companion object {
        const val REQUEST_CODE = 4203
    }
}
