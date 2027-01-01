// GENERATED FILE — DO NOT EDIT BY HAND.
// Sources: registry/entities.json, registry/rules.json, registry/destinations.json, registry/surfaces.json, registry/stats.json, registry/interop.json
// Regenerate: node scripts/gen-registries.mjs
#![allow(dead_code)]

/// Numeric domain constants (`registry/rules.json`).
pub mod rules {
    pub const CUE_DECAY_DAYS: i64 = 7;
    pub const FADE_WINDOW_DAYS: i64 = 7;
    pub const FADE_GRACE_DAYS: i64 = 1;
    pub const FADE_MIN_OPACITY: f64 = 0.55;
    pub const FADE_SWEEP_WEEKDAY: i64 = 1;
    pub const RECENTLY_DELETED_DAYS: i64 = 30;
    pub const SPOTLIGHT_COMPLETED_DAYS: i64 = 30;
    pub const UPCOMING_CALENDAR_DAYS: i64 = 30;
    pub const TOAST_DURATION_SECONDS: i64 = 7;
    pub const ANSWER_UNDO_SECONDS: i64 = 5;
    pub const AGENT_RUN_BUDGET: i64 = 5;
    pub const CLAIM_TTL_DEFAULT_SECONDS: i64 = 1800;
    pub const CLAIM_TTL_MAX_SECONDS: i64 = 14400;
    pub const TOMBSTONE_TTL_DAYS: i64 = 90;
    pub const CLIENT_OP_TTL_DAYS: i64 = 30;
    pub const CHANGE_LOG_TTL_DAYS: i64 = 365;
    pub const DELETE_GRACE_SECONDS: i64 = 120;
    pub const DO_STALE_HOURS: i64 = 4;
    pub const DO_LAPSE_HOURS: i64 = 24;
    pub const NAVIGATION_HISTORY_LIMIT: i64 = 50;
    pub const AUTO_VERIFY_REOPEN_DAYS: i64 = 7;
}

/// Wire limits (`registry/entities.json` `limits`).
pub mod limits {
    pub const TEXT_MAX: i64 = 2000;
    pub const TITLE_MAX: i64 = 1000;
    pub const NOTES_MAX: i64 = 100000;
    pub const ATTACHMENT_POINTER_MAX: i64 = 4000;
    pub const STAMP_MAX: i64 = 40;
    pub const MAX_ATTACHMENT_BYTES: i64 = 26214400;
    pub const MAX_USER_ATTACHMENT_BYTES: i64 = 53687091200;
    pub const MAX_OPS_PER_PUSH: i64 = 500;
    pub const MAX_PULL: i64 = 1000;
    pub const MAX_CHECKLIST_ITEMS_PER_TASK: i64 = 200;
    pub const MAX_PROJECTS_PER_ACCOUNT: i64 = 5000;
    pub const MAX_AREAS_PER_ACCOUNT: i64 = 1000;
    pub const MAX_TAGS_PER_ACCOUNT: i64 = 1000;
    pub const MAX_TURNS_PER_TASK: i64 = 1000;
    pub const MAX_ATTACHMENTS_PER_TASK: i64 = 100;
    pub const MAX_TAGS_PER_TASK: i64 = 20;
    pub const TAG_NAME_MAX: i64 = 64;
    pub const MAX_SUBTASKS: i64 = 500;
    pub const MAX_REFS_PER_TASK: i64 = 20;
    pub const REF_KEY_MAX: i64 = 1000;
    pub const REF_SNAPSHOT_MAX: i64 = 2048;
    pub const DO_PLANNED_MINUTES_MAX: i64 = 240;
    pub const DO_NOTE_MAX: i64 = 500;
    pub const MAX_ARTIFACT_REFS: i64 = 100;
    pub const TURN_PROVIDER_MAX: i64 = 32;
    pub const TURN_QUESTION_MAX: i64 = 10000;
    pub const TURN_OPTION_MAX: i64 = 500;
    pub const TURN_MAX_OPTIONS: i64 = 20;
    pub const TURN_MAX_QUESTIONS: i64 = 4;
    pub const TURN_QUESTION_MIN_OPTIONS: i64 = 2;
    pub const TURN_QUESTION_MAX_OPTIONS: i64 = 4;
    pub const TURN_HEADER_MAX: i64 = 12;
    pub const TURN_OPTION_LABEL_MAX: i64 = 80;
    pub const TURN_OPTION_DESCRIPTION_MAX: i64 = 300;
    pub const TURN_CHOSEN_MAX: i64 = 500;
    pub const TURN_OTHER_TEXT_MAX: i64 = 10000;
    pub const TURN_NOTE_MAX: i64 = 100000;
}

/// Canonical enum values (`registry/entities.json` `enums`).
pub mod enums {
    pub mod task_status {
        pub const OPEN: &str = "open";
        pub const DONE: &str = "done";
        pub const CANCELLED: &str = "cancelled";
        pub const CHECKLIST_CHECKED: &str = "checklistChecked";
        pub const REPEAT_EXPIRED: &str = "repeatExpired";
        pub const ALL: &[&str] = &["open", "done", "cancelled", "checklistChecked", "repeatExpired"];
    }
    pub mod recurrence_missed {
        pub const KEEP_ONE_OPEN: &str = "keepOneOpen";
        pub const START_FRESH: &str = "startFresh";
        pub const KEEP_EACH: &str = "keepEach";
        pub const ALL: &[&str] = &["keepOneOpen", "startFresh", "keepEach"];
    }
    pub mod checklist_mode {
        pub const PLAIN: &str = "plain";
        pub const GROCERIES: &str = "groceries";
        pub const ALL: &[&str] = &["plain", "groceries"];
    }
    pub mod task_source {
        pub const APP: &str = "app";
        pub const MCP: &str = "mcp";
        pub const ALL: &[&str] = &["app", "mcp"];
    }
    pub mod task_added_via {
        pub const TYPED: &str = "typed";
        pub const QUICK_ENTRY: &str = "quick_entry";
        pub const QUICK_ADD: &str = "quick_add";
        pub const SHARE: &str = "share";
        pub const SHORTCUT: &str = "shortcut";
        pub const IMPORT: &str = "import";
        pub const AGENT: &str = "agent";
        pub const API: &str = "api";
        pub const ALL: &[&str] = &[
            "typed",
            "quick_entry",
            "quick_add",
            "share",
            "shortcut",
            "import",
            "agent",
            "api",
        ];
    }
    pub mod project_status {
        pub const ACTIVE: &str = "active";
        pub const DONE: &str = "done";
        pub const CANCELLED: &str = "cancelled";
        pub const ALL: &[&str] = &["active", "done", "cancelled"];
    }
    pub mod task_kind {
        pub const HEADING: &str = "heading";
        pub const ALL: &[&str] = &["heading"];
    }
    pub mod list_sort {
        pub const MANUAL: &str = "manual";
        pub const WHEN: &str = "when";
        pub const DEADLINE: &str = "deadline";
        pub const TITLE: &str = "title";
        pub const CREATED: &str = "created";
        pub const TOUCHED: &str = "touched";
        pub const ALL: &[&str] = &["manual", "when", "deadline", "title", "created", "touched"];
    }
    pub mod recurrence_unit {
        pub const DAY: &str = "day";
        pub const WEEK: &str = "week";
        pub const MONTH: &str = "month";
        pub const YEAR: &str = "year";
        pub const ALL: &[&str] = &["day", "week", "month", "year"];
    }
    pub mod reminder_mode {
        pub const FLOATING: &str = "floating";
        pub const FIXED: &str = "fixed";
        pub const ALL: &[&str] = &["floating", "fixed"];
    }
    pub mod convo_assignee {
        pub const ME: &str = "me";
        pub const LOCAL: &str = "local";
        pub const CLAUDE: &str = "claude";
        pub const ALL: &[&str] = &["me", "local", "claude"];
    }
    pub mod convo_end_state {
        pub const AGENT_DONE: &str = "agent_done";
        pub const HUMAN_DONE: &str = "human_done";
        pub const AGENT_ASSISTED_DONE: &str = "agent_assisted_done";
        pub const AGENT_VERIFIED_DONE: &str = "agent_verified_done";
        pub const NEEDS_VERIFY: &str = "needs_verify";
        pub const DECOMPOSED: &str = "decomposed";
        pub const REMINDER_SET: &str = "reminder_set";
        pub const PROMOTED_TO_TODAY: &str = "promoted_to_today";
        pub const WONT_DO: &str = "wont_do";
        pub const OPEN: &str = "open";
        pub const ALL: &[&str] = &[
            "agent_done",
            "human_done",
            "agent_assisted_done",
            "agent_verified_done",
            "needs_verify",
            "decomposed",
            "reminder_set",
            "promoted_to_today",
            "wont_do",
            "open",
        ];
    }
    pub mod verification_mode {
        pub const HUMAN: &str = "human";
        pub const AUTO: &str = "auto";
        pub const ALL: &[&str] = &["human", "auto"];
    }
    pub mod convo_handoff_action_type {
        pub const OPEN_URL: &str = "open_url";
        pub const COMPOSE: &str = "compose";
        pub const CALL: &str = "call";
        pub const NONE: &str = "none";
        pub const ALL: &[&str] = &["open_url", "compose", "call", "none"];
    }
    pub mod convo_turn_role {
        pub const USER: &str = "user";
        pub const PROVIDER: &str = "provider";
        pub const ALL: &[&str] = &["user", "provider"];
    }
    pub mod convo_turn_step {
        pub const CONFIRM: &str = "confirm";
        pub const GROUND: &str = "ground";
        pub const SCOPE: &str = "scope";
        pub const DECIDE: &str = "decide";
        pub const WORK: &str = "work";
        pub const ALL: &[&str] = &["confirm", "ground", "scope", "decide", "work"];
    }
    pub mod do_exit {
        pub const DONE: &str = "done";
        pub const STOPPED: &str = "stopped";
        pub const LATER: &str = "later";
        pub const REPLACED: &str = "replaced";
        pub const CLOSED: &str = "closed";
        pub const ALL: &[&str] = &["done", "stopped", "later", "replaced", "closed"];
    }
    pub mod task_ref_role {
        pub const ABOUT: &str = "about";
        pub const FROM: &str = "from";
        pub const BLOCKED_BY: &str = "blocked_by";
        pub const FOLLOW_UP: &str = "follow_up";
        pub const ALL: &[&str] = &["about", "from", "blocked_by", "follow_up"];
    }
    pub mod telemetry_level {
        pub const NONE: &str = "none";
        pub const MINIMAL: &str = "minimal";
        pub const BALANCED: &str = "balanced";
        pub const FULL: &str = "full";
        pub const ALL: &[&str] = &["none", "minimal", "balanced", "full"];
    }
    pub mod appearance_mode {
        pub const SYSTEM: &str = "system";
        pub const LIGHT: &str = "light";
        pub const DARK: &str = "dark";
        pub const ALL: &[&str] = &["system", "light", "dark"];
    }
    pub mod accent_color {
        pub const COLORFUL: &str = "colorful";
        pub const TAMARILLO: &str = "tamarillo";
        pub const PERSIMMON: &str = "persimmon";
        pub const YUZU: &str = "yuzu";
        pub const CARAMBOLA: &str = "carambola";
        pub const HASKAP: &str = "haskap";
        pub const ACAI: &str = "acai";
        pub const PITAYA: &str = "pitaya";
        pub const JABUTICABA: &str = "jabuticaba";
        pub const ALL: &[&str] = &[
            "colorful",
            "tamarillo",
            "persimmon",
            "yuzu",
            "carambola",
            "haskap",
            "acai",
            "pitaya",
            "jabuticaba",
        ];
    }
    pub mod app_icon_finish {
        pub const OBSIDIAN: &str = "obsidian";
        pub const CERAMIC: &str = "ceramic";
        pub const FRAMED: &str = "framed";
        pub const ALL: &[&str] = &["obsidian", "ceramic", "framed"];
    }
    pub mod canvas_texture {
        pub const NONE: &str = "none";
        pub const TOPOGRAPHY: &str = "topography";
        pub const FIELD_MATRIX: &str = "fieldMatrix";
        pub const STIPPLE_DRIFT: &str = "stippleDrift";
        pub const RIDGES: &str = "ridges";
        pub const WASHI_PAPER: &str = "washiPaper";
        pub const ALL: &[&str] = &[
            "none",
            "topography",
            "fieldMatrix",
            "stippleDrift",
            "ridges",
            "washiPaper",
        ];
    }
    pub mod texture_motion {
        pub const STILL: &str = "still";
        pub const SLOW_DRIFT: &str = "slowDrift";
        pub const ALL: &[&str] = &["still", "slowDrift"];
    }
}

/// Synced entity names (`registry/entities.json` `entities`).
pub mod entity_names {
    pub const TASK: &str = "task";
    pub const AREA: &str = "area";
    pub const PROJECT: &str = "project";
    pub const ATTACHMENT: &str = "attachment";
    pub const CHECKLIST_ITEM: &str = "checklistItem";
    pub const TASK_REF: &str = "taskRef";
    pub const TAG: &str = "tag";
    pub const DO_SESSION: &str = "doSession";
    pub const CONVO: &str = "convo";
    pub const SETTING: &str = "setting";
}

/// Destination IDs (`registry/destinations.json`).
pub mod destination_ids {
    pub const INBOX: &str = "inbox";
    pub const TODAY: &str = "today";
    pub const REVIEW: &str = "review";
    pub const AGENT: &str = "agent";
    pub const UPCOMING: &str = "upcoming";
    pub const REPEATING: &str = "repeating";
    pub const ANYTIME: &str = "anytime";
    pub const LOGBOOK: &str = "logbook";
    pub const STARRED: &str = "starred";
    pub const FADED: &str = "faded";
    pub const RECENTLY_DELETED: &str = "recentlyDeleted";
}

/// User stats metrics, notes and summary rules (`registry/stats.json`).
pub mod stats {
    pub mod metrics {
        pub const DONE: &str = "done";
        pub const DONE_AGENT: &str = "done_agent";
        pub const LET_GO: &str = "let_go";
        pub const SWEEP: &str = "sweep";
        pub const WRAP_UP: &str = "wrap_up";
        pub const CREATED: &str = "created";
        pub const CREATED_AGENT: &str = "created_agent";
        pub const FADED: &str = "faded";
        pub const DEFERRED: &str = "deferred";
        pub const WORKED_ON: &str = "worked_on";
        pub const ALL: &[&str] = &[
            "done",
            "done_agent",
            "let_go",
            "sweep",
            "wrap_up",
            "created",
            "created_agent",
            "faded",
            "deferred",
            "worked_on",
        ];
        /// Totalled per week and per month.
        pub const PERIOD: &[&str] = &[
            "done",
            "done_agent",
            "let_go",
            "created",
            "created_agent",
            "faded",
            "deferred",
            "worked_on",
        ];
        /// All-time totals that never reset.
        pub const FOUNDATION: &[&str] = &["done", "let_go", "sweep", "wrap_up"];
        /// The user's own activity, for the return note.
        pub const ACTIVITY: &[&str] = &[
            "done",
            "done_agent",
            "let_go",
            "sweep",
            "wrap_up",
            "created",
            "deferred",
            "worked_on",
        ];
        /// At most one per day.
        pub const ONCE_A_DAY: &[&str] = &["sweep", "wrap_up"];
    }
    /// Quiet note IDs, in priority order.
    pub mod notes {
        pub const WELCOME_BACK: &str = "welcome_back";
        pub const QUIET_WEEK: &str = "quiet_week";
        pub const LIGHTER_LIST: &str = "lighter_list";
        pub const WITH_AGENT: &str = "with_agent";
    }
    pub const DEFAULT_WEEKS: i64 = 12;
    pub const DEFAULT_MONTHS: i64 = 12;
    pub const DEFAULT_WEEK_ENDS_ON: i64 = 7;
    pub const RECENT_SWEEP_WEEKS: i64 = 4;
    pub const RETURN_AFTER_QUIET_DAYS: i64 = 7;
    pub const QUIET_WEEK_MAX: i64 = 1;
}

/// The open task model (`registry/interop.json`, ADR 0081).
pub mod interop {
    pub const JSCALENDAR_PREFIX: &str = "septena:";
    pub const VTODO_PREFIX: &str = "X-SEPTENA-";

    /// One concept of a task with its home in each standard.
    pub struct Field {
        pub id: &'static str,
        pub septena: &'static [&'static str],
        pub jscalendar: Option<&'static str>,
        pub vtodo: Option<&'static str>,
        pub todotxt: Option<&'static str>,
        pub extension: Option<&'static str>,
    }

    /// The five rules of the mapping, by ID.
    pub mod rules {
        pub const KEEP_UNKNOWN: &str = "keep-unknown";
        pub const EXTENSIONS: &str = "extensions";
        pub const LISTS_ARE_COLLECTIONS: &str = "lists-are-collections";
        pub const RECURRENCE_KEPT: &str = "recurrence-kept";
        pub const DELETE_IS_TRASH: &str = "delete-is-trash";
        pub const ALL: &[&str] = &[
            "keep-unknown",
            "extensions",
            "lists-are-collections",
            "recurrence-kept",
            "delete-is-trash",
        ];
    }

    pub const FIELDS: &[Field] = &[
        Field {
            id: "identity",
            septena: &["id"],
            jscalendar: Some("uid"),
            vtodo: Some("UID"),
            todotxt: Some("id:"),
            extension: None,
        },
        Field {
            id: "title",
            septena: &["title"],
            jscalendar: Some("title"),
            vtodo: Some("SUMMARY"),
            todotxt: Some("line text"),
            extension: None,
        },
        Field {
            id: "notes",
            septena: &["notes"],
            jscalendar: Some("description"),
            vtodo: Some("DESCRIPTION"),
            todotxt: None,
            extension: None,
        },
        Field {
            id: "status",
            septena: &["status"],
            jscalendar: Some("progress"),
            vtodo: Some("STATUS"),
            todotxt: Some("x"),
            extension: None,
        },
        Field {
            id: "completed",
            septena: &["completedAt"],
            jscalendar: Some("progressUpdated"),
            vtodo: Some("COMPLETED"),
            todotxt: Some("completion date"),
            extension: None,
        },
        Field {
            id: "start",
            septena: &["scheduled", "startTime", "timeZone"],
            jscalendar: Some("start"),
            vtodo: Some("DTSTART"),
            todotxt: Some("t:"),
            extension: None,
        },
        Field {
            id: "deadline",
            septena: &["deadline"],
            jscalendar: Some("due"),
            vtodo: Some("DUE"),
            todotxt: Some("due:"),
            extension: None,
        },
        Field {
            id: "duration",
            septena: &["durationMinutes"],
            jscalendar: Some("estimatedDuration"),
            vtodo: Some("DURATION"),
            todotxt: None,
            extension: Some("duration"),
        },
        Field {
            id: "tags",
            septena: &["tags"],
            jscalendar: Some("keywords"),
            vtodo: Some("CATEGORIES"),
            todotxt: Some("@context"),
            extension: None,
        },
        Field {
            id: "starred",
            septena: &["starred"],
            jscalendar: Some("priority"),
            vtodo: Some("PRIORITY"),
            todotxt: Some("(A)"),
            extension: None,
        },
        Field {
            id: "list",
            septena: &["project", "area"],
            jscalendar: None,
            vtodo: None,
            todotxt: Some("+project"),
            extension: Some("list"),
        },
        Field {
            id: "heading",
            septena: &["heading"],
            jscalendar: None,
            vtodo: None,
            todotxt: None,
            extension: Some("heading"),
        },
        Field {
            id: "order",
            septena: &["position"],
            jscalendar: None,
            vtodo: Some("X-APPLE-SORT-ORDER"),
            todotxt: None,
            extension: Some("position"),
        },
        Field {
            id: "repeat",
            septena: &[
                "recurrenceUnit",
                "recurrenceInterval",
                "recurrenceWeekdays",
                "recurrenceMonthDay",
                "recurrenceOrdinalWeekday",
                "recurrenceAfterCompletion",
                "recurrenceAnchorDate",
            ],
            jscalendar: Some("recurrenceRules"),
            vtodo: Some("RRULE"),
            todotxt: Some("rec:"),
            extension: Some("repeat"),
        },
        Field {
            id: "reminder",
            septena: &["reminderAt"],
            jscalendar: Some("alerts"),
            vtodo: Some("VALARM"),
            todotxt: None,
            extension: None,
        },
        Field {
            id: "checklist",
            septena: &["checklistItem.title", "checklistItem.checked", "checklistItem.position"],
            jscalendar: None,
            vtodo: None,
            todotxt: None,
            extension: Some("checklist"),
        },
        Field {
            id: "waiting",
            septena: &["waitingOn", "waitingSince"],
            jscalendar: None,
            vtodo: None,
            todotxt: None,
            extension: Some("waiting-on"),
        },
        Field {
            id: "created",
            septena: &["createdAt", "touchedAt"],
            jscalendar: Some("created"),
            vtodo: Some("CREATED"),
            todotxt: Some("creation date"),
            extension: None,
        },
    ];
}

/// Checklist group keys (`registry/surfaces.json` `checklistProjects.groups`).
pub mod checklist_groups {
    pub const KEYS: &[&str] = &["produce", "dairy", "bakery", "meatSeafood", "pantry", "frozen"];
}
