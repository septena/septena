package app.septena.core

import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistrySurfaceIds
import java.time.Instant

/** Minimal attachment metadata needed by the Review image pick rule (docs/REVIEW_SPEC.md §2.1, #1915). */
data class ReviewImageCandidate(
    val id: String,
    val filename: String,
    val contentType: String,
    val createdAt: String?,
    val position: Double = 0.0,
)

/** The picked preview image and how many other previewable image attachments exist on the task (`+N`). */
data class ReviewImagePick<T>(
    val item: T,
    val extraCount: Int,
)

/**
 * Shared Review attached-image pick rule (docs/REVIEW_SPEC.md §2.1, #1915).
 * Matches `ReviewImagePicker` in Swift and `pickReviewImage` in TypeScript.
 */
object ReviewImagePicker {
    private val BLOCKED_EXTENSIONS = setOf(
        "svg", "svgz", "html", "htm", "xhtml", "shtml", "mhtml",
    )

    private val FALLBACK_RASTER_EXTENSIONS = setOf(
        "png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "bmp", "tif", "tiff", "avif",
    )

    private val KNOWN_RASTER_UTIS = setOf(
        "public.image", "public.png", "public.jpeg", "public.jpeg-2000",
        "public.heic", "public.heif", "public.tiff", "public.bmp", "public.webp",
        "org.webmproject.webp", "com.compuserve.gif", "com.microsoft.bmp",
        "com.microsoft.ico", "com.apple.icns", "public.camera-raw-image", "public.avif",
    )

    /**
     * True when the attachment has a safe raster image type.
     * Always returns false for SVG and HTML (by contentType or filename extension).
     */
    fun isPreviewableImage(contentType: String?, filename: String?): Boolean {
        val ext = normalizedExtension(filename)
        if (ext in BLOCKED_EXTENSIONS) return false

        val type = normalizedContentType(contentType)
        if ("svg" in type || "html" in type || "xhtml" in type) return false

        if (type.startsWith("image/")) return true
        if (type in KNOWN_RASTER_UTIS) return true

        if (type.isEmpty() || type == "application/octet-stream" || type == "public.data" || type == "public.item") {
            return ext in FALLBACK_RASTER_EXTENSIONS
        }

        return false
    }

    /** Picks the newest previewable image attachment (excluding SVG and HTML) and counts extras (`+N`). */
    fun pick(candidates: List<ReviewImageCandidate>): ReviewImagePick<ReviewImageCandidate>? {
        val images = candidates.filter { isPreviewableImage(it.contentType, it.filename) }
        if (images.isEmpty()) return null
        val newest = images.maxWith(
            compareBy<ReviewImageCandidate> { parseTimestamp(it.createdAt) }
                .thenBy { it.position }
                .thenBy { it.id },
        )
        return ReviewImagePick(item = newest, extraCount = images.size - 1)
    }

    /** Picks the newest previewable image attachment from raw synced attachment records. */
    fun pickFromRecords(records: List<SyncRecord>): ReviewImagePick<SyncRecord>? {
        val live = records.filter { it.deletedAt == null }
        if (live.isEmpty()) return null
        val byId = live.associateBy(SyncRecord::id)
        val candidates = live.map { record ->
            val fields = record.fields
            ReviewImageCandidate(
                id = record.id,
                filename = fields[RegistryEntityFields.Attachment.FILENAME].stringValue().orEmpty(),
                contentType = fields[RegistryEntityFields.Attachment.CONTENT_TYPE].stringValue().orEmpty(),
                createdAt = fields[RegistryEntityFields.Attachment.CREATED_AT].stringValue(),
                position = when (val p = fields[RegistryEntityFields.Attachment.POSITION]) {
                    is JsonValue.IntegerValue -> p.value.toDouble()
                    is JsonValue.DecimalValue -> p.value
                    else -> 0.0
                },
            )
        }
        val picked = pick(candidates) ?: return null
        val match = byId[picked.item.id] ?: return null
        return ReviewImagePick(item = match, extraCount = picked.extraCount)
    }

    /** Registry accessibility label for the attached image preview with [filename] filled in. */
    fun accessibilityLabel(filename: String, languageTag: String): String {
        val imagePreview = RegistryCatalog.surface(RegistrySurfaceIds.REVIEW_ROW)
            ?.fields?.get("imagePreview") as? JsonValue.ObjectValue
        val labelNode = imagePreview?.fields?.get("accessibilityLabel") as? JsonValue.ObjectValue
        val raw = labelNode?.fields?.get("format").stringValue() ?: DEFAULT_ACCESSIBILITY_FORMAT
        val localized = RegistryCatalog.localizedString(raw, languageTag) ?: raw
        return localized.replace("{name}", filename)
    }

    private fun normalizedContentType(raw: String?): String {
        val trimmed = raw.orEmpty().trim().lowercase()
        val semi = trimmed.indexOf(';')
        return if (semi >= 0) trimmed.substring(0, semi).trim() else trimmed
    }

    private fun normalizedExtension(filename: String?): String {
        val trimmed = filename.orEmpty().trim()
        val dot = trimmed.lastIndexOf('.')
        if (dot <= 0 || dot == trimmed.lastIndex) return ""
        return trimmed.substring(dot + 1).lowercase()
    }

    private fun parseTimestamp(iso: String?): Long {
        if (iso.isNullOrBlank()) return Long.MIN_VALUE
        return runCatching { Instant.parse(iso).toEpochMilli() }.getOrElse { Long.MIN_VALUE }
    }

    private const val DEFAULT_ACCESSIBILITY_FORMAT = "Attached image: {name}"
}
