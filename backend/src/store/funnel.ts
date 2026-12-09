import { z } from "zod";
import type { AccountSummary } from "./TaskStore.js";

// The funnel past the click (ADR 0076 decision 7, #1234). The site appends
// `ref=<page>:<placement>` to every web app create link. The web app keeps it
// through sign-up and sends it with the account-create call. AccountStore
// keeps it once on the account's index row (first value wins) and counts six
// steps per UTC day and per ref. Counts only, never per person (ADR 0043).
//
// The steps come from the account summaries that the sweep reads anyway
// (src/admin/accounts.ts), so no request path writes to the global object.
// Each account has one bit per step (`account_index.funnel`), so a step
// counts at most once.

/// The ref the site sends: short, lowercase, `[a-z0-9:_/-]`. Anything else is
/// dropped by the web app and refused here.
export const SIGNUP_REF_RE = /^[a-z0-9:_/-]{1,64}$/;
export const zSignupRef = z.string().regex(SIGNUP_REF_RE);

/// The counted steps, in funnel order.
export const FUNNEL_STEPS = ["created", "agent", "secondDevice", "trialEnded", "activeDay7", "paid"] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

/// One bit per step in `account_index.funnel`.
export const FUNNEL_BIT: Record<FunnelStep, number> = { created: 1, agent: 2, secondDevice: 4, trialEnded: 8, activeDay7: 16, paid: 32 };
export const FUNNEL_ALL = 63;

/// The ref key of an account with no ref (the native apps, a direct visit).
export const NO_REF = "";

const DAY_MS = 86_400_000;
/// A row that the sweep first reads later than this after its creation is
/// older than the funnel (a backfilled or seeded row): it gets its bits
/// without a count, so an old account never shows as new activity.
export const FUNNEL_FRESH_MS = 2 * DAY_MS;

export const funnelDayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const PAID_SOURCES = new Set(["apple", "stripe", "google"]);

/// A purchase that counts as a customer: sandbox purchases are tests, and an
/// admin grant or a trial is not a purchase. One definition for the admin
/// plan word and the funnel's "paid" step.
export const isCustomerRow = (e: AccountSummary["entitlements"][number]) =>
  PAID_SOURCES.has(e.source) && (e.environment === null || e.environment === "Production");

/// The last time a device or an agent of the account reached the server.
export function lastSeen(summary: AccountSummary | null): number | null {
  const times = [...(summary?.devices ?? []).map((d) => d.lastSeen), ...(summary?.agents ?? []).map((a) => a.lastUsed)];
  return times.length ? Math.max(...times) : null;
}

/// When each step happened, or null when it has not (yet). `activeDay7` is
/// decided on day 7: `{ at, counts }` says when, and whether the account was
/// seen on or after day 6 (so it still used Septena a week in).
export function funnelSteps(createdAt: number, summary: AccountSummary | null, now: number): Partial<Record<FunnelStep, { at: number; counts: boolean }>> {
  const out: Partial<Record<FunnelStep, { at: number; counts: boolean }>> = { created: { at: createdAt, counts: true } };
  const agents = (summary?.agents ?? []).map((a) => a.since).filter((t) => t > 0);
  if (agents.length) out.agent = { at: Math.min(...agents), counts: true };
  const devices = (summary?.devices ?? []).map((d) => d.firstSeen).sort((a, b) => a - b);
  if (devices.length >= 2) out.secondDevice = { at: devices[1], counts: true };
  const trialEnd = summary?.entitlements.find((e) => e.source === "trial")?.expiresAt ?? null;
  if (trialEnd !== null && trialEnd <= now) out.trialEnded = { at: trialEnd, counts: true };
  const bought = (summary?.entitlements ?? []).filter(isCustomerRow).map((e) => e.signedAt);
  if (bought.length) out.paid = { at: Math.min(...bought), counts: true };
  const day7 = createdAt + 7 * DAY_MS;
  if (day7 <= now) out.activeDay7 = { at: day7, counts: (lastSeen(summary) ?? 0) >= createdAt + 6 * DAY_MS };
  return out;
}

/// The counts one sweep adds for one account, and its new bits. `bits` null:
/// the row is from before the funnel, so it takes every bit it has reached
/// without a count. `counted` false (an excluded account): bits, no counts.
export function funnelUpdate(
  row: { createdAt: number; bits: number | null },
  summary: AccountSummary | null,
  now: number,
  counted: boolean,
): { bits: number; counts: { day: string; step: FunnelStep }[] } {
  const steps = funnelSteps(row.createdAt, summary, now);
  const baseline = row.bits === null || (row.bits === 0 && now - row.createdAt > FUNNEL_FRESH_MS);
  let bits = row.bits ?? 0;
  const counts: { day: string; step: FunnelStep }[] = [];
  for (const step of FUNNEL_STEPS) {
    const s = steps[step];
    if (!s || bits & FUNNEL_BIT[step]) continue;
    bits |= FUNNEL_BIT[step];
    if (!baseline && counted && s.counts) counts.push({ day: funnelDayKey(s.at), step });
  }
  return { bits, counts };
}

export interface FunnelCount { day: string; ref: string; step: string; n: number }

/// One row per ref with the sum of each step over the rows given, most
/// accounts first. The empty ref reads "direct / app".
export function funnelByRef(rows: FunnelCount[]): { ref: string; counts: Record<FunnelStep, number> }[] {
  const m = new Map<string, Record<FunnelStep, number>>();
  for (const r of rows) {
    if (!(FUNNEL_STEPS as readonly string[]).includes(r.step)) continue;
    const c = m.get(r.ref) ?? { created: 0, agent: 0, secondDevice: 0, trialEnded: 0, activeDay7: 0, paid: 0 };
    c[r.step as FunnelStep] += r.n;
    m.set(r.ref, c);
  }
  return [...m.entries()]
    .map(([ref, counts]) => ({ ref, counts }))
    .sort((a, b) => b.counts.created - a.counts.created || a.ref.localeCompare(b.ref));
}
