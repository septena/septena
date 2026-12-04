// User stats (docs/USER_STATS_SPEC.md, ADR 0063): the content-free daily
// counters of one account, in the `stat_days` table of its TaskStore.
//
// The shared core owns every rule (`classifyTaskTransition`,
// `applyStatDeltas`, `backfillStats`). This file only reads the rows around a
// write, hands them to the core and stores what it answers, in the same
// SQLite transaction as the write. A row names a day, a metric and a count:
// never a task, a title or a container.
//
// Clients never push `stat_days` for a signed-in account. They pull it
// read-only (`/v1/sync/pull?statDays=1`), so two devices never count one
// change twice. A device that kept local counts before it had an account
// seeds them once (`POST /v1/stats/seed`, §5).

import {
  applyStatDeltas, backfillStats, classifySettingsTransition, classifyTaskTransition,
  type StatClock, type StatDelta, type StatRow, type StatTask,
} from "../core/index.js";
import { STATS_CATALOG } from "../generated/registries.js";
import { isValidTz, todayYMD, utcOffsetMinutes } from "../tz.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/// The metric ids the registry knows. A seed row with another id is refused.
export const STAT_METRICS: readonly string[] = STATS_CATALOG.metrics.map((m) => m.id);

/// The most rows one seed may carry: every metric on every day of ~4 years.
export const MAX_SEED_ROWS = 15_000;

// Meta keys (TaskStore `meta` table).
const BACKFILLED = "statsBackfillV1"; // 1 once the history backfill ran (or was skipped)
const STATS_REV = "statsRev"; // the store rev of the last change to stat_days
const SEED_OPEN = "statsSeedOpen"; // 1 while a new account may take a device's seed
const FIRST_AT = "statsFirstAt"; // ms of the first counted change
const SEEDED = "statsSeeded"; // 1 once a seed was taken
const CLEARED = "statsCleared"; // 1 once the user cleared their stats

type Meta = { get(key: string): number; set(key: string, value: number): void };

const TASK_COLUMNS = [
  "id", "kind", "status", "dropReason", "completedAt", "created", "createdAt",
  "fadedAt", "deferCount", "source", "deletedAt",
] as const;

/// The task row the stats rules read, with the conversation's `endState`.
const TASK_SQL = `SELECT ${TASK_COLUMNS.map((c) => `t."${c}" AS "${c}"`).join(", ")}, c.endState AS endState
  FROM tasks t LEFT JOIN convos c ON c.id = t.id AND c.deletedAt IS NULL`;

export class StatBook {
  private sql: SqlStorage;
  private meta: Meta;

  constructor(sql: SqlStorage, meta: Meta) {
    this.sql = sql;
    this.meta = meta;
  }

  migrate(): void {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS stat_days (
      day TEXT NOT NULL, metric TEXT NOT NULL, count INTEGER NOT NULL,
      PRIMARY KEY (day, metric)
    )`);
  }

  /// The local day and UTC offset of the account (`homeTimezone`, UTC when
  /// unset or unknown).
  static clock(homeTimezone: unknown, at: Date = new Date()): StatClock {
    const tz = typeof homeTimezone === "string" && isValidTz(homeTimezone) ? homeTimezone : "UTC";
    return { localDay: todayYMD(tz), utcOffsetSeconds: utcOffsetMinutes(tz, at) * 60 };
  }

  /// One task's stored row with its conversation's `endState`, or null.
  task(id: string): StatTask | null {
    return (this.sql.exec(`${TASK_SQL} WHERE t.id = ?`, id).toArray()[0] as unknown as StatTask | undefined) ?? null;
  }

  /// Counts one task write: `before` and `after` are `task(id)` around it.
  countTask(before: StatTask | null, after: StatTask | null, actor: string, clock: StatClock): void {
    if (!before && !after) return;
    this.fold(classifyTaskTransition(before, after, actor, clock));
  }

  /// Counts one write of the `fadeSweptAt` setting (a weekly sweep).
  countSweep(before: unknown, after: unknown, actor: string, clock: StatClock): void {
    const row = (v: unknown) => (typeof v === "string" ? { fadeSweptAt: v } : {});
    this.fold(classifySettingsTransition(row(before), row(after), actor, clock));
  }

  /// Every row, oldest day first.
  rows(): StatRow[] {
    return this.sql.exec<{ day: string; metric: string; count: number }>(
      "SELECT day, metric, count FROM stat_days ORDER BY day, metric",
    ).toArray().map((r) => ({ day: r.day, metric: r.metric, count: Number(r.count) }));
  }

  /// The admin loop counts (AccountSummary.loopDays) from `sinceDay` on, one
  /// entry per day with a count. Counts only.
  loopDays(sinceDay: string): { day: string; done: number; doneAgent: number; created: number; createdAgent: number }[] {
    const field: Record<string, "done" | "doneAgent" | "created" | "createdAgent"> = {
      done: "done", done_agent: "doneAgent", created: "created", created_agent: "createdAgent",
    };
    const out = new Map<string, { day: string; done: number; doneAgent: number; created: number; createdAgent: number }>();
    for (const r of this.sql.exec<{ day: string; metric: string; count: number }>(
      "SELECT day, metric, count FROM stat_days WHERE day >= ? AND metric IN ('done', 'done_agent', 'created', 'created_agent') AND count > 0 ORDER BY day",
      sinceDay,
    ).toArray()) {
      const d = out.get(r.day) ?? { day: r.day, done: 0, doneAgent: 0, created: 0, createdAgent: 0 };
      d[field[r.metric]] = Number(r.count);
      out.set(r.day, d);
    }
    return [...out.values()];
  }

  /// The store rev of the last change to `stat_days` (0: never changed).
  rev(): number {
    return this.meta.get(STATS_REV);
  }

  /// One time per account: the history the task rows still show. Tasks that
  /// another member of a shared project made (or a share delivery wrote)
  /// are left out (§4 rule 4). A store with no tasks yet is a new account:
  /// it may take one seed from a device (`seed`).
  backfill(clock: StatClock, rev: number, now = Date.now()): void {
    if (this.meta.get(BACKFILLED) !== 0) return;
    const notMine = new Set(this.sql.exec<{ id: string }>(
      `SELECT c.id AS id FROM changes c
       JOIN (SELECT id, MIN(rev) AS rev FROM changes WHERE entity = 'task' GROUP BY id) f ON f.id = c.id AND f.rev = c.rev
       WHERE c.entity = 'task' AND (c.actor LIKE 'member:%' OR c.actor = 'system:share')`,
    ).toArray().map((r) => r.id));
    const tasks = (this.sql.exec(TASK_SQL).toArray() as unknown as StatTask[]).filter((t) => !notMine.has(t.id));
    const empty = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM stat_days").one().n === 0;
    if (empty) {
      const rows = backfillStats(tasks, clock.utcOffsetSeconds);
      this.insert(rows);
      if (rows.length) this.touched(rev, now);
    }
    this.meta.set(SEED_OPEN, tasks.length === 0 && empty ? 1 : 0);
    this.meta.set(BACKFILLED, 1);
  }

  /// The backfill failed: count from now on, without the history. Retrying
  /// on the next start would count the changes made since then twice.
  skipBackfill(): void {
    this.meta.set(BACKFILLED, 2);
  }

  /// Whether a seed would be taken now (§5): never after a seed or a clear;
  /// while the table is empty; or, on a new account, within a day of the
  /// first counted change (the device's own upload of its tasks, which the
  /// seed then replaces so nothing counts twice).
  seedAllowed(now = Date.now()): boolean {
    if (this.meta.get(SEEDED) === 1 || this.meta.get(CLEARED) === 1) return false;
    if (this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM stat_days").one().n === 0) return true;
    const first = this.meta.get(FIRST_AT);
    return this.meta.get(SEED_OPEN) === 1 && (first === 0 || now - first < DAY_MS);
  }

  /// Replaces every row with a device's local counts, once. False when the
  /// seed is not allowed (it is then ignored). `rev` is a fresh store rev.
  seed(rows: StatRow[], rev: () => number, now = Date.now()): boolean {
    if (!this.seedAllowed(now)) return false;
    // The core folds the rows, so the clamps hold (sweeps at most 1 a day).
    const next = applyStatDeltas([], rows.map((r) => ({ day: r.day, metric: r.metric, delta: r.count })));
    this.sql.exec("DELETE FROM stat_days");
    this.insert(next);
    this.meta.set(SEEDED, 1);
    this.meta.set(SEED_OPEN, 0);
    this.touched(rev(), now);
    return true;
  }

  /// "Clear reflection stats": every row goes, the tasks stay. The backfill
  /// and a later seed never fill it again. Answers the rows removed.
  clear(rev: () => number, now = Date.now()): number {
    const n = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM stat_days").one().n;
    this.sql.exec("DELETE FROM stat_days");
    if (this.meta.get(BACKFILLED) === 0) this.meta.set(BACKFILLED, 1);
    this.meta.set(CLEARED, 1);
    this.meta.set(SEED_OPEN, 0);
    this.touched(rev(), now);
    return n;
  }

  private fold(deltas: StatDelta[]): void {
    if (deltas.length === 0) return;
    const days = [...new Set(deltas.map((d) => d.day))];
    const marks = days.map(() => "?").join(", ");
    const current = this.sql.exec<{ day: string; metric: string; count: number }>(
      `SELECT day, metric, count FROM stat_days WHERE day IN (${marks})`, ...days,
    ).toArray().map((r) => ({ day: r.day, metric: r.metric, count: Number(r.count) }));
    const next = applyStatDeltas(current, deltas);
    this.sql.exec(`DELETE FROM stat_days WHERE day IN (${marks})`, ...days);
    this.insert(next);
    this.touched(this.meta.get("rev"), Date.now());
  }

  private insert(rows: StatRow[]): void {
    for (const r of rows) {
      this.sql.exec("INSERT OR REPLACE INTO stat_days (day, metric, count) VALUES (?, ?, ?)", r.day, r.metric, r.count);
    }
  }

  private touched(rev: number, now: number): void {
    this.meta.set(STATS_REV, rev);
    if (this.meta.get(FIRST_AT) === 0) this.meta.set(FIRST_AT, now);
  }
}
