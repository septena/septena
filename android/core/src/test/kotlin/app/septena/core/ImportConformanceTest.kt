package app.septena.core

import app.septena.core.generated.RegistryEntityEnums
import app.septena.core.generated.RegistryEntityFields
import app.septena.core.generated.RegistryEntityNames
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.importing.ExistingArea
import app.septena.core.importing.ExistingProject
import app.septena.core.importing.ImportApplier
import app.septena.core.importing.ImportBatchState
import app.septena.core.importing.ImportBundle
import app.septena.core.importing.ImportBundleCodec
import app.septena.core.importing.ImportEntity
import app.septena.core.importing.ImportEntityCounts
import app.septena.core.importing.ImportException
import app.septena.core.importing.ImportExisting
import app.septena.core.importing.ImportFieldDisposition
import app.septena.core.importing.ImportFieldReport
import app.septena.core.importing.ImportFill
import app.septena.core.importing.ImportItemAction
import app.septena.core.importing.ImportLedger
import app.septena.core.importing.ImportLedgerCodec
import app.septena.core.importing.ImportLineageKey
import app.septena.core.importing.ImportOptions
import app.septena.core.importing.ImportPlannedArea
import app.septena.core.importing.ImportPlannedHeading
import app.septena.core.importing.ImportPlannedProject
import app.septena.core.importing.ImportPlannedTask
import app.septena.core.importing.ImportPlanner
import app.septena.core.importing.ImportProjectStatus
import app.septena.core.importing.ImportReadRequest
import app.septena.core.importing.ImportReport
import app.septena.core.importing.ImportSourceCatalog
import app.septena.core.importing.ImportSourceState
import app.septena.core.importing.ImportTaskStatus
import app.septena.core.importing.TodoistImportException
import app.septena.core.importing.TodoistImportSource
import app.septena.core.importing.TodoistRepeat
import app.septena.core.importing.TodoistRepeatParser
import app.septena.core.importing.doubleValue
import kotlinx.coroutines.runBlocking
import java.nio.file.Files
import java.time.Instant
import java.time.LocalDate
import kotlin.math.floor

/**
 * Executes every case of the three import golden fixtures under `registry/conformance/`:
 * - `import-bundle.schema.json`
 * - `import-planner.json`
 * - `import-todoist.json`
 * plus end-to-end apply/ledger/undo and Todoist HTTP adapter tests.
 */
class ImportConformanceTest {
    fun runAll() {
        bundleSchemaConformance()
        plannerConformance()
        plannerErrorConformance()
        fillConformance()
        todoistRepeatConformance()
        todoistBundleConformance()
        applierLedgerAndUndoEndToEnd()
        singleUndoStepViaTaskUndoHistory()
        catalogPlatformGating()
        todoistHttpStatusHandling()
    }

    // MARK: - Bundle JSON Schema (`import-bundle.schema.json`)

    fun bundleSchemaConformance() {
        val schema = ConformanceFixtures.load("import-bundle.schema.json")
        assertEquals("https://json-schema.org/draft/2020-12/schema", schema.requiredString("\$schema"), "schema dialect")
        assertEquals("object", schema.requiredString("type"), "schema root type")
        val required = schema.stringListAt("required")?.toSet() ?: emptySet()
        assertEquals(
            setOf("format", "version", "source", "areas", "projects", "headings", "tasks", "unsupported"),
            required,
            "schema required root keys",
        )
        val defs = schema.objectAt("\$defs")
        for (expectedDef in listOf(
            "ImportBundleSource", "ImportArea", "ImportProject", "ImportHeading",
            "ImportTask", "ImportChecklistItem", "ImportTaskRef", "TaskRefSnapshot",
            "ImportReminder", "ImportRecurrence", "RecurrenceOrdinalWeekday",
            "ImportUnsupported", "ImportOriginal",
        )) {
            assertNotNull(defs[expectedDef], "missing \$defs.$expectedDef")
        }

        val planner = ConformanceFixtures.load("import-planner.json")
        for (caseVal in planner.arrayAt("cases")) {
            val c = caseVal.asObject()
            val name = c.requiredString("name")
            validateJson(c.objectAt("bundle"), schema, defs, "planner[$name].bundle")
        }

        val todoist = ConformanceFixtures.load("import-todoist.json")
        for (caseVal in todoist.arrayAt("bundles")) {
            val c = caseVal.asObject()
            val name = c.requiredString("name")
            validateJson(c.objectAt("expected"), schema, defs, "todoist[$name].expected")
        }
    }

    private fun validateJson(
        value: JsonValue,
        schema: JsonValue.ObjectValue,
        rootDefs: JsonValue.ObjectValue,
        path: String,
    ) {
        val ref = schema.stringAt("\$ref")
        if (ref != null && ref.startsWith("#/\$defs/")) {
            val targetName = ref.removePrefix("#/\$defs/")
            val target = rootDefs[targetName] as? JsonValue.ObjectValue
                ?: error("$path: unresolved \$ref $ref")
            validateJson(value, target, rootDefs, path)
            return
        }
        val oneOf = schema["oneOf"] as? JsonValue.ArrayValue
        if (oneOf != null) {
            val matches = oneOf.values.count { sub ->
                runCatching { validateJson(value, sub.asObject(), rootDefs, path) }.isSuccess
            }
            if (matches != 1) {
                throw AssertionError("$path: expected exactly 1 oneOf match, got $matches for $value")
            }
            return
        }

        val typeSpec = schema["type"]
        if (typeSpec != null) {
            val allowed = when (typeSpec) {
                is JsonValue.StringValue -> listOf(typeSpec.value)
                is JsonValue.ArrayValue -> typeSpec.values.mapNotNull(JsonValue?::stringValue)
                else -> emptyList()
            }
            if (allowed.none { matchesType(value, it) }) {
                throw AssertionError("$path: value $value does not match type $allowed")
            }
        }
        if (value is JsonValue.Null) return

        schema["const"]?.let { expectedConst ->
            if (!jsonEqual(value, expectedConst)) {
                throw AssertionError("$path: expected const $expectedConst, got $value")
            }
        }
        (schema["enum"] as? JsonValue.ArrayValue)?.let { allowed ->
            if (allowed.values.none { jsonEqual(value, it) }) {
                throw AssertionError("$path: value $value not in enum ${allowed.values}")
            }
        }
        if (value is JsonValue.StringValue) {
            val minLength = schema.longAt("minLength")?.toInt()
            if (minLength != null && value.value.length < minLength) {
                throw AssertionError("$path: string shorter than $minLength")
            }
            val pattern = schema.stringAt("pattern")
            if (pattern != null && !Regex(pattern).containsMatchIn(value.value)) {
                throw AssertionError("$path: '${value.value}' does not match pattern $pattern")
            }
        }
        val num = value.doubleValue()
        if (num != null) {
            schema["minimum"].doubleValue()?.let { min ->
                if (num < min) throw AssertionError("$path: $num < minimum $min")
            }
            schema["maximum"].doubleValue()?.let { max ->
                if (num > max) throw AssertionError("$path: $num > maximum $max")
            }
        }
        if (value is JsonValue.ArrayValue) {
            val itemSchema = schema["items"] as? JsonValue.ObjectValue
            if (itemSchema != null) {
                value.values.forEachIndexed { idx, item ->
                    validateJson(item, itemSchema, rootDefs, "$path[$idx]")
                }
            }
        }
        if (value is JsonValue.ObjectValue) {
            schema.stringListAt("required")?.forEach { key ->
                if (key !in value.fields) {
                    throw AssertionError("$path: missing required property '$key'")
                }
            }
            val props = schema["properties"] as? JsonValue.ObjectValue
            val allowExtra = schema.booleanAt("additionalProperties") ?: true
            for ((k, v) in value.fields) {
                val propSchema = props?.get(k) as? JsonValue.ObjectValue
                if (propSchema != null) {
                    validateJson(v, propSchema, rootDefs, "$path.$k")
                } else if (!allowExtra) {
                    throw AssertionError("$path: unexpected property '$k'")
                }
            }
        }
    }

    private fun matchesType(value: JsonValue, type: String): Boolean = when (type) {
        "null" -> value is JsonValue.Null
        "string" -> value is JsonValue.StringValue
        "boolean" -> value is JsonValue.BooleanValue
        "integer" -> when (value) {
            is JsonValue.IntegerValue -> true
            is JsonValue.DecimalValue -> floor(value.value) == value.value
            else -> false
        }
        "number" -> value is JsonValue.IntegerValue || value is JsonValue.DecimalValue
        "array" -> value is JsonValue.ArrayValue
        "object" -> value is JsonValue.ObjectValue
        else -> false
    }

    private fun jsonEqual(a: JsonValue, b: JsonValue): Boolean {
        val na = a.doubleValue()
        val nb = b.doubleValue()
        if (na != null && nb != null) return na == nb
        return a == b
    }

    // MARK: - Planner (`import-planner.json`)

    fun plannerConformance() {
        val fixture = ConformanceFixtures.load("import-planner.json")
        val idPrefix = fixture.requiredString("idPrefix")
        val cases = fixture.arrayAt("cases")
        assertTrue(cases.isNotEmpty(), "planner fixture cases must not be empty")

        for (caseVal in cases) {
            val c = caseVal.asObject()
            val name = c.requiredString("name")
            val bundle = ImportBundleCodec.fromJson(c.objectAt("bundle"))
            val existing = parseExisting(c.objectAt("existing"))
            val options = ImportLedgerCodec.optionsFromJson(c.objectAt("options"))
            val expected = c.objectAt("expected")

            var seq = 0
            val plan = ImportPlanner.plan(
                bundle = bundle,
                existing = existing,
                options = options,
                batchId = "test-batch",
                idGenerator = {
                    seq += 1
                    "$idPrefix$seq"
                },
            )

            val expectedAreas = expected.arrayAt("areas").map { raw ->
                val o = raw.asObject()
                ImportPlannedArea(
                    sourceId = o.requiredString("sourceId"),
                    title = o.requiredString("title"),
                    notes = o.stringAt("notes"),
                    emoji = o.stringAt("emoji"),
                    septenaId = o.requiredString("septenaID"),
                    action = ImportItemAction.fromWire(o.requiredString("action")),
                )
            }
            val expectedProjects = expected.arrayAt("projects").map { raw ->
                val o = raw.asObject()
                ImportPlannedProject(
                    sourceId = o.requiredString("sourceId"),
                    title = o.requiredString("title"),
                    notes = o.stringAt("notes"),
                    status = ImportProjectStatus.fromWire(o.requiredString("status")),
                    areaSeptenaId = o.stringAt("areaSeptenaID"),
                    septenaId = o.requiredString("septenaID"),
                    action = ImportItemAction.fromWire(o.requiredString("action")),
                )
            }
            val expectedHeadings = expected.arrayAt("headings").map { raw ->
                val o = raw.asObject()
                ImportPlannedHeading(
                    sourceId = o.requiredString("sourceId"),
                    title = o.requiredString("title"),
                    projectSeptenaId = o.requiredString("projectSeptenaID"),
                    position = o["position"].doubleValue() ?: 0.0,
                )
            }
            val expectedTasks = expected.arrayAt("tasks").map { raw ->
                val o = raw.asObject()
                ImportPlannedTask(
                    sourceId = o.requiredString("sourceId"),
                    title = o.requiredString("title"),
                    notes = o.stringAt("notes"),
                    areaSeptenaId = o.stringAt("areaSeptenaID"),
                    projectSeptenaId = o.stringAt("projectSeptenaID"),
                    headingSourceId = o.stringAt("headingSourceId"),
                    existingHeadingId = o.stringAt("existingHeadingID"),
                    status = ImportTaskStatus.fromWire(o.requiredString("status")),
                    trashed = o.requiredBoolean("trashed"),
                    today = o.requiredBoolean("today"),
                    scheduled = o.stringAt("scheduled"),
                    deadline = o.stringAt("deadline"),
                    position = o["position"].doubleValue() ?: 0.0,
                    reminder = (o["reminder"] as? JsonValue.ObjectValue)?.let(ImportBundleCodec::reminderFromJson),
                    recurrence = (o["recurrence"] as? JsonValue.ObjectValue)?.let(ImportBundleCodec::recurrenceFromJson),
                    refs = o.arrayAt("refs").map { ImportBundleCodec.taskRefFromJson(it.asObject()) },
                    checklist = o.arrayAt("checklist").map { ImportBundleCodec.checklistItemFromJson(it.asObject()) },
                    tags = o.stringListAt("tags").orEmpty(),
                    starred = o.requiredBoolean("starred"),
                )
            }
            val expectedReport = ImportLedgerCodec.reportFromJson(expected.objectAt("report"))

            assertEquals(expectedAreas, plan.areas, "areas mismatch in: $name")
            assertEquals(expectedProjects, plan.projects, "projects mismatch in: $name")
            assertEquals(expectedHeadings, plan.headings, "headings mismatch in: $name")
            assertEquals(expectedTasks, plan.tasks, "tasks mismatch in: $name")
            assertEquals(expectedReport, plan.report, "report mismatch in: $name")
        }
    }

    fun plannerErrorConformance() {
        val fixture = ConformanceFixtures.load("import-planner.json")
        val errors = fixture.arrayAt("errors")
        assertTrue(errors.isNotEmpty(), "planner error fixture cases must not be empty")

        for (caseVal in errors) {
            val c = caseVal.asObject()
            val name = c.requiredString("name")
            val bundle = ImportBundleCodec.fromJson(c.objectAt("bundle"))
            val expected = c.objectAt("expected")
            when (val kind = expected.requiredString("error")) {
                "notABundle" -> assertFailsWith<ImportException.NotABundle>(name) {
                    ImportPlanner.plan(bundle)
                }
                "unknownVersion" -> {
                    val ex = assertFailsWith<ImportException.UnknownVersion>(name) {
                        ImportPlanner.plan(bundle)
                    }
                    assertEquals(expected.requiredLong("version").toInt(), ex.version, name)
                }
                "duplicateSourceIDs" -> {
                    val ex = assertFailsWith<ImportException.DuplicateSourceIds>(name) {
                        ImportPlanner.plan(bundle)
                    }
                    assertEquals(expected.requiredString("entity"), ex.entity, name)
                }
                "emptySource" -> assertFailsWith<ImportException.EmptySource>(name) {
                    ImportPlanner.plan(bundle)
                }
                else -> error("Unknown expected error '$kind' in $name")
            }
        }
    }

    fun fillConformance() {
        val fixture = ConformanceFixtures.load("import-planner.json")
        val cases = fixture.arrayAt("fill")
        assertTrue(cases.isNotEmpty(), "fill fixture cases must not be empty")

        for (caseVal in cases) {
            val c = caseVal.asObject()
            val name = c.requiredString("name")
            val input = c.objectAt("input")
            val src = input.objectAt("source")
            val cur = (input["current"] as? JsonValue.ObjectValue)?.let {
                ImportFill.Current(
                    hasChecklist = it.requiredBoolean("hasChecklist"),
                    hasTags = it.requiredBoolean("hasTags"),
                    starred = it.requiredBoolean("starred"),
                )
            }
            val actual = ImportFill.decide(
                source = ImportFill.Source(
                    checklistCount = src.requiredLong("checklistCount").toInt(),
                    tagCount = src.requiredLong("tagCount").toInt(),
                    starred = src.requiredBoolean("starred"),
                ),
                current = cur,
                alreadyWritten = input.stringListAt("alreadyWritten").orEmpty().toSet(),
            )
            val exp = c.objectAt("expected")
            val expected = ImportFill.Decision(
                checklist = exp.requiredBoolean("checklist"),
                tags = exp.requiredBoolean("tags"),
                star = exp.requiredBoolean("star"),
            )
            assertEquals(expected, actual, "fill mismatch in: $name")
        }
    }

    // MARK: - Todoist (`import-todoist.json`)

    fun todoistRepeatConformance() {
        val fixture = ConformanceFixtures.load("import-todoist.json")
        val cases = fixture.arrayAt("repeats")
        assertTrue(cases.isNotEmpty(), "todoist repeats fixture must not be empty")

        for (caseVal in cases) {
            val c = caseVal.asObject()
            val name = c.requiredString("name")
            val input = c.requiredString("input")
            val actual = TodoistRepeatParser.parse(input)
            val expected = (c["expected"] as? JsonValue.ObjectValue)?.let { e ->
                TodoistRepeat(
                    unit = TodoistRepeat.Unit.fromWire(e.requiredString("unit")),
                    interval = e.requiredLong("interval").toInt(),
                    afterCompletion = e.requiredBoolean("afterCompletion"),
                    weekdays = e.integerListAt("weekdays"),
                    monthDay = e.longAt("monthDay")?.toInt(),
                    ordinal = e.longAt("ordinal")?.toInt(),
                    ordinalWeekday = e.longAt("ordinalWeekday")?.toInt(),
                )
            }
            assertEquals(expected, actual, "repeat mismatch for '$input' ($name)")
        }
    }

    fun todoistBundleConformance() {
        val schema = ConformanceFixtures.load("import-bundle.schema.json")
        val defs = schema.objectAt("\$defs")
        val fixture = ConformanceFixtures.load("import-todoist.json")
        val cases = fixture.arrayAt("bundles")
        assertTrue(cases.isNotEmpty(), "todoist bundles fixture must not be empty")

        for (caseVal in cases) {
            val c = caseVal.asObject()
            val name = c.requiredString("name")
            val now = ImportBundleCodec.parseInstant(c.requiredString("now"))
            val payload = c.objectAt("payload").fields
            val expected = ImportBundleCodec.fromJson(c.objectAt("expected"))

            val actual = TodoistImportSource.bundle(payload, now = now)
            actual.validate()
            assertEquals(expected, actual, "bundle mismatch in: $name")

            // Prove wire round-trip stability and schema conformance on emitted JSON.
            val encoded = ImportBundleCodec.encode(actual)
            validateJson(JsonValue.parse(encoded), schema, defs, "todoist[$name].encoded")
            val decoded = ImportBundleCodec.decode(encoded)
            assertEquals(expected, decoded, "round-trip mismatch in: $name")
        }
    }

    // MARK: - Applier, Ledger, Undo & HTTP Adapter

    fun applierLedgerAndUndoEndToEnd() = runBlocking {
        val fixture = ConformanceFixtures.load("import-todoist.json")
        val hierarchyCase = fixture.arrayAt("bundles")[1].asObject()
        val now = ImportBundleCodec.parseInstant(hierarchyCase.requiredString("now"))
        val bundle = TodoistImportSource.bundle(hierarchyCase.objectAt("payload").fields, now = now)

        val dir = Files.createTempDirectory("septena-import-ledger-test").toFile()
        try {
            val store = InMemoryImportStore()
            val clock = FixedImportClock(now, LocalDate.of(2026, 12, 1))
            val ids = SequentialIds()
            val taskMutator = TaskMutator(store, clock, ids)
            val entityMutator = RegistryEntityMutator(store, clock, ids)
            val taskRefMutator = TaskRefMutator(store, clock, ids)
            val ledger = ImportLedger(dir)

            // Pre-existing "Errands" project should merge by title.
            val existingErrands = entityMutator.create(
                RegistryEntityNames.PROJECT,
                mapOf(
                    RegistryEntityFields.Project.TITLE to JsonValue.StringValue("Errands"),
                    RegistryEntityFields.Project.STATUS to JsonValue.StringValue(RegistryEntityEnums.ProjectStatus.ACTIVE),
                ),
                explicitId = "proj-existing-errands",
            )

            val existing = ImportApplier.existing(store, ledger)
            val plan = ImportPlanner.plan(bundle, existing, ImportOptions())
            assertEquals(1, plan.report.counts[ImportEntity.PROJECT]?.merge, "Errands should merge")
            assertEquals(3, plan.tasks.size, "3 tasks planned")

            val batch = ImportApplier.apply(
                plan = plan,
                store = store,
                ledger = ledger,
                taskMutator = taskMutator,
                entityMutator = entityMutator,
                taskRefMutator = taskRefMutator,
                clock = clock,
            )
            assertEquals(ImportBatchState.APPLIED, batch.state, "batch applied")
            assertEquals(batch, ledger.load(batch.id), "ledger round-trip")

            // Verify every created task has source = import:todoist and addedVia = import.
            val createdTasks = store.records(RegistryEntityNames.TASK).filter {
                it.deletedAt == null && it.fields[RegistryEntityFields.Task.KIND].stringValue() != RegistryEntityEnums.TaskKind.HEADING
            }
            assertEquals(3, createdTasks.size, "3 live tasks created")
            for (t in createdTasks) {
                assertEquals("import:todoist", t.fields[RegistryEntityFields.Task.SOURCE].stringValue(), "task source")
                assertEquals(RegistryEntityEnums.TaskAddedVia.IMPORT, t.fields[RegistryEntityFields.Task.ADDED_VIA].stringValue(), "addedVia")
            }

            // Second plan of the same bundle skips everything via lineage.
            val secondPlan = ImportPlanner.plan(bundle, ImportApplier.existing(store, ledger), ImportOptions())
            assertEquals(0, secondPlan.tasks.size, "second import creates 0 tasks")
            assertEquals(3, secondPlan.report.counts[ImportEntity.TASK]?.alreadyImported, "second import skips 3 tasks")

            // Edit one imported task ("Team sync"), and add a user task to imported project "Fitness".
            val teamSync = createdTasks.first { it.fields[RegistryEntityFields.Task.TITLE].stringValue() == "Team sync" }
            taskMutator.rename(teamSync.id, "Team sync (edited)")
            val fitnessProj = store.records(RegistryEntityNames.PROJECT)
                .first { it.fields[RegistryEntityFields.Project.TITLE].stringValue() == "Fitness" }
            taskMutator.create(title = "User's own workout", project = fitnessProj.id)

            // Undo the batch: untouched rows deleted, edited task & non-empty project+area kept, merged project untouched.
            val undo = ImportApplier.undo(batch.id, store, ledger, taskMutator, entityMutator)
            assertTrue(undo.deleted > 0, "undo deleted untouched items")
            assertEquals(1, undo.keptEdited, "edited task kept")
            // Fitness project + Personal area (which holds Fitness) both kept non-empty.
            assertEquals(2, undo.keptNonEmpty, "non-empty project and its area kept")
            assertEquals(ImportBatchState.UNDONE, ledger.load(batch.id).state, "batch marked undone")
            // Merged Errands project must never be deleted.
            assertNull(store.record(RegistryEntityNames.PROJECT, existingErrands.id)?.deletedAt, "merged project stays")
            // Edited task stays live.
            assertNull(store.record(RegistryEntityNames.TASK, teamSync.id)?.deletedAt, "edited task stays")
        } finally {
            dir.deleteRecursively()
        }
    }

    fun singleUndoStepViaTaskUndoHistory() = runBlocking {
        val fixture = ConformanceFixtures.load("import-todoist.json")
        val c = fixture.arrayAt("bundles")[0].asObject()
        val now = ImportBundleCodec.parseInstant(c.requiredString("now"))
        val bundle = TodoistImportSource.bundle(c.objectAt("payload").fields, now = now)

        val dir = Files.createTempDirectory("septena-import-undo-step-test").toFile()
        try {
            val store = InMemoryImportStore()
            val clock = FixedImportClock(now, LocalDate.of(2026, 12, 1))
            val ids = SequentialIds()
            val taskMutator = TaskMutator(store, clock, ids)
            val entityMutator = RegistryEntityMutator(store, clock, ids)
            val taskRefMutator = TaskRefMutator(store, clock, ids)
            val undoHistory = TaskUndoHistory()
            val ledger = ImportLedger(dir)

            val plan = ImportPlanner.plan(bundle, ImportApplier.existing(store, ledger), ImportOptions())
            ImportApplier.apply(
                plan = plan,
                store = store,
                ledger = ledger,
                taskMutator = taskMutator,
                entityMutator = entityMutator,
                taskRefMutator = taskRefMutator,
                clock = clock,
                undoHistory = undoHistory,
            )
            assertTrue(undoHistory.state.value.canUndo, "undo stack has one entry")
            assertEquals(1, store.records(RegistryEntityNames.TASK).count { it.deletedAt == null }, "1 open task created")

            val undone = undoHistory.undo(taskMutator, entityMutator = entityMutator)
            assertTrue(undone, "single undo step succeeds")
            assertEquals(0, store.records(RegistryEntityNames.TASK).count { it.deletedAt == null }, "all created tasks deleted in one step")
            assertEquals(false, undoHistory.state.value.canUndo, "undo stack empty after single undo")
        } finally {
            dir.deleteRecursively()
        }
    }

    fun catalogPlatformGating() {
        val androidSources = ImportSourceCatalog.all(RegistryPlatformIds.ANDROID)
        val ids = androidSources.map { it.id }
        assertTrue("todoist" in ids, "Todoist present on Android")
        assertTrue("things" !in ids, "Things omitted on Android (not_applicable)")
        assertTrue("reminders" !in ids, "Apple Reminders omitted on Android (not_applicable)")
        val todoist = androidSources.first { it.id == "todoist" }
        assertEquals(ImportSourceState.AVAILABLE, todoist.state, "Todoist ships on Android")
        assertTrue(ImportSourceCatalog.opensFlow(todoist), "Todoist opens flow on Android")
        val msTodo = androidSources.first { it.id == "microsoft-todo" }
        assertEquals(ImportSourceState.PLANNED, msTodo.state, "Microsoft To Do is planned on Android")
        assertEquals(false, ImportSourceCatalog.opensFlow(msTodo), "Microsoft To Do does not open flow on Android yet")
    }

    fun todoistHttpStatusHandling() = runBlocking {
        val missing = TodoistImportSource { _, _, _ -> error("should not call HTTP") }
        assertFailsWith<TodoistImportException.MissingToken>("blank token") {
            runBlocking { missing.read(ImportReadRequest(token = "   ")) }
        }
        assertFailsWith<TodoistImportException.TokenRefused>("401 refused") {
            runBlocking { TodoistImportSource { _, _, _ -> 401 to "" }.read(ImportReadRequest(token = "bad")) }
        }
        assertFailsWith<TodoistImportException.TokenRefused>("403 refused") {
            runBlocking { TodoistImportSource { _, _, _ -> 403 to "" }.read(ImportReadRequest(token = "bad")) }
        }
        assertFailsWith<TodoistImportException.RateLimited>("429 rate limited") {
            runBlocking { TodoistImportSource { _, _, _ -> 429 to "" }.read(ImportReadRequest(token = "tok")) }
        }
        val httpErr = assertFailsWith<TodoistImportException.Http>("503 error") {
            runBlocking { TodoistImportSource { _, _, _ -> 503 to "" }.read(ImportReadRequest(token = "tok")) }
        }
        assertEquals(503, httpErr.statusCode, "status code preserved")

        var capturedUrl = ""
        var capturedToken = ""
        var capturedBody = ""
        val okSource = TodoistImportSource { url, token, body ->
            capturedUrl = url
            capturedToken = token
            capturedBody = body
            200 to """{"user":{"email":"u@example.com"},"projects":[],"sections":[],"items":[{"id":"t1","content":"Hello","child_order":1}],"notes":[],"reminders":[]}"""
        }
        val result = okSource.read(ImportReadRequest(token = "  my-secret-tok  "))
        assertEquals(TodoistImportSource.SYNC_URL, capturedUrl, "POSTs to Todoist v1 sync URL")
        assertEquals("my-secret-tok", capturedToken, "trimmed token passed")
        assertTrue(capturedBody.contains("sync_token="), "form contains sync_token")
        assertTrue(capturedBody.contains("resource_types="), "form contains resource_types")
        assertEquals(1, result.tasks.size, "parsed 1 task")
        assertEquals("Hello", result.tasks.first().title, "task title")
    }

    private fun parseExisting(obj: JsonValue.ObjectValue): ImportExisting {
        val areas = obj.arrayAt("areas").map { raw ->
            val a = raw.asObject()
            ExistingArea(id = a.requiredString("id"), title = a.requiredString("title"))
        }
        val projects = obj.arrayAt("projects").map { raw ->
            val p = raw.asObject()
            ExistingProject(
                id = p.requiredString("id"),
                title = p.requiredString("title"),
                area = p.stringAt("area"),
            )
        }
        val lineage = linkedMapOf<ImportLineageKey, String>()
        for (raw in obj.arrayAt("lineage")) {
            val l = raw.asObject()
            val key = ImportLineageKey(
                app = l.requiredString("app"),
                account = l.stringAt("account"),
                entity = ImportEntity.fromWire(l.requiredString("entity")),
                sourceId = l.requiredString("sourceId"),
            )
            lineage[key] = l.requiredString("septenaID")
        }
        return ImportExisting(
            areas = areas,
            projects = projects,
            liveTaskIds = obj.stringListAt("liveTaskIDs").orEmpty().toSet(),
            liveAreaIds = obj.stringListAt("liveAreaIDs").orEmpty().toSet(),
            liveProjectIds = obj.stringListAt("liveProjectIDs").orEmpty().toSet(),
            lineage = lineage,
        )
    }

    private class FixedImportClock(private val instant: Instant, private val day: LocalDate) : DayClock {
        override fun now(): Instant = instant
        override fun today(): LocalDate = day
        override fun today(at: Instant): LocalDate = day
    }

    private class SequentialIds : TaskIdGenerator {
        private var n = 0
        override fun nextTaskId(): String = "id-${++n}"
        override fun nextClientOpId(): String = "op-00000000-${++n}"
    }

    private class InMemoryImportStore : TaskStore {
        private val rows = linkedMapOf<Pair<String, String>, SyncRecord>()

        override suspend fun record(entity: String, id: String): SyncRecord? = rows[entity to id]
        override suspend fun records(entity: String): List<SyncRecord> = rows.values.filter { it.entity == entity }
        override suspend fun turns(taskId: String): List<SyncTurn> = emptyList()
        override suspend fun writeLocalAndEnqueue(record: SyncRecord, operation: SyncOperation, notBefore: Instant) {
            rows[record.entity to record.id] = record
        }
        override suspend fun purgeLocalAndEnqueue(entity: String, id: String, operation: SyncOperation.Delete) {
            rows.remove(entity to id)
        }
        override suspend fun appendTurnAndEnqueue(taskId: String, turn: Map<String, JsonValue>, operation: SyncOperation.AppendTurn) = Unit
        override suspend fun claimPendingOperations(limit: Int, now: Instant): List<QueuedOperation> = emptyList()
        override suspend fun applyPushResults(results: List<SyncOperationResult>, at: Instant) = Unit
        override suspend fun notSyncedOperations(): List<RejectedSyncOperation> = emptyList()
        override suspend fun retryNotSynced(clientOpId: String, replacementClientOpId: String) = Unit
        override suspend fun applyPullPage(page: SyncPullPage, at: Instant) = Unit
        override suspend fun syncCursor(): Long = 0L
        override suspend fun resetForFullPull() = Unit
    }
}
