package app.septena.android.ui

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
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TriStateCheckbox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.core.JsonValue
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityLimits
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.stringValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The tag picker for several tasks (iOS `TagPickerSheet(taskIDs:)`, #1120). A tag on every task
 * shows checked, on some tasks mixed. A tap on a checked tag removes it from every task; a tap on
 * any other tag adds it to every task. Each tap is one undo step.
 */
@Composable
internal fun SelectionTagsDialog(
    graph: AndroidAppGraph,
    taskIds: Set<String>,
    title: String,
    doneTitle: String,
    languageTag: String,
    onSetTag: (tagId: String, assign: Boolean) -> Unit,
    onCreateTag: (name: String) -> Unit,
    onDismiss: () -> Unit,
) {
    val labels = remember(languageTag) { taskTagPickerLabels(languageTag) }
    val dataVersion by graph.sync.dataVersion.collectAsStateWithLifecycle()
    var tags by remember { mutableStateOf<List<TagLine>>(emptyList()) }
    // How many of the tasks carry each tag.
    var counts by remember { mutableStateOf<Map<String, Int>>(emptyMap()) }
    var taskCount by remember { mutableStateOf(0) }
    var filter by remember { mutableStateOf("") }
    LaunchedEffect(taskIds, dataVersion) {
        val loaded = withContext(Dispatchers.IO) {
            val lines = loadTagLines(graph)
            val sets = taskIds.mapNotNull { id ->
                graph.taskStore.record(RegistryEntityNames.TASK, id)?.let { record ->
                    (record.fields[RegistryEntityFields.Task.TAGS] as? JsonValue.ArrayValue)
                        ?.values?.mapNotNull { it.stringValue() }.orEmpty().toSet()
                }
            }
            Triple(lines, sets.flatten().groupingBy { it }.eachCount(), sets.size)
        }
        tags = loaded.first
        counts = loaded.second
        taskCount = loaded.third
    }
    val query = filter.trim()
    val shown = tags.filter { it.name.contains(query, ignoreCase = true) }
    val exactMatch = tags.any { it.name.equals(query, ignoreCase = true) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                OutlinedTextField(
                    value = filter,
                    onValueChange = { filter = it.take(RegistryEntityLimits.TAG_NAME_MAX.toInt()) },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    label = { Text(labels.filterPlaceholder) },
                )
                if (tags.isEmpty() && query.isEmpty()) {
                    Text(labels.emptyTitle, style = MaterialTheme.typography.bodyMedium)
                    Text(
                        labels.emptyDetail,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Column(modifier = Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState())) {
                    shown.forEach { tag ->
                        val count = counts[tag.id] ?: 0
                        val state = when {
                            taskCount > 0 && count >= taskCount -> ToggleableState.On
                            count > 0 -> ToggleableState.Indeterminate
                            else -> ToggleableState.Off
                        }
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    val assign = state != ToggleableState.On
                                    // Show the tap at once; the reload after the write confirms it.
                                    counts = counts + (tag.id to if (assign) taskCount else 0)
                                    onSetTag(tag.id, assign)
                                }
                                .padding(vertical = 2.dp),
                        ) {
                            TriStateCheckbox(state = state, onClick = null)
                            Text(tag.name, modifier = Modifier.padding(start = 8.dp))
                        }
                    }
                }
                if (query.isNotEmpty() && !exactMatch) {
                    TextButton(
                        onClick = {
                            onCreateTag(query)
                            filter = ""
                        },
                        modifier = Modifier.align(Alignment.End),
                    ) { Text(labels.addTitle) }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(doneTitle) } },
    )
}
