package app.septena.android

import android.graphics.drawable.Icon
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import app.septena.android.widgets.SeptenaWidgetIntents
import app.septena.android.widgets.WidgetControlCopy

/** Quick Settings tile "Today" (spec §8.3): one tap opens Today. */
class SeptenaTodayTileService : TileService() {
    override fun onStartListening() {
        super.onStartListening()
        qsTile?.apply {
            label = WidgetControlCopy.controlTitle(WidgetControlCopy.TODAY, languageTag())
            icon = Icon.createWithResource(this@SeptenaTodayTileService, R.drawable.ic_widget_sun)
            state = Tile.STATE_INACTIVE
            updateTile()
        }
    }

    override fun onClick() {
        super.onClick()
        launchAndCollapse(SeptenaWidgetIntents.todayIntent(this), REQUEST_CODE)
    }

    private companion object {
        const val REQUEST_CODE = 4202
    }
}
