package app.septena.android.ui

import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.septena.android.AndroidAppGraph
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.importing.ImportApplier
import app.septena.core.importing.ImportBatchState
import app.septena.core.importing.ImportBundle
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
import app.septena.ui.ChevronLeftGlyph
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

private const val IMPORT_SOURCES = "import_sources"

/**
 * Settings custom surface `import_sources` (Settings ▸ Privacy & Data ▸ Import ▸ Move from another app,
 * docs/MOVING_IN_SPEC.md, #1541). Lists catalog sources for Android, opens the one-time import flow
 * for available sources (Todoist), and opens Past imports with per-batch Undo.
 */
@Composable
internal fun ImportSourcesSection(graph: AndroidAppGraph, languageTag: String) {
    val sources = remember(languageTag) {
        ImportSourceCatalog.all(RegistryPlatformIds.ANDROID, languageTag)
    }
    var activeSourceId by remember { mutableStateOf<String?>(null) }
    var showPastImports by remember { mutableStateOf(false) }

    fun copy(id: String, vararg args: Pair<String, String>) =
        settingsCopy(IMPORT_SOURCES, id, languageTag, *args)

    Column(modifier = Modifier.fillMaxWidth()) {
        sources.forEach { source ->
            val opens = ImportSourceCatalog.opensFlow(source)
            if (opens) {
                ListItem(
                    headlineContent = { Text(source.displayName) },
                    supportingContent = {
                        val subtitle = if (source.state == ImportSourceState.PLANNED) {
                            copy("betaLabel")
                        } else {
                            source.detail
                        }
                        subtitle?.let { Text(it) }
                    },
                    trailingContent = { Text("›", color = MaterialTheme.colorScheme.onSurfaceVariant) },
                    modifier = Modifier.fillMaxWidth().clickable { activeSourceId = source.id },
                )
            } else {
                val plannedText = source.issue?.let {
                    copy("plannedIssue", "issue" to it.toString())
                } ?: copy("planned")
                ListItem(
                    headlineContent = {
                        Text(source.displayName, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    },
                    trailingContent = {
                        Text(plannedText, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
        ListItem(
            headlineContent = { Text(copy("pastImports")) },
            trailingContent = { Text("›", color = MaterialTheme.colorScheme.onSurfaceVariant) },
            modifier = Modifier.fillMaxWidth().clickable { showPastImports = true },
        )
    }

    activeSourceId?.let { sourceId ->
        ImportFlowDialog(
            sourceId = sourceId,
            graph = graph,
            languageTag = languageTag,
            onDismiss = { activeSourceId = null },
            onOpenPastImports = {
                activeSourceId = null
                showPastImports = true
            },
        )
    }

    if (showPastImports) {
        PastImportsDialog(
            graph = graph,
            languageTag = languageTag,
            onDismiss = { showPastImports = false },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ImportFlowDialog(
    sourceId: String,
    graph: AndroidAppGraph,
    languageTag: String,
    onDismiss: () -> Unit,
    onOpenPastImports: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val descriptor = remember(sourceId, languageTag) {
        ImportSourceCatalog.descriptor(sourceId, RegistryPlatformIds.ANDROID, languageTag)
    }
    val displayName = descriptor?.displayName ?: sourceId
    val backTitle = remember(languageTag) {
        val controls = RegistryCatalog.surface(RegistryTaskDetail.ID)?.fields?.get("controls") as? JsonValue.ObjectValue
        registryText(controls?.fields?.get("back").stringValue(), languageTag)
    }

    fun copy(id: String, vararg args: Pair<String, String>) =
        settingsCopy(IMPORT_SOURCES, id, languageTag, *args)

    fun copyForSource(id: String, vararg args: Pair<String, String>) =
        copy(id, "source" to displayName, *args)

    // Personal API token is held ONLY in non-saveable screen state, never persisted,
    // never logged, and cleared immediately after read (docs/MOVING_IN_SPEC.md §3).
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

    fun describeError(failure: Throwable): String = when (failure) {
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

    fun replan(currentBundle: ImportBundle?, currentExisting: ImportExisting?, currentOptions: ImportOptions) {
        if (currentBundle == null || currentExisting == null) return
        runCatching { ImportPlanner.plan(currentBundle, currentExisting, currentOptions) }
            .onSuccess {
                plan = it
                planError = null
            }
            .onFailure {
                plan = null
                planError = describeError(it)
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
            val outcome = withContext(Dispatchers.IO) {
                runCatching {
                    val readBundle = adapter.read(ImportReadRequest(token = submitted))
                    val readExisting = ImportApplier.existing(graph.taskStore, graph.importLedger)
                    readBundle to readExisting
                }
            }
            // Clear token from screen state immediately after the read completes.
            token = ""
            isReading = false
            outcome.onSuccess { (readBundle, readExisting) ->
                bundle = readBundle
                existing = readExisting
                replan(readBundle, readExisting, options)
            }.onFailure { failure ->
                readError = describeError(failure)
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
                    ImportApplier.apply(
                        plan = activePlan,
                        store = graph.taskStore,
                        ledger = graph.importLedger,
                        taskMutator = graph.taskMutator,
                        entityMutator = graph.registryEntityMutator,
                        taskRefMutator = graph.taskRefMutator,
                        clock = graph.clock,
                        undoHistory = graph.taskUndoHistory,
                        onProgress = { value -> progress = value.toFloat() },
                    )
                }
            }
            isApplying = false
            outcome.onSuccess { batch ->
                result = batch
                graph.sync.noteLocalChange()
                graph.sync.requestSync()
            }.onFailure { failure ->
                applyError = describeError(failure)
                val refreshed = withContext(Dispatchers.IO) {
                    ImportApplier.existing(graph.taskStore, graph.importLedger)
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
                    val res = ImportApplier.undo(
                        batchId = batch.id,
                        store = graph.taskStore,
                        ledger = graph.importLedger,
                        taskMutator = graph.taskMutator,
                        entityMutator = graph.registryEntityMutator,
                    )
                    res to graph.importLedger.load(batch.id)
                }
            }
            isUndoing = false
            outcome.onSuccess { (res, updatedBatch) ->
                undoResult = res
                result = updatedBatch
                graph.sync.noteLocalChange()
                graph.sync.requestSync()
                val msg = importStateLine(updatedBatch, res, languageTag)
                if (msg != null) Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
            }.onFailure { failure ->
                applyError = describeError(failure)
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

    Dialog(
        onDismissRequest = {
            if (!isApplying && !isReading && !isUndoing) {
                token = ""
                onDismiss()
            }
        },
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Scaffold(
            modifier = Modifier.fillMaxSize(),
            topBar = {
                TopAppBar(
                    title = { Text(copyForSource("importFrom")) },
                    navigationIcon = {
                        IconButton(
                            onClick = {
                                if (!isApplying && !isReading && !isUndoing) {
                                    token = ""
                                    onDismiss()
                                }
                            },
                            enabled = !isApplying && !isReading && !isUndoing,
                            modifier = Modifier.semantics { contentDescription = backTitle },
                        ) {
                            ChevronLeftGlyph(tint = MaterialTheme.colorScheme.onSurface)
                        }
                    },
                )
            },
        ) { padding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(padding)
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                val finishedBatch = result
                val activePlan = plan
                when {
                    finishedBatch != null -> {
                        ImportResultView(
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
                        ImportReportView(
                            report = activePlan.report,
                            descriptor = descriptor,
                            languageTag = languageTag,
                        )
                        HorizontalDivider()
                        ImportOptionsView(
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
                                modifier = Modifier.padding(horizontal = 16.dp),
                            )
                        }
                        if (isApplying) {
                            Column(
                                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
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
                        SectionHeader(copyForSource("accountHeader"))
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
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                modifier = Modifier.padding(vertical = 4.dp),
                            ) {
                                CircularProgressIndicator()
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
                            SectionFooter(copy("todoistTokenHelp"))
                            TextButton(
                                onClick = { openUrl(context, TodoistImportSource.TOKEN_SETTINGS_URL) },
                            ) {
                                Text(copy("todoistTokenLink"))
                            }
                        }
                    }
                }
            }
        }
    }

    if (confirmUndo && result != null) {
        UndoImportConfirmDialog(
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
private fun ImportReportView(
    report: ImportReport,
    descriptor: ImportSourceDescriptor?,
    languageTag: String,
) {
    fun copy(id: String, vararg args: Pair<String, String>) =
        settingsCopy(IMPORT_SOURCES, id, languageTag, *args)

    val unsupportedCoverage: List<ImportCoverage> =
        descriptor?.coverage?.filter { it.disposition == ImportFieldDisposition.UNSUPPORTED }.orEmpty()

    SectionHeader(copy("whatComesIn"))
    ImportEntity.entries.forEach { entity ->
        val counts = report.counts[entity]
        if (counts != null && counts.inSource > 0) {
            ListItem(
                headlineContent = { Text(importEntityName(entity, languageTag)) },
                supportingContent = { Text(importCountsLine(counts, languageTag)) },
            )
        }
    }
    if (report.danglingReferences > 0) {
        SectionFooter(
            if (report.danglingReferences == 1) {
                copy("danglingOne")
            } else {
                copy("danglingMany", "count" to report.danglingReferences.toString())
            },
        )
    }

    if (report.fields.isNotEmpty()) {
        HorizontalDivider()
        SectionHeader(copy("fieldsHeader"))
        report.fields.forEach { field ->
            ListItem(
                headlineContent = { Text(importFieldName(field.field, languageTag)) },
                supportingContent = field.note?.let { { Text(it) } },
                trailingContent = {
                    Text(
                        "${importDispositionName(field.disposition, languageTag)}, ${field.count}",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                },
            )
        }
    }

    if (report.adapterUnsupported.isNotEmpty() || unsupportedCoverage.isNotEmpty()) {
        HorizontalDivider()
        SectionHeader(copy("notImportedHeader"))
        report.adapterUnsupported.forEach { loss ->
            ListItem(
                headlineContent = { Text(loss.note ?: "${loss.entity} ${loss.field}") },
                trailingContent = {
                    Text(loss.count.toString(), color = MaterialTheme.colorScheme.onSurfaceVariant)
                },
            )
        }
        unsupportedCoverage.forEach { item ->
            ListItem(
                headlineContent = { Text(importFieldName(item.field, languageTag)) },
                supportingContent = item.note?.let { { Text(it) } },
            )
        }
    }
}

@Composable
private fun ImportOptionsView(
    options: ImportOptions,
    enabled: Boolean,
    languageTag: String,
    onChange: (ImportOptions) -> Unit,
) {
    fun copy(id: String) = settingsCopy(IMPORT_SOURCES, id, languageTag)

    SectionHeader(copy("optionsHeader"))
    OptionSwitchRow(
        label = copy("optionIncludeCompleted"),
        checked = options.includeCompleted,
        enabled = enabled,
        onCheckedChange = { onChange(options.copy(includeCompleted = it)) },
    )
    OptionSwitchRow(
        label = copy("optionIncludeCancelled"),
        checked = options.includeCancelled,
        enabled = enabled,
        onCheckedChange = { onChange(options.copy(includeCancelled = it)) },
    )
    OptionSwitchRow(
        label = copy("optionIncludeTrashed"),
        checked = options.includeTrashed,
        enabled = enabled,
        onCheckedChange = { onChange(options.copy(includeTrashed = it)) },
    )
    OptionSwitchRow(
        label = copy("mergeMatchingTitles"),
        checked = options.mergeMatchingTitles,
        enabled = enabled,
        onCheckedChange = { onChange(options.copy(mergeMatchingTitles = it)) },
    )
    OptionSwitchRow(
        label = copy("reimportDeleted"),
        checked = options.reimportDeleted,
        enabled = enabled,
        onCheckedChange = { onChange(options.copy(reimportDeleted = it)) },
    )
    SectionFooter(copy("optionsFooter"))
}

@Composable
private fun OptionSwitchRow(
    label: String,
    checked: Boolean,
    enabled: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    ListItem(
        headlineContent = { Text(label) },
        trailingContent = {
            Switch(checked = checked, enabled = enabled, onCheckedChange = onCheckedChange)
        },
        modifier = Modifier.fillMaxWidth().clickable(enabled = enabled) {
            onCheckedChange(!checked)
        },
    )
}

@Composable
private fun ImportResultView(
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

    SectionHeader(
        if (batch.state == ImportBatchState.PARTIAL) copy("importStoppedEarly") else copy("importComplete"),
    )
    ImportEntity.entries.forEach { entity ->
        val planned = batch.report.counts[entity]?.let { it.create + it.merge } ?: 0
        val items = batch.items.filter { it.entity == entity }
        val created = items.count { it.action == ImportItemAction.Create }
        val merged = items.count { it.action == ImportItemAction.Merge }
        if (planned > 0 || items.isNotEmpty()) {
            ListItem(
                headlineContent = { Text(importEntityName(entity, languageTag)) },
                trailingContent = {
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
                    Text(line, color = MaterialTheme.colorScheme.onSurfaceVariant)
                },
            )
        }
    }
    batch.lastError?.let { err ->
        Text(
            text = err,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error,
            modifier = Modifier.padding(horizontal = 16.dp),
        )
    }
    error?.let { err ->
        Text(
            text = err,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error,
            modifier = Modifier.padding(horizontal = 16.dp),
        )
    }
    importStateLine(batch, undoResult, languageTag)?.let { stateText ->
        SectionFooter(stateText)
    }
    SectionFooter(
        if (batch.state == ImportBatchState.PARTIAL) copy("importStoppedFooter") else copy("importCompleteFooter"),
    )
    if (!batch.isLegacy && batch.state != ImportBatchState.UNDONE) {
        if (isUndoing) {
            CircularProgressIndicator(modifier = Modifier.padding(16.dp))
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

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PastImportsDialog(
    graph: AndroidAppGraph,
    languageTag: String,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val backTitle = remember(languageTag) {
        val controls = RegistryCatalog.surface(RegistryTaskDetail.ID)?.fields?.get("controls") as? JsonValue.ObjectValue
        registryText(controls?.fields?.get("back").stringValue(), languageTag)
    }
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
            val all = graph.importLedger.all()
            val map = all.associate { batch ->
                batch.id to ImportApplier.fillPreview(batch, graph.taskStore, graph.clock)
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

    Dialog(
        onDismissRequest = { if (undoingId == null && fillingId == null) onDismiss() },
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Scaffold(
            modifier = Modifier.fillMaxSize(),
            topBar = {
                TopAppBar(
                    title = { Text(copy("pastImports")) },
                    navigationIcon = {
                        IconButton(
                            onClick = { if (undoingId == null && fillingId == null) onDismiss() },
                            enabled = undoingId == null && fillingId == null,
                            modifier = Modifier.semantics { contentDescription = backTitle },
                        ) {
                            ChevronLeftGlyph(tint = MaterialTheme.colorScheme.onSurface)
                        }
                    },
                )
            },
        ) { padding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(padding)
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                errorMessage?.let { err ->
                    Text(
                        text = err,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                        modifier = Modifier.padding(horizontal = 16.dp),
                    )
                }
                if (loaded && batches.isEmpty()) {
                    SectionFooter(copy("noPastImports"))
                }
                batches.forEach { batch ->
                    val name = ImportSourceCatalog.descriptor(
                        batch.source.app,
                        RegistryPlatformIds.ANDROID,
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
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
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
                        importStateLine(batch, undoResults[batch.id], languageTag)?.let { state ->
                            Text(
                                state,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        batch.fills?.lastOrNull()?.let { fill ->
                            Text(
                                importFillLine(fill, languageTag),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            val preview = fillPreviews[batch.id]
                            if (preview != null && !preview.isEmpty && undoingId == null) {
                                if (fillingId == batch.id) {
                                    CircularProgressIndicator()
                                } else {
                                    TextButton(
                                        enabled = fillingId == null,
                                        onClick = {
                                            errorMessage = null
                                            fillingId = batch.id
                                            scope.launch {
                                                val res = withContext(Dispatchers.IO) {
                                                    runCatching {
                                                        ImportApplier.fillMapped(
                                                            batchId = batch.id,
                                                            store = graph.taskStore,
                                                            ledger = graph.importLedger,
                                                            taskMutator = graph.taskMutator,
                                                            entityMutator = graph.registryEntityMutator,
                                                            clock = graph.clock,
                                                        )
                                                    }
                                                }
                                                fillingId = null
                                                res.onSuccess {
                                                    graph.sync.noteLocalChange()
                                                    graph.sync.requestSync()
                                                    reloadNonce += 1
                                                }.onFailure { errorMessage = it.message }
                                            }
                                        },
                                    ) {
                                        Text(copy("fillIn"))
                                    }
                                }
                            }
                            if (!batch.isLegacy && batch.state != ImportBatchState.UNDONE) {
                                if (undoingId == batch.id) {
                                    CircularProgressIndicator()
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
                    HorizontalDivider()
                }
            }
        }
    }

    confirming?.let { batch ->
        UndoImportConfirmDialog(
            languageTag = languageTag,
            onConfirm = {
                confirming = null
                errorMessage = null
                undoingId = batch.id
                scope.launch {
                    val outcome = withContext(Dispatchers.IO) {
                        runCatching {
                            ImportApplier.undo(
                                batchId = batch.id,
                                store = graph.taskStore,
                                ledger = graph.importLedger,
                                taskMutator = graph.taskMutator,
                                entityMutator = graph.registryEntityMutator,
                            )
                        }
                    }
                    undoingId = null
                    outcome.onSuccess { res ->
                        undoResults = undoResults + (batch.id to res)
                        graph.sync.noteLocalChange()
                        graph.sync.requestSync()
                        reloadNonce += 1
                    }.onFailure { errorMessage = it.message }
                }
            },
            onDismiss = { confirming = null },
        )
    }
}

@Composable
private fun UndoImportConfirmDialog(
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
                Text(promptCancelTitle(languageTag))
            }
        },
    )
}

private fun importEntityName(entity: ImportEntity, languageTag: String): String = when (entity) {
    ImportEntity.AREA -> settingsCopy(IMPORT_SOURCES, "entityArea", languageTag)
    ImportEntity.PROJECT -> settingsCopy(IMPORT_SOURCES, "entityProject", languageTag)
    ImportEntity.HEADING -> settingsCopy(IMPORT_SOURCES, "entityHeading", languageTag)
    ImportEntity.TASK -> settingsCopy(IMPORT_SOURCES, "entityTask", languageTag)
}

private fun importCountsLine(c: ImportEntityCounts, languageTag: String): String {
    fun copy(id: String, count: Int) = settingsCopy(IMPORT_SOURCES, id, languageTag, "count" to count.toString())
    val parts = buildList {
        if (c.create > 0) add(copy("countNew", c.create))
        if (c.merge > 0) add(copy("countMatched", c.merge))
        if (c.alreadyImported > 0) add(copy("countAlreadyImported", c.alreadyImported))
        if (c.filtered > 0) add(copy("countFiltered", c.filtered))
    }
    return if (parts.isEmpty()) settingsCopy(IMPORT_SOURCES, "nothingToAdd", languageTag) else parts.joinToString(", ")
}

private fun importDispositionName(d: ImportFieldDisposition, languageTag: String): String = when (d) {
    ImportFieldDisposition.MAPPED -> settingsCopy(IMPORT_SOURCES, "dispositionMapped", languageTag)
    ImportFieldDisposition.TRANSFORMED -> settingsCopy(IMPORT_SOURCES, "dispositionTransformed", languageTag)
    ImportFieldDisposition.PRESERVED -> settingsCopy(IMPORT_SOURCES, "dispositionPreserved", languageTag)
    ImportFieldDisposition.UNSUPPORTED -> settingsCopy(IMPORT_SOURCES, "dispositionUnsupported", languageTag)
}

private fun importFieldName(field: String, languageTag: String): String = when (field) {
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

private fun importStateLine(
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

private fun importFillLine(fill: ImportFillRecord, languageTag: String): String {
    val parts = buildList {
        if (fill.checklists > 0) add(settingsCopy(IMPORT_SOURCES, "fillChecklists", languageTag, "count" to fill.checklists.toString()))
        if (fill.tags > 0) add(settingsCopy(IMPORT_SOURCES, "fillTags", languageTag, "count" to fill.tags.toString()))
        if (fill.stars > 0) add(settingsCopy(IMPORT_SOURCES, "fillStars", languageTag, "count" to fill.stars.toString()))
    }
    return settingsCopy(IMPORT_SOURCES, "fillSummary", languageTag, "parts" to parts.joinToString(", "))
}
