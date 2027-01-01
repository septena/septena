package app.septena.core.importing

import app.septena.core.JsonValue
import app.septena.core.OrdinalWeekday
import app.septena.core.booleanValue
import app.septena.core.stringValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.time.OffsetDateTime
import kotlin.math.floor

sealed class TodoistImportException(message: String) : Exception(message) {
    class MissingToken : TodoistImportException("Paste your Todoist API token first.")
    class TokenRefused : TodoistImportException("Todoist did not accept this token. Copy it again from Todoist and try again.")
    class RateLimited : TodoistImportException("Todoist asked Septena to wait. Try again in a minute.")
    class Http(val statusCode: Int) : TodoistImportException("Todoist could not be read (error $statusCode). Try again later.")
}

/**
 * Todoist -> [ImportBundle] (docs/MOVING_IN_SPEC.md §3, §7, #100, #1541).
 * Reads the account through Todoist's API v1 sync endpoint (one full sync,
 * read-only) with the user's personal API token. The token lives only for
 * this read: the app never stores it and never sends it to Septena's server.
 * Pure JVM (`java.net.HttpURLConnection`), shared by Android and Desktop.
 */
class TodoistImportSource(
    private val httpPost: suspend (url: String, token: String, formBody: String) -> Pair<Int, String> = ::defaultHttpPost,
) : ImportSource {
    override val id: String = ID

    override val coverage: List<ImportCoverage> = listOf(
        ImportCoverage("projects", ImportFieldDisposition.MAPPED, "A project with sub-projects becomes an area."),
        ImportCoverage("sections", ImportFieldDisposition.MAPPED),
        ImportCoverage("subtasks", ImportFieldDisposition.TRANSFORMED, "Sub-tasks become tasks right after their parent."),
        ImportCoverage("description", ImportFieldDisposition.MAPPED),
        ImportCoverage("comments", ImportFieldDisposition.TRANSFORMED, "Comments and their file links are added to the notes."),
        ImportCoverage("due", ImportFieldDisposition.MAPPED, "The due date becomes the scheduled day; a due time becomes a reminder."),
        ImportCoverage("deadline", ImportFieldDisposition.MAPPED),
        ImportCoverage("recurrence", ImportFieldDisposition.MAPPED, "Repeats Septena can read from the due text."),
        ImportCoverage("labels", ImportFieldDisposition.MAPPED),
        ImportCoverage("priority", ImportFieldDisposition.MAPPED, "Priority 1 tasks are starred."),
        ImportCoverage("order", ImportFieldDisposition.MAPPED),
        ImportCoverage("completedTasks", ImportFieldDisposition.UNSUPPORTED, "Completed tasks stay in Todoist."),
        ImportCoverage("duration", ImportFieldDisposition.UNSUPPORTED),
        ImportCoverage("assignee", ImportFieldDisposition.UNSUPPORTED, "Shared-project assignees are not imported."),
    )

    override suspend fun read(request: ImportReadRequest): ImportBundle {
        val token = request.token?.trim().orEmpty()
        if (token.isEmpty()) throw TodoistImportException.MissingToken()

        val resources = """["user","projects","sections","items","notes","reminders"]"""
        val formBody = "sync_token=" + URLEncoder.encode("*", "UTF-8") +
            "&resource_types=" + URLEncoder.encode(resources, "UTF-8")

        val (status, body) = httpPost(SYNC_URL, token, formBody)
        when (status) {
            200 -> Unit
            401, 403 -> throw TodoistImportException.TokenRefused()
            429 -> throw TodoistImportException.RateLimited()
            else -> throw TodoistImportException.Http(status)
        }
        val payload = JsonValue.parse(body) as? JsonValue.ObjectValue
            ?: throw TodoistImportException.Http(status)
        return bundle(payload.fields)
    }

    companion object {
        const val ID: String = "todoist"
        const val SYNC_URL: String = "https://api.todoist.com/api/v1/sync"
        const val TOKEN_SETTINGS_URL: String = "https://app.todoist.com/app/settings/integrations/developer"
        private const val TIMEOUT_MS: Int = 60_000

        private suspend fun defaultHttpPost(
            url: String,
            token: String,
            formBody: String,
        ): Pair<Int, String> = withContext(Dispatchers.IO) {
            val connection = URL(url).openConnection() as HttpURLConnection
            try {
                connection.requestMethod = "POST"
                connection.connectTimeout = TIMEOUT_MS
                connection.readTimeout = TIMEOUT_MS
                connection.instanceFollowRedirects = false
                connection.doOutput = true
                connection.setRequestProperty("Authorization", "Bearer $token")
                connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
                connection.outputStream.use { out ->
                    out.write(formBody.toByteArray(StandardCharsets.UTF_8))
                }
                val status = connection.responseCode
                val stream = if (status in 200..299) connection.inputStream else connection.errorStream
                val text = stream?.use { it.readBytes().toString(StandardCharsets.UTF_8) }.orEmpty()
                status to text
            } finally {
                connection.disconnect()
            }
        }

        /**
         * Builds the bundle from a full-sync response. Pure, so a saved response
         * replays the same bundle.
         */
        fun bundle(payload: Map<String, JsonValue>, now: Instant = Instant.now()): ImportBundle {
            fun live(key: String): List<Map<String, JsonValue>> =
                (payload[key] as? JsonValue.ArrayValue)?.values.orEmpty()
                    .mapNotNull { (it as? JsonValue.ObjectValue)?.fields }
                    .filter { it["is_deleted"].booleanValue() != true && it["is_archived"].booleanValue() != true }

            val allProjects = live("projects")
            val sections = live("sections").sortedBy { order(it, "section_order") }
            val items = live("items")
            val comments = live("notes")
            val reminders = live("reminders")
            val unsupported = mutableListOf<ImportUnsupported>()

            val byId = linkedMapOf<String, Map<String, JsonValue>>()
            for (p in allProjects) {
                p.str("id")?.let { byId.putIfAbsent(it, p) }
            }
            val inboxIds = allProjects
                .filter { it["inbox_project"].booleanValue() == true }
                .mapNotNullTo(HashSet()) { it.str("id") }

            val childrenOf = allProjects
                .filter { p -> p.str("parent_id")?.let { it in byId } == true }
                .groupBy { it.str("parent_id")!! }
                .mapValues { (_, list) -> list.sortedBy { order(it, "child_order") } }

            // Depth first, siblings in Todoist order: a sub-project follows its parent.
            val projects = mutableListOf<Map<String, JsonValue>>()
            val placed = HashSet<String>()
            fun visit(project: Map<String, JsonValue>) {
                val id = project.str("id") ?: return
                if (!placed.add(id)) return
                projects += project
                childrenOf[id]?.forEach(::visit)
            }
            allProjects
                .filter { p -> p.str("parent_id")?.let { it !in byId } ?: true }
                .sortedBy { order(it, "child_order") }
                .forEach(::visit)

            val projectsWithTasks = items.mapNotNullTo(HashSet()) { it.str("project_id") }
            val projectsWithSections = sections.mapNotNullTo(HashSet()) { it.str("project_id") }

            fun root(project: Map<String, JsonValue>): Map<String, JsonValue> {
                var current = project
                val seen = HashSet<String>()
                while (true) {
                    val parent = current.str("parent_id") ?: break
                    val next = byId[parent] ?: break
                    if (!seen.add(parent)) break
                    current = next
                }
                return current
            }

            fun path(project: Map<String, JsonValue>): String {
                val names = mutableListOf<String>()
                var current: Map<String, JsonValue>? = project
                val seen = HashSet<String>()
                while (current != null) {
                    val id = current.str("id") ?: break
                    if (!seen.add(id)) break
                    if (current.str("parent_id") == null) break
                    names.add(0, current.str("name").orEmpty())
                    current = current.str("parent_id")?.let(byId::get)
                }
                return names.joinToString(" / ")
            }

            // Containers
            val areas = mutableListOf<ImportArea>()
            val bundleProjects = mutableListOf<ImportProject>()
            val placement = linkedMapOf<String, Pair<String?, String?>>()

            for (project in projects) {
                val id = project.str("id") ?: continue
                if (id in inboxIds) continue
                val name = project.str("name").orEmpty()
                val parent = project.str("parent_id")?.let(byId::get)
                if (parent == null) {
                    if (!childrenOf[id].isNullOrEmpty()) {
                        val areaId = "area:$id"
                        areas += ImportArea(
                            sourceId = areaId,
                            title = name,
                            position = areas.size.toDouble(),
                            original = project,
                        )
                        if (id in projectsWithTasks || id in projectsWithSections) {
                            bundleProjects += ImportProject(
                                sourceId = id,
                                title = name,
                                area = areaId,
                                position = bundleProjects.size.toDouble(),
                                original = project,
                            )
                            placement[id] = areaId to id
                        } else {
                            placement[id] = areaId to null
                        }
                    } else {
                        bundleProjects += ImportProject(
                            sourceId = id,
                            title = name,
                            position = bundleProjects.size.toDouble(),
                            original = project,
                        )
                        placement[id] = null to id
                    }
                } else {
                    val top = root(project)
                    val areaId = top.str("id")?.let { if (it in inboxIds) null else "area:$it" }
                    bundleProjects += ImportProject(
                        sourceId = id,
                        title = path(project),
                        area = areaId,
                        position = bundleProjects.size.toDouble(),
                        original = project,
                    )
                    placement[id] = areaId to id
                }
            }

            // Sections
            val headings = mutableListOf<ImportHeading>()
            var inboxSections = 0
            for (section in sections) {
                val id = section.str("id") ?: continue
                val projectId = section.str("project_id") ?: continue
                val target = placement[projectId]?.second
                if (target == null) {
                    inboxSections += 1
                    continue
                }
                headings += ImportHeading(
                    sourceId = id,
                    title = section.str("name").orEmpty(),
                    project = target,
                    position = order(section, "section_order"),
                    original = section,
                )
            }
            val headingIds = headings.mapTo(HashSet()) { it.sourceId }
            if (inboxSections > 0) {
                unsupported += ImportUnsupported(
                    entity = "heading",
                    field = "inboxSections",
                    count = inboxSections,
                    note = "Septena leaves out sections in the Todoist Inbox. Their tasks go to the Inbox.",
                )
            }

            // Comments, oldest first, per task.
            val commentsByTask = comments
                .filter { it.str("item_id") != null }
                .groupBy { it.str("item_id")!! }
                .mapValues { (_, list) -> list.sortedBy { it.str("posted_at").orEmpty() } }

            val absoluteReminder = linkedMapOf<String, Map<String, JsonValue>>()
            for (r in reminders) {
                if (r.str("type") == "absolute") {
                    r.str("item_id")?.let { absoluteReminder.putIfAbsent(it, r) }
                }
            }
            val otherReminders = reminders.count { it.str("type") != "absolute" }
            if (otherReminders > 0) {
                unsupported += ImportUnsupported(
                    entity = "task",
                    field = "reminder",
                    count = otherReminders,
                    note = "Relative and location reminders are not imported.",
                )
            }

            // Tasks: top-level by child_order, each followed by its sub-tasks depth-first.
            val itemIds = items.mapNotNullTo(HashSet()) { it.str("id") }
            val childItems = items
                .filter { it.str("parent_id")?.let { pid -> pid in itemIds } == true }
                .groupBy { it.str("parent_id")!! }
            val topItems = items
                .filter { it.str("parent_id")?.let { pid -> pid in itemIds } != true }
                .sortedBy { order(it, "child_order") }

            val orderedItems = mutableListOf<Map<String, JsonValue>>()
            val visited = HashSet<String>()
            fun walk(item: Map<String, JsonValue>) {
                val id = item.str("id") ?: return
                if (!visited.add(id)) return
                orderedItems += item
                for (child in childItems[id].orEmpty().sortedBy { order(it, "child_order") }) {
                    walk(child)
                }
            }
            topItems.forEach(::walk)

            var unreadRepeats = 0
            val tasks = mutableListOf<ImportTask>()
            orderedItems.forEachIndexed { index, item ->
                val id = item.str("id") ?: return@forEachIndexed
                val place = item.str("project_id")?.let(placement::get)
                val due = (item["due"] as? JsonValue.ObjectValue)?.fields
                val dueDate = due?.str("date")
                var reminder = dueDate?.let(::reminderFromDue)
                if (reminder == null) {
                    val alarm = (absoluteReminder[id]?.get("due") as? JsonValue.ObjectValue)?.fields?.str("date")
                    if (alarm != null) reminder = reminderFromDue(alarm)
                }
                var recurrence: ImportRecurrence? = null
                if (due?.get("is_recurring").booleanValue() == true) {
                    val parsed = due?.get("string").stringValue()?.let(TodoistRepeatParser::parse)
                    if (parsed != null) {
                        recurrence = importRecurrence(parsed)
                    } else {
                        unreadRepeats += 1
                    }
                }
                val labels = (item["labels"] as? JsonValue.ArrayValue)?.values.orEmpty()
                    .mapNotNull(JsonValue?::stringValue)
                val taskComments = commentsByTask[id]
                val original = if (taskComments != null) {
                    item + ("comments" to JsonValue.ArrayValue(taskComments.map(JsonValue::ObjectValue)))
                } else {
                    item
                }
                val priority = item["priority"].doubleValue()

                tasks += ImportTask(
                    sourceId = id,
                    title = item.str("content").orEmpty(),
                    notes = notes(item.str("description"), taskComments.orEmpty()),
                    area = if (place?.second == null) place?.first else null,
                    project = place?.second,
                    heading = item.str("section_id")?.takeIf { it in headingIds },
                    status = if (item["checked"].booleanValue() == true) ImportTaskStatus.DONE else ImportTaskStatus.OPEN,
                    scheduled = dueDate?.take(10),
                    deadline = (item["deadline"] as? JsonValue.ObjectValue)?.fields?.str("date")?.take(10),
                    completedAt = item.str("completed_at")?.let(::parseDate),
                    createdAt = item.str("added_at")?.let(::parseDate),
                    position = index.toDouble(),
                    reminder = reminder,
                    recurrence = recurrence,
                    tags = labels.takeIf { it.isNotEmpty() },
                    starred = if (priority == 4.0) true else null,
                    sourceURL = "https://app.todoist.com/app/task/$id",
                    original = original,
                )
            }
            if (unreadRepeats > 0) {
                unsupported += ImportUnsupported(
                    entity = "task",
                    field = "recurrence",
                    count = unreadRepeats,
                    note = "Septena could not read these repeat rules. The tasks import once, without repeating.",
                )
            }

            val user = (payload["user"] as? JsonValue.ObjectValue)?.fields
            return ImportBundle(
                source = ImportBundleSource(
                    app = ID,
                    adapter = "todoist-api-v1@1",
                    account = user?.str("email") ?: user?.str("full_name"),
                    exportedAt = now,
                ),
                areas = areas,
                projects = bundleProjects,
                headings = headings,
                tasks = tasks,
                unsupported = unsupported,
            )
        }

        /**
         * A due or reminder date with a time: `YYYY-MM-DDTHH:MM:SS` is floating,
         * a trailing `Z` is a fixed moment. A date without a time has no reminder.
         */
        fun reminderFromDue(date: String): ImportReminder? {
            if (date.length < 16 || date[10] != 'T') return null
            if (date.endsWith("Z")) {
                val seconds = if (date.length >= 19) date.take(19) else date.take(16) + ":00"
                return ImportReminder(fireAt = "${seconds}Z", mode = ImportReminderMode.FIXED)
            }
            return ImportReminder(fireAt = date.take(16), mode = ImportReminderMode.FLOATING)
        }

        private fun order(row: Map<String, JsonValue>, key: String): Double =
            row[key].doubleValue() ?: 0.0

        private fun notes(description: String?, comments: List<Map<String, JsonValue>>): String? {
            val parts = mutableListOf<String>()
            if (!description.isNullOrEmpty()) parts += description
            for (comment in comments) {
                val lines = mutableListOf<String>()
                comment.str("content")?.takeIf { it.isNotEmpty() }?.let { lines += it }
                val file = (comment["file_attachment"] as? JsonValue.ObjectValue)?.fields
                val url = file?.str("file_url")
                if (url != null) {
                    lines += "${file.str("file_name") ?: url}: $url"
                }
                if (lines.isNotEmpty()) parts += lines.joinToString("\n")
            }
            return parts.takeIf { it.isNotEmpty() }?.joinToString("\n\n")
        }

        private fun importRecurrence(rule: TodoistRepeat): ImportRecurrence = ImportRecurrence(
            unit = rule.unit.wireValue,
            interval = rule.interval,
            afterCompletion = rule.afterCompletion,
            weekdays = rule.weekdays,
            monthDay = rule.monthDay,
            ordinalWeekday = if (rule.ordinal != null && rule.ordinalWeekday != null) {
                OrdinalWeekday(rule.ordinal, rule.ordinalWeekday)
            } else {
                null
            },
        )

        private fun parseDate(raw: String): Instant? =
            runCatching { OffsetDateTime.parse(raw).toInstant() }.getOrNull()

        /** A string field; Todoist ids are strings, but older rows can carry numbers. */
        private fun Map<String, JsonValue>.str(key: String): String? = when (val v = this[key]) {
            is JsonValue.StringValue -> v.value
            is JsonValue.IntegerValue -> v.value.toString()
            is JsonValue.DecimalValue -> if (floor(v.value) == v.value) v.value.toLong().toString() else v.value.toString()
            else -> null
        }
    }
}
