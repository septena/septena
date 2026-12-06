package app.septena.desktop.platform

import java.io.Closeable
import java.io.IOException
import java.net.StandardProtocolFamily
import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder
import java.net.UnixDomainSocketAddress
import java.nio.ByteBuffer
import java.nio.channels.ServerSocketChannel
import java.nio.channels.SocketChannel
import java.nio.file.Files
import java.nio.file.Path
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow

/**
 * The provider sign-in return (ADR 0047, #1339). The backend sends the browser back to [CALLBACK_URL] with
 * `oidc_code` (redeem it) or `oidc_error`. The URL is on the backend's `return_to` allowlist
 * (backend/src/api/oidc.ts `ALLOWED_APP_CALLBACKS`); the desktop claims the `septena` scheme for the user
 * ([UrlSchemeRegistrar]) and the OS starts the app's launcher with the URL as its argument.
 */
data class AuthCallback(val code: String?, val error: String?) {
    companion object {
        const val SCHEME = "septena"
        const val CALLBACK_URL = "$SCHEME://auth/callback"

        /** The backend's result code (`randomId(32)`, base64url) and its error words. */
        private val CODE = Regex("^[A-Za-z0-9_-]{20,128}$")
        private val ERROR = Regex("^[a-z_]{1,64}$")
        private const val MAX_URL_LENGTH = 1024

        /** The callback in [url], or null for any other URL or a malformed one. */
        fun parse(url: String): AuthCallback? {
            if (url.length > MAX_URL_LENGTH) return null
            val uri = try { URI(url.trim()) } catch (_: URISyntaxException) { return null }
            if (uri.scheme?.lowercase() != SCHEME || uri.host?.lowercase() != "auth" || uri.path != "/callback") return null
            val params = uri.rawQuery.orEmpty().split('&').mapNotNull { pair ->
                val at = pair.indexOf('=')
                if (at <= 0) return@mapNotNull null
                val value = runCatching { URLDecoder.decode(pair.substring(at + 1), Charsets.UTF_8) }.getOrNull()
                    ?: return@mapNotNull null
                pair.substring(0, at) to value
            }.toMap()
            val code = params["oidc_code"]?.takeIf(CODE::matches)
            val error = params["oidc_error"]?.takeIf(ERROR::matches)
            if (code == null && error == null) return null
            return AuthCallback(code, error)
        }

        /** True when [arg] looks like a callback URL, so `main` hands it to the running app. */
        fun isCallbackArgument(arg: String): Boolean = arg.trim().lowercase().startsWith("$SCHEME:")
    }
}

/**
 * Claims the `septena` URL scheme for the current user, pointing at this copy of the app. Each host writes
 * its own registration: Windows a per-user `HKCU\Software\Classes` key, Linux a hidden `.desktop` entry
 * and an `xdg-mime` default. [register] runs before every provider sign-in, so a moved app folder takes
 * the callback again. It needs no administrator rights.
 */
interface UrlSchemeRegistrar {
    fun register()
}

/** The path of the running app's launcher. jpackage sets it; a `gradle run` has none and so no callback. */
internal fun jpackageLauncherPath(): Path? =
    System.getProperty("jpackage.app-path")?.trim()?.takeIf { it.isNotEmpty() }?.let(Path::of)?.takeIf(Files::isRegularFile)

/**
 * One app per user receives the callback. The first window opens a local socket at [path] (in the
 * per-user cache folder); a launch with a callback URL sends the URL there and exits, so the browser's
 * return reaches the window that started the sign-in. Only a URL that [AuthCallback.parse] accepts is
 * passed on, and [callbacks] carries it to the sign-in screen.
 */
class AuthCallbackInbox private constructor(
    private val server: ServerSocketChannel,
    private val path: Path,
) : Closeable {
    private val _callbacks = MutableSharedFlow<AuthCallback>(extraBufferCapacity = 4)
    val callbacks: SharedFlow<AuthCallback> = _callbacks.asSharedFlow()

    private val thread = Thread({ acceptLoop() }, "septena-auth-callback").apply { isDaemon = true }

    private fun acceptLoop() {
        while (server.isOpen) {
            val client = try { server.accept() } catch (_: IOException) { break }
            client.use { channel ->
                val text = try { readLimited(channel) } catch (_: IOException) { null } ?: return@use
                AuthCallback.parse(text)?.let { _callbacks.tryEmit(it) }
            }
        }
    }

    override fun close() {
        runCatching { server.close() }
        runCatching { Files.deleteIfExists(path) }
    }

    companion object {
        private const val SOCKET_NAME = "auth-callback.sock"
        private const val MAX_MESSAGE = 2048

        fun socketPath(paths: DesktopPaths): Path = paths.cacheDirectory().resolve(SOCKET_NAME)

        /**
         * Sends [url] to the app that already runs. True when one took it: this launch then exits. False
         * when none answers: this launch opens the window as usual.
         */
        fun forward(path: Path, url: String): Boolean {
            if (!Files.exists(path)) return false
            return try {
                SocketChannel.open(UnixDomainSocketAddress.of(path)).use { channel ->
                    channel.write(ByteBuffer.wrap(url.trim().take(MAX_MESSAGE).toByteArray(Charsets.UTF_8)))
                }
                true
            } catch (_: IOException) {
                false
            } catch (_: UnsupportedOperationException) {
                false
            }
        }

        /**
         * Opens the inbox at [path]. A socket file that no app answers on is left from a crash and is
         * replaced. Null when another app holds it or the system has no local sockets: provider sign-in then
         * stays hidden in this window.
         */
        fun open(path: Path): AuthCallbackInbox? = try {
            Files.createDirectories(path.parent)
            if (Files.exists(path)) {
                val answered = try {
                    SocketChannel.open(UnixDomainSocketAddress.of(path)).close()
                    true
                } catch (_: IOException) {
                    false
                }
                if (answered) throw IOException("Another Septena window receives the sign-in return")
                Files.deleteIfExists(path)
            }
            val server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)
            try {
                server.bind(UnixDomainSocketAddress.of(path))
            } catch (error: IOException) {
                server.close()
                throw error
            }
            AuthCallbackInbox(server, path).also { it.thread.start() }
        } catch (error: Exception) {
            System.err.println("Septena cannot receive the sign-in return: $error")
            null
        }

        private fun readLimited(channel: SocketChannel): String? {
            val buffer = ByteBuffer.allocate(MAX_MESSAGE + 1)
            while (buffer.hasRemaining() && channel.read(buffer) >= 0) Unit
            if (buffer.position() > MAX_MESSAGE) return null
            return String(buffer.array(), 0, buffer.position(), Charsets.UTF_8)
        }
    }
}
