package app.septena.desktop.platform.linux

import app.septena.desktop.platform.DesktopPaths
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.PosixFilePermissions
import java.security.MessageDigest

/** XDG Base Directory layout. Relative or empty XDG values are ignored, as the XDG spec requires. */
internal class XdgDesktopPaths(env: Map<String, String> = System.getenv(), home: String = System.getProperty("user.home")) : DesktopPaths {
    val dataRoot: Path = resolve(env, "XDG_DATA_HOME", home, ".local/share").resolve("septena")
    val cacheRoot: Path = resolve(env, "XDG_CACHE_HOME", home, ".cache").resolve("septena")
    val configRoot: Path = resolve(env, "XDG_CONFIG_HOME", home, ".config").resolve("septena")
    val stateRoot: Path = resolve(env, "XDG_STATE_HOME", home, ".local/state").resolve("septena")
    /** Where per-user `.desktop` entries live (the URL handler for the sign-in return). */
    val applicationsRoot: Path = resolve(env, "XDG_DATA_HOME", home, ".local/share").resolve("applications")

    override fun accountDirectory(accountId: String): Path =
        privateDirectory(dataRoot.resolve("accounts").resolve(accountFolder(accountId)), dataRoot)

    override fun cacheDirectory(): Path = privateDirectory(cacheRoot, cacheRoot)

    companion object {
        fun accountFolder(accountId: String): String {
            require(accountId.isNotBlank()) { "Account ID must not be blank" }
            return MessageDigest.getInstance("SHA-256").digest(accountId.toByteArray(Charsets.UTF_8))
                .joinToString("") { "%02x".format(it) }
        }

        private fun resolve(env: Map<String, String>, name: String, home: String, fallback: String): Path {
            val configured = env[name]?.takeIf(String::isNotBlank)?.let(Path::of)?.takeIf(Path::isAbsolute)
            if (configured != null) return configured
            require(home.isNotBlank()) { "Neither $name nor the home directory is set" }
            return Path.of(home).resolve(fallback)
        }

        /** Creates [dir] and every missing parent below [root] (and [root] itself) with mode 0700. */
        private fun privateDirectory(dir: Path, root: Path): Path {
            val mode = PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------"))
            Files.createDirectories(root.parent)
            var current = root
            if (!Files.isDirectory(current)) Files.createDirectory(current, mode)
            Files.setPosixFilePermissions(current, PosixFilePermissions.fromString("rwx------"))
            for (part in root.relativize(dir)) {
                if (part.toString().isEmpty()) continue
                current = current.resolve(part)
                if (!Files.isDirectory(current)) Files.createDirectory(current, mode)
                Files.setPosixFilePermissions(current, PosixFilePermissions.fromString("rwx------"))
            }
            return dir
        }
    }
}
