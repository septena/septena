// Opt-in, content-free agent index (ADR 0091 §6, docs/AGENT_INDEX_SPEC.md).
//
// Writes daily aggregate counts into Cloudflare D1 `agent_index_days`:
//   (day, metric, agent_client, count)
// No user, account, task, or device identifier ever enters D1 or the error
// log written here. Every write is non-blocking (scheduled via ctx.waitUntil
// after the TaskStore SQLite transaction commits) and gated on:
//   1. env.AGENT_INDEX bound
//   2. env.AGENT_INDEX_COLLECT === "true"
//   3. synced setting agentIndexOptIn === true
//   4. account not in the admin exclusion set

import type { Env } from "../env.js";
import { excludedAccountIds } from "../admin/accounts.js";
import { AGENT_INDEX_CATALOG, AGENT_LOGOS } from "../generated/registries.js";
import { AGENT_KEY_CLIENT } from "./sessions.js";
import { logEvent } from "../util.js";

export type AgentIndexMetric = (typeof AGENT_INDEX_CATALOG.metrics)[number]["id"];

export const AGENT_INDEX_METRICS: ReadonlySet<string> = new Set(
  AGENT_INDEX_CATALOG.metrics.map((m) => m.id),
);

export const AGENT_INDEX_ANY_CLIENT: string = AGENT_INDEX_CATALOG.rules.anyClient;
export const AGENT_INDEX_API_KEY_CLIENT: string = AGENT_INDEX_CATALOG.rules.apiKeyFallbackClient;
export const AGENT_INDEX_UNKNOWN_CLIENT: string = AGENT_INDEX_CATALOG.rules.unknownClient;
export const AGENT_INDEX_OTHER_CLIENT: string = AGENT_INDEX_CATALOG.rules.otherClient;
export const AGENT_INDEX_MIN_CLIENT_COUNT: number = AGENT_INDEX_CATALOG.rules.minClientCount;
export const AGENT_INDEX_MAX_CLIENT_SLUG_LENGTH: number = AGENT_INDEX_CATALOG.rules.maxClientSlugLength;

/// Exact column set permitted on D1 table `agent_index_days` (spec §5.2).
export const AGENT_INDEX_ALLOWED_COLUMNS: ReadonlySet<string> = new Set([
  "day",
  "metric",
  "agent_client",
  "count",
]);

export function assertAgentIndexSchemaColumns(columns: readonly string[]): void {
  const extra = columns.filter((c) => !AGENT_INDEX_ALLOWED_COLUMNS.has(c));
  if (extra.length > 0) {
    throw new Error(`agent_index_days contains disallowed columns: ${extra.join(", ")}`);
  }
  const missing = [...AGENT_INDEX_ALLOWED_COLUMNS].filter((c) => !columns.includes(c));
  if (missing.length > 0) {
    throw new Error(`agent_index_days is missing required columns: ${missing.join(", ")}`);
  }
}

export const AGENT_INDEX_UPSERT_SQL = `INSERT INTO agent_index_days (day, metric, agent_client, count)
VALUES (?, ?, ?, 1)
ON CONFLICT (day, metric, agent_client)
DO UPDATE SET count = count + excluded.count`;

export type AgentClientConnection = {
  clientId: string | null;
  clientName: string | null;
  label: string | null;
};

export interface AgentClientSource {
  connection?: AgentClientConnection | null;
  actor?: string | null;
}

export interface AgentIndexIncrement {
  day: string;
  metric: AgentIndexMetric;
  agentClient: string;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/g;
const SAFE_CODE_RE = /^[A-Za-z0-9_.-]{1,40}$/;

interface AnswerBucket {
  readonly id: AgentIndexMetric;
  readonly minSeconds: number;
  readonly maxSeconds: number | null;
}

const ANSWER_BUCKETS: readonly AnswerBucket[] = AGENT_INDEX_CATALOG.metrics.filter(
  (m): m is typeof m & { kind: "answer_bucket"; minSeconds: number; maxSeconds: number | null } =>
    m.kind === "answer_bucket",
);

function cleanRawClient(raw: string | null | undefined): string {
  return (raw ?? "").replace(CONTROL_CHARS_RE, "").trim().toLowerCase();
}

function matchCanonicalLogo(cleaned: string): string | null {
  if (!cleaned) return null;
  const hit = AGENT_LOGOS.logos.find((logo) => logo.match.some((term) => cleaned.includes(term)));
  return hit ? hit.id : null;
}

function slugifyOAuthClient(cleaned: string): string {
  const slug = cleaned
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, AGENT_INDEX_MAX_CLIENT_SLUG_LENGTH)
    .replace(/-+$/g, "");
  return slug || AGENT_INDEX_UNKNOWN_CLIENT;
}

function extractActorName(actor: string | null | undefined): string {
  if (!actor || !actor.startsWith("mcp:")) return "";
  const rest = actor.slice(4);
  const atIdx = rest.indexOf("@");
  return (atIdx >= 0 ? rest.slice(0, atIdx) : rest).trim();
}

/// Normalises an agent connection or fallback actor to a safe, low-cardinality
/// client slug (spec §4.3):
/// - OAuth MCP connection (`clientId !== AGENT_KEY_CLIENT`): reads
///   `connections.clientName` (never user-typed `connections.label`), matches
///   `registry/icons.json` `agentLogos`, else slugifies (max 40 chars, fallback
///   `"unknown"`).
/// - Agent API key (`clientId === AGENT_KEY_CLIENT`) or disconnected actor
///   fallback: matches `agentLogos`, else collapses to `"agent-key"`.
export function normalizeAgentClient(source: AgentClientSource): string {
  const conn = source.connection;
  if (conn && conn.clientId !== AGENT_KEY_CLIENT) {
    const cleaned = cleanRawClient(conn.clientName);
    return matchCanonicalLogo(cleaned) ?? slugifyOAuthClient(cleaned);
  }
  const raw = conn ? conn.label : extractActorName(source.actor);
  const cleaned = cleanRawClient(raw);
  return matchCanonicalLogo(cleaned) ?? AGENT_INDEX_API_KEY_CLIENT;
}

/// Classifies elapsed time `answeredAt - handedOffAt` into one of the five
/// fixed answer-time bucket metrics (spec §3.2). Returns null when `handedOffAt`
/// is missing, unparseable, or after `answeredAt`.
export function answerTimeBucket(
  handedOffAt: string | null | undefined,
  answeredAt: string,
): AgentIndexMetric | null {
  if (!handedOffAt) return null;
  const startMs = Date.parse(handedOffAt);
  const endMs = Date.parse(answeredAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null;
  const elapsedSeconds = (endMs - startMs) / 1000;
  for (const bucket of ANSWER_BUCKETS) {
    if (elapsedSeconds >= bucket.minSeconds && (bucket.maxSeconds === null || elapsedSeconds < bucket.maxSeconds)) {
      return bucket.id;
    }
  }
  return null;
}

type StoreIdLike = {
  name?: string;
  toString?: () => string;
  equals?: (other: DurableObjectId) => boolean;
};

/// True when this TaskStore belongs to an account excluded from counts
/// (`ADMIN_EXCLUDED_ACCOUNTS`, `REVIEWER_ACCOUNT_ID`, `u_store-reviewer-demo-account`).
export function isExcludedAgentIndexStore(
  ctx: { id?: StoreIdLike },
  env: Pick<Env, "ADMIN_EXCLUDED_ACCOUNTS" | "REVIEWER_ACCOUNT_ID"> & {
    TASK_STORE?: Pick<DurableObjectNamespace<never>, "idFromName">;
  },
): boolean {
  const excluded = excludedAccountIds(env);
  if (excluded.size === 0 || !ctx.id) return false;
  if (typeof ctx.id.name === "string" && excluded.has(ctx.id.name)) return true;
  if (env.TASK_STORE && typeof env.TASK_STORE.idFromName === "function") {
    const selfStr = typeof ctx.id.toString === "function" ? ctx.id.toString() : null;
    for (const userId of excluded) {
      const target = env.TASK_STORE.idFromName(userId);
      if (typeof ctx.id.equals === "function") {
        if (ctx.id.equals(target)) return true;
      } else if (selfStr && target.toString() === selfStr) {
        return true;
      }
    }
  }
  return false;
}

function errorCodeOf(err: unknown): string {
  if (err && typeof err === "object") {
    const rec = err as { code?: unknown; name?: unknown };
    if (typeof rec.code === "string" && SAFE_CODE_RE.test(rec.code)) return rec.code;
    if (typeof rec.name === "string" && SAFE_CODE_RE.test(rec.name)) return rec.name;
  }
  return "d1_error";
}

/// Writes one or more daily counter increments to D1. Swallows all errors and
/// logs only a content-free `agent_index_write_failed` event with an error code.
export async function writeAgentIndexIncrements(
  db: D1Database,
  increments: readonly AgentIndexIncrement[],
): Promise<void> {
  const valid = increments.filter(
    (inc) =>
      DAY_RE.test(inc.day)
      && AGENT_INDEX_METRICS.has(inc.metric)
      && inc.agentClient.length > 0
      && inc.agentClient.length <= AGENT_INDEX_MAX_CLIENT_SLUG_LENGTH,
  );
  if (valid.length === 0) return;
  try {
    const stmts = valid.map((inc) =>
      db.prepare(AGENT_INDEX_UPSERT_SQL).bind(inc.day, inc.metric, inc.agentClient),
    );
    if (stmts.length > 1 && typeof db.batch === "function") {
      await db.batch(stmts);
    } else {
      for (const stmt of stmts) await stmt.run();
    }
  } catch (err) {
    logEvent("agent_index_write_failed", { code: errorCodeOf(err) });
  }
}
