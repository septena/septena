package app.septena.desktop.workspace

import app.septena.desktop.platform.DesktopPaths
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption

/**
 * The accounts whose data this device still has to remove, on disk (#1534). Delete Account marks the
 * account here before it removes anything. A launch that finds a mark finishes the removal, so an app
 * that stops half way never leaves a deleted account's tasks behind. While an account is marked, no
 * sign-in is stored for it ([app.septena.desktop.account.AccountSession.adopt]). Android keeps the same
 * mark in `AccountWipe`.
 *
 * One small text file in the host's cache folder, one account id per line. Every change reads the file
 * and writes it back under one lock, through a temporary file and a move, so a crash leaves the old or
 * the new list and never half of one.
 */
class PendingWipes(private val paths: DesktopPaths) {
    private val file: Path get() = paths.cacheDirectory().resolve(FILE_NAME)

    fun ids(): Set<String> = synchronized(LOCK) { read() }

    operator fun contains(accountId: String): Boolean = accountId in ids()

    fun add(accountId: String) = synchronized(LOCK) {
        require(accountId.isNotBlank() && accountId.none { it.isWhitespace() }) { "Account ID must be one token" }
        write(read() + accountId)
    }

    fun remove(accountId: String) = synchronized(LOCK) {
        val current = read()
        if (accountId in current) write(current - accountId)
    }

    private fun read(): Set<String> {
        val path = file
        if (Files.notExists(path)) return emptySet()
        return Files.readAllLines(path, Charsets.UTF_8).map(String::trim).filter(String::isNotEmpty).toSet()
    }

    private fun write(ids: Set<String>) {
        val path = file
        if (ids.isEmpty()) {
            Files.deleteIfExists(path)
            return
        }
        Files.createDirectories(path.parent)
        val temporary = path.resolveSibling("$FILE_NAME.tmp")
        Files.write(
            temporary,
            ids.sorted().joinToString("\n", postfix = "\n").toByteArray(Charsets.UTF_8),
            StandardOpenOption.CREATE,
            StandardOpenOption.TRUNCATE_EXISTING,
            StandardOpenOption.WRITE,
            StandardOpenOption.SYNC,
        )
        Files.move(temporary, path, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    }

    private companion object {
        const val FILE_NAME = "pending-account-wipe"
        val LOCK = Any()
    }
}
