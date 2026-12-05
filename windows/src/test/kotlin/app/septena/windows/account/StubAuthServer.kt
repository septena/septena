package app.septena.windows.account

import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.charset.StandardCharsets
import java.util.concurrent.atomic.AtomicInteger

/** What the stub answers for one request. */
internal data class StubReply(val status: Int, val body: String)

/**
 * A loopback HTTP stub for the auth routes, so the account layer is tested through the real
 * `SeptenaAuthClient` and `JsonHttp` without a network. It answers one request per connection.
 */
internal class StubAuthServer(
    private val reply: (method: String, path: String, body: String) -> StubReply,
) : AutoCloseable {
    private val server = ServerSocket(0, 16, InetAddress.getLoopbackAddress())
    private val thread = Thread({ loop() }, "stub-auth").apply { isDaemon = true }
    private val requests = mutableListOf<Triple<String, String, String>>()

    val baseUrl: String get() = "http://127.0.0.1:${server.localPort}"
    val callCount = AtomicInteger()

    /** Every request so far, as (method, path, body). */
    @Synchronized
    fun seen(): List<Triple<String, String, String>> = requests.toList()

    @Synchronized
    private fun record(method: String, path: String, body: String) {
        requests += Triple(method, path, body)
        callCount.incrementAndGet()
    }

    fun start(): StubAuthServer {
        thread.start()
        return this
    }

    private fun loop() {
        while (!server.isClosed) {
            val client = try {
                server.accept()
            } catch (_: java.io.IOException) {
                return
            }
            client.use { connection ->
                runCatching { serve(connection.getInputStream().bufferedReader(), connection.getOutputStream()) }
            }
        }
    }

    private fun serve(reader: BufferedReader, output: OutputStream) {
        val requestLine = reader.readLine() ?: return
        val parts = requestLine.split(' ')
        val method = parts.getOrElse(0) { "" }
        val path = parts.getOrElse(1) { "" }
        var length = 0
        while (true) {
            val line = reader.readLine() ?: break
            if (line.isEmpty()) break
            val colon = line.indexOf(':')
            if (colon > 0 && line.substring(0, colon).trim().equals("Content-Length", ignoreCase = true)) {
                length = line.substring(colon + 1).trim().toIntOrNull() ?: 0
            }
        }
        val body = if (length > 0) {
            val buffer = CharArray(length)
            var read = 0
            while (read < length) {
                val count = reader.read(buffer, read, length - read)
                if (count == -1) break
                read += count
            }
            String(buffer, 0, read)
        } else {
            ""
        }
        record(method, path, body)
        val answer = reply(method, path, body)
        val bytes = answer.body.toByteArray(StandardCharsets.UTF_8)
        val head = buildString {
            append("HTTP/1.1 ").append(answer.status).append(' ').append(reason(answer.status)).append("\r\n")
            append("Content-Type: application/json\r\n")
            append("Content-Length: ").append(bytes.size).append("\r\n")
            append("Connection: close\r\n\r\n")
        }
        output.write(head.toByteArray(StandardCharsets.US_ASCII))
        output.write(bytes)
        output.flush()
    }

    override fun close() {
        runCatching { server.close() }
    }

    private fun reason(status: Int): String = when (status) {
        200 -> "OK"
        202 -> "Accepted"
        401 -> "Unauthorized"
        409 -> "Conflict"
        410 -> "Gone"
        500 -> "Internal Server Error"
        else -> "Status"
    }
}

/** A session JSON as `issueSession` answers it. */
internal fun sessionJson(
    userId: String,
    accessToken: String = "access-$userId",
    refreshToken: String = "refresh-$userId",
    expiresIn: Long = 3600,
): String = """{"accessToken":"$accessToken","refreshToken":"$refreshToken","expiresIn":$expiresIn,"userId":"$userId"}"""

/** The first `key` of a JSON object body, or null. Enough for the small request bodies under test. */
internal fun jsonField(body: String, key: String): String? =
    Regex("\"$key\"\\s*:\\s*\"([^\"]*)\"").find(body)?.groupValues?.get(1)
