package app.septena.desktop

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.septena.core.RegistryCatalog
import app.septena.core.ReviewImagePicker
import app.septena.core.TaskPageBlock
import app.septena.core.TaskPageBlockKinds
import app.septena.core.TaskPageDepths
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.generated.RegistryTaskPageBlockIds
import app.septena.core.stringValue
import app.septena.ui.AgentPromptField
import app.septena.ui.CodeRichText
import app.septena.ui.ReviewImagePreview
import app.septena.ui.ReviewImagePreviewModel

/**
 * Resolves the task page depth for an open task on desktop (ADR 0029,
 * `docs/AGENT_QUESTIONS_SPEC.md` §2, #1524). An editable task with an open agent
 * question or waiting for human review opens at `TaskPageDepths.REVIEW` (the Answer
 * page) until the user chooses "Edit Task" to switch to `TaskPageDepths.PAGE`.
 */
internal fun desktopTaskPageDepth(
    isEditableTask: Boolean,
    hasOpenQuestion: Boolean,
    needsHumanReview: Boolean,
    editTaskChosen: Boolean,
): String = if (isEditableTask && !editTaskChosen && (hasOpenQuestion || needsHumanReview)) {
    TaskPageDepths.REVIEW
} else {
    TaskPageDepths.PAGE
}

/** The blocks the desktop editor renders at [depth], in registry order. */
internal fun desktopTaskPageBlocksForDepth(
    depth: String,
    languageTag: String = "en",
): List<TaskPageBlock> =
    RegistryCatalog.taskPageBlocks(depth, RegistryPlatformIds.WINDOWS, languageTag)
        .filter { it.kind in DESKTOP_TASK_PAGE_KINDS }

/**
 * True when the conversation block leads immediately after the header at [depth]
 * (`surfaces.json` `taskPage.blocks[].leadsAt`, `docs/AGENT_QUESTIONS_SPEC.md` §2).
 */
internal fun desktopPromptLeadsAtDepth(
    depth: String,
    blocks: List<TaskPageBlock>,
    hasOpenQuestion: Boolean,
    needsHumanReview: Boolean,
): Boolean {
    if (depth != TaskPageDepths.REVIEW) return false
    val conversationBlock = blocks.firstOrNull { it.kind == TaskPageBlockKinds.CONVERSATION } ?: return false
    return conversationBlock.leads(TaskPageDepths.REVIEW) && (hasOpenQuestion || needsHumanReview)
}

/**
 * True when the conversation draws inside the Discuss card directly under the attribute rows
 * rather than as a separate block later on the page (matching Android `conversationInAttributes`
 * and `docs/TASK_PAGE_SPEC.md` §3).
 */
internal fun desktopConversationInAttributes(blocks: List<TaskPageBlock>): Boolean =
    blocks.any { it.kind == TaskPageBlockKinds.CONVERSATION } &&
        blocks.any { it.kind == TaskPageBlockKinds.ATTRIBUTES }

/** Read-only header used at `TaskPageDepths.REVIEW` (the Answer page, no edit chrome). */
@Composable
internal fun DesktopAnswerHeaderMeta(
    title: String,
    listBreadcrumb: String,
) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
        )
        if (listBreadcrumb.isNotBlank()) {
            Text(
                text = listBreadcrumb,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/**
 * Human-review prompt rendered at the leading prompt slot (Answer depth) or inside the Discuss card:
 * review kicker, rich note with copyable fenced code (#1918), review image preview (#1915),
 * Accept button, and inline Send Back form.
 */
@Composable
internal fun DesktopReviewPromptCard(
    conversation: DesktopConversation,
    attachments: List<DesktopAttachmentItem>,
    languageTag: String,
    enabled: Boolean,
    openSendBackInitially: Boolean,
    onCopyText: ((String) -> Unit)?,
    onLoadReviewImage: (suspend (attachmentId: String, maxPixel: Int) -> androidx.compose.ui.graphics.ImageBitmap?)?,
    onOpenReviewImage: ((attachmentId: String) -> Unit)?,
    onAcceptReview: (() -> Unit)?,
    onSendBack: (String, () -> Unit) -> Unit,
) {
    fun localized(text: String) = RegistryCatalog.localizedString(text, languageTag) ?: text
    val convoCopy = remember(languageTag) {
        RegistryCatalog.surface(RegistryTaskPageBlockIds.TASK_PAGE_CONVERSATION)?.fields
    }
    val reviewKicker = remember(languageTag) {
        localized(convoCopy?.get("reviewKicker").stringValue().orEmpty())
    }
    val reviewNote = conversation.state.endStateNote?.takeIf(String::isNotBlank)
        ?: localized(convoCopy?.get("reviewFallback").stringValue().orEmpty())
    val acceptTitle = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.TASK_ACCEPT_REVIEW, languageTag = languageTag).orEmpty()
    }
    val sendBackTitle = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.TASK_SEND_BACK_REVIEW, languageTag = languageTag).orEmpty()
    }
    val sendTitle = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.TASK_CONVERSATION_SEND, languageTag = languageTag).orEmpty()
    }
    val cancelTitle = remember(languageTag) { localized("Cancel") }
    val sendBackPrompt = remember(languageTag) {
        val fields = RegistryCatalog.surface(RegistryPromptIds.SEND_BACK_REVIEW)?.fields
        localized(fields?.get("placeholder").stringValue().orEmpty()) to
            localized(fields?.get("confirmTitle").stringValue().orEmpty()).ifEmpty { sendTitle }
    }
    val reviewPreview = remember(attachments, languageTag) {
        ReviewImagePicker.pickFromRecords(attachments.map(DesktopAttachmentItem::record))?.let { picked ->
            val item = attachments.firstOrNull { it.record.id == picked.item.id }
            val filename = item?.filename ?: picked.item.id
            ReviewImagePreviewModel(
                attachmentId = picked.item.id,
                filename = filename,
                contentType = item?.mimeType.orEmpty(),
                extraCount = picked.extraCount,
                isElsewhere = item?.isElsewhere ?: false,
                accessibilityLabel = ReviewImagePicker.accessibilityLabel(filename, languageTag),
            )
        }
    }
    var sendBackOpen by remember(openSendBackInitially) { mutableStateOf(openSendBackInitially) }
    var sendBackDraft by remember { mutableStateOf("") }

    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (reviewKicker.isNotBlank()) {
            Text(
                text = reviewKicker,
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        CodeRichText(
            text = reviewNote,
            languageTag = languageTag,
            onCopy = { (onCopyText ?: DesktopAwtActions::copyToClipboard)(it) },
            style = MaterialTheme.typography.bodyMedium,
        )
        reviewPreview?.let { preview ->
            ReviewImagePreview(
                preview = preview,
                onLoadImage = onLoadReviewImage,
                onOpenImage = onOpenReviewImage,
            )
        }
        if (onAcceptReview != null) {
            Button(
                enabled = enabled,
                onClick = onAcceptReview,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(acceptTitle)
            }
        }
        if (sendBackOpen) {
            AgentPromptField(
                value = sendBackDraft,
                onValueChange = { sendBackDraft = it },
                label = sendBackPrompt.first,
                minLines = 2,
                confirmTitle = sendBackPrompt.second,
                cancelTitle = cancelTitle,
                enabled = enabled,
                onSend = {
                    val clean = sendBackDraft.trim()
                    if (clean.isNotEmpty()) {
                        onSendBack(clean) {
                            sendBackDraft = ""
                            sendBackOpen = false
                        }
                    }
                },
                onCancel = { sendBackOpen = false },
            )
        } else {
            OutlinedButton(
                enabled = enabled,
                onClick = { sendBackOpen = true },
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(sendBackTitle)
            }
        }
    }
}
