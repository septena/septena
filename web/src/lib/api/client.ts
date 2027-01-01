import {
  zAccessSummary,
  zAgentActivity,
  type AgentActivityEntry,
  zBetaState,
  type BetaProgress,
  type BetaState,
  zEntitlement,
  type Entitlement,
  zAuthMethodsResponse,
  zCreatedAgentKey,
  zEmailStartResponse,
  zLinkedIdentitiesResponse,
  zCalendarEventsResponse,
  zCalendarSource,
  zCalendarSourcesResponse,
  zChangesResponse,
  zDeviceStartResponse,
  zIcalFeedSettings,
  zProjectShare,
  zPullResponse,
  zPushResponse,
  zSessionResponse,
  zShareDetails,
  zShareInviteCreated,
  zShareJoinResult,
  zSharePreview,
  zWsTicketResponse,
  type AccessSummary,
  type AuthMethodEntry,
  type CalendarEventsResponse,
  type CalendarSource,
  type ChangesPage,
  type DeviceStartResponse,
  type EmailStartResponse,
  type IcalFeedSettings,
  type LinkedIdentitiesResponse,
  type OidcRedeemSignInResult,
  type OutboxOp,
  type ProjectShare,
  type PullResponse,
  type PushResponse,
  type SessionResponse,
  type ShareDetails,
  type ShareInvite,
  type ShareInviteCreated,
  type ShareJoinResult,
  type ShareMember,
  type SharePreview,
  type WsTicketResponse,
  type Avatar,
} from "../types.ts";
import { normalizeAvatar } from "../avatar.ts";
import { signupRef } from "../signupRef.ts";

/** The site's ref for the account-create calls (ADR 0076 decision 7), when one is kept. */
function refField(): { ref?: string } {
  const ref = signupRef();
  return ref ? { ref } : {};
}

// API client for api.septena.app (docs/WEB_CLIENT_SPEC.md §4–§5).
// - Access token stays in memory only (never localStorage/sessionStorage).
// - Refresh token stays in an HttpOnly cookie on api.septena.app (/v1/auth).
// - Single-flight refresh prevents concurrent 401s from racing cookie rotation.

const DEFAULT_API_BASE = "https://api.septena.app";

/** `/v1/support/*` wire (backend/src/support/routes.ts). */
/** The backend's `zDiagnostics` (backend/src/support/starlings.ts, SUPPORT_SPEC §4 and §11.3). Never task content. */
export interface SupportDiagnostics {
  platform: "web";
  osVersion?: string;
  deviceModel?: string;
  appVersion?: string;
  signedIn?: boolean;
  lastSyncError?: string;
  locale?: string;
  timeZone?: string;
  screen?: string;
  openTaskId?: string;
  network?: string;
  appearance?: string;
  windowSize?: string;
  pendingWrites?: number;
  appLog?: string;
  extra?: Record<string, string | number | boolean>;
}
/** One image per message, base64 without the data: prefix, at most 5 MB of bytes (SUPPORT_SPEC §11.1). */
export interface SupportScreenshot {
  type: "image/png" | "image/jpeg";
  data: string;
}
export interface SupportOutgoing {
  message_id: string;
  text: string;
  email?: string;
  diagnostics?: SupportDiagnostics;
  /** The id of the last failed request in the past 10 minutes. Sent with no switch. */
  request_id?: string;
  screenshot?: SupportScreenshot;
}
export interface SupportMessage {
  id: string;
  direction: "in" | "out";
  text: string;
  authorName: string | null;
  createdAt: number;
  readAt: number | null;
}
export interface SupportConversation {
  messages: SupportMessage[];
  unread: number;
}
/// `X-Septena-Client` and `X-Septena-Version` (docs/ADMIN_CONSOLE_SPEC.md §4).
/// The version is "<VERSION> (<git commit count>)", the app version, set at build
/// time in next.config.ts, the same form as the other clients.
export const CLIENT_HEADER = "septena-web";
export const CLIENT_VERSION = process.env.NEXT_PUBLIC_SEPTENA_VERSION ?? "0.0.0 (0)";
export const CLIENT_HEADERS = { "X-Septena-Client": CLIENT_HEADER, "X-Septena-Version": CLIENT_VERSION } as const;

/// The id of the last failed request (docs/SUPPORT_SPEC.md §12). Every answer
/// of the backend carries `X-Request-Id`; a failed one is kept for 10 minutes
/// so Get help can send it with the message. Memory only, never stored.
const REQUEST_ID_WINDOW_MS = 10 * 60 * 1000;
let lastFailedRequest: { id: string; at: number } | null = null;

/** Notes the request id of a failed answer (status 400 or higher). */
export function noteRequestOutcome(res: Pick<Response, "status" | "headers">, now = Date.now()): void {
  if (res.status < 400) return;
  const id = res.headers.get("X-Request-Id");
  if (id) lastFailedRequest = { id, at: now };
}

/** The request id of the last failed request in the past 10 minutes, or undefined. */
export function lastFailedRequestId(now = Date.now()): string | undefined {
  return lastFailedRequest && now - lastFailedRequest.at <= REQUEST_ID_WINDOW_MS ? lastFailedRequest.id : undefined;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly rawBody: string;
  constructor(status: number, code: string, message?: string, rawBody = "") {
    super(message ?? `${code} (${status})`);
    this.status = status;
    this.code = code;
    this.rawBody = rawBody;
  }
}

export class SeptenaApiClient {
  async decisionHistory(before?: number) {
    const res = await this.authedFetch(`/v1/changes/decisions${before ? "?before=" + before : ""}`, { method: "GET" });
    if (!res.ok) throw new Error("history");
    const { z } = await import("zod");
    const zReceipt = z.object({
      producer: z.string(),
      verifier: z.string(),
      check: z.string(),
      evidence: z.string(),
      rollback: z.string(),
      verifiedAt: z.string(),
    });
    return z.array(z.object({
      rev: z.number(),
      id: z.string(),
      title: z.string(),
      at: z.string(),
      actor: z.string(),
      kind: z.enum(["accepted", "returned", "answer", "auto_verified"]),
      request: z.string(),
      outcome: z.string(),
      receipt: zReceipt.optional(),
      reopenable: z.boolean().optional(),
      reopenUntil: z.string().optional(),
      reopened: z.boolean().optional(),
    })).parse(await res.json());
  }

  async reopenTask(taskId: string): Promise<void> {
    const res = await this.authedFetch(`/v1/tasks/${encodeURIComponent(taskId)}/reopen`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (!res.ok) {
      let message = "Failed to reopen task";
      try {
        const err = (await res.json()) as { message?: string; error?: string };
        message = err.message ?? err.error ?? message;
      } catch { /* ignore */ }
      throw new Error(message);
    }
  }

  readonly apiBase: string;
  private accessToken: string | null = null;
  private userId: string | null = null;
  private accessExpiresAt = 0;
  private refreshInFlight: Promise<SessionResponse | null> | null = null;
  /**
   * The last refresh got 401: the server ended the session (the account was
   * deleted, or this session was revoked). A 5xx or a network error is not
   * an end. The app wipes this device's copy of the account (#1593).
   */
  sessionEnded = false;

  constructor(apiBase = process.env.NEXT_PUBLIC_API_URL ?? DEFAULT_API_BASE) {
    this.apiBase = apiBase.replace(/\/$/, "");
  }

  get currentUserId(): string | null {
    return this.userId;
  }

  get isAuthenticated(): boolean {
    return this.accessToken !== null;
  }

  private setSession(session: SessionResponse): void {
    this.sessionEnded = false;
    this.accessToken = session.accessToken;
    this.userId = session.userId;
    this.accessExpiresAt = Date.now() + Math.max(30, session.expiresIn - 120) * 1000;
  }

  clearInMemorySession(): void {
    this.accessToken = null;
    this.userId = null;
    this.accessExpiresAt = 0;
    this.clearAvatarPhotos();
  }

  async restoreSession(): Promise<SessionResponse | null> {
    return this.refreshWithCookie();
  }

  async refreshWithCookie(): Promise<SessionResponse | null> {
    if (this.refreshInFlight) return this.refreshInFlight;
    this.refreshInFlight = (async () => {
      const res = await fetch(`${this.apiBase}/v1/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...CLIENT_HEADERS,
        },
        body: "{}",
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          this.clearInMemorySession();
        }
        if (res.status === 401) this.sessionEnded = true;
        return null;
      }
      const parsed = zSessionResponse.parse(await res.json());
      this.setSession(parsed);
      return parsed;
    })();
    try {
      return await this.refreshInFlight;
    } finally {
      this.refreshInFlight = null;
    }
  }

  async startDeviceSignIn(clientName: string, signal?: AbortSignal): Promise<DeviceStartResponse> {
    const res = await fetch(`${this.apiBase}/v1/auth/device/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...CLIENT_HEADERS,
      },
      body: JSON.stringify({ clientName }),
      signal,
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "device_start_failed", err.message, raw);
    }
    return zDeviceStartResponse.parse(await res.json());
  }

  async pollDeviceSignIn(
    code: string,
    pollSecret: string,
  ): Promise<{ status: "pending" } | { status: "approved"; session: SessionResponse } | { status: "denied" | "expired" }> {
    const res = await fetch(`${this.apiBase}/v1/auth/device/poll`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...CLIENT_HEADERS,
      },
      body: JSON.stringify({ code, pollSecret, sessionMode: "cookie" }),
    });
    if (res.status === 202) return { status: "pending" };
    if (res.status === 410) {
      const err = parseErr(await res.text().catch(() => ""));
      return { status: err.error === "denied" ? "denied" : "expired" };
    }
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "device_poll_failed", err.message, raw);
    }
    const session = zSessionResponse.parse(await res.json());
    this.setSession(session);
    return { status: "approved", session };
  }

  /** The sign-in methods this server has turned on (with web/native capability flags). */
  async authMethodEntries(signal?: AbortSignal): Promise<AuthMethodEntry[]> {
    const res = await fetch(`${this.apiBase}/v1/auth/methods`, {
      headers: { ...CLIENT_HEADERS },
      signal,
    });
    if (!res.ok) throw new ApiError(res.status, "auth_methods_failed");
    return zAuthMethodsResponse.parse(await res.json()).methods;
  }

  /** The sign-in method ids this server has turned on. Throws on any failure: the caller fails closed. */
  async authMethods(signal?: AbortSignal): Promise<string[]> {
    return (await this.authMethodEntries(signal)).map((m) => m.id);
  }

  /** Top-level OIDC redirect URL for Google, Microsoft, or Web Sign in with Apple (ADR 0047). */
  oidcStartUrl(provider: "apple" | "google" | "microsoft", returnTo: string): string {
    const u = new URL(`${this.apiBase}/v1/auth/oidc/${provider}/start`);
    u.searchParams.set("return_to", returnTo);
    return u.toString();
  }

  /** Trades the one-time `oidc_code` from the callback URL for a cookie session or collision-link step. */
  async redeemOidcSignIn(code: string, signal?: AbortSignal): Promise<OidcRedeemSignInResult> {
    const res = await fetch(`${this.apiBase}/v1/auth/oidc/redeem`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...CLIENT_HEADERS,
      },
      body: JSON.stringify({ code, sessionMode: "cookie", ...refField() }),
      signal,
    });
    if (res.status === 409) {
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        email?: string;
        provider?: string;
        linkToken?: string;
        codeSent?: boolean;
      };
      if (body.error === "account_exists" && body.email && body.provider) {
        return {
          status: "account_exists",
          email: body.email,
          provider: body.provider,
          linkToken: body.linkToken,
          codeSent: body.codeSent,
        };
      }
    }
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "oidc_redeem_failed", err.message, raw);
    }
    const session = zSessionResponse.parse(await res.json());
    this.setSession(session);
    return { status: "signed_in", session };
  }

  /** Finishes the no-silent-linking collision step with the emailed 6-digit code. */
  async completeCollisionLink(linkToken: string, code: string, signal?: AbortSignal): Promise<SessionResponse> {
    const res = await fetch(`${this.apiBase}/v1/auth/link/complete`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...CLIENT_HEADERS,
      },
      body: JSON.stringify({ linkToken, code, sessionMode: "cookie" }),
      signal,
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "link_complete_failed", err.message, raw);
    }
    const session = zSessionResponse.parse(await res.json());
    this.setSession(session);
    return session;
  }

  /** Lists sign-in methods linked to the signed-in account (Settings ▸ Account, #643). */
  async listIdentities(): Promise<LinkedIdentitiesResponse> {
    const res = await this.authedFetch("/v1/auth/identities");
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "identities_failed", err.message, raw);
    }
    return zLinkedIdentitiesResponse.parse(await res.json());
  }

  /** Removes a linked sign-in method; backend refuses removing the last one with 409 last_method. */
  async unlinkIdentity(id: string): Promise<LinkedIdentitiesResponse> {
    const res = await this.authedFetch(`/v1/auth/identities/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "unlink_failed", err.message, raw);
    }
    return zLinkedIdentitiesResponse.parse(await res.json());
  }

  /** Sends a 6-digit verification code to add an email address to the signed-in account. */
  async startLinkEmail(email: string): Promise<EmailStartResponse> {
    const res = await this.authedFetch("/v1/auth/link/email/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "link_email_start_failed", err.message, raw);
    }
    return zEmailStartResponse.parse(await res.json());
  }

  /** Verifies the emailed code and attaches the email to the signed-in account. */
  async verifyLinkEmail(email: string, code: string): Promise<LinkedIdentitiesResponse> {
    const res = await this.authedFetch("/v1/auth/link/email/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, code }),
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "link_email_verify_failed", err.message, raw);
    }
    return zLinkedIdentitiesResponse.parse(await res.json());
  }

  /** Starts an OIDC redirect flow to link Apple, Google, or Microsoft to the signed-in account. */
  async startLinkOidc(provider: "apple" | "google" | "microsoft", returnTo: string): Promise<string> {
    const res = await this.authedFetch("/v1/auth/link/oidc/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, returnTo }),
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "link_oidc_start_failed", err.message, raw);
    }
    const data = (await res.json()) as { url: string };
    return data.url;
  }

  /** Completes an OIDC link flow after redirect back with `?oidc_code=`. */
  async redeemOidcLink(code: string): Promise<LinkedIdentitiesResponse> {
    const res = await this.authedFetch("/v1/auth/oidc/redeem", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "link_oidc_redeem_failed", err.message, raw);
    }
    return zLinkedIdentitiesResponse.parse(await res.json());
  }

  /** Sends a sign-in code to `email` (POST /v1/auth/email/start). */
  async startEmailSignIn(email: string, signal?: AbortSignal): Promise<EmailStartResponse> {
    const res = await fetch(`${this.apiBase}/v1/auth/email/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...CLIENT_HEADERS,
      },
      body: JSON.stringify({ email }),
      signal,
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "email_start_failed", err.message, raw);
    }
    return zEmailStartResponse.parse(await res.json());
  }

  /**
   * Trades the emailed code for a session (POST /v1/auth/email/verify). The
   * refresh token arrives in the HttpOnly cookie, as for device approval.
   */
  async verifyEmailSignIn(email: string, code: string, signal?: AbortSignal): Promise<SessionResponse> {
    const res = await fetch(`${this.apiBase}/v1/auth/email/verify`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...CLIENT_HEADERS,
      },
      body: JSON.stringify({ email, code, sessionMode: "cookie", ...refField() }),
      signal,
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "email_verify_failed", err.message, raw);
    }
    const session = zSessionResponse.parse(await res.json());
    this.setSession(session);
    return session;
  }

  async signOut(): Promise<void> {
    try {
      await fetch(`${this.apiBase}/v1/auth/signout`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...CLIENT_HEADERS,
        },
        body: "{}",
      });
    } finally {
      this.clearInMemorySession();
    }
  }

  private async ensureAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.accessExpiresAt) {
      return this.accessToken;
    }
    const refreshed = await this.refreshWithCookie();
    if (!refreshed) throw new ApiError(401, "unauthorized");
    return refreshed.accessToken;
  }

  private async authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.ensureAccessToken();
    const doReq = (bearer: string) =>
      fetch(`${this.apiBase}${path}`, {
        ...init,
        headers: {
          ...(init.headers ?? {}),
          Authorization: `Bearer ${bearer}`,
          ...CLIENT_HEADERS,
        },
      });

    let res = await doReq(token);
    if (res.status === 401) {
      const refreshed = await this.refreshWithCookie();
      if (!refreshed) throw new ApiError(401, this.sessionEnded ? "session_ended" : "unauthorized");
      res = await doReq(refreshed.accessToken);
    }
    noteRequestOutcome(res);
    return res;
  }

  // Contact Support (ADR 0054, docs/IDENTIFIERS.md "Support wire"). Signed
  // in: the session plus the support key, so a signed-out conversation moves
  // to the account. Signed out: the support key alone.
  private async supportFetch(path: string, supportKey: string, init: RequestInit = {}): Promise<Response> {
    const headers = { ...(init.headers ?? {}), "X-Septena-Support-Key": supportKey };
    if (this.isAuthenticated) return this.authedFetch(path, { ...init, headers });
    return fetch(`${this.apiBase}${path}`, {
      ...init,
      headers: { ...headers, ...CLIENT_HEADERS },
    });
  }

  async sendSupportMessage(message: SupportOutgoing, supportKey: string): Promise<SupportMessage> {
    const res = await this.supportFetch("/v1/support/messages", supportKey, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message),
    });
    if (res.status !== 202) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "support_failed", err.message, raw);
    }
    return ((await res.json()) as { message: SupportMessage }).message;
  }

  async supportConversation(supportKey: string): Promise<SupportConversation> {
    const res = await this.supportFetch("/v1/support/messages", supportKey, { method: "GET" });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      throw new ApiError(res.status, parseErr(raw).error ?? "support_failed", undefined, raw);
    }
    return (await res.json()) as SupportConversation;
  }

  async markSupportRead(supportKey: string): Promise<void> {
    const res = await this.supportFetch("/v1/support/read", supportKey, { method: "POST" });
    if (!res.ok && res.status !== 204) throw new ApiError(res.status, "support_failed");
  }

  async pull(since: number, limit = 500): Promise<PullResponse> {
    const qs = new URLSearchParams({
      since: String(since),
      limit: String(limit),
      settings: "1",
      checklists: "1",
      tags: "1",
      refs: "1",
      doSessions: "1",
      repeatWindows: "1",
      statDays: "1",
      levelOffers: "1",
      agentRuns: "1",
    });
    const res = await this.authedFetch(`/v1/sync/pull?${qs.toString()}`, { method: "GET" });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "pull_failed", err.message, raw);
    }
    return zPullResponse.parse(await res.json());
  }

  async push(ops: OutboxOp[]): Promise<PushResponse> {
    const wireOps = ops.map((o) => {
      if (o.op === "delete") {
        return { clientOpId: o.clientOpId, op: "delete", entity: o.entity, id: o.id };
      }
      if (o.op === "appendTurn") {
        return { clientOpId: o.clientOpId, op: "appendTurn", taskId: o.taskId, turn: o.turn };
      }
      return {
        clientOpId: o.clientOpId, op: "upsert", entity: o.entity, id: o.id, fields: o.fields,
        ...(o.restore ? { restore: true } : {}),
      };
    });
    const res = await this.authedFetch("/v1/sync/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ops: wireOps }),
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "push_failed", err.message, raw);
    }
    return zPushResponse.parse(await res.json());
  }

  async wsTicket(): Promise<WsTicketResponse> {
    const res = await this.authedFetch("/v1/sync/ws-ticket", { method: "POST" });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "ws_ticket_failed", err.message, raw);
    }
    return zWsTicketResponse.parse(await res.json());
  }

  wsUrl(ticket: string): string {
    const base = this.apiBase.replace(/^http/, "ws");
    return `${base}/v1/sync/ws?ticket=${encodeURIComponent(ticket)}`;
  }

  async getAccessSummary(): Promise<AccessSummary> {
    const res = await this.authedFetch("/v1/access", { method: "GET" });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "access_failed", err.message, raw);
    }
    return zAccessSummary.parse(await res.json());
  }

  /** The account's plan (GET /v1/entitlement). */
  async getEntitlement(): Promise<Entitlement> {
    const res = await this.authedFetch("/v1/entitlement", { method: "GET" });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "entitlement_failed", err.message, raw);
    }
    return zEntitlement.parse(await res.json());
  }

  /** The web checkout link for one registry price (`POST /v1/entitlement/web-checkout`, #43). */
  async webCheckout(price: string): Promise<{ url: string }> {
    const res = await this.authedFetch("/v1/entitlement/web-checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ price }),
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "web_checkout_failed", err.message, raw);
    }
    const body = (await res.json()) as { url?: unknown };
    if (typeof body.url !== "string" || !body.url.startsWith("https://")) throw new ApiError(502, "web_checkout_failed");
    return { url: body.url };
  }

  /** The customer portal for a plan bought on the web, or null (`GET /v1/entitlement/manage`). */
  async webManageUrl(): Promise<string | null> {
    const res = await this.authedFetch("/v1/entitlement/manage", { method: "GET" });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "manage_failed", err.message, raw);
    }
    const body = (await res.json()) as { url?: unknown };
    return typeof body.url === "string" && body.url.startsWith("https://") ? body.url : null;
  }

  /** Pulls this account's RevenueCat purchases onto the server after a checkout (ADR 0060). */
  async syncPurchases(): Promise<void> {
    const res = await this.authedFetch("/v1/entitlement/revenuecat/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "purchase_sync_failed", err.message, raw);
    }
  }

  /** The tester state behind the Today card (GET /v1/beta, docs/BETA_ONBOARDING_SPEC.md §7). */
  async getBeta(): Promise<BetaState> {
    const res = await this.authedFetch("/v1/beta?platform=web&checklist=page", { method: "GET" });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "beta_failed", err.message, raw);
    }
    return zBetaState.parse(await res.json());
  }

  /** Closes the Today card or ticks an item (POST /v1/beta/progress). 404: not a member. */
  async postBetaProgress(body: BetaProgress): Promise<void> {
    const res = await this.authedFetch("/v1/beta/progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status !== 204 && !res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "beta_progress_failed", err.message, raw);
    }
  }

  async revokeDevice(sid: string): Promise<void> {
    const res = await this.authedFetch(`/v1/access/devices/${encodeURIComponent(sid)}`, { method: "DELETE" });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "revoke_device_failed", err.message, raw);
    }
  }

  async disconnectAgent(id: string): Promise<void> {
    const res = await this.authedFetch(`/v1/access/connections/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "disconnect_agent_failed", err.message, raw);
    }
  }

  // A new agent key (#86). The key is in this reply only.
  async createAgentKey(name: string): Promise<{ id: string; key: string; name: string; scope: string }> {
    const res = await this.authedFetch("/v1/access/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, access: "write" }),
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "create_agent_key_failed", err.message, raw);
    }
    return zCreatedAgentKey.parse(await res.json());
  }

  async renameAgent(id: string, name: string | null): Promise<void> {
    await this.patchConnection(id, { name }, "rename_agent_failed");
  }

  /** Sets an agent's level, states, lists or pause state (ADR 0096, #1916). `areas: null` = every list. */
  async setAgentAccess(
    id: string,
    patch: { level?: string; states?: Record<string, "allow" | "ask" | "off">; areas?: string[] | null; paused?: boolean },
  ): Promise<void> {
    await this.patchConnection(id, patch, "agent_access_failed");
  }

  private async patchConnection(id: string, body: Record<string, unknown>, fallback: string): Promise<void> {
    const res = await this.authedFetch(`/v1/access/connections/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? fallback, err.message, raw);
    }
  }

  /** One agent's Activity, newest first (GET /v1/access/connections/:id/activity). */
  async getAgentActivity(id: string, limit = 100): Promise<AgentActivityEntry[]> {
    const res = await this.authedFetch(
      `/v1/access/connections/${encodeURIComponent(id)}/activity?limit=${encodeURIComponent(String(limit))}&held=1`,
      { method: "GET" },
    );
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "agent_activity_failed", err.message, raw);
    }
    return zAgentActivity.parse(await res.json()).entries;
  }

  /** Undo one change an agent made (POST /v1/access/connections/:id/activity/:rev/undo, ADR 0097).
   *  `changed`: the row changed since, so nothing was undone. */
  async undoAgentChange(id: string, rev: number): Promise<"undone" | "changed"> {
    const res = await this.authedFetch(
      `/v1/access/connections/${encodeURIComponent(id)}/activity/${encodeURIComponent(String(rev))}/undo`,
      { method: "POST" },
    );
    if (res.status === 409) return "changed";
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "agent_undo_failed", err.message, raw);
    }
    return "undone";
  }

  /** The person's answer to a level offer (POST /v1/access/connections/:id/offer, ADR 0098).
   *  `ended`: the offer no longer holds, so nothing changed. */
  async answerLevelOffer(connection: string, offer: string, answer: "allow" | "not_now"): Promise<"saved" | "ended"> {
    const res = await this.authedFetch(`/v1/access/connections/${encodeURIComponent(connection)}/offer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ offer, answer }),
    });
    if (res.status === 409 || res.status === 404) return "ended";
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "level_offer_failed", err.message, raw);
    }
    return "saved";
  }

  /** Retries a failed agent start (`POST /v1/tasks/:id/runs/:runId/retry`, #1914). */
  async retryAgentRun(
    taskId: string,
    runId: string,
  ): Promise<{ status: "ok"; run: import("../types").AgentRun } | { status: "paused" | "stopped" | "stale" }> {
    const res = await this.authedFetch(
      `/v1/tasks/${encodeURIComponent(taskId)}/runs/${encodeURIComponent(runId)}/retry`,
      { method: "POST" },
    );
    if (res.status === 409 || res.status === 422) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw) as { reason?: string };
      if (err.reason === "paused") return { status: "paused" };
      if (err.reason === "stopped") return { status: "stopped" };
      return { status: "stale" };
    }
    if (res.status === 404) return { status: "stale" };
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "retry_run_failed", err.message, raw);
    }
    const body = (await res.json()) as { run: import("../types").AgentRun };
    return { status: "ok", run: body.run };
  }

  async inspectPairingCode(code: string): Promise<{ kind: "connector" | "device"; client: string; expiresIn: number }> {
    const res = await this.authedFetch("/v1/pair/inspect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "inspect_failed", err.message, raw);
    }
    return (await res.json()) as { kind: "connector" | "device"; client: string; expiresIn: number };
  }

  async approvePairingCode(
    code: string,
    kind: "connector" | "device",
    name?: string,
    replaces?: string,
  ): Promise<void> {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const body: Record<string, unknown> = { code, kind, timeZone };
    if (kind === "connector" && name?.trim()) body.name = name.trim();
    if (kind === "connector" && replaces) body.replaces = replaces;
    const res = await this.authedFetch("/v1/pair/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "approve_failed", err.message, raw);
    }
  }

  async getChanges(entity: string, id: string, limit = 50): Promise<ChangesPage> {
    const qs = new URLSearchParams({ entity, id, limit: String(limit) });
    const res = await this.authedFetch(`/v1/changes?${qs.toString()}`, { method: "GET" });
    if (!res.ok) return { changes: [] };
    const parsed = zChangesResponse.safeParse(await res.json());
    return parsed.success ? parsed.data : { changes: [] };
  }

  async fetchAttachmentBlob(id: string): Promise<Blob> {
    const res = await this.authedFetch(`/v1/attachments/${encodeURIComponent(id)}`, { method: "GET" });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "download_failed", err.message, raw);
    }
    return await res.blob();
  }

  async downloadAttachment(id: string, filename: string): Promise<void> {
    const blob = await this.fetchAttachmentBlob(id);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  async uploadAttachmentBytes(id: string, file: File): Promise<{ rev: number }> {
    const buf = await file.arrayBuffer();
    const res = await this.authedFetch(`/v1/attachments/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: {
        "Content-Type": file.type || "application/octet-stream",
      },
      body: buf,
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "upload_failed", err.message, raw);
    }
    return (await res.json()) as { rev: number };
  }

  async getIcalSettings(): Promise<IcalFeedSettings> {
    const res = await this.authedFetch("/v1/ical/settings", { method: "GET" });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "ical_settings_failed", err.message, raw);
    }
    return zIcalFeedSettings.parse(await res.json());
  }

  async updateIcalSettings(body: {
    enabled?: boolean;
    scope?: "all" | "timed";
    rotate?: boolean;
  }): Promise<IcalFeedSettings> {
    const res = await this.authedFetch("/v1/ical/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "ical_update_failed", err.message, raw);
    }
    return zIcalFeedSettings.parse(await res.json());
  }

  // ---- Subscribed calendar sources (docs/TASK_TIMES_AND_ICAL_SPEC.md §5.2, #253, #1538) ----

  async listCalendarSources(): Promise<CalendarSource[]> {
    const res = await this.authedFetch("/v1/calendar/sources", { method: "GET" });
    if (!res.ok) throw await apiError(res, "calendar_sources_failed");
    return zCalendarSourcesResponse.parse(await res.json()).sources;
  }

  async createCalendarSource(body: {
    url: string;
    title?: string;
    color?: string | null;
  }): Promise<CalendarSource> {
    const res = await this.authedFetch("/v1/calendar/sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await apiError(res, "calendar_source_create_failed");
    return zCalendarSource.parse(await res.json());
  }

  async updateCalendarSource(
    id: string,
    body: { title?: string; color?: string | null },
  ): Promise<CalendarSource> {
    const res = await this.authedFetch(`/v1/calendar/sources/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await apiError(res, "calendar_source_update_failed");
    return zCalendarSource.parse(await res.json());
  }

  async deleteCalendarSource(id: string): Promise<void> {
    const res = await this.authedFetch(`/v1/calendar/sources/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (!res.ok && res.status !== 204) throw await apiError(res, "calendar_source_delete_failed");
  }

  async getCalendarEvents(from: string, to: string): Promise<CalendarEventsResponse> {
    const qs = new URLSearchParams({ from, to });
    const res = await this.authedFetch(`/v1/calendar/events?${qs.toString()}`, { method: "GET" });
    if (!res.ok) throw await apiError(res, "calendar_events_failed");
    return zCalendarEventsResponse.parse(await res.json());
  }

  async deleteAccount(): Promise<void> {
    const res = await this.authedFetch("/v1/account", { method: "DELETE" });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const err = parseErr(raw);
      throw new ApiError(res.status, err.error ?? "delete_account_failed", err.message, raw);
    }
    this.clearInMemorySession();
  }

  /**
   * POST /v1/stats/clear (docs/USER_STATS_SPEC.md §5.1): deletes every
   * stat_days row, never a task. Answers the number of rows removed.
   */
  async clearStats(): Promise<number> {
    const res = await this.authedFetch("/v1/stats/clear", { method: "POST" });
    if (!res.ok) throw await apiError(res, "stats_clear_failed");
    const body = (await res.json().catch(() => ({}))) as { cleared?: unknown };
    return typeof body.cleared === "number" ? body.cleared : 0;
  }

  // The account and its avatar (#857, backend/src/api/avatar.ts).

  /** GET /v1/account. */
  async getAccount(): Promise<{ userId: string; avatar: Avatar }> {
    const res = await this.authedFetch("/v1/account", { method: "GET" });
    if (!res.ok) throw await apiError(res, "account_failed");
    const body = (await res.json()) as { userId?: unknown; avatar?: unknown };
    const avatar = normalizeAvatar(body.avatar);
    if (typeof body.userId !== "string" || !avatar) throw new ApiError(502, "account_invalid");
    return { userId: body.userId, avatar };
  }

  /**
   * PATCH /v1/account/avatar: initials or one emoji. `applied: false` means a
   * newer edit is on the server; the reply carries that avatar.
   */
  async patchAvatar(body: AvatarPatch): Promise<{ avatar: Avatar; applied: boolean }> {
    const res = await this.authedFetch("/v1/account/avatar", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await apiError(res, "avatar_failed");
    return parseAvatarReply(await res.json());
  }

  /** PUT /v1/account/avatar: the cropped JPEG. 413: too large. 415: wrong type. */
  async putAvatarPhoto(jpeg: Blob): Promise<{ avatar: Avatar; applied: boolean }> {
    const res = await this.authedFetch("/v1/account/avatar", {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: await jpeg.arrayBuffer(),
    });
    if (!res.ok) throw await apiError(res, "avatar_photo_failed");
    return parseAvatarReply(await res.json());
  }

  /** DELETE /v1/account/avatar: back to initials, the color and typed initials stay. */
  async deleteAvatar(): Promise<Avatar> {
    const res = await this.authedFetch("/v1/account/avatar", { method: "DELETE" });
    if (!res.ok) throw await apiError(res, "avatar_delete_failed");
    return parseAvatarReply(await res.json()).avatar;
  }

  private avatarPhotos = new Map<string, Promise<string>>();

  /** The owner's photo as an object URL, cached by photo id. */
  accountAvatarPhotoUrl(photoId: string): Promise<string> {
    return this.avatarPhoto(`me:${photoId}`, `/v1/account/avatar/photo?v=${encodeURIComponent(photoId)}`);
  }

  /** A shared-project member's photo as an object URL, cached by photo id. */
  memberAvatarPhotoUrl(shareId: string, memberId: string, photoId: string): Promise<string> {
    return this.avatarPhoto(
      `${shareId}/${memberId}:${photoId}`,
      `/v1/shares/${encodeURIComponent(shareId)}/members/${encodeURIComponent(memberId)}/avatar?v=${encodeURIComponent(photoId)}`,
    );
  }

  private avatarPhoto(key: string, path: string): Promise<string> {
    const cached = this.avatarPhotos.get(key);
    if (cached) return cached;
    const load = (async () => {
      const res = await this.authedFetch(path, { method: "GET" });
      if (!res.ok) throw await apiError(res, "avatar_photo_failed");
      return URL.createObjectURL(await res.blob());
    })();
    // A failed load is tried again on the next render that asks for it.
    load.catch(() => this.avatarPhotos.delete(key));
    this.avatarPhotos.set(key, load);
    return load;
  }

  private clearAvatarPhotos(): void {
    for (const p of this.avatarPhotos.values()) {
      p.then((url) => URL.revokeObjectURL(url)).catch(() => {});
    }
    this.avatarPhotos.clear();
  }

  async fetchSkillMarkdown(): Promise<string> {
    const res = await fetch(`${this.apiBase}/skill.md`, { method: "GET" });
    if (!res.ok) {
      throw new ApiError(res.status, "skill_fetch_failed");
    }
    return res.text();
  }

  // ---- Shared projects (backend/src/api/shares.ts) ----

  /** POST /v1/shares: starts sharing a private project. */
  async createShare(projectId: string, name: string): Promise<ProjectShare> {
    const res = await this.authedFetch("/v1/shares", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, name }),
    });
    if (!res.ok) throw await apiError(res, "share_create_failed");
    const body = (await res.json()) as { share?: unknown };
    return zProjectShare.parse(body.share);
  }

  /** GET /v1/shares/:id: current members and (for owners) open invites. */
  async getShareDetails(shareId: string): Promise<ShareDetails> {
    const res = await this.authedFetch(`/v1/shares/${encodeURIComponent(shareId)}`, { method: "GET" });
    if (!res.ok) throw await apiError(res, "share_details_failed");
    return zShareDetails.parse(await res.json());
  }

  /** POST /v1/shares/:id/invites: creates a single-use 7-day invite link. */
  async createShareInvite(shareId: string): Promise<ShareInviteCreated> {
    const res = await this.authedFetch(`/v1/shares/${encodeURIComponent(shareId)}/invites`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) throw await apiError(res, "share_invite_failed");
    return zShareInviteCreated.parse(await res.json());
  }

  /** DELETE /v1/shares/:id/invites/:invite: revokes an unused invite. */
  async revokeShareInvite(shareId: string, inviteId: string): Promise<void> {
    const res = await this.authedFetch(
      `/v1/shares/${encodeURIComponent(shareId)}/invites/${encodeURIComponent(inviteId)}`,
      { method: "DELETE" },
    );
    if (!res.ok) throw await apiError(res, "share_revoke_failed");
  }

  /** DELETE /v1/shares/:id/members/:member: removes a member, or leaves when memberId === me. */
  async endShareMembership(shareId: string, memberId: string): Promise<void> {
    const res = await this.authedFetch(
      `/v1/shares/${encodeURIComponent(shareId)}/members/${encodeURIComponent(memberId)}`,
      { method: "DELETE" },
    );
    if (!res.ok) throw await apiError(res, "share_membership_failed");
  }

  /** DELETE /v1/shares/:id: owner stops sharing; members lose the replica. */
  async stopShare(shareId: string): Promise<void> {
    const res = await this.authedFetch(`/v1/shares/${encodeURIComponent(shareId)}`, { method: "DELETE" });
    if (!res.ok) throw await apiError(res, "share_stop_failed");
  }

  /** POST /v1/shares/preview: previews an invite token without joining. */
  async previewShareInvite(token: string): Promise<SharePreview> {
    const res = await this.authedFetch("/v1/shares/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (!res.ok) throw await apiError(res, "share_preview_failed");
    return zSharePreview.parse(await res.json());
  }

  /** POST /v1/shares/join: accepts an invite with the member's display name. */
  async joinShareInvite(token: string, name: string): Promise<ShareJoinResult> {
    const res = await this.authedFetch("/v1/shares/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, name }),
    });
    if (!res.ok) throw await apiError(res, "share_join_failed");
    return zShareJoinResult.parse(await res.json());
  }
}

export type { ProjectShare, ShareDetails, ShareInvite, ShareInviteCreated, ShareJoinResult, ShareMember, SharePreview };

/** The PATCH body of `/v1/account/avatar` (backend zAvatarPatchBody). */
export type AvatarPatch =
  | { kind: "initials"; color?: string; initials?: string; updatedAt?: number }
  | { kind: "emoji"; emoji: string; color?: string; initials?: string; updatedAt?: number };

function parseAvatarReply(body: unknown): { avatar: Avatar; applied: boolean } {
  const obj = (body ?? {}) as { avatar?: unknown; applied?: unknown };
  const avatar = normalizeAvatar(obj.avatar);
  if (!avatar) throw new ApiError(502, "avatar_invalid");
  return { avatar, applied: obj.applied !== false };
}

async function apiError(res: Response, fallback: string): Promise<ApiError> {
  const raw = await res.text().catch(() => "");
  const err = parseErr(raw);
  return new ApiError(res.status, err.error ?? fallback, err.message, raw);
}

function parseErr(raw: string): { error?: string; message?: string } {
  try {
    return JSON.parse(raw) as { error?: string; message?: string };
  } catch {
    return {};
  }
}
