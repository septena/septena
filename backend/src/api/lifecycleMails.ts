import type { Context } from "hono";
import type { Env } from "../env.js";
import { escapeHtml, logEvent } from "../util.js";
import { LIFECYCLE_MAILS, PLAN_LIMITS, PLAN_UI } from "../generated/registries.js";
import { accountStoreFor } from "../store/AccountStore.js";
import { identityDirectoryFor } from "../store/identityDirectory.js";
import { isRowActive, type EntitlementRow } from "../entitlement/entitlement.js";
import { excludedAccountIds } from "../admin/accounts.js";
import { dayKey } from "../admin/metrics.js";
import { storeFor, verifyClaims } from "./session.js";
import { renderMail, type Block, type Mail } from "./mailRender.js";
import { answerPage } from "./beta.js";

// The lifecycle mails of a new account (ADR 0076 decision 6, #1232).
//
// - Day 0, the welcome: sent once when an account is created, through any
//   sign-in (`sendWelcomeMail`: from emailSignIn.ts for an email code, and
//   through `noteProviderSignIn`, called from authLink.ts, for Apple, Google
//   and Microsoft).
// - ADR 0091 §4 removed the reverse trial and its two mails (day 11: the
//   trial ends in three days; day 14: the account is on Free). The
//   unsubscribe page stays for the links in mails sent before.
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

export type LifecycleKind = "welcome";
export type RetentionKind = "lapseWarning" | "inactiveWarning";
/// What the admin page counts per day. The two trial kinds keep the counts
/// of the days they were sent (ADR 0091 §4 stopped them).
export const LIFECYCLE_COUNT_KINDS = ["welcome", "trialEnding", "trialEnded", "unsubscribed"] as const;

const FROM = { email: "notify@septena.app", name: LIFECYCLE_MAILS.fromName };
const TOKEN_PREFIX = "lm1";

export const lifecycleMailsOn = (env: Env) => env.LIFECYCLE_MAILS === "true" && Boolean(env.EMAIL);

// ---- the text (registry/mails.json) ----

const devicesWords = (n: number | null) => (n === null ? "all your devices" : n === 1 ? "one device" : `${n} devices`);
const memoryWords = (days: number | null) => (days === null ? "unlimited" : `${days} days`);

function fill(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
}

/// The account's plan when a mail is sent: a block with `plan` shows only
/// to that plan (registry/mails.json, #1585).
export type MailPlan = "free" | "paid";

/// The plan the account's rows give now: any active row (a purchase or a
/// grant) is paid, else free.
export function mailPlanOf(rows: readonly EntitlementRow[], now: number): MailPlan {
  return rows.some((r) => isRowActive(r, now)) ? "paid" : "free";
}

/// One mail, ready to send. `deleteOn` is needed for the retention warnings
/// (written as YYYY-MM-DD, UTC). `plan` picks the plan blocks; without it the
/// mail is written for a free account. A mail that is not transactional
/// needs `unsubscribeUrl`.
export function lifecycleMail(kind: LifecycleKind | RetentionKind, opts: { deleteOn?: number; unsubscribeUrl?: string; plan?: MailPlan } = {}): Mail {
  const spec = LIFECYCLE_MAILS.mails[kind];
  const free = PLAN_LIMITS.account;
  if ((kind === "lapseWarning" || kind === "inactiveWarning") && opts.deleteOn === undefined) throw new Error(`${kind} needs a date`);
  const vars: Record<string, string> = {
    devices: devicesWords(free.devices),
    memory: memoryWords(free.memoryDays),
    checkoutNotice: PLAN_UI.checkout.notice,
    date: opts.deleteOn === undefined ? "" : new Date(opts.deleteOn).toISOString().slice(0, 10),
  };
  const blocks: Block[] = [];
  const plan = opts.plan ?? "free";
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
  if (!(spec.transactional as boolean)) {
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
    // The welcome says what the account has (#1585).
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
