import { z } from "zod";
import type { Env } from "../env.js";
import { logEvent, sha256Base64Url } from "../util.js";
import { ipLimitAdd, ipLimitCount, ipLimitTake } from "../limits/ipLimits.js";
import { identityDirectoryFor } from "../store/identityDirectory.js";
import { hasUsedTrial, markTrialUsed, startTrialOnce } from "../entitlement/entitlement.js";
import { issueSession, type IssuedSession } from "./session.js";
import { grantBetaAtSignIn } from "./betaGrant.js";
import { accountStoreFor } from "../store/AccountStore.js";
import { zSignupRef } from "../store/funnel.js";
import { MAIL_SITE, renderMail, type Mail } from "./mailRender.js";
import { STORE_REVIEWER_ACCOUNT_ID, checkStoreReviewerCode, isStoreReviewerEmail, seedStoreReviewerAccount } from "./storeReviewer.js";

// Sign-in S2: email one-time code (ADR 0016 decision 2, ADR 0047, issue #169).
//
// POST /v1/auth/email/start  {email}             -> 202, a 6-digit code is mailed
// POST /v1/auth/email/verify {email, code, ...}  -> the session; a new address
//                                                  creates an account
//
// The code lives in the global AccountStore (one writer, so a verify never
// reads a stale code the way KV could), stored hashed. The start answer is the
// same whether or not the address has an account. Limits: 3 codes per address
// per 10 minutes, 5 wrong codes lock the address for the window, and per-IP
// limits on start and on failed verifies.

export const EMAIL_CODE_LENGTH = 6;
const IP_WINDOW_MS = 10 * 60 * 1000;
const IP_MAX_STARTS = 20;
const IP_MAX_VERIFY_FAILURES = 30;
const FROM = { email: "signin@septena.app", name: "Septena" };

export const zEmailAddress = z.string().trim().toLowerCase().max(254).email();

export const zEmailStartBody = z.object({ email: zEmailAddress }).strict();

export const zEmailVerifyBody = z.object({
  email: zEmailAddress,
  code: z.string().trim().regex(/^\d{6}$/),
  /// Web clients ask for `"cookie"` (docs/WEB_CLIENT_SPEC.md §4).
  sessionMode: z.enum(["body", "cookie"]).optional(),
  /// The site placement that sent a new account (`<page>:<placement>`,
  /// ADR 0076 decision 7). Kept only when this call creates the account.
  ref: zSignupRef.optional(),
}).strict();

/// Email sign-in is on when the send binding exists and the switch is on.
/// The switch stays off until Terms of Use and the privacy copy ship (#564).
export function emailSignInEnabled(env: Env): boolean {
  return env.EMAIL_SIGNIN === "true" && !!env.EMAIL;
}

/// What `GET /v1/auth/methods` answers. Device approval and Apple are always
/// served by this backend; a client still hides a method its platform cannot
/// run (registry/sign-in.json).
export function enabledSignInMethods(env: Env): string[] {
  const methods = ["apple"];
  if (emailSignInEnabled(env)) methods.push("email");
  methods.push("device");
  return methods;
}

export function newEmailCode(): string {
  // Rejection sampling keeps every code equally likely.
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return String(buf[0] % 1_000_000).padStart(EMAIL_CODE_LENGTH, "0");
  }
}

export async function emailCodeHash(email: string, code: string): Promise<string> {
  return sha256Base64Url(`email-code:${email}:${code}`);
}

export function emailMessage(code: string): Mail {
  // A full document with a text part, the mark, a footer that says why the
  // mail came, and a link to the sending domain. The old bare fragment with
  // only a code landed in spam (#1253). The code stays in the subject and on
  // its own line, so mail apps can offer it for autofill.
  return renderMail(`Your Septena sign-in code: ${code}`, [
    { p: "Enter this code in Septena to sign in:" },
    { code },
    { p: "The code works for 10 minutes." },
    { small: `Someone asked to sign in to Septena with this address. If that was not you, ignore this mail. Nobody can sign in without the code. [septena.app](${MAIL_SITE})` },
  ]);
}

export type EmailStartOutcome =
  | { ok: true; expiresInSeconds: number }
  | { ok: false; status: 429 | 503; error: string; retryAfterSeconds?: number };

export async function startEmailSignIn(
  env: Env,
  body: z.infer<typeof zEmailStartBody>,
  clientIp?: string | null,
): Promise<EmailStartOutcome> {
  const accounts = identityDirectoryFor(env);
  if (!emailSignInEnabled(env) || !accounts || !env.EMAIL) {
    return { ok: false, status: 503, error: "email_signin_off" };
  }
  if (clientIp) {
    if (!(await ipLimitTake(env, "rl:emailstart", clientIp, IP_MAX_STARTS, IP_WINDOW_MS))) {
      logEvent("email_signin_start", { ok: false, reason: "ip_limited" });
      return { ok: false, status: 429, error: "too_many_requests", retryAfterSeconds: IP_WINDOW_MS / 1000 };
    }
  }
  // The store reviewer address (ADR 0055, ./storeReviewer.ts): no code is
  // made and no mail is sent. The reviewer types the fixed code.
  if (isStoreReviewerEmail(env, body.email)) {
    logEvent("store_reviewer_start", { ok: true });
    return { ok: true, expiresInSeconds: 600 };
  }
  const code = newEmailCode();
  const issued = await accounts.issueEmailCode(body.email, await emailCodeHash(body.email, code));
  if (!issued.ok) {
    logEvent("email_signin_start", { ok: false, reason: issued.reason });
    return { ok: false, status: 429, error: "too_many_requests", retryAfterSeconds: Math.ceil(issued.retryAfterMs / 1000) };
  }
  const msg = emailMessage(code);
  try {
    await env.EMAIL.send({ from: FROM, to: body.email, subject: msg.subject, text: msg.text, html: msg.html });
  } catch (e) {
    logEvent("email_signin_start", { ok: false, reason: "send_failed", error: String((e as Error)?.message ?? e).slice(0, 200) });
    return { ok: false, status: 503, error: "email_send_failed" };
  }
  logEvent("email_signin_start", { ok: true });
  return { ok: true, expiresInSeconds: Math.round((issued.expiresAt - Date.now()) / 1000) };
}

export type EmailFailure = { ok: false; status: 401 | 410 | 429 | 503; error: string; attemptsLeft?: number };
export type EmailVerifyOutcome = { ok: true; session: IssuedSession; created: boolean } | EmailFailure;
export type EmailAccountOutcome = { ok: true; userId: string; created: boolean } | EmailFailure;

export async function verifyEmailSignIn(
  env: Env,
  body: z.infer<typeof zEmailVerifyBody>,
  clientIp?: string | null,
): Promise<EmailVerifyOutcome> {
  const res = await verifyEmailAccount(env, body, clientIp);
  if (!res.ok) return res;
  if (res.created && body.ref) await accountStoreFor(env)?.setSignupRef(res.userId, body.ref);
  return { ok: true, session: await issueSession(env, res.userId), created: res.created };
}

/// Resolves or creates the account for a verified email address, starting the
/// 14-day Pro trial (ADR 0075) once per address (spec §6.4 finding 4). Callers must have
/// already proved control of `email` (6-digit code or signed confirmation link).
export async function resolveOrCreateEmailAccount(
  env: Env,
  email: string,
  preferredUserId?: string,
): Promise<{ userId: string; created: boolean }> {
  const accounts = identityDirectoryFor(env);
  if (!accounts) throw new Error("ACCOUNT_STORE binding missing");
  const normalized = email.trim().toLowerCase();
  const { userId, created } = await accounts.resolveOrCreateIdentity("email", normalized, preferredUserId);
  if (created) {
    // A new account starts with the trial, once per address: deleting the
    // account and signing up again with the same address does not give a
    // second one (spec §6.4 finding 4).
    const marker = `e_${await sha256Base64Url(`email:${normalized}`)}`;
    if (!(await hasUsedTrial(env, marker))) {
      if (await startTrialOnce(env, userId)) logEvent("trial_started", { userId });
      await markTrialUsed(env, marker);
    }
  }
  await grantBetaAtSignIn(env, userId, normalized, true);
  // The day-0 welcome (ADR 0076). After the beta grant, so a tester gets
  // none. A dynamic import, like the beta grant's, to keep the sign-in
  // module out of an import loop.
  if (created) await (await import("./lifecycleMails.js")).sendWelcomeMail(env, userId, normalized);
  return { userId, created };
}

/// Checks a 6-digit email code (with IP and per-address rate limiting) without
/// creating or modifying an account. Shared by email sign-in and account linking.
export async function verifyEmailCodeOnly(
  env: Env,
  body: { email: string; code: string },
  clientIp?: string | null,
): Promise<{ ok: true } | EmailFailure> {
  const accounts = identityDirectoryFor(env);
  if (!emailSignInEnabled(env) || !accounts) return { ok: false, status: 503, error: "email_signin_off" };
  if (clientIp) {
    if ((await ipLimitCount(env, "rl:emailverify", clientIp, IP_WINDOW_MS)) >= IP_MAX_VERIFY_FAILURES) {
      logEvent("email_signin_verify", { ok: false, reason: "ip_limited" });
      return { ok: false, status: 429, error: "too_many_attempts" };
    }
  }
  const checked = await accounts.checkEmailCode(body.email, await emailCodeHash(body.email, body.code));
  if (checked.status !== "ok") {
    if (clientIp) await ipLimitAdd(env, "rl:emailverify", clientIp, IP_WINDOW_MS);
    logEvent("email_signin_verify", { ok: false, reason: checked.status });
    if (checked.status === "invalid") return { ok: false, status: 401, error: "invalid_code", attemptsLeft: checked.attemptsLeft };
    if (checked.status === "locked") return { ok: false, status: 429, error: "too_many_attempts" };
    return { ok: false, status: 410, error: "expired_or_unknown" };
  }
  return { ok: true };
}

/// Checks the code and returns the account, created on first use. The app
/// routes turn it into a session; the connector page approves its pairing
/// with it (src/shadow/oauth.ts).
export async function verifyEmailAccount(
  env: Env,
  body: { email: string; code: string },
  clientIp?: string | null,
): Promise<EmailAccountOutcome> {
  if (isStoreReviewerEmail(env, body.email)) return verifyStoreReviewer(env, body, clientIp);
  const checked = await verifyEmailCodeOnly(env, body, clientIp);
  if (!checked.ok) return checked;
  const { userId, created } = await resolveOrCreateEmailAccount(env, body.email);
  logEvent("email_signin_verify", { ok: true, created });
  return { ok: true, userId, created };
}

/// The store reviewer's sign-in (ADR 0055, ./storeReviewer.ts): the fixed code,
/// the per-IP limit of every email code, the demo account (a fixed id, left
/// out of the admin counts and the lifecycle mails), and the sample data when
/// the account holds no project. Only the sign-in paths come here: account
/// linking never accepts the reviewer code.
async function verifyStoreReviewer(
  env: Env,
  body: { email: string; code: string },
  clientIp?: string | null,
): Promise<EmailAccountOutcome> {
  if (!emailSignInEnabled(env) || !identityDirectoryFor(env)) return { ok: false, status: 503, error: "email_signin_off" };
  if (clientIp && (await ipLimitCount(env, "rl:emailverify", clientIp, IP_WINDOW_MS)) >= IP_MAX_VERIFY_FAILURES) {
    logEvent("email_signin_verify", { ok: false, reason: "ip_limited" });
    return { ok: false, status: 429, error: "too_many_attempts" };
  }
  const checked = await checkStoreReviewerCode(env, body.code);
  if (!checked.ok) {
    if (clientIp) await ipLimitAdd(env, "rl:emailverify", clientIp, IP_WINDOW_MS);
    return checked;
  }
  const { userId, created } = await resolveOrCreateEmailAccount(env, body.email, STORE_REVIEWER_ACCOUNT_ID);
  await seedStoreReviewerAccount(env, userId);
  return { ok: true, userId, created };
}
