package app.septena.android.ui

import android.text.format.DateUtils
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.core.AgentAnswer
import app.septena.core.AgentQuestions
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.ReviewImagePicker
import app.septena.core.SyncRecord
import app.septena.core.SyncTurn
import app.septena.core.TaskConversation
import app.septena.core.WireTimestamp
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.generated.RegistryRules
import app.septena.core.generated.RegistryTaskPageBlockIds
import app.septena.core.stringValue
import app.septena.ui.AgentPromptField
import app.septena.ui.AgentQuestionCard
import app.septena.ui.CodeRichText
import app.septena.ui.QuestionCardAnswer
import app.septena.ui.QuestionCardCopy
import app.septena.ui.QuestionCardOption
import app.septena.ui.QuestionCardQuestion
import app.septena.ui.ReviewImagePreview
import app.septena.ui.ReviewImagePreviewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant

private data class ConversationLine(
    val sequence: Long,
    val role: String,
    val step: String?,
    val question: String?,
    val options: List<String>,
    val chosen: String?,
    val otherText: String?,
    val note: String?,
    val inReplyTo: Long?,
    /** Which model wrote a provider turn: onDevice, claude or applePCC. */
    val provider: String?,
    /** The turn as stored, for the structured questions and answers (ADR 0071). */
    val fields: Map<String, JsonValue>,
)

/**
 * Which part of the conversation a section draws. The Answer page (review depth,
 * docs/AGENT_QUESTIONS_SPEC.md §2) draws the PROMPT right after the header and the
 * THREAD at the block's place; every other page draws ALL.
 */
internal enum class ConversationPart { ALL, PROMPT, THREAD }

/** A single-select answer held for the undo window (spec §4) before its turn is written. */
private data class HeldAnswer(
    val questionSequence: Long,
    val questionFields: Map<String, JsonValue>,
    val answers: List<QuestionCardAnswer>,
    val written: Boolean = false,
)

private data class ConversationSectionData(
    val record: SyncRecord,
    val conversation: TaskConversation,
    val turns: List<ConversationLine>,
    val reviewImagePreview: ReviewImagePreviewModel?,
)

@Composable
internal fun TaskConversationSection(
    graph: AndroidAppGraph,
    taskId: String,
    isTaskOpen: Boolean,
    canWrite: Boolean,
    heading: String? = null,
    openSendBackInitially: Boolean = false,
    part: ConversationPart = ConversationPart.ALL,
) {
    val dataVersion by graph.sync.dataVersion.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val view = LocalView.current
    val languageTag = LocalConfiguration.current.locales[0].toLanguageTag()
    val onCopyCode: (String) -> Unit = remember(context, view, languageTag) {
        { code -> copyCodeToClipboard(context, view, code, languageTag) }
    }
    val scope = rememberCoroutineScope()
    var data by remember(taskId) { mutableStateOf<ConversationSectionData?>(null) }
    var replyVisible by remember(taskId) { mutableStateOf(false) }
    var replyText by remember(taskId) { mutableStateOf("") }
    var sendBackVisible by remember(taskId, openSendBackInitially) { mutableStateOf(openSendBackInitially) }
    var sendBackText by remember(taskId) { mutableStateOf("") }
    var busy by remember(taskId) { mutableStateOf(false) }
    var held by remember(taskId) { mutableStateOf<HeldAnswer?>(null) }

    /**
     * Writes the held answer now. Runs at the end of the undo window, and at once when
     * the page closes, the app goes to the background or another task opens (spec §4).
     * The write outlives this screen. It stamps the task's touch like every answer.
     */
    fun writeHeld() {
        val pending = held ?: return
        if (pending.written) return
        held = pending.copy(written = true)
        val fields = AgentQuestions.answerTurn(
            questionTurn = pending.questionFields,
            questionSequence = pending.questionSequence,
            answers = pending.answers.map { AgentAnswer(it.chosen, it.otherText) },
            timestamp = WireTimestamp.format(graph.clock.now()),
        )
        graph.launch {
            appendUserTurn(graph, taskId, fields)
            graph.sync.noteLocalChange()
            graph.sync.requestSync()
        }
    }

    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner, taskId) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) writeHeld()
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            writeHeld()
        }
    }

    LaunchedEffect(graph, taskId, dataVersion, languageTag) {
        data = withContext(Dispatchers.IO) {
            val record = graph.taskStore.record(RegistryEntityNames.CONVO, taskId)
                ?: SyncRecord(RegistryEntityNames.CONVO, taskId, emptyMap())
            val turns = graph.taskStore.turns(taskId)
            val conversation = TaskConversation.from(record, turns)
            val reviewImagePreview = if (conversation.needsHumanReview) {
                ReviewImagePicker.pickFromRecords(graph.attachments.attachments(taskId))?.let { picked ->
                    val filename = graph.attachments.filename(picked.item)
                    ReviewImagePreviewModel(
                        attachmentId = picked.item.id,
                        filename = filename,
                        contentType = graph.attachments.mimeType(picked.item),
                        extraCount = picked.extraCount,
                        isElsewhere = graph.attachments.isElsewhere(picked.item),
                        accessibilityLabel = ReviewImagePicker.accessibilityLabel(filename, languageTag),
                    )
                }
            } else {
                null
            }
            ConversationSectionData(
                record = record,
                conversation = conversation,
                turns = turns.sortedBy(SyncTurn::sequence).map(SyncTurn::asConversationLine),
                reviewImagePreview = reviewImagePreview,
            )
        }
    }

    val current = data ?: return
    val conversation = current.conversation
    val allRuns by graph.agentRuns.runs.collectAsStateWithLifecycle()
    val taskRuns = remember(allRuns, taskId) { allRuns.filter { it.taskId == taskId } }
    var retryingRunId by remember(taskId) { mutableStateOf<String?>(null) }
    var retryMessage by remember(taskId) { mutableStateOf<String?>(null) }
    LaunchedEffect(taskId, conversation.thread.lastOrNull()?.sequence) {
        app.septena.ui.AgentReads.mark(taskId, conversation)
        val sequence = app.septena.ui.AgentReads.pending(conversation) ?: return@LaunchedEffect
        if (canWrite && isTaskOpen) {
            runCatching { withContext(Dispatchers.IO) { graph.conversationMutator.markRead(taskId, sequence) } }
                .onSuccess { graph.sync.noteLocalChange(); graph.sync.requestSync() }
        }
    }
    if (!conversation.hasStarted && !conversation.isHandedToClaude && taskRuns.isEmpty()) {
        if (part != ConversationPart.PROMPT) DiscussStart(graph, taskId, isTaskOpen, canWrite, languageTag)
        return
    }

    // The open question: the last turn is a provider turn that asks (its `questions`, or the legacy options).
    val openQuestion = current.turns.lastOrNull()?.takeIf {
        it.role == RegistryEntityEnums.ConvoTurnRole.PROVIDER && AgentQuestions.questions(it.fields).isNotEmpty()
    }
    val openQuestions = openQuestion?.let { AgentQuestions.questions(it.fields) }.orEmpty()
    val transcript = if (openQuestion == null) current.turns else current.turns.dropLast(1)
    val stopTitle = RegistryCatalog.actionTitle(
        RegistryActionIds.TASK_CONVERSATION_STOP,
        field = if (conversation.stoppedAt != null) "activeTitle" else "title",
        languageTag = languageTag,
    ).orEmpty()
    val otherTitle = RegistryCatalog.actionTitle(RegistryActionIds.TASK_CONVERSATION_OTHER, languageTag = languageTag).orEmpty()
    val sendTitle = RegistryCatalog.actionTitle(RegistryActionIds.TASK_CONVERSATION_SEND, languageTag = languageTag).orEmpty()
    val replyTitle = RegistryCatalog.actionTitle(RegistryActionIds.TASK_CONVERSATION_REPLY, languageTag = languageTag).orEmpty()
    val otherPrompt = conversationTextPrompt(RegistryPromptIds.CONVERSATION_OTHER, languageTag)
    val replyPrompt = conversationTextPrompt(RegistryPromptIds.CONVERSATION_REPLY, languageTag)
    val sendBackPrompt = conversationTextPrompt(RegistryPromptIds.SEND_BACK_REVIEW, languageTag)
    val acceptTitle = RegistryCatalog.actionTitle(RegistryActionIds.TASK_ACCEPT_REVIEW, languageTag = languageTag).orEmpty()
    val sendBackTitle = RegistryCatalog.actionTitle(RegistryActionIds.TASK_SEND_BACK_REVIEW, languageTag = languageTag).orEmpty()
    fun localized(key: String) = RegistryCatalog.localizedString(key, languageTag) ?: key
    val cancelTitle = localized("Cancel")
    // The kickers never name one agent: several can hand off.
    val promptCopy = RegistryCatalog.surface(RegistryTaskPageBlockIds.TASK_PAGE_CONVERSATION)?.fields
    val askKicker = registryText(promptCopy?.get("askKicker").stringValue(), languageTag)
    val reviewRequested = registryText(promptCopy?.get("reviewKicker").stringValue(), languageTag)
    val reviewKicker = relativeAgo(conversation.endStateAt)?.let { "$reviewRequested · $it" } ?: reviewRequested
    val readyForReview = registryText(promptCopy?.get("reviewFallback").stringValue(), languageTag)
    val answeredToast = registryText(promptCopy?.get("answeredToast").stringValue(), languageTag)
    val undoTitle = RegistryCatalog.actionTitle(RegistryActionIds.APP_UNDO, languageTag = languageTag).orEmpty()
    val questionCopy = QuestionCardCopy(
        kicker = relativeAgo(conversation.lastTurnAt)?.let { "$askKicker · $it" } ?: askKicker,
        recommended = registryText(promptCopy?.get("recommendedLabel").stringValue(), languageTag),
        submit = registryText(promptCopy?.get("submitTitle").stringValue(), languageTag),
        cancel = cancelTitle,
        other = otherTitle,
        otherPlaceholder = otherPrompt.placeholder,
        otherConfirm = otherPrompt.confirmTitle.ifEmpty { sendTitle },
    )

    // The undo window of a held answer: "Answered" with Undo in the app's snackbar.
    // Undo drops the answer and the card opens again; otherwise the turn is written.
    val toastHost = LocalToastHost.current
    LaunchedEffect(held) {
        val pending = held ?: return@LaunchedEffect
        if (pending.written) return@LaunchedEffect
        val windowMs = RegistryRules.ANSWER_UNDO_SECONDS * 1_000L
        val undone = if (toastHost == null) {
            delay(windowMs)
            false
        } else {
            withTimeoutOrNull(windowMs) {
                toastHost.showSnackbar(
                    message = answeredToast,
                    actionLabel = undoTitle,
                    duration = SnackbarDuration.Indefinite,
                ) == SnackbarResult.ActionPerformed
            } ?: false
        }
        if (undone) {
            if (held == pending) held = null
        } else {
            writeHeld()
        }
    }

    fun appendTurn(fields: Map<String, JsonValue>, afterSuccess: () -> Unit = {}) {
        if (!canWrite || busy) return
        scope.launch {
            busy = true
            runCatching {
                withContext(Dispatchers.IO) {
                    appendUserTurn(graph, taskId, fields)
                }
            }.onSuccess {
                graph.sync.noteLocalChange()
                graph.sync.requestSync()
                afterSuccess()
            }
            busy = false
        }
    }

    /**
     * One single-select question: the answer is held for the undo window. Several
     * questions or a multi-select one: the Submit step was the review, so it writes now.
     */
    fun answer(question: ConversationLine, answers: List<QuestionCardAnswer>, hold: Boolean) {
        if (!canWrite || busy || answers.isEmpty() || answers.any(QuestionCardAnswer::isEmpty)) return
        if (hold) {
            held = HeldAnswer(question.sequence, question.fields, answers)
            return
        }
        appendTurn(
            AgentQuestions.answerTurn(
                questionTurn = question.fields,
                questionSequence = question.sequence,
                answers = answers.map { AgentAnswer(it.chosen, it.otherText) },
                timestamp = WireTimestamp.format(graph.clock.now()),
            ),
        )
    }

    fun sendReply() {
        val clean = replyText.trim()
        if (clean.isEmpty()) return
        appendTurn(
            mapOf(
                "role" to JsonValue.StringValue(RegistryEntityEnums.ConvoTurnRole.USER),
                "step" to JsonValue.StringValue(RegistryEntityEnums.ConvoTurnStep.WORK),
                "note" to JsonValue.StringValue(clean),
                "ts" to JsonValue.StringValue(WireTimestamp.format(graph.clock.now())),
            ),
        ) {
            replyText = ""
            replyVisible = false
        }
    }

    /**
     * Accept = unified path shared with every completion (`AndroidAppGraph.completeTasks`, #415):
     * completes, acknowledges, stamps fade clock, sets `agent_assisted_done`, and records undo.
     */
    fun acceptReview() {
        if (!canWrite || busy) return
        scope.launch {
            busy = true
            runCatching {
                withContext(Dispatchers.IO) { check(graph.completeTask(taskId)) }
            }.onSuccess {
                sendBackVisible = false
                graph.sync.noteLocalChange()
                graph.sync.requestSync()
            }
            busy = false
        }
    }

    /**
     * Send back = unified path (`AndroidAppGraph.sendBackReview`, #412/#415):
     * appends user turn, reopens conversation for Claude, stamps fade clock, and records undo.
     */
    fun sendBack() {
        val clean = sendBackText.trim()
        if (clean.isEmpty() || !canWrite || busy) return
        scope.launch {
            busy = true
            runCatching {
                withContext(Dispatchers.IO) { check(graph.sendBackReview(taskId, clean)) }
            }.onSuccess {
                sendBackText = ""
                sendBackVisible = false
                graph.sync.noteLocalChange()
                graph.sync.requestSync()
            }
            busy = false
        }
    }

    fun toggleStopped() {
        if (!canWrite || busy) return
        val stopped = conversation.stoppedAt != null
        scope.launch {
            busy = true
            runCatching {
                withContext(Dispatchers.IO) { graph.conversationMutator.setStopped(taskId, !stopped, graph.clock.now()) }
            }.onSuccess {
                graph.sync.noteLocalChange()
                graph.sync.requestSync()
            }
            busy = false
        }
    }

    Column(
        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        // The heading shows only when the conversation has started, so an empty task shows no empty section.
        if (heading != null && part != ConversationPart.PROMPT) Text(heading, style = MaterialTheme.typography.titleMedium)
        if (part != ConversationPart.PROMPT) transcript.forEach { line ->
            // An answered set of questions shows each question, and the answer as "Header: labels".
            val text = when (line.role) {
                RegistryEntityEnums.ConvoTurnRole.PROVIDER ->
                    AgentQuestions.questionLines(line.fields).takeIf { it.isNotEmpty() }?.joinToString("\n")
                        ?: line.question ?: line.note
                RegistryEntityEnums.ConvoTurnRole.USER -> {
                    val asked = line.inReplyTo?.let { seq -> current.turns.firstOrNull { it.sequence == seq } }
                    AgentQuestions.answerLines(line.fields, asked?.fields).takeIf { it.isNotEmpty() }?.joinToString("\n")
                        ?: line.chosen ?: line.otherText ?: line.note
                }
                else -> null
            }
            if (!text.isNullOrBlank()) {
                Column {
                    CodeRichText(
                        text = text,
                        languageTag = languageTag,
                        onCopy = onCopyCode,
                        style = MaterialTheme.typography.bodyMedium,
                        color = if (line.role == RegistryEntityEnums.ConvoTurnRole.PROVIDER && line.question == null) {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        } else {
                            MaterialTheme.colorScheme.onSurface
                        },
                    )
                    if (line.role == RegistryEntityEnums.ConvoTurnRole.PROVIDER) ProviderLine(line.provider, promptCopy, languageTag)
                }
            }
        }

        if (part != ConversationPart.PROMPT) ConversationArtifact(current.record, languageTag, onCopyCode)

        // The question card (docs/AGENT_QUESTIONS_SPEC.md §3): kicker, progress, the
        // question, the options as full-width rows, and Other… that turns into a field.
        if (openQuestion != null) {
            if (part != ConversationPart.THREAD) {
                ProviderLine(openQuestion.provider, promptCopy, languageTag)
                AgentQuestionCard(
                    key = openQuestion.sequence,
                    questions = openQuestions.map { question ->
                        QuestionCardQuestion(
                            header = question.header,
                            text = question.question,
                            multiSelect = question.multiSelect,
                            options = question.options.map { QuestionCardOption(it.label, it.description, it.recommended) },
                        )
                    },
                    copy = questionCopy,
                    enabled = canWrite && !busy,
                    heldAnswer = held?.takeIf { it.questionSequence == openQuestion.sequence }?.answers?.firstOrNull(),
                    onAnswer = { answers, hold -> answer(openQuestion, answers, hold) },
                    languageTag = languageTag,
                    onCopyCode = onCopyCode,
                )
            }
        } else if (conversation.needsHumanReview) {
            if (part == ConversationPart.THREAD) {
                // The Answer page draws the review prompt after the header.
            } else if (isTaskOpen) {
                AgentPromptKicker(reviewKicker)
                CodeRichText(
                    text = conversation.endStateNote?.takeIf(String::isNotBlank) ?: readyForReview,
                    languageTag = languageTag,
                    onCopy = onCopyCode,
                    style = MaterialTheme.typography.bodyLarge,
                )
                current.reviewImagePreview?.let { preview ->
                    ReviewImagePreview(
                        preview = preview,
                        onLoadImage = { id, maxPixel -> AndroidReviewImageLoader.loadPreview(graph, id, maxPixel) },
                        onOpenImage = { id ->
                            scope.launch { AndroidReviewImageLoader.openFullImage(context, graph, id) }
                        },
                    )
                }
                // Accept first, Send back second, on every surface.
                Button(
                    onClick = ::acceptReview,
                    enabled = canWrite && !busy,
                    modifier = Modifier.fillMaxWidth().heightIn(min = PROMPT_TARGET_HEIGHT),
                ) {
                    Text(acceptTitle)
                }
                if (sendBackVisible) {
                    AgentPromptField(
                        value = sendBackText,
                        onValueChange = { sendBackText = it },
                        label = sendBackPrompt.placeholder,
                        minLines = 3,
                        confirmTitle = sendBackPrompt.confirmTitle.ifEmpty { sendTitle },
                        cancelTitle = cancelTitle,
                        enabled = canWrite && !busy,
                        onSend = ::sendBack,
                        onCancel = { sendBackVisible = false },
                    )
                } else {
                    OutlinedButton(
                        onClick = { sendBackVisible = true },
                        enabled = canWrite && !busy,
                        modifier = Modifier.fillMaxWidth().heightIn(min = PROMPT_TARGET_HEIGHT),
                    ) {
                        Text(sendBackTitle)
                    }
                }
            } else {
                conversation.endStateNote?.takeIf(String::isNotBlank)?.let {
                    CodeRichText(text = it, languageTag = languageTag, onCopy = onCopyCode)
                }
            }
        } else if (part != ConversationPart.PROMPT) {
            ConversationStatus(current.record, conversation, stopTitle, canWrite && !busy, languageTag, ::toggleStopped)
        }

        if (part != ConversationPart.PROMPT && openQuestion == null && isTaskOpen && !conversation.needsHumanReview) {
            if (replyVisible) {
                AgentPromptField(
                    value = replyText,
                    onValueChange = { replyText = it },
                    label = replyPrompt.placeholder,
                    minLines = 2,
                    confirmTitle = replyPrompt.confirmTitle.ifEmpty { sendTitle },
                    cancelTitle = cancelTitle,
                    enabled = canWrite && !busy,
                    onSend = ::sendReply,
                    onCancel = { replyVisible = false },
                )
            } else {
                TextButton(onClick = { replyVisible = true }, enabled = canWrite && !busy) {
                    Text(replyTitle)
                }
            }
        }

        if (part != ConversationPart.PROMPT) ConversationAcceptance(current.record, languageTag)

        if (part != ConversationPart.PROMPT && taskRuns.isNotEmpty()) {
            val runsCopy = remember(languageTag) { app.septena.core.AgentAccessCopy.load(languageTag).runs }
            HorizontalDivider(modifier = Modifier.padding(top = 4.dp))
            Text(
                text = runsCopy.title,
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            taskRuns.forEachIndexed { idx, run ->
                val stateLabel = runsCopy.stateTitle(run.state)
                val ago = relativeAgo(run.endedAt ?: run.startedAt)
                val headerLine = listOfNotNull(stateLabel, run.agentName?.takeIf(String::isNotBlank), ago).joinToString(" · ")
                val reason = runsCopy.reasonText(run)
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = headerLine,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (run.state == "failed") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                    )
                    if (!reason.isNullOrBlank()) {
                        Text(
                            text = reason,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (idx == 0 && run.state == "failed" && isTaskOpen && conversation.stoppedAt == null && canWrite) {
                        OutlinedButton(
                            onClick = {
                                if (retryingRunId != null) return@OutlinedButton
                                retryingRunId = run.id
                                retryMessage = null
                                scope.launch {
                                    try {
                                        when (val result = graph.access.retryAgentRun(taskId, run.id)) {
                                            is app.septena.transport.SeptenaAccessClient.AgentRunRetryResult.Ok -> {
                                                graph.agentRuns.upsert(result.run)
                                                retryMessage = runsCopy.retrying
                                                graph.sync.requestSync()
                                            }
                                            app.septena.transport.SeptenaAccessClient.AgentRunRetryResult.Paused ->
                                                retryMessage = runsCopy.paused
                                            app.septena.transport.SeptenaAccessClient.AgentRunRetryResult.Stopped ->
                                                retryMessage = runsCopy.stopped
                                            app.septena.transport.SeptenaAccessClient.AgentRunRetryResult.Stale ->
                                                graph.sync.requestSync()
                                        }
                                    } catch (_: Exception) {
                                        retryMessage = app.septena.core.WriteRefusals.prompt(
                                            app.septena.core.RefusedWriteNotice(RegistryPromptIds.CHANGE_NOT_SAVED),
                                            languageTag,
                                        ).title
                                    } finally {
                                        retryingRunId = null
                                    }
                                }
                            },
                            enabled = retryingRunId == null,
                            modifier = Modifier.padding(top = 2.dp),
                        ) {
                            Text(runsCopy.tryAgain)
                        }
                    }
                }
            }
            retryMessage?.let { msg ->
                Text(
                    text = msg,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/** 48dp: the Material touch target, the Android match for the 44pt agent prompt targets. */
private val PROMPT_TARGET_HEIGHT = 48.dp

/** The agent prompt kicker: who asks and when, one small line in secondary ink. */
@Composable
private fun AgentPromptKicker(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.labelMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/** "2 hours ago" from a wire timestamp, or null when it is missing or unreadable. */
internal fun relativeAgo(stamp: String?): String? {
    if (stamp == null) return null
    val millis = runCatching { Instant.parse(stamp).toEpochMilli() }.getOrNull() ?: return null
    return DateUtils.getRelativeTimeSpanString(millis, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS).toString()
}

private fun SyncTurn.asConversationLine(): ConversationLine = ConversationLine(
    sequence = sequence,
    role = fields["role"].stringValue().orEmpty(),
    step = fields["step"].stringValue(),
    question = fields["question"].stringValue(),
    options = (fields["options"] as? JsonValue.ArrayValue)?.values?.mapNotNull(JsonValue?::stringValue).orEmpty(),
    chosen = fields["chosen"].stringValue(),
    otherText = fields["otherText"].stringValue(),
    note = fields["note"].stringValue(),
    provider = fields["provider"].stringValue(),
    fields = fields,
    inReplyTo = when (val value = fields["inReplyTo"]) {
        is JsonValue.IntegerValue -> value.value
        is JsonValue.DecimalValue -> value.value.toLong()
        else -> null
    },
)

/** The line under a provider turn that names who wrote it (`taskPage.conversation` turnFrom…). */
@Composable
private fun ProviderLine(provider: String?, copy: Map<String, JsonValue>?, languageTag: String) {
    val key = when (provider) {
        "onDevice" -> "turnFromOnDevice"
        "claude" -> "turnFromClaude"
        "applePCC" -> "turnFromCloud"
        else -> return
    }
    Text(
        registryText(copy?.get(key).stringValue(), languageTag),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

private data class ConversationTextPrompt(val placeholder: String, val confirmTitle: String)

private fun conversationTextPrompt(id: String, languageTag: String): ConversationTextPrompt {
    val fields = RegistryCatalog.surface(id)?.fields
    fun text(key: String): String {
        val value = fields?.get(key).stringValue().orEmpty()
        return if (value.isEmpty()) value else RegistryCatalog.localizedString(value, languageTag) ?: value
    }
    return ConversationTextPrompt(placeholder = text("placeholder"), confirmTitle = text("confirmTitle"))
}
