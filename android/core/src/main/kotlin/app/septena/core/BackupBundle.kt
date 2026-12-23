package app.septena.core

import app.septena.core.generated.RegistryEntityLimits
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.File
import java.io.OutputStream
import java.text.Normalizer
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipException
import java.util.zip.ZipFile

/** One file of an Export .zip, as the `attachment_files` list describes it. */
data class BackupAttachmentFile(
    val id: String,
    val taskId: String,
    val filename: String,
    val contentType: String,
    val position: Double,
    val createdAt: String?,
    val byteCount: Long,
    internal val entryName: String,
)

/**
 * The Export .zip (`septena-tasks.json` + `attachments/...`, docs/DATA_EXPORT_SPEC.md §3.2),
 * as Apple and web restore it. [read] checks every file before anything is written, so a bad
 * archive restores nothing.
 */
class BackupBundle private constructor(
    private val archive: File,
    val json: String,
    val attachments: List<BackupAttachmentFile>,
) {
    /** Writes one attachment's checked bytes to [target]. */
    fun copyTo(attachment: BackupAttachmentFile, target: OutputStream) {
        readingZip {
            ZipFile(archive).use { zip ->
                val entry = zip.getEntry(attachment.entryName) ?: refuse(DAMAGED)
                copy(zip, entry, RegistryEntityLimits.MAX_ATTACHMENT_BYTES, target)
            }
        }
    }

    /** A refused archive. [copyId] is its registry string in settings copy `backup_import`. */
    class Failure(val copyId: String, cause: Throwable? = null) : Exception(copyId, cause)

    companion object {
        const val MAX_ARCHIVE_BYTES = 2L * 1024 * 1024 * 1024
        private const val MAX_JSON_BYTES = 256L * 1024 * 1024
        private const val MAX_ENTRIES = 20_000
        private const val JSON_NAME = "septena-tasks.json"
        private const val DAMAGED = "zipDamaged"
        private const val UNSAFE_PATH = "zipUnsafePath"
        private const val TOO_LARGE = "zipTooLarge"
        private const val BAD_ROW = "zipBadRow"
        private const val NO_TASKS_FILE = "noTasksFile"
        private val SAFE_ID = Regex("^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$")
        private val DRIVE = Regex("^.:.*")

        /** An id from a file may name a folder on disk, so it may not hold a path. */
        fun isSafeId(id: String): Boolean = SAFE_ID.matches(id)

        fun isZip(head: ByteArray): Boolean = head.size >= 2 && head[0] == 0x50.toByte() && head[1] == 0x4B.toByte()

        private fun isSafePath(path: String): Boolean =
            path.isNotEmpty() && !path.startsWith("/") && !DRIVE.matches(path) && '\\' !in path &&
                '\u0000' !in path && ".." !in path.split('/')

        private fun refuse(copyId: String): Nothing = throw Failure(copyId)

        /** What `java.util.zip` throws on a broken archive, as [DAMAGED]. */
        private inline fun <T> readingZip(body: () -> T): T = try {
            body()
        } catch (e: ZipException) {
            throw Failure(DAMAGED, e)
        } catch (e: EOFException) {
            throw Failure(DAMAGED, e)
        } catch (e: IllegalArgumentException) {
            throw Failure(DAMAGED, e)
        }

        private fun nfc(text: String) = Normalizer.normalize(text, Normalizer.Form.NFC)

        private fun copy(zip: ZipFile, entry: ZipEntry, limit: Long, target: OutputStream) {
            val crc = CRC32()
            var total = 0L
            zip.getInputStream(entry).use { source ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val count = source.read(buffer)
                    if (count < 0) break
                    total += count
                    if (total > limit) refuse(TOO_LARGE)
                    crc.update(buffer, 0, count)
                    target.write(buffer, 0, count)
                }
            }
            if (total != entry.size || crc.value != entry.crc) refuse(DAMAGED)
        }

        /** Throws [Failure] when the archive is unsafe, too large, damaged or not an Export. */
        fun read(archive: File): BackupBundle = readingZip {
            if (archive.length() > MAX_ARCHIVE_BYTES) refuse(TOO_LARGE)
            ZipFile(archive).use { zip ->
                if (zip.size() > MAX_ENTRIES) refuse(TOO_LARGE)
                val entries = HashMap<String, ZipEntry>()
                for (entry in zip.entries()) {
                    if (!isSafePath(entry.name)) refuse(UNSAFE_PATH)
                    if (!entry.isDirectory && entries.put(nfc(entry.name), entry) != null) refuse(DAMAGED)
                }
                // Export puts one folder around the bundle; a re-zipped folder may not.
                val name = entries.keys.singleOrNull {
                    val parts = it.split('/')
                    parts.last() == JSON_NAME && parts.size <= 2 && parts.first() != "__MACOSX"
                } ?: refuse(NO_TASKS_FILE)
                val prefix = name.removeSuffix(JSON_NAME)
                val bytes = ByteArrayOutputStream()
                copy(zip, entries.getValue(name), MAX_JSON_BYTES, bytes)
                val json = bytes.toString("UTF-8")

                val root = runCatching { JsonValue.parse(json) }.getOrNull() as? JsonValue.ObjectValue ?: refuse(DAMAGED)
                val manifest = root.fields["attachment_files"]
                val rows = if (manifest == null) emptyList() else (manifest as? JsonValue.ArrayValue)?.values ?: refuse(BAD_ROW)
                val discard = object : OutputStream() {
                    override fun write(b: Int) = Unit
                    override fun write(b: ByteArray, off: Int, len: Int) = Unit
                }
                val attachments = rows.map { value ->
                    val row = (value as? JsonValue.ObjectValue)?.fields ?: refuse(BAD_ROW)
                    fun text(key: String) = row[key].stringValue()?.takeIf(String::isNotEmpty) ?: refuse(BAD_ROW)
                    val path = text("path")
                    if (!path.startsWith("attachments/") || !isSafePath(path)) refuse(BAD_ROW)
                    val entry = entries[nfc(prefix + path)] ?: refuse(BAD_ROW)
                    val id = text("id")
                    if (!isSafeId(id)) refuse(BAD_ROW)
                    copy(zip, entry, RegistryEntityLimits.MAX_ATTACHMENT_BYTES, discard)
                    BackupAttachmentFile(
                        id = id,
                        taskId = text("taskID"),
                        filename = text("filename"),
                        contentType = text("contentType"),
                        position = when (val position = row["position"]) {
                            is JsonValue.IntegerValue -> position.value.toDouble()
                            is JsonValue.DecimalValue -> position.value.takeIf(Double::isFinite) ?: 0.0
                            else -> 0.0
                        },
                        createdAt = row["createdAt"].stringValue(),
                        byteCount = entry.size,
                        entryName = entry.name,
                    )
                }
                BackupBundle(archive, json, attachments)
            }
        }
    }
}
