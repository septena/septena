package app.septena.desktop.platform.linux

import app.septena.desktop.platform.AuthCallback
import app.septena.desktop.platform.UrlSchemeRegistrar
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption

/**
 * Claims `septena://` for the current user: a hidden `.desktop` entry in `$XDG_DATA_HOME/applications`
 * that runs [launcher] with the URL (`%u`), made the default handler with `xdg-mime`. It works the same for
 * the .deb, the .rpm and the portable archive, and each call writes the launcher's current path.
 */
internal class LinuxUrlScheme(
    private val launcher: Path,
    private val applicationsDir: Path,
    private val runner: ProcessRunner = SystemProcessRunner,
) : UrlSchemeRegistrar {
    override fun register() {
        Files.createDirectories(applicationsDir)
        val entry = applicationsDir.resolve(ENTRY_NAME)
        val partial = Files.createTempFile(applicationsDir, "septena-", ".tmp")
        try {
            Files.writeString(partial, desktopEntry(launcher))
            Files.move(partial, entry, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } finally {
            Files.deleteIfExists(partial)
        }
        val result = try {
            runner.run(listOf("xdg-mime", "default", ENTRY_NAME, MIME_TYPE), null)
        } catch (error: SecretServiceUnavailableException) {
            throw IllegalStateException("xdg-mime is not installed. Install xdg-utils to sign in with a provider.", error)
        }
        check(result.exitCode == 0) { "xdg-mime could not register the sign-in return (exit ${result.exitCode})" }
        // Refreshes the desktop's handler cache where the tool exists; xdg-mime above already set the default.
        runCatching { runner.run(listOf("update-desktop-database", applicationsDir.toString()), null) }
    }

    companion object {
        const val ENTRY_NAME = "septena-auth-callback.desktop"
        const val MIME_TYPE = "x-scheme-handler/${AuthCallback.SCHEME}"

        /** The hidden entry. The Exec path is quoted and escaped as the Desktop Entry spec requires. */
        fun desktopEntry(launcher: Path): String {
            val escaped = launcher.toAbsolutePath().toString()
                .replace("\\", "\\\\\\\\").replace("\"", "\\\\\"").replace("`", "\\\\`").replace("$", "\\\\$").replace("%", "%%")
            return listOf(
                "[Desktop Entry]",
                "Type=Application",
                "Name=Septena",
                "Exec=\"$escaped\" %u",
                "NoDisplay=true",
                "Terminal=false",
                "MimeType=$MIME_TYPE;",
                "",
            ).joinToString("\n")
        }
    }
}
