// GENERATED FILE — DO NOT EDIT BY HAND.
// Sources: registry/{entities,rules,icons,tokens,capabilities,settings,destinations,actions,surfaces,plans,beta,import-sources}.json
// Regenerate: node scripts/gen-registries.mjs

import Foundation

/// Registry copy lookup (ADR 0020). The key is the English text, so the
/// string catalog's translations apply. `registry/l10n/<lang>.json` holds
/// the translations; the generator writes them into `Localizable.xcstrings`.
enum RegistryL10n {
  private static let missing = "\u{1}registry-l10n-missing"

  /// The localized text for `key`, or `english` when no table has it.
  static func t(_ key: String, english: String? = nil) -> String {
    let value = Bundle.main.localizedString(forKey: key, value: missing, table: nil)
    return value == missing ? (english ?? key) : value
  }

  /// A template with `%@` / `%lld` placeholders.
  static func format(_ key: String, english: String, args: [CVarArg]) -> String {
    String(format: t(key, english: english), locale: Locale.current, arguments: args)
  }

  /// A plural template. The catalog's plural variations pick the form; with
  /// no table, English `one` / `other` stands in.
  static func plural(_ key: String, count: Int, one: String?, other: String, args: [CVarArg]) -> String {
    let value = Bundle.main.localizedString(forKey: key, value: missing, table: nil)
    let fmt = value == missing ? (count == 1 ? (one ?? other) : other) : value
    return String(format: fmt, locale: Locale.current, arguments: args)
  }
}

/// Wire schema size and count limits shared with the backend (`registry/entities.json`).
enum RegistryEntityLimits {
  static let textMax: Int = 2000
  static let titleMax: Int = 1000
  static let notesMax: Int = 100000
  static let stampMax: Int = 40
  static let maxAttachmentBytes: Int64 = 26214400
  static let maxOpsPerPush: Int = 500
  static let maxPull: Int = 1000
  static let maxChecklistItemsPerTask: Int = 200
  static let maxTagsPerTask: Int = 20
  static let tagNameMax: Int = 64
  static let maxSubtasks: Int = 500
  static let maxRefsPerTask: Int = 20
  static let refKeyMax: Int = 1000
  static let refSnapshotMax: Int = 2048
  static let doPlannedMinutesMax: Int = 240
  static let doNoteMax: Int = 500
  static let maxArtifactRefs: Int = 100
  static let turnProviderMax: Int = 32
  static let turnQuestionMax: Int = 10000
  static let turnOptionMax: Int = 500
  static let turnMaxOptions: Int = 20
  static let turnMaxQuestions: Int = 4
  static let turnQuestionMinOptions: Int = 2
  static let turnQuestionMaxOptions: Int = 4
  static let turnHeaderMax: Int = 12
  static let turnOptionLabelMax: Int = 80
  static let turnOptionDescriptionMax: Int = 300
  static let turnChosenMax: Int = 500
  static let turnOtherTextMax: Int = 10000
  static let turnNoteMax: Int = 100000
}

/// Wire schema regex strings shared with the backend (`registry/entities.json`).
enum RegistryEntityPatterns {
  static let id = "^[A-Za-z0-9._:-]{1,128}$"
  static let clientOpId = "^[A-Za-z0-9_-]{8,64}$"
  static let day = "^\\d{4}-\\d{2}-\\d{2}$"
  static let stamp = "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}"
}

/// Canonical enum wire strings shared with the backend (`registry/entities.json`).
enum RegistryEntityEnums {
  static let taskStatus: [String] = ["open", "done", "cancelled", "checklistChecked", "repeatExpired"]
  static let recurrenceMissed: [String] = ["keepOneOpen", "startFresh", "keepEach"]
  static let checklistMode: [String] = ["plain", "groceries"]
  static let taskSource: [String] = ["app", "mcp"]
  static let taskAddedVia: [String] = ["typed", "quick_entry", "quick_add", "share", "shortcut", "import", "agent", "api"]
  static let projectStatus: [String] = ["active", "done", "cancelled"]
  static let taskKind: [String] = ["heading"]
  static let listSort: [String] = ["manual", "when", "deadline", "title", "created", "touched"]
  static let recurrenceUnit: [String] = ["day", "week", "month", "year"]
  static let reminderMode: [String] = ["floating", "fixed"]
  static let convoAssignee: [String] = ["me", "local", "claude"]
  static let convoEndState: [String] = ["agent_done", "human_done", "agent_assisted_done", "agent_verified_done", "needs_verify", "decomposed", "reminder_set", "promoted_to_today", "wont_do", "open"]
  static let verificationMode: [String] = ["human", "auto"]
  static let convoHandoffActionType: [String] = ["open_url", "compose", "call", "none"]
  static let convoTurnRole: [String] = ["user", "provider"]
  static let convoTurnStep: [String] = ["confirm", "ground", "scope", "decide", "work"]
  static let doExit: [String] = ["done", "stopped", "later", "replaced", "closed"]
  static let taskRefRole: [String] = ["about", "from", "blocked_by", "follow_up"]
  static let telemetryLevel: [String] = ["none", "minimal", "balanced", "full"]
  static let appearanceMode: [String] = ["system", "light", "dark"]
  static let accentColor: [String] = ["colorful", "tamarillo", "persimmon", "yuzu", "carambola", "haskap", "acai", "pitaya", "jabuticaba"]
  static let appIconFinish: [String] = ["obsidian", "ceramic", "framed"]
  static let canvasTexture: [String] = ["none", "topography", "fieldMatrix", "stippleDrift", "ridges", "washiPaper"]
  static let textureMotion: [String] = ["still", "slowDrift"]
  static let entityNames: [String] = ["task", "area", "project", "attachment", "checklistItem", "taskRef", "tag", "doSession", "convo", "setting"]
  static let deletableEntities: [String] = ["task", "area", "project", "attachment", "checklistItem", "taskRef", "tag", "doSession"]
}

/// Canonical conversation turn fields shared with the backend (`registry/entities.json`).
enum RegistryTurnFields {
  static let all: Set<String> = ["role", "step", "provider", "sourceClient", "confidence", "question", "options", "chosen", "otherText", "questions", "answers", "inReplyTo", "note", "ts"]
}

/// Calendar event wire shape shared across clients (`registry/entities.json`, `GET /v1/calendar/events`).
/// Timed events carry UTC ISO-8601 instants (`YYYY-MM-DDTHH:mm:ssZ`); all-day events carry local calendar dates (`YYYY-MM-DD`, exclusive `end`).
struct RegistryCalendarEvent: Codable, Hashable, Identifiable, Sendable {
  let id: String
  let title: String
  let start: String
  let end: String
  let allDay: Bool
  let calendarTitle: String
  let color: String?
}

enum RegistryCalendarEventFields {
  static let all: [String] = ["id", "title", "start", "end", "allDay", "calendarTitle", "color"]
}

/// Domain thresholds and retention constants shared across platforms (`registry/rules.json`).
enum RegistryRules {
  static let cueDecayDays: Int = 7
  static let fadeWindowDays: Int = 7
  static let fadeGraceDays: Int = 1
  static let fadeMinOpacity: Double = 0.55
  static let fadeSweepWeekday: Int = 1
  static let recentlyDeletedDays: Int = 30
  static let spotlightCompletedDays: Int = 30
  static let upcomingCalendarDays: Int = 30
  static let toastDurationSeconds: Int = 7
  static let answerUndoSeconds: Int = 5
  static let deleteGraceSeconds: Int = 120
  static let doStaleHours: Int = 4
  static let doLapseHours: Int = 24
  static let navigationHistoryLimit: Int = 50
  static let autoVerifyReopenDays: Int = 7
}

/// User stats metric IDs and their surface roles (`registry/stats.json`). The core counts; shells show.
enum RegistryStats {
  static let metricIDs: [String] = ["done", "done_agent", "let_go", "sweep", "wrap_up", "created", "created_agent", "faded", "deferred", "worked_on"]
  static let metricRoles: [String: String] = ["done": "primary", "done_agent": "supporting", "let_go": "primary", "sweep": "foundation", "wrap_up": "foundation", "created": "secondary", "created_agent": "secondary", "faded": "quiet", "deferred": "quiet", "worked_on": "supporting"]
  static let noteIDs: [String] = ["welcome_back", "quiet_week", "lighter_list", "with_agent"]
}

/// A widget kind (`registry/widgets.json` `kinds`).
enum RegistryWidgetKindID: String, CaseIterable, Sendable { case tasks; case todayProgress; case quickAdd; case `do` }
/// A widget option (`registry/widgets.json` `options`).
enum RegistryWidgetOptionID: String, CaseIterable, Sendable { case list; case tag; case density; case showCompleted; case hideSubtitle }
/// A widget row density (`registry/widgets.json` `density`).
enum RegistryWidgetDensityID: String, CaseIterable, Sendable { case compact; case roomy }
/// A widget control (`registry/widgets.json` `controls`).
enum RegistryWidgetControlID: String, CaseIterable, Sendable { case quickAdd; case today; case `do` }
/// A widget relevance rule (`registry/widgets.json` `relevance`).
enum RegistryWidgetRelevanceID: String, CaseIterable, Sendable { case doOpen; case timedTaskSoon; case morning; case evening }

struct RegistryWidgetKind: Sendable, Hashable, Identifiable {
  let id: RegistryWidgetKindID
  let featureId: String
  let appleKind: String
  let title: String
  let detail: String
  let options: [RegistryWidgetOptionID]
}
struct RegistryWidgetOptionValue: Sendable, Hashable, Identifiable {
  let id: String
  let title: String
}
struct RegistryWidgetOption: Sendable, Hashable, Identifiable {
  let id: RegistryWidgetOptionID
  let type: String
  let title: String
  let detail: String?
  let defaultValue: String?
  let values: [RegistryWidgetOptionValue]
}
struct RegistryWidgetDensity: Sendable, Hashable, Identifiable {
  let id: RegistryWidgetDensityID
  let rowSpacing: String
  let rows: [String: Int]
  let rowItems: [String]
}
struct RegistryWidgetControl: Sendable, Hashable, Identifiable {
  let id: RegistryWidgetControlID
  let featureId: String
  let title: String
  let iconId: String
  let sfSymbol: String
  let action: String
}
struct RegistryWidgetRelevance: Sendable, Hashable, Identifiable {
  let id: RegistryWidgetRelevanceID
  let kinds: [RegistryWidgetKindID]
  let when: String?
  let list: String?
  let from: String?
  let to: String?
  let leadMinutes: Int?
  let score: Double
}

/// Widgets, controls and their options (`registry/widgets.json`, docs/WIDGETS_V2_SPEC.md, ADR 0073). The Rust core does not read this file.
enum RegistryWidgets {
  static let maxItemsPerList: Int = 16
  static let pushFallbackRefreshMinutes: Int = 30
  static let pushStaleAfterMinutes: Int = 15
  static let listDestinations: [String] = ["today", "upcoming", "anytime", "starred"]
  static let listPlaces: [String] = ["project", "area"]
  static let defaultListDestination: String = "today"
  static let kinds: [RegistryWidgetKind] = [
    RegistryWidgetKind(id: .tasks, featureId: "widgets.tasks", appleKind: "SeptenaTasksWidget", title: RegistryL10n.t("Tasks"), detail: RegistryL10n.t("Check off tasks from any list."), options: [.list, .tag, .density, .showCompleted, .hideSubtitle]),
    RegistryWidgetKind(id: .todayProgress, featureId: "widgets.tasks", appleKind: "SeptenaTodayProgressWidget", title: RegistryL10n.t("Today Progress"), detail: RegistryL10n.t("A ring that fills as you finish today's tasks."), options: []),
    RegistryWidgetKind(id: .quickAdd, featureId: "widgets.quickAdd", appleKind: "SeptenaQuickAddWidget", title: RegistryL10n.t("Quick Add"), detail: RegistryL10n.t("Add a task in one tap."), options: []),
    RegistryWidgetKind(id: .do, featureId: "widgets.do", appleKind: "SeptenaDoWidget", title: RegistryL10n.t("Do"), detail: RegistryL10n.t("The task you do now."), options: []),
  ]
  static let options: [RegistryWidgetOption] = [
    RegistryWidgetOption(id: .list, type: "list", title: RegistryL10n.t("List"), detail: nil, defaultValue: "smart:today", values: []),
    RegistryWidgetOption(id: .tag, type: "tag", title: RegistryL10n.t("Tag"), detail: RegistryL10n.t("Show only tasks with this tag."), defaultValue: nil, values: []),
    RegistryWidgetOption(id: .density, type: "enum", title: RegistryL10n.t("Density"), detail: nil, defaultValue: "roomy", values: [RegistryWidgetOptionValue(id: "compact", title: RegistryL10n.t("Compact")), RegistryWidgetOptionValue(id: "roomy", title: RegistryL10n.t("Roomy"))]),
    RegistryWidgetOption(id: .showCompleted, type: "bool", title: RegistryL10n.t("Show completed today"), detail: nil, defaultValue: "false", values: []),
    RegistryWidgetOption(id: .hideSubtitle, type: "bool", title: RegistryL10n.t("Hide area and project"), detail: nil, defaultValue: "true", values: []),
  ]
  static let densities: [RegistryWidgetDensity] = [
    RegistryWidgetDensity(id: .compact, rowSpacing: "xs", rows: ["small": 5, "medium": 6, "large": 12, "extraLarge": 16], rowItems: ["taskRow.box.today", "taskRow.box.faded", "taskRow.deadline", "taskRow.scheduled", "taskRow.time", "taskRow.starred"]),
    RegistryWidgetDensity(id: .roomy, rowSpacing: "sm", rows: ["small": 5, "medium": 5, "large": 9, "extraLarge": 13], rowItems: ["taskRow.box.today", "taskRow.box.faded", "taskRow.deadline", "taskRow.scheduled", "taskRow.time", "taskRow.starred", "place"]),
  ]
  static let controls: [RegistryWidgetControl] = [
    RegistryWidgetControl(id: .quickAdd, featureId: "widgets.controls", title: RegistryL10n.t("Quick Add"), iconId: "action.add", sfSymbol: "plus", action: "quickAdd"),
    RegistryWidgetControl(id: .today, featureId: "widgets.controls", title: RegistryL10n.t("Today"), iconId: "list.today", sfSymbol: "sun.max.fill", action: "openToday"),
    RegistryWidgetControl(id: .do, featureId: "widgets.controls", title: RegistryL10n.t("Do"), iconId: "action.do", sfSymbol: "play.circle", action: "openDo"),
  ]
  static let relevance: [RegistryWidgetRelevance] = [
    RegistryWidgetRelevance(id: .doOpen, kinds: [.do], when: "doOpen", list: nil, from: nil, to: nil, leadMinutes: nil, score: 1.0),
    RegistryWidgetRelevance(id: .timedTaskSoon, kinds: [.tasks], when: "timedTask", list: nil, from: nil, to: nil, leadMinutes: 30, score: 0.8),
    RegistryWidgetRelevance(id: .morning, kinds: [.tasks], when: nil, list: "today", from: "06:00", to: "10:00", leadMinutes: nil, score: 0.6),
    RegistryWidgetRelevance(id: .evening, kinds: [.todayProgress], when: nil, list: nil, from: "17:00", to: "22:00", leadMinutes: nil, score: 0.5),
  ]
  static func kind(_ id: RegistryWidgetKindID) -> RegistryWidgetKind { kinds.first { $0.id == id }! }
  static func option(_ id: RegistryWidgetOptionID) -> RegistryWidgetOption { options.first { $0.id == id }! }
  static func density(_ id: RegistryWidgetDensityID) -> RegistryWidgetDensity { densities.first { $0.id == id }! }
  static func control(_ id: RegistryWidgetControlID) -> RegistryWidgetControl { controls.first { $0.id == id }! }
  static var allDone: String { RegistryL10n.t("All done") }
  static var nothingInDo: String { RegistryL10n.t("Nothing in Do") }
  static var unlockToSee: String { RegistryL10n.t("Unlock Septena to see your tasks") }
  static var signedOut: String { RegistryL10n.t("Open Septena to sign in") }
  static var symbolTitle: String { RegistryL10n.t("Septena") }
  static var symbolDetail: String { RegistryL10n.t("Just the Septena symbol. Tap to open Today.") }
  static func more(count: Int) -> String { RegistryL10n.plural("+%lld more", count: count, one: "+1 more", other: "+%lld more", args: [count]) }
  static func redactedToday(count: Int) -> String { RegistryL10n.plural("%lld tasks today", count: count, one: "1 task today", other: "%lld tasks today", args: [count]) }
}

/// Semantic icon ID → SF Symbol lookup (`registry/icons.json`).
enum RegistryIcons {
  static let sfSymbols: [String: String] = [
    "onboarding.welcome": "safari",
    "onboarding.devices": "laptopcomputer.and.iphone",
    "onboarding.agent": "bubble.left.and.text.bubble.right",
    "onboarding.notes": "note.text",
    "onboarding.account": "person.crop.circle",
    "onboarding.move_in": "tray.and.arrow.down",
    "onboarding.things": "checkmark.square",
    "onboarding.fresh": "plus.circle",
    "onboarding.beta": "flask",
    "onboarding.gift": "gift",
    "onboarding.done": "checkmark.circle.fill",
    "list.today": "sun.max.fill",
    "list.inbox": "tray.full",
    "list.review": "eye",
    "list.agent": "person.2.badge.gearshape",
    "agent.queued": "clock",
    "agent.working": "ellipsis.circle",
    "agent.your_turn": "questionmark.bubble",
    "agent.stopped": "stop.circle",
    "agent.handed_over": "checkmark.seal",
    "agent.done": "checkmark.circle",
    "list.upcoming": "calendar",
    "list.repeating": "arrow.clockwise",
    "list.anytime": "rectangle.stack.fill",
    "list.logbook": "checkmark",
    "list.faded": "circle.dashed",
    "list.waiting": "hourglass",
    "list.tracked": "arrow.up.forward.square",
    "action.bring_back": "arrow.uturn.backward",
    "action.waiting": "hourglass",
    "action.got_it_back": "arrow.uturn.backward.circle",
    "list.starred": "star.fill",
    "list.recently_deleted": "trash",
    "place.area": "folder",
    "place.project": "number",
    "place.section": "text.alignleft",
    "action.edit_details": "info.circle",
    "action.open": "arrow.up.left.and.arrow.down.right",
    "action.share_project": "person.crop.circle.badge.plus",
    "project.shared": "person.2.fill",
    "action.assign": "person",
    "action.share": "square.and.arrow.up",
    "action.accept": "checkmark.seal",
    "action.send_back": "arrowshape.turn.up.backward",
    "action.rename": "pencil",
    "action.copy": "doc.on.doc",
    "action.paste": "doc.on.clipboard",
    "action.duplicate": "plus.square.on.square",
    "selection.mark": "circle",
    "action.complete": "checkmark.circle",
    "action.do": "play.circle",
    "action.do_stop": "pause.circle",
    "action.do_here": "arrow.up.left.and.arrow.down.right",
    "action.do_show_list": "list.bullet",
    "action.cancel": "xmark.circle",
    "action.delete": "trash",
    "action.let_go": "wind",
    "action.restore": "arrow.uturn.backward",
    "action.today_add": "sun.max.fill",
    "action.today_remove": "sun.min",
    "action.schedule": "calendar",
    "action.when": "calendar",
    "action.deadline": "flag",
    "date.tomorrow": "sunrise",
    "date.clear": "xmark.circle",
    "date.time": "clock",
    "action.clear_schedule": "calendar.badge.minus",
    "action.move": "folder",
    "action.move_to": "arrow.right",
    "action.more": "ellipsis",
    "action.repeat": "arrow.clockwise",
    "action.repeat_pause": "pause.circle",
    "action.repeat_resume": "play.circle",
    "action.repeat_next_copy": "plus.circle",
    "action.move_section": "text.append",
    "action.move_up": "chevron.up",
    "action.move_down": "chevron.down",
    "action.add": "plus",
    "action.go_back": "chevron.backward",
    "action.go_forward": "chevron.forward",
    "action.search": "magnifyingglass",
    "action.settings": "gearshape",
    "action.sidebar": "sidebar.leading",
    "action.notes": "text.alignleft",
    "action.discuss": "bubble.left.and.bubble.right",
    "action.attachment": "paperclip",
    "action.history": "clock.arrow.circlepath",
    "action.checklist": "checklist",
    "action.tag": "tag",
    "action.reminder": "bell",
    "action.star": "star",
    "action.emoji": "face.smiling",
    "settings.account": "person.crop.circle",
    "settings.devices": "laptopcomputer.and.iphone",
    "settings.sign_in_approval": "person.badge.key",
    "auth.device": "laptopcomputer.and.iphone",
    "auth.apple": "apple.logo",
    "auth.google": "g.circle",
    "auth.microsoft": "m.circle",
    "auth.email": "envelope",
    "auth.scan_code": "qrcode.viewfinder",
    "settings.general": "slider.horizontal.3",
    "settings.tasks": "checklist",
    "action.reference": "link.badge.plus",
    "reference.email": "envelope",
    "reference.thread": "envelope",
    "reference.event": "calendar",
    "reference.issue": "smallcircle.filled.circle",
    "reference.task": "checkmark.square",
    "reference.door": "arrow.up.right.square",
    "reference.url": "globe",
    "reference.file": "doc",
    "reference.other": "link",
    "task.added_by_agent": "text.bubble.badge.sparkles",
    "settings.ai_agents": "cpu",
    "settings.agents": "person.2",
    "settings.claude": "bubble.left.and.text.bubble.right",
    "settings.connections_ai": "brain.head.profile",
    "settings.connections": "link",
    "settings.data": "square.and.arrow.up",
    "settings.export": "square.and.arrow.up",
    "settings.privacy": "hand.raised",
    "settings.about": "info.circle",
    "settings.advanced": "wrench.and.screwdriver",
    "settings.skills": "book.closed",
    "settings.diagnostics": "stethoscope",
    "settings.appearance": "paintpalette",
    "settings.calendar": "calendar",
    "settings.reminders": "checklist",
    "settings.import": "square.and.arrow.down",
    "settings.backend": "arrow.up.doc",
    "status.syncing": "arrow.triangle.2.circlepath",
    "settings.animations": "party.popper",
    "settings.help": "questionmark.circle",
    "settings.changelog": "clock.arrow.circlepath",
    "settings.beta": "flask",
    "settings.feedback": "paperplane",
    "settings.community": "bubble.left.and.bubble.right",
    "settings.external_link": "arrow.up.right",
    "settings.open_source": "chevron.left.forwardslash.chevron.right",
    "settings.paste": "doc.on.clipboard",
    "settings.plus": "plus.circle.fill",
    "settings.notifications": "bell",
    "settings.language": "globe",
    "settings.shortcuts": "keyboard",
    "settings.siri_shortcuts": "square.2.layers.3d",
    "plans.free": "iphone",
    "plans.pro": "infinity",
    "plans.history": "clock.arrow.circlepath",
    "plans.plus": "plus",
    "plans.devices": "laptopcomputer.and.iphone",
    "plans.agents": "bubble.left.and.text.bubble.right.fill",
    "plans.files": "paperclip",
    "notice.sign_in": "person.crop.circle.badge.exclamationmark",
    "notice.rolled_in": "arrow.down.circle",
    "notice.get_started": "sparkles",
    "notice.fade_intro": "circle.lefthalf.filled",
    "convo.needs_you": "circle.fill",
    "convo.working": "circle.fill",
    "convo.done": "checkmark.circle.fill",
    "convo.wont_do": "minus.circle",
    "notice.weekly_sweep": "circle.dashed",
    "action.text_size": "textformat.size",
    "action.window": "macwindow",
    "action.sort": "arrow.up.arrow.down",
    "export.save": "square.and.arrow.down",
    "export.document": "doc.text",
    "import.choose_file": "doc.badge.plus",
    "import.planned": "clock",
    "import.read_account": "arrow.down.circle",
    "import.account_sign_in": "person.crop.circle.badge.checkmark",
    "action.merge": "arrow.triangle.merge",
    "action.more_circle": "ellipsis.circle",
    "action.remove": "xmark",
    "action.reminder_off": "bell.slash",
    "repeat.weekdays": "briefcase",
    "selection.checked": "checkmark",
    "selection.partial": "minus",
    "ui.chevron_right": "chevron.right",
    "ui.chevron_down": "chevron.down",
    "action.add_circle": "plus.circle",
    "ui.dot": "circle.fill",
    "place.area_stack": "square.stack.3d.up",
    "place.no_area": "tray",
    "action.hide": "eye.slash",
    "action.move_circle": "arrow.right.circle",
    "action.open_step": "arrow.up.forward",
    "import.row": "arrow.down",
    "convo.acceptance": "target",
    "convo.agent_activity": "ellipsis.bubble",
    "convo.verified": "checkmark.seal.fill",
    "convo.reply": "arrowshape.turn.up.left",
    "privacy.locked": "lock.fill",
    "ai.apple_intelligence": "apple.intelligence",
    "device.watch": "applewatch",
    "device.iphone_connect": "iphone.and.arrow.forward",
    "action.reset": "arrow.counterclockwise",
    "ui.chevron_left": "chevron.left",
    "selection.active_circle": "circle.inset.filled",
    "action.deadline_filled": "flag.fill",
    "attachment.photo": "photo",
    "action.sign_out": "rectangle.portrait.and.arrow.right",
    "action.new_section": "rectangle.split.1x2",
    "action.text_size_larger": "textformat.size.larger",
    "action.text_size_smaller": "textformat.size.smaller",
    "place.inbox_filled": "tray.fill",
    "camera.unavailable": "video.slash",
    "status.offline": "wifi.slash",
    "action.clear_filled": "xmark.circle.fill",
  ]

  static func sfSymbol(for id: String) -> String {
    sfSymbols[id] ?? "circle"
  }

  /// Filled variants (`icons.json` `sfSymbolOn`) a control shows while it is on.
  static let sfSymbolsOn: [String: String] = [
    "selection.mark": "checkmark.circle.fill",
    "action.do": "play.circle.fill",
    "action.star": "star.fill",
  ]

  /// The symbol for `id` in a control's state: its filled variant while on,
  /// when the icon declares one. Every on/off control reads its icon here.
  static func sfSymbol(for id: String, on: Bool) -> String {
    on ? (sfSymbolsOn[id] ?? sfSymbol(for: id)) : sfSymbol(for: id)
  }
}

/// A connected agent's mark (`icons.json` `agentLogos`). The vector is the
/// template image `asset` in Septena/App/Assets.xcassets, generated with this file.
struct RegistryAgentLogo: Sendable, Hashable {
  let id: String
  let name: String
  let match: [String]
  var asset: String { "AgentLogos/\(id)" }
}

enum RegistryAgentLogos {
  static let logos: [RegistryAgentLogo] = [
    RegistryAgentLogo(id: "claude-code", name: "Claude Code", match: ["claude code", "claude-code", "claudecode"]),
    RegistryAgentLogo(id: "claude", name: "Claude", match: ["claude"]),
    RegistryAgentLogo(id: "codex", name: "Codex", match: ["codex"]),
    RegistryAgentLogo(id: "openai", name: "ChatGPT", match: ["chatgpt", "openai"]),
    RegistryAgentLogo(id: "gemini", name: "Gemini", match: ["gemini"]),
    RegistryAgentLogo(id: "cursor", name: "Cursor", match: ["cursor"]),
    RegistryAgentLogo(id: "github-copilot", name: "GitHub Copilot", match: ["copilot", "vs code", "vscode", "visual studio code"]),
    RegistryAgentLogo(id: "windsurf", name: "Windsurf", match: ["windsurf", "codeium"]),
    RegistryAgentLogo(id: "perplexity", name: "Perplexity", match: ["perplexity"]),
    RegistryAgentLogo(id: "mistral", name: "Le Chat", match: ["mistral", "le chat"]),
    RegistryAgentLogo(id: "grok", name: "Grok", match: ["grok"]),
  ]
  /// The mark for a client no logo matches: the letters AI in a rounded square.
  static let fallback = RegistryAgentLogo(id: "agent", name: "Agent", match: [])
  /// The first logo with a match term inside the client name, else `fallback`.
  static func mark(forClient clientName: String) -> RegistryAgentLogo {
    let name = clientName.lowercased()
    return logos.first { logo in logo.match.contains { name.contains($0) } } ?? fallback
  }
  /// The logo with this id (a connect choice's `logo`), else `fallback`.
  static func mark(id: String?) -> RegistryAgentLogo {
    logos.first { $0.id == id } ?? fallback
  }
}

/// A signed-in device's mark (`icons.json` `deviceLogos`). The vector is the
/// template image `asset` in Septena/App/Assets.xcassets, generated with this file.
struct RegistryDeviceLogo: Sendable, Hashable {
  let id: String
  let name: String
  let match: [String]
  var asset: String { "DeviceLogos/\(id)" }
}

enum RegistryDeviceLogos {
  static let logos: [RegistryDeviceLogo] = [
    RegistryDeviceLogo(id: "orb", name: "Septena Orb", match: ["orb", "tinyseptena"]),
    RegistryDeviceLogo(id: "watch", name: "Apple Watch", match: ["septask-watch", "septena-watch", "watch"]),
    RegistryDeviceLogo(id: "ios", name: "iPhone or iPad", match: ["septask-ios", "septena-ios", "iphone", "ipad", "ios"]),
    RegistryDeviceLogo(id: "mac", name: "Mac", match: ["septask-mac", "septena-mac", "macos", "mac"]),
    RegistryDeviceLogo(id: "android", name: "Android", match: ["android"]),
    RegistryDeviceLogo(id: "windows", name: "Windows", match: ["windows", "win32", "win"]),
    RegistryDeviceLogo(id: "linux", name: "Linux", match: ["linux"]),
    RegistryDeviceLogo(id: "web", name: "Browser", match: ["web", "browser"]),
  ]
  /// The mark for a device client no logo matches: a generic display outline.
  static let fallback = RegistryDeviceLogo(id: "device", name: "Device", match: [])
  /// The first logo with a match term inside the device's client name, else `fallback`.
  static func mark(forClient clientName: String?) -> RegistryDeviceLogo {
    let name = (clientName ?? "").lowercased()
    return logos.first { logo in logo.match.contains { name.contains($0) } } ?? fallback
  }
}

/// A sign-in provider's own mark (`icons.json` `signInMarks`), keyed by icon token.
/// The vector is the image `asset` in Septena/App/Assets.xcassets, generated with this
/// file: a template image when every layer is `ink`, else the original colors.
struct RegistrySignInMark: Sendable, Hashable {
  let token: String
  let name: String
  let asset: String
  /// True when the mark draws in the text color (every layer is `ink`).
  let isTemplate: Bool
}

enum RegistrySignInMarks {
  static let marks: [String: RegistrySignInMark] = [
    "auth.apple": RegistrySignInMark(token: "auth.apple", name: "Apple", asset: "SignInMarks/apple", isTemplate: true),
    "auth.google": RegistrySignInMark(token: "auth.google", name: "Google", asset: "SignInMarks/google", isTemplate: false),
    "auth.microsoft": RegistrySignInMark(token: "auth.microsoft", name: "Microsoft", asset: "SignInMarks/microsoft", isTemplate: false),
  ]
  /// The mark for an icon token such as `auth.google`, or nil when it has none.
  static func mark(for token: String) -> RegistrySignInMark? { marks[token] }
}

/// Exotic-fruit app accent descriptor (`registry/tokens.json`, ADR 0019).
struct RegistryFruitAccent: Sendable, Hashable, Identifiable {
  let id: String
  let name: String
  let origin: String
  let lightHex: String
  let darkHex: String
  let checkLightHex: String
  let checkDarkHex: String
  let multicolor: Bool
}

/// One avatar fill: a single-color fruit accent (`registry/tokens.json` `avatarColors`, #857).
struct RegistryAvatarColor: Sendable, Hashable, Identifiable {
  let id: String
  let name: String
  let lightHex: String
  let darkHex: String
  /// Ink for initials on the fill.
  let inkLightHex: String
  let inkDarkHex: String
}

/// One haptic beat (`registry/tokens.json` `haptics.patterns`). A continuous beat lasts durationMs.
struct RegistryHapticBeat: Sendable, Hashable {
  let continuous: Bool
  let atMs: Int
  let durationMs: Int
  let intensity: Float
  let sharpness: Float
}

/// A composed haptic and the vocabulary event (`haptics.events`) a device without composed haptics plays.
struct RegistryHapticPattern: Sendable, Hashable {
  let beats: [RegistryHapticBeat]
  let fallback: String
}

/// One symbol-motion moment (`registry/tokens.json` `motion.symbols`): the SF Symbol effect, whether a symbol change uses the replace transition, the equivalent kind other shells play, and when it plays.
struct RegistrySymbolMoment: Sendable, Hashable {
  let id: String
  let apple: String
  let replace: Bool
  let kind: String
  let trigger: String
}

/// Procedural header-wash texture descriptor (`registry/tokens.json`, ADR 0019).
struct RegistryTextureOption: Sendable, Hashable, Identifiable {
  let id: String
  let name: String
  let tag: String
}

/// Shared numeric and palette design tokens (`registry/tokens.json`).
enum RegistryTokens {
  enum Selection {
    static let emphasizedAlphaLight: Double = 0.22
    static let emphasizedAlphaDark: Double = 0.34
    static let unemphasizedAlphaLight: Double = 0.1
    static let unemphasizedAlphaDark: Double = 0.14
    static let chipSelectedFillOpacity: Double = 0.22
    static let pointerHoverAlphaLight: Double = 0.07
    static let pointerHoverAlphaDark: Double = 0.12
  }
  /// The insertion mark's opacity over the Magic Plus color (`tokens.json` `insertionMark`).
  enum InsertionMark {
    static let alphaLight: Double = 0.45
    static let alphaDark: Double = 1
  }
  /// The dashed outline of a proposal box (`tokens.json` `checkbox`).
  enum Checkbox {
    static let proposalDash: Double = 2
    static let proposalGap: Double = 1
    /// The accept motion: the dashes close into a solid line over this many ms.
    static let acceptCloseMs: Int = 420
    /// The accept motion's cubic Bezier: x1, y1, x2, y2.
    static let acceptCloseCurve: [Double] = [0.2, 0, 0, 1]
  }
  /// The Move picker's rows (`tokens.json` `movePicker`, #1665): points, ms.
  enum MovePicker {
    static let rowHeight: Double = 32
    static let touchTarget: Double = 44
    static let rowGap: Double = 0
    static let selectedHoldMs: Int = 180
  }
  /// The attached image preview above Accept in Review and on the task page (`tokens.json` `reviewPreview`, #1915).
  enum ReviewPreview {
    static let maxHeight: Double = 220
  }
  enum Radii {
    static let card: Double = 22
    static let small: Double = 6
    static let transientSurface: Double = 12
  }
  enum Spacing {
    static let xs: Double = 4
    static let sm: Double = 8
    static let md: Double = 12
    static let lg: Double = 16
    static let pageGutter: Double = 20
    static let pageTop: Double = 12
  }
  enum DesktopColumn {
    static let marginFraction: Double = 0.1
    static let minInset: Double = 10
    static let maxInset: Double = 220
    static let verticalInset: Double = 48
    static let titleBarGap: Double = 20
  }
  enum CompletionMotion {
    static let settleDelayMs: Int = 3000
    static let fadeOutMs: Int = 350
    static let checkPopMs: Int = 280
    static let pulseRingMs: Int = 400
    static let popFromScale: Double = 0.55
    static let popPeakScale: Double = 1.14
    static let markFromScale: Double = 0.25
    static let markPeakScale: Double = 1.12
    static let ringFromScale: Double = 0.9
    static let ringToScale: Double = 1.9
    static let ringOpacity: Double = 0.55
  }
  /// The day-cleared burst (`motion.cleared`): sparks and a core ring from one point. Plays only when at least `minDoneToday` tasks are done today.
  enum ClearedMotion {
    static let minDoneToday: Int = 3
    static let sparkCount: Int = 40
    static let travelMs: Int = 1100
    static let corePopMs: Int = 400
    static let minDistance: Int = 90
    static let maxDistance: Int = 220
    static let gravity: Int = 40
    static let minSparkSize: Int = 4
    static let maxSparkSize: Int = 10
    static let spinDegrees: Int = 260
    static let coreDiameter: Int = 90
    static let corePeakScale: Double = 1.9
    static let coreOpacity: Double = 0.9
  }
  /// The Inbox zero header motion (`motion.inboxZero`, docs/INBOX_ZERO_MOTION_SPEC.md).
  enum InboxZeroMotion {
    static let holdMs: Int = 900
  }
  /// Task leave motion (`motion.leave`, docs/TASK_LEAVE_MOTION_SPEC.md).
  enum LeaveMotion {
    static let markInMs: Int = 160
    static let holdMs: Int = 700
    static let exitMs: Int = 360
    static let slideDistance: Int = 32
    static let deleteExitMs: Int = 220
    static let dissolveMs: Int = 700
    static let batchCap: Int = 4
    static let liftScale: Double = 0.96
    /// The share of the exit that plays on the row before the list collapses its slot.
    static let collapseOverlap: Double = 0.6
  }
  /// Remote moments (`motion.remoteMoment`, docs/HAPTICS_SPEC.md §3.1): the corner dot pop of an agent reply and the hand-back slide into Review.
  enum RemoteMomentMotion {
    static let dotPopMs: Int = 420
    static let handBackMs: Int = 460
    static let handBackDistance: Int = 28
    static let dotFromScale: Double = 0.1
    static let dotPeakScale: Double = 1.4
  }
  /// The once-a-day Today settle-in (`motion.todaySettleIn`, docs/TODAY_SETTLE_IN_SPEC.md).
  enum TodaySettleInMotion {
    static let staggerMs: Int = 35
    static let durationMs: Int = 380
    static let maxRows: Int = 8
    static let riseDistance: Int = 10
    static let armMs: Int = 3000
  }
  /// Symbol motion (`motion.symbols`, docs/DesignSpec.md section 9): one effect per meaning.
  enum SymbolMotion {
    static let star = RegistrySymbolMoment(id: "star", apple: "bounce", replace: true, kind: "pop", trigger: "change")
    static let todayMark = RegistrySymbolMoment(id: "todayMark", apple: "drawOn", replace: false, kind: "draw", trigger: "appear")
    static let listSelect = RegistrySymbolMoment(id: "listSelect", apple: "bounce", replace: false, kind: "pop", trigger: "change")
    static let reminderSet = RegistrySymbolMoment(id: "reminderSet", apple: "wiggle", replace: false, kind: "shake", trigger: "change")
    static let magicPlus = RegistrySymbolMoment(id: "magicPlus", apple: "bounce", replace: false, kind: "pop", trigger: "change")
    static let syncActive = RegistrySymbolMoment(id: "syncActive", apple: "breathe", replace: false, kind: "breathe", trigger: "active")
    static let emptyState = RegistrySymbolMoment(id: "emptyState", apple: "breathe", replace: false, kind: "breathe", trigger: "appear")
  }
  /// The trackpad feel of each haptic verb (`haptics.events.*.mac`, docs/HAPTICS_SPEC.md §4): a trackpad feedback pattern name, or "none". Played by KitHaptics.
  enum MacHapticFeels {
    static let press = "none"
    static let selection = "alignment"
    static let commit = "generic"
    static let threshold = "levelChange"
    static let success = "generic"
    static let warning = "generic"
  }
  /// The composed completion haptics (`haptics.patterns`, docs/HAPTICS_SPEC.md).
  enum HapticPatterns {
    static let taskDone = RegistryHapticPattern(beats: [
      RegistryHapticBeat(continuous: false, atMs: 40, durationMs: 0, intensity: 0.42, sharpness: 0.78),
      RegistryHapticBeat(continuous: false, atMs: 120, durationMs: 0, intensity: 0.14, sharpness: 0.45),
    ], fallback: "commit")
    static let taskDoneToday = RegistryHapticPattern(beats: [
      RegistryHapticBeat(continuous: false, atMs: 40, durationMs: 0, intensity: 0.45, sharpness: 0.7),
      RegistryHapticBeat(continuous: false, atMs: 160, durationMs: 0, intensity: 0.22, sharpness: 0.3),
    ], fallback: "commit")
    static let dayCleared = RegistryHapticPattern(beats: [
      RegistryHapticBeat(continuous: true, atMs: 0, durationMs: 450, intensity: 0.4, sharpness: 0.4),
      RegistryHapticBeat(continuous: false, atMs: 460, durationMs: 0, intensity: 0.6, sharpness: 0.7),
    ], fallback: "commit")
    static let inboxCleared = RegistryHapticPattern(beats: [
      RegistryHapticBeat(continuous: false, atMs: 0, durationMs: 0, intensity: 0.4, sharpness: 0.25),
      RegistryHapticBeat(continuous: false, atMs: 220, durationMs: 0, intensity: 0.24, sharpness: 0.45),
    ], fallback: "commit")
    static let proposalArrived = RegistryHapticPattern(beats: [
      RegistryHapticBeat(continuous: false, atMs: 0, durationMs: 0, intensity: 0.26, sharpness: 0.2),
      RegistryHapticBeat(continuous: false, atMs: 110, durationMs: 0, intensity: 0.16, sharpness: 0.15),
    ], fallback: "selection")
    static let ghostCheck = RegistryHapticPattern(beats: [
      RegistryHapticBeat(continuous: false, atMs: 40, durationMs: 0, intensity: 0.2, sharpness: 0.6),
      RegistryHapticBeat(continuous: false, atMs: 120, durationMs: 0, intensity: 0.07, sharpness: 0.4),
    ], fallback: "selection")
    static let agentReplied = RegistryHapticPattern(beats: [
      RegistryHapticBeat(continuous: false, atMs: 60, durationMs: 0, intensity: 0.24, sharpness: 0.55),
    ], fallback: "selection")
    static let handedBack = RegistryHapticPattern(beats: [
      RegistryHapticBeat(continuous: false, atMs: 80, durationMs: 0, intensity: 0.36, sharpness: 0.22),
    ], fallback: "press")
  }
  static let accentPalette: [String] = ["#ef4444", "#f97316", "#f59e0b", "#eab308", "#84cc16", "#22c55e", "#10b981", "#14b8a6", "#06b6d4", "#0ea5e9", "#3b82f6", "#6366f1", "#8b5cf6", "#a855f7", "#ec4899", "#f43f5e"]
  static let avatarColors: [RegistryAvatarColor] = [
    RegistryAvatarColor(id: "tamarillo", name: RegistryL10n.t("Tamarillo"), lightHex: "#D6333F", darkHex: "#FF5C67", inkLightHex: "#FFFFFF", inkDarkHex: "#FFFFFF"),
    RegistryAvatarColor(id: "persimmon", name: RegistryL10n.t("Persimmon"), lightHex: "#E05212", darkHex: "#FF7738", inkLightHex: "#FFFFFF", inkDarkHex: "#FFFFFF"),
    RegistryAvatarColor(id: "yuzu", name: RegistryL10n.t("Yuzu"), lightHex: "#C28500", darkHex: "#F2BF2C", inkLightHex: "#FFFFFF", inkDarkHex: "#141518"),
    RegistryAvatarColor(id: "carambola", name: RegistryL10n.t("Carambola"), lightHex: "#5B8C00", darkHex: "#9EE034", inkLightHex: "#FFFFFF", inkDarkHex: "#141518"),
    RegistryAvatarColor(id: "haskap", name: RegistryL10n.t("Haskap"), lightHex: "#1D63DC", darkHex: "#4E94FF", inkLightHex: "#FFFFFF", inkDarkHex: "#FFFFFF"),
    RegistryAvatarColor(id: "acai", name: RegistryL10n.t("Açaí"), lightHex: "#6544D6", darkHex: "#9B82FF", inkLightHex: "#FFFFFF", inkDarkHex: "#FFFFFF"),
    RegistryAvatarColor(id: "pitaya", name: RegistryL10n.t("Pitaya"), lightHex: "#D4266C", darkHex: "#FF5C9B", inkLightHex: "#FFFFFF", inkDarkHex: "#FFFFFF"),
    RegistryAvatarColor(id: "jabuticaba", name: RegistryL10n.t("Jabuticaba"), lightHex: "#27272E", darkHex: "#E4E4EA", inkLightHex: "#FFFFFF", inkDarkHex: "#141518"),
  ]
  /// The fill of an account that never picked one, and of a member without an avatar.
  static let avatarDefaultColorId = "persimmon"
  /// Tag colors stored before the fruit palette, read as the nearest fruit (`tokens.json` `tagColors.legacy`).
  static let tagColorLegacy: [String: String] = ["blue": "haskap", "teal": "haskap", "amber": "persimmon", "green": "carambola", "red": "tamarillo", "purple": "acai", "pink": "pitaya"]
  static let fruitAccents: [RegistryFruitAccent] = [
    RegistryFruitAccent(id: "colorful", name: RegistryL10n.t("Colorful"), origin: "Default · Blue + semantic", lightHex: "#007AFF", darkHex: "#0A84FF", checkLightHex: "#FFFFFF", checkDarkHex: "#FFFFFF", multicolor: true),
    RegistryFruitAccent(id: "tamarillo", name: RegistryL10n.t("Tamarillo"), origin: "Andes · Crimson", lightHex: "#D6333F", darkHex: "#FF5C67", checkLightHex: "#FFFFFF", checkDarkHex: "#FFFFFF", multicolor: false),
    RegistryFruitAccent(id: "persimmon", name: RegistryL10n.t("Persimmon"), origin: "East Asia · Vermilion", lightHex: "#E05212", darkHex: "#FF7738", checkLightHex: "#FFFFFF", checkDarkHex: "#FFFFFF", multicolor: false),
    RegistryFruitAccent(id: "yuzu", name: RegistryL10n.t("Yuzu"), origin: "Japan · Citrus gold", lightHex: "#C28500", darkHex: "#F2BF2C", checkLightHex: "#FFFFFF", checkDarkHex: "#141518", multicolor: false),
    RegistryFruitAccent(id: "carambola", name: RegistryL10n.t("Carambola"), origin: "SE Asia · Starfruit", lightHex: "#5B8C00", darkHex: "#9EE034", checkLightHex: "#FFFFFF", checkDarkHex: "#141518", multicolor: false),
    RegistryFruitAccent(id: "haskap", name: RegistryL10n.t("Haskap"), origin: "Hokkaido · Honeyberry blue", lightHex: "#1D63DC", darkHex: "#4E94FF", checkLightHex: "#FFFFFF", checkDarkHex: "#FFFFFF", multicolor: false),
    RegistryFruitAccent(id: "acai", name: RegistryL10n.t("Açaí"), origin: "Amazon · Indigo", lightHex: "#6544D6", darkHex: "#9B82FF", checkLightHex: "#FFFFFF", checkDarkHex: "#FFFFFF", multicolor: false),
    RegistryFruitAccent(id: "pitaya", name: RegistryL10n.t("Pitaya"), origin: "Mesoamerica · Dragonfruit", lightHex: "#D4266C", darkHex: "#FF5C9B", checkLightHex: "#FFFFFF", checkDarkHex: "#FFFFFF", multicolor: false),
    RegistryFruitAccent(id: "jabuticaba", name: RegistryL10n.t("Jabuticaba"), origin: "Brazil · Obsidian ink", lightHex: "#27272E", darkHex: "#E4E4EA", checkLightHex: "#FFFFFF", checkDarkHex: "#141518", multicolor: false),
  ]
  /// Icon id → hex for icons that keep their semantic color under the
  /// multicolor fruit (`multicolorGlyphs`); other fruits tint them with the accent.
  static let multicolorGlyphHex: [String: String] = ["list.today": "#F5C721"]
  static let textures: [RegistryTextureOption] = [
    RegistryTextureOption(id: "none", name: RegistryL10n.t("Pure Canvas"), tag: RegistryL10n.t("Baseline")),
    RegistryTextureOption(id: "topography", name: RegistryL10n.t("Topography"), tag: RegistryL10n.t("Height Map")),
    RegistryTextureOption(id: "fieldMatrix", name: RegistryL10n.t("Field Matrix"), tag: RegistryL10n.t("Industrial")),
    RegistryTextureOption(id: "stippleDrift", name: RegistryL10n.t("Stipple Drift"), tag: RegistryL10n.t("Print / Ink")),
    RegistryTextureOption(id: "ridges", name: RegistryL10n.t("Ridge Lines"), tag: RegistryL10n.t("Elevation")),
    RegistryTextureOption(id: "washiPaper", name: RegistryL10n.t("Washi Paper"), tag: RegistryL10n.t("Tactile")),
  ]
  static let textScaleFactors: [Int: Double] = [
    -2: 0.85,
    -1: 0.92,
    0: 1,
    1: 1.1,
    2: 1.2,
  ]
}

/// Desktop Settings sidebar tab descriptor (`registry/settings.json`).
struct RegistrySettingsTab: Sendable, Hashable, Identifiable {
  let id: String
  let title: String
  let iconId: String
  let sfSymbol: String
  let group: String
  let paletteSlot: Int?
  let featureId: String
  /// The tab shows on `platform` when its capability ships (ADR 0015).
  func applies(to platform: String) -> Bool { RegistryCapabilities.isAvailable(featureId, on: platform) }
}

/// Choice option descriptor for enum/bounded settings (`registry/settings.json`).
struct RegistrySettingsOption: Sendable, Hashable, Identifiable {
  let value: String
  let title: String
  /// A capability (`capabilities.json`) the option needs; nil when every platform has it.
  var featureId: String? = nil
  var id: String { value }
  func applies(to platform: String) -> Bool { featureId.map { RegistryCapabilities.isAvailable($0, on: platform) } ?? true }
}

/// One item in a Settings root group or page section (`registry/settings.json`).
struct RegistrySettingsItem: Sendable, Hashable, Identifiable {
  let kind: String
  let key: String?
  let page: String?
  let surface: String?
  let label: String?
  let detail: String?
  let iconId: String?
  let sfSymbol: String?
  let statusKey: String?
  let visibility: String
  let platforms: [String]?
  let featureId: String?
  var id: String { "\(kind):\(key ?? page ?? surface ?? label ?? "item")" }
  /// The item shows on `platform`: listed there and its capability ships (ADR 0015).
  func applies(to platform: String) -> Bool { (platforms?.contains(platform) ?? true) && featureId.map { RegistryCapabilities.isAvailable($0, on: platform) } != false }
}

/// One root-level group in mobile Settings (`registry/settings.json`).
struct RegistrySettingsGroup: Sendable, Hashable, Identifiable {
  let id: String
  let header: String?
  let mobilePresentation: String
  let items: [RegistrySettingsItem]
}

/// One section inside a pushed Settings page (`registry/settings.json`).
struct RegistrySettingsSection: Sendable, Hashable, Identifiable {
  let id: String
  let header: String?
  let footer: String?
  /// The footer while signed in, when it differs (`footerSignedIn`, #1256).
  let footerSignedIn: String?
  let platforms: [String]?
  /// `sheet`: the page shows an add button (`addLabel`, `addSFSymbol`) that opens this section.
  let presentation: String?
  let addLabel: String?
  let addSFSymbol: String?
  let items: [RegistrySettingsItem]
  func applies(to platform: String) -> Bool { platforms?.contains(platform) ?? true }
  func footer(signedIn: Bool) -> String? { signedIn ? (footerSignedIn ?? footer) : footer }
}

/// One depth-1 or depth-2 Settings page (`registry/settings.json`).
struct RegistrySettingsPage: Sendable, Hashable, Identifiable {
  let id: String
  let title: String
  let iconId: String
  let sfSymbol: String
  let depth: Int
  let platforms: [String]?
  let featureId: String
  let sections: [RegistrySettingsSection]
  /// The page shows on `platform`: listed there and its capability ships (ADR 0015).
  func applies(to platform: String) -> Bool { (platforms?.contains(platform) ?? true) && RegistryCapabilities.isAvailable(featureId, on: platform) }
}

/// Unified task-app settings keys, defaults, synced-key list, and taxonomy (`registry/settings.json`).
enum RegistrySettings {
  /// The help center. Help rows and menu items open it or a page below it.
  static let helpURL = URL(string: "https://septena.app/help")!
  /// The public version history (changelog/updates/, rendered by septena.app).
  static let changelogURL = URL(string: "https://septena.app/changelog")!
  /// The community forum (GitHub Discussions). The About page links to it.
  static let communityURL = URL(string: "https://github.com/septena/septena/discussions")!
  /// The public source repository. The About page links to it.
  static let sourceURL = URL(string: "https://github.com/septena/septena")!
  static let syncedKeys: [String] = ["welcomeName", "personalBrief", "telemetryLevel", "calendarHiddenTitles", "rolledInDismissedOn", "homeTimezone", "agentsPaused", "agentIndexOptIn", "agentCommentNotifications", "agentCommentNotificationsByAgent", "getStartedDismissed", "getStartedSteps", "upsellsSeen", "noticesSeen", "onboardedAt", "accentColor", "canvasTexture", "textureIntensity", "textureMotion", "smartListOrder", "smartListHidden", "smartListPlacement", "listSort", "companionShowInbox", "companionDayRing", "showReflectionStats", "tasksShowAging", "fadeSweptAt", "fadeSweepDismissedOn"]
  /// Storage keys the phone hands to its watch (keys whose `platforms` list
  /// `watchos`). The watch draws with the phone's value, or the default.
  static let watchStorageKeys: [String] = []

  enum StorageKey {
    static let welcomeName = "septena.homepage.welcomeName"
    static let personalBrief = "septena.agent.personalBrief"
    static let telemetryLevel = "septena.privacy.telemetryLevel"
    static let rolledInDismissedOn = "septena.newTodos.dismissedDate"
    static let welcomeSeenAt = "septena.onboarding.welcomeSeenAt"
    static let accentColor = "septena.appearance.accentColor"
    static let canvasTexture = "septena.appearance.canvasTexture"
    static let textureIntensity = "septena.appearance.textureIntensity"
    static let textureMotion = "septena.appearance.textureMotion"
    static let smartListOrder = "septena.sidebar.smartListOrder"
    static let smartListHidden = "septena.sidebar.smartListHidden"
    static let smartListPlacement = "septena.sidebar.smartListPlacement"
    static let listSort = "septena.lists.sort"
    static let companionShowInbox = "septena.companion.showInbox"
    static let companionDayRing = "septena.companion.dayRing"
    static let spotlightEnabled = "septena.spotlight.enabled"
    static let appearanceMode = "septena.appearance.mode"
    static let syncTheme = "septena.appearance.syncTheme"
    static let appIconFinish = "septena.appearance.appIconFinish"
    static let todayGroupByList = "septena.today.groupByList"
    static let tasksShowAging = "septena.tasks.showAging"
    static let tasksFilingSuggestions = "septena.tasks.filingSuggestions"
    static let tasksShowCalendarEvents = "septena.tasks.showCalendarEvents"
    static let textSizeStep = "septena.display.textSizeStep"
    static let aiMode = "septena.ai.mode"
    static let diagnosticsEnabled = "septena.diagnostics.enabled"
    static let showModelLabels = "septena.ai.showModelTags"
    static let pccRoutingEnabled = "septena.ai.pccRoutingEnabled"
    static let pccReasoning = "septena.ai.pccReasoning"
    static let betaFeedbackButton = "septena.beta.feedbackButton"
  }

  /// Old storage keys: a value there moves to the current key once (`StoredKeyRenames`).
  static let legacyStorageKeys: [(old: String, new: String)] = [
    (old: "septask.diagnostics.enabled", new: "septena.diagnostics.enabled"),
  ]

  enum Defaults {
    static let welcomeName: String = ""
    static let personalBrief: String = ""
    static let telemetryLevel: String = "balanced"
    static let agentsPaused: Bool = false
    static let agentIndexOptIn: Bool = false
    static let agentCommentNotifications: String = "needs_input"
    static let getStartedDismissed: Bool = false
    static let accentColor: String = "colorful"
    static let canvasTexture: String = "none"
    static let textureIntensity: Int = 55
    static let textureMotion: String = "still"
    static let companionShowInbox: Bool = true
    static let companionDayRing: Bool = false
    static let showReflectionStats: Bool = true
    static let spotlightEnabled: Bool = true
    static let appearanceMode: String = "system"
    static let syncTheme: Bool = true
    static let appIconFinish: String = "obsidian"
    static let todayGroupByList: Bool = true
    static let tasksShowAging: Bool = true
    static let tasksFilingSuggestions: Bool = true
    static let tasksShowCalendarEvents: Bool = true
    static let textSizeStep: Int = 0
    static let aiMode: String = "auto"
    static let diagnosticsEnabled: Bool = false
    static let showModelLabels: Bool = true
    static let pccRoutingEnabled: Bool = false
    static let pccReasoning: String = "balanced"
    static let betaFeedbackButton: Bool = true
  }

  enum TabID {
    static let account = "account"
    static let beta = "beta"
    static let general = "general"
    static let appearance = "appearance"
    static let agents = "agents"
    static let devicesAccess = "devices_access"
    static let connections = "connections"
    static let privacy = "privacy"
    static let about = "about"
  }

  enum PageID {
    static let account = "account"
    static let plus = "plus"
    static let devicesAccess = "devices_access"
    static let general = "general"
    static let smartLists = "smart_lists"
    static let aiPreferences = "ai_preferences"
    static let appearance = "appearance"
    static let agents = "agents"
    static let connections = "connections"
    static let calendar = "calendar"
    static let reminders = "reminders"
    static let shortcuts = "shortcuts"
    static let privacy = "privacy"
    static let dataImport = "data_import"
    static let dataExport = "data_export"
    static let about = "about"
    static let advanced = "advanced"
    static let beta = "beta"
  }

  static let optionsByKey: [String: [RegistrySettingsOption]] = [
    "agentCommentNotifications": [RegistrySettingsOption(value: "every_comment", title: RegistryL10n.t("Every comment")), RegistrySettingsOption(value: "needs_input", title: RegistryL10n.t("Needs my answer or approval")), RegistrySettingsOption(value: "daily_digest", title: RegistryL10n.t("Daily digest")), RegistrySettingsOption(value: "off", title: RegistryL10n.t("No notifications"))],
    "listSort": [RegistrySettingsOption(value: "manual", title: RegistryL10n.t("Manual")), RegistrySettingsOption(value: "when", title: RegistryL10n.t("When")), RegistrySettingsOption(value: "deadline", title: RegistryL10n.t("Deadline")), RegistrySettingsOption(value: "title", title: RegistryL10n.t("Title")), RegistrySettingsOption(value: "created", title: RegistryL10n.t("Created")), RegistrySettingsOption(value: "touched", title: RegistryL10n.t("Last touched"), featureId: "lists.sortTouched")],
    "appearanceMode": [RegistrySettingsOption(value: "system", title: RegistryL10n.t("System")), RegistrySettingsOption(value: "light", title: RegistryL10n.t("Light")), RegistrySettingsOption(value: "dark", title: RegistryL10n.t("Dark"))],
    "aiMode": [RegistrySettingsOption(value: "onDeviceOnly", title: RegistryL10n.t("On-device only")), RegistrySettingsOption(value: "auto", title: RegistryL10n.t("Automatic")), RegistrySettingsOption(value: "useMyClaude", title: RegistryL10n.t("Use my Claude"))],
    "pccReasoning": [RegistrySettingsOption(value: "light", title: RegistryL10n.t("Light")), RegistrySettingsOption(value: "balanced", title: RegistryL10n.t("Balanced")), RegistrySettingsOption(value: "thorough", title: RegistryL10n.t("Thorough"))],
  ]

  static let desktopTabs: [RegistrySettingsTab] = [
    RegistrySettingsTab(id: "account", title: RegistryL10n.t("Account"), iconId: "settings.account", sfSymbol: "person.crop.circle", group: "identity", paletteSlot: nil, featureId: "sync.backend"),
    RegistrySettingsTab(id: "beta", title: RegistryL10n.t("Beta"), iconId: "settings.beta", sfSymbol: "flask", group: "main", paletteSlot: nil, featureId: "support.contact"),
    RegistrySettingsTab(id: "general", title: RegistryL10n.t("General"), iconId: "settings.general", sfSymbol: "slider.horizontal.3", group: "main", paletteSlot: 0, featureId: "lists.today"),
    RegistrySettingsTab(id: "appearance", title: RegistryL10n.t("Appearance"), iconId: "settings.appearance", sfSymbol: "paintpalette", group: "main", paletteSlot: 2, featureId: "settings.display"),
    RegistrySettingsTab(id: "agents", title: RegistryL10n.t("Agents"), iconId: "settings.agents", sfSymbol: "person.2", group: "main", paletteSlot: 4, featureId: "agents.connector"),
    RegistrySettingsTab(id: "devices_access", title: RegistryL10n.t("Devices"), iconId: "settings.devices", sfSymbol: "laptopcomputer.and.iphone", group: "main", paletteSlot: 3, featureId: "sync.backend"),
    RegistrySettingsTab(id: "connections", title: RegistryL10n.t("Connections"), iconId: "settings.connections", sfSymbol: "link", group: "main", paletteSlot: 5, featureId: "calendar.feed"),
    RegistrySettingsTab(id: "privacy", title: RegistryL10n.t("Privacy & Data"), iconId: "settings.privacy", sfSymbol: "hand.raised", group: "main", paletteSlot: 6, featureId: "settings.display"),
    RegistrySettingsTab(id: "about", title: RegistryL10n.t("About"), iconId: "settings.about", sfSymbol: "info.circle", group: "about", paletteSlot: nil, featureId: "settings.display"),
  ]

  static let rootGroups: [RegistrySettingsGroup] = [
    RegistrySettingsGroup(id: "account_root", header: nil, mobilePresentation: "card", items: [
      RegistrySettingsItem(kind: "pageLink", key: nil, page: "account", surface: "account_profile_card", label: RegistryL10n.t("Account"), detail: nil, iconId: "settings.account", sfSymbol: "person.crop.circle", statusKey: "syncStatus", visibility: "always", platforms: nil, featureId: "sync.backend"),
    ]),
    RegistrySettingsGroup(id: "beta_root", header: nil, mobilePresentation: "inline", items: [
      RegistrySettingsItem(kind: "pageLink", key: nil, page: "beta", surface: nil, label: RegistryL10n.t("Beta"), detail: nil, iconId: "settings.beta", sfSymbol: "flask", statusKey: nil, visibility: "betaTester", platforms: nil, featureId: "support.contact"),
    ]),
    RegistrySettingsGroup(id: "places_root", header: nil, mobilePresentation: "inline", items: [
      RegistrySettingsItem(kind: "pageLink", key: nil, page: "general", surface: nil, label: RegistryL10n.t("General"), detail: nil, iconId: "settings.general", sfSymbol: "slider.horizontal.3", statusKey: nil, visibility: "always", platforms: nil, featureId: "lists.today"),
      RegistrySettingsItem(kind: "pageLink", key: nil, page: "appearance", surface: nil, label: RegistryL10n.t("Appearance"), detail: nil, iconId: "settings.appearance", sfSymbol: "paintpalette", statusKey: nil, visibility: "always", platforms: nil, featureId: "settings.display"),
      RegistrySettingsItem(kind: "pageLink", key: nil, page: "agents", surface: nil, label: RegistryL10n.t("Agents"), detail: nil, iconId: "settings.agents", sfSymbol: "person.2", statusKey: "agentsStatus", visibility: "always", platforms: nil, featureId: "agents.connector"),
      RegistrySettingsItem(kind: "pageLink", key: nil, page: "devices_access", surface: nil, label: RegistryL10n.t("Devices"), detail: nil, iconId: "settings.devices", sfSymbol: "laptopcomputer.and.iphone", statusKey: "devicesStatus", visibility: "always", platforms: nil, featureId: "sync.backend"),
      RegistrySettingsItem(kind: "pageLink", key: nil, page: "connections", surface: nil, label: RegistryL10n.t("Connections"), detail: nil, iconId: "settings.connections", sfSymbol: "link", statusKey: nil, visibility: "always", platforms: nil, featureId: "calendar.feed"),
      RegistrySettingsItem(kind: "pageLink", key: nil, page: "privacy", surface: nil, label: RegistryL10n.t("Privacy & Data"), detail: nil, iconId: "settings.privacy", sfSymbol: "hand.raised", statusKey: nil, visibility: "always", platforms: nil, featureId: "settings.display"),
    ]),
    RegistrySettingsGroup(id: "about_root", header: nil, mobilePresentation: "inline", items: [
      RegistrySettingsItem(kind: "pageLink", key: nil, page: "about", surface: nil, label: RegistryL10n.t("About"), detail: nil, iconId: "settings.about", sfSymbol: "info.circle", statusKey: nil, visibility: "always", platforms: nil, featureId: "settings.display"),
    ]),
  ]

  static let pages: [RegistrySettingsPage] = [
    RegistrySettingsPage(id: "account", title: RegistryL10n.t("Account"), iconId: "settings.account", sfSymbol: "person.crop.circle", depth: 1, platforms: nil, featureId: "sync.backend", sections: [
      RegistrySettingsSection(id: "profile", header: nil, footer: RegistryL10n.t("Your name stays on this device, and syncs when you sign in."), footerSignedIn: RegistryL10n.t("Your name and photo sync to every device where you are signed in."), platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "account_profile_editor", label: RegistryL10n.t("Your name"), detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "sync.backend"),
      ]),
      RegistrySettingsSection(id: "plan", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "pageLink", key: nil, page: "plus", surface: nil, label: RegistryL10n.t("Septena Plus"), detail: nil, iconId: "settings.plus", sfSymbol: "plus.circle.fill", statusKey: "planStatus", visibility: "always", platforms: nil, featureId: "sync.backend"),
      ]),
      RegistrySettingsSection(id: "sign_in_methods", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "sign_in_methods", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "signedIn", platforms: nil, featureId: "sync.backend"),
      ]),
      RegistrySettingsSection(id: "sync", header: RegistryL10n.t("Sync"), footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "sync_account_status", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "sync.backend"),
      ]),
      RegistrySettingsSection(id: "delete_account", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "delete_account", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "signedIn", platforms: nil, featureId: "account.delete"),
      ]),
    ]),
    RegistrySettingsPage(id: "plus", title: RegistryL10n.t("Septena Plus"), iconId: "settings.plus", sfSymbol: "plus.circle.fill", depth: 2, platforms: nil, featureId: "sync.backend", sections: [
      RegistrySettingsSection(id: "offer", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "plus_offer", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "sync.backend"),
      ]),
    ]),
    RegistrySettingsPage(id: "devices_access", title: RegistryL10n.t("Devices"), iconId: "settings.devices", sfSymbol: "laptopcomputer.and.iphone", depth: 1, platforms: nil, featureId: "sync.backend", sections: [
      RegistrySettingsSection(id: "devices", header: RegistryL10n.t("Devices"), footer: RegistryL10n.t("Each app you signed in to. A device you sign out stops syncing right away."), footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "access_devices", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "sync.backend"),
      ]),
      RegistrySettingsSection(id: "sign_in_approval", header: RegistryL10n.t("Add a device"), footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "sign_in_approval", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "signedIn", platforms: nil, featureId: "sync.backend"),
      ]),
      RegistrySettingsSection(id: "companion_displays", header: RegistryL10n.t("Companion displays"), footer: RegistryL10n.t("Applies to Septena Orb and other companion displays. Calendar blocks send only start times, end times and colors."), footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "setting", key: "companionShowInbox", page: nil, surface: nil, label: RegistryL10n.t("Show Inbox"), detail: RegistryL10n.t("Include unfiled Inbox tasks and agent proposals on companion displays."), iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "signedIn", platforms: nil, featureId: "sync.backend"),
        RegistrySettingsItem(kind: "setting", key: "companionDayRing", page: nil, surface: nil, label: RegistryL10n.t("Show 24-hour day ring"), detail: RegistryL10n.t("Display a solar 24-hour ring with your calendar blocks inside Today."), iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "signedIn", platforms: nil, featureId: "sync.backend"),
      ]),
      RegistrySettingsSection(id: "watch", header: nil, footer: nil, footerSignedIn: nil, platforms: ["ios"], presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "apple_watch", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: ["ios"], featureId: "sync.backend"),
      ]),
    ]),
    RegistrySettingsPage(id: "general", title: RegistryL10n.t("General"), iconId: "settings.general", sfSymbol: "slider.horizontal.3", depth: 1, platforms: nil, featureId: "lists.today", sections: [
      RegistrySettingsSection(id: "lists", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "pageLink", key: nil, page: "smart_lists", surface: nil, label: RegistryL10n.t("Lists"), detail: RegistryL10n.t("Choose which lists you see and their order."), iconId: "list.today", sfSymbol: "sun.max.fill", statusKey: nil, visibility: "always", platforms: nil, featureId: "settings.display"),
        RegistrySettingsItem(kind: "setting", key: "todayGroupByList", page: nil, surface: nil, label: RegistryL10n.t("Group Today by list"), detail: RegistryL10n.t("When off, tasks appear in one list with their project or area underneath."), iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "lists.today"),
        RegistrySettingsItem(kind: "setting", key: "tasksFilingSuggestions", page: nil, surface: nil, label: RegistryL10n.t("Suggest where to file"), detail: RegistryL10n.t("Learn where you usually file similar tasks."), iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "edit.filing-suggestion"),
      ]),
      RegistrySettingsSection(id: "notifications", header: RegistryL10n.t("Notifications"), footer: nil, footerSignedIn: nil, platforms: ["web"], presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "browser_notifications", label: RegistryL10n.t("Timed reminders"), detail: nil, iconId: "settings.notifications", sfSymbol: "bell", statusKey: nil, visibility: "always", platforms: ["web"], featureId: "task.alerts"),
      ]),
      RegistrySettingsSection(id: "language", header: RegistryL10n.t("Language"), footer: nil, footerSignedIn: nil, platforms: ["web"], presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "web_language", label: RegistryL10n.t("Language"), detail: nil, iconId: "settings.language", sfSymbol: "globe", statusKey: nil, visibility: "always", platforms: ["web"], featureId: "settings.display"),
      ]),
      RegistrySettingsSection(id: "ai", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "pageLink", key: nil, page: "ai_preferences", surface: nil, label: RegistryL10n.t("AI on this device"), detail: nil, iconId: "settings.ai_agents", sfSymbol: "cpu", statusKey: "aiMode", visibility: "always", platforms: nil, featureId: "ai.reach-dial"),
      ]),
    ]),
    RegistrySettingsPage(id: "smart_lists", title: RegistryL10n.t("Lists"), iconId: "list.today", sfSymbol: "sun.max.fill", depth: 2, platforms: nil, featureId: "settings.display", sections: [
      RegistrySettingsSection(id: "smart_lists", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "smart_lists_editor", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "settings.display"),
      ]),
    ]),
    RegistrySettingsPage(id: "ai_preferences", title: RegistryL10n.t("AI on this device"), iconId: "settings.ai_agents", sfSymbol: "cpu", depth: 2, platforms: nil, featureId: "ai.reach-dial", sections: [
      RegistrySettingsSection(id: "on_device", header: nil, footer: nil, footerSignedIn: nil, platforms: ["ios", "ipados", "macos"], presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "apple_intelligence_status", label: RegistryL10n.t("Apple Intelligence"), detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: ["ios", "ipados", "macos"], featureId: "ai.reach-dial"),
      ]),
      RegistrySettingsSection(id: "reach", header: RegistryL10n.t("Where AI runs"), footer: RegistryL10n.t("Septena never runs AI on your data and never reads it. The intelligence is your own (Apple on-device, Private Cloud Compute, or your Claude). This only sets where requests may run."), footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "setting", key: "aiMode", page: nil, surface: nil, label: RegistryL10n.t("AI Mode"), detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "ai.reach-dial"),
      ]),
      RegistrySettingsSection(id: "explainer", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "ai_explainer", label: RegistryL10n.t("How AI helps with your tasks"), detail: nil, iconId: "settings.about", sfSymbol: "info.circle", statusKey: nil, visibility: "always", platforms: nil, featureId: "ai.reach-dial"),
      ]),
    ]),
    RegistrySettingsPage(id: "appearance", title: RegistryL10n.t("Appearance"), iconId: "settings.appearance", sfSymbol: "paintpalette", depth: 1, platforms: nil, featureId: "settings.display", sections: [
      RegistrySettingsSection(id: "appearance", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "accent_color", label: RegistryL10n.t("Accent"), detail: nil, iconId: "settings.appearance", sfSymbol: "paintpalette", statusKey: nil, visibility: "always", platforms: nil, featureId: "appearance.accents"),
        RegistrySettingsItem(kind: "setting", key: "textSizeStep", page: nil, surface: nil, label: RegistryL10n.t("Text Size"), detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "appearance.text-size"),
      ]),
    ]),
    RegistrySettingsPage(id: "agents", title: RegistryL10n.t("Agents"), iconId: "settings.agents", sfSymbol: "person.2", depth: 1, platforms: nil, featureId: "agents.connector", sections: [
      RegistrySettingsSection(id: "directories", header: RegistryL10n.t("Connect your agent"), footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "agent_directories", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "signedIn", platforms: nil, featureId: "agents.connector"),
      ]),
      RegistrySettingsSection(id: "personal_brief", header: RegistryL10n.t("Personal Brief"), footer: RegistryL10n.t("Sent to every connected agent when it orients. Hold your current focus, preferences, and ground rules here so they travel across models."), footerSignedIn: nil, platforms: ["ios", "ipados", "macos", "web", "android", "windows", "linux"], presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "setting", key: "personalBrief", page: nil, surface: nil, label: RegistryL10n.t("Personal Brief"), detail: RegistryL10n.t("What your agents should know before they act: your current focus, preferences, and ground rules."), iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "signedIn", platforms: nil, featureId: "agents.connector"),
      ]),
      RegistrySettingsSection(id: "pause", header: nil, footer: RegistryL10n.t("Stop one task from its conversation instead. Agents never close assigned tasks on their own; finished work lands in Review for you to accept or send back."), footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "setting", key: "agentsPaused", page: nil, surface: nil, label: RegistryL10n.t("Pause all agents"), detail: RegistryL10n.t("While paused, no agent can start or work on a task."), iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "signedIn", platforms: nil, featureId: "agents.stop-pause"),
      ]),
      RegistrySettingsSection(id: "notifications", header: RegistryL10n.t("Notifications"), footer: RegistryL10n.t("Choose when agent comments notify you. You can override this for any connected agent below."), footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "setting", key: "agentCommentNotifications", page: nil, surface: nil, label: RegistryL10n.t("Agent comments"), detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "signedIn", platforms: nil, featureId: "agents.connector"),
      ]),
      RegistrySettingsSection(id: "agents", header: nil, footer: RegistryL10n.t("Each agent you connected to your tasks, with the name you gave it. An agent counts while it was used in the last 30 days. Your phones, tablets and computers are under Devices."), footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "access_agents", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "agents.connector"),
      ]),
      RegistrySettingsSection(id: "connect", header: RegistryL10n.t("Connect an agent"), footer: nil, footerSignedIn: nil, platforms: nil, presentation: "sheet", addLabel: RegistryL10n.t("Add Agent"), addSFSymbol: "plus", items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "claude_connector", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "agents.connector"),
      ]),
      RegistrySettingsSection(id: "skills", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "mcp_skills", label: RegistryL10n.t("MCP Skills"), detail: RegistryL10n.t("The brief that teaches a model how to use your tasks through the connection (tools, conventions, and examples)."), iconId: "settings.skills", sfSymbol: "book.closed", statusKey: nil, visibility: "always", platforms: nil, featureId: "agents.connector"),
      ]),
    ]),
    RegistrySettingsPage(id: "connections", title: RegistryL10n.t("Connections"), iconId: "settings.connections", sfSymbol: "link", depth: 1, platforms: nil, featureId: "calendar.feed", sections: [
      RegistrySettingsSection(id: "connections", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "pageLink", key: nil, page: "calendar", surface: nil, label: RegistryL10n.t("Calendar"), detail: nil, iconId: "settings.calendar", sfSymbol: "calendar", statusKey: "calendarStatus", visibility: "always", platforms: nil, featureId: "calendar.events"),
        RegistrySettingsItem(kind: "pageLink", key: nil, page: "reminders", surface: nil, label: RegistryL10n.t("Reminders"), detail: nil, iconId: "settings.reminders", sfSymbol: "checklist", statusKey: "remindersStatus", visibility: "always", platforms: ["ios", "ipados", "macos"], featureId: "import.reminders"),
        RegistrySettingsItem(kind: "pageLink", key: nil, page: "shortcuts", surface: nil, label: RegistryL10n.t("Siri & Shortcuts"), detail: nil, iconId: "settings.siri_shortcuts", sfSymbol: "square.2.layers.3d", statusKey: nil, visibility: "always", platforms: ["ios", "ipados", "macos"], featureId: "system.shortcuts"),
      ]),
      RegistrySettingsSection(id: "system_search", header: nil, footer: nil, footerSignedIn: nil, platforms: ["android"], presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "system_search", label: RegistryL10n.t("Show tasks in system search"), detail: RegistryL10n.t("Find your tasks, projects and areas in system search. Task conversations stay out."), iconId: "settings.siri_shortcuts", sfSymbol: "square.2.layers.3d", statusKey: nil, visibility: "always", platforms: ["android"], featureId: "system.spotlight"),
      ]),
    ]),
    RegistrySettingsPage(id: "calendar", title: RegistryL10n.t("Calendar"), iconId: "settings.calendar", sfSymbol: "calendar", depth: 2, platforms: nil, featureId: "calendar.events", sections: [
      RegistrySettingsSection(id: "calendars", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "calendar_detail", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "calendar.events"),
      ]),
    ]),
    RegistrySettingsPage(id: "reminders", title: RegistryL10n.t("Reminders"), iconId: "settings.reminders", sfSymbol: "checklist", depth: 2, platforms: ["ios", "ipados", "macos"], featureId: "import.reminders", sections: [
      RegistrySettingsSection(id: "reminders", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "reminders_sync", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: ["ios", "ipados", "macos"], featureId: "sync.reminders"),
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "reminders_inbox", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: ["ios", "ipados", "macos"], featureId: "import.reminders"),
      ]),
    ]),
    RegistrySettingsPage(id: "shortcuts", title: RegistryL10n.t("Siri & Shortcuts"), iconId: "settings.siri_shortcuts", sfSymbol: "square.2.layers.3d", depth: 2, platforms: ["ios", "ipados", "macos"], featureId: "system.shortcuts", sections: [
      RegistrySettingsSection(id: "actions", header: nil, footer: RegistryL10n.t("The Shortcuts app lists every Septena action. Add them to your own shortcuts."), footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "siri_shortcuts", label: RegistryL10n.t("Open Shortcuts"), detail: RegistryL10n.t("Septena works with Siri and the Shortcuts app. Ask Siri to add a task, or build a shortcut that adds, completes or shows your tasks."), iconId: "settings.siri_shortcuts", sfSymbol: "square.2.layers.3d", statusKey: nil, visibility: "always", platforms: ["ios", "ipados", "macos"], featureId: "system.shortcuts"),
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "spotlight_search", label: RegistryL10n.t("Show tasks in Spotlight"), detail: RegistryL10n.t("Find your tasks, projects and areas in system search. Task conversations stay out."), iconId: "settings.siri_shortcuts", sfSymbol: "square.2.layers.3d", statusKey: nil, visibility: "always", platforms: ["ios", "ipados", "macos"], featureId: "system.spotlight"),
      ]),
    ]),
    RegistrySettingsPage(id: "privacy", title: RegistryL10n.t("Privacy & Data"), iconId: "settings.privacy", sfSymbol: "hand.raised", depth: 1, platforms: nil, featureId: "settings.display", sections: [
      RegistrySettingsSection(id: "data_locality", header: RegistryL10n.t("Your data"), footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "privacy_explainer", label: nil, detail: RegistryL10n.t("Your tasks, areas, projects, and conversations are saved on this device first and sync through Septena’s private server at api.septena.app, encrypted at rest (not end-to-end, so connected agents can read them when you choose). AI on your device stays on your device. Connect an agent under Agents."), iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "settings.display"),
      ]),
      RegistrySettingsSection(id: "device_storage", header: RegistryL10n.t("On this device"), footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "device_storage", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "settings.display"),
      ]),
      RegistrySettingsSection(id: "reflection_stats", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "clear_reflection_stats", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "fade.sweep"),
      ]),
      RegistrySettingsSection(id: "agent_index", header: RegistryL10n.t("Agent index"), footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "setting", key: "agentIndexOptIn", page: nil, surface: nil, label: RegistryL10n.t("Add my counts to the agent index"), detail: RegistryL10n.t("Share daily, content-free counts of agent work (assignments, claims, hand-offs, answers, and response time). No task text, names, or account IDs are ever included."), iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "signedIn", platforms: nil, featureId: "agents.connector"),
      ]),
      RegistrySettingsSection(id: "transfer", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "pageLink", key: nil, page: "data_import", surface: nil, label: RegistryL10n.t("Import"), detail: nil, iconId: "settings.import", sfSymbol: "square.and.arrow.down", statusKey: nil, visibility: "always", platforms: nil, featureId: "sync.backend"),
        RegistrySettingsItem(kind: "pageLink", key: nil, page: "data_export", surface: nil, label: RegistryL10n.t("Export"), detail: nil, iconId: "settings.export", sfSymbol: "square.and.arrow.up", statusKey: nil, visibility: "always", platforms: nil, featureId: "sync.backend"),
      ]),
    ]),
    RegistrySettingsPage(id: "data_import", title: RegistryL10n.t("Import"), iconId: "settings.import", sfSymbol: "square.and.arrow.down", depth: 2, platforms: nil, featureId: "sync.backend", sections: [
      RegistrySettingsSection(id: "move_in", header: RegistryL10n.t("Move from another app"), footer: RegistryL10n.t("You can undo an import."), footerSignedIn: nil, platforms: ["ios", "ipados", "macos", "web", "android", "windows", "linux"], presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "import_sources", label: RegistryL10n.t("Move from another app"), detail: nil, iconId: "settings.import", sfSymbol: "square.and.arrow.down", statusKey: nil, visibility: "always", platforms: ["ios", "ipados", "macos", "web", "android", "windows", "linux"], featureId: "import.todoist"),
      ]),
      RegistrySettingsSection(id: "backup", header: RegistryL10n.t("Restore backup"), footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "backup_import", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "sync.backend"),
      ]),
    ]),
    RegistrySettingsPage(id: "data_export", title: RegistryL10n.t("Export"), iconId: "settings.export", sfSymbol: "square.and.arrow.up", depth: 2, platforms: nil, featureId: "sync.backend", sections: [
      RegistrySettingsSection(id: "export", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "export_formats", label: nil, detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "sync.backend"),
      ]),
    ]),
    RegistrySettingsPage(id: "about", title: RegistryL10n.t("About"), iconId: "settings.about", sfSymbol: "info.circle", depth: 1, platforms: nil, featureId: "settings.display", sections: [
      RegistrySettingsSection(id: "version", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "about_header", label: RegistryL10n.t("Home for you and your agents"), detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "settings.display"),
      ]),
      RegistrySettingsSection(id: "actions", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "open_help", label: RegistryL10n.t("Help"), detail: nil, iconId: "settings.help", sfSymbol: "questionmark.circle", statusKey: nil, visibility: "always", platforms: nil, featureId: "settings.display"),
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "open_changelog", label: RegistryL10n.t("Version history"), detail: nil, iconId: "settings.changelog", sfSymbol: "clock.arrow.circlepath", statusKey: nil, visibility: "always", platforms: nil, featureId: "settings.display"),
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "contact_support", label: RegistryL10n.t("Contact Support"), detail: nil, iconId: "settings.feedback", sfSymbol: "paperplane", statusKey: nil, visibility: "always", platforms: nil, featureId: "support.contact"),
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "open_community", label: RegistryL10n.t("Community"), detail: RegistryL10n.t("Talk with other people who use Septena"), iconId: "settings.community", sfSymbol: "bubble.left.and.bubble.right", statusKey: nil, visibility: "always", platforms: nil, featureId: "support.community"),
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "keyboard_shortcuts", label: RegistryL10n.t("Keyboard Shortcuts"), detail: nil, iconId: "settings.shortcuts", sfSymbol: "keyboard", statusKey: nil, visibility: "always", platforms: ["web"], featureId: "mac.keyboard"),
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "check_updates", label: RegistryL10n.t("Check for Updates…"), detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: ["macos", "windows", "linux"], featureId: "mac.updates"),
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "reset_first_run", label: RegistryL10n.t("Show Welcome Again"), detail: nil, iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "onboarding.first-run"),
      ]),
      RegistrySettingsSection(id: "open_source", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "open_source", label: RegistryL10n.t("Open source"), detail: RegistryL10n.t("MIT License"), iconId: "settings.open_source", sfSymbol: "chevron.left.forwardslash.chevron.right", statusKey: nil, visibility: "always", platforms: nil, featureId: "settings.display"),
      ]),
      RegistrySettingsSection(id: "advanced_link", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "pageLink", key: nil, page: "advanced", surface: nil, label: RegistryL10n.t("Advanced"), detail: nil, iconId: "settings.advanced", sfSymbol: "wrench.and.screwdriver", statusKey: nil, visibility: "always", platforms: nil, featureId: "settings.display"),
      ]),
    ]),
    RegistrySettingsPage(id: "advanced", title: RegistryL10n.t("Advanced"), iconId: "settings.advanced", sfSymbol: "wrench.and.screwdriver", depth: 2, platforms: nil, featureId: "settings.display", sections: [
      RegistrySettingsSection(id: "diagnostics", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "sync_diagnostics", label: RegistryL10n.t("Sync & storage diagnostics"), detail: RegistryL10n.t("Changes the server refused appear here, newest first. The server kept its own version of each."), iconId: "settings.diagnostics", sfSymbol: "stethoscope", statusKey: nil, visibility: "always", platforms: nil, featureId: "sync.backend"),
      ]),
    ]),
    RegistrySettingsPage(id: "beta", title: RegistryL10n.t("Beta"), iconId: "settings.beta", sfSymbol: "flask", depth: 1, platforms: nil, featureId: "support.contact", sections: [
      RegistrySettingsSection(id: "checklist", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "beta_checklist", label: RegistryL10n.t("Checklist"), detail: RegistryL10n.t("The checklist sits on a card at the top of Today."), iconId: "settings.beta", sfSymbol: "flask", statusKey: nil, visibility: "always", platforms: nil, featureId: "support.contact"),
      ]),
      RegistrySettingsSection(id: "feedback", header: nil, footer: nil, footerSignedIn: nil, platforms: nil, presentation: nil, addLabel: nil, addSFSymbol: nil, items: [
        RegistrySettingsItem(kind: "customSurface", key: nil, page: nil, surface: "beta_feedback", label: RegistryL10n.t("Send Beta Feedback"), detail: RegistryL10n.t("Sends your note with a screenshot of the screen you were on."), iconId: "settings.feedback", sfSymbol: "paperplane", statusKey: nil, visibility: "always", platforms: nil, featureId: "support.contact"),
        RegistrySettingsItem(kind: "setting", key: "betaFeedbackButton", page: nil, surface: nil, label: RegistryL10n.t("Show the feedback button"), detail: RegistryL10n.t("A small button on every screen that opens beta feedback."), iconId: nil, sfSymbol: nil, statusKey: nil, visibility: "always", platforms: nil, featureId: "support.contact"),
      ]),
    ]),
  ]

  static let pageById: [String: RegistrySettingsPage] = Dictionary(uniqueKeysWithValues: pages.map { ($0.id, $0) })
  static let tabById: [String: RegistrySettingsTab] = Dictionary(uniqueKeysWithValues: desktopTabs.map { ($0.id, $0) })
  private static let allItems: [RegistrySettingsItem] = rootGroups.flatMap(\.items) + pages.flatMap { $0.sections.flatMap(\.items) }
  /// Item by `surface` id (custom surfaces and the account card link).
  static let itemBySurface: [String: RegistrySettingsItem] = Dictionary(allItems.compactMap { i in i.surface.map { ($0, i) } }, uniquingKeysWith: { a, _ in a })
  /// `setting` item by settings key.
  static let itemByKey: [String: RegistrySettingsItem] = Dictionary(allItems.compactMap { i in i.kind == "setting" ? i.key.map { ($0, i) } : nil }, uniquingKeysWith: { a, _ in a })
  /// Section `id` on page `page`.
  static func section(_ id: String, page: String) -> RegistrySettingsSection? { pageById[page]?.sections.first { $0.id == id } }
  /// Label of a surface item; the surface id when the registry has none.
  static func label(surface: String) -> String { itemBySurface[surface]?.label ?? surface }
  /// Label of a setting item; the key when the registry has none.
  static func label(key: String) -> String { itemByKey[key]?.label ?? key }
  static func aboutHeaderDetail(version: String) -> String { RegistryL10n.format("Version %@", english: "Version %@", args: [version]) }
  /// Plain copy of a settings surface (`copy` in settings.json); the copy id when the registry has none.
  static func copy(_ surface: String, _ id: String) -> String { copyTable[surface + "." + id] ?? id }
  private static let copyTable: [String: String] = [
    "delete_account.button": RegistryL10n.t("Delete account"),
    "delete_account.footer": RegistryL10n.t("Deletes your account and all your tasks on the Septena server."),
    "delete_account.title": RegistryL10n.t("Delete your account?"),
    "delete_account.intro": RegistryL10n.t("This deletes the following from the Septena server:"),
    "delete_account.tasks": RegistryL10n.t("Your tasks, areas and projects"),
    "delete_account.attachments": RegistryL10n.t("Your attachments"),
    "delete_account.conversations": RegistryL10n.t("Your task conversations"),
    "delete_account.settings": RegistryL10n.t("Your synced settings"),
    "delete_account.consequence": RegistryL10n.t("It also removes your tasks from this device and signs you out. You can’t undo this."),
    "delete_account.failed": RegistryL10n.t("Couldn’t delete your account. Nothing was deleted."),
    "account_profile_card.yourProfile": RegistryL10n.t("Your Profile"),
    "account_profile_card.signInToSync": RegistryL10n.t("On this device · Sign in to sync"),
    "sync_account_status.accountIdLabel": RegistryL10n.t("Account ID"),
    "sync_account_status.accountIdFooter": RegistryL10n.t("Share this ID with support if you need help with your account."),
    "sync_account_status.copy": RegistryL10n.t("Copy"),
    "sync_account_status.copied": RegistryL10n.t("Copied"),
    "sync_account_status.notSyncing": RegistryL10n.t("Not syncing"),
    "sync_account_status.syncing": RegistryL10n.t("Live"),
    "sync_account_status.freeSyncFooter": RegistryL10n.t("Your free account syncs all your devices."),
    "syncStatus.syncing": RegistryL10n.t("Syncing"),
    "syncStatus.synced": RegistryL10n.t("Synced"),
    "syncStatus.offline": RegistryL10n.t("Offline"),
    "syncStatus.needsSignIn": RegistryL10n.t("Sign in"),
    "access_devices.currentDevice": RegistryL10n.t("Current device"),
    "access_devices.signOutMessage": RegistryL10n.t("That device stops syncing right away. Its tasks stay on it until you sign in there again."),
    "access_devices.deviceApplePhone": RegistryL10n.t("iPhone or iPad"),
    "access_devices.deviceMac": RegistryL10n.t("Mac"),
    "access_devices.deviceWatch": RegistryL10n.t("Apple Watch"),
    "access_devices.deviceAndroid": RegistryL10n.t("Android"),
    "access_devices.deviceBrowser": RegistryL10n.t("Browser"),
    "access_devices.deviceUnknown": RegistryL10n.t("Unknown device"),
    "access_devices.widgets": RegistryL10n.t("Widgets"),
    "access_devices.signOutWidgets": RegistryL10n.t("Sign out widgets"),
    "access_devices.addDeviceFreeFooter": RegistryL10n.t("You can sign in on another device at any time. A free account syncs all your devices."),
    "access_devices.signedOutHint": RegistryL10n.t("Sign in to see every device and app that can reach your tasks."),
    "access_devices.tryAgain": RegistryL10n.t("Try Again"),
    "access_devices.signOut": RegistryL10n.t("Sign Out"),
    "access_devices.noDevices": RegistryL10n.t("No devices"),
    "access_agents.paused": RegistryL10n.t("Paused"),
    "access_agents.notificationsLabel": RegistryL10n.t("Notifications"),
    "access_agents.notificationsDefault": RegistryL10n.t("Use default"),
    "access_agents.title": RegistryL10n.t("Connected agents"),
    "access_agents.notificationsFooter": RegistryL10n.t("Choose when comments from this agent notify you. Use default follows Notifications on the Agents page."),
    "open_changelog.title": RegistryL10n.t("Version history"),
    "open_changelog.loading": RegistryL10n.t("Loading updates…"),
    "open_changelog.failed": RegistryL10n.t("Couldn't load the version history."),
    "open_changelog.retry": RegistryL10n.t("Try again"),
    "open_changelog.new": RegistryL10n.t("Added"),
    "open_changelog.improved": RegistryL10n.t("Improved"),
    "open_changelog.fixed": RegistryL10n.t("Fixed"),
    "open_changelog.removed": RegistryL10n.t("Removed"),
    "ai_explainer.title": RegistryL10n.t("How AI helps"),
    "ai_explainer.intro": RegistryL10n.t("Some tasks need thinking before you can act. Tap Discuss and talk them through, right on the task."),
    "ai_explainer.flowHeader": RegistryL10n.t("How a task conversation moves"),
    "ai_explainer.captureTitle": RegistryL10n.t("Capture"),
    "ai_explainer.captureDetail": RegistryL10n.t("Jot down the task. A few words are enough."),
    "ai_explainer.confirmTitle": RegistryL10n.t("Confirm"),
    "ai_explainer.confirmDetail": RegistryL10n.t("AI asks what you mean. Nothing happens until you answer."),
    "ai_explainer.lookUpTitle": RegistryL10n.t("Look up"),
    "ai_explainer.lookUpDetail": RegistryL10n.t("Pulls relevant context from your own data."),
    "ai_explainer.decideTitle": RegistryL10n.t("Decide"),
    "ai_explainer.decideDetail": RegistryL10n.t("Offers a few options for you to pick. A harder call may use the cloud."),
    "ai_explainer.workTitle": RegistryL10n.t("Work"),
    "ai_explainer.workDetail": RegistryL10n.t("Does what it can: a draft, a comparison. Uses the web or your Claude only when needed."),
    "ai_explainer.handOffTitle": RegistryL10n.t("Hand off"),
    "ai_explainer.handOffDetail": RegistryL10n.t("Anything only you can do (pay, send) becomes one clear button."),
    "ai_explainer.runsOnDevice": RegistryL10n.t("On-device"),
    "ai_explainer.runsReaches": RegistryL10n.t("On-device ↗"),
    "ai_explainer.flowFooter": RegistryL10n.t("On Automatic, every step runs on your device first. It reaches further only for steps your device can’t do (↗)."),
    "ai_explainer.turnHeader": RegistryL10n.t("Whose turn?"),
    "ai_explainer.turnYours": RegistryL10n.t("Your turn: a question is waiting"),
    "ai_explainer.turnAI": RegistryL10n.t("AI’s turn: it’s working"),
    "ai_explainer.turnDone": RegistryL10n.t("Done"),
    "ai_explainer.localHeader": RegistryL10n.t("Some help is always on your device"),
    "ai_explainer.privateHeader": RegistryL10n.t("Your AI, never our servers"),
    "ai_explainer.closing": RegistryL10n.t("Nothing important happens on its own. AI can fill in small, reversible details; any real decision or action that can’t be undone waits for your confirmation."),
    "mcp_skills.copySkill": RegistryL10n.t("Copy Skill"),
    "mcp_skills.copyFooter": RegistryL10n.t("Paste into a model's context to teach it the task tools without connecting MCP."),
    "mcp_skills.loadFailed": RegistryL10n.t("The brief did not load. Check your connection and open this page again."),
    "mcp_skills.toolsHeading": RegistryL10n.t("Tools"),
    "mcp_skills.conventionsHeading": RegistryL10n.t("Conventions"),
    "sign_in_approval.title": RegistryL10n.t("Approve a device sign-in"),
    "sign_in_approval.footer": RegistryL10n.t("To sign in on a new phone, tablet or computer, tap Get a sign-in code on it. Then scan or type that code here."),
    "sign_in_approval.footerNoCamera": RegistryL10n.t("To sign in on a new phone, tablet or computer, tap Get a sign-in code on it. Then type that code here."),
    "sign_in_approval.codePlaceholder": RegistryL10n.t("ABCD-EFGH"),
    "sign_in_approval.enterFooter": RegistryL10n.t("Enter the 8-character code shown on the new device."),
    "sign_in_approval.continue": RegistryL10n.t("Continue"),
    "sign_in_approval.checking": RegistryL10n.t("Checking the code…"),
    "sign_in_approval.safetyFooter": RegistryL10n.t("Only approve a code you started yourself. Septena never asks for a code by email, text or phone call."),
    "sign_in_approval.approve": RegistryL10n.t("Approve"),
    "sign_in_approval.dontApprove": RegistryL10n.t("Don't approve"),
    "sign_in_approval.approving": RegistryL10n.t("Approving…"),
    "sign_in_approval.tryAnother": RegistryL10n.t("Try another code"),
    "sign_in_approval.done": RegistryL10n.t("Done"),
    "sign_in_approval.invalidCode": RegistryL10n.t("That code is wrong or has expired."),
    "sign_in_approval.codeUsed": RegistryL10n.t("That code was already used."),
    "sign_in_approval.tooManyAttempts": RegistryL10n.t("Too many wrong codes. Try again in 10 minutes."),
    "sign_in_approval.doneConnector": RegistryL10n.t("Agent connected. Go back to your browser to finish."),
    "claude_connector.copyFailed": RegistryL10n.t("Copy did not work. Select the text and copy it by hand."),
    "claude_connector.signInHeader": RegistryL10n.t("Sign in to connect an agent"),
    "claude_connector.signInBody": RegistryL10n.t("Sign in so your agent can connect to your tasks through your private Septena account."),
    "claude_connector.setupPrompt": RegistryL10n.t("Setup prompt"),
    "claude_connector.setupPromptDetail": RegistryL10n.t("Paste into your agent to connect your account"),
    "claude_connector.firstPrompt": RegistryL10n.t("Starter prompt"),
    "claude_connector.firstPromptDetail": RegistryL10n.t("Set up your areas, projects, and tasks"),
    "claude_connector.otherAgents": RegistryL10n.t("Other agents"),
    "claude_connector.claudeDirectory": RegistryL10n.t("Claude"),
    "claude_connector.claudeDirectoryDetail": RegistryL10n.t("Add Septena from the Claude directory."),
    "claude_connector.open": RegistryL10n.t("Open"),
    "claude_connector.connectorUrl": RegistryL10n.t("MCP server URL"),
    "claude_connector.connectorUrlDetail": RegistryL10n.t("Add as a custom MCP server in any MCP client"),
    "claude_connector.approveHeader": RegistryL10n.t("Approve connection code"),
    "claude_connector.haveCode": RegistryL10n.t("Have a connection code?"),
    "claude_connector.codeHint": RegistryL10n.t("If your browser showed an 8-character code, enter it here. Only enter a code from a window you opened yourself."),
    "claude_connector.copy": RegistryL10n.t("Copy"),
    "claude_connector.copied": RegistryL10n.t("Copied"),
    "claude_connector.codePlaceholder": RegistryL10n.t("ABCD-EFGH"),
    "claude_connector.footer": RegistryL10n.t("When your browser shows an 8-character code, enter it above. Only enter a code from a window you opened yourself."),
    "aiMode.onDeviceOnlyNoModel": RegistryL10n.t("Discuss never leaves this device. Septena has no on-device model here, so Discuss is off."),
    "aiMode.autoNoModel": RegistryL10n.t("Septena has no on-device model here, so Discuss hands the task to your own Claude. Recommended."),
    "aiMode.notSupported": RegistryL10n.t("Not supported on this device."),
    "aiMode.openSettings": RegistryL10n.t("Open Settings"),
    "smart_lists_editor.topHeader": RegistryL10n.t("Above Areas & Projects"),
    "smart_lists_editor.topFooter": RegistryL10n.t("Working lists shown at the top of the sidebar."),
    "smart_lists_editor.bottomHeader": RegistryL10n.t("Below Areas & Projects"),
    "smart_lists_editor.bottomFooter": RegistryL10n.t("Archive and utility lists shown below your areas and projects. Drag to reorder within a section, or use the arrow button to move a list above or below. Changes sync across all your devices."),
    "smart_lists_editor.bottomFooterButtons": RegistryL10n.t("Archive and utility lists shown below your areas and projects. Use the arrows to reorder a list or to move it above or below. Changes sync across all your devices."),
    "smart_lists_editor.reset": RegistryL10n.t("Reset to Defaults"),
    "smart_lists_editor.empty": RegistryL10n.t("No smart lists in this section"),
    "smart_lists_editor.alwaysShown": RegistryL10n.t("Always shown"),
    "smart_lists_editor.whenNonEmpty": RegistryL10n.t("Shown when non-empty"),
    "smart_lists_editor.moveBelow": RegistryL10n.t("Move below Areas & Projects"),
    "smart_lists_editor.moveAbove": RegistryL10n.t("Move above Areas & Projects"),
    "smart_lists_editor.moveUp": RegistryL10n.t("Move up"),
    "smart_lists_editor.moveDown": RegistryL10n.t("Move down"),
    "sync_diagnostics.issues": RegistryL10n.t("Sync issues"),
    "sync_diagnostics.clear": RegistryL10n.t("Clear sync issues"),
    "calendar_detail.deviceHeader": RegistryL10n.t("Device calendars"),
    "calendar_detail.deviceToggle": RegistryL10n.t("Show calendar events"),
    "calendar_detail.deviceToggleDetail": RegistryL10n.t("Read-only agenda in Today and Upcoming"),
    "calendar_detail.devicePermissionAction": RegistryL10n.t("Allow calendar access"),
    "calendar_detail.deviceFooter": RegistryL10n.t("Show your calendar events in Today and Upcoming. Hidden calendars stay untouched in Calendar."),
    "calendar_detail.grantAccess": RegistryL10n.t("Grant Access to Calendar"),
    "calendar_detail.noCalendars": RegistryL10n.t("No calendars found."),
    "calendar_detail.calendarsHeading": RegistryL10n.t("Calendars"),
    "calendar_detail.deniedDetail": RegistryL10n.t("Calendar access is denied. Enable it in Settings → Privacy → Calendars."),
    "calendar_detail.feedHeader": RegistryL10n.t("Calendar Feed (iCal)"),
    "calendar_detail.feedSignIn": RegistryL10n.t("Sign in to Septena sync to create a private calendar feed URL for Apple Calendar, Google Calendar, or Outlook."),
    "calendar_detail.feedToggle": RegistryL10n.t("Private iCal feed"),
    "calendar_detail.include": RegistryL10n.t("Include"),
    "calendar_detail.scopeAll": RegistryL10n.t("All dated tasks"),
    "calendar_detail.scopeTimed": RegistryL10n.t("Timed tasks only"),
    "calendar_detail.copyUrl": RegistryL10n.t("Copy URL"),
    "calendar_detail.openInCalendar": RegistryL10n.t("Open in Calendar"),
    "calendar_detail.rotate": RegistryL10n.t("Rotate Link"),
    "calendar_detail.rotateTitle": RegistryL10n.t("Rotate Calendar Feed Link?"),
    "calendar_detail.rotateMessage": RegistryL10n.t("Rotating replaces your private feed link immediately. Existing calendar subscriptions will stop updating until you re-subscribe with the new URL."),
    "calendar_detail.feedFooter": RegistryL10n.t("Read-only subscription feed for your scheduled tasks and deadlines. Anyone with the private URL can read titles and notes in the feed; rotate or disable it anytime."),
    "calendar_detail.sourcesHeader": RegistryL10n.t("Calendar addresses"),
    "calendar_detail.sourcesPrivacy": RegistryL10n.t("Septena’s server reads this calendar to show your events here. Events are never saved on the server, and you can remove a calendar at any time."),
    "calendar_detail.sourceUrlPlaceholder": RegistryL10n.t("Paste a private calendar address"),
    "calendar_detail.sourceTitlePlaceholder": RegistryL10n.t("Calendar name"),
    "calendar_detail.addSource": RegistryL10n.t("Add"),
    "calendar_detail.addingSource": RegistryL10n.t("Adding…"),
    "calendar_detail.sourcesEmpty": RegistryL10n.t("No calendars added yet."),
    "calendar_detail.sourcesSignIn": RegistryL10n.t("Sign in to add a calendar address."),
    "calendar_detail.removeSource": RegistryL10n.t("Remove"),
    "calendar_detail.sourcesRemoveTitle": RegistryL10n.t("Remove calendar?"),
    "calendar_detail.renameSource": RegistryL10n.t("Rename"),
    "calendar_detail.saveSource": RegistryL10n.t("Save"),
    "calendar_detail.loadSourcesFailed": RegistryL10n.t("Could not load calendars."),
    "calendar_detail.addSourceFailed": RegistryL10n.t("Could not add that calendar address."),
    "calendar_detail.updateSourceFailed": RegistryL10n.t("Could not update that calendar."),
    "calendar_detail.removeSourceFailed": RegistryL10n.t("Could not remove that calendar."),
    "calendar_detail.duplicateSource": RegistryL10n.t("That calendar is already added."),
    "calendar_detail.sourcesInvalidUrl": RegistryL10n.t("Enter a calendar address starting with https:// or webcal://."),
    "export_formats.exportJsonTitle": RegistryL10n.t("Export JSON backup"),
    "export_formats.exportJsonDetail": RegistryL10n.t("Full Septena tasks, areas, projects, and checklists (importable)"),
    "export_formats.exportMarkdownTitle": RegistryL10n.t("Export Markdown"),
    "export_formats.exportMarkdownDetail": RegistryL10n.t("Readable checklist grouped by area and project"),
    "export_formats.exportCsvTitle": RegistryL10n.t("Export CSV"),
    "export_formats.exportCsvDetail": RegistryL10n.t("Spreadsheet-friendly table of tasks"),
    "export_formats.exportJscalendarTitle": RegistryL10n.t("Export JSCalendar"),
    "export_formats.exportJscalendarDetail": RegistryL10n.t("Open task format with one group per project"),
    "export_formats.exportIcsTitle": RegistryL10n.t("Export iCalendar (.ics)"),
    "export_formats.exportIcsDetail": RegistryL10n.t("Open calendar file, one list per project"),
    "export_formats.exportTodotxtTitle": RegistryL10n.t("Export todo.txt"),
    "export_formats.exportTodotxtDetail": RegistryL10n.t("Plain text, one task per line"),
    "export_formats.exportJsonName": RegistryL10n.t("JSON Backup"),
    "export_formats.exportMarkdownName": RegistryL10n.t("Markdown"),
    "export_formats.exportCsvName": RegistryL10n.t("CSV"),
    "export_formats.exportJscalendarName": RegistryL10n.t("JSCalendar"),
    "export_formats.exportIcsName": RegistryL10n.t("iCalendar (.ics)"),
    "export_formats.exportTodotxtName": RegistryL10n.t("todo.txt"),
    "export_formats.formatLabel": RegistryL10n.t("Format"),
    "export_formats.includeCompleted": RegistryL10n.t("Include completed tasks"),
    "export_formats.includeAttachments": RegistryL10n.t("Include attachments"),
    "export_formats.zipAttachmentsNote": RegistryL10n.t("Saves a .zip with the attachments as separate files."),
    "export_formats.exportFooter": RegistryL10n.t("JSON Backup is lossless (every task, project, area, conversation, and local attachment). Over 25 MB of attachments, it saves as a .zip. Exports are unencrypted files stored where you choose. Free on every tier, offline with no account."),
    "export_formats.exportedJson": RegistryL10n.t("Exported JSON backup."),
    "export_formats.exportedMarkdown": RegistryL10n.t("Exported Markdown."),
    "export_formats.exportedCsv": RegistryL10n.t("Exported CSV."),
    "export_formats.exportFailed": RegistryL10n.t("Export failed."),
    "export_formats.openFormatsNote": RegistryL10n.t("Open formats work in other apps. No account needed."),
    "export_formats.openExportNoList": RegistryL10n.t("No project"),
    "export_formats.openExportSkippedOne": RegistryL10n.t("1 task could not be exported."),
    "export_formats.openExportUnavailable": RegistryL10n.t("This export needs an update. Reload and try again."),
    "backup_import.importJsonTitle": RegistryL10n.t("Import JSON backup…"),
    "backup_import.importJsonDetail": RegistryL10n.t("Preview and import a Septena JSON or .zip export"),
    "backup_import.importDialogTitle": RegistryL10n.t("Import Septena backup"),
    "backup_import.chooseFile": RegistryL10n.t("Choose Backup File…"),
    "backup_import.zipDamaged": RegistryL10n.t("That .zip file is damaged or not supported."),
    "backup_import.zipUnsafePath": RegistryL10n.t("That .zip file holds an unsafe file path."),
    "backup_import.zipTooLarge": RegistryL10n.t("That .zip file is too large to restore."),
    "backup_import.zipBadRow": RegistryL10n.t("An attachment row is missing file data or metadata."),
    "backup_import.noTasksFile": RegistryL10n.t("That .zip has no septena-tasks.json."),
    "backup_import.importNote": RegistryL10n.t("Existing items with matching IDs are kept; new items are added and synced."),
    "backup_import.importConfirm": RegistryL10n.t("Import"),
    "backup_import.importFailed": RegistryL10n.t("Import failed."),
    "backup_import.readyToImport": RegistryL10n.t("Ready to import"),
    "backup_import.invalidJson": RegistryL10n.t("That file isn't valid JSON."),
    "backup_import.missingEnvelope": RegistryL10n.t("Missing the Septena export header (septena_export_version, section, tables)."),
    "device_storage.tasks": RegistryL10n.t("Tasks"),
    "device_storage.projects": RegistryL10n.t("Projects"),
    "device_storage.areas": RegistryL10n.t("Areas"),
    "device_storage.attachments": RegistryL10n.t("Attachments"),
    "import_sources.accountHeader": RegistryL10n.t("API token"),
    "import_sources.startOver": RegistryL10n.t("Start over"),
    "import_sources.fillIn": RegistryL10n.t("Fill in"),
    "import_sources.fileHeader": RegistryL10n.t("File"),
    "import_sources.chooseDifferentFile": RegistryL10n.t("Choose a different file"),
    "import_sources.legacyBatchNote": RegistryL10n.t("Imported before Septena kept a record of imports. Septena remembers these items so a new import skips them. This import cannot be undone."),
    "import_sources.thingsFileHelp": RegistryL10n.t("Select main.sqlite or a Things Database.thingsdatabase bundle exported from Things."),
    "import_sources.thingsExportLink": RegistryL10n.t("How to export from Things"),
    "import_sources.thingsFileHelpIOS": RegistryL10n.t("On iPhone or iPad: Things → Settings → General → Diagnostics → Enter Code → 491348 → Send Things Database. Save the file, then pick it here."),
    "import_sources.thingsFileHelpMac": RegistryL10n.t("On Mac: quit Things, copy Things Database.thingsdatabase from ~/Library/Group Containers/JLMPQHK86H.com.culturedcode.ThingsMac/, then choose it here."),
    "import_sources.todoistTokenHelp": RegistryL10n.t("In Todoist, open Settings ▸ Integrations ▸ Developer and copy your API token. Septena uses it once to read your projects and tasks, then forgets it. Todoist stays as it is."),
    "import_sources.todoistTokenLink": RegistryL10n.t("Open Todoist integrations"),
    "import_sources.betaLabel": RegistryL10n.t("Beta"),
    "import_sources.microsoftAccountHeader": RegistryL10n.t("Microsoft account"),
    "import_sources.microsoftSignIn": RegistryL10n.t("Sign in with Microsoft"),
    "import_sources.microsoftHelp": RegistryL10n.t("Septena asks Microsoft for read-only access to your tasks, reads them once, then forgets the sign-in. Microsoft To Do stays as it is."),
    "import_sources.microsoftNotConfigured": RegistryL10n.t("Microsoft sign-in is not set up in this build, so Septena cannot read Microsoft To Do yet."),
    "import_sources.whatComesIn": RegistryL10n.t("What comes in"),
    "import_sources.fieldsHeader": RegistryL10n.t("Fields"),
    "import_sources.notImportedHeader": RegistryL10n.t("Not imported"),
    "import_sources.optionsHeader": RegistryL10n.t("Options"),
    "import_sources.optionIncludeCompleted": RegistryL10n.t("Include completed"),
    "import_sources.optionIncludeCancelled": RegistryL10n.t("Include cancelled"),
    "import_sources.optionIncludeTrashed": RegistryL10n.t("Include trashed"),
    "import_sources.mergeMatchingTitles": RegistryL10n.t("Match areas and projects by name"),
    "import_sources.reimportDeleted": RegistryL10n.t("Bring back items you deleted"),
    "import_sources.optionsFooter": RegistryL10n.t("A matched area or project takes the imported items into the one you already have. Items imported before stay skipped unless you deleted them and turn on Bring back."),
    "import_sources.importButton": RegistryL10n.t("Import"),
    "import_sources.importButtonOne": RegistryL10n.t("Import 1 task"),
    "import_sources.importing": RegistryL10n.t("Importing…"),
    "import_sources.importComplete": RegistryL10n.t("Import complete"),
    "import_sources.importCompleteFooter": RegistryL10n.t("The other app was not changed. You can undo this import below."),
    "import_sources.importStoppedEarly": RegistryL10n.t("Import stopped early"),
    "import_sources.importStoppedFooter": RegistryL10n.t("Run the import again to finish it. Items already imported are skipped."),
    "import_sources.pastImports": RegistryL10n.t("Past imports"),
    "import_sources.noPastImports": RegistryL10n.t("No imports on this device yet."),
    "import_sources.planned": RegistryL10n.t("Planned"),
    "import_sources.undoImport": RegistryL10n.t("Undo import"),
    "import_sources.undoingImport": RegistryL10n.t("Undoing…"),
    "import_sources.undoConfirmTitle": RegistryL10n.t("Undo this import?"),
    "import_sources.undoConfirmBody": RegistryL10n.t("What this import created moves to Recently Deleted. Anything you changed since, and areas or projects that now hold your own tasks, stay."),
    "import_sources.undoSummary": RegistryL10n.t("Undone."),
    "import_sources.statePartial": RegistryL10n.t("Stopped early. Run the import again to finish it."),
    "import_sources.entityArea": RegistryL10n.t("Areas"),
    "import_sources.entityProject": RegistryL10n.t("Projects"),
    "import_sources.entityHeading": RegistryL10n.t("Sections"),
    "import_sources.entityTask": RegistryL10n.t("Tasks"),
    "import_sources.nothingToAdd": RegistryL10n.t("Nothing to add"),
    "import_sources.danglingOne": RegistryL10n.t("1 task points to a project or section that is not in the import. It lands in its area or the Inbox."),
    "import_sources.dispositionMapped": RegistryL10n.t("Imported"),
    "import_sources.dispositionTransformed": RegistryL10n.t("Changed to fit"),
    "import_sources.dispositionPreserved": RegistryL10n.t("Kept with the import"),
    "import_sources.dispositionUnsupported": RegistryL10n.t("Not imported"),
    "import_sources.fieldChecklist": RegistryL10n.t("Checklists"),
    "import_sources.fieldTags": RegistryL10n.t("Tags"),
    "import_sources.fieldStarred": RegistryL10n.t("Stars"),
    "import_sources.fieldLinks": RegistryL10n.t("Links"),
    "import_sources.fieldCompletedAt": RegistryL10n.t("Completion dates"),
    "import_sources.fieldReminder": RegistryL10n.t("Reminders"),
    "import_sources.fieldRecurrence": RegistryL10n.t("Repeats"),
    "import_sources.fieldSomeday": RegistryL10n.t("Someday (now Anytime)"),
    "import_sources.fieldReminderTime": RegistryL10n.t("Reminder times"),
    "import_sources.fieldRepeating": RegistryL10n.t("Repeating tasks"),
    "import_sources.fieldTrashedAreasProjects": RegistryL10n.t("Trashed areas and projects"),
    "import_sources.fieldCompletedTasks": RegistryL10n.t("Completed tasks"),
    "import_sources.fieldDuration": RegistryL10n.t("Durations"),
    "import_sources.fieldAssignee": RegistryL10n.t("Assignees"),
    "import_sources.fieldInboxSections": RegistryL10n.t("Inbox sections"),
    "import_sources.errorNotABundle": RegistryL10n.t("This file is not a Septena import."),
    "import_sources.errorBatchNotFound": RegistryL10n.t("That import could not be found on this device."),
    "import_sources.errorLegacyBatch": RegistryL10n.t("This import ran before Septena kept a record of imports, so it cannot be undone."),
    "import_sources.errorMissingToken": RegistryL10n.t("Paste your API token first."),
    "import_sources.errorTokenRefused": RegistryL10n.t("That token was not accepted. Copy it again and try again."),
    "import_sources.errorRateLimited": RegistryL10n.t("Too many requests. Try again in a minute."),
    "import_sources.errorEmptySource": RegistryL10n.t("There is nothing to import."),
    "import_sources.errorGeneric": RegistryL10n.t("Could not complete the import. Try again."),
    "reminders_sync.header": RegistryL10n.t("Sync lists"),
    "reminders_sync.footer": RegistryL10n.t("Each list you turn on stays in step with a Septena project, both ways. When you delete a reminder, its task goes to the trash. Turning a list off deletes nothing."),
    "reminders_sync.project": RegistryL10n.t("Project"),
    "reminders_sync.inbox": RegistryL10n.t("Inbox"),
    "reminders_sync.paused": RegistryL10n.t("Paused because the list or its project is gone."),
    "reminders_inbox.intro": RegistryL10n.t("Choose a Reminders list. Its open reminders appear in your Inbox, ready to import."),
    "reminders_inbox.autoImportFooter": RegistryL10n.t("When on, open reminders in the list import on their own. This runs when the app opens and whenever Reminders changes."),
    "reminders_inbox.removeToggle": RegistryL10n.t("Remove from Reminders after import"),
    "reminders_inbox.removeFooter": RegistryL10n.t("When off, imported reminders stay in Reminders and Septena skips them next time."),
    "reminders_inbox.menuImport": RegistryL10n.t("Import"),
    "reminders_inbox.menuIgnore": RegistryL10n.t("Ignore"),
    "reminders_inbox.menuDelete": RegistryL10n.t("Delete from Reminders"),
    "reminders_inbox.grantAccess": RegistryL10n.t("Grant Access to Reminders"),
    "reminders_inbox.sourceList": RegistryL10n.t("Source list"),
    "reminders_inbox.autoImportToggle": RegistryL10n.t("Auto-import new reminders"),
    "reminders_inbox.recentAutoImports": RegistryL10n.t("Recent auto-imports"),
    "reminders_inbox.clearLog": RegistryL10n.t("Clear log"),
    "reminders_inbox.fromReminders": RegistryL10n.t("From Reminders"),
    "reminders_inbox.importAllButton": RegistryL10n.t("Import All"),
    "reminders_inbox.pickListTitle": RegistryL10n.t("Pick a Reminders list"),
    "reminders_inbox.pickListSubtitle": RegistryL10n.t("Move reminders from a list into your Inbox."),
    "reminders_inbox.connectTitle": RegistryL10n.t("Connect Apple Reminders"),
    "reminders_inbox.connectSubtitle": RegistryL10n.t("Allow access to move reminders into your Inbox."),
    "reminders_inbox.blockedTitle": RegistryL10n.t("Reminders access blocked"),
    "reminders_inbox.deniedDetail": RegistryL10n.t("Reminders access is denied. Enable it in Settings → Privacy → Reminders."),
  ]
  /// Copy entries with placeholders, as functions (a copy entry with `swiftFunction`: `export_formats.openExportSkippedOther` is `exportFormatsOpenExportSkippedOther(count:)`).
  static func accessDevicesSignOutTitle(name: String) -> String { RegistryL10n.format("Sign out %@?", english: "Sign out %@?", args: [name]) }
  static func accessDevicesActive(time: String) -> String { RegistryL10n.format("Active %@", english: "Active %@", args: [time]) }
  static func accessAgentsLastUsed(time: String) -> String { RegistryL10n.format("Last used %@", english: "Last used %@", args: [time]) }
  static func aiExplainerLocalBody(app: String) -> String { RegistryL10n.format("Beyond conversations, %@ learns small patterns locally, like the “Move to…” suggestion that predicts where a task belongs from your own history. That model trains on your device and never leaves it.", english: "Beyond conversations, %@ learns small patterns locally, like the “Move to…” suggestion that predicts where a task belongs from your own history. That model trains on your device and never leaves it.", args: [app]) }
  static func aiExplainerPrivateBody(app: String) -> String { RegistryL10n.format("%@’s servers never run AI on your tasks. AI runs on your device, or in your own Claude when you connect it. Turn AI off and the app works the same, without conversations.", english: "%@’s servers never run AI on your tasks. AI runs on your device, or in your own Claude when you connect it. Turn AI off and the app works the same, without conversations.", args: [app]) }
  static func signInApprovalConfirmDevice(client: String) -> String { RegistryL10n.format("Sign in on %@?", english: "Sign in on %@?", args: [client]) }
  static func signInApprovalConfirmConnector(client: String) -> String { RegistryL10n.format("Connect %@ to your tasks?", english: "Connect %@ to your tasks?", args: [client]) }
  static func calendarDetailWriteOnlyDetail(app: String) -> String { RegistryL10n.format("%@ has write-only access. Enable Full Access in Settings → Privacy → Calendars.", english: "%@ has write-only access. Enable Full Access in Settings → Privacy → Calendars.", args: [app]) }
  static func exportFormatsSaveFormat(format: String) -> String { RegistryL10n.format("Save %@…", english: "Save %@…", args: [format]) }
  static func exportFormatsShareFormat(format: String) -> String { RegistryL10n.format("Share %@…", english: "Share %@…", args: [format]) }
  static func exportFormatsOpenExportSkippedOther(count: Int) -> String { RegistryL10n.format("%lld tasks could not be exported.", english: "%lld tasks could not be exported.", args: [count]) }
  static func backupImportImportSummary(areas: String, projects: String, tasks: String) -> String { RegistryL10n.format("Found %@ areas, %@ projects, and %@ tasks.", english: "Found %@ areas, %@ projects, and %@ tasks.", args: [areas, projects, tasks]) }
  static func backupImportImportAttachments(count: Int) -> String { RegistryL10n.format("Attachments: %lld", english: "Attachments: %lld", args: [count]) }
  static func backupImportImportSkipped(count: Int) -> String { RegistryL10n.format("%lld non-task records will be skipped.", english: "%lld non-task records will be skipped.", args: [count]) }
  static func backupImportImportedCount(count: Int) -> String { RegistryL10n.format("Imported %lld items.", english: "Imported %lld items.", args: [count]) }
  static func backupImportImportedCountWithSkipped(count: Int, skipped: String) -> String { RegistryL10n.format("Imported %lld items (%@ non-task records skipped).", english: "Imported %lld items (%@ non-task records skipped).", args: [count, skipped]) }
  static func backupImportUnsupportedVersion(version: String) -> String { RegistryL10n.format("Export version %@ is newer than this version of Septena understands.", english: "Export version %@ is newer than this version of Septena understands.", args: [version]) }
  static func importSourcesTokenField(source: String) -> String { RegistryL10n.format("%@ API token", english: "%@ API token", args: [source]) }
  static func importSourcesReadAccount(source: String) -> String { RegistryL10n.format("Read from %@", english: "Read from %@", args: [source]) }
  static func importSourcesChooseSourceFile(source: String) -> String { RegistryL10n.format("Choose %@ file", english: "Choose %@ file", args: [source]) }
  static func importSourcesImportFrom(source: String) -> String { RegistryL10n.format("Import from %@", english: "Import from %@", args: [source]) }
  static func importSourcesReadingSource(source: String) -> String { RegistryL10n.format("Reading %@…", english: "Reading %@…", args: [source]) }
  static func importSourcesImportButtonCount(count: Int) -> String { RegistryL10n.format("Import %lld tasks", english: "Import %lld tasks", args: [count]) }
  static func importSourcesPlannedIssue(issue: String) -> String { RegistryL10n.format("Planned, #%@", english: "Planned, #%@", args: [issue]) }
  static func importSourcesUndoDone(deleted: String) -> String { RegistryL10n.format("Undone. %@ removed.", english: "Undone. %@ removed.", args: [deleted]) }
  static func importSourcesUndoDoneKept(deleted: String, kept: String) -> String { RegistryL10n.format("Undone. %@ removed, %@ kept because you changed them or they hold your own tasks.", english: "Undone. %@ removed, %@ kept because you changed them or they hold your own tasks.", args: [deleted, kept]) }
  static func importSourcesUndoSummaryKept(kept: String) -> String { RegistryL10n.format("Undone. %@ kept because you changed them or they hold your own tasks.", english: "Undone. %@ kept because you changed them or they hold your own tasks.", args: [kept]) }
  static func importSourcesFillSummary(parts: String) -> String { RegistryL10n.format("Filled %@", english: "Filled %@", args: [parts]) }
  static func importSourcesFillChecklists(count: Int) -> String { RegistryL10n.format("Checklists: %lld", english: "Checklists: %lld", args: [count]) }
  static func importSourcesFillTags(count: Int) -> String { RegistryL10n.format("Tags: %lld", english: "Tags: %lld", args: [count]) }
  static func importSourcesFillStars(count: Int) -> String { RegistryL10n.format("Stars: %lld", english: "Stars: %lld", args: [count]) }
  static func importSourcesCountNew(count: Int) -> String { RegistryL10n.format("%lld new", english: "%lld new", args: [count]) }
  static func importSourcesCountMatched(count: Int) -> String { RegistryL10n.format("%lld matched to yours", english: "%lld matched to yours", args: [count]) }
  static func importSourcesCountAlreadyImported(count: Int) -> String { RegistryL10n.format("%lld already imported", english: "%lld already imported", args: [count]) }
  static func importSourcesCountFiltered(count: Int) -> String { RegistryL10n.format("%lld left out", english: "%lld left out", args: [count]) }
  static func importSourcesDanglingMany(count: Int) -> String { RegistryL10n.format("%lld tasks point to a project or section that is not in the import. They land in their area or the Inbox.", english: "%lld tasks point to a project or section that is not in the import. They land in their area or the Inbox.", args: [count]) }
  static func importSourcesBatchSummary(tasks: String, containers: String) -> String { RegistryL10n.format("%@ tasks, %@ areas and projects created", english: "%@ tasks, %@ areas and projects created", args: [tasks, containers]) }
  static func importSourcesResultCreated(created: String, planned: String) -> String { RegistryL10n.format("%@ created of %@ planned", english: "%@ created of %@ planned", args: [created, planned]) }
  static func importSourcesResultCreatedMerged(created: String, merged: String, planned: String) -> String { RegistryL10n.format("%@ created, %@ matched, of %@ planned", english: "%@ created, %@ matched, of %@ planned", args: [created, merged, planned]) }
  static func remindersInboxBlockedSubtitle(app: String) -> String { RegistryL10n.format("Enable %@ in System Settings → Privacy → Reminders.", english: "Enable %@ in System Settings → Privacy → Reminders.", args: [app]) }
  static func remindersInboxWriteOnlyDetail(app: String) -> String { RegistryL10n.format("%@ has write-only access. Enable Full Access in Settings → Privacy → Reminders.", english: "%@ has write-only access. Enable Full Access in Settings → Privacy → Reminders.", args: [app]) }
  /// Label of a customSurface part (`parts` in settings.json); the part id when none.
  static func partLabel(_ surface: String, _ id: String) -> String { partLabelTable[surface + "." + id] ?? id }
  private static let partLabelTable: [String: String] = [
    "accent_color.mode": RegistryL10n.t("Appearance"),
    "accent_color.texture": RegistryL10n.t("Header Texture"),
    "accent_color.motion": RegistryL10n.t("Slow drift"),
  ]
  /// Detail of a customSurface part (`parts` in settings.json); empty when none.
  static func partDetail(_ surface: String, _ id: String) -> String { partDetailTable[surface + "." + id] ?? "" }
  private static let partDetailTable: [String: String] = [
    "accent_color.motion": RegistryL10n.t("Refreshes daily · pauses under Reduce Motion and Low Power."),
  ]
}

/// Canonical smart-list IDs (`registry/destinations.json`).
enum RegistryDestinationID: String, CaseIterable, Hashable, Sendable {
  case inbox = "inbox"
  case today = "today"
  case review = "review"
  case agent = "agent"
  case upcoming = "upcoming"
  case repeating = "repeating"
  case anytime = "anytime"
  case logbook = "logbook"
  case starred = "starred"
  case faded = "faded"
  case recentlyDeleted = "recentlyDeleted"
}

/// Canonical smart-list metadata (`registry/destinations.json`).
struct RegistryDestination: Sendable, Hashable, Identifiable {
  let id: RegistryDestinationID
  let navigationKey: String
  let serverView: String
  let title: String
  let iconId: String
  let sfSymbol: String
  let sidebarSection: String
  let visibility: String
  let canHide: Bool
  let canMoveSection: Bool
  /// The list keeps a manual order.
  let supportsManualOrder: Bool
  /// The list takes a Sort By (docs/LIST_SORT_SPEC.md §1).
  let supportsSort: Bool
  /// False: the list draws no Starred toggle and no tag chips.
  let showsFilterBar: Bool
  /// Where a Magic Plus tap creates the draft on this list: `here`, `tomorrow`
  /// (here, on tomorrow) or `today` (opens Today first).
  let newTaskTarget: String
  let emptyTitle: String
  let emptyDetail: String
  let featureId: String
  /// The list shows on `platform` when its capability ships (ADR 0015).
  func applies(to platform: String) -> Bool { RegistryCapabilities.isAvailable(featureId, on: platform) }
}

/// One ordered section of a grouped smart list (`groups` in destinations.json).
struct RegistryDestinationGroup: Sendable, Hashable, Identifiable {
  let id: String
  let title: String
  /// The subtitle under the group's header.
  let detail: String
}

enum RegistryDestinations {
  static let viewAliases: [String: String] = [
    "someday": "anytime",
    "unscheduled": "anytime",
    "triage": "inbox",
  ]

  static let all: [RegistryDestination] = [
    RegistryDestination(id: .inbox, navigationKey: "triage", serverView: "triage", title: RegistryL10n.t("Inbox"), iconId: "list.inbox", sfSymbol: "tray.full", sidebarSection: "top", visibility: "todayBand", canHide: false, canMoveSection: false, supportsManualOrder: false, supportsSort: false, showsFilterBar: true, newTaskTarget: "here", emptyTitle: RegistryL10n.t("Inbox is empty"), emptyDetail: RegistryL10n.t("New tasks wait at the top of Today until you file them."), featureId: "lists.inbox"),
    RegistryDestination(id: .today, navigationKey: "today", serverView: "today", title: RegistryL10n.t("Today"), iconId: "list.today", sfSymbol: "sun.max.fill", sidebarSection: "top", visibility: "always", canHide: false, canMoveSection: false, supportsManualOrder: true, supportsSort: false, showsFilterBar: true, newTaskTarget: "here", emptyTitle: RegistryL10n.t("Nothing on Today"), emptyDetail: RegistryL10n.t("Today can stay empty. Add a task when you want one."), featureId: "lists.today"),
    RegistryDestination(id: .review, navigationKey: "review", serverView: "all", title: RegistryL10n.t("Review"), iconId: "list.review", sfSymbol: "eye", sidebarSection: "top", visibility: "always", canHide: true, canMoveSection: false, supportsManualOrder: false, supportsSort: false, showsFilterBar: false, newTaskTarget: "today", emptyTitle: RegistryL10n.t("Nothing to review"), emptyDetail: RegistryL10n.t("Answer questions and check finished work here. The number beside Review counts what still needs your decision."), featureId: "lists.review"),
    RegistryDestination(id: .agent, navigationKey: "agent", serverView: "all", title: RegistryL10n.t("Agent"), iconId: "list.agent", sfSymbol: "person.2.badge.gearshape", sidebarSection: "top", visibility: "reviewGroup", canHide: false, canMoveSection: false, supportsManualOrder: false, supportsSort: false, showsFilterBar: true, newTaskTarget: "today", emptyTitle: RegistryL10n.t("No agent work"), emptyDetail: RegistryL10n.t("Tasks you assign to Claude show up in Review, grouped by where the work stands."), featureId: "lists.agent"),
    RegistryDestination(id: .upcoming, navigationKey: "upcoming", serverView: "upcoming", title: RegistryL10n.t("Upcoming"), iconId: "list.upcoming", sfSymbol: "calendar", sidebarSection: "top", visibility: "always", canHide: true, canMoveSection: false, supportsManualOrder: false, supportsSort: false, showsFilterBar: true, newTaskTarget: "tomorrow", emptyTitle: RegistryL10n.t("Nothing upcoming"), emptyDetail: RegistryL10n.t("Tasks with a future When or Deadline date appear here."), featureId: "lists.upcoming"),
    RegistryDestination(id: .repeating, navigationKey: "repeating", serverView: "all", title: RegistryL10n.t("Repeating"), iconId: "list.repeating", sfSymbol: "arrow.clockwise", sidebarSection: "top", visibility: "always", canHide: true, canMoveSection: false, supportsManualOrder: false, supportsSort: false, showsFilterBar: true, newTaskTarget: "today", emptyTitle: RegistryL10n.t("No repeating tasks"), emptyDetail: RegistryL10n.t("Give any task a Repeat rule and it will show up here."), featureId: "lists.repeating"),
    RegistryDestination(id: .anytime, navigationKey: "unscheduled", serverView: "unscheduled", title: RegistryL10n.t("Anytime"), iconId: "list.anytime", sfSymbol: "rectangle.stack.fill", sidebarSection: "top", visibility: "always", canHide: true, canMoveSection: false, supportsManualOrder: true, supportsSort: true, showsFilterBar: true, newTaskTarget: "here", emptyTitle: RegistryL10n.t("Nothing in Anytime"), emptyDetail: RegistryL10n.t("Open tasks without a date live here."), featureId: "lists.anytime"),
    RegistryDestination(id: .logbook, navigationKey: "logbook", serverView: "logbook", title: RegistryL10n.t("Logbook"), iconId: "list.logbook", sfSymbol: "checkmark", sidebarSection: "bottom", visibility: "always", canHide: true, canMoveSection: false, supportsManualOrder: false, supportsSort: false, showsFilterBar: true, newTaskTarget: "today", emptyTitle: RegistryL10n.t("Logbook is empty"), emptyDetail: RegistryL10n.t("Tasks you complete or let go end up here."), featureId: "lists.logbook"),
    RegistryDestination(id: .starred, navigationKey: "starred", serverView: "all", title: RegistryL10n.t("Starred"), iconId: "list.starred", sfSymbol: "star.fill", sidebarSection: "top", visibility: "whenNonEmpty", canHide: true, canMoveSection: false, supportsManualOrder: false, supportsSort: false, showsFilterBar: true, newTaskTarget: "today", emptyTitle: RegistryL10n.t("No starred tasks"), emptyDetail: RegistryL10n.t("Star tasks to keep them one tap away."), featureId: "lists.starred"),
    RegistryDestination(id: .faded, navigationKey: "faded", serverView: "all", title: RegistryL10n.t("Faded"), iconId: "list.faded", sfSymbol: "circle.dashed", sidebarSection: "top", visibility: "reviewGroup", canHide: false, canMoveSection: false, supportsManualOrder: false, supportsSort: false, showsFilterBar: true, newTaskTarget: "today", emptyTitle: RegistryL10n.t("No Faded Tasks"), emptyDetail: RegistryL10n.t("Tasks without activity for 7 days appear here until you keep them or let them go."), featureId: "lists.faded"),
    RegistryDestination(id: .recentlyDeleted, navigationKey: "recentlyDeleted", serverView: "all", title: RegistryL10n.t("Deleted"), iconId: "list.recently_deleted", sfSymbol: "trash", sidebarSection: "top", visibility: "logbookTab", canHide: false, canMoveSection: false, supportsManualOrder: false, supportsSort: false, showsFilterBar: true, newTaskTarget: "today", emptyTitle: RegistryL10n.t("No Deleted Tasks"), emptyDetail: RegistryL10n.t("Septena keeps deleted tasks here for 30 days, then deletes them for good."), featureId: "lists.recently-deleted"),
  ]

  static let byId: [RegistryDestinationID: RegistryDestination] = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })
  static let byNavigationKey: [String: RegistryDestination] = Dictionary(uniqueKeysWithValues: all.map { ($0.navigationKey, $0) })

  /// Digit shortcuts in order (`digitShortcuts` in destinations.json): the first
  /// enabled list in the sidebar takes the first one.
  static let digitShortcuts: [RegistryShortcut] = [
    RegistryShortcut(key: "1", modifiers: ["primary"], keycaps: ["⌘", "1"], excludePlatforms: []),
    RegistryShortcut(key: "2", modifiers: ["primary"], keycaps: ["⌘", "2"], excludePlatforms: []),
    RegistryShortcut(key: "3", modifiers: ["primary"], keycaps: ["⌘", "3"], excludePlatforms: []),
    RegistryShortcut(key: "4", modifiers: ["primary"], keycaps: ["⌘", "4"], excludePlatforms: []),
    RegistryShortcut(key: "5", modifiers: ["primary"], keycaps: ["⌘", "5"], excludePlatforms: []),
    RegistryShortcut(key: "6", modifiers: ["primary"], keycaps: ["⌘", "6"], excludePlatforms: []),
    RegistryShortcut(key: "7", modifiers: ["primary"], keycaps: ["⌘", "7"], excludePlatforms: []),
    RegistryShortcut(key: "8", modifiers: ["primary"], keycaps: ["⌘", "8"], excludePlatforms: []),
    RegistryShortcut(key: "9", modifiers: ["primary"], keycaps: ["⌘", "9"], excludePlatforms: []),
  ]
  /// Only lists with this `visibility` take a digit.
  static let digitShortcutVisibility: String = "always"

  /// Ordered row groups per destination id (`groups` in destinations.json).
  static let groups: [RegistryDestinationID: [RegistryDestinationGroup]] = [
    .review: [
      RegistryDestinationGroup(id: "questions", title: RegistryL10n.t("Questions"), detail: RegistryL10n.t("Tap an answer to keep work moving.")),
      RegistryDestinationGroup(id: "finished", title: RegistryL10n.t("Finished work"), detail: RegistryL10n.t("An agent says this is done. Accept it or send it back.")),
      RegistryDestinationGroup(id: "failed", title: RegistryL10n.t("Failed starts"), detail: RegistryL10n.t("An agent could not start on these. Try again or take the task back.")),
      RegistryDestinationGroup(id: "waiting", title: RegistryL10n.t("Waiting"), detail: RegistryL10n.t("Someone else has the next step.")),
      RegistryDestinationGroup(id: "working", title: RegistryL10n.t("Working"), detail: RegistryL10n.t("An agent is on these right now.")),
      RegistryDestinationGroup(id: "queued", title: RegistryL10n.t("Queued"), detail: RegistryL10n.t("Next in line for an agent.")),
      RegistryDestinationGroup(id: "stopped", title: RegistryL10n.t("Stopped"), detail: RegistryL10n.t("You stopped the agent. Resume it or take the task back.")),
      RegistryDestinationGroup(id: "tracked", title: RegistryL10n.t("Tracked"), detail: RegistryL10n.t("The work goes on elsewhere, in an issue or smaller tasks.")),
      RegistryDestinationGroup(id: "faded", title: RegistryL10n.t("Faded"), detail: RegistryL10n.t("Nobody touched these in a while. Keep them or let them go.")),
    ],
  ]

  /// Empty state for a list with no copy of its own (`genericEmptyState`).
  enum GenericEmpty {
    static let title: String = RegistryL10n.t("Nothing here yet")
    static let detail: String = RegistryL10n.t("Type above to add your first task.")
    static let pointerDetail: String = RegistryL10n.t("Click + or double-click below to add a task.")
    static let touchDetail: String = RegistryL10n.t("Tap + to add a task.")
    static let syncingTitle: String = RegistryL10n.t("Syncing…")
  }
}

/// Canonical action IDs (`registry/actions.json` `actions`).
enum RegistryActionID: String, CaseIterable, Hashable, Sendable {
  case taskEditDetails = "task.editDetails"
  case taskOpen = "task.open"
  case taskShare = "task.share"
  case taskAcceptReview = "task.acceptReview"
  case taskSendBackReview = "task.sendBackReview"
  case taskToggleInfo = "task.toggleInfo"
  case taskCopy = "task.copy"
  case taskSelect = "task.select"
  case taskSelectAll = "task.selectAll"
  case taskDuplicate = "task.duplicate"
  case taskDo = "task.do"
  case doDone = "do.done"
  case doStop = "do.stop"
  case doLater = "do.later"
  case doHere = "do.here"
  case doShowList = "do.showList"
  case doToggleDetails = "do.toggleDetails"
  case doConfirm = "do.confirm"
  case doAddAndDo = "do.addAndDo"
  case taskToggleComplete = "task.toggleComplete"
  case taskCancel = "task.cancel"
  case taskTomorrow = "task.tomorrow"
  case taskToggleToday = "task.toggleToday"
  case taskToggleStar = "task.toggleStar"
  case taskTags = "task.tags"
  case taskAddChecklistItem = "task.addChecklistItem"
  case taskAddReference = "task.addReference"
  case taskReferenceOpen = "task.reference.open"
  case taskReferenceCopyLink = "task.reference.copyLink"
  case taskReferenceRemove = "task.reference.remove"
  case taskDetailSave = "task.detail.save"
  case taskToggleChecklistItem = "task.toggleChecklistItem"
  case taskDeleteChecklistItem = "task.deleteChecklistItem"
  case taskWhen = "task.when"
  case taskWaitingOn = "task.waitingOn"
  case taskGotItBack = "task.gotItBack"
  case taskBringBack = "task.bringBack"
  case taskDeadline = "task.deadline"
  case taskReminder = "task.reminder"
  case taskMove = "task.move"
  case taskMoveSuggested = "task.moveSuggested"
  case taskClearSchedule = "task.clearSchedule"
  case taskRepeat = "task.repeat"
  case taskPauseResumeRepeat = "task.pauseResumeRepeat"
  case taskCreateNextCopy = "task.createNextCopy"
  case taskDelete = "task.delete"
  case taskRestore = "task.restore"
  case taskDeletePermanently = "task.deletePermanently"
  case taskEmptyTrash = "task.emptyTrash"
  case taskKeepFaded = "task.keepFaded"
  case taskLetGoFaded = "task.letGoFaded"
  case placeSaveNotes = "place.saveNotes"
  case areaNewProject = "area.newProject"
  case areaRename = "area.rename"
  case areaChangeEmoji = "area.changeEmoji"
  case areaMoveUp = "area.moveUp"
  case areaMoveDown = "area.moveDown"
  case areaDelete = "area.delete"
  case projectRename = "project.rename"
  case projectMoveUp = "project.moveUp"
  case projectMoveDown = "project.moveDown"
  case projectMove = "project.move"
  case projectUseAsChecklist = "project.useAsChecklist"
  case projectMarkDone = "project.markDone"
  case projectCancel = "project.cancel"
  case projectDelete = "project.delete"
  case projectShare = "project.share"
  case loggedClear = "logged.clear"
  case sidebarNewArea = "sidebar.newArea"
  case sidebarJoinShared = "sidebar.joinShared"
  case sidebarNewProject = "sidebar.newProject"
  case sectionNew = "section.new"
  case sectionNewTask = "section.newTask"
  case sectionRename = "section.rename"
  case sectionDelete = "section.delete"
  case noticeOpenStep = "notice.openStep"
  case noticeToggleStep = "notice.toggleStep"
  case noticeHideGetStarted = "notice.hideGetStarted"
  case appNewTask = "app.newTask"
  case appQuickAdd = "app.quickAdd"
  case appShareCaptureAdd = "app.shareCapture.add"
  case appQuickEntry = "app.quickEntry"
  case appQuickFind = "app.quickFind"
  case appGoBack = "app.goBack"
  case appGoForward = "app.goForward"
  case appPauseAgents = "app.pauseAgents"
  case taskConversationStop = "task.conversation.stop"
  case taskConversationOther = "task.conversation.other"
  case taskConversationSend = "task.conversation.send"
  case taskConversationReply = "task.conversation.reply"
  case appToggleSidebar = "app.toggleSidebar"
  case appSettings = "app.settings"
  case appUndo = "app.undo"
  case accountSignOut = "account.signOut"
  case settingsSave = "settings.save"
  case appHelp = "app.help"
  case appContactSupport = "app.contactSupport"
  case appBetaFeedback = "app.betaFeedback"
  case appKeyboardShortcuts = "app.keyboardShortcuts"
  case appTextSizeIncrease = "app.textSizeIncrease"
  case appTextSizeDecrease = "app.textSizeDecrease"
  case appTextSizeReset = "app.textSizeReset"
  case appSeptenaWindow = "app.septenaWindow"
  case appClassicWindow = "app.classicWindow"
}

/// Canonical context-menu IDs (`registry/actions.json` `contextMenus`).
enum RegistryContextMenuID: String, CaseIterable, Hashable, Sendable {
  case taskRow = "task.row"
  case taskEditorMore = "task.editorMore"
  case taskReference = "task.reference"
  case taskRecentlyDeleted = "task.recentlyDeleted"
  case taskFaded = "task.faded"
  case taskTracked = "task.tracked"
  case sidebarArea = "sidebar.area"
  case sidebarProject = "sidebar.project"
  case sidebarEmpty = "sidebar.empty"
  case projectHeading = "project.heading"
  case projectBlankSpace = "project.blankSpace"
  case scopeLoggedFooter = "scope.loggedFooter"
  case noticeGetStartedStep = "notice.getStartedStep"
}

/// Canonical menu-bar menu IDs (`registry/actions.json` `menuBar`).
enum RegistryMenuBarID: String, CaseIterable, Hashable, Sendable {
  case app = "app"
  case file = "file"
  case view = "view"
  case go = "go"
  case task = "task"
  case help = "help"
}

/// Generated shortcut-sheet entry (`registry/actions.json`).
struct RegistryShortcutEntry: Sendable, Hashable, Identifiable {
  let id: String
  let actionId: RegistryActionID
  let label: String
  let keycaps: [String]
  let excludePlatforms: [String]
}

/// A platform-neutral shortcut (`primary` is ⌘ on Apple, Ctrl elsewhere).
struct RegistryShortcut: Sendable, Hashable {
  let key: String
  let modifiers: [String]
  let keycaps: [String]
  let excludePlatforms: [String]
  /// Extra bindings for the same action (a menu item shows only one).
  var alternates: [RegistryShortcut] = []
}

/// Where an action applies (`availability` in `registry/actions.json`).
/// Empty `platforms` means every platform.
struct RegistryActionAvailability: Sendable, Hashable {
  let selection: String
  let platforms: [String]
  let excludeDestinations: [RegistryDestinationID]
  let onlyDestinations: [RegistryDestinationID]
  let requiresRecurrence: Bool
  /// The action's capability (`featureId`); a menu hides it where it does not ship.
  let featureId: String
}

/// One item in a context menu or menu-bar menu (`registry/actions.json`).
/// `kind` is `action`, `destination`, `submenu`, `divider` or `slot` (the shell fills a slot).
struct RegistryMenuItem: Sendable, Hashable, Identifiable {
  let kind: String
  let id: String
  let actionId: RegistryActionID?
  let title: String?
  let sfSymbol: String?
  let items: [RegistryMenuItem]
}

/// One menu-bar menu. `system` names the platform menu it merges into (app, file, view, help).
struct RegistryMenu: Sendable, Hashable, Identifiable {
  let id: RegistryMenuBarID
  let title: String
  let system: String?
  let items: [RegistryMenuItem]
}

enum RegistryActions {
  static let titles: [RegistryActionID: String] = [
    .taskEditDetails: RegistryL10n.t("Edit Details…"),
    .taskOpen: RegistryL10n.t("Open"),
    .taskShare: RegistryL10n.t("Share…"),
    .taskAcceptReview: RegistryL10n.t("Accept"),
    .taskSendBackReview: RegistryL10n.t("Send Back…"),
    .taskToggleInfo: RegistryL10n.t("Show Info"),
    .taskCopy: RegistryL10n.t("Copy"),
    .taskSelect: RegistryL10n.t("Select"),
    .taskSelectAll: RegistryL10n.t("Select All"),
    .taskDuplicate: RegistryL10n.t("Duplicate"),
    .taskDo: RegistryL10n.t("Do"),
    .doDone: RegistryL10n.t("Done"),
    .doStop: RegistryL10n.t("Stop for Now"),
    .doLater: RegistryL10n.t("Later…"),
    .doHere: RegistryL10n.t("Do Here"),
    .doShowList: RegistryL10n.t("Show List"),
    .doToggleDetails: RegistryL10n.t("Show Details"),
    .doConfirm: RegistryL10n.t("Still on It"),
    .doAddAndDo: RegistryL10n.t("Add and Do"),
    .taskToggleComplete: RegistryL10n.t("Mark as Complete"),
    .taskCancel: RegistryL10n.t("Cancel Task"),
    .taskTomorrow: RegistryL10n.t("Tomorrow"),
    .taskToggleToday: RegistryL10n.t("Toggle Today"),
    .taskToggleStar: RegistryL10n.t("Toggle Star"),
    .taskTags: RegistryL10n.t("Tags…"),
    .taskAddChecklistItem: RegistryL10n.t("Add Checklist Item"),
    .taskAddReference: RegistryL10n.t("Add Reference…"),
    .taskReferenceOpen: RegistryL10n.t("Open"),
    .taskReferenceCopyLink: RegistryL10n.t("Copy Link"),
    .taskReferenceRemove: RegistryL10n.t("Remove"),
    .taskDetailSave: RegistryL10n.t("Save"),
    .taskToggleChecklistItem: RegistryL10n.t("Toggle Checklist Item"),
    .taskDeleteChecklistItem: RegistryL10n.t("Delete Checklist Item"),
    .taskWhen: RegistryL10n.t("When…"),
    .taskWaitingOn: RegistryL10n.t("Waiting On…"),
    .taskGotItBack: RegistryL10n.t("Got It Back"),
    .taskBringBack: RegistryL10n.t("Bring Back"),
    .taskDeadline: RegistryL10n.t("Deadline…"),
    .taskReminder: RegistryL10n.t("Reminder…"),
    .taskMove: RegistryL10n.t("Move…"),
    .taskMoveSuggested: RegistryL10n.t("Move to Suggested List"),
    .taskClearSchedule: RegistryL10n.t("Clear When"),
    .taskRepeat: RegistryL10n.t("Repeat…"),
    .taskPauseResumeRepeat: RegistryL10n.t("Pause Repeat"),
    .taskCreateNextCopy: RegistryL10n.t("Create Next Copy"),
    .taskDelete: RegistryL10n.t("Delete"),
    .taskRestore: RegistryL10n.t("Restore"),
    .taskDeletePermanently: RegistryL10n.t("Delete Permanently"),
    .taskEmptyTrash: RegistryL10n.t("Empty Trash"),
    .taskKeepFaded: RegistryL10n.t("Keep"),
    .taskLetGoFaded: RegistryL10n.t("Let Go"),
    .placeSaveNotes: RegistryL10n.t("Save Notes"),
    .areaNewProject: RegistryL10n.t("New Project in Area"),
    .areaRename: RegistryL10n.t("Rename"),
    .areaChangeEmoji: RegistryL10n.t("Change Emoji…"),
    .areaMoveUp: RegistryL10n.t("Move Up"),
    .areaMoveDown: RegistryL10n.t("Move Down"),
    .areaDelete: RegistryL10n.t("Delete Area"),
    .projectRename: RegistryL10n.t("Rename"),
    .projectMoveUp: RegistryL10n.t("Move Up"),
    .projectMoveDown: RegistryL10n.t("Move Down"),
    .projectMove: RegistryL10n.t("Move…"),
    .projectUseAsChecklist: RegistryL10n.t("Use as Checklist"),
    .projectMarkDone: RegistryL10n.t("Mark Done"),
    .projectCancel: RegistryL10n.t("Cancel Project"),
    .projectDelete: RegistryL10n.t("Delete Project"),
    .projectShare: RegistryL10n.t("Share Project…"),
    .loggedClear: RegistryL10n.t("Clear Logged…"),
    .sidebarNewArea: RegistryL10n.t("New Area"),
    .sidebarJoinShared: RegistryL10n.t("Join a Shared Project…"),
    .sidebarNewProject: RegistryL10n.t("New Project"),
    .sectionNew: RegistryL10n.t("New Section"),
    .sectionNewTask: RegistryL10n.t("New Task in Section"),
    .sectionRename: RegistryL10n.t("Rename"),
    .sectionDelete: RegistryL10n.t("Delete Section"),
    .noticeOpenStep: RegistryL10n.t("Open"),
    .noticeToggleStep: RegistryL10n.t("Mark as Done"),
    .noticeHideGetStarted: RegistryL10n.t("Hide Get Started"),
    .appNewTask: RegistryL10n.t("New Task"),
    .appQuickAdd: RegistryL10n.t("Quick Add…"),
    .appShareCaptureAdd: RegistryL10n.t("Add"),
    .appQuickEntry: RegistryL10n.t("Quick Entry"),
    .appQuickFind: RegistryL10n.t("Quick Find…"),
    .appGoBack: RegistryL10n.t("Back"),
    .appGoForward: RegistryL10n.t("Forward"),
    .appPauseAgents: RegistryL10n.t("Pause all agents"),
    .taskConversationStop: RegistryL10n.t("Stop"),
    .taskConversationOther: RegistryL10n.t("Other…"),
    .taskConversationSend: RegistryL10n.t("Send"),
    .taskConversationReply: RegistryL10n.t("Reply…"),
    .appToggleSidebar: RegistryL10n.t("Show / Hide Sidebar"),
    .appSettings: RegistryL10n.t("Settings…"),
    .appUndo: RegistryL10n.t("Undo"),
    .accountSignOut: RegistryL10n.t("Sign out"),
    .settingsSave: RegistryL10n.t("Save"),
    .appHelp: RegistryL10n.t("Septena Help"),
    .appContactSupport: RegistryL10n.t("Contact Support…"),
    .appBetaFeedback: RegistryL10n.t("Send Beta Feedback…"),
    .appKeyboardShortcuts: RegistryL10n.t("Keyboard Shortcuts"),
    .appTextSizeIncrease: RegistryL10n.t("Increase Text Size"),
    .appTextSizeDecrease: RegistryL10n.t("Decrease Text Size"),
    .appTextSizeReset: RegistryL10n.t("Reset Text Size"),
    .appSeptenaWindow: RegistryL10n.t("Septena Window"),
    .appClassicWindow: RegistryL10n.t("Classic Window"),
  ]

  static let sfSymbols: [RegistryActionID: String] = [
    .taskEditDetails: "info.circle",
    .taskOpen: "arrow.up.left.and.arrow.down.right",
    .taskShare: "square.and.arrow.up",
    .taskAcceptReview: "checkmark.seal",
    .taskSendBackReview: "arrowshape.turn.up.backward",
    .taskToggleInfo: "info.circle",
    .taskCopy: "doc.on.doc",
    .taskSelect: "checklist",
    .taskSelectAll: "checklist",
    .taskDuplicate: "plus.square.on.square",
    .taskDo: "play.circle",
    .doDone: "checkmark.circle",
    .doStop: "pause.circle",
    .doLater: "calendar",
    .doHere: "arrow.up.left.and.arrow.down.right",
    .doShowList: "list.bullet",
    .doToggleDetails: "info.circle",
    .doConfirm: "play.circle",
    .doAddAndDo: "play.circle",
    .taskToggleComplete: "checkmark.circle",
    .taskCancel: "xmark.circle",
    .taskTomorrow: "sunrise",
    .taskToggleToday: "sun.max.fill",
    .taskToggleStar: "star",
    .taskTags: "tag",
    .taskAddChecklistItem: "checklist",
    .taskAddReference: "link.badge.plus",
    .taskReferenceOpen: "arrow.up.left.and.arrow.down.right",
    .taskReferenceCopyLink: "doc.on.doc",
    .taskReferenceRemove: "trash",
    .taskDetailSave: "info.circle",
    .taskToggleChecklistItem: "checkmark.circle",
    .taskDeleteChecklistItem: "trash",
    .taskWhen: "calendar",
    .taskWaitingOn: "hourglass",
    .taskGotItBack: "arrow.uturn.backward.circle",
    .taskBringBack: "arrow.uturn.backward",
    .taskDeadline: "flag",
    .taskReminder: "bell",
    .taskMove: "folder",
    .taskMoveSuggested: "folder",
    .taskClearSchedule: "calendar.badge.minus",
    .taskRepeat: "arrow.clockwise",
    .taskPauseResumeRepeat: "pause.circle",
    .taskCreateNextCopy: "plus.circle",
    .taskDelete: "trash",
    .taskRestore: "arrow.uturn.backward",
    .taskDeletePermanently: "trash",
    .taskEmptyTrash: "trash",
    .taskKeepFaded: "arrow.uturn.backward",
    .taskLetGoFaded: "wind",
    .placeSaveNotes: "text.alignleft",
    .areaNewProject: "plus",
    .areaRename: "pencil",
    .areaChangeEmoji: "face.smiling",
    .areaMoveUp: "chevron.up",
    .areaMoveDown: "chevron.down",
    .areaDelete: "trash",
    .projectRename: "pencil",
    .projectMoveUp: "chevron.up",
    .projectMoveDown: "chevron.down",
    .projectMove: "folder",
    .projectUseAsChecklist: "checklist",
    .projectMarkDone: "checkmark.circle",
    .projectCancel: "xmark.circle",
    .projectDelete: "trash",
    .projectShare: "person.crop.circle.badge.plus",
    .loggedClear: "trash",
    .sidebarNewArea: "plus",
    .sidebarJoinShared: "person.crop.circle.badge.plus",
    .sidebarNewProject: "plus",
    .sectionNew: "plus",
    .sectionNewTask: "plus",
    .sectionRename: "pencil",
    .sectionDelete: "trash",
    .noticeOpenStep: "info.circle",
    .noticeToggleStep: "checkmark.circle",
    .noticeHideGetStarted: "xmark.circle",
    .appNewTask: "plus",
    .appQuickAdd: "plus",
    .appShareCaptureAdd: "plus",
    .appQuickEntry: "plus",
    .appQuickFind: "magnifyingglass",
    .appGoBack: "chevron.backward",
    .appGoForward: "chevron.forward",
    .appPauseAgents: "cpu",
    .taskConversationStop: "xmark.circle",
    .taskConversationOther: "info.circle",
    .taskConversationSend: "checkmark.circle",
    .taskConversationReply: "info.circle",
    .appToggleSidebar: "sidebar.leading",
    .appSettings: "checklist",
    .appUndo: "arrow.uturn.backward",
    .accountSignOut: "xmark.circle",
    .settingsSave: "checkmark.circle",
    .appHelp: "questionmark.circle",
    .appContactSupport: "paperplane",
    .appBetaFeedback: "paperplane",
    .appKeyboardShortcuts: "info.circle",
    .appTextSizeIncrease: "textformat.size",
    .appTextSizeDecrease: "textformat.size",
    .appTextSizeReset: "textformat.size",
    .appSeptenaWindow: "macwindow",
    .appClassicWindow: "macwindow",
  ]

  /// Other titles of an action: `desktopTitle`, `activeTitle` (state on), `pluralTitle`, `addTitle`, `removeTitle`, `shortTitle` (compact buttons).
  static let alternateTitles: [RegistryActionID: [String: String]] = [
    .taskEditDetails: ["desktopTitle": RegistryL10n.t("Rename")],
    .taskToggleInfo: ["activeTitle": RegistryL10n.t("Hide Info")],
    .taskSelect: ["activeTitle": RegistryL10n.t("Done"), "removeTitle": RegistryL10n.t("Deselect")],
    .taskSelectAll: ["activeTitle": RegistryL10n.t("Deselect All")],
    .taskDuplicate: ["pluralTitle": RegistryL10n.t("Duplicate Tasks")],
    .doToggleDetails: ["activeTitle": RegistryL10n.t("Hide Details")],
    .taskToggleComplete: ["shortTitle": RegistryL10n.t("Complete")],
    .taskCancel: ["pluralTitle": RegistryL10n.t("Cancel Tasks")],
    .taskToggleToday: ["addTitle": RegistryL10n.t("Move to Today"), "removeTitle": RegistryL10n.t("Remove from Today"), "shortTitle": RegistryL10n.t("Today")],
    .taskToggleStar: ["addTitle": RegistryL10n.t("Star"), "removeTitle": RegistryL10n.t("Unstar")],
    .taskAddReference: ["shortTitle": RegistryL10n.t("Add Reference")],
    .taskWhen: ["shortTitle": RegistryL10n.t("Schedule")],
    .taskReminder: ["addTitle": RegistryL10n.t("Add Reminder…")],
    .taskMove: ["pluralTitle": RegistryL10n.t("Move Tasks"), "shortTitle": RegistryL10n.t("Move")],
    .taskPauseResumeRepeat: ["activeTitle": RegistryL10n.t("Resume Repeat")],
    .taskDelete: ["pluralTitle": RegistryL10n.t("Delete Tasks")],
    .projectMove: ["shortTitle": RegistryL10n.t("Move")],
    .noticeToggleStep: ["activeTitle": RegistryL10n.t("Mark as Not Done")],
    .appQuickAdd: ["addTitle": RegistryL10n.t("Add")],
    .appQuickFind: ["desktopTitle": RegistryL10n.t("Command Bar…")],
    .appPauseAgents: ["activeTitle": RegistryL10n.t("Resume all agents")],
    .taskConversationStop: ["activeTitle": RegistryL10n.t("Resume")],
    .appToggleSidebar: ["addTitle": RegistryL10n.t("Show Sidebar"), "removeTitle": RegistryL10n.t("Hide Sidebar")],
  ]

  static let shortcuts: [RegistryActionID: RegistryShortcut] = [
    .taskEditDetails: RegistryShortcut(key: "r", modifiers: ["primary"], keycaps: ["⌘", "R"], excludePlatforms: []),
    .taskToggleInfo: RegistryShortcut(key: "i", modifiers: ["primary", "alt"], keycaps: ["⌥", "⌘", "I"], excludePlatforms: []),
    .taskCopy: RegistryShortcut(key: "c", modifiers: ["primary"], keycaps: ["⌘", "C"], excludePlatforms: []),
    .taskDuplicate: RegistryShortcut(key: "d", modifiers: ["primary"], keycaps: ["⌘", "D"], excludePlatforms: []),
    .taskDo: RegistryShortcut(key: "j", modifiers: ["primary"], keycaps: ["⌘", "J"], excludePlatforms: []),
    .doToggleDetails: RegistryShortcut(key: "j", modifiers: ["primary", "alt"], keycaps: ["⌥", "⌘", "J"], excludePlatforms: []),
    .taskToggleComplete: RegistryShortcut(key: "return", modifiers: ["primary"], keycaps: ["⌘", "↩"], excludePlatforms: []),
    .taskCancel: RegistryShortcut(key: "return", modifiers: ["primary", "alt"], keycaps: ["⌥", "⌘", "↩"], excludePlatforms: []),
    .taskToggleToday: RegistryShortcut(key: "t", modifiers: ["primary"], keycaps: ["⌘", "T"], excludePlatforms: []),
    .taskToggleStar: RegistryShortcut(key: "s", modifiers: ["primary", "alt"], keycaps: ["⌥", "⌘", "S"], excludePlatforms: []),
    .taskTags: RegistryShortcut(key: "t", modifiers: ["primary", "shift"], keycaps: ["⇧", "⌘", "T"], excludePlatforms: [], alternates: [RegistryShortcut(key: "t", modifiers: ["primary", "alt"], keycaps: ["⌥", "⌘", "T"], excludePlatforms: ["ios", "ipados", "macos", "android", "windows", "linux"])]),
    .taskAddChecklistItem: RegistryShortcut(key: "c", modifiers: ["primary", "shift"], keycaps: ["⇧", "⌘", "C"], excludePlatforms: []),
    .taskWhen: RegistryShortcut(key: "s", modifiers: ["primary"], keycaps: ["⌘", "S"], excludePlatforms: []),
    .taskDeadline: RegistryShortcut(key: "d", modifiers: ["primary", "shift"], keycaps: ["⇧", "⌘", "D"], excludePlatforms: []),
    .taskReminder: RegistryShortcut(key: "r", modifiers: ["primary", "alt"], keycaps: ["⌥", "⌘", "R"], excludePlatforms: []),
    .taskMove: RegistryShortcut(key: "m", modifiers: ["primary", "shift"], keycaps: ["⇧", "⌘", "M"], excludePlatforms: [], alternates: [RegistryShortcut(key: "m", modifiers: ["primary"], keycaps: ["⌘", "M"], excludePlatforms: [])]),
    .taskMoveSuggested: RegistryShortcut(key: "m", modifiers: ["primary", "alt"], keycaps: ["⌥", "⌘", "M"], excludePlatforms: []),
    .taskClearSchedule: RegistryShortcut(key: ".", modifiers: ["primary", "shift"], keycaps: ["⇧", "⌘", "."], excludePlatforms: []),
    .taskDelete: RegistryShortcut(key: "delete", modifiers: ["primary"], keycaps: ["⌘", "⌫"], excludePlatforms: []),
    .taskDeletePermanently: RegistryShortcut(key: "delete", modifiers: ["primary"], keycaps: ["⌘", "⌫"], excludePlatforms: []),
    .sectionRename: RegistryShortcut(key: "r", modifiers: ["primary"], keycaps: ["⌘", "R"], excludePlatforms: []),
    .noticeToggleStep: RegistryShortcut(key: "return", modifiers: ["primary"], keycaps: ["⌘", "↩"], excludePlatforms: []),
    .appNewTask: RegistryShortcut(key: "n", modifiers: ["primary"], keycaps: ["⌘", "N"], excludePlatforms: []),
    .appQuickAdd: RegistryShortcut(key: "i", modifiers: ["primary"], keycaps: ["⌘", "I"], excludePlatforms: []),
    .appQuickEntry: RegistryShortcut(key: "space", modifiers: ["ctrl", "alt"], keycaps: ["⌃", "⌥", "space"], excludePlatforms: []),
    .appQuickFind: RegistryShortcut(key: "k", modifiers: ["primary"], keycaps: ["⌘", "K"], excludePlatforms: [], alternates: [RegistryShortcut(key: "f", modifiers: ["primary", "shift"], keycaps: ["⇧", "⌘", "F"], excludePlatforms: [])]),
    .appGoBack: RegistryShortcut(key: "[", modifiers: ["primary"], keycaps: ["⌘", "["], excludePlatforms: []),
    .appGoForward: RegistryShortcut(key: "]", modifiers: ["primary"], keycaps: ["⌘", "]"], excludePlatforms: []),
    .appToggleSidebar: RegistryShortcut(key: "s", modifiers: ["ctrl", "primary"], keycaps: ["⌃", "⌘", "S"], excludePlatforms: ["ios", "ipados"]),
    .appSettings: RegistryShortcut(key: ",", modifiers: ["primary"], keycaps: ["⌘", ","], excludePlatforms: []),
    .appBetaFeedback: RegistryShortcut(key: "f", modifiers: ["primary", "alt"], keycaps: ["⌥", "⌘", "F"], excludePlatforms: []),
    .appKeyboardShortcuts: RegistryShortcut(key: "/", modifiers: ["primary", "shift"], keycaps: ["⇧", "⌘", "/"], excludePlatforms: []),
    .appTextSizeIncrease: RegistryShortcut(key: "+", modifiers: ["primary"], keycaps: ["⌘", "+"], excludePlatforms: []),
    .appTextSizeDecrease: RegistryShortcut(key: "-", modifiers: ["primary"], keycaps: ["⌘", "-"], excludePlatforms: []),
    .appTextSizeReset: RegistryShortcut(key: "0", modifiers: ["primary"], keycaps: ["⌘", "0"], excludePlatforms: []),
  ]

  /// The task attribute whose picker an action opens (`opensAttribute`, ADR 0029).
  /// Every entry point for an attribute (pill, page row, context menu, menu bar,
  /// shortcut) runs this action, so all of them open the same picker.
  static let opensAttribute: [RegistryActionID: RegistryTaskAttributeID] = [
    .taskTags: .tags,
    .taskWhen: .when,
    .taskDeadline: .deadline,
    .taskReminder: .reminder,
    .taskMove: .list,
    .taskRepeat: .repeat,
  ]
  /// The action that opens the picker for `attributeId`, or nil for an attribute with no picker.
  static func action(opening attributeId: RegistryTaskAttributeID) -> RegistryActionID? {
    opensAttribute.first(where: { $0.value == attributeId })?.key
  }

  /// Actions whose `role` is `destructive` (red in menus).
  static let destructive: Set<RegistryActionID> = [
    .taskReferenceRemove,
    .taskDeleteChecklistItem,
    .taskDelete,
    .taskDeletePermanently,
    .taskEmptyTrash,
    .areaDelete,
    .projectDelete,
    .loggedClear,
    .sectionDelete,
    .taskConversationStop,
    .accountSignOut,
  ]

  static let availability: [RegistryActionID: RegistryActionAvailability] = [
    .taskEditDetails: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.today"),
    .taskOpen: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "task.page"),
    .taskShare: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "task.share"),
    .taskAcceptReview: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.review"),
    .taskSendBackReview: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.review"),
    .taskToggleInfo: RegistryActionAvailability(selection: "any", platforms: ["ipados", "macos", "web", "windows", "linux"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.page"),
    .taskCopy: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.today"),
    .taskSelect: RegistryActionAvailability(selection: "single", platforms: ["ios", "ipados", "android"], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "edit.multi-select"),
    .taskSelectAll: RegistryActionAvailability(selection: "any", platforms: ["ios", "ipados", "android"], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "edit.multi-select"),
    .taskDuplicate: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.today"),
    .taskDo: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [.recentlyDeleted, .logbook], onlyDestinations: [], requiresRecurrence: false, featureId: "task.do"),
    .doDone: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.do"),
    .doStop: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.do"),
    .doLater: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.do"),
    .doHere: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.do"),
    .doShowList: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.do"),
    .doToggleDetails: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.do"),
    .doConfirm: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.do"),
    .doAddAndDo: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.do"),
    .taskToggleComplete: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.today"),
    .taskCancel: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.today"),
    .taskTomorrow: RegistryActionAvailability(selection: "single", platforms: ["watchos"], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "task.when-deadline"),
    .taskToggleToday: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.today"),
    .taskToggleStar: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.starred"),
    .taskTags: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "task.tags"),
    .taskAddChecklistItem: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "task.checklists"),
    .taskAddReference: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "task.references"),
    .taskReferenceOpen: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.references"),
    .taskReferenceCopyLink: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.references"),
    .taskReferenceRemove: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.references"),
    .taskDetailSave: RegistryActionAvailability(selection: "none", platforms: ["android"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.notes"),
    .taskToggleChecklistItem: RegistryActionAvailability(selection: "single", platforms: ["android"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.checklists"),
    .taskDeleteChecklistItem: RegistryActionAvailability(selection: "single", platforms: ["android"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "task.checklists"),
    .taskWhen: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "task.when-deadline"),
    .taskWaitingOn: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "review.waiting"),
    .taskGotItBack: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "review.waiting"),
    .taskBringBack: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [], onlyDestinations: [.review], requiresRecurrence: false, featureId: "review.tracked"),
    .taskDeadline: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "task.when-deadline"),
    .taskReminder: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "task.alerts"),
    .taskMove: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "places.projects"),
    .taskMoveSuggested: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [.logbook, .recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "edit.filing-suggestion"),
    .taskClearSchedule: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "task.when-deadline"),
    .taskRepeat: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "task.repeat"),
    .taskPauseResumeRepeat: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: true, featureId: "task.repeat"),
    .taskCreateNextCopy: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: true, featureId: "task.repeat"),
    .taskDelete: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [.recentlyDeleted], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.recently-deleted"),
    .taskRestore: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [], onlyDestinations: [.recentlyDeleted], requiresRecurrence: false, featureId: "lists.recently-deleted"),
    .taskDeletePermanently: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [], onlyDestinations: [.recentlyDeleted], requiresRecurrence: false, featureId: "lists.recently-deleted"),
    .taskEmptyTrash: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [.recentlyDeleted], requiresRecurrence: false, featureId: "lists.recently-deleted"),
    .taskKeepFaded: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [], onlyDestinations: [.faded, .review], requiresRecurrence: false, featureId: "fade.sweep"),
    .taskLetGoFaded: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [], onlyDestinations: [.faded, .review], requiresRecurrence: false, featureId: "fade.sweep"),
    .placeSaveNotes: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.projects"),
    .areaNewProject: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.projects"),
    .areaRename: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.areas"),
    .areaChangeEmoji: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.areas"),
    .areaMoveUp: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.areas"),
    .areaMoveDown: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.areas"),
    .areaDelete: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.areas"),
    .projectRename: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.projects"),
    .projectMoveUp: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.projects"),
    .projectMoveDown: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.projects"),
    .projectMove: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.projects"),
    .projectUseAsChecklist: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.projects"),
    .projectMarkDone: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.projects"),
    .projectCancel: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.projects"),
    .projectDelete: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.projects"),
    .projectShare: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "sharing.projects"),
    .loggedClear: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.logbook"),
    .sidebarNewArea: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.areas"),
    .sidebarJoinShared: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "sharing.projects"),
    .sidebarNewProject: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.projects"),
    .sectionNew: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.sections"),
    .sectionNewTask: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.sections"),
    .sectionRename: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.sections"),
    .sectionDelete: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "places.sections"),
    .noticeOpenStep: RegistryActionAvailability(selection: "single", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.today"),
    .noticeToggleStep: RegistryActionAvailability(selection: "any", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.today"),
    .noticeHideGetStarted: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.today"),
    .appNewTask: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "lists.today"),
    .appQuickAdd: RegistryActionAvailability(selection: "none", platforms: ["ios", "ipados", "web", "android"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "capture.quick-add"),
    .appShareCaptureAdd: RegistryActionAvailability(selection: "none", platforms: ["android"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "capture.share-target"),
    .appQuickEntry: RegistryActionAvailability(selection: "none", platforms: ["macos", "windows", "linux"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "capture.quick-entry"),
    .appQuickFind: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "find.quick-find"),
    .appGoBack: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "mac.keyboard"),
    .appGoForward: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "mac.keyboard"),
    .appPauseAgents: RegistryActionAvailability(selection: "none", platforms: ["android"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "agents.stop-pause"),
    .taskConversationStop: RegistryActionAvailability(selection: "single", platforms: ["android"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "agents.stop-pause"),
    .taskConversationOther: RegistryActionAvailability(selection: "single", platforms: ["android"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "ai.discuss"),
    .taskConversationSend: RegistryActionAvailability(selection: "single", platforms: ["android"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "ai.discuss"),
    .taskConversationReply: RegistryActionAvailability(selection: "single", platforms: ["android"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "ai.discuss"),
    .appToggleSidebar: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "mac.keyboard"),
    .appSettings: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "settings.display"),
    .appUndo: RegistryActionAvailability(selection: "none", platforms: ["android"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "edit.undo"),
    .accountSignOut: RegistryActionAvailability(selection: "none", platforms: ["android", "windows", "linux"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "sync.backend"),
    .settingsSave: RegistryActionAvailability(selection: "none", platforms: ["android"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "settings.display"),
    .appHelp: RegistryActionAvailability(selection: "none", platforms: ["macos", "ipados", "web", "windows", "linux"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "settings.display"),
    .appContactSupport: RegistryActionAvailability(selection: "none", platforms: ["macos", "ipados", "web", "windows", "linux"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "support.contact"),
    .appBetaFeedback: RegistryActionAvailability(selection: "none", platforms: ["macos", "ipados", "web", "windows", "linux"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "support.contact"),
    .appKeyboardShortcuts: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "mac.keyboard"),
    .appTextSizeIncrease: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "settings.display"),
    .appTextSizeDecrease: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "settings.display"),
    .appTextSizeReset: RegistryActionAvailability(selection: "none", platforms: [], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "settings.display"),
    .appSeptenaWindow: RegistryActionAvailability(selection: "none", platforms: ["macos"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "mac.keyboard"),
    .appClassicWindow: RegistryActionAvailability(selection: "none", platforms: ["macos"], excludeDestinations: [], onlyDestinations: [], requiresRecurrence: false, featureId: "mac.keyboard"),
  ]

  /// Task-row swipe slots (`swipeActions`, ADR 0083). The first action of
  /// each edge is the full swipe from that edge.
  static let swipeLeading: [RegistryActionID] = [.taskSelect]
  static let swipeTrailing: [RegistryActionID] = [.taskDelete]
  /// The watch's swipe slots (`swipeActions.watch`): rows on Today, and rows
  /// on every other list.
  static let watchSwipeTodayLeading: [RegistryActionID] = [.taskToggleComplete]
  static let watchSwipeTodayTrailing: [RegistryActionID] = [.taskTomorrow, .taskToggleToday]
  static let watchSwipeListLeading: [RegistryActionID] = [.taskToggleComplete]
  static let watchSwipeListTrailing: [RegistryActionID] = [.taskToggleToday]

  static let contextMenus: [RegistryContextMenuID: [RegistryMenuItem]] = [
    .taskRow: [
      RegistryMenuItem(kind: "action", id: "task.acceptReview", actionId: .taskAcceptReview, title: RegistryL10n.t("Accept"), sfSymbol: "checkmark.seal", items: []),
      RegistryMenuItem(kind: "action", id: "task.sendBackReview", actionId: .taskSendBackReview, title: RegistryL10n.t("Send Back…"), sfSymbol: "arrowshape.turn.up.backward", items: []),
      RegistryMenuItem(kind: "action", id: "task.gotItBack", actionId: .taskGotItBack, title: RegistryL10n.t("Got It Back"), sfSymbol: "arrow.uturn.backward.circle", items: []),
      RegistryMenuItem(kind: "slot", id: "reviewActions", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "slot", id: "filingSuggestion", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "divider", id: "divider.5", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.do", actionId: .taskDo, title: RegistryL10n.t("Do"), sfSymbol: "play.circle", items: []),
      RegistryMenuItem(kind: "action", id: "task.when", actionId: .taskWhen, title: RegistryL10n.t("When…"), sfSymbol: "calendar", items: []),
      RegistryMenuItem(kind: "submenu", id: "move", actionId: nil, title: RegistryL10n.t("Move"), sfSymbol: "folder", items: [RegistryMenuItem(kind: "action", id: "task.move", actionId: .taskMove, title: RegistryL10n.t("Move…"), sfSymbol: "folder", items: []), RegistryMenuItem(kind: "divider", id: "divider.1", actionId: nil, title: nil, sfSymbol: nil, items: []), RegistryMenuItem(kind: "slot", id: "sectionDestinations", actionId: nil, title: nil, sfSymbol: nil, items: []), RegistryMenuItem(kind: "divider", id: "divider.3", actionId: nil, title: nil, sfSymbol: nil, items: []), RegistryMenuItem(kind: "slot", id: "moveDestinations", actionId: nil, title: nil, sfSymbol: nil, items: [])]),
      RegistryMenuItem(kind: "submenu", id: "assign", actionId: nil, title: RegistryL10n.t("Assign To"), sfSymbol: "person", items: [RegistryMenuItem(kind: "slot", id: "assignees", actionId: nil, title: nil, sfSymbol: nil, items: [])]),
      RegistryMenuItem(kind: "submenu", id: "set", actionId: nil, title: RegistryL10n.t("Set"), sfSymbol: "info.circle", items: [RegistryMenuItem(kind: "action", id: "task.deadline", actionId: .taskDeadline, title: RegistryL10n.t("Deadline…"), sfSymbol: "flag", items: []), RegistryMenuItem(kind: "action", id: "task.reminder", actionId: .taskReminder, title: RegistryL10n.t("Reminder…"), sfSymbol: "bell", items: []), RegistryMenuItem(kind: "action", id: "task.repeat", actionId: .taskRepeat, title: RegistryL10n.t("Repeat…"), sfSymbol: "arrow.clockwise", items: []), RegistryMenuItem(kind: "action", id: "task.tags", actionId: .taskTags, title: RegistryL10n.t("Tags…"), sfSymbol: "tag", items: []), RegistryMenuItem(kind: "action", id: "task.toggleStar", actionId: .taskToggleStar, title: RegistryL10n.t("Toggle Star"), sfSymbol: "star", items: [])]),
      RegistryMenuItem(kind: "divider", id: "divider.11", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.open", actionId: .taskOpen, title: RegistryL10n.t("Open"), sfSymbol: "arrow.up.left.and.arrow.down.right", items: []),
      RegistryMenuItem(kind: "submenu", id: "more", actionId: nil, title: RegistryL10n.t("More"), sfSymbol: "ellipsis", items: [RegistryMenuItem(kind: "action", id: "task.addReference", actionId: .taskAddReference, title: RegistryL10n.t("Add Reference…"), sfSymbol: "link.badge.plus", items: []), RegistryMenuItem(kind: "action", id: "task.duplicate", actionId: .taskDuplicate, title: RegistryL10n.t("Duplicate"), sfSymbol: "plus.square.on.square", items: []), RegistryMenuItem(kind: "action", id: "task.share", actionId: .taskShare, title: RegistryL10n.t("Share…"), sfSymbol: "square.and.arrow.up", items: []), RegistryMenuItem(kind: "action", id: "task.select", actionId: .taskSelect, title: RegistryL10n.t("Select"), sfSymbol: "checklist", items: [])]),
      RegistryMenuItem(kind: "divider", id: "divider.14", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.toggleComplete", actionId: .taskToggleComplete, title: RegistryL10n.t("Mark as Complete"), sfSymbol: "checkmark.circle", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.16", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.delete", actionId: .taskDelete, title: RegistryL10n.t("Delete"), sfSymbol: "trash", items: []),
    ],
    .taskEditorMore: [
      RegistryMenuItem(kind: "action", id: "task.move", actionId: .taskMove, title: RegistryL10n.t("Move…"), sfSymbol: "folder", items: []),
      RegistryMenuItem(kind: "action", id: "task.waitingOn", actionId: .taskWaitingOn, title: RegistryL10n.t("Waiting On…"), sfSymbol: "hourglass", items: []),
      RegistryMenuItem(kind: "submenu", id: "assign", actionId: nil, title: RegistryL10n.t("Assign To"), sfSymbol: "person", items: [RegistryMenuItem(kind: "slot", id: "assignees", actionId: nil, title: nil, sfSymbol: nil, items: [])]),
      RegistryMenuItem(kind: "submenu", id: "set", actionId: nil, title: RegistryL10n.t("Set"), sfSymbol: "info.circle", items: [RegistryMenuItem(kind: "action", id: "task.deadline", actionId: .taskDeadline, title: RegistryL10n.t("Deadline…"), sfSymbol: "flag", items: []), RegistryMenuItem(kind: "action", id: "task.reminder", actionId: .taskReminder, title: RegistryL10n.t("Reminder…"), sfSymbol: "bell", items: []), RegistryMenuItem(kind: "action", id: "task.repeat", actionId: .taskRepeat, title: RegistryL10n.t("Repeat…"), sfSymbol: "arrow.clockwise", items: []), RegistryMenuItem(kind: "action", id: "task.tags", actionId: .taskTags, title: RegistryL10n.t("Tags…"), sfSymbol: "tag", items: []), RegistryMenuItem(kind: "action", id: "task.toggleStar", actionId: .taskToggleStar, title: RegistryL10n.t("Toggle Star"), sfSymbol: "star", items: [])]),
      RegistryMenuItem(kind: "divider", id: "divider.4", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.open", actionId: .taskOpen, title: RegistryL10n.t("Open"), sfSymbol: "arrow.up.left.and.arrow.down.right", items: []),
      RegistryMenuItem(kind: "submenu", id: "more", actionId: nil, title: RegistryL10n.t("More"), sfSymbol: "ellipsis", items: [RegistryMenuItem(kind: "slot", id: "editorAttributes", actionId: nil, title: nil, sfSymbol: nil, items: []), RegistryMenuItem(kind: "divider", id: "divider.1", actionId: nil, title: nil, sfSymbol: nil, items: []), RegistryMenuItem(kind: "action", id: "task.addReference", actionId: .taskAddReference, title: RegistryL10n.t("Add Reference…"), sfSymbol: "link.badge.plus", items: []), RegistryMenuItem(kind: "action", id: "task.duplicate", actionId: .taskDuplicate, title: RegistryL10n.t("Duplicate"), sfSymbol: "plus.square.on.square", items: []), RegistryMenuItem(kind: "action", id: "task.share", actionId: .taskShare, title: RegistryL10n.t("Share…"), sfSymbol: "square.and.arrow.up", items: []), RegistryMenuItem(kind: "action", id: "task.select", actionId: .taskSelect, title: RegistryL10n.t("Select"), sfSymbol: "checklist", items: [])]),
      RegistryMenuItem(kind: "divider", id: "divider.7", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.cancel", actionId: .taskCancel, title: RegistryL10n.t("Cancel Task"), sfSymbol: "xmark.circle", items: []),
      RegistryMenuItem(kind: "action", id: "task.delete", actionId: .taskDelete, title: RegistryL10n.t("Delete"), sfSymbol: "trash", items: []),
    ],
    .taskReference: [
      RegistryMenuItem(kind: "action", id: "task.reference.open", actionId: .taskReferenceOpen, title: RegistryL10n.t("Open"), sfSymbol: "arrow.up.left.and.arrow.down.right", items: []),
      RegistryMenuItem(kind: "action", id: "task.reference.copyLink", actionId: .taskReferenceCopyLink, title: RegistryL10n.t("Copy Link"), sfSymbol: "doc.on.doc", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.2", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.reference.remove", actionId: .taskReferenceRemove, title: RegistryL10n.t("Remove"), sfSymbol: "trash", items: []),
    ],
    .taskRecentlyDeleted: [
      RegistryMenuItem(kind: "action", id: "task.restore", actionId: .taskRestore, title: RegistryL10n.t("Restore"), sfSymbol: "arrow.uturn.backward", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.1", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.deletePermanently", actionId: .taskDeletePermanently, title: RegistryL10n.t("Delete Permanently"), sfSymbol: "trash", items: []),
    ],
    .taskFaded: [
      RegistryMenuItem(kind: "action", id: "task.keepFaded", actionId: .taskKeepFaded, title: RegistryL10n.t("Keep"), sfSymbol: "arrow.uturn.backward", items: []),
      RegistryMenuItem(kind: "action", id: "task.letGoFaded", actionId: .taskLetGoFaded, title: RegistryL10n.t("Let Go"), sfSymbol: "wind", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.2", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.delete", actionId: .taskDelete, title: RegistryL10n.t("Delete"), sfSymbol: "trash", items: []),
    ],
    .taskTracked: [
      RegistryMenuItem(kind: "action", id: "task.bringBack", actionId: .taskBringBack, title: RegistryL10n.t("Bring Back"), sfSymbol: "arrow.uturn.backward", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.1", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.toggleComplete", actionId: .taskToggleComplete, title: RegistryL10n.t("Mark as Complete"), sfSymbol: "checkmark.circle", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.3", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.delete", actionId: .taskDelete, title: RegistryL10n.t("Delete"), sfSymbol: "trash", items: []),
    ],
    .sidebarArea: [
      RegistryMenuItem(kind: "action", id: "area.newProject", actionId: .areaNewProject, title: RegistryL10n.t("New Project in Area"), sfSymbol: "plus", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.1", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "area.rename", actionId: .areaRename, title: RegistryL10n.t("Rename"), sfSymbol: "pencil", items: []),
      RegistryMenuItem(kind: "action", id: "area.changeEmoji", actionId: .areaChangeEmoji, title: RegistryL10n.t("Change Emoji…"), sfSymbol: "face.smiling", items: []),
      RegistryMenuItem(kind: "submenu", id: "move", actionId: nil, title: RegistryL10n.t("Move"), sfSymbol: "folder", items: [RegistryMenuItem(kind: "action", id: "area.moveUp", actionId: .areaMoveUp, title: RegistryL10n.t("Move Up"), sfSymbol: "chevron.up", items: []), RegistryMenuItem(kind: "action", id: "area.moveDown", actionId: .areaMoveDown, title: RegistryL10n.t("Move Down"), sfSymbol: "chevron.down", items: [])]),
      RegistryMenuItem(kind: "divider", id: "divider.5", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "area.delete", actionId: .areaDelete, title: RegistryL10n.t("Delete Area"), sfSymbol: "trash", items: []),
    ],
    .sidebarProject: [
      RegistryMenuItem(kind: "action", id: "project.rename", actionId: .projectRename, title: RegistryL10n.t("Rename"), sfSymbol: "pencil", items: []),
      RegistryMenuItem(kind: "submenu", id: "move", actionId: nil, title: RegistryL10n.t("Move"), sfSymbol: "folder", items: [RegistryMenuItem(kind: "action", id: "project.moveUp", actionId: .projectMoveUp, title: RegistryL10n.t("Move Up"), sfSymbol: "chevron.up", items: []), RegistryMenuItem(kind: "action", id: "project.moveDown", actionId: .projectMoveDown, title: RegistryL10n.t("Move Down"), sfSymbol: "chevron.down", items: []), RegistryMenuItem(kind: "divider", id: "divider.2", actionId: nil, title: nil, sfSymbol: nil, items: []), RegistryMenuItem(kind: "action", id: "project.move", actionId: .projectMove, title: RegistryL10n.t("Move…"), sfSymbol: "folder", items: [])]),
      RegistryMenuItem(kind: "action", id: "project.share", actionId: .projectShare, title: RegistryL10n.t("Share Project…"), sfSymbol: "person.crop.circle.badge.plus", items: []),
      RegistryMenuItem(kind: "action", id: "project.useAsChecklist", actionId: .projectUseAsChecklist, title: RegistryL10n.t("Use as Checklist"), sfSymbol: "checklist", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.4", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "project.markDone", actionId: .projectMarkDone, title: RegistryL10n.t("Mark Done"), sfSymbol: "checkmark.circle", items: []),
      RegistryMenuItem(kind: "action", id: "project.cancel", actionId: .projectCancel, title: RegistryL10n.t("Cancel Project"), sfSymbol: "xmark.circle", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.7", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "project.delete", actionId: .projectDelete, title: RegistryL10n.t("Delete Project"), sfSymbol: "trash", items: []),
    ],
    .sidebarEmpty: [
      RegistryMenuItem(kind: "action", id: "sidebar.newArea", actionId: .sidebarNewArea, title: RegistryL10n.t("New Area"), sfSymbol: "plus", items: []),
      RegistryMenuItem(kind: "action", id: "sidebar.newProject", actionId: .sidebarNewProject, title: RegistryL10n.t("New Project"), sfSymbol: "plus", items: []),
      RegistryMenuItem(kind: "action", id: "sidebar.joinShared", actionId: .sidebarJoinShared, title: RegistryL10n.t("Join a Shared Project…"), sfSymbol: "person.crop.circle.badge.plus", items: []),
    ],
    .projectHeading: [
      RegistryMenuItem(kind: "action", id: "section.rename", actionId: .sectionRename, title: RegistryL10n.t("Rename"), sfSymbol: "pencil", items: []),
      RegistryMenuItem(kind: "action", id: "section.newTask", actionId: .sectionNewTask, title: RegistryL10n.t("New Task in Section"), sfSymbol: "plus", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.2", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "section.delete", actionId: .sectionDelete, title: RegistryL10n.t("Delete Section"), sfSymbol: "trash", items: []),
    ],
    .projectBlankSpace: [
      RegistryMenuItem(kind: "action", id: "section.new", actionId: .sectionNew, title: RegistryL10n.t("New Section"), sfSymbol: "plus", items: []),
    ],
    .scopeLoggedFooter: [
      RegistryMenuItem(kind: "action", id: "logged.clear", actionId: .loggedClear, title: RegistryL10n.t("Clear Logged…"), sfSymbol: "trash", items: []),
    ],
    .noticeGetStartedStep: [
      RegistryMenuItem(kind: "action", id: "notice.openStep", actionId: .noticeOpenStep, title: RegistryL10n.t("Open"), sfSymbol: "info.circle", items: []),
      RegistryMenuItem(kind: "action", id: "notice.toggleStep", actionId: .noticeToggleStep, title: RegistryL10n.t("Mark as Done"), sfSymbol: "checkmark.circle", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.2", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "notice.hideGetStarted", actionId: .noticeHideGetStarted, title: RegistryL10n.t("Hide Get Started"), sfSymbol: "xmark.circle", items: []),
    ],
  ]

  static let menuBar: [RegistryMenu] = [
    RegistryMenu(id: .app, title: RegistryL10n.t("Septena"), system: "app", items: [
      RegistryMenuItem(kind: "action", id: "app.settings", actionId: .appSettings, title: RegistryL10n.t("Settings…"), sfSymbol: "checklist", items: []),
    ]),
    RegistryMenu(id: .file, title: RegistryL10n.t("File"), system: "file", items: [
      RegistryMenuItem(kind: "action", id: "app.newTask", actionId: .appNewTask, title: RegistryL10n.t("New Task"), sfSymbol: "plus", items: []),
      RegistryMenuItem(kind: "action", id: "app.quickAdd", actionId: .appQuickAdd, title: RegistryL10n.t("Quick Add…"), sfSymbol: "plus", items: []),
    ]),
    RegistryMenu(id: .view, title: RegistryL10n.t("View"), system: "view", items: [
      RegistryMenuItem(kind: "action", id: "app.toggleSidebar", actionId: .appToggleSidebar, title: RegistryL10n.t("Show / Hide Sidebar"), sfSymbol: "sidebar.leading", items: []),
      RegistryMenuItem(kind: "action", id: "task.toggleInfo", actionId: .taskToggleInfo, title: RegistryL10n.t("Show Info"), sfSymbol: "info.circle", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.2", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "submenu", id: "sortBy", actionId: nil, title: RegistryL10n.t("Sort By"), sfSymbol: "arrow.up.arrow.down", items: [RegistryMenuItem(kind: "slot", id: "listSortOptions", actionId: nil, title: nil, sfSymbol: nil, items: [])]),
      RegistryMenuItem(kind: "divider", id: "divider.4", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "submenu", id: "textSize", actionId: nil, title: RegistryL10n.t("Text Size"), sfSymbol: "textformat.size", items: [RegistryMenuItem(kind: "slot", id: "textSizeSteps", actionId: nil, title: nil, sfSymbol: nil, items: []), RegistryMenuItem(kind: "divider", id: "divider.1", actionId: nil, title: nil, sfSymbol: nil, items: []), RegistryMenuItem(kind: "action", id: "app.textSizeIncrease", actionId: .appTextSizeIncrease, title: RegistryL10n.t("Increase Text Size"), sfSymbol: "textformat.size", items: []), RegistryMenuItem(kind: "action", id: "app.textSizeDecrease", actionId: .appTextSizeDecrease, title: RegistryL10n.t("Decrease Text Size"), sfSymbol: "textformat.size", items: []), RegistryMenuItem(kind: "action", id: "app.textSizeReset", actionId: .appTextSizeReset, title: RegistryL10n.t("Reset Text Size"), sfSymbol: "textformat.size", items: [])]),
    ]),
    RegistryMenu(id: .go, title: RegistryL10n.t("Go"), system: nil, items: [
      RegistryMenuItem(kind: "action", id: "app.goBack", actionId: .appGoBack, title: RegistryL10n.t("Back"), sfSymbol: "chevron.backward", items: []),
      RegistryMenuItem(kind: "action", id: "app.goForward", actionId: .appGoForward, title: RegistryL10n.t("Forward"), sfSymbol: "chevron.forward", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.2", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "slot", id: "smartLists", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "divider", id: "divider.4", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "app.quickFind", actionId: .appQuickFind, title: RegistryL10n.t("Quick Find…"), sfSymbol: "magnifyingglass", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.6", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "app.septenaWindow", actionId: .appSeptenaWindow, title: RegistryL10n.t("Septena Window"), sfSymbol: "macwindow", items: []),
      RegistryMenuItem(kind: "action", id: "app.classicWindow", actionId: .appClassicWindow, title: RegistryL10n.t("Classic Window"), sfSymbol: "macwindow", items: []),
      RegistryMenuItem(kind: "action", id: "app.quickEntry", actionId: .appQuickEntry, title: RegistryL10n.t("Quick Entry"), sfSymbol: "plus", items: []),
    ]),
    RegistryMenu(id: .task, title: RegistryL10n.t("Task"), system: nil, items: [
      RegistryMenuItem(kind: "action", id: "sidebar.newProject", actionId: .sidebarNewProject, title: RegistryL10n.t("New Project"), sfSymbol: "plus", items: []),
      RegistryMenuItem(kind: "action", id: "sidebar.joinShared", actionId: .sidebarJoinShared, title: RegistryL10n.t("Join a Shared Project…"), sfSymbol: "person.crop.circle.badge.plus", items: []),
      RegistryMenuItem(kind: "action", id: "sidebar.newArea", actionId: .sidebarNewArea, title: RegistryL10n.t("New Area"), sfSymbol: "plus", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.3", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.do", actionId: .taskDo, title: RegistryL10n.t("Do"), sfSymbol: "play.circle", items: []),
      RegistryMenuItem(kind: "action", id: "task.toggleToday", actionId: .taskToggleToday, title: RegistryL10n.t("Toggle Today"), sfSymbol: "sun.max.fill", items: []),
      RegistryMenuItem(kind: "action", id: "task.when", actionId: .taskWhen, title: RegistryL10n.t("When…"), sfSymbol: "calendar", items: []),
      RegistryMenuItem(kind: "action", id: "task.clearSchedule", actionId: .taskClearSchedule, title: RegistryL10n.t("Clear When"), sfSymbol: "calendar.badge.minus", items: []),
      RegistryMenuItem(kind: "action", id: "task.repeat", actionId: .taskRepeat, title: RegistryL10n.t("Repeat…"), sfSymbol: "arrow.clockwise", items: []),
      RegistryMenuItem(kind: "action", id: "task.createNextCopy", actionId: .taskCreateNextCopy, title: RegistryL10n.t("Create Next Copy"), sfSymbol: "plus.circle", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.10", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.move", actionId: .taskMove, title: RegistryL10n.t("Move…"), sfSymbol: "folder", items: []),
      RegistryMenuItem(kind: "action", id: "task.tags", actionId: .taskTags, title: RegistryL10n.t("Tags…"), sfSymbol: "tag", items: []),
      RegistryMenuItem(kind: "action", id: "task.deadline", actionId: .taskDeadline, title: RegistryL10n.t("Deadline…"), sfSymbol: "flag", items: []),
      RegistryMenuItem(kind: "action", id: "task.reminder", actionId: .taskReminder, title: RegistryL10n.t("Reminder…"), sfSymbol: "bell", items: []),
      RegistryMenuItem(kind: "action", id: "task.waitingOn", actionId: .taskWaitingOn, title: RegistryL10n.t("Waiting On…"), sfSymbol: "hourglass", items: []),
      RegistryMenuItem(kind: "action", id: "task.gotItBack", actionId: .taskGotItBack, title: RegistryL10n.t("Got It Back"), sfSymbol: "arrow.uturn.backward.circle", items: []),
      RegistryMenuItem(kind: "action", id: "task.toggleStar", actionId: .taskToggleStar, title: RegistryL10n.t("Toggle Star"), sfSymbol: "star", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.18", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.editDetails", actionId: .taskEditDetails, title: RegistryL10n.t("Rename"), sfSymbol: "info.circle", items: []),
      RegistryMenuItem(kind: "action", id: "task.duplicate", actionId: .taskDuplicate, title: RegistryL10n.t("Duplicate"), sfSymbol: "plus.square.on.square", items: []),
      RegistryMenuItem(kind: "action", id: "task.addChecklistItem", actionId: .taskAddChecklistItem, title: RegistryL10n.t("Add Checklist Item"), sfSymbol: "checklist", items: []),
      RegistryMenuItem(kind: "action", id: "task.addReference", actionId: .taskAddReference, title: RegistryL10n.t("Add Reference…"), sfSymbol: "link.badge.plus", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.23", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.toggleComplete", actionId: .taskToggleComplete, title: RegistryL10n.t("Mark as Complete"), sfSymbol: "checkmark.circle", items: []),
      RegistryMenuItem(kind: "action", id: "task.cancel", actionId: .taskCancel, title: RegistryL10n.t("Cancel Task"), sfSymbol: "xmark.circle", items: []),
      RegistryMenuItem(kind: "divider", id: "divider.26", actionId: nil, title: nil, sfSymbol: nil, items: []),
      RegistryMenuItem(kind: "action", id: "task.delete", actionId: .taskDelete, title: RegistryL10n.t("Delete"), sfSymbol: "trash", items: []),
    ]),
    RegistryMenu(id: .help, title: RegistryL10n.t("Help"), system: "help", items: [
      RegistryMenuItem(kind: "action", id: "app.help", actionId: .appHelp, title: RegistryL10n.t("Septena Help"), sfSymbol: "questionmark.circle", items: []),
      RegistryMenuItem(kind: "action", id: "app.contactSupport", actionId: .appContactSupport, title: RegistryL10n.t("Contact Support…"), sfSymbol: "paperplane", items: []),
      RegistryMenuItem(kind: "action", id: "app.betaFeedback", actionId: .appBetaFeedback, title: RegistryL10n.t("Send Beta Feedback…"), sfSymbol: "paperplane", items: []),
      RegistryMenuItem(kind: "action", id: "app.keyboardShortcuts", actionId: .appKeyboardShortcuts, title: RegistryL10n.t("Keyboard Shortcuts"), sfSymbol: "info.circle", items: []),
    ]),
  ]

  static let shortcutsGeneralTitle: String = RegistryL10n.t("General")
  static let shortcutsGeneral: [RegistryShortcutEntry] = [
    RegistryShortcutEntry(id: "app.newTask", actionId: .appNewTask, label: RegistryL10n.t("New Task"), keycaps: ["⌘", "N"], excludePlatforms: []),
    RegistryShortcutEntry(id: "app.quickAdd", actionId: .appQuickAdd, label: RegistryL10n.t("Quick Add…"), keycaps: ["⌘", "I"], excludePlatforms: []),
    RegistryShortcutEntry(id: "app.quickFind", actionId: .appQuickFind, label: RegistryL10n.t("Quick Find…"), keycaps: ["⌘", "K"], excludePlatforms: []),
    RegistryShortcutEntry(id: "app.quickFind.alt0", actionId: .appQuickFind, label: RegistryL10n.t("Quick Find…"), keycaps: ["⇧", "⌘", "F"], excludePlatforms: []),
    RegistryShortcutEntry(id: "app.goBack", actionId: .appGoBack, label: RegistryL10n.t("Back"), keycaps: ["⌘", "["], excludePlatforms: []),
    RegistryShortcutEntry(id: "app.goForward", actionId: .appGoForward, label: RegistryL10n.t("Forward"), keycaps: ["⌘", "]"], excludePlatforms: []),
    RegistryShortcutEntry(id: "app.toggleSidebar", actionId: .appToggleSidebar, label: RegistryL10n.t("Show / Hide Sidebar"), keycaps: ["⌃", "⌘", "S"], excludePlatforms: ["ios", "ipados"]),
    RegistryShortcutEntry(id: "app.settings", actionId: .appSettings, label: RegistryL10n.t("Settings…"), keycaps: ["⌘", ","], excludePlatforms: []),
    RegistryShortcutEntry(id: "app.keyboardShortcuts", actionId: .appKeyboardShortcuts, label: RegistryL10n.t("Keyboard Shortcuts"), keycaps: ["⇧", "⌘", "/"], excludePlatforms: []),
  ]
  static let shortcutsTaskListTitle: String = RegistryL10n.t("Task list")
  static let shortcutsTaskList: [RegistryShortcutEntry] = [
    RegistryShortcutEntry(id: "task.editDetails", actionId: .taskEditDetails, label: RegistryL10n.t("Edit Details…"), keycaps: ["⌘", "R"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.do", actionId: .taskDo, label: RegistryL10n.t("Do"), keycaps: ["⌘", "J"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.toggleInfo", actionId: .taskToggleInfo, label: RegistryL10n.t("Show Info"), keycaps: ["⌥", "⌘", "I"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.copy", actionId: .taskCopy, label: RegistryL10n.t("Copy"), keycaps: ["⌘", "C"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.duplicate", actionId: .taskDuplicate, label: RegistryL10n.t("Duplicate"), keycaps: ["⌘", "D"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.toggleComplete", actionId: .taskToggleComplete, label: RegistryL10n.t("Mark as Complete"), keycaps: ["⌘", "↩"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.cancel", actionId: .taskCancel, label: RegistryL10n.t("Cancel Task"), keycaps: ["⌥", "⌘", "↩"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.toggleToday", actionId: .taskToggleToday, label: RegistryL10n.t("Toggle Today"), keycaps: ["⌘", "T"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.toggleStar", actionId: .taskToggleStar, label: RegistryL10n.t("Toggle Star"), keycaps: ["⌥", "⌘", "S"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.tags", actionId: .taskTags, label: RegistryL10n.t("Tags…"), keycaps: ["⇧", "⌘", "T"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.tags.alt0", actionId: .taskTags, label: RegistryL10n.t("Tags…"), keycaps: ["⌥", "⌘", "T"], excludePlatforms: ["ios", "ipados", "macos", "android", "windows", "linux"]),
    RegistryShortcutEntry(id: "task.addChecklistItem", actionId: .taskAddChecklistItem, label: RegistryL10n.t("Add Checklist Item"), keycaps: ["⇧", "⌘", "C"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.when", actionId: .taskWhen, label: RegistryL10n.t("When…"), keycaps: ["⌘", "S"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.deadline", actionId: .taskDeadline, label: RegistryL10n.t("Deadline…"), keycaps: ["⇧", "⌘", "D"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.reminder", actionId: .taskReminder, label: RegistryL10n.t("Reminder…"), keycaps: ["⌥", "⌘", "R"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.move", actionId: .taskMove, label: RegistryL10n.t("Move…"), keycaps: ["⇧", "⌘", "M"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.move.alt0", actionId: .taskMove, label: RegistryL10n.t("Move…"), keycaps: ["⌘", "M"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.moveSuggested", actionId: .taskMoveSuggested, label: RegistryL10n.t("Move to Suggested List"), keycaps: ["⌥", "⌘", "M"], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.clearSchedule", actionId: .taskClearSchedule, label: RegistryL10n.t("Clear When"), keycaps: ["⇧", "⌘", "."], excludePlatforms: []),
    RegistryShortcutEntry(id: "task.delete", actionId: .taskDelete, label: RegistryL10n.t("Delete"), keycaps: ["⌘", "⌫"], excludePlatforms: []),
  ]
}

/// Canonical notice IDs (`registry/surfaces.json` `notices`).
enum RegistryNoticeID: String, CaseIterable, Hashable, Sendable {
  case signIn = "signIn"
  case rolledIn = "rolledIn"
  case getStarted = "getStarted"
  case weeklySweep = "weeklySweep"
  case fadedPile = "fadedPile"
  case fadeIntro = "fadeIntro"
}

/// One notice in a task list (`registry/surfaces.json` `notices`). A notice whose
/// title has a count gets a title function in `RegistryNotices` instead of `title`.
struct RegistryNotice: Sendable, Hashable, Identifiable {
  let id: RegistryNoticeID
  let kind: String
  let priority: Int
  let iconId: String
  let sfSymbol: String
  let dismissScope: String
  let dismissible: Bool
  let explainerSlot: Bool
  let featureId: String
  let title: String?
  let detail: String?
  /// Platform key (`ios`, `ipados`, `macos`, …) → detail that replaces `detail` there.
  let platformDetails: [String: String]
  let primaryTitle: String?
  /// The `registry/plans.json` upsell this notice shows. Its title and detail
  /// come from `RegistryPlans.upsell(_:)`, never from this row.
  let upsellId: String?
  let steps: [RegistryNoticeStep]
  func detail(for platform: String) -> String? { platformDetails[platform] ?? detail }
}

struct RegistryNoticeStep: Sendable, Hashable, Identifiable {
  let id: String
  let title: String
  let detail: String
  let platformDetails: [String: String]
  func detail(for platform: String) -> String { platformDetails[platform] ?? detail }
}

enum RegistryNotices {
  static let maxConcurrentExplainers: Int = 1
  /// The close button's title and accessibility label on every notice.
  static let dismissTitle: String = RegistryL10n.t("Dismiss")
  static let all: [RegistryNotice] = [
    RegistryNotice(id: .signIn, kind: "actionNeeded", priority: 0, iconId: "notice.sign_in", sfSymbol: "person.crop.circle.badge.exclamationmark", dismissScope: "device", dismissible: true, explainerSlot: false, featureId: "sync.backend", title: RegistryL10n.t("Not signed in"), detail: RegistryL10n.t("Your changes stay on this device until you sign in."), platformDetails: ["macos": RegistryL10n.t("Your changes stay on this Mac until you sign in."), "ipados": RegistryL10n.t("Your changes stay on this iPad until you sign in."), "ios": RegistryL10n.t("Your changes stay on this iPhone until you sign in.")], primaryTitle: RegistryL10n.t("Sign in…"), upsellId: nil, steps: []),
    RegistryNotice(id: .rolledIn, kind: "info", priority: 1, iconId: "notice.rolled_in", sfSymbol: "arrow.down.circle", dismissScope: "accountDay", dismissible: true, explainerSlot: false, featureId: "lists.today", title: nil, detail: nil, platformDetails: [:], primaryTitle: nil, upsellId: nil, steps: []),
    RegistryNotice(id: .getStarted, kind: "info", priority: 2, iconId: "notice.get_started", sfSymbol: "sparkles", dismissScope: "account", dismissible: true, explainerSlot: true, featureId: "lists.today", title: RegistryL10n.t("Get started with Septena"), detail: nil, platformDetails: [:], primaryTitle: nil, upsellId: nil, steps: [RegistryNoticeStep(id: "connectAI", title: RegistryL10n.t("Connect your agent"), detail: RegistryL10n.t("Let your agent work from your list"), platformDetails: [:]), RegistryNoticeStep(id: "importTasks", title: RegistryL10n.t("Bring in your tasks"), detail: RegistryL10n.t("Import from another app"), platformDetails: [:]), RegistryNoticeStep(id: "addTask", title: RegistryL10n.t("Add your first task"), detail: RegistryL10n.t("It lands in your Inbox until you file it in an area or project"), platformDetails: ["macos": RegistryL10n.t("Or press ⌃⌥Space anywhere on your Mac")])]),
    RegistryNotice(id: .weeklySweep, kind: "info", priority: 3, iconId: "notice.weekly_sweep", sfSymbol: "circle.dashed", dismissScope: "accountWeek", dismissible: true, explainerSlot: false, featureId: "fade.sweep", title: nil, detail: RegistryL10n.t("Still want any of them?"), platformDetails: [:], primaryTitle: RegistryL10n.t("Review"), upsellId: nil, steps: []),
    RegistryNotice(id: .fadedPile, kind: "info", priority: 5, iconId: "notice.weekly_sweep", sfSymbol: "circle.dashed", dismissScope: "none", dismissible: false, explainerSlot: false, featureId: "lists.faded", title: RegistryL10n.t("Tasks without activity for 7 days"), detail: RegistryL10n.t("Open a task or choose Keep to bring it back, or review the list and let the rest go."), platformDetails: [:], primaryTitle: RegistryL10n.t("Review…"), upsellId: nil, steps: []),
    RegistryNotice(id: .fadeIntro, kind: "info", priority: 4, iconId: "notice.fade_intro", sfSymbol: "circle.lefthalf.filled", dismissScope: "account", dismissible: true, explainerSlot: true, featureId: "task.aging", title: RegistryL10n.t("Inactive tasks start to fade"), detail: RegistryL10n.t("Tasks fade after 7 days without activity and move to Review. A deadline or a date ahead keeps a task out. Open or edit a task to bring it back. You can turn this off in Settings."), platformDetails: [:], primaryTitle: nil, upsellId: nil, steps: []),
  ]
  static let byId: [RegistryNoticeID: RegistryNotice] = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })
  static func rolledInTitle(count: Int) -> String { RegistryL10n.plural("%lld tasks rolled into Today", count: count, one: "1 task rolled into Today", other: "%lld tasks rolled into Today", args: [count]) }
  static func weeklySweepTitle(count: Int) -> String { RegistryL10n.plural("%lld tasks faded this week", count: count, one: "1 task faded this week", other: "%lld tasks faded this week", args: [count]) }
}

/// Canonical prompt IDs (`registry/surfaces.json` `prompts`).
enum RegistryPromptID: String, CaseIterable, Hashable, Sendable {
  case deletePermanently = "deletePermanently"
  case deleteReminder = "deleteReminder"
  case emptyTrash = "emptyTrash"
  case clearReflectionStats = "clearReflectionStats"
  case deleteSection = "deleteSection"
  case deleteArea = "deleteArea"
  case deleteProject = "deleteProject"
  case clearLogged = "clearLogged"
  case rescheduleFixedRepeat = "rescheduleFixedRepeat"
  case disconnectAgent = "disconnectAgent"
  case changeNotSaved = "changeNotSaved"
  case taskLimit = "taskLimit"
  case ceilingReached = "ceilingReached"
  case agentKeyCreated = "agentKeyCreated"
  case agentReplaces = "agentReplaces"
  case scanSignInCode = "scanSignInCode"
  case cameraUnavailable = "cameraUnavailable"
  case newSection = "newSection"
  case renameSection = "renameSection"
  case newArea = "newArea"
  case renameArea = "renameArea"
  case newProject = "newProject"
  case renameProject = "renameProject"
  case renameAgent = "renameAgent"
  case nameAgent = "nameAgent"
  case newAgentKey = "newAgentKey"
  case conversationOther = "conversationOther"
  case conversationReply = "conversationReply"
  case sendBackReview = "sendBackReview"
}

/// Canonical fork-prompt option IDs (`registry/surfaces.json` `prompts.items[].options`).
enum RegistryPromptOptionID: String, CaseIterable, Hashable, Sendable {
  case exception = "exception"
  case updateRule = "updateRule"
  case none = "none"
  case agent = "agent"
}

/// Destructive and fork confirmation copy (`registry/surfaces.json` `prompts`).
struct RegistryPromptCopy: Sendable, Hashable {
  let id: RegistryPromptID
  let title: String
  let message: String
  let confirmTitle: String?
  /// Fork prompts only: the choices, in order.
  let options: [RegistryPromptOption]
}

struct RegistryPromptOption: Sendable, Hashable, Identifiable {
  let id: RegistryPromptOptionID
  let title: String
}

/// A prompt that asks for a name (`registry/surfaces.json` `prompts.text`).
struct RegistryTextPrompt: Sendable, Hashable, Identifiable {
  let id: RegistryPromptID
  let title: String
  let placeholder: String
  let confirmTitle: String
}

enum RegistryPrompts {
  static let cancelTitle: String = RegistryL10n.t("Cancel")
  static let errorTitle: String = RegistryL10n.t("Error")
  static let errorConfirmTitle: String = RegistryL10n.t("OK")
  /// Prompts with fixed copy. Prompts with counts or names are functions below.
  static let fixed: [RegistryPromptID: RegistryPromptCopy] = [
    .deleteReminder: RegistryPromptCopy(id: .deleteReminder, title: RegistryL10n.t("Delete this reminder?"), message: RegistryL10n.t("This removes it from Apple Reminders. You can’t undo this."), confirmTitle: RegistryL10n.t("Delete"), options: []),
    .clearReflectionStats: RegistryPromptCopy(id: .clearReflectionStats, title: RegistryL10n.t("Clear reflection stats?"), message: RegistryL10n.t("This deletes your weekly counts. Your tasks stay as they are."), confirmTitle: RegistryL10n.t("Clear"), options: []),
    .deleteSection: RegistryPromptCopy(id: .deleteSection, title: RegistryL10n.t("Delete this section?"), message: RegistryL10n.t("Its tasks stay in the project."), confirmTitle: RegistryL10n.t("Delete Section"), options: []),
    .rescheduleFixedRepeat: RegistryPromptCopy(id: .rescheduleFixedRepeat, title: RegistryL10n.t("Reschedule repeating task?"), message: RegistryL10n.t("Move only this task, or update the repeating schedule to the new date?"), confirmTitle: nil, options: [RegistryPromptOption(id: .exception, title: RegistryL10n.t("Only This Task")), RegistryPromptOption(id: .updateRule, title: RegistryL10n.t("Update Schedule"))]),
    .changeNotSaved: RegistryPromptCopy(id: .changeNotSaved, title: RegistryL10n.t("A change couldn’t be saved"), message: RegistryL10n.t("One edit was rolled back and is not stored. Anything you typed just now may need retyping. Later changes still save normally."), confirmTitle: RegistryL10n.t("OK"), options: []),
    .ceilingReached: RegistryPromptCopy(id: .ceilingReached, title: RegistryL10n.t("Septena couldn’t add this"), message: RegistryL10n.t("It goes past one of Septena’s limits. Delete something you no longer need, then try again."), confirmTitle: RegistryL10n.t("OK"), options: []),
    .agentKeyCreated: RegistryPromptCopy(id: .agentKeyCreated, title: RegistryL10n.t("Your agent key"), message: RegistryL10n.t("Septena shows this key only once. Paste it into your script or agent. To stop the agent, disconnect it in this list."), confirmTitle: RegistryL10n.t("Copy Key"), options: []),
    .agentReplaces: RegistryPromptCopy(id: .agentReplaces, title: RegistryL10n.t("Replaces"), message: RegistryL10n.t("If this agent takes the place of one you connected before, pick it. That agent stops working."), confirmTitle: nil, options: [RegistryPromptOption(id: .none, title: RegistryL10n.t("Nothing, a new agent")), RegistryPromptOption(id: .agent, title: RegistryL10n.t("An agent below"))]),
    .scanSignInCode: RegistryPromptCopy(id: .scanSignInCode, title: RegistryL10n.t("Scan a sign-in code"), message: RegistryL10n.t("Point the camera at the QR code on the other screen."), confirmTitle: RegistryL10n.t("Scan Code"), options: []),
    .cameraUnavailable: RegistryPromptCopy(id: .cameraUnavailable, title: RegistryL10n.t("Septena can’t use the camera"), message: RegistryL10n.t("Allow camera access for Septena in Settings, or enter the code instead."), confirmTitle: nil, options: []),
  ]
  static let text: [RegistryPromptID: RegistryTextPrompt] = [
    .newSection: RegistryTextPrompt(id: .newSection, title: RegistryL10n.t("New Section"), placeholder: RegistryL10n.t("Section name"), confirmTitle: RegistryL10n.t("Add")),
    .renameSection: RegistryTextPrompt(id: .renameSection, title: RegistryL10n.t("Rename Section"), placeholder: RegistryL10n.t("Section name"), confirmTitle: RegistryL10n.t("Rename")),
    .newArea: RegistryTextPrompt(id: .newArea, title: RegistryL10n.t("New Area"), placeholder: RegistryL10n.t("Area name"), confirmTitle: RegistryL10n.t("Create")),
    .renameArea: RegistryTextPrompt(id: .renameArea, title: RegistryL10n.t("Rename Area"), placeholder: RegistryL10n.t("Area name"), confirmTitle: RegistryL10n.t("Rename")),
    .newProject: RegistryTextPrompt(id: .newProject, title: RegistryL10n.t("New Project"), placeholder: RegistryL10n.t("Project name"), confirmTitle: RegistryL10n.t("Create")),
    .renameProject: RegistryTextPrompt(id: .renameProject, title: RegistryL10n.t("Rename Project"), placeholder: RegistryL10n.t("Project name"), confirmTitle: RegistryL10n.t("Rename")),
    .renameAgent: RegistryTextPrompt(id: .renameAgent, title: RegistryL10n.t("Rename Agent"), placeholder: RegistryL10n.t("Agent name"), confirmTitle: RegistryL10n.t("Rename")),
    .nameAgent: RegistryTextPrompt(id: .nameAgent, title: RegistryL10n.t("Name this agent"), placeholder: RegistryL10n.t("Agent name"), confirmTitle: RegistryL10n.t("Save")),
    .newAgentKey: RegistryTextPrompt(id: .newAgentKey, title: RegistryL10n.t("New Agent Key"), placeholder: RegistryL10n.t("Agent name"), confirmTitle: RegistryL10n.t("Create")),
    .conversationOther: RegistryTextPrompt(id: .conversationOther, title: RegistryL10n.t("Other…"), placeholder: RegistryL10n.t("Type your answer"), confirmTitle: RegistryL10n.t("Send")),
    .conversationReply: RegistryTextPrompt(id: .conversationReply, title: RegistryL10n.t("Reply…"), placeholder: RegistryL10n.t("Reply to thread"), confirmTitle: RegistryL10n.t("Send")),
    .sendBackReview: RegistryTextPrompt(id: .sendBackReview, title: RegistryL10n.t("Send back for another pass"), placeholder: RegistryL10n.t("What needs another pass?"), confirmTitle: RegistryL10n.t("Send back")),
  ]
  static func tasksPhrase(count: Int) -> String { RegistryL10n.plural("%lld tasks", count: count, one: "1 task", other: "%lld tasks", args: [count]) }
  static func projectsPhrase(count: Int) -> String { RegistryL10n.plural("%lld projects", count: count, one: "1 project", other: "%lld projects", args: [count]) }
  static func agentsPhrase(count: Int) -> String { RegistryL10n.plural("%lld agents", count: count, one: "1 agent", other: "%lld agents", args: [count]) }
  static func devicesPhrase(count: Int) -> String { RegistryL10n.plural("%lld devices", count: count, one: "1 device", other: "%lld devices", args: [count]) }
  static func waitingDaysPhrase(count: Int) -> String { RegistryL10n.plural("%lld days", count: count, one: "1 day", other: "%lld days", args: [count]) }
  static func deletePermanently(count: Int) -> RegistryPromptCopy {
    RegistryPromptCopy(id: .deletePermanently, title: RegistryL10n.plural("Delete %lld tasks permanently?", count: count, one: "Delete this task permanently?", other: "Delete %lld tasks permanently?", args: [count]), message: RegistryL10n.t("You can’t undo this."), confirmTitle: RegistryL10n.t("Delete Permanently"), options: [])
  }
  static func emptyTrash(count: Int) -> RegistryPromptCopy {
    RegistryPromptCopy(id: .emptyTrash, title: RegistryL10n.plural("Delete all %lld deleted tasks permanently?", count: count, one: "Delete 1 deleted task permanently?", other: "Delete all %lld deleted tasks permanently?", args: [count]), message: RegistryL10n.t("You can’t undo this."), confirmTitle: RegistryL10n.t("Empty Trash"), options: [])
  }
  static func deleteArea(name: String, projects: Int, tasks: Int) -> RegistryPromptCopy {
    let name = name.isEmpty ? RegistryL10n.t("Area") : name
    let projectPhrase = projectsPhrase(count: projects)
    let taskPhrase = tasksPhrase(count: tasks)
    if projects == 0 && tasks == 0 { return RegistryPromptCopy(id: .deleteArea, title: RegistryL10n.format("Delete “%@”?", english: "Delete “%@”?", args: [name]), message: RegistryL10n.t("You can undo this."), confirmTitle: RegistryL10n.t("Delete"), options: []) }
    if projects == 0 { return RegistryPromptCopy(id: .deleteArea, title: RegistryL10n.format("Delete “%@” and its %@?", english: "Delete “%@” and its %@?", args: [name, taskPhrase]), message: RegistryL10n.t("The tasks move to Recently Deleted. You can undo this."), confirmTitle: RegistryL10n.t("Delete"), options: []) }
    if tasks == 0 { return RegistryPromptCopy(id: .deleteArea, title: RegistryL10n.format("Delete “%@” and its %@? (projects only)", english: "Delete “%@” and its %@?", args: [name, projectPhrase]), message: RegistryL10n.t("You can undo this."), confirmTitle: RegistryL10n.t("Delete"), options: []) }
    return RegistryPromptCopy(id: .deleteArea, title: RegistryL10n.format("Delete “%@”, its %@ and %@?", english: "Delete “%@”, its %@ and %@?", args: [name, projectPhrase, taskPhrase]), message: RegistryL10n.t("The tasks move to Recently Deleted. You can undo this."), confirmTitle: RegistryL10n.t("Delete"), options: [])
  }
  static func deleteProject(name: String, tasks: Int) -> RegistryPromptCopy {
    let name = name.isEmpty ? RegistryL10n.t("Project") : name
    let taskPhrase = tasksPhrase(count: tasks)
    if tasks == 0 { return RegistryPromptCopy(id: .deleteProject, title: RegistryL10n.format("Delete “%@”?", english: "Delete “%@”?", args: [name]), message: RegistryL10n.t("You can undo this."), confirmTitle: RegistryL10n.t("Delete"), options: []) }
    return RegistryPromptCopy(id: .deleteProject, title: RegistryL10n.format("Delete “%@” and its %@?", english: "Delete “%@” and its %@?", args: [name, taskPhrase]), message: RegistryL10n.t("The tasks move to Recently Deleted. You can undo this."), confirmTitle: RegistryL10n.t("Delete"), options: [])
  }
  static func clearLogged(count: Int, name: String) -> RegistryPromptCopy {
    RegistryPromptCopy(id: .clearLogged, title: RegistryL10n.plural("Clear %lld logged items from “%@”?", count: count, one: "Clear 1 logged item from “%2$@”?", other: "Clear %lld logged items from “%@”?", args: [count, name]), message: RegistryL10n.t("Cleared items move to Recently Deleted. You can undo this."), confirmTitle: RegistryL10n.t("Clear"), options: [])
  }
  static func disconnectAgent(name: String) -> RegistryPromptCopy {
    RegistryPromptCopy(id: .disconnectAgent, title: RegistryL10n.format("Disconnect %@?", english: "Disconnect %@?", args: [name]), message: RegistryL10n.format("%@ can no longer read or change your tasks. To use it again, connect it again.", english: "%@ can no longer read or change your tasks. To use it again, connect it again.", args: [name]), confirmTitle: RegistryL10n.t("Disconnect"), options: [])
  }
  static func taskLimit(limit: String) -> RegistryPromptCopy {
    RegistryPromptCopy(id: .taskLimit, title: RegistryL10n.t("Your list is full"), message: RegistryL10n.format("An account holds up to %@ tasks. Delete tasks you no longer need, then try again.", english: "An account holds up to %@ tasks. Delete tasks you no longer need, then try again.", args: [limit]), confirmTitle: RegistryL10n.t("OK"), options: [])
  }
}

/// Snackbar copy (`registry/surfaces.json` `toasts`).
enum RegistryToasts {
  /// How long a snackbar stays (`registry/rules.json` `toastDurationSeconds`).
  static let durationSeconds: Double = Double(RegistryRules.toastDurationSeconds)
  static func deferred(date: String) -> String { RegistryL10n.format("Moved to %@ (When)", english: "Moved to %@", args: [date]) }
  static func moved(destination: String) -> String { RegistryL10n.format("Moved to %@", english: "Moved to %@", args: [destination]) }
  static func deletedSingle(title: String) -> String { title.isEmpty ? RegistryL10n.t("Task deleted") : RegistryL10n.format("“%@” deleted", english: "“%@” deleted", args: [title]) }
  static func deletedBulk(count: Int) -> String { RegistryL10n.plural("%lld tasks deleted", count: count, one: "Task deleted", other: "%lld tasks deleted", args: [count]) }
  static func movedBulk(count: Int, destination: String) -> String { RegistryL10n.plural("Moved %lld tasks to %@", count: count, one: "Moved to %2$@", other: "Moved %lld tasks to %@", args: [count, destination]) }
  static func ignoredReminder() -> String { RegistryL10n.format("Reminder ignored", english: "Reminder ignored", args: []) }
  static func importedReminders(count: Int) -> String { RegistryL10n.plural("%lld reminders moved to the Inbox", count: count, one: "Reminder moved to the Inbox", other: "%lld reminders moved to the Inbox", args: [count]) }
}

/// Canonical task attribute IDs (`registry/surfaces.json` `taskAttributes`).
enum RegistryTaskAttributeID: String, CaseIterable, Hashable, Sendable {
  case paste = "paste"
  case notes = "notes"
  case when = "when"
  case deadline = "deadline"
  case reminder = "reminder"
  case `repeat` = "repeat"
  case star = "star"
  case list = "list"
  case tags = "tags"
  case checklist = "checklist"
  case attachments = "attachments"
  case discuss = "discuss"
  case history = "history"
}

/// One task attribute (`registry/surfaces.json` `taskAttributes`): a composer
/// pill, an inspector row and a picker title. `surfaceTier` `field` is an
/// always-visible field (notes), not a pill. `chip` is a transient composer
/// chip shown only on a blank new task (Paste), not a pill. `editOnly` needs a saved task.
struct RegistryTaskAttribute: Sendable, Hashable, Identifiable {
  let id: RegistryTaskAttributeID
  let label: String
  let iconId: String
  let sfSymbol: String
  let commitContract: String
  let surfaceTier: String
  let featureId: String
  let editOnly: Bool
  /// Pill text while the attribute's work runs (Discuss).
  let workingLabel: String?
  /// Where the attribute sits in the quick editor when it has no value
  /// (docs/TASK_DISCLOSURE_SPEC.md): field, icon, folded, more or page.
  let inline: String
  /// The attribute whose picker holds this one (Deadline and Remind fold into When).
  let foldsInto: RegistryTaskAttributeID?
  var isPill: Bool { surfaceTier == "inline" || surfaceTier == "popover" }
  /// The attribute's symbol in its state: the filled variant while set or on.
  func sfSymbol(on: Bool) -> String { RegistryIcons.sfSymbol(for: iconId, on: on) }
  /// The attribute shows on `platform` when its capability ships (ADR 0015).
  func applies(to platform: String) -> Bool { RegistryCapabilities.isAvailable(featureId, on: platform) }
}

enum RegistrySurfaces {
  static let magicPlusHint: String = RegistryL10n.t("Tap for a new task. Hold for more. Drag onto a place in the list.")
  static let taskAttributes: [RegistryTaskAttribute] = [
    RegistryTaskAttribute(id: .paste, label: RegistryL10n.t("Paste"), iconId: "action.paste", sfSymbol: "doc.on.clipboard", commitContract: "pickCommits", surfaceTier: "chip", featureId: "capture.quick-entry", editOnly: false, workingLabel: nil, inline: "more", foldsInto: nil),
    RegistryTaskAttribute(id: .notes, label: RegistryL10n.t("Notes"), iconId: "action.notes", sfSymbol: "text.alignleft", commitContract: "closeCommits", surfaceTier: "field", featureId: "task.notes", editOnly: false, workingLabel: nil, inline: "field", foldsInto: nil),
    RegistryTaskAttribute(id: .when, label: RegistryL10n.t("When"), iconId: "action.when", sfSymbol: "calendar", commitContract: "pickCommits", surfaceTier: "popover", featureId: "task.when-deadline", editOnly: false, workingLabel: nil, inline: "icon", foldsInto: nil),
    RegistryTaskAttribute(id: .deadline, label: RegistryL10n.t("Deadline"), iconId: "action.deadline", sfSymbol: "flag", commitContract: "pickCommits", surfaceTier: "popover", featureId: "task.when-deadline", editOnly: false, workingLabel: nil, inline: "folded", foldsInto: .when),
    RegistryTaskAttribute(id: .reminder, label: RegistryL10n.t("Remind"), iconId: "action.reminder", sfSymbol: "bell", commitContract: "pickCommits", surfaceTier: "popover", featureId: "task.alerts", editOnly: false, workingLabel: nil, inline: "folded", foldsInto: .when),
    RegistryTaskAttribute(id: .repeat, label: RegistryL10n.t("Repeat"), iconId: "action.repeat", sfSymbol: "arrow.clockwise", commitContract: "closeCommits", surfaceTier: "popover", featureId: "task.repeat", editOnly: false, workingLabel: nil, inline: "folded", foldsInto: .when),
    RegistryTaskAttribute(id: .star, label: RegistryL10n.t("Star"), iconId: "action.star", sfSymbol: "star", commitContract: "pickCommits", surfaceTier: "inline", featureId: "lists.starred", editOnly: false, workingLabel: nil, inline: "more", foldsInto: nil),
    RegistryTaskAttribute(id: .list, label: RegistryL10n.t("List"), iconId: "action.move", sfSymbol: "folder", commitContract: "pickCommits", surfaceTier: "popover", featureId: "places.projects", editOnly: false, workingLabel: nil, inline: "more", foldsInto: nil),
    RegistryTaskAttribute(id: .tags, label: RegistryL10n.t("Tags"), iconId: "action.tag", sfSymbol: "tag", commitContract: "pickCommits", surfaceTier: "popover", featureId: "task.tags", editOnly: true, workingLabel: nil, inline: "icon", foldsInto: nil),
    RegistryTaskAttribute(id: .checklist, label: RegistryL10n.t("Checklist"), iconId: "action.checklist", sfSymbol: "checklist", commitContract: "pickCommits", surfaceTier: "inline", featureId: "task.checklists", editOnly: true, workingLabel: nil, inline: "icon", foldsInto: nil),
    RegistryTaskAttribute(id: .attachments, label: RegistryL10n.t("Attachments"), iconId: "action.attachment", sfSymbol: "paperclip", commitContract: "pickCommits", surfaceTier: "inline", featureId: "task.attachments", editOnly: true, workingLabel: nil, inline: "more", foldsInto: nil),
    RegistryTaskAttribute(id: .discuss, label: RegistryL10n.t("Discuss"), iconId: "action.discuss", sfSymbol: "bubble.left.and.bubble.right", commitContract: "closeCommits", surfaceTier: "inline", featureId: "ai.discuss", editOnly: true, workingLabel: RegistryL10n.t("Thinking…"), inline: "icon", foldsInto: nil),
    RegistryTaskAttribute(id: .history, label: RegistryL10n.t("History"), iconId: "action.history", sfSymbol: "clock.arrow.circlepath", commitContract: "pickCommits", surfaceTier: "inline", featureId: "task.history", editOnly: true, workingLabel: nil, inline: "page", foldsInto: nil),
  ]
  /// The pills that show on `platform`, in rail order (every attribute except
  /// fields and chips, whose capability ships there).
  static func taskAttributePills(on platform: String) -> [RegistryTaskAttribute] {
    taskAttributes.filter { $0.isPill && $0.applies(to: platform) }
  }
  /// The attributes of one inline tier on `platform`, in registry order (docs/TASK_DISCLOSURE_SPEC.md).
  static func inlineAttributes(_ tier: String, on platform: String) -> [RegistryTaskAttribute] {
    taskAttributes.filter { $0.inline == tier && $0.applies(to: platform) }
  }
  /// The attributes that already have a When picker row of their own (`taskDateBoard`).
  static let dateBoardOwnedAttributes: Set<RegistryTaskAttributeID> = [.repeat]
  /// The attributes folded into `host`, in registry order. `withoutBoardRows`:
  /// leave out those the When picker already has a row for (Repeat).
  static func foldedAttributes(into host: RegistryTaskAttributeID, withoutBoardRows: Bool = false, on platform: String) -> [RegistryTaskAttribute] {
    taskAttributes.filter { $0.foldsInto == host && $0.applies(to: platform) && (!withoutBoardRows || !dateBoardOwnedAttributes.contains($0.id)) }
  }
  /// The attribute with `id`.
  static func taskAttribute(_ id: RegistryTaskAttributeID) -> RegistryTaskAttribute {
    guard let a = taskAttributes.first(where: { $0.id == id }) else { preconditionFailure("unknown task attribute \(id)") }
    return a
  }
  /// Count text for a pill value (`countLabel`), or nil when the attribute has none.
  static func taskAttributeCount(_ id: RegistryTaskAttributeID, count: Int) -> String? {
    switch id {
    case .tags: return RegistryL10n.plural("%lld tags", count: count, one: "%lld tag", other: "%lld tags", args: [count])
    case .attachments: return RegistryL10n.plural("%lld files", count: count, one: "%lld file", other: "%lld files", args: [count])
    default: return nil
    }
  }
  /// The task page (`surfaces.json` `taskPage`, ADR 0029) in block order.
  static let taskPageBlocks: [RegistryTaskPageBlock] = [
    RegistryTaskPageBlock(id: "taskPage.header", kind: .header, depths: [.inline, .page, .review], label: nil, attributeId: nil, featureId: "lists.today", editOnly: false, inlineWhenStarted: false, inlineWhenSet: false, leadsAt: []),
    RegistryTaskPageBlock(id: "taskPage.notes", kind: .notes, depths: [.inline, .page, .review], label: RegistryL10n.t("Notes"), attributeId: .notes, featureId: "task.notes", editOnly: false, inlineWhenStarted: false, inlineWhenSet: false, leadsAt: []),
    RegistryTaskPageBlock(id: "taskPage.attributes", kind: .attributes, depths: [.inline, .page], label: nil, attributeId: nil, featureId: "lists.today", editOnly: false, inlineWhenStarted: false, inlineWhenSet: false, leadsAt: []),
    RegistryTaskPageBlock(id: "taskPage.checklist", kind: .checklist, depths: [.inline, .page], label: RegistryL10n.t("Checklist"), attributeId: .checklist, featureId: "task.checklists", editOnly: true, inlineWhenStarted: false, inlineWhenSet: true, leadsAt: []),
    RegistryTaskPageBlock(id: "taskPage.attachments", kind: .attachments, depths: [.inline, .page], label: RegistryL10n.t("Attachments"), attributeId: .attachments, featureId: "task.attachments", editOnly: true, inlineWhenStarted: false, inlineWhenSet: true, leadsAt: []),
    RegistryTaskPageBlock(id: "taskPage.references", kind: .references, depths: [.inline, .page], label: RegistryL10n.t("References"), attributeId: nil, featureId: "task.references", editOnly: true, inlineWhenStarted: false, inlineWhenSet: true, leadsAt: []),
    RegistryTaskPageBlock(id: "taskPage.conversation", kind: .conversation, depths: [.inline, .page, .review], label: RegistryL10n.t("Conversation"), attributeId: nil, featureId: "ai.discuss", editOnly: true, inlineWhenStarted: true, inlineWhenSet: false, leadsAt: [.review]),
    RegistryTaskPageBlock(id: "taskPage.provenance", kind: .provenance, depths: [.page, .review], label: RegistryL10n.t("Added by"), attributeId: nil, featureId: "task.provenance", editOnly: true, inlineWhenStarted: false, inlineWhenSet: false, leadsAt: []),
    RegistryTaskPageBlock(id: "taskPage.history", kind: .history, depths: [.page], label: RegistryL10n.t("History"), attributeId: .history, featureId: "task.history", editOnly: true, inlineWhenStarted: false, inlineWhenSet: false, leadsAt: []),
  ]
  /// The blocks a host renders at `depth` on `platform`, in order. A create
  /// (no saved task yet) passes `isEditing: false` to drop `editOnly` blocks. At the
  /// inline depth an `inlineWhenStarted` block shows only once the task's
  /// conversation has started (`conversationStarted`) or the person opened it.
  /// `shownKinds` (docs/TASK_DISCLOSURE_SPEC.md): at the inline depth an
  /// `inlineWhenSet` block shows only when its kind is in the set (it has content
  /// or the person opened it). nil: no filter.
  static func taskPageBlocks(_ depth: RegistryTaskPageDepth, on platform: String, isEditing: Bool = true, conversationStarted: Bool = false, shownKinds: Set<RegistryTaskPageBlockKind>? = nil) -> [RegistryTaskPageBlock] {
    let shown = taskPageBlocks.filter {
      $0.depths.contains(depth) && $0.applies(to: platform) && (isEditing || !$0.editOnly)
        && (depth != .inline || !$0.inlineWhenStarted || conversationStarted || shownKinds?.contains($0.kind) == true)
        && (depth != .inline || !$0.inlineWhenSet || shownKinds == nil || shownKinds?.contains($0.kind) == true)
    }
    // A block that `leadsAt` this depth moves up, right after the header
    // (docs/AGENT_QUESTIONS_SPEC.md §2: the question comes first).
    let leading = shown.filter { $0.leadsAt.contains(depth) }
    guard !leading.isEmpty else { return shown }
    let rest = shown.filter { !$0.leadsAt.contains(depth) }
    let headerCount = rest.prefix { $0.kind == .header }.count
    return Array(rest.prefix(headerCount)) + leading + Array(rest.dropFirst(headerCount))
  }
  /// The rows under the date board's day strip, in order (`surfaces.json` `taskDateBoard`).
  static let dateBoardRows: [RegistryDateBoardRow] = [
    RegistryDateBoardRow(id: "dateBoard.calendar", kind: .calendar, group: .pick, label: RegistryL10n.t("Pick another date"), attributeLabels: [:], sfSymbol: "calendar", attributes: [.when, .deadline], featureId: "task.when-deadline"),
    RegistryDateBoardRow(id: "dateBoard.time", kind: .time, group: .refine, label: RegistryL10n.t("Add time"), attributeLabels: [:], sfSymbol: "clock", attributes: [.when], featureId: "task.when-deadline"),
    RegistryDateBoardRow(id: "dateBoard.repeatRule", kind: .repeatRule, group: .refine, label: RegistryL10n.t("Repeat…"), attributeLabels: [:], sfSymbol: "arrow.clockwise", attributes: [.when], featureId: "task.repeat"),
    RegistryDateBoardRow(id: "dateBoard.clear", kind: .clear, group: .remove, label: RegistryL10n.t("Clear (Anytime)"), attributeLabels: [.deadline: RegistryL10n.t("No Deadline")], sfSymbol: "xmark.circle", attributes: [.when, .deadline], featureId: "task.when-deadline"),
  ]
  static func dateBoardRows(for attribute: RegistryDateBoardAttribute, on platform: String) -> [RegistryDateBoardRow] {
    dateBoardRows.filter { $0.applies(to: attribute, on: platform) }
  }
  /// The date board opens with the start cell focused (`taskDateBoard.openFocus`).
  /// False: no cell is focused until the first arrow key or the pointer.
  static let dateBoardFocusesOnOpen: Bool = false
  static let taskDateBoardOverdueLabel: String = RegistryL10n.t("Overdue")
  /// The watch: a change the server dropped because the task is gone (`watch`).
  static let watchTaskGoneLabel: String = RegistryL10n.t("This task is no longer on the server.")
  /// The calendar row when the task has a date past the day strip.
  static func dateBoardCalendarLabel(date: String) -> String { RegistryL10n.format("Pick another date (%@)", english: "Pick another date (%@)", args: [date]) }
  /// The line a When picker shows when a deadline is why the task is on Today (`taskDateBoard.deadlineReason`).
  static func dateBoardDeadlineReason(date: String) -> String { RegistryL10n.format("On Today because it is due %@", english: "On Today because it is due %@", args: [date]) }
  /// The word for the day after today, in date labels.
  static let tomorrowLabel: String = RegistryL10n.t("Tomorrow")
  /// Provenance block (`taskPage.provenance`): the name a task you added shows as,
  /// the name for an agent row with no `sourceClient`, and the agent glyph.
  static let provenanceSelfLabel: String = RegistryL10n.t("You")
  static let provenanceAgentFallbackName: String = "Claude"
  static let provenanceAgentSymbol: String = "text.bubble.badge.sparkles"
  /// Agent prompt copy (`taskPage.conversation`, docs/AGENT_PROMPT_SPEC.md).
  static let agentPromptAskKicker: String = RegistryL10n.t("Your agent asks")
  static let agentPromptReviewKicker: String = RegistryL10n.t("Review requested")
  static let agentPromptReviewFallback: String = RegistryL10n.t("Ready for review")
  static let agentPromptAcceptedLabel: String = RegistryL10n.t("Accepted")
  static let agentPromptRecommendedLabel: String = RegistryL10n.t("Recommended")
  static let agentPromptSubmitTitle: String = RegistryL10n.t("Submit")
  static let agentPromptAnsweredToast: String = RegistryL10n.t("Answered")
  static let agentPromptEditTaskTitle: String = RegistryL10n.t("Edit Task")
  static let agentPromptTurnFromOnDevice: String = RegistryL10n.t("From the on-device model")
  static let agentPromptTurnFromClaude: String = RegistryL10n.t("From your Claude")
  static let agentPromptTurnFromCloud: String = RegistryL10n.t("From Private Cloud Compute")
  /// Discuss with no way to answer: no on-device model and no connected Claude (`taskDetail.controls`).
  static let conversationConnectFirst: String = RegistryL10n.t("Connect Claude in Settings first, then tap Discuss.")
  /// Discuss could not read the account to see whether Claude is connected (`taskDetail.controls`).
  static let conversationCheckFailed: String = RegistryL10n.t("Could not reach your account. Check your connection and try again.")
  /// Whose move it is on a task an agent holds (`taskDetail.controls`).
  static let conversationWaiting: String = RegistryL10n.t("Waiting for your agent")
  static let conversationWorking: String = RegistryL10n.t("Your agent is working…")
  static let conversationStopped: String = RegistryL10n.t("Agent work stopped")
  static let conversationResolved: String = RegistryL10n.t("Resolved")
  static let conversationWontDo: String = RegistryL10n.t("Won't do")
  static func conversationDoneWhen(acceptance: String) -> String { RegistryL10n.format("Done when: %@", english: "Done when: %@", args: [acceptance]) }
  /// The weekly fade sweep's copy (`surfaces.json` `fadeSweep`).
  static let fadeSweepTitle: String = RegistryL10n.t("Faded Tasks")
  static let fadeSweepDismissTitle: String = RegistryL10n.t("Not now")
  static let fadeSweepIntro: String = RegistryL10n.t("Choose Keep for anything you still need. The rest move to your Logbook as let go, never deleted.")
  static let fadeSweepKeptAllTitle: String = RegistryL10n.t("You kept everything.")
  /// The sweep's closing line after Let the rest go (#711, a permission line).
  static let fadeSweepLetGoTitle: String = RegistryL10n.t("It can wait. The rest is in your Logbook.")
  static let fadeSweepEmptyTitle: String = RegistryL10n.t("No faded tasks to check.")
  static let fadeSweepKeptAllDetail: String = RegistryL10n.t("Kept tasks are back in their lists.")
  static let fadeSweepRemainingOne: String = RegistryL10n.t("1 task remaining")
  static func fadeSweepRemainingOther(count: Int) -> String { RegistryL10n.format("%lld tasks remaining", english: "%lld tasks remaining", args: [count]) }
  static let fadeSweepLetRestGoTitle: String = RegistryL10n.t("Let the rest go")
  static let fadeSweepDoneTitle: String = RegistryL10n.t("Done")
  /// Weekly Reflection copy (`surfaces.json` `weeklyReflection`, #56): the two equal labels.
  static let weeklyReflectionDoneLabel: String = RegistryL10n.t("Done")
  static let weeklyReflectionLetGoLabel: String = RegistryL10n.t("Let go")
  /// The line for a `summarizeStats` note (`note.id`, `note.params`), nil for an unknown id.
  static func weeklyReflectionNote(_ id: String, params: [String: Int]) -> String? {
    func number(_ key: String) -> String { (params[key] ?? 0).formatted() }
    switch id {
    case "welcome_back": return RegistryL10n.t("Welcome back. Your list waited for you.")
    case "quiet_week": return RegistryL10n.t("A quiet week on your list.")
    case "lighter_list": let done = number("done"); let letGo = number("letGo"); return RegistryL10n.format("You finished %@ and let go of %@.", english: "You finished %@ and let go of %@.", args: [done, letGo])
    case "with_agent": let doneAgent = number("doneAgent"); let done = number("done"); return RegistryL10n.format("An agent helped with %@ of the %@ you finished.", english: "An agent helped with %@ of the %@ you finished.", args: [doneAgent, done])
    default: return nil
    }
  }
  /// Settings ▸ Privacy & Data: the Clear reflection stats row and its failure line (ST3, #818).
  static let weeklyReflectionClearTitle: String = RegistryL10n.t("Clear reflection stats")
  static let weeklyReflectionClearFailed: String = RegistryL10n.t("Could not reach Septena. Your stats stay as they are.")
  /// Logbook Rhythm copy (`surfaces.json` `logbookRhythm`, ST3 #818).
  static let logbookRhythmExpandTitle: String = RegistryL10n.t("Show rhythm")
  static let logbookRhythmCollapseTitle: String = RegistryL10n.t("Hide rhythm")
  static let logbookRhythmFoundationsTitle: String = RegistryL10n.t("Foundations")
  static let logbookRhythmFoundationsFooter: String = RegistryL10n.t("Totals since you started.")
  static let logbookRhythmFoundationsSweepsLabel: String = RegistryL10n.t("Sweeps")
  static let logbookRhythmFoundationsWrapUpsLabel: String = RegistryL10n.t("Wrap-ups")
  static func logbookRhythmFoundationsRecentSweeps(count: Int, weeks: String) -> String { RegistryL10n.format("Swept in %lld of the last %@ weeks", english: "Swept in %lld of the last %@ weeks", args: [count, weeks]) }
  static let logbookRhythmRecentWeeksTitle: String = RegistryL10n.t("Recent weeks")
  static func logbookRhythmRecentWeeksChartLabel(count: Int) -> String { RegistryL10n.format("Done and let go over the last %lld weeks", english: "Done and let go over the last %lld weeks", args: [count]) }
  static func logbookRhythmRecentWeeksWeekLabel(date: String, done: String, letGo: String) -> String { RegistryL10n.format("Week of %@: %@ done, %@ let go", english: "Week of %@: %@ done, %@ let go", args: [date, done, letGo]) }
  static let logbookRhythmRecentWeeksThisWeek: String = RegistryL10n.t("This week")
  static let logbookRhythmDetailsTitle: String = RegistryL10n.t("Details")
  static let logbookRhythmDetailsThisWeek: String = RegistryL10n.t("This week")
  static let logbookRhythmDetailsThisMonth: String = RegistryL10n.t("This month")
  static let logbookRhythmDetailsCapturedByYou: String = RegistryL10n.t("Captured by you")
  static let logbookRhythmDetailsCapturedByAgents: String = RegistryL10n.t("Captured by agents")
  static let logbookRhythmDetailsMoved: String = RegistryL10n.t("Moved")
  /// Each Recent weeks series' fruit accent (`tokens.json` `fruitAccents`) by metric,
  /// and which side of the fruit (`light` / `dark`) it draws in each appearance.
  static let logbookRhythmMarkFruit: [String: String] = ["done": "haskap", "let_go": "yuzu"]
  static let logbookRhythmMarkLightVariant: [String: String] = ["done": "light", "let_go": "light"]
  static let logbookRhythmMarkDarkVariant: [String: String] = ["done": "dark", "let_go": "light"]
  /// Quick Find copy (`surfaces.json` `quickFind`).
  static let quickFindPlaceholder: String = RegistryL10n.t("Search tasks, projects, areas…")
  static let quickFindCommandPlaceholder: String = RegistryL10n.t("Search or run a command…")
  static let quickFindEmptyTitle: String = RegistryL10n.t("Search Tasks")
  static let quickFindEmptyDetail: String = RegistryL10n.t("Find any task, project, or area.")
  static let quickFindCompletedLabel: String = RegistryL10n.t("Completed")
  static let missedRepeatLabel: String = RegistryL10n.t("If missed")
  static let missedRepeatOptions: [String: String] = [
    "keepOneOpen": RegistryL10n.t("Keep one open"),
    "startFresh": RegistryL10n.t("Start fresh next time"),
    "keepEach": RegistryL10n.t("Keep each occurrence"),
  ]
  static let checklistAddItem: String = RegistryL10n.t("Add item")
  static let checklistOnList: String = RegistryL10n.t("On list")
  static let checklistChecked: String = RegistryL10n.t("Checked")
  static let checklistCheck: String = RegistryL10n.t("Check")
  static let checklistUncheck: String = RegistryL10n.t("Uncheck")
  /// The last add-field suggestion: Add "<typed text>" (docs/PROJECT_CHECKLIST_SPEC.md).
  static func checklistAddTyped(title: String) -> String { RegistryL10n.format("Add “%@”", english: "Add “%@”", args: [title]) }
  static let checklistProjectType: String = RegistryL10n.t("Project type")
  static let standardProjectTitle: String = RegistryL10n.t("Project")
  static let checklistProjectTitle: String = RegistryL10n.t("Checklist")
  /// The heading title for a core grocery group key (`checklistProjects.groups`), nil for an unknown key.
  static func checklistGroupTitle(_ key: String) -> String? {
    switch key {
    case "produce": return RegistryL10n.t("Produce")
    case "dairy": return RegistryL10n.t("Dairy")
    case "bakery": return RegistryL10n.t("Bakery")
    case "meatSeafood": return RegistryL10n.t("Meat & Seafood")
    case "pantry": return RegistryL10n.t("Pantry")
    case "frozen": return RegistryL10n.t("Frozen")
    default: return nil
    }
  }
  /// Sort By copy (`surfaces.json` `listSort`, docs/LIST_SORT_SPEC.md).
  static let listSortMenuTitle: String = RegistryL10n.t("Sort By")
  static let listSortSymbol: String = "arrow.up.arrow.down"
  /// "Sorted by {sort}": the list header line when the sort is not Manual.
  static func listSortSortedBy(sort: String) -> String { RegistryL10n.format("Sorted by %@", english: "Sorted by %@", args: [sort]) }
  static let projectsHeading: String = RegistryL10n.t("Projects")
  static let tasksHeading: String = RegistryL10n.t("Tasks")
  static let sectionsHeading: String = RegistryL10n.t("Sections")
  static let noSectionLabel: String = RegistryL10n.t("No Section")
  static func taskSelectionCount(count: Int) -> String { RegistryL10n.format("%lld selected", english: "%lld selected", args: [count]) }
  /// The block of `kind`. Each kind appears exactly once (the generator checks it).
  static func taskPageBlock(_ kind: RegistryTaskPageBlockKind) -> RegistryTaskPageBlock {
    guard let b = taskPageBlocks.first(where: { $0.kind == kind }) else { preconditionFailure("no task page block \(kind)") }
    return b
  }
}

/// The attributes that the date board edits.
enum RegistryDateBoardAttribute: String, Sendable, Hashable {
  case when
  case deadline
}

/// The closed set of date board rows. Each platform writes one handler per kind.
enum RegistryDateBoardRowKind: String, Sendable, Hashable {
  case calendar
  case time
  case repeatRule
  case clear
}

/// The date board's row groups, in order. The day strip opens `pick`; a divider separates groups.
enum RegistryDateBoardGroup: String, Sendable, Hashable {
  case pick
  case refine
  case remove
}

/// One row under the date board's day strip (`surfaces.json` `taskDateBoard.rows`).
struct RegistryDateBoardRow: Sendable, Hashable, Identifiable {
  let id: String
  let kind: RegistryDateBoardRowKind
  let group: RegistryDateBoardGroup
  let label: String
  /// Attribute → label that replaces `label` in that attribute's picker.
  let attributeLabels: [RegistryDateBoardAttribute: String]
  let sfSymbol: String
  let attributes: [RegistryDateBoardAttribute]
  let featureId: String
  func label(for attribute: RegistryDateBoardAttribute) -> String { attributeLabels[attribute] ?? label }
  /// The row shows in `attribute`'s picker on `platform` when its capability ships there (ADR 0015).
  func applies(to attribute: RegistryDateBoardAttribute, on platform: String) -> Bool {
    attributes.contains(attribute) && RegistryCapabilities.isAvailable(featureId, on: platform)
  }
}

/// The closed set of task page block kinds (ADR 0029). Each platform writes one renderer per kind.
enum RegistryTaskPageBlockKind: String, Sendable, Hashable, CaseIterable {
  case header
  case notes
  case attributes
  case checklist
  case attachments
  case references
  case conversation
  case provenance
  case history
}

/// Where a task page block shows: `inline` (the quick edit in the row), `page` (the full task page), or `review` (the page of a task waiting for the user to accept it).
enum RegistryTaskPageDepth: String, Sendable, Hashable {
  case inline
  case page
  case review
}

/// One block of the task page (`surfaces.json` `taskPage.blocks`). `label` is the
/// section heading (its own, or its attribute's); nil for header, notes and attributes.
struct RegistryTaskPageBlock: Sendable, Hashable, Identifiable {
  let id: String
  let kind: RegistryTaskPageBlockKind
  let depths: [RegistryTaskPageDepth]
  let label: String?
  let attributeId: RegistryTaskAttributeID?
  let featureId: String
  let editOnly: Bool
  /// At the inline depth, the block shows only once the conversation has started.
  let inlineWhenStarted: Bool
  /// At the inline depth, the block shows only when it has content or the person opened it.
  let inlineWhenSet: Bool
  /// At these depths the block comes right after the header.
  let leadsAt: [RegistryTaskPageDepth]
  /// The block shows on `platform` when its capability ships there (ADR 0015).
  func applies(to platform: String) -> Bool { RegistryCapabilities.isAvailable(featureId, on: platform) }
}

/// The label and the symbol of one reference kind (`surfaces.json` `taskReferences.kinds`).
struct RegistryTaskReferenceKind: Sendable, Hashable {
  let id: String
  let label: String
  let sfSymbol: String
}

/// Task references (`surfaces.json` `taskReferences`, docs/TASK_REFERENCES_SPEC.md §8).
enum RegistryTaskReferences {
  static let kinds: [RegistryTaskReferenceKind] = [
    RegistryTaskReferenceKind(id: "email", label: RegistryL10n.t("Email"), sfSymbol: "envelope"),
    RegistryTaskReferenceKind(id: "thread", label: RegistryL10n.t("Email thread"), sfSymbol: "envelope"),
    RegistryTaskReferenceKind(id: "event", label: RegistryL10n.t("Calendar event"), sfSymbol: "calendar"),
    RegistryTaskReferenceKind(id: "issue", label: RegistryL10n.t("GitHub issue"), sfSymbol: "smallcircle.filled.circle"),
    RegistryTaskReferenceKind(id: "task", label: RegistryL10n.t("Task"), sfSymbol: "checkmark.square"),
    RegistryTaskReferenceKind(id: "door", label: RegistryL10n.t("Starlings record"), sfSymbol: "arrow.up.right.square"),
    RegistryTaskReferenceKind(id: "url", label: RegistryL10n.t("Web page"), sfSymbol: "globe"),
    RegistryTaskReferenceKind(id: "file", label: RegistryL10n.t("File"), sfSymbol: "doc"),
  ]
  /// A kind this build does not know.
  static let otherKind: RegistryTaskReferenceKind = RegistryTaskReferenceKind(id: "", label: RegistryL10n.t("Reference"), sfSymbol: "link")
  static func kind(_ id: String) -> RegistryTaskReferenceKind { kinds.first { $0.id == id } ?? otherKind }
  /// The label of a role that shows one, by role.
  static let roleLabels: [String: String] = ["blocked_by": RegistryL10n.t("Blocked by"), "follow_up": RegistryL10n.t("Follow-up to")]
  static func open(name: String) -> String { RegistryL10n.format("Open %@", english: "Open %@", args: [name]) }
  static func createdFrom(name: String) -> String { RegistryL10n.format("Created from %@", english: "Created from %@", args: [name]) }
  static func limitReached(count: Int) -> String { RegistryL10n.format("This task already has %lld references.", english: "This task already has %lld references.", args: [count]) }
  static func suggestion(name: String) -> String { RegistryL10n.format("Add %@ as a reference", english: "Add %@ as a reference", args: [name]) }
  static func alsoIn(name: String) -> String { RegistryL10n.format("Also in %@", english: "Also in %@", args: [name]) }
  static let addPlaceholder: String = RegistryL10n.t("Paste a link")
  static let addConfirmTitle: String = RegistryL10n.t("Add")
  static let offersTitle: String = RegistryL10n.t("Links in this task")
  static let invalidMessage: String = RegistryL10n.t("Septena can’t add this. Paste a web link or a mail link.")
  static let failedMessage: String = RegistryL10n.t("Couldn’t add the reference.")
  static let alreadyTaskTitle: String = RegistryL10n.t("Already a task")
  /// The most links of one task's title and notes that show as suggestions.
  static let maxSuggestions = 3
}

/// Do: one task now (`registry/surfaces.json` `doing`, docs/DO_SPEC.md §3 to §5).
enum RegistryDoing {
  /// The lengths offered, in minutes.
  static let lengths: [Int] = [10, 25, 50]
  static let lastTimeTitle: String = RegistryL10n.t("Where you stopped")
  static let firstStepTitle: String = RegistryL10n.t("What’s the first step?")
  static let lengthTitle: String = RegistryL10n.t("Length")
  static let noLengthTitle: String = RegistryL10n.t("No length")
  static let stopNoteTitle: String = RegistryL10n.t("Where did you stop?")
  static let stopNoteSaveTitle: String = RegistryL10n.t("Save")
  static let stopNoteSkipTitle: String = RegistryL10n.t("Skip")
  static let openExitLabel: String = RegistryL10n.t("Doing now")
  static let capturePlaceholder: String = RegistryL10n.t("Add a thought to the Inbox")
  static let afterDoneTitle: String = RegistryL10n.t("Done. Here’s the next one on Today.")
  static let afterDoneEmptyTitle: String = RegistryL10n.t("Done. Today is clear.")
  static let detailsTitle: String = RegistryL10n.t("Details")
  /// The task page blocks the Details of the Do screen show, in order (`screen.details.blocks`).
  static let detailsBlocks: [String] = ["checklist", "notes", "attachments", "references"]
  static func lengthOption(count: Int) -> String { RegistryL10n.format("%lld min", english: "%lld min", args: [count]) }
  static func notice(title: String) -> String { RegistryL10n.format("Doing %@", english: "Doing %@", args: [title]) }
  static func stale(title: String) -> String { RegistryL10n.format("Still on %@?", english: "Still on %@?", args: [title]) }
  static func plannedEnd(count: Int) -> String { RegistryL10n.plural("%lld minutes are up.", count: count, one: "1 minute is up.", other: "%lld minutes are up.", args: [count]) }
  static func needsYou(count: Int) -> String { RegistryL10n.plural("%lld things need you", count: count, one: "1 thing needs you", other: "%lld things need you", args: [count]) }
  static func timesOnThis(count: Int) -> String { RegistryL10n.plural("%lld times on this", count: count, one: "First time on this", other: "%lld times on this", args: [count]) }
  /// The label of an exit (`doExit`) in the history.
  static let exitLabels: [String: String] = ["done": RegistryL10n.t("Done"), "stopped": RegistryL10n.t("Stopped for now"), "later": RegistryL10n.t("Moved to later"), "replaced": RegistryL10n.t("Switched to another task"), "closed": RegistryL10n.t("Ended")]
}

/// Waiting on a person (`registry/surfaces.json` `waiting`, docs/REVIEW_SPEC.md §6).
enum RegistryWaiting {
  static func label(name: String) -> String { RegistryL10n.format("Waiting on %@", english: "Waiting on %@", args: [name]) }
  static let sheetTitle: String = RegistryL10n.t("Waiting On")
  static let namePlaceholder: String = RegistryL10n.t("Name")
  static let confirmTitle: String = RegistryL10n.t("Save")
  static let checkBackTitle: String = RegistryL10n.t("Check back")
  static let noCheckBackTitle: String = RegistryL10n.t("No date")
  /// The check-back date Waiting On… offers, in days from today.
  static let defaultCheckBackDays = 7
}

/// Task row item IDs (`registry/surfaces.json` `taskRow`, ADR 0068).
enum RegistryTaskRowItemID: String, CaseIterable, Hashable, Sendable {
  case taskRowBoxToday = "taskRow.box.today"
  case taskRowBoxFaded = "taskRow.box.faded"
  case taskRowNotes = "taskRow.notes"
  case taskRowRestore = "taskRow.restore"
  case taskRowFadedActions = "taskRow.fadedActions"
  case taskRowAccept = "taskRow.accept"
  case taskRowTracked = "taskRow.tracked"
  case taskRowTrackedLink = "taskRow.trackedLink"
  case taskRowWaiting = "taskRow.waiting"
  case taskRowAssignee = "taskRow.assignee"
  case taskRowCompleted = "taskRow.completed"
  case taskRowCancelled = "taskRow.cancelled"
  case taskRowDeadline = "taskRow.deadline"
  case taskRowScheduled = "taskRow.scheduled"
  case taskRowTime = "taskRow.time"
  case taskRowChecklist = "taskRow.checklist"
  case taskRowTags = "taskRow.tags"
  case taskRowAttachments = "taskRow.attachments"
  case taskRowReminder = "taskRow.reminder"
  case taskRowRepeat = "taskRow.repeat"
  case taskRowStarred = "taskRow.starred"
}

/// One part of the task row (`registry/surfaces.json` `taskRow`, ADR 0068).
/// `color`/`alertColor` name tokens.json colors; nil color is the muted text color.
struct RegistryTaskRowItem: Sendable, Hashable, Identifiable {
  enum Form: String, Sendable { case plain, pill, glyph, button, tag }
  enum Face: String, Sendable { case mono, sans }
  let id: RegistryTaskRowItemID
  let form: Form
  let face: Face
  let sfSymbol: String?
  let color: String?
  let alertColor: String?
  /// Alpha of the item (`opacity`, default 1).
  let opacity: Double
  /// A box mark that lowers the title to the secondary text color (`titleTone`).
  let titleIsSecondary: Bool
  /// Alpha of the box outline while this box mark shows (`boxOpacity`, default 1).
  let boxOpacity: Double
}

/// The task row anatomy (`registry/surfaces.json` `taskRow`, ADR 0068): every row
/// draws the box marks, the title-end glyphs and the trailing items in this order.
enum RegistryTaskRow {
  static let boxMarks: [RegistryTaskRowItem] = [
    RegistryTaskRowItem(id: .taskRowBoxToday, form: .glyph, face: .sans, sfSymbol: "sun.max.fill", color: "todayAccent", alertColor: nil, opacity: 0.5, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowBoxFaded, form: .glyph, face: .sans, sfSymbol: nil, color: nil, alertColor: nil, opacity: 1, titleIsSecondary: true, boxOpacity: 0.4),
  ]
  /// Glyphs drawn inline right after the title text, never at the right edge.
  static let titleEnd: [RegistryTaskRowItem] = [
    RegistryTaskRowItem(id: .taskRowNotes, form: .glyph, face: .sans, sfSymbol: "text.alignleft", color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
  ]
  static let trailing: [RegistryTaskRowItem] = [
    RegistryTaskRowItem(id: .taskRowRestore, form: .button, face: .sans, sfSymbol: "arrow.uturn.backward", color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowFadedActions, form: .button, face: .sans, sfSymbol: nil, color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowAccept, form: .button, face: .sans, sfSymbol: nil, color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowTracked, form: .pill, face: .sans, sfSymbol: "arrow.up.forward.square", color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowTrackedLink, form: .pill, face: .sans, sfSymbol: "arrow.up.forward.square", color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowWaiting, form: .pill, face: .sans, sfSymbol: "hourglass", color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowAssignee, form: .pill, face: .sans, sfSymbol: "person", color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowCompleted, form: .plain, face: .mono, sfSymbol: "checkmark.circle", color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowCancelled, form: .plain, face: .mono, sfSymbol: nil, color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowDeadline, form: .plain, face: .mono, sfSymbol: "flag", color: nil, alertColor: "overdueRed", opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowScheduled, form: .plain, face: .mono, sfSymbol: "calendar", color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowTime, form: .plain, face: .mono, sfSymbol: "clock", color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowChecklist, form: .plain, face: .mono, sfSymbol: "checklist", color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowTags, form: .tag, face: .sans, sfSymbol: nil, color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowAttachments, form: .plain, face: .mono, sfSymbol: "paperclip", color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowReminder, form: .glyph, face: .mono, sfSymbol: "bell", color: nil, alertColor: "overdueRed", opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowRepeat, form: .glyph, face: .sans, sfSymbol: "arrow.clockwise", color: nil, alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
    RegistryTaskRowItem(id: .taskRowStarred, form: .glyph, face: .sans, sfSymbol: "star", color: "todayAccent", alertColor: nil, opacity: 1, titleIsSecondary: false, boxOpacity: 1),
  ]
  /// The item with `id` (a box mark or a trailing item).
  static func item(_ id: RegistryTaskRowItemID) -> RegistryTaskRowItem {
    guard let i = (boxMarks + titleEnd + trailing).first(where: { $0.id == id }) else { preconditionFailure("unknown task row item \(id.rawValue)") }
    return i
  }
}

/// The one Review row (`registry/surfaces.json` `reviewRow`, docs/REVIEW_SPEC.md §2.1).
enum RegistryReviewRow {
  /// The context line shows at most this many lines, then truncates.
  static let contextMaxLines = 2
  static let historyTitle: String = RegistryL10n.t("Decision history")
  static let historyEmpty: String = RegistryL10n.t("No decisions yet.")
  static let historyMore: String = RegistryL10n.t("Show more")
  static let historyRetry: String = RegistryL10n.t("Retry")
  static let historyDone: String = RegistryL10n.t("Done")
  static let historyAccepted: String = RegistryL10n.t("Accepted")
  static let historyReturned: String = RegistryL10n.t("Sent back")
  static let historyAutoVerified: String = RegistryL10n.t("Auto-verified")
  static let historyReopen: String = RegistryL10n.t("Reopen")
  static let historyReopened: String = RegistryL10n.t("Reopened")
  static let historyReopenExpired: String = RegistryL10n.t("Reopen window ended")
  static let historyReceiptProducer: String = RegistryL10n.t("Producer")
  static let historyReceiptVerifier: String = RegistryL10n.t("Verifier")
  static let historyReceiptCheck: String = RegistryL10n.t("Check")
  static let historyReceiptEvidence: String = RegistryL10n.t("Evidence")
  static let historyReceiptRollback: String = RegistryL10n.t("Rollback")
  static let clearStateTitle: String = RegistryL10n.t("Nothing waiting on you")
  static let turnYoursTitle: String = RegistryL10n.t("Your turn")
  static let turnAgentTitle: String = RegistryL10n.t("Agent’s turn")
  static let turnOthersTitle: String = RegistryL10n.t("Others & elsewhere")
  /// Queue position indicator ("1 of 4") while stepping through Needs you.
  static func queueProgress(position: Int, total: Int) -> String { RegistryL10n.format("reviewRow.queueProgress", english: "%@ of %@", args: [String(position), String(total)]) }
  /// Accessibility label for the attached image preview above Accept (#1915).
  static func imagePreviewAccessibilityLabel(name: String) -> String { RegistryL10n.format("Attached image: %@", english: "Attached image: %@", args: [name]) }
  /// The age on the meta line for a Review group id ("asked 4 hours ago"), nil for a group with no age.
  static func age(group: String, ago: String) -> String? {
    switch group {
    case "questions": return RegistryL10n.format("asked %@", english: "asked %@", args: [ago])
    case "finished": return RegistryL10n.format("handed over %@", english: "handed over %@", args: [ago])
    case "failed": return RegistryL10n.format("failed %@", english: "failed %@", args: [ago])
    case "waiting": return RegistryL10n.format("started waiting %@", english: "started waiting %@", args: [ago])
    case "working": return RegistryL10n.format("updated %@", english: "updated %@", args: [ago])
    case "queued": return RegistryL10n.format("updated %@", english: "updated %@", args: [ago])
    case "stopped": return RegistryL10n.format("updated %@", english: "updated %@", args: [ago])
    case "tracked": return RegistryL10n.format("tracked %@", english: "tracked %@", args: [ago])
    default: return nil
    }
  }
}

/// Compact "Needs your call" band at the top of Today (`registry/surfaces.json` `todayCallsBand`, docs/TODAY_CALLS_BAND_SPEC.md).
enum RegistryTodayCallsBand {
  static let maxRows = 3
  static let title: String = RegistryL10n.t("Needs your call")
  static let openReviewLabel: String = RegistryL10n.t("Open Review")
  static func overflow(count: Int) -> String { RegistryL10n.format("Show all %lld in Review", english: "Show all %lld in Review", args: [String(count)]) }
}

/// The notes on a project's or an area's page (`registry/surfaces.json` `placeNotes`).
enum RegistryPlaceNotes {
  /// Lines of the folded notes.
  static let previewLines = 3
  static let showMoreTitle: String = RegistryL10n.t("Show more")
  static let showLessTitle: String = RegistryL10n.t("Show less")
  static let projectPlaceholder: String = RegistryL10n.t("Goal, decisions, who's involved. Your agents read this first.")
  static let areaPlaceholder: String = RegistryL10n.t("What this area covers. Your agents read this first.")
  static func proposalHeading(agent: String) -> String { RegistryL10n.format("%@ suggested a notes update", english: "%@ suggested a notes update", args: [agent]) }
  static let proposalAcceptTitle: String = RegistryL10n.t("Accept")
  static let proposalRejectTitle: String = RegistryL10n.t("Reject")
  static let proposalNoChangesTitle: String = RegistryL10n.t("No changes to the brief.")
  static let proposalLogPreservedHintTitle: String = RegistryL10n.t("Entries under ## Log stay untouched.")
  static let proposalUndoAcceptTitle: String = RegistryL10n.t("Accept Notes Suggestion")
  static let proposalUndoRejectTitle: String = RegistryL10n.t("Reject Notes Suggestion")
}

/// A button of the phone top bar (`registry/surfaces.json` `topBar`).
enum RegistryTopBarItem: String {
  case settings, back, more, star, search
}

/// The phone top bar: the buttons each screen shows, in order, as groups (`registry/surfaces.json` `topBar`).
enum RegistryTopBar {
  enum Screen { case listsHome, list }
  static func leading(_ screen: Screen) -> [[RegistryTopBarItem]] {
    switch screen {
    case .listsHome: return [[.settings]]
    case .list: return [[.back]]
    }
  }
  static func trailing(_ screen: Screen) -> [[RegistryTopBarItem]] {
    switch screen {
    case .listsHome: return [[.more], [.search]]
    case .list: return [[.more, .star], [.search]]
    }
  }
}

/// Shared projects (`registry/surfaces.json` `sharing`).
enum RegistrySharing {
  static let title: String = RegistryL10n.t("Share Project")
  static let intro: String = RegistryL10n.t("Members see and edit this project's tasks, sections, deadlines and notes. Files, reminders and agent conversations stay private, and everyone keeps their own Today and When.")
  static let name: String = RegistryL10n.t("Your name")
  static let start: String = RegistryL10n.t("Share Project")
  static let members: String = RegistryL10n.t("Members")
  static let owner: String = RegistryL10n.t("Owner")
  static let you: String = RegistryL10n.t("You")
  static let invite: String = RegistryL10n.t("Invite Someone")
  static let inviteNote: String = RegistryL10n.t("Each link works for one person and lasts 7 days.")
  static let invites: String = RegistryL10n.t("Unused invites")
  static let expires: String = RegistryL10n.t("Expires")
  static let revoke: String = RegistryL10n.t("Revoke")
  static let remove: String = RegistryL10n.t("Remove")
  static let stop: String = RegistryL10n.t("Stop Sharing")
  static let stopDetail: String = RegistryL10n.t("The other members lose this project. You keep it and its tasks.")
  static let leave: String = RegistryL10n.t("Leave Project")
  static let leaveDetail: String = RegistryL10n.t("The project leaves your account. Everyone else keeps it.")
  static let joinTitle: String = RegistryL10n.t("Join a Shared Project")
  static let joinLink: String = RegistryL10n.t("Invite link")
  static let joinDetail: String = RegistryL10n.t("Joining is free.")
  static let sharedBy: String = RegistryL10n.t("Shared by")
  static let join: String = RegistryL10n.t("Join")
  static let invalid: String = RegistryL10n.t("This invite no longer works. Ask for a new link.")
  static let full: String = RegistryL10n.t("This project has no room for another member or invite.")
  static let signInFirst: String = RegistryL10n.t("Sign in to Septena first.")
  static let failed: String = RegistryL10n.t("Could not reach Septena.")
  static let nobody: String = RegistryL10n.t("Nobody")
}

/// The avatar editor (`registry/surfaces.json` `avatar`, #857).
enum RegistryAvatar {
  static let title: String = RegistryL10n.t("Avatar")
  static let maxPhotoBytes = 262144
  static let photoSize = 256
  static let maxInitials = 3
  static let edit: String = RegistryL10n.t("Edit Avatar")
  static let photo: String = RegistryL10n.t("Photo")
  static let emoji: String = RegistryL10n.t("Emoji")
  static let initials: String = RegistryL10n.t("Initials")
  static let color: String = RegistryL10n.t("Color")
  static let choosePhoto: String = RegistryL10n.t("Choose a Photo")
  static let usePhoto: String = RegistryL10n.t("Use Photo")
  static let removePhoto: String = RegistryL10n.t("Remove Photo")
  static let cropHint: String = RegistryL10n.t("Drag and zoom to fit the photo in the circle.")
  static let emojiHint: String = RegistryL10n.t("Pick one emoji.")
  static let initialsHint: String = RegistryL10n.t("ABC")
  static let save: String = RegistryL10n.t("Save")
  static let cancel: String = RegistryL10n.t("Cancel")
  static let photoPending: String = RegistryL10n.t("The photo uploads when this device is online.")
  static let photoTooLarge: String = RegistryL10n.t("This photo is too big. Pick one under 5 MB.")
  static let photoFailed: String = RegistryL10n.t("The photo did not upload. Try again.")
}

/// Sign-in by device approval (`registry/surfaces.json` `deviceSignIn`).
enum RegistryDeviceSignIn {
  static let title: String = RegistryL10n.t("Sign in to Septena")
  static let intro: String = RegistryL10n.t("Use a device where Septena is already signed in.")
  static let start: String = RegistryL10n.t("Get a sign-in code")
  static let approve: String = RegistryL10n.t("On a device where you are already signed in, open Septena and go to Settings ▸ Account ▸ Approve a device sign-in. If that device has Scan Code, point its camera at this screen. Otherwise type this code there:")
  static let lifetime: String = RegistryL10n.t("The code works for 10 minutes. After you approve it, this screen continues by itself.")
  static let expired: String = RegistryL10n.t("The code expired.")
  static let unreachable: String = RegistryL10n.t("Could not reach Septena.")
  static let retry: String = RegistryL10n.t("Get a new code")
  static let generating: String = RegistryL10n.t("Getting a sign-in code…")
  static let awaiting: String = RegistryL10n.t("Waiting for approval…")
  static let countdown: String = RegistryL10n.t("Expires in {time}")
  static let declined: String = RegistryL10n.t("The other device declined this sign-in.")
}

/// The question before a sign-in replaces another account's tasks (`registry/surfaces.json` `accountSwitch`).
enum RegistryAccountSwitch {
  static let title: String = RegistryL10n.t("Replace the tasks on this device?")
  static let body: String = RegistryL10n.t("You signed in with a different account. The tasks on this device belong to the account you used before. They are removed from this device, and this account’s tasks take their place.")
  static let failedReplace: String = RegistryL10n.t("The tasks on this device could not be removed, so nothing was replaced. Sign in again to try once more.")
  static let tasksOne: String = RegistryL10n.t("1 task is on this device.")
  static let tasksOther: String = RegistryL10n.t("{count} tasks are on this device.")
  static let unsentOne: String = RegistryL10n.t("1 change was not sent yet and will be lost.")
  static let unsentOther: String = RegistryL10n.t("{count} changes were not sent yet and will be lost.")
  static let export: String = RegistryL10n.t("Export a Backup First")
  static let replace: String = RegistryL10n.t("Replace")
  static let cancel: String = RegistryL10n.t("Cancel")
}

/// Contact Support's screen (`registry/surfaces.json` `support`, ADR 0054).
enum RegistrySupport {
  static let title: String = RegistryL10n.t("Contact Support")
  static let helpHint: String = RegistryL10n.t("Most answers are in Help.")
  static let helpLink: String = RegistryL10n.t("Open Help")
  static let getHelp: String = RegistryL10n.t("Get help")
  static let replyPush: String = RegistryL10n.t("Support replied")
  static let messageLabel: String = RegistryL10n.t("Message")
  static let messagePlaceholder: String = RegistryL10n.t("What happened, and what did you expect?")
  static let emailFieldLabel: String = RegistryL10n.t("Email")
  static let emailDetail: String = RegistryL10n.t("We need your email to reply.")
  static let diagnosticsLabel: String = RegistryL10n.t("Include diagnostics")
  static let diagnosticsDetail: String = RegistryL10n.t("Adds your device, Septena version and sync status. It never includes your tasks.")
  static let send: String = RegistryL10n.t("Send")
  static let sending: String = RegistryL10n.t("Sending…")
  static let sent: String = RegistryL10n.t("Sent. The reply shows here.")
  static let sendFailed: String = RegistryL10n.t("Couldn't send your message.")
  static let sendAgain: String = RegistryL10n.t("Send Again")
  static let noMessages: String = RegistryL10n.t("No messages yet.")
  static let fromYou: String = RegistryL10n.t("You")
  static let fromSeptena: String = RegistryL10n.t("Septena")
  static let emailRequired: String = RegistryL10n.t("Enter your email so we can reply.")
  static let tooManyMessages: String = RegistryL10n.t("Too many messages. Try again later.")
  static let unreadReply: String = RegistryL10n.t("New reply")
  static let closeTitle: String = RegistryL10n.t("Done")
  static let screenshotAdd: String = RegistryL10n.t("Add Screenshot")
  static let screenshotChoose: String = RegistryL10n.t("Choose Image…")
  static let screenshotRemove: String = RegistryL10n.t("Remove Screenshot")
  static let screenshotDetail: String = RegistryL10n.t("Shows where you were. Check it before you send: it can show your tasks.")
  static let screenshotTooLarge: String = RegistryL10n.t("The image must be 5 MB or smaller.")
  static let betaTitle: String = RegistryL10n.t("Send Beta Feedback")
  static let betaPlaceholder: String = RegistryL10n.t("What broke, what confused you, what worked well?")
  static let betaDiagnosticsDetail: String = RegistryL10n.t("Beta feedback always includes diagnostics: your device, Septena version, sync status, the screen you were on and the app log. It never includes your tasks, except what the screenshot shows.")
  static let betaButtonLabel: String = RegistryL10n.t("Beta feedback")
  static let betaButtonHide: String = RegistryL10n.t("Hide Feedback Button")
  static let betaButtonHidden: String = RegistryL10n.t("To show the button again, open Settings, then Beta.")
}

/// One weekday pill in the Repeat picker (`surfaces.json` `taskDetail.weekdays`).
struct RegistryRepeatWeekday: Sendable, Hashable {
  let value: Int
  let title: String
  let shortTitle: String
}

/// One integer-tagged choice in the Repeat picker (`surfaces.json` `taskDetail`).
struct RegistryLabeledIntOption: Sendable, Hashable {
  let value: Int
  let title: String
}

/// Date, reminder, repeat, move and checklist picker copy (`surfaces.json` `taskDateBoard` & `taskDetail`, #1604).
enum RegistryTaskPickers {
  static let timeLabel: String = RegistryL10n.t("Time")
  static let startTimeLabel: String = RegistryL10n.t("Start time")
  static let clearTimeTitle: String = RegistryL10n.t("Clear")
  static let typedDateHint: String = RegistryL10n.t("Type a date: tomorrow, fri, +3, dec 4")
  static let typedDateNoMatch: String = RegistryL10n.t("Not a date")
  static func calendarSetDate(date: String) -> String { RegistryL10n.format("Set %@", english: "Set %@", args: [date]) }
  static let reminderTitle: String = RegistryL10n.t("Reminder")
  static let reminderNotificationsOff: String = RegistryL10n.t("Notifications are off. Open Settings")
  static let reminderRemindAt: String = RegistryL10n.t("Remind at")
  static let reminderTimeZoneOptions: String = RegistryL10n.t("Time zone options…")
  static let reminderHideTimeZoneOptions: String = RegistryL10n.t("Hide time zone options")
  static let reminderFixedTimeZone: String = RegistryL10n.t("Fixed time zone")
  static let reminderFixedTimeZoneDetail: String = RegistryL10n.t("Fixed time zone (fires at exact instant)")
  static let reminderFloatingTimeZoneDetail: String = RegistryL10n.t("Floating local time (follows device time zone)")
  static let reminderClear: String = RegistryL10n.t("Clear Reminder")
  static let reminderCustomLabel: String = RegistryL10n.t("Custom")
  static let reminderSet: String = RegistryL10n.t("Set Reminder")
  static let reminderInOneHour: String = RegistryL10n.t("In 1 hour")
  static let reminderTonight: String = RegistryL10n.t("Tonight 18:00")
  static let reminderTomorrow: String = RegistryL10n.t("Tomorrow 09:00")
  static let reminderNotificationTitle: String = RegistryL10n.t("Task Reminder")
  static let reminderComplete: String = RegistryL10n.t("Complete")
  static let reminderSnooze15m: String = RegistryL10n.t("Snooze 15 min")
  static let reminderSnooze1h: String = RegistryL10n.t("Snooze 1 hour")
  static let repeatDaily: String = RegistryL10n.t("Daily")
  static let repeatWeekdaysChip: String = RegistryL10n.t("Weekdays")
  static let repeatWeekdaysPreset: String = RegistryL10n.t("Weekdays (Monday to Friday)")
  static let repeatWeekly: String = RegistryL10n.t("Weekly")
  static let repeatMonthly: String = RegistryL10n.t("Monthly")
  static let repeatYearly: String = RegistryL10n.t("Yearly")
  static let repeatEvery: String = RegistryL10n.t("Every")
  static let repeatEveryA11y: String = RegistryL10n.t("Repeat every")
  static let repeatUnitLabel: String = RegistryL10n.t("Unit")
  static let repeatWeekdayLabel: String = RegistryL10n.t("Weekday")
  static let repeatAfterCompletionOption: String = RegistryL10n.t("after completion")
  static let repeatOnScheduledDateOption: String = RegistryL10n.t("on scheduled date")
  static let repeatAfterCompletionSentence: String = RegistryL10n.t("after it’s checked off.")
  static let repeatAfterScheduledSentence: String = RegistryL10n.t("after the scheduled date.")
  static let repeatAfterCompletionRow: String = RegistryL10n.t("After it’s checked off")
  static let repeatOnScheduledDateRow: String = RegistryL10n.t("On the scheduled date")
  static let repeatOnScheduledDateUnavailable: String = RegistryL10n.t("On the scheduled date (set a When date first)")
  static let repeatCustomOptions: String = RegistryL10n.t("Custom options")
  static let repeatHideCustomOptions: String = RegistryL10n.t("Hide custom options")
  static let repeatMonthlyRuleLabel: String = RegistryL10n.t("Repeat pattern")
  static let repeatDayLabel: String = RegistryL10n.t("Day")
  static let repeatDayOfMonthLabel: String = RegistryL10n.t("Day of month")
  static let repeatLastDay: String = RegistryL10n.t("Last day")
  static let repeatOnThe: String = RegistryL10n.t("On the")
  static let repeatOrdinalLabel: String = RegistryL10n.t("Ordinal")
  static let repeatNoScheduleForFixed: String = RegistryL10n.t("Choose a date to repeat on a fixed schedule.")
  static let repeatDontRepeat: String = RegistryL10n.t("Don’t Repeat")
  static func repeatUnitName(_ unit: String, count: Int) -> String {
    switch unit {
    case "day": return count == 1 ? RegistryL10n.t("day") : RegistryL10n.t("days")
    case "week": return count == 1 ? RegistryL10n.t("week") : RegistryL10n.t("weeks")
    case "month": return count == 1 ? RegistryL10n.t("month") : RegistryL10n.t("months")
    case "year": return count == 1 ? RegistryL10n.t("year") : RegistryL10n.t("years")
    default: return unit
    }
  }
  static func repeatNextInline(summary: String, date: String) -> String { RegistryL10n.format("%@ · Next: %@", english: "%@ · Next: %@", args: [summary, date]) }
  static func repeatNextSentence(date: String) -> String { RegistryL10n.format("Next: %@.", english: "Next: %@.", args: [date]) }
  static func repeatSummaryCustom(summary: String) -> String { RegistryL10n.format("Repeats: %@.", english: "Repeats: %@.", args: [summary]) }
  static func repeatSummaryAfterCompletion(count: Int, unit: String) -> String { RegistryL10n.format("A new copy appears %lld %@ after this one is checked off.", english: "A new copy appears %lld %@ after this one is checked off.", args: [count, unit]) }
  static func repeatSummaryFixedSchedule(count: Int, unit: String) -> String { RegistryL10n.format("A new copy appears %lld %@ after the scheduled date.", english: "A new copy appears %lld %@ after the scheduled date.", args: [count, unit]) }
  static func repeatMixedSelectionSummary(count: Int) -> String { RegistryL10n.format("%lld tasks with different repeat settings. Only the settings you change will be updated.", english: "%lld tasks with different repeat settings. Only the settings you change will be updated.", args: [count]) }
  static func repeatAppliesToCount(count: Int) -> String { RegistryL10n.format("Applies to %lld tasks.", english: "Applies to %lld tasks.", args: [count]) }
  static let repeatWeekdays: [RegistryRepeatWeekday] = [
    RegistryRepeatWeekday(value: 2, title: RegistryL10n.t("Monday"), shortTitle: "M"),
    RegistryRepeatWeekday(value: 3, title: RegistryL10n.t("Tuesday"), shortTitle: "T"),
    RegistryRepeatWeekday(value: 4, title: RegistryL10n.t("Wednesday"), shortTitle: "W"),
    RegistryRepeatWeekday(value: 5, title: RegistryL10n.t("Thursday"), shortTitle: "T"),
    RegistryRepeatWeekday(value: 6, title: RegistryL10n.t("Friday"), shortTitle: "F"),
    RegistryRepeatWeekday(value: 7, title: RegistryL10n.t("Saturday"), shortTitle: "S"),
    RegistryRepeatWeekday(value: 1, title: RegistryL10n.t("Sunday"), shortTitle: "S"),
  ]
  static let repeatCalendarWeekdays: [RegistryLabeledIntOption] = [
    RegistryLabeledIntOption(value: 1, title: RegistryL10n.t("Sunday")),
    RegistryLabeledIntOption(value: 2, title: RegistryL10n.t("Monday")),
    RegistryLabeledIntOption(value: 3, title: RegistryL10n.t("Tuesday")),
    RegistryLabeledIntOption(value: 4, title: RegistryL10n.t("Wednesday")),
    RegistryLabeledIntOption(value: 5, title: RegistryL10n.t("Thursday")),
    RegistryLabeledIntOption(value: 6, title: RegistryL10n.t("Friday")),
    RegistryLabeledIntOption(value: 7, title: RegistryL10n.t("Saturday")),
  ]
  static let repeatOrdinals: [RegistryLabeledIntOption] = [
    RegistryLabeledIntOption(value: 1, title: RegistryL10n.t("1st")),
    RegistryLabeledIntOption(value: 2, title: RegistryL10n.t("2nd")),
    RegistryLabeledIntOption(value: 3, title: RegistryL10n.t("3rd")),
    RegistryLabeledIntOption(value: 4, title: RegistryL10n.t("4th")),
    RegistryLabeledIntOption(value: -1, title: RegistryL10n.t("Last")),
  ]
  static func repeatMonthlyRuleTitle(_ value: String) -> String {
    switch value {
    case "anchor": return RegistryL10n.t("Same day")
    case "dayOfMonth": return RegistryL10n.t("On day")
    case "ordinal": return RegistryL10n.t("Ordinal")
    default: return value
    }
  }
  static let moveSearchPlaceholder: String = RegistryL10n.t("Search")
  static func moveBulkTitle(count: Int) -> String { RegistryL10n.format("Move %lld Tasks", english: "Move %lld Tasks", args: [count]) }
  static let checklistItemPlaceholder: String = RegistryL10n.t("Checklist item")
  static let checklistAddStep: String = RegistryL10n.t("Add step")
  static let checklistAddStepA11y: String = RegistryL10n.t("Add checklist step")
  static let checklistDeleteStepA11y: String = RegistryL10n.t("Delete step")
  static let checklistDeleteStepMenu: String = RegistryL10n.t("Delete Step")
  static let checklistMoveUp: String = RegistryL10n.t("Move Up")
  static let checklistMoveDown: String = RegistryL10n.t("Move Down")
  static let checklistUntitledStep: String = RegistryL10n.t("Untitled step")
  static let checklistCheckedState: String = RegistryL10n.t("checked")
  static let checklistUncheckedState: String = RegistryL10n.t("unchecked")
  static func checklistItemA11y(title: String, index: String, total: String, state: String) -> String { RegistryL10n.format("%@, checklist item %@ of %@, %@", english: "%@, checklist item %@ of %@, %@", args: [title, index, total, state]) }
}

/// Tag picker and Manage Tags copy (`registry/surfaces.json` `taskTagsPicker`, #1604).
enum RegistryTagsPicker {
  static let filterPlaceholder: String = RegistryL10n.t("Filter or create tag…")
  static let addTitle: String = RegistryL10n.t("Add")
  static let emptyTitle: String = RegistryL10n.t("No tags yet")
  static let emptyDetail: String = RegistryL10n.t("Type a name above and press Return to create your first tag.")
  static let emptyDetailCompact: String = RegistryL10n.t("Type a name and press Return to create a tag.")
  static let manageTitle: String = RegistryL10n.t("Manage…")
  static let manageTagsTitle: String = RegistryL10n.t("Manage Tags")
  static let manageTagsAction: String = RegistryL10n.t("Manage Tags…")
  static let newTagPlaceholder: String = RegistryL10n.t("New tag…")
  static let manageEmptyDetail: String = RegistryL10n.t("No tags yet. Tags stay hidden across Septena until you create one.")
  static let manageFooter: String = RegistryL10n.t("Renaming a tag updates every task immediately. Deleting a tag removes the tag without touching your tasks.")
  static let renameMenu: String = RegistryL10n.t("Rename…")
  static let colorMenu: String = RegistryL10n.t("Color")
  static let mergeIntoMenu: String = RegistryL10n.t("Merge into…")
  static let deleteTag: String = RegistryL10n.t("Delete Tag")
  static let renameTagTitle: String = RegistryL10n.t("Rename Tag")
  static let tagNamePlaceholder: String = RegistryL10n.t("Tag name")
  static func create(name: String) -> String { RegistryL10n.format("Create “%@”", english: "Create “%@”", args: [name]) }
  static func actionsForTag(name: String) -> String { RegistryL10n.format("Actions for %@", english: "Actions for %@", args: [name]) }
}

/// Siri, Shortcuts and widget App Intents copy and icon IDs (`registry/surfaces.json` `appIntents`, #1607).
enum RegistryAppIntents {
  static let errorEmptyTitle: String = RegistryL10n.t("Please provide a task title.")
  static let errorTaskNotFound: String = RegistryL10n.t("That task could not be found in Septena.")
  static let errorNotSaved: String = RegistryL10n.t("Septena could not save that.")
  static let entityTask: String = RegistryL10n.t("Task")
  static let entityArea: String = RegistryL10n.t("Area")
  static let entityProject: String = RegistryL10n.t("Project")
  static let entityTaskList: String = RegistryL10n.t("Task List")
  static let entityClaude: String = RegistryL10n.t("Claude")
  static let entitySeptena: String = RegistryL10n.t("Septena")
  static let fieldTitle: String = RegistryL10n.t("Title")
  static let fieldNotes: String = RegistryL10n.t("Notes")
  static let fieldToday: String = RegistryL10n.t("Today")
  static let fieldCompleted: String = RegistryL10n.t("Completed")
  static let fieldAssignedToClaude: String = RegistryL10n.t("Assigned to Claude")
  static let fieldScheduledDate: String = RegistryL10n.t("Scheduled Date")
  static let fieldProject: String = RegistryL10n.t("Project")
  static let fieldArea: String = RegistryL10n.t("Area")
  static let fieldEmoji: String = RegistryL10n.t("Emoji")
  static let fieldAssignToClaude: String = RegistryL10n.t("Assign to Claude")
  static let fieldNoteForClaude: String = RegistryL10n.t("Note for Claude")
  static let fieldTask: String = RegistryL10n.t("Task")
  static let fieldNote: String = RegistryL10n.t("Note")
  static let fieldDate: String = RegistryL10n.t("Date")
  static let fieldStep: String = RegistryL10n.t("Step")
  static let fieldTaskId: String = RegistryL10n.t("Task ID")
  static let fieldSessionId: String = RegistryL10n.t("Session ID")
  static let intentAddTaskTitle: String = RegistryL10n.t("Add Task")
  static let intentAddTaskDescription: String = RegistryL10n.t("Creates a new task in Septena, optionally filed in an area or project, scheduled for Today or a specific date, or assigned directly to Claude.")
  static let intentAddTaskTitlePrompt: String = RegistryL10n.t("What's the task?")
  static let intentCompleteTaskTitle: String = RegistryL10n.t("Complete Task")
  static let intentCompleteTaskDescription: String = RegistryL10n.t("Marks a task as completed in Septena.")
  static let intentCompleteTaskPrompt: String = RegistryL10n.t("Which task would you like to complete?")
  static let intentShowTodayTitle: String = RegistryL10n.t("Show Today")
  static let intentShowTodayDescription: String = RegistryL10n.t("Opens Septena to your Today task list.")
  static let intentOpenTaskConversationTitle: String = RegistryL10n.t("Open Task Conversation")
  static let intentOpenTaskConversationDescription: String = RegistryL10n.t("Opens a task and its conversation in Septena.")
  static let intentOpenTaskConversationPrompt: String = RegistryL10n.t("Which task conversation would you like to open?")
  static let intentAssignTaskToClaudeTitle: String = RegistryL10n.t("Assign Task to Claude")
  static let intentAssignTaskToClaudeDescription: String = RegistryL10n.t("Assigns a task to Claude so your connected agent can pick it up.")
  static let intentAssignTaskToClaudePrompt: String = RegistryL10n.t("Which task should be assigned to Claude?")
  static let intentOpenTaskTitle: String = RegistryL10n.t("Open Task")
  static let intentOpenProjectTitle: String = RegistryL10n.t("Open Project")
  static let intentOpenAreaTitle: String = RegistryL10n.t("Open Area")
  static let intentMoveTaskToTodayTitle: String = RegistryL10n.t("Move Task to Today")
  static let intentMoveTaskToTodayDescription: String = RegistryL10n.t("Puts a task on Today.")
  static let intentScheduleTaskTitle: String = RegistryL10n.t("Schedule Task")
  static let intentScheduleTaskDescription: String = RegistryL10n.t("Plans a task for a day.")
  static let intentScheduleTaskDatePrompt: String = RegistryL10n.t("For which day?")
  static let intentMoveTaskToProjectTitle: String = RegistryL10n.t("Move Task to Project")
  static let intentMoveTaskToProjectDescription: String = RegistryL10n.t("Files a task in a project.")
  static let intentMoveTaskToProjectPrompt: String = RegistryL10n.t("To which project?")
  static let intentAddChecklistStepTitle: String = RegistryL10n.t("Add Checklist Step")
  static let intentAddChecklistStepDescription: String = RegistryL10n.t("Adds a step to a task's checklist.")
  static let intentAddChecklistStepPrompt: String = RegistryL10n.t("What's the step?")
  static let intentAddChecklistStepTaskPrompt: String = RegistryL10n.t("To which task?")
  static let intentDoTaskTitle: String = RegistryL10n.t("Do Task")
  static let intentDoTaskDescription: String = RegistryL10n.t("Starts a Do for a task.")
  static let intentStopDoingTitle: String = RegistryL10n.t("Stop Doing")
  static let intentStopDoingDescription: String = RegistryL10n.t("Stops the open Do for now.")
  static let intentWhichTaskPrompt: String = RegistryL10n.t("Which task?")
  static let intentWidgetConfigTitle: String = RegistryL10n.t("Septena Tasks")
  static let intentWidgetConfigDescription: String = RegistryL10n.t("Choose which list to show in the widget. Defaults to Today.")
  static let intentWidgetCompleteDescription: String = RegistryL10n.t("Marks a task done from a Septena widget.")
  static let intentWidgetReopenTitle: String = RegistryL10n.t("Reopen Task")
  static let intentWidgetReopenDescription: String = RegistryL10n.t("Opens a task again from a Septena widget.")
  static let shortcutMoveToToday: String = RegistryL10n.t("Move to Today")
  static let shortcutTaskConversation: String = RegistryL10n.t("Task Conversation")
  static let shortcutAssignToClaude: String = RegistryL10n.t("Assign to Claude")
  static let shortcutPhrases: [String: [String]] = [
    "addTask": ["Add a task in {app}", "Add task to {app}", "Create a task in {app}"],
    "completeTask": ["Complete a task in {app}", "Mark a task done in {app}", "Finish a task in {app}"],
    "showToday": ["Show Today in {app}", "Open Today in {app}", "Show my tasks for today in {app}"],
    "moveToToday": ["Move a task to Today in {app}", "Put a task on Today in {app}"],
    "scheduleTask": ["Schedule a task in {app}", "Defer a task in {app}"],
    "doTask": ["Start a task in {app}", "Do a task in {app}"],
    "taskConversation": ["Open a task conversation in {app}", "Open task chat in {app}"],
    "assignToClaude": ["Assign a task to Claude in {app}", "Hand a task to Claude in {app}", "Send a task to Claude in {app}"],
  ]
  static let shortcutIcons: [String: String] = [
    "addTask": "action.add_circle",
    "completeTask": "action.complete",
    "showToday": "list.today",
    "moveToToday": "action.today_add",
    "scheduleTask": "action.schedule",
    "doTask": "action.do",
    "taskConversation": "settings.claude",
    "assignToClaude": "list.agent",
  ]
  static func dialogAddedTo(title: String, destination: String) -> String { RegistryL10n.format("Added “%@” to %@.", english: "Added “%@” to %@.", args: [title, destination]) }
  static func dialogAddedToAndAssigned(title: String, destination: String) -> String { RegistryL10n.format("Added “%@” to %@ and assigned it to Claude.", english: "Added “%@” to %@ and assigned it to Claude.", args: [title, destination]) }
  static func dialogAlreadyCompleted(title: String) -> String { RegistryL10n.format("“%@” is already completed.", english: "“%@” is already completed.", args: [title]) }
  static func dialogCompleted(title: String) -> String { RegistryL10n.format("Completed “%@”.", english: "Completed “%@”.", args: [title]) }
  static func dialogAssignedToClaude(title: String) -> String { RegistryL10n.format("Assigned “%@” to Claude.", english: "Assigned “%@” to Claude.", args: [title]) }
  static func dialogOnToday(title: String) -> String { RegistryL10n.format("“%@” is on Today.", english: "“%@” is on Today.", args: [title]) }
  static func dialogScheduledFor(title: String, date: String) -> String { RegistryL10n.format("Scheduled “%@” for %@.", english: "Scheduled “%@” for %@.", args: [title, date]) }
  static func dialogMovedToProject(title: String, project: String) -> String { RegistryL10n.format("Moved “%@” to %@.", english: "Moved “%@” to %@.", args: [title, project]) }
  static func dialogAddedChecklistStep(title: String) -> String { RegistryL10n.format("Added a step to “%@”.", english: "Added a step to “%@”.", args: [title]) }
  static func dialogDoing(title: String) -> String { RegistryL10n.format("Doing “%@”.", english: "Doing “%@”.", args: [title]) }
  static let dialogNoDoOpen: String = RegistryL10n.t("No Do is open.")
  static let dialogStopped: String = RegistryL10n.t("Stopped.")
}

/// Task list, sidebar, inspector, composer, conversation, undo and a11y chrome copy (`registry/surfaces.json` `taskChrome`, #1606).
enum RegistryTaskChrome {
  static let composerPastedImageTitle: String = RegistryL10n.t("Image")
  static let composerAttachFailedTitle: String = RegistryL10n.t("Couldn't attach file")
  static let composerAttachPrompt: String = RegistryL10n.t("Attach")
  static let composerQuickLook: String = RegistryL10n.t("Quick Look")
  static let composerSaveCopy: String = RegistryL10n.t("Save Copy…")
  static let composerRevealInFinder: String = RegistryL10n.t("Reveal in Finder")
  static let composerClipboardEmpty: String = RegistryL10n.t("Nothing on the clipboard could be pasted.")
  static let composerAttachmentTooLarge: String = RegistryL10n.t("Attachments must be 25 MB or smaller.")
  static let composerRemoveImageA11y: String = RegistryL10n.t("Remove image")
  static func composerRemoveAttachmentFormat(name: String) -> String { RegistryL10n.format("Remove %@", english: "Remove %@", args: [name]) }
  static let composerChooseFile: String = RegistryL10n.t("Choose File…")
  static let composerAddAnotherFile: String = RegistryL10n.t("Add Another File…")
  static let conversationOnDeviceAI: String = RegistryL10n.t("On-device AI")
  static func conversationAssignedToFormat(who: String) -> String { RegistryL10n.format("Assigned to %@", english: "Assigned to %@", args: [who]) }
  static let inspectorNoSelection: String = RegistryL10n.t("No Selection")
  static let inspectorAddChecklist: String = RegistryL10n.t("Add Checklist…")
  static let inspectorAttachFile: String = RegistryL10n.t("Attach File…")
  static let inspectorAttachAnotherFile: String = RegistryL10n.t("Attach Another File…")
  static let inspectorCloseInspector: String = RegistryL10n.t("Close Inspector")
  static let inspectorNoneValue: String = RegistryL10n.t("None")
  static let inspectorAddTags: String = RegistryL10n.t("Add Tags…")
  static func inspectorInPlaceFormat(name: String) -> String { RegistryL10n.format("In %@", english: "In %@", args: [name]) }
  static let inspectorNoList: String = RegistryL10n.t("No list")
  static let sidebarCustomizeLists: String = RegistryL10n.t("Customize Lists…")
  static func sidebarHideListFormat(title: String) -> String { RegistryL10n.format("Hide %@", english: "Hide %@", args: [title]) }
  static func sidebarMoveListFormat(title: String) -> String { RegistryL10n.format("Move %@", english: "Move %@", args: [title]) }
  static let sidebarMoveBelowPlaces: String = RegistryL10n.t("Move Below Areas & Projects")
  static let sidebarMoveAbovePlaces: String = RegistryL10n.t("Move Above Areas & Projects")
  static func sidebarNewProjectInArea(area: String) -> String { RegistryL10n.format("New Project in %@", english: "New Project in %@", args: [area]) }
  static let sidebarNewList: String = RegistryL10n.t("New List")
  static let sidebarNewListTooltip: String = RegistryL10n.t("Click for New Project or Area, or drag into the sidebar")
  static let sidebarAreaLabel: String = RegistryL10n.t("Area")
  static let sidebarNoArea: String = RegistryL10n.t("No Area")
  static let sidebarCreateMenuTitle: String = RegistryL10n.t("Create")
  static let listListsHeading: String = RegistryL10n.t("Lists")
  static let listAgendaHeading: String = RegistryL10n.t("Agenda")
  static let listAllDay: String = RegistryL10n.t("All day")
  static let listCancelled: String = RegistryL10n.t("Cancelled")
  static let listNewTaskQuickAdd: String = RegistryL10n.t("New task")
  static let listImporting: String = RegistryL10n.t("Importing…")
  static func listImportReminderA11y(title: String) -> String { RegistryL10n.format("Import “%@” from Reminders", english: "Import “%@” from Reminders", args: [title]) }
  static func listMoveToSuggestedFormat(destination: String) -> String { RegistryL10n.format("Move to %@", english: "Move to %@", args: [destination]) }
  static func listSuggestedDestinationFormat(destination: String) -> String { RegistryL10n.format("Suggested: %@", english: "Suggested: %@", args: [destination]) }
  static func listShowLogged(count: Int) -> String { RegistryL10n.plural("Show %lld logged items", count: count, one: "Show 1 logged item", other: "Show %lld logged items", args: [count]) }
  static func listHideLogged(count: Int) -> String { RegistryL10n.plural("Hide %lld logged items", count: count, one: "Hide 1 logged item", other: "Hide %lld logged items", args: [count]) }
  static func listShowFaded(count: Int) -> String { RegistryL10n.plural("Show %lld faded items", count: count, one: "Show 1 faded item", other: "Show %lld faded items", args: [count]) }
  static func listHideFaded(count: Int) -> String { RegistryL10n.plural("Hide %lld faded items", count: count, one: "Hide 1 faded item", other: "Hide %lld faded items", args: [count]) }
  static func listShowTracked(count: Int) -> String { RegistryL10n.plural("Show %lld tracked items", count: count, one: "Show 1 tracked item", other: "Show %lld tracked items", args: [count]) }
  static func listHideTracked(count: Int) -> String { RegistryL10n.plural("Hide %lld tracked items", count: count, one: "Hide 1 tracked item", other: "Hide %lld tracked items", args: [count]) }
  static func listShowMoreFormat(count: Int) -> String { RegistryL10n.format("Show %lld More", english: "Show %lld More", args: [count]) }
  static func listRestoreTaskA11y(title: String) -> String { RegistryL10n.format("Restore %@", english: "Restore %@", args: [title]) }
  static func listKeepTaskA11y(title: String) -> String { RegistryL10n.format("Keep %@", english: "Keep %@", args: [title]) }
  static let listSetDate: String = RegistryL10n.t("Set Date")
  static let listMagicPlusA11y: String = RegistryL10n.t("New")
  static let listDropIntoTitle: String = RegistryL10n.t("Drop into…")
  static func listRepeatValueFormat(summary: String) -> String { RegistryL10n.format("Repeat: %@", english: "Repeat: %@", args: [summary]) }
  static let listLoadingTasksA11y: String = RegistryL10n.t("Loading tasks")
  static let bulkScheduleA11y: String = RegistryL10n.t("Schedule selected tasks")
  static let bulkMoveA11y: String = RegistryL10n.t("Move selected tasks")
  static let bulkCompleteA11y: String = RegistryL10n.t("Complete selected tasks")
  static let bulkDeleteA11y: String = RegistryL10n.t("Delete selected tasks")
  static let bulkMoreA11y: String = RegistryL10n.t("More batch actions")
  static let undoChangeWhen: String = RegistryL10n.t("Change When")
  static let undoChangeDeadline: String = RegistryL10n.t("Change Deadline")
  static let undoChangeTime: String = RegistryL10n.t("Change Time")
  static let undoChangeReminder: String = RegistryL10n.t("Change Reminder")
  static let undoChangeRepeat: String = RegistryL10n.t("Change Repeat")
  static let undoClearDates: String = RegistryL10n.t("Clear Dates")
  static let undoSetDeadline: String = RegistryL10n.t("Set Deadline")
  static let undoScheduleTask: String = RegistryL10n.t("Schedule Task")
  static let undoReorderLists: String = RegistryL10n.t("Reorder Lists")
  static let undoReorderAreas: String = RegistryL10n.t("Reorder Areas")
  static let undoReorderProjects: String = RegistryL10n.t("Reorder Projects")
  static let undoMoveProject: String = RegistryL10n.t("Move Project")
  static let undoImportReminder: String = RegistryL10n.t("Import Reminder")
  static let undoImportReminders: String = RegistryL10n.t("Import Reminders")
  static let undoPasteTasks: String = RegistryL10n.t("Paste Tasks")
  static let undoDuplicateTask: String = RegistryL10n.t("Duplicate Task")
  static let undoRestoreTask: String = RegistryL10n.t("Restore Task")
  static let undoReopenTask: String = RegistryL10n.t("Reopen Task")
  static let undoCompleteTask: String = RegistryL10n.t("Complete Task")
  static let undoChangeSchedule: String = RegistryL10n.t("Change Schedule")
  static let a11yAgentCue: String = RegistryL10n.t("Added by Claude, not yet seen")
  static let a11yArrivedToday: String = RegistryL10n.t("Arrived in Today")
  static let a11yHasNotes: String = RegistryL10n.t("Has notes")
  static let a11yRepeats: String = RegistryL10n.t("Repeats")
  static let a11ySection: String = RegistryL10n.t("Section")
  static let a11yTask: String = RegistryL10n.t("Task")
  static let a11yCompleted: String = RegistryL10n.t("Completed")
  static let a11yIncomplete: String = RegistryL10n.t("Incomplete")
  static let a11yProposalUnconfirmed: String = RegistryL10n.t("Proposal, not yet confirmed")
  static let a11yOnToday: String = RegistryL10n.t("On Today")
  static let a11yCarriedOnToday: String = RegistryL10n.t("Carried on Today")
  static let a11yUnreadConversation: String = RegistryL10n.t("Unread conversation")
  static let a11yUntitledSection: String = RegistryL10n.t("Untitled section")
  static let a11yUntitledTask: String = RegistryL10n.t("Untitled task")
  static func a11yExpandFormat(title: String) -> String { RegistryL10n.format("Expand %@", english: "Expand %@", args: [title]) }
  static func a11yCollapseFormat(title: String) -> String { RegistryL10n.format("Collapse %@", english: "Collapse %@", args: [title]) }
  static func a11yScheduledTimeFormat(time: String) -> String { RegistryL10n.format("Scheduled time %@", english: "Scheduled time %@", args: [time]) }
  static func a11yReminderFormat(time: String) -> String { RegistryL10n.format("Reminder %@", english: "Reminder %@", args: [time]) }
  static func a11yConversationStatusFormat(status: String) -> String { RegistryL10n.format("Conversation: %@", english: "Conversation: %@", args: [status]) }
  static func a11yNumberFormat(count: Int) -> String { RegistryL10n.format("Number %lld", english: "Number %lld", args: [count]) }
  static func a11yAnsweredByFormat(model: String) -> String { RegistryL10n.format("Answered by %@", english: "Answered by %@", args: [model]) }
  static let a11yHeadingRole: String = RegistryL10n.t("Heading")
  static func a11yCompleteTaskFormat(title: String) -> String { RegistryL10n.format("Complete %@", english: "Complete %@", args: [title]) }
  static func a11yReopenTaskFormat(title: String) -> String { RegistryL10n.format("Reopen %@", english: "Reopen %@", args: [title]) }
  static let commonSettings: String = RegistryL10n.t("Settings")
  static let commonNext: String = RegistryL10n.t("Next")
  static let commonDiscard: String = RegistryL10n.t("Discard")
  static let commonKeepEditing: String = RegistryL10n.t("Keep Editing")
  static let commonNavigation: String = RegistryL10n.t("Navigation")
  static let commonLoading: String = RegistryL10n.t("Loading…")
  static let commonDone: String = RegistryL10n.t("Done")
  static let unavailableProjectTitle: String = RegistryL10n.t("Project Unavailable")
  static let unavailableProjectDetail: String = RegistryL10n.t("This project was deleted or is no longer available.")
  static let unavailableAreaTitle: String = RegistryL10n.t("Area Unavailable")
  static let unavailableAreaDetail: String = RegistryL10n.t("This area was deleted or is no longer available.")
  static let notesEditTooltip: String = RegistryL10n.t("Edit notes")
  static func notesA11yFormat(text: String) -> String { RegistryL10n.format("Notes: %@", english: "Notes: %@", args: [text]) }
  static let notesAreaHeading: String = RegistryL10n.t("Area notes")
  static let notesProjectHeading: String = RegistryL10n.t("Project notes")
  static let historyLoadFailed: String = RegistryL10n.t("Couldn’t load history.")
  static let historyEmpty: String = RegistryL10n.t("No changes yet.")
  static let quickFindFilterDestinationsA11y: String = RegistryL10n.t("Filter destinations")
  static let quickFindQuickEntryPlaceholder: String = RegistryL10n.t("New task…")
  static let quickFindGoToListA11y: String = RegistryL10n.t("Go to list")
  static let addTaskAddingTo: String = RegistryL10n.t("Adding to")
  static func addTaskAddQuotedFormat(title: String) -> String { RegistryL10n.format("Add: “%@”", english: "Add: “%@”", args: [title]) }
  static let addTaskAlreadyOnToday: String = RegistryL10n.t("Already on Today")
  static let signInAppleFailed: String = RegistryL10n.t("Apple sign-in couldn’t be completed.")
  static func signInPendingOpsFormat(count: Int) -> String { RegistryL10n.format("Not signed in. %lld changes are waiting on this device and sync when you sign in.", english: "Not signed in. %lld changes are waiting on this device and sync when you sign in.", args: [count]) }
  static let signInMicrosoftNotConfigured: String = RegistryL10n.t("Microsoft sign-in is not set up in this build.")
  static func signInMicrosoftRefusedFormat(reason: String) -> String { RegistryL10n.format("Microsoft did not sign you in (%@). Try again.", english: "Microsoft did not sign you in (%@). Try again.", args: [reason]) }
  static let signInMicrosoftBadResponse: String = RegistryL10n.t("Microsoft sent an answer Septena could not read. Try again.")
  static let emojiPickerSearchPlaceholder: String = RegistryL10n.t("Search or type emoji…")
  static let emojiPickerMore: String = RegistryL10n.t("More…")
  static let emojiPickerNoMatchTitle: String = RegistryL10n.t("No matching emoji")
  static let emojiPickerNoMatchHintIOS: String = RegistryL10n.t("Type or paste any emoji from your keyboard above.")
  static let emojiPickerNoMatchHintMac: String = RegistryL10n.t("Use More… to pick any emoji from the Character Viewer.")
  static let emojiPickerGroupFocus: String = RegistryL10n.t("Work & focus")
  static let emojiPickerGroupRoutine: String = RegistryL10n.t("Routine")
  static let emojiPickerGroupHome: String = RegistryL10n.t("Home & chores")
  static let emojiPickerGroupHealth: String = RegistryL10n.t("Health & body")
  static let emojiPickerGroupFood: String = RegistryL10n.t("Food & drink")
  static let emojiPickerGroupActivity: String = RegistryL10n.t("Activity & sport")
  static let emojiPickerGroupNature: String = RegistryL10n.t("Nature & life")
  static let emojiPickerGroupSymbols: String = RegistryL10n.t("Symbols & mood")
  static func notificationsOptionSlotFormat(count: Int) -> String { RegistryL10n.format("Option %lld", english: "Option %lld", args: [count]) }
  static let watchSyncNow: String = RegistryL10n.t("Sync Now")
  static let watchConnectToPhone: String = RegistryL10n.t("Connect to iPhone")
  static let watchConnected: String = RegistryL10n.t("Connected")
  static let watchNotConnected: String = RegistryL10n.t("Not connected")
  static let watchIphoneLink: String = RegistryL10n.t("iPhone link")
  static let watchUpdatedLabel: String = RegistryL10n.t("Updated")
  static let watchWaitingLabel: String = RegistryL10n.t("Waiting")
  static func watchUpdatedAtFormat(time: String) -> String { RegistryL10n.format("Updated %@", english: "Updated %@", args: [time]) }
  static func watchChangesWaitingFormat(count: Int) -> String { RegistryL10n.format("%lld changes waiting", english: "%lld changes waiting", args: [count]) }
  static let watchAllClear: String = RegistryL10n.t("All clear")
  static let watchNothingLeftToday: String = RegistryL10n.t("Nothing left for today.")
  static let watchOpenPhoneToConnect: String = RegistryL10n.t("Open Septena on your iPhone to connect your watch.")
  static func watchAskedPhoneAtFormat(time: String) -> String { RegistryL10n.format("Asked iPhone at %@", english: "Asked iPhone at %@", args: [time]) }
  static let watchCancelTaskConfirm: String = RegistryL10n.t("Cancel this task?")
  static let watchDueToday: String = RegistryL10n.t("Due today")
  static let watchMovedToTomorrow: String = RegistryL10n.t("Moved to Tomorrow")
  static let watchRemovedFromToday: String = RegistryL10n.t("Removed from Today")
  static let watchTaskCancelled: String = RegistryL10n.t("Task cancelled")
  static func watchServerErrorFormat(count: Int) -> String { RegistryL10n.format("Server error %lld", english: "Server error %lld", args: [count]) }
  static let watchBadResponse: String = RegistryL10n.t("Unexpected reply from the server")
  static let watchDebugSection: String = RegistryL10n.t("Debug")
  static let watchSampleData: String = RegistryL10n.t("Sample data")
  static let watchUseSampleData: String = RegistryL10n.t("Use Sample Data")
  static let widgetsOpenSeptena: String = RegistryL10n.t("Open Septena")
  static let watchSettingsNotPaired: String = RegistryL10n.t("Not paired")
  static let watchSettingsPaired: String = RegistryL10n.t("Paired")
  static let watchSettingsNotInstalled: String = RegistryL10n.t("Not installed")
  static let watchSettingsInstalled: String = RegistryL10n.t("Installed")
  static let watchSettingsWatchLabel: String = RegistryL10n.t("Watch")
  static let watchSettingsSeptenaOnWatch: String = RegistryL10n.t("Septena on Watch")
  static let watchSettingsLastConnected: String = RegistryL10n.t("Last connected")
  static let watchSettingsNever: String = RegistryL10n.t("Never")
  static let watchSettingsInstallOnWatch: String = RegistryL10n.t("Install on Apple Watch")
  static let watchSettingsInstallFooter: String = RegistryL10n.t("Opens the Watch app. Scroll to Available Apps and tap Install next to Septena. To get it automatically next time, turn on Automatic App Install in Watch ▸ General.")
  static let watchSettingsConnecting: String = RegistryL10n.t("Connecting…")
  static let watchSettingsReconnectWatch: String = RegistryL10n.t("Reconnect Watch")
  static let watchSettingsOpenWatchApp: String = RegistryL10n.t("Open Watch App")
  static let watchSettingsReconnectFooter: String = RegistryL10n.t("Reconnect sends your watch a fresh sign-in. Use it if the watch says it isn't connected.")
  static let watchSettingsSignInOnPhoneFirst: String = RegistryL10n.t("Sign in to Septena on this iPhone first.")
  static let storeHealthHeader: String = RegistryL10n.t("Store health")
  static let storeHealthWritesRolledBack: String = RegistryL10n.t("Writes rolled back")
  static let storeHealthMostRecent: String = RegistryL10n.t("Most recent")
  static let storeHealthFooter: String = RegistryL10n.t("A save that fails is rolled back, so that one change is not stored while later changes keep working. The count resets when the app relaunches. If this is above zero, the edit it names needs redoing.")
  static let appearanceAppIcon: String = RegistryL10n.t("App Icon")
}

/// Canonical first-run step IDs (`registry/surfaces.json` `firstRun.steps`).
enum RegistryFirstRunStepID: String, CaseIterable, Hashable, Sendable {
  case welcome = "welcome"
  case create = "create"
  case account = "account"
  case greeting = "greeting"
  case tour = "tour"
  case beta = "beta"
  case connectAgent = "connectAgent"
  case otherDevices = "otherDevices"
  case letters = "letters"
  case done = "done"
}

/// Canonical first-run button action IDs (`registry/surfaces.json` `firstRun.steps`).
enum RegistryFirstRunActionID: String, CaseIterable, Hashable, Sendable {
  case next = "next"
  case finish = "finish"
  case signIn = "signIn"
  case createAccount = "createAccount"
  case showSignIn = "showSignIn"
  case importTasks = "importTasks"
  case importThings = "importThings"
  case importReminders = "importReminders"
  case copySetupPrompt = "copySetupPrompt"
  case openClaudeDirectory = "openClaudeDirectory"
  case copyConnectorUrl = "copyConnectorUrl"
  case copy = "copy"
  case startLocal = "startLocal"
}

/// The welcome cases (`registry/surfaces.json` `firstRun.paths`, ADR 0087).
enum RegistryFirstRunPathID: String, CaseIterable, Hashable, Sendable {
  case newAccount = "newAccount"
  case newDevice = "newDevice"
  case local = "local"
  case replay = "replay"
}

/// One button in the first run. `action` is one of a closed set the client implements.
struct RegistryFirstRunButton: Sendable, Hashable {
  let title: String
  let action: RegistryFirstRunActionID
}

struct RegistryFirstRunPoint: Sendable, Hashable {
  let icon: String
  let title: String
  let detail: String
}

/// One line a step shows only on `platforms` (empty: every platform).
struct RegistryFirstRunHint: Sendable, Hashable {
  let text: String
  let platforms: [String]
}

struct RegistryFirstRunChoice: Sendable, Hashable, Identifiable {
  let id: String
  let icon: String
  /// The agent's mark id (`icons.json` `agentLogos`) on a connect choice.
  let logo: String?
  let title: String
  let detail: String
  let action: RegistryFirstRunActionID
  /// The text the `copy` action puts on the pasteboard.
  let value: String?
  let platforms: [String]
}

/// Copy and error lines for the `letters` opt-in step.
struct RegistryFirstRunLetters: Sendable, Hashable {
  let toggle: String
  let toggleDetail: String
  let placeholder: String
  let submit: String
  let sending: String
  let sent: String
  let badEmail: String
  let failed: String
}

/// One first-run step (`registry/surfaces.json` `firstRun.steps`). `kind` picks the view.
struct RegistryFirstRunStep: Sendable, Hashable, Identifiable {
  let id: RegistryFirstRunStepID
  let kind: String
  let icon: String
  let title: String
  let body: String
  let footnote: String?
  let returningTitle: String?
  let returningBody: String?
  let skipWhen: String?
  let requires: String?
  let completesGetStartedStep: String?
  /// The platforms this step shows on; empty means every platform.
  let platforms: [String]
  /// The step shows only where this capability ships (`RegistryCapabilities.isAvailable`).
  let featureId: String?
  let points: [RegistryFirstRunPoint]
  let choices: [RegistryFirstRunChoice]
  let primary: RegistryFirstRunButton?
  let secondary: RegistryFirstRunButton?
  /// Replaces `secondary` once the step's work is done (paired, imported).
  let afterDone: RegistryFirstRunButton?
  /// Quiet text buttons under the primary button.
  let links: [RegistryFirstRunButton]
  let hints: [RegistryFirstRunHint]
  /// The line under the QR code of a `devices` step.
  let qrDetail: String?
  let letters: RegistryFirstRunLetters?
}

/// One task of the starter project (`firstRun.starterProject.tasks`, #812).
struct RegistryStarterTask: Sendable, Hashable {
  let key: String
  let title: String
  let notes: String?
  let today: Bool
  /// Seed it with no project, so it shows in the Inbox band on Today (ADR 0087).
  var inbox: Bool = false
  /// The question of the seeded Discuss turn, with its tap-to-answer options.
  let question: String?
  let options: [String]
  /// `signedIn`: left out where there is no account (local mode, ADR 0077).
  var requires: String? = nil
  /// The button under the task's detail (#938), or nil.
  var action: RegistryStarterAction? = nil
}

/// The button a starter task shows under its detail (`firstRun.starterProject.tasks[].action`, #938).
struct RegistryStarterAction: Sendable, Hashable {
  /// The Settings page it opens (`RegistrySettings.PageID`).
  let settingsPage: String
  let label: String
}

/// An agent whose own connector directory lists Septena (`firstRun.connectAgent.directories`, #1259).
struct RegistryAgentDirectory: Identifiable, Sendable, Hashable {
  let id: String
  let name: String
  /// `icons.json` `agentLogos` id.
  let logo: String
  let url: String
}

enum RegistryFirstRun {
  static let featureId: String = "onboarding.first-run"
  /// The synced setting that records a finished first run, so a second device skips it.
  static let completionSetting: String = "onboardedAt"
  static let connectorUrl: String = "https://api.septena.app/mcp"
  static let claudeDirectoryUrl: String = "https://claude.ai/directory/septena"
  /// The listed directories, in the order Settings, Agents shows them.
  static let agentDirectories: [RegistryAgentDirectory] = [
    RegistryAgentDirectory(id: "claude", name: "Claude", logo: "claude", url: "https://claude.ai/directory/septena"),
  ]
  /// The one link to every app; the `devices` step shows it as a QR code and a link (ADR 0076).
  static let getUrl: String = "https://septena.app/get"
  static let lettersUrl: String = "https://septena.app/api/letters/subscribe"
  static let backTitle: String = RegistryL10n.t("Back")
  static let closeTitle: String = RegistryL10n.t("Close")
  static let setupPrompt: String = RegistryL10n.t("Set up Septena for me using https://septena.app/agents.md")
  static let firstPrompt: String = RegistryL10n.t("Set up my Septena areas, projects, and tasks by following https://api.septena.app/onboard.md")
  static let agentConnectedTitle: String = RegistryL10n.t("{agent} is connected")
  static let agentConnectedBody: String = RegistryL10n.t("Send {agent} this first message. It sets up your areas, projects and tasks with you.")
  static let agentConnectedTip: String = RegistryL10n.t("Choose Always allow for Septena’s tools and your agent stops asking at every step.")
  static let agentConnectedFallback: String = RegistryL10n.t("Your agent")
  /// The one-time line after the first task saved on Today (#814).
  static let firstSaveCue: String = RegistryL10n.t("Your task is in the Inbox on Today. Add another with +.")
  /// The starter project a new account gets once (#812).
  static let starterProjectTitle: String = RegistryL10n.t("Welcome to Septena")
  static let starterProjectNotes: String = RegistryL10n.t("One task for each part the welcome showed you. It’s your project: check tasks off as you go, or delete it when you’re done.")
  static let starterTasks: [RegistryStarterTask] = [
    RegistryStarterTask(key: "inbox", title: RegistryL10n.t("Move this task out of the Inbox"), notes: RegistryL10n.t("This task is in the Inbox at the top of Today. Open it and choose Welcome to Septena as its project. It leaves the Inbox and shows up in the project."), today: false, inbox: true, question: nil, options: []),
    RegistryStarterTask(key: "fade", title: RegistryL10n.t("Let this task fade"), notes: RegistryL10n.t("Leave this task untouched for a week and it will move to Faded in Review. At your weekly review, decide whether to keep it or let it go."), today: false, inbox: false, question: nil, options: []),
    RegistryStarterTask(key: "discuss", title: RegistryL10n.t("Open this task and answer its question"), notes: RegistryL10n.t("Tap this task to open it. With a mouse, click it to select it, then double-click or press Return to open it. Septena asks you one question inside. Pick an answer, and it shows under the question."), today: true, inbox: false, question: RegistryL10n.t("Want to see how Septena asks before it acts?"), options: [RegistryL10n.t("Show me"), RegistryL10n.t("Not now")]),
    RegistryStarterTask(key: "notes", title: RegistryL10n.t("Write one line in this project’s notes"), notes: RegistryL10n.t("Go to Welcome to Septena and click or tap its notes at the top. Write what you want from Septena. The line stays above the tasks, and your agent reads it before it works on a task here."), today: true, inbox: false, question: nil, options: []),
    RegistryStarterTask(key: "agent", title: RegistryL10n.t("Connect your agent"), notes: RegistryL10n.t("Open Settings ▸ Agents and connect the agent you already use. When it worked, its name shows there. No agent yet? Check this off. Septena works without one."), today: false, inbox: false, question: nil, options: [], requires: "signedIn", action: RegistryStarterAction(settingsPage: "agents", label: RegistryL10n.t("Open Agents settings"))),
    RegistryStarterTask(key: "devices", title: RegistryL10n.t("Open Septena on a second device"), notes: RegistryL10n.t("Open septena.app/get on your phone or computer and sign in with this account. These tasks show up there too. No second device? Open it in another browser."), today: false, inbox: false, question: nil, options: [], requires: "signedIn"),
  ]
  /// The title of each starter task with an action, in every registry language, to its key (#938). The
  /// seeded row carries no starter key, so the task page finds the action by the task's title.
  static let starterActionTitles: [String: String] = ["Connect your agent": "agent", "Agent verbinden": "agent", "Conecta tu agente": "agent", "Connecter votre agent": "agent", "Connetti il tuo agente": "agent", "Verbind je agent": "agent", "Conecte seu agente": "agent"]
  /// The button for a task with this title, or nil when it is not a starter task with one.
  static func starterAction(forTitle title: String) -> RegistryStarterAction? {
    guard let key = starterActionTitles[title.trimmingCharacters(in: .whitespacesAndNewlines)] else { return nil }
    return starterTasks.first { $0.key == key }?.action
  }
  static let steps: [RegistryFirstRunStep] = [
    RegistryFirstRunStep(id: .welcome, kind: "intro", icon: "onboarding.welcome", title: RegistryL10n.t("Welcome to Septena"), body: RegistryL10n.t("Home for you and your agents."), footnote: nil, returningTitle: nil, returningBody: nil, skipWhen: nil, requires: nil, completesGetStartedStep: nil, platforms: [], featureId: nil, points: [], choices: [], primary: RegistryFirstRunButton(title: RegistryL10n.t("Create account"), action: .createAccount), secondary: RegistryFirstRunButton(title: RegistryL10n.t("Sign in"), action: .showSignIn), afterDone: nil, links: [RegistryFirstRunButton(title: RegistryL10n.t("Start without an account"), action: .startLocal)], hints: [], qrDetail: nil, letters: nil),
    RegistryFirstRunStep(id: .create, kind: "createAccount", icon: "onboarding.account", title: RegistryL10n.t("Create your account"), body: RegistryL10n.t("Free on all your devices. You don't need a card."), footnote: nil, returningTitle: nil, returningBody: nil, skipWhen: "signedIn", requires: nil, completesGetStartedStep: nil, platforms: [], featureId: nil, points: [], choices: [], primary: nil, secondary: nil, afterDone: nil, links: [RegistryFirstRunButton(title: RegistryL10n.t("Already have an account? Sign in"), action: .showSignIn)], hints: [], qrDetail: nil, letters: nil),
    RegistryFirstRunStep(id: .account, kind: "account", icon: "onboarding.account", title: RegistryL10n.t("Sign in to Septena"), body: RegistryL10n.t("Use the same method as before."), footnote: nil, returningTitle: nil, returningBody: nil, skipWhen: "signedIn", requires: nil, completesGetStartedStep: nil, platforms: [], featureId: nil, points: [], choices: [], primary: nil, secondary: nil, afterDone: nil, links: [RegistryFirstRunButton(title: RegistryL10n.t("New to Septena? Create an account"), action: .createAccount)], hints: [], qrDetail: nil, letters: nil),
    RegistryFirstRunStep(id: .greeting, kind: "greeting", icon: "onboarding.welcome", title: RegistryL10n.t("Welcome to Septena"), body: RegistryL10n.t("Start with what’s on your mind. Choose what you’ll do today, hand a task to an agent, and find the decisions that need you in Review."), footnote: nil, returningTitle: nil, returningBody: nil, skipWhen: "welcomeSeen", requires: nil, completesGetStartedStep: nil, platforms: [], featureId: nil, points: [], choices: [], primary: RegistryFirstRunButton(title: RegistryL10n.t("Show me around"), action: .next), secondary: nil, afterDone: nil, links: [], hints: [], qrDetail: nil, letters: nil),
    RegistryFirstRunStep(id: .tour, kind: "tour", icon: "onboarding.welcome", title: RegistryL10n.t("The shape of Septena"), body: "", footnote: nil, returningTitle: nil, returningBody: nil, skipWhen: "welcomeSeen", requires: nil, completesGetStartedStep: nil, platforms: ["web", "android", "ios", "ipados", "macos"], featureId: nil, points: [], choices: [], primary: nil, secondary: nil, afterDone: nil, links: [], hints: [], qrDetail: nil, letters: nil),
    RegistryFirstRunStep(id: .beta, kind: "beta", icon: "onboarding.beta", title: RegistryL10n.t("You’re in the beta"), body: RegistryL10n.t("Thanks for testing Septena. Use it on your real list for a week, then tell me what got in your way."), footnote: nil, returningTitle: nil, returningBody: nil, skipWhen: nil, requires: "betaMember", completesGetStartedStep: nil, platforms: [], featureId: nil, points: [RegistryFirstRunPoint(icon: "action.checklist", title: RegistryL10n.t("Things to try"), detail: RegistryL10n.t("A short checklist of parts to try, on a card at the top of Today.")), RegistryFirstRunPoint(icon: "settings.feedback", title: RegistryL10n.t("Tell me what you think"), detail: RegistryL10n.t("The feedback button on every screen sends me your note with a screenshot.")), RegistryFirstRunPoint(icon: "settings.privacy", title: RegistryL10n.t("What I can see"), detail: RegistryL10n.t("I see which parts of the app you used and when, never what you wrote."))], choices: [], primary: RegistryFirstRunButton(title: RegistryL10n.t("Continue"), action: .next), secondary: nil, afterDone: nil, links: [], hints: [], qrDetail: nil, letters: nil),
    RegistryFirstRunStep(id: .connectAgent, kind: "connectAgent", icon: "onboarding.agent", title: RegistryL10n.t("Connect your agent"), body: RegistryL10n.t("Your agent sees your list and works on the tasks you give it. Anything it adds lands in your Inbox, and nothing counts as done until you say so."), footnote: RegistryL10n.t("You can connect now, or skip and find it later as a task in your list."), returningTitle: nil, returningBody: nil, skipWhen: "agentConnected", requires: "signedIn", completesGetStartedStep: nil, platforms: [], featureId: "agents.connector", points: [], choices: [RegistryFirstRunChoice(id: "claude", icon: "onboarding.agent", logo: "claude", title: RegistryL10n.t("Claude"), detail: RegistryL10n.t("Find Septena in the Claude directory and add it."), action: .openClaudeDirectory, value: nil, platforms: []), RegistryFirstRunChoice(id: "chatgpt", icon: "onboarding.agent", logo: "openai", title: RegistryL10n.t("ChatGPT"), detail: RegistryL10n.t("Copy the server address. In ChatGPT, add it as a custom connector in Settings."), action: .copyConnectorUrl, value: nil, platforms: []), RegistryFirstRunChoice(id: "claudeCode", icon: "onboarding.agent", logo: "claude", title: RegistryL10n.t("Claude Code"), detail: RegistryL10n.t("Copy the command and run it in your terminal, then run /mcp to sign in."), action: .copy, value: "claude plugin install septena --marketplace septena/septena", platforms: []), RegistryFirstRunChoice(id: "codex", icon: "onboarding.agent", logo: "openai", title: RegistryL10n.t("Codex"), detail: RegistryL10n.t("Copy the command and run it in your terminal to sign in."), action: .copy, value: "codex mcp add septena --url https://api.septena.app/mcp", platforms: []), RegistryFirstRunChoice(id: "geminiCli", icon: "onboarding.agent", logo: "gemini", title: RegistryL10n.t("Gemini CLI"), detail: RegistryL10n.t("Copy the command and run it, then run /mcp auth septena."), action: .copy, value: "gemini mcp add --transport http septena https://api.septena.app/mcp", platforms: []), RegistryFirstRunChoice(id: "other", icon: "onboarding.agent", logo: "agent", title: RegistryL10n.t("Any other agent"), detail: RegistryL10n.t("Copy the server address and add it as a custom MCP server."), action: .copyConnectorUrl, value: nil, platforms: [])], primary: RegistryFirstRunButton(title: RegistryL10n.t("Skip for now"), action: .next), secondary: nil, afterDone: RegistryFirstRunButton(title: RegistryL10n.t("Continue"), action: .next), links: [], hints: [], qrDetail: nil, letters: nil),
    RegistryFirstRunStep(id: .otherDevices, kind: "devices", icon: "onboarding.devices", title: RegistryL10n.t("Your other devices"), body: RegistryL10n.t("Get Septena on your phone or computer and sign in with this account. Your list syncs to every device."), footnote: nil, returningTitle: nil, returningBody: nil, skipWhen: nil, requires: "signedIn", completesGetStartedStep: nil, platforms: [], featureId: nil, points: [], choices: [], primary: RegistryFirstRunButton(title: RegistryL10n.t("Skip for now"), action: .next), secondary: nil, afterDone: RegistryFirstRunButton(title: RegistryL10n.t("Continue"), action: .next), links: [], hints: [], qrDetail: RegistryL10n.t("Scan this code with your phone camera."), letters: nil),
    RegistryFirstRunStep(id: .letters, kind: "letters", icon: "auth.email", title: RegistryL10n.t("Your first three weeks, by email"), body: RegistryL10n.t("Four short notes from Michell on running your list with agents, one a week. Then they stop."), footnote: nil, returningTitle: nil, returningBody: nil, skipWhen: nil, requires: "signedIn", completesGetStartedStep: nil, platforms: [], featureId: nil, points: [], choices: [], primary: RegistryFirstRunButton(title: RegistryL10n.t("Open Today"), action: .finish), secondary: nil, afterDone: RegistryFirstRunButton(title: RegistryL10n.t("Open Today"), action: .finish), links: [], hints: [], qrDetail: nil, letters: RegistryFirstRunLetters(toggle: RegistryL10n.t("Email me one note a week"), toggleDetail: RegistryL10n.t("Replies go straight to Michell."), placeholder: RegistryL10n.t("you@email.com"), submit: RegistryL10n.t("Send first note"), sending: RegistryL10n.t("Sending…"), sent: RegistryL10n.t("Check your inbox and press Confirm. The first note arrives right after."), badEmail: RegistryL10n.t("Check that email address and try again."), failed: RegistryL10n.t("Couldn’t send right now. You can join anytime at septena.app/letters."))),
    RegistryFirstRunStep(id: .done, kind: "finish", icon: "onboarding.done", title: RegistryL10n.t("Welcome back"), body: RegistryL10n.t("Your tasks are syncing to this device. You can pick up where you left off."), footnote: nil, returningTitle: nil, returningBody: nil, skipWhen: nil, requires: nil, completesGetStartedStep: nil, platforms: [], featureId: nil, points: [], choices: [], primary: RegistryFirstRunButton(title: RegistryL10n.t("Open Today"), action: .finish), secondary: nil, afterDone: nil, links: [], hints: [], qrDetail: nil, letters: nil),
  ]
  /// The steps of each welcome case, in order (`firstRun.paths`, ADR 0087). A client drops each step whose
  /// `requires` fails or whose `skipWhen` holds; the `tour` step expands to `RegistryFirstRunTour.cards`.
  static let paths: [RegistryFirstRunPathID: [RegistryFirstRunStepID]] = [
    .newAccount: [.greeting, .tour, .beta, .connectAgent, .otherDevices, .letters],
    .newDevice: [.done, .tour, .connectAgent, .otherDevices],
    .local: [.greeting, .tour],
    .replay: [.greeting, .tour, .beta, .connectAgent, .otherDevices, .letters],
  ]
}

/// One Inbox row of the tour's `inboxBand` view. `proposal` draws the dashed box of an agent's suggestion.
struct RegistryTourInboxTask: Sendable, Hashable {
  let title: String
  let proposal: Bool
}

/// What a tour card's small live view draws (`firstRun.tour.cards[].mini`, spec §3.5). The text is the
/// cast's, resolved by gen-registries, so no client reads `registry/cast/`.
enum RegistryTourScene: Sendable, Hashable {
  case inboxBand(inbox: [RegistryTourInboxTask], capture: String?, today: [String])
  case fade(before: String, faded: String, after: String)
  case agentTurn(title: String, question: String, options: [String], answer: String, artifact: String)
  case projectNotes(project: String, notes: String, tasks: [String], agentTitle: String?, say: String)
}

/// One card of the shape tour (`firstRun.tour.cards`). `label` is the one screen-reader sentence for the
/// mini view; `url` opens its part of septena.app/anatomy. The card shows only where `featureId` ships.
struct RegistryTourCard: Sendable, Hashable, Identifiable {
  let id: String
  let featureId: String
  let title: String
  let body: String
  let label: String
  let url: String
  let showLink: Bool
  let scene: RegistryTourScene
}

/// The shape tour at the start of the welcome (`firstRun.tour`, ADR 0087).
enum RegistryFirstRunTour {
  static let cards: [RegistryTourCard] = [
    RegistryTourCard(id: "tourInbox", featureId: "lists.inbox", title: RegistryL10n.t("Your Inbox sits inside Today"), body: RegistryL10n.t("New tasks land at the top of Today, whether you add them or your agent does. Give one a project or a day and it leaves the Inbox."), label: RegistryL10n.t("Today with the Inbox at the top. A new task drops into the Inbox next to one your agent suggested. Below them are the tasks picked for today."), url: "https://septena.app/anatomy#inbox", showLink: false, scene: .inboxBand(inbox: [RegistryTourInboxTask(title: "Order a laptop in time for January", proposal: true), RegistryTourInboxTask(title: "harbour app", proposal: false)], capture: "Thank my cofounder for the demo", today: ["Second call with the Porto candidate", "Agree the salary range with my cofounder"])),
    RegistryTourCard(id: "tourFade", featureId: "task.aging", title: RegistryL10n.t("Choose what to keep"), body: RegistryL10n.t("Tasks you leave alone for a week move to Faded in Review. Choose which ones to keep and which to let go."), label: RegistryL10n.t("A task you haven’t touched turns lighter and moves to Faded."), url: "https://septena.app/anatomy#fade", showLink: true, scene: .fade(before: "Second call with the Porto candidate", faded: "Write the “why we exist” post", after: "Pick five real tickets for the trial day")),
    RegistryTourCard(id: "tourAgent", featureId: "agents.connector", title: RegistryL10n.t("Share your work with your agents"), body: RegistryL10n.t("Give your agent a task. Open Review to answer questions and check the finished work."), label: RegistryL10n.t("A task your agent works on. It asks a question with two answers, you pick one, and its finished work waits for you to accept it or send it back."), url: "https://septena.app/anatomy#agents", showLink: true, scene: .agentTurn(title: "Compare three ways to run payroll", question: "What should decide it?", options: ["Least work for me", "Lowest monthly cost"], answer: "The second option is the least work. It files for both countries and needs one approval a month. It costs €84 a month more than the cheapest.", artifact: "Payroll comparison")),
    RegistryTourCard(id: "tourNotes", featureId: "places.projects", title: RegistryL10n.t("Give your projects context"), body: RegistryL10n.t("Write down the goal, who’s involved, and what you’ve already decided. Your agents read those notes before they start."), label: RegistryL10n.t("A project with its notes above the tasks. Your agent reads the notes before it starts on a task."), url: "https://septena.app/anatomy#places", showLink: true, scene: .projectNotes(project: "First support hire", notes: "First hire in customer support. My cofounder joins the second call; we want someone starting in January.", tasks: ["Agree the salary range with my cofounder"], agentTitle: "Compare three ways to run payroll", say: "Read the project notes")),
  ]
  static let linkTitle: String = RegistryL10n.t("More on septena.app/anatomy")
  static let nextTitle: String = RegistryL10n.t("Next")
  static let continueTitle: String = RegistryL10n.t("Continue")
  static let skipTitle: String = RegistryL10n.t("Skip")
  /// "Step n of N", read to screen readers instead of the dots.
  static func progress(n: String, total: String) -> String { RegistryL10n.format("Step %@ of %@", english: "Step %@ of %@", args: [n, total]) }
}

/// One plan-comparison cell: a check, a dash, or text.
enum RegistryPlanCell: Sendable, Hashable {
  case included, notIncluded, text(String)
}

struct RegistryPlanPrice: Sendable, Hashable, Identifiable {
  let id: String
  let productId: String
  let amountMinor: Int
  let currency: String
  let interval: String
  let highlighted: Bool
  let label: String
  let detail: String
}

/// One-time pass for Plus (ADR 0088).
struct RegistryPlanPass: Sendable, Hashable, Identifiable {
  let id: String
  let plan: String
  let productId: String
  let years: Int?
  let amountMinor: Int
  let currency: String
  let title: String
  let detail: String
  let label: String
  let rateDetail: String
  let action: String
}

struct RegistryPlanCard: Sendable, Hashable, Identifiable {
  let id: String
  let title: String
  /// Registry icon id (icons.json).
  let icon: String
  let detail: String
  let footnote: String?
  let highlighted: Bool
}

struct RegistryPlanRow: Sendable, Hashable, Identifiable {
  let id: String
  let label: String
  let planned: Bool
  let free: RegistryPlanCell
  let plus: RegistryPlanCell
  let pro: RegistryPlanCell
}

struct RegistryPlanOutcome: Sendable, Hashable, Identifiable {
  let id: String
  let icon: String
  let title: String
  let detail: String
  let rows: [RegistryPlanRow]
}

/// One benefit of a paid plan (`benefits` in plans.json, docs/PREMIUM_LANGUAGE.md).
struct RegistryPlanBenefit: Sendable, Hashable, Identifiable {
  let id: String
  /// Registry icon id (icons.json); drawn in a soft brand-tinted tile (`BenefitTile`).
  let icon: String
  let title: String
  let detail: String
}

struct RegistryPlanNote: Sendable, Hashable, Identifiable {
  let id: String
  let title: String
  let detail: String
  /// For an upsell moment: the plan that answers it (`plus` or `pro`). The paywall opens on it.
  var plan: String? = nil
}

/// Plans and pricing (`registry/plans.json`). The site's /pricing page reads the same file.
enum RegistryPlans {
  static var name: String { RegistryL10n.t("Septena Plus") }
  static var shortName: String { RegistryL10n.t("Plus") }
  static var proName: String { RegistryL10n.t("Plus") }
  static var headline: String { RegistryL10n.t("Free on all your devices. Plus adds attachments and sharing.") }
  static var subhead: String { RegistryL10n.t("Start on one device without an account. A free account syncs your list on all your devices and works with every agent. Plus adds synced attachments and sharing with up to 10 people.") }
  static let checkoutOpen = false
  /// What a surface may sell (`onSale`, ADR 0093). Plus is always on sale; Pro and the pass are dormant when false.
  static let proOnSale = false
  static let passOnSale = false
  static var checkoutNotice: String { RegistryL10n.t("Checkout opens with the App Store release.") }
  static var priceFootnote: String { RegistryL10n.t("Prices include VAT where it applies. In the US, prices are the same numbers in USD plus applicable local sales tax. Elsewhere, the App Store and Google Play charge their matching local price.") }
  static var prices: [RegistryPlanPrice] { [
    RegistryPlanPrice(id: "annual", productId: "com.septena.tasks.sync.annual", amountMinor: 4900, currency: "EUR", interval: "year", highlighted: true, label: RegistryL10n.t("€49 a year"), detail: RegistryL10n.t("Five months free. You save €35 against paying monthly.")),
    RegistryPlanPrice(id: "monthly", productId: "com.septena.tasks.sync.monthly", amountMinor: 700, currency: "EUR", interval: "month", highlighted: false, label: RegistryL10n.t("€7 a month"), detail: RegistryL10n.t("Cancel at any time.")),
  ] }
  /// What Pro costs (ADR 0059): the higher level of the same subscription group. Dormant unless `proOnSale` (ADR 0093).
  static var proPrices: [RegistryPlanPrice] { [
    RegistryPlanPrice(id: "pro_annual", productId: "com.septena.tasks.sync.pro.annual", amountMinor: 13999, currency: "EUR", interval: "year", highlighted: true, label: RegistryL10n.t("€140 a year"), detail: RegistryL10n.t("Two months free. You save €28 against paying monthly.")),
    RegistryPlanPrice(id: "pro_monthly", productId: "com.septena.tasks.sync.pro.monthly", amountMinor: 1400, currency: "EUR", interval: "month", highlighted: false, label: RegistryL10n.t("€14 a month"), detail: RegistryL10n.t("Cancel at any time.")),
  ] }
  /// One-time Plus purchase (ADR 0088): Non-Consumable, Plus only. Dormant unless `passOnSale` (ADR 0093).
  static var pass: RegistryPlanPass { RegistryPlanPass(id: "plus_once", plan: "plus", productId: "com.septena.tasks.sync.plus.once", years: nil, amountMinor: 9900, currency: "EUR", title: RegistryL10n.t("Pay once for Plus"), detail: RegistryL10n.t("Prefer not to keep a subscription? One payment covers Septena Plus on every device, with no recurring bill. It includes hosted sync for as long as we run Septena, plus free JSON export and open-source self-hosting so your tasks stay yours."), label: RegistryL10n.t("€99 once"), rateDetail: RegistryL10n.t("Pay once, no subscription."), action: RegistryL10n.t("Get Plus Once")) }
  static var plusBenefits: [RegistryPlanBenefit] { [
    RegistryPlanBenefit(id: "files", icon: "plans.files", title: RegistryL10n.t("50 GB of attachments"), detail: RegistryL10n.t("Attach a file once and it opens on every device.")),
    RegistryPlanBenefit(id: "people", icon: "project.shared", title: RegistryL10n.t("Share with 10 people"), detail: RegistryL10n.t("Everyone brings their own agents to the project. Joining is free for them.")),
    RegistryPlanBenefit(id: "everything", icon: "plans.devices", title: RegistryL10n.t("Everything in Free"), detail: RegistryL10n.t("All your devices and every agent, with all your history.")),
  ] }
  static var proBenefits: [RegistryPlanBenefit] { [
    RegistryPlanBenefit(id: "files", icon: "plans.files", title: RegistryL10n.t("50 GB of attachments"), detail: RegistryL10n.t("Attach a file once and it opens on every device.")),
    RegistryPlanBenefit(id: "people", icon: "project.shared", title: RegistryL10n.t("Share with 10 people"), detail: RegistryL10n.t("Everyone brings their own agents to the project. Joining is free for them.")),
    RegistryPlanBenefit(id: "everything", icon: "plans.devices", title: RegistryL10n.t("Everything in Free"), detail: RegistryL10n.t("All your devices and every agent, with all your history.")),
  ] }
  /// The full comparison of every plan, on the website.
  static let compareURL = URL(string: "https://septena.app/pricing")!
  /// The rows every plan card lists (`cardRows`), in order.
  static let cardRowIDs: [String] = ["devices", "people", "files"]
  static var cards: [RegistryPlanCard] { [
    RegistryPlanCard(id: "free", title: RegistryL10n.t("Free"), icon: "plans.free", detail: RegistryL10n.t("The full task app on all your devices, with backup and every agent. Share a project with one person."), footnote: nil, highlighted: false),
    RegistryPlanCard(id: "plus", title: RegistryL10n.t("Septena Plus"), icon: "plans.plus", detail: RegistryL10n.t("Attachments on every device, and sharing with up to 10 people."), footnote: RegistryL10n.t("Everything in Free is included."), highlighted: true),
  ] }
  /// The Pro card, for an account that has a Pro grant. Not on sale (ADR 0093).
  static var proCard: RegistryPlanCard { RegistryPlanCard(id: "pro", title: RegistryL10n.t("Septena Plus"), icon: "plans.pro", detail: RegistryL10n.t("For working with other people and their agents."), footnote: RegistryL10n.t("Everything in Plus is included."), highlighted: false) }
  static var outcomes: [RegistryPlanOutcome] { [
    RegistryPlanOutcome(id: "everywhere", icon: "onboarding.devices", title: RegistryL10n.t("Your list everywhere"), detail: RegistryL10n.t("The same tasks on every device, updated as you type."), rows: [
      RegistryPlanRow(id: "devices", label: RegistryL10n.t("Devices"), planned: false, free: .text(RegistryL10n.t("All your devices")), plus: .text(RegistryL10n.t("All your devices")), pro: .text(RegistryL10n.t("All your devices"))),
      RegistryPlanRow(id: "backup", label: RegistryL10n.t("Backup on our server"), planned: false, free: .included, plus: .included, pro: .included),
      RegistryPlanRow(id: "new_device", label: RegistryL10n.t("Move to a new device"), planned: false, free: .included, plus: .included, pro: .included),
    ]),
    RegistryPlanOutcome(id: "nothing_lost", icon: "plans.history", title: RegistryL10n.t("Memory"), detail: RegistryL10n.t("You and your agents see all your finished work, changes and conversations on every plan."), rows: [
      RegistryPlanRow(id: "memory", label: RegistryL10n.t("Memory"), planned: false, free: .text(RegistryL10n.t("Everything")), plus: .text(RegistryL10n.t("Everything")), pro: .text(RegistryL10n.t("Everything"))),
      RegistryPlanRow(id: "deleted", label: RegistryL10n.t("Recently Deleted"), planned: false, free: .text(RegistryL10n.t("30 days")), plus: .text(RegistryL10n.t("30 days")), pro: .text(RegistryL10n.t("30 days"))),
      RegistryPlanRow(id: "files", label: RegistryL10n.t("Attachments"), planned: false, free: .notIncluded, plus: .text(RegistryL10n.t("50 GB synced")), pro: .text(RegistryL10n.t("50 GB synced"))),
      RegistryPlanRow(id: "export", label: RegistryL10n.t("Export as JSON"), planned: false, free: .included, plus: .included, pro: .included),
    ]),
    RegistryPlanOutcome(id: "agents", icon: "onboarding.agent", title: RegistryL10n.t("Agents and people"), detail: RegistryL10n.t("Connect Claude or another agent to your list. It asks before it acts, and you can stop it at any time. Share projects with the people you work with."), rows: [
      RegistryPlanRow(id: "connected", label: RegistryL10n.t("Agents"), planned: false, free: .text(RegistryL10n.t("No limit")), plus: .text(RegistryL10n.t("No limit")), pro: .text(RegistryL10n.t("No limit"))),
      RegistryPlanRow(id: "people", label: RegistryL10n.t("People you share with"), planned: false, free: .text(RegistryL10n.t("1 person")), plus: .text(RegistryL10n.t("10 people")), pro: .text(RegistryL10n.t("10 people"))),
      RegistryPlanRow(id: "agent_control", label: RegistryL10n.t("Agent control"), planned: true, free: .notIncluded, plus: .notIncluded, pro: .included),
    ]),
  ] }
  static var promises: [RegistryPlanNote] { [
    RegistryPlanNote(id: "core_free", title: RegistryL10n.t("The task app stays free"), detail: RegistryL10n.t("Tasks, lists, projects and areas work the same on every plan. The only caps are high ones that protect the server.")),
    RegistryPlanNote(id: "no_hostage", title: RegistryL10n.t("We never hold your data back"), detail: RegistryL10n.t("Export works on every plan, and every plan shows all your history.")),
    RegistryPlanNote(id: "cancel", title: RegistryL10n.t("Cancel at any time"), detail: RegistryL10n.t("Your account becomes a free account. Your list keeps syncing on all your devices.")),
    RegistryPlanNote(id: "own_ai", title: RegistryL10n.t("You pay your AI provider, not us"), detail: RegistryL10n.t("Septena runs the sync server and the connector. When you connect Claude or another agent, its bill stays with that provider.")),
  ] }
  static var upsells: [RegistryPlanNote] { [
    RegistryPlanNote(id: "file_sync", title: RegistryL10n.t("Attachments need Plus"), detail: RegistryL10n.t("Plus adds attachments to your tasks and keeps them on all your devices."), plan: "plus"),
    RegistryPlanNote(id: "file_elsewhere", title: RegistryL10n.t("This attachment is on another device"), detail: RegistryL10n.t("Plus syncs attachments and images to all your devices."), plan: "plus"),
    RegistryPlanNote(id: "connector_cap", title: RegistryL10n.t("Daily agent change limit reached"), detail: RegistryL10n.t("Agents on this account reached today's change limit. They can make changes again after midnight UTC."), plan: "plus"),
    RegistryPlanNote(id: "share_people_full", title: RegistryL10n.t("You already share with one person"), detail: RegistryL10n.t("A free account shares your projects with one person. Plus shares them with up to 10."), plan: "plus"),
  ] }
  /// Local mode (ADR 0077): no account on this device. Every moment opens the account step, not the paywall.
  enum NoAccount {
    static var title: String { RegistryL10n.t("Without an account") }
    static var detail: String { RegistryL10n.t("The full task app on this device. It works offline, and your tasks never leave the device.") }
    static var missing: String { RegistryL10n.t("Sync, backup, agents and sharing need a free account.") }
    static var moveNote: String { RegistryL10n.t("When you sign in, the tasks on this device move into your account.") }
    static var action: String { RegistryL10n.t("Create a free account") }
    static var signIn: String { RegistryL10n.t("Sign in") }
    static var upsells: [RegistryPlanNote] { [
      RegistryPlanNote(id: "local_agent", title: RegistryL10n.t("Agents work through a free account"), detail: RegistryL10n.t("An agent reads and changes your list through the Septena server, so it needs an account. A free account connects every agent you use, and the tasks on this device move into it.")),
      RegistryPlanNote(id: "local_device", title: RegistryL10n.t("Your list on another device"), detail: RegistryL10n.t("A free account syncs your list on all your devices. When you sign in, the tasks on this device move into it.")),
      RegistryPlanNote(id: "local_share", title: RegistryL10n.t("Sharing starts with a free account"), detail: RegistryL10n.t("A free account lets you share a project with one person and join projects other people share.")),
    ] }
    static func upsell(_ id: String) -> RegistryPlanNote? { upsells.first { $0.id == id } }
  }
  static func card(_ id: String) -> RegistryPlanCard? { cards.first { $0.id == id } }
  static func upsell(_ id: String) -> RegistryPlanNote? { upsells.first { $0.id == id } }
  /// The paywall's Terms of Use and Privacy Policy links (App Review 3.1.2).
  static let termsURL = URL(string: "https://septena.app/terms")!
  static let privacyURL = URL(string: "https://septena.app/privacy")!

  enum Action {
    static var subscribe: String { RegistryL10n.t("Subscribe") }
    static var restore: String { RegistryL10n.t("Restore Purchases") }
    static var manage: String { RegistryL10n.t("Manage Subscription") }
    static var notNow: String { RegistryL10n.t("Not Now") }
    static var learnMore: String { RegistryL10n.t("See what Plus adds") }
  }

  enum Copy {
    static var yourPlan: String { RegistryL10n.t("Your plan") }
    static var planned: String { RegistryL10n.t("Planned") }
    static var included: String { RegistryL10n.t("Included") }
    static var notIncluded: String { RegistryL10n.t("Not included") }
  }

  enum Status {
    static var device: String { RegistryL10n.t("On this device") }
    static var free: String { RegistryL10n.t("Free account") }
    static var plus: String { RegistryL10n.t("Plus") }
    static func paidThrough(date: String) -> String { RegistryL10n.format("Plus through %@", english: "Plus through %@", args: [date]) }
    static func proThrough(date: String) -> String { RegistryL10n.format("Plus through %@", english: "Plus through %@", args: [date]) }
    static var filesSyncing: String { RegistryL10n.t("Attachments are still syncing between your devices.") }
  }

  enum Paywall {
    static var seePlus: String { RegistryL10n.t("See Plus") }
    static var welcomeBack: String { RegistryL10n.t("Welcome back") }
    static var cancelNote: String { RegistryL10n.t("You can cancel at any time in Settings.") }
    static var success: String { RegistryL10n.t("Plus is on. Your attachments sync to all your devices.") }
    static var pending: String { RegistryL10n.t("Waiting for approval.") }
    static var serverRetry: String { RegistryL10n.t("Purchase received. Plus turns on when Septena reaches the server.") }
    static var failed: String { RegistryL10n.t("The purchase did not go through. Try again in a moment.") }
    static var ownedApple: String { RegistryL10n.t("You have Plus through the App Store.") }
    static var ownedWeb: String { RegistryL10n.t("You have Plus through the web. Manage it at septena.app.") }
    static var ownedGoogle: String { RegistryL10n.t("You have Plus through Google Play. Manage it in Google Play.") }
    static var ownedGrant: String { RegistryL10n.t("Plus is on for this account.") }
    static var ownedGrantPro: String { RegistryL10n.t("Plus is on for this account.") }
    static var ownedOtherAccount: String { RegistryL10n.t("This Apple ID's Plus belongs to another Septena account. Sign in to that account to use it.") }
    static var done: String { RegistryL10n.t("Done") }
    static func yearlyButton(price: String) -> String { RegistryL10n.format("%@ a year", english: "%@ a year", args: [price]) }
    static func monthlyButton(price: String) -> String { RegistryL10n.format("%@ a month", english: "%@ a month", args: [price]) }
    static var seePro: String { RegistryL10n.t("See Pro") }
    static func youGet(plan: String) -> String { RegistryL10n.format("With %@", english: "With %@", args: [plan]) }
    static var upgradeElsewhere: String { RegistryL10n.t("You already pay for Plus in another store. Manage it there.") }
    static var yourPlanIncludes: String { RegistryL10n.t("Your plan includes") }
    static var compareAll: String { RegistryL10n.t("Compare every plan") }
    static var buyElsewhere: String { RegistryL10n.t("This copy of Septena does not sell plans. Buy Plus in the App Store version on any device. It turns on here when you sign in to the same account.") }
  }

  /// The free week the stores run on the yearly plans (ADR 0091 §4). Show it only when the store says the person is eligible.
  enum IntroOffer {
    static let days = 7
    /// The price ids (`prices` / `proPrices`) that carry the free week: the yearly ones.
    static let priceIDs: Set<String> = ["annual"]
    static var label: String { RegistryL10n.t("First week free") }
    static var action: String { RegistryL10n.t("Start your free week") }
    static var today: String { RegistryL10n.t("Today: your free week starts") }
    static func charge(date: String, price: String) -> String { RegistryL10n.format("%@: %@ for a year", english: "%@: %@ for a year", args: [date, price]) }
    static func cancelBy(date: String) -> String { RegistryL10n.format("Cancel before %@ and you pay nothing.", english: "Cancel before %@ and you pay nothing.", args: [date]) }
    static func button(price: String) -> String { RegistryL10n.format("%@ a year, first week free", english: "%@ a year, first week free", args: [price]) }
  }
}

/// How a platform offers a sign-in method (`registry/sign-in.json`).
enum RegistrySignInFlow: String, Sendable {
  /// The platform's own flow. For email and device, the client draws the form.
  case native
  /// A redirect through api.septena.app in the system browser sheet.
  case web
  /// The platform cannot offer the method.
  case unavailable = "none"
}

enum RegistrySignInMethodId: String, Sendable, CaseIterable {
  case apple = "apple"
  case google = "google"
  case microsoft = "microsoft"
  case email = "email"
  case device = "device"
}

struct RegistrySignInMethod: Sendable, Hashable, Identifiable {
  let id: RegistrySignInMethodId
  /// `provider`, `email` or `device`.
  let kind: String
  /// The provider's name for copy (`{provider}`); nil for email and device.
  let name: String?
  let title: String
  /// Registry icon id (icons.json).
  let icon: String
  /// False only for device approval: it needs an account that exists.
  let createsAccount: Bool
  let featureId: String
  /// Flow by platform id (`ios`, `ipados`, `macos`, ...).
  let flows: [String: RegistrySignInFlow]
}

/// The sign-in screen (`registry/sign-in.json`, ADR 0047). It is also the
/// create-account screen. The backend's GET /v1/auth/methods says which
/// methods are on; hide the others.
enum RegistrySignIn {
  static var methods: [RegistrySignInMethod] { [
    RegistrySignInMethod(id: .apple, kind: "provider", name: "Apple", title: RegistryL10n.t("Continue with Apple"), icon: "auth.apple", createsAccount: true, featureId: "account.sign-in-apple", flows: ["ios": .native, "ipados": .native, "macos": .native, "web": .web, "android": .web, "windows": .web, "linux": .web]),
    RegistrySignInMethod(id: .google, kind: "provider", name: "Google", title: RegistryL10n.t("Continue with Google"), icon: "auth.google", createsAccount: true, featureId: "account.sign-in-google", flows: ["ios": .web, "ipados": .web, "macos": .web, "web": .web, "android": .web, "windows": .web, "linux": .web]),
    RegistrySignInMethod(id: .microsoft, kind: "provider", name: "Microsoft", title: RegistryL10n.t("Continue with Microsoft"), icon: "auth.microsoft", createsAccount: true, featureId: "account.sign-in-microsoft", flows: ["ios": .web, "ipados": .web, "macos": .web, "web": .web, "android": .web, "windows": .web, "linux": .web]),
    RegistrySignInMethod(id: .email, kind: "email", name: nil, title: RegistryL10n.t("Continue with email"), icon: "auth.email", createsAccount: true, featureId: "account.sign-in-email", flows: ["ios": .native, "ipados": .native, "macos": .native, "web": .native, "android": .native, "windows": .native, "linux": .native]),
    RegistrySignInMethod(id: .device, kind: "device", name: nil, title: RegistryL10n.t("I use Septena on another device"), icon: "auth.device", createsAccount: false, featureId: "account.sign-in-device", flows: ["ios": .native, "ipados": .native, "macos": .native, "web": .native, "android": .native, "windows": .native, "linux": .native]),
  ] }
  /// Method order by platform id: the platform's provider, the other providers, email, device.
  static let order: [String: [RegistrySignInMethodId]] = [
    "ios": [.apple, .google, .microsoft, .email, .device],
    "ipados": [.apple, .google, .microsoft, .email, .device],
    "macos": [.apple, .google, .microsoft, .email, .device],
    "web": [.apple, .google, .microsoft, .email, .device],
    "android": [.google, .apple, .microsoft, .email, .device],
    "windows": [.apple, .google, .microsoft, .email, .device],
    "linux": [.apple, .google, .microsoft, .email, .device],
  ]
  static func method(_ id: RegistrySignInMethodId) -> RegistrySignInMethod? { methods.first { $0.id == id } }
  /// The methods `platform` offers, in screen order.
  static func methods(on platform: String) -> [RegistrySignInMethod] {
    let all = methods
    return (order[platform] ?? []).compactMap { id in all.first { $0.id == id } }
  }
  /// The Terms line's links (plans.json `legal`).
  static var termsURL: URL { RegistryPlans.termsURL }
  static var privacyURL: URL { RegistryPlans.privacyURL }

  enum Copy {
    static var heading: String { RegistryL10n.t("Sign in to Septena") }
    static var subheading: String { RegistryL10n.t("New here? Your first sign-in creates your account.") }
    static func terms(terms: String, privacy: String) -> String { RegistryL10n.format("By continuing, you agree to the %@ and the %@.", english: "By continuing, you agree to the %@ and the %@.", args: [terms, privacy]) }
    static var termsLabel: String { RegistryL10n.t("Terms of Use") }
    static var privacyLabel: String { RegistryL10n.t("Privacy Policy") }
    static var loading: String { RegistryL10n.t("Loading Septena") }
    static var signingIn: String { RegistryL10n.t("Signing you in") }
  }
  enum Email {
    static var emailLabel: String { RegistryL10n.t("Email") }
    static var emailPlaceholder: String { RegistryL10n.t("you@example.com") }
    static var sendCode: String { RegistryL10n.t("Send code") }
    static func codeSent(email: String) -> String { RegistryL10n.format("We sent a code to %@.", english: "We sent a code to %@.", args: [email]) }
    static var codeLabel: String { RegistryL10n.t("Code") }
    static var signIn: String { RegistryL10n.t("Sign in") }
    static var resend: String { RegistryL10n.t("Send a new code") }
    static var differentEmail: String { RegistryL10n.t("Use a different email") }
  }
  enum Errors {
    static var invalidEmail: String { RegistryL10n.t("Enter a valid email address.") }
    static func wrongCode(count: Int) -> String { RegistryL10n.plural("That code is wrong. You have %lld tries left.", count: count, one: "That code is wrong. You have 1 try left.", other: "That code is wrong. You have %lld tries left.", args: [count]) }
    static var tooManyTries: String { RegistryL10n.t("Too many wrong codes. Get a new code and try again.") }
    static var codeExpired: String { RegistryL10n.t("This code has expired. Get a new code and try again.") }
    static var rateLimited: String { RegistryL10n.t("Too many requests. Try again later.") }
    static var network: String { RegistryL10n.t("Can't reach Septena. Check your connection and try again.") }
    static var adminConsent: String { RegistryL10n.t("Your organization has to approve Septena first. Ask your admin, or sign in another way.") }
    static var signInFailed: String { RegistryL10n.t("Sign-in didn't finish. Try again, or sign in another way.") }
  }
  enum ExistingAccount {
    static var title: String { RegistryL10n.t("This email already has a Septena account") }
    static func detail(email: String, provider: String) -> String { RegistryL10n.format("We'll send a code to %@. Enter it to sign in, and we'll add %@ to that account.", english: "We'll send a code to %@. Enter it to sign in, and we'll add %@ to that account.", args: [email, provider]) }
    static var button: String { RegistryL10n.t("Email me a code") }
    static func manualDetail(email: String, provider: String) -> String { RegistryL10n.format("Sign in with %@, then add %@ in Settings.", english: "Sign in with %@, then add %@ in Settings.", args: [email, provider]) }
  }
  enum Manage {
    static var heading: String { RegistryL10n.t("Sign-in methods") }
    static var footer: String { RegistryL10n.t("Add another sign-in method to open this same account on any device. You cannot remove your last method.") }
    static var remove: String { RegistryL10n.t("Remove") }
    static var cancel: String { RegistryL10n.t("Cancel") }
    static func addProvider(provider: String) -> String { RegistryL10n.format("Add %@", english: "Add %@", args: [provider]) }
    static var addEmail: String { RegistryL10n.t("Add email") }
    static var addAppleDetail: String { RegistryL10n.t("Link your Apple ID to sign in to this same Septena account.") }
    static var alreadyLinked: String { RegistryL10n.t("That sign-in method already belongs to another Septena account.") }
    static var lastMethod: String { RegistryL10n.t("Add another sign-in method before removing your last one.") }
    static var added: String { RegistryL10n.t("Sign-in method added.") }
    static var removed: String { RegistryL10n.t("Sign-in method removed.") }
    static var loadFailed: String { RegistryL10n.t("Could not load sign-in methods.") }
    static var addFailed: String { RegistryL10n.t("Could not add sign-in method.") }
    static var removeFailed: String { RegistryL10n.t("Could not remove sign-in method.") }
  }
}

/// One app Septena imports from, or plans to (`registry/import-sources.json`).
struct RegistryImportSource: Sendable, Hashable {
  let id: String
  let name: String
  let status: String
  let input: String
  let issue: Int
  let detail: String?
}

enum RegistryImportSources {
  static var all: [RegistryImportSource] { [
    RegistryImportSource(id: "things", name: "Things", status: "ships", input: "file", issue: 99, detail: RegistryL10n.t("Copies your areas, projects and tasks. Things stays as it is.")),
    RegistryImportSource(id: "reminders", name: "Apple Reminders", status: "ships", input: "localLibrary", issue: 99, detail: RegistryL10n.t("Brings reminders from one list into your Inbox.")),
    RegistryImportSource(id: "microsoft-todo", name: "Microsoft To Do", status: "ships", input: "account", issue: 52, detail: RegistryL10n.t("Copies your lists, tasks, steps and reminders with your Microsoft sign-in. Microsoft To Do stays as it is.")),
    RegistryImportSource(id: "todoist", name: "Todoist", status: "ships", input: "account", issue: 100, detail: RegistryL10n.t("Copies your projects, sections and tasks with your API token. Todoist stays as it is.")),
    RegistryImportSource(id: "ticktick", name: "TickTick", status: "planned", input: "account", issue: 100, detail: nil),
    RegistryImportSource(id: "omnifocus", name: "OmniFocus", status: "planned", input: "file", issue: 102, detail: nil),
    RegistryImportSource(id: "superlist", name: "Superlist", status: "planned", input: "file", issue: 101, detail: nil),
    RegistryImportSource(id: "anydo", name: "Any.do", status: "assisted", input: "file", issue: 102, detail: nil),
  ] }
}

/// One concept of the open task model with its home in each standard (`registry/interop.json`, ADR 0081).
struct RegistryInteropField: Sendable, Hashable {
  let id: String
  let septena: [String]
  let jscalendar: String?
  let vtodoProperty: String?
  let todotxt: String?
  let extensionName: String?
}

enum RegistryInterop {
  static let jscalendarPrefix = "septena:"
  static let vtodoPrefix = "X-SEPTENA-"
  static let ruleIds: [String] = ["keep-unknown", "extensions", "lists-are-collections", "recurrence-kept", "delete-is-trash"]
  static var fields: [RegistryInteropField] { [
    RegistryInteropField(id: "identity", septena: ["id"], jscalendar: "uid", vtodoProperty: "UID", todotxt: "id:", extensionName: nil),
    RegistryInteropField(id: "title", septena: ["title"], jscalendar: "title", vtodoProperty: "SUMMARY", todotxt: "line text", extensionName: nil),
    RegistryInteropField(id: "notes", septena: ["notes"], jscalendar: "description", vtodoProperty: "DESCRIPTION", todotxt: nil, extensionName: nil),
    RegistryInteropField(id: "status", septena: ["status"], jscalendar: "progress", vtodoProperty: "STATUS", todotxt: "x", extensionName: nil),
    RegistryInteropField(id: "completed", septena: ["completedAt"], jscalendar: "progressUpdated", vtodoProperty: "COMPLETED", todotxt: "completion date", extensionName: nil),
    RegistryInteropField(id: "start", septena: ["scheduled", "startTime", "timeZone"], jscalendar: "start", vtodoProperty: "DTSTART", todotxt: "t:", extensionName: nil),
    RegistryInteropField(id: "deadline", septena: ["deadline"], jscalendar: "due", vtodoProperty: "DUE", todotxt: "due:", extensionName: nil),
    RegistryInteropField(id: "duration", septena: ["durationMinutes"], jscalendar: "estimatedDuration", vtodoProperty: "DURATION", todotxt: nil, extensionName: "duration"),
    RegistryInteropField(id: "tags", septena: ["tags"], jscalendar: "keywords", vtodoProperty: "CATEGORIES", todotxt: "@context", extensionName: nil),
    RegistryInteropField(id: "starred", septena: ["starred"], jscalendar: "priority", vtodoProperty: "PRIORITY", todotxt: "(A)", extensionName: nil),
    RegistryInteropField(id: "list", septena: ["project", "area"], jscalendar: nil, vtodoProperty: nil, todotxt: "+project", extensionName: "list"),
    RegistryInteropField(id: "heading", septena: ["heading"], jscalendar: nil, vtodoProperty: nil, todotxt: nil, extensionName: "heading"),
    RegistryInteropField(id: "order", septena: ["position"], jscalendar: nil, vtodoProperty: "X-APPLE-SORT-ORDER", todotxt: nil, extensionName: "position"),
    RegistryInteropField(id: "repeat", septena: ["recurrenceUnit", "recurrenceInterval", "recurrenceWeekdays", "recurrenceMonthDay", "recurrenceOrdinalWeekday", "recurrenceAfterCompletion", "recurrenceAnchorDate"], jscalendar: "recurrenceRules", vtodoProperty: "RRULE", todotxt: "rec:", extensionName: "repeat"),
    RegistryInteropField(id: "reminder", septena: ["reminderAt"], jscalendar: "alerts", vtodoProperty: "VALARM", todotxt: nil, extensionName: nil),
    RegistryInteropField(id: "checklist", septena: ["checklistItem.title", "checklistItem.checked", "checklistItem.position"], jscalendar: nil, vtodoProperty: nil, todotxt: nil, extensionName: "checklist"),
    RegistryInteropField(id: "waiting", septena: ["waitingOn", "waitingSince"], jscalendar: nil, vtodoProperty: nil, todotxt: nil, extensionName: "waiting-on"),
    RegistryInteropField(id: "created", septena: ["createdAt", "touchedAt"], jscalendar: "created", vtodoProperty: "CREATED", todotxt: "creation date", extensionName: nil),
  ] }
}

// MARK: - Beta checklist (registry/beta.json, ADR 0079)

/// One beta checklist item (`registry/beta.json` `items`). English: the beta is English.
struct RegistryBetaItem: Sendable, Hashable, Identifiable {
  let id: String
  /// The title, with Markdown links to septena.app pages (`[Do](/workflows/do)`).
  let title: String
  /// The `try` line: what to do.
  let tryLine: String
}

/// The beta checklist's words and items (`registry/beta.json`). English only.
enum RegistryBeta {
  enum Copy {
    static let cardTitle: String = "You’re in the beta"
    static let cardBody: String = "Thanks for testing Septena. Your checklist is the Septena beta project in your list."
    static let cardOpen: String = "Open the project"
    static let cardBodyPage: String = "Thanks for testing Septena. Try each part of the app, then tick it here."
    static let cardOpenPage: String = "Show the checklist"
    static let cardHidePage: String = "Hide the checklist"
    static let cardDismiss: String = "Not now"
  }
  enum Page {
    static let title: String = "Checklist"
    static let intro: String = "Each item is one part of the app I want your notes on. Try it, then tick it. The beta notes which parts you used and when, never what you wrote."
    static let used: String = "You used it"
    static let loading: String = "Loading the checklist"
    static let failed: String = "The checklist did not load. Check your connection."
    static let retry: String = "Try again"
    static let tickFailed: String = "Your tick was not saved. Check your connection and tick it again."
    static let restore: String = "Show on Today"
    static let restoreFailed: String = "The card did not come back. Check your connection and try again."
  }
  /// Every item in registry order. The server says which ones an account gets.
  static let items: [RegistryBetaItem] = [
    RegistryBetaItem(id: "inbox-today", title: "File your [Inbox](/workflows/capture) into [projects](/workflows/projects)", tryLine: "Capture a few tasks, then file them from the Inbox at the top of Today into an area or a project."),
    RegistryBetaItem(id: "do", title: "[Do](/workflows/do) one task", tryLine: "Pick one task to Do and work from it. Check that it stays with you on every screen."),
    RegistryBetaItem(id: "second-device", title: "Use a [second device](/help/sync)", tryLine: "Sign in on another device. Change a task on one and check that the change arrives on the other."),
    RegistryBetaItem(id: "fade", title: "Let a few tasks [fade](/workflows/fade)", tryLine: "Leave some tasks alone for a while. They fade, and once a week Septena asks if you still want them."),
    RegistryBetaItem(id: "connect-agent", title: "Connect your [agent](/agents)", tryLine: "Connect Claude or another agent and give it one task you can check."),
    RegistryBetaItem(id: "review-stop", title: "[Review](/workflows/agent-delegation) and [stop](/help/agent-controls) an agent", tryLine: "Answer its question, then Accept or Send back its work in Review. Press Stop on a task, or Pause all agents."),
    RegistryBetaItem(id: "discuss", title: "[Discuss](/workflows/discuss) a task", tryLine: "Open a task and press Discuss. Talk it through and see what it suggests."),
    RegistryBetaItem(id: "move-in", title: "[Move in](/moving-in) from another app", tryLine: "Bring your tasks over from the app you use now. Tell me what came across wrong."),
    RegistryBetaItem(id: "siri", title: "Add a task with [Siri or Shortcuts](/help/siri-and-shortcuts)", tryLine: "Add a task with Siri or a Shortcut, or bring your Reminders into the Inbox."),
    RegistryBetaItem(id: "capture", title: "[Capture](/workflows/capture) from anywhere", tryLine: "Add a task from wherever you are: Quick Entry, Quick Add or the share sheet."),
    RegistryBetaItem(id: "feedback", title: "[Send feedback](/support) from any screen", tryLine: "Press the feedback button on any screen, or open Settings, then Beta. Tell me what broke, what confused you or what worked well. The screenshot shows me where you were."),
    RegistryBetaItem(id: "quote", title: "Answer the [two-week questions](/beta)", tryLine: "Around day 14 I mail you four short questions about how it went. The last one asks for a line I could quote on septena.app. You decide if I may use it."),
  ]
  static let byId: [String: RegistryBetaItem] = Dictionary(uniqueKeysWithValues: items.map { ($0.id, $0) })
}

// MARK: - Agent access (registry/agent-access.json, ADR 0096)

/// One kind of change an agent may make (`registry/agent-access.json` `primitives`).
struct RegistryAgentPrimitive: Sendable, Hashable, Identifiable {
  let id: String
  let title: String
  let detail: String
  /// The states this primitive can take: `allow`, `ask`, `off`.
  let states: [String]
}

/// A named set of states (`levels`).
struct RegistryAgentLevel: Sendable, Hashable, Identifiable {
  let id: String
  let title: String
  let detail: String
  let states: [String: String]
}

/// What each connected agent may do. The backend enforces it; the apps render it.
enum RegistryAgentAccess {
  static var stateTitles: [String: String] {
    ["allow": RegistryL10n.t("Allowed"), "ask": RegistryL10n.t("Ask me"), "off": RegistryL10n.t("Not allowed")]
  }
  static var primitives: [RegistryAgentPrimitive] {
    [
      RegistryAgentPrimitive(id: "comment", title: RegistryL10n.t("Comment"), detail: RegistryL10n.t("Write in a task's conversation and in area and project notes."), states: ["allow", "off"]),
      RegistryAgentPrimitive(id: "create", title: RegistryL10n.t("Add tasks"), detail: RegistryL10n.t("Add new tasks. With Ask me, each one waits in your Inbox for you to keep or dismiss."), states: ["allow", "ask", "off"]),
      RegistryAgentPrimitive(id: "edit", title: RegistryL10n.t("Edit tasks"), detail: RegistryL10n.t("Change a task's title, notes, tags, steps, links and files."), states: ["allow", "ask", "off"]),
      RegistryAgentPrimitive(id: "schedule", title: RegistryL10n.t("Schedule"), detail: RegistryL10n.t("Change when a task shows up: Today, dates, deadlines, reminders, repeats and waiting."), states: ["allow", "ask", "off"]),
      RegistryAgentPrimitive(id: "organize", title: RegistryL10n.t("Move"), detail: RegistryL10n.t("Move a task to another area, project or heading, or change its order."), states: ["allow", "ask", "off"]),
      RegistryAgentPrimitive(id: "complete", title: RegistryL10n.t("Complete"), detail: RegistryL10n.t("Mark tasks and steps done."), states: ["allow", "ask", "off"]),
      RegistryAgentPrimitive(id: "cancel", title: RegistryL10n.t("Cancel"), detail: RegistryL10n.t("Cancel tasks. A cancelled task stays in the Logbook."), states: ["allow", "ask", "off"]),
      RegistryAgentPrimitive(id: "structure", title: RegistryL10n.t("Areas and projects"), detail: RegistryL10n.t("Add and change areas, projects and headings."), states: ["allow", "ask", "off"]),
      RegistryAgentPrimitive(id: "work", title: RegistryL10n.t("Work on tasks"), detail: RegistryL10n.t("Take on a task, work it and hand it to Review."), states: ["allow", "off"]),
      RegistryAgentPrimitive(id: "delete", title: RegistryL10n.t("Delete"), detail: RegistryL10n.t("Delete tasks. A deleted task stays in Recently Deleted, where you can restore it."), states: ["allow", "off"]),
    ]
  }
  static var levels: [RegistryAgentLevel] {
    [
      RegistryAgentLevel(id: "observer", title: RegistryL10n.t("Observer"), detail: RegistryL10n.t("Reads your lists and comments. Changes nothing."), states: ["comment": "allow", "create": "off", "edit": "off", "schedule": "off", "organize": "off", "complete": "off", "cancel": "off", "structure": "off", "work": "off", "delete": "off"]),
      RegistryAgentLevel(id: "suggester", title: RegistryL10n.t("Suggester"), detail: RegistryL10n.t("Proposes tasks and works the ones you give it. Asks before it changes anything else."), states: ["comment": "allow", "create": "ask", "edit": "ask", "schedule": "ask", "organize": "ask", "complete": "ask", "cancel": "ask", "structure": "ask", "work": "allow", "delete": "off"]),
      RegistryAgentLevel(id: "assistant", title: RegistryL10n.t("Assistant"), detail: RegistryL10n.t("Adds, edits, schedules and moves tasks. Asks before it completes, cancels or changes areas and projects."), states: ["comment": "allow", "create": "allow", "edit": "allow", "schedule": "allow", "organize": "allow", "complete": "ask", "cancel": "ask", "structure": "ask", "work": "allow", "delete": "off"]),
      RegistryAgentLevel(id: "full", title: RegistryL10n.t("Full access"), detail: RegistryL10n.t("Does everything you can, including delete. Stop, pause and accepting finished work stay yours."), states: ["comment": "allow", "create": "allow", "edit": "allow", "schedule": "allow", "organize": "allow", "complete": "allow", "cancel": "allow", "structure": "allow", "work": "allow", "delete": "allow"]),
    ]
  }
  static let defaultLevel: String = "assistant"
  static let customID: String = "custom"
  static var customTitle: String { RegistryL10n.t("Custom set") }
  static var customDetail: String { RegistryL10n.t("Your own mix of settings. Pick a level to replace it.") }
  static let noAreaID: String = "none"
  enum Lists {
    static var title: String { RegistryL10n.t("Lists") }
    static var all: String { RegistryL10n.t("All lists") }
    static var chosen: String { RegistryL10n.t("Chosen lists") }
    static var noArea: String { RegistryL10n.t("Inbox and tasks with no area") }
    static var detail: String { RegistryL10n.t("The areas this agent can see and change. Projects follow their area. It cannot see anything else.") }
  }
  enum Activity {
    static var title: String { RegistryL10n.t("Activity") }
    static var empty: String { RegistryL10n.t("No activity yet.") }
    static var refused: String { RegistryL10n.t("Refused") }
    static var detail: String { RegistryL10n.t("Every change this agent made, and every change Septena refused, newest first. Undo puts a change back while nothing has changed it since.") }
    static var undo: String { RegistryL10n.t("Undo") }
    static var undone: String { RegistryL10n.t("Change undone.") }
    static var changed: String { RegistryL10n.t("This changed since, so nothing was undone.") }
    static var waiting: String { RegistryL10n.t("Waiting in Review") }
    static var applied: String { RegistryL10n.t("Applied") }
    static var dismissed: String { RegistryL10n.t("Dismissed") }
    static var expired: String { RegistryL10n.t("Expired") }
  }
  /// The level offer in Review (ADR 0098).
  enum Offer {
    static var title: String { RegistryL10n.t("Agent access") }
    static var detail: String { RegistryL10n.t("You decide what each agent may do.") }
    static func up(agent: String, count: Int, days: String) -> String { RegistryL10n.format("%@ made %lld changes in %@ days. You undid none.", english: "%@ made %lld changes in %@ days. You undid none.", args: [agent, count, days]) }
    static func down(count: Int, agent: String, days: String) -> String { RegistryL10n.format("You undid %lld changes from %@ in %@ days.", english: "You undid %lld changes from %@ in %@ days.", args: [count, agent, days]) }
    static func upNext(level: String, detail: String) -> String { RegistryL10n.format("Move it up to %@? %@", english: "Move it up to %@? %@", args: [level, detail]) }
    static func downNext(level: String, detail: String) -> String { RegistryL10n.format("Move it down to %@? %@", english: "Move it down to %@? %@", args: [level, detail]) }
    static func now(level: String) -> String { RegistryL10n.format("Now: %@", english: "Now: %@", args: [level]) }
    static var allow: String { RegistryL10n.t("Allow") }
    static var dismiss: String { RegistryL10n.t("Not now") }
    static var ended: String { RegistryL10n.t("This offer has ended.") }
  }
  /// Pause one agent (#1916).
  enum Pause {
    static var pause: String { RegistryL10n.t("Pause") }
    static var resume: String { RegistryL10n.t("Resume") }
    static var paused: String { RegistryL10n.t("Paused") }
    static var detail: String { RegistryL10n.t("While paused, this agent can still read your lists, and cannot claim or change tasks. Its level and lists stay as they are.") }
    static var allPaused: String { RegistryL10n.t("All agents are paused. Resume all does not resume an agent you paused alone.") }
  }
  /// Agent run log and failed starts (#1914).
  enum Runs {
    static var title: String { RegistryL10n.t("Runs") }
    static var tryAgain: String { RegistryL10n.t("Try again") }
    static var retrying: String { RegistryL10n.t("Starting again") }
    static var paused: String { RegistryL10n.t("Agents are paused. Resume agents to try again.") }
    static var stopped: String { RegistryL10n.t("This task is stopped. Resume it to try again.") }
    static var stateTitles: [String: String] {
      ["starting": RegistryL10n.t("Starting"), "started": RegistryL10n.t("Started"), "finished": RegistryL10n.t("Finished"), "failed": RegistryL10n.t("Failed")]
    }
    static var webhookFailed: String { RegistryL10n.t("Webhook did not answer.") }
    static func webhookFailedStatus(status: String) -> String { RegistryL10n.format("Webhook answered HTTP %@.", english: "Webhook answered HTTP %@.", args: [status]) }
    static var webhookDisabled: String { RegistryL10n.t("Webhook is turned off.") }
    static var claimTimeout: String { RegistryL10n.t("No agent claimed the task within 30 minutes.") }
  }
  static var accessTitle: String { RegistryL10n.t("Access") }
  static var accessFooter: String { RegistryL10n.t("Stop, pause and accepting finished work stay yours at every level.") }
  /// The level whose states equal `states`, else `customID`.
  static func level(of states: [String: String]) -> String {
    levels.first { $0.states == states }?.id ?? customID
  }
}

/// Canonical capability parity ledger (`registry/capabilities.json`, ADR 0013 / ADR 0015).
enum RegistryCapabilities {
  static let byPlatform: [String: [String: String]] = [
    "ios": ["lists.inbox": "ships", "lists.today": "ships", "lists.review": "ships", "review.waiting": "ships", "review.tracked": "ships", "lists.agent": "ships", "lists.upcoming": "ships", "lists.anytime": "ships", "lists.sort": "ships", "lists.sortTouched": "ships", "lists.repeating": "ships", "lists.logbook": "ships", "lists.faded": "ships", "lists.starred": "ships", "lists.recently-deleted": "ships", "places.areas": "ships", "places.projects": "ships", "places.sections": "ships", "places.checklists": "ships", "task.when-deadline": "ships", "task.repeat": "ships", "task.notes": "ships", "task.attachments": "ships", "task.do": "ships", "task.references": "ships", "task.history": "ships", "task.provenance": "ships", "task.aging": "ships", "task.checklists": "ships", "task.tags": "ships", "task.share": "ships", "task.alerts": "ships", "fade.sweep": "ships", "capture.quick-add": "ships", "sharing.projects": "ships", "sharing.app-links": "ships", "capture.share-target": "ships", "capture.quick-entry": "not_applicable", "edit.filing-suggestion": "ships", "edit.undo": "ships", "edit.multi-select": "ships", "edit.swipe-actions": "ships", "find.quick-find": "ships", "task.page": "ships", "mac.keyboard": "not_applicable", "mac.updates": "not_applicable", "calendar.events": "ships", "import.reminders": "ships", "sync.reminders": "ships", "import.things": "ships", "import.todoist": "ships", "import.microsoft-todo": "ships", "ai.discuss": "ships", "ai.reach-dial": "ships", "agents.connector": "ships", "agents.context": "ships", "agents.sources": "ships", "onboarding.first-run": "ships", "onboarding.shape-tour": "ships", "agents.stop-pause": "ships", "sync.backend": "ships", "account.local-mode": "ships", "account.delete": "ships", "account.avatar": "ships", "account.sign-in-apple": "ships", "account.sign-in-google": "ships", "account.sign-in-microsoft": "ships", "account.sign-in-email": "ships", "account.sign-in-device": "ships", "account.devices": "ships", "account.plans": "ships", "task.times": "ships", "calendar.feed": "ships", "widgets.tasks": "ships", "widgets.controls": "ships", "widgets.quickAdd": "ships", "widgets.do": "ships", "widgets.watchComplications": "not_applicable", "system.shortcuts": "ships", "system.spotlight": "ships", "system.secure-sign-in": "ships", "system.freedesktop": "not_applicable", "watch.app": "not_applicable", "data.import-export": "ships", "data.open-formats": "ships", "agents.list": "ships", "agents.access": "ships", "agents.level-offers": "ships", "agents.runs": "ships", "settings.display": "ships", "support.contact": "ships", "support.community": "ships", "appearance.accents": "ships", "appearance.textures": "ships", "appearance.mode": "ships", "appearance.text-size": "ships"],
    "ipados": ["lists.inbox": "ships", "lists.today": "ships", "lists.review": "ships", "review.waiting": "ships", "review.tracked": "ships", "lists.agent": "ships", "lists.upcoming": "ships", "lists.anytime": "ships", "lists.sort": "ships", "lists.sortTouched": "ships", "lists.repeating": "ships", "lists.logbook": "ships", "lists.faded": "ships", "lists.starred": "ships", "lists.recently-deleted": "ships", "places.areas": "ships", "places.projects": "ships", "places.sections": "ships", "places.checklists": "ships", "task.when-deadline": "ships", "task.repeat": "ships", "task.notes": "ships", "task.attachments": "ships", "task.do": "ships", "task.references": "ships", "task.history": "ships", "task.provenance": "ships", "task.aging": "ships", "task.checklists": "ships", "task.tags": "ships", "task.share": "ships", "task.alerts": "ships", "fade.sweep": "ships", "capture.quick-add": "ships", "sharing.projects": "ships", "sharing.app-links": "ships", "capture.share-target": "ships", "capture.quick-entry": "not_applicable", "edit.filing-suggestion": "ships", "edit.undo": "ships", "edit.multi-select": "ships", "edit.swipe-actions": "ships", "find.quick-find": "ships", "task.page": "ships", "mac.keyboard": "ships", "mac.updates": "not_applicable", "calendar.events": "ships", "import.reminders": "ships", "sync.reminders": "ships", "import.things": "ships", "import.todoist": "ships", "import.microsoft-todo": "ships", "ai.discuss": "ships", "ai.reach-dial": "ships", "agents.connector": "ships", "agents.context": "ships", "agents.sources": "ships", "onboarding.first-run": "ships", "onboarding.shape-tour": "ships", "agents.stop-pause": "ships", "sync.backend": "ships", "account.local-mode": "ships", "account.delete": "ships", "account.avatar": "ships", "account.sign-in-apple": "ships", "account.sign-in-google": "ships", "account.sign-in-microsoft": "ships", "account.sign-in-email": "ships", "account.sign-in-device": "ships", "account.devices": "ships", "account.plans": "ships", "task.times": "ships", "calendar.feed": "ships", "widgets.tasks": "ships", "widgets.controls": "ships", "widgets.quickAdd": "ships", "widgets.do": "ships", "widgets.watchComplications": "not_applicable", "system.shortcuts": "ships", "system.spotlight": "ships", "system.secure-sign-in": "ships", "system.freedesktop": "not_applicable", "watch.app": "not_applicable", "data.import-export": "ships", "data.open-formats": "ships", "agents.list": "ships", "agents.access": "ships", "agents.level-offers": "ships", "agents.runs": "ships", "settings.display": "ships", "support.contact": "ships", "support.community": "ships", "appearance.accents": "ships", "appearance.textures": "ships", "appearance.mode": "ships", "appearance.text-size": "ships"],
    "macos": ["lists.inbox": "ships", "lists.today": "ships", "lists.review": "ships", "review.waiting": "ships", "review.tracked": "ships", "lists.agent": "ships", "lists.upcoming": "ships", "lists.anytime": "ships", "lists.sort": "ships", "lists.sortTouched": "ships", "lists.repeating": "ships", "lists.logbook": "ships", "lists.faded": "ships", "lists.starred": "ships", "lists.recently-deleted": "ships", "places.areas": "ships", "places.projects": "ships", "places.sections": "ships", "places.checklists": "ships", "task.when-deadline": "ships", "task.repeat": "ships", "task.notes": "ships", "task.attachments": "ships", "task.do": "ships", "task.references": "ships", "task.history": "ships", "task.provenance": "ships", "task.aging": "ships", "task.checklists": "ships", "task.tags": "ships", "task.share": "ships", "task.alerts": "ships", "fade.sweep": "ships", "capture.quick-add": "not_applicable", "sharing.projects": "ships", "sharing.app-links": "ships", "capture.share-target": "not_applicable", "capture.quick-entry": "ships", "edit.filing-suggestion": "ships", "edit.undo": "ships", "edit.multi-select": "ships", "edit.swipe-actions": "ships", "find.quick-find": "ships", "task.page": "ships", "mac.keyboard": "ships", "mac.updates": "ships", "calendar.events": "ships", "import.reminders": "ships", "sync.reminders": "ships", "import.things": "ships", "import.todoist": "ships", "import.microsoft-todo": "ships", "ai.discuss": "ships", "ai.reach-dial": "ships", "agents.connector": "ships", "agents.context": "ships", "agents.sources": "ships", "onboarding.first-run": "ships", "onboarding.shape-tour": "ships", "agents.stop-pause": "ships", "sync.backend": "ships", "account.local-mode": "ships", "account.delete": "ships", "account.avatar": "ships", "account.sign-in-apple": "ships", "account.sign-in-google": "ships", "account.sign-in-microsoft": "ships", "account.sign-in-email": "ships", "account.sign-in-device": "ships", "account.devices": "ships", "account.plans": "ships", "task.times": "ships", "calendar.feed": "ships", "widgets.tasks": "ships", "widgets.controls": "ships", "widgets.quickAdd": "ships", "widgets.do": "ships", "widgets.watchComplications": "not_applicable", "system.shortcuts": "ships", "system.spotlight": "ships", "system.secure-sign-in": "ships", "system.freedesktop": "not_applicable", "watch.app": "not_applicable", "data.import-export": "ships", "data.open-formats": "ships", "agents.list": "ships", "agents.access": "ships", "agents.level-offers": "ships", "agents.runs": "ships", "settings.display": "ships", "support.contact": "ships", "support.community": "ships", "appearance.accents": "ships", "appearance.textures": "ships", "appearance.mode": "ships", "appearance.text-size": "ships"],
    "web": ["lists.inbox": "ships", "lists.today": "ships", "lists.review": "ships", "review.waiting": "ships", "review.tracked": "ships", "lists.agent": "ships", "lists.upcoming": "ships", "lists.anytime": "ships", "lists.sort": "ships", "lists.sortTouched": "ships", "lists.repeating": "ships", "lists.logbook": "ships", "lists.faded": "ships", "lists.starred": "ships", "lists.recently-deleted": "ships", "places.areas": "ships", "places.projects": "ships", "places.sections": "ships", "places.checklists": "ships", "task.when-deadline": "ships", "task.repeat": "ships", "task.notes": "ships", "task.attachments": "ships", "task.do": "ships", "task.references": "ships", "task.history": "ships", "task.provenance": "ships", "task.aging": "ships", "task.checklists": "ships", "task.tags": "ships", "task.share": "ships", "task.alerts": "ships", "fade.sweep": "ships", "capture.quick-add": "ships", "sharing.projects": "ships", "sharing.app-links": "not_applicable", "capture.share-target": "ships", "capture.quick-entry": "not_applicable", "edit.filing-suggestion": "ships", "edit.undo": "ships", "edit.multi-select": "ships", "edit.swipe-actions": "not_applicable", "find.quick-find": "ships", "task.page": "ships", "mac.keyboard": "ships", "mac.updates": "not_applicable", "calendar.events": "ships", "import.reminders": "not_applicable", "sync.reminders": "not_applicable", "import.things": "not_applicable", "import.todoist": "ships", "import.microsoft-todo": "planned", "ai.discuss": "ships", "ai.reach-dial": "ships", "agents.connector": "ships", "agents.context": "ships", "agents.sources": "ships", "onboarding.first-run": "ships", "onboarding.shape-tour": "ships", "agents.stop-pause": "ships", "sync.backend": "ships", "account.local-mode": "ships", "account.delete": "ships", "account.avatar": "ships", "account.sign-in-apple": "ships", "account.sign-in-google": "ships", "account.sign-in-microsoft": "ships", "account.sign-in-email": "ships", "account.sign-in-device": "ships", "account.devices": "ships", "account.plans": "ships", "task.times": "ships", "calendar.feed": "ships", "widgets.tasks": "not_applicable", "widgets.controls": "not_applicable", "widgets.quickAdd": "not_applicable", "widgets.do": "not_applicable", "widgets.watchComplications": "not_applicable", "system.shortcuts": "not_applicable", "system.spotlight": "not_applicable", "system.secure-sign-in": "not_applicable", "system.freedesktop": "not_applicable", "watch.app": "not_applicable", "data.import-export": "ships", "data.open-formats": "ships", "agents.list": "ships", "agents.access": "ships", "agents.level-offers": "ships", "agents.runs": "ships", "settings.display": "ships", "support.contact": "ships", "support.community": "ships", "appearance.accents": "ships", "appearance.textures": "ships", "appearance.mode": "ships", "appearance.text-size": "ships"],
    "android": ["lists.inbox": "ships", "lists.today": "ships", "lists.review": "ships", "review.waiting": "ships", "review.tracked": "ships", "lists.agent": "ships", "lists.upcoming": "ships", "lists.anytime": "ships", "lists.sort": "ships", "lists.sortTouched": "ships", "lists.repeating": "ships", "lists.logbook": "ships", "lists.faded": "ships", "lists.starred": "ships", "lists.recently-deleted": "ships", "places.areas": "ships", "places.projects": "ships", "places.sections": "ships", "places.checklists": "ships", "task.when-deadline": "ships", "task.repeat": "ships", "task.notes": "ships", "task.attachments": "ships", "task.do": "ships", "task.references": "ships", "task.history": "ships", "task.provenance": "ships", "task.aging": "ships", "task.checklists": "ships", "task.tags": "ships", "task.share": "ships", "task.alerts": "ships", "fade.sweep": "ships", "capture.quick-add": "ships", "sharing.projects": "ships", "sharing.app-links": "ships", "capture.share-target": "ships", "capture.quick-entry": "not_applicable", "edit.filing-suggestion": "ships", "edit.undo": "ships", "edit.multi-select": "ships", "edit.swipe-actions": "ships", "find.quick-find": "ships", "task.page": "ships", "mac.keyboard": "ships", "mac.updates": "not_applicable", "calendar.events": "ships", "import.reminders": "not_applicable", "sync.reminders": "not_applicable", "import.things": "not_applicable", "import.todoist": "ships", "import.microsoft-todo": "planned", "ai.discuss": "partial", "ai.reach-dial": "ships", "agents.connector": "ships", "agents.context": "ships", "agents.sources": "ships", "onboarding.first-run": "ships", "onboarding.shape-tour": "ships", "agents.stop-pause": "ships", "sync.backend": "ships", "account.local-mode": "ships", "account.delete": "ships", "account.avatar": "ships", "account.sign-in-apple": "ships", "account.sign-in-google": "ships", "account.sign-in-microsoft": "ships", "account.sign-in-email": "ships", "account.sign-in-device": "ships", "account.devices": "ships", "account.plans": "ships", "task.times": "ships", "calendar.feed": "ships", "widgets.tasks": "ships", "widgets.controls": "ships", "widgets.quickAdd": "ships", "widgets.do": "ships", "widgets.watchComplications": "not_applicable", "system.shortcuts": "not_applicable", "system.spotlight": "ships", "system.secure-sign-in": "ships", "system.freedesktop": "not_applicable", "watch.app": "not_applicable", "data.import-export": "ships", "data.open-formats": "planned", "agents.list": "ships", "agents.access": "ships", "agents.level-offers": "ships", "agents.runs": "ships", "settings.display": "ships", "support.contact": "ships", "support.community": "ships", "appearance.accents": "ships", "appearance.textures": "ships", "appearance.mode": "ships", "appearance.text-size": "ships"],
    "windows": ["lists.inbox": "ships", "lists.today": "ships", "lists.review": "partial", "review.waiting": "ships", "review.tracked": "partial", "lists.agent": "ships", "lists.upcoming": "ships", "lists.anytime": "ships", "lists.sort": "ships", "lists.sortTouched": "ships", "lists.repeating": "ships", "lists.logbook": "ships", "lists.faded": "ships", "lists.starred": "ships", "lists.recently-deleted": "ships", "places.areas": "ships", "places.projects": "ships", "places.sections": "ships", "places.checklists": "ships", "task.when-deadline": "ships", "task.repeat": "ships", "task.notes": "ships", "task.attachments": "ships", "task.do": "ships", "task.references": "ships", "task.history": "ships", "task.provenance": "ships", "task.aging": "ships", "task.checklists": "ships", "task.tags": "ships", "task.share": "planned", "task.alerts": "partial", "fade.sweep": "ships", "capture.quick-add": "not_applicable", "sharing.projects": "ships", "sharing.app-links": "planned", "capture.share-target": "planned", "capture.quick-entry": "planned", "edit.filing-suggestion": "planned", "edit.undo": "ships", "edit.multi-select": "ships", "edit.swipe-actions": "planned", "find.quick-find": "ships", "task.page": "partial", "mac.keyboard": "ships", "mac.updates": "planned", "calendar.events": "ships", "import.reminders": "not_applicable", "sync.reminders": "not_applicable", "import.things": "not_applicable", "import.todoist": "ships", "import.microsoft-todo": "planned", "ai.discuss": "partial", "ai.reach-dial": "planned", "agents.connector": "partial", "agents.context": "ships", "agents.sources": "ships", "onboarding.first-run": "ships", "onboarding.shape-tour": "planned", "agents.stop-pause": "ships", "sync.backend": "ships", "account.local-mode": "planned", "account.delete": "ships", "account.avatar": "planned", "account.sign-in-apple": "ships", "account.sign-in-google": "ships", "account.sign-in-microsoft": "ships", "account.sign-in-email": "ships", "account.sign-in-device": "ships", "account.devices": "ships", "account.plans": "ships", "task.times": "ships", "calendar.feed": "ships", "widgets.tasks": "planned", "widgets.controls": "planned", "widgets.quickAdd": "planned", "widgets.do": "planned", "widgets.watchComplications": "not_applicable", "system.shortcuts": "not_applicable", "system.spotlight": "planned", "system.secure-sign-in": "ships", "system.freedesktop": "not_applicable", "watch.app": "not_applicable", "data.import-export": "ships", "data.open-formats": "planned", "agents.list": "ships", "agents.access": "ships", "agents.level-offers": "ships", "agents.runs": "ships", "settings.display": "ships", "support.contact": "ships", "support.community": "ships", "appearance.accents": "ships", "appearance.textures": "planned", "appearance.mode": "ships", "appearance.text-size": "ships"],
    "linux": ["lists.inbox": "ships", "lists.today": "ships", "lists.review": "partial", "review.waiting": "ships", "review.tracked": "partial", "lists.agent": "ships", "lists.upcoming": "ships", "lists.anytime": "ships", "lists.sort": "ships", "lists.sortTouched": "ships", "lists.repeating": "ships", "lists.logbook": "ships", "lists.faded": "ships", "lists.starred": "ships", "lists.recently-deleted": "ships", "places.areas": "ships", "places.projects": "ships", "places.sections": "ships", "places.checklists": "ships", "task.when-deadline": "ships", "task.repeat": "ships", "task.notes": "ships", "task.attachments": "ships", "task.do": "ships", "task.references": "ships", "task.history": "ships", "task.provenance": "ships", "task.aging": "ships", "task.checklists": "ships", "task.tags": "ships", "task.share": "planned", "task.alerts": "partial", "fade.sweep": "ships", "capture.quick-add": "not_applicable", "sharing.projects": "ships", "sharing.app-links": "planned", "capture.share-target": "planned", "capture.quick-entry": "planned", "edit.filing-suggestion": "planned", "edit.undo": "ships", "edit.multi-select": "ships", "edit.swipe-actions": "planned", "find.quick-find": "ships", "task.page": "partial", "mac.keyboard": "ships", "mac.updates": "planned", "calendar.events": "ships", "import.reminders": "not_applicable", "sync.reminders": "not_applicable", "import.things": "not_applicable", "import.todoist": "ships", "import.microsoft-todo": "planned", "ai.discuss": "partial", "ai.reach-dial": "planned", "agents.connector": "partial", "agents.context": "ships", "agents.sources": "ships", "onboarding.first-run": "ships", "onboarding.shape-tour": "planned", "agents.stop-pause": "ships", "sync.backend": "ships", "account.local-mode": "planned", "account.delete": "ships", "account.avatar": "planned", "account.sign-in-apple": "ships", "account.sign-in-google": "ships", "account.sign-in-microsoft": "ships", "account.sign-in-email": "ships", "account.sign-in-device": "ships", "account.devices": "ships", "account.plans": "ships", "task.times": "ships", "calendar.feed": "ships", "widgets.tasks": "planned", "widgets.controls": "planned", "widgets.quickAdd": "planned", "widgets.do": "planned", "widgets.watchComplications": "not_applicable", "system.shortcuts": "not_applicable", "system.spotlight": "planned", "system.secure-sign-in": "ships", "system.freedesktop": "ships", "watch.app": "not_applicable", "data.import-export": "ships", "data.open-formats": "planned", "agents.list": "ships", "agents.access": "ships", "agents.level-offers": "ships", "agents.runs": "ships", "settings.display": "ships", "support.contact": "ships", "support.community": "ships", "appearance.accents": "ships", "appearance.textures": "planned", "appearance.mode": "partial", "appearance.text-size": "ships"],
    "watchos": ["lists.inbox": "partial", "lists.today": "partial", "lists.review": "ships", "review.waiting": "not_applicable", "review.tracked": "not_applicable", "lists.agent": "not_applicable", "lists.upcoming": "not_applicable", "lists.anytime": "not_applicable", "lists.sort": "not_applicable", "lists.sortTouched": "not_applicable", "lists.repeating": "not_applicable", "lists.logbook": "not_applicable", "lists.faded": "not_applicable", "lists.starred": "not_applicable", "lists.recently-deleted": "not_applicable", "places.areas": "not_applicable", "places.projects": "not_applicable", "places.sections": "not_applicable", "places.checklists": "not_applicable", "task.when-deadline": "not_applicable", "task.repeat": "not_applicable", "task.notes": "not_applicable", "task.attachments": "not_applicable", "task.do": "planned", "task.references": "not_applicable", "task.history": "not_applicable", "task.provenance": "not_applicable", "task.aging": "not_applicable", "task.checklists": "not_applicable", "task.tags": "not_applicable", "task.share": "not_applicable", "task.alerts": "not_applicable", "fade.sweep": "not_applicable", "capture.quick-add": "not_applicable", "sharing.projects": "not_applicable", "sharing.app-links": "not_applicable", "capture.share-target": "not_applicable", "capture.quick-entry": "not_applicable", "edit.filing-suggestion": "not_applicable", "edit.undo": "not_applicable", "edit.multi-select": "not_applicable", "edit.swipe-actions": "ships", "find.quick-find": "not_applicable", "task.page": "partial", "mac.keyboard": "not_applicable", "mac.updates": "not_applicable", "calendar.events": "not_applicable", "import.reminders": "not_applicable", "sync.reminders": "not_applicable", "import.things": "not_applicable", "import.todoist": "not_applicable", "import.microsoft-todo": "not_applicable", "ai.discuss": "not_applicable", "ai.reach-dial": "not_applicable", "agents.connector": "not_applicable", "agents.context": "not_applicable", "agents.sources": "not_applicable", "onboarding.first-run": "not_applicable", "onboarding.shape-tour": "not_applicable", "agents.stop-pause": "not_applicable", "sync.backend": "planned", "account.local-mode": "not_applicable", "account.delete": "not_applicable", "account.avatar": "not_applicable", "account.sign-in-apple": "not_applicable", "account.sign-in-google": "not_applicable", "account.sign-in-microsoft": "not_applicable", "account.sign-in-email": "not_applicable", "account.sign-in-device": "not_applicable", "account.devices": "not_applicable", "account.plans": "not_applicable", "task.times": "not_applicable", "calendar.feed": "not_applicable", "widgets.tasks": "not_applicable", "widgets.controls": "partial", "widgets.quickAdd": "ships", "widgets.do": "not_applicable", "widgets.watchComplications": "ships", "system.shortcuts": "not_applicable", "system.spotlight": "not_applicable", "system.secure-sign-in": "ships", "system.freedesktop": "not_applicable", "watch.app": "ships", "data.import-export": "not_applicable", "data.open-formats": "not_applicable", "agents.list": "not_applicable", "agents.access": "not_applicable", "agents.level-offers": "not_applicable", "agents.runs": "ships", "settings.display": "not_applicable", "support.contact": "not_applicable", "support.community": "not_applicable", "appearance.accents": "not_applicable", "appearance.textures": "not_applicable", "appearance.mode": "not_applicable", "appearance.text-size": "not_applicable"],
  ]

  /// `ships`, `partial`, `planned` or `not_applicable`; nil for an unknown platform or ID.
  static func status(_ featureId: String, on platform: String) -> String? {
    byPlatform[platform]?[featureId]
  }

  /// A surface for `featureId` renders on `platform` only when it ships there
  /// (fully or partly). Planned and not-applicable features show no dead UI (ADR 0015).
  static func isAvailable(_ featureId: String, on platform: String) -> Bool {
    switch status(featureId, on: platform) {
    case "ships", "partial": return true
    default: return false
    }
  }
}
