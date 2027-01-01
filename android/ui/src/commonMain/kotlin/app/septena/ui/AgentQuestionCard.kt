package app.septena.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

/** One option row of an agent question card (docs/AGENT_QUESTIONS_SPEC.md §3). */
data class QuestionCardOption(
    val label: String,
    val description: String? = null,
    val recommended: Boolean = false,
)

/** One question of the card. [header] is null for a legacy question. */
data class QuestionCardQuestion(
    val header: String?,
    val text: String,
    val multiSelect: Boolean,
    val options: List<QuestionCardOption>,
)

/** The answer to one question: the picked labels, or the text typed in Other. */
data class QuestionCardAnswer(
    val chosen: List<String>,
    val otherText: String? = null,
) {
    val isEmpty: Boolean get() = chosen.isEmpty() && otherText.isNullOrBlank()

    /** The labels joined by ", ", or the Other text. */
    val text: String get() = (chosen + listOfNotNull(otherText?.takeIf(String::isNotBlank))).joinToString(", ")
}

/** The registry copy the card shows (surfaces.json `taskPage.conversation`, prompts.text `conversationOther`). */
data class QuestionCardCopy(
    val kicker: String,
    val recommended: String,
    val submit: String,
    val cancel: String,
    val other: String,
    val otherPlaceholder: String,
    val otherConfirm: String,
)

/** 48dp: the Material touch target, the match for the 44pt agent prompt targets. */
val AgentPromptTargetHeight = 48.dp

/**
 * The card for one provider turn that asks (docs/AGENT_QUESTIONS_SPEC.md §3, §4).
 *
 * One single-select question: a tap on an option (or Other's confirm) calls
 * [onAnswer] with `held = true`; the caller holds the answer for the undo window
 * and passes it back as [heldAnswer], which the card shows as chosen.
 * Several questions or a multi-select question: a tap picks (or toggles) and moves
 * on; the last step lists every answer with Submit and Cancel. Submit calls
 * [onAnswer] with `held = false`: the caller writes at once.
 *
 * [key] names the turn: the picks reset when it changes.
 */
@Composable
fun AgentQuestionCard(
    key: Any,
    questions: List<QuestionCardQuestion>,
    copy: QuestionCardCopy,
    enabled: Boolean,
    heldAnswer: QuestionCardAnswer?,
    onAnswer: (answers: List<QuestionCardAnswer>, held: Boolean) -> Unit,
    modifier: Modifier = Modifier,
    languageTag: String = "en",
    onCopyCode: ((String) -> Unit)? = null,
) {
    if (questions.isEmpty()) return
    val count = questions.size
    val oneTap = count == 1 && !questions[0].multiSelect
    // The step: a question index, or [count] for the Submit step.
    var step by remember(key) { mutableStateOf(0) }
    val picks = remember(key) { mutableStateMapOf<Int, QuestionCardAnswer>() }
    val otherDrafts = remember(key) { mutableStateMapOf<Int, String>() }
    var otherOpen by remember(key) { mutableStateOf<Int?>(null) }
    val canAct = enabled && heldAnswer == null

    fun nextOpenStep(from: Int): Int =
        ((from + 1) until count).firstOrNull { picks[it]?.isEmpty != false }
            ?: (0 until count).firstOrNull { picks[it]?.isEmpty != false }
            ?: count

    fun pick(index: Int, answer: QuestionCardAnswer) {
        otherOpen = null
        if (oneTap) {
            onAnswer(listOf(answer), true)
            return
        }
        picks[index] = answer
        step = nextOpenStep(index)
    }

    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(copy.kicker, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

        if (count > 1) {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                questions.forEachIndexed { index, question ->
                    val answered = picks[index]?.isEmpty == false
                    FilterChip(
                        selected = step == index,
                        onClick = { otherOpen = null; step = index },
                        enabled = canAct,
                        label = { Text(question.header ?: "${index + 1}") },
                        leadingIcon = if (answered) {
                            { CheckMark(MaterialTheme.colorScheme.primary) }
                        } else null,
                    )
                }
                FilterChip(
                    selected = step == count,
                    onClick = { otherOpen = null; step = count },
                    enabled = canAct && (0 until count).all { picks[it]?.isEmpty == false },
                    label = { Text(copy.submit) },
                )
            }
        }

        if (step < count) {
            val index = step
            val question = questions[index]
            // The header chip shows on a lone question; with several, the progress row carries the headers.
            if (count == 1 && !question.header.isNullOrBlank()) {
                Text(
                    question.header,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier
                        .clip(RoundedCornerShape(50))
                        .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.14f))
                        .padding(horizontal = 8.dp, vertical = 3.dp),
                )
            }
            if (onCopyCode != null) {
                CodeRichText(
                    text = question.text,
                    languageTag = languageTag,
                    onCopy = onCopyCode,
                    style = MaterialTheme.typography.titleMedium,
                )
            } else {
                Text(question.text, style = MaterialTheme.typography.titleMedium)
            }
            question.options.forEach { option ->
                val current = if (oneTap) heldAnswer else picks[index]
                val selected = current?.chosen?.contains(option.label) == true
                QuestionOptionRow(
                    option = option,
                    recommendedLabel = copy.recommended,
                    multiSelect = question.multiSelect,
                    selected = selected,
                    enabled = canAct,
                    onClick = {
                        if (question.multiSelect) {
                            val chosen = picks[index]?.chosen.orEmpty()
                            val toggled = if (option.label in chosen) chosen - option.label else chosen + option.label
                            // Keep the options' order, so the answer reads like the question.
                            picks[index] = QuestionCardAnswer(question.options.map { it.label }.filter { it in toggled })
                        } else {
                            pick(index, QuestionCardAnswer(listOf(option.label)))
                        }
                    },
                )
            }
            // A multi-select question moves on with this button: to the next question (its header) or Submit.
            if (question.multiSelect && picks[index]?.isEmpty == false) {
                val next = nextOpenStep(index)
                Button(
                    onClick = { otherOpen = null; step = next },
                    enabled = canAct,
                    modifier = Modifier.fillMaxWidth().heightIn(min = AgentPromptTargetHeight),
                ) {
                    Text(if (next < count) (questions[next].header ?: "${next + 1}") + " ›" else copy.submit)
                }
            }
            if (otherOpen == index) {
                AgentPromptField(
                    value = otherDrafts[index].orEmpty(),
                    onValueChange = { otherDrafts[index] = it },
                    label = copy.otherPlaceholder,
                    minLines = 3,
                    confirmTitle = copy.otherConfirm,
                    cancelTitle = copy.cancel,
                    enabled = canAct,
                    onSend = {
                        val text = otherDrafts[index].orEmpty().trim()
                        if (text.isNotEmpty()) pick(index, QuestionCardAnswer(emptyList(), text))
                    },
                    onCancel = { otherOpen = null },
                )
            } else {
                val otherAnswer = (if (oneTap) heldAnswer else picks[index])?.otherText
                QuestionOptionRow(
                    option = QuestionCardOption(label = copy.other, description = otherAnswer),
                    recommendedLabel = copy.recommended,
                    multiSelect = false,
                    selected = otherAnswer != null,
                    enabled = canAct,
                    onClick = {
                        otherDrafts[index] = otherDrafts[index] ?: otherAnswer.orEmpty()
                        otherOpen = index
                    },
                )
            }
        } else {
            // The Submit step: each header with its answer. It is the review, so Submit writes at once.
            questions.forEachIndexed { index, question ->
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(enabled = canAct) { step = index }
                        .padding(vertical = 4.dp),
                ) {
                    Text(
                        question.header ?: question.text,
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(picks[index]?.text.orEmpty(), style = MaterialTheme.typography.bodyLarge)
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                // Cancel keeps the picks and goes back to the first question.
                TextButton(
                    onClick = { step = 0 },
                    enabled = canAct,
                    modifier = Modifier.heightIn(min = AgentPromptTargetHeight),
                ) {
                    Text(copy.cancel)
                }
                Button(
                    onClick = {
                        val answers = (0 until count).map { picks[it] ?: QuestionCardAnswer(emptyList()) }
                        if (answers.none(QuestionCardAnswer::isEmpty)) onAnswer(answers, false)
                    },
                    enabled = canAct && (0 until count).all { picks[it]?.isEmpty == false },
                    modifier = Modifier.heightIn(min = AgentPromptTargetHeight),
                ) {
                    Text(copy.submit)
                }
            }
        }
    }
}

/** A full-width option row: label, Recommended mark, description; a checkbox first for multi-select. */
@Composable
private fun QuestionOptionRow(
    option: QuestionCardOption,
    recommendedLabel: String,
    multiSelect: Boolean,
    selected: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(12.dp)
    val colors = MaterialTheme.colorScheme
    val border = BorderStroke(1.dp, if (selected) colors.primary else colors.outlineVariant)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = AgentPromptTargetHeight)
            .clip(shape)
            .background(if (selected) colors.secondaryContainer else Color.Transparent)
            .border(border, shape)
            .clickable(
                enabled = enabled,
                role = if (multiSelect) Role.Checkbox else Role.Button,
                onClick = onClick,
            )
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (multiSelect) {
            Checkbox(checked = selected, onCheckedChange = null, enabled = enabled)
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    option.label,
                    style = MaterialTheme.typography.bodyLarge,
                    color = if (selected) colors.onSecondaryContainer else colors.onSurface,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (option.recommended) {
                    Text(recommendedLabel, style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant)
                }
            }
            option.description?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            }
        }
        if (selected && !multiSelect) CheckMark(colors.primary)
    }
}

/** A small check mark, drawn so the shared UI needs no icon set. */
@Composable
private fun CheckMark(tint: Color) {
    Canvas(modifier = Modifier.size(16.dp)) {
        val stroke = 2.dp.toPx()
        val w = size.width
        val h = size.height
        drawLine(tint, Offset(w * 0.18f, h * 0.52f), Offset(w * 0.42f, h * 0.76f), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(tint, Offset(w * 0.42f, h * 0.76f), Offset(w * 0.84f, h * 0.28f), strokeWidth = stroke, cap = StrokeCap.Round)
    }
}

/**
 * "Tell the agent instead" (docs/AGENT_PROMPT_SPEC.md): a multi-line field that grows
 * to about six lines, a primary send button and Cancel. The field takes focus when it
 * appears. The draft lives in the caller's state, so Cancel keeps it for the next open.
 */
@Composable
fun AgentPromptField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    minLines: Int,
    confirmTitle: String,
    cancelTitle: String,
    enabled: Boolean,
    onSend: () -> Unit,
    onCancel: () -> Unit,
) {
    val focusRequester = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focusRequester.requestFocus() } }
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label) },
        modifier = Modifier.fillMaxWidth().focusRequester(focusRequester),
        enabled = enabled,
        singleLine = false,
        minLines = minLines,
        maxLines = 6,
    )
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TextButton(onClick = onCancel, modifier = Modifier.heightIn(min = AgentPromptTargetHeight)) {
            Text(cancelTitle)
        }
        Button(
            onClick = onSend,
            enabled = enabled && value.isNotBlank(),
            modifier = Modifier.heightIn(min = AgentPromptTargetHeight),
        ) {
            Text(confirmTitle)
        }
    }
}
