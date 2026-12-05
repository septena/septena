package app.septena.desktop.platform.linux

import app.septena.desktop.platform.SecretVault
import java.util.Base64
import java.util.concurrent.TimeUnit

class SecretServiceUnavailableException(message: String, cause: Throwable? = null) : IllegalStateException(message, cause)

internal data class ProcessResult(val exitCode: Int, val stdout: String, val stderr: String)

internal fun interface ProcessRunner {
    fun run(command: List<String>, stdin: ByteArray?): ProcessResult
}

internal object SystemProcessRunner : ProcessRunner {
    override fun run(command: List<String>, stdin: ByteArray?): ProcessResult {
        val process = try {
            ProcessBuilder(command).start()
        } catch (error: java.io.IOException) {
            throw SecretServiceUnavailableException("Could not start ${command.first()}: ${error.message}", error)
        }
        try {
            process.outputStream.use { out -> if (stdin != null) out.write(stdin) }
            val stdout = process.inputStream.readBytes().toString(Charsets.UTF_8)
            val stderr = process.errorStream.readBytes().toString(Charsets.UTF_8)
            if (!process.waitFor(30, TimeUnit.SECONDS)) {
                process.destroyForcibly()
                throw SecretServiceUnavailableException("${command.first()} did not answer. Unlock your keyring and try again.")
            }
            return ProcessResult(process.exitValue(), stdout, stderr)
        } finally {
            process.destroy()
        }
    }
}

/**
 * Stores each session in the freedesktop Secret Service (GNOME Keyring, KWallet) through the `secret-tool`
 * CLI from libsecret. The payload goes through stdin, never through the argument list. It never falls back
 * to a plaintext file: with no tool or no unlocked daemon every call throws [SecretServiceUnavailableException].
 */
internal class LibsecretVault(private val runner: ProcessRunner = SystemProcessRunner) : SecretVault {
    override fun read(accountId: String): ByteArray? {
        val result = runner.run(lookupCommand(accountId), null)
        // secret-tool exits 1 with empty stderr when no item matches. Any stderr text is a service error.
        if (result.exitCode == 0) {
            val text = result.stdout.trim()
            if (text.isEmpty()) return null
            return try {
                Base64.getDecoder().decode(text)
            } catch (error: IllegalArgumentException) {
                throw IllegalStateException("The saved session in the keyring is not valid", error)
            }
        }
        if (result.stderr.isBlank()) return null
        throw unavailable("read", result)
    }

    override fun write(accountId: String, payload: ByteArray) {
        val result = runner.run(storeCommand(accountId), Base64.getEncoder().encode(payload))
        if (result.exitCode != 0) throw unavailable("save", result)
    }

    override fun delete(accountId: String) {
        val result = runner.run(clearCommand(accountId), null)
        if (result.exitCode != 0 && result.stderr.isNotBlank()) throw unavailable("delete", result)
    }

    private fun unavailable(action: String, result: ProcessResult) = SecretServiceUnavailableException(
        "Septena could not $action the session in the system keyring. Install libsecret-tools and unlock " +
            "GNOME Keyring or KWallet, then try again. (${result.stderr.trim().ifEmpty { "exit ${result.exitCode}" }})",
    )

    companion object {
        const val SERVICE = "app.septena.desktop"

        private fun attributes(accountId: String) =
            listOf("service", SERVICE, "account", XdgDesktopPaths.accountFolder(accountId))

        fun lookupCommand(accountId: String) = listOf("secret-tool", "lookup") + attributes(accountId)
        fun clearCommand(accountId: String) = listOf("secret-tool", "clear") + attributes(accountId)
        fun storeCommand(accountId: String) =
            listOf("secret-tool", "store", "--label=Septena session") + attributes(accountId)
    }
}
