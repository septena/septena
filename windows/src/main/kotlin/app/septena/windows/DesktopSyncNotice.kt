package app.septena.windows

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.dp
import app.septena.android.sync.SyncState
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.stringValue

/**
 * The live sync line (#805), with the words Android uses (`syncStatusLine`, settings.json `syncStatus`
 * and `sync_account_status`):
 * - Syncing, Synced, and Offline after a failed sync. Writes made offline stay in the list and in the
 *   outbox; the poll and the live socket send them when the server answers again.
 * - 401 (`NeedsSignIn`): "Sign in", a button that ends the session and opens the sign-in screen, so the
 *   person approves this device again.
 * - 402 (`NotSyncing`): "Not syncing" and the plan notice `second_device` (plans.json `upsells`), as
 *   Android Settings shows it. Moving a free slot to this device is a follow-up on the desktop.
 */
@Composable
internal fun LiveSyncNotice(state: SyncState, languageTag: String, onSignIn: () -> Unit) {
    when (state) {
        SyncState.NeedsSignIn -> Row(verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onSignIn) { Text(syncStatusText("needsSignIn", languageTag)) }
        }
        SyncState.NotSyncing -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(settingsCopy("sync_account_status", "notSyncing", languageTag), style = MaterialTheme.typography.bodySmall)
            planUpsell("second_device", languageTag)?.let { (title, detail) ->
                Text(title, style = MaterialTheme.typography.titleSmall)
                Text(detail, style = MaterialTheme.typography.bodySmall)
            }
        }
        else -> Text(liveSyncLine(state, languageTag), style = MaterialTheme.typography.bodySmall)
    }
}

/** The sync word for [state] (Android `syncStatusLine` for a signed-in account). */
internal fun liveSyncLine(state: SyncState, languageTag: String): String = when (state) {
    SyncState.NotSyncing -> settingsCopy("sync_account_status", "notSyncing", languageTag)
    SyncState.Syncing -> syncStatusText("syncing", languageTag)
    is SyncState.Failed -> syncStatusText("offline", languageTag)
    SyncState.NeedsSignIn -> syncStatusText("needsSignIn", languageTag)
    SyncState.Idle, is SyncState.Synced -> syncStatusText("synced", languageTag)
}

private fun syncStatusText(id: String, languageTag: String) = settingsCopy("syncStatus", id, languageTag)

/** One line of settings.json `copy.<owner>` by id, localized (Android `settingsCopy`). */
internal fun settingsCopy(owner: String, id: String, languageTag: String): String {
    val copy = RegistryCatalog.document("settings").fields["copy"] as? JsonValue.ObjectValue
    val entries = (copy?.fields?.get(owner) as? JsonValue.ArrayValue)?.values.orEmpty()
    val entry = entries.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id } as? JsonValue.ObjectValue
    val english = entry?.fields?.get("label").stringValue() ?: return id
    return RegistryCatalog.localizedString(english, languageTag) ?: english
}

/** A plan notice's title and detail (plans.json `upsells`), localized (Android `planUpsell`). */
internal fun planUpsell(id: String, languageTag: String): Pair<String, String>? {
    val upsells = (RegistryCatalog.document("plans").fields["upsells"] as? JsonValue.ArrayValue)?.values.orEmpty()
    val entry = upsells.filterIsInstance<JsonValue.ObjectValue>().firstOrNull { it.fields["id"].stringValue() == id } ?: return null
    fun text(field: String): String {
        val english = entry.fields[field].stringValue().orEmpty()
        return RegistryCatalog.localizedString(english, languageTag) ?: english
    }
    return text("title") to text("detail")
}

/** One line of surfaces.json `desktopSync` by key, localized. */
internal fun desktopSyncText(id: String, languageTag: String): String {
    val block = RegistryCatalog.document("surfaces").fields["desktopSync"] as? JsonValue.ObjectValue
    val english = ((block?.fields?.get(id) as? JsonValue.ObjectValue)?.fields?.get("label")).stringValue().orEmpty()
    return RegistryCatalog.localizedString(english, languageTag) ?: english
}
