package app.septena.desktop

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.septena.core.AgentAnswer
import app.septena.core.AgentQuestions
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.SyncTurn
import app.septena.core.TaskConversation
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.generated.RegistryRules
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.generated.RegistryTaskPageBlockIds
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.ui.AgentQuestionCard
import app.septena.ui.CodeRichText
import app.septena.ui.QuestionCardAnswer
import app.septena.ui.QuestionCardCopy
import app.septena.ui.QuestionCardOption
import app.septena.ui.QuestionCardQuestion
import kotlinx.coroutines.delay
import java.time.Instant

internal sealed interface ConversationEdit {
    data class Read(val sequence: Long) : ConversationEdit
    data class Stop(val stopped: Boolean) : ConversationEdit
    data class Answer(val sequence: Long, val text: String, val other: Boolean = false) : ConversationEdit
    /** One answer for each question of the open turn (ADR 0071). */
    data class Answers(val sequence: Long, val answers: List<AgentAnswer>) : ConversationEdit
    data class Reply(val text: String) : ConversationEdit
}

internal data class DesktopConversation(val state: TaskConversation, val turns: List<SyncTurn>) {
    fun question(): SyncTurn? = turns.lastOrNull()?.takeIf {
        !it.isPending && AgentQuestions.questions(it.fields).isNotEmpty()
    }

    fun canStop(now: Instant): Boolean = !state.evaluate(now).isTerminal &&
        (state.stoppedAt != null || state.assignee == RegistryEntityEnums.ConvoAssignee.CLAUDE || state.isClaimed(now))

    /** Whose move it is while an agent holds the task (`taskDetail.controls`), or null. */
    fun statusControl(now: Instant): String? = when {
        !state.showsAgentStatus(now) -> null
        state.stoppedAt != null -> RegistryTaskDetail.Controls.CONVERSATION_STOPPED
        state.isClaimed(now) -> RegistryTaskDetail.Controls.CONVERSATION_WORKING
        else -> RegistryTaskDetail.Controls.CONVERSATION_WAITING
    }
}

internal fun SyncTurn.choices(): List<String> = (fields["options"] as? JsonValue.ArrayValue)
    ?.values.orEmpty().mapNotNull { it.stringValue() }

/** A turn as thread text. Answered questions show each question, and the answers as "Header: labels". */
private fun SyncTurn.displayText(turns: List<SyncTurn>): String? = when (fields["role"].stringValue()) {
    RegistryEntityEnums.ConvoTurnRole.PROVIDER ->
        AgentQuestions.questionLines(fields).takeIf { it.isNotEmpty() }?.joinToString("\n")
            ?: fields["question"].stringValue() ?: fields["note"].stringValue()
    RegistryEntityEnums.ConvoTurnRole.USER -> {
        val asked = fields["inReplyTo"].longValue()?.let { seq -> turns.firstOrNull { it.sequence == seq } }
        AgentQuestions.answerLines(fields, asked?.fields).takeIf { it.isNotEmpty() }?.joinToString("\n")
            ?: fields["chosen"].stringValue() ?: fields["otherText"].stringValue() ?: fields["note"].stringValue()
    }
    else -> null
}

/** A single-select answer held for the undo window (docs/AGENT_QUESTIONS_SPEC.md §4). */
internal data class HeldDesktopAnswer(val answers: List<QuestionCardAnswer>, val sending: Boolean = false)

/**
 * The answer flow of one open question: the held answer, the write, and the flush on leave. The
 * conversation dialog and the open task share it, so the question card behaves the same in both.
 */
internal class HeldAnswerFlow(
    private val question: SyncTurn?,
    private val onEdit: (ConversationEdit, () -> Unit) -> Unit,
) {
    var held by mutableStateOf<HeldDesktopAnswer?>(null)

    /** Writes the answers as the user turn; [then] runs after the write. */
    fun send(answers: List<QuestionCardAnswer>, then: () -> Unit = {}) {
        val asked = question ?: return
        onEdit(ConversationEdit.Answers(asked.sequence, answers.map { AgentAnswer(it.chosen, it.otherText) })) {
            held = null
            then()
        }
    }

    /** Writes a held answer at once, then runs [then]: the held answer is never lost. */
    fun leave(then: () -> Unit) {
        val pending = held
        if (pending != null && !pending.sending) {
            held = pending.copy(sending = true)
            send(pending.answers, then)
        } else {
            then()
        }
    }
}

@Composable
internal fun rememberHeldAnswerFlow(
    question: SyncTurn?,
    onEdit: (ConversationEdit, () -> Unit) -> Unit,
): HeldAnswerFlow {
    val latestEdit by rememberUpdatedState(onEdit)
    val flow = remember(question?.sequence) { HeldAnswerFlow(question) { edit, done -> latestEdit(edit, done) } }
    // The undo window: Undo drops the held answer; otherwise it is written.
    LaunchedEffect(flow.held) {
        val pending = flow.held ?: return@LaunchedEffect
        if (pending.sending) return@LaunchedEffect
        delay(RegistryRules.ANSWER_UNDO_SECONDS * 1_000L)
        flow.held = pending.copy(sending = true)
        flow.send(pending.answers)
    }
    return flow
}

/** The question card and its undo line (docs/AGENT_QUESTIONS_SPEC.md §3), shared with Android. */
@Composable
internal fun DesktopQuestionCard(
    question: SyncTurn,
    flow: HeldAnswerFlow,
    languageTag: String,
    enabled: Boolean,
    canEdit: Boolean,
) {
    fun localized(text: String) = RegistryCatalog.localizedString(text, languageTag) ?: text
    fun copy(id: String, field: String) = localized(RegistryCatalog.surface(id)?.get(field).stringValue().orEmpty())
    fun action(id: String, field: String = "title") = RegistryCatalog.actionTitle(id, field, languageTag).orEmpty()
    val block = RegistryTaskPageBlockIds.TASK_PAGE_CONVERSATION
    val otherPrompt = RegistryPromptIds.CONVERSATION_OTHER
    AgentQuestionCard(
        key = question.sequence,
        questions = AgentQuestions.questions(question.fields).map { asked ->
            QuestionCardQuestion(
                header = asked.header,
                text = asked.question,
                multiSelect = asked.multiSelect,
                options = asked.options.map { QuestionCardOption(it.label, it.description, it.recommended) },
            )
        },
        copy = QuestionCardCopy(
            kicker = copy(block, "askKicker"),
            recommended = copy(block, "recommendedLabel"),
            submit = copy(block, "submitTitle"),
            cancel = localized("Cancel"),
            other = action(RegistryActionIds.TASK_CONVERSATION_OTHER),
            otherPlaceholder = copy(otherPrompt, "placeholder"),
            otherConfirm = copy(otherPrompt, "confirmTitle"),
        ),
        enabled = canEdit,
        heldAnswer = flow.held?.answers?.firstOrNull(),
        onAnswer = { answers, hold ->
            if (hold) flow.held = HeldDesktopAnswer(answers) else flow.send(answers)
        },
        languageTag = languageTag,
        onCopyCode = { DesktopAwtActions.copyToClipboard(it) },
    )
    flow.held?.takeIf { !it.sending }?.let {
        Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            Text(copy(block, "answeredToast"), style = MaterialTheme.typography.bodyMedium)
            TextButton(enabled = enabled, onClick = { flow.held = null }) {
                Text(action(RegistryActionIds.APP_UNDO))
            }
        }
    }
}

@Composable
internal fun DesktopConversationDialog(
    conversation: DesktopConversation,
    now: Instant,
    languageTag: String,
    enabled: Boolean,
    canWrite: Boolean,
    error: String?,
    onBack: () -> Unit,
    agentRuns: List<app.septena.core.AgentRun> = emptyList(),
    onRetryAgentRun: ((String) -> Unit)? = null,
    onEdit: (ConversationEdit, () -> Unit) -> Unit,
) {
    fun localized(text: String) = RegistryCatalog.localizedString(text, languageTag) ?: text
    fun copy(id: String, field: String) = localized(RegistryCatalog.surface(id)?.get(field).stringValue().orEmpty())
    fun action(id: String, field: String = "title") = RegistryCatalog.actionTitle(id, field, languageTag).orEmpty()
    val question = conversation.question()
    val canEdit = enabled && canWrite
    var reply by remember(question?.sequence) { mutableStateOf("") }
    val flow = rememberHeldAnswerFlow(question, onEdit)
    val block = RegistryTaskPageBlockIds.TASK_PAGE_CONVERSATION

    AlertDialog(
        onDismissRequest = { if (enabled) flow.leave(onBack) },
        title = { Text(copy(block, "label")) },
        text = {
            Column(
                modifier = Modifier.heightIn(max = 400.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                for (turn in conversation.turns) {
                    if (turn == question) continue
                    turn.displayText(conversation.turns)?.let { text ->
                        CodeRichText(
                            text = text,
                            languageTag = languageTag,
                            onCopy = { DesktopAwtActions.copyToClipboard(it) },
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        if (turn.isPending) {
                            Text(localized("Pending"), style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
                if (question != null) {
                    DesktopQuestionCard(question, flow, languageTag, enabled, canEdit)
                }
                conversation.statusControl(now)?.let { status ->
                    val controls = RegistryCatalog.surface(RegistryTaskDetail.ID)?.fields?.get("controls") as? JsonValue.ObjectValue
                    Text(
                        localized(controls?.fields?.get(status).stringValue().orEmpty()),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (canWrite && question == null) {
                    val prompt = RegistryPromptIds.CONVERSATION_REPLY
                    OutlinedTextField(
                        value = reply,
                        onValueChange = { reply = it },
                        label = { Text(copy(prompt, "placeholder")) },
                        enabled = enabled,
                        minLines = 2,
                        maxLines = 4,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Button(enabled = canEdit && reply.isNotBlank(), onClick = {
                        onEdit(ConversationEdit.Reply(reply)) { reply = "" }
                    }) { Text(copy(prompt, "confirmTitle")) }
                }
                if (agentRuns.isNotEmpty()) {
                    DesktopAgentRunsList(
                        runs = agentRuns,
                        languageTag = languageTag,
                        canRetry = canEdit && conversation.state.stoppedAt == null,
                        onRetry = onRetryAgentRun,
                    )
                }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        dismissButton = if (canWrite && conversation.canStop(now)) {
            {
                val stopped = conversation.state.stoppedAt != null
                TextButton(enabled = enabled, onClick = { onEdit(ConversationEdit.Stop(!stopped)) {} }) {
                    Text(action(RegistryActionIds.TASK_CONVERSATION_STOP, if (stopped) "activeTitle" else "title"))
                }
            }
        } else null,
        confirmButton = { TextButton(enabled = enabled, onClick = { flow.leave(onBack) }) { Text(localized("Back")) } },
    )
}

/** Compact list of agent runs under the thread (docs/TASK_FACTORY_SPEC.md §9, #1914). */
@Composable
internal fun DesktopAgentRunsList(
    runs: List<app.septena.core.AgentRun>,
    languageTag: String,
    canRetry: Boolean,
    onRetry: ((String) -> Unit)?,
) {
    val runsCopy = remember(languageTag) { app.septena.core.AgentAccessCopy.load(languageTag).runs }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            text = runsCopy.title,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        runs.forEachIndexed { idx, run ->
            val header = listOfNotNull(
                runsCopy.stateTitle(run.state),
                run.agentName?.takeIf(String::isNotBlank),
                (run.endedAt ?: run.startedAt).take(16).replace('T', ' '),
            ).joinToString(" · ")
            Text(
                text = header,
                style = MaterialTheme.typography.bodySmall,
                color = if (run.state == "failed") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
            )
            runsCopy.reasonText(run)?.let { reason ->
                Text(
                    text = reason,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (idx == 0 && run.state == "failed" && canRetry && onRetry != null) {
                TextButton(onClick = { onRetry(run.id) }) {
                    Text(runsCopy.tryAgain)
                }
            }
        }
    }
}
