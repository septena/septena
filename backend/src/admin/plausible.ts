import { z } from "zod";
import type { Env } from "../env.js";
import { logEvent } from "../util.js";
import { CTA_GOALS } from "../generated/registries.js";

// The website's traffic for the admin page, from the Plausible Stats API v2
// (https://plausible.io/docs/stats-api). Plausible is anonymous and aggregate
// (septena-site docs/marketing.md), so nothing here names a person.
// The key is a read-only Stats API key: `wrangler secret put PLAUSIBLE_API_KEY`.
// The Stats API needs the Plausible Business plan. On Growth the page embeds a
// shared-dashboard link instead (PLAUSIBLE_SHARED_LINK).
// The answer is cached in KV for CACHE_SECONDS so a page load does not wait on
// eight API calls.

const ENDPOINT = "https://plausible.io/api/v2/query";
const CACHE_KEY = "admin:plausible:v2";
/// Every public page of septena.app and its family (front, connect, switch, …), from the site tree.
const FAMILIES_URL = "https://septena.app/page-families.json";
const CACHE_SECONDS = 600;
const TIMEOUT_MS = 6000;

/// The site's custom events are CTA_GOALS, generated from registry/analytics.json. Plausible counts
/// an event as a goal only after the goal is added in its site settings.

const zResult = z.object({
  results: z.array(z.object({ metrics: z.array(z.number().nullable()), dimensions: z.array(z.string()) })),
});

export interface Row { name: string; visitors: number; n: number; rate: number | null }

const zFamilies = z.object({ pages: z.record(z.string(), z.string()) });

/// The site's page families, or an empty map when the file cannot be read.
async function pageFamilies(): Promise<Record<string, string>> {
  try {
    const res = await fetch(FAMILIES_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return {};
    return zFamilies.parse(await res.json()).pages;
  } catch {
    return {};
  }
}

/// Entry pages summed by family. `visitors` adds up per page, so a person who entered on two pages counts twice;
/// `n` (visits) is exact. A page the map does not know counts as "other".
export function byFamily(rows: Row[], families: Record<string, string>): Row[] {
  const sums = new Map<string, Row>();
  for (const r of rows) {
    const path = r.name.length > 1 ? r.name.replace(/\/$/, "") : r.name;
    const name = families[path] ?? "other";
    const s = sums.get(name) ?? { name, visitors: 0, n: 0, rate: null };
    s.visitors += r.visitors;
    s.n += r.n;
    sums.set(name, s);
  }
  return [...sums.values()].sort((a, b) => b.n - a.n);
}

export interface TrafficView {
  site: string;
  days: { day: string; visitors: number; pageviews: number }[];
  totals: { visitors: number; visits: number; pageviews: number; bounceRate: number; visitDuration: number };
  sources: Row[];
  pages: Row[];
  countries: Row[];
  goals: Row[];
  /// Site events with no events in the window. The Stats API leaves out a
  /// goal with no events, so this cannot tell "no events" from "no goal".
  missingGoals: string[];
  downloads: Row[];
  /// Visits by the page they started on: the long tail is judged by this.
  entryPages: Row[];
  /// The same visits summed by page family (septena.app/page-families.json).
  entryFamilies: Row[];
  /// Web app clicks by the page they came from.
  startPages: Row[];
  fetchedAt: number;
}

export type TrafficResult = { state: "off" } | { state: "embed"; url: string } | { state: "error"; reason: string } | { state: "ok"; view: TrafficView };

async function query(env: Env, site: string, body: Record<string, unknown>) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.PLAUSIBLE_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ site_id: site, ...body }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`plausible ${res.status}`);
  return zResult.parse(await res.json()).results;
}

const num = (v: number | null | undefined) => (typeof v === "number" ? v : 0);

/// A breakdown: visitors and a second metric by one dimension, top `limit`.
async function breakdown(env: Env, site: string, dimension: string, metric: "pageviews" | "events" | "visits", limit: number, filters?: unknown[]) {
  const results = await query(env, site, {
    metrics: ["visitors", metric], date_range: "30d", dimensions: [dimension],
    ...(filters ? { filters } : {}), order_by: [["visitors", "desc"]], pagination: { limit },
  });
  return results.map((r) => ({ name: r.dimensions[0] || "(none)", visitors: num(r.metrics[0]), n: num(r.metrics[1]), rate: null }));
}

async function load(env: Env, site: string): Promise<TrafficView> {
  // A goal filter names a goal Plausible must know, so each part may fail on
  // its own; only the totals are required.
  const goalFilter = (goal: string) => [["is", "event:goal", [goal]]];
  const soft = async <T>(p: Promise<T[]>): Promise<T[]> => p.catch((e) => {
    logEvent("admin_plausible_part_failed", { error: String(e) });
    return [];
  });
  const [daily, totals, sources, pages, countries, goals, downloads, entryAll, startPages, families] = await Promise.all([
    soft(query(env, site, { metrics: ["visitors", "pageviews"], date_range: "30d", dimensions: ["time:day"] })),
    query(env, site, { metrics: ["visitors", "visits", "pageviews", "bounce_rate", "visit_duration"], date_range: "30d" }),
    soft(breakdown(env, site, "visit:source", "visits", 10)),
    soft(breakdown(env, site, "event:page", "pageviews", 12)),
    soft(breakdown(env, site, "visit:country_name", "visits", 10)),
    soft(query(env, site, { metrics: ["visitors", "events", "conversion_rate"], date_range: "30d", dimensions: ["event:goal"] })),
    soft(breakdown(env, site, "event:props:platform", "events", 10, goalFilter("Download click"))),
    soft(breakdown(env, site, "visit:entry_page", "visits", 500)),
    soft(breakdown(env, site, "event:props:page", "events", 10, goalFilter("Web app click"))),
    pageFamilies(),
  ]);
  const t = totals[0]?.metrics ?? [];
  const goalRows = goals.map((r) => ({ name: r.dimensions[0], visitors: num(r.metrics[0]), n: num(r.metrics[1]), rate: r.metrics[2] ?? null }));
  return {
    site,
    days: daily.map((r) => ({ day: r.dimensions[0].slice(0, 10), visitors: num(r.metrics[0]), pageviews: num(r.metrics[1]) }))
      .sort((a, b) => a.day.localeCompare(b.day)),
    totals: { visitors: num(t[0]), visits: num(t[1]), pageviews: num(t[2]), bounceRate: num(t[3]), visitDuration: num(t[4]) },
    sources, pages, countries,
    goals: goalRows.sort((a, b) => b.visitors - a.visitors),
    missingGoals: CTA_GOALS.filter((g) => !goalRows.some((r) => r.name === g)),
    downloads, entryPages: entryAll.slice(0, 12), entryFamilies: byFamily(entryAll, families), startPages,
    fetchedAt: Date.now(),
  };
}

/// Drops the cached answer, so the next page load asks Plausible again.
export async function forgetTraffic(env: Env): Promise<void> {
  await env.STATE.delete(CACHE_KEY);
}

/// The shared-dashboard link as an embed URL, or null when it is not a
/// plausible.io share link.
export function embedUrl(link: string | undefined): string | null {
  if (!link) return null;
  try {
    const u = new URL(link.trim());
    if (u.protocol !== "https:" || u.hostname !== "plausible.io" || !u.pathname.startsWith("/share/")) return null;
    u.searchParams.set("embed", "true");
    u.searchParams.set("theme", "system");
    return u.toString();
  } catch {
    return null;
  }
}

export async function trafficView(env: Env): Promise<TrafficResult> {
  if (!env.PLAUSIBLE_API_KEY) {
    const url = embedUrl(env.PLAUSIBLE_SHARED_LINK);
    return url ? { state: "embed", url } : { state: "off" };
  }
  const site = env.PLAUSIBLE_SITE_ID || "septena.app";
  const cached = await env.STATE.get(CACHE_KEY);
  if (cached) {
    try { return { state: "ok", view: JSON.parse(cached) as TrafficView }; } catch { /* reload */ }
  }
  try {
    const view = await load(env, site);
    await env.STATE.put(CACHE_KEY, JSON.stringify(view), { expirationTtl: CACHE_SECONDS });
    return { state: "ok", view };
  } catch (e) {
    logEvent("admin_plausible_failed", { error: String(e) });
    return { state: "error", reason: String(e instanceof Error ? e.message : e).slice(0, 120) };
  }
}
