package app.septena.android

import app.septena.core.SyncOperation
import app.septena.core.UuidTaskIdGenerator
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.stringValue
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

/**
 * What local mode seeded (ADR 0077 §2, #943): the starter project, its tasks (id to the title it was seeded
 * with), and the time the seed finished. The mark exists only between a local-mode seed and the first sign-in
 * that settles it.
 */
internal data class StarterMark(
    val projectId: String,
    val tasks: Map<String, String>,
    val title: String,
    val notes: String?,
    val seededAtMs: Long,
    /** The tasks that wait for an account (title to notes). Empty in a mark from an older version. */
    val later: List<Pair<String, String?>> = emptyList(),
) {
    fun toJson(): String = JSONObject()
        .put("projectId", projectId)
        .put("tasks", JSONObject(tasks))
        .put("title", title)
        .put("notes", notes ?: JSONObject.NULL)
        .put("seededAtMs", seededAtMs)
        .put(
            "later",
            JSONArray(later.map { (title, notes) -> JSONObject().put("title", title).put("notes", notes ?: JSONObject.NULL) }),
        )
        .toString()

    companion object {
        fun fromJson(source: String): StarterMark? = runCatching {
            val json = JSONObject(source)
            val tasks = json.getJSONObject("tasks")
            StarterMark(
                projectId = json.getString("projectId"),
                tasks = tasks.keys().asSequence().associateWith { tasks.getString(it) },
                title = json.getString("title"),
                notes = if (json.isNull("notes")) null else json.getString("notes"),
                seededAtMs = json.getLong("seededAtMs"),
                later = json.optJSONArray("later")?.let { rows ->
                    (0 until rows.length()).map { index ->
                        val row = rows.getJSONObject(index)
                        row.getString("title") to if (row.isNull("notes")) null else row.getString("notes")
                    }
                }.orEmpty(),
            )
        }.getOrNull()
    }
}

/**
 * The starter project on the first sign-in from local mode, as on Apple (`StarterOnSignIn.swift`) and web
 * (`starterOnSignIn.ts`). Local mode seeds "Welcome to Septena" before the device knows an account, and the
 * first sign-in sends every local row to the account. When that account already finished its first run (the
 * synced `onboardedAt` is set), an untouched starter project is noise there, so the device drops it before the
 * outbox drains. A starter project the person used goes to the account like every other row. An account that
 * did not finish its first run gets the stamp now: this sign-in is its first run.
 */
internal object StarterOnSignIn {
    /** How long the sign-in waits to read the account before it settles on the next launch. */
    private const val PULL_WAIT_MS = 15_000L

    /**
     * Settles local mode after the first sign-in. Reads the account without pushing, drops or keeps the
     * starter project, stamps an account that was not set up, then ends local mode's wait. No answer in time
     * leaves everything as it is, and the next launch tries again. [syncPaused]: the caller already holds the
     * sync paused (the sign-in itself).
     */
    suspend fun settle(graph: AndroidAppGraph, syncPaused: Boolean = false) {
        val state = graph.firstRun
        if (!state.localSignInPending()) return
        if (!syncPaused) graph.sync.pause()
        try {
            val answered = withTimeoutOrNull(PULL_WAIT_MS) {
                graph.sync.pullOnly()
                true
            }
            if (answered != true) return
            val onboarded = state.accountIsOnboarded()
            val mark = state.starterMarkJson()?.let(StarterMark::fromJson)
            if (mark != null && onboarded && shouldDrop(graph, mark)) drop(graph, mark)
            if (!onboarded) state.stampAccountOnboarded(graph)
            // Cleared first: a retry after a failure must not add the tasks twice.
            state.clearStarterMark()
            if (mark != null && !onboarded) addWaitingTasks(graph, mark)
            state.clearLocalSignInPending()
        } finally {
            if (!syncPaused) graph.sync.resume()
        }
    }

    /**
     * Adds the starter tasks that need an account (connect an agent, open a second device), which local mode
     * left out. A project the person deleted or closed gets nothing back.
     */
    private suspend fun addWaitingTasks(graph: AndroidAppGraph, mark: StarterMark) {
        val project = graph.taskStore.record(RegistryEntityNames.PROJECT, mark.projectId) ?: return
        val status = project.fields[RegistryEntityFields.Project.STATUS].stringValue() ?: RegistryEntityEnums.ProjectStatus.ACTIVE
        if (project.deletedAt != null || status != RegistryEntityEnums.ProjectStatus.ACTIVE) return
        for ((title, notes) in mark.later) {
            graph.taskMutator.create(title = title, project = mark.projectId, notes = notes)
        }
        if (mark.later.isNotEmpty()) graph.sync.noteLocalChange()
    }

    /**
     * True when the starter project goes: the person never touched it. Any doubt keeps it: a kept starter
     * project is the old behavior, a dropped one the person used would be lost work.
     */
    private suspend fun shouldDrop(graph: AndroidAppGraph, mark: StarterMark): Boolean {
        val store = graph.taskStore
        val project = store.record(RegistryEntityNames.PROJECT, mark.projectId) ?: return false
        val p = project.fields
        val projectOpen = (p[RegistryEntityFields.Project.STATUS].stringValue() ?: RegistryEntityEnums.ProjectStatus.ACTIVE) ==
            RegistryEntityEnums.ProjectStatus.ACTIVE
        if (project.deletedAt != null || !projectOpen) return false
        if (p[RegistryEntityFields.Project.AREA].stringValue() != null) return false
        if (p[RegistryEntityFields.Project.TITLE].stringValue() != mark.title) return false
        if (p[RegistryEntityFields.Project.NOTES].stringValue() != mark.notes) return false

        val tasks = store.records(RegistryEntityNames.TASK)
        // A task added to the project is a touch.
        val inProject = tasks.filter {
            it.deletedAt == null && it.fields[RegistryEntityFields.Task.PROJECT].stringValue() == mark.projectId
        }
        if (inProject.any { it.id !in mark.tasks }) return false
        for ((id, seededTitle) in mark.tasks) {
            // A seeded task that is gone is a touch.
            val task = tasks.firstOrNull { it.id == id } ?: return false
            val f = task.fields
            val open = (f[RegistryEntityFields.Task.STATUS].stringValue() ?: RegistryEntityEnums.TaskStatus.OPEN) ==
                RegistryEntityEnums.TaskStatus.OPEN
            if (task.deletedAt != null || !open) return false
            // A seeded task sits in the project, or in the Inbox (the starter Inbox task, ADR 0087).
            val filedIn = f[RegistryEntityFields.Task.PROJECT].stringValue()
            val inPlace = filedIn == mark.projectId ||
                (filedIn == null && f[RegistryEntityFields.Task.AREA].stringValue() == null)
            if (!inPlace || f[RegistryEntityFields.Task.TITLE].stringValue() != seededTitle) return false
            val touched = f[RegistryEntityFields.Task.TOUCHED_AT].stringValue()
            if (touched != null) {
                val at = runCatching { Instant.parse(touched).toEpochMilli() }.getOrNull() ?: return false
                if (at > mark.seededAtMs) return false
            }
            // Seeding writes only provider turns: a user turn is an answer.
            if (store.turns(id).any {
                    it.fields["role"].stringValue() != RegistryEntityEnums.ConvoTurnRole.PROVIDER
                }
            ) {
                return false
            }
        }
        // A checklist item, a link or a file on a starter task is a touch.
        val ids = mark.tasks.keys
        if (hasRowFor(store.records(RegistryEntityNames.CHECKLIST_ITEM), RegistryEntityFields.ChecklistItem.TASK_ID, ids)) return false
        if (hasRowFor(store.records(RegistryEntityNames.TASK_REF), RegistryEntityFields.TaskRef.TASK_ID, ids)) return false
        if (hasRowFor(store.records(RegistryEntityNames.ATTACHMENT), RegistryEntityFields.Attachment.TASK_ID, ids)) return false
        return true
    }

    private fun hasRowFor(rows: List<app.septena.core.SyncRecord>, taskIdField: String, ids: Set<String>): Boolean =
        rows.any { it.deletedAt == null && it.fields[taskIdField].stringValue() in ids }

    /** Removes the untouched starter project and its tasks, and their queued changes, before the outbox drains. */
    private suspend fun drop(graph: AndroidAppGraph, mark: StarterMark) {
        for (id in mark.tasks.keys) graph.taskMutator.purge(id)
        graph.taskStore.purgeLocalAndEnqueue(
            RegistryEntityNames.PROJECT,
            mark.projectId,
            SyncOperation.Delete(UuidTaskIdGenerator().nextClientOpId(), RegistryEntityNames.PROJECT, mark.projectId),
        )
        graph.sync.noteLocalChange()
    }
}
