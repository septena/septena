package app.septena.desktop

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.material3.TextButton
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.septena.core.AgentAccessCopy
import app.septena.transport.AgentActivityEntry
import app.septena.transport.AgentConnection
import app.septena.transport.SeptenaAccessClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** One area an agent's lists can hold: its id and title, in sidebar order. */
internal data class DesktopAgentArea(val id: String, val title: String)

private val activityTime: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")

/**
 * Access, Lists and Activity for one agent (ADR 0096, `docs/AGENT_PERMISSIONS_SPEC.md`).
 * The backend enforces every rule; this panel renders `registry/agent-access.json`
 * and sends the person's choice. [onChange] runs one write and reloads the access list.
 */
@Composable
internal fun DesktopAgentAccessPanel(
    agent: AgentConnection,
    client: SeptenaAccessClient,
    areas: List<DesktopAgentArea>,
    languageTag: String,
    allAgentsPaused: Boolean = false,
    onChange: (suspend () -> Unit) -> Unit,
) {
    val copy = remember(languageTag) { AgentAccessCopy.load(languageTag) }
    val level = agent.level ?: copy.defaultLevel
    val states = agent.access?.states.orEmpty()
    val chosenAreas = agent.access?.areas
    var activity by remember(agent.id) { mutableStateOf<List<AgentActivityEntry>?>(null) }
    // The line after an Undo: undone, or changed since (ADR 0097).
    var undoNote by remember(agent.id) { mutableStateOf<String?>(null) }
    var undoing by remember(agent.id) { mutableStateOf(false) }
    var activityLoads by remember(agent.id) { mutableStateOf(0) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(agent.id, activityLoads) {
        activity = try {
            withContext(Dispatchers.IO) { client.agentActivity(agent.id) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            emptyList()
        }
    }

    // The server writes the old values as the person; sync brings them to this
    // device like any other change, and the list reloads.
    fun undo(rev: Long) {
        if (undoing) return
        undoing = true
        undoNote = null
        scope.launch {
            undoNote = try {
                if (withContext(Dispatchers.IO) { client.undoAgentChange(agent.id, rev) }) copy.activityUndone else copy.activityChanged
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                failure.message ?: failure.toString()
            }
            undoing = false
            activityLoads++
        }
    }

    Column(
        modifier = Modifier.fillMaxWidth().padding(start = 12.dp, top = 4.dp, bottom = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        // Pause one agent (#1916): when all agents are paused, that state shows first.
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (allAgentsPaused) {
                Text(
                    copy.pause.allPaused,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (agent.paused) {
                    Text(copy.pause.paused, style = MaterialTheme.typography.titleSmall)
                }
                TextButton(onClick = { onChange { client.setAgentPaused(agent.id, !agent.paused) } }) {
                    Text(if (agent.paused) copy.pause.resume else copy.pause.pause)
                }
            }
            Text(
                copy.pause.detail,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        // Access: the level picker, then the states of the current set.
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(copy.accessTitle, style = MaterialTheme.typography.titleSmall)
            val isCustom = copy.levels.none { it.id == level }
            copy.levels.forEach { choice ->
                DesktopAccessChoiceRow(
                    title = choice.title,
                    detail = choice.detail,
                    selected = choice.id == level,
                    enabled = true,
                    onClick = { if (choice.id != level) onChange { client.setAgentLevel(agent.id, choice.id) } },
                )
            }
            if (isCustom) {
                DesktopAccessChoiceRow(copy.custom.title, copy.custom.detail, selected = true, enabled = false, onClick = {})
            }
            Spacer(Modifier.padding(top = 4.dp))
            copy.primitives.forEach { primitive ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(primitive.title, style = MaterialTheme.typography.bodySmall)
                    Text(
                        copy.stateTitle(states[primitive.id] ?: "off"),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            Text(
                copy.accessFooter,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        // Lists: every list, or the chosen areas plus the Inbox entry.
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(copy.listsTitle, style = MaterialTheme.typography.titleSmall)
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(copy.listsAll, style = MaterialTheme.typography.bodyMedium)
                Switch(
                    checked = chosenAreas == null,
                    onCheckedChange = { all ->
                        // Switching to chosen lists starts from every list, so nothing disappears until the person unticks one.
                        val next = if (all) null else areas.map { it.id } + copy.listsNoneId
                        onChange { client.setAgentAreas(agent.id, next) }
                    },
                )
            }
            if (chosenAreas != null) {
                Text(copy.listsChosen, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                val rows = areas.map { it.id to it.title } + (copy.listsNoneId to copy.listsNoneTitle)
                rows.forEach { (id, title) ->
                    val checked = id in chosenAreas
                    Row(
                        Modifier.fillMaxWidth().clickable {
                            val next = if (checked) chosenAreas - id else chosenAreas + id
                            onChange { client.setAgentAreas(agent.id, next) }
                        },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(checked = checked, onCheckedChange = null)
                        Spacer(Modifier.width(6.dp))
                        Text(title, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
            Text(copy.listsDetail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }

        // Activity: every change and every refusal, newest first.
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(copy.activityTitle, style = MaterialTheme.typography.titleSmall)
            val entries = activity
            if (entries != null && entries.isEmpty()) {
                Text(copy.activityEmpty, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            entries.orEmpty().forEach { entry ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Column(Modifier.weight(1f)) {
                        Text(entry.title ?: entry.id, style = MaterialTheme.typography.bodySmall)
                        if (entry.refused) {
                            val reason = listOfNotNull(copy.activityRefused, entry.primitive?.let(copy::primitiveTitle))
                            Text(
                                reason.joinToString(" · "),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        } else if (entry.held) {
                            Text(
                                copy.heldTitle(entry.state),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    val rev = entry.rev
                    if (entry.undoable && rev != null) {
                        TextButton(onClick = { undo(rev) }, enabled = !undoing) { Text(copy.activityUndo) }
                    }
                    Text(
                        activityStamp(entry.at),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            undoNote?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            Text(copy.activityDetail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun DesktopAccessChoiceRow(title: String, detail: String, selected: Boolean, enabled: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = null, enabled = enabled)
        Spacer(Modifier.width(6.dp))
        Column {
            Text(title, style = MaterialTheme.typography.bodyMedium)
            Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

private fun activityStamp(at: String): String =
    runCatching { activityTime.format(Instant.parse(at).atZone(ZoneId.systemDefault())) }.getOrDefault(at)
