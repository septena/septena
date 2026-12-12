import type { Context } from "hono";
import type { Env } from "../env.js";
import { escapeHtml, logEvent } from "../util.js";
import { LIFECYCLE_MAILS, PLAN_LIMITS, PLAN_TRIAL_DAYS, PLAN_UI } from "../generated/registries.js";
import { accountStoreFor, LIFECYCLE_ENDED_GRACE_MS, LIFECYCLE_ENDING_LEAD_MS } from "../store/AccountStore.js";
import { identityDirectoryFor } from "../store/identityDirectory.js";
import { isRowActive, isStoreRow, type EntitlementRow } from "../entitlement/entitlement.js";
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
//
// The two warnings before the server deletes data (`sendRetentionWarning`,
// #734, for #263) use the same sender, address and renderer. They are service
// mails: an unsubscribe and beta membership do not stop them.

export type LifecycleKind = "welcome" | "trialEnding" | "trialEnded";
export type RetentionKind = "lapseWarning" | "inactiveWarning";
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

/// The account's plan when a mail is sent: a block with `plan` shows only
/// to that plan (registry/mails.json, #1585).
export type MailPlan = "trial" | "free" | "paid";

/// The plan the account's rows give now: an active trial, another active
/// row (a purchase or a grant), or neither.
export function mailPlanOf(rows: readonly EntitlementRow[], now: number): MailPlan {
  const active = rows.filter((r) => isRowActive(r, now));
  if (active.some((r) => r.source !== "trial")) return "paid";
  return active.length > 0 ? "trial" : "free";
}

/// One mail, ready to send. `unsubscribeUrl` is needed for the trial mails,
/// `deleteOn` for the retention warnings (written as YYYY-MM-DD, UTC).
/// `plan` picks the plan blocks; without it the mail is written for a trial.
export function lifecycleMail(kind: LifecycleKind | RetentionKind, opts: { trialEndsAt?: number; deleteOn?: number; unsubscribeUrl?: string; plan?: MailPlan } = {}): Mail {
  const spec = LIFECYCLE_MAILS.mails[kind];
  const free = PLAN_LIMITS.account;
  if ((kind === "lapseWarning" || kind === "inactiveWarning") && opts.deleteOn === undefined) throw new Error(`${kind} needs a date`);
  const vars: Record<string, string> = {
    trialDays: String(PLAN_TRIAL_DAYS),
    endDate: opts.trialEndsAt ? endDate(opts.trialEndsAt) : "",
    devices: devicesWords(free.devices),
    memory: memoryWords(free.memoryDays),
    checkoutNotice: PLAN_UI.checkout.notice,
    date: opts.deleteOn === undefined ? "" : new Date(opts.deleteOn).toISOString().slice(0, 10),
  };
  const blocks: Block[] = [];
  const plan = opts.plan ?? "trial";
  for (const b of spec.blocks as readonly Record<string, unknown>[]) {
    if ("plan" in b && b.plan !== plan) continue;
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
  return renderMail(fill(spec.subject, vars), blocks);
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
    const store = storeFor(env, userId);
    if (!(await store.takeLifecycleMail("welcome", now))) return false;
    // The welcome says what the account has: a re-made account whose trial
    // was used is on Free and gets no trial line (#1585).
    const { entitlements } = await store.lifecycleState();
    const sent = await send(env, email, lifecycleMail("welcome", { plan: mailPlanOf(entitlements, now) }));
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

/// One account of the sweep: decides from the account's own rows, sends the
/// mail that is due (at most once, through the stamp) and moves the schedule
/// on. Returns the mail it sent, or null.
async function sweepAccount(env: Env, accounts: NonNullable<ReturnType<typeof accountStoreFor>>, userId: string, now: number): Promise<"trialEnding" | "trialEnded" | null> {
  const store = storeFor(env, userId);
  const { entitlements, stamps } = await store.lifecycleState();
  const d = trialMailDue(entitlements, stamps, now);
  let sent: "trialEnding" | "trialEnded" | null = null;
  if (d.kind && !(await isBetaMember(env, userId))) {
    const to = await lifecycleAddress(env, userId);
    if (to && (await store.takeLifecycleMail(d.kind, now))) {
      const url = await unsubscribeUrl(env, userId, now);
      if (await send(env, to, lifecycleMail(d.kind, { trialEndsAt: d.trialEndsAt!, unsubscribeUrl: url }), url)) {
        await count(env, userId, d.kind, now);
        sent = d.kind;
      }
    }
  }
  await accounts.advanceLifecycle(userId, d.stage, d.trialEndsAt ?? undefined);
  return sent;
}

/// Hourly: the day-11 and day-14 mails that are due. Returns how many went.
export async function sweepLifecycleMails(env: Env, now = Date.now()): Promise<number> {
  if (!lifecycleMailsOn(env)) return 0;
  const accounts = accountStoreFor(env);
  if (!accounts) return 0;
  let sent = 0;
  for (const due of await accounts.lifecycleDue(now, SWEEP_LIMIT)) {
    try {
      if (await sweepAccount(env, accounts, due.userId, now)) sent++;
    } catch (e) {
      logEvent("lifecycle_mail_failed", { userId: due.userId, error: String(e) });
    }
  }
  logEvent("lifecycle_sweep", { sent });
  return sent;
}

// ---- the warnings before a deletion (#734) ----

export type RetentionWarningResult = "sent" | "no_address" | "failed";

/// Warns an account that the server deletes data on `deleteOn` (ms):
/// `lapseWarning` for file bytes and old change history, `inactiveWarning`
/// for the whole account. It does not read the opt-out: the mail warns before
/// a deletion. It stamps nothing, so the caller records that it warned and
/// deletes only after "sent". "failed" covers the kill switch and the store
/// reviewer address. Never throws.
export async function sendRetentionWarning(env: Env, userId: string, kind: RetentionKind, deleteOn: number): Promise<RetentionWarningResult> {
  try {
    let result: RetentionWarningResult = "failed";
    if (lifecycleMailsOn(env)) {
      const to = await lifecycleAddress(env, userId);
      if (!to) result = "no_address";
      else if (await send(env, to, lifecycleMail(kind, { deleteOn }))) result = "sent";
    }
    logEvent("retention_warning", { userId, kind, result });
    return result;
  } catch (e) {
    logEvent("lifecycle_mail_failed", { kind, userId, error: String((e as Error)?.message ?? e).slice(0, 200) });
    return "failed";
  }
}

// ---- the admin test hook (#1570) ----
// The launch walkthrough tests the day-11 and day-14 mails on a fresh test
// account. Without this hook it waits 14 days. `POST
// /v1/admin/lifecycle/:userId` (X-Admin-Token) moves the account's trial end
// and, with `run`, sweeps that one account now. It refuses the accounts the
// admin page leaves out (mz's own, the reviewer accounts) and any account
// with a store or checkout row, so a paying customer's plan never moves.

/// How far from now the hook may put a trial end.
export const LIFECYCLE_TEST_WINDOW_MS = 30 * 86_400_000;

export type LifecycleTestRefusal = "not_found" | "owner_account" | "store_purchase" | "no_trial";
export type LifecycleTestResult =
  | { ok: false; error: LifecycleTestRefusal }
  | { ok: true; trialEndsAt: number; stage: number | null; ran: boolean; mailsOn: boolean; sent: "trialEnding" | "trialEnded" | null };

export async function moveTrialForTest(
  env: Env, userId: string, input: { trialEndsAt?: number; run: boolean }, now = Date.now(),
): Promise<LifecycleTestResult> {
  const refuse = (error: LifecycleTestRefusal): LifecycleTestResult => {
    logEvent("admin_lifecycle_test", { userId, ok: false, error });
    return { ok: false, error };
  };
  const accounts = accountStoreFor(env);
  if (!accounts || !(await accounts.hasAccount(userId))) return refuse("not_found");
  if (excludedAccountIds(env).has(userId)) return refuse("owner_account");
  const store = storeFor(env, userId);
  const rows = await store.entitlements();
  if (rows.some(isStoreRow)) return refuse("store_purchase");
  const trial = rows.find((r) => r.source === "trial");
  if (!trial || trial.expiresAt === null) return refuse("no_trial");

  let trialEndsAt = trial.expiresAt;
  if (input.trialEndsAt !== undefined) {
    trialEndsAt = input.trialEndsAt;
    const { updatedAt: _u, ...row } = trial;
    await store.putEntitlement({ ...row, expiresAt: trialEndsAt, signedAt: now, note: "reverse trial (moved by admin test hook)" }, "admin");
    await accounts.resetLifecycle(userId, trialEndsAt);
  }
  const mailsOn = lifecycleMailsOn(env);
  const ran = input.run && mailsOn;
  const sent = ran ? await sweepAccount(env, accounts, userId, now) : null;
  const stage = (await accounts.lifecycleStage(userId))?.stage ?? null;
  logEvent("admin_lifecycle_test", { userId, ok: true, moved: input.trialEndsAt !== undefined, trialEndsAt, run: input.run, ran, sent, stage });
  return { ok: true, trialEndsAt, stage, ran, mailsOn, sent };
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
