package app.septena.core

import app.septena.core.generated.RegistryCapabilities
import app.septena.core.generated.RegistryDocuments
import app.septena.core.generated.RegistryPlatformIds
import app.septena.core.generated.RegistrySurfaceIds
import java.util.concurrent.ConcurrentHashMap

data class FeatureCapability(
    val id: String,
    val title: String,
    val statusByPlatform: Map<String, String>,
) {
    fun status(platform: String): String? = statusByPlatform[platform]
}

/** The closed set of task page block kinds (surfaces.json `taskPage.blocks[].kind`, ADR 0029). */
object TaskPageBlockKinds {
    const val HEADER: String = "header"
    const val NOTES: String = "notes"
    const val ATTRIBUTES: String = "attributes"
    const val CHECKLIST: String = "checklist"
    const val ATTACHMENTS: String = "attachments"
    const val REFERENCES: String = "references"
    const val CONVERSATION: String = "conversation"
    const val PROVENANCE: String = "provenance"
    const val HISTORY: String = "history"
}

/** The closed set of date board row kinds (surfaces.json `taskDateBoard.rows[].kind`). */
object DateBoardRowKinds {
    const val CALENDAR: String = "calendar"
    const val TIME: String = "time"
    const val REPEAT_RULE: String = "repeatRule"
    const val CLEAR: String = "clear"
}

/** The date board's row groups (surfaces.json `taskDateBoard.groups`). The day strip opens PICK. */
object DateBoardGroups {
    const val PICK: String = "pick"
    const val REFINE: String = "refine"
    const val REMOVE: String = "remove"
}

/** The depths of the task page (ADR 0029). REVIEW is the page of a task waiting for the user to accept it. */
object TaskPageDepths {
    const val INLINE: String = "inline"
    const val PAGE: String = "page"
    const val REVIEW: String = "review"
}

/** One block of the task page, in registry order. [status] is the capability status of [featureId] on the platform. */
data class TaskPageBlock(
    val id: String,
    val kind: String,
    val depths: List<String>,
    val label: String?,
    val attribute: String?,
    val featureId: String,
    val editOnly: Boolean,
    val status: String?,
    /** At the inline depth the block shows only once the task's conversation has started. */
    val inlineWhenStarted: Boolean = false,
    /** At the inline depth the block shows only when it has content or the person opened it (docs/TASK_DISCLOSURE_SPEC.md). */
    val inlineWhenSet: Boolean = false,
    /**
     * The depths at which the block comes right after the header (`leadsAt`, ADR 0071):
     * at the review depth the conversation leads, so the question comes first.
     */
    val leadsAt: List<String> = emptyList(),
) {
    fun leads(depth: String): Boolean = depth in leadsAt
}

/** One task attribute (surfaces.json `taskAttributes`), in registry order. */
data class DateBoardRow(
    val id: String,
    val kind: String,
    val group: String,
    val label: String,
)

data class TaskAttribute(
    val id: String,
    val label: String,
    val featureId: String,
    val editOnly: Boolean,
    /** Where it sits in the quick editor when it has no value: field, icon, folded, more or page (docs/TASK_DISCLOSURE_SPEC.md). */
    val inline: String = "page",
    /** The attribute whose picker holds this one (Deadline and Remind fold into When), or null. */
    val foldsInto: String? = null,
    /** The registry icon id. */
    val icon: String = "",
)

/**
 * One part of the task row (surfaces.json `taskRow`, ADR 0068): a box mark, a
 * title-end glyph or a trailing item. [icon] is the registry icon id and
 * [material] its Material Symbols name (icons.json). [color] and [alertColor]
 * name tokens.json colors.
 */
data class TaskRowItem(
    val id: String,
    val form: String?,
    val face: String?,
    val icon: String?,
    val material: String?,
    val color: String?,
    val alertColor: String?,
    /** Alpha of the item (`opacity`, default 1). */
    val opacity: Float = 1f,
    /** The title's text tone while this box mark shows (`titleTone`, e.g. `secondary`), or null. */
    val titleTone: String? = null,
    /** Alpha of the box outline while this box mark shows (`boxOpacity`, default 1). */
    val boxOpacity: Float = 1f,
)

/** The task row anatomy (surfaces.json `taskRow`), each list in registry order. */
data class TaskRowSpec(
    val boxMarks: List<TaskRowItem>,
    val titleEnd: List<TaskRowItem>,
    val trailing: List<TaskRowItem>,
)

/** The button a starter task shows under its detail (#938): the Settings page it opens and its label. */
data class StarterTaskAction(val settingsPage: String, val label: String)

/** One contiguous action group from a generated context menu. */
data class RegistryMenuActionGroup(val actionIds: List<String>)

/**
 * One node of a registry context menu, nesting kept (docs/TASK_DISCLOSURE_SPEC.md §4):
 * an action, a slot, a divider, or a submenu with its localized title and its own nodes.
 */
sealed interface RegistryMenuNode {
    data class Action(val id: String) : RegistryMenuNode
    data class Slot(val slot: String) : RegistryMenuNode
    data object Divider : RegistryMenuNode
    data class Submenu(val id: String, val title: String, val icon: String?, val items: List<RegistryMenuNode>) : RegistryMenuNode
}

/** Runtime view over the complete generated registries. No Android-only copy of product contracts. */
object RegistryCatalog {
    private val rawDocuments: Map<String, () -> String> = linkedMapOf(
        "entities" to { RegistryDocuments.entitiesJson },
        "rules" to { RegistryDocuments.rulesJson },
        "icons" to { RegistryDocuments.iconsJson },
        "tokens" to { RegistryDocuments.tokensJson },
        "capabilities" to { RegistryDocuments.capabilitiesJson },
        "settings" to { RegistryDocuments.settingsJson },
        "destinations" to { RegistryDocuments.destinationsJson },
        "actions" to { RegistryDocuments.actionsJson },
        "surfaces" to { RegistryDocuments.surfacesJson },
        "firstRunTour" to { RegistryDocuments.firstRunTourJson },
        "plans" to { RegistryDocuments.plansJson },
        "import-sources" to { RegistryDocuments.importSourcesJson },
        "beta" to { RegistryDocuments.betaJson },
        "sign-in" to { RegistryDocuments.signInJson },
        "conformance" to { RegistryDocuments.conformanceJson },
        "localizations" to { RegistryDocuments.localizationsJson },
        "agent-access" to { RegistryDocuments.agentAccessJson },
    )

    // Parse each registry document lazily on first use so cold boot never parses
    // runtime-unused documents (like conformance test vectors) on the main thread.
    private val parsedDocuments = ConcurrentHashMap<String, JsonValue.ObjectValue>()
    private val surfaceById = ConcurrentHashMap<String, JsonValue.ObjectValue>()

    fun document(name: String): JsonValue.ObjectValue =
        parsedDocuments.computeIfAbsent(name) { key ->
            val supplier = rawDocuments[key] ?: error("Unknown generated registry document '$key'")
            JsonValue.parse(supplier()) as? JsonValue.ObjectValue
                ?: error("Generated registry document must be a JSON object")
        }

    /** Pre-parses only the small set of registry docs needed for the first frame, off the main thread. */
    fun prewarmStartup() {
        document("tokens")
        document("destinations")
        document("actions")
        document("localizations")
        document("surfaces")
        document("icons")
        document("settings")
        document("entities")
    }

    fun capabilityStatus(featureId: String, platform: String = RegistryPlatformIds.ANDROID): String? {
        val feature = RegistryCapabilities.statusByFeatureAndPlatform[featureId] ?: return null
        return feature[platform]
    }

    fun capabilities(platform: String = RegistryPlatformIds.ANDROID): List<FeatureCapability> {
        val source = document("capabilities").objectAt("capabilities") ?: return emptyList()
        return source.mapNotNull { (id, raw) ->
            val fields = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
            val title = fields.stringAt("title") ?: return@mapNotNull null
            val statuses = fields.mapNotNull { (key, value) ->
                if (key == "title" || key == "agent") return@mapNotNull null
                value.stringValue()?.let { key to it }
            }.toMap()
            if (platform !in statuses) return@mapNotNull null
            FeatureCapability(id = id, title = title, statusByPlatform = statuses)
        }
    }

    fun action(id: String): JsonValue.ObjectValue? =
        document("actions").objectAt("actions")?.get(id) as? JsonValue.ObjectValue

    /**
     * Task-row swipe slots (actions.json `swipeActions`, ADR 0083): the action ids of
     * [edge], `leading` or `trailing`, in order. The first runs on a full swipe.
     */
    fun swipeActionIds(edge: String): List<String> =
        document("actions").objectAt("swipeActions")?.arrayAt(edge).orEmpty()
            .mapNotNull { (it as? JsonValue.StringValue)?.value }

    /** Action IDs in a registry context menu, preserving its declared order. */
    fun menuActionIds(id: String): List<String> =
        menuActionGroups(id).flatMap(RegistryMenuActionGroup::actionIds)

    /**
     * Generated menu groups in declared order; nested submenu actions retain their position.
     * With [includeSlots], a top-level slot (`filingSuggestion`) keeps its place as the id
     * `slot:<name>`, so a shell can fill it where the registry puts it.
     */
    fun menuActionGroups(id: String, includeSlots: Boolean = false): List<RegistryMenuActionGroup> {
        val nodes = document("actions").objectAt("contextMenus")?.arrayAt(id).orEmpty()
        val groups = mutableListOf<RegistryMenuActionGroup>()
        var current = mutableListOf<String>()

        fun appendNested(node: JsonValue) {
            val entry = node as? JsonValue.ObjectValue ?: return
            when (entry.stringAt("kind")) {
                "action" -> entry.stringAt("id")?.let(current::add)
                "submenu" -> entry.arrayAt("items").orEmpty().forEach(::appendNested)
            }
        }

        nodes.forEach { raw ->
            val entry = raw as? JsonValue.ObjectValue ?: return@forEach
            when (entry.stringAt("kind")) {
                "divider" -> if (current.isNotEmpty()) {
                    groups += RegistryMenuActionGroup(current.toList())
                    current = mutableListOf()
                }
                "action" -> entry.stringAt("id")?.let(current::add)
                "slot" -> if (includeSlots) entry.stringAt("slot")?.let { current += "slot:$it" }
                "submenu" -> entry.arrayAt("items").orEmpty().forEach(::appendNested)
            }
        }
        if (current.isNotEmpty()) groups += RegistryMenuActionGroup(current.toList())
        return groups
    }

    /** The nodes of a registry context menu in declared order, submenus nested, titles localized. */
    fun menuTree(id: String, languageTag: String = "en"): List<RegistryMenuNode> {
        fun nodes(raw: List<JsonValue>): List<RegistryMenuNode> = raw.mapNotNull { value ->
            val entry = value as? JsonValue.ObjectValue ?: return@mapNotNull null
            when (entry.stringAt("kind")) {
                "action" -> entry.stringAt("id")?.let { RegistryMenuNode.Action(it) }
                "slot" -> entry.stringAt("slot")?.let { RegistryMenuNode.Slot(it) }
                "divider" -> RegistryMenuNode.Divider
                "submenu" -> {
                    val submenuId = entry.stringAt("id") ?: return@mapNotNull null
                    val title = entry.stringAt("title").orEmpty()
                    RegistryMenuNode.Submenu(
                        id = submenuId,
                        title = localizedString(title, languageTag) ?: title,
                        icon = entry.stringAt("icon"),
                        items = nodes(entry.arrayAt("items").orEmpty()),
                    )
                }
                else -> null
            }
        }
        return nodes(document("actions").objectAt("contextMenus")?.arrayAt(id).orEmpty())
    }

    /** The title of a submenu in a registry context menu, localized. */
    fun submenuTitle(menuId: String, submenuId: String, languageTag: String): String? =
        document("actions").objectAt("contextMenus")?.arrayAt(menuId).orEmpty()
            .mapNotNull { it as? JsonValue.ObjectValue }
            .firstOrNull { it.stringAt("kind") == "submenu" && it.stringAt("id") == submenuId }
            ?.stringAt("title")
            ?.let { localizedString(it, languageTag) ?: it }

    fun actionRole(id: String): String? = action(id)?.stringAt("role")

    fun setting(key: String): JsonValue.ObjectValue? =
        document("settings").objectAt("keys")?.get(key) as? JsonValue.ObjectValue

    fun syncedSettingKeys(platform: String = RegistryPlatformIds.ANDROID): List<String> =
        document("settings").objectAt("keys")?.fields?.mapNotNull { (key, raw) ->
            val definition = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
            val scope = definition.stringAt("scope")
            val platforms = (definition.fields["platforms"] as? JsonValue.ArrayValue)
                ?.values?.mapNotNull { it.stringValue() }.orEmpty()
            key.takeIf { scope == "synced" && platform in platforms }
        }.orEmpty()

    fun destination(id: String): JsonValue.ObjectValue? =
        document("destinations").arrayAt("destinations")
            ?.firstNotNullOfOrNull { item ->
                (item as? JsonValue.ObjectValue)?.takeIf { it.stringAt("id") == id }
            }

    fun destinationTitle(id: String, languageTag: String = "en"): String? =
        destination(id)?.stringAt("title")?.let { localizedString(it, languageTag) ?: it }

    fun destinationSupportsInlineCreate(id: String): Boolean =
        (destination(id)?.fields?.get(DESTINATION_INLINE_CREATE_FIELD) as? JsonValue.BooleanValue)?.value == true

    /**
     * False when smart list [id] draws no filter bar: no Starred toggle, no tag or assignee chips
     * (`showsFilterBar` in destinations.json, Review). True when the field is absent.
     */
    fun destinationShowsFilterBar(id: String): Boolean =
        (destination(id)?.fields?.get(DESTINATION_SHOWS_FILTER_BAR_FIELD) as? JsonValue.BooleanValue)?.value != false

    /**
     * Where Magic Plus / app.newTask makes a task from smart list [id]
     * (`newTaskTarget` in destinations.json): [NEW_TASK_HERE], [NEW_TASK_TOMORROW]
     * or [NEW_TASK_TODAY]. An unknown list reads as Today.
     */
    fun destinationNewTaskTarget(id: String): String =
        destination(id)?.stringAt(DESTINATION_NEW_TASK_TARGET_FIELD) ?: NEW_TASK_TODAY

    const val NEW_TASK_HERE = "here"
    const val NEW_TASK_TOMORROW = "tomorrow"
    const val NEW_TASK_TODAY = "today"

    fun destinationEmptyTitle(id: String, languageTag: String = "en"): String? =
        destination(id)?.objectAt("emptyState")?.stringAt("title")?.let { localizedString(it, languageTag) ?: it }

    fun destinationEmptyDetail(id: String, languageTag: String = "en"): String? =
        destination(id)?.objectAt("emptyState")?.stringAt("detail")?.let { localizedString(it, languageTag) ?: it }

    fun actionTitle(id: String, field: String = "title", languageTag: String = "en"): String? =
        action(id)?.stringAt(field)?.let { localizedString(it, languageTag) ?: it }

    /** The key of an action's registry shortcut (`shortcut.key`, e.g. "[" for app.goBack). */
    fun actionShortcutKey(id: String): String? = action(id)?.objectAt("shortcut")?.stringAt("key")

    fun actionAddTitle(id: String, languageTag: String = "en"): String? =
        actionTitle(id, field = ACTION_ADD_TITLE_FIELD, languageTag = languageTag)

    fun capabilityTitle(id: String, languageTag: String = "en"): String? =
        capabilities(RegistryPlatformIds.ANDROID).firstOrNull { it.id == id }?.title
            ?.let { localizedString(it, languageTag) ?: it }

    fun surface(id: String): JsonValue.ObjectValue? =
        surfaceById[id] ?: findObjectWithId(document("surfaces"), id)?.also { surfaceById[id] = it }

    fun decisionHistoryText(key: String, languageTag: String): String {
        val text = requireNotNull(surface("reviewRow")?.objectAt("history")?.objectAt(key)?.stringAt("title"))
        return localizedString(text, languageTag) ?: text
    }

    fun taskDateBoardOverdueLabel(languageTag: String = "en"): String =
        requireNotNull(surface(TASK_DATE_BOARD_KEY)?.objectAt("overdue")?.stringAt("label")) {
            "Missing task date board overdue label"
        }.let { localizedString(it, languageTag) ?: it }

    /**
     * The task row anatomy (ADR 0068): the marks inside the checkbox, the glyphs
     * after the title and the trailing items, in registry order. Each shell
     * draws one renderer per item id and draws nothing for an id it does not know.
     */
    fun taskRow(): TaskRowSpec {
        val row = requireNotNull(surface(RegistrySurfaceIds.TASK_ROW)) { "Missing taskRow surface" }
        fun items(list: List<JsonValue>?): List<TaskRowItem> = list.orEmpty().mapNotNull { raw ->
            val fields = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
            val id = fields.stringAt("id") ?: return@mapNotNull null
            val icon = fields.stringAt("icon")
            TaskRowItem(
                id = id,
                form = fields.stringAt("form"),
                face = fields.stringAt("face"),
                icon = icon,
                material = icon?.let(::iconMaterial),
                color = fields.stringAt("color"),
                alertColor = fields.stringAt("alertColor"),
                opacity = when (val o = fields["opacity"]) {
                    is JsonValue.DecimalValue -> o.value.toFloat()
                    is JsonValue.IntegerValue -> o.value.toFloat()
                    else -> 1f
                },
                titleTone = fields.stringAt("titleTone"),
                boxOpacity = when (val o = fields["boxOpacity"]) {
                    is JsonValue.DecimalValue -> o.value.toFloat()
                    is JsonValue.IntegerValue -> o.value.toFloat()
                    else -> 1f
                },
            )
        }
        return TaskRowSpec(
            boxMarks = items(row.objectAt("box")?.arrayAt("marks")),
            titleEnd = items(row.arrayAt("titleEnd")),
            trailing = items(row.arrayAt("trailing")),
        )
    }

    /** The Material Symbols name of registry icon [id] (icons.json `material`), or null. */
    fun iconMaterial(id: String): String? =
        document("icons").objectAt("icons")?.objectAt(id)?.stringAt("material")

    /** The localized `format` of toast template [id] (surfaces.json `toasts.templates`), or null. */
    fun toastFormat(id: String, languageTag: String = "en"): String? {
        val template = document("surfaces").objectAt("toasts")?.objectAt("templates")?.objectAt(id) ?: return null
        val format = template.stringAt("format") ?: return null
        val key = template.objectAt("l10nKeys")?.stringAt("format") ?: format
        return localizedString(key, languageTag) ?: format
    }

    /** The word for the day after today, in date labels (`taskDateBoard.tomorrow`). */
    fun tomorrowLabel(languageTag: String = "en"): String =
        requireNotNull(surface(TASK_DATE_BOARD_KEY)?.objectAt("tomorrow")?.stringAt("label")) {
            "Missing task date board tomorrow label"
        }.let { localizedString(it, languageTag) ?: it }

    /**
     * The task attributes in registry order, with localized labels. The task page
     * `attributes` block renders these; it holds no list of its own (ADR 0029).
     */
    fun taskAttributes(languageTag: String = "en"): List<TaskAttribute> =
        document("surfaces").arrayAt(TASK_ATTRIBUTES_KEY).orEmpty().mapNotNull { raw ->
            val fields = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
            val id = fields.stringAt("id") ?: return@mapNotNull null
            val label = fields.stringAt("label") ?: return@mapNotNull null
            TaskAttribute(
                id = id,
                label = localizedString(label, languageTag) ?: label,
                featureId = fields.stringAt("featureId").orEmpty(),
                editOnly = (fields.fields["editOnly"] as? JsonValue.BooleanValue)?.value == true,
                inline = fields.stringAt("inline") ?: "page",
                foldsInto = fields.stringAt("foldsInto"),
                icon = fields.stringAt("icon").orEmpty(),
            )
        }

    /**
     * The attributes of one inline tier on [platform], in registry order
     * (docs/TASK_DISCLOSURE_SPEC.md): `icon` attributes are the quick editor's
     * add icons, `more` attributes sit in its ⋯ menu.
     */
    fun inlineAttributes(
        tier: String,
        platform: String = RegistryPlatformIds.ANDROID,
        languageTag: String = "en",
    ): List<TaskAttribute> =
        taskAttributes(languageTag).filter { it.inline == tier && capabilityStatus(it.featureId, platform) != CAPABILITY_NOT_APPLICABLE }

    /**
     * The attributes folded into [host], in registry order. [withoutBoardRows]
     * leaves out those the When picker already has a `taskDateBoard` row for (Repeat).
     */
    fun foldedAttributes(
        host: String,
        withoutBoardRows: Boolean = false,
        platform: String = RegistryPlatformIds.ANDROID,
        languageTag: String = "en",
    ): List<TaskAttribute> {
        val owned = dateBoardRowObjects().mapNotNull { row -> row.stringAt("action")?.let { actionOpensAttribute(it) } }.toSet()
        return taskAttributes(languageTag).filter {
            it.foldsInto == host &&
                capabilityStatus(it.featureId, platform) != CAPABILITY_NOT_APPLICABLE &&
                (!withoutBoardRows || it.id !in owned)
        }
    }

    /**
     * The rows under the day strip of [attribute]'s date board, in registry
     * order, with localized labels (an attribute's own label wins).
     */
    fun dateBoardRows(
        attribute: String,
        platform: String = RegistryPlatformIds.ANDROID,
        languageTag: String = "en",
    ): List<DateBoardRow> =
        dateBoardRowObjects().mapNotNull { fields ->
            val id = fields.stringAt("id") ?: return@mapNotNull null
            val kind = fields.stringAt("kind") ?: return@mapNotNull null
            val group = fields.stringAt("group") ?: return@mapNotNull null
            val featureId = fields.stringAt("featureId") ?: return@mapNotNull null
            if (fields.arrayAt("attributes").orEmpty().none { it.stringValue() == attribute }) return@mapNotNull null
            if (capabilityStatus(featureId, platform) == CAPABILITY_NOT_APPLICABLE) return@mapNotNull null
            val own = fields.arrayAt("attributeLabels").orEmpty()
                .mapNotNull { it as? JsonValue.ObjectValue }
                .firstOrNull { it.stringAt("attribute") == attribute }
                ?.stringAt("label")
            val label = own ?: fields.stringAt("label")
            DateBoardRow(
                id = id,
                kind = kind,
                group = group,
                label = label?.let { localizedString(it, languageTag) ?: it }
                    ?: fields.stringAt("action")?.let { actionTitle(it, languageTag = languageTag) }.orEmpty(),
            )
        }

    /** The calendar row's label when the task has a date past the day strip. */
    fun dateBoardCalendarLabel(date: String, languageTag: String = "en"): String? =
        dateBoardRowObjects().firstOrNull { it.stringAt("kind") == DateBoardRowKinds.CALENDAR }
            ?.stringAt("valueLabel")
            ?.let { localizedString(it, languageTag) ?: it }
            ?.replace("{date}", date)

    /** The When picker's reason line when a deadline is why the task is on Today. */
    fun dateBoardDeadlineReason(date: String, languageTag: String = "en"): String =
        requireNotNull(surface(TASK_DATE_BOARD_KEY)?.objectAt("deadlineReason")?.stringAt("label")) {
            "Missing task date board deadline reason"
        }.let { localizedString(it, languageTag) ?: it }.replace("{date}", date)

    private fun dateBoardRowObjects(): List<JsonValue.ObjectValue> =
        document("surfaces").objectAt(TASK_DATE_BOARD_KEY)?.arrayAt("rows").orEmpty()
            .mapNotNull { it as? JsonValue.ObjectValue }

    /**
     * The task page blocks for [depth], in registry order, with localized labels.
     * The capability gate drops a block whose feature is `not_applicable` on
     * [platform]. A `planned` block stays in the list: the platform decides if it
     * has a renderer for that kind, and [TaskPageBlock.status] tells it the claim.
     * At the inline depth an `inlineWhenStarted` block (the conversation) shows
     * only when [conversationStarted] is true.
     */
    fun taskPageBlocks(
        depth: String,
        platform: String = RegistryPlatformIds.ANDROID,
        languageTag: String = "en",
        conversationStarted: Boolean = false,
        shownKinds: Set<String>? = null,
    ): List<TaskPageBlock> {
        val page = document("surfaces").objectAt(TASK_PAGE_KEY) ?: return emptyList()
        return page.arrayAt("blocks").orEmpty().mapNotNull { raw ->
            val fields = raw as? JsonValue.ObjectValue ?: return@mapNotNull null
            val id = fields.stringAt("id") ?: return@mapNotNull null
            val kind = fields.stringAt("kind") ?: return@mapNotNull null
            val featureId = fields.stringAt("featureId") ?: return@mapNotNull null
            val depths = fields.arrayAt("depths").orEmpty().mapNotNull { it.stringValue() }
            if (depth !in depths) return@mapNotNull null
            val status = capabilityStatus(featureId, platform)
            if (status == CAPABILITY_NOT_APPLICABLE) return@mapNotNull null
            val inlineWhenStarted = (fields.fields["inlineWhenStarted"] as? JsonValue.BooleanValue)?.value == true
            if (depth == TaskPageDepths.INLINE && inlineWhenStarted && !conversationStarted && shownKinds?.contains(kind) != true) return@mapNotNull null
            // docs/TASK_DISCLOSURE_SPEC.md: inline, an `inlineWhenSet` block shows only
            // when it has content or the person opened it ([shownKinds]; null: no filter).
            val inlineWhenSet = (fields.fields["inlineWhenSet"] as? JsonValue.BooleanValue)?.value == true
            if (depth == TaskPageDepths.INLINE && inlineWhenSet && shownKinds != null && kind !in shownKinds) return@mapNotNull null
            TaskPageBlock(
                id = id,
                kind = kind,
                depths = depths,
                label = fields.stringAt("label")?.let { localizedString(it, languageTag) ?: it },
                attribute = fields.stringAt("attribute"),
                featureId = featureId,
                editOnly = (fields.fields["editOnly"] as? JsonValue.BooleanValue)?.value == true,
                status = status,
                inlineWhenStarted = inlineWhenStarted,
                inlineWhenSet = inlineWhenSet,
                leadsAt = fields.arrayAt("leadsAt").orEmpty().mapNotNull { it.stringValue() },
            )
        }
    }

    /** The section heading of a block: its own label, else the label of its attribute. */
    fun taskPageBlockHeading(block: TaskPageBlock, languageTag: String = "en"): String? =
        block.label ?: block.attribute?.let { attribute ->
            taskAttributes(languageTag).firstOrNull { it.id == attribute }?.label
        }

    /** The task attribute that an action opens (actions.json `opensAttribute`), or null. */
    fun actionOpensAttribute(actionId: String): String? = action(actionId)?.stringAt("opensAttribute")

    /** The heading title for a core grocery group key (surfaces.json `checklistProjects.groups`), or null. */
    fun checklistGroupTitle(key: String, languageTag: String = "en"): String? =
        surface("checklistProjects")?.objectAt("groups")?.stringAt(key)
            ?.let { localizedString(it, languageTag) ?: it }

    /**
     * The button of a starter task (`firstRun.starterProject.tasks[].action`, #938), found by the task's
     * title in English or any registry language: the seeded row carries no starter key. Null for every
     * other task. Same rule as Apple `RegistryFirstRun.starterAction(forTitle:)` and web `starterActionForTitle`.
     */
    fun starterTaskAction(taskTitle: String, languageTag: String = "en"): StarterTaskAction? {
        val wanted = taskTitle.trim()
        if (wanted.isEmpty()) return null
        val firstRun = document("surfaces").objectAt("firstRun") ?: return null
        val tasks = firstRun.objectAt("starterProject")?.arrayAt("tasks").orEmpty()
        val translations = document("localizations")
        for (raw in tasks) {
            val task = raw as? JsonValue.ObjectValue ?: continue
            val action = task.objectAt("action") ?: continue
            val english = task.stringAt("title") ?: continue
            val titles = buildSet {
                add(english)
                for (table in translations.fields.values) {
                    when (val entry = (table as? JsonValue.ObjectValue)?.fields?.get(english)) {
                        is JsonValue.StringValue -> add(entry.value.trim())
                        is JsonValue.ObjectValue -> entry.stringAt("text")?.let { add(it.trim()) }
                        else -> Unit
                    }
                }
            }
            if (wanted !in titles) continue
            val page = action.stringAt("opens")?.let { STARTER_SETTINGS_OPENS.matchEntire(it)?.groupValues?.get(1) } ?: return null
            val label = action.stringAt("label") ?: return null
            return StarterTaskAction(page, localizedString(label, languageTag) ?: label)
        }
        return null
    }

    fun localizedString(key: String, languageTag: String = "en"): String? {
        val translations = document("localizations")
        val locale = translations.fields.keys.firstOrNull { it.equals(languageTag, ignoreCase = true) }
            ?: translations.fields.keys.firstOrNull {
                it.substringBefore('-').equals(languageTag.substringBefore('-'), ignoreCase = true)
            }
        val selected = locale?.let { translations.objectAt(it) }
        fun text(value: JsonValue?): String? = when (value) {
            is JsonValue.StringValue -> value.value
            is JsonValue.ObjectValue -> value.stringAt("text")
            else -> null
        }
        return text(selected?.fields?.get(key))?.takeIf(String::isNotBlank)
            ?: text(translations.objectAt("en")?.fields?.get(key))?.takeIf(String::isNotBlank)
    }

    private fun JsonValue.ObjectValue.objectAt(key: String): JsonValue.ObjectValue? =
        fields[key] as? JsonValue.ObjectValue

    private fun JsonValue.ObjectValue.stringAt(key: String): String? =
        fields[key].stringValue()

    private fun JsonValue.ObjectValue.arrayAt(key: String): List<JsonValue>? =
        (fields[key] as? JsonValue.ArrayValue)?.values

    private fun findObjectWithId(value: JsonValue, id: String): JsonValue.ObjectValue? = when (value) {
        is JsonValue.ObjectValue -> {
            if (value.stringAt("id") == id) value
            else value.fields.values.firstNotNullOfOrNull { findObjectWithId(it, id) }
        }
        is JsonValue.ArrayValue -> value.values.firstNotNullOfOrNull { findObjectWithId(it, id) }
        else -> null
    }

    /** A starter action's `opens`: `settings.<settings.json page id>`. */
    private val STARTER_SETTINGS_OPENS = Regex("""^settings\.([a-z_]+)$""")
    private const val TASK_ATTRIBUTES_KEY = "taskAttributes"
    private const val TASK_PAGE_KEY = "taskPage"
    private const val TASK_DATE_BOARD_KEY = "taskDateBoard"
    private const val CAPABILITY_NOT_APPLICABLE = "not_applicable"
    private const val DESTINATION_INLINE_CREATE_FIELD = "supportsInlineCreate"
    private const val DESTINATION_SHOWS_FILTER_BAR_FIELD = "showsFilterBar"
    private const val DESTINATION_NEW_TASK_TARGET_FIELD = "newTaskTarget"
    private const val ACTION_ADD_TITLE_FIELD = "addTitle"
}
