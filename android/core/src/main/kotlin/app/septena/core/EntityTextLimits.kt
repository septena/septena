package app.septena.core

import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames

/**
 * The size ceilings on typed text (ADR 0092 §2): a task, project, area or checklist
 * title holds at most `titleMax` characters, notes at most `notesMax`
 * (`registry/entities.json` `limits`). The mutators clamp at the write boundary
 * before they queue the op, so a person never meets the server's refusal. Android
 * and desktop share this one helper.
 */
object EntityTextLimits {
    private const val TITLE = "title"
    private const val NOTES = "notes"

    /** The entities whose `title` is clamped to `titleMax`. */
    private val titled = setOf(
        RegistryEntityNames.TASK,
        RegistryEntityNames.PROJECT,
        RegistryEntityNames.AREA,
        RegistryEntityNames.CHECKLIST_ITEM,
    )

    fun clampTitle(title: String): String = clamp(title, RegistryEntityLimits.TITLE_MAX.toInt())

    fun clampNotes(notes: String): String = clamp(notes, RegistryEntityLimits.NOTES_MAX.toInt())

    /** [fields] with an over-long `title` or `notes` cut to its ceiling; other fields stay as they are. */
    fun clampFields(entity: String, fields: Map<String, JsonValue>): Map<String, JsonValue> {
        if (entity !in titled) return fields
        val title = fields[TITLE] as? JsonValue.StringValue
        val notes = fields[NOTES] as? JsonValue.StringValue
        val clampedTitle = title?.value?.let(::clampTitle)
        val clampedNotes = notes?.value?.let(::clampNotes)
        if (clampedTitle == title?.value && clampedNotes == notes?.value) return fields
        val result = LinkedHashMap(fields)
        if (clampedTitle != null) result[TITLE] = JsonValue.StringValue(clampedTitle)
        if (clampedNotes != null) result[NOTES] = JsonValue.StringValue(clampedNotes)
        return result
    }

    /** Cuts [text] to [maximum] UTF-16 units, never between the two halves of a surrogate pair. */
    internal fun clamp(text: String, maximum: Int): String {
        if (text.length <= maximum) return text
        val end = if (maximum > 0 && Character.isHighSurrogate(text[maximum - 1])) maximum - 1 else maximum
        return text.substring(0, end)
    }
}
