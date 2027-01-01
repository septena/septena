package app.septena.desktop

import app.septena.core.RegistryCatalog
import app.septena.core.TaskRefAddResult
import app.septena.core.asTaskRecord
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.stringValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Loads every data slice needed to render a task at `PAGE`, `REVIEW`, or `INLINE` depth. */
internal suspend fun loadDesktopEditorState(
    workspace: DesktopTaskWorkspace,
    id: String,
    languageTag: String,
): OpenTaskEditorState {
    val task = workspace.task(id)?.takeIf { it.deletedAt == null }
        ?: throw ShownFailure(RegistryCatalog.localizedString("Task is no longer available.", languageTag) ?: "Task is no longer available.")
    val projectId = task.fields[RegistryEntityFields.Task.PROJECT].stringValue()
    return OpenTaskEditorState(
        task = task.asTaskRecord(),
        conversation = workspace.conversation(id),
        checklistItems = workspace.checklistItems(id),
        availableTags = workspace.tags(),
        references = workspace.references(id),
        liveTaskIds = workspace.liveTaskIds(),
        projectShare = projectId?.let { workspace.projectShare(it) },
        attachments = workspace.attachments(id),
    )
}

/** Applies one or more pending blur/fold text flushes inside the IO/mutex critical section. */
internal suspend fun saveDesktopPendingTexts(
    workspace: DesktopTaskWorkspace,
    flushes: List<DesktopPendingTaskText>,
): Boolean {
    val dirty = flushes.filter { it.title != null || it.notes != null }
    if (dirty.isEmpty()) return false
    for (item in dirty) {
        item.title?.let { workspace.saveTitle(item.taskId, it) }
        item.notes?.let { workspace.saveNotes(item.taskId, it, item.baseNotes) }
    }
    return true
}

/** Host callbacks required by [buildDesktopTaskExtras] so `DesktopTasksContent` stays compact. */
internal class DesktopTaskExtrasHost(
    val workspace: DesktopTaskWorkspace,
    val live: DesktopSyncMode.Live?,
    val lists: () -> DesktopTaskLists,
    val planModel: DesktopPlanModel?,
    val agentRuns: () -> List<app.septena.core.AgentRun>,
    val languageTag: String,
    val savedStatus: String,
    val isBusy: () -> Boolean,
    val onClearError: () -> Unit,
    val onStatus: (String) -> Unit,
    val onListsUpdated: (DesktopTaskLists) -> Unit,
    val onMoveTask: (String) -> Unit,
    val onOpenTask: (String) -> Unit,
    val onOpenUrl: (String) -> Unit,
    val onOpenReviewImage: (String) -> Unit,
    val onOpenPlanUpsell: (String, DesktopPlanTier?) -> Unit,
    val onOpenSettingsPage: (String) -> Unit,
    val onRetryAgentRun: (String, String) -> Unit,
    val onLeaveLocal: (String) -> Unit,
    val runWork: (suspend () -> OpenTaskEditorState, (OpenTaskEditorState) -> Unit) -> Unit,
)

/**
 * Builds [DesktopTaskExtras] for one open task (task page, inline foldout, or Do screen Details).
 * Extracted out of `DesktopTasksContent` to keep its IR / locals count well below JVM limits.
 */
internal fun buildDesktopTaskExtras(
    host: DesktopTaskExtrasHost,
    state: OpenTaskEditorState,
    focusAdd: Boolean = false,
    onAddFocused: () -> Unit = {},
    openPanel: String? = null,
    onPanelOpened: () -> Unit = {},
    onRefreshed: (OpenTaskEditorState) -> Unit,
): DesktopTaskExtras {
    val task = state.task
    val workspace = host.workspace
    val live = host.live
    val languageTag = host.languageTag
    fun runAndRefresh(write: suspend () -> Unit) {
        host.runWork({
            write()
            loadDesktopEditorState(workspace, task.id, languageTag)
        }) { refreshed ->
            onRefreshed(refreshed)
            host.onStatus(host.savedStatus)
        }
    }
    return DesktopTaskExtras(
        focusChecklistAdd = focusAdd,
        onChecklistAddFocused = onAddFocused,
        openPanel = openPanel,
        onPanelOpened = onPanelOpened,
        agentRuns = host.agentRuns().filter { it.taskId == task.id },
        onRetryAgentRun = { runId -> host.onRetryAgentRun(task.id, runId) },
        checklistItems = state.checklistItems,
        onAddChecklistItem = { itemTitle -> runAndRefresh { workspace.addChecklistItem(task.id, itemTitle) } },
        onToggleChecklistItem = { itemId, checked -> runAndRefresh { workspace.toggleChecklistItem(itemId, checked) } },
        onRenameChecklistItem = { itemId, itemTitle -> runAndRefresh { workspace.renameChecklistItem(itemId, itemTitle) } },
        onDeleteChecklistItem = { itemId -> runAndRefresh { workspace.deleteChecklistItem(itemId) } },
        availableTags = state.availableTags,
        onToggleTag = { tagId, selected -> runAndRefresh { workspace.toggleTag(task.id, tagId, selected) } },
        onCreateAndAssignTag = { rawName -> runAndRefresh { workspace.createAndAssignTag(task.id, rawName) } },
        onSetTimeSlot = { startTime, durationMinutes, timeZone ->
            runAndRefresh { workspace.setTimeSlot(task.id, startTime, durationMinutes, timeZone) }
        },
        onSetReminder = { reminderAt, reminderMode ->
            runAndRefresh { workspace.setReminder(task.id, reminderAt, reminderMode) }
        },
        listLabel = desktopTaskListLabel(task, host.lists().places, languageTag),
        onMoveTask = {
            if (!host.isBusy()) {
                host.onClearError()
                host.onMoveTask(task.id)
            }
        },
        onSetWaiting = { name, checkBackDay ->
            host.onLeaveLocal(task.id)
            runAndRefresh { workspace.setWaiting(task.id, name, checkBackDay) }
        },
        onGotItBack = {
            host.onLeaveLocal(task.id)
            runAndRefresh { workspace.gotItBack(task.id) }
        },
        references = state.references,
        liveTaskIds = state.liveTaskIds,
        onAddReference = { input ->
            val (res, updated) = withContext(Dispatchers.IO) {
                val res = workspace.addReference(task.id, input)
                if (res is TaskRefAddResult.Added) {
                    live?.account?.noteLocalChange()
                    val failedRuns = live?.account?.agentRuns?.failedRunsByTask().orEmpty()
                    res to (workspace.lists(languageTag, failedRuns) to loadDesktopEditorState(workspace, task.id, languageTag))
                } else {
                    res to null
                }
            }
            if (updated != null) {
                host.onListsUpdated(updated.first)
                onRefreshed(updated.second)
                host.onStatus(host.savedStatus)
            }
            res
        },
        onRemoveReference = { refId -> runAndRefresh { workspace.removeReference(refId) } },
        onOpenUrl = host.onOpenUrl,
        onOpenTask = host.onOpenTask,
        onCopyText = { text -> DesktopAwtActions.copyToClipboard(text) },
        loadHistory = live?.let { l -> { tid -> loadTaskHistory(l.taskBackendClient, workspace.taskStore, tid) } },
        projectShare = state.projectShare,
        onAssignMember = { memberId -> runAndRefresh { workspace.assignTask(task.id, memberId) } },
        attachments = state.attachments,
        fileSyncInPlan = host.planModel?.let { model ->
            if (model.plan == null) null else model.isPlusOrHigher || (model.attachmentsGb ?: 0.0) > 0.0
        },
        onAttachFile = { path -> runAndRefresh { workspace.attachFile(task.id, path) } },
        onOpenAttachment = { item ->
            val path = withContext(Dispatchers.IO) { workspace.openAttachment(item.record) }
            DesktopAwtActions.openFile(path)
        },
        onDownloadAttachment = { item, destinationPath ->
            withContext(Dispatchers.IO) { workspace.downloadAttachment(item.record, destinationPath) }
            host.onStatus(host.savedStatus)
        },
        onRemoveAttachment = { item -> runAndRefresh { workspace.removeAttachment(item.record) } },
        onLoadReviewImage = workspace::loadReviewImage,
        onOpenReviewImage = host.onOpenReviewImage,
        onOpenPlanUpsell = { upsellId ->
            host.onOpenPlanUpsell(upsellId, DesktopPlanRegistry.recommendedTier(upsellId, host.planModel?.plan))
        },
        onOpenSettingsPage = host.onOpenSettingsPage,
    )
}
