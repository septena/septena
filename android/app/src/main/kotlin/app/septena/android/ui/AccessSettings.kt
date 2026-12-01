package app.septena.android.ui

import android.text.format.DateUtils
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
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
import app.septena.transport.AgentConnection
import app.septena.ui.ChevronRightGlyph
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * The account's devices and agents, as the server reports them (`GET /v1/access`).
 * Settings ▸ Devices reads `devices`; Settings ▸ Agents reads
 * `connections` and `agents.count`. Same model as iOS `AgentRoster` and
 * `SeptaskDevicesAccessPane`.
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
                if (http?.statusCode == 402) {
                    limitUpsellId = http.upsell ?: "agents_full"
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
    plans: PlanSettingsModel? = null,
    onOpenPlans: (() -> Unit)? = null,
) {
    if (!signedIn) return
    val scope = rememberCoroutineScope()
    var pending by remember { mutableStateOf<AccessDevice?>(null) }
    val signOutTitle = RegistryCatalog.actionTitle(RegistryActionIds.ACCOUNT_SIGN_OUT, languageTag = languageTag).orEmpty()
    val devices = model.access?.devices
    val deviceLimit = model.access?.deviceLimit ?: plans?.deviceLimit
    val isPlus = plans?.isPlus == true
    val syncingCount = devices?.count { it.syncing } ?: 0
    val currentBlocked = (devices?.any { it.current && !it.syncing } == true && !isPlus) || plans?.deviceNotSyncing == true
    val slotSummary = when {
        devices == null -> null
        deviceLimit != null -> settingsCopy(DEVICES_COPY, "slotsUsed", languageTag, "used" to syncingCount.toString(), "limit" to deviceLimit.toString())
        isPlus -> settingsCopy(DEVICES_COPY, "slotsUnlimited", languageTag)
        else -> null
    }
    ListItem(
        headlineContent = { Text(settingsSectionHeader(AccessSettingsModel.DEVICES_PAGE, DEVICES_SECTION, languageTag)) },
        trailingContent = {
            slotSummary?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        },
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
        val upsellId = when {
            currentBlocked -> "second_device"
            !isPlus && deviceLimit != null && syncingCount >= deviceLimit -> "devices_full"
            else -> null
        }
        if (upsellId != null) {
            planUpsell(upsellId, languageTag)?.let { (title, detail) ->
                ListItem(
                    leadingContent = { PlanMark(PlanTier.PLUS, 30.dp) },
                    headlineContent = { Text(title) },
                    supportingContent = {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(detail)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (onOpenPlans != null) {
                                    TextButton(onClick = onOpenPlans) {
                                        Text(plansText(languageTag, "paywall", "seePlus"))
                                    }
                                }
                                if (upsellId == "second_device" && plans != null) {
                                    OutlinedButton(
                                        enabled = !plans.claimingDevice,
                                        onClick = {
                                            scope.launch {
                                                if (plans.claimSyncDevice(languageTag)) {
                                                    model.refresh(signedIn = true)
                                                }
                                            }
                                        },
                                    ) {
                                        Text(plansText(languageTag, "actions", "syncThisDevice"))
                                    }
                                }
                            }
                            if (upsellId == "second_device") {
                                plans?.claimError?.let { msg ->
                                    Text(
                                        msg,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                        }
                    },
                )
            }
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
    plans: PlanSettingsModel? = null,
    notificationOverrides: Map<String, String> = emptyMap(),
    onOpenPlans: (() -> Unit)? = null,
) {
    if (!signedIn) return
    var renaming by remember { mutableStateOf<AgentConnection?>(null) }
    var draftName by remember { mutableStateOf("") }
    var pendingDisconnect by remember { mutableStateOf<AgentConnection?>(null) }
    var pickingNotificationsFor by remember { mutableStateOf<AgentConnection?>(null) }
    var openAgentId by remember { mutableStateOf<String?>(null) }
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
                access != null -> Text(
                    access.agentLimit?.let { lim ->
                        settingsCopy(AGENTS_COPY, "slotsUsed", languageTag, "used" to access.agentCount.toString(), "limit" to lim.toString())
                    } ?: model.agentsStatus(languageTag).orEmpty(),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                model.loading -> CircularProgressIndicator()
            }
        },
        modifier = Modifier.fillMaxWidth(),
    )
    // Every agent slot of the plan is in use (iOS `SeptaskAgentsSections.agentsFullRow`):
    // what the next plan connects. Free names Plus; Plus and the trial name Pro.
    val limit = access?.agentLimit
    if (access != null && limit != null && access.agentCount >= limit && plans?.isPro != true) {
        val upsellId = if (plans?.isPlus == true) "agents_full_plus" else "agents_full"
        val seePlanKey = if (plans?.isPlus == true) "seePro" else "seePlus"
        planUpsell(upsellId, languageTag)?.let { (title, detail) ->
            ListItem(
                leadingContent = { PlanMark(if (plans?.isPlus == true) PlanTier.PRO else PlanTier.PLUS, 30.dp) },
                headlineContent = { Text(title) },
                supportingContent = {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(detail)
                        if (onOpenPlans != null) {
                            TextButton(onClick = onOpenPlans) {
                                Text(plansText(languageTag, "paywall", seePlanKey))
                            }
                        }
                    }
                },
            )
        }
    }
    // One row per agent: mark, name, last use and its notification override. A tap opens
    // the agent's sheet with Notifications, Rename and Disconnect (iOS `SeptaskAgentDetailPane`);
    // Disconnect never sits on the row.
    access?.connections.orEmpty().forEach { agent ->
        val currentOverride = notificationOverrides[agent.name]
        val overrideLabel = notificationOptions.firstOrNull { it.first == currentOverride }?.second
        ListItem(
            leadingContent = { AgentMark(agent.clientName) },
            headlineContent = { Text(agent.name) },
            supportingContent = {
                Text(listOfNotNull(agentDetailLine(agent, languageTag), overrideLabel).joinToString(" · "))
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
        ModalBottomSheet(
            onDismissRequest = { openAgentId = null },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        ) {
            Column(modifier = Modifier.fillMaxWidth().padding(bottom = 24.dp)) {
                ListItem(
                    leadingContent = { AgentMark(agent.clientName) },
                    headlineContent = { Text(agent.name, style = MaterialTheme.typography.titleMedium) },
                    supportingContent = { Text(agentDetailLine(agent, languageTag)) },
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
        val isProOffer = upsellId == "agents_full_plus"
        planUpsell(upsellId, languageTag)?.let { (title, detail) ->
            AlertDialog(
                onDismissRequest = { model.clearLimitUpsell() },
                title = { Text(title) },
                text = { Text(detail) },
                confirmButton = {
                    if (onOpenPlans != null) {
                        TextButton(onClick = {
                            model.clearLimitUpsell()
                            onOpenPlans()
                        }) { Text(plansText(languageTag, "paywall", if (isProOffer) "seePro" else "seePlus")) }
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
        client == "septask-ios" || lower.contains("ios") || lower.contains("iphone") || lower.contains("ipad") -> "deviceApplePhone"
        client == "septask-mac" || lower.contains("mac") -> "deviceMac"
        client == "septask-watch" || lower.contains("watch") -> "deviceWatch"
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

/**
 * A count phrase from surfaces.json `prompts.countPhrases` ("3 agents"). The
 * localization entry for the `other` form holds the plural forms per language.
 */
internal fun countPhrase(id: String, count: Int, languageTag: String): String {
    val prompts = RegistryCatalog.document("surfaces").fields["prompts"] as? JsonValue.ObjectValue
    val phrases = (prompts?.fields?.get("countPhrases") as? JsonValue.ArrayValue)?.values.orEmpty()
    val phrase = phrases.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id }
        as? JsonValue.ObjectValue
    val label = phrase?.fields?.get("label") as? JsonValue.ObjectValue ?: return count.toString()
    return registryPlural(label, count, languageTag)
}

/**
 * A registry plural (`{one, other}`), localized, with `{count}` filled. The localization entry for the
 * `other` form holds the plural forms per language.
 */
internal fun registryPlural(label: JsonValue.ObjectValue, count: Int, languageTag: String): String {
    val other = label.fields["other"].stringValue().orEmpty()
    val forms = localizedPluralForms(other, languageTag) ?: label
    val form = (if (count == 1) forms.fields["one"].stringValue() else null)
        ?: forms.fields["other"].stringValue()
        ?: other
    return form.replace("{count}", count.toString())
}

private fun localizedPluralForms(key: String, languageTag: String): JsonValue.ObjectValue? {
    val translations = RegistryCatalog.document("localizations")
    val locale = translations.fields.keys.firstOrNull { it.equals(languageTag, ignoreCase = true) }
        ?: translations.fields.keys.firstOrNull {
            it.substringBefore('-').equals(languageTag.substringBefore('-'), ignoreCase = true)
        }
    fun forms(tag: String?): JsonValue.ObjectValue? {
        val table = tag?.let { translations.fields[it] } as? JsonValue.ObjectValue ?: return null
        val entry = table.fields[key] as? JsonValue.ObjectValue ?: return null
        return entry.fields["forms"] as? JsonValue.ObjectValue
    }
    return forms(locale) ?: forms("en")
}

private fun String?.accessLocalized(languageTag: String): String =
    this?.let { RegistryCatalog.localizedString(it, languageTag) ?: it }.orEmpty()

private const val DEVICES_SECTION = "devices"
private const val DEVICES_COPY = "access_devices"
private const val AGENTS_COPY = "access_agents"
private const val MAX_AGENT_NAME = 40

/**
 * A connected agent's mark (iOS `SeptaskAgentMark`): its client's logo when the registry
 * knows the client (`icons.json` `agentLogos`), else the letters AI in a rounded square.
 * Drawn in the text color, not the accent.
 */
@Composable
private fun AgentMark(clientName: String) {
    val mark = remember(clientName) { RegistryAgentLogos.markFor(clientName) }
    RegistrySvgMark(id = mark.id, name = mark.name, path = mark.path)
}

/**
 * A signed-in device's mark (iOS `SeptaskDeviceMark`): its platform logo when the registry
 * knows the client (`icons.json` `deviceLogos`), else a generic display outline.
 * Drawn in the text color, not the accent.
 */
@Composable
private fun DeviceMark(client: String?) {
    val mark = remember(client) { RegistryDeviceLogos.markFor(client) }
    RegistrySvgMark(id = mark.id, name = mark.name, path = mark.path)
}

@Composable
private fun RegistrySvgMark(id: String, name: String, path: String) {
    val vector = remember(id, path) {
        ImageVector.Builder(name = id, defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
            .addPath(pathData = addPathNodes(path), fill = SolidColor(Color.Black), pathFillType = PathFillType.EvenOdd)
            .build()
    }
    Icon(vector, contentDescription = name, tint = MaterialTheme.colorScheme.onSurface)
}
