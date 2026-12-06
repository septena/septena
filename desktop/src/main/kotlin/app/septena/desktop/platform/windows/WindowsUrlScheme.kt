package app.septena.desktop.platform.windows

import app.septena.desktop.platform.AuthCallback
import app.septena.desktop.platform.UrlSchemeRegistrar
import com.sun.jna.platform.win32.Advapi32Util
import com.sun.jna.platform.win32.WinReg
import java.nio.file.Path

/**
 * Claims `septena://` for the current user (`HKCU\Software\Classes\septena`), so the browser's sign-in
 * return starts [launcher] with the URL. Per-user keys need no administrator rights, and each call writes
 * the launcher's current path, so a moved app folder still receives the return.
 */
internal class WindowsUrlScheme(private val launcher: Path) : UrlSchemeRegistrar {
    override fun register() {
        val root = WinReg.HKEY_CURRENT_USER
        val key = "Software\\Classes\\${AuthCallback.SCHEME}"
        val command = "$key\\shell\\open\\command"
        Advapi32Util.registryCreateKey(root, "Software\\Classes", AuthCallback.SCHEME)
        Advapi32Util.registrySetStringValue(root, key, "", "URL:Septena")
        Advapi32Util.registrySetStringValue(root, key, "URL Protocol", "")
        Advapi32Util.registryCreateKey(root, key, "shell\\open\\command")
        Advapi32Util.registrySetStringValue(root, command, "", commandLine(launcher))
    }

    companion object {
        /** The open command: the quoted launcher, then the quoted URL (`%1`). */
        fun commandLine(launcher: Path): String = "\"${launcher.toAbsolutePath()}\" \"%1\""
    }
}
