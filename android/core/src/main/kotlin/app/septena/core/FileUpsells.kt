package app.septena.core

/**
 * The plan notice a free account sees where it would add a file (ADR 0092 §1): a free
 * account (plan limit `attachmentsGB` 0) adds no file, and files already on the account
 * stay readable. Local mode (no account) keeps device-only files and sees no notice.
 */
object FileUpsells {
    /** The add-file moment (`plans.json` upsell `file_sync`). */
    const val FILE_SYNC = "file_sync"

    /** A file that is on another device (`plans.json` upsell `file_elsewhere`). */
    const val FILE_ELSEWHERE = "file_elsewhere"

    /** The upsell for the add-file control: `file_sync`, or `file_elsewhere` while the registry has no `file_sync`. */
    fun addFile(): String = if (hasUpsell(FILE_SYNC)) FILE_SYNC else FILE_ELSEWHERE

    private fun hasUpsell(id: String): Boolean =
        ((RegistryCatalog.document("plans").fields["upsells"] as? JsonValue.ArrayValue)?.values.orEmpty())
            .any { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id }
}
