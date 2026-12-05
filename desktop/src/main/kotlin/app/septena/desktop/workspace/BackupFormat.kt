package app.septena.desktop.workspace

import app.septena.core.TaskExportCodec
import app.septena.store.SqlDelightTaskStore
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * The backup files the desktop writes: the three Android writes (`ExportSection`), from the shared
 * [TaskExportCodec]. [copyKey] is the prefix of the title, detail and success lines in settings.json
 * `copy.export_formats`.
 */
enum class BackupFormat(val extension: String, val copyKey: String) {
    Json("json", "Json"),
    Markdown("md", "Markdown"),
    Csv("csv", "Csv");

    /** The file's text, from [store] at [now], for the app at [appVersion]. */
    suspend fun write(store: SqlDelightTaskStore, now: Instant, appVersion: String): String = when (this) {
        Json -> TaskExportCodec.exportJson(store, now, appVersion = appVersion, statDays = store.statDays())
        Markdown -> TaskExportCodec.exportMarkdown(store)
        Csv -> TaskExportCodec.exportCsv(store)
    }

    /** The suggested file name, as Android's: `septena-tasks-<UTC date>.<extension>`. */
    fun fileName(now: Instant): String = "septena-tasks-${LocalDate.ofInstant(now, ZoneOffset.UTC)}.$extension"
}
