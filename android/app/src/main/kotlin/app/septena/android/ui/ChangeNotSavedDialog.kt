package app.septena.android.ui

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.sync.SyncController
import app.septena.core.WriteRefusals

/**
 * Tells the user that a sync could not save a write (#617): the server refused it,
 * for example a rule of a shared project. Same words as Apple's store-health alert
 * (`surfaces.json` prompt `changeNotSaved`). A ceiling (ADR 0092) shows its own prompt
 * instead: `taskLimit` with the account's number, or `ceilingReached` (`WriteRefusals`).
 * An alert, not a snackbar: the user just lost typed work, and a notice they can miss
 * would hide that again. The write itself stays listed under Settings, Not synced.
 */
@Composable
internal fun ChangeNotSavedDialog(sync: SyncController) {
    val refused by sync.refusedWrite.collectAsStateWithLifecycle()
    val notice = refused ?: return
    val languageTag = LocalConfiguration.current.locales[0].toLanguageTag()
    val prompt = remember(notice, languageTag) { WriteRefusals.prompt(notice, languageTag) }
    AlertDialog(
        onDismissRequest = sync::acknowledgeRefusedWrite,
        title = { Text(prompt.title) },
        text = { Text(prompt.message) },
        confirmButton = { TextButton(onClick = sync::acknowledgeRefusedWrite) { Text(prompt.confirm) } },
    )
}
