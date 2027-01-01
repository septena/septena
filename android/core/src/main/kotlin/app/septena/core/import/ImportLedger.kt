package app.septena.core.importing

import app.septena.core.JsonValue
import app.septena.core.WireTimestamp
import app.septena.core.booleanValue
import app.septena.core.longValue
import app.septena.core.stringValue
import java.io.File
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.time.Instant

/**
 * One JSON file per import batch (docs/MOVING_IN_SPEC.md §4.4). Holds the
 * lineage later plans skip on, the originals a `preserved` field is recovered
 * from, and the fingerprints undo uses to tell an untouched row from an edited
 * one. Pure JVM (takes a directory [File]) so Android and Desktop share it.
 */
enum class ImportBatchState(val wireValue: String) {
    APPLYING("applying"),
    APPLIED("applied"),
    /** The apply stopped early. Running the same source again resumes it. */
    PARTIAL("partial"),
    UNDONE("undone");

    companion object {
        fun fromWire(value: String): ImportBatchState =
            entries.firstOrNull { it.wireValue == value }
                ?: error("Unknown ImportBatchState '$value'")
    }
}

data class ImportLedgerItem(
    val entity: ImportEntity,
    val sourceId: String,
    val septenaId: String,
    val action: ImportItemAction,
    /** The row's fields as the import wrote them. Undo deletes a created row only while it still matches. */
    val fingerprint: String? = null,
)

data class ImportLedgerBatch(
    val id: String,
    val source: ImportBundleSource,
    val options: ImportOptions,
    val state: ImportBatchState,
    val startedAt: Instant,
    val finishedAt: Instant? = null,
    val report: ImportReport,
    val items: List<ImportLedgerItem>,
    /** The bundle as read, so every `preserved` field and original stays recoverable. */
    val bundle: ImportBundle,
    /** Set by undo: created rows kept because the user changed them or they are non-empty. */
    val keptOnUndo: List<String>? = null,
    val lastError: String? = null,
    val legacy: Boolean? = null,
    val fills: List<ImportFillRecord>? = null,
) {
    val isLegacy: Boolean get() = legacy == true

    val createdCount: Int get() = items.count { it.action == ImportItemAction.Create }
    val mergedCount: Int get() = items.count { it.action == ImportItemAction.Merge }
}

class ImportLedger(val directory: File) {
    private val safeBatchId = Regex("""^[A-Za-z0-9._-]{1,128}$""")

    fun fileFor(batchId: String): File {
        require(safeBatchId.matches(batchId)) { "Unsafe import batch id '$batchId'" }
        return File(directory, "$batchId.json")
    }

    fun save(batch: ImportLedgerBatch) {
        directory.mkdirs()
        val target = fileFor(batch.id)
        val tmp = File(directory, "${batch.id}.json.tmp")
        tmp.writeText(ImportLedgerCodec.encode(batch), StandardCharsets.UTF_8)
        try {
            Files.move(
                tmp.toPath(),
                target.toPath(),
                StandardCopyOption.REPLACE_EXISTING,
                StandardCopyOption.ATOMIC_MOVE,
            )
        } catch (_: Exception) {
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
    }

    fun load(batchId: String): ImportLedgerBatch {
        val file = runCatching { fileFor(batchId) }.getOrNull() ?: throw ImportException.BatchNotFound()
        if (!file.isFile) throw ImportException.BatchNotFound()
        return try {
            ImportLedgerCodec.decode(file.readText(StandardCharsets.UTF_8))
        } catch (_: Exception) {
            throw ImportException.BatchNotFound()
        }
    }

    /**
     * Every batch on this device, newest first. A file that does not decode is
     * skipped, never deleted: it may come from a newer app version.
     */
    fun all(): List<ImportLedgerBatch> {
        val files = directory.listFiles { f -> f.isFile && f.name.endsWith(".json") } ?: return emptyList()
        return files.mapNotNull { file ->
            runCatching { ImportLedgerCodec.decode(file.readText(StandardCharsets.UTF_8)) }.getOrNull()
        }.sortedByDescending { it.startedAt }
    }

    /**
     * Source item -> Septena id, from every batch that wrote rows (`applied`,
     * `partial`, and `applying`; an `undone` batch no longer owns its rows).
     */
    fun lineage(): Map<ImportLineageKey, String> {
        val out = linkedMapOf<ImportLineageKey, String>()
        for (batch in all().asReversed()) {
            if (batch.state == ImportBatchState.UNDONE) continue
            for (item in batch.items) {
                val key = ImportLineageKey(
                    app = batch.source.app,
                    account = batch.source.account,
                    entity = item.entity,
                    sourceId = item.sourceId,
                )
                out[key] = item.septenaId
            }
        }
        return out
    }
}

object ImportLedgerCodec {
    fun encode(batch: ImportLedgerBatch): String = batchToJson(batch).canonicalJson()

    fun decode(json: String): ImportLedgerBatch =
        batchFromJson(JsonValue.parse(json).reqObj())

    internal fun batchToJson(batch: ImportLedgerBatch): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf<String, JsonValue>(
            "id" to JsonValue.StringValue(batch.id),
            "source" to ImportBundleCodec.sourceToJson(batch.source),
            "options" to optionsToJson(batch.options),
            "state" to JsonValue.StringValue(batch.state.wireValue),
            "startedAt" to JsonValue.StringValue(WireTimestamp.format(batch.startedAt)),
            "report" to reportToJson(batch.report),
            "items" to JsonValue.ArrayValue(batch.items.map(::itemToJson)),
            "bundle" to ImportBundleCodec.toJson(batch.bundle),
        ).apply {
            batch.finishedAt?.let { put("finishedAt", JsonValue.StringValue(WireTimestamp.format(it))) }
            batch.keptOnUndo?.let { list -> put("keptOnUndo", JsonValue.ArrayValue(list.map(JsonValue::StringValue))) }
            batch.lastError?.let { put("lastError", JsonValue.StringValue(it)) }
            batch.legacy?.let { put("legacy", JsonValue.BooleanValue(it)) }
            batch.fills?.let { list -> put("fills", JsonValue.ArrayValue(list.map(::fillToJson))) }
        },
    )

    internal fun batchFromJson(obj: JsonValue.ObjectValue): ImportLedgerBatch = ImportLedgerBatch(
        id = obj.reqString("id"),
        source = ImportBundleCodec.sourceFromJson(obj.reqObject("source")),
        options = optionsFromJson(obj.reqObject("options")),
        state = ImportBatchState.fromWire(obj.reqString("state")),
        startedAt = ImportBundleCodec.parseInstant(obj.reqString("startedAt")),
        finishedAt = obj["finishedAt"].stringValue()?.let(ImportBundleCodec::parseInstant),
        report = reportFromJson(obj.reqObject("report")),
        items = obj.optArray("items").map { itemFromJson(it.reqObj()) },
        bundle = ImportBundleCodec.fromJson(obj.reqObject("bundle")),
        keptOnUndo = (obj["keptOnUndo"] as? JsonValue.ArrayValue)?.values?.mapNotNull(JsonValue?::stringValue),
        lastError = obj["lastError"].stringValue(),
        legacy = obj["legacy"].booleanValue(),
        fills = (obj["fills"] as? JsonValue.ArrayValue)?.values?.map { fillFromJson(it.reqObj()) },
    )

    internal fun optionsToJson(options: ImportOptions): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf(
            "includeCompleted" to JsonValue.BooleanValue(options.includeCompleted),
            "includeCancelled" to JsonValue.BooleanValue(options.includeCancelled),
            "includeTrashed" to JsonValue.BooleanValue(options.includeTrashed),
            "mergeMatchingTitles" to JsonValue.BooleanValue(options.mergeMatchingTitles),
            "checklistIntoNotes" to JsonValue.BooleanValue(options.checklistIntoNotes),
            "tagsIntoNotes" to JsonValue.BooleanValue(options.tagsIntoNotes),
            "reimportDeleted" to JsonValue.BooleanValue(options.reimportDeleted),
        ),
    )

    internal fun optionsFromJson(obj: JsonValue.ObjectValue): ImportOptions = ImportOptions(
        includeCompleted = obj["includeCompleted"].booleanValue() == true,
        includeCancelled = obj["includeCancelled"].booleanValue() == true,
        includeTrashed = obj["includeTrashed"].booleanValue() == true,
        mergeMatchingTitles = obj["mergeMatchingTitles"].booleanValue() ?: true,
        checklistIntoNotes = obj["checklistIntoNotes"].booleanValue() == true,
        tagsIntoNotes = obj["tagsIntoNotes"].booleanValue() == true,
        reimportDeleted = obj["reimportDeleted"].booleanValue() == true,
    )

    internal fun countsToJson(c: ImportEntityCounts): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf(
            "inSource" to JsonValue.IntegerValue(c.inSource.toLong()),
            "create" to JsonValue.IntegerValue(c.create.toLong()),
            "merge" to JsonValue.IntegerValue(c.merge.toLong()),
            "alreadyImported" to JsonValue.IntegerValue(c.alreadyImported.toLong()),
            "filtered" to JsonValue.IntegerValue(c.filtered.toLong()),
        ),
    )

    internal fun countsFromJson(obj: JsonValue.ObjectValue): ImportEntityCounts = ImportEntityCounts(
        inSource = obj["inSource"].longValue()?.toInt() ?: 0,
        create = obj["create"].longValue()?.toInt() ?: 0,
        merge = obj["merge"].longValue()?.toInt() ?: 0,
        alreadyImported = obj["alreadyImported"].longValue()?.toInt() ?: 0,
        filtered = obj["filtered"].longValue()?.toInt() ?: 0,
    )

    internal fun fieldReportToJson(f: ImportFieldReport): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf<String, JsonValue>(
            "field" to JsonValue.StringValue(f.field),
            "disposition" to JsonValue.StringValue(f.disposition.wireValue),
            "count" to JsonValue.IntegerValue(f.count.toLong()),
        ).apply {
            f.note?.let { put("note", JsonValue.StringValue(it)) }
        },
    )

    internal fun fieldReportFromJson(obj: JsonValue.ObjectValue): ImportFieldReport = ImportFieldReport(
        field = obj.reqString("field"),
        disposition = ImportFieldDisposition.fromWire(obj.reqString("disposition")),
        count = obj["count"].longValue()?.toInt() ?: 0,
        note = obj["note"].stringValue(),
    )

    internal fun reportToJson(report: ImportReport): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf(
            "counts" to JsonValue.ObjectValue(
                report.counts.entries.associate { (k, v) -> k.wireValue to countsToJson(v) },
            ),
            "fields" to JsonValue.ArrayValue(report.fields.map(::fieldReportToJson)),
            "danglingReferences" to JsonValue.IntegerValue(report.danglingReferences.toLong()),
            "adapterUnsupported" to JsonValue.ArrayValue(
                report.adapterUnsupported.map(ImportBundleCodec::unsupportedToJson),
            ),
        ),
    )

    internal fun reportFromJson(obj: JsonValue.ObjectValue): ImportReport {
        val countsObj = obj["counts"] as? JsonValue.ObjectValue
        val counts = linkedMapOf<ImportEntity, ImportEntityCounts>()
        countsObj?.fields?.forEach { (k, v) ->
            counts[ImportEntity.fromWire(k)] = countsFromJson(v.reqObj())
        }
        return ImportReport(
            counts = counts,
            fields = obj.optArray("fields").map { fieldReportFromJson(it.reqObj()) },
            danglingReferences = obj["danglingReferences"].longValue()?.toInt() ?: 0,
            adapterUnsupported = obj.optArray("adapterUnsupported").map {
                ImportBundleCodec.unsupportedFromJson(it.reqObj())
            },
        )
    }

    internal fun itemToJson(item: ImportLedgerItem): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf<String, JsonValue>(
            "entity" to JsonValue.StringValue(item.entity.wireValue),
            "sourceId" to JsonValue.StringValue(item.sourceId),
            "septenaID" to JsonValue.StringValue(item.septenaId),
            "action" to JsonValue.StringValue(item.action.wireValue),
        ).apply {
            item.fingerprint?.let { put("fingerprint", JsonValue.StringValue(it)) }
        },
    )

    internal fun itemFromJson(obj: JsonValue.ObjectValue): ImportLedgerItem = ImportLedgerItem(
        entity = ImportEntity.fromWire(obj.reqString("entity")),
        sourceId = obj.reqString("sourceId"),
        septenaId = obj["septenaID"].stringValue() ?: obj.reqString("septenaId"),
        action = ImportItemAction.fromWire(obj.reqString("action")),
        fingerprint = obj["fingerprint"].stringValue(),
    )

    internal fun fillToJson(fill: ImportFillRecord): JsonValue.ObjectValue = JsonValue.ObjectValue(
        linkedMapOf(
            "date" to JsonValue.StringValue(WireTimestamp.format(fill.date)),
            "checklists" to JsonValue.IntegerValue(fill.checklists.toLong()),
            "tags" to JsonValue.IntegerValue(fill.tags.toLong()),
            "stars" to JsonValue.IntegerValue(fill.stars.toLong()),
        ),
    )

    internal fun fillFromJson(obj: JsonValue.ObjectValue): ImportFillRecord = ImportFillRecord(
        date = ImportBundleCodec.parseInstant(obj.reqString("date")),
        checklists = obj["checklists"].longValue()?.toInt() ?: 0,
        tags = obj["tags"].longValue()?.toInt() ?: 0,
        stars = obj["stars"].longValue()?.toInt() ?: 0,
    )
}
