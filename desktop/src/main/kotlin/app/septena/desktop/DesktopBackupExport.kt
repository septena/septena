package app.septena.desktop

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.septena.desktop.workspace.BackupFormat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.awt.FileDialog
import java.awt.Frame
import java.io.File
import java.time.Instant

/**
 * The backup files of the account whose tasks stay on this device after Export a Backup First, on the
 * sign-in screen (Settings is out of reach while signed out). The same three files and the same words as
 * Android `ExportSection` (settings.json `export_formats`). [export] returns a file's text, or null when
 * the account has no data here.
 */
@Composable
internal fun DesktopBackupExport(
    languageTag: String,
    export: suspend (BackupFormat, Instant) -> String?,
) {
    val scope = rememberCoroutineScope()
    var status by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    fun copy(id: String) = settingsCopy("export_formats", id, languageTag)

    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        for (format in BackupFormat.entries) {
            Column(
                Modifier.fillMaxWidth().clickable(enabled = !busy) {
                    val now = Instant.now()
                    // The system dialog is modal and runs on the window thread, as a menu action does.
                    val target = chooseBackupFile(format.fileName(now)) ?: return@clickable
                    scope.launch {
                        busy = true
                        status = try {
                            val text = export(format, now) ?: error(copy("exportFailed"))
                            withContext(Dispatchers.IO) { target.writeText(text) }
                            copy("exported${format.copyKey}")
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (failure: Exception) {
                            failure.message?.takeIf { it.isNotBlank() } ?: copy("exportFailed")
                        }
                        busy = false
                    }
                }.padding(vertical = 6.dp),
            ) {
                Text(copy("export${format.copyKey}Title"), color = MaterialTheme.colorScheme.primary)
                Text(
                    copy("export${format.copyKey}Detail"),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        status?.let {
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** The system Save dialog, with [suggestedName] filled in. Null when the person cancels. */
private fun chooseBackupFile(suggestedName: String): File? {
    val dialog = FileDialog(null as Frame?, suggestedName, FileDialog.SAVE)
    dialog.file = suggestedName
    dialog.isVisible = true
    val name = dialog.file ?: return null
    return File(dialog.directory ?: return null, name)
}
