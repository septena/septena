package app.septena.desktop.platform.linux

import app.septena.core.generated.RegistryPlatformIds
import app.septena.desktop.platform.ClientIdentity
import app.septena.desktop.platform.DesktopHost
import app.septena.desktop.platform.jpackageLauncherPath

internal object LinuxDesktopHost {
    fun create(): DesktopHost {
        val paths = XdgDesktopPaths()
        return DesktopHost(
            paths = paths,
            vault = LibsecretVault(),
            identity = ClientIdentity(RegistryPlatformIds.LINUX, "septena-linux", "Septena Linux"),
            system = LinuxSystemBridge(),
            urlScheme = jpackageLauncherPath()?.let { LinuxUrlScheme(it, paths.applicationsRoot) },
        )
    }
}
