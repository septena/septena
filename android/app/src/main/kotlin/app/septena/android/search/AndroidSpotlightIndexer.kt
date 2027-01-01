package app.septena.android.search

import android.content.Context
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.appsearch.app.AppSearchSchema
import androidx.appsearch.app.AppSearchSession
import androidx.appsearch.app.GenericDocument
import androidx.appsearch.app.PutDocumentsRequest
import androidx.appsearch.app.RemoveByDocumentIdRequest
import androidx.appsearch.app.SearchSpec
import androidx.appsearch.app.SetSchemaRequest
import androidx.appsearch.platformstorage.PlatformStorage
import app.septena.android.auth.AppCredentials
import app.septena.android.ui.AndroidDeviceSettings
import app.septena.core.DayClock
import app.septena.core.TaskStore
import app.septena.core.generated.RegistrySettingKeys
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.util.concurrent.ExecutionException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Indexes Septena tasks, projects and areas into Android 12+ AppSearch platform storage
 * (`androidx.appsearch:appsearch-platform-storage`) so the device launcher search can
 * find and open them via `septena://` deep links (docs/SPOTLIGHT_SPEC.md, #1555).
 *
 * All writes run off the main thread and are serialized under [mutex] so a clear on
 * sign-out or toggle-off can never be overtaken by an older reconcile.
 */
class AndroidSpotlightIndexer(
    private val context: Context,
    private val store: TaskStore,
    private val clock: DayClock,
    private val deviceSettings: AndroidDeviceSettings,
    private val credentials: AppCredentials,
    private val scope: CoroutineScope,
) {
    /** AppSearch platform storage is available on Android 12 (API 31) and later. */
    val isSupported: Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

    private val mutex = Mutex()
    private val manifestPrefs by lazy {
        context.getSharedPreferences(MANIFEST_PREFS, Context.MODE_PRIVATE)
    }

    @Volatile private var pendingReconcile: Job? = null
    @Volatile private var session: AppSearchSession? = null
    @Volatile private var schemaConfigured = false
    @Volatile private var lastKnownEnabled: Boolean? = null

    fun isEnabled(): Boolean = deviceSettings.bool(RegistrySettingKeys.SPOTLIGHT_ENABLED)

    /** Debounced reconcile triggered by store / sync changes. */
    fun scheduleReconcile(immediate: Boolean = false) {
        if (!isSupported) return
        pendingReconcile?.cancel()
        pendingReconcile = scope.launch(Dispatchers.IO) {
            if (!immediate) delay(DEBOUNCE_MS)
            runCatching { reconcileNow() }
        }
    }

    /** Reacts to a device setting change; clears immediately if disabled, else reconciles. */
    fun onSettingsChanged() {
        if (!isSupported) return
        scope.launch(Dispatchers.IO) {
            val enabled = isEnabled()
            val previous = lastKnownEnabled
            lastKnownEnabled = enabled
            if (previous != null && enabled == previous) return@launch
            if (enabled) {
                if (previous == false) runCatching { reconcileNow() }
            } else {
                runCatching { clearAllNow() }
            }
        }
    }

    /** Explicit toggle handler from Settings ▸ Connections ▸ System search. */
    fun onEnabledChanged(enabled: Boolean) {
        if (!isSupported) return
        lastKnownEnabled = enabled
        if (enabled) {
            scheduleReconcile(immediate = true)
        } else {
            clearAllAsync()
        }
    }

    /** Empties the entire AppSearch index asynchronously (sign-out, switch, account delete, toggle off). */
    fun clearAllAsync() {
        if (!isSupported) return
        pendingReconcile?.cancel()
        scope.launch(Dispatchers.IO) {
            runCatching { clearAllNow() }
        }
    }

    /** Empties the entire AppSearch index and local manifest synchronously on Dispatchers.IO. */
    suspend fun clearAllNow() = withContext(Dispatchers.IO) {
        if (!isSupported) return@withContext
        pendingReconcile?.cancel()
        mutex.withLock {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val active = openSessionLocked() ?: return@withLock
                val spec = SearchSpec.Builder()
                    .addFilterNamespaces(SpotlightIndexPlanner.NAMESPACE)
                    .build()
                active.removeAsync("", spec).awaitCancellable()
                clearManifest()
            }
        }
    }

    /** Computes and applies the incremental diff between the local store and AppSearch. */
    private suspend fun reconcileNow() = withContext(Dispatchers.IO) {
        if (!isSupported || Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return@withContext
        mutex.withLock {
            val enabled = isEnabled()
            val signedIn = credentials.signedIn.value
            val desired = SpotlightIndexPlanner.buildSnapshot(
                store = store,
                clock = clock,
                enabled = enabled,
                signedIn = signedIn,
            )
            val previous = readManifest()
            if (desired.isEmpty() && previous.isEmpty()) return@withLock

            val active = openSessionLocked() ?: return@withLock
            if (desired.isEmpty()) {
                val spec = SearchSpec.Builder()
                    .addFilterNamespaces(SpotlightIndexPlanner.NAMESPACE)
                    .build()
                active.removeAsync("", spec).awaitCancellable()
                clearManifest()
                return@withLock
            }

            val diff = SpotlightIndexDiff.compute(previous, desired)
            if (diff.isEmpty) return@withLock

            val updatedManifest = previous.toMutableMap()

            if (diff.toRemove.isNotEmpty()) {
                for (batch in diff.toRemove.chunked(BATCH_SIZE)) {
                    val request = RemoveByDocumentIdRequest.Builder(SpotlightIndexPlanner.NAMESPACE)
                        .addIds(batch)
                        .build()
                    active.removeAsync(request).awaitCancellable()
                    for (id in batch) updatedManifest.remove(id)
                }
                writeManifest(updatedManifest)
            }

            if (diff.toUpsert.isNotEmpty()) {
                for (batch in diff.toUpsert.chunked(BATCH_SIZE)) {
                    val docs = batch.map(::toGenericDocument)
                    val request = PutDocumentsRequest.Builder()
                        .addGenericDocuments(docs)
                        .build()
                    active.putAsync(request).awaitCancellable()
                    for (doc in batch) updatedManifest[doc.docId] = doc.fingerprint
                }
                writeManifest(updatedManifest)
            }
        }
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private suspend fun openSessionLocked(): AppSearchSession? {
        val existing = session
        if (existing != null && schemaConfigured) return existing
        val created = existing ?: PlatformStorage.createSearchSessionAsync(
            PlatformStorage.SearchContext.Builder(context.applicationContext, DATABASE_NAME).build(),
        ).awaitCancellable().also { session = it }

        if (!schemaConfigured) {
            val request = SetSchemaRequest.Builder()
                .addSchemas(taskSchema(), projectSchema(), areaSchema())
                .setSchemaTypeDisplayedBySystem(SpotlightIndexPlanner.SCHEMA_TASK, true)
                .setSchemaTypeDisplayedBySystem(SpotlightIndexPlanner.SCHEMA_PROJECT, true)
                .setSchemaTypeDisplayedBySystem(SpotlightIndexPlanner.SCHEMA_AREA, true)
                .setForceOverride(true)
                .build()
            created.setSchemaAsync(request).awaitCancellable()
            schemaConfigured = true
        }
        return created
    }

    private fun readManifest(): Map<String, String> =
        manifestPrefs.all.entries.mapNotNull { (key, value) ->
            (value as? String)?.let { key to it }
        }.toMap()

    private fun writeManifest(entries: Map<String, String>) {
        val editor = manifestPrefs.edit().clear()
        for ((key, value) in entries) editor.putString(key, value)
        editor.commit()
    }

    private fun clearManifest() {
        manifestPrefs.edit().clear().commit()
    }

    companion object {
        private const val DATABASE_NAME = "septena_tasks"
        private const val MANIFEST_PREFS = "septena-spotlight-manifest"
        private const val DEBOUNCE_MS = 1_500L
        private const val BATCH_SIZE = 200

        private fun prefixStringProperty(
            name: String,
            repeated: Boolean = false,
        ): AppSearchSchema.StringPropertyConfig =
            AppSearchSchema.StringPropertyConfig.Builder(name)
                .setCardinality(
                    if (repeated) AppSearchSchema.PropertyConfig.CARDINALITY_REPEATED
                    else AppSearchSchema.PropertyConfig.CARDINALITY_OPTIONAL,
                )
                .setIndexingType(AppSearchSchema.StringPropertyConfig.INDEXING_TYPE_PREFIXES)
                .setTokenizerType(AppSearchSchema.StringPropertyConfig.TOKENIZER_TYPE_PLAIN)
                .build()

        private fun unindexedStringProperty(name: String): AppSearchSchema.StringPropertyConfig =
            AppSearchSchema.StringPropertyConfig.Builder(name)
                .setCardinality(AppSearchSchema.PropertyConfig.CARDINALITY_OPTIONAL)
                .setIndexingType(AppSearchSchema.StringPropertyConfig.INDEXING_TYPE_NONE)
                .build()

        private fun exactStringProperty(name: String): AppSearchSchema.StringPropertyConfig =
            AppSearchSchema.StringPropertyConfig.Builder(name)
                .setCardinality(AppSearchSchema.PropertyConfig.CARDINALITY_OPTIONAL)
                .setIndexingType(AppSearchSchema.StringPropertyConfig.INDEXING_TYPE_EXACT_TERMS)
                .setTokenizerType(AppSearchSchema.StringPropertyConfig.TOKENIZER_TYPE_PLAIN)
                .build()

        internal fun taskSchema(): AppSearchSchema =
            AppSearchSchema.Builder(SpotlightIndexPlanner.SCHEMA_TASK)
                .addProperty(prefixStringProperty("name"))
                .addProperty(prefixStringProperty("description"))
                .addProperty(prefixStringProperty("notes"))
                .addProperty(prefixStringProperty("checklist", repeated = true))
                .addProperty(prefixStringProperty("tags", repeated = true))
                .addProperty(prefixStringProperty("projectName"))
                .addProperty(prefixStringProperty("areaName"))
                .addProperty(exactStringProperty("status"))
                .addProperty(unindexedStringProperty("url"))
                .build()

        internal fun projectSchema(): AppSearchSchema =
            AppSearchSchema.Builder(SpotlightIndexPlanner.SCHEMA_PROJECT)
                .addProperty(prefixStringProperty("name"))
                .addProperty(prefixStringProperty("areaName"))
                .addProperty(unindexedStringProperty("url"))
                .build()

        internal fun areaSchema(): AppSearchSchema =
            AppSearchSchema.Builder(SpotlightIndexPlanner.SCHEMA_AREA)
                .addProperty(prefixStringProperty("name"))
                .addProperty(unindexedStringProperty("url"))
                .build()

        internal fun toGenericDocument(doc: SpotlightDocument): GenericDocument {
            val builder = GenericDocument.Builder<GenericDocument.Builder<*>>(
                SpotlightIndexPlanner.NAMESPACE,
                doc.docId,
                doc.schemaType,
            )
                .setCreationTimestampMillis(doc.creationTimestampMillis)
                .setScore(doc.score)
                .setTtlMillis(0L)
                .setPropertyString("name", doc.name)
                .setPropertyString("url", doc.url)

            when (doc) {
                is SpotlightDocument.Task -> {
                    if (doc.description.isNotEmpty()) builder.setPropertyString("description", doc.description)
                    if (doc.notes.isNotEmpty()) builder.setPropertyString("notes", doc.notes)
                    if (doc.checklist.isNotEmpty()) builder.setPropertyString("checklist", *doc.checklist.toTypedArray())
                    if (doc.tags.isNotEmpty()) builder.setPropertyString("tags", *doc.tags.toTypedArray())
                    doc.projectName?.let { builder.setPropertyString("projectName", it) }
                    doc.areaName?.let { builder.setPropertyString("areaName", it) }
                    builder.setPropertyString("status", doc.status)
                }
                is SpotlightDocument.Project -> {
                    doc.areaName?.let { builder.setPropertyString("areaName", it) }
                }
                is SpotlightDocument.Area -> Unit
            }
            return builder.build()
        }
    }
}

private suspend fun <T> ListenableFuture<T>.awaitCancellable(): T = suspendCancellableCoroutine { cont ->
    addListener(
        {
            try {
                cont.resume(get())
            } catch (e: ExecutionException) {
                cont.resumeWithException(e.cause ?: e)
            } catch (t: Throwable) {
                cont.resumeWithException(t)
            }
        },
        Runnable::run,
    )
    cont.invokeOnCancellation { cancel(false) }
}
