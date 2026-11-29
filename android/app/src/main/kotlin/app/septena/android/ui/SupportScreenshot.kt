package app.septena.android.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import app.septena.transport.SeptenaSupportClient
import app.septena.transport.SupportScreenshot
import java.io.ByteArrayOutputStream
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

// The screenshot on a Contact Support message (docs/SUPPORT_SPEC.md §11.1): a picture of the
// app's own window, taken as the form opens, with no system permission (no MediaProjection).
// The sender keeps it, removes it or picks another image. One image, PNG or JPEG, at most 5 MB.

/** The activity behind a Compose context, or null. */
internal fun Context.findActivity(): Activity? {
    var current: Context? = this
    while (current is ContextWrapper) {
        if (current is Activity) return current
        current = current.baseContext
    }
    return null
}

/**
 * A picture of [activity]'s window as it is now. PixelCopy reads the window's surface, so it
 * holds what the GPU drew; a failed copy falls back to drawing the root view. Null when the
 * window has no size or both ways fail.
 */
internal suspend fun captureWindow(activity: Activity): Bitmap? {
    val window = activity.window ?: return null
    val view = window.decorView
    val width = view.width
    val height = view.height
    if (width <= 0 || height <= 0) return null
    val bitmap = runCatching { Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888) }.getOrNull() ?: return null
    val copied = suspendCancellableCoroutine { continuation ->
        runCatching {
            PixelCopy.request(window, bitmap, { result ->
                if (continuation.isActive) continuation.resume(result == PixelCopy.SUCCESS)
            }, Handler(Looper.getMainLooper()))
        }.onFailure { if (continuation.isActive) continuation.resume(false) }
    }
    if (copied) return bitmap
    return runCatching {
        view.draw(Canvas(bitmap))
        bitmap
    }.getOrNull()
}

/** An image the sender picked (Photo Picker), decoded in software so it can be encoded again. */
internal suspend fun decodePickedImage(context: Context, uri: Uri): Bitmap? = withContext(Dispatchers.IO) {
    runCatching {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            // A camera photo can be very large; this keeps the decode within memory.
            val longest = maxOf(info.size.width, info.size.height)
            if (longest > PICKED_IMAGE_MAX_SIDE) {
                val scale = PICKED_IMAGE_MAX_SIDE.toFloat() / longest
                decoder.setTargetSize(
                    (info.size.width * scale).toInt().coerceAtLeast(1),
                    (info.size.height * scale).toInt().coerceAtLeast(1),
                )
            }
        }
    }.getOrNull()
}

private const val PICKED_IMAGE_MAX_SIDE = 4096

/**
 * The bytes to send: PNG, or JPEG when the PNG is over the limit. Null when the JPEG is over
 * the limit too (the form then shows `screenshotTooLarge`). Encoding again also drops a
 * picked photo's metadata, such as its location.
 */
internal suspend fun encodeScreenshot(bitmap: Bitmap): SupportScreenshot? = withContext(Dispatchers.Default) {
    val limit = SeptenaSupportClient.SCREENSHOT_MAX_BYTES
    val png = ByteArrayOutputStream()
    if (bitmap.compress(Bitmap.CompressFormat.PNG, 100, png) && png.size() in 1..limit) {
        return@withContext SupportScreenshot("image/png", png.toByteArray())
    }
    val jpeg = ByteArrayOutputStream()
    if (bitmap.compress(Bitmap.CompressFormat.JPEG, 85, jpeg) && jpeg.size() in 1..limit) {
        return@withContext SupportScreenshot("image/jpeg", jpeg.toByteArray())
    }
    null
}
