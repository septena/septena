package app.septena.core

import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityLimits

/** One option of an agent question (docs/AGENT_QUESTIONS_SPEC.md §1). */
data class AgentQuestionOption(
    val label: String,
    val description: String? = null,
    val recommended: Boolean = false,
)

/**
 * One question of a provider turn. [header] is null for a legacy turn
 * (`question` with `options`), which is one single-select question.
 */
data class AgentQuestion(
    val header: String?,
    val question: String,
    val multiSelect: Boolean,
    val options: List<AgentQuestionOption>,
)

/** The person's answer to one question: the chosen labels, or the text typed in Other. */
data class AgentAnswer(
    val chosen: List<String>,
    val otherText: String? = null,
) {
    val isEmpty: Boolean get() = chosen.isEmpty() && otherText.isNullOrBlank()
}

/**
 * Structured agent questions and answers on conversation turns (ADR 0071).
 * The decode is tolerant: a field that is absent or has a wrong shape reads as
 * absent, and unknown keys are ignored. The server sends `questions` and
 * `answers` as JSON arrays; a JSON text value is read too.
 */
object AgentQuestions {
    const val QUESTIONS_FIELD: String = "questions"
    const val ANSWERS_FIELD: String = "answers"

    /** The turn carries the structured `questions` field (not only the legacy shape). */
    fun hasStructuredQuestions(turn: Map<String, JsonValue>): Boolean = structuredQuestions(turn).isNotEmpty()

    /**
     * The questions an open provider turn asks: its `questions`, else its legacy
     * `question` and `options` as one single-select question with no header.
     * Empty when the turn asks nothing.
     */
    fun questions(turn: Map<String, JsonValue>): List<AgentQuestion> {
        if (turn["role"].stringValue() != RegistryEntityEnums.ConvoTurnRole.PROVIDER) return emptyList()
        structuredQuestions(turn).takeIf { it.isNotEmpty() }?.let { return it }
        val options = (turn["options"] as? JsonValue.ArrayValue)?.values.orEmpty()
            .mapNotNull { it.stringValue()?.takeIf(String::isNotBlank) }
        if (options.isEmpty()) return emptyList()
        return listOf(
            AgentQuestion(
                header = null,
                question = turn["question"].stringValue().orEmpty(),
                multiSelect = false,
                options = options.map { AgentQuestionOption(label = it) },
            ),
        )
    }

    /** The `answers` of a user turn, or empty when it has none. */
    fun answers(turn: Map<String, JsonValue>): List<AgentAnswer> =
        array(turn[ANSWERS_FIELD]).mapNotNull { raw ->
            val fields = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
            AgentAnswer(
                chosen = (fields["chosen"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { it.stringValue() },
                otherText = fields["otherText"].stringValue()?.takeIf(String::isNotBlank),
            )
        }

    /**
     * The fields of the user turn that answers [questionTurn] (sequence [questionSequence]).
     * A turn with `questions` gets `answers`, one for each question, plus the legacy
     * `chosen` (the first answer's labels joined by ", ") and `otherText`. A legacy
     * turn gets only the legacy fields. The caller stamps the task's touch.
     */
    fun answerTurn(
        questionTurn: Map<String, JsonValue>,
        questionSequence: Long,
        answers: List<AgentAnswer>,
        timestamp: String,
    ): Map<String, JsonValue> {
        require(answers.isNotEmpty() && answers.none(AgentAnswer::isEmpty)) { "Every question needs an answer" }
        val first = answers.first()
        val chosen = first.chosen.joinToString(", ").take(RegistryEntityLimits.TURN_CHOSEN_MAX.toInt())
        val otherText = first.otherText?.trim()?.takeIf(String::isNotEmpty)
            ?.take(RegistryEntityLimits.TURN_OTHER_TEXT_MAX.toInt())
        return buildMap<String, JsonValue> {
            put("role", JsonValue.StringValue(RegistryEntityEnums.ConvoTurnRole.USER))
            put("step", JsonValue.StringValue(questionTurn["step"].stringValue() ?: RegistryEntityEnums.ConvoTurnStep.WORK))
            if (chosen.isNotEmpty()) put("chosen", JsonValue.StringValue(chosen))
            if (otherText != null) put("otherText", JsonValue.StringValue(otherText))
            if (hasStructuredQuestions(questionTurn)) put(ANSWERS_FIELD, encodeAnswers(answers))
            put("inReplyTo", JsonValue.IntegerValue(questionSequence))
            put("ts", JsonValue.StringValue(timestamp))
        }
    }

    fun encodeAnswers(answers: List<AgentAnswer>): JsonValue.ArrayValue = JsonValue.ArrayValue(
        answers.map { answer ->
            JsonValue.ObjectValue(
                buildMap<String, JsonValue> {
                    put("chosen", JsonValue.ArrayValue(answer.chosen.map(JsonValue::StringValue)))
                    answer.otherText?.trim()?.takeIf(String::isNotEmpty)?.let {
                        put("otherText", JsonValue.StringValue(it.take(RegistryEntityLimits.TURN_OTHER_TEXT_MAX.toInt())))
                    }
                },
            )
        },
    )

    /** One answer as text: the labels joined by ", ", or the Other text. */
    fun answerText(answer: AgentAnswer): String =
        answer.otherText?.takeIf { answer.chosen.isEmpty() }
            ?: (answer.chosen + listOfNotNull(answer.otherText)).joinToString(", ")

    /**
     * The lines a conversation thread shows for an answered user turn: "Header: answer"
     * for each answer, with the header from the question it answers, else the answer
     * alone. Empty when the turn has no `answers` (the thread shows `chosen` then).
     */
    fun answerLines(answerTurn: Map<String, JsonValue>, questionTurn: Map<String, JsonValue>?): List<String> {
        val answers = answers(answerTurn)
        if (answers.isEmpty()) return emptyList()
        val questions = questionTurn?.let { questions(it) }.orEmpty()
        return answers.mapIndexed { index, answer ->
            val header = questions.getOrNull(index)?.header?.takeIf(String::isNotBlank)
            val text = answerText(answer)
            if (header != null && answers.size > 1) "$header: $text" else text
        }
    }

    /** The question texts a thread shows for a provider turn with `questions`, else empty. */
    fun questionLines(turn: Map<String, JsonValue>): List<String> =
        structuredQuestions(turn).map(AgentQuestion::question).filter(String::isNotBlank)

    private fun structuredQuestions(turn: Map<String, JsonValue>): List<AgentQuestion> =
        array(turn[QUESTIONS_FIELD]).mapNotNull { raw ->
            val fields = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
            val question = fields["question"].stringValue()?.takeIf(String::isNotBlank) ?: return@mapNotNull null
            val options = (fields["options"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { option ->
                when (option) {
                    is JsonValue.ObjectValue -> option["label"].stringValue()?.takeIf(String::isNotBlank)?.let { label ->
                        AgentQuestionOption(
                            label = label,
                            description = option["description"].stringValue()?.takeIf(String::isNotBlank),
                            recommended = option["recommended"].booleanValue() == true,
                        )
                    }
                    // A bare label: read it as an option without a description.
                    is JsonValue.StringValue -> option.value.takeIf(String::isNotBlank)?.let { AgentQuestionOption(it) }
                    else -> null
                }
            }
            if (options.isEmpty()) return@mapNotNull null
            AgentQuestion(
                header = fields["header"].stringValue()?.takeIf(String::isNotBlank),
                question = question,
                multiSelect = fields["multiSelect"].booleanValue() == true,
                options = options,
            )
        }

    /** A JSON array, or a JSON text that holds one (a column read as text). */
    private fun array(value: JsonValue?): List<JsonValue> = when (value) {
        is JsonValue.ArrayValue -> value.values
        is JsonValue.StringValue -> (runCatching { JsonValue.parse(value.value) }.getOrNull() as? JsonValue.ArrayValue)?.values.orEmpty()
        else -> emptyList()
    }
}
