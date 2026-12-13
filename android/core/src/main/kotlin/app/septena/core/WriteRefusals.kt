package app.septena.core

import app.septena.core.generated.RegistryPromptIds
import java.text.NumberFormat
import java.util.Locale

/**
 * What a person sees after a sync could not save a write: the registry prompt
 * [promptId] (`surfaces.json` prompts) and, for the task ceiling, the [limit] from
 * the refused op.
 */
data class RefusedWriteNotice(val promptId: String, val limit: Long? = null)

/** A notice's words, localized: the alert title, message and its one button. */
data class RefusedWritePrompt(val title: String, val message: String, val confirm: String)

/**
 * Which notice a refused push op raises (ADR 0092 §1, §2; #617). Android and desktop
 * share it, as they share the sync engine.
 * - `task_limit_exceeded`: prompt `taskLimit`, with the op's `limit`.
 * - Every other ceiling: prompt `ceilingReached`.
 * - `attachments_not_in_plan`: nothing. The file stays on the device, and the task's
 *   files show the plan notice.
 * - Any other reason: prompt `changeNotSaved`.
 */
object WriteRefusals {
    const val ATTACHMENTS_NOT_IN_PLAN = "attachments_not_in_plan"
    const val TASK_LIMIT_EXCEEDED = "task_limit_exceeded"

    /** The server's ceiling reasons other than the task ceiling (`backend/src/limits/ceilings.ts`). */
    val ceilingReasons: Set<String> = setOf(
        "project_limit_exceeded",
        "area_limit_exceeded",
        "account_tag_limit_exceeded",
        "turn_limit_exceeded",
        "attachment_limit_exceeded",
        "checklist_limit_exceeded",
        "ref_limit_exceeded",
        "tag_limit_exceeded",
    )

    /** The notice for one refused op; null when it raises none. */
    fun notice(reason: String?, limit: Long?): RefusedWriteNotice? = when (reason) {
        ATTACHMENTS_NOT_IN_PLAN -> null
        TASK_LIMIT_EXCEEDED -> RefusedWriteNotice(RegistryPromptIds.TASK_LIMIT, limit)
        in ceilingReasons -> RefusedWriteNotice(RegistryPromptIds.CEILING_REACHED)
        else -> RefusedWriteNotice(RegistryPromptIds.CHANGE_NOT_SAVED)
    }

    /**
     * The one notice for a sync's refused ops: the task ceiling first, then another
     * ceiling, then the generic one. Null when no refused op raises a notice.
     */
    fun notice(results: List<SyncOperationResult>): RefusedWriteNotice? =
        results.asSequence()
            .filter { it.status == SyncResultStatus.REJECTED }
            .mapNotNull { notice(it.reason, it.limit) }
            .minByOrNull { priority.indexOf(it.promptId).let { index -> if (index < 0) priority.size else index } }

    /**
     * The words of [notice] in [languageTag], from its registry prompt. The `{limit}`
     * in the message is the op's number, formatted for the locale.
     */
    fun prompt(notice: RefusedWriteNotice, languageTag: String): RefusedWritePrompt {
        val fields = RegistryCatalog.surface(notice.promptId)?.fields.orEmpty()
        fun text(key: String): String {
            val english = fields[key].stringValue().orEmpty()
            return RegistryCatalog.localizedString(english, languageTag) ?: english
        }
        val limit = notice.limit?.let { NumberFormat.getIntegerInstance(Locale.forLanguageTag(languageTag)).format(it) }
        val message = text("message").let { if (limit != null) it.replace(LIMIT_TOKEN, limit) else it }
        return RefusedWritePrompt(title = text("title"), message = message, confirm = text("confirmTitle"))
    }

    private const val LIMIT_TOKEN = "{limit}"

    private val priority = listOf(RegistryPromptIds.TASK_LIMIT, RegistryPromptIds.CEILING_REACHED, RegistryPromptIds.CHANGE_NOT_SAVED)
}
