package app.septena.desktop.workspace

import app.septena.core.JsonValue
import app.septena.core.SyncChange
import app.septena.core.SyncOperation
import app.septena.core.SyncOperationResult
import app.septena.core.SyncPullPage
import app.septena.core.SyncPushResponse
import app.septena.core.SyncRecord
import app.septena.core.SyncResultStatus
import app.septena.core.SyncTransport
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.transport.SyncAuthenticationException
import app.septena.transport.SyncCredentials
import app.septena.transport.SyncSubscriptionRequiredException
import app.septena.desktop.platform.DesktopPaths
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import org.junit.Assume.assumeTrue
import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path
import java.util.Base64
import java.util.concurrent.atomic.AtomicInteger

/** Account folders under one temp root, named the way every host keeps accounts apart. */
internal class TempPaths(val root: Path = Files.createTempDirectory("septena-workspace-test")) : DesktopPaths {
    override fun accountDirectory(accountId: String): Path =
        root.resolve("accounts").resolve(Base64.getUrlEncoder().withoutPadding().encodeToString(accountId.toByteArray()))
            .also(Files::createDirectories)

    override fun cacheDirectory(): Path = root.resolve("cache")

    /** Removes the whole tree. On Windows this fails while any SQLite handle in it stays open. */
    fun deleteAll() {
        Files.walk(root).use { walk -> walk.sorted(Comparator.reverseOrder()).forEach(Files::delete) }
    }
}

/** Tokens for one fixed account; counts refreshes. */
internal class FakeCredentials(private var token: String? = "token-1") : SyncCredentials {
    val refreshes = AtomicInteger()
    override suspend fun accessToken(): String? = token
    override suspend fun refreshAfterUnauthorized(): String? {
        refreshes.incrementAndGet()
        token = "token-2"
        return token
    }
}

/** A transport that must never be reached. */
internal object UnusedTransport : SyncTransport {
    override suspend fun push(operations: List<SyncOperation>): SyncPushResponse = throw IOException("Not used in this test")
    override suspend fun pull(
        since: Long, limit: Int, includeSettings: Boolean, includeChecklists: Boolean,
        includeTags: Boolean, includeRefs: Boolean, includeDoSessions: Boolean,
    ): SyncPullPage = throw IOException("Not used in this test")
}

/**
 * The backend for one account, in memory. A push applies each client op id once, as the real server does,
 * so a resent operation never makes a second row.
 */
internal class FakeServer : SyncTransport {
    enum class Mode { Online, Offline, Unauthorized, PaymentRequired, LoseAcknowledgement }

    @Volatile var mode = Mode.Online
    /** Set to hold every pull until it completes. */
    @Volatile var pullGate: CompletableDeferred<Unit>? = null
    val pullsEntered = AtomicInteger()
    private val activePulls = AtomicInteger()
    val maxConcurrentPulls = AtomicInteger()

    private val changes = mutableListOf<SyncChange>()
    private val rows = mutableMapOf<Pair<String, String>, SyncRecord>()
    private val applied = mutableMapOf<String, SyncOperationResult>()
    val upsertsApplied = AtomicInteger()

    @Synchronized fun rows(entity: String): List<SyncRecord> = rows.values.filter { it.entity == entity }

    override suspend fun push(operations: List<SyncOperation>): SyncPushResponse {
        failIfNeeded()
        val response = apply(operations)
        if (mode == Mode.LoseAcknowledgement) {
            mode = Mode.Online
            throw IOException("The connection dropped before the answer arrived")
        }
        return response
    }

    @Synchronized private fun apply(operations: List<SyncOperation>): SyncPushResponse {
        val results = operations.map { operation ->
            applied.getOrPut(operation.clientOpId) {
                val upsert = operation as? SyncOperation.Upsert ?: error("The fake server takes upserts only")
                upsertsApplied.incrementAndGet()
                val previous = rows[upsert.entity to upsert.id]
                val revision = (previous?.revision ?: 0L) + 1L
                val record = SyncRecord(upsert.entity, upsert.id, previous?.fields.orEmpty() + upsert.fields, revision)
                rows[upsert.entity to upsert.id] = record
                changes += SyncChange(upsert.entity, record.fields + mapOf(
                    "id" to JsonValue.StringValue(record.id),
                    "rev" to JsonValue.IntegerValue(revision),
                ))
                SyncOperationResult(upsert.clientOpId, SyncResultStatus.APPLIED, revision, changes.size.toLong())
            }
        }
        return SyncPushResponse(changes.size.toLong(), results)
    }

    override suspend fun pull(
        since: Long, limit: Int, includeSettings: Boolean, includeChecklists: Boolean,
        includeTags: Boolean, includeRefs: Boolean, includeDoSessions: Boolean,
    ): SyncPullPage {
        pullsEntered.incrementAndGet()
        val active = activePulls.incrementAndGet()
        maxConcurrentPulls.accumulateAndGet(active) { a, b -> maxOf(a, b) }
        try {
            pullGate?.await()
            failIfNeeded()
            return page(since, limit)
        } finally {
            activePulls.decrementAndGet()
        }
    }

    @Synchronized private fun page(since: Long, limit: Int): SyncPullPage {
        val page = changes.drop(since.toInt()).take(limit)
        val next = since + page.size
        return SyncPullPage(changes = page, nextSince = next, hasMore = next < changes.size)
    }

    private fun failIfNeeded() {
        when (mode) {
            Mode.Offline -> throw IOException("The server cannot be reached")
            Mode.Unauthorized -> throw SyncAuthenticationException()
            Mode.PaymentRequired -> throw SyncSubscriptionRequiredException()
            Mode.Online, Mode.LoseAcknowledgement -> Unit
        }
    }
}

internal fun SyncRecord.title(): String? =
    (fields[RegistryEntityFields.Task.TITLE] as? JsonValue.StringValue)?.value

internal fun taskUpsert(id: String, title: String, clientOpId: String): Pair<SyncRecord, SyncOperation.Upsert> {
    val fields = mapOf(RegistryEntityFields.Task.TITLE to JsonValue.StringValue(title))
    return SyncRecord(RegistryEntityNames.TASK, id, fields) to SyncOperation.Upsert(clientOpId, RegistryEntityNames.TASK, id, fields)
}

internal suspend fun waitUntil(timeoutMs: Long = 10_000, condition: () -> Boolean) {
    withTimeout(timeoutMs) { while (!condition()) delay(10) }
}

/**
 * The sync engine and the task rules call the released Rust core. Its JVM natives ship for Linux and
 * Windows only, so on a Mac (the build machine) these tests skip; CI runs them on Linux and Windows.
 * On Linux and Windows a load failure is a real failure, never a skip.
 */
internal fun assumeCoreNatives() {
    val mac = System.getProperty("os.name").startsWith("Mac", ignoreCase = true)
    if (!mac) return
    val loads = runCatching { com.sun.jna.NativeLibrary.getInstance("septena_core") }.isSuccess
    assumeTrue("No septena_core natives for this Mac", loads)
}
