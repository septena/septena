package app.septena.android

import app.septena.android.ui.registryText
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.booleanValue
import app.septena.core.stringValue

// The welcome's data (ADR 0087, docs/FIRST_RUN_JOURNEY_SPEC.md §3.1 to §3.5): the four shape-tour cards,
// resolved from the cast by gen-registries (`firstRunTour`), and the chrome words. Which screens a case
// shows, and their order, is `firstRun.paths`; `ui/FirstRunScreen.kt` walks it. As on Apple
// (`SeptenaWelcomeTour.swift`), this holds no copy of its own.

/** One task of the inbox band's mini view; a proposal draws the dashed box. */
internal data class TourInboxTask(val title: String, val proposal: Boolean)

/** The words each mini view draws (spec §3.5), resolved from the cast at generation time. */
internal sealed interface TourScene {
    data class InboxBand(val inbox: List<TourInboxTask>, val capture: String?, val today: List<String>) : TourScene
    data class Fade(val before: String, val faded: String, val after: String) : TourScene
    data class AgentTurn(
        val title: String,
        val question: String,
        val options: List<String>,
        val answer: String,
        val artifact: String,
    ) : TourScene
    data class ProjectNotes(
        val project: String,
        val notes: String,
        val tasks: List<String>,
        val agentTitle: String?,
        val say: String,
    ) : TourScene
}

/** One tour card. [label] is the one screen-reader sentence for its mini view. */
internal data class TourCard(
    val id: String,
    val featureId: String,
    val title: String,
    val body: String,
    val label: String,
    /** The anatomy page section the card links to. */
    val url: String,
    val scene: TourScene,
)

/** What the client knows when the welcome opens (spec §3.2). */
internal data class WelcomeFacts(
    val signedIn: Boolean,
    /** The server says `member` and the account was not set up before. */
    val betaMember: Boolean,
    /** This device stamped `welcomeSeenAt`. */
    val welcomeSeen: Boolean,
    /** The account has an agent. */
    val agentConnected: Boolean,
) {
    fun holds(condition: String): Boolean = when (condition) {
        "signedIn" -> signedIn
        "betaMember" -> betaMember
        "welcomeSeen" -> welcomeSeen
        "agentConnected" -> agentConnected
        else -> false
    }
}

/** One screen of the welcome: a tour card, or a step of the first run. */
internal sealed interface WelcomeScreen {
    data class Tour(val card: TourCard) : WelcomeScreen
    data class Step(val id: String) : WelcomeScreen
}

internal object Welcome {
    private val firstRun: JsonValue.ObjectValue?
        get() = RegistryCatalog.document("surfaces").fields["firstRun"] as? JsonValue.ObjectValue

    private val tourSource: JsonValue.ObjectValue?
        get() = firstRun?.fields?.get("tour") as? JsonValue.ObjectValue

    /** The step ids of one case, in order (`firstRun.paths`). */
    fun path(name: String): List<String> =
        ((firstRun?.fields?.get("paths") as? JsonValue.ObjectValue)?.fields?.get(name) as? JsonValue.ArrayValue)
            ?.values.orEmpty().mapNotNull(JsonValue?::stringValue)

    /** The tour cards in order, with the cast words resolved. A card that does not parse is left out. */
    fun cards(languageTag: String): List<TourCard> {
        fun text(value: JsonValue?): String = registryText(value.stringValue(), languageTag)
        val raw = (RegistryCatalog.document("firstRunTour").fields["cards"] as? JsonValue.ArrayValue)?.values.orEmpty()
        return raw.mapNotNull { card ->
            val f = (card as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
            val s = (f["scene"] as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
            fun strings(key: String): List<String> =
                (s[key] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull(JsonValue?::stringValue)
            // The cast words are the cast person's own text, never translated.
            fun plain(key: String): String = s[key].stringValue().orEmpty()
            val scene = when (f["mini"].stringValue()) {
                "inboxBand" -> TourScene.InboxBand(
                    inbox = (s["inbox"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { task ->
                        val t = (task as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
                        TourInboxTask(t["title"].stringValue() ?: return@mapNotNull null, t["proposal"].booleanValue() == true)
                    },
                    capture = s["capture"].stringValue(),
                    today = strings("today"),
                )
                "fade" -> TourScene.Fade(plain("before"), plain("faded"), plain("after"))
                "agentTurn" -> TourScene.AgentTurn(
                    title = plain("title"),
                    question = plain("question"),
                    options = strings("options"),
                    answer = plain("answer"),
                    artifact = plain("artifact"),
                )
                "projectNotes" -> TourScene.ProjectNotes(
                    project = plain("project"),
                    notes = plain("notes"),
                    tasks = strings("tasks"),
                    agentTitle = s["agentTitle"].stringValue(),
                    say = plain("say"),
                )
                else -> return@mapNotNull null
            }
            TourCard(
                id = f["id"].stringValue() ?: return@mapNotNull null,
                featureId = f["featureId"].stringValue().orEmpty(),
                title = text(f["title"]),
                body = text(f["body"]),
                label = text(f["label"]),
                url = if (f["showLink"].booleanValue() == false) "" else f["url"].stringValue().orEmpty(),
                scene = scene,
            )
        }
    }

    /** A word of the tour chrome (`firstRun.tour.chrome`): `tourNext`, `tourContinue`, `tourSkip`, `tourProgress`. */
    fun chrome(id: String, languageTag: String): String {
        val entries = (tourSource?.fields?.get("chrome") as? JsonValue.ArrayValue)?.values.orEmpty()
        val entry = entries.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id }
            as? JsonValue.ObjectValue
        return registryText(entry?.fields?.get("label").stringValue(), languageTag)
    }

    /** "Step 2 of 7", for the live announcement. */
    fun progress(n: Int, total: Int, languageTag: String): String =
        chrome("tourProgress", languageTag).replace("{n}", n.toString()).replace("{total}", total.toString()) // septena-lint:allow registry-id-literal

    /** The card's link title, "More on septena.app/anatomy". */
    fun linkTitle(languageTag: String): String {
        val link = tourSource?.fields?.get("link") as? JsonValue.ObjectValue
        return registryText(link?.fields?.get("title").stringValue(), languageTag)
    }

    /** The index Skip moves to: past the tour on a tour card, the next screen on a step. */
    fun skipTarget(screens: List<WelcomeScreen>, from: Int): Int {
        if (from !in screens.indices) return from + 1
        var next = from + 1
        while (next < screens.size && screens[next] is WelcomeScreen.Tour) next++
        return next
    }
}
