package app.septena.android.ui

import app.septena.ui.countPhrase
import android.text.format.DateUtils
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.ui.Alignment
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import app.septena.android.AndroidAppGraph
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryAgentLogos
import app.septena.core.generated.RegistryDeviceLogos
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.stringValue
import app.septena.transport.AccessDevice
import app.septena.transport.AccessHttpException
import app.septena.transport.AccountAccess
import app.septena.transport.AgentActivityEntry
import app.septena.transport.AgentConnection
import app.septena.core.AgentAccessCopy
import app.septena.core.StructureOrder
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.ui.ChevronRightGlyph
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * The account's devices and agents, as the server reports them (`GET /v1/access`).
 * Settings ▸ Devices reads `devices`; Settings ▸ Agents reads
 * `connections` and `agents.count`. Same model as iOS `AgentRoster` and
 * `SeptenaDevicesAccessPane`.
 */
internal class AccessSettingsModel(
    private val graph: AndroidAppGraph,
    private val scope: CoroutineScope,
) {
    /** Null until the first answer from the server, and while signed out. */
    var access by mutableStateOf<AccountAccess?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    suspend fun refresh(signedIn: Boolean) {
        if (!signedIn) {
            access = null
            error = null
            return
        }
        loading = true
        try {
            access = graph.access.access()
            error = null
        } catch (failure: Exception) {
            if (failure is kotlinx.coroutines.CancellationException) throw failure
            error = failure.message ?: failure.toString()
        } finally {
            loading = false
        }
    }

    fun signOut(device: AccessDevice) = perform { graph.access.signOutDevice(device.sid) }

    fun disconnect(agent: AgentConnection) = perform { graph.access.disconnect(agent.id) }

    /** An empty name gives the agent its client's name back. */
    fun rename(agent: AgentConnection, name: String) = perform {
        graph.access.renameAgent(agent.id, name.trim().ifEmpty { null })
    }

    /** Sets the agent's access to one registry level (ADR 0096). */
    fun setLevel(agent: AgentConnection, level: String) = perform { graph.access.setAgentLevel(agent.id, level) }

    /** Replaces the agent's lists: null for every list, else area ids (and the `none` id). */
    fun setAreas(agent: AgentConnection, areas: List<String>?) = perform { graph.access.setAgentAreas(agent.id, areas) }

    /** Pauses or resumes one agent (#1916). Its level and lists stay as they are. */
    fun setPaused(agent: AgentConnection, paused: Boolean) = perform { graph.access.setAgentPaused(agent.id, paused) }

    /** The open agent's Activity, newest first; null while it loads. */
    var activity by mutableStateOf<List<AgentActivityEntry>?>(null)
        private set

    fun loadActivity(agent: AgentConnection) {
        activity = null
        scope.launch {
            try {
                activity = graph.access.agentActivity(agent.id)
            } catch (failure: Exception) {
                if (failure is kotlinx.coroutines.CancellationException) throw failure
                activity = emptyList()
                error = failure.message ?: failure.toString()
            }
        }
    }

    /** The line after an Undo: undone, or changed since (ADR 0097). */
    var undoNote by mutableStateOf<String?>(null)
        private set
    var undoing by mutableStateOf(false)
        private set

    /** Undoes one agent change as the person; a sync brings it back here, and the list reloads. */
    fun undo(agent: AgentConnection, rev: Long, copy: AgentAccessCopy) {
        if (undoing) return
        undoing = true
        undoNote = null
        scope.launch {
            try {
                val undone = graph.access.undoAgentChange(agent.id, rev)
                undoNote = if (undone) copy.activityUndone else copy.activityChanged
                if (undone) graph.sync.requestSync()
            } catch (failure: Exception) {
                if (failure is kotlinx.coroutines.CancellationException) throw failure
                undoNote = failure.message ?: failure.toString()
            } finally {
                undoing = false
                loadActivity(agent)
            }
        }
    }

    /** The account's areas as id and title, in sidebar order (`StructureOrder.orderByPosition`). */
    var areas by mutableStateOf<List<Pair<String, String>>>(emptyList())
        private set

    fun loadAreas() {
        scope.launch {
            areas = StructureOrder.orderByPosition(
                items = graph.taskStore.records(RegistryEntityNames.AREA)
                    .filter { it.deletedAt == null }
                    .mapNotNull { row ->
                        row.fields[RegistryEntityFields.Area.TITLE].stringValue()?.let { title ->
                            Triple(row.fields[RegistryEntityFields.Area.POSITION].accessNumber(), row.id, title)
                        }
                    },
                position = { it.first },
                label = { it.third },
            ).map { it.second to it.third }
        }
    }

    /** The new agent key (#86), shown once; null when none is waiting. */
    var createdKey by mutableStateOf<String?>(null)
        private set
    /** Canonical upsell id from a 402 limit refusal when creating a key. */
    var limitUpsellId by mutableStateOf<String?>(null)
        private set

    fun createKey(name: String) {
        scope.launch {
            limitUpsellId = null
            var failed: String? = null
            try {
                createdKey = graph.access.createAgentKey(name)
            } catch (failure: Exception) {
                if (failure is kotlinx.coroutines.CancellationException) throw failure
                val http = failure as? AccessHttpException
                // A 402 names its moment; the plan that answers it comes from that moment.
                val upsell = http?.upsell?.takeIf { http.statusCode == 402 && hasPlanUpsell(it) }
                if (upsell != null) {
                    limitUpsellId = upsell
                } else {
                    failed = failure.message ?: failure.toString()
                }
            }
            refresh(signedIn = true)
            if (failed != null) error = failed
        }
    }

    fun dismissCreatedKey() {
        createdKey = null
    }

    fun clearLimitUpsell() {
        limitUpsellId = null
    }

    /** Updates one per-agent notification override in `agentCommentNotificationsByAgent` (#746). */
    fun setAgentNotificationOverride(agentName: String, mode: String?) {
        scope.launch {
            val current = (graph.syncedSettings.rawValue(RegistrySettingKeys.AGENT_COMMENT_NOTIFICATIONS_BY_AGENT)
                as? JsonValue.ObjectValue)?.fields.orEmpty().toMutableMap()
            if (mode.isNullOrBlank()) {
                current.remove(agentName)
            } else {
                current[agentName] = JsonValue.StringValue(mode)
            }
            graph.syncedSettingsMutator.set(
                RegistrySettingKeys.AGENT_COMMENT_NOTIFICATIONS_BY_AGENT,
                JsonValue.ObjectValue(current),
            )
            graph.sync.noteLocalChange()
        }
    }

    private fun perform(action: suspend () -> Unit) {
        scope.launch {
            var failed: String? = null
            try {
                action()
            } catch (failure: Exception) {
                if (failure is kotlinx.coroutines.CancellationException) throw failure
                failed = failure.message ?: failure.toString()
            }
            refresh(signedIn = true)
            if (failed != null) error = failed
        }
    }

    /** The Agents row status (`statusKey: agentsStatus`): "3 agents", or null until loaded. */
    fun agentsStatus(languageTag: String): String? =
        access?.let { countPhrase(app.septena.core.generated.RegistryCountPhraseIds.AGENTS, it.agentCount, languageTag) }

    /** The Devices row status (`statusKey: devicesStatus`): "2 devices", or null until loaded. */
    fun devicesStatus(languageTag: String): String? =
        access?.let { countPhrase(app.septena.core.generated.RegistryCountPhraseIds.DEVICES, it.devices.size, languageTag) }

    companion object {
        const val AGENTS_STATUS_KEY = "agentsStatus"
        const val DEVICES_STATUS_KEY = "devicesStatus"
        const val AGENTS_PAGE = "agents"
        const val DEVICES_PAGE = "devices_access"
    }
}

/** Surface `access_devices`: every app install signed in to the account. */
@Composable
internal fun AccessDevicesList(
    model: AccessSettingsModel,
    signedIn: Boolean,
    languageTag: String,
) {
    if (!signedIn) return
    var pending by remember { mutableStateOf<AccessDevice?>(null) }
    val signOutTitle = RegistryCatalog.actionTitle(RegistryActionIds.ACCOUNT_SIGN_OUT, languageTag = languageTag).orEmpty()
    val devices = model.access?.devices
    ListItem(
        headlineContent = { Text(settingsSectionHeader(AccessSettingsModel.DEVICES_PAGE, DEVICES_SECTION, languageTag)) },
        modifier = Modifier.fillMaxWidth(),
    )
    if (devices == null) {
        if (model.loading) CircularProgressIndicator(modifier = Modifier.padding(16.dp))
    } else {
        devices.forEach { device ->
            ListItem(
                leadingContent = { DeviceMark(device.client) },
                headlineContent = { Text(deviceName(device.client, languageTag)) },
                supportingContent = { Text(activeLine(device, languageTag)) },
                trailingContent = {
                    if (device.current) {
                        Text(settingsCopy(DEVICES_COPY, "currentDevice", languageTag), color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else {
                        TextButton(onClick = { pending = device }) {
                            Text(signOutTitle, color = MaterialTheme.colorScheme.error)
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
    AccessError(model)
    pending?.let { device ->
        AlertDialog(
            onDismissRequest = { pending = null },
            title = {
                Text(settingsCopy(DEVICES_COPY, "signOutTitle", languageTag, "name" to deviceName(device.client, languageTag)))
            },
            text = { Text(settingsCopy(DEVICES_COPY, "signOutMessage", languageTag)) },
            confirmButton = {
                TextButton(onClick = {
                    pending = null
                    model.signOut(device)
                }) { Text(signOutTitle, color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { pending = null }) { Text(promptChrome("cancelTitle", languageTag)) }
            },
        )
    }
}

/**
 * Surface `access_agents`: the count row, then every connected agent with rename and
 * disconnect, then New Agent Key for an agent that cannot sign in (#86).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AccessAgentsList(
    model: AccessSettingsModel,
    signedIn: Boolean,
    languageTag: String,
    notificationOverrides: Map<String, String> = emptyMap(),
    allAgentsPaused: Boolean = false,
    onOpenPlans: (() -> Unit)? = null,
) {
    if (!signedIn) return
    var renaming by remember { mutableStateOf<AgentConnection?>(null) }
    var draftName by remember { mutableStateOf("") }
    var pendingDisconnect by remember { mutableStateOf<AgentConnection?>(null) }
    var pickingNotificationsFor by remember { mutableStateOf<AgentConnection?>(null) }
    var openAgentId by remember { mutableStateOf<String?>(null) }
    var agentPage by remember(openAgentId) { mutableStateOf<String?>(null) }
    val accessCopy = remember(languageTag) { AgentAccessCopy.load(languageTag) }
    val renamePrompt = remember(languageTag) { registryPrompt(RegistryPromptIds.RENAME_AGENT, languageTag) }
    val newKeyPrompt = remember(languageTag) { registryPrompt(RegistryPromptIds.NEW_AGENT_KEY, languageTag) }
    val keyCreatedPrompt = remember(languageTag) { registryPrompt(RegistryPromptIds.AGENT_KEY_CREATED, languageTag) }
    var namingKey by remember { mutableStateOf(false) }
    var keyName by remember { mutableStateOf("") }
    val context = LocalContext.current
    val disconnectTitle = registryPrompt(RegistryPromptIds.DISCONNECT_AGENT, languageTag).confirmTitle
    val notificationOptions = remember(languageTag) {
        val raw = RegistryCatalog.setting(RegistrySettingKeys.AGENT_COMMENT_NOTIFICATIONS)
            ?.fields?.get("options") as? JsonValue.ArrayValue
        raw?.values.orEmpty().mapNotNull { entry ->
            val obj = entry as? JsonValue.ObjectValue ?: return@mapNotNull null
            val v = obj.fields["value"].stringValue() ?: return@mapNotNull null
            val title = obj.fields["title"].stringValue()?.accessLocalized(languageTag) ?: v
            v to title
        }
    }
    val notificationsLabel = settingsCopy(AGENTS_COPY, "notificationsLabel", languageTag)
    val notificationsDefault = settingsCopy(AGENTS_COPY, "notificationsDefault", languageTag)
    val access = model.access

    ListItem(
        headlineContent = { Text(settingsCopy(AGENTS_COPY, "title", languageTag)) },
        trailingContent = {
            when {
                // No plan limits agents (ADR 0091 §1): the row counts them, with no slots.
                access != null -> Text(
                    model.agentsStatus(languageTag).orEmpty(),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                model.loading -> CircularProgressIndicator()
            }
        },
        modifier = Modifier.fillMaxWidth(),
    )
    // One row per agent: mark, name, last use and its notification override. A tap opens
    // the agent's sheet with Notifications, Rename and Disconnect (iOS `SeptenaAgentDetailPane`);
    // Disconnect never sits on the row.
    access?.connections.orEmpty().forEach { agent ->
        val currentOverride = notificationOverrides[agent.name]
        val overrideLabel = notificationOptions.firstOrNull { it.first == currentOverride }?.second
        ListItem(
            leadingContent = { AgentMark(agent.clientName) },
            headlineContent = { Text(agent.name) },
            supportingContent = {
                Text(
                    listOfNotNull(
                        accessCopy.pause.paused.takeIf { agent.paused },
                        agentDetailLine(agent, languageTag),
                        overrideLabel,
                    ).joinToString(" · "),
                )
            },
            trailingContent = {
                ChevronRightGlyph(tint = MaterialTheme.colorScheme.onSurfaceVariant)
            },
            modifier = Modifier.fillMaxWidth().clickable { openAgentId = agent.id },
        )
    }
    ListItem(
        headlineContent = {
            TextButton(onClick = {
                keyName = ""
                namingKey = true
            }) { Text(newKeyPrompt.title) }
        },
        modifier = Modifier.fillMaxWidth(),
    )
    AccessError(model)

    access?.connections?.firstOrNull { it.id == openAgentId }?.let { agent ->
        val currentOverride = notificationOverrides[agent.name]
        val currentLabel = notificationOptions.firstOrNull { it.first == currentOverride }?.second ?: notificationsDefault
        val disconnectCopy = registryPrompt(RegistryPromptIds.DISCONNECT_AGENT, languageTag, name = agent.name)
        // The Lists and Activity pages take the sheet's place; closing one returns to it.
        when (agentPage) {
            AGENT_PAGE_LISTS -> AgentListsSheet(model, agent, accessCopy, onDismiss = { agentPage = null })
            AGENT_PAGE_ACTIVITY -> AgentActivitySheet(model, agent, accessCopy, onDismiss = { agentPage = null })
            else -> ModalBottomSheet(
            onDismissRequest = { openAgentId = null },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        ) {
            Column(modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
                ListItem(
                    leadingContent = { AgentMark(agent.clientName) },
                    headlineContent = { Text(agent.name, style = MaterialTheme.typography.titleMedium) },
                    supportingContent = { Text(agentDetailLine(agent, languageTag)) },
                )
                HorizontalDivider()
                if (allAgentsPaused) {
                    SectionFooter(accessCopy.pause.allPaused)
                }
                if (agent.paused) {
                    ListItem(
                        headlineContent = { Text(accessCopy.pause.paused) },
                        supportingContent = { Text(accessCopy.pause.detail) },
                        trailingContent = {
                            TextButton(onClick = { model.setPaused(agent, false) }) {
                                Text(accessCopy.pause.resume)
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    )
                } else {
                    ListItem(
                        headlineContent = { Text(accessCopy.pause.pause) },
                        supportingContent = { Text(accessCopy.pause.detail) },
                        modifier = Modifier.fillMaxWidth().clickable { model.setPaused(agent, true) },
                    )
                }
                HorizontalDivider()
                AgentAccessSection(
                    model = model,
                    agent = agent,
                    copy = accessCopy,
                    onOpenLists = {
                        model.loadAreas()
                        agentPage = AGENT_PAGE_LISTS
                    },
                    onOpenActivity = {
                        model.loadActivity(agent)
                        agentPage = AGENT_PAGE_ACTIVITY
                    },
                )
                HorizontalDivider()
                ListItem(
                    headlineContent = { Text(notificationsLabel) },
                    supportingContent = { Text(settingsCopy(AGENTS_COPY, "notificationsFooter", languageTag)) },
                    trailingContent = { Text(currentLabel, color = MaterialTheme.colorScheme.onSurfaceVariant) },
                    modifier = Modifier.fillMaxWidth().clickable { pickingNotificationsFor = agent },
                )
                ListItem(
                    headlineContent = { Text(renamePrompt.title) },
                    modifier = Modifier.fillMaxWidth().clickable {
                        draftName = agent.name
                        renaming = agent
                    },
                )
                HorizontalDivider()
                ListItem(
                    headlineContent = { Text(disconnectTitle, color = MaterialTheme.colorScheme.error) },
                    supportingContent = { Text(disconnectCopy.message) },
                    modifier = Modifier.fillMaxWidth().clickable { pendingDisconnect = agent },
                )
            }
        }
        }
    }
    if (namingKey) {
        AlertDialog(
            onDismissRequest = { namingKey = false },
            title = { Text(newKeyPrompt.title) },
            text = {
                OutlinedTextField(
                    value = keyName,
                    onValueChange = { keyName = it.take(MAX_AGENT_NAME) },
                    label = { Text(newKeyPrompt.placeholder) },
                    singleLine = true,
                )
            },
            confirmButton = {
                TextButton(enabled = keyName.isNotBlank(), onClick = {
                    namingKey = false
                    model.createKey(keyName)
                }) { Text(newKeyPrompt.confirmTitle) }
            },
            dismissButton = {
                TextButton(onClick = { namingKey = false }) { Text(promptChrome("cancelTitle", languageTag)) }
            },
        )
    }
    model.createdKey?.let { key ->
        // One button: the key is gone once this closes, so it closes by copying.
        AlertDialog(
            onDismissRequest = {},
            title = { Text(keyCreatedPrompt.title) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(keyCreatedPrompt.message)
                    SelectionContainer {
                        Text(key, fontFamily = FontFamily.Monospace)
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    copyToClipboard(context, keyCreatedPrompt.title, key)
                    model.dismissCreatedKey()
                }) { Text(keyCreatedPrompt.confirmTitle) }
            },
        )
    }

    model.limitUpsellId?.let { upsellId ->
        planUpsell(upsellId, languageTag)?.let { (title, detail) ->
            AlertDialog(
                onDismissRequest = { model.clearLimitUpsell() },
                title = { Text(title) },
                text = { Text(detail) },
                confirmButton = {
                    if (onOpenPlans != null) {
                        PlanTextButton(onClick = {
                            model.clearLimitUpsell()
                            onOpenPlans()
                        }) { Text(planUpsellAction(upsellId, languageTag)) }
                    }
                },
                dismissButton = {
                    TextButton(onClick = { model.clearLimitUpsell() }) { Text(promptChrome("cancelTitle", languageTag)) }
                },
            )
        }
    }

    renaming?.let { agent ->
        AlertDialog(
            onDismissRequest = { renaming = null },
            title = { Text(renamePrompt.title) },
            text = {
                OutlinedTextField(
                    value = draftName,
                    onValueChange = { draftName = it.take(MAX_AGENT_NAME) },
                    label = { Text(renamePrompt.placeholder) },
                    singleLine = true,
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    renaming = null
                    model.rename(agent, draftName)
                }) { Text(renamePrompt.confirmTitle) }
            },
            dismissButton = {
                TextButton(onClick = { renaming = null }) { Text(promptChrome("cancelTitle", languageTag)) }
            },
        )
    }
    pickingNotificationsFor?.let { agent ->
        AlertDialog(
            onDismissRequest = { pickingNotificationsFor = null },
            title = { Text("${agent.name} · $notificationsLabel") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    TextButton(
                        onClick = {
                            pickingNotificationsFor = null
                            model.setAgentNotificationOverride(agent.name, null)
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text(notificationsDefault) }
                    notificationOptions.forEach { (value, title) ->
                        TextButton(
                            onClick = {
                                pickingNotificationsFor = null
                                model.setAgentNotificationOverride(agent.name, value)
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text(title) }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { pickingNotificationsFor = null }) {
                    Text(promptChrome("cancelTitle", languageTag))
                }
            },
        )
    }
    pendingDisconnect?.let { agent ->
        val copy = registryPrompt(RegistryPromptIds.DISCONNECT_AGENT, languageTag, name = agent.name)
        AlertDialog(
            onDismissRequest = { pendingDisconnect = null },
            title = { Text(copy.title) },
            text = { Text(copy.message) },
            confirmButton = {
                TextButton(onClick = {
                    pendingDisconnect = null
                    openAgentId = null
                    model.disconnect(agent)
                }) { Text(copy.confirmTitle, color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { pendingDisconnect = null }) { Text(promptChrome("cancelTitle", languageTag)) }
            },
        )
    }
}

/**
 * The agent's Access (ADR 0096): its level, the state of every primitive, then its
 * Lists and Activity. Same parts as iOS `SeptenaAgentDetailPane` and the web agent page.
 */
@Composable
private fun AgentAccessSection(
    model: AccessSettingsModel,
    agent: AgentConnection,
    copy: AgentAccessCopy,
    onOpenLists: () -> Unit,
    onOpenActivity: () -> Unit,
) {
    val level = agent.level
    val registryLevel = copy.levels.firstOrNull { it.id == level }
    // An older server sends neither: the rows then show the level's set.
    val states = agent.access?.states ?: registryLevel?.states.orEmpty()
    SectionHeader(copy.accessTitle)
    copy.levels.forEach { option ->
        ListItem(
            leadingContent = { RadioButton(selected = option.id == level, onClick = null) },
            headlineContent = { Text(option.title) },
            supportingContent = { Text(option.detail) },
            modifier = Modifier.fillMaxWidth().clickable(enabled = option.id != level) {
                model.setLevel(agent, option.id)
            },
        )
    }
    if (level != null && registryLevel == null) {
        ListItem(
            leadingContent = { RadioButton(selected = true, onClick = null) },
            headlineContent = { Text(copy.custom.title) },
            supportingContent = { Text(copy.custom.detail) },
            modifier = Modifier.fillMaxWidth(),
        )
    }
    copy.primitives.forEach { primitive ->
        val state = states[primitive.id]
        ListItem(
            headlineContent = { Text(primitive.title) },
            trailingContent = {
                if (state != null) Text(copy.stateTitle(state), color = MaterialTheme.colorScheme.onSurfaceVariant)
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
    SectionFooter(copy.accessFooter)
    ListItem(
        headlineContent = { Text(copy.listsTitle) },
        trailingContent = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    if (agent.access?.areas == null) copy.listsAll else copy.listsChosen,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                ChevronRightGlyph(tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        modifier = Modifier.fillMaxWidth().clickable(onClick = onOpenLists),
    )
    ListItem(
        headlineContent = { Text(copy.activityTitle) },
        trailingContent = { ChevronRightGlyph(tint = MaterialTheme.colorScheme.onSurfaceVariant) },
        modifier = Modifier.fillMaxWidth().clickable(onClick = onOpenActivity),
    )
}

/**
 * The agent's Lists: All lists, or a checklist of the account's areas in sidebar order
 * plus the Inbox entry. Each change is saved at once. Turning All lists off starts with
 * every list ticked, so the agent loses nothing until a list is unticked.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AgentListsSheet(
    model: AccessSettingsModel,
    agent: AgentConnection,
    copy: AgentAccessCopy,
    onDismiss: () -> Unit,
) {
    var chosen by remember(agent.id) { mutableStateOf(agent.access?.areas) }
    val choices = listOf(copy.listsNoneId to copy.listsNoneTitle) + model.areas
    fun save(next: List<String>?) {
        chosen = next
        model.setAreas(agent, next)
    }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    ) {
        Column(modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            SectionHeader(copy.listsTitle)
            ListItem(
                headlineContent = { Text(copy.listsAll) },
                trailingContent = {
                    Switch(
                        checked = chosen == null,
                        onCheckedChange = { all -> save(if (all) null else choices.map { it.first }) },
                    )
                },
                modifier = Modifier.fillMaxWidth(),
            )
            val current = chosen
            if (current != null) {
                choices.forEach { (id, title) ->
                    val ticked = id in current
                    ListItem(
                        leadingContent = { Checkbox(checked = ticked, onCheckedChange = null) },
                        headlineContent = { Text(title) },
                        modifier = Modifier.fillMaxWidth().clickable {
                            save(if (ticked) current - id else choices.map { it.first }.filter { it in current || it == id })
                        },
                    )
                }
            }
            SectionFooter(copy.listsDetail)
            AccessError(model)
        }
    }
}

/** The agent's Activity: every change it made and every write Septena refused, newest first. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AgentActivitySheet(
    model: AccessSettingsModel,
    agent: AgentConnection,
    copy: AgentAccessCopy,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    ) {
        Column(modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            SectionHeader(copy.activityTitle)
            model.undoNote?.let { SectionFooter(it) }
            SectionFooter(copy.activityDetail)
            val entries = model.activity
            when {
                entries == null -> CircularProgressIndicator(modifier = Modifier.padding(16.dp))
                entries.isEmpty() -> ListItem(
                    headlineContent = { Text(copy.activityEmpty, color = MaterialTheme.colorScheme.onSurfaceVariant) },
                )
                else -> entries.forEach { entry ->
                    val time = activityTime(entry.at)
                    val line = if (entry.refused) {
                        listOfNotNull(time, copy.activityRefused, entry.primitive?.let(copy::primitiveTitle)).joinToString(" · ")
                    } else if (entry.held) {
                        listOfNotNull(time, copy.heldTitle(entry.state)).joinToString(" · ")
                    } else {
                        time
                    }
                    val rev = entry.rev
                    ListItem(
                        headlineContent = { Text(entry.title?.takeIf(String::isNotBlank) ?: entry.id) },
                        supportingContent = {
                            Text(
                                line,
                                color = if (entry.refused) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        },
                        trailingContent = if (entry.undoable && rev != null) {
                            {
                                TextButton(onClick = { model.undo(agent, rev, copy) }, enabled = !model.undoing) {
                                    Text(copy.activityUndo)
                                }
                            }
                        } else {
                            null
                        },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
            AccessError(model)
        }
    }
}

/** An ISO instant as local `YYYY-MM-DD HH:mm` (24-hour); the raw text when it does not parse. */
private fun activityTime(iso: String): String = runCatching {
    java.time.Instant.parse(iso).atZone(java.time.ZoneId.systemDefault()).format(ACTIVITY_TIME_FORMAT)
}.getOrDefault(iso)

private val ACTIVITY_TIME_FORMAT: java.time.format.DateTimeFormatter =
    java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm", java.util.Locale.ROOT)

private const val AGENT_PAGE_LISTS = "lists"
private const val AGENT_PAGE_ACTIVITY = "activity"

@Composable
private fun AccessError(model: AccessSettingsModel) {
    model.error?.let { message ->
        Text(
            message,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
        )
    }
}

/** A device's `X-Septena-Client` name, in words (same mapping as iOS `deviceName`). */
private fun deviceName(client: String?, languageTag: String): String {
    val lower = client?.lowercase().orEmpty()
    val id = when {
        client == "septask-ios" || client == "septena-ios" || lower.contains("ios") || lower.contains("iphone") || lower.contains("ipad") -> "deviceApplePhone"
        client == "septask-mac" || client == "septena-mac" || lower.contains("mac") -> "deviceMac"
        client == "septask-watch" || client == "septena-watch" || lower.contains("watch") -> "deviceWatch"
        lower.contains("android") -> "deviceAndroid"
        lower.contains("web") || lower.contains("browser") -> "deviceBrowser"
        lower.contains("windows") || lower == "win" || lower.startsWith("win32") -> return "Windows"
        lower.contains("linux") -> return "Linux"
        lower.contains("orb") || lower.contains("tinyseptena") -> return "Septena Orb"
        !client.isNullOrEmpty() -> return client
        else -> "deviceUnknown"
    }
    return settingsCopy(DEVICES_COPY, id, languageTag)
}

private fun activeLine(device: AccessDevice, languageTag: String): String =
    settingsCopy(
        DEVICES_COPY,
        if (device.syncing) "active" else "activeNotSyncing",
        languageTag,
        "time" to relativeTime(device.lastSeenMs),
    )

/** "Claude Code · Last used 2 hours ago"; only "Last used ..." when the agent keeps its client's name. */
private fun agentDetailLine(agent: AgentConnection, languageTag: String): String {
    val used = settingsCopy(AGENTS_COPY, "lastUsed", languageTag, "time" to relativeTime(agent.lastUsedMs))
    return if (agent.name == agent.clientName) used else "${agent.clientName} · $used"
}

private fun relativeTime(ms: Long): String =
    DateUtils.getRelativeTimeSpanString(ms, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS).toString()

private data class AccessPrompt(val title: String, val message: String, val placeholder: String, val confirmTitle: String)

/** A prompt from surfaces.json `prompts` by ID, with `{name}` filled in. */
private fun registryPrompt(id: String, languageTag: String, name: String = ""): AccessPrompt {
    val fields = RegistryCatalog.surface(id)?.fields.orEmpty()
    fun text(key: String) = fields[key].stringValue().accessLocalized(languageTag).replace("{name}", name)
    return AccessPrompt(text("title"), text("message"), text("placeholder"), text("confirmTitle"))
}

/** Shared prompt chrome (surfaces.json `prompts.cancelTitle`). */
private fun promptChrome(field: String, languageTag: String): String {
    val prompts = RegistryCatalog.document("surfaces").fields["prompts"] as? JsonValue.ObjectValue
    return prompts?.fields?.get(field).stringValue().accessLocalized(languageTag)
}

private fun String?.accessLocalized(languageTag: String): String =
    this?.let { RegistryCatalog.localizedString(it, languageTag) ?: it }.orEmpty()

private fun JsonValue?.accessNumber(): Double? = when (this) {
    is JsonValue.IntegerValue -> value.toDouble()
    is JsonValue.DecimalValue -> value
    else -> null
}

private const val DEVICES_SECTION = "devices"
private const val DEVICES_COPY = "access_devices"
private const val AGENTS_COPY = "access_agents"
private const val MAX_AGENT_NAME = 40

/**
 * A connected agent's mark (iOS `SeptenaAgentMark`): its client's logo when the registry
 * knows the client (`icons.json` `agentLogos`), else the letters AI in a rounded square.
 * Drawn in the text color, not the accent.
 */
@Composable
private fun AgentMark(clientName: String) {
    val mark = remember(clientName) { RegistryAgentLogos.markFor(clientName) }
    RegistrySvgMark(id = mark.id, name = mark.name, path = mark.path)
}

/**
 * A connect choice's provider logo (`firstRun` connect step, `logo`; iOS `SeptenaAgentMark(logo:)`).
 * The choice's title names the agent, so the mark carries no description of its own.
 */
@Composable
internal fun AgentLogoMark(logo: String?, tint: Color = MaterialTheme.colorScheme.onSurface) {
    val mark = remember(logo) { RegistryAgentLogos.byId(logo) }
    RegistrySvgMark(id = mark.id, name = null, path = mark.path, tint = tint)
}

/**
 * A signed-in device's mark (iOS `SeptenaDeviceMark`): its platform logo when the registry
 * knows the client (`icons.json` `deviceLogos`), else a generic display outline.
 * Drawn in the text color, not the accent.
 */
@Composable
private fun DeviceMark(client: String?) {
    val mark = remember(client) { RegistryDeviceLogos.markFor(client) }
    RegistrySvgMark(id = mark.id, name = mark.name, path = mark.path)
}

@Composable
private fun RegistrySvgMark(id: String, name: String?, path: String, tint: Color = MaterialTheme.colorScheme.onSurface) {
    val vector = remember(id, path) {
        ImageVector.Builder(name = id, defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
            .addPath(pathData = addPathNodes(path), fill = SolidColor(Color.Black), pathFillType = PathFillType.EvenOdd)
            .build()
    }
    Icon(vector, contentDescription = name, tint = tint)
}
