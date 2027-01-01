// Agent run log (docs/TASK_FACTORY_SPEC.md §9, issue #1914): records every
// wake attempt and agent run for a task, with zero task content.
//
// Lifecycle per task and wake event:
//   - `starting`: wake event entered the webhook outbox.
//   - `started`: an agent claimed the task (an unprompted claim creates a run
//     in `started`; a later claim turns a `failed` start into `started`).
//   - `finished`: the agent released the claim, asked a question, or handed off.
//   - `failed`: every webhook for the event failed for the last time or is off,
//     or no agent claimed the task within 30 minutes after a delivery.
//
// An account with no webhooks gets no `failed` run: polling agents have no
// promised start time. Runs are deleted with their task, with the account,
// and after 90 days. Sync sends the newest 20 per task when `agentRuns=1`.

import { randomId } from "../util.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/// Default timeout after a webhook delivery before an unclaimed run fails.
export const AGENT_RUN_CLAIM_TIMEOUT_MS = 30 * 60 * 1000;
export const AGENT_RUN_RETENTION_MS = 90 * DAY_MS;
export const AGENT_RUN_MAX_PER_TASK = 20;

export type AgentRunState = "starting" | "started" | "finished" | "failed";
export type AgentRunFailureReason = "webhook_failed" | "webhook_disabled" | "claim_timeout";

/// Wire shape sent on `GET /v1/sync/pull?agentRuns=1` and retry responses.
export interface AgentRun {
  id: string;
  taskId: string;
  causeRev: number | null;
  agentName: string | null;
  state: AgentRunState;
  reason: AgentRunFailureReason | null;
  httpStatus: number | null;
  startedAt: string;
  endedAt: string | null;
}

export type StoredAgentRunRow = {
  id: string;
  taskId: string;
  causeRev: number | null;
  causeKind: string | null;
  agentName: string | null;
  state: AgentRunState;
  reason: AgentRunFailureReason | null;
  httpStatus: number | null;
  startedAt: string;
  endedAt: string | null;
  deliveredAt: number | null;
  deliveredCount: number;
  failedCount: number;
  expectedWebhooks: number;
  retriedByRunId: string | null;
  createdAtMs: number;
};

function toPublic(row: Pick<StoredAgentRunRow, "id" | "taskId" | "causeRev" | "agentName" | "state" | "reason" | "httpStatus" | "startedAt" | "endedAt">): AgentRun {
  return {
    id: row.id,
    taskId: row.taskId,
    causeRev: row.causeRev ?? null,
    agentName: row.agentName ?? null,
    state: row.state,
    reason: row.reason ?? null,
    httpStatus: row.httpStatus ?? null,
    startedAt: row.startedAt,
    endedAt: row.endedAt ?? null,
  };
}

export class AgentRunLog {
  private sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  migrate(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS agent_run_log (
        id TEXT PRIMARY KEY,
        taskId TEXT NOT NULL,
        causeRev INTEGER,
        causeKind TEXT,
        agentName TEXT,
        state TEXT NOT NULL,
        reason TEXT,
        httpStatus INTEGER,
        startedAt TEXT NOT NULL,
        endedAt TEXT,
        deliveredAt INTEGER,
        deliveredCount INTEGER NOT NULL DEFAULT 0,
        failedCount INTEGER NOT NULL DEFAULT 0,
        expectedWebhooks INTEGER NOT NULL DEFAULT 0,
        retriedByRunId TEXT,
        createdAtMs INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS agent_run_log_task ON agent_run_log(taskId, createdAtMs DESC, id DESC);
      CREATE INDEX IF NOT EXISTS agent_run_log_state ON agent_run_log(state, deliveredAt);
    `);
  }

  /// Creates a `starting` run for a wake event entering the outbox.
  startWake(
    taskId: string,
    causeRev: number | null,
    causeKind: string | null,
    expectedWebhooks: number,
    nowMs: number,
  ): AgentRun {
    const id = `run_${randomId(12)}`;
    const startedAt = new Date(nowMs).toISOString();
    this.sql.exec(
      `INSERT INTO agent_run_log
        (id, taskId, causeRev, causeKind, agentName, state, reason, httpStatus, startedAt, endedAt, deliveredAt, deliveredCount, failedCount, expectedWebhooks, retriedByRunId, createdAtMs)
       VALUES (?, ?, ?, ?, NULL, 'starting', NULL, NULL, ?, NULL, NULL, 0, 0, ?, NULL, ?)`,
      id, taskId, causeRev, causeKind, startedAt, expectedWebhooks, nowMs,
    );
    return {
      id,
      taskId,
      causeRev,
      agentName: null,
      state: "starting",
      reason: null,
      httpStatus: null,
      startedAt,
      endedAt: null,
    };
  }

  /// Creates a `failed` run immediately (e.g. every registered webhook is off).
  failWake(
    taskId: string,
    causeRev: number | null,
    causeKind: string | null,
    reason: AgentRunFailureReason,
    httpStatus: number | null,
    nowMs: number,
  ): AgentRun {
    const id = `run_${randomId(12)}`;
    const at = new Date(nowMs).toISOString();
    this.sql.exec(
      `INSERT INTO agent_run_log
        (id, taskId, causeRev, causeKind, agentName, state, reason, httpStatus, startedAt, endedAt, deliveredAt, deliveredCount, failedCount, expectedWebhooks, retriedByRunId, createdAtMs)
       VALUES (?, ?, ?, ?, NULL, 'failed', ?, ?, ?, ?, NULL, 0, 0, 0, NULL, ?)`,
      id, taskId, causeRev, causeKind, reason, httpStatus, at, at, nowMs,
    );
    return {
      id,
      taskId,
      causeRev,
      agentName: null,
      state: "failed",
      reason,
      httpStatus,
      startedAt: at,
      endedAt: at,
    };
  }

  /// Records a successful webhook delivery for `runId`. Returns true when the
  /// run is still `starting` and should have a claim-timeout alarm scheduled.
  recordDeliveryOk(runId: string, nowMs: number): boolean {
    const row = this.sql.exec<{ state: AgentRunState; deliveredAt: number | null }>(
      "SELECT state, deliveredAt FROM agent_run_log WHERE id = ?",
      runId,
    ).toArray()[0];
    if (!row || row.state !== "starting") return false;
    this.sql.exec(
      "UPDATE agent_run_log SET deliveredCount = deliveredCount + 1, deliveredAt = COALESCE(deliveredAt, ?) WHERE id = ?",
      nowMs, runId,
    );
    return true;
  }

  /// Records a terminal webhook failure or disabled/deleted webhook for `runId`.
  /// Transitions the run to `failed` once every outbox entry for `runId` has
  /// finished with zero successful deliveries. Returns true when state changed.
  recordDeliveryFailed(
    runId: string,
    httpStatus: number | null,
    reason: "webhook_failed" | "webhook_disabled",
    nowMs: number,
  ): boolean {
    const row = this.sql.exec<{
      state: AgentRunState;
      deliveredCount: number;
      reason: AgentRunFailureReason | null;
      httpStatus: number | null;
    }>(
      "SELECT state, deliveredCount, reason, httpStatus FROM agent_run_log WHERE id = ?",
      runId,
    ).toArray()[0];
    if (!row || row.state !== "starting") return false;

    // Prefer `webhook_failed` over `webhook_disabled` when one hook failed with
    // a delivery/HTTP error and another was off.
    const nextReason: AgentRunFailureReason =
      row.reason === "webhook_failed" || reason === "webhook_failed"
        ? "webhook_failed"
        : "webhook_disabled";
    const nextStatus = httpStatus !== null && httpStatus > 0 ? httpStatus : row.httpStatus;

    this.sql.exec(
      "UPDATE agent_run_log SET failedCount = failedCount + 1, reason = ?, httpStatus = ? WHERE id = ?",
      nextReason, nextStatus, runId,
    );

    if (row.deliveredCount > 0) return false;
    const remaining = this.sql.exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM agent_webhook_outbox WHERE runId = ?",
      runId,
    ).one().n;
    if (remaining > 0) return false;

    const endedAt = new Date(nowMs).toISOString();
    this.sql.exec(
      "UPDATE agent_run_log SET state = 'failed', reason = ?, httpStatus = ?, endedAt = ? WHERE id = ? AND state = 'starting'",
      nextReason, nextStatus, endedAt, runId,
    );
    return true;
  }

  /// Transitions `starting` runs whose webhook delivery went unclaimed for
  /// `timeoutMs` (default 30 minutes) to `failed` (`claim_timeout`). Skips
  /// while agents are paused, and ignores closed/deleted/stopped tasks.
  expireUnclaimed(nowMs: number, timeoutMs = AGENT_RUN_CLAIM_TIMEOUT_MS, agentsPaused = false): boolean {
    if (agentsPaused) return false;
    const cutoff = nowMs - timeoutMs;
    const due = this.sql.exec<{ id: string }>(
      `SELECT r.id
       FROM agent_run_log r
       JOIN tasks t ON t.id = r.taskId
       LEFT JOIN convos c ON c.id = r.taskId AND c.deletedAt IS NULL
       WHERE r.state = 'starting'
         AND r.deliveredAt IS NOT NULL
         AND r.deliveredAt <= ?
         AND t.deletedAt IS NULL
         AND t.status = 'open'
         AND c.stoppedAt IS NULL`,
      cutoff,
    ).toArray();
    if (due.length === 0) return false;
    const endedAt = new Date(nowMs).toISOString();
    for (const { id } of due) {
      this.sql.exec(
        "UPDATE agent_run_log SET state = 'failed', reason = 'claim_timeout', httpStatus = NULL, endedAt = ?, deliveredAt = NULL WHERE id = ? AND state = 'starting'",
        endedAt, id,
      );
    }
    return true;
  }

  /// Next epoch ms when a delivered `starting` run will time out, or null.
  nextClaimTimeoutAt(timeoutMs = AGENT_RUN_CLAIM_TIMEOUT_MS): number | null {
    const row = this.sql.exec<{ nextAt: number | null }>(
      `SELECT MIN(r.deliveredAt) AS nextAt
       FROM agent_run_log r
       JOIN tasks t ON t.id = r.taskId
       LEFT JOIN convos c ON c.id = r.taskId AND c.deletedAt IS NULL
       WHERE r.state = 'starting'
         AND r.deliveredAt IS NOT NULL
         AND t.deletedAt IS NULL
         AND t.status = 'open'
         AND c.stoppedAt IS NULL`,
    ).one();
    return row.nextAt !== null ? row.nextAt + timeoutMs : null;
  }

  /// Records a fresh agent claim on `taskId`. Transitions the newest `starting`
  /// or `failed` run to `started` (so a late claim clears a failed start);
  /// otherwise creates a new run directly in `started`.
  recordClaim(taskId: string, agentName: string | null, nowMs: number): AgentRun {
    const nowIso = new Date(nowMs).toISOString();
    const newest = this.sql.exec<StoredAgentRunRow>(
      "SELECT * FROM agent_run_log WHERE taskId = ? ORDER BY createdAtMs DESC, rowid DESC LIMIT 1",
      taskId,
    ).toArray()[0];

    if (newest && (newest.state === "starting" || newest.state === "failed")) {
      this.sql.exec(
        `UPDATE agent_run_log
         SET state = 'started', agentName = COALESCE(?, agentName), reason = NULL, httpStatus = NULL, endedAt = NULL, deliveredAt = NULL
         WHERE id = ?`,
        agentName, newest.id,
      );
      // Clear any older unclaimed `starting` timers on the same task so they
      // cannot fire a stale claim_timeout after the agent is already working.
      this.sql.exec(
        "UPDATE agent_run_log SET deliveredAt = NULL WHERE taskId = ? AND id != ? AND state = 'starting'",
        taskId, newest.id,
      );
      return toPublic({
        ...newest,
        state: "started",
        agentName: agentName ?? newest.agentName,
        reason: null,
        httpStatus: null,
        endedAt: null,
      });
    }

    // Clear any older unclaimed `starting` timers on this task.
    this.sql.exec(
      "UPDATE agent_run_log SET deliveredAt = NULL WHERE taskId = ? AND state = 'starting'",
      taskId,
    );
    const id = `run_${randomId(12)}`;
    this.sql.exec(
      `INSERT INTO agent_run_log
        (id, taskId, causeRev, causeKind, agentName, state, reason, httpStatus, startedAt, endedAt, deliveredAt, deliveredCount, failedCount, expectedWebhooks, retriedByRunId, createdAtMs)
       VALUES (?, ?, NULL, NULL, ?, 'started', NULL, NULL, ?, NULL, NULL, 0, 0, 0, NULL, ?)`,
      id, taskId, agentName, nowIso, nowMs,
    );
    return {
      id,
      taskId,
      causeRev: null,
      agentName,
      state: "started",
      reason: null,
      httpStatus: null,
      startedAt: nowIso,
      endedAt: null,
    };
  }

  /// Marks the active run on `taskId` as `finished` (on release, question, or
  /// hand-off).
  recordFinished(taskId: string, agentName: string | null, nowMs: number): boolean {
    const active = this.sql.exec<{ id: string }>(
      `SELECT id FROM agent_run_log
       WHERE taskId = ? AND state IN ('started', 'starting')
       ORDER BY CASE WHEN state = 'started' THEN 0 ELSE 1 END, createdAtMs DESC, rowid DESC
       LIMIT 1`,
      taskId,
    ).toArray()[0];
    if (!active) return false;
    const endedAt = new Date(nowMs).toISOString();
    this.sql.exec(
      "UPDATE agent_run_log SET state = 'finished', agentName = COALESCE(agentName, ?), endedAt = ?, deliveredAt = NULL WHERE id = ?",
      agentName, endedAt, active.id,
    );
    return true;
  }

  get(taskId: string, runId: string): StoredAgentRunRow | null {
    return this.sql.exec<StoredAgentRunRow>(
      "SELECT * FROM agent_run_log WHERE taskId = ? AND id = ?",
      taskId, runId,
    ).toArray()[0] ?? null;
  }

  getPublic(taskId: string, runId: string): AgentRun | null {
    const row = this.get(taskId, runId);
    return row ? toPublic(row) : null;
  }

  linkRetry(oldRunId: string, newRunId: string): void {
    this.sql.exec(
      "UPDATE agent_run_log SET retriedByRunId = ? WHERE id = ?",
      newRunId, oldRunId,
    );
  }

  deleteForTask(taskId: string): void {
    this.sql.exec("DELETE FROM agent_run_log WHERE taskId = ?", taskId);
  }

  purge(nowMs: number): void {
    const cutoff = nowMs - AGENT_RUN_RETENTION_MS;
    this.sql.exec("DELETE FROM agent_run_log WHERE createdAtMs < ?", cutoff);
    this.sql.exec("DELETE FROM agent_run_log WHERE taskId NOT IN (SELECT id FROM tasks WHERE deletedAt IS NULL)");
  }

  /// Newest 20 runs per live task, within the 90-day retention window, newest
  /// first within each task.
  list(nowMs: number): AgentRun[] {
    const cutoff = nowMs - AGENT_RUN_RETENTION_MS;
    const rows = this.sql.exec<StoredAgentRunRow>(
      `SELECT id, taskId, causeRev, agentName, state, reason, httpStatus, startedAt, endedAt
       FROM (
         SELECT r.id, r.taskId, r.causeRev, r.agentName, r.state, r.reason, r.httpStatus, r.startedAt, r.endedAt,
                r.createdAtMs, r.rowid AS _rid,
                ROW_NUMBER() OVER (PARTITION BY r.taskId ORDER BY r.createdAtMs DESC, r.rowid DESC) AS rn
         FROM agent_run_log r
         JOIN tasks t ON t.id = r.taskId
         WHERE t.deletedAt IS NULL AND r.createdAtMs >= ?
       )
       WHERE rn <= ?
       ORDER BY taskId ASC, createdAtMs DESC, _rid DESC`,
      cutoff, AGENT_RUN_MAX_PER_TASK,
    ).toArray();
    return rows.map(toPublic);
  }

  /// Open, non-stopped tasks whose newest run is `failed` (within 90 days),
  /// newest failure first. Used by Watch `readDecisions`.
  activeFailedStarts(nowMs: number): Map<string, AgentRun> {
    const cutoff = nowMs - AGENT_RUN_RETENTION_MS;
    const rows = this.sql.exec<StoredAgentRunRow>(
      `SELECT id, taskId, causeRev, agentName, state, reason, httpStatus, startedAt, endedAt
       FROM (
         SELECT r.id, r.taskId, r.causeRev, r.agentName, r.state, r.reason, r.httpStatus, r.startedAt, r.endedAt,
                r.createdAtMs, r.rowid AS _rid,
                ROW_NUMBER() OVER (PARTITION BY r.taskId ORDER BY r.createdAtMs DESC, r.rowid DESC) AS rn
         FROM agent_run_log r
         JOIN tasks t ON t.id = r.taskId
         LEFT JOIN convos c ON c.id = r.taskId AND c.deletedAt IS NULL
         WHERE t.deletedAt IS NULL
           AND t.status = 'open'
           AND (t.kind IS NULL OR t.kind != 'heading')
           AND c.stoppedAt IS NULL
           AND (c.endState IS NULL OR c.endState = 'open')
           AND (c.assignee IS NULL OR c.assignee = 'claude' OR c.agentWorkAt IS NOT NULL)
           AND r.createdAtMs >= ?
       )
       WHERE rn = 1 AND state = 'failed'
       ORDER BY createdAtMs DESC, _rid DESC`,
      cutoff,
    ).toArray();
    const out = new Map<string, AgentRun>();
    for (const r of rows) out.set(r.taskId, toPublic(r));
    return out;
  }
}
