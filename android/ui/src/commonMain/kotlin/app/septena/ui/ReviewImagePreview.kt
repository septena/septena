package app.septena.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.septena.core.ReviewImagePicker
import app.septena.core.generated.RegistryReviewPreview

/**
 * UI model for the attached image preview above Accept on a Finished work row
 * or task page (docs/REVIEW_SPEC.md §2.1, #1915).
 */
data class ReviewImagePreviewModel(
    val attachmentId: String,
    val filename: String,
    val contentType: String,
    val extraCount: Int = 0,
    val isElsewhere: Boolean = false,
    val accessibilityLabel: String,
)

private enum class ReviewPreviewLoadState { Loading, Loaded, Fallback }

/**
 * Portable attached-image preview shared by Android and Desktop (Windows / Linux).
 *
 * - Fits full row width with a fixed maximum height from `RegistryReviewPreview.MAX_HEIGHT`,
 *   using `ContentScale.Fit` (no cropping).
 * - Loads lazily inside `LaunchedEffect` only while the row is composed (visible).
 * - Keeps row height stable while loading; falls back to the file name when the file
 *   is on another device or fails to load; never draws SVG or HTML; never disables Accept.
 */
@Composable
fun ReviewImagePreview(
    preview: ReviewImagePreviewModel,
    onLoadImage: (suspend (attachmentId: String, maxPixel: Int) -> ImageBitmap?)?,
    onOpenImage: ((attachmentId: String) -> Unit)?,
    onOpenTask: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val maxHeight = RegistryReviewPreview.MAX_HEIGHT.dp
    val maxPixel = with(LocalDensity.current) { maxOf(480.dp, maxHeight).roundToPx() }
    val previewable = remember(preview.contentType, preview.filename) {
        ReviewImagePicker.isPreviewableImage(preview.contentType, preview.filename)
    }

    var state by remember(preview.attachmentId, preview.isElsewhere, previewable, onLoadImage) {
        mutableStateOf(
            if (!previewable || preview.isElsewhere || onLoadImage == null) {
                ReviewPreviewLoadState.Fallback
            } else {
                ReviewPreviewLoadState.Loading
            },
        )
    }
    var bitmap by remember(preview.attachmentId) { mutableStateOf<ImageBitmap?>(null) }

    LaunchedEffect(preview.attachmentId, preview.isElsewhere, previewable, onLoadImage, maxPixel) {
        if (!previewable || preview.isElsewhere || onLoadImage == null) {
            bitmap = null
            state = ReviewPreviewLoadState.Fallback
            return@LaunchedEffect
        }
        state = ReviewPreviewLoadState.Loading
        val loaded = runCatching { onLoadImage(preview.attachmentId, maxPixel) }.getOrNull()
        if (loaded != null) {
            bitmap = loaded
            state = ReviewPreviewLoadState.Loaded
        } else {
            bitmap = null
            state = ReviewPreviewLoadState.Fallback
        }
    }

    val shape = RoundedCornerShape(10.dp)
    if (state == ReviewPreviewLoadState.Fallback) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = modifier
                .fillMaxWidth()
                .clip(shape)
                .background(MaterialTheme.colorScheme.onSurface.copy(alpha = 0.05f), shape)
                .then(
                    if (onOpenTask != null) Modifier.clickable(role = Role.Button, onClick = onOpenTask) else Modifier,
                )
                .padding(horizontal = 10.dp, vertical = 8.dp)
                .semantics { contentDescription = preview.accessibilityLabel },
        ) {
            AttachmentSmallGlyph(tint = MaterialTheme.colorScheme.onSurfaceVariant, size = 14.dp)
            Text(
                text = preview.filename,
                fontSize = 13.sp,
                lineHeight = 17.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (preview.extraCount > 0) {
                MoreImagesChip(
                    extraCount = preview.extraCount,
                    onDarkSurface = false,
                    onClick = onOpenTask,
                )
            }
        }
        return
    }

    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .fillMaxWidth()
            .height(maxHeight)
            .clip(shape)
            .background(MaterialTheme.colorScheme.onSurface.copy(alpha = 0.04f), shape)
            .border(BorderStroke(1.dp, MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)), shape)
            .then(
                if (state == ReviewPreviewLoadState.Loaded && onOpenImage != null) {
                    Modifier.clickable(role = Role.Button) { onOpenImage(preview.attachmentId) }
                } else {
                    Modifier
                },
            )
            .semantics { contentDescription = preview.accessibilityLabel },
    ) {
        val loadedBitmap = bitmap
        if (state == ReviewPreviewLoadState.Loaded && loadedBitmap != null) {
            Image(
                bitmap = loadedBitmap,
                contentDescription = null,
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            CircularProgressIndicator(
                strokeWidth = 2.dp,
                modifier = Modifier.size(20.dp),
            )
        }

        if (preview.extraCount > 0) {
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(8.dp),
            ) {
                MoreImagesChip(
                    extraCount = preview.extraCount,
                    onDarkSurface = true,
                    onClick = onOpenTask,
                )
            }
        }
    }
}

@Composable
private fun MoreImagesChip(
    extraCount: Int,
    onDarkSurface: Boolean,
    onClick: (() -> Unit)?,
) {
    val pillShape = RoundedCornerShape(999.dp)
    val bg = if (onDarkSurface) {
        Color.Black.copy(alpha = 0.68f)
    } else {
        MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)
    }
    val fg = if (onDarkSurface) Color.White else MaterialTheme.colorScheme.onSurfaceVariant
    Text(
        text = "+$extraCount",
        fontSize = 11.sp,
        lineHeight = 14.sp,
        fontWeight = FontWeight.SemiBold,
        color = fg,
        modifier = Modifier
            .clip(pillShape)
            .background(bg, pillShape)
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .padding(horizontal = 8.dp, vertical = 3.dp),
    )
}
