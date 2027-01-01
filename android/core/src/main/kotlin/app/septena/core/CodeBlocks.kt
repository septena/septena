package app.septena.core

/** A fenced code block extracted from notes or conversation text. */
data class FencedCodeBlock(
    val language: String?,
    val code: String,
) {
    val isCopyable: Boolean get() = code.trim().isNotEmpty()
}

/** Block-level segment produced by [CodeBlocks.parseBlocks]. */
sealed interface CodeBlockSegment {
    data class Text(val text: String) : CodeBlockSegment
    data class Fenced(val block: FencedCodeBlock) : CodeBlockSegment
}

/** Inline-level segment produced by [CodeBlocks.parseInline]. */
sealed interface CodeInlineSegment {
    data class Text(val text: String) : CodeInlineSegment
    data class Code(val code: String) : CodeInlineSegment
}

/**
 * Shared code-extraction rule for notes and conversations (issue #1918).
 * Verified against `registry/shell-conformance/code-blocks.json` on Apple,
 * Web, Android, Windows, and Linux.
 */
object CodeBlocks {
    /** Splits [raw] into prose [CodeBlockSegment.Text] and [CodeBlockSegment.Fenced] blocks. */
    fun parseBlocks(raw: String): List<CodeBlockSegment> {
        if (raw.isEmpty()) return emptyList()
        val normalized = normalizeNewlines(raw)
        val lines = normalized.split('\n')

        val segments = mutableListOf<CodeBlockSegment>()
        val textLines = mutableListOf<String>()

        fun flushText() {
            if (textLines.isEmpty()) return
            segments += CodeBlockSegment.Text(textLines.joinToString("\n"))
            textLines.clear()
        }

        var i = 0
        while (i < lines.size) {
            val opener = parseOpeningFence(lines[i])
            if (opener != null) {
                val closeIndex = findClosingFence(lines, i + 1, opener.ticks)
                if (closeIndex != -1) {
                    flushText()
                    val code = lines.subList(i + 1, closeIndex).joinToString("\n")
                    segments += CodeBlockSegment.Fenced(FencedCodeBlock(opener.language, code))
                    i = closeIndex + 1
                    continue
                }
            }
            textLines += lines[i]
            i++
        }
        flushText()
        return segments
    }

    /** Splits prose into [CodeInlineSegment.Text] and [CodeInlineSegment.Code] spans (never crosses newlines). */
    fun parseInline(raw: String): List<CodeInlineSegment> {
        if (raw.isEmpty()) return emptyList()
        val n = raw.length
        val segments = mutableListOf<CodeInlineSegment>()
        val buffer = StringBuilder()

        fun flushText() {
            if (buffer.isEmpty()) return
            segments += CodeInlineSegment.Text(buffer.toString())
            buffer.setLength(0)
        }

        var i = 0
        while (i < n) {
            if (raw[i] == '\\' && i + 1 < n && raw[i + 1] == '`') {
                buffer.append("\\`")
                i += 2
                continue
            }
            if (raw[i] == '`') {
                var ticks = 0
                while (i + ticks < n && raw[i + ticks] == '`') {
                    ticks++
                }
                val searchStart = i + ticks
                val closeStart = findClosingBackticks(raw, searchStart, ticks)
                if (closeStart != -1) {
                    var content = raw.substring(searchStart, closeStart)
                    if (content.length >= 2 &&
                        content.first() == ' ' &&
                        content.last() == ' ' &&
                        content.any { it != ' ' }
                    ) {
                        content = content.substring(1, content.length - 1)
                    }
                    if (content.isNotEmpty()) {
                        flushText()
                        segments += CodeInlineSegment.Code(content)
                        i = closeStart + ticks
                        continue
                    }
                }
                repeat(ticks) { buffer.append('`') }
                i += ticks
                continue
            }
            buffer.append(raw[i])
            i++
        }
        flushText()
        return segments
    }

    /** All fenced blocks with non-whitespace code ready to copy. */
    fun copyableFencedBlocks(raw: String): List<FencedCodeBlock> {
        if (raw.isEmpty() || !raw.contains("```")) return emptyList()
        return parseBlocks(raw)
            .mapNotNull { (it as? CodeBlockSegment.Fenced)?.block }
            .filter(FencedCodeBlock::isCopyable)
    }

    /** All inline code strings in order across non-fenced text segments. */
    fun inlineCodes(raw: String): List<String> {
        if (raw.isEmpty() || !raw.contains('`')) return emptyList()
        val out = mutableListOf<String>()
        for (segment in parseBlocks(raw)) {
            if (segment !is CodeBlockSegment.Text) continue
            for (part in parseInline(segment.text)) {
                if (part is CodeInlineSegment.Code) out += part.code
            }
        }
        return out
    }

    /** Deduplicated inline code strings preserving first-seen order (for context menus). */
    fun uniqueInlineCodes(raw: String): List<String> = inlineCodes(raw).distinct()

    /** True when [raw] contains at least one fenced block or inline code span. */
    fun hasAnyCode(raw: String): Boolean {
        if (raw.isEmpty() || !raw.contains('`')) return false
        for (segment in parseBlocks(raw)) {
            if (segment is CodeBlockSegment.Fenced) return true
            if (segment is CodeBlockSegment.Text && parseInline(segment.text).any { it is CodeInlineSegment.Code }) {
                return true
            }
        }
        return false
    }

    /** True when [raw] contains at least one fenced code block. */
    fun hasFencedBlocks(raw: String): Boolean {
        if (raw.isEmpty() || !raw.contains("```")) return false
        return parseBlocks(raw).any { it is CodeBlockSegment.Fenced }
    }

    /** Truncates a code string to a compact single-line label for context menus. */
    fun menuSnippet(code: String, maxLength: Int = 36): String {
        val singleLine = code.replace("\r\n", " ").replace('\n', ' ').trim()
        if (singleLine.length <= maxLength) return singleLine
        return singleLine.take(maxLength - 1) + "…"
    }

    private data class FenceOpener(val ticks: Int, val language: String?)

    private fun normalizeNewlines(raw: String): String =
        if (!raw.contains('\r')) raw else raw.replace("\r\n", "\n").replace('\r', '\n')

    private fun parseOpeningFence(line: String): FenceOpener? {
        var idx = 0
        while (idx < line.length && idx < 3 && line[idx] == ' ') {
            idx++
        }
        var ticks = 0
        while (idx + ticks < line.length && line[idx + ticks] == '`') {
            ticks++
        }
        if (ticks < 3) return null
        val infoRaw = line.substring(idx + ticks)
        if (infoRaw.contains('`')) return null
        val info = infoRaw.trim { it == ' ' || it == '\t' }
        if (info.isEmpty()) return FenceOpener(ticks, null)
        val sep = info.indexOfFirst { it == ' ' || it == '\t' }
        val lang = if (sep == -1) info else info.substring(0, sep)
        return FenceOpener(ticks, lang.ifEmpty { null })
    }

    private fun isClosingFence(line: String, minTicks: Int): Boolean {
        var idx = 0
        while (idx < line.length && idx < 3 && line[idx] == ' ') {
            idx++
        }
        var ticks = 0
        while (idx + ticks < line.length && line[idx + ticks] == '`') {
            ticks++
        }
        if (ticks < minTicks) return false
        for (rest in (idx + ticks) until line.length) {
            if (line[rest] != ' ' && line[rest] != '\t') return false
        }
        return true
    }

    private fun findClosingFence(lines: List<String>, start: Int, minTicks: Int): Int {
        for (j in start until lines.size) {
            if (isClosingFence(lines[j], minTicks)) return j
        }
        return -1
    }

    private fun findClosingBackticks(text: String, start: Int, ticks: Int): Int {
        val n = text.length
        var j = start
        while (j < n) {
            val ch = text[j]
            if (ch == '\n') return -1
            if (ch == '`') {
                var run = 0
                while (j + run < n && text[j + run] == '`') {
                    run++
                }
                if (run == ticks) return j
                j += run
                continue
            }
            j++
        }
        return -1
    }
}
