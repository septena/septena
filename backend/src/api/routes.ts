import { Hono, type Context, type Next } from "hono";
import { requestCountry } from "./country.js";
import { z } from "zod";
import type { Env } from "../env.js";
import { support } from "../support/routes.js";
import { logEvent, randomId, sha256Base64Url } from "../util.js";
import { buildIcalFeed, icalEtag, type IcalScope } from "../ical.js";
import {
  CALENDAR_MAX_WINDOW_DAYS,
  CalendarFetchError,
  MAX_CALENDAR_SOURCES,
  encryptCalendarUrl,
  evictCalendarCache,
  fallbackCalendarTitle,
  fetchAndParseIcs,
  fetchEventsForUserSources,
  parseCalendarWindow,
  setCachedCalendar,
  zCalendarEventsQuery,
  zCreateCalendarSourceBody,
  zUpdateCalendarSourceBody,
} from "../calendarSources.js";
import { isValidTz, todayYMD } from "../tz.js";
import { MAX_ATTACHMENT_BYTES, zId } from "../store/columns.js";
import { MAX_SEED_ROWS, STAT_METRICS } from "../store/stats.js";
import { zPushBody, type Op } from "../store/ops.js";
import type { ChangeEntry } from "../store/TaskStore.js";
import { USER_ID_RE, accountStoreFor } from "../store/AccountStore.js";
import { backfillIdentityShards, identityDirectoryFor } from "../store/identityDirectory.js";
import { ensureReviewerAccount, prepareReviewerAccount } from "../shadow/reviewer.js";
import { AppleIdentityError, userIdForAppleSub, verifyAppleIdentityToken } from "./appleIdentity.js";
import { HANDOFF_TTL_S, accountAlreadyDeleted, authenticate, issueSession, refreshSession, revokeSession, storeFor, withSession } from "./session.js";
import { SESSION_HEADER } from "../store/sessions.js";
import { budgetRoute, checkRequestBudget, type RequestCount } from "../limits/requestBudget.js";
import {
  clearRefreshCookie,
  cookieSessionResponse,
  isAllowedWebOrigin,
  issueWsTicket,
  readRefreshCookie,
  redeemWsTicket,
  webCorsMiddleware,
} from "./webAuth.js";
import { enabledSignInMethods, startEmailSignIn, verifyEmailSignIn, zEmailStartBody, zEmailVerifyBody } from "./emailSignIn.js";
import {
  completeCollisionLink,
  linkEmailToAccount,
  linkProviderToAccount,
  listUserIdentities,
  resolveProviderLogin,
  unlinkIdentityFromAccount,
  zLinkCompleteBody,
  zLinkEmailVerifyBody,
} from "./authLink.js";
import {
  OidcTokenError,
  acceptedAppleAudiences,
  googleSignInShownTo,
  isGoogleNativeEnabled,
  isOidcWebEnabled,
  oidcCallback,
  oidcRedeem,
  oidcStart,
  startOidcLinkUrl,
  verifyGoogleNativeToken,
  zGoogleNativeBody,
  zOidcLinkStartBody,
} from "./oidc.js";
import {
  approvePairing,
  denyPairing,
  zAgentName,
  inspectPairing,
  pollDevicePairing,
  startDevicePairing,
  zDevicePollBody,
  zDeviceStartBody,
  zPairApproveBody,
  zPairDenyBody,
  zPairInspectBody,
} from "../shadow/oauth.js";
import { MCP_READ_SCOPE, MCP_WRITE_SCOPE, createAgentKey, disconnectFamily, hasScope, isMcpAccessToken, verifyMcpAccess } from "../shadow/tokens.js";
import { pollAgentSignup, startAgentSignup, zAgentSignupPollBody, zAgentSignupStartBody } from "../shadow/agentSignup.js";
import { refreshAccounts, userReport } from "../admin/accounts.js";
import { deleteAvatar, getAccount, getOwnAvatarPhoto, patchAvatar, putAvatarPhoto } from "./avatar.js";
import { MAX_AGENT_WEBHOOKS, validateWebhookUrl } from "./agentWake.js";
import {
  appAccountTokenFor,
  decide,
  grantRow,
  isEnforcing,
  isRowActive,
  planCheckFailed,
  planFor,
  trialEndsAt,
  upsellLine,
  usageKeys,
  type EntitlementRow,
  type LimitBreach,
  type PlanFailureMode,
  type PlanState,
  rememberAppAccountToken,
  rememberOriginalTransaction,
  userForTransaction,
} from "../entitlement/entitlement.js";
import {
  AppleJwsError,
  verifyAppleJws,
  type JwsRenewalInfo,
  type JwsTransaction,
  type NotificationV2,
} from "../entitlement/appleJws.js";
import { appleRow, passForProduct, rejectReason } from "../entitlement/apple.js";
import {
  RevenueCatApiError,
  findProvisionalPassRow,
  isRevenueCatEnvironmentAllowed,
  passOptionsFromRows,
  revenueCatEnvironment,
  revenueCatPass,
  revenueCatPlan,
  revenueCatRow,
  revenueCatRowId,
  revenueCatSource,
  revenueCatUserId,
  syncRevenueCatSubscriber,
  zRevenueCatWebhook,
  type RevenueCatSource,
} from "../entitlement/revenuecat.js";
import { webCheckoutLink, webManagementUrl } from "../entitlement/webCheckout.js";
import { attachmentKey, attachmentRefusal } from "./attachments.js";
import { agentUpload } from "../shadow/attachments.js";
import { notesHistoryRest } from "./notesHistoryRest.js";
import { shares } from "./shares.js";
import { projectStoreFor } from "../store/ProjectStore.js";
import { tasksRest } from "./tasksRest.js";
import { companionRest } from "./companionRest.js";
import { betaJoin, betaJoinPreflight, betaProgress, betaState, publicTestimonials, zBetaProgressBody, zBetaQuery } from "./beta.js";
import { ERROR_FORMAT_HEADER, envelopeResponse } from "../errors.js";
import { WIDGET_PLATFORMS, isValidPushTokenFor, isWidgetPlatform, normalizePushToken } from "./widgetPush.js";
import { BACKUP_STORES, restoreOne, runBackup, runRestoreTest, type BackupStore } from "../backups/run.js";
import { looksLikeSecretKey } from "../backups/crypto.js";

// Task backend API, mounted at /v1 (docs/SEPTENA_BACKEND.md in the app repo).
// Phase 0: no app or MCP tool calls this yet. The live connector is unchanged.

type Vars = {
  userId: string;
  actor: string;
  /// The app session's id (null for an agent). One session = one device for
  /// the sync slot.
  sid: string | null;
  /// The session behind the call, an app's or an agent's.
  session: string;
  /// `X-Septena-Client`, when valid. Labels the device.
  client: string | null;
  /// Set by `loadPlan`. null when the check failed and failed open (sync paths
  /// or log-only mode): the call then runs with no limits.
  plan: PlanState | null;
  /// True once the request counted against the account's request budget, so
  /// two matching middlewares count it once.
  budgeted: boolean;
};
type Ctx = Context<{ Bindings: Env; Variables: Vars }>;

export const api = new Hono<{ Bindings: Env; Variables: Vars }>();

// The beta join from septena.app/beta (ADR 0064). Its own CORS (the site, not
// the web client), so it sits before the web client's middleware.
api.options("/beta/join", betaJoinPreflight);
api.post("/beta/join", betaJoin);
// The beta quotes septena.app shows (spec §8): approved by mz, allowed by the tester.
api.get("/testimonials", publicTestimonials);
// CORS for browser clients (docs/WEB_CLIENT_SPEC.md §5).
api.use("*", webCorsMiddleware);
// Contact Support (ADR 0054): its own sender rules, signed in or not.
api.route("/support", support);
// The one error envelope, for a caller that asks for it (src/errors.ts).
api.use("*", async (c, next) => {
  await next();
  if (c.req.header(ERROR_FORMAT_HEADER)?.trim().toLowerCase() === "envelope") c.res = await envelopeResponse(c.res);
});

export const zAppleBody = z.object({
  identityToken: z.string().min(20).max(8_000),
  nonce: z.string().min(16).max(256),
}).strict();
export const zRefreshBody = z.object({ refreshToken: z.string().min(20).max(400) }).strict();
const zClientName = z.string().regex(/^[\w .()-]{1,40}$/);

/// The app version behind a call, for the device list on the admin page.
/// Every client sends `X-Septena-Version: <marketing> (<build>)`. Builds from
/// before that header put the version in the client name (`android 0.9.0`,
/// `web 0.2.0`); those still count.
export function clientVersion(versionHeader: string | undefined, clientHeader: string | undefined): string | null {
  const sent = zClientName.safeParse(versionHeader);
  if (sent.success) return sent.data;
  const legacy = /^(?:android|web) (\d[\w.()-]*(?: \(\d+\))?)$/.exec(clientHeader ?? "");
  return legacy ? legacy[1] : null;
}

async function parse<T extends z.ZodTypeAny>(c: Ctx, schema: T): Promise<z.infer<T> | Response> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return c.json({ error: "invalid_request", issues: parsed.error.issues.slice(0, 20) }, 400);
  return parsed.data;
}

// ---- auth ----

api.post("/auth/apple", async (c) => {
  const body = await parse(c, zAppleBody);
  if (body instanceof Response) return body;
  try {
    const apple = await verifyAppleIdentityToken(body.identityToken, body.nonce, acceptedAppleAudiences(c.env));
    const derivedUserId = await userIdForAppleSub(apple.sub);
    const login = await resolveProviderLogin(c.env, {
      provider: "apple",
      subject: apple.sub,
      preferredUserId: derivedUserId,
      email: apple.email,
      emailVerified: apple.emailVerified,
      clientIp: c.req.header("CF-Connecting-IP"),
    });
    if (login.outcome === "needs_link") {
      return c.json({
        error: "account_exists",
        email: login.email,
        provider: login.provider,
        linkToken: login.linkToken,
        codeSent: login.codeSent,
      }, 409, { "Cache-Control": "no-store" });
    }
    if (login.outcome === "needs_link_email_off") {
      return c.json({ error: "account_exists", email: login.email, provider: login.provider }, 409, { "Cache-Control": "no-store" });
    }
    logEvent("api_signin", { ok: true });
    return c.json(await issueSession(c.env, login.userId));
  } catch (e) {
    if (e instanceof AppleIdentityError) {
      logEvent("api_signin", { ok: false, reason: e.message });
      return c.json({ error: "invalid_identity_token" }, 401);
    }
    throw e;
  }
});

// Native Android Google Credential Manager sign-in (ADR 0047, #637).
api.post("/auth/google/native", async (c) => {
  if (!isGoogleNativeEnabled(c.env)) return c.json({ error: "provider_off" }, 503, { "Cache-Control": "no-store" });
  const body = await parse(c, zGoogleNativeBody);
  if (body instanceof Response) return body;
  try {
    const google = await verifyGoogleNativeToken(c.env, body);
    const login = await resolveProviderLogin(c.env, {
      provider: "google",
      subject: google.subject,
      email: google.email,
      emailVerified: google.emailVerified,
      clientIp: c.req.header("CF-Connecting-IP"),
    });
    if (login.outcome === "needs_link") {
      return c.json({
        error: "account_exists",
        email: login.email,
        provider: login.provider,
        linkToken: login.linkToken,
        codeSent: login.codeSent,
      }, 409, { "Cache-Control": "no-store" });
    }
    if (login.outcome === "needs_link_email_off") {
      return c.json({ error: "account_exists", email: login.email, provider: login.provider }, 409, { "Cache-Control": "no-store" });
    }
    logEvent("api_signin", { ok: true, provider: "google" });
    return c.json(await issueSession(c.env, login.userId), 200, { "Cache-Control": "no-store" });
  } catch (e) {
    if (e instanceof OidcTokenError) {
      logEvent("api_signin", { ok: false, provider: "google", reason: e.message });
      return c.json({ error: "invalid_identity_token" }, 401, { "Cache-Control": "no-store" });
    }
    throw e;
  }
});

// OIDC web redirects for Google, Microsoft and Web Sign in with Apple (ADR 0047, #637).
api.get("/auth/oidc/:provider/start", oidcStart);
api.get("/auth/oidc/:provider/callback", oidcCallback);
api.post("/auth/oidc/:provider/callback", oidcCallback);
api.post("/auth/oidc/redeem", oidcRedeem);

// Finish no-silent-linking collision step with email code (ADR 0047 decision 5).
api.post("/auth/link/complete", async (c) => {
  const body = await parse(c, zLinkCompleteBody);
  if (body instanceof Response) return body;
  const cookieMode = body.sessionMode === "cookie";
  if (cookieMode && !isAllowedWebOrigin(c.env, c.req.header("Origin"))) {
    return c.json({ error: "origin_not_allowed" }, 403, { "Cache-Control": "no-store" });
  }
  const res = await completeCollisionLink(c.env, body, c.req.header("CF-Connecting-IP"));
  if (!res.ok) {
    return c.json({ error: res.error, ...(res.attemptsLeft !== undefined ? { attemptsLeft: res.attemptsLeft } : {}) }, res.status, { "Cache-Control": "no-store" });
  }
  const session = await issueSession(c.env, res.userId);
  return cookieMode
    ? cookieSessionResponse(c.env, session)
    : c.json(session, 200, { "Cache-Control": "no-store" });
});

async function parseRefreshInput(
  c: Ctx,
): Promise<{ mode: "body"; refreshToken: string } | { mode: "cookie" } | Response> {
  const raw = await c.req.text();
  if (raw.trim() === "") return { mode: "cookie" };
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  if (body !== null && typeof body === "object" && !Array.isArray(body) && Object.keys(body).length === 0) {
    return { mode: "cookie" };
  }
  const parsed = zRefreshBody.safeParse(body);
  if (!parsed.success) return c.json({ error: "invalid_request", issues: parsed.error.issues.slice(0, 20) }, 400);
  return { mode: "body", refreshToken: parsed.data.refreshToken };
}

api.post("/auth/refresh", async (c) => {
  const input = await parseRefreshInput(c);
  if (input instanceof Response) return input;
  if (input.mode === "body") {
    const session = await refreshSession(c.env, input.refreshToken);
    return session ? c.json(session, 200, { "Cache-Control": "no-store" }) : c.json({ error: "invalid_grant" }, 401);
  }
  if (!isAllowedWebOrigin(c.env, c.req.header("Origin"))) {
    return c.json({ error: "origin_not_allowed" }, 403, { "Cache-Control": "no-store" });
  }
  const cookieToken = readRefreshCookie(c.req.raw);
  if (!cookieToken) return c.json({ error: "invalid_grant" }, 401, { "Cache-Control": "no-store" });
  const session = await refreshSession(c.env, cookieToken);
  if (!session) {
    return c.json({ error: "invalid_grant" }, 401, {
      "Cache-Control": "no-store",
      "Set-Cookie": clearRefreshCookie(c.env),
    });
  }
  return cookieSessionResponse(c.env, session);
});

api.post("/auth/signout", async (c) => {
  const input = await parseRefreshInput(c);
  if (input instanceof Response) return input;
  if (input.mode === "body") {
    await revokeSession(c.env, input.refreshToken);
    return c.body(null, 204);
  }
  if (!isAllowedWebOrigin(c.env, c.req.header("Origin"))) {
    return c.json({ error: "origin_not_allowed" }, 403, { "Cache-Control": "no-store" });
  }
  const cookieToken = readRefreshCookie(c.req.raw);
  if (cookieToken) await revokeSession(c.env, cookieToken);
  return new Response(null, {
    status: 204,
    headers: { "Set-Cookie": clearRefreshCookie(c.env) },
  });
});

// Which sign-in methods this server has on (ADR 0047, docs/SIGN_IN_SURFACES_SPEC.md §3).
api.get("/auth/methods", (c) => {
  const methods: Array<{ id: string; web?: boolean; native?: boolean }> = [
    { id: "apple", ...(isOidcWebEnabled(c.env, "apple") ? { web: true } : {}) },
  ];
  // GOOGLE_SIGNIN_APPS gates Google for the apps (on since 2026-12-04, #1293).
  // When it is not "true", only a browser on an allowed web origin sees it:
  // the apps send no Origin header.
  const googleShown = googleSignInShownTo(c.env, c.req.header("Origin"));
  const googleWeb = googleShown && isOidcWebEnabled(c.env, "google");
  const googleNative = googleShown && c.env.GOOGLE_SIGNIN_APPS === "true" && isGoogleNativeEnabled(c.env);
  if (googleWeb || googleNative) {
    methods.push({ id: "google", ...(googleWeb ? { web: true } : {}), ...(googleNative ? { native: true } : {}) });
  }
  if (isOidcWebEnabled(c.env, "microsoft")) {
    methods.push({ id: "microsoft", web: true });
  }
  for (const id of enabledSignInMethods(c.env)) {
    if (id !== "apple") methods.push({ id });
  }
  return c.json({ methods }, 200, { "Cache-Control": "no-store", Vary: "Origin" });
});

// Email one-time code (ADR 0016, issue #169): see ./emailSignIn.ts.
api.post("/auth/email/start", async (c) => {
  const body = await parse(c, zEmailStartBody);
  if (body instanceof Response) return body;
  const res = await startEmailSignIn(c.env, body, c.req.header("CF-Connecting-IP"));
  if (res.ok) return c.json({ status: "sent", expiresInSeconds: res.expiresInSeconds, codeLength: 6 }, 202, { "Cache-Control": "no-store" });
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (res.retryAfterSeconds) headers["Retry-After"] = String(res.retryAfterSeconds);
  return c.json({ error: res.error, ...(res.retryAfterSeconds ? { retryAfterSeconds: res.retryAfterSeconds } : {}) }, res.status, headers);
});

api.post("/auth/email/verify", async (c) => {
  const body = await parse(c, zEmailVerifyBody);
  if (body instanceof Response) return body;
  const cookieMode = body.sessionMode === "cookie";
  if (cookieMode && !isAllowedWebOrigin(c.env, c.req.header("Origin"))) {
    return c.json({ error: "origin_not_allowed" }, 403, { "Cache-Control": "no-store" });
  }
  const res = await verifyEmailSignIn(c.env, body, c.req.header("CF-Connecting-IP"));
  if (!res.ok) {
    return c.json({ error: res.error, ...(res.attemptsLeft !== undefined ? { attemptsLeft: res.attemptsLeft } : {}) }, res.status, { "Cache-Control": "no-store" });
  }
  return cookieMode
    ? cookieSessionResponse(c.env, res.session)
    : c.json(res.session, 200, { "Cache-Control": "no-store" });
});

// Device sign-in by approval (ADR 0016, issue #170): see src/shadow/oauth.ts.
api.post("/auth/device/start", async (c) => {
  const body = await parse(c, zDeviceStartBody);
  if (body instanceof Response) return body;
  const res = await startDevicePairing(c.env, body, c.req.header("CF-Connecting-IP"));
  return res.ok
    ? c.json(res.data, 200, { "Cache-Control": "no-store" })
    : c.json({ error: res.error }, res.status, { "Cache-Control": "no-store" });
});

api.post("/auth/device/poll", async (c) => {
  const body = await parse(c, zDevicePollBody);
  if (body instanceof Response) return body;
  const cookieMode = body.sessionMode === "cookie";
  if (cookieMode && !isAllowedWebOrigin(c.env, c.req.header("Origin"))) {
    return c.json({ error: "origin_not_allowed" }, 403, { "Cache-Control": "no-store" });
  }
  const res = await pollDevicePairing(c.env, body, c.req.header("CF-Connecting-IP"));
  if (res.status === "pending") return c.json({ status: "pending" }, 202, { "Cache-Control": "no-store" });
  if (res.status === "denied") return c.json({ error: "denied" }, 410, { "Cache-Control": "no-store" });
  if (res.status === "rate_limited") return c.json({ error: "too_many_attempts" }, 429, { "Cache-Control": "no-store" });
  if (res.status === "gone") return c.json({ error: "expired_or_unknown" }, 410, { "Cache-Control": "no-store" });
  if (!(await storeFor(c.env, res.userId).hasAppSession())) return c.json({ error: "expired_or_unknown" }, 410, { "Cache-Control": "no-store" });
  const session = await issueSession(c.env, res.userId);
  return cookieMode
    ? cookieSessionResponse(c.env, session)
    : c.json(session, 200, { "Cache-Control": "no-store" });
});

// Headless agent account creation & connection (ADR 0056, src/shadow/agentSignup.ts).
api.post("/agent/signup/start", async (c) => {
  const body = await parse(c, zAgentSignupStartBody);
  if (body instanceof Response) return body;
  const res = await startAgentSignup(c.env, body, c.req.header("CF-Connecting-IP"));
  if (res.ok) return c.json(res.data, 202, { "Cache-Control": "no-store" });
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (res.retryAfterSeconds) headers["Retry-After"] = String(res.retryAfterSeconds);
  return c.json({ error: res.error, ...(res.retryAfterSeconds ? { retryAfterSeconds: res.retryAfterSeconds } : {}) }, res.status, headers);
});

api.post("/agent/signup/poll", async (c) => {
  const body = await parse(c, zAgentSignupPollBody);
  if (body instanceof Response) return body;
  const res = await pollAgentSignup(c.env, body, c.req.header("CF-Connecting-IP"));
  if (res.status === "pending") return c.json({ status: "pending" }, 202, { "Cache-Control": "no-store" });
  if (res.status === "denied") return c.json({ error: "denied" }, 410, { "Cache-Control": "no-store" });
  if (res.status === "rate_limited") return c.json({ error: "too_many_attempts" }, 429, { "Cache-Control": "no-store" });
  if (res.status === "gone") return c.json({ error: "expired_or_unknown" }, 410, { "Cache-Control": "no-store" });
  try {
    c.executionCtx.waitUntil(refreshAccounts(c.env, [res.data.userId]));
  } catch {
    void refreshAccounts(c.env, [res.data.userId]);
  }
  return c.json(res.data, 200, { "Cache-Control": "no-store" });
});

// ---- everything below needs a bearer access token ----

/// Counts the request against the account's request budget (ADR 0074 §6,
/// src/limits/requestBudget.ts). Returns the 429 to send, or null. `counted`
/// is the count the session check already made.
async function requestBudget(c: Ctx, counted?: RequestCount): Promise<Response | null> {
  if (c.get("budgeted")) return null;
  c.set("budgeted", true);
  const userId = c.get("userId");
  return checkRequestBudget({
    env: c.env,
    userId,
    route: budgetRoute(c.req.method, c.req.url),
    counted,
    store: () => storeFor(c.env, userId),
    background: (work) => {
      try {
        c.executionCtx.waitUntil(work);
      } catch {
        void work;
      }
    },
  });
}

async function requireUser(c: Ctx, next: Next) {
  const header = c.req.header("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const claims = token ? await authenticate(c.env, token, { countRequest: !c.get("budgeted") }) : null;
  if (!claims) return c.json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
  const client = zClientName.safeParse(c.req.header("X-Septena-Client"));
  c.set("userId", claims.userId);
  c.set("sid", claims.sid);
  c.set("session", claims.sid);
  c.set("client", client.success ? client.data : null);
  c.set("actor", `app:${client.success ? client.data : "unknown"}`);
  const refused = await requestBudget(c, claims.requests);
  if (refused) return refused;
  await next();
}

/// Accepts either an app session bearer token (`sa1.*`) or an MCP OAuth access
/// token (`sm2.*`) with `tasks:read` scope. Used by the agent wake event stream
/// so both the app and background runners can subscribe.
async function requireAgentOrUser(c: Ctx, next: Next) {
  const header = c.req.header("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return c.json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });

  if (isMcpAccessToken(token)) {
    const counted: { requests?: RequestCount } = {};
    const grant = await verifyMcpAccess(c.env, token, counted);
    if (!grant) return c.json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
    if (!hasScope(grant, MCP_READ_SCOPE)) {
      return c.json({ error: "insufficient_scope", scope: MCP_READ_SCOPE }, 403);
    }
    c.set("userId", grant.userId);
    c.set("sid", null);
    c.set("session", grant.familyId ?? "");
    c.set("client", null);
    c.set("actor", `mcp:${grant.clientId}`);
    const refused = await requestBudget(c, counted.requests);
    if (refused) return refused;
    await next();
    return;
  }

  const claims = await authenticate(c.env, token, { countRequest: true });
  if (!claims) return c.json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
  const client = zClientName.safeParse(c.req.header("X-Septena-Client"));
  c.set("userId", claims.userId);
  c.set("sid", claims.sid);
  c.set("session", claims.sid);
  c.set("client", client.success ? client.data : null);
  c.set("actor", `app:${client.success ? client.data : "unknown"}`);
  const refused = await requestBudget(c, claims.requests);
  if (refused) return refused;
  await next();
}

/// A refusal for a broken limit (enforce mode only): 402 with the limit, the
/// upsell moment (spec §3.2) and its words.
function limitRefusal(c: Ctx, error: string, breach: LimitBreach) {
  return c.json({
    error, limit: breach.limit, upsell: breach.upsell, message: breach.upsell ? upsellLine(breach.upsell) : null,
  }, 402);
}

/// The caller's plan (docs/SYNC_SUBSCRIPTION_SPEC.md §6). Runs after
/// requireUser. Sync paths fail open (spec §6.4 finding 6) so a store hiccup
/// never stops sync for paying users; attachments stay fail-closed in enforce
/// mode.
function loadPlan(mode: PlanFailureMode, surface: string) {
  return async (c: Ctx, next: Next) => {
    try {
      const plan = await planFor(c.env, c.get("userId"));
      c.set("plan", plan);
      // Before enforcement, every free-account sync call says so, as the old
      // yes/no gate's would-block line did: spec §6.2 finds the user id here.
      if (plan.plan === "free" && !isEnforcing(c.env)) logEvent("entitlement_free_account", { userId: c.get("userId") });
    } catch (e) {
      if (planCheckFailed(c.env, c.get("userId"), surface, e, mode) === "block") {
        return c.json({ error: "plan_check_failed" }, 503);
      }
      c.set("plan", null);
    }
    await next();
  };
}

/// Server sync for this device (ADR 0023): the plan's device count. A device
/// past the count keeps its local data and stops syncing until it takes the
/// slot (`POST /v1/entitlement/device`). Runs after loadPlan.
async function requireSyncDevice(c: Ctx, next: Next) {
  const plan = c.get("plan");
  const sid = c.get("sid");
  // A token from before session ids names no device; it refreshes within
  // the hour and carries one from then on.
  if (plan && sid) {
    const { syncing } = await storeFor(c.env, c.get("userId")).deviceAccess(sid, c.get("client"), plan.limits.devices, Date.now(), clientVersion(c.req.header("X-Septena-Version"), c.req.header("X-Septena-Client")), requestCountry(c.req.raw));
    // No plan caps devices (ADR 0091 §1), so `syncing` is false only for a
    // capped table row a later plan might add. No upsell answers it.
    const breach: LimitBreach | null = syncing ? null : { limit: "devices", upsell: null };
    if (decide(c.env, c.get("userId"), "sync_device", plan, breach) === "block") return limitRefusal(c, "device_not_syncing", breach!);
  }
  await next();
}

/// Records a companion device (Orb, Watch) in `devices` without taking a sync slot.
async function recordCompanionDevice(c: Ctx, next: Next) {
  const sid = c.get("sid");
  if (sid) {
    await storeFor(c.env, c.get("userId")).touchCompanionDevice(
      sid,
      c.get("client"),
      Date.now(),
      clientVersion(c.req.header("X-Septena-Version"), c.req.header("X-Septena-Client")),
      requestCountry(c.req.raw),
    );
  }
  await next();
}

/// Entitlement and admin routes exist only on api.septena.app, so
/// mcp.septena.app answers exactly as before.
async function apiHostOnly(c: Ctx, next: Next) {
  if (new URL(c.req.url).host !== new URL(c.env.API_PUBLIC_URL).host) return c.notFound();
  await next();
}

/// Like `requireUser`, but also allows a single-use `?ticket=` on `GET /v1/sync/ws`
/// because browser WebSockets cannot set `Authorization` (docs/WEB_CLIENT_SPEC.md §5).
async function requireSyncUser(c: Ctx, next: Next) {
  const header = c.req.header("Authorization") ?? "";
  const isWsRoute = c.req.method === "GET" && new URL(c.req.url).pathname.endsWith("/sync/ws");
  const ticket = isWsRoute && !header ? c.req.query("ticket") : undefined;
  if (ticket) {
    const origin = c.req.header("Origin");
    if (origin && !isAllowedWebOrigin(c.env, origin)) {
      return c.json({ error: "origin_not_allowed" }, 403);
    }
    const claims = await redeemWsTicket(c.env, ticket);
    if (!claims) return c.json({ error: "unauthorized" }, 401);
    c.set("userId", claims.userId);
    c.set("sid", claims.sid);
    c.set("session", claims.sid ?? "");
    c.set("client", claims.client);
    c.set("actor", `app:${claims.client ?? "unknown"}`);
    const refused = await requestBudget(c);
    if (refused) return refused;
    await next();
    return;
  }
  return requireUser(c, next);
}

api.use("/sync/*", requireSyncUser, loadPlan("open", "sync"), requireSyncDevice);
api.use("/stats/seed", requireUser, loadPlan("open", "sync"), requireSyncDevice);
api.use("/stats/clear", requireUser);
api.use("/attachments/*", requireUser, loadPlan("closed", "attachments"), requireSyncDevice);
api.use("/account", async (c, next) => {
  const header = c.req.header("Authorization") ?? "";
  if (c.req.method === "DELETE" && header.startsWith("Bearer ") && await accountAlreadyDeleted(c.env, header.slice(7))) {
    return c.body(null, 204);
  }
  await next();
}, requireUser);
api.use("/account/*", requireUser);
api.use("/devices/*", requireUser);
api.use("/ical/settings", requireUser);
api.use("/calendar/*", requireUser);
api.use("/changes", requireUser, loadPlan("open", "changes"), requireSyncDevice);
api.use("/changes/decisions", requireUser, loadPlan("open", "changes"), requireSyncDevice);
api.use("/notes/*", requireUser);
api.use("/pair/*", requireUser);
api.use("/auth/device", requireUser);
api.use("/auth/identities", requireUser);
api.use("/beta", requireUser);
api.use("/beta/progress", requireUser);
api.use("/auth/identities/*", requireUser);
api.use("/auth/link/email/*", requireUser);
api.use("/auth/link/apple", requireUser);
api.use("/auth/link/google/*", requireUser);
api.use("/auth/link/oidc/*", requireUser);
// The watch and Orb are companions of a signed-in phone or Mac: they load
// the plan and appear in Devices, but take no sync device slot of their own.
api.use("/tasks", requireUser, loadPlan("open", "tasks"), recordCompanionDevice);
api.use("/tasks/*", requireUser, loadPlan("open", "tasks"), recordCompanionDevice);
api.use("/companion/*", requireUser, loadPlan("open", "tasks"), recordCompanionDevice);
api.use("/shares", apiHostOnly, requireUser);
api.use("/shares/*", apiHostOnly, requireUser);
api.use("/access", apiHostOnly, requireUser);
api.use("/access/*", apiHostOnly, requireUser);
api.use("/agent/events/*", apiHostOnly, requireAgentOrUser);
api.use("/agent/webhooks", apiHostOnly, requireUser);
api.use("/agent/webhooks/*", apiHostOnly, requireUser);
api.use("/entitlement", apiHostOnly, requireUser);
api.use("/entitlement/*", apiHostOnly, requireUser);
api.use("/webhooks/*", apiHostOnly);
api.use("/admin/*", apiHostOnly);

api.post("/sync/push", async (c) => {
  const body = await parse(c, zPushBody);
  if (body instanceof Response) return body;
  const userId = c.get("userId");
  const { result, purgedAttachmentIds } = await storeFor(c.env, userId).push(body.ops as Op[], c.get("actor"));
  if (purgedAttachmentIds.length) {
    c.executionCtx.waitUntil(c.env.ATTACHMENTS.delete(purgedAttachmentIds.map((id) => attachmentKey(userId, id))));
  }
  return c.json(result);
});

export const zSyncPullQuery = z.object({
    since: z.coerce.number().int().min(0).default(0),
    limit: z.coerce.number().int().min(1).max(1_000).default(500),
    // `settings=1`: the client syncs the `setting` entity (TaskStore.pull).
    settings: z.enum(["0", "1"]).default("0"),
    // `checklists=1`: the client syncs the `checklistItem` entity (TaskStore.pull).
    checklists: z.enum(["0", "1"]).default("0"),
    // `tags=1`: the client syncs the `tag` entity (TaskStore.pull).
    tags: z.enum(["0", "1"]).default("0"),
    // `refs=1`: the client syncs the `taskRef` entity (TaskStore.pull).
    refs: z.enum(["0", "1"]).default("0"),
    // `doSessions=1`: the client syncs the `doSession` entity (TaskStore.pull).
    doSessions: z.enum(["0", "1"]).default("0"),
    repeatWindows: z.enum(["0", "1"]).default("0"),
    // `statDays=1`: the page carries `statDays`, every user stats row, when
    // they changed after `since` (docs/USER_STATS_SPEC.md §5). Read-only.
    statDays: z.enum(["0", "1"]).default("0"),
    // `levelOffers=1`: every page carries `levelOffers`, the offers to move an
    // agent one level (ADR 0098). Read-only.
    levelOffers: z.enum(["0", "1"]).default("0"),
    // `agentRuns=1`: every page carries `agentRuns`, the newest 20 agent runs
    // per task (docs/TASK_FACTORY_SPEC.md §9, #1914). Read-only.
    agentRuns: z.enum(["0", "1"]).default("0"),
  });

api.get("/sync/pull", async (c) => {
  const q = zSyncPullQuery.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "invalid_request" }, 400);
  return c.json(await storeFor(c.env, c.get("userId")).pull(
    q.data.since,
    q.data.limit,
    q.data.settings === "1",
    q.data.checklists === "1",
    q.data.tags === "1",
    q.data.refs === "1",
    q.data.doSessions === "1",
    q.data.repeatWindows === "1",
    q.data.statDays === "1",
    q.data.levelOffers === "1",
    q.data.agentRuns === "1",
  ));
});

// ---- user stats (docs/USER_STATS_SPEC.md §5, ADR 0063) ----

/// A device's own `stat_days` rows from before it had an account.
export const zStatSeedBody = z.object({
  rows: z.array(z.object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD"),
    metric: z.string().refine((m) => STAT_METRICS.includes(m), "unknown metric"),
    count: z.number().int().min(1).max(1_000_000),
  }).strict()).max(MAX_SEED_ROWS),
}).strict();

/// First sign-in of a device that counted without an account: its local
/// rows replace the account's, once, while the account may take them
/// (`StatBook.seedAllowed`). Otherwise the seed is ignored: `seeded: false`.
api.post("/stats/seed", async (c) => {
  const body = await parse(c, zStatSeedBody);
  if (body instanceof Response) return body;
  const seeded = await storeFor(c.env, c.get("userId")).seedStatDays(body.rows);
  return c.json({ seeded });
});

/// "Clear reflection stats": removes every `stat_days` row, never a task.
api.post("/stats/clear", async (c) => {
  const cleared = await storeFor(c.env, c.get("userId")).clearStatDays();
  return c.json({ cleared });
});

async function liveSocket(c: Ctx) {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") return c.json({ error: "expected_websocket" }, 426);
  // Without live sync the app polls `/sync/pull` (spec §3).
  const plan = c.get("plan");
  if (plan && !plan.limits.liveSync) {
    const breach: LimitBreach = { limit: "liveSync", upsell: null };
    if (decide(c.env, c.get("userId"), "sync_live", plan, breach) === "block") return limitRefusal(c, "live_sync_not_in_plan", breach);
  }
  return storeFor(c.env, c.get("userId")).fetch(withSession(c.req.raw, c.get("session"), SESSION_HEADER));
}

api.post("/sync/ws-ticket", async (c) => {
  const ticket = await issueWsTicket(c.env, {
    userId: c.get("userId"),
    sid: c.get("sid"),
    client: c.get("client"),
  });
  return c.json(ticket, 200, { "Cache-Control": "no-store" });
});

api.get("/sync/ws", liveSocket);

export const zDecisionPage = z.object({
  before: z.coerce.number().int().positive().safe().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

api.get("/changes/decisions", async (c) => {
  const page = zDecisionPage.safeParse(c.req.query());
  if (!page.success) return c.json({ error: "invalid_request" }, 400);
  const store = storeFor(c.env, c.get("userId"));
  return c.json(await store.decisionHistory(page.data.before ?? null, page.data.limit), 200, { "Cache-Control": "no-store" });
});

// ---- change history (who changed what, with before/after values) ----

export const zChangesQuery = z.object({
  entity: z.enum(["task", "area", "project", "attachment", "checklistItem", "taskRef", "doSession", "tag", "convo", "setting", "turn"]).optional(),
  id: zId.optional(),
  before: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

api.get("/changes", async (c) => {
  const q = zChangesQuery.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "invalid_request" }, 400);
  const store = storeFor(c.env, c.get("userId"));
  const entity = q.data.entity ?? null;
  const id = q.data.id ?? null;
  // Every plan reads all history (ADR 0091 §1: no memory window). The store
  // keeps changes for `changeLogTtlDays` on every plan.
  const changes = (await store.history(entity, id, q.data.before ?? null, q.data.limit, null)) as unknown as ChangeEntry[];
  return c.json({ changes });
});

// ---- project & area notes history (docs/PROJECT_NOTES_SPEC.md §6, #123) ----

api.route("/notes", notesHistoryRest);

// ---- attachments (bytes proxied through the Worker; §10 limits) ----

// An agent's file. Its own token is the only credential, so this sits outside
// requireUser (src/shadow/attachments.ts).
api.put("/agent/upload", apiHostOnly, agentUpload);

api.put("/attachments/:id", async (c) => {
  const id = zId.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ error: "invalid_id" }, 400);
  const length = Number(c.req.header("Content-Length"));
  if (!Number.isInteger(length) || length < 0) return c.json({ error: "length_required" }, 411);
  if (length > MAX_ATTACHMENT_BYTES) return c.json({ error: "too_large", max: MAX_ATTACHMENT_BYTES }, 413);
  const userId = c.get("userId");
  const store = storeFor(c.env, userId);
  const refused = await attachmentRefusal(c.env, userId, c.get("plan"), length, async () => store.attachmentBytes());
  if (refused) return limitRefusal(c, refused.error, refused.breach);
  const problem = await store.checkUpload(id.data, length);
  if (problem === "not_found") return c.json({ error: "push_metadata_first" }, 404);
  if (problem === "size_mismatch") return c.json({ error: "size_mismatch" }, 409);
  const body = c.req.raw.body;
  if (!body) return c.json({ error: "empty_body" }, 400);
  await c.env.ATTACHMENTS.put(attachmentKey(userId, id.data), body);
  const rev = await store.finishUpload(id.data, c.get("actor"));
  if (rev === null) {
    // Deleted while uploading: do not keep orphan bytes.
    c.executionCtx.waitUntil(c.env.ATTACHMENTS.delete(attachmentKey(userId, id.data)));
    return c.json({ error: "deleted" }, 410);
  }
  return c.json({ rev });
});

api.get("/attachments/:id", async (c) => {
  const id = zId.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ error: "invalid_id" }, 400);
  const userId = c.get("userId");
  const info = await storeFor(c.env, userId).downloadInfo(id.data);
  if (!info) return c.json({ error: "not_found" }, 404);
  const obj = await c.env.ATTACHMENTS.get(attachmentKey(userId, id.data));
  if (!obj) return c.json({ error: "not_found" }, 404);
  return new Response(obj.body, {
    headers: {
      "Content-Type": info.contentType,
      "Content-Length": String(obj.size),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(info.filename)}`,
      "Cache-Control": "private, no-store",
    },
  });
});

// ---- approving a sign-in code: a new device or a Claude connector (src/shadow/oauth.ts) ----

api.post("/pair/inspect", async (c) => {
  const body = await parse(c, zPairInspectBody);
  if (body instanceof Response) return body;
  const res = await inspectPairing(c.env, c.get("userId"), body);
  return res.ok
    ? c.json({ kind: res.kind, client: res.client, expiresIn: res.expiresIn }, 200, { "Cache-Control": "no-store" })
    : c.json({ error: res.error }, res.status);
});

// ---- a session for a companion device (the Apple Watch) ----

/// A signed-in app mints a SEPARATE session for a device it hands it to over
/// a private channel (WatchConnectivity). Refresh tokens are single-use and
/// rotate, so two devices can never share one: each would sign the other out.
/// The first token lives 7 days, and each renewal gives a full one.
/// The new session is a sibling, revocable on its own through /auth/signout.
/// The store records the calling session as its parent (#1119). A widget
/// session (`kind: "widgets"`, or a client named `*-widgets`) lists under
/// that device in Devices & Access and ends when it ends. An empty body (the
/// watch, apps from before #1119) is accepted.
export const zDeviceSessionBody = z.object({
  kind: z.enum(["widgets"]).optional(),
}).strict();

api.post("/auth/device", async (c) => {
  const userId = c.get("userId");
  const raw = await c.req.text();
  let input: unknown = {};
  if (raw.trim() !== "") {
    try {
      input = JSON.parse(raw);
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }
  }
  const body = zDeviceSessionBody.safeParse(input);
  if (!body.success) return c.json({ error: "invalid_request", issues: body.error.issues.slice(0, 20) }, 400);
  const parentSid = c.get("sid");
  logEvent("api_device_session", { by: c.get("actor"), kind: body.data.kind ?? null });
  return c.json(await issueSession(
    c.env,
    userId,
    HANDOFF_TTL_S,
    parentSid ? { parentSid, kind: body.data.kind ?? null } : null,
  ));
});

// ---- Sign-in methods management (ADR 0047 decision 6, #171, #643) ----
// Only app sessions reach these routes; agents cannot list, add, or remove
// sign-in methods.

// The beta checklist (ADR 0064, registry/beta.json): only a tester's account
// gets anything to draw.
api.get("/beta", async (c) => {
  const q = zBetaQuery.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "invalid_request", issues: q.error.issues.slice(0, 5) }, 400);
  let ctx: { waitUntil(p: Promise<unknown>): void } | undefined;
  try { ctx = c.executionCtx; } catch { /* no execution context: measure inline */ }
  return c.json(await betaState(c.env, c.get("userId"), ctx, q.data.checklist === "page"), 200, { "Cache-Control": "no-store" });
});

api.post("/beta/progress", async (c) => {
  const body = await parse(c, zBetaProgressBody);
  if (body instanceof Response) return body;
  if (!(await betaProgress(c.env, c.get("userId"), body))) return c.json({ error: "not_a_tester" }, 404);
  return c.body(null, 204);
});

api.get("/auth/identities", async (c) => {
  return c.json(await listUserIdentities(c.env, c.get("userId")), 200, { "Cache-Control": "no-store" });
});

api.delete("/auth/identities/:id", async (c) => {
  let id: string;
  try {
    id = decodeURIComponent(c.req.param("id") ?? "");
  } catch {
    return c.json({ error: "invalid_request" }, 400, { "Cache-Control": "no-store" });
  }
  if (!id || id.length > 300) return c.json({ error: "invalid_request" }, 400, { "Cache-Control": "no-store" });
  const res = await unlinkIdentityFromAccount(c.env, c.get("userId"), id);
  if (!res.ok) return c.json({ error: res.error }, res.status, { "Cache-Control": "no-store" });
  return c.json({ ok: true, identities: res.identities, canRemove: res.canRemove }, 200, { "Cache-Control": "no-store" });
});

api.post("/auth/link/email/start", async (c) => {
  const body = await parse(c, zEmailStartBody);
  if (body instanceof Response) return body;
  const res = await startEmailSignIn(c.env, body, c.req.header("CF-Connecting-IP"));
  if (res.ok) return c.json({ status: "sent", expiresInSeconds: res.expiresInSeconds, codeLength: 6 }, 202, { "Cache-Control": "no-store" });
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (res.retryAfterSeconds) headers["Retry-After"] = String(res.retryAfterSeconds);
  return c.json({ error: res.error, ...(res.retryAfterSeconds ? { retryAfterSeconds: res.retryAfterSeconds } : {}) }, res.status, headers);
});

api.post("/auth/link/email/verify", async (c) => {
  const body = await parse(c, zLinkEmailVerifyBody);
  if (body instanceof Response) return body;
  const res = await linkEmailToAccount(c.env, c.get("userId"), body, c.req.header("CF-Connecting-IP"));
  if (!res.ok) {
    return c.json({ error: res.error, ...(res.attemptsLeft !== undefined ? { attemptsLeft: res.attemptsLeft } : {}) }, res.status, { "Cache-Control": "no-store" });
  }
  return c.json({ ok: true, created: res.created, identities: res.identities, canRemove: res.canRemove }, 200, { "Cache-Control": "no-store" });
});

api.post("/auth/link/apple", async (c) => {
  const body = await parse(c, zAppleBody);
  if (body instanceof Response) return body;
  try {
    const apple = await verifyAppleIdentityToken(body.identityToken, body.nonce, acceptedAppleAudiences(c.env));
    const res = await linkProviderToAccount(c.env, c.get("userId"), "apple", apple.sub);
    if (!res.ok) return c.json({ error: res.error }, res.status, { "Cache-Control": "no-store" });
    return c.json({ ok: true, created: res.created, identities: res.identities, canRemove: res.canRemove }, 200, { "Cache-Control": "no-store" });
  } catch (e) {
    if (e instanceof AppleIdentityError) {
      return c.json({ error: "invalid_identity_token" }, 401, { "Cache-Control": "no-store" });
    }
    throw e;
  }
});

api.post("/auth/link/google/native", async (c) => {
  if (!isGoogleNativeEnabled(c.env)) return c.json({ error: "provider_off" }, 503, { "Cache-Control": "no-store" });
  const body = await parse(c, zGoogleNativeBody);
  if (body instanceof Response) return body;
  try {
    const google = await verifyGoogleNativeToken(c.env, body);
    const res = await linkProviderToAccount(c.env, c.get("userId"), "google", google.subject);
    if (!res.ok) return c.json({ error: res.error }, res.status, { "Cache-Control": "no-store" });
    return c.json({ ok: true, created: res.created, identities: res.identities, canRemove: res.canRemove }, 200, { "Cache-Control": "no-store" });
  } catch (e) {
    if (e instanceof OidcTokenError) {
      return c.json({ error: "invalid_identity_token" }, 401, { "Cache-Control": "no-store" });
    }
    throw e;
  }
});

api.post("/auth/link/oidc/start", async (c) => {
  const body = await parse(c, zOidcLinkStartBody);
  if (body instanceof Response) return body;
  const res = await startOidcLinkUrl(c.env, c.get("userId"), body);
  if (!res.ok) return c.json({ error: res.error }, res.status, { "Cache-Control": "no-store" });
  return c.json({ url: res.url }, 200, { "Cache-Control": "no-store" });
});

// ---- APNs device push tokens (F1b #213, docs/TASK_FACTORY_SPEC.md §8) ----

// Alert tokens (agent pushes) take `ios | watchos`; widget tokens take the
// widget platforms (docs/WIDGETS_V2_SPEC.md §5.3). Apple tokens are hex,
// an `android` token is an FCM token.
const zPushToken = z.string().min(20).max(4096);
export const zPushTokenRegisterBody = z.object({
  token: zPushToken,
  platform: z.enum(["ios", "watchos", ...WIDGET_PLATFORMS]).default("ios"),
  kind: z.enum(["alert", "widget"]).default("alert"),
  sandbox: z.boolean().default(false),
  deviceId: z.string().trim().min(1).max(128).optional(),
}).strict().superRefine((b, ctx) => {
  if (!isValidPushTokenFor(b.platform, b.token)) {
    ctx.addIssue({ code: "custom", path: ["token"], message: "invalid token for this platform" });
  }
  if ((b.kind === "widget") !== isWidgetPlatform(b.platform)) {
    ctx.addIssue({ code: "custom", path: ["kind"], message: "kind and platform do not match" });
  }
});
export const zPushTokenDeleteBody = z.object({
  token: z.string().refine((t) => isValidPushTokenFor("android", t) || isValidPushTokenFor("ios", t), "invalid token"),
}).strict();

api.post("/devices/push-token", async (c) => {
  const body = await parse(c, zPushTokenRegisterBody);
  if (body instanceof Response) return body;
  const saved = await storeFor(c.env, c.get("userId")).upsertPushToken({
    token: normalizePushToken(body.platform, body.token),
    deviceId: body.deviceId ?? c.get("sid") ?? null,
    platform: body.platform,
    kind: body.kind,
    sandbox: body.sandbox,
  });
  logEvent("push_token_registered", { platform: saved.platform, kind: saved.kind, sandbox: saved.sandbox });
  return c.json({ ok: true, platform: saved.platform, kind: saved.kind, sandbox: saved.sandbox }, 200, { "Cache-Control": "no-store" });
});

api.delete("/devices/push-token", async (c) => {
  const body = await parse(c, zPushTokenDeleteBody);
  if (body instanceof Response) return body;
  const removed = await storeFor(c.env, c.get("userId")).deletePushToken(body.token);
  logEvent("push_token_deleted", { removed });
  return c.body(null, 204);
});

// ---- task views and verbs for thin clients (src/api/tasksRest.ts) ----

// The same socket for a companion device (docs/COMPANION_DEVICES_SPEC.md §4):
// it has no task store, so it takes no sync device slot. It carries a revision
// number only.
api.get("/tasks/live", liveSocket);
api.route("/tasks", tasksRest);
api.route("/companion", companionRest);

// ---- shared projects (src/api/shares.ts) ----

api.route("/shares", shares);

api.post("/pair/approve", async (c) => {
  const body = await parse(c, zPairApproveBody);
  if (body instanceof Response) return body;
  const res = await approvePairing(c.env, c.get("userId"), body);
  return res.ok
    ? c.json({ ok: true, client: res.client, kind: res.kind }, 200, { "Cache-Control": "no-store" })
    : c.json({ error: res.error }, res.status, { "Cache-Control": "no-store" });
});

api.post("/pair/deny", async (c) => {
  const body = await parse(c, zPairDenyBody);
  if (body instanceof Response) return body;
  const res = await denyPairing(c.env, c.get("userId"), body);
  return res.ok
    ? c.json({ ok: true, client: res.client, kind: res.kind }, 200, { "Cache-Control": "no-store" })
    : c.json({ error: res.error }, res.status, { "Cache-Control": "no-store" });
});

// ---- Devices & Access (Settings > Devices) ----
// Every place the account is signed in: app sessions (one per install) and
// MCP connections (Claude, ChatGPT and other connector clients).

export const zSid = z.string().uuid();
export const zFamilyId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

api.get("/access", async (c) => {
  const userId = c.get("userId");
  let cap: number | null = null;
  try {
    cap = (await planFor(c.env, userId)).limits.devices;
  } catch {
    // The list still shows; "syncing" then reads true for every device.
  }
  const summary = await storeFor(c.env, userId).accessSummary(c.get("sid"), cap, Date.now());
  return c.json(summary, 200, { "Cache-Control": "no-store" });
});

/// Signs another device out. The caller's own device signs out through
/// /v1/auth/signout, which also clears its keychain.
api.delete("/access/devices/:sid", async (c) => {
  const sid = zSid.safeParse(c.req.param("sid"));
  if (!sid.success) return c.json({ error: "invalid_request" }, 400);
  if (sid.data === c.get("sid")) return c.json({ error: "current_device" }, 400);
  const userId = c.get("userId");
  const hashes = await storeFor(c.env, userId).revokeDevice(sid.data);
  if (!hashes.length) return c.json({ error: "not_found" }, 404);
  logEvent("access_device_signed_out", { userId, by: c.get("actor") });
  return c.body(null, 204);
});

api.delete("/access/connections/:id", async (c) => {
  const id = zFamilyId.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ error: "invalid_request" }, 400);
  const userId = c.get("userId");
  const had = await disconnectFamily(c.env, userId, id.data);
  if (!had) return c.json({ error: "not_found" }, 404);
  logEvent("access_connection_revoked", { userId, by: c.get("actor") });
  return c.body(null, 204);
});

/// Creates an agent key (#86) for an agent that cannot sign in. Only an app
/// session reaches this route, so an agent cannot mint keys. The key is in
/// this reply only. The key's row in the Agents list is `id`: rename and
/// revoke use the connection routes above and below.
export const zCreateKeyBody = z.object({
  name: zAgentName,
  access: z.enum(["read", "write"]).default("write"),
}).strict();

api.post("/access/keys", async (c) => {
  const body = zCreateKeyBody.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid_request" }, 400);
  const userId = c.get("userId");
  const scope = body.data.access === "write" ? `${MCP_READ_SCOPE} ${MCP_WRITE_SCOPE}` : MCP_READ_SCOPE;
  const created = await createAgentKey(c.env, userId, body.data.name, scope);
  logEvent("access_key_created", { userId, by: c.get("actor"), access: body.data.access });
  return c.json(created, 201, { "Cache-Control": "no-store" });
});

/// Renames an agent (`name: null` goes back to the client's registered
/// name), and sets what it may do (ADR 0096): `level` sets every state,
/// `states` then overrides some, `areas` replaces its lists (`null` = all).
/// Only an app session reaches this route: an agent never raises its own
/// access.
const zAccessState = z.enum(["allow", "ask", "off"]);
export const zRenameConnectionBody = z.object({
  name: zAgentName.nullable().optional(),
  level: z.string().regex(/^[a-z]{1,32}$/).optional(),
  states: z.record(z.string().regex(/^[a-z]{1,32}$/), zAccessState).optional(),
  areas: z.array(z.string().min(1).max(128)).max(500).nullable().optional(),
  paused: z.boolean().optional(),
}).strict().refine((b) => Object.keys(b).length > 0, "empty body");

api.patch("/access/connections/:id", async (c) => {
  const id = zFamilyId.safeParse(c.req.param("id"));
  const body = zRenameConnectionBody.safeParse(await c.req.json().catch(() => null));
  if (!id.success || !body.success) return c.json({ error: "invalid_request" }, 400);
  const userId = c.get("userId");
  const store = storeFor(c.env, userId);
  const { name, paused, ...access } = body.data;
  if (name !== undefined) {
    const had = await store.renameConnection(id.data, name);
    if (!had) return c.json({ error: "not_found" }, 404);
    logEvent("access_connection_renamed", { userId, by: c.get("actor") });
  }
  if (access.level !== undefined || access.states !== undefined || access.areas !== undefined) {
    const ok = await store.setConnectionAccess(id.data, access);
    if (!ok) return c.json({ error: (await store.connectionAccess(id.data)) ? "invalid_request" : "not_found" }, (await store.connectionAccess(id.data)) ? 400 : 404);
    logEvent("access_connection_access_set", { userId, by: c.get("actor"), level: access.level ?? null, scoped: Array.isArray(access.areas) });
  }
  if (paused !== undefined) {
    const ok = await store.setConnectionPaused(id.data, paused, c.get("actor"));
    if (!ok) return c.json({ error: "not_found" }, 404);
    logEvent("access_connection_paused", { userId, by: c.get("actor"), paused });
  }
  return c.body(null, 204);
});

/// One agent's Activity (ADR 0096): its changes and its refused writes,
/// newest first.
api.get("/access/connections/:id/activity", async (c) => {
  const id = zFamilyId.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ error: "invalid_request" }, 400);
  const limit = Number(c.req.query("limit") ?? 100);
  const store = storeFor(c.env, c.get("userId"));
  if (!(await store.connectionAccess(id.data))) return c.json({ error: "not_found" }, 404);
  const entries = await store.connectionActivity(id.data, Number.isFinite(limit) ? limit : 100, c.req.query("held") === "1");
  return c.json({ entries }, 200, { "Cache-Control": "no-store" });
});

/// Undo one change an agent made, from its Activity page (ADR 0097). The
/// person's write: it syncs like any other change. 409 `changed` when the
/// row moved on since the agent's change.
api.post("/access/connections/:id/activity/:rev/undo", async (c) => {
  const id = zFamilyId.safeParse(c.req.param("id"));
  const rev = z.coerce.number().int().positive().safeParse(c.req.param("rev"));
  if (!id.success || !rev.success) return c.json({ error: "invalid_request" }, 400);
  const userId = c.get("userId");
  const store = storeFor(c.env, userId);
  const r = await store.undoAgentChange(id.data, rev.data, c.get("actor"));
  if (r.status === "not_found") return c.json({ error: "not_found" }, 404);
  if (r.status !== "undone") return c.json({ error: r.status }, 409);
  if (r.purgedAttachmentIds.length) {
    c.executionCtx.waitUntil(c.env.ATTACHMENTS.delete(r.purgedAttachmentIds.map((a) => attachmentKey(userId, a))));
  }
  logEvent("access_activity_undone", { userId, by: c.get("actor") });
  return c.json({ rev: r.rev }, 200, { "Cache-Control": "no-store" });
});

/// The person's answer to a level offer (ADR 0098): Allow moves the agent one
/// level up or down, Not now hides the offer for 30 days. Only an app session
/// reaches this route. 409 `offer_ended` when the offer no longer holds, and
/// `paused` while all agents are paused. The same answer twice is fine.
export const zLevelOfferAnswerBody = z.object({
  offer: z.string().uuid(),
  answer: z.enum(["allow", "not_now"]),
}).strict();

api.post("/access/connections/:id/offer", async (c) => {
  const id = zFamilyId.safeParse(c.req.param("id"));
  const body = zLevelOfferAnswerBody.safeParse(await c.req.json().catch(() => null));
  if (!id.success || !body.success) return c.json({ error: "invalid_request" }, 400);
  const userId = c.get("userId");
  const r = await storeFor(c.env, userId).answerLevelOffer(id.data, body.data.offer, body.data.answer);
  if (r.status === "not_found") return c.json({ error: "not_found" }, 404);
  if (r.status !== "ok") return c.json({ error: r.status === "paused" ? "paused" : "offer_ended" }, 409);
  logEvent("access_level_offer_answered", { userId, by: c.get("actor"), answer: body.data.answer });
  return c.json({ level: r.level }, 200, { "Cache-Control": "no-store" });
});

// ---- sync entitlement (docs/SYNC_SUBSCRIPTION_SPEC.md §5–§6) ----

const zJws = z.string().min(20).max(20_000);
export const zEntitlementAppleBody = z.object({ signedTransaction: zJws, signedRenewalInfo: zJws.optional() }).strict();

/// The caller's entitlement, and the appAccountToken the app must pass to
/// `Product.purchase(options: [.appAccountToken(_)])`.
api.get("/entitlement", async (c) => {
  const userId = c.get("userId");
  const appAccountToken = await appAccountTokenFor(userId);
  c.executionCtx.waitUntil(rememberAppAccountToken(c.env, userId, appAccountToken));
  const keys = { connectorWrites: usageKeys.connectorWrites(), agentRuns: usageKeys.agentRuns() };
  const state = await planFor(c.env, userId, [keys.connectorWrites, keys.agentRuns]);
  const store = storeFor(c.env, userId);
  const sid = c.get("sid");
  const now = Date.now();
  const devices = await store.deviceSummary(state.limits.devices, now);
  const syncDevices = devices.filter((d) => !d.companion);
  const syncingDevices = syncDevices.filter((d) => d.syncing).length;
  const hasFreeSlot = syncingDevices < (state.limits.devices ?? Infinity);
  return c.json({
    userId,
    appAccountToken,
    active: state.rows.some((r) => isRowActive(r, now)),
    enforced: isEnforcing(c.env),
    entitlements: state.rows.map((r) => ({ ...r, active: isRowActive(r, now) })),
    // Kept for older app versions: a legacy reverse-trial row's end (ms) while
    // it is the only active row, else null. No new account gets a trial
    // (ADR 0091 §4); current apps ignore it.
    trialEndsAt: trialEndsAt(state.rows, now),
    // The plan table row the server enforces (spec §6). Apps read limits
    // here and never hardcode them.
    plan: state.plan,
    limits: state.limits,
    usage: {
      connectorWritesToday: state.usage[keys.connectorWrites],
      agentRunsThisMonth: state.usage[keys.agentRuns],
    },
    device: {
      // A device that holds a slot, or any device when a slot is free
      // (including after 14 days of holder inactivity), syncs on its next call.
      syncing: sid ? ((devices.find((d) => d.sid === sid)?.syncing ?? false) || hasFreeSlot) : true,
      syncingDevices,
      knownDevices: syncDevices.length,
    },
  });
});

/// Moves the sync slot to this device ("sync this device instead", spec
/// §3.2). On a capped plan the device used least recently stops syncing and
/// keeps its local data. Free on every plan, limited to one manual move per
/// 24 hours on a capped plan (spec §6.4 finding 2).
api.post("/entitlement/device", async (c) => {
  const sid = c.get("sid");
  if (!sid) return c.json({ error: "refresh_token_first" }, 409);
  const userId = c.get("userId");
  const store = storeFor(c.env, userId);
  let plan: PlanState | null = null;
  try {
    plan = await planFor(c.env, userId);
  } catch (e) {
    // Sync of one device is free; a failed plan read lets the move through.
    planCheckFailed(c.env, userId, "device_slot_move", e, "open");
  }
  const enforce = isEnforcing(c.env);
  const res = await store.claimDeviceSlot(sid, c.get("client"), plan?.limits.devices ?? null, enforce);
  if (!res.ok || res.wouldBlock) {
    const breach: LimitBreach = { limit: "devices", upsell: null };
    if (plan && decide(c.env, userId, "device_slot_move", plan, breach) === "block") {
      return limitRefusal(c, "device_move_rate_limited", breach);
    }
  }
  logEvent("device_slot_claimed", { userId, moved: res.ok ? res.moved : false });
  return c.json({ syncing: true });
});

/// For a one-time pass (ADR 0088), preserve an existing transaction's computed
/// expiry on restore/replay (including any provisional REST-sync `rcnon:` row),
/// or stack a fixed-year pass on top of any active Plus expiry.
function passOptionsAndProvisional(
  existing: EntitlementRow[],
  rowId: string,
  source: RevenueCatSource,
  productId: string | null | undefined,
  hasExpiry: boolean,
  isPass: boolean,
  now = Date.now(),
): { passOpts: { existingExpiresAt?: number | null; stackFrom?: number }; provisionalId?: string } {
  if (!hasExpiry && isPass && !existing.some((r) => r.id === rowId)) {
    const provisional = findProvisionalPassRow(existing, source, productId);
    if (provisional) {
      return {
        passOpts: provisional.expiresAt !== null ? { existingExpiresAt: provisional.expiresAt } : {},
        provisionalId: provisional.id,
      };
    }
  }
  return { passOpts: passOptionsFromRows(existing, rowId, hasExpiry, isPass, now) };
}

/// A StoreKit 2 transaction the app holds (after purchase, and for every item
/// of Transaction.currentEntitlements on restore).
api.post("/entitlement/apple", async (c) => {
  const body = await parse(c, zEntitlementAppleBody);
  if (body instanceof Response) return body;
  const userId = c.get("userId");
  let tx: JwsTransaction;
  let renewal: JwsRenewalInfo | undefined;
  try {
    tx = await verifyAppleJws<JwsTransaction>(body.signedTransaction);
    if (body.signedRenewalInfo) renewal = await verifyAppleJws<JwsRenewalInfo>(body.signedRenewalInfo);
  } catch (e) {
    if (e instanceof AppleJwsError) {
      logEvent("entitlement_apple", { ok: false, reason: e.message });
      return c.json({ error: "invalid_signed_transaction" }, 400);
    }
    throw e;
  }
  const appAccountToken = await appAccountTokenFor(userId);
  if (!tx.appAccountToken || tx.appAccountToken.toLowerCase() !== appAccountToken) {
    logEvent("entitlement_apple", { ok: false, reason: "account_mismatch", userId });
    return c.json({ error: "account_mismatch" }, 403);
  }
  if (renewal && renewal.originalTransactionId !== tx.originalTransactionId) {
    return c.json({ error: "renewal_mismatch" }, 400);
  }
  const reject = rejectReason(c.env, tx);
  if (reject) {
    logEvent("entitlement_apple", { ok: false, reason: reject, userId });
    return c.json({ error: reject }, 422);
  }
  const store = storeFor(c.env, userId);
  const now = Date.now();
  const existing = await store.entitlements();
  const { passOpts, provisionalId } = passOptionsAndProvisional(
    existing,
    `apple:${tx.originalTransactionId}`,
    "apple",
    tx.productId,
    tx.expiresDate !== undefined,
    passForProduct(tx.productId) !== null,
    now,
  );
  const row = appleRow(tx, { renewal, ...passOpts });
  const written = await store.putEntitlement(row, "app");
  if (written && provisionalId && provisionalId !== row.id) {
    await store.deleteEntitlement(provisionalId);
  }
  await Promise.all([
    rememberOriginalTransaction(c.env, userId, tx.originalTransactionId),
    rememberAppAccountToken(c.env, userId, appAccountToken),
  ]);
  logEvent("entitlement_apple", { ok: true, userId, status: row.status, written });
  const rows = await store.entitlements();
  return c.json({ active: rows.some((r) => isRowActive(r, now)), entitlement: rows.find((r) => r.id === row.id) ?? null });
});

/// App Store Server Notifications V2. Configure in App Store Connect as
/// https://api.septena.app/v1/webhooks/apple (Production and Sandbox URLs).
/// Answers 200 for anything verified, so Apple stops retrying; 400 only for
/// a payload that fails verification.
api.post("/webhooks/apple", async (c) => {
  const body = await parse(c, z.object({ signedPayload: z.string().min(20).max(60_000) }));
  if (body instanceof Response) return body;
  let n: NotificationV2;
  let tx: JwsTransaction | undefined;
  let renewal: JwsRenewalInfo | undefined;
  try {
    n = await verifyAppleJws<NotificationV2>(body.signedPayload);
    if (n.data?.signedTransactionInfo) tx = await verifyAppleJws<JwsTransaction>(n.data.signedTransactionInfo);
    if (n.data?.signedRenewalInfo) renewal = await verifyAppleJws<JwsRenewalInfo>(n.data.signedRenewalInfo);
  } catch (e) {
    if (e instanceof AppleJwsError) {
      logEvent("apple_webhook", { ok: false, reason: e.message });
      return c.json({ error: "invalid_signed_payload" }, 400);
    }
    throw e;
  }
  const evt = { type: n.notificationType, subtype: n.subtype, uuid: n.notificationUUID };
  if (!tx) {
    // TEST, CONSUMPTION_REQUEST, summary notifications: nothing to record.
    logEvent("apple_webhook", { ok: true, ...evt, ignored: "no_transaction" });
    return c.json({ ok: true });
  }
  const reject = rejectReason(c.env, tx);
  if (reject) {
    logEvent("apple_webhook", { ok: true, ...evt, ignored: reject });
    return c.json({ ok: true });
  }
  const userId = await userForTransaction(c.env, tx.originalTransactionId, tx.appAccountToken);
  if (!userId) {
    // The app has not posted this purchase or read its token yet. Its own
    // POST /v1/entitlement/apple records the row when it does.
    logEvent("apple_webhook", { ok: true, ...evt, ignored: "unknown_user" });
    return c.json({ ok: true });
  }
  const store = storeFor(c.env, userId);
  const existing = await store.entitlements();
  const { passOpts, provisionalId } = passOptionsAndProvisional(
    existing,
    `apple:${tx.originalTransactionId}`,
    "apple",
    tx.productId,
    tx.expiresDate !== undefined,
    passForProduct(tx.productId) !== null,
  );
  const row = appleRow(tx, { renewal, notification: n, ...passOpts });
  const written = await store.putEntitlement(row, "webhook");
  if (written && provisionalId && provisionalId !== row.id) {
    await store.deleteEntitlement(provisionalId);
  }
  await rememberOriginalTransaction(c.env, userId, tx.originalTransactionId);
  logEvent("apple_webhook", { ok: true, ...evt, userId, status: row.status, written });
  return c.json({ ok: true });
});

/// Syncs a signed-in account's purchases from RevenueCat onto the server
/// immediately after purchase/restore in an app or on the web (ADR 0060).
api.post("/entitlement/revenuecat/sync", async (c) => {
  if (!c.env.REVENUECAT_SECRET_KEY) return c.json({ error: "revenuecat_not_configured" }, 503);
  const userId = c.get("userId");
  try {
    const res = await syncRevenueCatSubscriber(c.env, userId);
    const state = await planFor(c.env, userId);
    const now = Date.now();
    logEvent("entitlement_revenuecat_sync", { ok: true, userId, synced: res.synced, plan: state.plan });
    return c.json({
      active: state.rows.some((r) => isRowActive(r, now)),
      plan: state.plan,
      entitlements: state.rows.map((r) => ({ ...r, active: isRowActive(r, now) })),
    });
  } catch (e) {
    if (e instanceof RevenueCatApiError) {
      logEvent("entitlement_revenuecat_sync", { ok: false, userId, reason: e.message });
      return c.json({ error: e.message }, e.status === 503 ? 503 : 502);
    }
    throw e;
  }
});

/// Web checkout (#43): the RevenueCat Web Purchase Link for this account and
/// price. Web, Windows and the Developer ID Mac download open it in a browser.
export const zWebCheckoutBody = z.object({ price: z.string().min(1).max(64) }).strict();
api.post("/entitlement/web-checkout", async (c) => {
  const body = await parse(c, zWebCheckoutBody);
  if (body instanceof Response) return body;
  const userId = c.get("userId");
  const state = await planFor(c.env, userId);
  const res = webCheckoutLink(c.env, userId, body.price, state.rows);
  if ("error" in res) {
    logEvent("web_checkout", { ok: false, userId, price: body.price, reason: res.error });
    const status = res.error === "unknown_price" ? 400 : res.error === "checkout_not_configured" ? 503 : 409;
    return c.json({ error: res.error }, status);
  }
  logEvent("web_checkout", { ok: true, userId, price: body.price });
  return c.json({ url: res.url });
});

/// The customer portal for a subscription bought on the web (#43). `url` is
/// null when the account has no web purchase: a store manages its own.
api.get("/entitlement/manage", async (c) => {
  const userId = c.get("userId");
  try {
    return c.json({ url: await webManagementUrl(c.env, userId) });
  } catch (e) {
    logEvent("web_manage", { ok: false, userId, reason: e instanceof Error ? e.message : String(e) });
    return c.json({ error: "revenuecat_unavailable" }, 502);
  }
});

/// RevenueCat webhooks (ADR 0060, #726). Configure in RevenueCat Project
/// settings -> Integrations -> Webhooks as https://api.septena.app/v1/webhooks/revenuecat
/// with Authorization matching REVENUECAT_WEBHOOK_AUTH.
api.post("/webhooks/revenuecat", async (c) => {
  if (!c.env.REVENUECAT_WEBHOOK_AUTH) return c.notFound();
  if (!(await secretMatches(c.env.REVENUECAT_WEBHOOK_AUTH, c.req.header("Authorization")))) {
    logEvent("revenuecat_webhook", { ok: false, reason: "unauthorized" });
    return c.json({ error: "unauthorized" }, 401);
  }
  const body = await parse(c, zRevenueCatWebhook);
  if (body instanceof Response) return body;
  const event = body.event;
  const evt = { type: event.type, id: event.id, store: event.store, env: event.environment };

  if (event.type === "TEST") {
    logEvent("revenuecat_webhook", { ok: true, ...evt });
    return c.json({ ok: true });
  }

  if (event.type === "TRANSFER") {
    const fromIds = new Set((event.transferred_from ?? []).filter((id) => USER_ID_RE.test(id)));
    const toIds = new Set((event.transferred_to ?? []).filter((id) => USER_ID_RE.test(id)));
    const affected = [...new Set([...fromIds, ...toIds])];
    if (c.env.REVENUECAT_SECRET_KEY && affected.length > 0) {
      await Promise.allSettled(
        affected.map((uid) =>
          syncRevenueCatSubscriber(c.env, uid, fetch, Date.now(), {
            revokeMissing: fromIds.has(uid) && !toIds.has(uid),
          }),
        ),
      );
    }
    logEvent("revenuecat_webhook", { ok: true, ...evt, affected: affected.length });
    return c.json({ ok: true });
  }

  const source = revenueCatSource(event.store);
  if (!source) {
    logEvent("revenuecat_webhook", { ok: true, ...evt, ignored: "unsupported_store" });
    return c.json({ ok: true });
  }
  const environment = revenueCatEnvironment(event.environment);
  if (!environment || !isRevenueCatEnvironmentAllowed(c.env, event.environment)) {
    logEvent("revenuecat_webhook", { ok: true, ...evt, ignored: "environment_not_allowed" });
    return c.json({ ok: true });
  }
  const plan = revenueCatPlan(event);
  if (!plan) {
    logEvent("revenuecat_webhook", { ok: true, ...evt, ignored: "product_not_sync" });
    return c.json({ ok: true });
  }
  const userId = revenueCatUserId(event, USER_ID_RE);
  if (!userId) {
    logEvent("revenuecat_webhook", { ok: true, ...evt, ignored: "unknown_user" });
    return c.json({ ok: true });
  }

  const now = Date.now();
  const store = storeFor(c.env, userId);
  const existing = await store.entitlements();
  const pass = revenueCatPass(event, plan);
  const rowId = revenueCatRowId(source, event);
  const { passOpts, provisionalId } = pass
    ? passOptionsAndProvisional(existing, rowId, source, event.product_id, event.expiration_at_ms != null, true, now)
    : event.expiration_at_ms == null
      ? { passOpts: { existingExpiresAt: existing.find((r) => r.id === rowId)?.expiresAt ?? null } }
      : { passOpts: {} };
  const row = revenueCatRow(event, { source, environment, plan, pass, now, ...passOpts });
  if (!row) {
    logEvent("revenuecat_webhook", { ok: true, ...evt, userId, ignored: "unhandled_event_type" });
    return c.json({ ok: true });
  }
  const written = await store.putEntitlement(row, "webhook");
  if (written && provisionalId && provisionalId !== row.id) {
    await store.deleteEntitlement(provisionalId);
  }
  if (event.product_id && row.id !== `rcsub:${source}:${event.product_id}`) {
    await store.deleteEntitlement(`rcsub:${source}:${event.product_id}`);
  }
  logEvent("revenuecat_webhook", { ok: true, ...evt, userId, source, status: row.status, written });
  return c.json({ ok: true });
});

// ---- admin: grant rows (mz, testers, press) ----
// Disabled (404) unless the ADMIN_TOKEN secret is set. The caller sends it as
// `X-Admin-Token`. Exact commands: docs/SYNC_SUBSCRIPTION_SPEC.md §6.

async function secretMatches(secret: string | undefined, given: string | undefined): Promise<boolean> {
  if (!secret || !given) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(secret)),
    crypto.subtle.digest("SHA-256", enc.encode(given)),
  ]);
  // Equal-length digests, compared without an early exit.
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function adminAllowed(c: Ctx): Promise<boolean> {
  return secretMatches(c.env.ADMIN_TOKEN, c.req.header("X-Admin-Token"));
}

const zUserId = z.string().regex(USER_ID_RE);
const zGrantName = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,39}$/);

// Who uses the app now (scripts/users.mjs). `?all=1` adds the excluded accounts.
api.get("/admin/users", async (c) => {
  if (!c.env.ADMIN_TOKEN) return c.notFound();
  if (!(await adminAllowed(c))) return c.json({ error: "forbidden" }, 403);
  const report = await userReport(c.env, c.req.query("all") === "1");
  return report ? c.json(report) : c.notFound();
});

api.post("/admin/grants", async (c) => {
  if (!c.env.ADMIN_TOKEN) return c.notFound();
  if (!(await adminAllowed(c))) return c.json({ error: "forbidden" }, 403);
  const body = await parse(c, z.object({
    userId: zUserId,
    name: zGrantName,
    note: z.string().max(200).optional(),
    plan: z.enum(["plus", "pro"]).default("plus"),
    expiresAt: z.string().datetime().optional(),
  }).strict());
  if (body instanceof Response) return body;
  const now = Date.now();
  const store = storeFor(c.env, body.userId);
  const expiresAt = body.expiresAt ? Date.parse(body.expiresAt) : null;
  await store.putEntitlement(grantRow(`grant:${body.name}`, body.plan, expiresAt, body.note ?? null, now), "admin");
  logEvent("entitlement_grant", { userId: body.userId, name: body.name, plan: body.plan });
  const rows = await store.entitlements();
  return c.json({ active: rows.some((r) => isRowActive(r, now)), entitlements: rows });
});

api.delete("/admin/grants/:userId/:name", async (c) => {
  if (!c.env.ADMIN_TOKEN) return c.notFound();
  if (!(await adminAllowed(c))) return c.json({ error: "forbidden" }, 403);
  const userId = zUserId.safeParse(c.req.param("userId"));
  const name = zGrantName.safeParse(c.req.param("name"));
  if (!userId.success || !name.success) return c.json({ error: "invalid_request" }, 400);
  const removed = await storeFor(c.env, userId.data).deleteEntitlement(`grant:${name.data}`);
  logEvent("entitlement_grant_revoked", { userId: userId.data, name: name.data, removed });
  return removed ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
});

// ---- admin: the directory reviewer demo account (ADR 0055) ----
// Same gate as the grant routes, and 404 unless reviewer mode is on. Returns
// a short-lived connector token for the demo account only; the seed script
// (backend/scripts/reviewer-seed.mjs) fills the account with it and revokes it.

api.post("/admin/reviewer/prepare", async (c) => {
  if (!c.env.ADMIN_TOKEN) return c.notFound();
  if (!(await adminAllowed(c))) return c.json({ error: "forbidden" }, 403);
  const tokens = await prepareReviewerAccount(c.env);
  if (!tokens) return c.json({ error: "reviewer_mode_off" }, 404);
  return c.json(tokens, 200, { "Cache-Control": "no-store" });
});

const zReviewerApproveDeviceBody = z.object({
  code: z.string().min(1).max(32),
}).strict();

/// Approves a pending device sign-in code (e.g. web.septena.app) for the demo
/// account only, so mz can open the demo account in a browser while recording
/// directory walkthroughs. Admin-only and off (404) unless reviewer mode is on.
api.post("/admin/reviewer/approve-device", async (c) => {
  if (!c.env.ADMIN_TOKEN) return c.notFound();
  if (!(await adminAllowed(c))) return c.json({ error: "forbidden" }, 403);
  const mode = await ensureReviewerAccount(c.env);
  if (!mode) return c.json({ error: "reviewer_mode_off" }, 404);
  const body = await parse(c, zReviewerApproveDeviceBody);
  if (body instanceof Response) return body;
  const res = await approvePairing(c.env, mode.userId, { code: body.code, kind: "device" });
  if (res.ok) logEvent("reviewer_device_approved", { ok: true, client: res.client });
  return res.ok
    ? c.json({ ok: true, client: res.client, kind: res.kind }, 200, { "Cache-Control": "no-store" })
    : c.json({ error: res.error }, res.status, { "Cache-Control": "no-store" });
});

// ---- admin: account move copy (docs/CLOUDFLARE_ACCOUNT_MOVE.md) ----
// Same gate as the grant routes. Export runs on the old account, import on
// the new one; import refuses a store that already holds data.

const zCopyTable = z.string().regex(/^[a-z_][a-z0-9_]{0,63}$/);

async function copyStore(c: Ctx) {
  if (!c.env.ADMIN_TOKEN) return c.notFound();
  if (!(await adminAllowed(c))) return c.json({ error: "forbidden" }, 403);
  const userId = zUserId.safeParse(c.req.param("userId"));
  if (!userId.success) return c.json({ error: "invalid_request" }, 400);
  return storeFor(c.env, userId.data);
}

api.get("/admin/copy/:userId/snapshot", async (c) => {
  const store = await copyStore(c);
  if (store instanceof Response) return store;
  return c.json({ tables: await store.copySnapshot() });
});

api.get("/admin/copy/:userId/export", async (c) => {
  const store = await copyStore(c);
  if (store instanceof Response) return store;
  const table = zCopyTable.safeParse(c.req.query("table"));
  const after = z.coerce.number().int().min(0).safeParse(c.req.query("after") ?? "0");
  const limit = z.coerce.number().int().min(1).max(1000).safeParse(c.req.query("limit") ?? "500");
  if (!table.success || !after.success || !limit.success) return c.json({ error: "invalid_request" }, 400);
  return c.json(await store.copyExport(table.data, after.data, limit.data));
});

api.post("/admin/copy/:userId/import/begin", async (c) => {
  const store = await copyStore(c);
  if (store instanceof Response) return store;
  const result = await store.copyImportBegin();
  return result.ok ? c.json(result) : c.json({ error: result.reason }, 409);
});

api.post("/admin/copy/:userId/import", async (c) => {
  const store = await copyStore(c);
  if (store instanceof Response) return store;
  const body = await parse(c, z.object({
    table: zCopyTable,
    rows: z.array(z.record(z.union([z.string(), z.number(), z.null()]))).max(1000),
  }).strict());
  if (body instanceof Response) return body;
  return c.json({ written: await store.copyImport(body.table, body.rows) });
});

api.post("/admin/copy/:userId/import/end", async (c) => {
  const store = await copyStore(c);
  if (store instanceof Response) return store;
  return c.json({ tables: await store.copyImportEnd() });
});

// ---- admin: identity shard backfill (ADR 0074 §5, #1170) ----
// Same gate as the grant routes. Copies one page of AccountStore identities,
// email codes and agent-signup limits into the IdentityStore shards. Existing
// shard rows win, so a repeat is safe. scripts/identity-backfill.mjs calls it
// until both cursors are null (backend/README.md, "Identity shards").

const zBackfillCursor = z.string().max(400);

api.post("/admin/identity-shards/backfill", async (c) => {
  if (!c.env.ADMIN_TOKEN) return c.notFound();
  if (!(await adminAllowed(c))) return c.json({ error: "forbidden" }, 403);
  if (!c.env.IDENTITY_STORE || !c.env.ACCOUNT_STORE) return c.json({ error: "not_configured" }, 503);
  const body = await parse(c, z.object({
    after_key: zBackfillCursor.optional(),
    after_email: zBackfillCursor.optional(),
    limit: z.number().int().min(1).max(500).optional(),
  }).strict());
  if (body instanceof Response) return body;
  const page = await backfillIdentityShards(c.env, { afterKey: body.after_key, afterEmail: body.after_email, limit: body.limit });
  logEvent("identity_backfill_page", { ...page, nextKey: page.nextKey !== null, nextEmail: page.nextEmail !== null });
  return c.json(page);
});

// ---- admin: backups (#1197, docs/backups.md) ----
// Same gate as the grant routes. `run` does one backup tick now, also before
// 03:00 UTC. `restore-test` restores the newest backup into throwaway objects
// and compares counts; it writes no production data. `restore` restores one
// object: into a throwaway object, or over the live one when `confirm`
// repeats the id (scripts/backup.mjs). `secret_key` decrypts the files
// (docs/backups.md, "Encryption"): scripts/backup.mjs reads it from mz's
// Keychain; the Worker uses it for the one request and never stores or logs
// it. `run` with `fresh` starts today's backup again and overwrites its files.

const zBackupDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const zBackupSecret = z.string().max(200).refine(looksLikeSecretKey, "not an sbk1 secret key");

api.post("/admin/backups/run", async (c) => {
  if (!c.env.ADMIN_TOKEN) return c.notFound();
  if (!(await adminAllowed(c))) return c.json({ error: "forbidden" }, 403);
  if (!c.env.BACKUPS) return c.json({ error: "not_configured" }, 503);
  const body = await parse(c, z.object({ fresh: z.boolean().optional() }).strict());
  if (body instanceof Response) return body;
  return c.json(await runBackup(c.env, Date.now(), { force: true, fresh: body.fresh === true }));
});

api.post("/admin/backups/restore-test", async (c) => {
  if (!c.env.ADMIN_TOKEN) return c.notFound();
  if (!(await adminAllowed(c))) return c.json({ error: "forbidden" }, 403);
  const body = await parse(c, z.object({
    day: zBackupDay.optional(),
    limit: z.number().int().min(0).max(500).optional(),
    secret_key: zBackupSecret.optional(),
  }).strict());
  if (body instanceof Response) return body;
  const report = await runRestoreTest(c.env, { day: body.day, limit: body.limit, secretKey: body.secret_key });
  return report ? c.json(report) : c.json({ error: "no_backup" }, 404);
});

api.post("/admin/backups/restore", async (c) => {
  if (!c.env.ADMIN_TOKEN) return c.notFound();
  if (!(await adminAllowed(c))) return c.json({ error: "forbidden" }, 403);
  const body = await parse(c, z.object({
    day: zBackupDay,
    store: z.enum(BACKUP_STORES as unknown as [BackupStore, ...BackupStore[]]),
    id: z.string().regex(/^[A-Za-z0-9:_.-]{1,128}$/),
    target: z.enum(["throwaway", "live"]),
    confirm: z.string().optional(),
    secret_key: zBackupSecret.optional(),
  }).strict());
  if (body instanceof Response) return body;
  if (body.target === "live" && body.confirm !== body.id) return c.json({ error: "confirm_required" }, 400);
  try {
    const result = await restoreOne(c.env, body.day, body.store, body.id, body.target, undefined, body.secret_key);
    logEvent("backup_restore", { day: body.day, store: body.store, id: body.id, target: body.target, ok: result.ok });
    return c.json(result);
  } catch (error) {
    return c.json({ error: "restore_failed", detail: String(error) }, 409);
  }
});

// ---- private read-only iCal feed (docs/TASK_TIMES_AND_ICAL_SPEC.md §3, #166) ----
// Free account feature: requires sign-in to manage settings; the .ics feed
// itself authenticates by an unguessable 32-byte base64url URL token.

const zIcalScope = z.enum(["all", "timed"]);
export const zIcalUpdateBody = z.object({
  enabled: z.boolean().optional(),
  scope: zIcalScope.optional(),
  rotate: z.boolean().optional(),
}).strict();
const ICAL_TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

function icalKvKey(tokenHash: string): string {
  return `ical:${tokenHash}`;
}

function icalFeedResponse(apiPublicUrl: string, feed: { token: string; scope: IcalScope; createdAt: string } | null) {
  if (!feed) {
    return { enabled: false, scope: "all" as IcalScope, url: null, webcalUrl: null, createdAt: null };
  }
  const base = apiPublicUrl.replace(/\/+$/, "");
  const url = `${base}/v1/ical/${feed.token}.ics`;
  const webcalUrl = url.replace(/^https?:\/\//i, "webcal://");
  return { enabled: true, scope: feed.scope, url, webcalUrl, createdAt: feed.createdAt };
}

function ifNoneMatchHit(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const bare = etag.replace(/^W\//, "");
  for (const part of header.split(",")) {
    const tag = part.trim();
    if (tag === "*" || tag === etag || tag.replace(/^W\//, "") === bare) return true;
  }
  return false;
}

api.get("/ical/settings", async (c) => {
  const feed = await storeFor(c.env, c.get("userId")).getIcalFeed();
  return c.json(icalFeedResponse(c.env.API_PUBLIC_URL, feed), 200, { "Cache-Control": "no-store" });
});

api.post("/ical/settings", async (c) => {
  const body = await parse(c, zIcalUpdateBody);
  if (body instanceof Response) return body;
  const userId = c.get("userId");
  const store = storeFor(c.env, userId);

  if (body.enabled === false) {
    const { prevTokenHash } = await store.deleteIcalFeed();
    if (prevTokenHash) await c.env.TOKENS.delete(icalKvKey(prevTokenHash));
    logEvent("ical_feed_disabled", {});
    return c.json(icalFeedResponse(c.env.API_PUBLIC_URL, null), 200, { "Cache-Control": "no-store" });
  }

  const existing = await store.getIcalFeed();
  const nextScope: IcalScope = body.scope ?? existing?.scope ?? "all";

  if (!existing || body.rotate === true) {
    const token = randomId(32);
    const tokenHash = await sha256Base64Url(token);
    const { prevTokenHash, feed } = await store.setIcalFeed(token, tokenHash, nextScope);
    await c.env.TOKENS.put(icalKvKey(tokenHash), userId);
    if (prevTokenHash && prevTokenHash !== tokenHash) {
      await c.env.TOKENS.delete(icalKvKey(prevTokenHash));
    }
    logEvent(existing ? "ical_feed_rotated" : "ical_feed_enabled", { scope: feed.scope });
    return c.json(icalFeedResponse(c.env.API_PUBLIC_URL, feed), 200, { "Cache-Control": "no-store" });
  }

  const feed = body.scope && body.scope !== existing.scope
    ? ((await store.setIcalScope(nextScope)) ?? existing)
    : existing;
  await c.env.TOKENS.put(icalKvKey(feed.tokenHash), userId);
  return c.json(icalFeedResponse(c.env.API_PUBLIC_URL, feed), 200, { "Cache-Control": "no-store" });
});

api.delete("/ical/settings", async (c) => {
  const { prevTokenHash } = await storeFor(c.env, c.get("userId")).deleteIcalFeed();
  if (prevTokenHash) await c.env.TOKENS.delete(icalKvKey(prevTokenHash));
  logEvent("ical_feed_disabled", {});
  return c.body(null, 204);
});

api.get("/ical/:tokenFile", async (c) => {
  const raw = c.req.param("tokenFile");
  if (!raw.endsWith(".ics")) return c.notFound();
  const token = raw.slice(0, -4);
  if (!ICAL_TOKEN_RE.test(token)) return c.notFound();
  const tokenHash = await sha256Base64Url(token);
  const userId = await c.env.TOKENS.get(icalKvKey(tokenHash));
  if (!userId) return c.notFound();

  const snap = await storeFor(c.env, userId).readIcalSnapshot(tokenHash);
  if (!snap) return c.notFound();

  const tz = snap.homeTimezone && isValidTz(snap.homeTimezone) ? snap.homeTimezone : "UTC";
  const today = todayYMD(tz);
  const etag = icalEtag(snap.rev, snap.scope, today);
  const headers = {
    ETag: etag,
    "Cache-Control": "private, max-age=300",
  };
  if (ifNoneMatchHit(c.req.header("If-None-Match"), etag)) {
    return new Response(null, { status: 304, headers });
  }

  const body = buildIcalFeed({
    tasks: snap.tasks,
    scope: snap.scope,
    today,
    nowIso: new Date().toISOString(),
    homeTimezone: snap.homeTimezone,
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...headers,
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="septena-tasks.ics"',
    },
  });
});

// ---- subscribed calendar sources (docs/TASK_TIMES_AND_ICAL_SPEC.md §5.2, #253) ----

api.get("/calendar/sources", async (c) => {
  const sources = await storeFor(c.env, c.get("userId")).listCalendarSources();
  return c.json({ sources }, 200, { "Cache-Control": "no-store" });
});

api.post("/calendar/sources", async (c) => {
  const body = await parse(c, zCreateCalendarSourceBody);
  if (body instanceof Response) return body;
  const userId = c.get("userId");
  const store = storeFor(c.env, userId);

  // Fetch & parse first to verify the feed is reachable, valid iCalendar,
  // and to pick up X-WR-CALNAME / color. Never log the URL.
  let parsed;
  try {
    parsed = await fetchAndParseIcs(body.url);
  } catch (err) {
    const code = err instanceof CalendarFetchError ? err.code : "network_error";
    const message = err instanceof CalendarFetchError ? err.message : "Could not read calendar address.";
    logEvent("calendar_source_fetch_failed", { userId, reason: code });
    return c.json({ error: "calendar_fetch_failed", reason: code, message }, 422, { "Cache-Control": "no-store" });
  }

  const id = `calsrc_${randomId(12)}`;
  const title = (body.title ?? parsed.calName ?? fallbackCalendarTitle(body.url)).trim().slice(0, 200) || "Calendar";
  const color = body.color !== undefined ? body.color : parsed.calColor;
  const urlHash = await sha256Base64Url(body.url);
  const urlCiphertext = await encryptCalendarUrl(c.env, userId, id, body.url);

  const created = await store.createCalendarSource({ id, title, urlCiphertext, urlHash, color });
  if (!created.ok) {
    if (created.reason === "duplicate") {
      return c.json({ error: "duplicate_calendar_source" }, 409, { "Cache-Control": "no-store" });
    }
    return c.json(
      { error: "calendar_source_limit_reached", max: MAX_CALENDAR_SOURCES },
      409,
      { "Cache-Control": "no-store" },
    );
  }

  setCachedCalendar(userId, id, parsed);
  logEvent("calendar_source_created", { userId, sourceId: id });
  return c.json(created.source, 201, { "Cache-Control": "no-store" });
});

api.patch("/calendar/sources/:id", async (c) => {
  const id = zId.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ error: "invalid_request" }, 400);
  const body = await parse(c, zUpdateCalendarSourceBody);
  if (body instanceof Response) return body;
  const updated = await storeFor(c.env, c.get("userId")).updateCalendarSource(id.data, body);
  if (!updated) return c.json({ error: "not_found" }, 404);
  logEvent("calendar_source_updated", { userId: c.get("userId"), sourceId: id.data });
  return c.json(updated, 200, { "Cache-Control": "no-store" });
});

api.delete("/calendar/sources/:id", async (c) => {
  const id = zId.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ error: "invalid_request" }, 400);
  const userId = c.get("userId");
  const removed = await storeFor(c.env, userId).deleteCalendarSource(id.data);
  if (!removed) return c.json({ error: "not_found" }, 404);
  evictCalendarCache(userId, id.data);
  logEvent("calendar_source_deleted", { userId, sourceId: id.data });
  return c.body(null, 204);
});

api.get("/calendar/events", async (c) => {
  const q = zCalendarEventsQuery.safeParse({
    from: c.req.query("from"),
    to: c.req.query("to"),
  });
  if (!q.success) {
    return c.json({ error: "invalid_request", issues: q.error.issues }, 400, { "Cache-Control": "no-store" });
  }
  const userId = c.get("userId");
  const ctx = await storeFor(c.env, userId).readCalendarFetchContext();
  const win = parseCalendarWindow(q.data.from, q.data.to, ctx.homeTimezone);
  if (!win.ok) {
    return c.json(
      { error: "invalid_request", reason: win.reason, message: win.message, maxDays: CALENDAR_MAX_WINDOW_DAYS },
      400,
      { "Cache-Control": "no-store" },
    );
  }
  const result = await fetchEventsForUserSources(
    c.env,
    userId,
    ctx.sources,
    ctx.hiddenTitles,
    win.window,
  );
  return c.json(result, 200, { "Cache-Control": "no-store" });
});

// ---- agent wake transport (docs/TASK_FACTORY_SPEC.md §4, §8, issue #5) ----
// Multi-user wake plumbing backed by the user's TaskStore DO:
//   - GET  /v1/agent/events/stream  — SSE (`text/event-stream`) or WebSocket
//     upgrade with `since` / `Last-Event-ID` replay + live push + heartbeats.
//   - GET  /v1/agent/webhooks       — list registered outbound webhooks.
//   - POST /v1/agent/webhooks       — register a signed outbound HTTPS webhook.
//   - DELETE /v1/agent/webhooks/:id — remove a webhook.

/// The event cursor: `?since=` or the `Last-Event-ID` header. Empty means
/// from now.
export const zEventCursor = z.union([
  z.literal(""),
  z.string().regex(/^\d+$/).refine((s) => Number.isSafeInteger(Number(s)), "cursor too large"),
]);
export const zAgentEventsQuery = z.object({ since: zEventCursor.optional() });

api.get("/agent/events/stream", async (c) => {
  const rawCursor = c.req.query("since") ?? c.req.header("Last-Event-ID");
  if (rawCursor !== undefined && !zEventCursor.safeParse(rawCursor).success) {
    return c.json({ error: "invalid_request" }, 400);
  }
  return storeFor(c.env, c.get("userId")).fetch(withSession(c.req.raw, c.get("session"), SESSION_HEADER));
});

export const zCreateWebhookBody = z.object({
  url: z.string().min(1).max(2048),
  secret: z.string().min(16).max(256).optional(),
  enabled: z.boolean().optional(),
  connectionId: zFamilyId.nullable().optional(),
}).strict();

api.get("/agent/webhooks", async (c) => {
  const webhooks = await storeFor(c.env, c.get("userId")).listAgentWebhooks();
  return c.json({ webhooks }, 200, { "Cache-Control": "no-store" });
});

api.post("/agent/webhooks", async (c) => {
  const body = await parse(c, zCreateWebhookBody);
  if (body instanceof Response) return body;
  const validated = validateWebhookUrl(body.url);
  if (!validated.ok) {
    return c.json({ error: "invalid_webhook_url", reason: validated.reason }, 400);
  }
  const secret = body.secret ?? `whsec_${randomId(32)}`;
  const res = await storeFor(c.env, c.get("userId")).createAgentWebhook(
    validated.url,
    secret,
    body.enabled ?? true,
    body.connectionId ?? null,
  );
  if (!res.ok) {
    if (res.reason === "unknown_connection") {
      return c.json({ error: "not_found" }, 404);
    }
    return c.json({ error: "webhook_limit_reached", max: MAX_AGENT_WEBHOOKS }, 409);
  }
  logEvent("agent_webhook_created", { webhookId: res.webhook.id, connectionId: res.webhook.connectionId });
  return c.json(res.webhook, 201, { "Cache-Control": "no-store" });
});

api.delete("/agent/webhooks/:id", async (c) => {
  const id = zId.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ error: "invalid_request" }, 400);
  const removed = await storeFor(c.env, c.get("userId")).deleteAgentWebhook(id.data);
  if (!removed) return c.json({ error: "not_found" }, 404);
  logEvent("agent_webhook_deleted", { webhookId: id.data });
  return c.body(null, 204);
});

// ---- the account and its avatar (#857, src/api/avatar.ts) ----

api.get("/account", getAccount);
api.patch("/account/avatar", patchAvatar);
api.put("/account/avatar", putAvatarPhoto);
api.delete("/account/avatar", deleteAvatar);
api.get("/account/avatar/photo", getOwnAvatarPhoto);

// ---- account deletion (§10) ----

/// Deletes every object under `prefix` in R2.
export async function emptyAttachmentPrefix(env: Env, prefix: string): Promise<void> {
  let cursor: string | undefined;
  do {
    const page = await env.ATTACHMENTS.list({ prefix, cursor });
    if (page.objects.length) await env.ATTACHMENTS.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

/// Deletes the account and everything it holds (§10). The in-app delete
/// calls it, and the inactive-account sweep (#263, src/api/retention.ts).
/// Every step repeats safely.
export async function deleteAccountData(env: Env, userId: string): Promise<void> {
  const store = storeFor(env, userId);
  // Shared projects first: each one lets this account go while it exists.
  for (const share of await store.listShares()) await projectStoreFor(env, share.id).accountDeleted(userId);
  const ical = await store.getIcalFeed();
  if (ical) await env.TOKENS.delete(icalKvKey(ical.tokenHash));
  // The store goes last: it holds the session, so a failure above it can be
  // retried with the same token.
  const identities = identityDirectoryFor(env);
  if (identities) await identities.deleteIdentitiesForUser(userId);
  await emptyAttachmentPrefix(env, `u/${userId}/`);
  await store.deleteAccount();
  // An upload from another device may have landed in between.
  try {
    await emptyAttachmentPrefix(env, `u/${userId}/`);
  } catch (e) {
    logEvent("account_attachment_sweep_failed", { userId, error: String(e) });
  }
}

api.delete("/account", async (c) => {
  await deleteAccountData(c.env, c.get("userId"));
  logEvent("api_account_deleted", {});
  // The store held every session, so no token of this account works now.
  return c.body(null, 204);
});
