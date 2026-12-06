package app.septena.desktop

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryEntityMutator
import app.septena.core.SyncRecord
import app.septena.core.TaskRefAddResult
import app.septena.core.TaskRefMutator
import app.septena.core.TaskRefOffer
import app.septena.core.TaskRefOffers
import app.septena.core.TaskRefRecord
import app.septena.core.TaskRefResolver
import app.septena.core.TaskRefTarget
import app.septena.core.TaskStore
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.longValue
import app.septena.core.stringValue
import kotlinx.coroutines.launch

/** Helpers for listing, resolving, adding, and removing task references. */
internal object DesktopTaskReferences {
    fun refsFromRecords(records: Iterable<SyncRecord>, taskId: String): List<TaskRefRecord> =
        records.asSequence()
            .mapNotNull(TaskRefRecord::from)
            .filter { it.taskId == taskId }
            .sortedWith(compareBy<TaskRefRecord>({ it.position ?: Double.MAX_VALUE }, { it.id }))
            .toList()

    suspend fun list(store: TaskStore, taskId: String): List<TaskRefRecord> =
        refsFromRecords(store.records(RegistryEntityNames.TASK_REF), taskId)

    suspend fun liveTaskIds(store: TaskStore): Set<String> =
        store.records(RegistryEntityNames.TASK)
            .asSequence()
            .filter { it.deletedAt == null }
            .mapTo(HashSet()) { it.id }

    fun resolveTarget(ref: TaskRefRecord, liveTaskIds: Set<String>): TaskRefTarget? =
        TaskRefResolver.target(ref) { id -> id in liveTaskIds }

    fun offers(title: String, notes: String?, existing: List<TaskRefRecord>): List<TaskRefOffer> =
        TaskRefOffers.of(title, notes, existing)

    fun suggestions(title: String, notes: String?, existing: List<TaskRefRecord>, max: Int): List<TaskRefOffer> =
        TaskRefOffers.suggestions(title, notes, existing, max)

    fun canAddMore(existing: List<TaskRefRecord>): Boolean =
        existing.size < RegistryEntityLimits.MAX_REFS_PER_TASK.toInt()

    suspend fun add(mutator: TaskRefMutator, taskId: String, input: String): TaskRefAddResult =
        mutator.add(taskId, input)

    suspend fun remove(entityMutator: RegistryEntityMutator, refId: String): SyncRecord? =
        entityMutator.delete(RegistryEntityNames.TASK_REF, refId)
}

internal class DesktopTaskReferencesCopy(private val languageTag: String) {
    private val surface = RegistryCatalog.surface(RegistrySurfaceIds.TASK_REFERENCES)?.fields.orEmpty()
    private val kindsMap = (surface["kinds"] as? JsonValue.ObjectValue)?.fields.orEmpty()
    private val rolesMap = (surface["roles"] as? JsonValue.ObjectValue)?.fields.orEmpty()
    private val addObj = (surface["add"] as? JsonValue.ObjectValue)?.fields.orEmpty()
    private val suggestionsObj = (addObj["suggestions"] as? JsonValue.ObjectValue)?.fields.orEmpty()

    private fun loc(raw: String?): String {
        val key = raw.orEmpty()
        return RegistryCatalog.localizedString(key, languageTag) ?: key
    }

    val otherKindLabel: String = loc((surface["otherKind"] as? JsonValue.ObjectValue)?.fields?.get("label").stringValue())
    val createdFromFormat: String = loc((surface["createdFrom"] as? JsonValue.ObjectValue)?.fields?.get("format").stringValue())
    val blockedByLabel: String = loc((rolesMap["blocked_by"] as? JsonValue.ObjectValue)?.fields?.get("label").stringValue())
    val followUpLabel: String = loc((rolesMap["follow_up"] as? JsonValue.ObjectValue)?.fields?.get("label").stringValue())

    val addTitle: String = RegistryCatalog.actionTitle(RegistryActionIds.TASK_ADD_REFERENCE, languageTag = languageTag).orEmpty()
    val openTitle: String = RegistryCatalog.actionTitle(RegistryActionIds.TASK_REFERENCE_OPEN, languageTag = languageTag).orEmpty()
    val copyLinkTitle: String = RegistryCatalog.actionTitle(RegistryActionIds.TASK_REFERENCE_COPY_LINK, languageTag = languageTag).orEmpty()
    val removeTitle: String = RegistryCatalog.actionTitle(RegistryActionIds.TASK_REFERENCE_REMOVE, languageTag = languageTag).orEmpty()
    val cancelTitle: String = run {
        val controls = (RegistryCatalog.surface(RegistryTaskDetail.ID)?.get("controls") as? JsonValue.ObjectValue)?.fields.orEmpty()
        loc(controls[RegistryTaskDetail.Controls.CANCEL].stringValue())
    }

    val placeholder: String = loc(addObj["placeholder"].stringValue())
    val confirmTitle: String = loc(addObj["confirmTitle"].stringValue())
    val offersTitle: String = loc((addObj["offers"] as? JsonValue.ObjectValue)?.fields?.get("title").stringValue())
    val suggestionFormat: String = loc(suggestionsObj["format"].stringValue())
    val maxSuggestions: Int = suggestionsObj["max"].longValue()?.toInt() ?: 0
    val invalidMessage: String = loc((addObj["invalid"] as? JsonValue.ObjectValue)?.fields?.get("message").stringValue())
    val limitMessage: String = loc((addObj["limitReached"] as? JsonValue.ObjectValue)?.fields?.get("format").stringValue())
        .replace("{count}", RegistryEntityLimits.MAX_REFS_PER_TASK.toString())
    val failedMessage: String = loc((addObj["failed"] as? JsonValue.ObjectValue)?.fields?.get("message").stringValue())

    fun kindLabel(kind: String): String {
        val label = (kindsMap[kind] as? JsonValue.ObjectValue)?.fields?.get("label").stringValue()
        return loc(label).ifBlank { otherKindLabel }
    }

    fun formatRow(ref: TaskRefRecord): Pair<String, String?> {
        val kindLabel = kindLabel(ref.kind)
        val rolePrefix = when (ref.role) {
            RegistryEntityEnums.TaskRefRole.BLOCKED_BY -> blockedByLabel.takeIf(String::isNotBlank)
            RegistryEntityEnums.TaskRefRole.FOLLOW_UP -> followUpLabel.takeIf(String::isNotBlank)
            RegistryEntityEnums.TaskRefRole.FROM -> createdFromFormat.replace("{name}", kindLabel).takeIf(String::isNotBlank)
            else -> null
        }
        val title = ref.displayTitle(kindLabel)
        val subtitle = listOfNotNull(rolePrefix, ref.displaySubtitle() ?: kindLabel.takeIf { it != title })
            .joinToString(" · ")
            .takeIf(String::isNotBlank)
        return title to subtitle
    }
}

@Composable
internal fun DesktopTaskReferencesSection(
    taskId: String,
    heading: String,
    taskTitle: String,
    taskNotes: String,
    references: List<TaskRefRecord>,
    liveTaskIds: Set<String>,
    languageTag: String,
    enabled: Boolean,
    onAddReference: (suspend (String) -> TaskRefAddResult)?,
    onRemoveReference: ((String) -> Unit)?,
    onOpenUrl: ((String) -> Unit)?,
    onOpenTask: ((String) -> Unit)?,
    onCopyText: ((String) -> Unit)?,
) {
    val copy = remember(languageTag) { DesktopTaskReferencesCopy(languageTag) }
    val scope = rememberCoroutineScope()
    var showAddDialog by remember(taskId) { mutableStateOf(false) }
    val canAddMore = enabled && onAddReference != null && DesktopTaskReferences.canAddMore(references)
    val suggestions = remember(taskTitle, taskNotes, references, copy.maxSuggestions, canAddMore) {
        if (canAddMore) DesktopTaskReferences.suggestions(taskTitle, taskNotes, references, copy.maxSuggestions)
        else emptyList()
    }
    val buttonPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)

    if (showAddDialog && onAddReference != null) {
        DesktopAddReferenceDialog(
            taskTitle = taskTitle,
            taskNotes = taskNotes,
            existingRefs = references,
            copy = copy,
            enabled = enabled,
            onAddReference = onAddReference,
            onDismiss = { showAddDialog = false },
        )
    }

    if (references.isEmpty() && suggestions.isEmpty() && !canAddMore) return

    Column(
        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (heading.isNotEmpty()) {
            Text(
                text = heading,
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        for (ref in references) {
            val (title, subtitle) = remember(ref, copy) { copy.formatRow(ref) }
            val target = remember(ref, liveTaskIds) { DesktopTaskReferences.resolveTarget(ref, liveTaskIds) }
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = title,
                        style = MaterialTheme.typography.bodyMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (subtitle != null) {
                        Text(
                            text = subtitle,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                when (target) {
                    is TaskRefTarget.Url -> {
                        if (onOpenUrl != null) {
                            TextButton(onClick = { onOpenUrl(target.url) }, contentPadding = buttonPadding) {
                                Text(copy.openTitle)
                            }
                        }
                        if (onCopyText != null) {
                            TextButton(onClick = { onCopyText(target.url) }, contentPadding = buttonPadding) {
                                Text(copy.copyLinkTitle)
                            }
                        }
                    }
                    is TaskRefTarget.Task -> {
                        if (onOpenTask != null) {
                            TextButton(onClick = { onOpenTask(target.taskId) }, contentPadding = buttonPadding) {
                                Text(copy.openTitle)
                            }
                        }
                    }
                    null -> Unit
                }
                if (enabled && onRemoveReference != null) {
                    TextButton(onClick = { onRemoveReference(ref.id) }, contentPadding = buttonPadding) {
                        Text(copy.removeTitle, color = MaterialTheme.colorScheme.error)
                    }
                }
            }
        }
        for (offer in suggestions) {
            val offerLabel = copy.suggestionFormat.replace("{name}", offer.title)
            TextButton(
                enabled = enabled && onAddReference != null,
                onClick = {
                    scope.launch { onAddReference?.invoke(offer.input) }
                },
                contentPadding = buttonPadding,
            ) {
                Text(offerLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (canAddMore) {
            OutlinedButton(
                enabled = enabled,
                onClick = { showAddDialog = true },
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
            ) {
                Text(copy.addTitle)
            }
        }
    }
}

@Composable
internal fun DesktopAddReferenceDialog(
    taskTitle: String,
    taskNotes: String,
    existingRefs: List<TaskRefRecord>,
    copy: DesktopTaskReferencesCopy,
    enabled: Boolean,
    onAddReference: suspend (String) -> TaskRefAddResult,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val offers = remember(taskTitle, taskNotes, existingRefs) {
        DesktopTaskReferences.offers(taskTitle, taskNotes, existingRefs)
    }
    var input by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    fun submit(raw: String = input) {
        if (busy || raw.isBlank()) return
        busy = true
        errorMessage = null
        scope.launch {
            val result = runCatching { onAddReference(raw) }.getOrDefault(TaskRefAddResult.Failed)
            busy = false
            when (result) {
                is TaskRefAddResult.Added, is TaskRefAddResult.Existing -> onDismiss()
                TaskRefAddResult.Invalid -> errorMessage = copy.invalidMessage
                TaskRefAddResult.LimitReached -> errorMessage = copy.limitMessage
                TaskRefAddResult.Failed -> errorMessage = copy.failedMessage
            }
        }
    }

    AlertDialog(
        modifier = Modifier.onPreviewKeyEvent { event ->
            if (!busy && event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                onDismiss()
                true
            } else false
        },
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(copy.addTitle) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = input,
                    onValueChange = { input = it; errorMessage = null },
                    placeholder = { Text(copy.placeholder) },
                    singleLine = true,
                    enabled = enabled && !busy,
                    modifier = Modifier
                        .fillMaxWidth()
                        .onPreviewKeyEvent { event ->
                            if (event.type == KeyEventType.KeyDown && event.key == Key.Enter) {
                                submit()
                                true
                            } else false
                        },
                )
                errorMessage?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                }
                if (offers.isNotEmpty()) {
                    Text(
                        text = copy.offersTitle,
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Column(modifier = Modifier.heightIn(max = 200.dp).verticalScroll(rememberScrollState())) {
                        for (offer in offers) {
                            Text(
                                text = offer.title,
                                style = MaterialTheme.typography.bodyMedium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable(enabled = enabled && !busy) { submit(offer.input) }
                                    .padding(vertical = 8.dp),
                            )
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(enabled = enabled && !busy && input.isNotBlank(), onClick = { submit() }) {
                Text(copy.confirmTitle)
            }
        },
        dismissButton = {
            TextButton(enabled = !busy, onClick = onDismiss) {
                Text(copy.cancelTitle)
            }
        },
    )
}
