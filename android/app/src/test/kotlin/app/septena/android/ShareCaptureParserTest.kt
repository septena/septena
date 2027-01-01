package app.septena.android

import app.septena.core.generated.RegistryEntityLimits
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ShareCaptureParserTest {
    @Test
    fun chromeLinkWithSubjectBecomesReferenceWithoutDuplicatingUrlInNotes() {
        val draft = ShareCaptureParser.parse(
            ShareCaptureInput(
                text = "https://www.example.com/articles/sourdough?ref=chrome",
                subject = "How to bake sourdough",
            ),
        )
        assertEquals("How to bake sourdough", draft.title)
        assertEquals("", draft.notes)
        assertEquals(
            ShareCaptureReference(
                url = "https://www.example.com/articles/sourdough?ref=chrome",
                title = "How to bake sourdough",
                subtitle = "example.com",
            ),
            draft.reference,
        )
        assertTrue(draft.acceptedAttachments.isEmpty())
        assertEquals(0, draft.rejectedOversizeCount)
    }

    @Test
    fun bareUrlWithoutSubjectFallsBackToCleanHost() {
        val draft = ShareCaptureParser.parse(
            ShareCaptureInput(
                text = "  https://www.nytimes.com/2027/01/01/tech/news.html  ",
            ),
        )
        assertEquals("nytimes.com", draft.title)
        assertEquals("", draft.notes)
        assertEquals(
            ShareCaptureReference(
                url = "https://www.nytimes.com/2027/01/01/tech/news.html",
                title = "nytimes.com",
                subtitle = "nytimes.com",
            ),
            draft.reference,
        )
    }

    @Test
    fun extraTitleUsedWhenSubjectIsAbsent() {
        val draft = ShareCaptureParser.parse(
            ShareCaptureInput(
                text = "https://septena.app/help/capture",
                extraTitle = "Capture from anywhere",
            ),
        )
        assertEquals("Capture from anywhere", draft.title)
        assertEquals("", draft.notes)
        assertEquals("Capture from anywhere", draft.reference?.title)
        assertEquals("septena.app", draft.reference?.subtitle)
    }

    @Test
    fun subjectAndCombinedTextDoNotDuplicateUrlOrSubjectInNotes() {
        val draft = ShareCaptureParser.parse(
            ShareCaptureInput(
                subject = "Quarterly roadmap",
                text = "Quarterly roadmap https://docs.example.org/q1",
            ),
        )
        assertEquals("Quarterly roadmap", draft.title)
        assertEquals("", draft.notes)
        assertEquals("https://docs.example.org/q1", draft.reference?.url)
        assertEquals("Quarterly roadmap", draft.reference?.title)
    }

    @Test
    fun textWithTrailingUrlLineStripsUrlIntoReferenceAndKeepsText() {
        val draft = ShareCaptureParser.parse(
            ShareCaptureInput(
                text = "Read before Friday\nKey points on page 3\nhttps://example.org/report",
            ),
        )
        assertEquals("Read before Friday", draft.title)
        assertEquals("Key points on page 3", draft.notes)
        assertEquals("https://example.org/report", draft.reference?.url)
        assertEquals("example.org", draft.reference?.title)
    }

    @Test
    fun plainMultiLineTextUsesFirstLineAsTitleAndRemainderAsNotes() {
        val draft = ShareCaptureParser.parse(
            ShareCaptureInput(
                text = "\n  Call dentist  \nAsk about Friday morning\nBring insurance card\n",
            ),
        )
        assertEquals("Call dentist", draft.title)
        assertEquals("Ask about Friday morning\nBring insurance card", draft.notes)
        assertNull(draft.reference)
    }

    @Test
    fun gmailSharedTextUsesSubjectAsTitleAndNeverSynthesizesMessageRef() {
        val draft = ShareCaptureParser.parse(
            ShareCaptureInput(
                subject = "Re: Flight itinerary",
                text = "Departure moved to 14:30.\nmessage://abc@mail.gmail.com",
            ),
        )
        assertEquals("Re: Flight itinerary", draft.title)
        assertEquals("Departure moved to 14:30.\nmessage://abc@mail.gmail.com", draft.notes)
        assertNull(draft.reference)
    }

    @Test
    fun singleImageStreamDerivesTitleFromFilenameStem() {
        val photo = ShareAttachmentCandidate(
            uriString = "content://media/external/images/media/42",
            filename = "IMG_20270101_0930.jpg",
            contentType = "image/jpeg",
            byteCount = 1_250_000L,
        )
        val draft = ShareCaptureParser.parse(
            ShareCaptureInput(attachments = listOf(photo)),
        )
        assertEquals("IMG_20270101_0930", draft.title)
        assertEquals("", draft.notes)
        assertNull(draft.reference)
        assertEquals(listOf(photo), draft.acceptedAttachments)
        assertEquals(0, draft.rejectedOversizeCount)
    }

    @Test
    fun multipleStreamsDeduplicateAndEnforce25MbCeiling() {
        val valid1 = ShareAttachmentCandidate(
            uriString = "content://docs/1",
            filename = "Invoice.pdf",
            contentType = "application/pdf",
            byteCount = 500_000L,
        )
        val duplicate1 = valid1.copy(filename = "Invoice-dup.pdf")
        val oversize = ShareAttachmentCandidate(
            uriString = "content://docs/2",
            filename = "Video.mp4",
            contentType = "video/mp4",
            byteCount = RegistryEntityLimits.MAX_ATTACHMENT_BYTES + 1L,
        )
        val unknownSize = ShareAttachmentCandidate(
            uriString = "content://docs/3",
            filename = "Receipt.png",
            contentType = "image/png",
            byteCount = null,
        )

        val draft = ShareCaptureParser.parse(
            ShareCaptureInput(
                attachments = listOf(valid1, duplicate1, oversize, unknownSize),
            ),
        )
        assertEquals("Invoice", draft.title)
        assertEquals(listOf(valid1, unknownSize), draft.acceptedAttachments)
        assertEquals(1, draft.rejectedOversizeCount)
    }

    @Test
    fun freePlanSkipsSavingAttachmentsWithoutLosingTaskDraft() {
        val file = ShareAttachmentCandidate(
            uriString = "content://docs/1",
            filename = "Contract.pdf",
            byteCount = 120_000L,
        )
        val draft = ShareCaptureParser.parse(
            ShareCaptureInput(
                subject = "Review contract",
                attachments = listOf(file),
            ),
        )
        assertEquals("Review contract", draft.title)
        assertEquals(listOf(file), draft.acceptedAttachments)
        assertTrue(ShareCaptureParser.attachmentsToSave(addsNoFiles = true, draft.acceptedAttachments).isEmpty())
        assertEquals(listOf(file), ShareCaptureParser.attachmentsToSave(addsNoFiles = false, draft.acceptedAttachments))
    }

    @Test
    fun placeAndWhenSelectionFollowInboxDefaultAndMutuallyExclusivePlace() {
        val base = ShareCaptureParser.parse(ShareCaptureInput(text = "Pack bags"))
        assertNull(base.areaId)
        assertNull(base.projectId)
        assertNull(base.whenDay)

        val inArea = base.withPlace(areaId = "area-1", projectId = null)
        assertEquals("area-1", inArea.areaId)
        assertNull(inArea.projectId)

        val inProject = inArea.withPlace(areaId = "area-1", projectId = "proj-2")
        assertNull(inProject.areaId)
        assertEquals("proj-2", inProject.projectId)

        val backToInbox = inProject.withPlace(areaId = null, projectId = null)
        assertNull(backToInbox.areaId)
        assertNull(backToInbox.projectId)

        val scheduled = inProject.withWhenDay("2027-01-05")
        assertEquals("2027-01-05", scheduled.whenDay)
        assertNull(scheduled.withWhenDay(null).whenDay)
        assertNull(scheduled.withWhenDay("   ").whenDay)
    }

    @Test
    fun removingStagedReferenceOrAttachmentUpdatesDraft() {
        val photo = ShareAttachmentCandidate(
            uriString = "content://media/1",
            filename = "note.png",
            byteCount = 42_000L,
        )
        val draft = ShareCaptureParser.parse(
            ShareCaptureInput(
                subject = "Design spec",
                text = "https://septena.app/spec",
                attachments = listOf(photo),
            ),
        )
        assertEquals("https://septena.app/spec", draft.reference?.url)
        assertEquals(1, draft.acceptedAttachments.size)

        val stripped = draft.withoutReference().withoutAttachment(photo.uriString)
        assertNull(stripped.reference)
        assertTrue(stripped.acceptedAttachments.isEmpty())
    }

    @Test
    fun embeddedUrlTrimsTrailingPunctuationAndUnbalancedBrackets() {
        assertEquals(
            "https://en.wikipedia.org/wiki/Kotlin_(programming_language)",
            ShareCaptureParser.findFirstWebUrl(
                "See (https://en.wikipedia.org/wiki/Kotlin_(programming_language)).",
            ),
        )
        assertNull(ShareCaptureParser.sanitizeWebUrl("javascript:alert(1)"))
        assertNull(ShareCaptureParser.sanitizeWebUrl("file:///sdcard/photo.jpg"))
    }
}
