package app.septena.windows.platform.linux

import app.septena.core.generated.RegistryPlatformIds
import app.septena.windows.platform.ClientIdentity
import app.septena.windows.platform.DesktopHost

internal object LinuxDesktopHost {
    fun create(): DesktopHost = DesktopHost(
        paths = XdgDesktopPaths(),
        vault = LibsecretVault(),
        identity = ClientIdentity(RegistryPlatformIds.LINUX, "septena-linux", "Septena Linux"),
        system = LinuxSystemBridge(),
    )
}
