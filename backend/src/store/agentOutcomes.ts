// The record of agent outcomes (ADR 0099, docs/AGENT_SURFACE_SPEC.md
// "Outcomes"): how the person answered an agent's work, questions and
// proposals, as daily counts in the account's TaskStore.
//
// The task store decides when something counts and calls this file in the
// same SQLite transaction as the write. A row holds a holder, a day, a scope,
// a key, an outcome and a count: never a title or a text. Only the working
// table `proposal_sources` names a task. A sender domain, a series, a channel
// or a repository arrives as a keyed hash; anything else is refused here.
//
// Nothing syncs these tables. Admin, logs, stats and the export never read
// them.

import type { TurnAnswer, TurnQuestion } from "./turnQuestions.js";

const DAY_MS = 24 * 60 * 60 * 1000;
export const OUTCOME_WINDOW_DAYS = 90;
/// A question kind with this many recommended answers in a row has a streak.
export const ASK_STREAK = 5;
/// A person's title change counts up to this many UTC days after the accept.
const RETITLE_DAYS = 7;
/// What the one-time fill reads at most. The newest rows win.
const FILL_CONNECTIONS = 20;
const FILL_ROWS_PER_CONNECTION = 10_000;
const FILL_UNDO_ROWS = 50_000;

const FILLED = "agentOutcomesV1"; // meta: 1 once the fill ran, 2 when it failed

export const PROPOSAL_SOURCES = ["email", "meetings", "chat", "issues"] as const;
export type ProposalSourceId = (typeof PROPOSAL_SOURCES)[number];
/// Where a proposal comes from. `groupHash` is 128 bits in lowercase hex: the
/// Worker hashes the group, the store never gets the plain value.
export interface ProposalSource {
  source: ProposalSourceId;
  groupHash?: string | null;
}

type WorkOutcome = "changed" | "undone" | "accepted" | "sent_back" | "held_applied" | "held_dismissed";
type QuestionOutcome = "asked" | "recommended" | "other_option" | "other_typed" | "undone";
type ProposalOutcome = "accepted" | "dismissed" | "retitled";
type Scope = "work" | "question" | "proposal";

export type WorkDay = { day: string } & Record<WorkOutcome, number>;
export type ProposalTotals = Record<ProposalOutcome, number>;
export type ProposalOutcomes = {
  windowDays: number;
  source: ProposalTotals;
  group?: ProposalTotals & { dismissedInARow: number };
};

type Meta = { get(key: string): number; set(key: string, value: number): void };
type SourceRow = { source: string; groupHash: string | null; outcome: string | null; outcomeDay: string | null; retitled: number };

const dayOf = (iso: string) => iso.slice(0, 10);
const cutoff = (now: number) => new Date(now - OUTCOME_WINDOW_DAYS * DAY_MS).toISOString();

/// A question kind: `file-meeting-task`.
export const QUESTION_KIND = /^[a-z0-9-]{1,40}$/;

/// A question kind, or null when it is not one.
export function cleanKind(kind: unknown): string | null {
  return typeof kind === "string" && QUESTION_KIND.test(kind) ? kind : null;
}

/// A proposal source the store may keep, or null. A group that is not a hash
/// drops the whole source: the plain value must not reach a table.
export function cleanSource(value: ProposalSource | null | undefined): { source: ProposalSourceId; groupHash: string | null } | null {
  if (!value || !PROPOSAL_SOURCES.includes(value.source)) return null;
  const groupHash = value.groupHash ?? null;
  return groupHash === null || (typeof groupHash === "string" && /^[0-9a-f]{32}$/.test(groupHash)) ? { source: value.source, groupHash } : null;
}

/// How an answer took its question, or null when it answers nothing.
export function answerOutcome(question: TurnQuestion, answer: TurnAnswer): "recommended" | "other_option" | "other_typed" | null {
  if (answer.otherText?.trim()) return "other_typed";
  const chosen = answer.chosen ?? [];
  if (chosen.length === 0) return null;
  const recommended = question.options.find((o) => o.recommended === true)?.label;
  return chosen.length === 1 && chosen[0] === recommended ? "recommended" : "other_option";
}

export class OutcomeBook {
  private sql: SqlStorage;
  private meta: Meta;

  constructor(sql: SqlStorage, meta: Meta) {
    this.sql = sql;
    this.meta = meta;
  }

  migrate(): void {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS agent_outcomes (
      holder TEXT NOT NULL, day TEXT NOT NULL, scope TEXT NOT NULL, key TEXT NOT NULL,
      outcome TEXT NOT NULL, count INTEGER NOT NULL,
      PRIMARY KEY (holder, day, scope, key, outcome)
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS agent_runs (
      holder TEXT NOT NULL, scope TEXT NOT NULL, key TEXT NOT NULL,
      run INTEGER NOT NULL, at TEXT NOT NULL,
      PRIMARY KEY (holder, scope, key)
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS proposal_sources (
      taskId TEXT PRIMARY KEY, source TEXT NOT NULL, groupHash TEXT, at TEXT NOT NULL,
      outcome TEXT, outcomeDay TEXT, retitled INTEGER NOT NULL DEFAULT 0
    )`);
  }

  // ---- work and questions: one connection's rows ----

  /// Counts for a live connection only: a disconnect deleted its rows, and a
  /// late answer must not bring them back.
  work(holder: string | null, outcome: WorkOutcome, at: string): void {
    if (this.connected(holder)) this.add(holder, "work", "", outcome, dayOf(at), 1);
  }

  /// The person took an answer back: its day loses one.
  unwork(holder: string | null, outcome: WorkOutcome, at: string): void {
    if (this.connected(holder)) this.add(holder, "work", "", outcome, dayOf(at), -1);
  }

  question(holder: string | null, kind: string, outcome: QuestionOutcome, at: string): void {
    if (!this.connected(holder)) return;
    this.add(holder, "question", kind, outcome, dayOf(at), 1);
    if (outcome !== "asked") this.run(holder, "question", kind, outcome === "recommended", at);
  }

  // ---- proposals: the account's rows ----

  propose(taskId: string, source: { source: ProposalSourceId; groupHash: string | null }, at: string): void {
    this.sql.exec("INSERT OR REPLACE INTO proposal_sources (taskId, source, groupHash, at) VALUES (?, ?, ?, ?)",
      taskId, source.source, source.groupHash, at);
  }

  /// The person's first answer to a proposal.
  answer(taskId: string, outcome: "accepted" | "dismissed", at: string): void {
    const row = this.proposal(taskId);
    if (!row || row.outcome) return;
    for (const key of keysOf(row)) {
      this.add("", "proposal", key, outcome, dayOf(at), 1);
      this.run("", "proposal", key, outcome === "dismissed", at);
    }
    this.sql.exec("UPDATE proposal_sources SET outcome = ?, outcomeDay = ? WHERE taskId = ?", outcome, dayOf(at), taskId);
  }

  /// The person took that answer back.
  unanswer(taskId: string, outcome: "accepted" | "dismissed", at: string): void {
    const row = this.proposal(taskId);
    if (row?.outcome !== outcome || !row.outcomeDay) return;
    for (const key of keysOf(row)) {
      this.add("", "proposal", key, outcome, row.outcomeDay, -1);
      this.run("", "proposal", key, false, at);
    }
    this.sql.exec("UPDATE proposal_sources SET outcome = NULL, outcomeDay = NULL WHERE taskId = ?", taskId);
  }

  /// The person changed the title of a proposal they accepted.
  retitle(taskId: string, at: string): void {
    const row = this.proposal(taskId);
    if (row?.outcome !== "accepted" || !row.outcomeDay || row.retitled) return;
    if (Date.parse(dayOf(at)) - Date.parse(row.outcomeDay) > RETITLE_DAYS * DAY_MS) return;
    for (const key of keysOf(row)) this.add("", "proposal", key, "retitled", dayOf(at), 1);
    this.sql.exec("UPDATE proposal_sources SET retitled = 1 WHERE taskId = ?", taskId);
  }

  // ---- a connection's life ----

  /// A client that pairs again keeps its rows. Safe to repeat.
  move(to: string, from: string[]): void {
    for (const old of from) {
      if (!old || old === to) continue;
      this.sql.exec(
        `INSERT INTO agent_outcomes (holder, day, scope, key, outcome, count)
         SELECT ?, day, scope, key, outcome, count FROM agent_outcomes WHERE holder = ?
         ON CONFLICT(holder, day, scope, key, outcome) DO UPDATE SET count = count + excluded.count`, to, old,
      );
      this.sql.exec(
        `INSERT INTO agent_runs (holder, scope, key, run, at)
         SELECT ?, scope, key, run, at FROM agent_runs WHERE holder = ?
         ON CONFLICT(holder, scope, key) DO UPDATE SET run = excluded.run, at = excluded.at WHERE excluded.at > at`, to, old,
      );
      this.forget(old);
    }
  }

  /// A disconnect deletes the connection's rows.
  forget(holder: string): void {
    if (!holder) return;
    this.sql.exec("DELETE FROM agent_outcomes WHERE holder = ?", holder);
    this.sql.exec("DELETE FROM agent_runs WHERE holder = ?", holder);
  }

  /// Daily housekeeping: 90 days, and the rows of a connection that expired.
  purge(now: number): void {
    const oldest = cutoff(now);
    this.sql.exec("DELETE FROM agent_outcomes WHERE day < ?", dayOf(oldest));
    this.sql.exec("DELETE FROM agent_runs WHERE at < ?", oldest);
    this.sql.exec("DELETE FROM proposal_sources WHERE at < ?", oldest);
    for (const table of ["agent_outcomes", "agent_runs"]) {
      this.sql.exec(`DELETE FROM ${table} WHERE holder != '' AND holder NOT IN (SELECT familyId FROM connections)`);
    }
  }

  // ---- reads (the account's own agents and the level offers) ----

  /// `outcomes` of one source, and of one group in it.
  proposals(source: ProposalSource, now = Date.now()): ProposalOutcomes | null {
    const clean = cleanSource(source);
    if (!clean) return null;
    const totals = (key: string): ProposalTotals => {
      const out: ProposalTotals = { accepted: 0, dismissed: 0, retitled: 0 };
      for (const r of this.sql.exec<{ outcome: string; n: number }>(
        "SELECT outcome, SUM(count) AS n FROM agent_outcomes WHERE holder = '' AND day >= ? AND scope = 'proposal' AND key = ? GROUP BY outcome",
        dayOf(cutoff(now)), key,
      ).toArray()) out[r.outcome as ProposalOutcome] = Number(r.n);
      return out;
    };
    const out: ProposalOutcomes = { windowDays: OUTCOME_WINDOW_DAYS, source: totals(clean.source) };
    if (clean.groupHash) {
      const key = `${clean.source}:${clean.groupHash}`;
      const run = this.sql.exec<{ run: number }>(
        "SELECT run FROM agent_runs WHERE holder = '' AND scope = 'proposal' AND key = ? AND at >= ?", key, cutoff(now),
      ).toArray()[0];
      out.group = { ...totals(key), dismissedInARow: Number(run?.run ?? 0) };
    }
    return out;
  }

  /// The question kinds this connection may stop asking.
  streaks(holder: string, now = Date.now()): string[] {
    if (!holder) return [];
    return this.sql.exec<{ key: string }>(
      "SELECT key FROM agent_runs WHERE holder = ? AND scope = 'question' AND run >= ? AND at >= ? ORDER BY key", holder, ASK_STREAK, cutoff(now),
    ).toArray().map((r) => r.key);
  }

  /// One connection's `work` counts, one entry per day with a count, oldest
  /// first (ADR 0098). The person's side only: an agent never reads them.
  workDays(holder: string, now = Date.now()): WorkDay[] {
    const out = new Map<string, WorkDay>();
    if (!holder) return [];
    for (const r of this.sql.exec<{ day: string; outcome: string; count: number }>(
      "SELECT day, outcome, count FROM agent_outcomes WHERE holder = ? AND day >= ? AND scope = 'work' ORDER BY day", holder, dayOf(cutoff(now)),
    ).toArray()) {
      const d = out.get(r.day) ?? { day: r.day, changed: 0, undone: 0, accepted: 0, sent_back: 0, held_applied: 0, held_dismissed: 0 };
      d[r.outcome as WorkOutcome] = Number(r.count);
      out.set(r.day, d);
    }
    return [...out.values()];
  }

  // ---- the one-time fill ----

  get filled(): boolean {
    return this.meta.get(FILLED) !== 0;
  }

  /// `work` from the logs, once, for the connections that exist. It replaces
  /// what it fills, so a second run (a restored backup) never counts twice.
  /// It reads the newest rows only, by index, and no diff: a log row whose
  /// write named a field without changing it can count, which a live write
  /// does not.
  fill(undoable: Iterable<string>, skipped: Iterable<string>, now = Date.now()): void {
    if (this.filled) return;
    const since = cutoff(now);
    const list = (names: Iterable<string>) => [...names].map((n) => `'${n}'`).join(", ");
    const families = this.sql.exec<{ familyId: string }>(
      "SELECT familyId FROM connections ORDER BY lastUsed DESC LIMIT ?", FILL_CONNECTIONS,
    ).toArray().map((r) => r.familyId);
    this.sql.exec("DELETE FROM agent_outcomes WHERE scope = 'work' AND outcome IN ('changed', 'undone', 'held_applied', 'held_dismissed')");
    for (const holder of families) {
      for (const r of this.sql.exec<{ day: string; n: number }>(
        `SELECT substr(at, 1, 10) AS day, COUNT(*) AS n
         FROM (SELECT entity, op, fields, clientOpId, at, diff IS NOT NULL AS differs FROM changes WHERE agent = ? ORDER BY rev DESC LIMIT ?)
         WHERE at >= ? AND clientOpId IS NOT NULL AND differs
           AND ((op = 'delete' AND entity = 'task') OR (op = 'upsert' AND entity IN (${list(undoable)})
             AND EXISTS (SELECT 1 FROM json_each(fields) WHERE value NOT IN (${list(skipped)}))))
         GROUP BY 1`, holder, FILL_ROWS_PER_CONNECTION, since,
      ).toArray()) this.add(holder, "work", "", "changed", r.day, Number(r.n));
      for (const r of this.sql.exec<{ day: string; state: string; n: number }>(
        `SELECT substr(settledAt, 1, 10) AS day, state, COUNT(*) AS n
         FROM (SELECT state, settledAt FROM pending_changes WHERE familyId = ? ORDER BY id DESC LIMIT ?)
         WHERE state IN ('applied', 'dismissed') AND settledAt >= ? GROUP BY 1, 2`, holder, FILL_ROWS_PER_CONNECTION, since,
      ).toArray()) this.add(holder, "work", "", r.state === "applied" ? "held_applied" : "held_dismissed", r.day, Number(r.n));
    }
    // The undo of a delete logs two rows with one clientOpId (`undo:<rev>:`).
    // No client can write that prefix: the wire refuses a colon.
    for (const r of this.sql.exec<{ holder: string; day: string; n: number }>(
      `SELECT c.agent AS holder, substr(u.at, 1, 10) AS day, COUNT(DISTINCT u.clientOpId) AS n
       FROM (SELECT clientOpId, at FROM changes ORDER BY rev DESC LIMIT ?) u
       CROSS JOIN changes c ON c.rev = CAST(substr(u.clientOpId, 6) AS INTEGER)
       WHERE substr(u.clientOpId, 1, 5) = 'undo:' AND u.at >= ? AND c.agent IS NOT NULL
       GROUP BY 1, 2`, FILL_UNDO_ROWS, since,
    ).toArray()) if (families.includes(r.holder)) this.add(r.holder, "work", "", "undone", r.day, Number(r.n));
    this.meta.set(FILLED, 1);
  }

  /// The fill failed: count from now on. A start never pays for it twice.
  skipFill(): void {
    this.meta.set(FILLED, 2);
  }

  // ---- rows ----

  private connected(holder: string | null): holder is string {
    return !!holder && this.sql.exec("SELECT 1 FROM connections WHERE familyId = ?", holder).toArray().length > 0;
  }

  private proposal(taskId: string): SourceRow | undefined {
    return this.sql.exec<SourceRow>(
      "SELECT source, groupHash, outcome, outcomeDay, retitled FROM proposal_sources WHERE taskId = ?", taskId,
    ).toArray()[0];
  }

  private add(holder: string, scope: Scope, key: string, outcome: string, day: string, n: number): void {
    if (n > 0) {
      this.sql.exec(
        `INSERT INTO agent_outcomes (holder, day, scope, key, outcome, count) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(holder, day, scope, key, outcome) DO UPDATE SET count = count + excluded.count`,
        holder, day, scope, key, outcome, n,
      );
      return;
    }
    const at = [holder, day, scope, key, outcome];
    const where = "holder = ? AND day = ? AND scope = ? AND key = ? AND outcome = ?";
    this.sql.exec(`UPDATE agent_outcomes SET count = count + ? WHERE ${where}`, n, ...at);
    this.sql.exec(`DELETE FROM agent_outcomes WHERE ${where} AND count <= 0`, ...at);
  }

  private run(holder: string, scope: Scope, key: string, grows: boolean, at: string): void {
    this.sql.exec(
      `INSERT INTO agent_runs (holder, scope, key, run, at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(holder, scope, key) DO UPDATE SET run = CASE WHEN ? THEN run + 1 ELSE 0 END, at = excluded.at`,
      holder, scope, key, grows ? 1 : 0, at, grows ? 1 : 0,
    );
  }
}

/// A proposal counts for its source, and for its group when it names one.
function keysOf(row: SourceRow): string[] {
  return row.groupHash ? [row.source, `${row.source}:${row.groupHash}`] : [row.source];
}
