import type { Env } from "../env.js";
import { base64url, logEvent } from "../util.js";

// FCM HTTP v1 sender for Android widget pushes (docs/WIDGETS_V2_SPEC.md §5.3).
//
// Zero npm dependencies: signs the service account's RS256 JWT with Web Crypto,
// trades it for an OAuth2 access token and caches the token until it expires.
// With `FCM_SERVICE_ACCOUNT` unset, a send does nothing but log one
// `fcm_skipped` event. The message carries no task data.

export interface FcmServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKeyPem: string;
  tokenUri: string;
}

export interface FcmBatchResult {
  attempted: number;
  delivered: number;
  pruned: string[];
  skipped?: "missing_secret" | "bad_secret" | "no_tokens";
}

export interface FcmSendOptions {
  fetchFn?: typeof fetch;
  nowMs?: number;
}

export const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
export const FCM_DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
export const FCM_COLLAPSE_KEY = "widgets";

interface CachedAccessToken {
  cacheKey: string;
  token: string;
  expiresAtMs: number;
}

let cachedAccess: CachedAccessToken | null = null;

/// Clears the cached OAuth2 access token (for unit tests).
export function clearFcmTokenCache(): void {
  cachedAccess = null;
}

/// Reads the service account JSON from Worker env. Null when unset or unusable.
export function readFcmConfig(env: Partial<Env>): { account: FcmServiceAccount | null; present: boolean } {
  const raw = env.FCM_SERVICE_ACCOUNT?.trim();
  if (!raw) return { account: null, present: false };
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    const projectId = typeof j.project_id === "string" ? j.project_id : "";
    const clientEmail = typeof j.client_email === "string" ? j.client_email : "";
    const privateKeyPem = typeof j.private_key === "string" ? j.private_key : "";
    const tokenUri = typeof j.token_uri === "string" && j.token_uri ? j.token_uri : FCM_DEFAULT_TOKEN_URI;
    if (!/^[a-z0-9-]{4,64}$/i.test(projectId) || !clientEmail || !privateKeyPem) return { account: null, present: true };
    return { account: { projectId, clientEmail, privateKeyPem, tokenUri }, present: true };
  } catch {
    return { account: null, present: true };
  }
}

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const stripped = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----/g, "")
    .replace(/-----END [A-Z ]*PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  if (!stripped) throw new Error("FCM private key PEM is empty");
  const bin = atob(stripped);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const b64json = (v: unknown) => base64url(new TextEncoder().encode(JSON.stringify(v)));

/// Signs the RS256 assertion JWT that Google trades for an access token.
export async function signFcmAssertion(account: FcmServiceAccount, nowMs: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(account.privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const iat = Math.floor(nowMs / 1000);
  const signingInput = `${b64json({ alg: "RS256", typ: "JWT" })}.${b64json({
    iss: account.clientEmail,
    scope: FCM_SCOPE,
    aud: account.tokenUri,
    iat,
    exp: iat + 3600,
  })}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${base64url(new Uint8Array(sig))}`;
}

/// Returns a cached OAuth2 access token, or trades a fresh assertion for one.
export async function getFcmAccessToken(
  account: FcmServiceAccount,
  doFetch: typeof fetch,
  nowMs = Date.now(),
): Promise<string> {
  const cacheKey = `${account.clientEmail}:${account.privateKeyPem.length}:${account.privateKeyPem.slice(-24)}`;
  if (cachedAccess && cachedAccess.cacheKey === cacheKey && nowMs < cachedAccess.expiresAtMs) {
    return cachedAccess.token;
  }
  const assertion = await signFcmAssertion(account, nowMs);
  const res = await doFetch(account.tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
  });
  if (res.status !== 200) throw new Error(`oauth_${res.status}`);
  const body = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
  if (typeof body.access_token !== "string" || !body.access_token) throw new Error("oauth_no_token");
  const ttlSec = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : 3600;
  // Renew a minute early.
  cachedAccess = { cacheKey, token: body.access_token, expiresAtMs: nowMs + Math.max(ttlSec - 60, 0) * 1000 };
  return body.access_token;
}

/// The FCM v1 message: a data message, normal priority, one collapse key.
/// No task data: only the type and the revision.
export function buildFcmMessage(token: string, rev: number): Record<string, unknown> {
  return {
    message: {
      token,
      data: { type: "changed", rev: String(rev) },
      android: { priority: "normal", collapse_key: FCM_COLLAPSE_KEY },
    },
  };
}

/// Sends the "content changed" data message to every Android widget token.
/// Returns tokens FCM reports as unregistered. Never throws.
export async function sendFcmWidgetPushes(
  env: Partial<Env>,
  tokens: string[],
  rev: number,
  opts: FcmSendOptions = {},
): Promise<FcmBatchResult> {
  if (tokens.length === 0) return { attempted: 0, delivered: 0, pruned: [], skipped: "no_tokens" };
  const { account, present } = readFcmConfig(env);
  if (!account) {
    logEvent("fcm_skipped", { reason: present ? "bad_secret" : "missing_secret", tokenCount: tokens.length });
    return { attempted: 0, delivered: 0, pruned: [], skipped: present ? "bad_secret" : "missing_secret" };
  }
  const doFetch = opts.fetchFn ?? fetch;
  let access: string;
  try {
    access = await getFcmAccessToken(account, doFetch, opts.nowMs);
  } catch (err) {
    logEvent("fcm_auth_failed", { error: err instanceof Error ? err.message.slice(0, 120) : "unknown" });
    return { attempted: 0, delivered: 0, pruned: [] };
  }
  const url = `https://fcm.googleapis.com/v1/projects/${account.projectId}/messages:send`;
  const pruned: string[] = [];
  let delivered = 0;
  await Promise.all(
    tokens.map(async (token) => {
      try {
        const res = await doFetch(url, {
          method: "POST",
          headers: { authorization: `Bearer ${access}`, "content-type": "application/json" },
          body: JSON.stringify(buildFcmMessage(token, rev)),
        });
        if (res.status === 200) {
          delivered++;
          return;
        }
        let code: string | null = null;
        try {
          const errBody = (await res.json()) as { error?: { status?: unknown; details?: { errorCode?: unknown }[] } };
          const detail = errBody?.error?.details?.find((d) => typeof d?.errorCode === "string");
          code = typeof detail?.errorCode === "string"
            ? detail.errorCode
            : typeof errBody?.error?.status === "string" ? errBody.error.status : null;
        } catch {
          // non-JSON error body
        }
        const dead = res.status === 404 || code === "UNREGISTERED";
        if (dead) pruned.push(token);
        logEvent("fcm_send_failed", { status: res.status, code, pruned: dead });
      } catch (err) {
        logEvent("fcm_send_error", { error: err instanceof Error ? err.message.slice(0, 120) : "network_error" });
      }
    }),
  );
  return { attempted: tokens.length, delivered, pruned };
}
