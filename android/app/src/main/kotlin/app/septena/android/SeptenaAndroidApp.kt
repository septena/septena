package app.septena.android

import android.app.Application
import androidx.sqlite.db.SupportSQLiteDatabase
import app.cash.sqldelight.driver.android.AndroidSqliteDriver
import app.septena.android.auth.AppCredentials
import app.septena.android.auth.LastAccountStore
import app.septena.android.auth.SessionStore
import app.septena.android.doing.DoController
import app.septena.android.reminders.TaskReminderScheduler
import app.septena.android.search.AndroidSpotlightIndexer
import app.septena.android.search.SeptenaShortcuts
import app.septena.android.sync.SyncController
import app.septena.android.sync.SyncLiveCoordinator
import app.septena.android.ui.AppearanceStore
import app.septena.core.ConversationMutator
import app.septena.core.ConversationRules
import app.septena.core.DoSessionMutator
import app.septena.core.JsonValue
import app.septena.core.RecurrenceRules
import app.septena.core.StatClock
import app.septena.core.RegistryEntityMutator
import app.septena.core.ReviewGroupIds
import app.septena.core.SyncRecord
import app.septena.core.SyncedSettings
import app.septena.core.SyncedSettingsMutator
import app.septena.core.SystemDayClock
import app.septena.core.TaskConversation
import app.septena.core.TaskMutator
import app.septena.core.TaskUndoHistory
import app.septena.core.TaskRefAddResult
import app.septena.core.TaskRefLookup
import app.septena.core.TaskRefMutator
import app.septena.core.TaskSnapshot
import app.septena.core.TaskSyncEngine
import app.septena.core.TaskTouchRules
import app.septena.core.TaskViewRules
import app.septena.core.UuidTaskIdGenerator
import app.septena.core.WireTimestamp
import app.septena.core.booleanValue
import app.septena.core.stringValue
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.store.SqlDelightTaskStore
import app.septena.store.db.SeptenaDatabase
import app.septena.transport.SeptenaAccessClient
import app.septena.transport.SeptenaAuthClient
import app.septena.transport.SeptenaAvatarClient
import app.septena.transport.SeptenaShareClient
import app.septena.transport.SeptenaSupportClient
import app.septena.transport.SeptenaTaskBackendClient
import app.septena.transport.SyncLiveSocket
import app.septena.transport.UrlConnectionSyncTransport
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class SeptenaAndroidApp : Application() {
    val graph: AndroidAppGraph by lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        AndroidAppGraph(this)
    }

    override fun onCreate() {
        super.onCreate()
        val receipts = getSharedPreferences("agentReads", MODE_PRIVATE)
        app.septena.ui.AgentReads.load = { receipts.getLong(it, 0L) }
        app.septena.ui.AgentReads.save = { id, seq -> receipts.edit().putLong(id, seq).apply() }
        // Start warming registries and the active-task SQLite cache before Activity.onCreate.
        graph.prewarm()
    }
}

/** The most rows `POST /v1/stats/seed` takes (docs/USER_STATS_SPEC.md §5.1); a longer seed sends the newest. */
private const val STAT_SEED_MAX_ROWS = 15_000

class AndroidAppGraph(application: Application) {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    /** `X-Septena-Version`: "<marketing> (<build>)", the same form as iOS and Mac. */
    private val clientVersion: String = runCatching {
        val info = application.packageManager.getPackageInfo(application.packageName, 0)
        "${info.versionName ?: "0.0.0"} (${info.longVersionCode})"
    }.getOrNull() ?: "0.0.0 (0)"

    private val driver = AndroidSqliteDriver(
        schema = SeptenaDatabase.Schema,
        context = application,
        name = "septena-android.db",
        callback = object : AndroidSqliteDriver.Callback(SeptenaDatabase.Schema) {
            override fun onConfigure(db: SupportSQLiteDatabase) {
                super.onConfigure(db)
                db.enableWriteAheadLogging()
            }

            override fun onOpen(db: SupportSQLiteDatabase) {
                super.onOpen(db)
                db.execSQL("PRAGMA synchronous = NORMAL")
                db.query("PRAGMA busy_timeout = 5000").close()
            }
        },
    )
    val taskStore = SqlDelightTaskStore(driver)
    val clock = SystemDayClock()
    val ids = UuidTaskIdGenerator()
    val doSessions = DoSessionMutator(taskStore, clock, ids)
    val taskMutator = TaskMutator(taskStore, clock, ids, doSessions)
    val taskUndoHistory = TaskUndoHistory()
    val importLedger = app.septena.core.importing.ImportLedger(java.io.File(application.filesDir, "imports"))
    val deviceSettings = app.septena.android.ui.AndroidDeviceSettings(application)
    val inboxZeroBudget = app.septena.android.ui.AndroidInboxZeroBudget(application)
    val filingSuggestions = app.septena.android.ui.FilingSuggestionEngine(application)
    val registryEntityMutator = RegistryEntityMutator(taskStore, clock, ids)
    val taskRefMutator = TaskRefMutator(taskStore, clock, ids)
    val taskRefLookup = TaskRefLookup(taskStore)
    val conversationMutator = ConversationMutator(taskStore, ids)
    val recurrenceRules = RecurrenceRules
    val conversationRules = ConversationRules
    val syncedSettings = SyncedSettings(taskStore)
    val syncedSettingsMutator = SyncedSettingsMutator(taskStore, ids)
    val fadeSweepStore = app.septena.android.ui.FadeSweepStore(application, syncedSettings, syncedSettingsMutator)

    val auth = SeptenaAuthClient(clientVersion)
    val credentials = AppCredentials(
        SessionStore(application),
        auth,
        LastAccountStore(application),
        beforeAdopt = ::finishPendingWipe,
    )
    private val transport = UrlConnectionSyncTransport(credentials, clientVersion)

    init {
        // User stats (docs/USER_STATS_SPEC.md §5): without an account this device counts its own
        // writes; signed in, the server counts and the pull brings the table.
        taskStore.localStatClock = { if (credentials.signedIn.value) null else StatClock.device(clock) }
    }
    val access = SeptenaAccessClient(credentials, clientVersion)
    val shares = SeptenaShareClient(access)
    /** The account's avatar and the members' photos (#857). */
    val avatars = AvatarStore(application, SeptenaAvatarClient(credentials, clientVersion), appScope)
    /** The beta (ADR 0064, ADR 0079): the Today card with the checklist inside. */
    internal val beta = app.septena.android.ui.BetaModel(app.septena.transport.SeptenaBetaClient(access), appScope)
    /** Contact Support (ADR 0054): the client and this device's support key. */
    val support = SeptenaSupportClient(credentials, clientVersion)
    val supportKeys = app.septena.android.auth.SupportKeyStore(application)
    /** Where the person is (screen, open task), for support diagnostics (SUPPORT_SPEC §11.3). */
    internal val supportWhere = app.septena.android.ui.SupportWhere()
    val taskBackend = SeptenaTaskBackendClient(credentials, clientVersion)
    val attachments = TaskAttachmentStore(application, taskStore, registryEntityMutator, clock, taskBackend)
    val accountWipe = AccountWipe(application, taskStore, attachments, taskUndoHistory)
    val reminders = TaskReminderScheduler(application, taskStore)
    /** Android 12+ AppSearch platform storage index for launcher search (docs/SPOTLIGHT_SPEC.md, #1555). */
    val spotlight = AndroidSpotlightIndexer(application, taskStore, clock, deviceSettings, credentials, appScope)
    /** The open level offers of this account (ADR 0098), as the last pull sent them. */
    val levelOffers = app.septena.core.LevelOfferBoard()
    /** The newest 20 agent runs per task (`agentRuns=1`, #1914), as the last pull sent them. */
    val agentRuns = app.septena.core.AgentRunBoard()
    val sync = SyncController(TaskSyncEngine(taskStore, transport, clock, levelOffers, agentRuns) { reminders.notifyReview(it) }, appScope, afterSync = ::afterSync)
    private val liveSocket = SyncLiveSocket(credentials, clientVersion)
    val liveSync = SyncLiveCoordinator(
        sync = sync,
        signedIn = credentials.signedIn,
        currentCursor = { taskStore.syncCursor() },
        connectSocket = liveSocket::connectAndListen,
        scope = appScope,
    )
    val appearance = AppearanceStore(deviceSettings, syncedSettings, syncedSettingsMutator, sync, clock, appScope)
    val firstRun = FirstRunState(application, taskStore, syncedSettings, syncedSettingsMutator, clock)

    /** One-shot OIDC callback from `septena://auth/callback?oidc_code=...` (ADR 0047). */
    data class OidcCallback(val code: String?, val error: String?)
    val pendingOidcCallback = kotlinx.coroutines.flow.MutableStateFlow<OidcCallback?>(null)

    /** Finishes the wipe of a deleted account that failed earlier (`AccountWipe`); nothing to do otherwise. */
    suspend fun finishPendingWipe() {
        if (accountWipe.finishIfPending()) sync.noteLocalChange()
    }

    /** The app day the fade pass last ran in this process. */
    @Volatile private var lastFadePassDay: String? = null
    private val prewarmed = java.util.concurrent.atomic.AtomicBoolean(false)

    /** Starts warming startup registries and active-task caches in parallel with Compose's first frame. */
    fun prewarm() {
        if (!prewarmed.compareAndSet(false, true)) return
        appScope.launch(Dispatchers.Default) {
            runCatching { app.septena.core.RegistryCatalog.prewarmStartup() }
        }
        appScope.launch(Dispatchers.IO) {
            runCatching {
                taskStore.activeTasks()
                taskStore.records(RegistryEntityNames.AREA)
                taskStore.records(RegistryEntityNames.PROJECT)
                taskStore.records(RegistryEntityNames.CONVO)
                taskStore.allTurnsByTask()
                taskStore.records(RegistryEntityNames.CHECKLIST_ITEM)
                taskStore.records(RegistryEntityNames.TASK_REF)
                taskStore.records(RegistryEntityNames.DO_SESSION)
                taskStore.records(RegistryEntityNames.TAG)
            }
        }
    }

    /**
     * After each sync: attachment uploads, then the daily fade pass once per
     * app day (docs/TASK_FADE_SPEC.md §4, as iOS runFadePassIfDue). The pass
     * runs after a pull, so it sees other devices' touches first. A skipped or failed pass tries again
     * after the next sync. True asks for one more sync, which pushes what the
     * pass or the uploads changed.
     */
    private suspend fun afterSync(): Boolean {
        // An avatar edit made offline goes up once the device syncs again (#857).
        avatars.requestFlush()
        val uploads = attachments.afterSync()
        if (!credentials.signedIn.value) return uploads
        val changed = sendStatSeedIfDue() || uploads
        val day = clock.today(clock.now()).toString()
        if (lastFadePassDay == day) return changed
        val faded = taskMutator.runFadePass(conversations())
        lastFadePassDay = day
        return changed || faded > 0
    }

    /**
     * The first sign-in of a device that counted on its own: once its local tasks are up (an empty
     * outbox), its counts go to `POST /v1/stats/seed`, once (docs/USER_STATS_SPEC.md §5.1). The server
     * may ignore the seed (`seeded: false`); that ends it too. A network failure tries again after the
     * next sync. True asks for one more sync, which pulls the seeded table.
     */
    private suspend fun sendStatSeedIfDue(): Boolean {
        val rows = taskStore.pendingStatSeed() ?: return false
        if (taskStore.outboxCount() > 0) return false
        val seeded = try {
            transport.seedStatDays(rows.takeLast(STAT_SEED_MAX_ROWS))
        } catch (failure: app.septena.transport.SyncHttpException) {
            if (failure.statusCode !in 400..499 || failure.statusCode == 429) return false
            false
        } catch (_: java.io.IOException) {
            return false
        }
        taskStore.clearPendingStatSeed()
        return seeded
    }

    /** Every task's conversation, by task id. */
    suspend fun conversations(): Map<String, TaskConversation> {
        val turnsByTask = taskStore.allTurnsByTask()
        return taskStore.records(RegistryEntityNames.CONVO)
            .filter { it.deletedAt == null }
            .mapNotNull { r -> runCatching { r.id to TaskConversation.from(r, turnsByTask[r.id].orEmpty()) }.getOrNull() }
            .toMap()
    }

    /**
     * The completion settle and the leave motion of every task list (docs/TASK_LEAVE_MOTION_SPEC.md).
     * The system "Remove animations" setting (animator scale 0) is Reduce Motion here (spec §5.6).
     */
    val taskLeave = app.septena.core.TaskLeaveStore(
        scope = appScope,
        reduceMotion = {
            android.provider.Settings.Global.getFloat(
                application.contentResolver,
                android.provider.Settings.Global.ANIMATOR_DURATION_SCALE,
                1f,
            ) == 0f
        },
    )
    val doing = DoController(
        context = application,
        store = taskStore,
        sessions = doSessions,
        tasks = taskMutator,
        clock = clock,
        sync = sync,
        reminders = reminders,
        scope = appScope,
        captureTaskEdit = { id, write -> captureTaskEdit(id, mutation = write) },
        completeTask = ::completeTask,
    ).also { it.start() }

    val ratingPrompt = RatingPromptController(
        store = SharedPreferencesRatingPromptStore(
            application.getSharedPreferences("septena_rating_prompt", android.content.Context.MODE_PRIVATE),
        ),
    ).also { prompt ->
        // Reopen, cancel and delete right after a completion drop the pending sheet (settle delay).
        taskMutator.onFriction = { prompt.cancelPending() }
    }

    /** Runs a write that must outlive the screen that asked for it. */
    fun launch(write: suspend () -> Unit) {
        appScope.launch(Dispatchers.IO) { runCatching { write() } }
    }

    init {
        // Timed reminders follow the store: every sync and every local write
        // bumps dataVersion, and the alarms are armed again (#362). A burst of
        // bumps runs one reconcile; defer past initial boot so the UI loads first.
        appScope.launch {
            sync.dataVersion.collectLatest {
                delay(1500)
                runCatching { reminders.reconcile() }
                runCatching { app.septena.android.widgets.SeptenaWidgetUpdater.refreshAll(application) }
                spotlight.scheduleReconcile(immediate = true)
            }
        }
    }

    init {
        // Device settings changes (e.g. toggling spotlightEnabled off/on) update AppSearch at once.
        appScope.launch {
            deviceSettings.changes.collect { spotlight.onSettingsChanged() }
        }
    }

    init {
        // Dynamic launcher shortcuts follow the current Do state (Today, New task, active Do; #1555).
        appScope.launch {
            doing.ui.collect { ui ->
                val showDo = credentials.signedIn.value || credentials.lastUserId() == null
                SeptenaShortcuts.update(application, ui.current, showDo = showDo)
            }
        }
    }

    init {
        // The avatar cache belongs to one account: read it after sign-in, drop it on sign-out (#857).
        appScope.launch {
            credentials.userId.collect { userId ->
                if (userId.isNullOrBlank()) avatars.signedOut() else avatars.signedIn(userId)
            }
        }
    }

    init {
        // The server ended the session: wipe the account here and show the first run (#1593).
        appScope.launch {
            credentials.sessionEnded.collect { runCatching { sessionEndedByServer() } }
        }
    }

    init {
        // Another account must not inherit this one's fade pass day or sweep state.
        appScope.launch {
            credentials.signedIn.collect { signedIn ->
                ReviewSyncJob.configure(application, signedIn)
                val showDo = signedIn || credentials.lastUserId() == null
                SeptenaShortcuts.update(application, doing.ui.value.current, showDo = showDo)
                if (!signedIn) {
                    forgetAccountScopedState()
                } else {
                    spotlight.scheduleReconcile()
                }
            }
        }
    }

    /** Drops the state that belongs to one account: on sign-out, and when another account replaces this one. */
    fun forgetAccountScopedState() {
        lastFadePassDay = null
        levelOffers.clear()
        agentRuns.clear()
        taskStore.resetStatSeed()
        fadeSweepStore.forgetAccount()
        spotlight.clearAllAsync()
    }

    /**
     * Wraps a user gesture's task write: it stamps the fade clock, and undo captures the edit and the
     * stamp as one step. Sync and background code call mutators directly and never enter this path.
     */
    suspend fun captureTaskEdit(taskId: String, touches: Boolean = true, mutation: suspend () -> Unit) =
        captureTaskEdits(listOf(taskId), touches) { mutation() }

    /**
     * A user gesture that Android does not undo (checklist, references, attachments, a conversation
     * turn): it stamps the fade clock and records nothing, so Undo never takes back only the stamp.
     */
    suspend fun touchTask(taskId: String) {
        taskMutator.touch(taskId)
    }

    /** The user adds a reference to a task that exists. */
    suspend fun addTaskRef(taskId: String, input: String): TaskRefAddResult {
        val result = taskRefMutator.add(taskId, input)
        if (result is TaskRefAddResult.Added) touchTask(taskId)
        return result
    }

    /** The fade clock of an edit that began at [before]; see [TaskTouchRules]. */
    private suspend fun stampTouch(before: SyncRecord?) {
        val after = before?.let { taskStore.record(RegistryEntityNames.TASK, it.id) } ?: return
        if (TaskTouchRules.stamps(before, after)) {
            taskMutator.touch(before.id, deferred = TaskTouchRules.isDefer(before, after))
        }
    }

    /**
     * Opening a faded task keeps it (docs/TASK_FADE_SPEC.md §4), as Faded ▸ Keep. False when the task
     * is not faded.
     */
    suspend fun keepFadedOnOpen(taskId: String): Boolean {
        val task = taskStore.record(RegistryEntityNames.TASK, taskId)?.let { TaskSnapshot.from(it) } ?: return false
        if (TaskViewRules.reviewGroup(task, conversationGroup = null) != ReviewGroupIds.FADED) return false
        captureTaskEdit(taskId) { taskMutator.keepFaded(taskId) }
        return true
    }

    init {
        // Remote attachment deletes drop the local row when sync applies them
        // (plan_pull_row drops non-task rows), so free the cached file here.
        taskStore.onRemoteDelete = { entity, id ->
            if (entity == RegistryEntityNames.ATTACHMENT) attachments.deleteLocalCopy(id)
        }
    }

    /**
     * Every way a user completes a task (checkbox, menu, selection, notification, widget, task page)
     * ends here, as one undo step. A task in Review is accepted (docs/REVIEW_SPEC.md §4): that also
     * acknowledges any MCP provenance and moves the conversation to `agent_assisted_done`. The store sets that end state on a plain completion too, so only a
     * conversation write here lets Undo put the task back in Review. False when nothing was open.
     */
    suspend fun completeTasks(taskIds: Collection<String>): Boolean {
        taskLeave.noteLocal(taskIds)
        val edits = mutableListOf<TaskUndoHistory.Edit>()
        try {
            for (taskId in taskIds) {
                val convo = taskStore.record(RegistryEntityNames.CONVO, taskId)
                val inReview = convo != null && TaskConversation.needsHumanReview(convo)
                val edit = captureTaskAndConvo(taskId) {
                    if (!inReview) {
                        taskMutator.complete(taskId) != null
                    } else if (taskMutator.acceptReview(taskId) != null) {
                        conversationMutator.update(
                            taskId,
                            mapOf(
                                RegistryEntityFields.Convo.END_STATE to
                                    JsonValue.StringValue(RegistryEntityEnums.ConvoEndState.AGENT_ASSISTED_DONE),
                            ),
                        )
                        true
                    } else {
                        false
                    }
                }
                if (edit != null) edits += edit
            }
        } finally {
            withContext(NonCancellable) { taskUndoHistory.recordTaskAndConvoEdits(edits) }
        }
        if (edits.isNotEmpty()) {
            ratingPrompt.recordSatisfaction()
        }
        return edits.isNotEmpty()
    }

    suspend fun completeTask(taskId: String): Boolean = completeTasks(listOf(taskId))

    /**
     * A check from a surface over the list (the inline foldout, the task page): the row settles in
     * its list as a check on the row does (docs/DesignSpec.md §9). A Checklist row moves at once (#860).
     */
    suspend fun completeTaskSettling(taskId: String): Boolean {
        val settles = !taskMutator.isChecklistRow(taskId)
        if (settles) taskLeave.settle(taskId)
        val completed = try {
            completeTask(taskId)
        } catch (failure: Throwable) {
            if (settles) taskLeave.cancel(taskId)
            throw failure
        }
        if (!completed && settles) taskLeave.cancel(taskId)
        return completed
    }

    /** Reopens a completed or cancelled task (e.g. unchecking during the completion settle window). */
    suspend fun reopenTask(taskId: String) {
        captureTaskEdit(taskId) { taskMutator.reopen(taskId) }
    }

    /** The task, with its fade clock, and its conversation around [write]; null when [write] did nothing. */
    private suspend fun captureTaskAndConvo(taskId: String, write: suspend () -> Boolean): TaskUndoHistory.Edit? {
        val beforeTask = taskStore.record(RegistryEntityNames.TASK, taskId) ?: return null
        val beforeConvo = taskStore.record(RegistryEntityNames.CONVO, taskId)
        val nextId = newOccurrenceId(taskId)
        if (!write()) return null
        stampTouch(beforeTask)
        return TaskUndoHistory.Edit(
            taskId = taskId,
            beforeTask = beforeTask,
            afterTask = taskStore.record(RegistryEntityNames.TASK, taskId),
            beforeConvo = beforeConvo,
            afterConvo = taskStore.record(RegistryEntityNames.CONVO, taskId),
            spawned = nextId?.let { taskStore.record(RegistryEntityNames.TASK, it) },
        )
    }

    /**
     * The id of the next row a completion or cancel of [taskId] would create now, when no such row exists
     * yet; Undo then takes that row back if nobody touched it (#915).
     */
    private suspend fun newOccurrenceId(taskId: String): String? {
        val nextId = taskMutator.nextOccurrenceId(taskId) ?: return null
        return nextId.takeIf { taskStore.record(RegistryEntityNames.TASK, it) == null }
    }

    /**
     * One unified Send back (#412, #415): appends the user's note, reopens the
     * conversation for Claude, stamps the fade clock, and records a single undo
     * step restoring both task and conversation state.
     */
    suspend fun sendBackReview(taskId: String, note: String): Boolean {
        val clean = note.trim()
        if (clean.isEmpty()) return false
        val edit = captureTaskAndConvo(taskId) {
            conversationMutator.appendTurn(
                taskId,
                mapOf(
                    "role" to JsonValue.StringValue(RegistryEntityEnums.ConvoTurnRole.USER),
                    "step" to JsonValue.StringValue(RegistryEntityEnums.ConvoTurnStep.WORK),
                    "note" to JsonValue.StringValue(clean),
                    "ts" to JsonValue.StringValue(WireTimestamp.format(clock.now())),
                ),
            )
            conversationMutator.update(
                taskId,
                mapOf(
                    RegistryEntityFields.Convo.END_STATE to
                        JsonValue.StringValue(RegistryEntityEnums.ConvoEndState.OPEN),
                    RegistryEntityFields.Convo.END_STATE_NOTE to JsonValue.Null,
                    RegistryEntityFields.Convo.STOPPED_AT to JsonValue.Null,
                    RegistryEntityFields.Convo.ASSIGNEE to
                        JsonValue.StringValue(RegistryEntityEnums.ConvoAssignee.CLAUDE),
                ),
            )
            taskMutator.touch(taskId)
            true
        } ?: return false
        taskUndoHistory.recordTaskAndConvoEdits(listOf(edit))
        return true
    }

    /**
     * Review ▸ Tracked ▸ Bring Back (ADR 0066, docs/REVIEW_SPEC.md §2): the user sets the
     * conversation's end state to `open`, so the task is back in its lists. Same write path and undo
     * step as [sendBackReview]. False when the task is not tracked.
     */
    suspend fun bringBackTracked(taskId: String): Boolean {
        val convo = taskStore.record(RegistryEntityNames.CONVO, taskId) ?: return false
        if (convo.deletedAt != null ||
            convo.fields[RegistryEntityFields.Convo.END_STATE].stringValue() != RegistryEntityEnums.ConvoEndState.DECOMPOSED
        ) {
            return false
        }
        val edit = captureTaskAndConvo(taskId) {
            conversationMutator.update(
                taskId,
                mapOf(
                    RegistryEntityFields.Convo.END_STATE to
                        JsonValue.StringValue(RegistryEntityEnums.ConvoEndState.OPEN),
                    // The note belongs to `decomposed`, as on Apple and web.
                    RegistryEntityFields.Convo.END_STATE_NOTE to JsonValue.Null,
                ),
            )
            taskMutator.touch(taskId)
            true
        } ?: return false
        taskUndoHistory.recordTaskAndConvoEdits(listOf(edit))
        return true
    }

    /**
     * Runs one gesture's write on each of [taskIds], stamps their fade clocks and records the lot as
     * one undo step. [touches] is false for Let Go, which drops the task instead of keeping it. A write that throws stops the batch; the tasks already
     * written stay recorded, so Undo still reverts them.
     */
    suspend fun captureTaskEdits(
        taskIds: Collection<String>,
        touches: Boolean = true,
        mutation: suspend (String) -> Unit,
    ) {
        // A row this gesture makes leave its list is a local leave: no announcement (spec §6).
        taskLeave.noteLocal(taskIds)
        val edits = mutableListOf<Pair<SyncRecord?, SyncRecord?>>()
        val spawned = mutableListOf<SyncRecord>()
        try {
            for (taskId in taskIds) {
                val before = taskStore.record(RegistryEntityNames.TASK, taskId)
                val nextId = newOccurrenceId(taskId)
                mutation(taskId)
                if (touches) stampTouch(before)
                edits += before to taskStore.record(RegistryEntityNames.TASK, taskId)
                nextId?.let { taskStore.record(RegistryEntityNames.TASK, it) }?.let { spawned += it }
            }
        } finally {
            withContext(NonCancellable) { taskUndoHistory.recordEdits(edits, spawned) }
        }
    }
}
