package app.septena.windows.platform

import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.security.SecureRandom
import java.util.Base64

/**
 * The sign-in callback the browser hands back through the `septena://` URL protocol
 * (`/v1/auth/oidc/<provider>/start` returns to `septena://auth/callback`).
 */
internal data class AuthCallback(val code: String?, val error: String?) {

    companion object {
        const val SCHEME = "septena"
        const val HOST = "auth"
        const val PATH = "/callback"

        /** Null for anything that is not this app's own callback link. */
        fun parse(url: String): AuthCallback? {
            val uri = runCatching { URI(url.trim()) }.getOrNull() ?: return null
            if (!uri.scheme.equals(SCHEME, ignoreCase = true)) return null
            // `septena://auth/callback`: the host names the surface, the path the callback.
            if (!uri.host.equals(HOST, ignoreCase = true)) return null
            if (uri.path.orEmpty().trimEnd('/') != PATH) return null
            val query = uri.rawQuery.orEmpty()
            val params = query.split('&').filter(String::isNotEmpty).mapNotNull { pair ->
                val index = pair.indexOf('=')
                if (index <= 0) return@mapNotNull null
                val name = pair.substring(0, index)
                val value = pair.substring(index + 1)
                name to runCatching { java.net.URLDecoder.decode(value, StandardCharsets.UTF_8.name()) }.getOrDefault(value)
            }.toMap()
            val code = params["oidc_code"]?.takeIf(String::isNotBlank)
            val error = params["oidc_error"]?.takeIf(String::isNotBlank)
            if (code == null && error == null) return null
            return AuthCallback(code, error)
        }
    }
}

/**
 * The running app's callback inbox: a loopback socket the browser's second launch sends its
 * `septena://auth/callback` link to, so one window stays the app.
 *
 * The socket binds to the loopback address only, and a random token in the link file has to match
 * before a link is taken, so another local process cannot hand the app a sign-in code.
 */
internal class CallbackInbox(private val directory: Path) : AutoCloseable {
    private var socket: ServerSocket? = null
    private var thread: Thread? = null

    /**
     * Starts listening. False when another instance already answers, which means this process is a
     * second launch and should hand over and exit.
     */
    fun start(onCallback: (String) -> Unit): Boolean {
        Files.createDirectories(directory)
        if (AuthCallbackForwarder.send(directory, url = null)) return false
        val server = ServerSocket(0, 4, InetAddress.getLoopbackAddress())
        val token = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(24).also(SecureRandom()::nextBytes))
        val file = linkFile(directory)
        val partial = Files.createTempFile(directory, "callback-", ".link")
        Files.write(partial, "$token\n${server.localPort}\n".toByteArray(StandardCharsets.UTF_8))
        Files.move(partial, file, StandardCopyOption.REPLACE_EXISTING)
        socket = server
        thread = Thread({ accept(server, token, onCallback) }, "septena-callback").apply {
            isDaemon = true
            start()
        }
        return true
    }

    private fun accept(server: ServerSocket, token: String, onCallback: (String) -> Unit) {
        while (!server.isClosed) {
            val client = try {
                server.accept()
            } catch (_: java.io.IOException) {
                return
            }
            client.use { connection ->
                connection.soTimeout = READ_TIMEOUT_MS
                val reader = BufferedReader(InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))
                val sentToken = reader.readLine()
                val url = reader.readLine()
                if (sentToken == token && url != null) onCallback(url)
            }
        }
    }

    override fun close() {
        runCatching { socket?.close() }
        socket = null
        runCatching { Files.deleteIfExists(linkFile(directory)) }
        thread?.interrupt()
        thread = null
    }

    private companion object {
        const val READ_TIMEOUT_MS = 5_000
    }
}

/** Hands a callback link from a second launch to the running app. */
internal object AuthCallbackForwarder {

    /**
     * Sends [url] to the running app. A null [url] only asks whether one is there. False when no
     * instance answered, so this process is the app.
     */
    fun send(directory: Path, url: String?): Boolean {
        val lines = runCatching { Files.readAllLines(linkFile(directory), StandardCharsets.UTF_8) }.getOrNull()
        val token = lines?.getOrNull(0)?.takeIf(String::isNotBlank) ?: return false
        val port = lines.getOrNull(1)?.toIntOrNull() ?: return false
        return runCatching {
            Socket(InetAddress.getLoopbackAddress(), port).use { connection ->
                connection.soTimeout = CONNECT_TIMEOUT_MS
                val writer = OutputStreamWriter(connection.getOutputStream(), StandardCharsets.UTF_8)
                writer.write(token)
                writer.write("\n")
                writer.write(url.orEmpty())
                writer.write("\n")
                writer.flush()
                true
            }
        }.getOrDefault(false)
    }

    private const val CONNECT_TIMEOUT_MS = 3_000
}

private fun linkFile(directory: Path): Path = directory.resolve("callback.link")
