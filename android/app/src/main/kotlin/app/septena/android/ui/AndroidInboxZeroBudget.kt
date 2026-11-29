package app.septena.android.ui

import android.content.Context
import app.septena.core.InboxZeroBudget

/**
 * The Inbox zero once-a-day budget in its own SharedPreferences file
 * (docs/INBOX_ZERO_MOTION_SPEC.md §2a). Not the device-settings file: a write
 * there reloads every open list.
 */
class AndroidInboxZeroBudget(context: Context) : InboxZeroBudget {
    private val preferences = context.getSharedPreferences("septena-inbox-zero", Context.MODE_PRIVATE)

    override var lastPlayedDay: String?
        get() = preferences.getString(InboxZeroBudget.LAST_PLAYED_DAY_KEY, null)
        set(value) {
            preferences.edit().putString(InboxZeroBudget.LAST_PLAYED_DAY_KEY, value).apply()
        }
}
