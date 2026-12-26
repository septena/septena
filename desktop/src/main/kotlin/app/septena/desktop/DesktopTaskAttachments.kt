package app.septena.desktop

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.septena.core.BackupAttachmentFile
import app.septena.core.BackupBundle
import app.septena.core.DayClock
import app.septena.core.FileUpsells
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryEntityMutator
import app.septena.core.SyncRecord
import app.septena.core.TaskStore
import app.septena.core.WireTimestamp
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.transport.SeptenaTaskBackendClient
import app.septena.transport.TaskBackendHttpException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import java.net.URLConnection
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.text.NumberFormat
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** A file larger than `RegistryEntityLimits.MAX_ATTACHMENT_BYTES` (25 MB). */
internal class DesktopAttachmentTooLargeException : IOException("Attachment is larger than the limit")

/** View state for one attachment row in the desktop task editor. */
internal data class DesktopAttachmentItem(
    val record: SyncRecord,
    val filename: String,
    val byteCount: Long,
    val mimeType: String,
    val isUploaded: Boolean,
    val hasLocalCopy: Boolean,
    val isPlanRefused: Boolean,
) {
    val isLocalOnly: Boolean get() = hasLocalCopy && !isUploaded
    val isElsewhere: Boolean get() = !hasLocalCopy && !isUploaded
}

/**
 * Desktop task attachment store (`task.attachments`) backed by [RegistryEntityMutator]
 * and [SeptenaTaskBackendClient] (`uploadAttachment` / `downloadAttachment`).
 */
internal class DesktopTaskAttachmentStore(
    private val root: Path,
    private val store: TaskStore,
    private val mutator: RegistryEntityMutator,
    private val clock: DayClock,
    private val backend: SeptenaTaskBackendClient? = null,
) {
    private val uploaded = ConcurrentHashMap.newKeySet<String>()
    private val refused = ConcurrentHashMap.newKeySet<String>()
    private val planRefused = ConcurrentHashMap.newKeySet<String>()

    suspend fun attachments(taskId: String): List<SyncRecord> =
        store.records(RegistryEntityNames.ATTACHMENT)
            .filter {
                it.deletedAt == null &&
                    it.fields[RegistryEntityFields.Attachment.TASK_ID].stringValue() == taskId
            }
            .sortedWith(
                compareBy<SyncRecord> { it.fields[RegistryEntityFields.Attachment.POSITION].numberValue() ?: 0.0 }
                    .thenBy { it.fields[RegistryEntityFields.Attachment.CREATED_AT].stringValue().orEmpty() },
            )

    suspend fun items(taskId: String): List<DesktopAttachmentItem> =
        attachments(taskId).map { record ->
            DesktopAttachmentItem(
                record = record,
                filename = filename(record),
                byteCount = byteCount(record),
                mimeType = mimeType(record),
                isUploaded = isUploaded(record),
                hasLocalCopy = hasLocalCopy(record),
                isPlanRefused = isPlanRefused(record.id),
            )
        }

    /** Copies [sourceFile] into [root] and creates a synced attachment metadata row. */
    suspend fun attachFile(
        taskId: String,
        sourceFile: Path,
        contentType: String? = null,
    ): SyncRecord {
        if (!Files.isRegularFile(sourceFile)) {
            throw IOException("Attachment source file does not exist")
        }
        val size = Files.size(sourceFile)
        if (size > RegistryEntityLimits.MAX_ATTACHMENT_BYTES) {
            throw DesktopAttachmentTooLargeException()
        }
        val name = (sourceFile.fileName?.toString()?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString())
            .take(FILENAME_MAX)
        val detected = contentType?.takeIf { it.isNotBlank() }
            ?: runCatching { Files.probeContentType(sourceFile) }.getOrNull()
            ?: URLConnection.guessContentTypeFromName(name)
            ?: GENERIC_TYPE
        val mime = detected.take(CONTENT_TYPE_MAX)
        val position = attachments(taskId).size.toDouble()
        val record = mutator.create(
            RegistryEntityNames.ATTACHMENT,
            mapOf(
                RegistryEntityFields.Attachment.TASK_ID to JsonValue.StringValue(taskId),
                RegistryEntityFields.Attachment.FILENAME to JsonValue.StringValue(name),
                RegistryEntityFields.Attachment.CONTENT_TYPE to JsonValue.StringValue(mime),
                RegistryEntityFields.Attachment.BYTE_COUNT to JsonValue.IntegerValue(size),
                RegistryEntityFields.Attachment.POSITION to JsonValue.DecimalValue(position),
                RegistryEntityFields.Attachment.CREATED_AT to JsonValue.StringValue(WireTimestamp.format(clock.now())),
            ),
        )
        val target = localFile(record)
        target.parent?.let { Files.createDirectories(it) }
        Files.copy(sourceFile, target, StandardCopyOption.REPLACE_EXISTING)
        return record
    }

    /**
     * Adds one file of an Export .zip under its own id, so a second restore adds nothing.
     * The upload follows the next sync. Returns false when the file is already here.
     */
    suspend fun restore(file: BackupAttachmentFile, taskId: String, bundle: BackupBundle): Boolean {
        val existing = store.record(RegistryEntityNames.ATTACHMENT, file.id)
        if (existing != null) {
            if (existing.deletedAt == null && !hasLocalCopy(existing) && !isUploaded(existing)) writeRestored(existing, file, bundle)
            return false
        }
        val record = mutator.create(
            RegistryEntityNames.ATTACHMENT,
            mapOf(
                RegistryEntityFields.Attachment.TASK_ID to JsonValue.StringValue(taskId),
                RegistryEntityFields.Attachment.FILENAME to JsonValue.StringValue(file.filename.take(FILENAME_MAX)),
                RegistryEntityFields.Attachment.CONTENT_TYPE to JsonValue.StringValue(file.contentType.take(CONTENT_TYPE_MAX)),
                RegistryEntityFields.Attachment.BYTE_COUNT to JsonValue.IntegerValue(file.byteCount),
                RegistryEntityFields.Attachment.POSITION to JsonValue.DecimalValue(file.position),
                RegistryEntityFields.Attachment.CREATED_AT to JsonValue.StringValue(file.createdAt ?: WireTimestamp.format(clock.now())),
            ),
            explicitId = file.id,
        )
        writeRestored(record, file, bundle)
        return true
    }

    private fun writeRestored(record: SyncRecord, file: BackupAttachmentFile, bundle: BackupBundle) {
        val target = localFile(record)
        // A file already there stays as it is; a failed copy leaves nothing behind.
        if (Files.exists(target)) return
        Files.createDirectories(target.parent)
        val part = Files.createTempFile(target.parent, "restore", ".part")
        try {
            Files.newOutputStream(part).use { bundle.copyTo(file, it) }
            Files.move(part, target)
        } finally {
            Files.deleteIfExists(part)
        }
    }

    /** Deletes the attachment metadata row and removes the local cached copy. */
    suspend fun remove(record: SyncRecord): SyncRecord? {
        val deleted = mutator.delete(RegistryEntityNames.ATTACHMENT, record.id)
        deleteLocalCopy(record.id)
        return deleted
    }

    /** Returns the local file path, downloading bytes from the server first when only remote has it. */
    suspend fun openableFile(record: SyncRecord): Path {
        val target = localFile(record)
        if (Files.isRegularFile(target)) return target
        val client = backend ?: throw IOException("Attachment bytes are not on this device")
        target.parent?.let { Files.createDirectories(it) }
        client.downloadAttachment(record.id, target.toFile())
        return target
    }

    /** Downloads (if needed) and writes the attachment bytes to [destination]. */
    suspend fun downloadTo(record: SyncRecord, destination: Path): Path {
        val local = openableFile(record)
        destination.parent?.let { Files.createDirectories(it) }
        Files.copy(local, destination, StandardCopyOption.REPLACE_EXISTING)
        return destination
    }

    /** Clears 402 plan refusals so pending local files retry once the account's plan includes file sync (#1881). */
    fun clearPlanRefused() {
        if (planRefused.isEmpty()) return
        val ids = planRefused.toList()
        planRefused.clear()
        refused.removeAll(ids.toSet())
    }

    /** Uploads pending synced attachment rows whose bytes exist locally and cleans up tombstones. */
    suspend fun afterSync(fileSyncInPlan: Boolean? = null): Boolean {
        if (fileSyncInPlan == true) clearPlanRefused()
        val records = store.records(RegistryEntityNames.ATTACHMENT)
        val (deleted, live) = records.partition { it.deletedAt != null }
        deleted.forEach { deleteLocalCopy(it.id) }
        val client = backend ?: return false
        var landed = false
        for (record in live) {
            if (record.revision == null) continue
            if (record.fields[RegistryEntityFields.Attachment.UPLOADED_AT].stringValue() != null) continue
            if (record.id in uploaded || record.id in refused) continue
            val file = localFile(record)
            if (!Files.isRegularFile(file) || Files.size(file) != byteCount(record)) continue
            try {
                client.uploadAttachment(record.id, file.toFile(), mimeType(record))
                uploaded += record.id
                landed = true
            } catch (error: TaskBackendHttpException) {
                if (error.statusCode == HTTP_PAYMENT_REQUIRED) planRefused += record.id
                // Retry 404 (row not on server yet), 429, and 5xx on the next sync (#1881).
                if (error.statusCode in 400..499 && error.statusCode != HTTP_NOT_FOUND && error.statusCode != HTTP_TOO_MANY_REQUESTS) {
                    refused += record.id
                }
            }
        }
        return landed
    }

    fun filename(record: SyncRecord): String =
        record.fields[RegistryEntityFields.Attachment.FILENAME].stringValue()?.takeIf(String::isNotBlank) ?: record.id

    fun byteCount(record: SyncRecord): Long =
        record.fields[RegistryEntityFields.Attachment.BYTE_COUNT].longValue() ?: 0L

    fun mimeType(record: SyncRecord): String {
        val stored = record.fields[RegistryEntityFields.Attachment.CONTENT_TYPE].stringValue()
        if (stored != null && '/' in stored) return stored
        return URLConnection.guessContentTypeFromName(filename(record)) ?: GENERIC_TYPE
    }

    fun isUploaded(record: SyncRecord): Boolean =
        record.fields[RegistryEntityFields.Attachment.UPLOADED_AT].stringValue() != null || record.id in uploaded

    fun hasLocalCopy(record: SyncRecord): Boolean = Files.isRegularFile(localFile(record))

    fun isPlanRefused(id: String): Boolean = id in planRefused

    fun localFile(record: SyncRecord): Path {
        val safe = filename(record).replace(UNSAFE_CHARACTERS, "_").trimStart('.').ifEmpty { record.id }
        return root.resolve(record.id).resolve(safe)
    }

    fun deleteLocalCopy(id: String) {
        root.resolve(id).toFile().deleteRecursively()
    }

    companion object {
        private const val GENERIC_TYPE = "application/octet-stream"
        private const val HTTP_PAYMENT_REQUIRED = 402
        private const val HTTP_NOT_FOUND = 404
        private const val HTTP_TOO_MANY_REQUESTS = 429
        private val UNSAFE_CHARACTERS = Regex("[/\\\\:\\u0000]")
        private const val FILENAME_MAX = 512
        private const val CONTENT_TYPE_MAX = 200

        fun formatByteCount(bytes: Long, languageTag: String): String {
            val locale = Locale.forLanguageTag(languageTag)
            val formatter = NumberFormat.getNumberInstance(locale).apply { maximumFractionDigits = 1 }
            return when {
                bytes < 1024L -> "${formatter.format(bytes)} B"
                bytes < 1024L * 1024L -> "${formatter.format(bytes / 1024.0)} KB"
                else -> "${formatter.format(bytes / (1024.0 * 1024.0))} MB"
            }
        }
    }
}

private class DesktopAttachmentsCopy(private val languageTag: String) {
    private val controls = (RegistryCatalog.surface(RegistryTaskDetail.ID)?.fields?.get("controls") as? JsonValue.ObjectValue)
        ?.fields.orEmpty()

    fun control(id: String): String {
        val raw = controls[id].stringValue().orEmpty()
        return RegistryCatalog.localizedString(raw, languageTag) ?: raw
    }

    val chooseLabel: String = control(RegistryTaskDetail.Controls.ATTACHMENT_CHOOSE)
    val addAnotherLabel: String = control(RegistryTaskDetail.Controls.ATTACHMENT_ADD_ANOTHER)
    val tooLargeError: String = control(RegistryTaskDetail.Controls.ATTACHMENT_TOO_LARGE)
    val addFailedError: String = control(RegistryTaskDetail.Controls.ATTACHMENT_ADD_FAILED)
    val openFailedError: String = control(RegistryTaskDetail.Controls.ATTACHMENT_OPEN_FAILED)
    val noViewerError: String = control(RegistryTaskDetail.Controls.ATTACHMENT_NO_VIEWER)
    val saveError: String = control(RegistryTaskDetail.Controls.SAVE_ERROR)
    val openLabel: String = RegistryCatalog.actionTitle(RegistryActionIds.TASK_OPEN, languageTag = languageTag).orEmpty()
    val saveLabel: String = settingsCopy("export_formats", "save", languageTag)
    val localOnlyLabel: String = plansText(languageTag, "status", "device")
    val filesSyncingLabel: String = plansText(languageTag, "status", "filesSyncing")

    fun removeLabel(name: String): String =
        control(RegistryTaskDetail.Controls.ATTACHMENT_REMOVE).replace("{name}", name)

    fun countLabel(count: Int): String {
        val attrs = (RegistryCatalog.document("surfaces").fields["taskAttributes"] as? JsonValue.ArrayValue)
            ?.values.orEmpty()
            .filterIsInstance<JsonValue.ObjectValue>()
            .firstOrNull { it.fields["id"].stringValue() == RegistryTaskAttributeIds.ATTACHMENTS }
        val countObj = attrs?.fields?.get("countLabel") as? JsonValue.ObjectValue ?: return count.toString()
        return app.septena.ui.registryPlural(countObj, count, languageTag)
    }
}

/** Task page `attachments` block rendered inside [DesktopTaskEditor]. */
@Composable
internal fun DesktopTaskAttachmentsSection(
    heading: String,
    items: List<DesktopAttachmentItem>,
    languageTag: String,
    enabled: Boolean,
    fileSyncInPlan: Boolean? = null,
    onAttachFile: (suspend (Path) -> Unit)? = null,
    onOpenAttachment: (suspend (DesktopAttachmentItem) -> Boolean)? = null,
    onDownloadAttachment: (suspend (DesktopAttachmentItem, Path) -> Unit)? = null,
    onRemoveAttachment: (suspend (DesktopAttachmentItem) -> Unit)? = null,
    onPickOpenFile: (suspend (String) -> Path?)? = { title ->
        withContext(Dispatchers.IO) { DesktopAwtActions.chooseOpenFile(title) }
    },
    onPickSaveFile: (suspend (String) -> Path?)? = { suggested ->
        withContext(Dispatchers.IO) { DesktopAwtActions.chooseSaveFile(suggested) }
    },
    onOpenPlanUpsell: ((String) -> Unit)? = null,
) {
    val scope = rememberCoroutineScope()
    val copy = remember(languageTag) { DesktopAttachmentsCopy(languageTag) }
    var working by remember { mutableStateOf(false) }
    var localError by remember { mutableStateOf<String?>(null) }
    var upsellId by remember { mutableStateOf<String?>(null) }

    fun mapFailure(failure: Throwable): String? = when (failure) {
        is DesktopAttachmentTooLargeException -> copy.tooLargeError
        is TaskBackendHttpException -> when (failure.statusCode) {
            402 -> {
                upsellId = failure.upsell ?: FILE_ELSEWHERE_UPSELL_ID
                null
            }
            404 -> {
                if (fileSyncInPlan == false) {
                    upsellId = FILE_ELSEWHERE_UPSELL_ID
                    null
                } else {
                    copy.filesSyncingLabel
                }
            }
            else -> copy.openFailedError
        }
        else -> copy.openFailedError
    }

    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(heading, style = MaterialTheme.typography.titleSmall)
            if (items.isNotEmpty()) {
                Text(
                    text = copy.countLabel(items.size),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        items.forEach { item ->
            val rawSize = DesktopTaskAttachmentStore.formatByteCount(item.byteCount, languageTag)
            val meta = if (item.isLocalOnly && (fileSyncInPlan == false || item.isPlanRefused)) {
                "$rawSize · ${copy.localOnlyLabel}"
            } else {
                rawSize
            }
            Surface(
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(enabled = enabled && !working && onOpenAttachment != null) {
                            val opener = onOpenAttachment ?: return@clickable
                            working = true
                            localError = null
                            upsellId = null
                            scope.launch {
                                try {
                                    if (!opener(item)) {
                                        localError = copy.noViewerError
                                    }
                                } catch (cancelled: CancellationException) {
                                    throw cancelled
                                } catch (failure: Exception) {
                                    localError = mapFailure(failure)
                                } finally {
                                    working = false
                                }
                            }
                        }
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = item.filename,
                            style = MaterialTheme.typography.bodySmall,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = meta,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (onOpenAttachment != null) {
                        TextButton(
                            enabled = enabled && !working,
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp),
                            onClick = {
                                working = true
                                localError = null
                                upsellId = null
                                scope.launch {
                                    try {
                                        if (!onOpenAttachment(item)) {
                                            localError = copy.noViewerError
                                        }
                                    } catch (cancelled: CancellationException) {
                                        throw cancelled
                                    } catch (failure: Exception) {
                                        localError = mapFailure(failure)
                                    } finally {
                                        working = false
                                    }
                                }
                            },
                        ) {
                            Text(copy.openLabel)
                        }
                    }
                    if (onDownloadAttachment != null && onPickSaveFile != null) {
                        TextButton(
                            enabled = enabled && !working,
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp),
                            onClick = {
                                working = true
                                localError = null
                                upsellId = null
                                scope.launch {
                                    try {
                                        val dest = onPickSaveFile(item.filename)
                                        if (dest != null) {
                                            onDownloadAttachment(item, dest)
                                        }
                                    } catch (cancelled: CancellationException) {
                                        throw cancelled
                                    } catch (failure: Exception) {
                                        localError = mapFailure(failure)
                                    } finally {
                                        working = false
                                    }
                                }
                            },
                        ) {
                            Text(copy.saveLabel)
                        }
                    }
                    if (enabled && onRemoveAttachment != null) {
                        TextButton(
                            enabled = !working,
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp),
                            onClick = {
                                working = true
                                localError = null
                                scope.launch {
                                    try {
                                        onRemoveAttachment(item)
                                    } catch (cancelled: CancellationException) {
                                        throw cancelled
                                    } catch (_: Exception) {
                                        localError = copy.saveError
                                    } finally {
                                        working = false
                                    }
                                }
                            },
                        ) {
                            Text(
                                text = copy.removeLabel(item.filename),
                                color = MaterialTheme.colorScheme.error,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }

        if (enabled && onAttachFile != null && onPickOpenFile != null) {
            val buttonLabel = if (items.isEmpty()) copy.chooseLabel else copy.addAnotherLabel
            OutlinedButton(
                enabled = !working,
                onClick = {
                    localError = null
                    // A free account adds no file (ADR 0092): the plan notice answers instead.
                    // `fileSyncInPlan` is false only for a signed-in account; local mode keeps device-only files.
                    if (fileSyncInPlan == false) {
                        upsellId = FileUpsells.addFile()
                        return@OutlinedButton
                    }
                    working = true
                    upsellId = null
                    scope.launch {
                        try {
                            val chosen = onPickOpenFile(buttonLabel)
                            if (chosen != null) {
                                onAttachFile(chosen)
                            }
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (failure: Exception) {
                            localError = if (failure is DesktopAttachmentTooLargeException) {
                                copy.tooLargeError
                            } else {
                                copy.addFailedError
                            }
                        } finally {
                            working = false
                        }
                    }
                },
            ) {
                Text(buttonLabel)
            }
        }

        upsellId?.let { id ->
            // The file limit as a plan notice (docs/PREMIUM_LANGUAGE.md), tier from the moment's plan.
            DesktopPlanRegistry.upsell(id, languageTag)?.let { moment ->
                PlanNoticeCard(tier = moment.tier(), title = moment.title, detail = moment.detail) {
                    if (onOpenPlanUpsell != null) {
                        SeePlanButton(moment.tier(), languageTag) { onOpenPlanUpsell(id) }
                    }
                }
            }
        }

        localError?.let { msg ->
            Text(msg, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        }
    }
}

private const val FILE_ELSEWHERE_UPSELL_ID = FileUpsells.FILE_ELSEWHERE
