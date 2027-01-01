package app.septena.core.importing

import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.longValue
import app.septena.core.stringValue

/**
 * Source adapters (ADR 0021, docs/MOVING_IN_SPEC.md §3). An adapter reads one
 * source and returns one [ImportBundle]. It never writes Septena data, never
 * matches titles, and never knows what the user already has: that is the
 * engine's job ([ImportPlanner]).
 */
enum class ImportInputKind(val wireValue: String) {
    FILE("file"),
    LOCAL_LIBRARY("localLibrary"),
    ACCOUNT("account");

    companion object {
        fun fromWire(value: String?): ImportInputKind =
            entries.firstOrNull { it.wireValue == value } ?: FILE
    }
}

/** What happens to one bundle field when it reaches Septena. */
enum class ImportFieldDisposition(val wireValue: String) {
    /** Lands in a Septena field of the same meaning. */
    MAPPED("mapped"),
    /** Rewritten into another field (for example a link appended to notes). */
    TRANSFORMED("transformed"),
    /** Kept in the batch ledger only, recoverable, not visible in the app yet. */
    PRESERVED("preserved"),
    /** The source has it, but the adapter cannot read it. */
    UNSUPPORTED("unsupported");

    companion object {
        fun fromWire(value: String): ImportFieldDisposition =
            entries.firstOrNull { it.wireValue == value }
                ?: error("Unknown ImportFieldDisposition '$value'")
    }
}

/** One line of an adapter's declared coverage: a source field and what the adapter does with it. */
data class ImportCoverage(
    val field: String,
    val disposition: ImportFieldDisposition,
    val note: String? = null,
)

/** Where a source stands on a platform. */
enum class ImportSourceState(val wireValue: String) {
    AVAILABLE("ships"),
    PLANNED("planned"),
    ASSISTED("assisted");

    companion object {
        fun fromWire(value: String?): ImportSourceState =
            entries.firstOrNull { it.wireValue == value } ?: PLANNED
    }
}

data class ImportSourceDescriptor(
    val id: String,
    val displayName: String,
    val inputKind: ImportInputKind,
    val state: ImportSourceState,
    val issue: Int? = null,
    val featureId: String? = null,
    val detail: String? = null,
    val coverage: List<ImportCoverage> = emptyList(),
) {
    /** The task `source` value for rows this source creates. */
    val taskSource: String get() = "import:$id"
}

/**
 * What an adapter needs from the UI: a file path for `file` adapters, a token
 * for `account` adapters. The token is never stored; it lives only for the read.
 */
data class ImportReadRequest(
    val filePath: String? = null,
    val token: String? = null,
)

interface ImportSource {
    /** The source's id in `registry/import-sources.json`. */
    val id: String
    val coverage: List<ImportCoverage>
    /** Whether the app lets people try this adapter while still marked `planned`. */
    val opensWhilePlanned: Boolean get() = false
    suspend fun read(request: ImportReadRequest): ImportBundle
}

/**
 * Every source Septena knows about, read from `registry/import-sources.json`
 * and gated against `registry/capabilities.json` for the current platform.
 */
object ImportSourceCatalog {
    val adapters: List<ImportSource> = listOf(
        TodoistImportSource(),
    )

    fun all(
        platform: String = RegistryPlatformIds.ANDROID,
        languageTag: String = "en",
    ): List<ImportSourceDescriptor> {
        val sources = (RegistryCatalog.document("import-sources")["sources"] as? JsonValue.ArrayValue)
            ?.values.orEmpty()
        return sources.mapNotNull { raw ->
            val obj = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
            val id = obj["id"].stringValue() ?: return@mapNotNull null
            val name = obj["name"].stringValue() ?: return@mapNotNull null
            val featureId = obj["featureId"].stringValue()
            val capabilityStatus = featureId?.let { RegistryCatalog.capabilityStatus(it, platform) }
            // Sources whose capability is not_applicable on this platform (e.g. Things, Apple Reminders) are omitted.
            if (capabilityStatus == "not_applicable") return@mapNotNull null
            val registryState = ImportSourceState.fromWire(obj["status"].stringValue())
            val effectiveState = when {
                capabilityStatus == "ships" || capabilityStatus == "partial" -> ImportSourceState.AVAILABLE
                capabilityStatus == "planned" -> ImportSourceState.PLANNED
                else -> registryState
            }
            val rawDetail = obj["detail"].stringValue()
            val detail = rawDetail?.let { RegistryCatalog.localizedString(it, languageTag) ?: it }
            ImportSourceDescriptor(
                id = id,
                displayName = name,
                inputKind = ImportInputKind.fromWire(obj["input"].stringValue()),
                state = effectiveState,
                issue = obj["issue"].longValue()?.toInt(),
                featureId = featureId,
                detail = detail,
                coverage = adapter(id)?.coverage.orEmpty(),
            )
        }
    }

    fun descriptor(
        id: String,
        platform: String = RegistryPlatformIds.ANDROID,
        languageTag: String = "en",
    ): ImportSourceDescriptor? = all(platform, languageTag).firstOrNull { it.id == id }

    fun opensFlow(source: ImportSourceDescriptor): Boolean {
        val adapter = adapter(source.id) ?: return false
        return source.state == ImportSourceState.AVAILABLE ||
            (source.state == ImportSourceState.PLANNED && adapter.opensWhilePlanned)
    }

    fun adapter(id: String): ImportSource? = adapters.firstOrNull { it.id == id }
}
