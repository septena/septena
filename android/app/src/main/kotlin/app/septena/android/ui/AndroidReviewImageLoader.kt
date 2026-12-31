package app.septena.android.ui

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.content.FileProvider
import app.septena.android.AndroidAppGraph
import app.septena.core.ReviewImagePicker
import app.septena.core.generated.RegistryEntityNames
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Loads and caches downsampled Review image previews off the main thread on Android
 * (docs/REVIEW_SPEC.md §2.1, #1915), reusing cached local files when available.
 */
internal object AndroidReviewImageLoader {
    private const val CACHE_ENTRIES = 32
    private const val ATTACHMENT_AUTHORITY_SUFFIX = ".attachments"

    private val cache = LruCache<String, ImageBitmap>(CACHE_ENTRIES)

    suspend fun loadPreview(
        graph: AndroidAppGraph,
        attachmentId: String,
        maxPixel: Int,
    ): ImageBitmap? = withContext(Dispatchers.IO) {
        if (maxPixel <= 0) return@withContext null
        val cacheKey = "$attachmentId@$maxPixel"
        cache.get(cacheKey)?.let { return@withContext it }

        val record = graph.taskStore.record(RegistryEntityNames.ATTACHMENT, attachmentId)
            ?: return@withContext null
        if (record.deletedAt != null) return@withContext null
        if (graph.attachments.isElsewhere(record)) return@withContext null

        val filename = graph.attachments.filename(record)
        val mime = graph.attachments.mimeType(record)
        if (!ReviewImagePicker.isPreviewableImage(mime, filename)) return@withContext null

        val file = runCatching { graph.attachments.openableFile(record) }.getOrNull()
            ?: return@withContext null
        val bitmap = decodeDownsampled(file, maxPixel) ?: return@withContext null
        val imageBitmap = bitmap.asImageBitmap()
        cache.put(cacheKey, imageBitmap)
        imageBitmap
    }

    suspend fun openFullImage(context: Context, graph: AndroidAppGraph, attachmentId: String) {
        val (file, mime) = withContext(Dispatchers.IO) {
            val record = graph.taskStore.record(RegistryEntityNames.ATTACHMENT, attachmentId)
                ?: return@withContext null
            if (record.deletedAt != null) return@withContext null
            val openable = runCatching { graph.attachments.openableFile(record) }.getOrNull()
                ?: return@withContext null
            openable to graph.attachments.mimeType(record)
        } ?: return

        runCatching {
            val uri = FileProvider.getUriForFile(context, context.packageName + ATTACHMENT_AUTHORITY_SUFFIX, file)
            val intent = Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, mime)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            context.startActivity(intent)
        }
    }

    private fun decodeDownsampled(file: File, maxPixel: Int): Bitmap? {
        if (!file.isFile) return null
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        val rawWidth = bounds.outWidth
        val rawHeight = bounds.outHeight
        if (rawWidth <= 0 || rawHeight <= 0) return null

        var sample = 1
        val longest = maxOf(rawWidth, rawHeight)
        while (longest / (sample * 2) >= maxPixel) {
            sample *= 2
        }

        val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
        val decoded = BitmapFactory.decodeFile(file.absolutePath, decodeOpts) ?: return null
        return applyExifOrientation(decoded, file)
    }

    private fun applyExifOrientation(bitmap: Bitmap, file: File): Bitmap {
        val orientation = runCatching {
            ExifInterface(file.absolutePath).getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL,
            )
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)

        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.preScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.preScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                matrix.postRotate(90f)
                matrix.preScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                matrix.postRotate(270f)
                matrix.preScale(-1f, 1f)
            }
            else -> return bitmap
        }
        return runCatching {
            Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
        }.getOrDefault(bitmap)
    }
}
