package app.septena.desktop

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.septena.core.CodeBlockSegment
import app.septena.core.CodeBlocks
import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.NotesBase
import app.septena.core.NotesPreviewLine
import app.septena.core.NotesProposal
import app.septena.core.PlaceNotes
import app.septena.core.ProjectChecklistRules
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryEntityMutator
import app.septena.core.SyncRecord
import app.septena.core.TaskMutator
import app.septena.core.TaskRecord
import app.septena.core.TaskStore
import app.septena.core.TaskUndoHistory
import app.septena.core.WireTimestamp
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryCountPhraseIds
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.generated.RegistryTaskDetail
import app.septena.core.longValue
import app.septena.core.stringValue
import app.septena.ui.CheckmarkGlyph
import app.septena.ui.CodeCopyLabels
import app.septena.ui.CopySmallGlyph
import app.septena.ui.FencedCodeBlockCard
import app.septena.ui.FencedCodeBlocksStrip
import app.septena.ui.NotesSmallGlyph
import app.septena.ui.countPhrase

/** Resolved destructive confirmation prompt copy from `registry/surfaces.json` `prompts`. */
internal data class DesktopDeletePrompt(
    val title: String,
    val message: String,
    val confirmTitle: String,
    val cancelTitle: String,
)

/** Area & Project notes helpers backed by [PlaceNotes] and [RegistryEntityMutator]. */
internal object DesktopPlaceNotes {
    /** What empty notes say: what to write, and that agents read it first (`placeNotes`). */
    fun placeholder(isArea: Boolean, languageTag: String): String {
        val fields = RegistryCatalog.surface(RegistrySurfaceIds.PLACE_NOTES)?.fields
        val text = fields?.get(if (isArea) "areaPlaceholder" else "projectPlaceholder") as? JsonValue.ObjectValue
        return placeLocalized(text?.fields?.get("title").stringValue().orEmpty(), languageTag)
    }

    fun previewLineLimit(): Int =
        RegistryCatalog.surface(RegistrySurfaceIds.PLACE_NOTES)
            ?.fields?.get("previewLines")?.longValue()?.toInt()
            ?: 3

    fun readNotes(record: SyncRecord): String = when (record.entity) {
        RegistryEntityNames.AREA -> record.fields[RegistryEntityFields.Area.CONTEXT].stringValue().orEmpty()
        RegistryEntityNames.PROJECT -> record.fields[RegistryEntityFields.Project.NOTES].stringValue().orEmpty()
        else -> ""
    }

    fun readNotes(
        location: DesktopLocation,
        areaRecords: Iterable<SyncRecord>,
        projectRecords: Iterable<SyncRecord>,
    ): String = when (location) {
        is DesktopLocation.Area ->
            areaRecords.firstOrNull { it.id == location.id && it.deletedAt == null }
                ?.fields?.get(RegistryEntityFields.Area.CONTEXT)?.stringValue().orEmpty()
        is DesktopLocation.Project ->
            projectRecords.firstOrNull { it.id == location.id && it.deletedAt == null }
                ?.fields?.get(RegistryEntityFields.Project.NOTES)?.stringValue().orEmpty()
        is DesktopLocation.Section ->
            projectRecords.firstOrNull { it.id == location.projectId && it.deletedAt == null }
                ?.fields?.get(RegistryEntityFields.Project.NOTES)?.stringValue().orEmpty()
        is DesktopLocation.Smart -> ""
    }

    /** Returns preview lines capped at [maxLines] and whether more lines exist. */
    fun preview(raw: String, maxLines: Int = previewLineLimit()): Pair<List<NotesPreviewLine>, Boolean> {
        val lines = PlaceNotes.previewLines(raw)
        if (lines.size <= maxLines) return lines to false
        return lines.take(maxLines) to true
    }

    /** Persists area context or project notes with optimistic base tracking ([NotesBase]). */
    suspend fun saveNotes(
        entityMutator: RegistryEntityMutator,
        location: DesktopLocation,
        notes: String,
        baseNotes: String? = null,
    ): SyncRecord? {
        val (entity, id, field) = when (location) {
            is DesktopLocation.Area -> Triple(RegistryEntityNames.AREA, location.id, RegistryEntityFields.Area.CONTEXT)
            is DesktopLocation.Project -> Triple(RegistryEntityNames.PROJECT, location.id, RegistryEntityFields.Project.NOTES)
            is DesktopLocation.Section -> Triple(RegistryEntityNames.PROJECT, location.projectId, RegistryEntityFields.Project.NOTES)
            is DesktopLocation.Smart -> return null
        }
        val normalized = notes.ifEmpty { null }
        val base = NotesBase(baseNotes?.ifEmpty { null })
        return entityMutator.update(
            entity = entity,
            id = id,
            changes = mapOf(field to JsonValue.stringOrNull(normalized)),
            notesBase = base,
        )
    }

    fun readProposal(record: SyncRecord): NotesProposal? = NotesProposal.of(record)

    /**
     * Accepts the pending notes proposal for [location] in ONE sync write (replaces
     * the brief above `## Log`, preserves any log entries, clears `notesProposal`) and
     * records an undo step when [undoHistory] is supplied (#1024).
     */
    suspend fun acceptProposal(
        store: TaskStore,
        entityMutator: RegistryEntityMutator,
        undoHistory: TaskUndoHistory?,
        location: DesktopLocation,
    ): SyncRecord? {
        val (entity, id, notesField, proposalField) = when (location) {
            is DesktopLocation.Area -> Quad(
                RegistryEntityNames.AREA,
                location.id,
                RegistryEntityFields.Area.CONTEXT,
                RegistryEntityFields.Area.NOTES_PROPOSAL,
            )
            is DesktopLocation.Project -> Quad(
                RegistryEntityNames.PROJECT,
                location.id,
                RegistryEntityFields.Project.NOTES,
                RegistryEntityFields.Project.NOTES_PROPOSAL,
            )
            is DesktopLocation.Section -> Quad(
                RegistryEntityNames.PROJECT,
                location.projectId,
                RegistryEntityFields.Project.NOTES,
                RegistryEntityFields.Project.NOTES_PROPOSAL,
            )
            is DesktopLocation.Smart -> return null
        }
        val before = store.record(entity, id) ?: return null
        val proposal = NotesProposal.of(before) ?: return null
        val merged = PlaceNotes.replacingBrief(before.fields[notesField].stringValue(), proposal.body)
        val after = entityMutator.update(
            entity = entity,
            id = id,
            changes = linkedMapOf(
                notesField to JsonValue.stringOrNull(merged.ifEmpty { null }),
                proposalField to JsonValue.Null,
            ),
        ) ?: return null
        undoHistory?.recordEntityEdit(before, after)
        return after
    }

    /** Clears the pending notes proposal for [location] and records an undo step (#1024). */
    suspend fun rejectProposal(
        store: TaskStore,
        entityMutator: RegistryEntityMutator,
        undoHistory: TaskUndoHistory?,
        location: DesktopLocation,
    ): SyncRecord? {
        val (entity, id, proposalField) = when (location) {
            is DesktopLocation.Area -> Triple(
                RegistryEntityNames.AREA,
                location.id,
                RegistryEntityFields.Area.NOTES_PROPOSAL,
            )
            is DesktopLocation.Project -> Triple(
                RegistryEntityNames.PROJECT,
                location.id,
                RegistryEntityFields.Project.NOTES_PROPOSAL,
            )
            is DesktopLocation.Section -> Triple(
                RegistryEntityNames.PROJECT,
                location.projectId,
                RegistryEntityFields.Project.NOTES_PROPOSAL,
            )
            is DesktopLocation.Smart -> return null
        }
        val before = store.record(entity, id) ?: return null
        if (NotesProposal.of(before) == null) return null
        val after = entityMutator.update(
            entity = entity,
            id = id,
            changes = mapOf(proposalField to JsonValue.Null),
        ) ?: return null
        undoHistory?.recordEntityEdit(before, after)
        return after
    }

    private data class Quad(
        val entity: String,
        val id: String,
        val notesField: String,
        val proposalField: String,
    )
}

/**
 * Project-as-Checklist helpers (`ProjectChecklistRules`, `TaskMutator.toggleProjectChecklist`,
 * and "Use as Checklist" / "New Checklist" creation for #896).
 */
internal object DesktopProjectChecklist {
    fun isChecklist(project: SyncRecord): Boolean =
        project.deletedAt == null && project.fields[RegistryEntityFields.Project.CHECKLIST_MODE].stringValue() != null

    /** Converts a project to Checklist mode (`checklistMode = plain`), keeping id, title, sections, and tasks. */
    suspend fun useAsChecklist(
        entityMutator: RegistryEntityMutator,
        projectId: String,
        mode: String = RegistryEntityEnums.ChecklistMode.PLAIN,
    ): SyncRecord? = entityMutator.update(
        entity = RegistryEntityNames.PROJECT,
        id = projectId,
        changes = mapOf(RegistryEntityFields.Project.CHECKLIST_MODE to JsonValue.StringValue(mode)),
    )

    /** Toggles [projectId] between Checklist (`plain`) and regular Project (`null`). */
    suspend fun toggleProjectChecklistMode(
        store: TaskStore,
        entityMutator: RegistryEntityMutator,
        projectId: String,
    ): SyncRecord? {
        val existing = store.record(RegistryEntityNames.PROJECT, projectId) ?: return null
        if (existing.deletedAt != null) return null
        val nextMode = if (isChecklist(existing)) null else RegistryEntityEnums.ChecklistMode.PLAIN
        return entityMutator.update(
            entity = RegistryEntityNames.PROJECT,
            id = projectId,
            changes = mapOf(RegistryEntityFields.Project.CHECKLIST_MODE to JsonValue.stringOrNull(nextMode)),
        )
    }

    /** Creates a regular project (`checklistMode = null`) or a Checklist (`checklistMode = plain`). */
    suspend fun createProjectOrChecklist(
        store: TaskStore,
        entityMutator: RegistryEntityMutator,
        clock: DayClock,
        title: String,
        areaId: String? = null,
        checklistMode: String? = null,
    ): SyncRecord {
        val trimmed = title.trim()
        require(trimmed.isNotEmpty()) { "Project title must not be blank" }
        val position = store.records(RegistryEntityNames.PROJECT).count {
            it.deletedAt == null &&
                it.fields[RegistryEntityFields.Project.STATUS].stringValue() == RegistryEntityEnums.ProjectStatus.ACTIVE &&
                it.fields[RegistryEntityFields.Project.AREA].stringValue() == areaId
        }.toLong()
        val fields = buildMap {
            put(RegistryEntityFields.Project.TITLE, JsonValue.StringValue(trimmed))
            put(RegistryEntityFields.Project.STATUS, JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.ACTIVE))
            put(RegistryEntityFields.Project.CREATED, JsonValue.StringValue(clock.today(clock.now()).toString()))
            put(RegistryEntityFields.Project.POSITION, JsonValue.IntegerValue(position))
            areaId?.let { put(RegistryEntityFields.Project.AREA, JsonValue.StringValue(it)) }
            checklistMode?.let { put(RegistryEntityFields.Project.CHECKLIST_MODE, JsonValue.StringValue(it)) }
        }
        return entityMutator.create(RegistryEntityNames.PROJECT, fields)
    }

    /** Checks or unchecks one Checklist project row using [TaskMutator.toggleProjectChecklist]. */
    suspend fun toggleItem(mutator: TaskMutator, taskId: String): TaskRecord? =
        mutator.toggleProjectChecklist(taskId)

    /** Computes the core Checklist layout for a project's task & heading records. */
    fun layout(projectRows: List<SyncRecord>, query: String = ""): ProjectChecklistRules.Layout =
        ProjectChecklistRules.layout(projectRows, query)
}

/**
 * Place context actions (Rename, Move Project to Area, Mark Done, Cancel Project, Delete Area/Project/Section)
 * and registry-driven confirmation prompt resolvers.
 */
internal object DesktopPlaceActions {
    suspend fun renamePlace(
        entityMutator: RegistryEntityMutator,
        taskMutator: TaskMutator,
        location: DesktopLocation,
        title: String,
    ): Boolean {
        val trimmed = title.trim()
        if (trimmed.isEmpty()) return false
        return when (location) {
            is DesktopLocation.Area -> entityMutator.update(
                RegistryEntityNames.AREA,
                location.id,
                mapOf(RegistryEntityFields.Area.TITLE to JsonValue.StringValue(trimmed)),
            ) != null
            is DesktopLocation.Project -> entityMutator.update(
                RegistryEntityNames.PROJECT,
                location.id,
                mapOf(RegistryEntityFields.Project.TITLE to JsonValue.StringValue(trimmed)),
            ) != null
            is DesktopLocation.Section -> taskMutator.rename(location.id, trimmed) != null
            is DesktopLocation.Smart -> false
        }
    }

    suspend fun moveProjectToArea(
        entityMutator: RegistryEntityMutator,
        projectId: String,
        areaId: String?,
    ): SyncRecord? = entityMutator.update(
        RegistryEntityNames.PROJECT,
        projectId,
        mapOf(RegistryEntityFields.Project.AREA to JsonValue.stringOrNull(areaId)),
    )

    /** Marks a project Done (`PROJECT_MARK_DONE`). */
    suspend fun markProjectDone(
        entityMutator: RegistryEntityMutator,
        clock: DayClock,
        projectId: String,
    ): SyncRecord? = entityMutator.update(
        RegistryEntityNames.PROJECT,
        projectId,
        linkedMapOf(
            RegistryEntityFields.Project.STATUS to JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.DONE),
            RegistryEntityFields.Project.COMPLETED_AT to JsonValue.StringValue(WireTimestamp.format(clock.now())),
        ),
    )

    /** Cancels a project (`PROJECT_CANCEL`). */
    suspend fun cancelProject(
        entityMutator: RegistryEntityMutator,
        clock: DayClock,
        projectId: String,
    ): SyncRecord? = entityMutator.update(
        RegistryEntityNames.PROJECT,
        projectId,
        linkedMapOf(
            RegistryEntityFields.Project.STATUS to JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.CANCELLED),
            RegistryEntityFields.Project.COMPLETED_AT to JsonValue.StringValue(WireTimestamp.format(clock.now())),
        ),
    )

    suspend fun deleteArea(entityMutator: RegistryEntityMutator, areaId: String): SyncRecord? =
        entityMutator.delete(RegistryEntityNames.AREA, areaId)

    suspend fun deleteProject(entityMutator: RegistryEntityMutator, projectId: String): SyncRecord? =
        entityMutator.delete(RegistryEntityNames.PROJECT, projectId)

    suspend fun deleteSection(taskMutator: TaskMutator, sectionId: String): TaskRecord? =
        taskMutator.delete(sectionId)

    /** Resolves `RegistryPromptIds.DELETE_AREA` using the area's name, project count, and task count. */
    fun deleteAreaPrompt(
        name: String,
        projectCount: Int,
        taskCount: Int,
        languageTag: String = "en",
    ): DesktopDeletePrompt {
        val counts = mapOf("projects" to projectCount, "tasks" to taskCount)
        val prompt = resolveVariantDeletePrompt(RegistryPromptIds.DELETE_AREA, name, counts, languageTag)
        val projectPhrase = countPhrase(RegistryCountPhraseIds.PROJECTS, projectCount, languageTag)
        val taskPhrase = countPhrase(RegistryCountPhraseIds.TASKS, taskCount, languageTag)
        return prompt.copy(
            title = prompt.title
                .replace("{projectPhrase}", projectPhrase)
                .replace("{taskPhrase}", taskPhrase),
        )
    }

    /** Resolves `RegistryPromptIds.DELETE_PROJECT` using the project's name and open/total task count. */
    fun deleteProjectPrompt(
        name: String,
        taskCount: Int,
        languageTag: String = "en",
    ): DesktopDeletePrompt {
        val counts = mapOf("tasks" to taskCount)
        val prompt = resolveVariantDeletePrompt(RegistryPromptIds.DELETE_PROJECT, name, counts, languageTag)
        val taskPhrase = countPhrase(RegistryCountPhraseIds.TASKS, taskCount, languageTag)
        return prompt.copy(title = prompt.title.replace("{taskPhrase}", taskPhrase))
    }

    /** Resolves `RegistryPromptIds.DELETE_SECTION`. */
    fun deleteSectionPrompt(languageTag: String = "en"): DesktopDeletePrompt {
        val fields = RegistryCatalog.surface(RegistryPromptIds.DELETE_SECTION)?.fields.orEmpty()
        return DesktopDeletePrompt(
            title = placeLocalized(fields["title"].stringValue(), languageTag),
            message = placeLocalized(fields["message"].stringValue(), languageTag),
            confirmTitle = placeLocalized(fields["confirmTitle"].stringValue(), languageTag),
            cancelTitle = promptsCancelTitle(languageTag),
        )
    }

    private fun resolveVariantDeletePrompt(
        promptId: String,
        name: String,
        counts: Map<String, Int>,
        languageTag: String,
    ): DesktopDeletePrompt {
        val fields = RegistryCatalog.surface(promptId)?.fields.orEmpty()
        val untitled = placeLocalized(fields["untitledName"].stringValue(), languageTag)
        val displayName = name.trim().ifEmpty { untitled }
        val variants = (fields["variants"] as? JsonValue.ArrayValue)?.values.orEmpty()
            .mapNotNull { it as? JsonValue.ObjectValue }
        val matched = variants.firstOrNull { variant ->
            val conditions = (variant.fields["when"] as? JsonValue.ObjectValue)?.fields ?: return@firstOrNull true
            conditions.all { (key, expected) -> counts[key] == expected.longValue()?.toInt() }
        } ?: variants.lastOrNull()
        val rawTitle = (matched?.fields?.get("l10nKeys") as? JsonValue.ObjectValue)
            ?.fields?.get("title")?.stringValue()
            ?: matched?.fields?.get("title")?.stringValue()
        val title = placeLocalized(rawTitle, languageTag).replace("{name}", displayName)
        val message = placeLocalized(matched?.fields?.get("message")?.stringValue(), languageTag)
        val confirmTitle = placeLocalized(fields["confirmTitle"].stringValue(), languageTag)
        return DesktopDeletePrompt(
            title = title,
            message = message,
            confirmTitle = confirmTitle,
            cancelTitle = promptsCancelTitle(languageTag),
        )
    }
}

/**
 * Header card displaying Area or Project notes via [PlaceNotes] with Show more / Show less and Edit.
 */
@Composable
internal fun DesktopPlaceNotesCard(
    notes: String,
    isArea: Boolean,
    languageTag: String,
    enabled: Boolean = true,
    onEditClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val hasFenced = remember(notes) { CodeBlocks.hasFencedBlocks(notes) }
    val inlineCodes = remember(notes) { CodeBlocks.uniqueInlineCodes(notes) }
    val lines = remember(notes) { PlaceNotes.previewLines(notes) }
    val limit = remember { DesktopPlaceNotes.previewLineLimit() }
    var expanded by remember(notes) { mutableStateOf(false) }
    var inlineMenuOpen by remember(notes) { mutableStateOf(false) }
    val shown = if (expanded || lines.size <= limit) lines else lines.take(limit)
    val canExpand = !hasFenced && lines.size > limit
    val headerLabel = remember(isArea, languageTag) {
        placeLocalized(if (isArea) "Area notes" else "Project notes and agent brief", languageTag)
    }
    val placeholder = remember(isArea, languageTag) { DesktopPlaceNotes.placeholder(isArea, languageTag) }
    val showToggleLabel = remember(expanded, languageTag) {
        val surface = RegistryCatalog.surface(RegistrySurfaceIds.PLACE_NOTES)?.fields
        val key = if (expanded) "showLess" else "showMore"
        val raw = (surface?.get(key) as? JsonValue.ObjectValue)?.fields?.get("title")?.stringValue().orEmpty()
        placeLocalized(raw, languageTag)
    }

    Box(modifier = modifier.fillMaxWidth()) {
        Surface(
            shape = RoundedCornerShape(12.dp),
            tonalElevation = 1.dp,
            modifier = Modifier
                .fillMaxWidth()
                .clickable(enabled = enabled, onClick = onEditClick)
                .then(
                    if (inlineCodes.isNotEmpty()) {
                        Modifier.pointerInput(notes) {
                            awaitPointerEventScope {
                                while (true) {
                                    val event = awaitPointerEvent()
                                    if (event.type == PointerEventType.Press && event.buttons.isSecondaryPressed) {
                                        inlineMenuOpen = true
                                    }
                                }
                            }
                        }
                    } else {
                        Modifier
                    },
                ),
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    NotesSmallGlyph(tint = MaterialTheme.colorScheme.onSurfaceVariant, size = 14.dp)
                    Text(
                        text = headerLabel,
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.weight(1f),
                    )
                    if (canExpand) {
                        TextButton(onClick = { expanded = !expanded }) {
                            Text(showToggleLabel)
                        }
                    }
                }
                if (hasFenced) {
                    val segments = remember(notes) { CodeBlocks.parseBlocks(notes) }
                    segments.forEach { segment ->
                        when (segment) {
                            is CodeBlockSegment.Fenced -> FencedCodeBlockCard(
                                block = segment.block,
                                languageTag = languageTag,
                                onCopy = { DesktopAwtActions.copyToClipboard(it) },
                            )
                            is CodeBlockSegment.Text -> PlaceNotes.previewLines(segment.text).forEach { line ->
                                PlaceNotesPreviewLineRow(line)
                            }
                        }
                    }
                } else if (shown.isEmpty()) {
                    Text(
                        text = placeholder,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    shown.forEach { line ->
                        PlaceNotesPreviewLineRow(line)
                    }
                }
            }
        }
        if (inlineCodes.isNotEmpty()) {
            DropdownMenu(expanded = inlineMenuOpen, onDismissRequest = { inlineMenuOpen = false }) {
                inlineCodes.forEach { code ->
                    DropdownMenuItem(
                        text = { Text(CodeCopyLabels.inlineMenuTitle(code, inlineCodes.size, languageTag)) },
                        leadingIcon = { CopySmallGlyph(tint = MaterialTheme.colorScheme.onSurfaceVariant, size = 14.dp) },
                        onClick = {
                            inlineMenuOpen = false
                            DesktopAwtActions.copyToClipboard(code)
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun PlaceNotesPreviewLineRow(line: NotesPreviewLine) {
    when (line) {
        is NotesPreviewLine.Blank -> Spacer(Modifier.padding(vertical = 2.dp))
        is NotesPreviewLine.Heading -> Text(
            text = line.text,
            style = if (line.level <= 2) MaterialTheme.typography.titleSmall else MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.SemiBold,
        )
        is NotesPreviewLine.Item -> Row(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.padding(start = (line.depth * 14).dp),
        ) {
            Text(
                text = line.marker,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                text = line.text,
                style = MaterialTheme.typography.bodySmall,
            )
        }
        is NotesPreviewLine.Quote -> Text(
            text = line.text,
            style = MaterialTheme.typography.bodySmall,
            fontStyle = FontStyle.Italic,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(start = 10.dp),
        )
        is NotesPreviewLine.Body -> Text(
            text = line.text,
            style = MaterialTheme.typography.bodySmall,
        )
    }
}

/** Dialog to edit Area context or Project notes (`RegistryActionIds.PLACE_SAVE_NOTES`). */
@Composable
internal fun DesktopPlaceNotesDialog(
    initialNotes: String,
    isArea: Boolean,
    languageTag: String,
    busy: Boolean = false,
    error: String? = null,
    onDismiss: () -> Unit,
    onSave: (String) -> Unit,
) {
    var draft by remember(initialNotes) { mutableStateOf(initialNotes) }
    val title = remember(isArea, languageTag) {
        placeLocalized(if (isArea) "Area notes" else "Project notes and agent brief", languageTag)
    }
    val placeholder = remember(isArea, languageTag) { DesktopPlaceNotes.placeholder(isArea, languageTag) }
    val saveLabel = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.PLACE_SAVE_NOTES, languageTag = languageTag).orEmpty()
    }
    val cancelLabel = remember(languageTag) { promptsCancelTitle(languageTag) }

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = draft,
                    onValueChange = { draft = it },
                    enabled = !busy,
                    minLines = 5,
                    maxLines = 12,
                    placeholder = { Text(placeholder) },
                    modifier = Modifier.fillMaxWidth(),
                )
                FencedCodeBlocksStrip(
                    text = draft,
                    languageTag = languageTag,
                    onCopy = { DesktopAwtActions.copyToClipboard(it) },
                )
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            Button(enabled = !busy && draft != initialNotes, onClick = { onSave(draft) }) {
                Text(saveLabel)
            }
        },
        dismissButton = {
            TextButton(enabled = !busy, onClick = onDismiss) {
                Text(cancelLabel)
            }
        },
    )
}

/**
 * New Project / New Checklist creation dialog (#896) letting the user choose between
 * regular Project (`checklistMode = null`) and Checklist (`checklistMode = plain`) and pick an Area.
 */
@Composable
internal fun DesktopNewProjectDialog(
    areas: List<DesktopPlace>,
    initialAreaId: String?,
    languageTag: String,
    busy: Boolean = false,
    initialChecklistMode: String? = null,
    onDismiss: () -> Unit,
    onCreate: (title: String, areaId: String?, checklistMode: String?) -> Unit,
) {
    val promptFields = remember { RegistryCatalog.surface(RegistryPromptIds.NEW_PROJECT)?.fields.orEmpty() }
    val dialogTitle = remember(languageTag) { placeLocalized(promptFields["title"].stringValue(), languageTag) }
    val namePlaceholder = remember(languageTag) { placeLocalized(promptFields["placeholder"].stringValue(), languageTag) }
    val confirmTitle = remember(languageTag) { placeLocalized(promptFields["confirmTitle"].stringValue(), languageTag) }
    val cancelTitle = remember(languageTag) { promptsCancelTitle(languageTag) }
    val projectTypeLabel = remember(languageTag) { checklistSurfaceCopy("projectType", languageTag) }
    val noAreaLabel = remember(languageTag) { taskDetailControl("noArea", languageTag) }

    var title by remember { mutableStateOf("") }
    var selectedAreaId by remember(initialAreaId) { mutableStateOf(initialAreaId) }
    var checklistMode by remember(initialChecklistMode) { mutableStateOf(initialChecklistMode) }
    var typeMenuOpen by remember { mutableStateOf(false) }
    var areaMenuOpen by remember { mutableStateOf(false) }
    val modes = listOf(null to "project", RegistryEntityEnums.ChecklistMode.PLAIN to "checklist")

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(dialogTitle) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    enabled = !busy,
                    singleLine = true,
                    label = { Text(namePlaceholder) },
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = projectTypeLabel,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.weight(1f),
                    )
                    Box {
                        val currentKey = modes.firstOrNull { it.first == checklistMode }?.second ?: "project"
                        OutlinedButton(enabled = !busy, onClick = { typeMenuOpen = true }) {
                            Text(checklistSurfaceCopy(currentKey, languageTag))
                        }
                        DropdownMenu(expanded = typeMenuOpen, onDismissRequest = { typeMenuOpen = false }) {
                            modes.forEach { (mode, key) ->
                                DropdownMenuItem(
                                    text = { Text(checklistSurfaceCopy(key, languageTag)) },
                                    trailingIcon = if (mode == checklistMode) {
                                        { CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp) }
                                    } else null,
                                    onClick = {
                                        checklistMode = mode
                                        typeMenuOpen = false
                                    },
                                )
                            }
                        }
                    }
                }
                if (areas.isNotEmpty()) {
                    val selectedAreaTitle = areas.firstOrNull {
                        (it.location as? DesktopLocation.Area)?.id == selectedAreaId
                    }?.title ?: noAreaLabel
                    Box {
                        OutlinedButton(enabled = !busy, onClick = { areaMenuOpen = true }) {
                            Text(selectedAreaTitle, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        DropdownMenu(expanded = areaMenuOpen, onDismissRequest = { areaMenuOpen = false }) {
                            DropdownMenuItem(
                                text = { Text(noAreaLabel) },
                                trailingIcon = if (selectedAreaId == null) {
                                    { CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp) }
                                } else null,
                                onClick = {
                                    selectedAreaId = null
                                    areaMenuOpen = false
                                },
                            )
                            areas.forEach { area ->
                                val id = (area.location as? DesktopLocation.Area)?.id ?: return@forEach
                                DropdownMenuItem(
                                    text = { Text(area.title) },
                                    trailingIcon = if (selectedAreaId == id) {
                                        { CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp) }
                                    } else null,
                                    onClick = {
                                        selectedAreaId = id
                                        areaMenuOpen = false
                                    },
                                )
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                enabled = !busy && title.isNotBlank(),
                onClick = { onCreate(title.trim(), selectedAreaId, checklistMode) },
            ) {
                Text(confirmTitle)
            }
        },
        dismissButton = {
            TextButton(enabled = !busy, onClick = onDismiss) {
                Text(cancelTitle)
            }
        },
    )
}

/** Confirmation dialog for deleting an Area, Project, or Section. */
@Composable
internal fun DesktopDeletePlaceDialog(
    prompt: DesktopDeletePrompt,
    busy: Boolean = false,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(prompt.title) },
        text = if (prompt.message.isNotBlank()) ({ Text(prompt.message) }) else null,
        confirmButton = {
            Button(
                enabled = !busy,
                colors = ButtonDefaults.buttonColors(
                    containerColor = MaterialTheme.colorScheme.error,
                    contentColor = MaterialTheme.colorScheme.onError,
                ),
                onClick = onConfirm,
            ) {
                Text(prompt.confirmTitle)
            }
        },
        dismissButton = {
            TextButton(enabled = !busy, onClick = onDismiss) {
                Text(prompt.cancelTitle)
            }
        },
    )
}

/** Picker dialog for moving a project to an Area (or removing it from its Area). */
@Composable
internal fun DesktopMoveProjectToAreaDialog(
    areas: List<DesktopPlace>,
    currentAreaId: String?,
    languageTag: String,
    busy: Boolean = false,
    onDismiss: () -> Unit,
    onPick: (String?) -> Unit,
) {
    val title = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.PROJECT_MOVE, "shortTitle", languageTag)
            ?: RegistryCatalog.actionTitle(RegistryActionIds.PROJECT_MOVE, languageTag = languageTag).orEmpty()
    }
    val noAreaLabel = remember(languageTag) { taskDetailControl("noArea", languageTag) }
    val cancelLabel = remember(languageTag) { promptsCancelTitle(languageTag) }

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(title) },
        text = {
            Column(
                modifier = Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState()),
            ) {
                ListItem(
                    headlineContent = { Text(noAreaLabel) },
                    trailingContent = if (currentAreaId == null) {
                        { CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp) }
                    } else null,
                    modifier = Modifier.clickable(enabled = !busy) { onPick(null) },
                )
                areas.forEach { area ->
                    val id = (area.location as? DesktopLocation.Area)?.id ?: return@forEach
                    ListItem(
                        headlineContent = { Text(area.title) },
                        trailingContent = if (currentAreaId == id) {
                            { CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp) }
                        } else null,
                        modifier = Modifier.clickable(enabled = !busy) { onPick(id) },
                    )
                }
            }
        },
        confirmButton = {},
        dismissButton = {
            TextButton(enabled = !busy, onClick = onDismiss) { Text(cancelLabel) }
        },
    )
}

/**
 * Context dropdown menu for an Area, Project, or Section with registry-localized labels.
 */
@Composable
internal fun DesktopPlaceContextMenu(
    expanded: Boolean,
    location: DesktopLocation,
    isChecklist: Boolean,
    languageTag: String,
    onDismissRequest: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
    isShared: Boolean = false,
    onNewProjectInArea: (() -> Unit)? = null,
    onMoveProject: (() -> Unit)? = null,
    onShareProject: (() -> Unit)? = null,
    onUseAsChecklist: (() -> Unit)? = null,
    onMarkProjectDone: (() -> Unit)? = null,
    onCancelProject: (() -> Unit)? = null,
) {
    fun action(id: String) = RegistryCatalog.actionTitle(id, languageTag = languageTag).orEmpty()

    DropdownMenu(expanded = expanded, onDismissRequest = onDismissRequest) {
        when (location) {
            is DesktopLocation.Area -> {
                if (onNewProjectInArea != null) {
                    DropdownMenuItem(
                        text = { Text(action(RegistryActionIds.AREA_NEW_PROJECT)) },
                        onClick = { onDismissRequest(); onNewProjectInArea() },
                    )
                }
                DropdownMenuItem(
                    text = { Text(action(RegistryActionIds.AREA_RENAME)) },
                    onClick = { onDismissRequest(); onRename() },
                )
                HorizontalDivider()
                DropdownMenuItem(
                    text = { Text(action(RegistryActionIds.AREA_DELETE), color = MaterialTheme.colorScheme.error) },
                    onClick = { onDismissRequest(); onDelete() },
                )
            }
            is DesktopLocation.Project -> {
                DropdownMenuItem(
                    text = { Text(action(RegistryActionIds.PROJECT_RENAME)) },
                    onClick = { onDismissRequest(); onRename() },
                )
                if (onMoveProject != null) {
                    DropdownMenuItem(
                        text = { Text(action(RegistryActionIds.PROJECT_MOVE)) },
                        onClick = { onDismissRequest(); onMoveProject() },
                    )
                }
                if (onShareProject != null) {
                    DropdownMenuItem(
                        text = { Text(action(RegistryActionIds.PROJECT_SHARE)) },
                        onClick = { onDismissRequest(); onShareProject() },
                    )
                }
                if (!isChecklist && onUseAsChecklist != null) {
                    DropdownMenuItem(
                        text = { Text(action(RegistryActionIds.PROJECT_USE_AS_CHECKLIST)) },
                        onClick = { onDismissRequest(); onUseAsChecklist() },
                    )
                }
                if (onMarkProjectDone != null || onCancelProject != null) {
                    HorizontalDivider()
                }
                if (onMarkProjectDone != null) {
                    DropdownMenuItem(
                        text = { Text(action(RegistryActionIds.PROJECT_MARK_DONE)) },
                        onClick = { onDismissRequest(); onMarkProjectDone() },
                    )
                }
                if (onCancelProject != null) {
                    DropdownMenuItem(
                        text = { Text(action(RegistryActionIds.PROJECT_CANCEL)) },
                        onClick = { onDismissRequest(); onCancelProject() },
                    )
                }
                if (!isShared) {
                    HorizontalDivider()
                    DropdownMenuItem(
                        text = { Text(action(RegistryActionIds.PROJECT_DELETE), color = MaterialTheme.colorScheme.error) },
                        onClick = { onDismissRequest(); onDelete() },
                    )
                }
            }
            is DesktopLocation.Section -> {
                DropdownMenuItem(
                    text = { Text(action(RegistryActionIds.SECTION_RENAME)) },
                    onClick = { onDismissRequest(); onRename() },
                )
                HorizontalDivider()
                DropdownMenuItem(
                    text = { Text(action(RegistryActionIds.SECTION_DELETE), color = MaterialTheme.colorScheme.error) },
                    onClick = { onDismissRequest(); onDelete() },
                )
            }
            is DesktopLocation.Smart -> Unit
        }
    }
}

private fun placeLocalized(raw: String?, languageTag: String): String =
    raw?.let { RegistryCatalog.localizedString(it, languageTag) ?: it }.orEmpty()

private fun promptsCancelTitle(languageTag: String): String {
    val prompts = RegistryCatalog.document("surfaces").fields["prompts"] as? JsonValue.ObjectValue
    return placeLocalized(prompts?.fields?.get("cancelTitle")?.stringValue(), languageTag)
}

private fun checklistSurfaceCopy(key: String, languageTag: String): String {
    val raw = RegistryCatalog.surface(RegistrySurfaceIds.CHECKLIST_PROJECTS)?.fields?.get(key)?.stringValue()
    return placeLocalized(raw, languageTag)
}

private fun taskDetailControl(key: String, languageTag: String): String {
    val detail = RegistryCatalog.surface(RegistryTaskDetail.ID)?.fields
    val controls = detail?.get("controls") as? JsonValue.ObjectValue
    val fields = detail?.get("fields") as? JsonValue.ObjectValue
    val raw = controls?.fields?.get(key)?.stringValue() ?: fields?.fields?.get(key)?.stringValue()
    return placeLocalized(raw, languageTag)
}
