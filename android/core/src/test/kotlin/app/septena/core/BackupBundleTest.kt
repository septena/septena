package app.septena.core

import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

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

    /** The registry id [BackupBundle.read] refuses [zip] with. */
    private fun refusal(zip: File): String? =
        (runCatching { BackupBundle.read(zip) }.exceptionOrNull() as? BackupBundle.Failure)?.copyId

    private fun zipOf(vararg files: Pair<String, String>): File = File.createTempFile("bundle", ".zip").apply {
        deleteOnExit()
        ZipOutputStream(outputStream()).use { zip ->
            for ((path, text) in files) {
                zip.putNextEntry(ZipEntry(path))
                zip.write(text.toByteArray())
                zip.closeEntry()
            }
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
            check(refusal(zip) == "zipUnsafePath") { "unsafe path $start: ${refusal(zip)}" }
        }
    }

    fun refusesAWrongCrcOrSize() {
        // Offset 16 is the CRC, 24 the size.
        for (offset in listOf(16, 24)) {
            val zip = patched(offset, byteArrayOf(1, 0, 0, 0))
            check(refusal(zip) == "zipDamaged") { "bad entry at offset $offset: ${refusal(zip)}" }
        }
    }

    /** Every refusal names a string of settings copy `backup_import`, so the apps show it in the user's language. */
    fun refusalsNameRegistryCopy() {
        val broken = File.createTempFile("bundle", ".zip").apply {
            deleteOnExit()
            writeBytes("PK, then no archive".toByteArray())
        }
        val row = """{"attachment_files":[{"id":"../a","taskID":"t1","path":"attachments/a"}]}"""
        val refusals = mapOf(
            "zipDamaged" to listOf(broken, zipOf("septena-tasks.json" to "not json")),
            "noTasksFile" to listOf(zipOf("septena-tasks.md" to "# Tasks")),
            "zipBadRow" to listOf(zipOf("septena-tasks.json" to row, "attachments/a" to "a")),
        )
        val copy = RegistryCatalog.document("settings").fields["copy"] as JsonValue.ObjectValue
        val ids = (copy.fields.getValue("backup_import") as JsonValue.ArrayValue).values
            .map { (it as JsonValue.ObjectValue).fields["id"].stringValue() }
        for ((id, zips) in refusals) {
            check(id in ids) { "$id is not registry copy" }
            for (zip in zips) check(refusal(zip) == id) { "expected $id, got ${refusal(zip)}" }
        }
        check("zipTooLarge" in ids && "zipUnsafePath" in ids)
    }
}
