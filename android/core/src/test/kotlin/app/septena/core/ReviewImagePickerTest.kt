package app.septena.core

import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames

/** Covers the Review attached-image pick rule (docs/REVIEW_SPEC.md §2.1, #1915). */
class ReviewImagePickerTest {
    fun returnsNullWhenEmptyOrNoImages() {
        check(ReviewImagePicker.pick(emptyList()) == null) { "empty list should return null" }
        val nonImages = listOf(
            ReviewImageCandidate("1", "report.pdf", "application/pdf", "2026-12-27T10:00:00Z"),
            ReviewImageCandidate("2", "notes.txt", "text/plain", "2026-12-27T11:00:00Z"),
        )
        check(ReviewImagePicker.pick(nonImages) == null) { "non-image list should return null" }
    }

    fun picksNewestImageAndCountsExtraImages() {
        val picked = ReviewImagePicker.pick(
            listOf(
                ReviewImageCandidate("a", "old.png", "image/png", "2026-12-27T08:00:00Z", 0.0),
                ReviewImageCandidate("b", "spec.pdf", "application/pdf", "2026-12-27T12:00:00Z", 1.0),
                ReviewImageCandidate("c", "newest.jpg", "image/jpeg", "2026-12-27T11:00:00Z", 2.0),
                ReviewImageCandidate("d", "middle.webp", "image/webp", "2026-12-27T09:00:00Z", 3.0),
            ),
        )
        check(picked != null) { "expected picked image" }
        assertEquals("c", picked.item.id, "newest image id")
        assertEquals(2, picked.extraCount, "extra image count")
    }

    fun breaksEqualTimestampTiesByHigherPosition() {
        val picked = ReviewImagePicker.pick(
            listOf(
                ReviewImageCandidate("a", "first.png", "image/png", "2026-12-27T10:00:00Z", 0.0),
                ReviewImageCandidate("b", "second.png", "image/png", "2026-12-27T10:00:00Z", 1.0),
            ),
        )
        check(picked != null) { "expected picked image" }
        assertEquals("b", picked.item.id, "tie-break by position")
        assertEquals(1, picked.extraCount, "extra image count on tie")
    }

    fun skipsSvgAndHtmlByContentTypeAndExtension() {
        val blocked = listOf(
            ReviewImageCandidate("s1", "diagram.svg", "image/svg+xml", "2026-12-27T12:00:00Z"),
            ReviewImageCandidate("s2", "icon.svg", "public.svg-image", "2026-12-27T12:01:00Z"),
            ReviewImageCandidate("s3", "spoof.svg", "image/png", "2026-12-27T12:02:00Z"),
            ReviewImageCandidate("h1", "page.html", "text/html", "2026-12-27T12:03:00Z"),
            ReviewImageCandidate("h2", "spoof.htm", "image/jpeg", "2026-12-27T12:04:00Z"),
            ReviewImageCandidate("h3", "doc.xhtml", "application/xhtml+xml", "2026-12-27T12:05:00Z"),
        )
        blocked.forEach {
            check(!ReviewImagePicker.isPreviewableImage(it.contentType, it.filename)) {
                "must not preview ${it.filename} (${it.contentType})"
            }
        }
        check(ReviewImagePicker.pick(blocked) == null) { "blocked-only list should return null" }

        val picked = ReviewImagePicker.pick(
            blocked + ReviewImageCandidate("ok", "real.png", "public.png", "2026-12-27T09:00:00Z"),
        )
        check(picked != null) { "expected non-blocked image" }
        assertEquals("ok", picked.item.id, "picked non-blocked image")
        assertEquals(0, picked.extraCount, "blocked files do not count toward +N")
    }

    fun pickFromRecordsIgnoresDeletedAndReadsRegistryFields() {
        fun record(id: String, name: String, type: String, createdAt: String, deletedAt: String? = null) = SyncRecord(
            entity = RegistryEntityNames.ATTACHMENT,
            id = id,
            fields = mapOf(
                RegistryEntityFields.Attachment.TASK_ID to JsonValue.StringValue("t1"),
                RegistryEntityFields.Attachment.FILENAME to JsonValue.StringValue(name),
                RegistryEntityFields.Attachment.CONTENT_TYPE to JsonValue.StringValue(type),
                RegistryEntityFields.Attachment.CREATED_AT to JsonValue.StringValue(createdAt),
            ),
            deletedAt = deletedAt,
        )

        val picked = ReviewImagePicker.pickFromRecords(
            listOf(
                record("del", "gone.png", "image/png", "2026-12-27T12:00:00Z", deletedAt = "2026-12-27T12:05:00Z"),
                record("uti", "photo.heic", "public.heic", "2026-12-27T09:00:00Z"),
                record("bin", "screen.png", "application/octet-stream", "2026-12-27T10:00:00Z"),
            ),
        )
        check(picked != null) { "expected picked record" }
        assertEquals("bin", picked.item.id, "picked newest live record")
        assertEquals(1, picked.extraCount, "extra count ignores deleted record")
    }
}
