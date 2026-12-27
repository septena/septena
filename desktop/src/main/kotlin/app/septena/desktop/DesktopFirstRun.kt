package app.septena.desktop

import app.septena.core.ConversationMutator
import app.septena.core.DayClock
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.RegistryEntityMutator
import app.septena.core.TaskMutator
import app.septena.core.WireTimestamp
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.stringValue
import kotlinx.coroutines.withTimeoutOrNull

/*
 * The first run on Windows and Linux (#1533), as on Android (`FirstRunScreen`, `FirstRunState`,
 * `StarterProject`) and web: a welcome before sign-in, then the steps after it, then the starter project.
 * Every step, its words, its platforms and its order come from registry/surfaces.json `firstRun`
 * (docs/FIRST_RUN_JOURNEY_SPEC.md); this file reads them and holds no copy of its own. The shape tour
 * (#1419) and the beta step (#1278) are not drawn here yet: [RENDERED_KINDS] leaves them out, so a path
 * that names them drops them, and they join when their screens exist.
 */

/** Which path of `firstRun.paths` this sign-in follows (spec §3.2). */
internal enum class FirstRunCase(val pathId: String) {
    /** The account has no `onboardedAt`: it was never set up. */
    NewAccount("newAccount"),

    /** The account was set up before, on another device. */
    NewDevice("newDevice"),
}

internal data class FirstRunButton(val title: String, val action: String)

internal data class FirstRunChoice(val id: String, val title: String, val detail: String, val action: String, val value: String?)

internal data class FirstRunLetters(
    val toggle: String,
    val toggleDetail: String,
    val placeholder: String,
    val submit: String,
    val sending: String,
    val sent: String,
    val badEmail: String,
    val failed: String,
)

internal data class FirstRunConnected(val title: String, val body: String, val tip: String)

internal data class FirstRunStep(
    val id: String,
    val kind: String,
    val title: String,
    val body: String,
    val footnote: String?,
    val skipWhen: String?,
    val requires: String?,
    val platforms: List<String>,
    val featureId: String?,
    val primary: FirstRunButton?,
    val secondary: FirstRunButton?,
    val afterDone: FirstRunButton?,
    val links: List<FirstRunButton>,
    val qrDetail: String?,
    val letters: FirstRunLetters?,
    val choices: List<FirstRunChoice>,
    val connected: FirstRunConnected?,
)

/** One agent's own connector directory page. */
internal data class AgentDirectory(val id: String, val name: String, val url: String)

/** What the registry says about the first run, read for one language. */
internal object DesktopFirstRun {
    /** The step kinds this app draws. `tour` (#1419) and `beta` (#1278) are not here yet. */
    private val RENDERED_KINDS = setOf("greeting", "intro", "createAccount", "account", "connectAgent", "devices", "letters", "finish") // septena-lint:allow registry-id-literal

    /** The button actions this app runs. `startLocal` waits for local mode (#1229). */
    val SUPPORTED_ACTIONS = setOf("next", "finish", "createAccount", "showSignIn") // septena-lint:allow registry-id-literal

    private val firstRun: JsonValue.ObjectValue?
        get() = RegistryCatalog.document("surfaces").fields["firstRun"] as? JsonValue.ObjectValue

    private fun text(value: JsonValue?, languageTag: String): String {
        val english = value.stringValue().orEmpty()
        return RegistryCatalog.localizedString(english, languageTag) ?: english
    }

    private fun optText(value: JsonValue?, languageTag: String): String? =
        value.stringValue()?.let { RegistryCatalog.localizedString(it, languageTag) ?: it }

    private fun strings(value: JsonValue?): List<String> =
        (value as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull(JsonValue?::stringValue)

    private fun button(value: JsonValue?, languageTag: String): FirstRunButton? {
        val fields = (value as? JsonValue.ObjectValue)?.fields ?: return null
        val action = fields["action"].stringValue() ?: return null
        return FirstRunButton(text(fields["title"], languageTag), action)
    }

    /** Every step of `firstRun.steps`, in registry order. */
    fun steps(languageTag: String): List<FirstRunStep> {
        val raw = (firstRun?.fields?.get("steps") as? JsonValue.ArrayValue)?.values.orEmpty()
        return raw.mapNotNull { entry ->
            val f = (entry as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
            FirstRunStep(
                id = f["id"].stringValue() ?: return@mapNotNull null,
                kind = f["kind"].stringValue().orEmpty(),
                title = text(f["title"], languageTag),
                body = text(f["body"], languageTag),
                footnote = optText(f["footnote"], languageTag),
                skipWhen = f["skipWhen"].stringValue(),
                requires = f["requires"].stringValue(),
                platforms = strings(f["platforms"]),
                featureId = f["featureId"].stringValue(),
                primary = button(f["primary"], languageTag),
                secondary = button(f["secondary"], languageTag),
                afterDone = button(f["afterDone"], languageTag),
                links = (f["links"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { button(it, languageTag) },
                qrDetail = optText((f["qr"] as? JsonValue.ObjectValue)?.fields?.get("detail"), languageTag),
                letters = (f["letters"] as? JsonValue.ObjectValue)?.fields?.let { lt ->
                    FirstRunLetters(
                        toggle = text(lt["toggle"], languageTag),
                        toggleDetail = text(lt["toggleDetail"], languageTag),
                        placeholder = text(lt["placeholder"], languageTag),
                        submit = text(lt["submit"], languageTag),
                        sending = text(lt["sending"], languageTag),
                        sent = text(lt["sent"], languageTag),
                        badEmail = text(lt["badEmail"], languageTag),
                        failed = text(lt["failed"], languageTag),
                    )
                },
                choices = (f["choices"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { choice ->
                    val c = (choice as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
                    FirstRunChoice(
                        id = c["id"].stringValue() ?: return@mapNotNull null,
                        title = text(c["title"], languageTag),
                        detail = text(c["detail"], languageTag),
                        action = c["action"].stringValue() ?: return@mapNotNull null,
                        value = c["value"].stringValue(),
                    )
                },
                connected = (f["connected"] as? JsonValue.ObjectValue)?.fields?.let {
                    FirstRunConnected(text(it["title"], languageTag), text(it["body"], languageTag), text(it["tip"], languageTag))
                },
            )
        }
    }

    /** The step of kind [kind] (the welcome, `createAccount`, `account`), or null. */
    fun step(kind: String, languageTag: String): FirstRunStep? = steps(languageTag).firstOrNull { it.kind == kind }

    /**
     * The steps after sign-in for [case]: the registry path, without every step this app does not draw, that
     * is not for [platformId], whose capability does not ship there, or whose `skipWhen` holds. The account is
     * signed in, so `requires: signedIn` always holds. [agentConnected] drops the connect step (spec §3.2).
     */
    fun path(case: FirstRunCase, platformId: String, agentConnected: Boolean, languageTag: String): List<FirstRunStep> {
        val paths = firstRun?.fields?.get("paths") as? JsonValue.ObjectValue
        val order = strings(paths?.fields?.get(case.pathId))
        val all = steps(languageTag).associateBy(FirstRunStep::id)
        return order.mapNotNull { all[it] }.filter { step ->
            step.kind in RENDERED_KINDS &&
                (step.platforms.isEmpty() || platformId in step.platforms) &&
                (step.featureId == null || RegistryCatalog.capabilityStatus(step.featureId, platformId) in setOf("ships", "partial")) &&
                !(step.skipWhen == "agentConnected" && agentConnected) &&
                step.requires in setOf(null, "signedIn") // septena-lint:allow registry-id-literal
        }
    }

    /** One `firstRun.chrome` label (`close`, `back`). */
    fun chrome(id: String, languageTag: String): String = chromeLabel(firstRun?.fields?.get("chrome"), id, languageTag)

    /** One `firstRun.tour.chrome` label (`tourContinue`, `tourSkip`, `tourProgress`). */
    fun tourChrome(id: String, languageTag: String): String =
        chromeLabel((firstRun?.fields?.get("tour") as? JsonValue.ObjectValue)?.fields?.get("chrome"), id, languageTag)

    private fun chromeLabel(list: JsonValue?, id: String, languageTag: String): String {
        val entry = (list as? JsonValue.ArrayValue)?.values.orEmpty()
            .firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id } as? JsonValue.ObjectValue
        return text(entry?.fields?.get("label"), languageTag)
    }

    fun connectorUrl(): String = firstRun?.fields?.get("connectorUrl").stringValue().orEmpty()
    fun claudeDirectoryUrl(): String = firstRun?.fields?.get("claudeDirectoryUrl").stringValue().orEmpty()

    /** The agents whose own directory lists Septena (`firstRun.connectAgent.directories`), in registry order. */
    fun listedDirectories(): List<AgentDirectory> {
        val connect = firstRun?.fields?.get("connectAgent") as? JsonValue.ObjectValue // septena-lint:allow registry-id-literal
        return (connect?.fields?.get("directories") as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { raw ->
            val fields = (raw as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
            AgentDirectory(
                id = fields["id"].stringValue() ?: return@mapNotNull null,
                name = fields["name"].stringValue() ?: return@mapNotNull null,
                // An entry that is not listed has no url.
                url = fields["url"].stringValue() ?: return@mapNotNull null,
            )
        }
    }

    fun getUrl(): String = firstRun?.fields?.get("getUrl").stringValue().orEmpty()
    fun lettersUrl(): String = firstRun?.fields?.get("lettersUrl").stringValue().orEmpty()

    /** `firstRun.prompts.first`: the first message to send a connected agent (it sets up areas, projects and tasks). */
    fun firstPrompt(languageTag: String): String =
        text(((firstRun?.fields?.get("prompts") as? JsonValue.ObjectValue)?.fields)?.get("first"), languageTag)
}

/** What the gate found out about this account and this device (#1533). */
internal sealed interface FirstRunVerdict {
    /** No first run. */
    data object None : FirstRunVerdict

    /**
     * This device had Septena before the first run existed (spec §3.3, migration): stamp the device flag, and
     * the account's `onboardedAt` when [stampAccount], and show nothing.
     */
    data class StampOnly(val stampAccount: Boolean) : FirstRunVerdict

    /** Show the steps of [case]. */
    data class Show(val case: FirstRunCase) : FirstRunVerdict

    /** The pull did not answer in time: show nothing now and decide at the next launch (as Android does). */
    data object Undecided : FirstRunVerdict
}

/**
 * Decides whether this device owes the account a first run, as Android `FirstRunState.resolve` and
 * `FirstRunScreen.continueSignedIn` do.
 *
 * - A sign-in in this run (the welcome or the sign-in screen showed before): an account without `onboardedAt`
 *   is new ([FirstRunCase.NewAccount]); one with it, on a device that never saw the welcome, is
 *   [FirstRunCase.NewDevice]; one with it on a device that saw the welcome shows nothing. Only a finished first
 *   run makes an account established: tasks an agent made before the first open do not count (#1584).
 * - A saved session at launch: the device had Septena before. With the device flag set, nothing. Without it,
 *   the flag is stamped without a screen, and the account too when it holds tasks (Android grandfathers it).
 *   An account that is neither onboarded nor established gets its first run: the app closed before it ended.
 *
 * [pull] runs one bounded sync and returns true when it answered. It runs only when the account's answer is
 * unknown here, so a returning account is never welcomed as new.
 */
internal class FirstRunGate(
    private val onboardedAt: suspend () -> String?,
    private val established: suspend () -> Boolean,
    private val pull: suspend () -> Boolean,
) {
    suspend fun resolve(signedInThisRun: Boolean, deviceSeen: Boolean): FirstRunVerdict {
        if (deviceSeen && (!signedInThisRun || onboardedAt() != null)) return FirstRunVerdict.None
        var onboarded = onboardedAt() != null
        if (!onboarded) {
            if (!pull()) return FirstRunVerdict.Undecided
            onboarded = onboardedAt() != null
        }
        if (signedInThisRun) {
            return when {
                onboarded && deviceSeen -> FirstRunVerdict.None
                onboarded -> FirstRunVerdict.Show(FirstRunCase.NewDevice)
                else -> FirstRunVerdict.Show(FirstRunCase.NewAccount)
            }
        }
        return when {
            onboarded -> FirstRunVerdict.StampOnly(stampAccount = false)
            established() -> FirstRunVerdict.StampOnly(stampAccount = true)
            else -> FirstRunVerdict.Show(FirstRunCase.NewAccount)
        }
    }

    companion object {
        /** How long the first run waits for the pull after sign-in or at launch before it goes on. */
        const val PULL_WAIT_MS = 15_000L

        /** Runs [sync] under the bound; true when it finished in time. */
        suspend fun bounded(sync: suspend () -> Unit): Boolean = withTimeoutOrNull(PULL_WAIT_MS) { sync(); true } == true
    }
}

/**
 * The "Welcome to Septena" starter project (`firstRun.starterProject`, spec §3.6), as Android `StarterProject`:
 * a real, deletable project with real tasks, one of them with a seeded Discuss question that has tap-to-answer
 * options, so the first conversation needs no agent. A task with `inbox: true` has no project, so it shows in
 * the Inbox band on Today. `requires: signedIn` drops a task where there is no account; the `agent` task is
 * dropped when an agent is connected ([includeAgentTask] false). Seeded once per account: the caller does it
 * only while the account has no `onboardedAt`.
 */
internal object DesktopStarterProject {
    suspend fun seed(
        taskMutator: TaskMutator,
        entityMutator: RegistryEntityMutator,
        conversationMutator: ConversationMutator,
        clock: DayClock,
        languageTag: String,
        includeAgentTask: Boolean,
        signedIn: Boolean = true,
    ) {
        val starter = ((RegistryCatalog.document("surfaces").fields["firstRun"] as? JsonValue.ObjectValue)
            ?.fields?.get("starterProject") as? JsonValue.ObjectValue)?.fields ?: return
        fun text(value: JsonValue?): String? = value.stringValue()?.let { RegistryCatalog.localizedString(it, languageTag) ?: it }
        val title = text(starter["title"]) ?: return
        val project = entityMutator.create(
            RegistryEntityNames.PROJECT,
            buildMap {
                put(RegistryEntityFields.Project.TITLE, JsonValue.StringValue(title))
                text(starter["body"])?.let { put(RegistryEntityFields.Project.NOTES, JsonValue.StringValue(it)) }
            },
        )
        for (raw in (starter["tasks"] as? JsonValue.ArrayValue)?.values.orEmpty()) {
            val fields = (raw as? JsonValue.ObjectValue)?.fields ?: continue
            if (fields["key"].stringValue() == "agent" && !includeAgentTask) continue
            if (fields["requires"].stringValue() == "signedIn" && !signedIn) continue
            val taskTitle = text(fields["title"]) ?: continue
            val task = taskMutator.create(
                title = taskTitle,
                project = if ((fields["inbox"] as? JsonValue.BooleanValue)?.value == true) null else project.id,
                today = (fields["today"] as? JsonValue.BooleanValue)?.value == true,
                notes = text(fields["detail"]),
            )
            val discuss = (fields["discuss"] as? JsonValue.ObjectValue)?.fields ?: continue
            val question = text(discuss["body"]) ?: continue
            val options = (discuss["options"] as? JsonValue.ArrayValue)?.values.orEmpty()
                .mapNotNull { text((it as? JsonValue.ObjectValue)?.fields?.get("label")) }
            if (options.isEmpty()) continue
            conversationMutator.appendTurn(
                task.id,
                mapOf(
                    "role" to JsonValue.StringValue(RegistryEntityEnums.ConvoTurnRole.PROVIDER),
                    "step" to JsonValue.StringValue(RegistryEntityEnums.ConvoTurnStep.CONFIRM),
                    "question" to JsonValue.StringValue(question),
                    "options" to JsonValue.ArrayValue(options.map { JsonValue.StringValue(it) }),
                    "ts" to JsonValue.StringValue(WireTimestamp.format(clock.now())),
                ),
            )
        }
    }
}
