package app.septena.transport

import java.io.File
import java.io.IOException
import java.lang.reflect.InvocationTargetException
import java.net.HttpURLConnection
import java.net.ProtocolException
import java.net.URI
import java.net.URL
import java.nio.charset.Charset
import java.nio.charset.StandardCharsets
import java.time.Duration
import java.util.Optional
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

internal data class HttpResponse(val statusCode: Int, val body: String)

/** Per-client headers and label supplied by the owning app shell. */
data class ClientIdentity(
    val platformId: String,
    val userAgent: String,
    val defaultDeviceName: String,
) {
    init {
        require(platformId.isNotBlank())
        require(userAgent.isNotBlank())
        require(defaultDeviceName.isNotBlank())
    }

    companion object {
        val ANDROID = ClientIdentity("android", "septena-android", "Septena Android")
    }
}

/** One blocking HTTP request on a background executor. Shared by the sync, auth and task backend clients. */
internal object JsonHttp {
    /** `X-Septena-Client`. The version travels in `X-Septena-Version`. */
    const val CLIENT_NAME = "septena-android"

    const val DEFAULT_BASE_URL = "https://api.septena.app"
    private const val CONNECT_TIMEOUT_MS = 15_000
    private const val READ_TIMEOUT_MS = 30_000

    val executor: ExecutorService = Executors.newFixedThreadPool(4) { runnable ->
        Thread(runnable, "septena-http").apply { isDaemon = true }
    }

    suspend fun send(
        baseUrl: String,
        path: String,
        method: String,
        body: String?,
        clientVersion: String,
        bearer: String? = null,
        pool: ExecutorService = executor,
        headers: Map<String, String> = emptyMap(),
        identity: ClientIdentity = ClientIdentity.ANDROID,
    ): HttpResponse = perform(pool) { onOpened ->
        try {
            execute(baseUrl, path, method, clientVersion, bearer, identity, accept = "application/json", onOpened, headers) { connection ->
                if (body != null) {
                    connection.doOutput = true
                    connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    connection.outputStream.use { output ->
                        output.write(body.toByteArray(StandardCharsets.UTF_8))
                    }
                }
                val status = connection.responseCode
                HttpResponse(status, connection.readBody(status))
            }
        } catch (unsupportedMethod: ProtocolException) {
            // Desktop OpenJDK HttpURLConnection rejects PATCH; fall back to JDK 11+ java.net.http.HttpClient
            // via public reflection so Android builds stay free of java.net.http bytecode references.
            sendViaJavaHttpClient(
                baseUrl = baseUrl,
                path = path,
                method = method,
                body = body,
                clientVersion = clientVersion,
                bearer = bearer,
                headers = headers,
                identity = identity,
                originalError = unsupportedMethod,
            )
        }
    }

    /**
     * One request that streams a file up ([upload], sent with [uploadType]) or a
     * successful response down into [download]. The download lands in a
     * temporary file first and replaces [download] only when complete. A failed
     * request returns its body as text, like [send].
     */
    suspend fun transfer(
        baseUrl: String,
        path: String,
        method: String,
        clientVersion: String,
        bearer: String?,
        upload: File? = null,
        uploadType: String? = null,
        download: File? = null,
        pool: ExecutorService = executor,
        identity: ClientIdentity = ClientIdentity.ANDROID,
    ): HttpResponse = perform(pool) { onOpened ->
        execute(baseUrl, path, method, clientVersion, bearer, identity, accept = "*/*", onOpened) { connection ->
            if (upload != null) {
                val length = upload.length()
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(length)
                connection.setRequestProperty("Content-Type", uploadType ?: "application/octet-stream")
                upload.inputStream().use { input -> connection.outputStream.use { input.copyTo(it) } }
            }
            val status = connection.responseCode
            if (download != null && status in 200..299) {
                download.parentFile?.mkdirs()
                val partial = File(download.parentFile, download.name + ".part")
                connection.inputStream.use { input -> partial.outputStream().use { input.copyTo(it) } }
                if (!partial.renameTo(download)) {
                    partial.delete()
                    throw IOException("Could not write ${download.name}")
                }
                HttpResponse(status, "")
            } else {
                HttpResponse(status, connection.readBody(status))
            }
        }
    }

    private suspend fun perform(
        pool: ExecutorService,
        work: ((HttpURLConnection) -> Unit) -> HttpResponse,
    ): HttpResponse = suspendCancellableCoroutine { continuation ->
        val activeConnection = AtomicReference<HttpURLConnection?>(null)
        val request = AtomicReference<Future<*>?>(null)
        val future = pool.submit {
            try {
                val response = work { connection ->
                    activeConnection.set(connection)
                    if (!continuation.isActive) {
                        connection.disconnect()
                        throw java.util.concurrent.CancellationException("HTTP request was cancelled")
                    }
                }
                continuation.resume(response)
            } catch (error: Throwable) {
                continuation.resumeWithException(error)
            } finally {
                activeConnection.set(null)
            }
        }
        request.set(future)
        continuation.invokeOnCancellation {
            activeConnection.getAndSet(null)?.disconnect()
            request.getAndSet(null)?.cancel(true)
        }
    }

    private fun execute(
        baseUrl: String,
        path: String,
        method: String,
        clientVersion: String,
        bearer: String?,
        identity: ClientIdentity,
        accept: String,
        onConnectionOpened: (HttpURLConnection) -> Unit,
        headers: Map<String, String> = emptyMap(),
        exchange: (HttpURLConnection) -> HttpResponse,
    ): HttpResponse {
        val connection = URL(baseUrl.trimEnd('/') + path).openConnection() as HttpURLConnection
        try {
            onConnectionOpened(connection)
            connection.requestMethod = method
            connection.connectTimeout = CONNECT_TIMEOUT_MS
            connection.readTimeout = READ_TIMEOUT_MS
            connection.instanceFollowRedirects = false
            connection.setRequestProperty("Accept", accept)
            connection.setRequestProperty("X-Septena-Client", identity.userAgent)
            connection.setRequestProperty("X-Septena-Version", clientVersion)
            if (bearer != null) connection.setRequestProperty("Authorization", "Bearer $bearer")
            for ((name, value) in headers) connection.setRequestProperty(name, value)
            val response = exchange(connection)
            // Get help sends the id of the last failed request (spec §12). A failed support call is not the failure the sender asks about.
            if (!path.startsWith("/v1/support/")) {
                SupportRequestId.note(response.statusCode, connection.getHeaderField(SupportRequestId.HEADER))
            }
            return response
        } finally {
            connection.disconnect()
        }
    }

    private fun HttpURLConnection.readBody(status: Int): String {
        val stream = if (status in 200..299) inputStream else errorStream
        return stream?.use { it.readBytes().toString(StandardCharsets.UTF_8) }.orEmpty()
    }

    private val javaHttpClient: Any? by lazy {
        runCatching {
            val clientClass = Class.forName("java.net.http.HttpClient")
            val builderClass = Class.forName("java.net.http.HttpClient\$Builder")
            val redirectEnum = Class.forName("java.net.http.HttpClient\$Redirect")
            val builder = clientClass.getMethod("newBuilder").invoke(null)
            val never = java.lang.Enum.valueOf(redirectEnum.asSubclass(Enum::class.java), "NEVER")
            builderClass.getMethod("followRedirects", redirectEnum).invoke(builder, never)
            builderClass.getMethod("connectTimeout", Duration::class.java)
                .invoke(builder, Duration.ofMillis(CONNECT_TIMEOUT_MS.toLong()))
            builderClass.getMethod("build").invoke(builder)
        }.getOrNull()
    }

    private fun sendViaJavaHttpClient(
        baseUrl: String,
        path: String,
        method: String,
        body: String?,
        clientVersion: String,
        bearer: String?,
        headers: Map<String, String>,
        identity: ClientIdentity,
        originalError: ProtocolException,
    ): HttpResponse {
        val client = javaHttpClient ?: throw originalError
        try {
            val clientClass = Class.forName("java.net.http.HttpClient")
            val requestClass = Class.forName("java.net.http.HttpRequest")
            val requestBuilderClass = Class.forName("java.net.http.HttpRequest\$Builder")
            val bodyPublisherClass = Class.forName("java.net.http.HttpRequest\$BodyPublisher")
            val bodyPublishersClass = Class.forName("java.net.http.HttpRequest\$BodyPublishers")
            val responseClass = Class.forName("java.net.http.HttpResponse")
            val bodyHandlerClass = Class.forName("java.net.http.HttpResponse\$BodyHandler")
            val bodyHandlersClass = Class.forName("java.net.http.HttpResponse\$BodyHandlers")
            val httpHeadersClass = Class.forName("java.net.http.HttpHeaders")

            val reqBuilder = requestClass.getMethod("newBuilder", URI::class.java)
                .invoke(null, URI.create(baseUrl.trimEnd('/') + path))
            val publisher = if (body != null) {
                bodyPublishersClass.getMethod("ofString", String::class.java, Charset::class.java)
                    .invoke(null, body, StandardCharsets.UTF_8)
            } else {
                bodyPublishersClass.getMethod("noBody").invoke(null)
            }
            requestBuilderClass.getMethod("method", String::class.java, bodyPublisherClass)
                .invoke(reqBuilder, method, publisher)
            requestBuilderClass.getMethod("timeout", Duration::class.java)
                .invoke(reqBuilder, Duration.ofMillis(READ_TIMEOUT_MS.toLong()))

            val headerMethod = requestBuilderClass.getMethod("header", String::class.java, String::class.java)
            headerMethod.invoke(reqBuilder, "Accept", "application/json")
            headerMethod.invoke(reqBuilder, "X-Septena-Client", identity.userAgent)
            headerMethod.invoke(reqBuilder, "X-Septena-Version", clientVersion)
            if (bearer != null) headerMethod.invoke(reqBuilder, "Authorization", "Bearer $bearer")
            if (body != null) headerMethod.invoke(reqBuilder, "Content-Type", "application/json; charset=utf-8")
            for ((name, value) in headers) headerMethod.invoke(reqBuilder, name, value)

            val request = requestBuilderClass.getMethod("build").invoke(reqBuilder)
            val stringHandler = bodyHandlersClass.getMethod("ofString", Charset::class.java)
                .invoke(null, StandardCharsets.UTF_8)
            val response = clientClass.getMethod("send", requestClass, bodyHandlerClass)
                .invoke(client, request, stringHandler)

            val status = responseClass.getMethod("statusCode").invoke(response) as Int
            val responseBody = responseClass.getMethod("body").invoke(response) as? String ?: ""
            val responseHeaders = responseClass.getMethod("headers").invoke(response)
            val reqId = (httpHeadersClass.getMethod("firstValue", String::class.java)
                .invoke(responseHeaders, SupportRequestId.HEADER) as Optional<*>).orElse(null) as? String
            if (!path.startsWith("/v1/support/")) {
                SupportRequestId.note(status, reqId)
            }
            return HttpResponse(status, responseBody)
        } catch (wrapped: InvocationTargetException) {
            throw wrapped.targetException ?: wrapped
        }
    }
}
