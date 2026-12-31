package app.septena.desktop

import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import app.septena.core.ReviewImagePicker
import app.septena.core.SyncRecord
import app.septena.core.TaskStore
import app.septena.core.generated.RegistryEntityNames
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.nio.file.Files
import java.nio.file.Path
import javax.imageio.ImageIO
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Loads and caches downsampled Review image previews off the main thread on
 * Windows and Linux (docs/REVIEW_SPEC.md §2.1, #1915), reusing cached local files.
 */
internal object DesktopReviewImageLoader {
    private const val MAX_CACHE_ENTRIES = 32

    private val cache = object : LinkedHashMap<String, ImageBitmap>(MAX_CACHE_ENTRIES + 1, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ImageBitmap>?): Boolean =
            size > MAX_CACHE_ENTRIES
    }

    suspend fun loadPreview(
        store: TaskStore,
        attachmentStore: DesktopTaskAttachmentStore,
        attachmentId: String,
        maxPixel: Int,
    ): ImageBitmap? = withContext(Dispatchers.IO) {
        if (maxPixel <= 0) return@withContext null
        val key = "$attachmentId@$maxPixel"
        synchronized(cache) { cache[key] }?.let { return@withContext it }

        val record = store.record(RegistryEntityNames.ATTACHMENT, attachmentId)
            ?: return@withContext null
        loadPreview(attachmentStore, record, maxPixel)
    }

    suspend fun loadPreview(
        attachmentStore: DesktopTaskAttachmentStore,
        record: SyncRecord,
        maxPixel: Int,
    ): ImageBitmap? = withContext(Dispatchers.IO) {
        if (maxPixel <= 0 || record.deletedAt != null) return@withContext null
        val key = "${record.id}@$maxPixel"
        synchronized(cache) { cache[key] }?.let { return@withContext it }

        val isElsewhere = !attachmentStore.hasLocalCopy(record) && !attachmentStore.isUploaded(record)
        if (isElsewhere) return@withContext null

        val filename = attachmentStore.filename(record)
        val mime = attachmentStore.mimeType(record)
        if (!ReviewImagePicker.isPreviewableImage(mime, filename)) return@withContext null

        val path = runCatching { attachmentStore.openableFile(record) }.getOrNull()
            ?: return@withContext null
        val decoded = decodeDownsampled(path, maxPixel) ?: return@withContext null
        val imageBitmap = decoded.toComposeImageBitmap()
        synchronized(cache) { cache[key] = imageBitmap }
        imageBitmap
    }

    suspend fun openFullImage(
        store: TaskStore,
        attachmentStore: DesktopTaskAttachmentStore,
        attachmentId: String,
    ): Boolean = withContext(Dispatchers.IO) {
        val record = store.record(RegistryEntityNames.ATTACHMENT, attachmentId)
            ?: return@withContext false
        if (record.deletedAt != null) return@withContext false
        val path = runCatching { attachmentStore.openableFile(record) }.getOrNull()
            ?: return@withContext false
        DesktopAwtActions.openFile(path)
    }

    private fun decodeDownsampled(path: Path, maxPixel: Int): BufferedImage? {
        if (!Files.isRegularFile(path)) return null
        val raw = runCatching { ImageIO.read(path.toFile()) }.getOrNull() ?: return null
        val longest = max(raw.width, raw.height)
        if (longest <= 0) return null
        if (longest <= maxPixel) return raw

        val scale = maxPixel.toDouble() / longest.toDouble()
        val width = max(1, (raw.width * scale).roundToInt())
        val height = max(1, (raw.height * scale).roundToInt())
        val target = BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB)
        val g = target.createGraphics()
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR)
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY)
            g.drawImage(raw, 0, 0, width, height, null)
        } finally {
            g.dispose()
        }
        return target
    }
}
