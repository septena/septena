package app.septena.desktop

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.septena.core.AgentAnswer
import app.septena.core.AgentQuestions
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.SyncRecord
import app.septena.core.SyncTurn
import app.septena.core.TaskConversation
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.generated.RegistryRules
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.generated.RegistryTaskPageBlockIds
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.ui.AgentPromptField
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
    /** Sends a reviewed task back to the agent with a follow-up note (#412, #1524). */
    data class SendBack(val note: String) : ConversationEdit
}

/**
 * Which part of the conversation a block draws (matching Android `ConversationPart`).
 * The Answer page (review depth) draws [PROMPT] right after the header and [THREAD]
 * at the conversation block's place; the full page draws [ALL] inside the Discuss card.
 */
internal enum class DesktopConversationPart { ALL, PROMPT, THREAD }

internal data class DesktopConversation(
    val state: TaskConversation,
    val turns: List<SyncTurn>,
    val record: SyncRecord? = null,
) {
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
 * inline Discuss card and the Answer depth share it so a held answer is never lost.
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
    onCopyCode: ((String) -> Unit)? = null,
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
        onCopyCode = { (onCopyCode ?: DesktopAwtActions::copyToClipboard)(it) },
    )
    flow.held?.takeIf { !it.sending }?.let {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(copy(block, "answeredToast"), style = MaterialTheme.typography.bodyMedium)
            TextButton(enabled = enabled, onClick = { flow.held = null }) {
                Text(action(RegistryActionIds.APP_UNDO))
            }
        }
    }
}

/**
 * Inline conversation rendered inside the Discuss card under the attributes (at `PAGE` depth)
 * or split into [DesktopConversationPart.PROMPT] + [DesktopConversationPart.THREAD] on the Answer page
 * (`REVIEW` depth). Preserves agent runs (#1914), review image preview (#1915), and copyable code (#1918).
 */
@Composable
internal fun DesktopConversationContent(
    taskId: String,
    conversation: DesktopConversation,
    questionFlow: HeldAnswerFlow,
    now: Instant,
    languageTag: String,
    enabled: Boolean,
    isEditableTask: Boolean,
    heading: String? = null,
    part: DesktopConversationPart = DesktopConversationPart.ALL,
    openSendBackInitially: Boolean = false,
    attachments: List<DesktopAttachmentItem> = emptyList(),
    agentRuns: List<app.septena.core.AgentRun> = emptyList(),
    onRetryAgentRun: ((String) -> Unit)? = null,
    onCopyText: ((String) -> Unit)? = null,
    onOpenUrl: ((String) -> Unit)? = null,
    onLoadReviewImage: (suspend (attachmentId: String, maxPixel: Int) -> androidx.compose.ui.graphics.ImageBitmap?)? = null,
    onOpenReviewImage: ((attachmentId: String) -> Unit)? = null,
    onAcceptReview: (() -> Unit)? = null,
    onEdit: (ConversationEdit, () -> Unit) -> Unit,
) {
    fun localized(text: String) = RegistryCatalog.localizedString(text, languageTag) ?: text
    val convoCopy = remember(languageTag) {
        RegistryCatalog.surface(RegistryTaskPageBlockIds.TASK_PAGE_CONVERSATION)?.fields
    }
    val detailControls = remember(languageTag) {
        (RegistryCatalog.surface(RegistryTaskDetail.ID)?.fields?.get("controls") as? JsonValue.ObjectValue)?.fields.orEmpty()
    }
    fun control(id: String) = localized(detailControls[id].stringValue().orEmpty())
    fun action(id: String, field: String = "title") = RegistryCatalog.actionTitle(id, field, languageTag).orEmpty()

    val openQuestion = conversation.question()?.takeIf { isEditableTask }
    val copyCode: (String) -> Unit = { (onCopyText ?: DesktopAwtActions::copyToClipboard)(it) }
    var replyOpen by remember(taskId) { mutableStateOf(false) }
    var replyDraft by remember(taskId, openQuestion?.sequence) { mutableStateOf("") }

    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (!heading.isNullOrBlank() && part != DesktopConversationPart.PROMPT) {
            Text(heading, style = MaterialTheme.typography.titleSmall)
        }
        if (part != DesktopConversationPart.PROMPT) {
            for (turn in conversation.turns) {
                if (turn == openQuestion) continue
                turn.displayText(conversation.turns)?.let { text ->
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        CodeRichText(
                            text = text,
                            languageTag = languageTag,
                            onCopy = copyCode,
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        if (turn.fields["role"].stringValue() == RegistryEntityEnums.ConvoTurnRole.PROVIDER) {
                            DesktopProviderLine(turn.fields["provider"].stringValue(), convoCopy, languageTag)
                        }
                        if (turn.isPending) {
                            Text(localized("Pending"), style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
            }
            conversation.record?.let { rec ->
                DesktopConversationArtifact(rec, languageTag, copyCode, onOpenUrl)
            }
        }

        if (openQuestion != null) {
            if (part != DesktopConversationPart.THREAD) {
                DesktopProviderLine(openQuestion.fields["provider"].stringValue(), convoCopy, languageTag)
                DesktopQuestionCard(
                    question = openQuestion,
                    flow = questionFlow,
                    languageTag = languageTag,
                    enabled = enabled,
                    canEdit = enabled && isEditableTask,
                    onCopyCode = copyCode,
                )
            }
        } else if (conversation.state.needsHumanReview && isEditableTask) {
            if (part != DesktopConversationPart.THREAD) {
                DesktopReviewPromptCard(
                    conversation = conversation,
                    attachments = attachments,
                    languageTag = languageTag,
                    enabled = enabled,
                    openSendBackInitially = openSendBackInitially,
                    onCopyText = onCopyText,
                    onLoadReviewImage = onLoadReviewImage,
                    onOpenReviewImage = onOpenReviewImage,
                    onAcceptReview = onAcceptReview,
                    onSendBack = { note, done -> onEdit(ConversationEdit.SendBack(note), done) },
                )
            }
        } else if (part != DesktopConversationPart.PROMPT) {
            DesktopConversationStatusLine(
                conversation = conversation,
                now = now,
                languageTag = languageTag,
                enabled = enabled && isEditableTask,
                control = ::control,
                onOpenUrl = onOpenUrl,
                onToggleStopped = {
                    val stopped = conversation.state.stoppedAt != null
                    onEdit(ConversationEdit.Stop(!stopped)) {}
                },
            )
        }

        if (part != DesktopConversationPart.PROMPT && isEditableTask && openQuestion == null && !conversation.state.needsHumanReview) {
            val replyPromptFields = remember(languageTag) {
                RegistryCatalog.surface(RegistryPromptIds.CONVERSATION_REPLY)?.fields
            }
            val placeholder = localized(replyPromptFields?.get("placeholder").stringValue().orEmpty())
            val confirmTitle = localized(replyPromptFields?.get("confirmTitle").stringValue().orEmpty())
                .ifEmpty { action(RegistryActionIds.TASK_CONVERSATION_SEND) }
            if (replyOpen) {
                AgentPromptField(
                    value = replyDraft,
                    onValueChange = { replyDraft = it },
                    label = placeholder,
                    minLines = 2,
                    confirmTitle = confirmTitle,
                    cancelTitle = localized("Cancel"),
                    enabled = enabled,
                    onSend = {
                        val clean = replyDraft.trim()
                        if (clean.isNotEmpty()) {
                            onEdit(ConversationEdit.Reply(clean)) {
                                replyDraft = ""
                                replyOpen = false
                            }
                        }
                    },
                    onCancel = { replyOpen = false },
                )
            } else {
                TextButton(enabled = enabled, onClick = { replyOpen = true }) {
                    Text(action(RegistryActionIds.TASK_CONVERSATION_REPLY))
                }
            }
        }

        if (part != DesktopConversationPart.PROMPT) {
            conversation.record?.fields?.get(RegistryEntityFields.Convo.ACCEPTANCE)
                .stringValue()
                ?.takeIf(String::isNotBlank)
                ?.let { acceptance ->
                    HorizontalDivider()
                    Text(
                        text = control(RegistryTaskDetail.Controls.CONVERSATION_DONE_WHEN)
                            .replace("{acceptance}", acceptance),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            if (agentRuns.isNotEmpty()) {
                HorizontalDivider()
                DesktopAgentRunsList(
                    runs = agentRuns,
                    languageTag = languageTag,
                    canRetry = enabled && isEditableTask && conversation.state.stoppedAt == null,
                    onRetry = onRetryAgentRun,
                )
            }
        }
    }
}

@Composable
private fun DesktopProviderLine(provider: String?, copy: Map<String, JsonValue>?, languageTag: String) {
    val key = when (provider) {
        "onDevice" -> "turnFromOnDevice"
        "claude" -> "turnFromClaude"
        "applePCC" -> "turnFromCloud"
        else -> return
    }
    val raw = copy?.get(key).stringValue().orEmpty()
    val text = RegistryCatalog.localizedString(raw, languageTag) ?: raw
    if (text.isNotBlank()) {
        Text(
            text = text,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun DesktopConversationArtifact(
    record: SyncRecord,
    languageTag: String,
    onCopyCode: (String) -> Unit,
    onOpenUrl: ((String) -> Unit)?,
) {
    val artifact = record.fields[RegistryEntityFields.Convo.ARTIFACT] as? JsonValue.ObjectValue ?: return
    val title = artifact.fields["title"].stringValue() ?: return
    val body = artifact.fields["body"].stringValue().orEmpty()
    val refs = (artifact.fields["refs"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { it.stringValue() }
    OutlinedCard(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(title, style = MaterialTheme.typography.labelLarge)
            if (body.isNotBlank()) {
                CodeRichText(
                    text = body,
                    languageTag = languageTag,
                    onCopy = onCopyCode,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            for (ref in refs) {
                val isLink = ref.startsWith("https://") || ref.startsWith("http://")
                Text(
                    text = ref,
                    style = MaterialTheme.typography.bodySmall,
                    color = if (isLink && onOpenUrl != null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = if (isLink && onOpenUrl != null) Modifier.clickable { onOpenUrl(ref) } else Modifier,
                )
            }
        }
    }
}

@Composable
private fun DesktopConversationStatusLine(
    conversation: DesktopConversation,
    now: Instant,
    languageTag: String,
    enabled: Boolean,
    control: (String) -> String,
    onOpenUrl: ((String) -> Unit)?,
    onToggleStopped: () -> Unit,
) {
    val handoff = conversation.record?.fields?.get(RegistryEntityFields.Convo.HANDOFF) as? JsonValue.ObjectValue
    if (handoff != null) {
        val instruction = handoff.fields["instruction"].stringValue().orEmpty()
        val payload = handoff.fields["payload"].stringValue()?.takeIf(String::isNotBlank)
        val url = when (handoff.fields["actionType"].stringValue()) {
            RegistryEntityEnums.ConvoHandoffActionType.OPEN_URL ->
                payload?.takeIf { it.startsWith("https://") || it.startsWith("http://") }
            RegistryEntityEnums.ConvoHandoffActionType.COMPOSE -> payload?.let { "mailto:$it" }
            RegistryEntityEnums.ConvoHandoffActionType.CALL -> payload?.let { "tel:$it" }
            else -> null
        }
        if (url != null && onOpenUrl != null) {
            Button(onClick = { onOpenUrl(url) }, modifier = Modifier.fillMaxWidth()) { Text(instruction) }
        } else if (instruction.isNotBlank()) {
            Text(instruction, style = MaterialTheme.typography.bodyMedium)
        }
        return
    }
    val evaluated = conversation.state.evaluate(now)
    if (evaluated.isTerminal) {
        val wontDo = conversation.state.endState == RegistryEntityEnums.ConvoEndState.WONT_DO
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                control(if (wontDo) RegistryTaskDetail.Controls.CONVERSATION_WONT_DO else RegistryTaskDetail.Controls.CONVERSATION_RESOLVED),
                style = MaterialTheme.typography.bodyMedium,
            )
            conversation.state.endStateNote?.takeIf(String::isNotBlank)?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        return
    }
    conversation.statusControl(now)?.let { statusKey ->
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = control(statusKey),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            if (conversation.canStop(now)) {
                val stopped = conversation.state.stoppedAt != null
                TextButton(enabled = enabled, onClick = onToggleStopped) {
                    Text(
                        RegistryCatalog.actionTitle(
                            RegistryActionIds.TASK_CONVERSATION_STOP,
                            if (stopped) "activeTitle" else "title",
                            languageTag,
                        ).orEmpty(),
                    )
                }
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
    val question = conversation.question()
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
                DesktopConversationContent(
                    taskId = conversation.record?.id.orEmpty(),
                    conversation = conversation,
                    questionFlow = flow,
                    now = now,
                    languageTag = languageTag,
                    enabled = enabled,
                    isEditableTask = canWrite,
                    agentRuns = agentRuns,
                    onRetryAgentRun = onRetryAgentRun,
                    onEdit = onEdit,
                )
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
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
