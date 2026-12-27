package app.septena.android

import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.WireTimestamp
import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.stringValue

/**
 * The "Welcome to Septena" starter project (#812, registry/surfaces.json `firstRun.starterProject`), as on
 * Apple (`StarterProject`): a real, deletable project with real tasks, one of them carrying a seeded Discuss
 * question with tap-to-answer options, so the first conversation needs no account and no agent.
 *
 * The first run seeds it only when a new user finishes it and [FirstRunState.accountIsOnboarded] is false
 * (the synced `onboardedAt` stamp the same finish writes; an agent's tasks do not count, #1584). So it is
 * seeded once per account:
 * never on relaunch, never on a device that signs in to an existing account, never again after a delete.
 */
internal object StarterProject {
    /**
     * Returns what it seeded, for the local-mode mark (#943), or null when nothing was made. A task whose
     * `requires` is `signedIn` waits in the mark while no account is signed in (local mode, ADR 0077); the
     * first sign-in adds it.
     */
    suspend fun seed(graph: AndroidAppGraph, languageTag: String, includeAgentTask: Boolean = true): StarterMark? {
        val starter = ((RegistryCatalog.document("surfaces").fields["firstRun"] as? JsonValue.ObjectValue)
            ?.fields?.get("starterProject") as? JsonValue.ObjectValue)?.fields ?: return null
        fun text(value: JsonValue?): String? =
            value.stringValue()?.let { RegistryCatalog.localizedString(it, languageTag) ?: it }
        val title = text(starter["title"]) ?: return null
        val project = graph.registryEntityMutator.create(
            RegistryEntityNames.PROJECT,
            buildMap {
                put(RegistryEntityFields.Project.TITLE, JsonValue.StringValue(title))
                text(starter["body"])?.let { put(RegistryEntityFields.Project.NOTES, JsonValue.StringValue(it)) }
            },
        )
        val tasks = (starter["tasks"] as? JsonValue.ArrayValue)?.values.orEmpty()
        val seeded = linkedMapOf<String, String>()
        val later = mutableListOf<Pair<String, String?>>()
        val signedIn = graph.credentials.signedIn.value
        for (raw in tasks) {
            val fields = (raw as? JsonValue.ObjectValue)?.fields ?: continue
            val taskTitle = text(fields["title"]) ?: continue
            if (fields["requires"].stringValue() == "signedIn" && !signedIn) {
                later += taskTitle to text(fields["detail"])
                continue
            }
            if (fields["key"].stringValue() == "agent" && !includeAgentTask) continue
            val task = graph.taskMutator.create(
                title = taskTitle,
                // `inbox`: no project, so it shows in the Inbox band on Today (ADR 0087).
                project = if ((fields["inbox"] as? JsonValue.BooleanValue)?.value == true) null else project.id,
                today = (fields["today"] as? JsonValue.BooleanValue)?.value == true,
                notes = text(fields["detail"]),
            )
            seeded[task.id] = task.title
            val discuss = (fields["discuss"] as? JsonValue.ObjectValue)?.fields ?: continue
            val question = text(discuss["body"]) ?: continue
            val options = (discuss["options"] as? JsonValue.ArrayValue)?.values.orEmpty()
                .mapNotNull { text((it as? JsonValue.ObjectValue)?.fields?.get("label")) }
            if (options.isEmpty()) continue
            // A provider turn with options: the Discuss section shows it as a question with one pill each.
            graph.conversationMutator.appendTurn(
                task.id,
                mapOf(
                    "role" to JsonValue.StringValue(RegistryEntityEnums.ConvoTurnRole.PROVIDER),
                    "step" to JsonValue.StringValue(RegistryEntityEnums.ConvoTurnStep.CONFIRM),
                    "question" to JsonValue.StringValue(question),
                    "options" to JsonValue.ArrayValue(options.map { JsonValue.StringValue(it) }),
                    "ts" to JsonValue.StringValue(WireTimestamp.format(graph.clock.now())),
                ),
            )
        }
        graph.sync.noteLocalChange()
        graph.sync.requestSync()
        return StarterMark(
            projectId = project.id,
            tasks = seeded,
            title = project.fields[RegistryEntityFields.Project.TITLE].stringValue().orEmpty(),
            notes = project.fields[RegistryEntityFields.Project.NOTES].stringValue(),
            seededAtMs = graph.clock.now().toEpochMilli(),
            later = later,
        )
    }
}
