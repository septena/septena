package app.septena.core

import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryTaskPageBlockIds

/**
 * An agent's suggested replacement for a project's or area's brief (the part
 * above `## Log`). Written via MCP `tasks_notes_propose` and cleared when the
 * user accepts or rejects it in the app (ADR 0012, docs/PROJECT_NOTES_SPEC.md).
 */
data class NotesProposal(
    val body: String,
    val agent: String,
    val at: String,
    val why: String? = null,
) {
    /** Friendly agent label shown on the proposal card (mirrors Swift `NotesProposal.displayAgent`). */
    fun displayAgent(): String {
        val trimmed = agent.trim()
        if (trimmed.isEmpty() || trimmed.equals("claude", ignoreCase = true)) {
            val block = RegistryCatalog.surface(RegistryTaskPageBlockIds.TASK_PAGE_PROVENANCE)
            return block?.fields?.get("agentFallbackName").stringValue().orEmpty().ifEmpty { "Claude" }
        }
        return trimmed
    }

    companion object {
        fun fromJson(value: JsonValue?): NotesProposal? {
            val obj = value as? JsonValue.ObjectValue ?: return null
            val body = obj.fields["body"].stringValue() ?: return null
            val agent = obj.fields["agent"].stringValue() ?: return null
            val at = obj.fields["at"].stringValue() ?: return null
            val why = obj.fields["why"].stringValue()
            return NotesProposal(body = body, agent = agent, at = at, why = why)
        }

        fun of(record: SyncRecord): NotesProposal? {
            if (record.deletedAt != null) return null
            val field = when (record.entity) {
                RegistryEntityNames.AREA -> RegistryEntityFields.Area.NOTES_PROPOSAL
                RegistryEntityNames.PROJECT -> RegistryEntityFields.Project.NOTES_PROPOSAL
                else -> return null
            }
            return fromJson(record.fields[field])
        }
    }
}

/** One line in a compact brief diff shown inside a proposal card (mirrors Swift `NotesDiffLine`). */
data class NotesDiffLine(
    val id: Int,
    val kind: Kind,
    val text: String,
) {
    enum class Kind {
        CONTEXT,
        ADDED,
        REMOVED,
        SEPARATOR,
    }
}

/** One line of notes as a page shows them while nobody edits them. */
sealed interface NotesPreviewLine {
    data class Heading(val level: Int, val text: String) : NotesPreviewLine
    data object Blank : NotesPreviewLine

    /** A list item: its nesting depth, its marker ("•", "☐", "☑", "1.") and text. */
    data class Item(val depth: Int, val marker: String, val text: String) : NotesPreviewLine
    data class Quote(val text: String) : NotesPreviewLine
    data class Body(val text: String) : NotesPreviewLine
}

/** Project and area notes helpers (Apple `ContainerNotes`; keep the two in step). */
object PlaceNotes {
    /** The line that starts the agent log. Not localized: the backend matches it byte for byte. */
    const val LOG_HEADING: String = "## Log"

    private val logLine = Regex("""^## Log[ \t]*(?=\r?$)""", RegexOption.MULTILINE)
    private val heading = Regex("""^(#{1,6})[ \t]+(.*)$""")
    private val task = Regex("""^[-*+]\s+\[([ xX])]\s+(.*)$""")
    private val bullet = Regex("""^[-*+]\s+(.*)$""")
    private val numbered = Regex("""^(\d+[.)])\s+(.*)$""")
    private val quote = Regex("""^>\s?(.*)$""")

    /**
     * The brief and the log, split at the first exact `## Log` line (trailing
     * spaces or tabs allowed, as in the backend). No such line means the whole
     * note is brief and `log` is null.
     */
    fun split(body: String?): Pair<String, String?> {
        if (body.isNullOrEmpty()) return "" to null
        val match = logLine.find(body) ?: return body to null
        return body.substring(0, match.range.first) to body.substring(match.range.last + 1)
    }

    /** True when the note contains a `## Log` section. */
    fun hasLog(body: String?): Boolean = split(body).second != null

    /**
     * Replaces only the brief (everything above `## Log`) with [proposedBrief],
     * preserving the `## Log` heading and every log entry below it verbatim.
     */
    fun replacingBrief(current: String?, proposedBrief: String): String {
        val (_, log) = split(current)
        val cleanBrief = proposedBrief
            .replace("\r\n", "\n")
            .trimEnd { it.isWhitespace() }
        if (log == null) return cleanBrief
        if (cleanBrief.isEmpty()) return "$LOG_HEADING$log"
        return "$cleanBrief\n\n$LOG_HEADING$log"
    }

    /**
     * Compact line diff comparing the current brief (text above `## Log`) to a
     * proposed brief. Shows changed lines with [contextRadius] lines of
     * surrounding context and collapses long unchanged runs into [NotesDiffLine.Kind.SEPARATOR].
     */
    fun diffLines(
        currentNotes: String?,
        proposedBrief: String,
        contextRadius: Int = 1,
    ): List<NotesDiffLine> {
        val currentBrief = split(currentNotes).first
            .replace("\r\n", "\n")
            .trimEnd { it.isWhitespace() }
        val targetBrief = proposedBrief
            .replace("\r\n", "\n")
            .trimEnd { it.isWhitespace() }

        val oldLines = if (currentBrief.isEmpty()) emptyList() else currentBrief.split("\n")
        val newLines = if (targetBrief.isEmpty()) emptyList() else targetBrief.split("\n")
        if (oldLines == newLines) return emptyList()

        val raw: List<Pair<NotesDiffLine.Kind, String>> =
            if (oldLines.size.toLong() * newLines.size.toLong() > 160_000L) {
                oldLines.map { NotesDiffLine.Kind.REMOVED to it } +
                    newLines.map { NotesDiffLine.Kind.ADDED to it }
            } else {
                lcsDiff(oldLines, newLines)
            }

        val keep = BooleanArray(raw.size)
        for (idx in raw.indices) {
            if (raw[idx].first != NotesDiffLine.Kind.CONTEXT) {
                val lo = maxOf(0, idx - contextRadius)
                val hi = minOf(raw.lastIndex, idx + contextRadius)
                for (j in lo..hi) keep[j] = true
            }
        }

        val out = mutableListOf<NotesDiffLine>()
        var skipping = false
        for (idx in raw.indices) {
            if (keep[idx]) {
                if (skipping) {
                    out += NotesDiffLine(id = out.size, kind = NotesDiffLine.Kind.SEPARATOR, text = "…")
                    skipping = false
                }
                out += NotesDiffLine(id = out.size, kind = raw[idx].first, text = raw[idx].second)
            } else if (out.isNotEmpty()) {
                skipping = true
            }
        }
        return out
    }

    private fun lcsDiff(a: List<String>, b: List<String>): List<Pair<NotesDiffLine.Kind, String>> {
        val m = a.size
        val n = b.size
        val dp = Array(m + 1) { IntArray(n + 1) }
        for (i in m - 1 downTo 0) {
            for (j in n - 1 downTo 0) {
                dp[i][j] = if (a[i] == b[j]) {
                    dp[i + 1][j + 1] + 1
                } else {
                    maxOf(dp[i + 1][j], dp[i][j + 1])
                }
            }
        }
        val result = mutableListOf<Pair<NotesDiffLine.Kind, String>>()
        var i = 0
        var j = 0
        while (i < m && j < n) {
            when {
                a[i] == b[j] -> {
                    result += NotesDiffLine.Kind.CONTEXT to a[i]
                    i++
                    j++
                }
                dp[i + 1][j] >= dp[i][j + 1] -> {
                    result += NotesDiffLine.Kind.REMOVED to a[i]
                    i++
                }
                else -> {
                    result += NotesDiffLine.Kind.ADDED to b[j]
                    j++
                }
            }
        }
        while (i < m) {
            result += NotesDiffLine.Kind.REMOVED to a[i]
            i++
        }
        while (j < n) {
            result += NotesDiffLine.Kind.ADDED to b[j]
            j++
        }
        return result
    }

    fun previewLines(raw: String): List<NotesPreviewLine> {
        val source = raw.replace("\r\n", "\n").split("\n").map(::previewLine)

        // A heading with nothing under it (an unfilled template section) drops.
        val kept = source.filterIndexed { index, line ->
            if (line !is NotesPreviewLine.Heading) return@filterIndexed true
            when (val next = source.drop(index + 1).firstOrNull { it != NotesPreviewLine.Blank }) {
                null -> false
                is NotesPreviewLine.Heading -> next.level > line.level
                else -> true
            }
        }

        val result = mutableListOf<NotesPreviewLine>()
        kept.forEach { line ->
            val last = result.lastOrNull()
            val drops = line == NotesPreviewLine.Blank &&
                (last == null || last == NotesPreviewLine.Blank || last is NotesPreviewLine.Heading)
            if (!drops) result += line
        }
        while (result.lastOrNull() == NotesPreviewLine.Blank) result.removeAt(result.lastIndex)
        return result
    }

    private fun previewLine(line: String): NotesPreviewLine {
        val content = line.trim()
        if (content.isEmpty()) return NotesPreviewLine.Blank
        heading.find(content)?.let {
            return NotesPreviewLine.Heading(it.groupValues[1].length, it.groupValues[2].trim())
        }
        val depth = (line.takeWhile { it == ' ' || it == '\t' }.length / 2).coerceAtMost(4)
        task.find(content)?.let {
            val marker = if (it.groupValues[1] == " ") "☐" else "☑"
            return NotesPreviewLine.Item(depth, marker, it.groupValues[2])
        }
        bullet.find(content)?.let { return NotesPreviewLine.Item(depth, "•", it.groupValues[1]) }
        numbered.find(content)?.let { return NotesPreviewLine.Item(depth, it.groupValues[1], it.groupValues[2]) }
        quote.find(content)?.let { return NotesPreviewLine.Quote(it.groupValues[1]) }
        return NotesPreviewLine.Body(content)
    }
}
