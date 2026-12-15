package app.septena.android

import android.content.Context
import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.SyncedSettings
import app.septena.core.SyncedSettingsMutator
import app.septena.core.TaskStore
import app.septena.core.WireTimestamp
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistrySettingKeys
import app.septena.core.stringValue
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Whether this device still owes the user the first run (registry/surfaces.json `firstRun`), as on iOS
 * (`SeptenaFirstRunGate`). The synced `onboardedAt` setting records a first run finished on any device; two
 * device-local flags mirror it here: `completed`, and `force` (Settings ▸ About ▸ Show Welcome Again), which
 * shows the first run again on this device only.
 */
class FirstRunState(
    context: Context,
    private val store: TaskStore,
    private val syncedSettings: SyncedSettings,
    private val syncedSettingsMutator: SyncedSettingsMutator,
    private val clock: DayClock,
) {
    enum class Phase { Unresolved, Show, Hidden }

    private val preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    // Returning devices already know the first run is done: skip the blank spinner on Frame 1.
    private val _phase = MutableStateFlow(
        if (preferences.getBoolean(KEY_COMPLETED, false) && !preferences.getBoolean(KEY_FORCE, false)) {
            Phase.Hidden
        } else {
            Phase.Unresolved
        },
    )
    val phase: StateFlow<Phase> = _phase.asStateFlow()

    /**
     * Settles the decision once per launch. Signed in with an empty local store (the app closed before the
     * first pull landed), the answer arrives with that pull, so pull before deciding: showing the welcome to
     * a returning account is the bug this guards against.
     */
    suspend fun resolve(graph: AndroidAppGraph) {
        // A deleted account's rows must not count as this account's content. A wipe that fails again stays
        // pending and blocks the next sign-in.
        runCatching { graph.finishPendingWipe() }
        if (_phase.value != Phase.Unresolved) {
            // A device that opens with Septena set up had it before the shape tour: it counts as having
            // seen the welcome (ADR 0087, spec §3.3).
            if (_phase.value == Phase.Hidden) stampWelcomeSeen()
            settleLocalSignIn(graph)
            return
        }
        if (needsFirstRun() && graph.credentials.signedIn.value) {
            val answered = withTimeoutOrNull(PULL_WAIT_MS) {
                graph.sync.syncAndWait()
                true
            }
            if (answered == null) {
                // No answer yet: open the task list, which fills when the sync lands, and decide on the next
                // launch. The spinner must never be the whole app, and the welcome must not greet an account
                // that may hold tasks.
                _phase.value = Phase.Hidden
                return
            }
        }
        grandfatherIfEstablished(graph)
        _phase.value = if (needsFirstRun()) Phase.Show else Phase.Hidden
        if (_phase.value == Phase.Hidden) stampWelcomeSeen()
        settleLocalSignIn(graph)
    }

    /**
     * The first sign-in from local mode (ADR 0077 §2, #943) settles in `AndroidAppGraph.signIn`. A sign-in
     * that could not read the account then (no answer in time) settles on the next launch, before the
     * outbox sends the starter project to an account that already had its welcome.
     */
    private suspend fun settleLocalSignIn(graph: AndroidAppGraph) {
        if (!graph.credentials.signedIn.value || !preferences.getBoolean(KEY_LOCAL_MODE, false)) return
        runCatching { StarterOnSignIn.settle(graph) }
    }

    /** True when this device stamped `welcomeSeenAt`, or had Septena before ADR 0087. */
    fun welcomeSeen(): Boolean = preferences.getString(RegistrySettingKeys.WELCOME_SEEN_AT, null) != null

    /** True while Settings ▸ About ▸ Show Welcome Again waits: the welcome opens as `paths.replay`. */
    fun replayForced(): Boolean = preferences.getBoolean(KEY_FORCE, false)

    /** Stamps the per-device welcome flag once; a later stamp keeps the first time (spec §3.3). */
    fun stampWelcomeSeen() {
        if (welcomeSeen()) return
        preferences.edit().putString(RegistrySettingKeys.WELCOME_SEEN_AT, WireTimestamp.format(clock.now())).apply()
    }

    /** True while this device runs without an account that ever signed in here (ADR 0077). */
    fun localModeOn(graph: AndroidAppGraph): Boolean =
        !graph.credentials.signedIn.value && graph.credentials.lastUserId() == null

    /** True until the first sign-in after local mode settled the starter project and the account stamp. */
    fun localSignInPending(): Boolean = preferences.getBoolean(KEY_LOCAL_MODE, false)

    /** What local mode seeded, as JSON; read by [StarterOnSignIn]. Null when nothing waits. */
    fun starterMarkJson(): String? = preferences.getString(KEY_STARTER_MARK, null)

    internal fun writeStarterMark(mark: StarterMark) {
        preferences.edit().putString(KEY_STARTER_MARK, mark.toJson()).apply()
    }

    fun clearStarterMark() {
        preferences.edit().remove(KEY_STARTER_MARK).apply()
    }

    /** Ends local mode's wait for the first sign-in. */
    fun clearLocalSignInPending() {
        preferences.edit().remove(KEY_LOCAL_MODE).apply()
    }

    /** True when the account this device sees already finished a first run or holds tasks. */
    suspend fun accountIsEstablished(): Boolean {
        if (onboardedAt() != null) return true
        val name = runCatching { syncedSettings.value(RegistrySettingKeys.WELCOME_NAME).stringValue() }.getOrNull()
        if (!name.isNullOrBlank()) return true
        return listOf(RegistryEntityNames.TASK, RegistryEntityNames.AREA, RegistryEntityNames.PROJECT).any { entity ->
            store.records(entity).any { it.deletedAt == null }
        }
    }

    /** True when the first run finished on any device (the synced `onboardedAt`). */
    suspend fun accountIsOnboarded(): Boolean = onboardedAt() != null

    /**
     * Stamps the first run as done here and, the first time on any device, in the synced setting. Local mode
     * (ADR 0077) writes no synced stamp: the account that signs in decides its own `onboardedAt` from what
     * it already holds (`StarterOnSignIn.settle`), so a device that never had an account cannot mark one.
     */
    suspend fun markComplete(graph: AndroidAppGraph, local: Boolean = false) {
        val edit = preferences.edit().putBoolean(KEY_COMPLETED, true).putBoolean(KEY_FORCE, false)
        if (local) edit.putBoolean(KEY_LOCAL_MODE, true)
        edit.commit()
        stampWelcomeSeen()
        _phase.value = Phase.Hidden
        if (local || onboardedAt() != null) return
        val written = runCatching {
            syncedSettingsMutator.set(
                RegistrySettingKeys.ONBOARDED_AT,
                JsonValue.StringValue(WireTimestamp.format(clock.now())),
            )
        }
        if (written.isSuccess) {
            graph.sync.noteLocalChange()
            graph.sync.requestSync()
        }
    }

    /**
     * The one-time line after the first task saved on Today (#814, `firstRun.firstSaveCue`), as on Apple
     * (`FirstSaveCue`): finishing the first run as a new user arms it; the first save on Today takes it.
     */
    fun armFirstSaveCue() {
        preferences.edit().putBoolean(KEY_FIRST_SAVE_CUE, true).apply()
    }

    /**
     * The line on Today for the first day after the first run (#1260, `firstRun.todayCue`), as on web:
     * finishing the first run as a new user shows it for [TODAY_CUE_MS].
     */
    fun armTodayCue() {
        preferences.edit().putLong(KEY_TODAY_CUE_UNTIL, System.currentTimeMillis() + TODAY_CUE_MS).apply()
    }

    /** True while the Today line from [armTodayCue] is due. */
    fun todayCueDue(): Boolean = System.currentTimeMillis() < preferences.getLong(KEY_TODAY_CUE_UNTIL, 0L)

    /** True once, the first time it is asked after [armFirstSaveCue]. */
    fun takeFirstSaveCue(): Boolean {
        if (!preferences.getBoolean(KEY_FIRST_SAVE_CUE, false)) return false
        preferences.edit().remove(KEY_FIRST_SAVE_CUE).apply()
        return true
    }

    /** Settings ▸ About ▸ Show Welcome Again: this device only; the synced `onboardedAt` stays. */
    fun showAgain() {
        preferences.edit().putBoolean(KEY_FORCE, true).commit()
        _phase.value = Phase.Show
    }

    /** After account deletion: this device starts over like a new install. */
    fun startOver() {
        preferences.edit().clear().commit()
        _phase.value = Phase.Show
    }

    private suspend fun needsFirstRun(): Boolean {
        if (preferences.getBoolean(KEY_FORCE, false)) return true
        if (preferences.getBoolean(KEY_COMPLETED, false)) return false
        return !accountIsEstablished()
    }

    /** An account used before this app had a first run: mark it done instead of welcoming it. */
    private suspend fun grandfatherIfEstablished(graph: AndroidAppGraph) {
        if (preferences.getBoolean(KEY_COMPLETED, false) || preferences.getBoolean(KEY_FORCE, false)) return
        if (accountIsEstablished()) markComplete(graph)
    }

    /** The synced `onboardedAt` the account gave this device, or null. Also the setting the first sign-in stamps. */
    suspend fun stampAccountOnboarded(graph: AndroidAppGraph) {
        if (onboardedAt() != null) return
        val written = runCatching {
            syncedSettingsMutator.set(
                RegistrySettingKeys.ONBOARDED_AT,
                JsonValue.StringValue(WireTimestamp.format(clock.now())),
            )
        }
        if (written.isSuccess) graph.sync.noteLocalChange()
    }

    private suspend fun onboardedAt(): String? =
        runCatching { syncedSettings.value(RegistrySettingKeys.ONBOARDED_AT).stringValue() }.getOrNull()

    private companion object {
        const val PREFS = "septena-first-run"
        const val KEY_COMPLETED = "completed"
        const val KEY_FORCE = "force"
        const val KEY_LOCAL_MODE = "localModePending"
        const val KEY_STARTER_MARK = "starterProjectMark"
        const val KEY_FIRST_SAVE_CUE = "firstSaveCue"
        const val KEY_TODAY_CUE_UNTIL = "todayCueUntil"
        const val TODAY_CUE_MS = 24L * 60 * 60 * 1000
        const val PULL_WAIT_MS = 8_000L
    }
}
