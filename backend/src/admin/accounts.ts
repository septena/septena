import type { Env } from "../env.js";
import { logEvent } from "../util.js";
import { isRowActive, type PaidPlanId } from "../entitlement/entitlement.js";
import { storeFor } from "../api/session.js";
import { identityDirectoryFor } from "../store/identityDirectory.js";
import { USER_ID_RE, accountStoreFor, type AccountIndexRow } from "../store/AccountStore.js";
import type { AccountSummary } from "../store/TaskStore.js";
import { PLAN_LIMITS } from "../generated/registries.js";
import { PAID_SOURCES, isCustomerRow, lastSeen } from "../store/funnel.js";
import { STORE_REVIEWER_ACCOUNT_ID } from "../api/storeReviewer.js";

// The account index behind the admin page (ADR 0043). Each account is its own
// Durable Object, so the page never opens them all: an hourly cron refreshes
// the summaries that are older than REFRESH_AFTER_MS.

export const REFRESH_AFTER_MS = 20 * 60 * 60 * 1000;
export const SWEEP_MIN_BATCH = 400;
export const SWEEP_MAX_BATCH = 900;
export const SWEEP_CRON_RUNS_PER_HOUR = 6;
export const SWEEP_LIMIT = SWEEP_MIN_BATCH;
const PARALLEL = 20;

/// Scales the per-tick sweep batch so all accounts refresh within `windowMs`
/// across `runsPerHour` ticks/hour, bounded within [SWEEP_MIN_BATCH, SWEEP_MAX_BATCH].
export function sweepBatchSize(
  accountCount: number,
  windowMs = REFRESH_AFTER_MS,
  runsPerHour = SWEEP_CRON_RUNS_PER_HOUR,
): number {
  const runsInWindow = Math.max(1, Math.floor((windowMs / (60 * 60 * 1000)) * runsPerHour));
  const needed = Math.ceil(Math.max(0, accountCount) / runsInWindow);
  return Math.min(SWEEP_MAX_BATCH, Math.max(SWEEP_MIN_BATCH, needed));
}

/// Accounts that last signed in before the identity table existed (#168): the
/// trial marker and the purchase-token index both name them.
async function knownUserIds(env: Env): Promise<string[]> {
  const ids = new Set<string>();
  for (const prefix of ["trial-used:", "ent-aat:"]) {
    let cursor: string | undefined;
    do {
      const page = await env.TOKENS.list({ prefix, cursor });
      for (const { name } of page.keys) {
        const id = prefix === "trial-used:" ? name.slice(prefix.length) : await env.TOKENS.get(name);
        if (id) ids.add(id);
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
  }
  return [...ids];
}

/// The account's verified address: its email-code identity first, else the
/// address its last provider sign-in gave, else null. The lifecycle mails go
/// to it, and the admin accounts table shows it (ADR 0043, amended 2026-12-14).
export async function accountEmail(env: Env, userId: string): Promise<string | null> {
  const rows = (await identityDirectoryFor(env)?.listIdentitiesForUser(userId)) ?? [];
  return rows.find((r) => r.provider === "email")?.subject ?? (await storeFor(env, userId).mailAddress());
}

/// The summary the index keeps: the account's own counts plus its address.
async function indexSummary(env: Env, userId: string): Promise<AccountSummary | null> {
  const summary = (await storeFor(env, userId).accountSummary()) as AccountSummary | null;
  if (!summary) return null;
  const email = await accountEmail(env, userId).catch(() => null);
  return { ...summary, email };
}

export async function refreshAccounts(env: Env, userIds: string[], now = Date.now()): Promise<void> {
  const accounts = accountStoreFor(env);
  if (!accounts) return;
  for (let i = 0; i < userIds.length; i += PARALLEL) {
    const batch = userIds.slice(i, i + PARALLEL);
    const results = await Promise.allSettled(batch.map((id) => indexSummary(env, id)));
    const rows: { userId: string; summary: AccountSummary | null }[] = [];
    results.forEach((r, n) => {
      if (r.status === "fulfilled") rows.push({ userId: batch[n], summary: r.value as AccountSummary | null });
      else logEvent("account_summary_failed", { userId: batch[n], error: String(r.reason) });
    });
    await accounts.saveSummaries(rows, now, [...excludedAccountIds(env)]);
  }
}

/// Refreshes the stalest summaries. Returns how many accounts it read.
export async function sweepAccounts(env: Env, olderThanMs = REFRESH_AFTER_MS, now = Date.now()): Promise<number> {
  const accounts = accountStoreFor(env);
  if (!accounts) return 0;
  if (await accounts.needsSeed()) await accounts.seedAccounts(await knownUserIds(env));
  const startedAt = Date.now();
  const total = await accounts.accountCount();
  const limit = sweepBatchSize(total, olderThanMs);
  const ids = await accounts.accountsToRefresh(now - olderThanMs, limit);
  await refreshAccounts(env, ids, now);
  // The lag signal (ADR 0074 S6). `saturated`: the batch is full at the
  // largest size, so the sweep may fall behind. No event for 30 minutes means
  // the cron does not run.
  logEvent("account_sweep", {
    accounts: ids.length,
    total,
    limit,
    durationMs: Date.now() - startedAt,
    finishedAt: new Date().toISOString(),
    saturated: limit >= SWEEP_MAX_BATCH && ids.length >= limit,
  });
  return ids.length;
}

// ---- accounts left out of the counts ----

/// The account ids in ADMIN_EXCLUDED_ACCOUNTS (mz's own account). Only well
/// formed ids count; anything else in the value is ignored.
/// The accounts left out of every count: the ones in ADMIN_EXCLUDED_ACCOUNTS
/// (mz's own) and the directory reviewer demo account (REVIEWER_ACCOUNT_ID,
/// ADR 0055) and the store reviewer demo account (a fixed id, ADR 0055), whose
/// seeded tasks and reviewer activity are not real use.
export function excludedAccountIds(env: Pick<Env, "ADMIN_EXCLUDED_ACCOUNTS" | "REVIEWER_ACCOUNT_ID" | "SMOKE_ACCOUNT_ID">): Set<string> {
  const ids = [...(env.ADMIN_EXCLUDED_ACCOUNTS ?? "").split(","), env.REVIEWER_ACCOUNT_ID ?? "", env.SMOKE_ACCOUNT_ID ?? "", STORE_REVIEWER_ACCOUNT_ID];
  return new Set(ids.map((s) => s.trim()).filter((s) => USER_ID_RE.test(s)));
}

/// The one filter of the admin numbers. `counted` feeds every count, series,
/// cohort, mix and daily snapshot; `all` is only for the accounts table, which
/// still lists an excluded account (its plan can still be given) and marks it.
export function splitAccounts(env: Pick<Env, "ADMIN_EXCLUDED_ACCOUNTS" | "REVIEWER_ACCOUNT_ID" | "SMOKE_ACCOUNT_ID">, rows: AccountIndexRow[]) {
  const excluded = excludedAccountIds(env);
  return { all: rows, counted: rows.filter((r) => !excluded.has(r.userId)), excluded };
}

// ---- what the page says about an account ----

/// The grant row the admin page writes: one per account.
export const ADMIN_GRANT_ID = "grant:admin";

export type PlanWord = "paid" | "granted" | "trial" | "lapsed" | "trial over" | "free";

export interface PlanView {
  word: PlanWord;
  /// The plan the account is on now; null on the free account.
  plan: PaidPlanId | null;
  /// mz gave this account a plan on the admin page.
  adminGrant: boolean;
  /// When the active row ends; null = no end or nothing active.
  until: number | null;
  period: "year" | "month" | null;
  hadTrial: boolean;
  customer: boolean;
}

export function planView(summary: AccountSummary | null, now = Date.now()): PlanView {
  const rows = summary?.entitlements ?? [];
  const active = rows.filter((r) => isRowActive({ ...r, originalTransactionId: null, note: null, updatedAt: r.signedAt }, now));
  const pick = (test: (r: (typeof rows)[number]) => boolean) => active.filter(test);
  const paid = pick((r) => PAID_SOURCES.has(r.source));
  const granted = pick((r) => r.source === "grant");
  const trial = pick((r) => r.source === "trial");
  const pro = pick((r) => r.plan === "pro");
  const best = pro.length ? pro : paid.length ? paid : granted.length ? granted : trial;
  const customer = rows.some(isCustomerRow);
  const hadTrial = rows.some((r) => r.source === "trial");
  const word: PlanWord = paid.length ? "paid" : granted.length ? "granted" : trial.length ? "trial"
    : customer ? "lapsed" : hadTrial ? "trial over" : "free";
  const product = paid[0]?.productId ?? "";
  return {
    word,
    plan: pro.length ? "pro" : active.length ? "plus" : null,
    adminGrant: rows.some((r) => r.id === ADMIN_GRANT_ID),
    until: best.length && best.every((r) => r.expiresAt !== null) ? Math.max(...best.map((r) => r.expiresAt!)) : null,
    period: /annual|year/.test(product) ? "year" : /month/.test(product) ? "month" : null,
    hadTrial,
    customer,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/// An account that used Septena for real: it completed a task (ADR 0059).
export const isActivated = (summary: AccountSummary | null) => (summary?.closedTasks ?? 0) >= 1;

/// The free account's limits (registry/plans.json `limits.account`, ADR 0075).
const FREE = PLAN_LIMITS.account;
const ON_FREE: ReadonlySet<PlanWord> = new Set(["free", "trial over", "lapsed"]);

/// More devices than a free account syncs: the first upgrade reason (ADR 0075).
export const pastFreeDevices = (summary: AccountSummary | null) =>
  FREE.devices !== null && (summary?.devices.length ?? 0) > FREE.devices;

/// A free account at the memory edge: it is on Free, it has finished work, and
/// it is older than the memory window, so some finished work can be hidden
/// from it and its agents. The second upgrade reason (ADR 0075).
export function atMemoryEdge(row: AccountIndexRow, now = Date.now()): boolean {
  if (FREE.memoryDays === null || (row.summary?.closedTasks ?? 0) === 0) return false;
  if (!ON_FREE.has(planView(row.summary, now).word)) return false;
  return now - (row.summary?.firstSeen ?? row.createdAt) > FREE.memoryDays * DAY_MS;
}

/// The funnel counts of docs/SYNC_SUBSCRIPTION_SPEC.md §3.3, from server data.
export function overview(rows: AccountIndexRow[], now = Date.now()) {
  const plans = rows.map((r) => planView(r.summary, now));
  const count = (test: (r: AccountIndexRow) => boolean) => rows.filter(test).length;
  const plan = (word: PlanWord) => plans.filter((p) => p.word === word).length;
  const seen = (r: AccountIndexRow) => lastSeen(r.summary);
  // The share that bought Plus. An account on a gift has no reason to buy, so
  // it is in neither number; a gifted account that pays anyway counts.
  const buyerBase = plans.filter((p, i) => p.word !== "granted" && now - (seen(rows[i]) ?? 0) < 30 * DAY_MS);
  return {
    accounts: rows.length,
    newThisWeek: count((r) => now - r.createdAt < WEEK_MS),
    activeToday: count((r) => now - (seen(r) ?? 0) < DAY_MS),
    activeThisWeek: count((r) => now - (seen(r) ?? 0) < WEEK_MS),
    activeThisMonth: count((r) => now - (seen(r) ?? 0) < 30 * DAY_MS),
    activated: count((r) => isActivated(r.summary)),
    pastFreeDevices: count((r) => pastFreeDevices(r.summary)),
    atMemoryEdge: count((r) => atMemoryEdge(r, now)),
    reachedFreeLimit: count((r) => pastFreeDevices(r.summary) || atMemoryEdge(r, now)),
    withAgent: count((r) => (r.summary?.agents.length ?? 0) > 0),
    agentChangesWeek: rows.reduce((n, r) => n + (r.summary?.agentChangesWeek ?? 0), 0),
    // The last 7 days (ADR 0064 measurement), summed over every account.
    agentLoops7d: rows.reduce((n, r) => n + (r.summary?.agentLoops7d ?? 0), 0),
    userTasksAdded7d: rows.reduce((n, r) => n + (r.summary?.userTasksAdded7d ?? 0), 0),
    userTasksDone7d: rows.reduce((n, r) => n + (r.summary?.userTasksDone7d ?? 0), 0),
    userMovedToday7d: rows.reduce((n, r) => n + (r.summary?.userMovedToday7d ?? 0), 0),
    trialsStarted: plans.filter((p) => p.hadTrial).length,
    trialsConverted: plans.filter((p) => p.hadTrial && p.customer).length,
    onTrial: plan("trial"),
    buyerBase: buyerBase.length,
    buyers: buyerBase.filter((p) => p.word === "paid" && p.customer).length,
    paid: plan("paid"),
    paidYear: plans.filter((p) => p.word === "paid" && p.period === "year").length,
    paidMonth: plans.filter((p) => p.word === "paid" && p.period === "month").length,
    granted: plan("granted"),
    pro: plans.filter((p) => p.plan === "pro").length,
    lapsed: plan("lapsed"),
    openTasks: rows.reduce((n, r) => n + (r.summary?.openTasks ?? 0), 0),
    closedTasks: rows.reduce((n, r) => n + (r.summary?.closedTasks ?? 0), 0),
    files: rows.reduce((n, r) => n + (r.summary?.files ?? 0), 0),
    fileBytes: rows.reduce((n, r) => n + (r.summary?.fileBytes ?? 0), 0),
  };
}

/// The last time a device or an agent of the account reached the server.
/// It lives with the funnel (src/store/funnel.ts), which AccountStore reads.
export { lastSeen };

/// The platform behind an `X-Septena-Client` name, in words. Android and web
/// once put their version in the name (`android 0.9.0`), so those match by prefix.
export function platformName(client: string | null): string {
  const c = client ?? "";
  if (c === "septask-ios" || c === "septena-ios") return "iPhone or iPad";
  if (c === "septask-mac" || c === "septena-mac") return "Mac";
  if (c === "septask-watch" || c === "septena-watch") return "Watch";
  if (/orb/i.test(c)) return "Septena Orb";
  if (/android/i.test(c)) return "Android";
  if (/web/i.test(c)) return "Web";
  return c || "unknown";
}

/// The version a device runs: `X-Septena-Version`, else the version an older
/// Android or web build put in its client name. Null: a build from before
/// either.
export function deviceVersion(d: { client: string | null; version: string | null }): string | null {
  return d.version ?? /^(?:android|web) (\S.*)$/.exec(d.client ?? "")?.[1] ?? null;
}

/// "0.9.0" from "0.9.0 (2935)".
export const marketingVersion = (v: string) => v.replace(/\s*\(.*\)$/, "");

export function deviceLabel(d: { client: string | null; version: string | null }): string {
  const v = deviceVersion(d);
  return v ? `${platformName(d.client)} ${v}` : `${platformName(d.client)}, older build`;
}

// ---- the users report (`GET /v1/admin/users`) ----

/// Above this many accounts one request reads only the most recently active.
const LIVE_READ_MAX = 300;

/// Who uses the app now, for an operator or an agent: counts, dates and plans,
/// never content. It reads the accounts again before it answers, so it is
/// current to the request and does not wait for the sweep.
export async function userReport(env: Env, includeExcluded = false, now = Date.now()) {
  const accounts = accountStoreFor(env);
  if (!accounts) return null;
  const latest = (r: AccountIndexRow) => Math.max(r.createdAt, r.summary?.lastChangeAt ?? 0, lastSeen(r.summary) ?? 0);
  const before = (await accounts.listAccounts()) as AccountIndexRow[];
  await refreshAccounts(env, [...before].sort((a, b) => latest(b) - latest(a)).slice(0, LIVE_READ_MAX).map((r) => r.userId), now);
  const split = splitAccounts(env, (await accounts.listAccounts()) as AccountIndexRow[]);
  const rows = includeExcluded ? split.all : split.counted;
  const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);
  const users = rows
    .map((r) => {
      const s = r.summary;
      const seenAt = Math.max(lastSeen(s) ?? 0, s?.lastChangeAt ?? 0);
      return {
        userId: r.userId,
        email: s?.email ?? null,
        createdAt: r.createdAt,
        seenAt,
        signedIn: s?.signedIn ?? false,
        plan: planView(s, now).word,
        devices: (s?.devices ?? []).map((d) => ({
          platform: platformName(d.client), version: d.version, lastSeenAt: iso(d.lastSeen), country: d.country ?? null,
        })),
        agents: (s?.agents ?? []).map((a) => ({ client: a.client, lastUsedAt: iso(a.lastUsed) })),
        openTasks: s?.openTasks ?? 0,
        closedTasks: s?.closedTasks ?? 0,
        tasksAdded7d: s?.userTasksAdded7d ?? 0,
        tasksDone7d: s?.userTasksDone7d ?? 0,
        readAt: r.refreshedAt,
      };
    })
    .sort((a, b) => b.seenAt - a.seenAt);
  const today = Date.parse(new Date(now).toISOString().slice(0, 10));
  const activeSince = (ms: number) => users.filter((u) => u.seenAt >= now - ms).length;
  return {
    generatedAt: iso(now),
    total: users.length,
    newToday: users.filter((u) => u.createdAt >= today).length,
    new7d: users.filter((u) => u.createdAt >= now - 7 * 86_400_000).length,
    activeLastHour: activeSince(3_600_000),
    active24h: activeSince(86_400_000),
    active7d: activeSince(7 * 86_400_000),
    users: users.map(({ createdAt, seenAt, readAt, ...u }) => ({
      ...u, createdAt: iso(createdAt), lastSeenAt: iso(seenAt), readAt: iso(readAt),
    })),
  };
}
