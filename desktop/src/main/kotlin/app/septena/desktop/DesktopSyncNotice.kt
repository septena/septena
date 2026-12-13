package app.septena.desktop

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.dp
import app.septena.android.sync.SyncState
import app.septena.core.JsonValue
import app.septena.core.RefusedWriteNotice
import app.septena.core.RegistryCatalog
import app.septena.core.WriteRefusals
import app.septena.core.stringValue
import app.septena.transport.AccessHttpException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * The live sync line (#805), with the words Android uses (`syncStatusLine`, settings.json `syncStatus`
 * and `sync_account_status`):
 * - Syncing, Synced, and Offline after a failed sync. Writes made offline stay in the list and in the
 *   outbox; the poll and the live socket send them when the server answers again.
 * - 401 (`NeedsSignIn`): "Sign in", a button that ends the session and opens the sign-in screen, so the
 *   person approves this device again.
 * - 402 (`NotSyncing`): "Not syncing" and the plan notice `second_device` (plans.json `upsells`), as
 *   Android Settings shows it, with Sync This Device: [onSyncThisDevice] moves the free account's slot to
 *   this computer, and a refusal shows its reason under the button.
 */
@Composable
internal fun LiveSyncNotice(
    state: SyncState,
    languageTag: String,
    onSignIn: () -> Unit,
    onSyncThisDevice: suspend () -> Unit,
    /** The Get help button (docs/SUPPORT_SPEC.md §12), shown under a failed sync. */
    getHelp: (@Composable () -> Unit)? = null,
) {
    when (state) {
        SyncState.NeedsSignIn -> Row(verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onSignIn) { Text(syncStatusText("needsSignIn", languageTag)) }
        }
        SyncState.NotSyncing -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(settingsCopy("sync_account_status", "notSyncing", languageTag), style = MaterialTheme.typography.bodySmall)
            // The plan notice in the premium language (docs/PREMIUM_LANGUAGE.md): the plan's mark, then the words.
            DesktopPlanRegistry.upsell("second_device", languageTag)?.let { moment ->
                PlanNoticeCard(tier = moment.tier(), title = moment.title, detail = moment.detail) {
                    SyncThisDevice(languageTag, onSyncThisDevice)
                }
            }
        }
        is SyncState.Failed -> Column {
            Text(liveSyncLine(state, languageTag), style = MaterialTheme.typography.bodySmall)
            getHelp?.invoke()
        }
        else -> Text(liveSyncLine(state, languageTag), style = MaterialTheme.typography.bodySmall)
    }
}

/** The Sync This Device button and the reason a refused claim shows (Android `claimSyncDevice`). */
@Composable
private fun SyncThisDevice(languageTag: String, claim: suspend () -> Unit) {
    val scope = rememberCoroutineScope()
    var claiming by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    OutlinedButton(
        enabled = !claiming,
        onClick = {
            scope.launch {
                claiming = true
                failure = null
                try {
                    claim()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    failure = syncThisDeviceFailure(error, languageTag)
                } finally {
                    claiming = false
                }
            }
        },
    ) { Text(plansText(languageTag, "actions", "syncThisDevice")) }
    failure?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
}

/** Why a claim failed: the server's own message, else the registry line (plans.json `paywall.syncThisDeviceFailed`). */
internal fun syncThisDeviceFailure(error: Throwable, languageTag: String): String =
    (error as? AccessHttpException)?.serverMessage ?: plansText(languageTag, "paywall", "syncThisDeviceFailed")

/** A string from registry/plans.json at [path] (object keys), localized; empty when missing (Android `plansText`). */
internal fun plansText(languageTag: String, vararg path: String): String {
    var node: JsonValue? = RegistryCatalog.document("plans")
    for (key in path) node = (node as? JsonValue.ObjectValue)?.fields?.get(key)
    val english = node.stringValue() ?: return ""
    return RegistryCatalog.localizedString(english, languageTag) ?: english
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

/**
 * A write the sync could not save (Android `ChangeNotSavedDialog`, #617): prompt `changeNotSaved`, or for
 * a ceiling (ADR 0092) `taskLimit` with the account's number or `ceilingReached`. The words and the choice
 * of prompt are the shared core's (`WriteRefusals`). [onDismiss] acknowledges the notice.
 */
@Composable
internal fun RefusedWriteDialog(notice: RefusedWriteNotice, languageTag: String, onDismiss: () -> Unit) {
    val prompt = remember(notice, languageTag) { WriteRefusals.prompt(notice, languageTag) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(prompt.title) },
        text = { Text(prompt.message) },
        confirmButton = { TextButton(onClick = onDismiss) { Text(prompt.confirm) } },
    )
}
