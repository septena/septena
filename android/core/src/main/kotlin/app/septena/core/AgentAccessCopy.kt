package app.septena.core

import java.util.concurrent.ConcurrentHashMap

/** One choice with a title and a one-line meaning (a level, or the custom set). */
data class AgentAccessChoice(val id: String, val title: String, val detail: String)

/** One kind of change an agent can make (`agent-access.json` `primitives`). [states] are the state ids it can take. */
data class AgentAccessPrimitive(val id: String, val title: String, val detail: String, val states: List<String>)

/** A named set of primitive states (`agent-access.json` `levels`). */
data class AgentAccessLevel(val id: String, val title: String, val detail: String, val states: Map<String, String>)

/** The level offer in Review (`agent-access.json` `offer`, ADR 0098). The sentences keep their `{tokens}`. */
data class AgentAccessOfferCopy(
    val title: String,
    val detail: String,
    val up: String,
    val down: String,
    val upNext: String,
    val downNext: String,
    val now: String,
    val allow: String,
    val dismiss: String,
    val ended: String,
)

/** Pause one agent (`agent-access.json` `pause`, #1916). */
data class AgentAccessPauseCopy(
    val pause: String,
    val resume: String,
    val paused: String,
    val detail: String,
    val allPaused: String,
)

/** Agent run log and failed starts (`agent-access.json` `runs`, #1914). */
data class AgentAccessRunsCopy(
    val title: String,
    val tryAgain: String,
    val retrying: String,
    val paused: String,
    val stopped: String,
    val stateTitles: Map<String, String>,
    val webhookFailed: String,
    val webhookFailedStatus: String,
    val webhookDisabled: String,
    val claimTimeout: String,
) {
    fun stateTitle(state: String): String = stateTitles[state] ?: state

    fun reasonText(run: AgentRun): String? = when (run.reason) {
        "webhook_failed" -> if (run.httpStatus != null && run.httpStatus > 0) {
            webhookFailedStatus.replace("{status}", run.httpStatus.toString())
        } else {
            webhookFailed
        }
        "webhook_disabled" -> webhookDisabled
        "claim_timeout" -> claimTimeout
        else -> null
    }
}

/**
 * The copy and sets of `registry/agent-access.json` (ADR 0096), localized. The backend
 * enforces every rule; the app only renders this.
 */
data class AgentAccessCopy(
    /** State id (`allow`, `ask`, `off`) to its title. */
    val stateTitles: Map<String, String>,
    val primitives: List<AgentAccessPrimitive>,
    val levels: List<AgentAccessLevel>,
    val defaultLevel: String,
    val custom: AgentAccessChoice,
    val listsTitle: String,
    val listsAll: String,
    val listsChosen: String,
    /** The list id for the Inbox and tasks with no area. */
    val listsNoneId: String,
    val listsNoneTitle: String,
    val listsDetail: String,
    val activityTitle: String,
    val activityEmpty: String,
    val activityRefused: String,
    val activityDetail: String,
    val activityUndo: String,
    val activityUndone: String,
    val activityChanged: String,
    val activityWaiting: String,
    val activityApplied: String,
    val activityDismissed: String,
    val activityExpired: String,
    val accessTitle: String,
    val accessFooter: String,
    val offer: AgentAccessOfferCopy,
    val pause: AgentAccessPauseCopy,
    val runs: AgentAccessRunsCopy,
) {
    fun stateTitle(id: String): String = stateTitles[id] ?: id

    /** The Activity word for a held change's state (#1817). */
    fun heldTitle(state: String?): String = when (state) {
        "pending" -> activityWaiting
        "expired" -> activityExpired
        "applied" -> activityApplied
        else -> activityDismissed
    }
    fun primitiveTitle(id: String): String = primitives.firstOrNull { it.id == id }?.title ?: id

    /** The title of [levelId]: a registry level, or the custom set. */
    fun levelTitle(levelId: String): String =
        levels.firstOrNull { it.id == levelId }?.title ?: custom.title

    /** The row of [levelOffer], or null for a level or a direction this build does not know. */
    fun offerLines(levelOffer: LevelOffer): LevelOfferLines? {
        val from = levels.firstOrNull { it.id == levelOffer.from } ?: return null
        val to = levels.firstOrNull { it.id == levelOffer.to } ?: return null
        val (record, next) = when (levelOffer.direction) {
            "up" -> offer.up to offer.upNext
            "down" -> offer.down to offer.downNext
            else -> return null
        }
        return LevelOfferLines(
            // The agent's name goes in last: it is the only text the registry did not write.
            record = record.replace("{count}", levelOffer.count.toString())
                .replace("{days}", levelOffer.days.toString())
                .replace("{agent}", levelOffer.agent),
            next = next.replace("{level}", to.title).replace("{detail}", to.detail),
            now = offer.now.replace("{level}", from.title),
        )
    }

    companion object {
        private val cache = ConcurrentHashMap<String, AgentAccessCopy>()

        /** Parsed once per language. */
        fun load(languageTag: String): AgentAccessCopy =
            cache.computeIfAbsent(languageTag) { parse(RegistryCatalog.document("agent-access"), it) }

        private fun parse(doc: JsonValue.ObjectValue, languageTag: String): AgentAccessCopy {
            fun l(value: String?): String =
                value?.let { RegistryCatalog.localizedString(it, languageTag) ?: it }.orEmpty()
            fun JsonValue?.obj(): JsonValue.ObjectValue? = this as? JsonValue.ObjectValue
            fun JsonValue?.arr(): List<JsonValue> = (this as? JsonValue.ArrayValue)?.values.orEmpty()
            fun JsonValue.ObjectValue.str(key: String): String? = fields[key].stringValue()

            val states = doc.fields["states"].arr().mapNotNull { raw ->
                val o = raw.obj() ?: return@mapNotNull null
                val id = o.str("id") ?: return@mapNotNull null
                id to l(o.str("title"))
            }.toMap()
            val primitives = doc.fields["primitives"].arr().mapNotNull { raw ->
                val o = raw.obj() ?: return@mapNotNull null
                AgentAccessPrimitive(
                    id = o.str("id") ?: return@mapNotNull null,
                    title = l(o.str("title")),
                    detail = l(o.str("detail")),
                    states = o.fields["states"].arr().mapNotNull { it.stringValue() },
                )
            }
            val levels = doc.fields["levels"].arr().mapNotNull { raw ->
                val o = raw.obj() ?: return@mapNotNull null
                AgentAccessLevel(
                    id = o.str("id") ?: return@mapNotNull null,
                    title = l(o.str("title")),
                    detail = l(o.str("detail")),
                    states = o.fields["states"].obj()?.fields.orEmpty()
                        .mapNotNull { (k, v) -> v.stringValue()?.let { k to it } }.toMap(),
                )
            }
            val custom = doc.fields["custom"].obj()
            val lists = doc.fields["lists"].obj()
            val none = lists?.fields?.get("none").obj()
            val activity = doc.fields["activity"].obj()
            val offer = doc.fields["offer"].obj()
            val pause = doc.fields["pause"].obj()
            val runs = doc.fields["runs"].obj()
            val runStates = runs?.fields?.get("states").obj()?.fields.orEmpty()
                .mapNotNull { (k, v) -> v.stringValue()?.let { k to l(it) } }.toMap()
            val runReasons = runs?.fields?.get("reasons").obj()
            return AgentAccessCopy(
                stateTitles = states,
                primitives = primitives,
                levels = levels,
                defaultLevel = doc.str("defaultLevel").orEmpty(),
                custom = AgentAccessChoice(
                    id = custom?.str("id").orEmpty(),
                    title = l(custom?.str("title")),
                    detail = l(custom?.str("detail")),
                ),
                listsTitle = l(lists?.str("title")),
                listsAll = l(lists?.str("all")),
                listsChosen = l(lists?.str("chosen")),
                listsNoneId = none?.str("id").orEmpty(),
                listsNoneTitle = l(none?.str("title")),
                listsDetail = l(lists?.str("detail")),
                activityTitle = l(activity?.str("title")),
                activityEmpty = l(activity?.str("empty")),
                activityRefused = l(activity?.str("refused")),
                activityDetail = l(activity?.str("detail")),
                activityUndo = l(activity?.str("undo")),
                activityUndone = l(activity?.str("undone")),
                activityChanged = l(activity?.str("changed")),
                activityWaiting = l(activity?.str("waiting")),
                activityApplied = l(activity?.str("applied")),
                activityDismissed = l(activity?.str("dismissed")),
                activityExpired = l(activity?.str("expired")),
                accessTitle = l(doc.str("accessTitle")),
                accessFooter = l(doc.str("accessFooter")),
                offer = AgentAccessOfferCopy(
                    title = l(offer?.str("title")),
                    detail = l(offer?.str("detail")),
                    up = l(offer?.str("up")),
                    down = l(offer?.str("down")),
                    upNext = l(offer?.str("upNext")),
                    downNext = l(offer?.str("downNext")),
                    now = l(offer?.str("now")),
                    allow = l(offer?.str("allow")),
                    dismiss = l(offer?.str("dismiss")),
                    ended = l(offer?.str("ended")),
                ),
                pause = AgentAccessPauseCopy(
                    pause = l(pause?.str("pause")),
                    resume = l(pause?.str("resume")),
                    paused = l(pause?.str("paused")),
                    detail = l(pause?.str("detail")),
                    allPaused = l(pause?.str("allPaused")),
                ),
                runs = AgentAccessRunsCopy(
                    title = l(runs?.str("title")),
                    tryAgain = l(runs?.str("tryAgain")),
                    retrying = l(runs?.str("retrying")),
                    paused = l(runs?.str("paused")),
                    stopped = l(runs?.str("stopped")),
                    stateTitles = runStates,
                    webhookFailed = l(runReasons?.str("webhook_failed")),
                    webhookFailedStatus = l(runReasons?.str("webhook_failed_status")),
                    webhookDisabled = l(runReasons?.str("webhook_disabled")),
                    claimTimeout = l(runReasons?.str("claim_timeout")),
                ),
            )
        }
    }
}
