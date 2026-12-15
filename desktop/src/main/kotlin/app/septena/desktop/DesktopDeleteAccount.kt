package app.septena.desktop

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The settings surface id, and the owner of its copy in registry/settings.json `copy` (Android `DELETE_ACCOUNT`). */
internal const val DELETE_ACCOUNT = "delete_account"

/** What the server deletes, in the iOS order (copy ids of [DELETE_ACCOUNT]). */
private val DELETED_THINGS = listOf("tasks", "attachments", "conversations", "settings")

/**
 * Settings ▸ Account surface `delete_account` (#1534): deletes the account on the server and on this device.
 * The caller draws it only while signed in. The confirmation says what iOS and Android say, from the same
 * registry copy, and stays up while the delete runs. [deleteAccount] throws when the server did not confirm:
 * the dialog shows the registry error and the person stays signed in. On success the window leaves for
 * the sign-in screen and this row goes with it ([DesktopAccountShell.deleteAccount]).
 */
@Composable
internal fun DesktopDeleteAccountRow(languageTag: String, deleteAccount: suspend () -> Unit) {
    val scope = rememberCoroutineScope()
    var confirming by remember { mutableStateOf(false) }
    var working by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    fun copy(id: String) = settingsCopy(DELETE_ACCOUNT, id, languageTag)

    Column(
        modifier = Modifier.fillMaxWidth().clickable {
            error = null
            confirming = true
        },
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(copy("button"), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyLarge)
        Text(
            copy("footer"),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    if (!confirming) return

    fun delete() {
        working = true
        error = null
        scope.launch {
            // Signing out removes this row and cancels its scope: the removal must still run to the end.
            val result = withContext(Dispatchers.IO + NonCancellable) { runCatching { deleteAccount() } }
            working = false
            result.onFailure { error = listOfNotNull(copy("failed"), it.message?.takeIf(String::isNotBlank)).joinToString(" ") }
        }
    }

    AlertDialog(
        onDismissRequest = { if (!working) confirming = false },
        title = { Text(copy("title")) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(copy("intro"))
                Column(modifier = Modifier.padding(start = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (id in DELETED_THINGS) Text("• ${copy(id)}")
                }
                Text(copy("consequence"))
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                if (working) CircularProgressIndicator()
            }
        },
        confirmButton = {
            TextButton(enabled = !working, onClick = ::delete) {
                Text(copy("button"), color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = {
            TextButton(enabled = !working, onClick = { confirming = false }) { Text(desktopPromptCancelTitle(languageTag)) }
        },
    )
}
