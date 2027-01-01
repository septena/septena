package app.septena.android.ui

import android.text.format.Formatter
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.septena.android.AndroidAppGraph
import app.septena.android.R
import app.septena.android.ShareAttachmentCandidate
import app.septena.android.ShareCaptureDraft
import app.septena.core.FileUpsells
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.TaskRefOther
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.stringValue
import app.septena.ui.AttachmentSmallGlyph
import app.septena.ui.CloseSmallGlyph
import java.time.LocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
@OptIn(ExperimentalMaterial3Api::class)
internal fun ShareCaptureScreen(
    graph: AndroidAppGraph,
    initialDraft: ShareCaptureDraft?,
    today: LocalDate,
    areas: List<TaskHomeNavigationItem>,
    projects: List<TaskHomeNavigationItem>,
    attachmentsBlockedByPlan: Boolean,
    existing: List<TaskRefOther>,
    onOpenExisting: (String) -> Unit,
    saving: Boolean,
    saveFailed: Boolean,
    onCancel: () -> Unit,
    onSave: (ShareCaptureDraft) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val languageTag = LocalConfiguration.current.locales[0].toLanguageTag()
    val labels = remember(languageTag) { ShareCaptureLabels.fromRegistry(languageTag) }
    val formLabels = remember(languageTag) { TaskFormLabels.fromRegistry(languageTag) }

    var initialized by rememberSaveable { mutableStateOf(initialDraft != null) }
    var title by rememberSaveable {
        mutableStateOf(initialDraft?.title.orEmpty().take(RegistryEntityLimits.TITLE_MAX.toInt()))
    }
    var notes by rememberSaveable {
        mutableStateOf(initialDraft?.notes.orEmpty().take(RegistryEntityLimits.NOTES_MAX.toInt()))
    }
    var keepReference by rememberSaveable { mutableStateOf(initialDraft?.reference != null) }
    var removedAttachmentUris by rememberSaveable { mutableStateOf<List<String>>(emptyList()) }
    var whenDay by rememberSaveable { mutableStateOf(initialDraft?.whenDay) }
    var areaId by rememberSaveable { mutableStateOf(initialDraft?.areaId) }
    var projectId by rememberSaveable { mutableStateOf(initialDraft?.projectId) }

    LaunchedEffect(initialDraft) {
        if (!initialized && initialDraft != null) {
            title = initialDraft.title.take(RegistryEntityLimits.TITLE_MAX.toInt())
            notes = initialDraft.notes.take(RegistryEntityLimits.NOTES_MAX.toInt())
            keepReference = initialDraft.reference != null
            whenDay = initialDraft.whenDay
            areaId = initialDraft.areaId
            projectId = initialDraft.projectId
            initialized = true
        }
    }

    var openAttribute by rememberSaveable { mutableStateOf<String?>(null) }
    var showingPlus by remember { mutableStateOf<String?>(null) }

    val activeReference = initialDraft?.reference?.takeIf { keepReference }
    val activeAttachments = remember(initialDraft?.acceptedAttachments, removedAttachmentUris) {
        val removed = removedAttachmentUris.toSet()
        initialDraft?.acceptedAttachments.orEmpty().filterNot { it.uriString in removed }
    }
    val rejectedOversizeCount = initialDraft?.rejectedOversizeCount ?: 0
    val currentDraft = ShareCaptureDraft(
        title = title.trim(),
        notes = notes.trim(),
        reference = activeReference,
        acceptedAttachments = activeAttachments,
        rejectedOversizeCount = rejectedOversizeCount,
        areaId = if (projectId == null) areaId else null,
        projectId = projectId,
        whenDay = whenDay,
    )
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant

    Scaffold(
        modifier = Modifier.fillMaxSize(),
        topBar = {
            TopAppBar(
                title = { Text(labels.title) },
                navigationIcon = {
                    // A close (x), not a "Cancel" text button: the same leading
                    // control as every sheet on iOS and Mac.
                    IconButton(onClick = onCancel, enabled = !saving) {
                        Icon(painterResource(R.drawable.ic_close), contentDescription = labels.cancel)
                    }
                },
                actions = {
                    TextButton(
                        onClick = { onSave(currentDraft) },
                        enabled = !saving && initialDraft != null && title.isNotBlank(),
                    ) {
                        Text(labels.add)
                    }
                },
            )
        },
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(padding)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (existing.isNotEmpty()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 20.dp, vertical = 4.dp),
                ) {
                    Text(
                        labels.alreadyTask,
                        style = MaterialTheme.typography.labelLarge,
                        color = mutedInk,
                    )
                    existing.forEach { task ->
                        Text(
                            task.title,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable(enabled = !saving) { onOpenExisting(task.id) }
                                .padding(vertical = 10.dp),
                        )
                    }
                }
            }
            OutlinedTextField(
                value = title,
                onValueChange = { title = it.take(RegistryEntityLimits.TITLE_MAX.toInt()) },
                label = { Text(labels.task) },
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp),
                minLines = 1,
                maxLines = 3,
                enabled = !saving,
            )
            OutlinedTextField(
                value = notes,
                onValueChange = { notes = it.take(RegistryEntityLimits.NOTES_MAX.toInt()) },
                label = { Text(labels.notes) },
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp),
                minLines = 3,
                maxLines = 8,
                enabled = !saving,
            )

            activeReference?.let { ref ->
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    tonalElevation = 1.dp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                    ) {
                        Box(contentAlignment = Alignment.Center, modifier = Modifier.width(20.dp)) {
                            Text(text = LINK_GLYPH, fontSize = 15.sp, color = MaterialTheme.colorScheme.primary)
                        }
                        Spacer(modifier = Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                text = ref.title,
                                style = MaterialTheme.typography.bodyMedium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            val subtitle = ref.subtitle?.takeIf { it.isNotBlank() && it != ref.title } ?: ref.url
                            Text(
                                text = subtitle,
                                style = MaterialTheme.typography.bodySmall,
                                color = mutedInk,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        IconButton(
                            onClick = { keepReference = false },
                            enabled = !saving,
                            modifier = Modifier
                                .size(30.dp)
                                .semantics { contentDescription = labels.removeReference },
                        ) {
                            CloseSmallGlyph(tint = mutedInk.copy(alpha = 0.75f), size = 12.dp)
                        }
                    }
                }
            }

            if (activeAttachments.isNotEmpty()) {
                if (attachmentsBlockedByPlan) {
                    val upsellId = remember { FileUpsells.addFile() }
                    planUpsell(upsellId, languageTag)?.let { (upsellTitle, upsellDetail) ->
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            tonalElevation = 1.dp,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp),
                        ) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                verticalAlignment = Alignment.Top,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                            ) {
                                PlanMark(planUpsellTier(upsellId), 24.dp)
                                Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = upsellTitle,
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = MaterialTheme.colorScheme.onSurface,
                                    )
                                    if (upsellDetail.isNotEmpty()) {
                                        Text(
                                            text = upsellDetail,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = mutedInk,
                                        )
                                    }
                                    PlanTextButton(
                                        onClick = {
                                            scope.launch {
                                                runCatching { withContext(Dispatchers.IO) { markUpsellSeen(graph, upsellId) } }
                                            }
                                            showingPlus = upsellId
                                        },
                                        enabled = !saving,
                                        contentPadding = PaddingValues(0.dp),
                                    ) {
                                        Text(
                                            text = planUpsellAction(upsellId, languageTag),
                                            style = MaterialTheme.typography.bodySmall,
                                        )
                                    }
                                }
                            }
                        }
                    }
                } else {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        tonalElevation = 1.dp,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp),
                    ) {
                        Column(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                            activeAttachments.forEach { attachment ->
                                ShareAttachmentRow(
                                    attachment = attachment,
                                    sizeText = attachment.byteCount?.let { Formatter.formatShortFileSize(context, it) },
                                    removeLabel = labels.attachmentRemove.replace("{name}", attachment.filename),
                                    enabled = !saving,
                                    onRemove = { removedAttachmentUris = removedAttachmentUris + attachment.uriString },
                                )
                            }
                        }
                    }
                }
            }

            if (rejectedOversizeCount > 0) {
                Text(
                    text = labels.attachmentTooLarge,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier.padding(horizontal = 16.dp),
                )
            }

            FormValueRow(
                label = labels.whenLabel,
                value = whenDay?.let { formatDay(it, languageTag) } ?: formLabels.noDate,
                enabled = !saving,
                onClick = {
                    openAttribute = if (openAttribute == RegistryTaskAttributeIds.WHEN) null else RegistryTaskAttributeIds.WHEN
                },
            )
            if (openAttribute == RegistryTaskAttributeIds.WHEN) {
                TaskDateBoard(
                    attribute = RegistryTaskAttributeIds.WHEN,
                    initialDay = whenDay,
                    today = today,
                    languageTag = languageTag,
                    enabled = !saving,
                    onSelect = { day ->
                        whenDay = day
                        openAttribute = null
                    },
                    onClear = {
                        whenDay = null
                        openAttribute = null
                    },
                )
            }

            FormValueRow(
                label = labels.listLabel,
                value = listTitle(areaId, projectId, areas, projects) ?: formLabels.inbox,
                enabled = !saving,
                onClick = { openAttribute = RegistryTaskAttributeIds.LIST },
            )

            if (saveFailed) {
                Text(
                    labels.saveError,
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier.padding(horizontal = 16.dp),
                )
            }
        }
    }

    if (openAttribute == RegistryTaskAttributeIds.LIST) {
        TaskListPickerDialog(
            title = labels.listLabel,
            areaId = areaId,
            projectId = projectId,
            areas = areas,
            projects = projects,
            labels = formLabels,
            onDismiss = { openAttribute = null },
            onPick = { pickedArea, pickedProject ->
                areaId = pickedArea
                projectId = pickedProject
                openAttribute = null
            },
        )
    }

    showingPlus?.let { moment ->
        PlusOfferSheet(
            graph = graph,
            languageTag = languageTag,
            upsellId = moment,
            onDismiss = { showingPlus = null },
        )
    }
}

@Composable
private fun ShareAttachmentRow(
    attachment: ShareAttachmentCandidate,
    sizeText: String?,
    removeLabel: String,
    enabled: Boolean,
    onRemove: () -> Unit,
) {
    val mutedInk = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 6.dp),
    ) {
        Box(contentAlignment = Alignment.Center, modifier = Modifier.width(20.dp)) {
            AttachmentSmallGlyph(tint = mutedInk, size = 14.dp)
        }
        Spacer(modifier = Modifier.width(10.dp))
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = attachment.filename,
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (sizeText != null) {
                Text(
                    text = sizeText,
                    style = MaterialTheme.typography.bodySmall,
                    color = mutedInk,
                    maxLines = 1,
                )
            }
        }
        IconButton(
            onClick = onRemove,
            enabled = enabled,
            modifier = Modifier
                .size(30.dp)
                .semantics { contentDescription = removeLabel },
        ) {
            CloseSmallGlyph(tint = mutedInk.copy(alpha = 0.75f), size = 12.dp)
        }
    }
}

private const val LINK_GLYPH = "↗"

private data class ShareCaptureLabels(
    val title: String,
    val cancel: String,
    val add: String,
    val task: String,
    val notes: String,
    val whenLabel: String,
    val listLabel: String,
    val removeReference: String,
    val attachmentRemove: String,
    val attachmentTooLarge: String,
    val saveError: String,
    val alreadyTask: String,
) {
    companion object {
        fun fromRegistry(languageTag: String): ShareCaptureLabels {
            val taskDetail = RegistryCatalog.surface(RegistryTaskDetail.ID)
            val fields = (taskDetail?.fields?.get("fields") as? JsonValue.ObjectValue)?.fields.orEmpty()
            val controls = (taskDetail?.fields?.get("controls") as? JsonValue.ObjectValue)?.fields.orEmpty()
            val attributes = RegistryCatalog.taskAttributes(languageTag).associateBy { it.id }
            fun localized(value: String?): String = value?.let { RegistryCatalog.localizedString(it, languageTag) ?: it }.orEmpty()
            fun field(id: String): String = localized(fields[id].stringValue())
            fun control(id: String): String = localized(controls[id].stringValue())
            return ShareCaptureLabels(
                title = RegistryCatalog.actionTitle(RegistryActionIds.APP_NEW_TASK, languageTag = languageTag).orEmpty(),
                cancel = control(RegistryTaskDetail.Controls.CANCEL),
                add = RegistryCatalog.actionTitle(RegistryActionIds.APP_SHARE_CAPTURE_ADD, languageTag = languageTag).orEmpty(),
                task = field(RegistryTaskDetail.Fields.TITLE),
                notes = attributes[RegistryTaskAttributeIds.NOTES]?.label ?: field(RegistryTaskDetail.Fields.NOTES),
                whenLabel = attributes[RegistryTaskAttributeIds.WHEN]?.label ?: field(RegistryTaskDetail.Fields.WHEN),
                listLabel = attributes[RegistryTaskAttributeIds.LIST]?.label ?: field(RegistryTaskDetail.Fields.PROJECT),
                removeReference = RegistryCatalog.actionTitle(RegistryActionIds.TASK_REFERENCE_REMOVE, languageTag = languageTag).orEmpty(),
                attachmentRemove = control(RegistryTaskDetail.Controls.ATTACHMENT_REMOVE),
                attachmentTooLarge = control(RegistryTaskDetail.Controls.ATTACHMENT_TOO_LARGE),
                alreadyTask = localized(
                    (RegistryCatalog.surface(RegistrySurfaceIds.TASK_REFERENCES)?.fields?.get("alreadyTask") as? JsonValue.ObjectValue)
                        ?.fields?.get("title").stringValue(),
                ),
                saveError = control(RegistryTaskDetail.Controls.SAVE_ERROR),
            )
        }
    }
}
