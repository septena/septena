package app.septena.desktop

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.ProjectShare
import app.septena.core.RegistryCatalog
import app.septena.core.ShareMember
import app.septena.core.SyncedSettings
import app.septena.core.TaskMutator
import app.septena.core.TaskRecord
import app.septena.core.TaskStore
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.stringValue
import app.septena.transport.AccessHttpException
import app.septena.transport.SeptenaShareClient
import app.septena.transport.ShareInvite
import app.septena.transport.SharePreview
import app.septena.ui.PeopleGlyph
import app.septena.ui.sharingCopyText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.util.Date
import java.util.Locale

internal object DesktopProjectSharing {
    private val RAW_TOKEN = Regex("^sp_[A-Za-z0-9_-]{32}\\.[A-Za-z0-9_-]{32}$")
    const val MAX_MEMBER_NAME = 80
    const val SHARE_CREATE_UPSELL_ID = "share_create"

    fun sharingTitle(languageTag: String): String {
        val sharing = RegistryCatalog.document("surfaces").fields["sharing"] as? JsonValue.ObjectValue
        val raw = sharing?.fields?.get("title").stringValue().orEmpty()
        return RegistryCatalog.localizedString(raw, languageTag) ?: raw
    }

    /** Extracts the invite token from an invite URL (`https://api.septena.app/join/...`, `septask://join/...`, `septena://join/...`) or a bare token. */
    fun resolveInviteToken(input: String): String? {
        val trimmed = input.trim()
        if (trimmed.isEmpty()) return null
        return SeptenaShareClient.inviteToken(trimmed) ?: trimmed.takeIf(RAW_TOKEN::matches)
    }

    suspend fun projectShare(store: TaskStore, projectId: String): ProjectShare? =
        ProjectShare.of(store.record(RegistryEntityNames.PROJECT, projectId))

    suspend fun profileName(store: TaskStore): String = runCatching {
        SyncedSettings(store, RegistryPlatformIds.WINDOWS)
            .value(RegistrySettingKeys.WELCOME_NAME)
            .stringValue()
            .orEmpty()
    }.getOrDefault("")

    /** Assigns [taskId] to [memberId] (writing `RegistryEntityFields.Task.ASSIGNED_TO`), or clears assignment when null. */
    suspend fun assignTask(mutator: TaskMutator, taskId: String, memberId: String?): TaskRecord? =
        mutator.assign(taskId, memberId)

    fun errorMessage(failure: Throwable, languageTag: String): String {
        val http = failure as? AccessHttpException
        return when {
            http?.statusCode == 402 -> planUpsell(http.upsell ?: SHARE_CREATE_UPSELL_ID, languageTag)
                ?.let { "${it.first}\n${it.second}" }
                ?: sharingCopyText("failed", languageTag)
            http?.errorCode == "share_full" -> sharingCopyText("full", languageTag)
            http?.statusCode == 404 -> sharingCopyText("invalid", languageTag)
            else -> sharingCopyText("failed", languageTag)
        }
    }

    fun assignActionTitle(languageTag: String): String =
        RegistryCatalog.submenuTitle("task.row", "assign", languageTag).orEmpty()

    fun memberLabel(member: ShareMember, share: ProjectShare, languageTag: String): String {
        val notes = listOfNotNull(
            sharingCopyText("you", languageTag).takeIf { member.id == share.me },
            sharingCopyText("owner", languageTag).takeIf { member.isOwner },
        )
        return if (notes.isEmpty()) member.name else "${member.name} (${notes.joinToString(", ")})"
    }

    fun assigneeLabel(share: ProjectShare?, assignedTo: String?, languageTag: String): String = when {
        share == null || assignedTo.isNullOrBlank() -> sharingCopyText("nobody", languageTag)
        assignedTo == share.me -> sharingCopyText("you", languageTag)
        else -> share.member(assignedTo)?.name ?: sharingCopyText("nobody", languageTag)
    }
}

private enum class DesktopShareConfirm {
    STOP,
    LEAVE,
}

/** Compact header strip on a shared project page showing its members and opening [DesktopShareProjectDialog]. */
@Composable
internal fun DesktopSharedProjectStrip(
    share: ProjectShare,
    languageTag: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val membersText = remember(share, languageTag) {
        val prefix = sharingCopyText("members", languageTag)
        val names = share.members.joinToString(", ") { member ->
            if (member.id == share.me) "${member.name} (${sharingCopyText("you", languageTag)})"
            else member.name
        }
        "$prefix: $names"
    }
    Surface(
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        modifier = modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
        ) {
            PeopleGlyph(tint = MaterialTheme.colorScheme.primary, size = 16.dp)
            Text(
                text = membersText,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            Text(
                text = RegistryCatalog.actionTitle(RegistryActionIds.PROJECT_SHARE, languageTag = languageTag)
                    .orEmpty()
                    .removeSuffix("…"),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.primary,
            )
        }
    }
}

/** Share Project dialog: start sharing, inspect/remove members, generate/copy/revoke invites, stop or leave. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DesktopShareProjectDialog(
    projectId: String,
    taskStore: TaskStore,
    shareClient: SeptenaShareClient?,
    languageTag: String,
    /** Moves after every sync and local write: the row is read again, so a join shows while the sheet is open. */
    dataVersion: Long = 0L,
    onBeforeCreate: (suspend () -> Unit)? = null,
    onAfterMutation: () -> Unit = {},
    onOpenPlanUpsell: ((upsellId: String) -> Unit)? = null,
    onCopyToClipboard: (String) -> Boolean = DesktopAwtActions::copyToClipboard,
    onDismiss: () -> Unit,
    onEnded: () -> Unit = {},
) {
    val scope = rememberCoroutineScope()
    var loaded by remember(projectId) { mutableStateOf(false) }
    var share by remember(projectId) { mutableStateOf<ProjectShare?>(null) }
    var invites by remember(projectId) { mutableStateOf<List<ShareInvite>>(emptyList()) }
    var name by remember(projectId) { mutableStateOf("") }
    var latestInviteUrl by remember(projectId) { mutableStateOf<String?>(null) }
    var working by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var limitUpsellId by remember { mutableStateOf<String?>(null) }
    var confirm by remember { mutableStateOf<DesktopShareConfirm?>(null) }

    fun copy(id: String): String = sharingCopyText(id, languageTag)

    LaunchedEffect(projectId, dataVersion) {
        val (storedShare, initialName) = withContext(Dispatchers.IO) {
            DesktopProjectSharing.projectShare(taskStore, projectId) to DesktopProjectSharing.profileName(taskStore)
        }
        // A row that says "private" does not undo a share just made (as on Android).
        if (storedShare != null || !loaded) share = storedShare
        if (name.isBlank()) name = initialName
        loaded = true
    }

    suspend fun refreshDetails(shareId: String) {
        val client = shareClient ?: return
        val details = withContext(Dispatchers.IO) { client.details(shareId) }
        share = details.share
        invites = details.invites
    }

    val shareId = share?.id
    // The synced row changes when someone joins or leaves: read the details again, so the members and the
    // unused invites update while the sheet is open (#1586).
    val membersKey = share?.members?.joinToString(",") { it.id }
    LaunchedEffect(shareId, shareClient, membersKey) {
        if (shareId == null || shareClient == null) return@LaunchedEffect
        try {
            refreshDetails(shareId)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = DesktopProjectSharing.errorMessage(failure, languageTag)
        }
    }

    fun runAction(block: suspend () -> Unit) {
        if (working) return
        working = true
        error = null
        limitUpsellId = null
        scope.launch {
            try {
                block()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                val http = failure as? AccessHttpException
                if (http?.statusCode == 402) {
                    limitUpsellId = http.upsell ?: DesktopProjectSharing.SHARE_CREATE_UPSELL_ID
                } else {
                    error = DesktopProjectSharing.errorMessage(failure, languageTag)
                }
            } finally {
                working = false
            }
        }
    }

    val current = share
    AlertDialog(
        modifier = Modifier.onPreviewKeyEvent { event ->
            if (!working && event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                onDismiss()
                true
            } else {
                false
            }
        },
        onDismissRequest = { if (!working) onDismiss() },
        title = { Text(DesktopProjectSharing.sharingTitle(languageTag)) },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 460.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                when {
                    shareClient == null -> {
                        Text(copy("signInFirst"), style = MaterialTheme.typography.bodyMedium)
                    }
                    !loaded -> {
                        CircularProgressIndicator()
                    }
                    current == null -> {
                        Text(copy("intro"), style = MaterialTheme.typography.bodySmall)
                        OutlinedTextField(
                            value = name,
                            onValueChange = { name = it.take(DesktopProjectSharing.MAX_MEMBER_NAME) },
                            label = { Text(copy("name")) },
                            singleLine = true,
                            enabled = !working,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Button(
                            enabled = !working && name.isNotBlank(),
                            onClick = {
                                runAction {
                                    onBeforeCreate?.invoke()
                                    val created = withContext(Dispatchers.IO) {
                                        shareClient.create(projectId, name.trim())
                                    }
                                    share = created
                                    onAfterMutation()
                                }
                            },
                        ) {
                            Text(copy("start"))
                        }
                    }
                    else -> {
                        Text(copy("members"), style = MaterialTheme.typography.titleSmall)
                        current.members.forEach { member ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = DesktopProjectSharing.memberLabel(member, current, languageTag),
                                    style = MaterialTheme.typography.bodyMedium,
                                    modifier = Modifier.weight(1f),
                                )
                                if (current.isOwner && !member.isOwner) {
                                    TextButton(
                                        enabled = !working,
                                        onClick = {
                                            runAction {
                                                withContext(Dispatchers.IO) {
                                                    shareClient.endMembership(current.id, member.id)
                                                }
                                                refreshDetails(current.id)
                                                onAfterMutation()
                                            }
                                        },
                                    ) {
                                        Text(copy("remove"))
                                    }
                                }
                            }
                        }

                        if (current.isOwner) {
                            HorizontalDivider()
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                OutlinedButton(
                                    enabled = !working,
                                    onClick = {
                                        runAction {
                                            val made = withContext(Dispatchers.IO) {
                                                shareClient.invite(current.id)
                                            }
                                            invites = invites + made.invite
                                            latestInviteUrl = made.url
                                            onCopyToClipboard(made.url)
                                        }
                                    },
                                ) {
                                    Text(copy("invite"))
                                }
                            }
                            Text(
                                text = copy("inviteNote"),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )

                            latestInviteUrl?.let { url ->
                                Surface(
                                    shape = RoundedCornerShape(8.dp),
                                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
                                    ) {
                                        Text(
                                            text = url,
                                            style = MaterialTheme.typography.bodySmall,
                                            modifier = Modifier.weight(1f),
                                        )
                                        TextButton(onClick = { onCopyToClipboard(url) }) {
                                            Text(
                                                RegistryCatalog.actionTitle(
                                                    RegistryActionIds.TASK_COPY,
                                                    languageTag = languageTag,
                                                ).orEmpty(),
                                            )
                                        }
                                    }
                                }
                            }

                            if (invites.isNotEmpty()) {
                                Text(copy("invites"), style = MaterialTheme.typography.titleSmall)
                                val formatter = remember(languageTag) {
                                    DateFormat.getDateInstance(DateFormat.MEDIUM, Locale.forLanguageTag(languageTag))
                                }
                                invites.forEach { invite ->
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Text(
                                            text = "${copy("expires")} ${formatter.format(Date(invite.expiresAtMs))}",
                                            style = MaterialTheme.typography.bodySmall,
                                            modifier = Modifier.weight(1f),
                                        )
                                        TextButton(
                                            enabled = !working,
                                            onClick = {
                                                runAction {
                                                    withContext(Dispatchers.IO) {
                                                        shareClient.revokeInvite(current.id, invite.id)
                                                    }
                                                    invites = invites - invite
                                                }
                                            },
                                        ) {
                                            Text(copy("revoke"))
                                        }
                                    }
                                }
                            }
                        }

                        HorizontalDivider()
                        val ending = if (current.isOwner) DesktopShareConfirm.STOP else DesktopShareConfirm.LEAVE
                        TextButton(
                            enabled = !working,
                            onClick = { confirm = ending },
                        ) {
                            Text(
                                text = copy(if (current.isOwner) "stop" else "leave"),
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                    }
                }

                limitUpsellId?.let { upsellId ->
                    planUpsell(upsellId, languageTag)?.let { (upsellTitle, upsellDetail) ->
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(
                                modifier = Modifier.fillMaxWidth().padding(10.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Text(upsellTitle, style = MaterialTheme.typography.labelLarge)
                                Text(
                                    upsellDetail,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                if (onOpenPlanUpsell != null) {
                                    TextButton(onClick = { onOpenPlanUpsell(upsellId) }) {
                                        Text(
                                            plansText(
                                                languageTag,
                                                "paywall",
                                                if (upsellId == "share_people") "seePro" else "seePlus",
                                            ),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                error?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                }
            }
        },
        confirmButton = {
            TextButton(enabled = !working, onClick = onDismiss) {
                Text(localized("Done", languageTag))
            }
        },
    )

    confirm?.let { ending ->
        val shared = share ?: return@let
        AlertDialog(
            onDismissRequest = { if (!working) confirm = null },
            title = { Text(copy(if (ending == DesktopShareConfirm.STOP) "stop" else "leave")) },
            text = { Text(copy(if (ending == DesktopShareConfirm.STOP) "stopDetail" else "leaveDetail")) },
            confirmButton = {
                Button(
                    enabled = !working,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.error,
                        contentColor = MaterialTheme.colorScheme.onError,
                    ),
                    onClick = {
                        confirm = null
                        runAction {
                            withContext(Dispatchers.IO) {
                                when (ending) {
                                    DesktopShareConfirm.STOP -> shareClient?.stop(shared.id)
                                    DesktopShareConfirm.LEAVE -> shareClient?.endMembership(shared.id, shared.me)
                                }
                            }
                            onAfterMutation()
                            onDismiss()
                            if (ending == DesktopShareConfirm.LEAVE) onEnded()
                        }
                    },
                ) {
                    Text(copy(if (ending == DesktopShareConfirm.STOP) "stop" else "leave"))
                }
            },
            dismissButton = {
                TextButton(enabled = !working, onClick = { confirm = null }) {
                    Text(localized("Cancel", languageTag))
                }
            },
        )
    }
}

/** Join a Shared Project dialog: paste invite link or token -> preview -> join. */
@Composable
internal fun DesktopJoinShareDialog(
    taskStore: TaskStore,
    shareClient: SeptenaShareClient?,
    languageTag: String,
    initialToken: String? = null,
    onJoined: () -> Unit = {},
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var link by remember(initialToken) { mutableStateOf(initialToken.orEmpty()) }
    var name by remember { mutableStateOf("") }
    var preview by remember { mutableStateOf<SharePreview?>(null) }
    var working by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun copy(id: String): String = sharingCopyText(id, languageTag)
    val token = initialToken ?: DesktopProjectSharing.resolveInviteToken(link)

    LaunchedEffect(Unit) {
        name = withContext(Dispatchers.IO) { DesktopProjectSharing.profileName(taskStore) }
    }

    LaunchedEffect(token, shareClient) {
        preview = null
        error = null
        if (token == null || shareClient == null) return@LaunchedEffect
        try {
            preview = withContext(Dispatchers.IO) { shareClient.preview(token) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = DesktopProjectSharing.errorMessage(failure, languageTag)
        }
    }

    val found = preview
    AlertDialog(
        modifier = Modifier.onPreviewKeyEvent { event ->
            if (!working && event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                onDismiss()
                true
            } else {
                false
            }
        },
        onDismissRequest = { if (!working) onDismiss() },
        title = { Text(copy("joinTitle")) },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 420.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (shareClient == null) {
                    Text(copy("signInFirst"), style = MaterialTheme.typography.bodyMedium)
                } else {
                    if (initialToken == null) {
                        OutlinedTextField(
                            value = link,
                            onValueChange = { link = it },
                            label = { Text(copy("joinLink")) },
                            singleLine = true,
                            enabled = !working,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    when {
                        found != null -> {
                            Text(found.title, style = MaterialTheme.typography.titleMedium)
                            if (found.from.isNotBlank()) {
                                Text(
                                    text = "${copy("sharedBy")} ${found.from}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            OutlinedTextField(
                                value = name,
                                onValueChange = { name = it.take(DesktopProjectSharing.MAX_MEMBER_NAME) },
                                label = { Text(copy("name")) },
                                singleLine = true,
                                enabled = !working,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Text(
                                text = copy("joinDetail"),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        token != null && error == null -> {
                            CircularProgressIndicator()
                        }
                        token == null && link.isNotBlank() -> {
                            Text(
                                text = copy("invalid"),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                    }
                }
                error?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                }
            }
        },
        confirmButton = {
            Button(
                enabled = shareClient != null && found != null && token != null && name.isNotBlank() && !working,
                onClick = {
                    val accepted = token ?: return@Button
                    val client = shareClient ?: return@Button
                    working = true
                    error = null
                    scope.launch {
                        try {
                            withContext(Dispatchers.IO) { client.join(accepted, name.trim()) }
                            onJoined()
                            onDismiss()
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (failure: Exception) {
                            error = DesktopProjectSharing.errorMessage(failure, languageTag)
                        } finally {
                            working = false
                        }
                    }
                },
            ) {
                Text(copy("join"))
            }
        },
        dismissButton = {
            TextButton(enabled = !working, onClick = onDismiss) {
                Text(localized("Cancel", languageTag))
            }
        },
    )
}

/** Assignee picker dialog for a task inside a shared project. */
@Composable
internal fun DesktopAssignTaskDialog(
    share: ProjectShare,
    currentAssigneeId: String?,
    languageTag: String,
    busy: Boolean = false,
    onDismiss: () -> Unit,
    onPick: (String?) -> Unit,
) {
    val title = remember(languageTag) { DesktopProjectSharing.assignActionTitle(languageTag) }
    val nobodyLabel = remember(languageTag) { sharingCopyText("nobody", languageTag) }
    val selectedMemberExists = !currentAssigneeId.isNullOrBlank() && share.member(currentAssigneeId) != null

    AlertDialog(
        modifier = Modifier.onPreviewKeyEvent { event ->
            if (!busy && event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                onDismiss()
                true
            } else {
                false
            }
        },
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(title) },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 320.dp)
                    .verticalScroll(rememberScrollState()),
            ) {
                AssigneeOptionRow(
                    text = nobodyLabel,
                    selected = !selectedMemberExists,
                    enabled = !busy,
                    onClick = { onPick(null) },
                )
                share.members.forEach { member ->
                    AssigneeOptionRow(
                        text = DesktopProjectSharing.memberLabel(member, share, languageTag),
                        selected = member.id == currentAssigneeId,
                        enabled = !busy,
                        onClick = { onPick(member.id) },
                    )
                }
            }
        },
        confirmButton = {},
        dismissButton = {
            TextButton(enabled = !busy, onClick = onDismiss) {
                Text(localized("Cancel", languageTag))
            }
        },
    )
}

@Composable
private fun AssigneeOptionRow(
    text: String,
    selected: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Text(
        text = text,
        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
        color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = enabled, onClick = onClick)
            .padding(vertical = 10.dp),
    )
}
