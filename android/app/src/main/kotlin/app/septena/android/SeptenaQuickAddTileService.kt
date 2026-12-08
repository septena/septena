package app.septena.android

import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import app.septena.android.widgets.SeptenaWidgetIntents
import app.septena.android.widgets.WidgetControlCopy

/**
 * Android Quick Settings tile ("Quick Add") — swipe down from anywhere on the
 * device and tap once to jump straight into Septena's Quick Add sheet.
 */
class SeptenaQuickAddTileService : TileService() {
    override fun onStartListening() {
        super.onStartListening()
        qsTile?.apply {
            label = WidgetControlCopy.controlTitle(WidgetControlCopy.QUICK_ADD, languageTag())
            state = Tile.STATE_INACTIVE
            updateTile()
        }
    }

    override fun onClick() {
        super.onClick()
        launchAndCollapse(SeptenaWidgetIntents.quickAddIntent(this), REQUEST_CODE)
    }

    private companion object {
        const val REQUEST_CODE = 4201
    }
}
