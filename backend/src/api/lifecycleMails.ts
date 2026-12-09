import type { Context } from "hono";
import type { Env } from "../env.js";
import { escapeHtml, logEvent } from "../util.js";
import { LIFECYCLE_MAILS, PLAN_LIMITS, PLAN_TRIAL_DAYS, PLAN_UI } from "../generated/registries.js";
import { accountStoreFor, LIFECYCLE_ENDED_GRACE_MS, LIFECYCLE_ENDING_LEAD_MS } from "../store/AccountStore.js";
import { identityDirectoryFor } from "../store/identityDirectory.js";
import { isRowActive, type EntitlementRow } from "../entitlement/entitlement.js";
import type { LifecycleStamps } from "../store/TaskStore.js";
import { excludedAccountIds } from "../admin/accounts.js";
import { dayKey } from "../admin/metrics.js";
import { signClaims, storeFor, verifyClaims } from "./session.js";
import { renderMail, type Block, type Mail } from "./mailRender.js";
import { answerPage } from "./beta.js";

// The lifecycle mails of a new account (ADR 0076 decision 6, #1232).
//
// - Day 0, the welcome: sent once when an account is created, through any
//   sign-in (`sendWelcomeMail`: from emailSignIn.ts for an email code, and
//   through `noteProviderSignIn`, called from authLink.ts, for Apple, Google
//   and Microsoft).
// - Day 11 and day 14: the trial ends in three days, then the account is on
//   Free. The hourly cron (`sweepLifecycleMails`) opens the accounts that
//   AccountStore's schedule names, decides from the account's own rows and
//   stamps the mail in its TaskStore before it sends, so each mail goes at
//   most once.
//
// Every account with a verified address gets mail (mz decided 2026-12-09,
// ADR 0043 amendment). An email-code identity is verified by its code. Apple,
// Google and Microsoft sign-in keep the identity hashed, but the account's
// TaskStore keeps the email of the provider's ID token when the token marks
// it verified (Apple's always counts, relay addresses included). It is stored
// at account creation, or at the next provider sign-in of an older account,
// is used only for these mails, and goes with the account. Beta-code members
// get none of these; they have their own mails.
// `LIFECYCLE_MAILS = "true"` in wrangler.toml turns all of it on.

export type LifecycleKind = "welcome" | "trialEnding" | "trialEnded";
/// What the admin page counts per day.
export const LIFECYCLE_COUNT_KINDS = ["welcome", "trialEnding", "trialEnded", "unsubscribed"] as const;

const FROM = { email: "notify@septena.app", name: LIFECYCLE_MAILS.fromName };
const TOKEN_PREFIX = "lm1";
const TOKEN_TTL_S = 365 * 86_400;
const SWEEP_LIMIT = 200;

export const lifecycleMailsOn = (env: Env) => env.LIFECYCLE_MAILS === "true" && Boolean(env.EMAIL);

// ---- the text (registry/mails.json) ----

const devicesWords = (n: number | null) => (n === null ? "all your devices" : n === 1 ? "one device" : `${n} devices`);
const memoryWords = (days: number | null) => (days === null ? "unlimited" : `${days} days`);
const endDate = (ms: number) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(ms);

function fill(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
}

/// One mail, ready to send. `unsubscribeUrl` is needed for the trial mails.
export function lifecycleMail(kind: LifecycleKind, opts: { trialEndsAt?: number; unsubscribeUrl?: string } = {}): Mail {
  const spec = LIFECYCLE_MAILS.mails[kind];
  const free = PLAN_LIMITS.account;
  const vars: Record<string, string> = {
    trialDays: String(PLAN_TRIAL_DAYS),
    endDate: opts.trialEndsAt ? endDate(opts.trialEndsAt) : "",
    devices: devicesWords(free.devices),
    memory: memoryWords(free.memoryDays),
    checkoutNotice: PLAN_UI.checkout.notice,
  };
  const blocks: Block[] = [];
  for (const b of spec.blocks as readonly Record<string, unknown>[]) {
    if ("p" in b) {
      // The checkout notice shows only while checkout is closed.
      if ((b.p as string).includes("{checkoutNotice}") && PLAN_UI.checkout.open) continue;
      blocks.push({ p: fill(b.p as string, vars) });
    } else if ("ul" in b) {
      blocks.push({ ul: (b.ul as string[]).map((x) => fill(x, vars)) });
    } else {
      blocks.push({ button: b.button as string, href: b.href as string });
    }
  }
  if (!spec.transactional) {
    if (!opts.unsubscribeUrl) throw new Error(`${kind} needs an unsubscribe link`);
    blocks.push({ small: fill(LIFECYCLE_MAILS.unsubscribe.line, { url: opts.unsubscribeUrl }) });
  }
  return renderMail(spec.subject, blocks);
}

// ---- who gets mail ----

/// The account's verified address: its email-code identity first, else the
/// address its last provider sign-in gave, else null.
export async function lifecycleAddress(env: Env, userId: string): Promise<string | null> {
  const rows = (await identityDirectoryFor(env)?.listIdentitiesForUser(userId)) ?? [];
  return rows.find((r) => r.provider === "email")?.subject ?? (await storeFor(env, userId).mailAddress());
}

/// The address a provider sign-in may keep: the token's email when the token
/// marks it verified. Apple's token always counts as verified: Apple checks
/// the address, and a relay address forwards to one that Apple checked.
export function providerMailAddress(provider: string, email: string | undefined, emailVerified: boolean | undefined): string | null {
  const normalized = email?.trim().toLowerCase();
  if (!normalized || !normalized.includes("@")) return null;
  return provider === "apple" || emailVerified === true ? normalized : null;
}

/// After an Apple, Google or Microsoft sign-in: keep the verified address
/// for the lifecycle mails, and send the welcome when the sign-in made the
/// account. Never throws: a sign-in must not fail on this.
export async function noteProviderSignIn(
  env: Env,
  input: { userId: string; provider: string; email?: string; emailVerified?: boolean; created: boolean },
  now = Date.now(),
): Promise<void> {
  try {
    const address = providerMailAddress(input.provider, input.email, input.emailVerified);
    if (!address) return;
    await storeFor(env, input.userId).setMailAddress(address, input.provider, now);
    if (input.created) await sendWelcomeMail(env, input.userId, address, now);
  } catch (e) {
    logEvent("lifecycle_mail_failed", { kind: "address", error: String((e as Error)?.message ?? e).slice(0, 200) });
  }
}

async function isBetaMember(env: Env, userId: string): Promise<boolean> {
  return Boolean(await accountStoreFor(env)?.betaForUser(userId));
}

/// Adds one to the admin count, except for the accounts the admin page
/// leaves out (mz's own).
async function count(env: Env, userId: string, kind: (typeof LIFECYCLE_COUNT_KINDS)[number], now: number): Promise<void> {
  if (excludedAccountIds(env).has(userId)) return;
  await accountStoreFor(env)?.countLifecycleMail(dayKey(now), kind);
}

async function send(env: Env, to: string, mail: Mail, unsubscribeUrl?: string): Promise<boolean> {
  // The store reviewer address has no mailbox (ADR 0055): never mail it.
  if (to.trim().toLowerCase() === env.STORE_REVIEWER_EMAIL?.trim().toLowerCase()) return false;
  try {
    await env.EMAIL!.send({
      from: FROM, to, subject: mail.subject, text: mail.text, html: mail.html,
      ...(unsubscribeUrl ? { headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}),
    });
    return true;
  } catch (e) {
    logEvent("lifecycle_mail_failed", { subject: mail.subject, error: String((e as Error)?.message ?? e).slice(0, 200) });
    return false;
  }
}

// ---- day 0 ----

/// The welcome, once, for a new account with a verified address. Never
/// throws: a sign-in must not fail on this.
export async function sendWelcomeMail(env: Env, userId: string, email: string, now = Date.now()): Promise<boolean> {
  if (!lifecycleMailsOn(env)) return false;
  try {
    if (await isBetaMember(env, userId)) return false;
    if (!(await storeFor(env, userId).takeLifecycleMail("welcome", now))) return false;
    const sent = await send(env, email, lifecycleMail("welcome"));
    if (sent) await count(env, userId, "welcome", now);
    logEvent("lifecycle_mail", { kind: "welcome", sent });
    return sent;
  } catch (e) {
    logEvent("lifecycle_mail_failed", { kind: "welcome", error: String(e) });
    return false;
  }
}

// ---- day 11 and day 14 ----

/// The trial mail an account is due now, and the schedule stage it moves to
/// (0: day 11 next, 1: day 14 next, 2: done). Pure: the cron and the tests
/// share it. An account with any other active plan row (bought, granted, a
/// beta year) is done: neither mail is true for it.
export function trialMailDue(rows: EntitlementRow[], stamps: LifecycleStamps, now: number): { kind: "trialEnding" | "trialEnded" | null; stage: number; trialEndsAt: number | null } {
  const trial = rows.find((r) => r.source === "trial");
  const end = trial?.expiresAt ?? null;
  if (end === null || stamps.optOut !== null) return { kind: null, stage: 2, trialEndsAt: end };
  if (rows.some((r) => r.source !== "trial" && isRowActive(r, now))) return { kind: null, stage: 2, trialEndsAt: end };
  if (now < end - LIFECYCLE_ENDING_LEAD_MS) return { kind: null, stage: 0, trialEndsAt: end };
  if (now < end) return { kind: stamps.trialEnding === null ? "trialEnding" : null, stage: 1, trialEndsAt: end };
  if (now < end + LIFECYCLE_ENDED_GRACE_MS) return { kind: stamps.trialEnded === null ? "trialEnded" : null, stage: 2, trialEndsAt: end };
  return { kind: null, stage: 2, trialEndsAt: end };
}

export async function unsubscribeUrl(env: Env, userId: string, now = Date.now()): Promise<string> {
  const token = await signClaims(env, TOKEN_PREFIX, { sub: userId, exp: Math.floor(now / 1000) + TOKEN_TTL_S });
  return `${env.API_PUBLIC_URL}/mail/unsubscribe/${token}`;
}

/// Hourly: the day-11 and day-14 mails that are due. Returns how many went.
export async function sweepLifecycleMails(env: Env, now = Date.now()): Promise<number> {
  if (!lifecycleMailsOn(env)) return 0;
  const accounts = accountStoreFor(env);
  if (!accounts) return 0;
  let sent = 0;
  for (const due of await accounts.lifecycleDue(now, SWEEP_LIMIT)) {
    try {
      const store = storeFor(env, due.userId);
      const { entitlements, stamps } = await store.lifecycleState();
      const d = trialMailDue(entitlements, stamps, now);
      if (d.kind && !(await isBetaMember(env, due.userId))) {
        const to = await lifecycleAddress(env, due.userId);
        if (to && (await store.takeLifecycleMail(d.kind, now))) {
          const url = await unsubscribeUrl(env, due.userId, now);
          if (await send(env, to, lifecycleMail(d.kind, { trialEndsAt: d.trialEndsAt!, unsubscribeUrl: url }), url)) {
            await count(env, due.userId, d.kind, now);
            sent++;
          }
        }
      }
      await accounts.advanceLifecycle(due.userId, d.stage, d.trialEndsAt ?? undefined);
    } catch (e) {
      logEvent("lifecycle_mail_failed", { userId: due.userId, error: String(e) });
    }
  }
  logEvent("lifecycle_sweep", { sent });
  return sent;
}

// ---- the one-line unsubscribe: GET shows a button, POST stores ----

type Ctx = Context<{ Bindings: Env }>;
const U = LIFECYCLE_MAILS.unsubscribe;

async function tokenUser(c: Ctx): Promise<string | null> {
  const claims = await verifyClaims(c.env, TOKEN_PREFIX, c.req.param("token") ?? "");
  return typeof claims?.sub === "string" ? claims.sub : null;
}

const gone = () => answerPage("Septena", `<h1>${escapeHtml(U.goneTitle)}</h1><p>${escapeHtml(U.goneBody)}</p>`, 404);

/// GET /mail/unsubscribe/:token. Nothing is stored, so a mail scanner that
/// opens the link changes nothing.
export async function unsubscribePage(c: Ctx): Promise<Response> {
  if (!(await tokenUser(c))) return gone();
  return answerPage("Septena", `<h1>${escapeHtml(U.askTitle)}</h1><p>${escapeHtml(U.askBody)}</p>
  <form method="post" action="/mail/unsubscribe/${escapeHtml(c.req.param("token") ?? "")}"><button type="submit">${escapeHtml(U.askButton)}</button></form>`);
}

/// POST /mail/unsubscribe/:token: the button, and the one-click unsubscribe
/// of mail apps (RFC 8058). Sets the account's opt-out.
export async function unsubscribeSave(c: Ctx): Promise<Response> {
  const userId = await tokenUser(c);
  if (!userId) return gone();
  const now = Date.now();
  const state = await storeFor(c.env, userId).lifecycleState();
  if (state.stamps.optOut === null) {
    await storeFor(c.env, userId).optOutOfLifecycleMails(now);
    await count(c.env, userId, "unsubscribed", now);
    logEvent("lifecycle_unsubscribed", {});
  }
  return answerPage("Septena", `<h1>${escapeHtml(U.doneTitle)}</h1><p>${escapeHtml(U.doneBody)}</p>`);
}
