package app.septena.desktop.platform.linux

import java.awt.Toolkit

/**
 * Names the X11 window class (WM_CLASS) of the app window. Without this, AWT derives the class from the main
 * class (`app-septena-desktop-MainKt`), and the dock cannot match the window to the installed `.desktop`
 * entry, which names `StartupWMClass=Septena` (desktop/packaging/linux/resources/Septena.desktop).
 *
 * The JDK has no public API for the class, so this sets the toolkit's `awtAppClassName` field. That needs
 * `--add-opens=java.desktop/sun.awt.X11=ALL-UNNAMED`, which desktop/build.gradle.kts adds to the app's JVM
 * arguments on Linux. Wayland sessions run the window through XWayland, so the same class applies there.
 * If the field is missing or closed, the window keeps the default class and this logs one line.
 */
internal object LinuxWindowClass {
    /** The class the build passes as `-Dseptena.wmclass`; the same string as `StartupWMClass`. */
    internal fun configured(): String? =
        System.getProperty("septena.wmclass")?.trim()?.takeIf { it.isNotEmpty() }

    /** Call once at startup, before the first window opens. Does nothing off Linux or without the property. */
    fun apply() {
        if (!System.getProperty("os.name").startsWith("Linux", ignoreCase = true)) return
        val wmClass = configured() ?: return
        try {
            val toolkit = Toolkit.getDefaultToolkit()
            if (toolkit.javaClass.name != "sun.awt.X11.XToolkit") return
            val field = toolkit.javaClass.getDeclaredField("awtAppClassName")
            field.isAccessible = true
            field.set(toolkit, wmClass)
        } catch (error: ReflectiveOperationException) {
            System.err.println("Septena could not set the window class to $wmClass: $error")
        } catch (error: RuntimeException) {
            System.err.println("Septena could not set the window class to $wmClass: $error")
        }
    }
}
