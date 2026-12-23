import type { Context } from "hono";
import { z } from "zod";
import type { Env } from "../env.js";
import { escapeHtml, logEvent, randomId, sha256Base64Url } from "../util.js";
import { BETA_CHECKLIST, BETA_MAILS } from "../generated/registries.js";
import { accountStoreFor } from "../store/AccountStore.js";
import { identityDirectoryFor } from "../store/identityDirectory.js";
import { BETA_ANSWERS, BETA_NAME_STYLES, type BetaAnswer, type BetaNameStyle, type BetaOpen, type BetaStory, type BetaTester, type BetaUsage, parseUsage } from "../store/betaInvites.js";
import { zPushBody, type Op } from "../store/ops.js";
import { parseRef, taskRefId } from "../core/index.js";
import { newTaskId } from "../tools/writeTasks.js";
import { supportStoreFor } from "../support/store.js";
import { addToPlayTesters, playConfigured } from "../support/playTesters.js";
import { es256Jwt } from "../vendor/factory/service-jwt.js";
import { PAGE_CSS } from "../shadow/oauth.js";
import { grantRow } from "../entitlement/entitlement.js";
import { plusLinkGrantId } from "../store/plusLinks.js";
import { betaGrantEnd, createPlusLink } from "./plusLinks.js";
import { signClaims, storeFor, verifyClaims } from "./session.js";
import { STORE_REVIEWER_ACCOUNT_ID } from "./storeReviewer.js";
import { FAVICON_LINK } from "../generated/brand.js";
import { MAIL_BRAND, renderMail, type Block, type Mail } from "./mailRender.js";

// The beta by invite code (ADR 0064, docs/BETA_ONBOARDING_SPEC.md).
//
// POST /v1/beta/join from septena.app/beta: check the code, add the email to
// the TestFlight group (Apple sends its own invite), write the tester, make
// the tester's plan link (a Pro grant, which reads as Plus, ADR 0093), send the welcome mail. The thank-you follows
// the email: `grantBetaAtSignIn` claims that link for the account that signs
// in with the address, and the link in the mail covers every other case.

type Ctx = Context<{ Bindings: Env }>;

const SITE = "https://septena.app";
const FROM = { email: "notify@septena.app", name: "Michell from Septena" };
const BRAND = MAIL_BRAND;
const render = renderMail;
const ORIGINS = new Set([SITE, "https://www.septena.app"]);
const DEV_ORIGIN = /^http:\/\/localhost:\d{2,5}$/;
const CHECKIN_AFTER_MS = 4 * 86_400_000;
const TRIES_PER_WINDOW = 5;
const TRY_WINDOW_MS = 10 * 60 * 1000;

export const zBetaJoinBody = z.object({
  email: z.string().trim().toLowerCase().max(254).email(),
  code: z.string().trim().min(1).max(64),
  /// Where the tester installs: TestFlight or Google Play. Older forms send none.
  platform: z.enum(["apple", "android"]).default("apple"),
  company: z.string().max(200).optional(),
}).strict();

// ---- App Store Connect ----

export function ascConfigured(env: Env): boolean {
  return Boolean(env.ASC_KEY_P8 && env.ASC_KEY_ID && env.ASC_ISSUER_ID && env.ASC_BETA_GROUP_ID && env.ASC_APP_ID);
}

async function ascToken(env: Env): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return es256Jwt({
    pem: env.ASC_KEY_P8!,
    keyId: env.ASC_KEY_ID!,
    typ: "JWT",
    claims: { iss: env.ASC_ISSUER_ID, iat: now, exp: now + 10 * 60, aud: "appstoreconnect-v1" },
  });
}

export async function asc(env: Env, method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; json: any }> {
  const res = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${await ascToken(env)}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json: any = {};
  try { json = text ? JSON.parse(text) : {}; } catch { /* keep {} */ }
  return { ok: res.ok, status: res.status, json };
}

/// Adds the email to the TestFlight group; Apple mails the invite. An email
/// that Apple already knows is added to the group and invited again.
/// Answers the tester id, or null when Apple refused.
export async function inviteToTestFlight(env: Env, email: string): Promise<string | null> {
  const group = env.ASC_BETA_GROUP_ID!;
  const made = await asc(env, "POST", "/v1/betaTesters", {
    data: {
      type: "betaTesters",
      attributes: { email },
      relationships: { betaGroups: { data: [{ type: "betaGroups", id: group }] } },
    },
  });
  if (made.ok) return String(made.json?.data?.id ?? "") || null;
  if (made.status !== 409) {
    logEvent("beta_asc_refused", { status: made.status, code: made.json?.errors?.[0]?.code });
    return null;
  }
  const found = await asc(env, "GET", `/v1/betaTesters?filter[email]=${encodeURIComponent(email)}&limit=1`);
  const id = found.ok ? String(found.json?.data?.[0]?.id ?? "") : "";
  if (!id) return null;
  await asc(env, "POST", `/v1/betaGroups/${group}/relationships/betaTesters`, { data: [{ type: "betaTesters", id }] });
  await resendInvite(env, id);
  return id;
}

async function resendInvite(env: Env, testerId: string): Promise<boolean> {
  const r = await asc(env, "POST", "/v1/betaTesterInvitations", {
    data: {
      type: "betaTesterInvitations",
      relationships: {
        app: { data: { type: "apps", id: env.ASC_APP_ID } },
        betaTester: { data: { type: "betaTesters", id: testerId } },
      },
    },
  });
  if (!r.ok) logEvent("beta_asc_resend_refused", { status: r.status });
  return r.ok;
}

// ---- POST /v1/beta/join ----

function cors(c: Ctx): Record<string, string> {
  const origin = c.req.header("Origin") ?? "";
  if (!ORIGINS.has(origin) && !DEV_ORIGIN.test(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export const betaJoinPreflight = (c: Ctx) => new Response(null, { status: 204, headers: cors(c) });

async function tooManyTries(env: Env, ip: string): Promise<boolean> {
  const bucket = Math.floor(Date.now() / TRY_WINDOW_MS);
  const key = `beta-join:${await sha256Base64Url(ip)}:${bucket}`;
  const n = Number.parseInt((await env.STATE.get(key)) ?? "0", 10) || 0;
  if (n >= TRIES_PER_WINDOW) return true;
  await env.STATE.put(key, String(n + 1), { expirationTtl: Math.ceil(TRY_WINDOW_MS / 1000) + 60 });
  return false;
}

export async function betaJoin(c: Ctx): Promise<Response> {
  const headers = cors(c);
  const answer = (status: number, body: Record<string, unknown>) =>
    c.json(body, status as 200, { ...headers, "Cache-Control": "no-store" });
  const accounts = accountStoreFor(c.env);
  if (!accounts) return answer(503, { error: "unavailable" });

  const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
  if (await tooManyTries(c.env, ip)) return answer(429, { error: "rate_limited" });

  const raw = await c.req.json().catch(() => null);
  const parsed = zBetaJoinBody.safeParse(raw);
  if (!parsed.success) {
    const emailBad = parsed.error.issues.some((i) => i.path[0] === "email");
    return answer(400, { error: emailBad ? "bad_email" : "bad_code" });
  }
  const { email, code, company, platform } = parsed.data;
  if (platform === "apple" ? !ascConfigured(c.env) : !playConfigured(c.env)) return answer(503, { error: "unavailable" });
  // Honeypot: people never see it. Answer like a wrong code.
  if (company) return answer(400, { error: "bad_code" });

  const start = await accounts.betaStartJoin(email, code);
  if (!start.ok) {
    logEvent("beta_join_refused", {});
    return answer(400, { error: "bad_code" });
  }
  if (start.state === "already_joined") {
    const had = start.tester;
    if (platform === "apple" && had.ascTesterId) await resendInvite(c.env, had.ascTesterId);
    // A tester who asks for the other platform gets it added. The join date stays.
    if (had.platform !== platform && had.platform !== "both") {
      const added = platform === "android" ? await addToPlayTesters(c.env, email) : Boolean(await inviteToTestFlight(c.env, email));
      if (!added) return answer(502, { error: platform === "android" ? "google_unavailable" : "apple_unavailable" });
      await accounts.betaAddPlatform(email, platform, null);
      c.executionCtx.waitUntil(sendMail(c.env, email, addedPlatformMail(platform, c.env.PLAY_OPTIN_URL)).catch((e) => logEvent("beta_after_join_failed", { error: String(e) })));
    }
    return answer(200, { state: "already_joined" });
  }

  const testerId = platform === "android" ? ((await addToPlayTesters(c.env, email)) ? "play" : null) : await inviteToTestFlight(c.env, email);
  const tester = await accounts.betaFinishJoin(email, start.codeId, testerId ? "invited" : "failed", platform === "android" ? null : testerId, platform);
  if (!testerId) return answer(502, { error: platform === "android" ? "google_unavailable" : "apple_unavailable" });
  logEvent("beta_joined", { codeId: start.codeId, platform });

  c.executionCtx.waitUntil(afterJoin(c.env, tester, start.codeLabel).catch((e) => logEvent("beta_after_join_failed", { error: String(e) })));
  return answer(200, { state: "joined" });
}

/// The plan link, the grant for an email account that already exists, and
/// the welcome mail. Runs after the answer: the person waits for none of it.
export async function afterJoin(env: Env, tester: BetaTester, codeLabel: string): Promise<void> {
  const accounts = accountStoreFor(env);
  if (!accounts) return;
  let linkUrl: string | null = null;
  if (!tester.planLinkId) {
    const made = await createPlusLink(env, { label: `beta: ${codeLabel}`.slice(0, 60), plan: "pro", months: null, maxUses: 1 });
    if (made) {
      const token = made.url.slice(made.url.lastIndexOf("/") + 1);
      await accounts.betaSetPlanLink(tester.email, made.link.id, await sha256Base64Url(token));
      linkUrl = made.url;
    }
  }
  // An account made with an email code keeps the address, so it gets the
  // grant now. Every other account gets it at its next sign-in or by link.
  const owner = await identityDirectoryFor(env)?.resolveIdentity("email", tester.email);
  if (owner) await grantBetaAtSignIn(env, owner.userId, tester.email, true);
  if (linkUrl && !tester.welcomeSentAt) {
    await sendMail(env, tester.email, welcomeMail(tester.email, linkUrl, tester.platform, env.PLAY_OPTIN_URL));
    await accounts.betaNoteWelcome(tester.email);
  }
}

import { grantBetaAtSignIn } from "./betaGrant.js";
export { grantBetaAtSignIn };

// ---- launch and the check-in ----

/// Sets the launch date (the App Store 1.0 release day, ADR 0064 amendment 7)
/// once, then writes the end date on each beta grant and mails each tester.
/// Answers false when the date was set before. Each grant and each mail is
/// stamped per tester when it is done (#1569), so a launch that stops partway
/// goes on at the next hourly sweep.
export async function setBetaLaunch(env: Env, at: number): Promise<boolean> {
  const accounts = accountStoreFor(env);
  if (!accounts) return false;
  if (!(await accounts.betaSetLaunch(at))) return false;
  logEvent("beta_launch_set", {});
  await runBetaLaunch(env);
  return true;
}

/// The launch grants and mails that are not done yet. Nothing before the
/// launch date is set.
export async function runBetaLaunch(env: Env, now = Date.now()): Promise<{ grants: number; mails: number }> {
  const accounts = accountStoreFor(env);
  const at = accounts ? await accounts.betaLaunchAt() : null;
  if (!accounts || at === null) return { grants: 0, mails: 0 };
  const expiresAt = betaGrantEnd(at);
  let grants = 0;
  for (const g of await accounts.betaLaunchGrantsDue()) {
    try {
      // No account holds the link yet: the claim writes the end date itself.
      if (g.userId) await storeFor(env, g.userId).putEntitlement(grantRow(plusLinkGrantId(g.linkId), "pro", expiresAt, "beta"), "admin");
      await accounts.betaNoteLaunch(g.email, "launchGrantAt", now);
      grants++;
    } catch (e) {
      logEvent("beta_launch_failed", { step: "grant", error: String(e) });
    }
  }
  let mails = 0;
  if (env.EMAIL) {
    for (const t of await accounts.betaLaunchMailsDue()) {
      const story = t.storySentAt !== null ? (await accounts.betaStoryForToken(t.storyTokenHash ?? ""))?.story : null;
      if (await sendMail(env, t.email, launchMail(expiresAt, t.grantedUserId === null, t.storySentAt !== null && !story))) {
        await accounts.betaNoteLaunch(t.email, "launchMailAt", now);
        mails++;
      }
    }
  }
  if (grants || mails) logEvent("beta_launch_sent", { grants, mails });
  return { grants, mails };
}

/// How old a tester's measurement may get before the sweep reads it again.
const USAGE_REFRESH_MS = 6 * 60 * 60 * 1000;

/// Hourly: the day-4 check-in and the day-7 question, once per tester, and a
/// fresh measurement for the testers whose reading is oldest. It seeds no
/// project (ADR 0079): an app that still shows the project asks for it on
/// `GET /v1/beta`.
export async function sweepBeta(env: Env, now = Date.now()): Promise<void> {
  const accounts = accountStoreFor(env);
  if (!accounts) return;
  for (const t of await accounts.betaStaleUsage(now - USAGE_REFRESH_MS)) {
    await refreshBetaUsage(env, t, now).catch((e) => logEvent("beta_usage_failed", { error: String(e) }));
  }
  await runBetaLaunch(env, now).catch((e) => logEvent("beta_launch_failed", { error: String(e) }));
  if (!env.EMAIL) return;
  const due = await accounts.betaTakeCheckinsDue(now - CHECKIN_AFTER_MS, now);
  for (const t of due) {
    // The plan link URL is not stored (only its hash), so the reminder
    // points at the welcome mail, which holds it.
    const url = await betaUnsubscribeUrl(env, t.email, now);
    await sendMail(env, t.email, checkinMail(t.grantedUserId === null, url), url);
  }
  await sendQuestions(env, now);
  await sendStories(env, now);
}

// ---- the mails ----

/// Sends one beta mail. True when the provider took it. A nudge carries the
/// List-Unsubscribe header (RFC 8058) with its unsubscribe link.
async function sendMail(env: Env, to: string, mail: Mail, unsubscribeUrl?: string): Promise<boolean> {
  if (!env.EMAIL) return false;
  try {
    await env.EMAIL.send({
      from: FROM, to, subject: mail.subject, text: mail.text, html: mail.html,
      ...(unsubscribeUrl ? { headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}),
    });
    return true;
  } catch (e) {
    logEvent("beta_mail_failed", { subject: mail.subject, error: String(e) });
    return false;
  }
}

const FEEDBACK = `${SITE}/support?from=beta&page=%2Fbeta#contact`;

const date = (ms: number) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(ms);

// The text of every beta mail is registry/beta-mails.json (#1569).
type BetaMailId = keyof typeof BETA_MAILS.mails;
type BetaSlot = "install" | "checklist" | "answers" | "questions";
type BlockSpec = { p?: string; slot?: BetaSlot; button?: string; href?: string; when?: "unclaimed" | "storyOpen" };

const fill = (text: string, vars: Record<string, string>) => text.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

/// One beta mail from the registry. A nudge (`transactional: false`) needs
/// its unsubscribe link and gets the unsubscribe line.
export function betaMail(id: BetaMailId, opts: {
  vars?: Record<string, string>;
  when?: Partial<Record<"unclaimed" | "storyOpen", boolean>>;
  slots?: Partial<Record<BetaSlot, Block[]>>;
  unsubscribeUrl?: string;
} = {}): Mail {
  const spec = BETA_MAILS.mails[id];
  const vars = { storySubject: BETA_MAILS.mails.story.subject, ...opts.vars };
  const blocks: Block[] = [];
  for (const b of spec.blocks as readonly BlockSpec[]) {
    if (b.when && !opts.when?.[b.when]) continue;
    if (b.slot) {
      const filled = opts.slots?.[b.slot];
      if (!filled) throw new Error(`${id} needs the ${b.slot} slot`);
      blocks.push(...filled);
    } else if (b.button) {
      blocks.push({ button: b.button, href: fill(b.href!, vars) });
    } else {
      blocks.push({ p: fill(b.p!, vars) });
    }
  }
  if (!spec.transactional) {
    if (!opts.unsubscribeUrl) throw new Error(`${id} needs an unsubscribe link`);
    blocks.push({ small: fill(BETA_MAILS.unsubscribe.line, { url: opts.unsubscribeUrl }) });
  }
  return render(fill(spec.subject, vars), blocks);
}

/// How a tester installs. Apple mails the TestFlight invite itself. Google
/// sends nothing: the tester opens the Play opt-in link with the Google
/// account of the phone, taps Become a tester, then installs from Play.
const installSteps = (platform: "apple" | "android" | "both", optInUrl: string | undefined): Block[] => {
  const apple = BETA_MAILS.install.apple;
  const android = optInUrl ? fill(BETA_MAILS.install.android, { optInUrl }) : BETA_MAILS.install.androidLater;
  return (platform === "android" ? [android] : platform === "both" ? [apple, android] : [apple]).map((p) => ({ p }));
};

export function addedPlatformMail(platform: "apple" | "android", optInUrl: string | undefined): Mail {
  return betaMail("addedPlatform", { slots: { install: installSteps(platform, optInUrl) } });
}

export function welcomeMail(email: string, linkUrl: string, platform: "apple" | "android" | "both" = "apple", optInUrl?: string): Mail {
  return betaMail("welcome", {
    vars: { email, claimUrl: linkUrl },
    slots: {
      install: installSteps(platform, optInUrl),
      checklist: [{ ol: BETA_CHECKLIST.items.map((i) => `**${absoluteLinks(i.title)}.** ${i.try}`) }],
    },
  });
}

export function checkinMail(unclaimed: boolean, unsubscribeUrl: string): Mail {
  return betaMail("checkin", { when: { unclaimed }, unsubscribeUrl });
}

export function launchMail(expiresAt: number, unclaimed: boolean, storyOpen = false): Mail {
  return betaMail("launch", { vars: { endDate: date(expiresAt) }, when: { unclaimed, storyOpen } });
}

// ---- the beta unsubscribe (#1569): GET shows a button, POST stores ----

const UNSUB_PREFIX = "bu1";
const UNSUB_TTL_S = 365 * 86_400;
const BU = BETA_MAILS.unsubscribe;

export async function betaUnsubscribeUrl(env: Env, email: string, now = Date.now()): Promise<string> {
  const token = await signClaims(env, UNSUB_PREFIX, { sub: email, exp: Math.floor(now / 1000) + UNSUB_TTL_S });
  return `${env.API_PUBLIC_URL}/mail/beta-unsubscribe/${token}`;
}

async function unsubscribeEmail(c: Ctx): Promise<string | null> {
  const claims = await verifyClaims(c.env, UNSUB_PREFIX, c.req.param("token") ?? "");
  return typeof claims?.sub === "string" ? claims.sub : null;
}

const unsubscribeGone = () => answerPage("Septena", `<h1>${escapeHtml(BU.goneTitle)}</h1><p>${escapeHtml(BU.goneBody)}</p>`, 404);

/// GET /mail/beta-unsubscribe/:token. Nothing is stored, so a mail scanner
/// that opens the link changes nothing.
export async function betaUnsubscribePage(c: Ctx): Promise<Response> {
  if (!(await unsubscribeEmail(c))) return unsubscribeGone();
  return answerPage("Septena", `<h1>${escapeHtml(BU.askTitle)}</h1><p>${escapeHtml(BU.askBody)}</p>
  <form method="post" action="/mail/beta-unsubscribe/${escapeHtml(c.req.param("token") ?? "")}"><button type="submit">${escapeHtml(BU.askButton)}</button></form>`);
}

/// POST /mail/beta-unsubscribe/:token: the button, and the one-click
/// unsubscribe of mail apps (RFC 8058).
export async function betaUnsubscribeSave(c: Ctx): Promise<Response> {
  const email = await unsubscribeEmail(c);
  const accounts = accountStoreFor(c.env);
  if (!email || !accounts) return unsubscribeGone();
  if (await accounts.betaOptOut(email)) logEvent("beta_unsubscribed", {});
  return answerPage("Septena", `<h1>${escapeHtml(BU.doneTitle)}</h1><p>${escapeHtml(BU.doneBody)}</p>`);
}

// ---- the checklist in the app (registry/beta.json, spec §7) ----

const LINK = /\[([^\]]+)\]\(([^)]+)\)/g;
/// A title links its key words to their septena.app page in Markdown. The
/// apps draw text, so they get the words alone.
export const plainTitle = (title: string) => title.replace(LINK, "$1");
const absoluteLinks = (title: string) => title.replace(LINK, (_m, label, href) => `[${label}](${SITE}${href})`);
const titleLinks = (title: string) => [...title.matchAll(LINK)].map(([, label, href]) => ({ label, url: `${SITE}${href}` }));

export const BETA_PLATFORMS = ["ios", "ipados", "macos", "web", "android", "windows", "linux"] as const;
export const BETA_ITEM_IDS = BETA_CHECKLIST.items.map((i) => i.id);

/// `platform` is still asked for so older builds keep their URL; the
/// answer no longer depends on it.
/// `checklist=page`: the app shows the checklist on its Beta page (ADR 0079).
/// Without it the server keeps the older behavior for apps that still show
/// the checklist as a project: it seeds the project once.
export const zBetaQuery = z.object({ platform: z.enum(BETA_PLATFORMS), checklist: z.literal("page").optional() }).strict();

/// The card on Today was closed (`dismissCard: true`) or brought back from
/// Settings ▸ Beta (`false`), or the tester ticked or unticked one checklist
/// item by hand (ADR 0079; the checklist sits on the card since 2026-12-07).
export const zBetaProgressBody = z.union([
  z.object({ dismissCard: z.boolean() }).strict(),
  z.object({ item: z.enum(BETA_ITEM_IDS as [string, ...string[]]), ticked: z.boolean() }).strict(),
]);

/// The server writes the seed as itself, never as the user or an agent.
export const BETA_SEED_ACTOR = "system:beta";

/// The ops that write the beta project: one project with the registry notes
/// and one open task per item, with one `about` reference per link in its
/// title. Checked against the push schema like any app push.
export function betaSeedOps(now = new Date(), audience: BetaAudience = "code"): { ops: Op[]; projectId: string; taskIds: Record<string, string> } {
  const at = now.toISOString();
  const day = at.slice(0, 10);
  const opId = opIds();
  const projectId = newTaskId();
  const ops: Op[] = [{
    clientOpId: opId(), op: "upsert", entity: "project", id: projectId,
    fields: { title: BETA_CHECKLIST.project.title, status: "active", notes: BETA_CHECKLIST.project.notes, created: day },
  }];
  const taskIds: Record<string, string> = {};
  betaItems(audience).forEach(({ item, i }) => {
    taskIds[item.id] = itemOps(ops, opId, item, i + 1, projectId, new Set([projectId, ...Object.values(taskIds)]), at);
  });
  zPushBody.parse({ ops });
  return { ops, projectId, taskIds };
}

function opIds(): () => string {
  const base = `beta-${randomId(12).replace(/[^A-Za-z0-9_-]/g, "x")}`;
  let n = 0;
  return () => `${base}-${n++}`;
}

/// One item's task and its references, pushed onto `ops`. Answers the task id.
function itemOps(ops: Op[], opId: () => string, item: (typeof BETA_CHECKLIST.items)[number], position: number, projectId: string, taken: Set<string>, at: string): string {
  let id = newTaskId();
  while (taken.has(id)) id = newTaskId();
  ops.push({
    clientOpId: opId(), op: "upsert", entity: "task", id,
    fields: {
      title: plainTitle(item.title), status: "open", project: projectId, notes: item.try,
      created: at.slice(0, 10), createdAt: at, touchedAt: at, source: "app", position,
    },
  });
  titleLinks(item.title).forEach((link, j) => {
    const key = parseRef(link.url).key;
    ops.push({
      clientOpId: opId(), op: "upsert", entity: "taskRef", id: taskRefId(id, key, 0),
      fields: { taskId: id, key, role: "about", snapshot: { title: link.label, url: link.url }, position: j + 1, createdAt: at },
    });
  });
  return id;
}

/// Who a seed is for: a code tester gets every item; an open-beta account
/// (ADR 0078) gets no item marked `codeOnly` (the day-14 questions go by mail
/// to code testers only).
export type BetaAudience = "code" | "open";

type ChecklistItem = (typeof BETA_CHECKLIST.items)[number];
const isCodeOnly = (item: ChecklistItem) => (item as { codeOnly?: boolean }).codeOnly === true;

/// The registry items for an audience, each with its registry position.
export const betaItems = (audience: BetaAudience) =>
  BETA_CHECKLIST.items.map((item, i) => ({ item, i })).filter(({ item }) => audience === "code" || !isCodeOnly(item));

/// Items added to the registry after an account was seeded went at the end
/// of the seeded project. Since ADR 0079 (decision 4) new items show on the
/// Beta page only, so nothing calls this; it stays for the record of §7.1.
/// Never throws.
export async function topUpSeed(env: Env, userId: string, projectId: string, taskIdsJson: string, audience: BetaAudience, now: Date): Promise<Record<string, string> | null> {
  const taskIds = JSON.parse(taskIdsJson) as Record<string, string>;
  const missing = betaItems(audience).filter(({ item }) => !(item.id in taskIds));
  if (!missing.length) return null;
  try {
    const store = storeFor(env, userId);
    if (!(await store.projectLive(projectId))) return null;
    const at = now.toISOString();
    const opId = opIds();
    const ops: Op[] = [];
    const taken = new Set([projectId, ...Object.values(taskIds)]);
    for (const { item, i } of missing) {
      const id = itemOps(ops, opId, item, i + 1, projectId, taken, at);
      taken.add(id);
      taskIds[item.id] = id;
    }
    zPushBody.parse({ ops });
    const { result } = await store.push(ops, BETA_SEED_ACTOR, "beta checklist");
    if (result.results.some((r) => r.status !== "applied")) throw new Error("refused");
    logEvent("beta_topped_up", { items: missing.length, audience });
    return taskIds;
  } catch (e) {
    logEvent("beta_top_up_failed", { error: String(e) });
    return null;
  }
}

/// A code tester's top-up (spec §7.1). Unused since ADR 0079. Never throws.
export async function topUpBetaProject(env: Env, tester: BetaTester, now = new Date()): Promise<BetaTester> {
  if (!tester.grantedUserId || !tester.seedProjectId || !tester.seedTaskIds) return tester;
  const taskIds = await topUpSeed(env, tester.grantedUserId, tester.seedProjectId, tester.seedTaskIds, "code", now);
  if (!taskIds) return tester;
  await accountStoreFor(env)?.betaFinishSeed(tester.email, tester.seedProjectId, taskIds);
  return { ...tester, seedTaskIds: JSON.stringify(taskIds) };
}

/// Seeds the beta project into a tester's account, once. Never throws: a
/// sign-in or a claim must not fail on this. A deleted project does not come
/// back (`seededAt` stays).
export async function seedBetaProject(env: Env, userId: string): Promise<void> {
  const accounts = accountStoreFor(env);
  if (!accounts) return;
  let email: string | null = null;
  try {
    const tester = await accounts.betaTakeSeed(userId);
    if (!tester) return;
    email = tester.email;
    const { ops, projectId, taskIds } = betaSeedOps();
    const { result } = await storeFor(env, userId).push(ops, BETA_SEED_ACTOR, "beta checklist");
    if (result.results[0]?.status !== "applied") throw new Error(`project ${result.results[0]?.status}`);
    await accounts.betaFinishSeed(tester.email, projectId, taskIds);
    logEvent("beta_seeded", { userId, refused: result.results.filter((r) => r.status !== "applied").length });
  } catch (e) {
    logEvent("beta_seed_failed", { userId, error: String(e) });
    if (email) await accounts.betaDropSeed(email).catch(() => undefined);
  }
}

/// Reads what the tester did from their account and stores it on the tester
/// row (the admin page counts from there). Null when the account is not a
/// tester's.
export async function refreshBetaUsage(env: Env, tester: BetaTester, now = Date.now()): Promise<BetaUsage | null> {
  const accounts = accountStoreFor(env);
  const userId = tester.grantedUserId;
  if (!accounts || !userId) return null;
  const usage = await storeFor(env, userId).betaUsage({
    seededTaskIds: tester.seedTaskIds ? JSON.parse(tester.seedTaskIds) as Record<string, string> : {},
    seededProjectId: tester.seedProjectId,
    joinedAt: tester.joinedAt,
    now,
  });
  // The two asks (spec §7.2) are measured outside the task store.
  const [feedbackAt, story] = await Promise.all([
    supportStoreFor(env)?.firstInboundAt(`user:${userId}`).catch(() => null) ?? null,
    accounts.betaStory(tester.email).catch(() => null),
  ]);
  usage.did.feedback = feedbackAt ?? null;
  usage.did.quote = story?.submittedAt ?? null;
  return accounts.betaSaveUsage(tester.email, usage, now);
}

/// The open beta starts with the accounts made from this time on (ADR 0078,
/// deployed 2026-12-04). Older accounts are never enrolled, so none gets a
/// second welcome project after its starter project.
export const BETA_OPEN_SINCE = Date.parse("2026-12-04T00:00:00Z");

/// The end of the open beta (ADR 0078 amendment, 2026-12-09): accounts made
/// at or after `BETA_OPEN_UNTIL` (an ISO date) are not enrolled. Null when
/// the var is unset, so the open beta has no end. A value that does not
/// parse ends enrolment now (fail closed) and logs.
export function betaOpenUntil(env: Env): number | null {
  const raw = env.BETA_OPEN_UNTIL?.trim();
  if (!raw) return null;
  const t = Date.parse(raw);
  if (Number.isNaN(t)) {
    logEvent("beta_open_until_invalid", { value: raw });
    return 0;
  }
  return t;
}

/// The App Review demo accounts (ADR 0055 store reviewer, and the
/// REVIEWER_ACCOUNT_ID demo account) are never beta members: a reviewer
/// must see the app a customer sees.
export function isReviewerAccount(env: Env, userId: string): boolean {
  return userId === STORE_REVIEWER_ACCOUNT_ID || (!!env.REVIEWER_ACCOUNT_ID && userId === env.REVIEWER_ACCOUNT_ID);
}

/// Enrolls a new account in the open beta and seeds its project, once
/// (ADR 0078): only while its first run has not finished and it holds no
/// project. Never throws. Answers the row, or null when the account is not
/// enrolled.
export async function seedOpenBeta(env: Env, userId: string, now = Date.now(), page = false): Promise<BetaOpen | null> {
  const accounts = accountStoreFor(env);
  if (!accounts) return null;
  let taken = false;
  const until = betaOpenUntil(env);
  try {
    if (isReviewerAccount(env, userId)) return null;
    if (!(await accounts.betaOpenEligible(userId, BETA_OPEN_SINCE, until))) return null;
    const store = storeFor(env, userId);
    // An app with the Beta page (ADR 0079) enrolls the account and seeds
    // nothing: the app gives it the starter project. Only the first run
    // must still be open.
    if (page) {
      if (!(await store.firstRunOpen())) return null;
      const row = await accounts.betaOpenTake(userId, BETA_OPEN_SINCE, now, until);
      if (row) logEvent("beta_open_enrolled", { userId });
      return row;
    }
    if (!(await store.betaFresh())) return null;
    if (!(await accounts.betaOpenTake(userId, BETA_OPEN_SINCE, now, until))) return null;
    taken = true;
    const { ops, projectId, taskIds } = betaSeedOps(new Date(now), "open");
    const { result } = await store.push(ops, BETA_SEED_ACTOR, "beta checklist");
    if (result.results[0]?.status !== "applied") throw new Error(`project ${result.results[0]?.status}`);
    await accounts.betaOpenFinishSeed(userId, projectId, taskIds);
    logEvent("beta_open_seeded", { userId });
    return await accounts.betaOpenForUser(userId);
  } catch (e) {
    logEvent("beta_open_seed_failed", { userId, error: String(e) });
    if (taken) await accounts.betaOpenDrop(userId).catch(() => undefined);
    return null;
  }
}

/// The Today card copy, the same for every member. An app that sends
/// `checklist=page` (ADR 0079) shows the checklist on the card itself.
function cardCopy(page: boolean) {
  const { cardTitle, cardBody, cardOpen, cardDismiss, cardBodyPage, cardOpenPage } = BETA_CHECKLIST.copy;
  return page
    ? { cardTitle, cardBody: cardBodyPage, cardOpen: cardOpenPage, cardDismiss }
    : { cardTitle, cardBody, cardOpen, cardDismiss };
}

/// One checklist item on the Beta page: when the account first did it
/// (measured), and whether it is ticked (by hand, or its seeded task done).
export interface BetaItemState { id: string; did: number | null; ticked: boolean }

function itemStates(audience: BetaAudience, did: Record<string, number | null>, seededTicked: Record<string, boolean>, ticks: Record<string, boolean>): BetaItemState[] {
  return betaItems(audience).map(({ item }) => ({
    id: item.id,
    did: did[item.id] ?? null,
    ticked: ticks[item.id] ?? seededTicked[item.id] ?? false,
  }));
}

/// GET /v1/beta. A code tester (ADR 0064) and every new account (the open
/// beta, ADR 0078) are members; every other account gets `{ member: false }`,
/// so the app shows nothing. With `page` (ADR 0079) the answer carries the
/// checklist items for the Beta page and the server seeds no project: the
/// first call only enrolls. Without it, an older app gets the seeded project
/// as before (ADR 0078), so its first run is never empty. The App Review
/// demo accounts always get `{ member: false }`.
export async function betaState(env: Env, userId: string, ctx?: { waitUntil(p: Promise<unknown>): void }, page = false) {
  const accounts = accountStoreFor(env);
  if (!accounts || isReviewerAccount(env, userId)) return { member: false as const };
  let tester = await accounts.betaForUser(userId);
  if (!tester) return openBetaState(env, userId, page);
  if (tester.seededAt === null) {
    // The Beta page takes the place of the project: mark the seed as taken
    // so an older app on another device never adds the project later.
    if (page) await accounts.betaTakeSeed(userId);
    else await seedBetaProject(env, userId);
    tester = (await accounts.betaForUser(userId)) ?? tester;
  }
  const refresh = refreshBetaUsage(env, tester).catch((e) => logEvent("beta_usage_failed", { error: String(e) }));
  if (ctx) ctx.waitUntil(refresh); else await refresh;
  const base = {
    member: true as const,
    projectId: tester.seedProjectId,
    cardDismissedAt: tester.cardDismissedAt,
    copy: cardCopy(page),
  };
  if (!page) return base;
  // The page reads the last stored measurement; the refresh above renews it.
  const usage = parseUsage(tester.usage);
  const ticks = await accounts.betaTicks(userId);
  return { ...base, items: itemStates("code", usage?.did ?? {}, usage?.ticked ?? {}, ticks) };
}

async function openBetaState(env: Env, userId: string, page: boolean) {
  const accounts = accountStoreFor(env)!;
  const open = (await accounts.betaOpenForUser(userId)) ?? (await seedOpenBeta(env, userId, Date.now(), page));
  if (!open) return { member: false as const };
  const base = {
    member: true as const,
    projectId: open.seedProjectId,
    cardDismissedAt: open.cardDismissedAt,
    copy: cardCopy(page),
  };
  if (!page) return base;
  // The open beta stores no measurement (spec §7.6): read it now. A new
  // account holds little, so this stays cheap.
  const [usage, feedbackAt, ticks] = await Promise.all([
    storeFor(env, userId).betaUsage({
      seededTaskIds: open.seedTaskIds ? JSON.parse(open.seedTaskIds) as Record<string, string> : {},
      seededProjectId: open.seedProjectId,
      joinedAt: open.enrolledAt,
    }).catch(() => null),
    supportStoreFor(env)?.firstInboundAt(`user:${userId}`).catch(() => null) ?? null,
    accounts.betaTicks(userId),
  ]);
  const did = { ...(usage?.did ?? {}), feedback: feedbackAt ?? null };
  return { ...base, items: itemStates("open", did, usage?.ticked ?? {}, ticks) };
}

/// POST /v1/beta/progress. False when the account is in neither beta.
export async function betaProgress(env: Env, userId: string, body: z.infer<typeof zBetaProgressBody>): Promise<boolean> {
  const accounts = accountStoreFor(env);
  if (!accounts) return false;
  if ("dismissCard" in body) return body.dismissCard ? accounts.betaDismissCard(userId) : accounts.betaRestoreCard(userId);
  return accounts.betaSetTick(userId, body.item, body.ticked);
}

// ---- the day-7 question (Sean Ellis) ----

const ANSWER_TOKEN_RE = /^ba_[A-Za-z0-9_-]{32}$/;
const ANSWER_LABEL: Record<BetaAnswer, string> = {
  very: "Very disappointed",
  somewhat: "Somewhat disappointed",
  not: "Not disappointed",
};
export const BETA_QUESTION_AFTER_MS = 7 * 86_400_000;

export function questionMail(answerUrl: (a: BetaAnswer) => string, unsubscribeUrl: string): Mail {
  return betaMail("question", {
    slots: { answers: BETA_ANSWERS.map((a) => ({ button: ANSWER_LABEL[a], href: answerUrl(a) })) },
    unsubscribeUrl,
  });
}

/// Mails the question to the testers who joined a week ago, once each.
async function sendQuestions(env: Env, now: number): Promise<void> {
  const accounts = accountStoreFor(env);
  if (!accounts) return;
  for (const t of await accounts.betaQuestionsDue(now - BETA_QUESTION_AFTER_MS)) {
    const token = `ba_${randomId(24)}`;
    if (!(await accounts.betaTakeQuestion(t.email, await sha256Base64Url(token), now))) continue;
    const url = await betaUnsubscribeUrl(env, t.email, now);
    await sendMail(env, t.email, questionMail((a) => `${env.API_PUBLIC_URL}/beta/answer/${token}?a=${a}`, url), url);
  }
}

export function answerPage(title: string, main: string, status = 200, extraCss = ""): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title>${FAVICON_LINK}
<style>${PAGE_CSS}
  button { width: 100%; padding: 12px; border: 0; border-radius: 10px; background: ${BRAND.light}; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
  form { margin: 0 0 14px; }${extraCss}
</style></head><body><main class="card">${main}</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    },
  });
}

const goneAnswer = () => answerPage("Septena", "<h1>This link no longer works</h1><p>It may be from an older mail.</p>", 404);

async function answerToken(c: Ctx): Promise<string | null> {
  const token = c.req.param("token") ?? "";
  if (!ANSWER_TOKEN_RE.test(token)) return null;
  return (await accountStoreFor(c.env)?.betaHasAnswerToken(await sha256Base64Url(token))) ? token : null;
}

const zAnswer = z.enum(BETA_ANSWERS);

/// GET /beta/answer/:token?a=…: shows the answer and a button. Nothing is
/// stored, so a mail scanner that opens the link answers nothing.
export async function betaAnswerPage(c: Ctx): Promise<Response> {
  const token = await answerToken(c);
  const a = zAnswer.safeParse(c.req.query("a"));
  if (!token || !a.success) return goneAnswer();
  return answerPage("Septena", `<h1>How would you feel if you could no longer use Septena?</h1>
  <p>Your answer: <strong>${escapeHtml(ANSWER_LABEL[a.data])}</strong>.</p>
  <form method="post" action="/beta/answer/${token}"><input type="hidden" name="a" value="${a.data}"><button type="submit">Send my answer</button></form>`);
}

/// POST /beta/answer/:token: stores the answer; a later one replaces it.
export async function betaAnswerSave(c: Ctx): Promise<Response> {
  const token = await answerToken(c);
  const a = zAnswer.safeParse((await c.req.parseBody()).a);
  if (!token || !a.success) return goneAnswer();
  await accountStoreFor(c.env)!.betaAnswer(await sha256Base64Url(token), a.data);
  logEvent("beta_answered", { answer: a.data });
  return answerPage("Septena", `<h1>Thank you</h1>
  <p>I have your answer. If something made you pick it, I would like to hear it.</p>
  <p><a href="${FEEDBACK}">Send a note</a></p>`);
}

// ---- the day-14 questions: a quote, if the tester wants (spec §8) ----

const STORY_TOKEN_RE = /^bs_[A-Za-z0-9_-]{32}$/;
export const BETA_STORY_AFTER_MS = 14 * 86_400_000;
export const STORY_SUBJECT = BETA_MAILS.mails.story.subject;
const TEXT_MAX = 600;
const QUOTE_MAX = 400;
const NAME_MAX = 80;

/// The questions, the same for every tester, in this order. Only `quote`
/// can reach the site, and only with consent.
export const STORY_QUESTIONS = [
  { key: "usedFor", label: "What did you use Septena for?", hint: "Work, home, a side project. This stays with me." },
  { key: "changed", label: "What changed for you, if anything?", hint: "This stays with me." },
  { key: "almostStopped", label: "What almost made you stop?", hint: "This stays with me." },
  { key: "quote", label: "What would you tell a friend about Septena?", hint: "One or two sentences. With your yes below, I may show it on septena.app." },
] as const;

const NAME_STYLE_LABEL: Record<BetaNameStyle, string> = {
  full: "My full name",
  initial: "First name and initial",
  anonymous: "No name: “A beta tester”",
};

export function storyMail(url: string, unsubscribeUrl: string): Mail {
  return betaMail("story", {
    vars: { url },
    slots: { questions: [{ ol: STORY_QUESTIONS.map((q) => q.label) }] },
    unsubscribeUrl,
  });
}

/// Mails the questions to the testers who joined two weeks ago, once each.
async function sendStories(env: Env, now: number): Promise<void> {
  const accounts = accountStoreFor(env);
  if (!accounts) return;
  for (const t of await accounts.betaStoriesDue(now - BETA_STORY_AFTER_MS)) {
    const token = `bs_${randomId(24)}`;
    if (!(await accounts.betaTakeStory(t.email, await sha256Base64Url(token), now))) continue;
    const unsubscribe = await betaUnsubscribeUrl(env, t.email, now);
    await sendMail(env, t.email, storyMail(`${env.API_PUBLIC_URL}/beta/story/${token}`, unsubscribe), unsubscribe);
  }
}

const STORY_CSS = `
  .card { max-width: 520px; }
  label { display: block; font-size: 15px; font-weight: 600; margin: 0 0 4px; }
  .hint { display: block; font-size: 13px; font-weight: 400; color: #777; margin: 0 0 6px; }
  textarea, input[type=text] { width: 100%; box-sizing: border-box; font: inherit; font-size: 15px; padding: 9px 11px; border-radius: 9px;
    border: 1px solid #d0d0d0; background: transparent; color: inherit; margin: 0 0 16px; }
  textarea { min-height: 84px; resize: vertical; }
  fieldset { border: 0; padding: 0; margin: 0 0 16px; }
  .choice { display: flex; gap: 8px; align-items: baseline; font-weight: 400; margin: 0 0 6px; }
  .err { color: #c0392b; }
  @media (prefers-color-scheme: dark) { textarea, input[type=text] { border-color: #3a3a3a; } .hint { color: #888; } }`;

function storyForm(token: string, story: BetaStory | null, error?: string): Response {
  const v = (k: keyof BetaStory) => escapeHtml(String(story?.[k] ?? ""));
  const style = story?.nameStyle ?? "initial";
  const fields = STORY_QUESTIONS.map((q) => `<label for="${q.key}">${escapeHtml(q.label)}<span class="hint">${escapeHtml(q.hint)}</span></label>
  <textarea id="${q.key}" name="${q.key}" maxlength="${q.key === "quote" ? QUOTE_MAX : TEXT_MAX}">${v(q.key)}</textarea>`).join("\n");
  const styles = BETA_NAME_STYLES.map((s) => `<label class="choice"><input type="radio" name="nameStyle" value="${s}"${s === style ? " checked" : ""}> ${escapeHtml(NAME_STYLE_LABEL[s])}</label>`).join("");
  return answerPage("Septena", `<h1>Four questions about your two weeks</h1>
  <p>Answer as many as you like. Your year of Plus is yours either way.</p>
  ${error ? `<p class="err">${escapeHtml(error)}</p>` : ""}
  <form method="post" action="/beta/story/${token}">
  ${fields}
  <fieldset><label class="choice"><input type="checkbox" name="consent" value="yes"${story?.consent ? " checked" : ""}> Yes, you may show my answer to the last question on septena.app. You may shorten it.</label></fieldset>
  <label for="name">Your name<span class="hint">Only used with the quote.</span></label>
  <input type="text" id="name" name="name" maxlength="${NAME_MAX}" value="${v("name")}">
  <fieldset><span class="hint">Show the quote with</span>${styles}</fieldset>
  <label for="role">What you do, or where<span class="hint">Optional, for example “Product designer, Lisbon”.</span></label>
  <input type="text" id="role" name="role" maxlength="${NAME_MAX}" value="${v("role")}">
  <button type="submit">Send my answers</button>
  </form>
  <p class="small">To take your quote back, clear the box and send again.</p>`, 200, STORY_CSS);
}

async function storyToken(c: Ctx): Promise<{ token: string; hash: string } | null> {
  const token = c.req.param("token") ?? "";
  if (!STORY_TOKEN_RE.test(token)) return null;
  const hash = await sha256Base64Url(token);
  return (await accountStoreFor(c.env)?.betaStoryForToken(hash)) ? { token, hash } : null;
}

const optText = (max: number) => z.string().transform((s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim())
  .pipe(z.string().max(max)).transform((s) => s || null).optional().transform((s) => s ?? null);

export const zStoryForm = z.object({
  usedFor: optText(TEXT_MAX),
  changed: optText(TEXT_MAX),
  almostStopped: optText(TEXT_MAX),
  quote: optText(QUOTE_MAX),
  consent: z.literal("yes").optional().transform((v) => v === "yes"),
  name: optText(NAME_MAX),
  nameStyle: z.enum(BETA_NAME_STYLES).optional().transform((v) => v ?? "initial"),
  role: optText(NAME_MAX),
});

/// GET /beta/story/:token: the form, with the tester's answers so far.
/// Nothing is stored, so a mail scanner that opens the link answers nothing.
export async function betaStoryPage(c: Ctx): Promise<Response> {
  const t = await storyToken(c);
  if (!t) return goneAnswer();
  return storyForm(t.token, (await accountStoreFor(c.env)!.betaStoryForToken(t.hash))?.story ?? null);
}

/// POST /beta/story/:token: stores the answers; a later send replaces them.
export async function betaStorySave(c: Ctx): Promise<Response> {
  const t = await storyToken(c);
  if (!t) return goneAnswer();
  const raw = await c.req.parseBody();
  const parsed = zStoryForm.safeParse(Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "string")));
  const accounts = accountStoreFor(c.env)!;
  const had = (await accounts.betaStoryForToken(t.hash))?.story ?? null;
  if (!parsed.success) return storyForm(t.token, had, "One of the answers is too long. Shorten it and send again.");
  const input = parsed.data;
  if (!input.usedFor && !input.changed && !input.almostStopped && !input.quote) {
    return storyForm(t.token, had, "Answer at least one question, then send.");
  }
  if (input.consent && !input.quote) return storyForm(t.token, had, "There is no quote to show yet. Answer the last question, or clear the box.");
  await accounts.betaSaveStory(t.hash, input);
  logEvent("beta_story", { consent: input.consent, quote: Boolean(input.quote) });
  return answerPage("Septena", `<h1>Thank you</h1>
  <p>I have your answers and I read every one.${input.consent ? " I may shorten your quote before it goes on septena.app." : ""}</p>
  <p>You can change them, or take your quote back, with the link in my mail.</p>`);
}

// ---- GET /v1/testimonials: the quotes the site shows ----

export async function publicTestimonials(c: Ctx): Promise<Response> {
  const quotes = (await accountStoreFor(c.env)?.betaPublicQuotes()) ?? [];
  const origin = c.req.header("Origin") ?? "";
  const allow: Record<string, string> = ORIGINS.has(origin) || DEV_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {};
  return c.json({ testimonials: quotes.map((q) => ({ ...q, note: "Beta tester, given a free year of Plus" })) }, 200, {
    ...allow, "Cache-Control": "public, max-age=300",
  });
}
