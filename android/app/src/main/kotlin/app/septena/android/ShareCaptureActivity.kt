package app.septena.android

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Surface
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import app.septena.android.ui.PlanSettingsModel
import app.septena.android.ui.SeptenaAndroidTheme
import app.septena.android.ui.ShareCaptureScreen
import app.septena.android.ui.TaskHomeNavigationItem
import app.septena.android.ui.loadPlaceNavigationItems
import app.septena.android.widgets.SeptenaWidgetIntents
import app.septena.core.JsonValue
import app.septena.core.TaskAddedVia
import app.septena.core.TaskRefOther
import app.septena.core.generated.RegistryEntityEnums
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class ShareCaptureActivity : ComponentActivity() {
    private val graph by lazy { (application as SeptenaAndroidApp).graph }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val incoming = intent
        val streamUris = extractStreamUris(incoming)
        val initialSyncDraft = if (streamUris.isEmpty()) buildDraft(incoming, emptyList()) else null

        setContent {
            SeptenaAndroidTheme(graph.appearance) {
                Surface(modifier = androidx.compose.ui.Modifier.safeDrawingPadding()) {
                    val signedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
                    val plans = remember(graph) { PlanSettingsModel(graph) }
                    val today = remember(graph) { graph.clock.today(graph.clock.now()) }
                    var draft by remember { mutableStateOf(initialSyncDraft) }
                    var areas by remember { mutableStateOf<List<TaskHomeNavigationItem>>(emptyList()) }
                    var projects by remember { mutableStateOf<List<TaskHomeNavigationItem>>(emptyList()) }
                    var existing by remember { mutableStateOf<List<TaskRefOther>>(emptyList()) }
                    var saving by remember { mutableStateOf(false) }
                    var saveFailed by remember { mutableStateOf(false) }

                    LaunchedEffect(graph, signedIn) {
                        plans.refresh(signedIn)
                    }

                    LaunchedEffect(Unit) {
                        val resolvedDraft = initialSyncDraft ?: withContext(Dispatchers.IO) {
                            buildDraft(incoming, streamUris.map(::inspectStream))
                        }
                        draft = resolvedDraft
                        val (loadedPlaces, loadedExisting) = withContext(Dispatchers.IO) {
                            val places = runCatching { loadPlaceNavigationItems(graph.taskStore) }
                                .getOrDefault(emptyList<TaskHomeNavigationItem>() to emptyList())
                            val matches = runCatching {
                                graph.taskRefLookup.openTasksFor(resolvedDraft.lookupText, MAX_EXISTING)
                            }.getOrDefault(emptyList())
                            places to matches
                        }
                        areas = loadedPlaces.first
                        projects = loadedPlaces.second
                        existing = loadedExisting
                    }

                    ShareCaptureScreen(
                        graph = graph,
                        initialDraft = draft,
                        today = today,
                        areas = areas,
                        projects = projects,
                        attachmentsBlockedByPlan = plans.addsNoFiles,
                        existing = existing,
                        onOpenExisting = { taskId ->
                            startActivity(
                                Intent(this@ShareCaptureActivity, MainActivity::class.java)
                                    .putExtra(SeptenaWidgetIntents.EXTRA_TASK_ID, taskId)
                                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
                            )
                            finish()
                        },
                        saving = saving,
                        saveFailed = saveFailed,
                        onCancel = { finish() },
                        onSave = { submitted ->
                            if (!saving) {
                                saving = true
                                saveFailed = false
                                val attachmentsToSave = ShareCaptureParser.attachmentsToSave(
                                    addsNoFiles = plans.addsNoFiles,
                                    acceptedAttachments = submitted.acceptedAttachments,
                                )
                                lifecycleScope.launch {
                                    runCatching {
                                        withContext(Dispatchers.IO) {
                                            val task = graph.taskMutator.create(
                                                title = submitted.title,
                                                area = if (submitted.projectId == null) submitted.areaId else null,
                                                project = submitted.projectId,
                                                today = false,
                                                notes = submitted.notes.ifBlank { null },
                                                source = SHARE_SOURCE,
                                                addedVia = TaskAddedVia.SHARE,
                                            )
                                            submitted.whenDay?.let { day ->
                                                runCatching { graph.taskMutator.setWhen(task.id, day) }
                                            }
                                            submitted.reference?.let { ref ->
                                                // The task is saved: a link that is no reference does not undo it.
                                                runCatching {
                                                    graph.taskRefMutator.add(
                                                        taskId = task.id,
                                                        input = ref.url,
                                                        role = RegistryEntityEnums.TaskRefRole.FROM,
                                                        snapshot = mapOf("title" to JsonValue.StringValue(ref.title)),
                                                    )
                                                }
                                            }
                                            attachmentsToSave.forEach { attachment ->
                                                // Never lose the saved task if one shared file cannot be read or exceeds limits.
                                                runCatching {
                                                    graph.attachments.add(task.id, Uri.parse(attachment.uriString))
                                                }
                                            }
                                        }
                                    }.onSuccess {
                                        graph.sync.noteLocalChange()
                                        graph.sync.requestSync()
                                        finish()
                                    }.onFailure {
                                        saving = false
                                        saveFailed = true
                                    }
                                }
                            }
                        },
                    )
                }
            }
        }
    }

    private fun buildDraft(incoming: Intent, attachments: List<ShareAttachmentCandidate>): ShareCaptureDraft =
        ShareCaptureParser.parse(
            ShareCaptureInput(
                text = extractSharedText(incoming).takeIf(String::isNotEmpty),
                subject = incoming.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString(),
                extraTitle = incoming.getCharSequenceExtra(Intent.EXTRA_TITLE)?.toString(),
                dataUrl = incoming.data?.toString(),
                attachments = attachments,
            ),
        )

    private fun inspectStream(uri: Uri): ShareAttachmentCandidate {
        var displayName: String? = null
        var byteCount: Long? = null
        runCatching {
            contentResolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
                null,
                null,
                null,
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (nameIndex >= 0) {
                        displayName = cursor.getString(nameIndex)?.takeIf(String::isNotBlank)
                    }
                    val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                        val size = cursor.getLong(sizeIndex)
                        if (size >= 0L) byteCount = size
                    }
                }
            }
        }
        val filename = displayName
            ?: uri.lastPathSegment?.substringAfterLast('/')?.takeIf(String::isNotBlank)
            ?: UUID.randomUUID().toString()
        val contentType = runCatching { contentResolver.getType(uri) }.getOrNull()
        return ShareAttachmentCandidate(
            uriString = uri.toString(),
            filename = filename,
            contentType = contentType,
            byteCount = byteCount,
        )
    }

    private fun extractStreamUris(incoming: Intent): List<Uri> {
        val uris = mutableListOf<Uri>()
        when (incoming.action) {
            Intent.ACTION_SEND -> {
                parcelableExtraUri(incoming, Intent.EXTRA_STREAM)?.let(uris::add)
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                parcelableArrayListExtraUris(incoming, Intent.EXTRA_STREAM).let(uris::addAll)
            }
        }
        if (uris.isEmpty()) {
            val clip = incoming.clipData
            if (clip != null) {
                for (i in 0 until clip.itemCount) {
                    clip.getItemAt(i)?.uri?.let(uris::add)
                }
            }
        }
        return uris.distinctBy(Uri::toString)
    }

    private fun parcelableExtraUri(incoming: Intent, key: String): Uri? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            incoming.getParcelableExtra(key, Uri::class.java)
        } else {
            @Suppress("DEPRECATION")
            incoming.getParcelableExtra(key)
        }

    private fun parcelableArrayListExtraUris(incoming: Intent, key: String): List<Uri> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            incoming.getParcelableArrayListExtra(key, Uri::class.java).orEmpty()
        } else {
            @Suppress("DEPRECATION")
            incoming.getParcelableArrayListExtra<Uri>(key).orEmpty()
        }

    internal companion object {
        private const val MAX_EXISTING = 3
        private const val SHARE_SOURCE = "share_extension"

        /** Reads text from `ACTION_PROCESS_TEXT`, `ACTION_SEND`, or `ACTION_SEND_MULTIPLE`. */
        internal fun extractSharedText(incoming: Intent): String {
            val single = incoming.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)
                ?: incoming.getCharSequenceExtra(Intent.EXTRA_TEXT)
            if (single != null) return single.toString().trim()
            val multiple = incoming.getCharSequenceArrayListExtra(Intent.EXTRA_TEXT)
            return multiple?.map { it.toString().trim() }
                ?.filter(String::isNotEmpty)
                ?.joinToString("\n")
                .orEmpty()
        }
    }
}
