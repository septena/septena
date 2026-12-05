package app.septena.desktop.platform.linux

import app.septena.desktop.platform.SystemBridge
import java.net.URI
import java.net.URISyntaxException

internal class LinuxSystemBridge(private val runner: ProcessRunner = SystemProcessRunner) : SystemBridge {
    override fun openExternalUrl(url: String) {
        val command = openCommand(url)
        val result = try {
            runner.run(command, null)
        } catch (error: SecretServiceUnavailableException) {
            throw IllegalStateException("xdg-open is not installed. Install xdg-utils to open links.", error)
        }
        check(result.exitCode == 0) { "xdg-open could not open the link (exit ${result.exitCode})" }
    }

    companion object {
        fun openCommand(url: String): List<String> {
            val uri = try { URI(url) } catch (error: URISyntaxException) { throw IllegalArgumentException("Not a valid URL", error) }
            require(uri.scheme?.lowercase() in setOf("https", "http") && !uri.host.isNullOrBlank()) { "Only HTTP(S) URLs can be opened" }
            return listOf("xdg-open", uri.toASCIIString())
        }
    }
}
