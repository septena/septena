package app.septena.core

import java.io.ByteArrayOutputStream
import java.io.File

/** Reads `web/test/fixtures/export-bundle.zip`, zipped the way Export zips it. Web and Apple read the same file. */
class BackupBundleTest {
    private val name = "septena-tasks-2026-12-21/attachments/a1-note.txt"

    private val fixture: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "web/test/fixtures/export-bundle.zip") }
        .first(File::isFile)

    /** The fixture with [bytes] written into the central directory record of the attachment. */
    private fun patched(offset: Int, bytes: ByteArray): File {
        val zip = fixture.readBytes()
        // The name is last in the central directory, 46 bytes into its record.
        val start = String(zip, Charsets.ISO_8859_1).lastIndexOf(name) - 46 + offset
        bytes.copyInto(zip, start)
        return File.createTempFile("bundle", ".zip").apply {
            deleteOnExit()
            writeBytes(zip)
        }
    }

    fun readsTheFolderedBundleAndItsAttachments() {
        val bundle = BackupBundle.read(fixture)
        val file = bundle.attachments.single()
        check(listOf(file.id, file.taskId, file.filename, file.contentType) == listOf("a1", "t1", "note.txt", "text/plain"))
        check(file.byteCount == 400L)
        val bytes = ByteArrayOutputStream().also { bundle.copyTo(file, it) }
        check(bytes.toString("UTF-8") == "septena\n".repeat(50))
    }

    fun refusesUnsafePaths() {
        for (start in listOf("../", "/", "\\", "C:")) {
            val zip = patched(46, start.toByteArray())
            check(runCatching { BackupBundle.read(zip) }.isFailure) { "read an unsafe path: $start" }
        }
    }

    fun refusesAWrongCrcOrSize() {
        // Offset 16 is the CRC, 24 the size.
        for (offset in listOf(16, 24)) {
            val zip = patched(offset, byteArrayOf(1, 0, 0, 0))
            check(runCatching { BackupBundle.read(zip) }.isFailure) { "read a bad entry: offset $offset" }
        }
    }
}
