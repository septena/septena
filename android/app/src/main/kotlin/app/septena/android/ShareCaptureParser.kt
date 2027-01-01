package app.septena.android

import app.septena.core.generated.RegistryEntityLimits
import java.net.URI

/** One stream attachment inspected from a share intent (`EXTRA_STREAM` or `ClipData`). */
data class ShareAttachmentCandidate(
    val uriString: String,
    val filename: String,
    val contentType: String? = null,
    val byteCount: Long? = null,
)

/** Raw text, subject, URL, and stream inputs extracted from an Android share intent. */
data class ShareCaptureInput(
    val text: String? = null,
    val subject: String? = null,
    val extraTitle: String? = null,
    val dataUrl: String? = null,
    val attachments: List<ShareAttachmentCandidate> = emptyList(),
)

/** A shared web link that becomes a task reference (`role = "from"`). */
data class ShareCaptureReference(
    val url: String,
    val title: String,
    val subtitle: String?,
)

/** The normalized task draft produced from an Android share payload. */
data class ShareCaptureDraft(
    val title: String = "",
    val notes: String = "",
    val reference: ShareCaptureReference? = null,
    val acceptedAttachments: List<ShareAttachmentCandidate> = emptyList(),
    val rejectedOversizeCount: Int = 0,
    val areaId: String? = null,
    val projectId: String? = null,
    val whenDay: String? = null,
) {
    /** Applies a Place pick (both null = Inbox; at most one set). */
    fun withPlace(areaId: String?, projectId: String?): ShareCaptureDraft = copy(
        areaId = if (projectId == null) areaId else null,
        projectId = projectId,
    )

    /** Applies a When date pick (`YYYY-MM-DD`, or null for Clear). */
    fun withWhenDay(day: String?): ShareCaptureDraft = copy(
        whenDay = day?.trim()?.takeIf(String::isNotEmpty),
    )

    /** Drops one staged attachment by URI string. */
    fun withoutAttachment(uriString: String): ShareCaptureDraft = copy(
        acceptedAttachments = acceptedAttachments.filterNot { it.uriString == uriString },
    )

    /** Drops the staged link reference. */
    fun withoutReference(): ShareCaptureDraft = copy(reference = null)

    /** Link text used to look up existing open tasks pointing at the same item. */
    val lookupText: String
        get() = reference?.url ?: "$title\n$notes"
}

/**
 * Pure JVM parser for Android share payloads (`ACTION_SEND`, `ACTION_SEND_MULTIPLE`,
 * `ACTION_PROCESS_TEXT`, `septena/septena#1544`):
 * - Shared web links (`http`/`https`) become a `from` task reference titled from
 *   `EXTRA_SUBJECT` (or `EXTRA_TITLE`) with the clean URL host as fallback.
 * - Streams (`EXTRA_STREAM`) become attachments up to `maxAttachmentBytes` (25 MB).
 * - Other text becomes notes, with the first line as the title when there is no subject.
 * - A shared Gmail message is handled as what it carries (text or link), never a `message:` ref.
 */
object ShareCaptureParser {
    private val embeddedUrlPattern = Regex("""https?://[^\s<>"']+""", RegexOption.IGNORE_CASE)
    private val shortExtensionPattern = Regex("^[A-Za-z0-9]{1,10}$")

    fun parse(
        input: ShareCaptureInput,
        maxAttachmentBytes: Long = RegistryEntityLimits.MAX_ATTACHMENT_BYTES,
    ): ShareCaptureDraft {
        val dedupedAttachments = input.attachments
            .filter { it.uriString.isNotBlank() }
            .distinctBy(ShareAttachmentCandidate::uriString)
        val acceptedAttachments = dedupedAttachments.filter { candidate ->
            candidate.byteCount == null || candidate.byteCount <= maxAttachmentBytes
        }
        val rejectedOversizeCount = dedupedAttachments.size - acceptedAttachments.size

        val rawText = input.text?.trim()?.takeIf(String::isNotEmpty)
        val rawSubject = input.subject?.trim()?.takeIf(String::isNotEmpty)
        val rawExtraTitle = input.extraTitle?.trim()?.takeIf(String::isNotEmpty)

        val dataUrl = sanitizeWebUrl(input.dataUrl)
        val standaloneTextUrl = rawText?.let(::standaloneWebUrl)
        val embeddedTextUrl = if (dataUrl == null && standaloneTextUrl == null) {
            rawText?.let(::findFirstWebUrl)
        } else {
            null
        }
        val resolvedUrl = dataUrl ?: standaloneTextUrl ?: embeddedTextUrl

        val subjectTitle = listOfNotNull(rawSubject, rawExtraTitle)
            .firstOrNull { it != resolvedUrl }

        val remainingText = when {
            rawText == null -> null
            standaloneTextUrl != null -> null
            resolvedUrl != null -> stripRedundantUrl(rawText, resolvedUrl, subjectTitle)
            subjectTitle != null && rawText == subjectTitle -> null
            else -> rawText
        }

        val reference: ShareCaptureReference?
        val rawTitle: String
        val rawNotes: String

        if (resolvedUrl != null) {
            val host = displayHost(resolvedUrl)
            val refTitle = subjectTitle ?: host
            reference = ShareCaptureReference(
                url = resolvedUrl,
                title = refTitle,
                subtitle = host,
            )
            when {
                subjectTitle != null -> {
                    rawTitle = subjectTitle
                    rawNotes = remainingText.orEmpty()
                }
                remainingText != null -> {
                    val (firstLine, rest) = splitFirstLine(remainingText)
                    rawTitle = firstLine.ifBlank { host }
                    rawNotes = rest
                }
                else -> {
                    rawTitle = host
                    rawNotes = ""
                }
            }
        } else if (subjectTitle != null || remainingText != null) {
            reference = null
            if (subjectTitle != null) {
                rawTitle = subjectTitle
                rawNotes = remainingText.orEmpty()
            } else {
                val (firstLine, rest) = splitFirstLine(remainingText.orEmpty())
                rawTitle = firstLine
                rawNotes = rest
            }
        } else {
            reference = null
            val firstAttachment = acceptedAttachments.firstOrNull() ?: dedupedAttachments.firstOrNull()
            rawTitle = firstAttachment?.let { defaultTitleForFilename(it.filename) }.orEmpty()
            rawNotes = ""
        }

        return ShareCaptureDraft(
            title = rawTitle.take(RegistryEntityLimits.TITLE_MAX.toInt()),
            notes = rawNotes.take(RegistryEntityLimits.NOTES_MAX.toInt()),
            reference = reference,
            acceptedAttachments = acceptedAttachments,
            rejectedOversizeCount = rejectedOversizeCount,
        )
    }

    /**
     * Attachments to persist on Save: a signed-in account whose plan has no synced files
     * (`addsNoFiles`) skips file writes and shows the `file_sync` upsell, never losing the task.
     */
    fun attachmentsToSave(
        addsNoFiles: Boolean,
        acceptedAttachments: List<ShareAttachmentCandidate>,
    ): List<ShareAttachmentCandidate> = if (addsNoFiles) emptyList() else acceptedAttachments

    /** Accepts strictly `http` or `https` URLs with a non-blank host and no whitespace. */
    fun sanitizeWebUrl(candidate: String?): String? {
        val trimmed = candidate?.trim().orEmpty()
        if (trimmed.isEmpty() || trimmed.any(Char::isWhitespace)) return null
        val uri = runCatching { URI(trimmed) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "http" && scheme != "https") return null
        if (uri.host.isNullOrBlank()) return null
        return trimmed
    }

    /** Returns a web URL when the entire trimmed text is a single URL. */
    fun standaloneWebUrl(text: String): String? = sanitizeWebUrl(text)

    /** Finds the first valid `http`/`https` URL embedded in free text, trimming sentence punctuation. */
    fun findFirstWebUrl(text: String): String? {
        for (match in embeddedUrlPattern.findAll(text)) {
            val cleaned = trimTrailingUrlPunctuation(match.value)
            sanitizeWebUrl(cleaned)?.let { return it }
        }
        return null
    }

    /** Clean host for titles and reference subtitles (`www.` stripped). */
    fun displayHost(urlString: String): String {
        val host = runCatching { URI(urlString).host }.getOrNull()?.takeIf(String::isNotBlank) ?: return urlString
        return if (host.startsWith("www.", ignoreCase = true) && host.length > 4) {
            host.substring(4)
        } else {
            host
        }
    }

    /** Default editable task title derived from a shared filename (drops a short extension). */
    fun defaultTitleForFilename(filename: String): String {
        val trimmed = filename.trim().substringAfterLast('/').substringAfterLast('\\').trim()
        if (trimmed.isEmpty()) return ""
        val lastDot = trimmed.lastIndexOf('.')
        if (lastDot > 0) {
            val ext = trimmed.substring(lastDot + 1)
            val stem = trimmed.substring(0, lastDot).trim()
            if (stem.isNotEmpty() && shortExtensionPattern.matches(ext)) {
                return stem
            }
        }
        return trimmed
    }

    private fun stripRedundantUrl(text: String, url: String, subject: String?): String? {
        if (text == url) return null
        if (subject != null) {
            val redundant = setOf(
                subject,
                "$subject $url",
                "$subject\n$url",
                "$subject - $url",
                "$subject: $url",
                "$subject — $url",
            )
            if (text in redundant) return null
        }
        val lines = text.lines()
        val filtered = lines.filterNot { it.trim() == url }
        val joined = filtered.joinToString("\n").trim('\n', '\r').trim()
        return joined.takeIf(String::isNotEmpty)
    }

    private fun splitFirstLine(text: String): Pair<String, String> {
        val lines = text.lines()
        val firstIndex = lines.indexOfFirst { it.trim().isNotEmpty() }
        if (firstIndex < 0) return "" to ""
        val firstLine = lines[firstIndex].trim()
        val rest = lines.drop(firstIndex + 1)
            .joinToString("\n")
            .trim('\n', '\r')
        return firstLine to rest
    }

    private fun trimTrailingUrlPunctuation(raw: String): String {
        var out = raw
        while (out.isNotEmpty()) {
            val last = out.last()
            val strip = when (last) {
                ')' -> out.count { it == ')' } > out.count { it == '(' }
                ']' -> out.count { it == ']' } > out.count { it == '[' }
                '}' -> out.count { it == '}' } > out.count { it == '{' }
                else -> last in ".,;:!?'\"*_"
            }
            if (!strip) break
            out = out.dropLast(1)
        }
        return out
    }
}
