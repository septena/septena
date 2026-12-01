//! User stats (ADR 0063, `docs/USER_STATS_SPEC.md` §4). Vectors: `stats.json`.
//!
//! Content-free daily counts: a row is `{day, metric, count}` and never names a
//! task. The core decides what a write counts, folds deltas into rows, derives
//! history once, and sums rows for the weekly view. No streaks, targets,
//! scores or downward comparisons.
//!
//! JSON in, JSON out: hosts call these through `invoke_json`, like Do.

use std::collections::BTreeMap;

use serde_json::{Map, Value, json};

use crate::date::{Day, MS_PER_DAY, YearMonth, parse_instant_ms};
use crate::error::CoreError;
use crate::fade::day;
use crate::registry::enums::{convo_end_state, task_kind, task_source, task_status};
use crate::registry::stats::{self as rules, metrics, notes};

/// Recurrence spawns carry this id prefix (`occurrence_id`). A spawn is not a capture.
const SPAWN_PREFIX: &str = "recur-";
const WEEKS_MAX: i64 = 260;
const MONTHS_MAX: i64 = 120;

/// Summed deltas by `(day, metric)`; sorted output, zeros dropped.
#[derive(Default)]
struct Deltas(BTreeMap<(Day, &'static str), i64>);

impl Deltas {
    fn add(&mut self, day: Day, metric: &'static str, delta: i64) {
        *self.0.entry((day, metric)).or_insert(0) += delta;
    }

    fn to_json(&self) -> Value {
        let rows = self.0.iter().filter(|(_, delta)| **delta != 0);
        Value::Array(
            rows.map(|((day, metric), delta)| json!({ "day": day.to_string(), "metric": metric, "delta": delta }))
                .collect(),
        )
    }
}

/// A task row as the store holds it, plus `endState` from its conversation.
struct Task<'a>(&'a Value);

impl Task<'_> {
    fn text(&self, name: &str) -> Option<&str> {
        self.0[name].as_str().filter(|s| !s.is_empty())
    }

    fn status(&self) -> Option<&str> {
        self.text("status")
    }

    fn is_open(&self) -> bool {
        self.status() == Some(task_status::OPEN)
    }

    fn is_heading(&self) -> bool {
        self.text("kind") == Some(task_kind::HEADING)
    }

    fn is_deleted(&self) -> bool {
        self.text("deletedAt").is_some()
    }

    fn is_spawn(&self) -> bool {
        self.text("id").is_some_and(|id| id.starts_with(SPAWN_PREFIX))
    }

    /// `done` or `let_go` while the task is in that state.
    fn closed(&self) -> Option<&'static str> {
        match self.status() {
            Some(task_status::DONE) => Some(metrics::DONE),
            Some(task_status::CANCELLED) if matches!(self.text("dropReason"), Some("user" | "faded")) => {
                Some(metrics::LET_GO)
            }
            _ => None,
        }
    }

    fn agent_done(&self) -> bool {
        self.status() == Some(task_status::DONE) && self.text("endState") == Some(convo_end_state::AGENT_ASSISTED_DONE)
    }

    fn captured(&self) -> &'static str {
        if self.text("source") == Some(task_source::MCP) {
            metrics::CREATED_AGENT
        } else {
            metrics::CREATED
        }
    }

    /// The `created` day, else the day of `createdAt`.
    fn created_day(&self, offset: i32) -> Option<Day> {
        self.text("created")
            .and_then(Day::parse)
            .or_else(|| self.stamp_day("createdAt", offset))
    }

    fn stamp_day(&self, name: &str, offset: i32) -> Option<Day> {
        self.text(name).and_then(|raw| stamp_day(raw, offset))
    }

    fn defer_count(&self) -> i64 {
        self.0["deferCount"].as_i64().unwrap_or(0).max(0)
    }
}

/// The local day of a stamp: an instant with a zone moves by the host's UTC
/// offset; a naive local stamp keeps its own date.
fn stamp_day(raw: &str, offset: i32) -> Option<Day> {
    match parse_instant_ms(raw) {
        Some(ms) => Some(Day::EPOCH.plus_days((ms + i64::from(offset) * 1000).div_euclid(MS_PER_DAY))),
        None => Day::parse(raw),
    }
}

/// Other members of a shared project and the system (migrations, share
/// deliveries) never count for this user (§4 rules 3 and 4).
fn counts_actor(actor: &str) -> bool {
    !actor.starts_with("member:") && !actor.starts_with("system:")
}

fn offset_arg(input: &Value) -> i32 {
    input["utcOffsetSeconds"]
        .as_i64()
        .and_then(|n| i32::try_from(n).ok())
        .unwrap_or(0)
}

fn row_arg<'a>(input: &'a Value, name: &str) -> Result<Option<&'a Value>, CoreError> {
    match &input[name] {
        Value::Null => Ok(None),
        row @ Value::Object(_) => Ok(Some(row)),
        _ => Err(CoreError::invalid(format!("`{name}` must be a JSON object or null"))),
    }
}

/// The stat deltas of one task write (§3, §4). `before` and `after` are the
/// stored rows around the write (null for an insert or a purge), `actor` is
/// the writer, `localDay` the user's day of the write.
pub(crate) fn classify_task_transition(input: &Value) -> Result<Value, CoreError> {
    let local = day(input["localDay"].as_str().unwrap_or_default(), "localDay")?;
    let offset = offset_arg(input);
    let before = row_arg(input, "before")?;
    let after = row_arg(input, "after")?;
    let actor = input["actor"].as_str().unwrap_or_default();
    let mut out = Deltas::default();
    // A purge removes the row: no `after`, no delta.
    let Some(after) = after.filter(|_| counts_actor(actor)).map(Task) else {
        return Ok(out.to_json());
    };
    let before = before.map(Task);
    if after.is_heading() || before.as_ref().is_some_and(|b| b.is_heading()) {
        return Ok(out.to_json());
    }
    if after.is_deleted() {
        // A delete takes back a capture only while it is untouched: still
        // open and made today. Finished work is never taken back.
        if let Some(before) = before.filter(|b| !b.is_deleted() && b.is_open() && !b.is_spawn())
            && before.created_day(offset).unwrap_or(local) == local
        {
            out.add(local, before.captured(), -1);
        }
        return Ok(out.to_json());
    }
    match before {
        // A restore from the trash is no new activity.
        Some(before) if before.is_deleted() => {}
        None => {
            if after.is_spawn() {
                return Ok(out.to_json());
            }
            out.add(after.created_day(offset).unwrap_or(local), after.captured(), 1);
            if let Some(metric) = after.closed() {
                out.add(after.stamp_day("completedAt", offset).unwrap_or(local), metric, 1);
            }
            if after.agent_done() {
                out.add(
                    after.stamp_day("completedAt", offset).unwrap_or(local),
                    metrics::DONE_AGENT,
                    1,
                );
            }
        }
        Some(before) => changes(&before, &after, local, offset, &mut out),
    }
    Ok(out.to_json())
}

/// The effective changes between two live rows.
fn changes(before: &Task, after: &Task, local: Day, offset: i32, out: &mut Deltas) {
    let completed = |task: &Task| task.stamp_day("completedAt", offset).unwrap_or(local);
    // Reopening takes it back on the day it was finished.
    let (was, is) = (before.closed(), after.closed());
    if was != is {
        if let Some(metric) = was {
            out.add(completed(before), metric, -1);
        }
        if let Some(metric) = is {
            out.add(completed(after), metric, 1);
        }
    }
    match (before.agent_done(), after.agent_done()) {
        (false, true) => out.add(completed(after), metrics::DONE_AGENT, 1),
        (true, false) => out.add(completed(before), metrics::DONE_AGENT, -1),
        _ => {}
    }
    // Only a first fade counts; a repeated `fadedAt` push is no change.
    let (faded_before, faded_after) = (before.text("fadedAt"), after.text("fadedAt"));
    if before.is_open() && faded_before.is_none() && faded_after.is_some() {
        out.add(after.stamp_day("fadedAt", offset).unwrap_or(local), metrics::FADED, 1);
    }
    // Keeping a task the same day takes its fade back.
    if after.is_open() && faded_after.is_none() && before.stamp_day("fadedAt", offset) == Some(local) {
        out.add(local, metrics::FADED, -1);
    }
    // `deferCount` resets to 0 on any other edit: a reset is not an undo.
    let (moved_before, moved_after) = (before.defer_count(), after.defer_count());
    if moved_after > moved_before {
        out.add(local, metrics::DEFERRED, moved_after - moved_before);
    } else if moved_before - moved_after == 1 && moved_after > 0 {
        out.add(local, metrics::DEFERRED, -1);
    }
}

/// The stat deltas of one settings write: a weekly sweep counts once, on the
/// day `fadeSweptAt` first reaches.
pub(crate) fn classify_settings_transition(input: &Value) -> Result<Value, CoreError> {
    day(input["localDay"].as_str().unwrap_or_default(), "localDay")?;
    let offset = offset_arg(input);
    let before = row_arg(input, "before")?;
    let after = row_arg(input, "after")?;
    let mut out = Deltas::default();
    if !counts_actor(input["actor"].as_str().unwrap_or_default()) {
        return Ok(out.to_json());
    }
    let swept = |row: Option<&Value>| row.and_then(|r| Task(r).stamp_day("fadeSweptAt", offset));
    if let Some(now) = swept(after)
        && swept(before).is_none_or(|then| now > then)
    {
        out.add(now, metrics::SWEEP, 1);
    }
    Ok(out.to_json())
}

/// Stored rows by `(day, metric)`.
type Counts = BTreeMap<(Day, String), i64>;

fn read_rows(rows: &Value) -> Result<Counts, CoreError> {
    let mut counts = Counts::new();
    for row in rows.as_array().into_iter().flatten() {
        let day = day(row["day"].as_str().unwrap_or_default(), "day")?;
        let metric = row["metric"]
            .as_str()
            .filter(|m| !m.is_empty())
            .ok_or_else(|| CoreError::invalid("A stat row has no metric"))?;
        let count = row["count"].as_i64().unwrap_or(0).max(0);
        *counts.entry((day, metric.to_string())).or_insert(0) += count;
    }
    Ok(counts)
}

fn rows_json(counts: &Counts) -> Value {
    let rows = counts.iter().filter(|(_, count)| **count > 0);
    Value::Array(
        rows.map(|((day, metric), count)| json!({ "day": day.to_string(), "metric": metric, "count": count }))
            .collect(),
    )
}

fn fold(counts: &mut Counts, day: Day, metric: &str, delta: i64) {
    let count = counts.entry((day, metric.to_string())).or_insert(0);
    *count = (*count + delta).max(0);
    if metrics::ONCE_A_DAY.contains(&metric) {
        *count = (*count).min(1);
    }
}

/// Folds deltas into rows: never below 0, sweeps and wrap-ups at most one a
/// day. Returns every row with a count, sorted by day and metric.
pub(crate) fn apply_stat_deltas(input: &Value) -> Result<Value, CoreError> {
    let mut counts = read_rows(&input["rows"])?;
    for delta in input["deltas"].as_array().into_iter().flatten() {
        let day = day(delta["day"].as_str().unwrap_or_default(), "day")?;
        let metric = delta["metric"]
            .as_str()
            .filter(|m| !m.is_empty())
            .ok_or_else(|| CoreError::invalid("A stat delta has no metric"))?;
        fold(&mut counts, day, metric, delta["delta"].as_i64().unwrap_or(0));
    }
    Ok(rows_json(&counts))
}

/// The history that existing task rows still show, once per account (§5):
/// captures, finishes, let-gos and fades. Deleted rows, headings and
/// recurrence spawns (for captures) are left out.
pub(crate) fn backfill_stats(input: &Value) -> Result<Value, CoreError> {
    let offset = offset_arg(input);
    let mut counts = Counts::new();
    for row in input["tasks"].as_array().into_iter().flatten() {
        let task = Task(row);
        if task.is_heading() || task.is_deleted() {
            continue;
        }
        if let Some(day) = task.created_day(offset).filter(|_| !task.is_spawn()) {
            fold(&mut counts, day, task.captured(), 1);
        }
        if let Some(day) = task.stamp_day("completedAt", offset) {
            if let Some(metric) = task.closed() {
                fold(&mut counts, day, metric, 1);
            }
            if task.agent_done() {
                fold(&mut counts, day, metrics::DONE_AGENT, 1);
            }
        }
        if let Some(day) = task.stamp_day("fadedAt", offset) {
            fold(&mut counts, day, metrics::FADED, 1);
        }
    }
    Ok(rows_json(&counts))
}

fn totals(metric_counts: &BTreeMap<&str, i64>) -> Value {
    let map: Map<String, Value> = metrics::PERIOD
        .iter()
        .map(|m| (m.to_string(), json!(metric_counts.get(m).copied().unwrap_or(0))))
        .collect();
    Value::Object(map)
}

fn bounded(input: &Value, name: &str, default: i64, max: i64) -> i64 {
    input[name].as_i64().unwrap_or(default).clamp(1, max)
}

/// Weekly and monthly totals, all-time foundations, sweeps in the last four
/// weeks, and at most one quiet note (§4 rule 7). Weeks end on `weekEndsOn`
/// (ISO weekday, 7 = Sunday); the newest week and month come first. Rows after
/// `today` and unknown metrics are left out.
pub(crate) fn summarize_stats(input: &Value) -> Result<Value, CoreError> {
    let today = day(input["today"].as_str().unwrap_or_default(), "today")?;
    let ends_on = input["weekEndsOn"].as_i64().unwrap_or(rules::DEFAULT_WEEK_ENDS_ON);
    if !(1..=7).contains(&ends_on) {
        return Err(CoreError::invalid(format!("`weekEndsOn` must be 1..7: {ends_on}")));
    }
    let weeks = bounded(input, "weeks", rules::DEFAULT_WEEKS, WEEKS_MAX);
    let months = bounded(input, "months", rules::DEFAULT_MONTHS, MONTHS_MAX);
    let counts = read_rows(&input["rows"])?;

    let week_end = |d: Day| d.plus_days((ends_on - i64::from(d.iso_weekday())).rem_euclid(7));
    let this_end = week_end(today);
    let this_month = YearMonth::of(today);
    let month_index = |d: Day| {
        let m = YearMonth::of(d);
        (this_month.year - m.year) * 12 + i64::from(this_month.month) - i64::from(m.month)
    };
    let span = weeks.max(rules::RECENT_SWEEP_WEEKS) as usize;
    let mut week_counts: Vec<BTreeMap<&str, i64>> = vec![BTreeMap::new(); span];
    let mut month_counts: Vec<BTreeMap<&str, i64>> = vec![BTreeMap::new(); months as usize];
    let mut foundations: BTreeMap<&str, i64> = BTreeMap::new();
    let mut last_active: Option<Day> = None;

    for ((d, metric), count) in &counts {
        let Some(metric) = metrics::ALL.iter().copied().find(|m| *m == metric.as_str()) else {
            continue;
        };
        // A row after today (a clock that ran ahead) waits for its day.
        if *count <= 0 || *d > today {
            continue;
        }
        if metrics::FOUNDATION.contains(&metric) {
            *foundations.entry(metric).or_insert(0) += count;
        }
        if metrics::ACTIVITY.contains(&metric) && *d < today {
            last_active = last_active.max(Some(*d));
        }
        let week = (this_end.days() - week_end(*d).days()) / 7;
        if let Some(bucket) = usize::try_from(week).ok().and_then(|w| week_counts.get_mut(w)) {
            *bucket.entry(metric).or_insert(0) += count;
        }
        if let Some(bucket) = usize::try_from(month_index(*d))
            .ok()
            .and_then(|m| month_counts.get_mut(m))
        {
            *bucket.entry(metric).or_insert(0) += count;
        }
    }

    let weeks_json: Vec<Value> = (0..weeks)
        .map(|w| {
            let end = this_end.plus_days(-7 * w);
            json!({
                "start": end.plus_days(-6).to_string(),
                "end": end.to_string(),
                "totals": totals(&week_counts[w as usize]),
            })
        })
        .collect();
    let months_json: Vec<Value> = (0..months)
        .map(|m| {
            let month = this_month.plus_months(-m);
            json!({
                "month": format!("{:04}-{:02}", month.year, month.month),
                "totals": totals(&month_counts[m as usize]),
            })
        })
        .collect();
    let swept = week_counts
        .iter()
        .take(rules::RECENT_SWEEP_WEEKS as usize)
        .filter(|w| w.get(metrics::SWEEP).copied().unwrap_or(0) > 0)
        .count();
    let foundations_json: Map<String, Value> = metrics::FOUNDATION
        .iter()
        .map(|m| (m.to_string(), json!(foundations.get(m).copied().unwrap_or(0))))
        .collect();
    let active_today = counts
        .iter()
        .any(|((d, metric), count)| *d == today && *count > 0 && metrics::ACTIVITY.contains(&metric.as_str()));
    let note = quiet_note(&week_counts[0], last_active, active_today, today);

    Ok(json!({
        "weeks": weeks_json,
        "months": months_json,
        "foundations": foundations_json,
        "recentSweeps": { "weeks": rules::RECENT_SWEEP_WEEKS, "count": swept },
        "note": note,
    }))
}

/// At most one calm, factual note, by the registry's priority order. No note
/// before the user has done anything.
fn quiet_note(week: &BTreeMap<&str, i64>, last_active: Option<Day>, active_today: bool, today: Day) -> Value {
    let Some(last) = last_active.or(active_today.then_some(today)) else {
        return Value::Null;
    };
    let get = |m: &str| week.get(m).copied().unwrap_or(0);
    let (done, let_go, done_agent) = (get(metrics::DONE), get(metrics::LET_GO), get(metrics::DONE_AGENT));
    // `returnAfterQuietDays` quiet days between the last activity and today.
    if today.days() - last.days() > rules::RETURN_AFTER_QUIET_DAYS {
        json!({ "id": notes::WELCOME_BACK, "params": {} })
    } else if done + let_go <= rules::QUIET_WEEK_MAX {
        json!({ "id": notes::QUIET_WEEK, "params": {} })
    } else if done > 0 && let_go > 0 {
        json!({ "id": notes::LIGHTER_LIST, "params": { "done": done, "letGo": let_go } })
    } else if done_agent > 0 {
        json!({ "id": notes::WITH_AGENT, "params": { "done": done, "doneAgent": done_agent } })
    } else {
        Value::Null
    }
}
