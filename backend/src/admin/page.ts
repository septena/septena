import { escapeHtml as esc } from "../util.js";
import type { AccountIndexRow } from "../store/AccountStore.js";
import type { PlusLink, PlusLinkUse } from "../store/plusLinks.js";
import { deviceLabel, lastSeen, overview, planView } from "./accounts.js";
import type { SignupRow, SignupView } from "./signups.js";
import {
  REGULAR_MIN_DAYS, SERIES_DAYS, accountCountry, agentMix, appearanceMix, change, countryMix, countryName, clientMix, closersSeries, connectedTotals, loopSeries, regularsSeries, releaseAdoption, cumulative, lastDays, perDay, providerMix, snapshotSeries, weeklyCohorts, windowChange,
  type MetricDay, type Tally,
} from "./metrics.js";
import type { Row as TrafficRow, TrafficResult } from "./plausible.js";
import type { MacRelease } from "./releases.js";
import {
  AGENT_INDEX_ANSWER_BUCKETS,
  agentClientLabel,
  type AgentIndexAnswerBuckets,
  type AgentIndexResult,
} from "./agentIndex.js";
import { BETA_CHECKLIST, DESIGN_TOKENS, PLAN_LIMITS, SETTINGS_REGISTRY } from "../generated/registries.js";
import { BETA_ANSWERS, shownName, type BetaAnswer, type BetaCode, type BetaStory } from "../store/betaInvites.js";
import type { BetaTesterStats } from "../store/AccountStore.js";
import { issueUrl } from "../support/fixNotice.js";
import { QUEUE_STATUSES, type QueueItem, type QueueStatus } from "../support/store.js";
import { FAVICON_LINK } from "../generated/brand.js";
import { FUNNEL_STEPS, NO_REF, funnelByRef, type FunnelCount, type FunnelStep } from "../store/funnel.js";

/// Devices a free account syncs (registry/plans.json), for labels.
const FREE_DEVICES = PLAN_LIMITS.account.devices ?? 0;

// The admin pages (docs/ADMIN_CONSOLE_SPEC.md §3). Each page is one HTML
// document: no script, no external file. Every value goes through `esc`.
// The pages share one shell: the top bar with the tabs, then cards.

/// The admin pages, in tab order. The path is relative to /admin.
export const ADMIN_PAGES = [
  { id: "overview", path: "", title: "Overview" },
  { id: "website", path: "/website", title: "Website" },
  { id: "product", path: "/product", title: "Product" },
  { id: "plans", path: "/plans", title: "Plans" },
  { id: "beta", path: "/beta", title: "Beta" },
  { id: "accounts", path: "/accounts", title: "Accounts" },
  { id: "signups", path: "/signups", title: "Signups" },
  { id: "feedback", path: "/feedback", title: "Feedback" },
] as const;
export type AdminPage = (typeof ADMIN_PAGES)[number]["id"];

/// The brand accent, Persimmon, from registry/tokens.json.
const BRAND = DESIGN_TOKENS.fruitAccents.find((a) => a.id === "persimmon") ?? { light: "#E05212", dark: "#FF7738" };

export const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https://septena.app data:; frame-src https://plausible.io; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

export interface AdminView {
  admin: string;
  /// The counted accounts: every number on every page reads these. The
  /// excluded accounts (ADMIN_EXCLUDED_ACCOUNTS) are not in it.
  accounts: AccountIndexRow[];
  /// Every account, for the accounts table only. Defaults to `accounts`.
  allAccounts?: AccountIndexRow[];
  /// The ids left out of the counts; the accounts table marks them.
  excluded?: Set<string>;
  links: PlusLink[];
  uses: PlusLinkUse[];
  signups: SignupView | null;
  query: string;
  /// The Accounts list shows the excluded accounts too (`?mine=show`).
  showExcluded?: boolean;
  emailSignups: SignupRow[];
  emailUserId: string | null;
  /// Daily snapshots, oldest first (ADR 0059).
  history: MetricDay[];
  traffic: TrafficResult;
  releases: MacRelease[] | null;
  newUrl?: string;
  error?: string;
  now: number;
  /// The beta by invite code (ADR 0064), on the Beta page.
  beta?: {
    codes: BetaCode[]; counts: Record<string, { joined: number; granted: number }>; launchAt: number | null;
    /// Every invited tester, without the email.
    testers: BetaTesterStats[];
    newCode?: string;
    /// The one tester mz typed the email of (a POST, never a URL).
    lookup?: { email: string; tester: BetaTesterStats | null };
    /// The day-14 answers, with a masked address (spec §8).
    stories?: (BetaStory & { mask: string; answer: BetaAnswer | null })[];
  };
  /// Lifecycle mails sent per UTC day and kind (ADR 0076 decision 6), on
  /// the Plans page. Counts only; the owner's account is never counted.
  lifecycleMails?: { day: string; kind: string; n: number }[];
  /// Sign-ups by source (ADR 0076 decision 7): funnel steps per UTC day, ref
  /// and step, the last 14 days, on the Website page. Counts only; the
  /// owner's account is never counted.
  funnel?: FunnelCount[];
  /// The one support queue (docs/SUPPORT_SPEC.md §11.5).
  feedback?: { items: QueueItem[]; counts: Record<QueueStatus, number>; status: QueueStatus | null };
  /// Opt-in, content-free agent index counts for the last 30 days
  /// (ADR 0091 §6, docs/AGENT_INDEX_SPEC.md), on the Product page.
  agentIndex?: AgentIndexResult;
}

const CSS = `
  :root { color-scheme: light dark;
    --bg: #faf9f7; --card: #fff; --field: #f4f2ef; --line: #e8e5e0; --text: #26231f; --dim: #74706a; --bad: #c0392b;
    --accent: ${BRAND.light}; --accent-soft: color-mix(in oklab, var(--accent) 12%, transparent); }
  @media (prefers-color-scheme: dark) { :root {
    --bg: #1b1a18; --card: #24221f; --field: #2c2a26; --line: #34312d; --text: #f4f2ee; --dim: #a29d96; --bad: #ff6b5e;
    --accent: ${BRAND.dark}; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.45 -apple-system, BlinkMacSystemFont, system-ui, sans-serif; }
  a { color: var(--accent); text-decoration: none; } a:hover { text-decoration: underline; }
  .top { position: sticky; top: 0; z-index: 2; background: var(--bg); border-bottom: 1px solid var(--line); }
  .top .in { max-width: 1180px; margin: 0 auto; padding: 12px 16px 0; }
  .brand { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
  .brand h1 { font-size: 17px; margin: 0; display: flex; gap: 8px; align-items: center; }
  .mark { width: 22px; height: 22px; display: block; }
  .who { display: flex; gap: 10px; align-items: center; }
  .tabs { display: flex; gap: 4px; overflow-x: auto; margin-top: 8px; }
  .tabs a { color: var(--dim); padding: 8px 10px; border-bottom: 2px solid transparent; white-space: nowrap; font-weight: 500; }
  .tabs a:hover { color: var(--text); text-decoration: none; }
  .tabs a[aria-current=page] { color: var(--text); border-bottom-color: var(--accent); }
  main { max-width: 1180px; margin: 0 auto; padding: 8px 16px 64px; }
  h2 { font-size: 15px; margin: 0; } h3 { font-size: 14px; margin: 18px 0 8px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 16px; margin-top: 16px; }
  .card > header { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: baseline; justify-content: space-between; margin-bottom: 12px; }
  .card > header p { margin: 0; }
  .bar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
  .dim { color: var(--dim); } .ok { color: var(--accent); font-weight: 600; } .warn { color: var(--bad); }
  .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
  .tile { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
  .tile b { display: block; font-size: 20px; font-variant-numeric: tabular-nums; }
  .scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: 10px; }
  table { border-collapse: collapse; width: 100%; } th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  tr:last-child td { border-bottom: 0; } th { font-weight: 600; color: var(--dim); white-space: nowrap; font-size: 12px; }
  tbody tr:hover { background: var(--accent-soft); }
  td.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  code { font: 12px ui-monospace, Menlo, monospace; overflow-wrap: anywhere; }
  form { display: inline-flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; margin: 0; }
  label { display: grid; grid-template-rows: auto 40px; gap: 3px; font-size: 12px; line-height: 16px; color: var(--dim); }
  input, select, button { box-sizing: border-box; height: 40px; font: inherit; font-size: 14px; line-height: 20px; padding: 0 12px;
    border: 1px solid var(--line); border-radius: 8px; background: var(--card); color: var(--text); }
  input, select { background: var(--field); }
  select { appearance: none; -webkit-appearance: none; padding-right: 32px;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1.5l5 5 5-5' fill='none' stroke='%2374706a' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
    background-repeat: no-repeat; background-position: right 12px center; }
  input[type=date] { appearance: none; -webkit-appearance: none; min-width: 150px; }
  input[type=date]::-webkit-date-and-time-value { text-align: left; }
  input:focus, select:focus, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  button { cursor: pointer; } button:hover { border-color: var(--accent); }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
  summary { cursor: pointer; }
  .note { border-left: 3px solid var(--accent); background: var(--accent-soft); padding: 10px 12px; border-radius: 8px; margin-top: 16px; }
  .note.warn { border-left-color: var(--bad); background: color-mix(in oklab, var(--bad) 10%, transparent); color: var(--text); }
  .cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; }
  .cols > div > b { display: block; margin-bottom: 4px; }
  .blist h3 { margin: 0 0 6px; } .blist ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
  .blist li { position: relative; display: flex; justify-content: space-between; gap: 10px; padding: 5px 8px; border-radius: 6px; overflow: hidden; }
  .bfill { position: absolute; inset: 0 auto 0 0; background: color-mix(in oklab, var(--accent) 18%, transparent); border-radius: 6px; }
  .bname, .bn { position: relative; } .bname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bn { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 8px; }
  .kpi { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; display: grid; gap: 2px; }
  .kpi b { font-size: 26px; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
  .kpi svg { width: 100%; height: 30px; color: var(--accent); }
  .delta { font-size: 12px; font-variant-numeric: tabular-nums; } .up { color: var(--accent); } .down { color: var(--dim); }
  .chart { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
  .chart svg { width: 100%; height: 90px; color: var(--accent); display: block; margin-top: 6px; }
  .chart rect:hover { opacity: .7; }
  .grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; }
  table.accounts { min-width: 1160px; } table.accounts td { white-space: nowrap; }
  table.accounts details.act { margin-top: 2px; font-size: 12px; } table.accounts details.act form { white-space: normal; margin-top: 6px; }
  .pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--field); border: 1px solid var(--line); }
  .pill.ok { background: var(--accent-soft); border-color: transparent; } .pill.warn { color: var(--bad); }
  .tags { display: flex; gap: 4px; margin-top: 4px; }
  .dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--line); margin-right: 6px; vertical-align: 1px; } .dot.on { background: var(--accent); }
`;

const when = (ms: number | null, now: number): string => {
  if (ms === null || ms === 0) return "never";
  const days = Math.floor((now - ms) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : days < 60 ? `${days} days ago` : new Date(ms).toISOString().slice(0, 10);
};
const day = (ms: number | null) => (ms === null ? "no end" : new Date(ms).toISOString().slice(0, 10));
const size = (bytes: number) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
  : bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
const short = (userId: string) => userId.slice(0, 10);
const tile = (n: number | string, label: string) => `<div class="tile"><b>${esc(String(n))}</b><span class="dim">${esc(label)}</span></div>`;
const table = (head: string[], rows: string[], empty: string, cls = "") =>
  rows.length ? `<div class="scroll"><table${cls ? ` class="${cls}"` : ""}><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`
    : `<p class="dim">${esc(empty)}</p>`;

const lasts = (selected: string) =>
  `<select name="months">${[["1", "1 month"], ["3", "3 months"], ["6", "6 months"], ["12", "12 months"], ["24", "24 months"], ["forever", "no end"]]
    .map(([v, t]) => `<option value="${v}"${v === selected ? " selected" : ""}>${t}</option>`).join("")}</select>`;
const planSelect = (selected: "plus" | "pro") =>
  `<select name="plan">${(["plus", "pro"] as const).map((p) => `<option value="${p}"${p === selected ? " selected" : ""}>${PLAN[p]}</option>`).join("")}</select>`;
const PLAN = { plus: "Plus", pro: "Pro" };

function matches(r: AccountIndexRow, v: AdminView): boolean {
  if (!v.query) return true;
  const q = v.query.toLowerCase();
  if (r.summary?.email?.toLowerCase().includes(q)) return true;
  if (v.query.includes("@")) return r.userId === v.emailUserId;
  return r.userId.toLowerCase().startsWith(q)
    || planView(r.summary, v.now).word === q
    || planView(r.summary, v.now).plan === q
    || r.providers.includes(q)
    || r.plusLinks.some((l) => l.label.toLowerCase().includes(q));
}

/// One account on one line where it can: the table scrolls sideways in a narrow
/// pane instead of wrapping every cell (mz, 2026-12-14). Fresh activity gets a dot.
function accountRow(r: AccountIndexRow, now: number, excluded = false): string {
  const s = r.summary;
  const plan = planView(s, now);
  const seen = lastSeen(s);
  const country = accountCountry(s);
  const fresh = seen !== null && seen !== 0 && now - seen < 7 * 86_400_000;
  const devices = (s?.devices ?? []).map((d) => `<div>${esc(deviceLabel(d))} <span class="dim">${esc(when(d.lastSeen, now))}</span></div>`).join("");
  const agents = (s?.agents ?? []).map((a) => `<div>${esc(a.client)} <span class="dim">${esc(when(a.lastUsed, now))}</span></div>`).join("");
  const hooks = s && s.webhooks > 0 ? `<div class="${s.failingWebhooks ? "warn" : "dim"}">${s.webhooks} webhooks, ${s.failingWebhooks} failing</div>` : "";
  const give = `<details class="act"><summary class="dim">Give a plan</summary><form method="post" action="/admin/accounts/${esc(r.userId)}/plan">${planSelect("plus")}${lasts("forever")}<button class="primary">Give</button></form>${
    plan.adminGrant ? ` <form method="post" action="/admin/accounts/${esc(r.userId)}/plan/end"><button>Take back</button></form>` : ""}</details>`;
  const planName = plan.plan ? PLAN[plan.plan] : "Free";
  const planTone = plan.word === "paid" ? "pill ok" : plan.word === "lapsed" ? "pill warn" : plan.plan ? "pill" : "pill dim";
  const until = plan.word === "paid" || plan.word === "granted" || plan.word === "trial"
    ? (plan.until === null ? "no end" : `until ${day(plan.until)}`) : "";
  const planLine = [plan.plan ? plan.word : "", plan.period ?? "", until].filter(Boolean).join(", ");
  const tags = [...(excluded ? [`<span class="pill warn">Excluded from counts</span>`] : []), ...r.plusLinks.map((l) => `<span class="pill">${esc(l.label)}</span>`)].join(" ");
  return `<tr>
    <td>${s?.email ? `<div>${esc(s.email)}</div>` : `<div class="dim">no email</div>`}<details><summary><code>${esc(short(r.userId))}</code></summary><code>${esc(r.userId)}</code></details>${tags ? `<div class="tags">${tags}</div>` : ""}</td>
    <td><span class="${planTone}">${esc(planName)}</span> <span class="dim">${esc(planLine)}</span>${give}</td>
    <td><span class="dot${fresh ? " on" : ""}" aria-hidden="true"></span>${esc(when(seen, now))}<div class="dim">joined ${esc(when(r.createdAt, now))}${s?.signedIn ? "" : ", signed out"}</div></td>
    <td class="n">${s ? `${s.openTasks} open<div class="dim">${s.closedTasks} done</div>` : ""}</td>
    <td>${devices || `<span class="dim">none</span>`}</td>
    <td>${agents || `<span class="dim">none</span>`}${hooks}${s?.agentChangesWeek ? `<div class="dim">${s.agentChangesWeek} changes this week</div>` : ""}</td>
    <td class="n">${s && s.files ? `${s.files}<div class="dim">${esc(size(s.fileBytes))}</div>` : `<span class="dim">0</span>`}</td>
    <td>${country ? esc(countryName(country)) : `<span class="dim">not seen yet</span>`}</td>
    <td>${esc(r.providers.join(", ") || "not seen yet")}</td>
    <td class="dim">${r.refreshedAt ? esc(when(r.refreshedAt, now)) : "waiting"}</td>
  </tr>`;
}

function linkRow(l: PlusLink, uses: PlusLinkUse[]): string {
  const state = l.revokedAt ? "revoked" : l.closedAt ? "closed" : l.useCount >= l.maxUses ? "used up" : "open";
  const people = uses.filter((u) => u.linkId === l.id).map((u) => `<div><code>${esc(short(u.userId))}</code> <span class="dim">${u.revokedAt ? "revoked" : esc(day(u.expiresAt))}</span>
    ${u.revokedAt ? "" : `<form method="post" action="/admin/links/${esc(l.id)}/revoke"><input type="hidden" name="who" value="${esc(u.userId)}"><button>Take back</button></form>`}</div>`).join("");
  const close = state === "open" ? `<form method="post" action="/admin/links/${esc(l.id)}/close"><button>Close</button></form> ` : "";
  const revoke = l.revokedAt ? "" : `<details><summary>Take back from everyone</summary><form method="post" action="/admin/links/${esc(l.id)}/revoke"><input type="hidden" name="who" value="all"><button>Yes, end the plan for all ${l.useCount}</button></form></details>`;
  return `<tr><td>${esc(l.label)}</td><td>${PLAN[l.plan]}</td><td>${l.months === null ? "no end" : `${l.months} months`}</td><td class="n">${l.useCount} of ${l.maxUses}</td>
    <td><span class="${state === "open" ? "ok" : "dim"}">${state}</span></td><td>${day(l.createdAt)}</td><td>${people}</td><td>${close}${revoke}</td></tr>`;
}

const counts = (title: string, rows: { name: string; n: number }[]) => tallyList(title, rows);

const signupTable = (rows: SignupRow[]) => table(["Email", "List", "Screens", "Task apps", "AI", "Page", "Date"], rows.map((r) =>
  `<tr>${[r.email, r.list, r.platforms, r.tools, r.agents, r.source, r.created_at.slice(0, 10)].map((x) => `<td>${esc(x.replace(/[[\]"]/g, ""))}</td>`).join("")}</tr>`), "No signups.");


// ---- growth (ADR 0059) ----

const fmt = (n: number) => n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : n.toLocaleString("en-US");
const pct = (x: number | null, digits = 0) => (x === null || !Number.isFinite(x) ? "n/a" : `${(x * 100).toFixed(digits)}%`);
const ratio = (a: number, b: number) => (b === 0 ? null : a / b);

/// A single-series line. Hover a point for its day and value (SVG title, no script).
function sparkline(values: (number | null)[], days: string[]): string {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  if (pts.length < 2) return `<svg viewBox="0 0 100 30" aria-hidden="true"></svg>`;
  const max = Math.max(...pts.map((p) => p[1])), min = Math.min(...pts.map((p) => p[1]));
  const x = (i: number) => (i / Math.max(1, values.length - 1)) * 100;
  const y = (v: number) => (max === min ? 15 : 27 - ((v - min) / (max - min)) * 24);
  const line = pts.map(([i, v]) => `${x(i).toFixed(2)},${y(v).toFixed(2)}`).join(" ");
  const dots = pts.map(([i, v]) => `<circle cx="${x(i).toFixed(2)}" cy="${y(v).toFixed(2)}" r="2.2" fill="transparent"><title>${esc(days[i])}: ${v}</title></circle>`).join("");
  return `<svg viewBox="0 0 100 30" preserveAspectRatio="none" role="img" aria-label="last ${values.length} days"><polyline points="${line}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>${dots}</svg>`;
}

/// Daily bars, one series. Hover a bar for its day and value.
function bars(values: number[], days: string[], unit: string): string {
  const max = Math.max(1, ...values);
  const w = 100 / values.length;
  const rects = values.map((v, i) => {
    const h = (v / max) * 86;
    return `<rect x="${(i * w + 0.3).toFixed(2)}" y="${(88 - h).toFixed(2)}" width="${(w - 0.6).toFixed(2)}" height="${Math.max(h, v ? 1 : 0).toFixed(2)}" rx="0.6" fill="currentColor"><title>${esc(days[i])}: ${v} ${esc(unit)}</title></rect>`;
  }).join("");
  return `<svg viewBox="0 0 100 90" preserveAspectRatio="none" role="img" aria-label="${esc(unit)} per day">${rects}<line x1="0" x2="100" y1="88.5" y2="88.5" stroke="currentColor" stroke-width="0.4" opacity=".5"/></svg>
    <div class="bar dim" style="font-size:12px"><span>${esc(days[0] ?? "")}</span><span>max ${max}</span><span>${esc(days[days.length - 1] ?? "")}</span></div>`;
}

const deltaText = (abs: number | null, rel: number | null, label: string) => {
  if (abs === null) return `<span class="delta dim">no history yet</span>`;
  // Direction is the arrow; the accent marks growth, a drop stays quiet.
  const cls = abs > 0 ? "up" : abs < 0 ? "down" : "dim";
  return `<span class="delta ${cls}">${abs > 0 ? "▲ +" : abs < 0 ? "▼ " : ""}${fmt(abs)}${rel === null ? "" : ` (${rel > 0 ? "+" : ""}${pct(rel)})`} ${esc(label)}</span>`;
};

/// A headline number with its change against 7 days before and a 30-day line.
function kpi(label: string, value: number | string, series: (number | null)[], days: string[], delta?: { abs: number | null; rel: number | null; label: string }) {
  const c = delta ?? (() => { const d = change(series); return { abs: d?.abs ?? null, rel: d?.pct ?? null, label: "vs 7 days ago" }; })();
  return `<div class="kpi"><span class="dim">${esc(label)}</span><b>${esc(typeof value === "number" ? fmt(value) : value)}</b>${deltaText(c.abs, c.rel, c.label)}${sparkline(series, days)}</div>`;
}

/// A funnel as a plain table: one line per step, no notes, no bars.
function funnel(title: string, steps: { name: string; n: number }[]): string {
  const first = steps[0]?.n ?? 0;
  const rows = steps.map((s, i) => `<tr><td>${esc(s.name)}</td><td class="n">${fmt(s.n)}</td>
      <td class="n">${i === 0 ? "" : pct(ratio(s.n, steps[i - 1].n))}</td><td class="n dim">${i === 0 ? "" : pct(ratio(s.n, first))}</td></tr>`);
  return `<div><h3 style="margin-top:0">${esc(title)}</h3>${table(["Step", "Count", "Of step before", "Of first step"], rows, "No data.")}</div>`;
}

/// A ranked list: one line per row, a bar behind it in the accent, the count
/// and its share on the right. Plausible draws its breakdowns the same way.
const tallyList = (title: string, rows: (Tally | TrafficRow)[], unit = "") => {
  const top = rows.slice(0, 10).map((r) => ({ name: String(r.name), n: "visitors" in r ? r.visitors : r.n }));
  const max = Math.max(1, ...top.map((r) => r.n));
  const sum = rows.reduce((t, r) => t + ("visitors" in r ? r.visitors : r.n), 0);
  const items = top.map((r) => `<li><span class="bfill" style="width:${((r.n / max) * 100).toFixed(1)}%"></span><span class="bname">${esc(r.name)}</span><span class="bn">${fmt(r.n)}${esc(unit)}<span class="dim"> ${pct(ratio(r.n, sum))}</span></span></li>`).join("");
  return `<div class="blist"><h3>${esc(title)}</h3>${items ? `<ol>${items}</ol>` : '<p class="dim">None yet.</p>'}</div>`;
}

const duration = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${Math.round(s)}s`);

function websiteSection(t: TrafficResult, signupsByDay: Map<string, number>): string {
  if (t.state === "off") {
    return `<p class="note">Plausible is not connected. On the Growth plan: make a shared link (Site settings ▸ Visibility ▸ Shared links) and store it with <code>wrangler secret put PLAUSIBLE_SHARED_LINK</code>. On Business: a Stats API key in <code>PLAUSIBLE_API_KEY</code> gives the full block.</p>`;
  }
  if (t.state === "embed") {
    return `<iframe src="${esc(t.url)}" title="Plausible dashboard" loading="lazy" referrerpolicy="no-referrer" style="width:100%;height:1700px;border:1px solid var(--line);border-radius:10px"></iframe>
  <p class="dim">The Plausible dashboard, embedded from a shared link. Funnels, goal conversion in the growth tiles and the website funnel need a Stats API key (Business plan).</p>`;
  }
  if (t.state === "error") return `<p class="note warn">Plausible does not answer (${esc(t.reason)}). The rest of the page is current.</p>`;
  const v = t.view;
  const days = v.days.map((d) => d.day);
  const visitors = v.days.map((d) => d.visitors);
  const w = windowChange(visitors);
  const signups = days.map((d) => signupsByDay.get(d) ?? 0);
  const goal = (name: string) => v.goals.find((g) => g.name === name);
  const goalRows = v.goals.map((g) => `<tr><td>${esc(g.name)}</td><td class="n">${fmt(g.visitors)}</td><td class="n">${fmt(g.n)}</td><td class="n">${g.rate === null ? "n/a" : `${g.rate.toFixed(2)}%`}</td></tr>`);
  return `<div class="kpis">
    ${kpi("Visitors, 7 days", w.now, visitors, days, { abs: w.now - w.before, rel: w.pct, label: "vs the 7 days before" })}
    <div class="kpi"><span class="dim">Visitors, 30 days</span><b>${fmt(v.totals.visitors)}</b><span class="delta dim">${fmt(v.totals.pageviews)} pageviews, ${fmt(v.totals.visits)} visits</span></div>
    <div class="kpi"><span class="dim">Bounce rate</span><b>${Math.round(v.totals.bounceRate)}%</b><span class="delta dim">visit ${duration(v.totals.visitDuration)} on average</span></div>
    <div class="kpi"><span class="dim">Signup rate, 30 days</span><b>${goal("Signup")?.rate === undefined || goal("Signup")?.rate === null ? "n/a" : `${goal("Signup")!.rate!.toFixed(2)}%`}</b><span class="delta dim">of visitors leave an email</span></div>
    <div class="kpi"><span class="dim">Download clicks, 30 days</span><b>${fmt(goal("Download click")?.n ?? 0)}</b><span class="delta dim">${fmt(goal("Download click")?.visitors ?? 0)} visitors</span></div>
  </div>
  <div class="grid2" style="margin-top:12px">
    <div class="chart"><b>Visitors per day</b>${bars(visitors, days, "visitors")}</div>
    <div class="chart"><b>Signups per day</b>${bars(signups, days, "signups")}</div>
  </div>
  <h3>Calls to action, 30 days</h3>
  ${table(["Goal", "Visitors", "Events", "Conversion"], goalRows, "No goals counted.")}
  ${v.missingGoals.length ? `<p class="dim">No events in 30 days: ${esc(v.missingGoals.join(", "))}. Plausible leaves a goal out when it has no events, so a goal that stays here may also be missing in Plausible ▸ Goals.</p>` : ""}
  <div class="grid2" style="margin-top:18px">${tallyList("Sources", v.sources)}${tallyList("Pages", v.pages)}</div><div class="cols" style="margin-top:18px">${tallyList("Countries", v.countries)}${tallyList("Download clicks by platform", v.downloads)}</div><div class="cols" style="margin-top:18px">${tallyList("Entry pages", v.entryPages)}${tallyList("Entries by page family", v.entryFamilies)}${tallyList("Web app clicks by page", v.startPages)}</div>
  <p class="dim" style="margin-bottom:0">From Plausible, ${esc(v.site)}, ${esc(when(v.fetchedAt, Date.now()))}; cached for 10 minutes. <a href="https://plausible.io/${esc(v.site)}">Open Plausible</a></p>`;
}

function growthSection(v: AdminView): string {
  const days = lastDays(SERIES_DAYS, v.now);
  const o = overview(v.accounts, v.now);
  const created = v.accounts.map((r) => r.createdAt);
  const totalAccounts = cumulative(created, days);
  const newPerDay = perDay(created, days);
  const newWin = windowChange(perDay(created, lastDays(14, v.now)));
  const snap = (field: string) => {
    const s = snapshotSeries(v.history, field, days);
    s[s.length - 1] = (o as Record<string, number>)[field] ?? s[s.length - 1];
    return s;
  };
  const byDay = new Map((v.signups?.byDay ?? []).map((d) => [d.name, d.n]));
  const signupDays = days.map((d) => byDay.get(d) ?? 0);
  const total = v.signups?.total ?? 0;
  let left = total - signupDays.reduce((a, b) => a + b, 0);
  const signupTotal = signupDays.map((n) => (left += n));
  const signupWin = windowChange(signups14(byDay, v.now));
  const stick = ratio(o.activeToday, o.activeThisMonth);
  return `<div class="kpis">
    ${kpi("Accounts", o.accounts, totalAccounts, days)}
    ${kpi("New accounts, 7 days", newWin.now, newPerDay, days, { abs: newWin.now - newWin.before, rel: newWin.pct, label: "vs the 7 days before" })}
    ${kpi("Active, 7 days (WAU)", o.activeThisWeek, snap("activeThisWeek"), days)}
    ${kpi("Active, 30 days (MAU)", o.activeThisMonth, snap("activeThisMonth"), days)}
    ${kpi("Activated", o.activated, snap("activated"), days)}
    ${kpi("Paying", o.paid, snap("paid"), days)}
    ${kpi("Website signups", total, signupTotal, days)}
    ${kpi("Signups, 7 days", signupWin.now, signupDays, days, { abs: signupWin.now - signupWin.before, rel: signupWin.pct, label: "vs the 7 days before" })}
  </div>
  <div class="tiles" style="margin-top:8px">
    ${tile(o.activeToday, "active today (DAU)")}${tile(pct(stick), "DAU / MAU")}${tile(pct(ratio(o.activated, o.accounts)), "activated")}
    ${tile(pct(ratio(o.activeThisMonth, o.accounts)), "of accounts active in 30 days")}${tile(pct(ratio(o.buyers, o.buyerBase)), `bought Plus, of ${o.buyerBase} active in 30 days without a gift`)}${tile(pct(ratio(o.trialsConverted, o.trialsStarted)), "trial to paid")}
    ${tile(o.withAgent, "with an agent")}${tile(o.agentChangesWeek, "agent changes, 7 days")}${tile(o.pastFreeDevices, `past the free ${FREE_DEVICES} devices`)}${tile(o.atMemoryEdge, "on Free at the memory edge")}
  </div>
  <p class="dim">Accounts and signups reach back to the first day. Active, activated and paying are kept once a day since ${esc(v.history[0]?.day ?? "today")}, so their change shows after a week. Activated: completed at least one task.${v.excluded?.size ? " The excluded account is out of every number here; daily snapshots taken before 2026-12-04 still count it (accounts, signups and the loop series are rebuilt from the rows and do not)." : ""}</p>`;
}

/// Closing the loop: tasks created per day (people and agents), accounts
/// that finished a task per day, the weekly closers (the main number), the
/// regular finishers (the second number), and every device and
/// agent connected. From each account's loopDays (stat_days, ADR 0063).
function loopSection(v: AdminView): string {
  const days = lastDays(SERIES_DAYS, v.now);
  const last14 = lastDays(14, v.now);
  const s = loopSeries(v.accounts, days);
  const w = loopSeries(v.accounts, last14);
  const people = windowChange(w.created);
  const agents = windowChange(w.createdAgent);
  const closers = closersSeries(v.accounts, days);
  const closersNow = closers[closers.length - 1];
  const closersBefore = closers[closers.length - 8] ?? null;
  const regulars = regularsSeries(v.accounts, days);
  const regularsNow = regulars[regulars.length - 1];
  const regularsBefore = regulars[regulars.length - 8] ?? null;
  const c = connectedTotals(v.accounts, v.now);
  const today = (xs: number[]) => xs[xs.length - 1] ?? 0;
  return `<div class="kpis">
    ${kpi("Closers, 7 days", closersNow, closers, days, closersBefore === null ? undefined : { abs: closersNow - closersBefore, rel: closersBefore === 0 ? null : (closersNow - closersBefore) / closersBefore, label: "vs 7 days ago" })}
    ${kpi("Regular finishers, 7 days", regularsNow, regulars, days, regularsBefore === null ? undefined : { abs: regularsNow - regularsBefore, rel: regularsBefore === 0 ? null : (regularsNow - regularsBefore) / regularsBefore, label: "vs 7 days ago" })}
    ${kpi("Created by people, 7 days", people.now, s.created, days, { abs: people.now - people.before, rel: people.pct, label: "vs the 7 days before" })}
    ${kpi("Created by agents, 7 days", agents.now, s.createdAgent, days, { abs: agents.now - agents.before, rel: agents.pct, label: "vs the 7 days before" })}
    ${kpi("Finished a task today", today(s.closersDay), s.closersDay, days)}
  </div>
  <div class="tiles" style="margin-top:8px">
    ${tile(today(s.created), "created by people today")}${tile(today(s.createdAgent), "created by agents today")}
    ${tile(c.devices, `devices connected (${c.devicesSeen30d} seen in 30 days)`)}${tile(c.agents, `agents connected (${c.agentsUsed7d} used in 7 days)`)}
  </div>
  <div class="grid2" style="margin-top:12px">
    <div class="chart"><b>Tasks created by people per day</b>${bars(s.created, days, "tasks")}</div>
    <div class="chart"><b>Tasks created by agents per day</b>${bars(s.createdAgent, days, "tasks")}</div>
    <div class="chart"><b>Accounts that finished a task, per day</b>${bars(s.closersDay, days, "accounts")}</div>
    <div class="chart"><b>Closers, 7 days ending each day</b>${bars(closers, days, "accounts")}</div>
    <div class="chart"><b>Regular finishers, 7 days ending each day</b>${bars(regulars, days, "accounts")}</div>
  </div>
  <p class="dim">Closer, the main number: in the last 7 days the person created a task and accepted agent work in Review. Regular finisher: finished tasks on ${REGULAR_MIN_DAYS} or more different days, with or without an agent. Days are each account’s own day; each account’s counts are up to a day old, so today is partial. Created leaves out headings; agents’ tasks count apart.</p>`;
}

function funnelsSection(v: AdminView): string {
  const o = overview(v.accounts, v.now);
  const traffic = v.traffic.state === "ok" ? v.traffic.view : null;
  return `<div class="grid2">
    ${funnel("Website, last 30 days", traffic ? [
      { name: "Visitors", n: traffic.totals.visitors },
      { name: "Left an email", n: traffic.goals.find((g) => g.name === "Signup")?.visitors ?? 0 },
      { name: "Clicked a download", n: traffic.goals.find((g) => g.name === "Download click")?.visitors ?? 0 },
    ] : [{ name: "Visitors (Plausible not connected)", n: 0 }])}
    ${funnel("Product, every account", [
      { name: "Accounts", n: o.accounts },
      { name: "Activated (completed a task)", n: o.activated },
      { name: "Connected an agent", n: o.withAgent },
      { name: "Reached a Free limit (devices or memory)", n: o.reachedFreeLimit },
      { name: "Started a trial", n: o.trialsStarted },
      { name: "Paying now", n: o.paid },
    ])}
  </div>`;
}

const signups14 = (byDay: Map<string, number>, now: number) => lastDays(14, now).map((d) => byDay.get(d) ?? 0);

function retentionSection(v: AdminView): string {
  const rows = weeklyCohorts(v.accounts, 8, v.now).map((c) => `<tr><td>${esc(c.week)}</td><td class="n">${c.size}</td>
    <td class="n">${pct(ratio(c.activated, c.size))}</td><td class="n">${pct(ratio(c.activeWeek, c.size))}</td>
    <td class="n">${pct(ratio(c.pastFreeDevices, c.size))}</td><td class="n">${pct(ratio(c.plan, c.size))}</td></tr>`);
  return table(["Week started", "Accounts", "Activated", "Active this week", `${FREE_DEVICES + 1}+ devices`, "Paying"], rows, "No accounts yet.");
}

function clientsSection(v: AdminView): string {
  const mix = clientMix(v.accounts, v.now);
  const mac = v.releases === null ? `<div class="blist"><h3>Mac downloads</h3><p class="warn">GitHub does not answer.</p></div>`
    : tallyList("Mac downloads by release", v.releases.map((r) => ({ name: r.tag, n: r.installs })));
  const releases = releaseAdoption(v.accounts).slice(0, 12).map((r) =>
    `<tr><td>${esc(r.name)}</td><td class="n">${fmt(r.devices)}</td><td>${esc(day(r.firstSeen))}</td><td class="dim">${esc(when(r.lastSeen, v.now))}</td></tr>`);
  return `<div class="cols">${tallyList("Devices, 30 days", mix.platforms)}${tallyList("Versions, 30 days", mix.versions)}${tallyList("Builds, 30 days", mix.builds)}${tallyList("Agents, accounts using each", agentMix(v.accounts))}${tallyList("Sign-in, accounts", providerMix(v.accounts))}${tallyList("Country, accounts", countryMix(v.accounts))}${mac}</div>
  <h3>Releases, last 90 days</h3>
  ${table(["Release", "Devices that ran it", "First seen", "Last seen"], releases, "No versions reported yet.")}
  <p class="dim">A device with no version runs a build from before the version header. Store installs and revenue come with RevenueCat (#644, #645).</p>`;
}

/// The appearance mix (#859): accent, texture, and for a texture its
/// intensity and motion. Names come from registry/tokens.json.
function appearanceSection(v: AdminView): string {
  const mix = appearanceMix(v.accounts, v.now);
  const named = (rows: Tally[], names: Map<string, string>) => rows.map((r) => ({ name: names.get(r.name) ?? r.name, n: r.n }));
  const accents = new Map<string, string>(DESIGN_TOKENS.fruitAccents.map((a) => [a.id, a.name]));
  const textures = new Map<string, string>(DESIGN_TOKENS.textures.map((t) => [t.id, t.name]));
  const d = SETTINGS_REGISTRY.keys.textureIntensity.default;
  const intensity = new Map([["default", `Default (${d})`], ["lower", `Below ${d}`], ["higher", `Above ${d}`]]);
  const motion = new Map([["still", "Still"], ["slowDrift", "Slow drift"]]);
  const other = new Map([["other", "Other value"]]);
  const withOther = (m: Map<string, string>) => new Map([...m, ...other]);
  return `<div class="tiles">${tile(mix.accounts, "active signed-in accounts")}</div>
  <div class="cols">${tallyList("Accent color", named(mix.accentColor, withOther(accents)))}${tallyList("Texture", named(mix.canvasTexture, withOther(textures)))}${tallyList("Texture intensity, with a texture", named(mix.textureIntensity, withOther(intensity)))}${tallyList("Texture motion, with a texture", named(mix.textureMotion, withOther(motion)))}</div>
  <p class="dim">Accounts without sign-in keep their settings on the device and are not counted. A setting never changed counts as its default.</p>`;
}

/// A titled card: the unit every page is built from.
const card = (title: string, body: string, note = "", id = "") =>
  `<section class="card"${id ? ` id="${esc(id)}"` : ""}><header><h2>${esc(title)}</h2>${note ? `<p class="dim">${note}</p>` : ""}</header>${body}</section>`;

function shell(page: AdminPage, v: AdminView, body: string): string {
  const title = ADMIN_PAGES.find((p) => p.id === page)!.title;
  const tabs = ADMIN_PAGES.map((p) => `<a href="/admin${p.path}"${p.id === page ? ' aria-current="page"' : ""}>${esc(p.title)}</a>`).join("");
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(title)} · Septena admin</title>${FAVICON_LINK}<style>${CSS}</style></head>
<body>
<div class="top"><div class="in">
  <div class="brand"><h1><img class="mark" src="https://septena.app/icon.svg" alt="" width="22" height="22">Septena admin</h1>
    <div class="who"><span class="dim">${esc(v.admin)}</span>
    <form method="post" action="/admin/refresh"><input type="hidden" name="back" value="${esc(page)}"><button>Refresh counts</button></form></div></div>
  <nav class="tabs" aria-label="Admin pages">${tabs}</nav>
</div></div>
<main>
${v.error ? `<div class="note warn">${esc(v.error)}</div>` : ""}
${body}
</main></body></html>`;
}

function overviewPage(v: AdminView): string {
  return card("Growth", growthSection(v), "Each card: the number now, its change against 7 days before, and the last 30 days.")
    + card("Closing the loop", loopSection(v), "Tasks created and finished, every counted account, the last 30 days.")
    + card("Funnels", funnelsSection(v));
}

function websitePage(v: AdminView): string {
  return card("Website", websiteSection(v.traffic, new Map((v.signups?.byDay ?? []).map((d) => [d.name, d.n]))), "septena.app, last 30 days, from Plausible.")
    + card("Sign-ups by source", signupsBySourceSection(v.funnel ?? []),
      "New accounts by the site link that sent them (page:placement), the last 14 days (UTC). Each step counts on the day it happened. Active on day 7: the account was seen on day 7 or later. Counts refresh with the hourly sweep.");
}

const FUNNEL_COLUMNS: Record<FunnelStep, string> = {
  created: "Accounts", agent: "First agent", secondDevice: "Second device", trialEnded: "Trial ended", activeDay7: "Active on day 7", paid: "Upgraded",
};

export function signupsBySourceSection(rows: FunnelCount[]): string {
  const head = ["Source", ...FUNNEL_STEPS.map((s) => FUNNEL_COLUMNS[s])];
  const cells = (c: Record<FunnelStep, number>) => FUNNEL_STEPS.map((s) => `<td class="n">${c[s]}</td>`).join("");
  const bySource = table(head, funnelByRef(rows).map((r) =>
    `<tr><td>${r.ref === NO_REF ? `<span class="dim">direct / app</span>` : `<code>${esc(r.ref)}</code>`}</td>${cells(r.counts)}</tr>`), "No accounts in the last 14 days.");
  const byDay = new Map<string, FunnelCount[]>();
  for (const r of rows) byDay.set(r.day, [...(byDay.get(r.day) ?? []), r]);
  const days = [...byDay.keys()].sort().reverse();
  const perDay = days.length ? `<h3>Per day</h3>${table(["Day", ...FUNNEL_STEPS.map((s) => FUNNEL_COLUMNS[s])], days.map((d) => {
    const total = funnelByRef(byDay.get(d)!.map((r) => ({ ...r, ref: "" })))[0].counts;
    return `<tr><td>${esc(d)}</td>${cells(total)}</tr>`;
  }), "")}` : "";
  return bySource + perDay;
}

/// Inline SVG bar chart for the 5 answer-time buckets (no script; hover text
/// lives in SVG `<title>`).
function answerBucketChart(buckets: AgentIndexAnswerBuckets): string {
  const entries = AGENT_INDEX_ANSWER_BUCKETS.map((b) => ({ label: b.label, n: buckets[b.id] }));
  const sum = entries.reduce((t, e) => t + e.n, 0);
  const max = Math.max(1, ...entries.map((e) => e.n));
  const w = 100 / entries.length;
  const rects = entries.map((e, i) => {
    const h = (e.n / max) * 82;
    const share = pct(ratio(e.n, sum));
    return `<rect x="${(i * w + 3).toFixed(2)}" y="${(86 - h).toFixed(2)}" width="${(w - 6).toFixed(2)}" height="${Math.max(h, e.n ? 1.5 : 0).toFixed(2)}" rx="1.2" fill="currentColor"><title>${esc(e.label)}: ${fmt(e.n)} (${share})</title></rect>`;
  }).join("");
  const labels = entries.map((e) => `<span>${esc(e.label)}</span>`).join("");
  return `<div class="chart"><b>Time from hand-off to answer, 30 days</b>
    <svg viewBox="0 0 100 90" preserveAspectRatio="none" role="img" aria-label="Answer-time distribution across five buckets">${rects}<line x1="0" x2="100" y1="86.5" y2="86.5" stroke="currentColor" stroke-width="0.4" opacity=".5"/></svg>
    <div class="bar dim" style="font-size:12px">${labels}</div></div>`;
}

/// Opt-in, content-free agent index counts (docs/AGENT_INDEX_SPEC.md §6,
/// ADR 0091 §6) for the trailing 30 UTC days.
export function agentIndexSection(result: AgentIndexResult | undefined): string {
  if (!result || result.state === "unbound") {
    return `<p class="note">The <code>AGENT_INDEX</code> D1 database is not bound. Create <code>septena-agent-index</code>, apply <code>backend/migrations/agent-index/0001_init.sql</code>, and bind <code>AGENT_INDEX</code> in <code>backend/wrangler.toml</code>.</p>`;
  }
  if (result.state === "off") {
    return `<p class="note">Agent index collection is paused (<code>AGENT_INDEX_COLLECT</code> is off). Set <code>AGENT_INDEX_COLLECT = "true"</code> in <code>backend/wrangler.toml</code> once the privacy policy line on <code>septena.app/privacy</code> is live.</p>`;
  }
  if (result.state === "error") {
    return `<p class="note warn">The agent index database does not answer. The rest of the page is current.</p>`;
  }
  const v = result.view;
  const t = v.totals;
  if (t.totalEvents === 0 && t.answerBucketTotal === 0) {
    return `<p class="note">No opt-in agent index counts in the last ${v.windowDays} days (${esc(v.since)} to ${esc(v.until)} UTC). Counts appear once signed-in accounts turn on Settings ▸ Privacy &amp; Data ▸ Add my counts to the agent index.</p>`;
  }
  const bucketHeaders = AGENT_INDEX_ANSWER_BUCKETS.map((b) => b.label);
  const clientRows = v.clients.map((c) => {
    const label = agentClientLabel(c.client);
    const bucketCells = AGENT_INDEX_ANSWER_BUCKETS.map((b) => `<td class="n">${fmt(c.answerBuckets[b.id])}</td>`).join("");
    return `<tr><td>${esc(label)}</td><td class="n">${fmt(c.claimed)}</td><td class="n">${fmt(c.handedOff)}</td><td class="n">${fmt(c.accepted)}</td><td class="n">${fmt(c.sentBack)}</td><td class="n">${pct(c.acceptanceRate)}</td>${bucketCells}</tr>`;
  });
  const bucketTally = AGENT_INDEX_ANSWER_BUCKETS.map((b) => ({ name: b.label, n: t.answerBuckets[b.id] }));
  return `<div class="tiles">
    ${tile(fmt(t.assigned), "assigned to an agent, 30 days")}
    ${tile(fmt(t.claimed), "claimed, 30 days")}
    ${tile(fmt(t.handedOff), "handed off to Review, 30 days")}
    ${tile(fmt(t.accepted), "accepted in Review, 30 days")}
    ${tile(fmt(t.sentBack), "sent back from Review, 30 days")}
    ${tile(pct(t.acceptanceRate), "acceptance rate, 30 days")}
  </div>
  <h3>Per client, ${v.windowDays} days</h3>
  ${table(["Client", "Claimed", "Handed off", "Accepted", "Sent back", "Acceptance", ...bucketHeaders], clientRows, "No per-client events in the last 30 days.")}
  <div class="grid2" style="margin-top:12px">
    ${answerBucketChart(t.answerBuckets)}
    ${tallyList("Answer time, 30 days", bucketTally)}
  </div>
  <p class="dim" style="margin-bottom:0">Window: ${esc(v.since)} to ${esc(v.until)} (UTC). Assignments use sentinel <code>any</code> and stay separate from per-client rows. Clients with fewer than ${v.minClientCount} events in the ${v.windowDays}-day window roll into Other. No task content or account identifiers are stored.</p>`;
}

function productPage(v: AdminView): string {
  const o = overview(v.accounts, v.now);
  return card("Retention by week", retentionSection(v), "The accounts that started each week (Monday, UTC), as they are now.")
    + card("Clients and agents", clientsSection(v), "Devices and versions seen in the last 30 days.")
    + card("Agent index", agentIndexSection(v.agentIndex), "Opt-in, content-free counts of agent work per client, last 30 days (UTC). Clients below the threshold roll into Other.")
    + card("Appearance", appearanceSection(v), "Accent color and texture of the signed-in accounts seen in the last 30 days.")
    + card("Usage", `<div class="tiles">${tile(o.openTasks, "open tasks")}${tile(o.closedTasks, "closed tasks")}${tile(o.files, `files (${size(o.fileBytes)})`)}${tile(o.agentChangesWeek, "agent changes, 7 days")}</div>
<div class="tiles" style="margin-top:8px">${tile(o.agentLoops7d, "agent loops done, 7 days")}${tile(o.userTasksAdded7d, "tasks people added, 7 days")}${tile(o.userTasksDone7d, "tasks people completed, 7 days")}${tile(o.userMovedToday7d, "moved to Today, 7 days")}</div>`,
      "Counts only, every account. An agent loop: an agent worked a task, asked a question the person answered, and the person accepted its work in Review. People’s counts leave out agents and imports.");
}

function plansPage(v: AdminView): string {
  const o = overview(v.accounts, v.now);
  const made = v.newUrl ? `<div class="note"><b>New plan link</b><p><code>${esc(v.newUrl)}</code></p><span class="dim">Copy it now. Only a hash is stored, so this page cannot show it again.</span></div>` : "";
  return made + card("Plans", `<div class="tiles">
  ${tile(o.paid, `paid (${o.paidYear} year, ${o.paidMonth} month)`)}${tile(o.granted, `granted (${o.pro} Pro)`)}${tile(o.onTrial, "in the trial")}${tile(o.trialsConverted, `bought, of ${o.trialsStarted} trials`)}${tile(o.lapsed, "lapsed")}
</div>`, "Counts refresh hourly, each account at most a day old. Revenue and renewals are in App Store Connect.")
    + card("Plan links", `<form method="post" action="/admin/links">
  <label>Label<input name="label" maxlength="60" required placeholder="Anna, press"></label>
  <label>Plan${planSelect("plus")}</label>
  <label>Lasts${lasts("12")}</label>
  <label>People<input name="maxUses" type="number" min="1" max="500" value="1" required></label>
  <button class="primary">Make a link</button>
</form>
<div style="margin-top:14px">${table(["Label", "Plan", "Lasts", "Used", "State", "Made", "Accounts", ""], v.links.filter((l) => !l.label.startsWith(BETA_LINK_PREFIX)).map((l) => linkRow(l, v.uses)), "No links yet.")}</div>`,
    "Close stops new people and keeps the plan for those who have it. Take back ends it. Beta testers’ own links are counted under Beta.")
    + card("Lifecycle mails", lifecycleMailsSection(v.lifecycleMails ?? []),
      "Mails sent to new accounts per day (UTC), the last 14 days. Only accounts with an email sign-in get them; beta testers get none.");
}

const LIFECYCLE_COLUMNS: [string, string][] = [["welcome", "Welcome"], ["trialEnding", "Trial ends in 3 days"], ["trialEnded", "On Free now"], ["unsubscribed", "Unsubscribed"]];

export function lifecycleMailsSection(rows: { day: string; kind: string; n: number }[]): string {
  const byDay = new Map<string, Record<string, number>>();
  for (const r of rows) byDay.set(r.day, { ...(byDay.get(r.day) ?? {}), [r.kind]: r.n });
  const days = [...byDay.keys()].sort().reverse();
  return table(["Day", ...LIFECYCLE_COLUMNS.map(([, label]) => label)],
    days.map((d) => `<tr><td>${esc(d)}</td>${LIFECYCLE_COLUMNS.map(([k]) => `<td>${byDay.get(d)![k] ?? 0}</td>`).join("")}</tr>`),
    "No mails sent yet.");
}

/// The beta (ADR 0064): codes, the testers' activation and checklist, the
/// day-14 quotes. Its own tab: it is about testing, not plans.
function betaPage(v: AdminView): string {
  return v.beta ? betaCard(v.beta, v.now) + quotesCard(v.beta.stories ?? []) : card("Beta", `<p class="warn">The beta store does not answer.</p>`);
}

/// Each tester's plan link carries this label prefix (src/api/beta.ts).
const BETA_LINK_PREFIX = "beta: ";

const WEEK = 7 * 86_400_000;
const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const itemTitle = (title: string) => title.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

/// The activation funnel steps (spec §7). Apple's invite accepted is not
/// known to us, so it is not a step.
export const BETA_FUNNEL: { label: string; at: (t: BetaTesterStats) => number | null }[] = [
  { label: "Joined", at: (t) => t.joinedAt },
  { label: "Signed in (plan on an account)", at: (t) => t.grantedAt },
  { label: "First own task added", at: (t) => t.usage?.firstTaskAt ?? null },
  { label: "First task completed", at: (t) => t.usage?.firstDoneAt ?? null },
  { label: "3+ active days in week 1", at: (t) => t.usage?.week1ThirdDayAt ?? null },
  { label: "Day-7 answer given", at: (t) => t.answeredAt },
];

/// Counts per funnel step, each step counting only testers who reached
/// every step before it.
export function betaFunnel(testers: BetaTesterStats[]): number[] {
  return BETA_FUNNEL.map((_, i) => testers.filter((t) => BETA_FUNNEL.slice(0, i + 1).every((s) => s.at(t) !== null)).length);
}

const ANSWER_WORDS: Record<BetaAnswer, string> = { very: "Very disappointed", somewhat: "Somewhat disappointed", not: "Not disappointed" };

function betaCard(b: NonNullable<AdminView["beta"]>, now: number): string {
  const made = b.newCode ? `<div class="note"><b>New beta code</b><p><code>${esc(b.newCode)}</code></p><span class="dim">Send it with the link <code>https://septena.app/beta?code=${esc(b.newCode)}</code>.</span></div>` : "";
  const rows = b.codes.map((c) => {
    const n = b.counts[c.id] ?? { joined: 0, granted: 0 };
    const state = c.closedAt ? "closed" : c.endsAt !== null && c.endsAt <= now ? "ended" : c.useCount >= c.maxUses ? "used up" : "open";
    const close = state === "open" ? `<form method="post" action="/admin/beta/codes/${esc(c.id)}/close"><button>Close</button></form>` : "";
    return `<tr><td><code>${esc(c.code)}</code></td><td>${esc(c.label)}</td><td class="n">${c.useCount} of ${c.maxUses}</td><td class="n">${n.granted}</td>
      <td><span class="${state === "open" ? "ok" : "dim"}">${state}</span></td><td>${c.endsAt === null ? "no end" : day(c.endsAt)}</td><td>${day(c.createdAt)}</td><td>${close}</td></tr>`;
  });
  const launch = b.launchAt !== null
    ? `<p>App Store 1.0 release day: <b>${day(b.launchAt)}</b>. Every beta grant ends 12 months after it.</p>`
    : `<form method="post" action="/admin/beta/launch"><label>App Store 1.0 release day<input name="day" type="date" required></label>
  <details><summary>Set the App Store 1.0 release day</summary><p class="dim">This writes the end date on every beta grant and mails every tester “Your year of Plus has started”. It happens once.</p><button class="primary">Set it and send the mail</button></details></form>`;

  // The funnel, in total and per code.
  const groups = [{ name: "All", testers: b.testers }, ...b.codes.map((c) => ({ name: c.label, testers: b.testers.filter((t) => t.codeId === c.id) }))];
  const funnels = groups.map((g) => betaFunnel(g.testers));
  const funnelRows = BETA_FUNNEL.map((s, i) => `<tr><td>${esc(s.label)}</td>${funnels.map((f) =>
    `<td class="n">${f[i]}${i > 0 ? `<div class="dim">${f[i - 1] > 0 ? `${Math.round((f[i] / f[i - 1]) * 100)}% of above` : "none above"}</div>` : ""}</td>`).join("")}</tr>`);

  // Did it (measured) vs ticked (the seeded task is done).
  const measured = b.testers.filter((t) => t.usage);
  const itemRows = BETA_CHECKLIST.items.map((i) => `<tr><td>${esc(itemTitle(i.title))}</td>
    <td class="n">${measured.filter((t) => t.usage!.did[i.id] != null).length}</td><td class="n">${measured.filter((t) => t.usage!.ticked[i.id]).length}</td></tr>`);

  // Repeat use: a week counts once it has ended.
  const granted = b.testers.filter((t) => t.grantedAt !== null);
  const weekRows = ([[1, "w1"], [2, "w2"], [4, "w4"]] as const).map(([n, key]) => {
    const reached = granted.filter((t) => now >= t.joinedAt + n * WEEK);
    const active = reached.filter((t) => (t.usage?.activeDays[key] ?? 0) >= 3).length;
    return `<tr><td>Week ${n}</td><td class="n">${reached.length}</td><td class="n">${active}</td></tr>`;
  });

  // A normal week and the agent loop, medians across granted testers.
  const depth = granted.filter((t) => t.usage);
  const med = (pick: (u: NonNullable<BetaTesterStats["usage"]>) => number) => {
    const m = median(depth.map((t) => pick(t.usage!)));
    return m === null ? "none yet" : String(m);
  };

  // The day-7 question (Sean Ellis). The usual bar is 40% "very".
  const answered = b.testers.filter((t) => t.answer);
  const per = (a: BetaAnswer) => answered.filter((t) => t.answer === a).length;
  const share = answered.length ? `${Math.round((per("very") / answered.length) * 100)}%` : "none yet";

  return made + card("Beta", `<form method="post" action="/admin/beta/codes">
  <label>Code<input name="code" minlength="8" maxlength="32" required pattern="[A-Za-z0-9]{8,32}" placeholder="FIRSTWAVE"></label>
  <label>Label<input name="label" maxlength="60" required placeholder="Friends, first wave"></label>
  <label>People<input name="maxUses" type="number" min="1" max="1000" value="50" required></label>
  <label>Ends<input name="ends" type="date" value="${new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)}"></label>
  <button class="primary">Make a code</button>
</form>
<div style="margin-top:14px">${table(["Code", "Label", "Joined", "Plan on an account", "State", "Ends", "Made", ""], rows, "No codes yet.")}</div>
<h3>Activation</h3>
${table(["Step", ...groups.map((g) => g.name)], funnelRows, "No testers yet.")}
<p class="dim">Each step counts the testers who reached every step before it. The small number is the share of the step above that reached this one.</p>
<h3>The checklist</h3>
${table(["Item", "Did it", "Ticked it"], itemRows, "No items.")}
<p class="dim">Did it: measured from the tester’s own data. Ticked it: the task in their Septena beta project is done. ${measured.length} of ${b.testers.length} testers measured.</p>
<div class="grid2">
<div><h3>Repeat use</h3>${table(["Week", "Testers who reached it", "Active on 3+ days"], weekRows, "")}</div>
<div><h3>A normal week (last 7 days, median per tester)</h3><div class="tiles">${tile(med((u) => u.week.added), "tasks added")}${tile(med((u) => u.week.done), "tasks completed")}${tile(med((u) => u.week.movedToday), "moved to Today")}${tile(med((u) => u.loops.week), "agent loops")}</div>
<p class="dim">${depth.filter((t) => t.usage!.loops.total > 0).length} testers completed at least one agent loop.</p></div>
</div>
<h3>One question on day 7</h3>
<div class="tiles">${BETA_ANSWERS.map((a) => tile(per(a), ANSWER_WORDS[a])).join("")}${tile(share, "very disappointed (bar: 40%)")}</div>
<h3>Every tester</h3>
${table(["Tester", "Code", "Joined", "Plan on account", "Did", "Ticked", "Active days w1", "Agent loops", "Day 7", ""], b.testers.map((t) => testerRow(t, codeLabel(b, t.codeId))), "No testers yet.")}
<p class="dim">Did and Ticked count the checklist items, out of ${BETA_CHECKLIST.items.length}. Open a row for the items, the steps and the weeks.</p>
<h3>One tester</h3>
<form method="post" action="/admin/beta/tester"><label>Tester email<input name="email" type="email" maxlength="254" required></label><button class="primary">Look up</button></form>
${b.lookup ? betaLookup(b.lookup, now) : ""}
<div style="margin-top:14px">${launch}</div>`,
    "A person joins on septena.app/beta with their email and a code. Apple sends the TestFlight invite; Septena sends the welcome mail with their plan link. Counts only: what testers did and when, never what they wrote.");
}

/// The day-14 answers. mz reads all four, shortens the quote when it is
/// long, and approves it for the site. The site shows only approved quotes
/// the tester allowed.
function quotesCard(stories: NonNullable<NonNullable<AdminView["beta"]>["stories"]>): string {
  const shown = stories.filter((s) => s.status === "approved" && s.consent).length;
  const rows = stories.map((s) => {
    const answer = (label: string, text: string | null) => text ? `<p><span class="dim">${label}</span><br>${esc(text)}</p>` : "";
    const statusOpts = (["pending", "approved", "hidden"] as const).map((st) => `<option value="${st}"${st === s.status ? " selected" : ""}>${st}</option>`).join("");
    return `<div class="note"><b>${esc(shownName(s.name, s.nameStyle))}</b>${s.role && s.nameStyle !== "anonymous" ? `, ${esc(s.role)}` : ""}
  <span class="dim"><code>${esc(s.mask)}</code> · ${day(s.submittedAt)} · ${s.activeDays ?? "?"} active days in weeks 1 and 2 · day 7: ${s.answer ? esc(ANSWER_WORDS[s.answer]) : "no answer"} · ${s.consent ? "may be shown" : "<b>private</b>"}</span>
  ${answer("Used it for", s.usedFor)}${answer("What changed", s.changed)}${answer("Almost stopped", s.almostStopped)}${answer("To a friend", s.quote)}
  ${s.consent && s.quote ? `<form method="post" action="/admin/beta/stories/${esc(s.id)}">
    <label>Shortened for the site (empty shows their words)<textarea name="shown" maxlength="400" rows="2">${esc(s.shown ?? "")}</textarea></label>
    <label>State<select name="status">${statusOpts}</select></label>
    <label><input type="checkbox" name="featured" value="yes"${s.featured ? " checked" : ""}> Featured</label>
    <button class="primary">Save</button></form>` : ""}</div>`;
  });
  return card("Beta quotes", rows.join("") || `<p class="dim">No answers yet. The four questions go out 14 days after a tester joins.</p>`,
    `${stories.length} testers answered; ${stories.filter((s) => s.consent).length} allow a quote; ${shown} shown on septena.app. A tester who sends new words goes back to pending.`);
}

const codeLabel = (b: NonNullable<AdminView["beta"]>, id: string) => b.codes.find((c) => c.id === id)?.label ?? "";

function testerRow(t: BetaTesterStats, code: string): string {
  const u = t.usage;
  const did = u ? Object.values(u.did).filter((v) => v != null).length : 0;
  const ticked = u ? Object.values(u.ticked).filter(Boolean).length : 0;
  return `<tr><td><code>${esc(t.mask)}</code></td><td>${esc(code)}</td><td>${day(t.joinedAt)}</td><td>${t.grantedAt ? day(t.grantedAt) : "no"}</td>
    <td class="n">${u ? did : "n/a"}</td><td class="n">${u ? ticked : "n/a"}</td><td class="n">${u?.activeDays.w1 ?? 0}</td><td class="n">${u?.loops.total ?? 0}</td>
    <td>${t.answer ? esc(ANSWER_WORDS[t.answer]) : ""}</td>
    <td><form method="post" action="/admin/beta/tester"><input type="hidden" name="ref" value="${esc(t.ref)}"><button>Open</button></form></td></tr>`;
}

function betaLookup(l: NonNullable<NonNullable<AdminView["beta"]>["lookup"]>, now: number): string {
  if (!l.tester) return `<p class="dim">No tester joined with ${esc(l.email)}.</p>`;
  const t = l.tester;
  const u = t.usage;
  const items = BETA_CHECKLIST.items.map((i) => `<tr><td>${esc(itemTitle(i.title))}</td>
    <td>${u?.did[i.id] != null ? day(u.did[i.id]!) : "no"}</td><td>${u?.ticked[i.id] ? "yes" : "no"}</td></tr>`);
  const steps = BETA_FUNNEL.map((s) => `<tr><td>${esc(s.label)}</td><td>${s.at(t) !== null ? day(s.at(t)) : "no"}</td></tr>`);
  const weeks = ([[1, "w1"], [2, "w2"], [4, "w4"]] as const).map(([n, key]) =>
    `<tr><td>Week ${n}</td><td class="n">${u?.activeDays[key] ?? 0}</td><td>${now >= t.joinedAt + n * WEEK ? "ended" : "not over yet"}</td></tr>`);
  return `<div class="note"><b>${esc(l.email)}</b> <span class="dim">joined ${day(t.joinedAt)}${u ? "" : ", not measured yet"}</span>
<div class="grid2" style="margin-top:10px">
<div>${table(["Item", "Did it", "Ticked it"], items, "")}</div>
<div>${table(["Step", "Date"], steps, "")}
<div style="margin-top:10px">${table(["Week", "Active days", ""], weeks, "")}</div>
<div class="tiles" style="margin-top:10px">${tile(u?.week.added ?? 0, "tasks added, 7 days")}${tile(u?.week.done ?? 0, "completed, 7 days")}${tile(u?.week.movedToday ?? 0, "moved to Today, 7 days")}${tile(`${u?.loops.total ?? 0} (${u?.loops.week ?? 0})`, "agent loops (7 days)")}</div>
<p>Day-7 answer: <b>${t.answer ? esc(ANSWER_WORDS[t.answer]) : "none"}</b></p></div>
</div></div>`;
}

function accountsPage(v: AdminView): string {
  // The excluded accounts (mz's own, the reviewer demo) stay out of the list
  // unless the toggle shows them or a search asks for them (mz, 2026-12-14).
  const all = v.query || v.showExcluded ? v.allAccounts ?? v.accounts : v.accounts;
  const toggle = v.excluded?.size && !v.query
    ? ` <a href="/admin/accounts${v.showExcluded ? "" : "?mine=show"}">${v.showExcluded ? "Hide excluded accounts" : `Show excluded accounts (${v.excluded.size})`}</a>` : "";
  const shown = all.filter((r) => matches(r, v));
  const search = `<div class="bar"><form method="post" action="/admin/search"><label>Account id, link label, plan, sign-in or email<input name="q" value="${esc(v.query)}" maxlength="200"></label><button class="primary">Search</button>${v.query ? ` <a href="/admin/accounts">Show all</a>` : ""}</form>
  <span class="dim">${shown.length} of ${all.length}</span>${toggle}</div>`;
  return card("Accounts", `${search}<div style="margin-top:14px">${table(["Account", "Plan", "Last seen", "Tasks", "Devices", "Agents", "Files", "Country", "Sign-in", "Counted"], [...shown].sort((a, b) => (lastSeen(b.summary) ?? 0) - (lastSeen(a.summary) ?? 0)).map((r) => accountRow(r, v.now, v.excluded?.has(r.userId) ?? false)), v.query ? "No account matches." : "No accounts counted yet. Press Refresh counts.", "accounts")}</div>`,
    `An account shows the email its owner signed in with, or the one an Apple, Google or Microsoft sign-in gave.${v.excluded?.size ? ` ${v.excluded.size === 1 ? "One account is" : `${v.excluded.size} accounts are`} excluded from every count on these pages (ADMIN_EXCLUDED_ACCOUNTS). The list hides them unless you show them or search for them.` : ""}`)
    + (v.query.includes("@") ? card("Signups with this email", signupTable(v.emailSignups)) : "");
}

function signupsPage(v: AdminView): string {
  if (!v.signups) return card("Website signups", `<p class="warn">The signup database does not answer.</p>`);
  const sg = v.signups;
  return card("Website signups", `<div class="cols">${counts("List", sg.byList)}${counts("Screens", sg.byPlatform)}${counts("Task apps", sg.byTool)}${counts("Week of", sg.byWeek)}${counts("Page", sg.bySource)}</div>`,
    `${sg.total} signups from ${sg.people} people. <a href="/admin/signups.csv">Download all as CSV</a>`)
    + card("Latest 50", signupTable(sg.latest));
}

const SOURCE_WORDS: Record<QueueItem["source"], string> = { app: "Contact Support", beta: "Beta feedback", testflight: "TestFlight" };

/// The one queue: every message from the apps, beta testers and TestFlight,
/// newest first. mz answers in Starlings; the status here says where the
/// work on it stands. Agents get this queue later (spec §11.5).
function feedbackPage(v: AdminView): string {
  const f = v.feedback;
  if (!f) return card("Feedback", `<p class="warn">The support store does not answer.</p>`);
  const filters = [`<a href="/admin/feedback"${f.status === null ? ' aria-current="page"' : ""}>All</a>`,
    ...QUEUE_STATUSES.map((st) => `<a href="/admin/feedback?status=${st}"${f.status === st ? ' aria-current="page"' : ""}>${st} (${f.counts[st]})</a>`)].join(" · ");
  const rows = f.items.map((m) => {
    let d: Record<string, unknown> = {};
    try { d = m.diagnostics ? JSON.parse(m.diagnostics) as Record<string, unknown> : {}; } catch { d = {}; }
    const { appLog, extra, ...rest } = d as { appLog?: string; extra?: Record<string, unknown> };
    const meta = Object.entries({ ...rest, ...(extra ?? {}) }).map(([k, val]) => `<code>${esc(k)}</code> ${esc(String(val))}`).join(" · ");
    const opts = QUEUE_STATUSES.map((st) => `<option value="${st}"${st === m.status ? " selected" : ""}>${st}</option>`).join("");
    const who = m.reporterRef.startsWith("user:") ? `account <code>${esc(m.reporterRef.slice(5))}</code>` : esc(m.email ?? "signed out");
    return `<div class="note"><b>${esc(SOURCE_WORDS[m.source])}</b> <span class="dim">${day(m.createdAt)} · ${who} · ${m.state === "sent" ? "in Starlings" : "not yet in Starlings"}${m.replies ? ` · ${m.replies} replies` : ""}</span>
  <p style="white-space:pre-wrap">${esc(m.text)}</p>
  ${m.screenshot ? `<a href="/admin/feedback/${esc(m.id)}/screenshot"><img src="/admin/feedback/${esc(m.id)}/screenshot" alt="Screenshot" style="max-width:240px;max-height:240px;border-radius:8px;border:1px solid var(--line)"></a>` : ""}
  ${meta ? `<p class="dim" style="font-size:12px">${meta}</p>` : ""}
  ${m.requestId ? `<p class="dim" style="font-size:12px">Request id <code>${esc(m.requestId)}</code></p>` : ""}
  ${m.issue ? `<p><a href="${esc(issueUrl(m.issue))}">${esc(m.issue)}</a></p>` : ""}
  ${m.fixDraft ? `<details open><summary><b>Fix notice draft</b> <span class="dim">(you send it from Starlings)</span></summary><pre style="white-space:pre-wrap;font-size:12px">${esc(m.fixDraft)}</pre></details>` : ""}
  ${appLog ? `<details><summary class="dim">App log</summary><pre style="white-space:pre-wrap;font-size:11px">${esc(appLog)}</pre></details>` : ""}
  <form method="post" action="/admin/feedback/${esc(m.id)}"><label>Status<select name="status">${opts}</select></label> <label>Issue<input name="issue" value="${esc(m.issue ?? "")}" placeholder="septena/septena#123"></label><button>Save</button></form></div>`;
  });
  return card("Feedback", `<p>${filters}</p>${rows.join("") || `<p class="dim">Nothing here.</p>`}`,
    "Every message from Contact Support, the beta feedback button and TestFlight, newest first. Replies are written in Starlings.");
}

const PAGES: Record<AdminPage, (v: AdminView) => string> = {
  overview: overviewPage, website: websitePage, product: productPage, plans: plansPage, beta: betaPage, accounts: accountsPage, signups: signupsPage,
  feedback: feedbackPage,
};

export function renderAdmin(page: AdminPage, v: AdminView): string {
  return shell(page, v, PAGES[page](v));
}
