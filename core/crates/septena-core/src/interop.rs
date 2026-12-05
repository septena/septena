//! Round trips between a Septena task and the open standards (ADR 0081,
//! `docs/OPEN_STANDARDS_SPEC.md` §3, `registry/interop.json`). Vectors:
//! `interop.json`. Pure: text and JSON in, text and JSON out.
//!
//! A task crosses as JSCalendar (a JSON object, RFC 8984) or as a VTODO (text,
//! RFC 5545). The reader returns the mapped fields plus an **opaque** blob. The
//! host stores the blob per task and passes it back on the next write. The blob
//! holds what the core does not understand (rule `keep-unknown`), so the output
//! carries it back unchanged. Septena fields with no home in a standard travel
//! as `septena:<ext>` (JSCalendar) or `X-SEPTENA-<EXT>` (VTODO), rule
//! `extensions`. The host owns the other rules: a list is a CalDAV collection,
//! and a delete from another app is a move to the trash.
//!
//! JSON functions (see `JSON_FUNCTIONS`): `taskToJscalendar`,
//! `taskFromJscalendar`, `taskToVtodo`, `taskFromVtodo`, `roundTripJscalendar`,
//! `roundTripVtodo`, and the export-only `taskToTodotxt`.
//!
//! Known limits: a VTODO that names a `TZID` is written without a `VTIMEZONE`;
//! JSCalendar `keywords` have no order; a stamp with a UTC offset is written in
//! UTC.

use serde_json::{Map, Value, json};

use crate::date::{Day, MS_PER_DAY, parse_instant_ms};
use crate::error::CoreError;
use crate::recurrence::{OrdinalWeekday, RecurrenceRule};
use crate::registry::enums::{recurrence_unit, task_status};
use crate::registry::interop as spec;

const UID_SUFFIX: &str = "@septena.app";
const PRODID: &str = "-//Septena//Tasks//EN";
const DAY_CODES: [&str; 7] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const ALERT_KEY: &str = "septena-reminder";
const FALLBACK_STAMP: &str = "19700101T000000Z";

// ---------------------------------------------------------------------------
// The task, neutral between the two formats
// ---------------------------------------------------------------------------

type Pair = (Option<String>, Option<String>);

struct Neutral {
    id: String,
    title: Option<String>,
    notes: Option<String>,
    status: &'static str,
    completed_at: Option<String>,
    scheduled: Option<String>,
    start_time: Option<String>,
    time_zone: Option<String>,
    deadline: Option<String>,
    duration: Option<i64>,
    tags: Vec<String>,
    starred: bool,
    /// The repeat rule Septena can hold, and the anchor day.
    repeat: Option<(RecurrenceRule, Option<String>)>,
    reminder_at: Option<String>,
    created_at: Option<String>,
    touched_at: Option<String>,
    parent_uid: Option<String>,
    // Extension fields. `None` means the extension was not there.
    list: Option<Pair>,
    heading: Option<String>,
    position: Option<f64>,
    waiting: Option<Pair>,
    checklist: Option<Vec<Value>>,
}

impl Neutral {
    fn new(id: String) -> Neutral {
        Neutral {
            id,
            title: None,
            notes: None,
            status: task_status::OPEN,
            completed_at: None,
            scheduled: None,
            start_time: None,
            time_zone: None,
            deadline: None,
            duration: None,
            tags: Vec::new(),
            starred: false,
            repeat: None,
            reminder_at: None,
            created_at: None,
            touched_at: None,
            parent_uid: None,
            list: None,
            heading: None,
            position: None,
            waiting: None,
            checklist: None,
        }
    }
}

/// What a reader returns besides the task.
struct Read {
    n: Neutral,
    /// The opaque section of this format.
    section: Map<String, Value>,
    /// The other app wrote a repeat rule that Septena cannot hold.
    repeat_kept: bool,
}

fn ext(field: &str) -> &'static str {
    spec::FIELDS
        .iter()
        .find(|f| f.id == field)
        .and_then(|f| f.extension)
        .unwrap_or("")
}

fn js_key(field: &str) -> String {
    format!("{}{}", spec::JSCALENDAR_PREFIX, ext(field))
}

fn vt_key(field: &str) -> String {
    format!("{}{}", spec::VTODO_PREFIX, ext(field).to_ascii_uppercase())
}

fn bad(message: impl Into<String>) -> CoreError {
    CoreError::invalid(message)
}

// ---------------------------------------------------------------------------
// Task row <-> neutral
// ---------------------------------------------------------------------------

fn obj_str(o: &Map<String, Value>, key: &str) -> Option<String> {
    o.get(key).and_then(Value::as_str).map(str::to_string)
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0),
        _ => false,
    }
}

/// A JSON column that a host may hold as a JSON string.
fn structured(task: &Map<String, Value>, key: &str) -> Option<Value> {
    match task.get(key)? {
        Value::Null => None,
        Value::String(s) => serde_json::from_str(s).ok(),
        other => Some(other.clone()),
    }
}

fn day_field(task: &Map<String, Value>, key: &str) -> Result<Option<String>, CoreError> {
    match obj_str(task, key) {
        None => Ok(None),
        Some(raw) => match Day::parse(&raw) {
            Some(day) => Ok(Some(day.to_string())),
            None => Err(bad(format!("{key} is not a day"))),
        },
    }
}

fn stamp_field(task: &Map<String, Value>, key: &str) -> Result<Option<String>, CoreError> {
    match obj_str(task, key) {
        None => Ok(None),
        Some(raw) => match parse_instant_ms(&raw) {
            Some(ms) => Ok(Some(instant_text(ms))),
            None => Err(bad(format!("{key} is not an instant"))),
        },
    }
}

fn neutral_from_task(input: &Value) -> Result<Neutral, CoreError> {
    let task = input
        .get("task")
        .and_then(Value::as_object)
        .ok_or_else(|| bad("task must be an object"))?;
    let id = obj_str(task, "id").ok_or_else(|| bad("task.id is required"))?;
    let mut n = Neutral::new(id);
    n.title = obj_str(task, "title");
    n.notes = obj_str(task, "notes");
    n.status = match obj_str(task, "status").as_deref() {
        Some(task_status::DONE) => task_status::DONE,
        Some(task_status::CANCELLED) => task_status::CANCELLED,
        _ => task_status::OPEN,
    };
    n.completed_at = stamp_field(task, "completedAt")?;
    n.scheduled = day_field(task, "scheduled")?;
    n.deadline = day_field(task, "deadline")?;
    if let Some(time) = obj_str(task, "startTime") {
        let (h, m, _) = parse_hms(&time).ok_or_else(|| bad("startTime is not a time"))?;
        n.start_time = Some(format!("{h:02}:{m:02}"));
    }
    n.time_zone = obj_str(task, "timeZone");
    n.duration = task.get("durationMinutes").and_then(Value::as_i64);
    if let Some(Value::Array(items)) = structured(task, "tags") {
        n.tags = items.iter().filter_map(|v| v.as_str().map(str::to_string)).collect();
    }
    n.starred = truthy(task.get("starred"));
    n.reminder_at = obj_str(task, "reminderAt");
    if let Some(r) = &n.reminder_at {
        reminder_to_ical(r).ok_or_else(|| bad("reminderAt is not a time"))?;
    }
    n.created_at = stamp_field(task, "createdAt")?;
    n.touched_at = stamp_field(task, "touchedAt")?;
    if let Some(unit) = obj_str(task, "recurrenceUnit") {
        if !recurrence_unit::ALL.contains(&unit.as_str()) {
            return Err(bad(format!("recurrenceUnit {unit} is not a unit")));
        }
        let weekdays = match structured(task, "recurrenceWeekdays") {
            Some(Value::Array(items)) => {
                let mut days = Vec::new();
                for item in items {
                    let day = item
                        .as_i64()
                        .and_then(|d| i32::try_from(d).ok())
                        .filter(|d| (1..=7).contains(d))
                        .ok_or_else(|| bad("recurrenceWeekdays must hold 1 to 7"))?;
                    days.push(day);
                }
                Some(days)
            }
            _ => None,
        };
        let ordinal_weekday = structured(task, "recurrenceOrdinalWeekday").and_then(|v| {
            let ordinal = i32::try_from(v.get("ordinal")?.as_i64()?).ok()?;
            let weekday = i32::try_from(v.get("weekday")?.as_i64()?).ok()?;
            Some(OrdinalWeekday { ordinal, weekday })
        });
        let rule = RecurrenceRule {
            unit,
            interval: task
                .get("recurrenceInterval")
                .and_then(Value::as_i64)
                .and_then(|i| i32::try_from(i).ok())
                .filter(|i| *i >= 1)
                .unwrap_or(1),
            after_completion: truthy(task.get("recurrenceAfterCompletion")),
            weekdays,
            month_day: task
                .get("recurrenceMonthDay")
                .and_then(Value::as_i64)
                .and_then(|d| i32::try_from(d).ok()),
            ordinal_weekday,
        };
        n.repeat = Some((rule, day_field(task, "recurrenceAnchorDate")?));
    }
    if task.contains_key("project") || task.contains_key("area") {
        let list = (obj_str(task, "project"), obj_str(task, "area"));
        if list.0.is_some() || list.1.is_some() {
            n.list = Some(list);
        }
    }
    n.heading = obj_str(task, "heading");
    n.position = task.get("position").and_then(Value::as_f64);
    let waiting = (obj_str(task, "waitingOn"), day_field(task, "waitingSince")?);
    if waiting.0.is_some() || waiting.1.is_some() {
        n.waiting = Some(waiting);
    }
    if let Some(items) = input.get("checklist").and_then(Value::as_array) {
        let items: Vec<Value> = items
            .iter()
            .filter_map(Value::as_object)
            .map(|o| {
                let mut o = o.clone();
                o.remove("taskId");
                Value::Object(o)
            })
            .collect();
        if !items.is_empty() {
            n.checklist = Some(items);
        }
    }
    n.parent_uid = obj_str(input.as_object().unwrap_or(&Map::new()), "parentUid");
    Ok(n)
}

fn task_json(n: &Neutral) -> Value {
    let mut t = Map::new();
    t.insert("id".into(), json!(n.id));
    t.insert("title".into(), json!(n.title));
    t.insert("notes".into(), json!(n.notes));
    t.insert("status".into(), json!(n.status));
    t.insert("completedAt".into(), json!(n.completed_at));
    t.insert("scheduled".into(), json!(n.scheduled));
    t.insert("startTime".into(), json!(n.start_time));
    t.insert("timeZone".into(), json!(n.time_zone));
    t.insert("deadline".into(), json!(n.deadline));
    t.insert("durationMinutes".into(), json!(n.duration));
    t.insert("tags".into(), json!(n.tags));
    t.insert("starred".into(), json!(n.starred));
    t.insert("reminderAt".into(), json!(n.reminder_at));
    t.insert("createdAt".into(), json!(n.created_at));
    t.insert("touchedAt".into(), json!(n.touched_at));
    match &n.repeat {
        Some((rule, anchor)) => {
            t.insert("recurrenceUnit".into(), json!(rule.unit));
            t.insert("recurrenceInterval".into(), json!(rule.interval));
            t.insert("recurrenceAfterCompletion".into(), json!(rule.after_completion));
            t.insert("recurrenceWeekdays".into(), json!(rule.weekdays));
            t.insert("recurrenceMonthDay".into(), json!(rule.month_day));
            let ordinal = rule
                .ordinal_weekday
                .map(|o| json!({ "ordinal": o.ordinal, "weekday": o.weekday }));
            t.insert("recurrenceOrdinalWeekday".into(), json!(ordinal));
            t.insert("recurrenceAnchorDate".into(), json!(anchor));
        }
        None => {
            t.insert("recurrenceUnit".into(), Value::Null);
            t.insert("recurrenceInterval".into(), Value::Null);
            t.insert("recurrenceAfterCompletion".into(), json!(false));
            t.insert("recurrenceWeekdays".into(), Value::Null);
            t.insert("recurrenceMonthDay".into(), Value::Null);
            t.insert("recurrenceOrdinalWeekday".into(), Value::Null);
            t.insert("recurrenceAnchorDate".into(), Value::Null);
        }
    }
    if let Some((project, area)) = &n.list {
        t.insert("project".into(), json!(project));
        t.insert("area".into(), json!(area));
    }
    if let Some(heading) = &n.heading {
        t.insert("heading".into(), json!(heading));
    }
    if let Some(position) = n.position {
        t.insert("position".into(), json!(position));
    }
    if let Some((on, since)) = &n.waiting {
        t.insert("waitingOn".into(), json!(on));
        t.insert("waitingSince".into(), json!(since));
    }
    Value::Object(t)
}

/// The full result of a read: task, checklist, opaque blob and hints.
fn read_result(read: Read, format: &str, input: &Value) -> Value {
    let Read {
        n,
        section,
        repeat_kept,
    } = read;
    let mut opaque = input
        .get("opaque")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if section.is_empty() {
        opaque.remove(format);
    } else {
        opaque.insert(format.to_string(), Value::Object(section));
    }
    let mut out = Map::new();
    out.insert("task".into(), task_json(&n));
    if let Some(items) = &n.checklist {
        out.insert("checklist".into(), json!(items));
    }
    out.insert("opaque".into(), Value::Object(opaque));
    out.insert("repeating".into(), json!(n.repeat.is_some() || repeat_kept));
    if let Some(parent_uid) = &n.parent_uid {
        let plain = n.scheduled.is_none()
            && n.deadline.is_none()
            && n.tags.is_empty()
            && n.repeat.is_none()
            && !repeat_kept
            && n.reminder_at.is_none();
        out.insert("parentUid".into(), json!(parent_uid));
        out.insert("parent".into(), json!(id_from_uid(parent_uid)));
        out.insert("asChecklistItem".into(), json!(plain));
        out.insert(
            "checklistItem".into(),
            json!({ "title": n.title, "checked": n.status == task_status::DONE, "position": n.position }),
        );
    }
    Value::Object(out)
}

fn section_of(input: &Value, format: &str) -> Map<String, Value> {
    input
        .get("opaque")
        .and_then(|o| o.get(format))
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

fn id_from_uid(uid: &str) -> String {
    let base = uid.strip_suffix(UID_SUFFIX).unwrap_or(uid);
    let id: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-') {
                c
            } else {
                '_'
            }
        })
        .take(128)
        .collect();
    if id.is_empty() { "task".to_string() } else { id }
}

fn uid_for(id: &str, kept: Option<&str>) -> String {
    if let Some(uid) = kept
        && id_from_uid(uid) == id
    {
        return uid.to_string();
    }
    format!("{id}{UID_SUFFIX}")
}

fn uid_section(section: &mut Map<String, Value>, uid: &str, id: &str) {
    if uid != format!("{id}{UID_SUFFIX}") {
        section.insert("uid".into(), json!(uid));
    }
}

// ---------------------------------------------------------------------------
// Dates, times and durations
// ---------------------------------------------------------------------------

fn all_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

/// `HH:MM` or `HH:MM:SS`.
fn parse_hms(t: &str) -> Option<(u32, u32, u32)> {
    let parts: Vec<&str> = t.split(':').collect();
    if !(2..=3).contains(&parts.len()) || parts.iter().any(|p| p.len() != 2 || !all_digits(p)) {
        return None;
    }
    let h: u32 = parts[0].parse().ok()?;
    let m: u32 = parts[1].parse().ok()?;
    let s: u32 = parts.get(2).map_or(Some(0), |p| p.parse().ok())?;
    (h < 24 && m < 60 && s < 61).then_some((h, m, s))
}

fn split_ms(ms: i64) -> (String, String) {
    let days = ms.div_euclid(MS_PER_DAY);
    let secs = ms.rem_euclid(MS_PER_DAY) / 1000;
    (
        Day::EPOCH.plus_days(days).to_string(),
        format!("{:02}:{:02}:{:02}", secs / 3600, secs % 3600 / 60, secs % 60),
    )
}

/// `2026-11-21T09:30:00Z`.
fn instant_text(ms: i64) -> String {
    let (day, time) = split_ms(ms);
    format!("{day}T{time}Z")
}

fn ical_day(s: &str) -> Option<String> {
    if s.len() != 8 || !all_digits(s) {
        return None;
    }
    let day = format!("{}-{}-{}", &s[0..4], &s[4..6], &s[6..8]);
    Day::parse(&day)?;
    Some(day)
}

/// `20261121` or `20261121T093000[Z]` as (day, `HH:MM:SS`, is UTC).
fn ical_when(value: &str) -> Option<(String, Option<String>, bool)> {
    let v = value.trim();
    let (date, time) = match v.split_once(['T', 't']) {
        Some((d, t)) => (d, Some(t)),
        None => (v, None),
    };
    let day = ical_day(date)?;
    let Some(time) = time else {
        return Some((day, None, false));
    };
    let utc = time.ends_with(['Z', 'z']);
    let time = time.trim_end_matches(['Z', 'z']);
    if time.len() != 6 || !all_digits(time) {
        return None;
    }
    let hms = format!("{}:{}:{}", &time[0..2], &time[2..4], &time[4..6]);
    parse_hms(&hms)?;
    Some((day, Some(hms), utc))
}

fn ical_utc(stamp: &str) -> Option<String> {
    let ms = parse_instant_ms(stamp)?;
    let (day, time) = split_ms(ms);
    Some(format!("{}T{}Z", day.replace('-', ""), time.replace(':', "")))
}

fn stamp_from_ical(value: &str) -> Option<String> {
    let (day, time, _) = ical_when(value)?;
    Some(format!("{day}T{}Z", time?))
}

/// A reminder is a UTC instant or a floating `YYYY-MM-DDTHH:MM`.
fn reminder_to_ical(r: &str) -> Option<String> {
    if let Some(utc) = ical_utc(r) {
        return Some(utc);
    }
    let day = Day::parse(r)?;
    let time = r.get(10..)?.strip_prefix('T')?;
    let (h, m, s) = parse_hms(time)?;
    Some(format!("{}T{h:02}{m:02}{s:02}", day.to_string().replace('-', "")))
}

fn reminder_from_ical(value: &str) -> Option<String> {
    let (day, time, utc) = ical_when(value)?;
    let time = time?;
    if utc {
        return Some(format!("{day}T{time}Z"));
    }
    let short = time.strip_suffix(":00").unwrap_or(&time);
    Some(format!("{day}T{short}"))
}

/// `PT30M`, `PT1H30M`, `P1D` or `P1W` as whole minutes.
fn parse_duration_minutes(s: &str) -> Option<i64> {
    let rest = s.trim().strip_prefix('P')?;
    let (date, time) = rest.split_once('T').unwrap_or((rest, ""));
    let mut total = 0_i64;
    let mut num = String::new();
    for (part, in_time) in [(date, false), (time, true)] {
        for c in part.chars() {
            if c.is_ascii_digit() {
                num.push(c);
                continue;
            }
            if num.is_empty() || num.len() > 6 {
                return None;
            }
            let n: i64 = num.parse().ok()?;
            num.clear();
            match (c, in_time) {
                ('W', false) => total += n * 7 * 1440,
                ('D', false) => total += n * 1440,
                ('H', true) => total += n * 60,
                ('M', true) => total += n,
                ('S', true) if n == 0 => {}
                _ => return None,
            }
        }
        if !num.is_empty() {
            return None;
        }
    }
    Some(total)
}

/// A duration Septena can hold: 5 minutes to a day.
fn duration_minutes(s: &str) -> Option<i64> {
    parse_duration_minutes(s).filter(|m| (5..=1440).contains(m))
}

fn duration_text(minutes: i64) -> String {
    let (h, m) = (minutes / 60, minutes % 60);
    match (h, m) {
        (0, m) => format!("PT{m}M"),
        (h, 0) => format!("PT{h}H"),
        (h, m) => format!("PT{h}H{m}M"),
    }
}

// ---------------------------------------------------------------------------
// Status and priority
// ---------------------------------------------------------------------------

fn js_status(progress: &str) -> &'static str {
    match progress {
        "completed" => task_status::DONE,
        "cancelled" | "failed" => task_status::CANCELLED,
        _ => task_status::OPEN,
    }
}

fn js_progress(status: &str, kept: Option<&str>) -> String {
    if let Some(k) = kept
        && js_status(k) == status
    {
        return k.to_string();
    }
    let text = match status {
        task_status::DONE => "completed",
        task_status::CANCELLED => "cancelled",
        _ => "needs-action",
    };
    text.to_string()
}

fn vt_status(value: &str) -> &'static str {
    match value.to_ascii_uppercase().as_str() {
        "COMPLETED" => task_status::DONE,
        "CANCELLED" => task_status::CANCELLED,
        _ => task_status::OPEN,
    }
}

fn vt_status_text(status: &str, kept: Option<&str>) -> String {
    if let Some(k) = kept
        && vt_status(k) == status
    {
        return k.to_string();
    }
    let text = match status {
        task_status::DONE => "COMPLETED",
        task_status::CANCELLED => "CANCELLED",
        _ => "NEEDS-ACTION",
    };
    text.to_string()
}

/// Starred is priority 1 to 4. Another app's other values come back as written.
fn priority_out(starred: bool, kept: Option<i64>) -> Option<i64> {
    match (starred, kept) {
        (true, Some(k)) if (1..=4).contains(&k) => Some(k),
        (true, _) => Some(1),
        (false, Some(k)) if (5..=9).contains(&k) => Some(k),
        (false, _) => None,
    }
}

fn keep_priority(section: &mut Map<String, Value>, p: i64) {
    if p != 0 && p != 1 {
        section.insert("priority".into(), json!(p));
    }
}

// ---------------------------------------------------------------------------
// Recurrence
// ---------------------------------------------------------------------------

struct RuleParts {
    /// A `recurrence_unit`.
    freq: String,
    interval: i32,
    /// (ordinal, weekday 1 = Sunday).
    by_day: Vec<(Option<i32>, i32)>,
    by_month_day: Vec<i32>,
}

fn weekday_number(code: &str) -> Option<i32> {
    let i = DAY_CODES.iter().position(|c| c.eq_ignore_ascii_case(code))?;
    i32::try_from(i + 1).ok()
}

fn weekday_code(n: i32) -> &'static str {
    usize::try_from(n - 1)
        .ok()
        .and_then(|i| DAY_CODES.get(i))
        .copied()
        .unwrap_or("MO")
}

fn rule_from_parts(p: &RuleParts) -> Option<RecurrenceRule> {
    if p.interval < 1 {
        return None;
    }
    let mut rule = RecurrenceRule {
        unit: p.freq.clone(),
        interval: p.interval,
        after_completion: false,
        weekdays: None,
        month_day: None,
        ordinal_weekday: None,
    };
    match p.freq.as_str() {
        recurrence_unit::DAY | recurrence_unit::YEAR => {
            if !p.by_day.is_empty() || !p.by_month_day.is_empty() {
                return None;
            }
        }
        recurrence_unit::WEEK => {
            if !p.by_month_day.is_empty() || p.by_day.iter().any(|(nth, _)| nth.is_some()) {
                return None;
            }
            let mut days: Vec<i32> = p.by_day.iter().map(|(_, d)| *d).collect();
            days.sort_unstable();
            days.dedup();
            if !days.is_empty() {
                rule.weekdays = Some(days);
            }
        }
        recurrence_unit::MONTH => match (p.by_day.as_slice(), p.by_month_day.as_slice()) {
            ([], []) => {}
            ([], [day]) if (1..=31).contains(day) || *day == -1 => rule.month_day = Some(*day),
            ([(Some(ordinal), weekday)], []) if matches!(*ordinal, 1..=4 | -1) => {
                rule.ordinal_weekday = Some(OrdinalWeekday {
                    ordinal: *ordinal,
                    weekday: *weekday,
                });
            }
            _ => return None,
        },
        _ => return None,
    }
    Some(rule)
}

fn rule_to_parts(rule: &RecurrenceRule) -> RuleParts {
    let mut parts = RuleParts {
        freq: rule.unit.clone(),
        interval: rule.interval,
        by_day: Vec::new(),
        by_month_day: Vec::new(),
    };
    match rule.unit.as_str() {
        recurrence_unit::WEEK => {
            parts.by_day = rule.weekdays.iter().flatten().map(|d| (None, *d)).collect();
        }
        recurrence_unit::MONTH => {
            if let Some(o) = rule.ordinal_weekday {
                parts.by_day.push((Some(o.ordinal), o.weekday));
            } else if let Some(day) = rule.month_day {
                parts.by_month_day.push(day);
            }
        }
        _ => {}
    }
    parts
}

fn freq_code(unit: &str) -> &'static str {
    match unit {
        recurrence_unit::DAY => "DAILY",
        recurrence_unit::WEEK => "WEEKLY",
        recurrence_unit::MONTH => "MONTHLY",
        _ => "YEARLY",
    }
}

fn unit_from_freq(freq: &str) -> Option<&'static str> {
    match freq.to_ascii_uppercase().as_str() {
        "DAILY" => Some(recurrence_unit::DAY),
        "WEEKLY" => Some(recurrence_unit::WEEK),
        "MONTHLY" => Some(recurrence_unit::MONTH),
        "YEARLY" => Some(recurrence_unit::YEAR),
        _ => None,
    }
}

/// `FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE`. None for a rule Septena cannot hold.
fn rule_from_rrule(text: &str) -> Option<RecurrenceRule> {
    let mut freq = None;
    let mut interval = 1_i32;
    let mut by_day = Vec::new();
    let mut by_month_day = Vec::new();
    let mut set_pos = None;
    for part in text.split(';').filter(|p| !p.is_empty()) {
        let (key, value) = part.split_once('=')?;
        match key.to_ascii_uppercase().as_str() {
            "FREQ" => freq = Some(unit_from_freq(value)?),
            "INTERVAL" => interval = value.parse().ok()?,
            "BYDAY" => {
                for d in value.split(',') {
                    let cut = d.len().checked_sub(2)?;
                    let weekday = weekday_number(d.get(cut..)?)?;
                    let prefix = d.get(..cut)?;
                    let nth = if prefix.is_empty() {
                        None
                    } else {
                        Some(prefix.parse::<i32>().ok()?)
                    };
                    by_day.push((nth, weekday));
                }
            }
            "BYMONTHDAY" => {
                for d in value.split(',') {
                    by_month_day.push(d.parse::<i32>().ok()?);
                }
            }
            "BYSETPOS" => set_pos = Some(value.parse::<i32>().ok()?),
            _ => return None,
        }
    }
    if let Some(pos) = set_pos {
        match by_day.as_mut_slice() {
            [(nth, _)] if nth.is_none() => *nth = Some(pos),
            _ => return None,
        }
    }
    rule_from_parts(&RuleParts {
        freq: freq?.to_string(),
        interval,
        by_day,
        by_month_day,
    })
}

fn rrule_text(rule: &RecurrenceRule) -> String {
    let p = rule_to_parts(rule);
    let mut s = format!("FREQ={}", freq_code(&p.freq));
    if p.interval > 1 {
        s.push_str(&format!(";INTERVAL={}", p.interval));
    }
    if !p.by_day.is_empty() {
        let days: Vec<String> = p
            .by_day
            .iter()
            .map(|(nth, d)| match nth {
                Some(n) => format!("{n}{}", weekday_code(*d)),
                None => weekday_code(*d).to_string(),
            })
            .collect();
        s.push_str(&format!(";BYDAY={}", days.join(",")));
    }
    if !p.by_month_day.is_empty() {
        let days: Vec<String> = p.by_month_day.iter().map(i32::to_string).collect();
        s.push_str(&format!(";BYMONTHDAY={}", days.join(",")));
    }
    s
}

fn rule_from_jscal(v: &Value) -> Option<RecurrenceRule> {
    let o = v.as_object()?;
    if o.keys()
        .any(|k| !matches!(k.as_str(), "@type" | "frequency" | "interval" | "byDay" | "byMonthDay"))
    {
        return None;
    }
    let freq = unit_from_freq(o.get("frequency")?.as_str()?)?;
    let interval = match o.get("interval") {
        None => 1,
        Some(i) => i32::try_from(i.as_i64()?).ok()?,
    };
    let mut by_day = Vec::new();
    for item in o.get("byDay").and_then(Value::as_array).into_iter().flatten() {
        let d = item.as_object()?;
        if d.keys().any(|k| !matches!(k.as_str(), "@type" | "day" | "nthOfPeriod")) {
            return None;
        }
        let nth = match d.get("nthOfPeriod") {
            None => None,
            Some(n) => Some(i32::try_from(n.as_i64()?).ok()?),
        };
        by_day.push((nth, weekday_number(d.get("day")?.as_str()?)?));
    }
    let mut by_month_day = Vec::new();
    for d in o.get("byMonthDay").and_then(Value::as_array).into_iter().flatten() {
        by_month_day.push(i32::try_from(d.as_i64()?).ok()?);
    }
    rule_from_parts(&RuleParts {
        freq: freq.to_string(),
        interval,
        by_day,
        by_month_day,
    })
}

fn rule_to_jscal(rule: &RecurrenceRule) -> Value {
    let p = rule_to_parts(rule);
    let mut o = Map::new();
    o.insert("@type".into(), json!("RecurrenceRule"));
    o.insert("frequency".into(), json!(freq_code(&p.freq).to_ascii_lowercase()));
    if p.interval > 1 {
        o.insert("interval".into(), json!(p.interval));
    }
    if !p.by_day.is_empty() {
        let days: Vec<Value> = p
            .by_day
            .iter()
            .map(|(nth, d)| {
                let mut day = Map::new();
                day.insert("@type".into(), json!("NDay"));
                day.insert("day".into(), json!(weekday_code(*d).to_ascii_lowercase()));
                if let Some(n) = nth {
                    day.insert("nthOfPeriod".into(), json!(n));
                }
                Value::Object(day)
            })
            .collect();
        o.insert("byDay".into(), Value::Array(days));
    }
    if !p.by_month_day.is_empty() {
        o.insert("byMonthDay".into(), json!(p.by_month_day));
    }
    Value::Object(o)
}

fn repeat_ext(rule: &RecurrenceRule, anchor: &Option<String>) -> Value {
    json!({ "afterCompletion": rule.after_completion, "anchor": anchor })
}

/// Applies the `repeat` extension to a rule read from a standard repeat.
fn repeat_from_ext(
    mut rule: RecurrenceRule,
    ext_value: Option<&Value>,
    scheduled: &Option<String>,
) -> (RecurrenceRule, Option<String>) {
    let mut anchor = scheduled.clone();
    if let Some(o) = ext_value.and_then(Value::as_object) {
        rule.after_completion = truthy(o.get("afterCompletion"));
        anchor = obj_str(o, "anchor");
    }
    (rule, anchor)
}

// ---------------------------------------------------------------------------
// Text, base64 and folding (RFC 5545)
// ---------------------------------------------------------------------------

fn escape_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            ';' => out.push_str("\\;"),
            ',' => out.push_str("\\,"),
            '\n' => out.push_str("\\n"),
            '\r' => {}
            c => out.push(c),
        }
    }
    out
}

fn unescape_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('n' | 'N') => out.push('\n'),
            Some(other) => out.push(other),
            None => out.push('\\'),
        }
    }
    out
}

/// Splits a TEXT list at commas that are not escaped.
fn split_text_list(s: &str) -> Vec<String> {
    let mut items = Vec::new();
    let mut current = String::new();
    let mut escaped = false;
    for c in s.chars() {
        if escaped {
            current.push('\\');
            current.push(c);
            escaped = false;
        } else if c == '\\' {
            escaped = true;
        } else if c == ',' {
            items.push(unescape_text(&current));
            current.clear();
        } else {
            current.push(c);
        }
    }
    if escaped {
        current.push('\\');
    }
    items.push(unescape_text(&current));
    items.into_iter().filter(|i| !i.is_empty()).collect()
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn b64_encode(bytes: &[u8]) -> String {
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(char::from(B64[((n >> (18 - 6 * i)) & 63) as usize]));
            } else {
                out.push('=');
            }
        }
    }
    out
}

fn b64_decode(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut acc = 0_u32;
    let mut bits = 0;
    for c in s.trim_end_matches('=').bytes() {
        let v = B64.iter().position(|b| *b == c)?;
        acc = (acc << 6) | u32::try_from(v).ok()?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(u8::try_from((acc >> bits) & 0xff).ok()?);
        }
    }
    Some(out)
}

fn json_to_b64(v: &Value) -> String {
    b64_encode(v.to_string().as_bytes())
}

fn json_from_b64(s: &str) -> Option<Value> {
    serde_json::from_slice(&b64_decode(s.trim())?).ok()
}

/// Folds a content line at 75 octets, never inside a character.
fn fold_into(line: &str, out: &mut String) {
    let mut width = 0;
    for c in line.chars() {
        let size = c.len_utf8();
        if width + size > 75 {
            out.push_str("\r\n ");
            width = 1;
        }
        out.push(c);
        width += size;
    }
    out.push_str("\r\n");
}

/// Content lines with the folds removed.
fn unfold(text: &str) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for raw in text.replace("\r\n", "\n").replace('\r', "\n").split('\n') {
        if let Some(rest) = raw.strip_prefix([' ', '\t'])
            && let Some(last) = lines.last_mut()
        {
            last.push_str(rest);
            continue;
        }
        if !raw.is_empty() {
            lines.push(raw.to_string());
        }
    }
    lines
}

struct Line {
    name: String,
    /// Everything between the name and the colon, with its leading `;`.
    params: String,
    value: String,
    raw: String,
}

fn split_unquoted(s: &str, sep: char) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut in_quote = false;
    let mut start = 0;
    for (i, c) in s.char_indices() {
        if c == '"' {
            in_quote = !in_quote;
        } else if c == sep && !in_quote {
            parts.push(&s[start..i]);
            start = i + c.len_utf8();
        }
    }
    parts.push(&s[start..]);
    parts
}

fn parse_line(raw: &str) -> Option<Line> {
    let mut in_quote = false;
    let mut colon = None;
    for (i, c) in raw.char_indices() {
        if c == '"' {
            in_quote = !in_quote;
        } else if c == ':' && !in_quote {
            colon = Some(i);
            break;
        }
    }
    let colon = colon?;
    let head = &raw[..colon];
    let name_end = head.find(';').unwrap_or(head.len());
    Some(Line {
        name: head[..name_end].to_ascii_uppercase(),
        params: head[name_end..].to_string(),
        value: raw[colon + 1..].to_string(),
        raw: raw.to_string(),
    })
}

impl Line {
    fn param(&self, key: &str) -> Option<String> {
        for piece in split_unquoted(&self.params, ';') {
            if let Some((k, v)) = piece.split_once('=')
                && k.eq_ignore_ascii_case(key)
            {
                return Some(v.trim_matches('"').to_string());
            }
        }
        None
    }

    /// The parameters the core does not model, as written (`;LANGUAGE=en`).
    fn other_params(&self) -> String {
        let mut out = String::new();
        for piece in split_unquoted(&self.params, ';') {
            let key = piece.split_once('=').map_or(piece, |(k, _)| k);
            if piece.is_empty() || key.eq_ignore_ascii_case("VALUE") || key.eq_ignore_ascii_case("TZID") {
                continue;
            }
            out.push(';');
            out.push_str(piece);
        }
        out
    }
}

// ---------------------------------------------------------------------------
// JSCalendar
// ---------------------------------------------------------------------------

fn take_str(o: &mut Map<String, Value>, key: &str) -> Option<String> {
    if !o.get(key)?.is_string() {
        return None;
    }
    match o.remove(key) {
        Some(Value::String(s)) => Some(s),
        _ => None,
    }
}

/// `2026-11-21T09:00:00` as (day, `HH:MM:SS`).
fn local_date_time(s: &str) -> Option<(String, String)> {
    let day = Day::parse(s)?;
    let time = s.get(10..)?.strip_prefix('T')?;
    let (h, m, sec) = parse_hms(time)?;
    Some((day.to_string(), format!("{h:02}:{m:02}:{sec:02}")))
}

fn take_instant(o: &mut Map<String, Value>, key: &str) -> Option<String> {
    let ms = parse_instant_ms(o.get(key)?.as_str()?)?;
    o.remove(key);
    Some(instant_text(ms))
}

fn jscal_read(v: &Value) -> Result<Read, CoreError> {
    let mut obj = v
        .as_object()
        .cloned()
        .ok_or_else(|| bad("jscalendar must be an object"))?;
    let mut section = Map::new();
    obj.remove("@type");
    let uid = take_str(&mut obj, "uid").ok_or_else(|| bad("jscalendar needs a uid"))?;
    let mut n = Neutral::new(id_from_uid(&uid));
    uid_section(&mut section, &uid, &n.id);
    n.title = take_str(&mut obj, "title");
    n.notes = take_str(&mut obj, "description");
    if let Some(progress) = take_str(&mut obj, "progress") {
        n.status = js_status(&progress);
        if !matches!(progress.as_str(), "needs-action" | "completed" | "cancelled") {
            section.insert("status".into(), json!(progress));
        }
    }
    if n.status == task_status::DONE {
        n.completed_at = take_instant(&mut obj, "progressUpdated");
    }
    let whole_day = obj.get("showWithoutTime").and_then(Value::as_bool).unwrap_or(false);
    obj.remove("showWithoutTime");
    if let Some((day, time)) = obj.get("start").and_then(Value::as_str).and_then(local_date_time) {
        obj.remove("start");
        n.scheduled = Some(day);
        if !whole_day {
            n.start_time = Some(time[..5].to_string());
            n.time_zone = take_str(&mut obj, "timeZone");
        }
    }
    if let Some((day, _)) = obj.get("due").and_then(Value::as_str).and_then(local_date_time) {
        if let Some(Value::String(raw)) = obj.remove("due")
            && raw != format!("{day}T00:00:00")
        {
            section.insert("dueRaw".into(), json!(raw));
        }
        n.deadline = Some(day);
    }
    if let Some(minutes) = obj
        .get("estimatedDuration")
        .and_then(Value::as_str)
        .and_then(duration_minutes)
    {
        obj.remove("estimatedDuration");
        n.duration = Some(minutes);
    }
    if let Some(Value::Object(words)) = obj.get("keywords") {
        n.tags = words
            .iter()
            .filter(|(_, on)| on.as_bool() == Some(true))
            .map(|(k, _)| k.clone())
            .collect();
        obj.remove("keywords");
    }
    if let Some(p) = obj.get("priority").and_then(Value::as_i64) {
        obj.remove("priority");
        n.starred = (1..=4).contains(&p);
        keep_priority(&mut section, p);
    }
    n.created_at = take_instant(&mut obj, "created");
    n.touched_at = take_instant(&mut obj, "updated");

    let mut repeat_kept = false;
    let repeat_value = obj.remove(&js_key("repeat"));
    let rules = obj.get("recurrenceRules").and_then(Value::as_array).cloned();
    if let Some(rules) = rules {
        let mapped = match rules.as_slice() {
            [one] => rule_from_jscal(one),
            _ => None,
        };
        if let Some(rule) = mapped {
            n.repeat = Some(repeat_from_ext(rule, repeat_value.as_ref(), &n.scheduled));
            obj.remove("recurrenceRules");
        } else if rules.is_empty() {
            obj.remove("recurrenceRules");
        } else {
            repeat_kept = true;
        }
    }

    if let Some(Value::Object(mut alerts)) = obj.remove("alerts") {
        let found = alerts.iter().find_map(|(key, alert)| {
            let trigger = alert.get("trigger")?;
            if trigger.get("@type")?.as_str()? != "AbsoluteTrigger" {
                return None;
            }
            let at = reminder_from_ical(&trigger.get("when")?.as_str()?.replace(['-', ':'], ""))?;
            Some((key.clone(), at))
        });
        if let Some((key, at)) = found {
            alerts.remove(&key);
            n.reminder_at = Some(at);
        }
        if !alerts.is_empty() {
            obj.insert("alerts".into(), Value::Object(alerts));
        }
    }
    if let Some(Value::Object(mut related)) = obj.remove("relatedTo") {
        let parent = related
            .iter()
            .find(|(_, rel)| rel.pointer("/relation/parent").and_then(Value::as_bool) == Some(true))
            .map(|(k, _)| k.clone());
        if let Some(key) = parent {
            related.remove(&key);
            n.parent_uid = Some(key);
        }
        if !related.is_empty() {
            obj.insert("relatedTo".into(), Value::Object(related));
        }
    }

    if let Some(list) = obj.get(&js_key("list")).and_then(list_from) {
        obj.remove(&js_key("list"));
        n.list = Some(list);
    }
    n.heading = take_str(&mut obj, &js_key("heading"));
    if let Some(p) = obj.get(&js_key("order")).and_then(Value::as_f64) {
        obj.remove(&js_key("order"));
        n.position = Some(p);
    }
    if let Some(w) = obj.get(&js_key("waiting")).and_then(waiting_from) {
        obj.remove(&js_key("waiting"));
        n.waiting = Some(w);
    }
    if let Some(Value::Array(items)) = obj.get(&js_key("checklist")) {
        n.checklist = Some(items.clone());
        obj.remove(&js_key("checklist"));
    }
    if !obj.is_empty() {
        section.insert("unknown".into(), Value::Object(obj));
    }
    Ok(Read {
        n,
        section,
        repeat_kept,
    })
}

fn list_from(v: &Value) -> Option<Pair> {
    let o = v.as_object()?;
    Some((obj_str(o, "project"), obj_str(o, "area")))
}

fn waiting_from(v: &Value) -> Option<Pair> {
    let o = v.as_object()?;
    Some((obj_str(o, "on"), obj_str(o, "since")))
}

fn jscal_write(n: &Neutral, kept: &Map<String, Value>) -> Value {
    let mut obj = kept
        .get("unknown")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    obj.insert("@type".into(), json!("Task"));
    obj.insert(
        "uid".into(),
        json!(uid_for(&n.id, kept.get("uid").and_then(Value::as_str))),
    );
    if let Some(title) = &n.title {
        obj.insert("title".into(), json!(title));
    }
    if let Some(notes) = &n.notes {
        obj.insert("description".into(), json!(notes));
    }
    obj.insert(
        "progress".into(),
        json!(js_progress(n.status, kept.get("status").and_then(Value::as_str))),
    );
    if let Some(done) = &n.completed_at {
        obj.insert("progressUpdated".into(), json!(done));
    }
    if let Some(day) = &n.scheduled {
        let time = n
            .start_time
            .as_deref()
            .map_or("00:00:00".to_string(), |t| format!("{t}:00"));
        obj.insert("start".into(), json!(format!("{day}T{time}")));
    }
    if n.start_time.is_some()
        && let Some(zone) = &n.time_zone
    {
        obj.insert("timeZone".into(), json!(zone));
    }
    if n.start_time.is_none() && (n.scheduled.is_some() || n.deadline.is_some()) {
        obj.insert("showWithoutTime".into(), json!(true));
    }
    if let Some(day) = &n.deadline {
        let raw = kept.get("dueRaw").and_then(Value::as_str);
        let due = match raw {
            Some(r) if local_date_time(r).is_some_and(|(d, _)| &d == day) => r.to_string(),
            _ => format!("{day}T00:00:00"),
        };
        obj.insert("due".into(), json!(due));
    }
    if let Some(minutes) = n.duration {
        obj.insert("estimatedDuration".into(), json!(duration_text(minutes)));
    }
    if !n.tags.is_empty() {
        let words: Map<String, Value> = n.tags.iter().map(|t| (t.clone(), json!(true))).collect();
        obj.insert("keywords".into(), Value::Object(words));
    }
    if let Some(p) = priority_out(n.starred, kept.get("priority").and_then(Value::as_i64)) {
        obj.insert("priority".into(), json!(p));
    }
    if let Some((rule, anchor)) = &n.repeat {
        obj.insert("recurrenceRules".into(), json!([rule_to_jscal(rule)]));
        obj.insert(js_key("repeat"), repeat_ext(rule, anchor));
    }
    if let Some(at) = &n.reminder_at
        && let Some(ical) = reminder_to_ical(at)
        && let Some((day, time, utc)) = ical_when(&ical)
        && let Some(time) = time
    {
        let when = format!("{day}T{time}{}", if utc { "Z" } else { "" });
        let mut alerts = match obj.remove("alerts") {
            Some(Value::Object(m)) => m,
            _ => Map::new(),
        };
        alerts.insert(
            ALERT_KEY.into(),
            json!({ "@type": "Alert", "trigger": { "@type": "AbsoluteTrigger", "when": when }, "action": "display" }),
        );
        obj.insert("alerts".into(), Value::Object(alerts));
    }
    if let Some(done) = &n.created_at {
        obj.insert("created".into(), json!(done));
    }
    if let Some(updated) = &n.touched_at {
        obj.insert("updated".into(), json!(updated));
    }
    if let Some(parent) = &n.parent_uid {
        let mut related = match obj.remove("relatedTo") {
            Some(Value::Object(m)) => m,
            _ => Map::new(),
        };
        related.insert(
            parent.clone(),
            json!({ "@type": "Relation", "relation": { "parent": true } }),
        );
        obj.insert("relatedTo".into(), Value::Object(related));
    }
    if let Some((project, area)) = &n.list {
        obj.insert(js_key("list"), json!({ "project": project, "area": area }));
    }
    if let Some(heading) = &n.heading {
        obj.insert(js_key("heading"), json!(heading));
    }
    if let Some(position) = n.position {
        obj.insert(js_key("order"), json!(position));
    }
    if let Some((on, since)) = &n.waiting {
        obj.insert(js_key("waiting"), json!({ "on": on, "since": since }));
    }
    if let Some(items) = &n.checklist {
        obj.insert(js_key("checklist"), json!(items));
    }
    Value::Object(obj)
}

// ---------------------------------------------------------------------------
// VTODO
// ---------------------------------------------------------------------------

/// The first unused property with this name that `f` accepts.
fn take_map<'a, T>(
    props: &'a [Line],
    used: &mut [bool],
    name: &str,
    f: impl Fn(&'a Line) -> Option<T>,
) -> Option<(T, &'a Line)> {
    for (i, p) in props.iter().enumerate() {
        if !used[i] && p.name == name {
            let value = f(p)?;
            used[i] = true;
            return Some((value, p));
        }
    }
    None
}

fn alarm_reminder(block: &[String]) -> Option<String> {
    if !block.first()?.eq_ignore_ascii_case("BEGIN:VALARM") {
        return None;
    }
    block.iter().filter_map(|l| parse_line(l)).find_map(|l| {
        let absolute = l.param("VALUE").is_some_and(|v| v.eq_ignore_ascii_case("DATE-TIME"));
        (l.name == "TRIGGER" && absolute).then(|| reminder_from_ical(&l.value))?
    })
}

fn vtodo_read(text: &str) -> Result<Read, CoreError> {
    let lines = unfold(text);
    let mut props: Vec<Line> = Vec::new();
    let mut blocks: Vec<Vec<String>> = Vec::new();
    let mut found = false;
    let mut i = 0;
    while i < lines.len() {
        let upper = lines[i].to_ascii_uppercase();
        if !found {
            found = upper == "BEGIN:VTODO";
            i += 1;
            continue;
        }
        if upper == "END:VTODO" {
            break;
        }
        if let Some(name) = upper.strip_prefix("BEGIN:") {
            let begin = format!("BEGIN:{name}");
            let end = format!("END:{name}");
            let mut block = vec![lines[i].clone()];
            let mut depth = 1;
            i += 1;
            while i < lines.len() {
                let inner = lines[i].to_ascii_uppercase();
                block.push(lines[i].clone());
                i += 1;
                if inner == begin {
                    depth += 1;
                } else if inner == end {
                    depth -= 1;
                    if depth == 0 {
                        break;
                    }
                }
            }
            blocks.push(block);
            continue;
        }
        if let Some(p) = parse_line(&lines[i]) {
            props.push(p);
        }
        i += 1;
    }
    if !found {
        return Err(bad("The text has no VTODO"));
    }

    let mut used = vec![false; props.len()];
    let mut section = Map::new();
    let mut params = Map::new();
    let mut keep_params = |name: &str, line: &Line| {
        let other = line.other_params();
        if !other.is_empty() {
            params.insert(name.to_string(), json!(other));
        }
    };

    let uid = take_map(&props, &mut used, "UID", |l| Some(l.value.trim().to_string()))
        .map(|(v, _)| v)
        .filter(|u| !u.is_empty())
        .ok_or_else(|| bad("The VTODO needs a UID"))?;
    let mut n = Neutral::new(id_from_uid(&uid));
    uid_section(&mut section, &uid, &n.id);

    if let Some((v, l)) = take_map(&props, &mut used, "SUMMARY", |l| Some(unescape_text(&l.value))) {
        keep_params("SUMMARY", l);
        n.title = Some(v);
    }
    if let Some((v, l)) = take_map(&props, &mut used, "DESCRIPTION", |l| Some(unescape_text(&l.value))) {
        keep_params("DESCRIPTION", l);
        n.notes = Some(v);
    }
    if let Some((v, l)) = take_map(&props, &mut used, "STATUS", |l| Some(l.value.trim().to_string())) {
        keep_params("STATUS", l);
        n.status = vt_status(&v);
        if !matches!(v.as_str(), "NEEDS-ACTION" | "COMPLETED" | "CANCELLED") {
            section.insert("status".into(), json!(v));
        }
    }
    if let Some((v, _)) = take_map(&props, &mut used, "COMPLETED", |l| stamp_from_ical(&l.value)) {
        n.completed_at = Some(v);
    }
    if let Some((v, _)) = take_map(&props, &mut used, "CREATED", |l| stamp_from_ical(&l.value)) {
        n.created_at = Some(v);
    }
    if let Some((v, _)) = take_map(&props, &mut used, "LAST-MODIFIED", |l| stamp_from_ical(&l.value)) {
        n.touched_at = Some(v);
    }
    // DTSTAMP is written new each time.
    let _ = take_map(&props, &mut used, "DTSTAMP", |_| Some(()));
    if let Some(((day, time, utc), l)) = take_map(&props, &mut used, "DTSTART", |l| ical_when(&l.value)) {
        keep_params("DTSTART", l);
        n.scheduled = Some(day);
        if let Some(time) = time {
            n.start_time = Some(time[..5].to_string());
            n.time_zone = if utc { Some("UTC".to_string()) } else { l.param("TZID") };
        }
    }
    if let Some(((day, _, _), l)) = take_map(&props, &mut used, "DUE", |l| ical_when(&l.value)) {
        keep_params("DUE", l);
        if l.value.contains(['T', 't']) {
            section.insert("dueRaw".into(), json!(l.raw));
        }
        n.deadline = Some(day);
    }
    if let Some((v, _)) = take_map(&props, &mut used, "DURATION", |l| duration_minutes(&l.value)) {
        n.duration = Some(v);
    }
    for (idx, p) in props.iter().enumerate() {
        if !used[idx] && p.name == "CATEGORIES" {
            used[idx] = true;
            keep_params("CATEGORIES", p);
            n.tags.extend(split_text_list(&p.value));
        }
    }
    if let Some((p, _)) = take_map(&props, &mut used, "PRIORITY", |l| l.value.trim().parse::<i64>().ok()) {
        n.starred = (1..=4).contains(&p);
        keep_priority(&mut section, p);
    }
    let repeat_value = take_map(&props, &mut used, &vt_key("repeat"), |l| json_from_b64(&l.value)).map(|(v, _)| v);
    let mut repeat_kept = false;
    if let Some((rule, l)) = take_map(&props, &mut used, "RRULE", |l| rule_from_rrule(&l.value)) {
        keep_params("RRULE", l);
        n.repeat = Some(repeat_from_ext(rule, repeat_value.as_ref(), &n.scheduled));
    } else if props.iter().zip(&used).any(|(p, u)| !u && p.name == "RRULE") {
        repeat_kept = true;
    }
    if let Some((v, _)) = take_map(&props, &mut used, "RELATED-TO", |l| {
        l.param("RELTYPE")
            .is_some_and(|t| t.eq_ignore_ascii_case("PARENT"))
            .then(|| l.value.trim().to_string())
    }) {
        n.parent_uid = Some(v);
    }
    let apple = take_map(&props, &mut used, "X-APPLE-SORT-ORDER", |l| {
        l.value.trim().parse::<i64>().ok()
    })
    .map(|(v, _)| v);
    let own = take_map(&props, &mut used, &vt_key("order"), |l| {
        l.value.trim().parse::<f64>().ok()
    })
    .map(|(v, _)| v);
    n.position = match (own, apple) {
        (Some(p), Some(a)) if p.round() as i64 == a => Some(p),
        (_, Some(a)) => Some(a as f64),
        (own, None) => own,
    };
    n.list = take_map(&props, &mut used, &vt_key("list"), |l| {
        json_from_b64(&l.value).as_ref().and_then(list_from)
    })
    .map(|(v, _)| v);
    n.heading = take_map(&props, &mut used, &vt_key("heading"), |l| Some(unescape_text(&l.value))).map(|(v, _)| v);
    n.waiting = take_map(&props, &mut used, &vt_key("waiting"), |l| {
        json_from_b64(&l.value).as_ref().and_then(waiting_from)
    })
    .map(|(v, _)| v);
    n.checklist = take_map(&props, &mut used, &vt_key("checklist"), |l| {
        match json_from_b64(&l.value) {
            Some(Value::Array(items)) => Some(items),
            _ => None,
        }
    })
    .map(|(v, _)| v);
    if n.duration.is_none() {
        n.duration = take_map(&props, &mut used, &vt_key("duration"), |l| {
            l.value.trim().parse::<i64>().ok()
        })
        .map(|(v, _)| v);
    }

    let mut kept_blocks: Vec<Value> = Vec::new();
    for block in blocks {
        if n.reminder_at.is_none()
            && let Some(at) = alarm_reminder(&block)
        {
            n.reminder_at = Some(at);
            section.insert("alarm".into(), json!(block));
        } else {
            kept_blocks.push(json!(block));
        }
    }

    let unknown: Vec<Value> = props
        .iter()
        .zip(&used)
        .filter(|(_, u)| !**u)
        .map(|(p, _)| json!(p.raw))
        .collect();
    if !unknown.is_empty() {
        section.insert("lines".into(), Value::Array(unknown));
    }
    if !kept_blocks.is_empty() {
        section.insert("components".into(), Value::Array(kept_blocks));
    }
    if !params.is_empty() {
        section.insert("params".into(), Value::Object(params));
    }
    Ok(Read {
        n,
        section,
        repeat_kept,
    })
}

/// Pushes one content line; parameters the core kept come after the name.
struct Writer<'a> {
    lines: Vec<String>,
    params: Option<&'a Map<String, Value>>,
}

impl Writer<'_> {
    fn push(&mut self, name: &str, extra: &str, value: &str) {
        let kept = self
            .params
            .and_then(|p| p.get(name))
            .and_then(Value::as_str)
            .unwrap_or("");
        self.lines.push(format!("{name}{extra}{kept}:{value}"));
    }
}

fn vtodo_write(n: &Neutral, kept: &Map<String, Value>, now: Option<&str>) -> String {
    let mut w = Writer {
        lines: vec![
            "BEGIN:VCALENDAR".into(),
            "VERSION:2.0".into(),
            format!("PRODID:{PRODID}"),
            "BEGIN:VTODO".into(),
        ],
        params: kept.get("params").and_then(Value::as_object),
    };
    let uid = uid_for(&n.id, kept.get("uid").and_then(Value::as_str));
    w.push("UID", "", &uid);
    let stamp = now
        .and_then(ical_utc)
        .or_else(|| n.touched_at.as_deref().and_then(ical_utc))
        .or_else(|| n.created_at.as_deref().and_then(ical_utc))
        .unwrap_or_else(|| FALLBACK_STAMP.to_string());
    w.push("DTSTAMP", "", &stamp);
    if let Some(at) = n.created_at.as_deref().and_then(ical_utc) {
        w.push("CREATED", "", &at);
    }
    if let Some(at) = n.touched_at.as_deref().and_then(ical_utc) {
        w.push("LAST-MODIFIED", "", &at);
    }
    if let Some(title) = &n.title {
        w.push("SUMMARY", "", &escape_text(title));
    }
    if let Some(notes) = &n.notes {
        w.push("DESCRIPTION", "", &escape_text(notes));
    }
    w.push(
        "STATUS",
        "",
        &vt_status_text(n.status, kept.get("status").and_then(Value::as_str)),
    );
    if let Some(at) = n.completed_at.as_deref().and_then(ical_utc) {
        w.push("COMPLETED", "", &at);
    }
    if let Some(day) = &n.scheduled {
        let date = day.replace('-', "");
        match (&n.start_time, &n.time_zone) {
            (None, _) => w.push("DTSTART", ";VALUE=DATE", &date),
            (Some(t), Some(zone)) if zone == "UTC" || zone == "Etc/UTC" => {
                w.push("DTSTART", "", &format!("{date}T{}00Z", t.replace(':', "")));
            }
            (Some(t), Some(zone)) => {
                w.push(
                    "DTSTART",
                    &format!(";TZID={zone}"),
                    &format!("{date}T{}00", t.replace(':', "")),
                );
            }
            (Some(t), None) => w.push("DTSTART", "", &format!("{date}T{}00", t.replace(':', ""))),
        }
    }
    if let Some(day) = &n.deadline {
        let raw = kept.get("dueRaw").and_then(Value::as_str).and_then(parse_line);
        match raw {
            Some(line) if ical_when(&line.value).is_some_and(|(d, _, _)| &d == day) => w.lines.push(line.raw),
            _ => w.push("DUE", ";VALUE=DATE", &day.replace('-', "")),
        }
    }
    if let Some(minutes) = n.duration {
        if n.deadline.is_some() {
            w.push(&vt_key("duration"), "", &minutes.to_string());
        } else {
            w.push("DURATION", "", &duration_text(minutes));
        }
    }
    if !n.tags.is_empty() {
        let tags: Vec<String> = n.tags.iter().map(|t| escape_text(t)).collect();
        w.push("CATEGORIES", "", &tags.join(","));
    }
    if let Some(p) = priority_out(n.starred, kept.get("priority").and_then(Value::as_i64)) {
        w.push("PRIORITY", "", &p.to_string());
    }
    if let Some((rule, anchor)) = &n.repeat {
        w.push("RRULE", "", &rrule_text(rule));
        w.push(&vt_key("repeat"), "", &json_to_b64(&repeat_ext(rule, anchor)));
    }
    if let Some(parent) = &n.parent_uid {
        w.push("RELATED-TO", ";RELTYPE=PARENT", parent);
    }
    if let Some(position) = n.position {
        w.push("X-APPLE-SORT-ORDER", "", &(position.round() as i64).to_string());
        w.push(&vt_key("order"), "", &position.to_string());
    }
    if let Some((project, area)) = &n.list {
        w.push(
            &vt_key("list"),
            "",
            &json_to_b64(&json!({ "project": project, "area": area })),
        );
    }
    if let Some(heading) = &n.heading {
        w.push(&vt_key("heading"), "", &escape_text(heading));
    }
    if let Some((on, since)) = &n.waiting {
        w.push(
            &vt_key("waiting"),
            "",
            &json_to_b64(&json!({ "on": on, "since": since })),
        );
    }
    if let Some(items) = &n.checklist {
        w.push(&vt_key("checklist"), "", &json_to_b64(&json!(items)));
    }
    for line in kept.get("lines").and_then(Value::as_array).into_iter().flatten() {
        let Some(raw) = line.as_str() else { continue };
        if n.repeat.is_some() && parse_line(raw).is_some_and(|l| l.name == "RRULE") {
            continue;
        }
        w.lines.push(raw.to_string());
    }
    if let Some(at) = &n.reminder_at {
        let old = kept.get("alarm").and_then(Value::as_array).map(|a| {
            a.iter()
                .filter_map(|l| l.as_str().map(str::to_string))
                .collect::<Vec<String>>()
        });
        match old {
            Some(block) if alarm_reminder(&block).as_ref() == Some(at) => w.lines.extend(block),
            _ => {
                if let Some(ical) = reminder_to_ical(at) {
                    w.lines.push("BEGIN:VALARM".into());
                    w.lines.push("ACTION:DISPLAY".into());
                    w.lines.push("DESCRIPTION:Reminder".into());
                    w.lines.push(format!("TRIGGER;VALUE=DATE-TIME:{ical}"));
                    w.lines.push("END:VALARM".into());
                }
            }
        }
    }
    for block in kept.get("components").and_then(Value::as_array).into_iter().flatten() {
        for line in block.as_array().into_iter().flatten().filter_map(Value::as_str) {
            w.lines.push(line.to_string());
        }
    }
    w.lines.push("END:VTODO".into());
    w.lines.push("END:VCALENDAR".into());
    let mut out = String::new();
    for line in &w.lines {
        fold_into(line, &mut out);
    }
    out
}

// ---------------------------------------------------------------------------
// JSON entry points
// ---------------------------------------------------------------------------

pub(crate) fn task_to_jscalendar(input: &Value) -> Result<Value, CoreError> {
    let n = neutral_from_task(input)?;
    Ok(json!({ "jscalendar": jscal_write(&n, &section_of(input, "jscalendar")) }))
}

pub(crate) fn task_from_jscalendar(input: &Value) -> Result<Value, CoreError> {
    let source = input.get("jscalendar").ok_or_else(|| bad("jscalendar is required"))?;
    Ok(read_result(jscal_read(source)?, "jscalendar", input))
}

pub(crate) fn task_to_vtodo(input: &Value) -> Result<Value, CoreError> {
    let n = neutral_from_task(input)?;
    let now = input.get("now").and_then(Value::as_str);
    Ok(json!({ "vtodo": vtodo_write(&n, &section_of(input, "vtodo"), now) }))
}

pub(crate) fn task_from_vtodo(input: &Value) -> Result<Value, CoreError> {
    let text = input
        .get("vtodo")
        .and_then(Value::as_str)
        .ok_or_else(|| bad("vtodo must be text"))?;
    Ok(read_result(vtodo_read(text)?, "vtodo", input))
}

// ---------------------------------------------------------------------------
// todo.txt (export only)
// ---------------------------------------------------------------------------

/// One word of a todo.txt line: no space and no colon.
fn todotxt_word(s: &str) -> String {
    s.split_whitespace().collect::<Vec<&str>>().join("_").replace(':', "_")
}

fn todotxt_day(stamp: &str) -> String {
    stamp.chars().take(10).collect()
}

/// Writes one task as one todo.txt line (`registry/interop.json`, column
/// `todotxt`). The host passes the titles that the line names in `names`
/// (`project`, `area`, `heading`), because a task row holds IDs. A field with
/// no todo.txt home and no extension in the registry (notes, reminder) is not
/// written. The repeat keeps its unit and interval only.
pub(crate) fn task_to_todotxt(input: &Value) -> Result<Value, CoreError> {
    let n = neutral_from_task(input)?;
    let names = input.get("names").and_then(Value::as_object);
    let name = |key: &str| -> Option<String> {
        names
            .and_then(|m| obj_str(m, key))
            .map(|s| todotxt_word(&s))
            .filter(|s| !s.is_empty())
    };
    let done = n.status != task_status::OPEN;
    let mut parts: Vec<String> = Vec::new();
    if done {
        parts.push("x".to_string());
        if let Some(at) = &n.completed_at {
            parts.push(todotxt_day(at));
            if let Some(created) = &n.created_at {
                parts.push(todotxt_day(created));
            }
        }
    } else {
        if n.starred {
            parts.push("(A)".to_string());
        }
        if let Some(created) = &n.created_at {
            parts.push(todotxt_day(created));
        }
    }
    let title = n
        .title
        .as_deref()
        .unwrap_or("")
        .split_whitespace()
        .collect::<Vec<&str>>()
        .join(" ");
    parts.push(if title.is_empty() {
        "Untitled".to_string()
    } else {
        title
    });
    if let Some(project) = name("project") {
        parts.push(format!("+{project}"));
    }
    for tag in &n.tags {
        let word = todotxt_word(tag);
        if !word.is_empty() {
            parts.push(format!("@{word}"));
        }
    }
    if let Some(day) = &n.scheduled {
        parts.push(format!("t:{day}"));
    }
    if let Some(day) = &n.deadline {
        parts.push(format!("due:{day}"));
    }
    if let Some((rule, _)) = &n.repeat {
        let letter = match rule.unit.as_str() {
            recurrence_unit::DAY => "d",
            recurrence_unit::WEEK => "w",
            recurrence_unit::MONTH => "m",
            _ => "y",
        };
        let strict = if rule.after_completion { "" } else { "+" };
        parts.push(format!("rec:{strict}{}{letter}", rule.interval));
    }
    if done && n.starred {
        parts.push("pri:A".to_string());
    }
    if n.status == task_status::CANCELLED {
        parts.push("status:cancelled".to_string());
    }
    if let Some(area) = name("area") {
        parts.push(format!("{}:{area}", ext("list")));
    }
    if let Some(heading) = name("heading") {
        parts.push(format!("{}:{heading}", ext("heading")));
    }
    if let Some(position) = n.position {
        parts.push(format!("{}:{position}", ext("order")));
    }
    if let Some(minutes) = n.duration {
        parts.push(format!("{}:{minutes}", ext("duration")));
    }
    if let Some((Some(on), _)) = &n.waiting {
        let word = todotxt_word(on);
        if !word.is_empty() {
            parts.push(format!("{}:{word}", ext("waiting")));
        }
    }
    if let Some(items) = &n.checklist {
        parts.push(format!("{}:{}", ext("checklist"), json_to_b64(&json!(items))));
    }
    parts.push(format!("id:{}", todotxt_word(&n.id)));
    Ok(json!({ "todotxt": parts.join(" ") }))
}

/// Reads a JSCalendar object and writes it back. Unknown properties survive.
pub(crate) fn round_trip_jscalendar(input: &Value) -> Result<Value, CoreError> {
    let source = input.get("jscalendar").ok_or_else(|| bad("jscalendar is required"))?;
    let read = jscal_read(source)?;
    let kept = read.section.clone();
    let mut back = Map::new();
    back.insert("task".into(), task_json(&read.n));
    if let Some(items) = &read.n.checklist {
        back.insert("checklist".into(), json!(items));
    }
    let n = neutral_with_parent(&read.n, back)?;
    Ok(json!({ "jscalendar": jscal_write(&n, &kept) }))
}

/// Reads a VTODO and writes it back. Unknown properties survive.
pub(crate) fn round_trip_vtodo(input: &Value) -> Result<Value, CoreError> {
    let text = input
        .get("vtodo")
        .and_then(Value::as_str)
        .ok_or_else(|| bad("vtodo must be text"))?;
    let read = vtodo_read(text)?;
    let kept = read.section.clone();
    let mut back = Map::new();
    back.insert("task".into(), task_json(&read.n));
    if let Some(items) = &read.n.checklist {
        back.insert("checklist".into(), json!(items));
    }
    let n = neutral_with_parent(&read.n, back)?;
    let now = input.get("now").and_then(Value::as_str);
    Ok(json!({ "vtodo": vtodo_write(&n, &kept, now) }))
}

/// Builds the neutral task again from a read's task JSON, as a host would.
fn neutral_with_parent(read: &Neutral, mut back: Map<String, Value>) -> Result<Neutral, CoreError> {
    if let Some(parent) = &read.parent_uid {
        back.insert("parentUid".into(), json!(parent));
    }
    neutral_from_task(&Value::Object(back))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_extension_in_the_registry_has_a_name() {
        for field in ["list", "heading", "order", "repeat", "duration", "checklist", "waiting"] {
            assert!(
                !ext(field).is_empty(),
                "{field} has no extension in registry/interop.json"
            );
        }
        assert_eq!(js_key("waiting"), "septena:waiting-on");
        assert_eq!(vt_key("waiting"), "X-SEPTENA-WAITING-ON");
    }

    #[test]
    fn base64_round_trips() {
        for sample in ["", "a", "ab", "abc", "abcd", "{\"a\":[1,2]}"] {
            assert_eq!(b64_decode(&b64_encode(sample.as_bytes())).unwrap(), sample.as_bytes());
        }
        assert_eq!(b64_encode(b"Man"), "TWFu");
        assert_eq!(b64_encode(b"Ma"), "TWE=");
    }

    #[test]
    fn text_escapes_and_lists() {
        assert_eq!(escape_text("a,b;c\\d\ne"), "a\\,b\\;c\\\\d\\ne");
        assert_eq!(unescape_text("a\\,b\\;c\\\\d\\ne"), "a,b;c\\d\ne");
        assert_eq!(
            split_text_list("one,two\\,three,four"),
            vec!["one", "two,three", "four"]
        );
    }

    #[test]
    fn folding_keeps_lines_short_and_whole() {
        let line = format!("SUMMARY:{}", "é".repeat(60));
        let mut out = String::new();
        fold_into(&line, &mut out);
        for part in out.split("\r\n").filter(|p| !p.is_empty()) {
            assert!(part.len() <= 75, "line of {} octets", part.len());
        }
        assert_eq!(unfold(&out), vec![line]);
    }

    #[test]
    fn durations() {
        assert_eq!(duration_minutes("PT1H30M"), Some(90));
        assert_eq!(duration_minutes("P1D"), Some(1440));
        assert_eq!(duration_minutes("PT1M"), None);
        assert_eq!(duration_text(90), "PT1H30M");
        assert_eq!(duration_text(60), "PT1H");
        assert_eq!(duration_text(45), "PT45M");
    }

    #[test]
    fn rrule_round_trips() {
        for text in [
            "FREQ=DAILY",
            "FREQ=DAILY;INTERVAL=3",
            "FREQ=WEEKLY;BYDAY=MO,WE",
            "FREQ=MONTHLY;BYMONTHDAY=15",
            "FREQ=MONTHLY;BYDAY=2TU",
            "FREQ=MONTHLY;BYDAY=-1FR",
            "FREQ=YEARLY",
        ] {
            let rule = rule_from_rrule(text).unwrap_or_else(|| panic!("{text} should map"));
            assert_eq!(rrule_text(&rule), text);
            assert_eq!(rule_from_jscal(&rule_to_jscal(&rule)), Some(rule));
        }
        assert!(rule_from_rrule("FREQ=DAILY;COUNT=3").is_none());
        assert!(rule_from_rrule("FREQ=HOURLY").is_none());
        assert_eq!(
            rule_from_rrule("FREQ=MONTHLY;BYDAY=TU;BYSETPOS=2"),
            rule_from_rrule("FREQ=MONTHLY;BYDAY=2TU")
        );
    }
}
