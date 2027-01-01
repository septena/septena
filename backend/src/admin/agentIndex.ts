import type { Env } from "../env.js";
import {
  AGENT_INDEX_ANY_CLIENT,
  AGENT_INDEX_API_KEY_CLIENT,
  AGENT_INDEX_MIN_CLIENT_COUNT,
  AGENT_INDEX_OTHER_CLIENT,
  AGENT_INDEX_UNKNOWN_CLIENT,
} from "../store/agentIndex.js";
import { AGENT_LOGOS } from "../generated/registries.js";
import { logEvent } from "../util.js";
import { SERIES_DAYS, lastDays } from "./metrics.js";

// Opt-in, content-free agent index reader for the admin Product page
// (ADR 0091 §6, ADR 0043, docs/AGENT_INDEX_SPEC.md §4 & §6).
//
// Reads aggregate counts from Cloudflare D1 `agent_index_days` for the trailing
// 30 UTC days, keeps `agent_client = "any"` separate as the generic assignment
// total, and rolls every per-client row below `minClientCount` (default 100)
// into `"other"` on read. Never queries or exposes user, account, task, or
// device data; swallows D1 read errors so `/admin/product` never breaks.

export const AGENT_INDEX_WINDOW_DAYS = SERIES_DAYS;

export const AGENT_INDEX_QUERY_SQL = `SELECT agent_client, metric, SUM(count) AS total
FROM agent_index_days
WHERE day >= ? AND day <= ?
GROUP BY agent_client, metric`;

export const AGENT_INDEX_ANSWER_BUCKETS = [
  { id: "agent_answer_under_5m", label: "<5m" },
  { id: "agent_answer_5m_to_1h", label: "5m–1h" },
  { id: "agent_answer_1h_to_24h", label: "1h–24h" },
  { id: "agent_answer_1d_to_7d", label: "1d–7d" },
  { id: "agent_answer_over_7d", label: "7d+" },
] as const;

export type AgentIndexAnswerBucketId = (typeof AGENT_INDEX_ANSWER_BUCKETS)[number]["id"];
export type AgentIndexAnswerBuckets = Record<AgentIndexAnswerBucketId, number>;

const ANSWER_BUCKET_IDS: ReadonlySet<string> = new Set(AGENT_INDEX_ANSWER_BUCKETS.map((b) => b.id));
const LOGO_NAMES = new Map<string, string>(AGENT_LOGOS.logos.map((l) => [l.id, l.name]));
const SAFE_CODE_RE = /^[A-Za-z0-9_.-]{1,40}$/;

export interface AgentIndexAggregateRow {
  agent_client: string;
  metric: string;
  total: number;
}

export interface AgentIndexClientRow {
  client: string;
  claimed: number;
  handedOff: number;
  accepted: number;
  sentBack: number;
  /// Sum of per-client event counts (`claimed + handedOff + accepted + sentBack`).
  totalEvents: number;
  /// Total Review answers (`accepted + sentBack`).
  answers: number;
  /// `accepted / (accepted + sentBack)`, or null when there are no answers.
  acceptanceRate: number | null;
  answerBuckets: AgentIndexAnswerBuckets;
  answerBucketTotal: number;
  isOther: boolean;
}

export interface AgentIndexTotals {
  /// Total `agent_assigned` in the window (sentinel `agent_client = "any"`).
  assigned: number;
  claimed: number;
  handedOff: number;
  accepted: number;
  sentBack: number;
  answers: number;
  acceptanceRate: number | null;
  /// Total event counts across assigned and all per-client event metrics.
  totalEvents: number;
  answerBuckets: AgentIndexAnswerBuckets;
  answerBucketTotal: number;
}

export interface AgentIndexView {
  since: string;
  until: string;
  windowDays: number;
  minClientCount: number;
  totals: AgentIndexTotals;
  /// Per-client rows after rolling any client below `minClientCount` into
  /// `"other"`. Named clients come first (highest event count first), with
  /// `"other"` last when non-empty. Sentinel `"any"` never appears here.
  clients: AgentIndexClientRow[];
  /// Count of distinct client slugs below `minClientCount` rolled into `"other"`.
  rolledUpClients: number;
}

export type AgentIndexResult =
  | { state: "unbound" }
  | { state: "off" }
  | { state: "error" }
  | { state: "ok"; view: AgentIndexView };

interface ClientAccumulator {
  claimed: number;
  handedOff: number;
  accepted: number;
  sentBack: number;
  answerBuckets: AgentIndexAnswerBuckets;
}

function emptyBuckets(): AgentIndexAnswerBuckets {
  return {
    agent_answer_under_5m: 0,
    agent_answer_5m_to_1h: 0,
    agent_answer_1h_to_24h: 0,
    agent_answer_1d_to_7d: 0,
    agent_answer_over_7d: 0,
  };
}

function emptyAccumulator(): ClientAccumulator {
  return { claimed: 0, handedOff: 0, accepted: 0, sentBack: 0, answerBuckets: emptyBuckets() };
}

function mergeAccumulator(target: ClientAccumulator, source: ClientAccumulator): void {
  target.claimed += source.claimed;
  target.handedOff += source.handedOff;
  target.accepted += source.accepted;
  target.sentBack += source.sentBack;
  for (const b of AGENT_INDEX_ANSWER_BUCKETS) {
    target.answerBuckets[b.id] += source.answerBuckets[b.id];
  }
}

function sumBuckets(buckets: AgentIndexAnswerBuckets): number {
  let sum = 0;
  for (const b of AGENT_INDEX_ANSWER_BUCKETS) sum += buckets[b.id];
  return sum;
}

function toClientRow(client: string, acc: ClientAccumulator): AgentIndexClientRow {
  const totalEvents = acc.claimed + acc.handedOff + acc.accepted + acc.sentBack;
  const answers = acc.accepted + acc.sentBack;
  return {
    client,
    claimed: acc.claimed,
    handedOff: acc.handedOff,
    accepted: acc.accepted,
    sentBack: acc.sentBack,
    totalEvents,
    answers,
    acceptanceRate: answers === 0 ? null : acc.accepted / answers,
    answerBuckets: { ...acc.answerBuckets },
    answerBucketTotal: sumBuckets(acc.answerBuckets),
    isOther: client === AGENT_INDEX_OTHER_CLIENT,
  };
}

/// Human-readable display label for a normalised `agent_client` slug.
export function agentClientLabel(slug: string): string {
  const logoName = LOGO_NAMES.get(slug);
  if (logoName) return logoName;
  if (slug === AGENT_INDEX_OTHER_CLIENT) return "Other";
  if (slug === AGENT_INDEX_API_KEY_CLIENT) return "Agent key";
  if (slug === AGENT_INDEX_UNKNOWN_CLIENT) return "Unknown";
  return slug;
}

/// Aggregates raw `(agent_client, metric, total)` rows for a window and applies
/// the `minClientCount` roll-up into `"other"`, keeping `"any"` separate.
export function summarizeAgentIndex(
  rows: readonly AgentIndexAggregateRow[],
  opts: { since: string; until: string; windowDays?: number; minClientCount?: number },
): AgentIndexView {
  const windowDays = opts.windowDays ?? AGENT_INDEX_WINDOW_DAYS;
  const minClientCount = opts.minClientCount ?? AGENT_INDEX_MIN_CLIENT_COUNT;

  let assigned = 0;
  const byClient = new Map<string, ClientAccumulator>();

  for (const row of rows) {
    const n = Number(row.total);
    if (!Number.isFinite(n) || n <= 0) continue;

    // Sentinel `"any"` tracks generic task assignments only and never enters
    // per-client rows or rolls into `"other"`.
    if (row.agent_client === AGENT_INDEX_ANY_CLIENT) {
      if (row.metric === "agent_assigned") assigned += n;
      continue;
    }

    if (row.metric === "agent_assigned") {
      assigned += n;
      continue;
    }

    const acc = byClient.get(row.agent_client) ?? emptyAccumulator();
    byClient.set(row.agent_client, acc);

    if (row.metric === "agent_claimed") acc.claimed += n;
    else if (row.metric === "agent_handed_off") acc.handedOff += n;
    else if (row.metric === "agent_accepted") acc.accepted += n;
    else if (row.metric === "agent_sent_back") acc.sentBack += n;
    else if (ANSWER_BUCKET_IDS.has(row.metric)) {
      acc.answerBuckets[row.metric as AgentIndexAnswerBucketId] += n;
    }
  }

  const kept: AgentIndexClientRow[] = [];
  const otherAcc = emptyAccumulator();
  let rolledUpClients = 0;

  for (const [client, acc] of byClient) {
    const eventTotal = acc.claimed + acc.handedOff + acc.accepted + acc.sentBack;
    const bucketTotal = sumBuckets(acc.answerBuckets);
    if (eventTotal === 0 && bucketTotal === 0) continue;

    if (client === AGENT_INDEX_OTHER_CLIENT || eventTotal < minClientCount) {
      mergeAccumulator(otherAcc, acc);
      if (client !== AGENT_INDEX_OTHER_CLIENT) rolledUpClients += 1;
    } else {
      kept.push(toClientRow(client, acc));
    }
  }

  kept.sort((a, b) =>
    b.totalEvents - a.totalEvents
    || b.claimed - a.claimed
    || a.client.localeCompare(b.client),
  );

  const otherRow = toClientRow(AGENT_INDEX_OTHER_CLIENT, otherAcc);
  if (otherRow.totalEvents > 0 || otherRow.answerBucketTotal > 0) {
    kept.push(otherRow);
  }

  const totalAcc = emptyAccumulator();
  for (const c of kept) {
    totalAcc.claimed += c.claimed;
    totalAcc.handedOff += c.handedOff;
    totalAcc.accepted += c.accepted;
    totalAcc.sentBack += c.sentBack;
    for (const b of AGENT_INDEX_ANSWER_BUCKETS) {
      totalAcc.answerBuckets[b.id] += c.answerBuckets[b.id];
    }
  }

  const answers = totalAcc.accepted + totalAcc.sentBack;
  const totals: AgentIndexTotals = {
    assigned,
    claimed: totalAcc.claimed,
    handedOff: totalAcc.handedOff,
    accepted: totalAcc.accepted,
    sentBack: totalAcc.sentBack,
    answers,
    acceptanceRate: answers === 0 ? null : totalAcc.accepted / answers,
    totalEvents: assigned + totalAcc.claimed + totalAcc.handedOff + totalAcc.accepted + totalAcc.sentBack,
    answerBuckets: totalAcc.answerBuckets,
    answerBucketTotal: sumBuckets(totalAcc.answerBuckets),
  };

  return {
    since: opts.since,
    until: opts.until,
    windowDays,
    minClientCount,
    totals,
    clients: kept,
    rolledUpClients,
  };
}

function errorCodeOf(err: unknown): string {
  if (err && typeof err === "object") {
    const rec = err as { code?: unknown; name?: unknown };
    if (typeof rec.code === "string" && SAFE_CODE_RE.test(rec.code)) return rec.code;
    if (typeof rec.name === "string" && SAFE_CODE_RE.test(rec.name)) return rec.name;
  }
  return "d1_error";
}

/// Loads the trailing 30-day agent index counts from `env.AGENT_INDEX`.
/// Returns an explicit status when unbound, paused, or unreachable.
export async function agentIndexView(
  env: Pick<Env, "AGENT_INDEX" | "AGENT_INDEX_COLLECT">,
  now = Date.now(),
  opts?: { windowDays?: number; minClientCount?: number },
): Promise<AgentIndexResult> {
  if (!env.AGENT_INDEX) return { state: "unbound" };
  if (env.AGENT_INDEX_COLLECT !== "true") return { state: "off" };

  const windowDays = opts?.windowDays ?? AGENT_INDEX_WINDOW_DAYS;
  const days = lastDays(windowDays, now);
  const since = days[0];
  const until = days[days.length - 1];

  try {
    const res = await env.AGENT_INDEX
      .prepare(AGENT_INDEX_QUERY_SQL)
      .bind(since, until)
      .all<AgentIndexAggregateRow>();
    const rows = Array.isArray(res.results) ? res.results : [];
    return {
      state: "ok",
      view: summarizeAgentIndex(rows, { since, until, windowDays, minClientCount: opts?.minClientCount }),
    };
  } catch (err) {
    logEvent("agent_index_read_failed", { code: errorCodeOf(err) });
    return { state: "error" };
  }
}
