package app.septena.android.ui

import kotlinx.coroutines.Dispatchers
import app.septena.android.AndroidAppGraph
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.Box
import app.septena.ui.PlaceGlyphView
import app.septena.ui.PlaceGlyph
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ListItem
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.ProjectShare
import app.septena.core.RegistryCatalog
import app.septena.core.StructureOrder
import app.septena.core.TaskSnapshot
import app.septena.core.TaskStore
import app.septena.core.TaskViewRules
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryMovePicker
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.stringValue
import app.septena.ui.DoGlyph
import app.septena.ui.noSectionTitle
import java.time.LocalDate
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/**
 * The Quick Add sheet: title, notes, then the registry's draft attributes
 * (`taskAttributes` that are not editOnly) that Android can edit here: When,
 * deadline, Star and list. Tags are editOnly, so they stay on the task
 * page, as on iPhone. An empty list files to the Inbox.
 */
@Composable
@OptIn(ExperimentalMaterial3Api::class)
fun QuickAddSheet(
    today: LocalDate,
    errorMessage: String?,
    areas: List<TaskHomeNavigationItem>,
    projects: List<TaskHomeNavigationItem>,
    languageTag: String,
    initialDraft: QuickAddDraft = QuickAddDraft(),
    onDismiss: () -> Unit,
    onAdd: (QuickAddDraft) -> Unit,
    /** Add and Do, for work that is not on the list yet. Null hides it. */
    onAddAndDo: ((QuickAddDraft) -> Unit)? = null,
) {
    val labels = remember(languageTag) { TaskFormLabels.fromRegistry(languageTag) }
    val attributes = remember(languageTag) { RegistryCatalog.taskAttributes(languageTag).filterNot { it.editOnly } }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var draft by rememberSaveable(initialDraft, stateSaver = QuickAddDraftSaver) { mutableStateOf(initialDraft) }
    var openAttribute by rememberSaveable { mutableStateOf<String?>(null) }
    val titleFocus = remember { FocusRequester() }
    val canAdd = draft.title.isNotBlank()
    val submit: () -> Unit = { if (canAdd) onAdd(draft) }
    val toggle: (String) -> Unit = { id -> openAttribute = if (openAttribute == id) null else id }

    var titleFocused by remember { mutableStateOf(false) }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        // The sheet is its own window. The title can take focus only from inside
        // it, and the keyboard opens only after that window has focus. Once, so
        // closing the list picker does not pull focus back to the title.
        val windowFocused = LocalWindowInfo.current.isWindowFocused
        val keyboard = LocalSoftwareKeyboardController.current
        LaunchedEffect(windowFocused) {
            if (windowFocused && !titleFocused) {
                titleFocused = true
                titleFocus.requestFocus()
                keyboard?.show()
            }
        }
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(bottom = 24.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TextButton(onClick = onDismiss) { Text(labels.cancel) }
                Text(
                    text = labels.sheetTitle,
                    style = MaterialTheme.typography.titleMedium,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.weight(1f).padding(horizontal = 8.dp),
                )
                TextButton(onClick = submit, enabled = canAdd) { Text(labels.add) }
            }
            errorMessage?.let {
                Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(horizontal = 16.dp))
            }
            OutlinedTextField(
                value = draft.title,
                onValueChange = { draft = draft.copy(title = it) },
                label = { Text(labels.title) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { submit() }),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp)
                    .focusRequester(titleFocus),
            )
            attributes.forEach { attribute ->
                when (attribute.id) {
                    RegistryTaskAttributeIds.NOTES -> OutlinedTextField(
                        value = draft.notes,
                        onValueChange = { draft = draft.copy(notes = it) },
                        label = { Text(attribute.label) },
                        minLines = 2,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                    )
                    RegistryTaskAttributeIds.WHEN -> {
                        FormValueRow(
                            label = attribute.label,
                            value = draft.whenDay?.let { formatDay(it, languageTag) } ?: labels.noDate,
                            onClick = { toggle(attribute.id) },
                        )
                        if (openAttribute == attribute.id) {
                            TaskDateBoard(
                                attribute = attribute.id,
                                initialDay = draft.whenDay,
                                today = today,
                                languageTag = languageTag,
                                enabled = true,
                                onSelect = { day -> draft = draft.copy(whenDay = day); openAttribute = null },
                                onClear = { draft = draft.copy(whenDay = null); openAttribute = null },
                            )
                        }
                    }
                    RegistryTaskAttributeIds.DEADLINE -> {
                        FormValueRow(
                            label = attribute.label,
                            value = draft.deadline?.let { formatDay(it, languageTag) } ?: labels.noDate,
                            onClick = { toggle(attribute.id) },
                        )
                        if (openAttribute == attribute.id) {
                            TaskDateBoard(
                                attribute = attribute.id,
                                initialDay = draft.deadline,
                                today = today,
                                languageTag = languageTag,
                                enabled = true,
                                onSelect = { day -> draft = draft.copy(deadline = day); openAttribute = null },
                                onClear = { draft = draft.copy(deadline = null); openAttribute = null },
                            )
                        }
                    }
                    RegistryTaskAttributeIds.STAR -> ListItem(
                        headlineContent = { Text(attribute.label) },
                        trailingContent = { Switch(checked = draft.starred, onCheckedChange = null) },
                        modifier = Modifier.fillMaxWidth().toggleable(
                            value = draft.starred,
                            role = Role.Switch,
                            onValueChange = { draft = draft.copy(starred = it) },
                        ),
                    )
                    RegistryTaskAttributeIds.LIST -> FormValueRow(
                        label = attribute.label,
                        value = listTitle(draft.areaId, draft.projectId, areas, projects) ?: labels.inbox,
                        onClick = { openAttribute = attribute.id },
                    )
                    // Paste, reminder and repeat have no draft editor on Android yet.
                    else -> Unit
                }
            }
            onAddAndDo?.let { addAndDo ->
                val title = remember(languageTag) {
                    RegistryCatalog.actionTitle(RegistryActionIds.DO_ADD_AND_DO, languageTag = languageTag).orEmpty()
                }
                TextButton(
                    onClick = { addAndDo(draft) },
                    enabled = canAdd,
                    modifier = Modifier.padding(horizontal = 8.dp),
                ) {
                    DoGlyph(tint = LocalContentColor.current, size = 18.dp)
                    Text(title, modifier = Modifier.padding(start = 8.dp))
                }
            }
        }
    }

    if (openAttribute == RegistryTaskAttributeIds.LIST) {
        TaskListPickerDialog(
            title = attributes.firstOrNull { it.id == RegistryTaskAttributeIds.LIST }?.label.orEmpty(),
            areaId = draft.areaId,
            projectId = draft.projectId,
            areas = areas,
            projects = projects,
            labels = labels,
            onDismiss = { openAttribute = null },
            onPick = { areaId, projectId ->
                draft = draft.copy(areaId = areaId, projectId = projectId)
                openAttribute = null
            },
        )
    }
}

/** Keeps a half-typed task through a rotation. */
private val QuickAddDraftSaver: Saver<QuickAddDraft, Any> = listSaver<QuickAddDraft, Any?>(
    save = {
        listOf(
            it.title, it.notes, it.whenDay, it.deadline, it.starred,
            it.areaId, it.projectId, it.headingId, it.today, it.position, it.useTodayPosition,
        )
    },
    restore = {
        QuickAddDraft(
            title = it[0] as String,
            notes = it[1] as String,
            whenDay = it[2] as String?,
            deadline = it[3] as String?,
            starred = it[4] as Boolean,
            areaId = it[5] as String?,
            projectId = it[6] as String?,
            headingId = it[7] as String?,
            today = it[8] as Boolean,
            position = it[9] as Double?,
            useTodayPosition = it[10] as Boolean,
        )
    },
)

@Composable
internal fun FormValueRow(label: String, value: String, onClick: () -> Unit, enabled: Boolean = true) {
    ListItem(
        headlineContent = { Text(label) },
        trailingContent = { Text(value, color = MaterialTheme.colorScheme.onSurfaceVariant) },
        modifier = Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick),
    )
}

/** The deadline day that alone puts [taskId] in Today, for the When picker's reason line. Null for no task. */
@Composable
internal fun rememberDeadlineReasonDay(graph: AndroidAppGraph, taskId: String?): State<String?> =
    produceState<String?>(null, taskId) {
        value = if (taskId == null) null else withContext(Dispatchers.IO) {
            val now = graph.clock.now()
            val record = graph.taskStore.record(RegistryEntityNames.TASK, taskId) ?: return@withContext null
            val snapshot = runCatching { TaskSnapshot.from(record, ProjectShare.byProject(graph.taskStore)) }.getOrNull()
                ?: return@withContext null
            TaskViewRules.deadlineReasonDay(snapshot, graph.clock.today(now), now)
        }
    }

/** When for a selection: the shared date board in a sheet. [onPick] gets null for Clear. */
@Composable
@OptIn(ExperimentalMaterial3Api::class)
fun TaskWhenSheet(
    today: LocalDate,
    languageTag: String,
    onDismiss: () -> Unit,
    onPick: (String?) -> Unit,
    attribute: String = RegistryTaskAttributeIds.WHEN,
    /** When only: the tasks are all in Today already, so the strip starts at tomorrow. */
    startsTomorrow: Boolean = false,
    /** When only, one task: the deadline day that alone puts it in Today (named as the reason). */
    deadlineReasonDay: String? = null,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    ) {
        Column(modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            // Opened from a list (row menu, selection, Do Later), the board
            // marks no day: the row already shows the date
            // (docs/TASK_ROW_MENU_SPEC.md).
            TaskDateBoard(
                attribute = attribute,
                initialDay = null,
                today = today,
                languageTag = languageTag,
                enabled = true,
                onSelect = onPick,
                onClear = { onPick(null) },
                startsTomorrow = startsTomorrow && attribute == RegistryTaskAttributeIds.WHEN,
                deadlineReasonDay = deadlineReasonDay,
            )
        }
    }
}

/**
 * Picks where tasks live: the Inbox (no area, no project), an area or a
 * project. [onPick] gets (areaId, projectId); at most one is set.
 *
 * [holdMs] above 0 (the Move picker, #1665): a pick runs [onPick] at once, shows the
 * row as selected for [holdMs], then calls [onDismiss]; the caller's [onPick] must not
 * close the dialog. With 0, the caller closes it in [onPick].
 */
@Composable
fun TaskListPickerDialog(
    title: String,
    areaId: String?,
    projectId: String?,
    showsCurrent: Boolean = true,
    /** False when every task is in the Inbox already (#1860). */
    showsInbox: Boolean = true,
    areas: List<TaskHomeNavigationItem>,
    projects: List<TaskHomeNavigationItem>,
    labels: TaskFormLabels,
    onDismiss: () -> Unit,
    onPick: (String?, String?) -> Unit,
    holdMs: Long = 0,
    /** Headings of the current project page; non-empty adds a Sections group at the top. */
    sections: List<ProjectSectionOption> = emptyList(),
    sectionsGroupTitle: String = "",
    noSectionTitle: String = noSectionTitle(),
    onPickSection: ((String?) -> Unit)? = null,
) {
    // The row just picked while the dialog holds; null until a pick.
    var pickedKey by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(pickedKey) {
        if (pickedKey != null) {
            delay(holdMs)
            onDismiss()
        }
    }
    fun isSelected(key: String, current: Boolean) = pickedKey?.let { it == key } ?: current
    fun choosePlace(key: String, pickedArea: String?, pickedProject: String?) {
        if (pickedKey != null) return
        if (holdMs > 0) pickedKey = key
        onPick(pickedArea, pickedProject)
    }
    fun chooseSection(key: String, headingId: String?) {
        if (pickedKey != null) return
        if (holdMs > 0) pickedKey = key
        onPickSection?.invoke(headingId)
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(modifier = Modifier.verticalScroll(rememberScrollState())) {
                if (sections.isNotEmpty() && onPickSection != null) {
                    if (sectionsGroupTitle.isNotEmpty()) ListGroupTitle(sectionsGroupTitle)
                    ListChoice(noSectionTitle, PlaceGlyph.None, selected = isSelected("section:none", false)) {
                        chooseSection("section:none", null)
                    }
                    sections.forEach { section ->
                        val key = "section:${section.id}"
                        ListChoice(section.title, PlaceGlyph.None, selected = isSelected(key, false)) {
                            chooseSection(key, section.id)
                        }
                    }
                }
                if (showsInbox) {
                    ListChoice(
                        labels.inbox,
                        PlaceGlyph.Inbox,
                        selected = isSelected("place:inbox", showsCurrent && areaId == null && projectId == null),
                    ) { choosePlace("place:inbox", null, null) }
                }
                if (areas.isNotEmpty()) {
                    ListGroupTitle(labels.area)
                    areas.forEach { item ->
                        val id = (item.location as? TaskHomeLocation.Area)?.id ?: return@forEach
                        val key = "place:area:$id"
                        ListChoice(
                            item.title.orEmpty(),
                            item.placeGlyph,
                            selected = isSelected(key, projectId == null && areaId == id),
                        ) { choosePlace(key, id, null) }
                    }
                }
                if (projects.isNotEmpty()) {
                    ListGroupTitle(labels.project)
                    projects.forEach { item ->
                        val id = (item.location as? TaskHomeLocation.Project)?.id ?: return@forEach
                        val key = "place:project:$id"
                        ListChoice(
                            item.title.orEmpty(),
                            item.placeGlyph,
                            selected = isSelected(key, projectId == id),
                        ) { choosePlace(key, null, id) }
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(labels.cancel) } },
    )
}

@Composable
private fun ListGroupTitle(title: String) {
    Text(
        text = title,
        style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(top = 12.dp, bottom = 4.dp),
    )
}

@Composable
private fun ListChoice(title: String, glyph: PlaceGlyph?, selected: Boolean, onClick: () -> Unit) {
    Row(
        // Rows sit with no gap, `movePicker.touchTarget` tall: a finger taps here (registry tokens.json, #1665).
        modifier = Modifier.fillMaxWidth().heightIn(min = RegistryMovePicker.TOUCH_TARGET.dp).clickable(onClick = onClick),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = null)
        // The place glyph, as the sidebar draws it (a checklist project: the dashed ring, #1061).
        Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(start = 8.dp).width(22.dp)) {
            if (glyph != null) {
                PlaceGlyphView(glyph = glyph, tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.78f), size = 16.dp)
            }
        }
        Text(title, modifier = Modifier.padding(start = 8.dp))
    }
}

internal fun listTitle(
    areaId: String?,
    projectId: String?,
    areas: List<TaskHomeNavigationItem>,
    projects: List<TaskHomeNavigationItem>,
): String? = when {
    projectId != null -> projects.firstOrNull { (it.location as? TaskHomeLocation.Project)?.id == projectId }?.title
    areaId != null -> areas.firstOrNull { (it.location as? TaskHomeLocation.Area)?.id == areaId }?.title
    else -> null
}

/**
 * Loads ordered areas and active projects for the Place picker (`TaskListPickerDialog`),
 * matching `TaskHomeViewModel`'s canonical `StructureOrder.orderByPosition` ordering.
 */
internal suspend fun loadPlaceNavigationItems(
    taskStore: TaskStore,
): Pair<List<TaskHomeNavigationItem>, List<TaskHomeNavigationItem>> {
    fun JsonValue?.number(): Double? = when (this) {
        is JsonValue.IntegerValue -> value.toDouble()
        is JsonValue.DecimalValue -> value
        else -> null
    }
    val areas = StructureOrder.orderByPosition(
        items = taskStore.records(RegistryEntityNames.AREA)
            .filter { it.deletedAt == null }
            .mapNotNull { record ->
                record.fields[RegistryEntityFields.Area.TITLE].stringValue()?.let { title ->
                    Triple(
                        record.fields[RegistryEntityFields.Area.POSITION].number(),
                        title,
                        TaskHomeNavigationItem(
                            location = TaskHomeLocation.Area(record.id, title),
                            title = title,
                            emoji = record.fields[RegistryEntityFields.Area.EMOJI].stringValue()?.takeIf(String::isNotBlank),
                        ),
                    )
                }
            },
        position = { it.first },
        label = { it.second },
    ).map { it.third }
    val projects = StructureOrder.orderByPosition(
        items = taskStore.records(RegistryEntityNames.PROJECT)
            .filter { it.deletedAt == null }
            .filter {
                val status = it.fields[RegistryEntityFields.Project.STATUS].stringValue()
                status == null || status == RegistryEntityEnums.ProjectStatus.ACTIVE
            }
            .mapNotNull { record ->
                record.fields[RegistryEntityFields.Project.TITLE].stringValue()?.let { title ->
                    Triple(
                        record.fields[RegistryEntityFields.Project.POSITION].number(),
                        title,
                        TaskHomeNavigationItem(
                            location = TaskHomeLocation.Project(record.id, title),
                            title = title,
                            parentAreaId = record.fields[RegistryEntityFields.Project.AREA].stringValue()?.takeIf(String::isNotBlank),
                            share = ProjectShare.of(record),
                            isChecklist = record.fields[RegistryEntityFields.Project.CHECKLIST_MODE].stringValue() != null,
                        ),
                    )
                }
            },
        position = { it.first },
        label = { it.second },
    ).map { it.third }
    return areas to projects
}

/** Registry copy for the Quick Add sheet and the list picker. */
data class TaskFormLabels(
    val sheetTitle: String,
    val add: String,
    val cancel: String,
    val noDate: String,
    val title: String,
    val area: String,
    val project: String,
    val inbox: String,
) {
    companion object {
        fun fromRegistry(languageTag: String): TaskFormLabels {
            val detail = RegistryCatalog.surface(RegistryTaskDetail.ID)
            fun group(name: String, key: String): String {
                val raw = (detail?.fields?.get(name) as? JsonValue.ObjectValue)?.fields?.get(key).stringValue().orEmpty()
                return RegistryCatalog.localizedString(raw, languageTag) ?: raw
            }
            fun field(key: String) = group(FIELDS, key)
            fun control(key: String) = group(CONTROLS, key)
            return TaskFormLabels(
                sheetTitle = RegistryCatalog.actionTitle(RegistryActionIds.APP_NEW_TASK, languageTag = languageTag).orEmpty(),
                add = RegistryCatalog.actionAddTitle(RegistryActionIds.APP_QUICK_ADD, languageTag).orEmpty(),
                cancel = control(RegistryTaskDetail.Controls.CANCEL),
                noDate = control(RegistryTaskDetail.Controls.NO_DATE),
                title = field(RegistryTaskDetail.Fields.TITLE),
                area = field(RegistryTaskDetail.Fields.AREA),
                project = field(RegistryTaskDetail.Fields.PROJECT),
                inbox = RegistryCatalog.destinationTitle(RegistryDestinationIds.INBOX, languageTag).orEmpty(),
            )
        }

        private const val FIELDS = "fields"
        private const val CONTROLS = "controls"
    }
}
