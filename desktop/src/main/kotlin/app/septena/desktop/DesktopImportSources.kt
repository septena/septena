package app.septena.desktop

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.importing.ImportBundle
import app.septena.core.importing.ImportBatchState
import app.septena.core.importing.ImportCoverage
import app.septena.core.importing.ImportEntity
import app.septena.core.importing.ImportEntityCounts
import app.septena.core.importing.ImportException
import app.septena.core.importing.ImportExisting
import app.septena.core.importing.ImportFieldDisposition
import app.septena.core.importing.ImportFillRecord
import app.septena.core.importing.ImportItemAction
import app.septena.core.importing.ImportLedgerBatch
import app.septena.core.importing.ImportOptions
import app.septena.core.importing.ImportPlan
import app.septena.core.importing.ImportPlanner
import app.septena.core.importing.ImportReadRequest
import app.septena.core.importing.ImportReport
import app.septena.core.importing.ImportSourceCatalog
import app.septena.core.importing.ImportSourceDescriptor
import app.septena.core.importing.ImportSourceState
import app.septena.core.importing.ImportUndoResult
import app.septena.core.importing.TodoistImportException
import app.septena.core.importing.TodoistImportSource
import app.septena.core.stringValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

private const val IMPORT_SOURCES = "import_sources"
private const val DATA_IMPORT_PAGE_ID = "data_import"
private const val MOVE_IN_SECTION_ID = "move_in"

/**
 * Settings custom surface `import_sources` on Windows and Linux (Settings ▸ Privacy & Data,
 * `docs/MOVING_IN_SPEC.md`, #1536). Lists catalog sources for the desktop platform, opens the
 * one-time import flow for available sources (Todoist), and opens Past imports with Fill in & Undo.
 */
@Composable
internal fun DesktopImportSourcesSection(
    workspace: DesktopTaskWorkspace,
    platformId: String = RegistryPlatformIds.WINDOWS,
    languageTag: String,
    onOpenUrl: (String) -> Boolean = DesktopAwtActions::openExternalUrl,
    onDataChanged: (() -> Unit)? = null,
) {
    val sources = remember(platformId, languageTag) {
        ImportSourceCatalog.all(platformId, languageTag)
    }
    val header = remember(languageTag) {
        desktopSettingsSectionText(DATA_IMPORT_PAGE_ID, MOVE_IN_SECTION_ID, "header", languageTag)
    }
    val footer = remember(languageTag) {
        desktopSettingsSectionText(DATA_IMPORT_PAGE_ID, MOVE_IN_SECTION_ID, "footer", languageTag)
    }
    var activeSourceId by remember { mutableStateOf<String?>(null) }
    var showPastImports by remember { mutableStateOf(false) }

    fun copy(id: String, vararg args: Pair<String, String>) =
        settingsCopy(IMPORT_SOURCES, id, languageTag, *args)

    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (!header.isNullOrBlank()) {
            Text(
                header,
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
        sources.forEach { source ->
            val opens = ImportSourceCatalog.opensFlow(source)
            if (opens) {
                val subtitle = if (source.state == ImportSourceState.PLANNED) {
                    copy("betaLabel")
                } else {
                    source.detail
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button) { activeSourceId = source.id }
                        .padding(vertical = 4.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
                        Text(
                            source.displayName,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.primary,
                        )
                        if (!subtitle.isNullOrBlank()) {
                            Text(
                                subtitle,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    Text("›", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            } else {
                val plannedText = source.issue?.let {
                    copy("plannedIssue", "issue" to it.toString())
                } ?: copy("planned")
                Row(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        source.displayName,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        plannedText,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button) { showPastImports = true }
                .padding(vertical = 4.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                copy("pastImports"),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.primary,
            )
            Text("›", color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (!footer.isNullOrBlank()) {
            Text(
                footer,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }

    activeSourceId?.let { sourceId ->
        DesktopImportFlowDialog(
            sourceId = sourceId,
            workspace = workspace,
            platformId = platformId,
            languageTag = languageTag,
            onOpenUrl = onOpenUrl,
            onDataChanged = onDataChanged,
            onDismiss = { activeSourceId = null },
            onOpenPastImports = {
                activeSourceId = null
                showPastImports = true
            },
        )
    }

    if (showPastImports) {
        DesktopPastImportsDialog(
            workspace = workspace,
            platformId = platformId,
            languageTag = languageTag,
            onDataChanged = onDataChanged,
            onDismiss = { showPastImports = false },
        )
    }
}

@Composable
private fun DesktopImportFlowDialog(
    sourceId: String,
    workspace: DesktopTaskWorkspace,
    platformId: String,
    languageTag: String,
    onOpenUrl: (String) -> Boolean,
    onDataChanged: (() -> Unit)?,
    onDismiss: () -> Unit,
    onOpenPastImports: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val descriptor = remember(sourceId, platformId, languageTag) {
        ImportSourceCatalog.descriptor(sourceId, platformId, languageTag)
    }
    val displayName = descriptor?.displayName ?: sourceId

    fun copy(id: String, vararg args: Pair<String, String>) =
        settingsCopy(IMPORT_SOURCES, id, languageTag, *args)

    fun copyForSource(id: String, vararg args: Pair<String, String>) =
        copy(id, "source" to displayName, *args)

    // Personal API token stays strictly in transient Compose screen state: never persisted,
    // never logged, never sent to Septena's server, and cleared immediately after read (MOVING_IN_SPEC §5).
    var token by remember { mutableStateOf("") }
    var options by remember { mutableStateOf(ImportOptions()) }
    var bundle by remember { mutableStateOf<ImportBundle?>(null) }
    var existing by remember { mutableStateOf<ImportExisting?>(null) }
    var plan by remember { mutableStateOf<ImportPlan?>(null) }
    var result by remember { mutableStateOf<ImportLedgerBatch?>(null) }
    var undoResult by remember { mutableStateOf<ImportUndoResult?>(null) }
    var confirmUndo by remember { mutableStateOf(false) }
    var readError by remember { mutableStateOf<String?>(null) }
    var planError by remember { mutableStateOf<String?>(null) }
    var applyError by remember { mutableStateOf<String?>(null) }
    var isReading by remember { mutableStateOf(false) }
    var isApplying by remember { mutableStateOf(false) }
    var isUndoing by remember { mutableStateOf(false) }
    var progress by remember { mutableFloatStateOf(0f) }

    fun replan(currentBundle: ImportBundle?, currentExisting: ImportExisting?, currentOptions: ImportOptions) {
        if (currentBundle == null || currentExisting == null) return
        runCatching { ImportPlanner.plan(currentBundle, currentExisting, currentOptions) }
            .onSuccess {
                plan = it
                planError = null
            }
            .onFailure {
                plan = null
                planError = describeDesktopImportError(it, languageTag)
            }
    }

    fun readAccount() {
        val adapter = ImportSourceCatalog.adapter(sourceId) ?: return
        if (isReading || isApplying) return
        val submitted = token
        readError = null
        planError = null
        isReading = true
        scope.launch {
            val outcome = try {
                withContext(Dispatchers.IO) {
                    runCatching {
                        val readBundle = adapter.read(ImportReadRequest(token = submitted))
                        val readExisting = workspace.importExisting()
                        readBundle to readExisting
                    }
                }
            } catch (cancelled: CancellationException) {
                token = ""
                throw cancelled
            } finally {
                // Clear token from screen state immediately after the read completes (MOVING_IN_SPEC §5).
                token = ""
                isReading = false
            }
            outcome.onSuccess { (readBundle, readExisting) ->
                bundle = readBundle
                existing = readExisting
                replan(readBundle, readExisting, options)
            }.onFailure { failure ->
                readError = describeDesktopImportError(failure, languageTag)
                bundle = null
                plan = null
            }
        }
    }

    fun applyPlan(activePlan: ImportPlan) {
        if (isApplying) return
        applyError = null
        isApplying = true
        progress = 0f
        scope.launch {
            val outcome = withContext(Dispatchers.IO) {
                runCatching {
                    workspace.applyImportPlan(activePlan) { value ->
                        progress = value.toFloat()
                    }
                }
            }
            isApplying = false
            outcome.onSuccess { batch ->
                result = batch
                onDataChanged?.invoke()
            }.onFailure { failure ->
                applyError = describeDesktopImportError(failure, languageTag)
                onDataChanged?.invoke()
                val refreshed = withContext(Dispatchers.IO) {
                    workspace.importExisting()
                }
                existing = refreshed
                replan(bundle, refreshed, options)
            }
        }
    }

    fun undoBatch(batch: ImportLedgerBatch) {
        if (isUndoing) return
        applyError = null
        isUndoing = true
        scope.launch {
            val outcome = withContext(Dispatchers.IO) {
                runCatching {
                    val res = workspace.undoImportBatch(batch.id)
                    res to workspace.loadImportBatch(batch.id)
                }
            }
            isUndoing = false
            outcome.onSuccess { (res, updatedBatch) ->
                undoResult = res
                result = updatedBatch
                onDataChanged?.invoke()
            }.onFailure { failure ->
                applyError = describeDesktopImportError(failure, languageTag)
            }
        }
    }

    fun reset() {
        token = ""
        bundle = null
        existing = null
        plan = null
        result = null
        undoResult = null
        readError = null
        planError = null
        applyError = null
    }

    val busy = isReading || isApplying || isUndoing

    AlertDialog(
        onDismissRequest = {
            if (!busy) {
                token = ""
                onDismiss()
            }
        },
        title = { Text(copyForSource("importFrom")) },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 520.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                val finishedBatch = result
                val activePlan = plan
                when {
                    finishedBatch != null -> {
                        DesktopImportResultView(
                            batch = finishedBatch,
                            undoResult = undoResult,
                            isUndoing = isUndoing,
                            error = applyError,
                            languageTag = languageTag,
                            onUndo = { confirmUndo = true },
                            onOpenPastImports = onOpenPastImports,
                        )
                    }
                    activePlan != null -> {
                        DesktopImportReportView(
                            report = activePlan.report,
                            descriptor = descriptor,
                            languageTag = languageTag,
                        )
                        HorizontalDivider()
                        DesktopImportOptionsView(
                            options = options,
                            enabled = !isApplying,
                            languageTag = languageTag,
                            onChange = { next ->
                                options = next
                                replan(bundle, existing, next)
                            },
                        )
                        HorizontalDivider()
                        applyError?.let { err ->
                            Text(
                                text = err,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                        if (isApplying) {
                            Column(
                                modifier = Modifier.fillMaxWidth(),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Text(copy("importing"), style = MaterialTheme.typography.bodyMedium)
                                LinearProgressIndicator(
                                    progress = { progress },
                                    modifier = Modifier.fillMaxWidth(),
                                )
                            }
                        } else {
                            val count = activePlan.report.tasksToCreate
                            val buttonLabel = if (count == 1) {
                                copy("importButtonOne")
                            } else {
                                copy("importButtonCount", "count" to count.toString())
                            }
                            Button(
                                onClick = { applyPlan(activePlan) },
                                enabled = activePlan.hasWork,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text(buttonLabel)
                            }
                            OutlinedButton(
                                onClick = ::reset,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text(copy("startOver"))
                            }
                        }
                    }
                    else -> {
                        Text(
                            copyForSource("accountHeader"),
                            style = MaterialTheme.typography.titleSmall,
                            color = MaterialTheme.colorScheme.primary,
                        )
                        OutlinedTextField(
                            value = token,
                            onValueChange = { token = it },
                            label = { Text(copyForSource("tokenField")) },
                            singleLine = true,
                            enabled = !isReading,
                            visualTransformation = PasswordVisualTransformation(),
                            keyboardOptions = KeyboardOptions(
                                keyboardType = KeyboardType.Password,
                                autoCorrectEnabled = false,
                                imeAction = ImeAction.Done,
                            ),
                            keyboardActions = KeyboardActions(
                                onDone = { if (token.isNotBlank()) readAccount() },
                            ),
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Button(
                            onClick = ::readAccount,
                            enabled = !isReading && token.isNotBlank(),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(copyForSource("readAccount"))
                        }
                        if (isReading) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                                Text(copyForSource("readingSource"), style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                        readError?.let { err ->
                            Text(
                                text = err,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                        planError?.let { err ->
                            Text(
                                text = err,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                        if (sourceId == TodoistImportSource.ID) {
                            Text(
                                copy("todoistTokenHelp"),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            TextButton(
                                onClick = { onOpenUrl(TodoistImportSource.TOKEN_SETTINGS_URL) },
                            ) {
                                Text(copy("todoistTokenLink"))
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = !busy,
                onClick = {
                    token = ""
                    onDismiss()
                },
            ) {
                Text(localized("Done", languageTag))
            }
        },
    )

    if (confirmUndo && result != null) {
        DesktopUndoImportConfirmDialog(
            languageTag = languageTag,
            onConfirm = {
                confirmUndo = false
                result?.let(::undoBatch)
            },
            onDismiss = { confirmUndo = false },
        )
    }
}

@Composable
private fun DesktopImportReportView(
    report: ImportReport,
    descriptor: ImportSourceDescriptor?,
    languageTag: String,
) {
    fun copy(id: String, vararg args: Pair<String, String>) =
        settingsCopy(IMPORT_SOURCES, id, languageTag, *args)

    val unsupportedCoverage: List<ImportCoverage> =
        descriptor?.coverage?.filter { it.disposition == ImportFieldDisposition.UNSUPPORTED }.orEmpty()

    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            copy("whatComesIn"),
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.primary,
        )
        ImportEntity.entries.forEach { entity ->
            val counts = report.counts[entity]
            if (counts != null && counts.inSource > 0) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        desktopImportEntityName(entity, languageTag),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    Text(
                        desktopImportCountsLine(counts, languageTag),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        if (report.danglingReferences > 0) {
            Text(
                if (report.danglingReferences == 1) {
                    copy("danglingOne")
                } else {
                    copy("danglingMany", "count" to report.danglingReferences.toString())
                },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        if (report.fields.isNotEmpty()) {
            HorizontalDivider(modifier = Modifier.padding(vertical = 4.dp))
            Text(
                copy("fieldsHeader"),
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.primary,
            )
            report.fields.forEach { field ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.Top,
                ) {
                    Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
                        Text(
                            desktopImportFieldName(field.field, languageTag),
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        field.note?.let { note ->
                            Text(
                                note,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    Text(
                        "${desktopImportDispositionName(field.disposition, languageTag)}, ${field.count}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }

        if (report.adapterUnsupported.isNotEmpty() || unsupportedCoverage.isNotEmpty()) {
            HorizontalDivider(modifier = Modifier.padding(vertical = 4.dp))
            Text(
                copy("notImportedHeader"),
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.primary,
            )
            report.adapterUnsupported.forEach { loss ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        loss.note ?: "${loss.entity} ${loss.field}",
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.weight(1f).padding(end = 12.dp),
                    )
                    Text(
                        loss.count.toString(),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            unsupportedCoverage.forEach { item ->
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        desktopImportFieldName(item.field, languageTag),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    item.note?.let { note ->
                        Text(
                            note,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun DesktopImportOptionsView(
    options: ImportOptions,
    enabled: Boolean,
    languageTag: String,
    onChange: (ImportOptions) -> Unit,
) {
    fun copy(id: String) = settingsCopy(IMPORT_SOURCES, id, languageTag)

    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            copy("optionsHeader"),
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.primary,
        )
        DesktopImportOptionRow(
            label = copy("optionIncludeCompleted"),
            checked = options.includeCompleted,
            enabled = enabled,
            onCheckedChange = { onChange(options.copy(includeCompleted = it)) },
        )
        DesktopImportOptionRow(
            label = copy("optionIncludeCancelled"),
            checked = options.includeCancelled,
            enabled = enabled,
            onCheckedChange = { onChange(options.copy(includeCancelled = it)) },
        )
        DesktopImportOptionRow(
            label = copy("optionIncludeTrashed"),
            checked = options.includeTrashed,
            enabled = enabled,
            onCheckedChange = { onChange(options.copy(includeTrashed = it)) },
        )
        DesktopImportOptionRow(
            label = copy("mergeMatchingTitles"),
            checked = options.mergeMatchingTitles,
            enabled = enabled,
            onCheckedChange = { onChange(options.copy(mergeMatchingTitles = it)) },
        )
        DesktopImportOptionRow(
            label = copy("reimportDeleted"),
            checked = options.reimportDeleted,
            enabled = enabled,
            onCheckedChange = { onChange(options.copy(reimportDeleted = it)) },
        )
        Text(
            copy("optionsFooter"),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun DesktopImportOptionRow(
    label: String,
    checked: Boolean,
    enabled: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = enabled) { onCheckedChange(!checked) }
            .padding(vertical = 2.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            label,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.weight(1f).padding(end = 12.dp),
        )
        Switch(checked = checked, enabled = enabled, onCheckedChange = onCheckedChange)
    }
}

@Composable
private fun DesktopImportResultView(
    batch: ImportLedgerBatch,
    undoResult: ImportUndoResult?,
    isUndoing: Boolean,
    error: String?,
    languageTag: String,
    onUndo: () -> Unit,
    onOpenPastImports: () -> Unit,
) {
    fun copy(id: String, vararg args: Pair<String, String>) =
        settingsCopy(IMPORT_SOURCES, id, languageTag, *args)

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            if (batch.state == ImportBatchState.PARTIAL) copy("importStoppedEarly") else copy("importComplete"),
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.primary,
        )
        ImportEntity.entries.forEach { entity ->
            val planned = batch.report.counts[entity]?.let { it.create + it.merge } ?: 0
            val items = batch.items.filter { it.entity == entity }
            val created = items.count { it.action == ImportItemAction.Create }
            val merged = items.count { it.action == ImportItemAction.Merge }
            if (planned > 0 || items.isNotEmpty()) {
                val line = if (merged > 0) {
                    copy(
                        "resultCreatedMerged",
                        "created" to created.toString(),
                        "merged" to merged.toString(),
                        "planned" to planned.toString(),
                    )
                } else {
                    copy(
                        "resultCreated",
                        "created" to created.toString(),
                        "planned" to planned.toString(),
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        desktopImportEntityName(entity, languageTag),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    Text(
                        line,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        batch.lastError?.let { err ->
            Text(
                text = err,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
            )
        }
        error?.let { err ->
            Text(
                text = err,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
            )
        }
        desktopImportStateLine(batch, undoResult, languageTag)?.let { stateText ->
            Text(
                stateText,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Text(
            if (batch.state == ImportBatchState.PARTIAL) copy("importStoppedFooter") else copy("importCompleteFooter"),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (!batch.isLegacy && batch.state != ImportBatchState.UNDONE) {
            if (isUndoing) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                    Text(copy("undoingImport"), style = MaterialTheme.typography.bodyMedium)
                }
            } else {
                OutlinedButton(
                    onClick = onUndo,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(copy("undoImport"), color = MaterialTheme.colorScheme.error)
                }
            }
        }
        TextButton(
            onClick = onOpenPastImports,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text(copy("pastImports"))
        }
    }
}

@Composable
private fun DesktopPastImportsDialog(
    workspace: DesktopTaskWorkspace,
    platformId: String,
    languageTag: String,
    onDataChanged: (() -> Unit)?,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    fun copy(id: String, vararg args: Pair<String, String>) =
        settingsCopy(IMPORT_SOURCES, id, languageTag, *args)

    var batches by remember { mutableStateOf<List<ImportLedgerBatch>>(emptyList()) }
    var fillPreviews by remember { mutableStateOf<Map<String, ImportFillRecord>>(emptyMap()) }
    var undoResults by remember { mutableStateOf<Map<String, ImportUndoResult>>(emptyMap()) }
    var loaded by remember { mutableStateOf(false) }
    var confirming by remember { mutableStateOf<ImportLedgerBatch?>(null) }
    var undoingId by remember { mutableStateOf<String?>(null) }
    var fillingId by remember { mutableStateOf<String?>(null) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var reloadNonce by remember { mutableStateOf(0) }

    LaunchedEffect(reloadNonce) {
        val (allBatches, previews) = withContext(Dispatchers.IO) {
            val all = workspace.pastImportBatches()
            val map = all.associate { batch ->
                batch.id to workspace.fillImportPreview(batch)
            }
            all to map
        }
        batches = allBatches
        fillPreviews = previews
        loaded = true
    }

    val dateFormatter = remember(languageTag) {
        DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
            .withLocale(Locale.forLanguageTag(languageTag))
            .withZone(ZoneId.systemDefault())
    }

    val busy = undoingId != null || fillingId != null

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(copy("pastImports")) },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 520.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                errorMessage?.let { err ->
                    Text(
                        text = err,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
                if (loaded && batches.isEmpty()) {
                    Text(
                        copy("noPastImports"),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                batches.forEachIndexed { index, batch ->
                    if (index > 0) HorizontalDivider()
                    val name = ImportSourceCatalog.descriptor(
                        batch.source.app,
                        platformId,
                        languageTag,
                    )?.displayName ?: batch.source.app
                    val tasksCount = batch.items.count {
                        it.entity == ImportEntity.TASK && it.action == ImportItemAction.Create
                    }
                    val containersCount = batch.items.count {
                        (it.entity == ImportEntity.AREA || it.entity == ImportEntity.PROJECT) &&
                            it.action == ImportItemAction.Create
                    }
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                        Text(
                            dateFormatter.format(batch.startedAt),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Text(
                            copy(
                                "batchSummary",
                                "tasks" to tasksCount.toString(),
                                "containers" to containersCount.toString(),
                            ),
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        desktopImportStateLine(batch, undoResults[batch.id], languageTag)?.let { state ->
                            Text(
                                state,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        batch.fills?.lastOrNull()?.let { fill ->
                            Text(
                                desktopImportFillLine(fill, languageTag),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            val preview = fillPreviews[batch.id]
                            if (preview != null && !preview.isEmpty && undoingId == null) {
                                if (fillingId == batch.id) {
                                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                                } else {
                                    TextButton(
                                        enabled = fillingId == null,
                                        onClick = {
                                            errorMessage = null
                                            fillingId = batch.id
                                            scope.launch {
                                                val res = withContext(Dispatchers.IO) {
                                                    runCatching { workspace.fillImportBatch(batch.id) }
                                                }
                                                fillingId = null
                                                res.onSuccess {
                                                    onDataChanged?.invoke()
                                                    reloadNonce += 1
                                                }.onFailure {
                                                    errorMessage = describeDesktopImportError(it, languageTag)
                                                }
                                            }
                                        },
                                    ) {
                                        Text(copy("fillIn"))
                                    }
                                }
                            }
                            if (!batch.isLegacy && batch.state != ImportBatchState.UNDONE) {
                                if (undoingId == batch.id) {
                                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                                } else {
                                    TextButton(
                                        enabled = undoingId == null,
                                        onClick = { confirming = batch },
                                    ) {
                                        Text(copy("undoImport"), color = MaterialTheme.colorScheme.error)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = !busy, onClick = onDismiss) {
                Text(localized("Done", languageTag))
            }
        },
    )

    confirming?.let { batch ->
        DesktopUndoImportConfirmDialog(
            languageTag = languageTag,
            onConfirm = {
                confirming = null
                errorMessage = null
                undoingId = batch.id
                scope.launch {
                    val outcome = withContext(Dispatchers.IO) {
                        runCatching { workspace.undoImportBatch(batch.id) }
                    }
                    undoingId = null
                    outcome.onSuccess { res ->
                        undoResults = undoResults + (batch.id to res)
                        onDataChanged?.invoke()
                        reloadNonce += 1
                    }.onFailure {
                        errorMessage = describeDesktopImportError(it, languageTag)
                    }
                }
            },
            onDismiss = { confirming = null },
        )
    }
}

@Composable
private fun DesktopUndoImportConfirmDialog(
    languageTag: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    fun copy(id: String) = settingsCopy(IMPORT_SOURCES, id, languageTag)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(copy("undoConfirmTitle")) },
        text = { Text(copy("undoConfirmBody")) },
        confirmButton = {
            TextButton(onClick = onConfirm) {
                Text(copy("undoImport"), color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(desktopPromptCancelTitle(languageTag))
            }
        },
    )
}

internal fun describeDesktopImportError(failure: Throwable, languageTag: String): String {
    fun copy(id: String, vararg args: Pair<String, String>) =
        settingsCopy(IMPORT_SOURCES, id, languageTag, *args)
    return when (failure) {
        is TodoistImportException.MissingToken -> copy("errorMissingToken")
        is TodoistImportException.TokenRefused -> copy("errorTokenRefused")
        is TodoistImportException.RateLimited -> copy("errorRateLimited")
        is TodoistImportException.Http -> copy("errorHttp", "status" to failure.statusCode.toString())
        is ImportException.NotABundle -> copy("errorNotABundle")
        is ImportException.UnknownVersion -> copy("errorUnknownVersion", "version" to failure.version.toString())
        is ImportException.DuplicateSourceIds -> copy("errorDuplicateSourceIds", "entity" to failure.entity)
        is ImportException.EmptySource -> copy("errorEmptySource")
        is ImportException.BatchNotFound -> copy("errorBatchNotFound")
        is ImportException.LegacyBatchNotUndoable -> copy("errorLegacyBatch")
        else -> failure.message ?: copy("errorGeneric")
    }
}

internal fun desktopImportEntityName(entity: ImportEntity, languageTag: String): String = when (entity) {
    ImportEntity.AREA -> settingsCopy(IMPORT_SOURCES, "entityArea", languageTag)
    ImportEntity.PROJECT -> settingsCopy(IMPORT_SOURCES, "entityProject", languageTag)
    ImportEntity.HEADING -> settingsCopy(IMPORT_SOURCES, "entityHeading", languageTag)
    ImportEntity.TASK -> settingsCopy(IMPORT_SOURCES, "entityTask", languageTag)
}

internal fun desktopImportCountsLine(c: ImportEntityCounts, languageTag: String): String {
    fun copy(id: String, count: Int) = settingsCopy(IMPORT_SOURCES, id, languageTag, "count" to count.toString())
    val parts = buildList {
        if (c.create > 0) add(copy("countNew", c.create))
        if (c.merge > 0) add(copy("countMatched", c.merge))
        if (c.alreadyImported > 0) add(copy("countAlreadyImported", c.alreadyImported))
        if (c.filtered > 0) add(copy("countFiltered", c.filtered))
    }
    return if (parts.isEmpty()) settingsCopy(IMPORT_SOURCES, "nothingToAdd", languageTag) else parts.joinToString(", ")
}

internal fun desktopImportDispositionName(d: ImportFieldDisposition, languageTag: String): String = when (d) {
    ImportFieldDisposition.MAPPED -> settingsCopy(IMPORT_SOURCES, "dispositionMapped", languageTag)
    ImportFieldDisposition.TRANSFORMED -> settingsCopy(IMPORT_SOURCES, "dispositionTransformed", languageTag)
    ImportFieldDisposition.PRESERVED -> settingsCopy(IMPORT_SOURCES, "dispositionPreserved", languageTag)
    ImportFieldDisposition.UNSUPPORTED -> settingsCopy(IMPORT_SOURCES, "dispositionUnsupported", languageTag)
}

internal fun desktopImportFieldName(field: String, languageTag: String): String = when (field) {
    "checklist" -> settingsCopy(IMPORT_SOURCES, "fieldChecklist", languageTag)
    "tags" -> settingsCopy(IMPORT_SOURCES, "fieldTags", languageTag)
    "starred" -> settingsCopy(IMPORT_SOURCES, "fieldStarred", languageTag)
    "sourceURL", "refs" -> settingsCopy(IMPORT_SOURCES, "fieldLinks", languageTag)
    "completedAt" -> settingsCopy(IMPORT_SOURCES, "fieldCompletedAt", languageTag)
    "reminder" -> settingsCopy(IMPORT_SOURCES, "fieldReminder", languageTag)
    "recurrence" -> settingsCopy(IMPORT_SOURCES, "fieldRecurrence", languageTag)
    "completedTasks" -> settingsCopy(IMPORT_SOURCES, "fieldCompletedTasks", languageTag)
    "duration" -> settingsCopy(IMPORT_SOURCES, "fieldDuration", languageTag)
    "assignee" -> settingsCopy(IMPORT_SOURCES, "fieldAssignee", languageTag)
    "inboxSections" -> settingsCopy(IMPORT_SOURCES, "fieldInboxSections", languageTag)
    else -> field
}

internal fun desktopImportStateLine(
    batch: ImportLedgerBatch,
    undoResult: ImportUndoResult?,
    languageTag: String,
): String? {
    fun copy(id: String, vararg args: Pair<String, String>) =
        settingsCopy(IMPORT_SOURCES, id, languageTag, *args)
    return when (batch.state) {
        ImportBatchState.APPLYING, ImportBatchState.PARTIAL -> copy("statePartial")
        ImportBatchState.APPLIED -> null
        ImportBatchState.UNDONE -> {
            if (undoResult != null) {
                val kept = undoResult.keptEdited + undoResult.keptNonEmpty
                if (kept > 0) {
                    copy("undoDoneKept", "deleted" to undoResult.deleted.toString(), "kept" to kept.toString())
                } else {
                    copy("undoDone", "deleted" to undoResult.deleted.toString())
                }
            } else {
                val kept = batch.keptOnUndo?.size ?: 0
                if (kept > 0) copy("undoSummaryKept", "kept" to kept.toString()) else copy("undoSummary")
            }
        }
    }
}

internal fun desktopImportFillLine(fill: ImportFillRecord, languageTag: String): String {
    val parts = buildList {
        if (fill.checklists > 0) add(settingsCopy(IMPORT_SOURCES, "fillChecklists", languageTag, "count" to fill.checklists.toString()))
        if (fill.tags > 0) add(settingsCopy(IMPORT_SOURCES, "fillTags", languageTag, "count" to fill.tags.toString()))
        if (fill.stars > 0) add(settingsCopy(IMPORT_SOURCES, "fillStars", languageTag, "count" to fill.stars.toString()))
    }
    return settingsCopy(IMPORT_SOURCES, "fillSummary", languageTag, "parts" to parts.joinToString(", "))
}

private fun desktopSettingsSectionText(
    pageId: String,
    sectionId: String,
    field: String,
    languageTag: String,
): String? {
    val pages = (RegistryCatalog.document("settings").fields["pages"] as? JsonValue.ArrayValue)
        ?.values.orEmpty()
        .mapNotNull { it as? JsonValue.ObjectValue }
    val page = pages.firstOrNull { it.fields["id"].stringValue() == pageId } ?: return null
    val sections = (page.fields["sections"] as? JsonValue.ArrayValue)
        ?.values.orEmpty()
        .mapNotNull { it as? JsonValue.ObjectValue }
    val section = sections.firstOrNull { it.fields["id"].stringValue() == sectionId } ?: return null
    val raw = section.fields[field].stringValue() ?: return null
    return localized(raw, languageTag)
}
