import type { Env } from "../env.js";
import { b64url, b64urlText, pemBytes } from "../api/beta.js";
import { logEvent } from "../util.js";

/// The Android half of the beta. Google Play takes testers only as Google
/// Groups, so the testing track lists one group and a join adds the email to
/// it (Cloud Identity Groups API). Play shows the tester an opt-in link; the
/// email must be the one of the Google account on the phone.

const SCOPE = "https://www.googleapis.com/auth/cloud-identity.groups";

export function playConfigured(env: Env): boolean {
  return Boolean(env.PLAY_GROUP_NAME && env.PLAY_GROUPS_SA_JSON && env.PLAY_OPTIN_URL);
}

async function accessToken(env: Env): Promise<string | null> {
  let sa: { client_email?: string; private_key?: string; token_uri?: string };
  try { sa = JSON.parse(env.PLAY_GROUPS_SA_JSON!); } catch { return null; }
  if (!sa.client_email || !sa.private_key) return null;
  const uri = sa.token_uri ?? "https://oauth2.googleapis.com/token";
  const key = await crypto.subtle.importKey("pkcs8", pemBytes(sa.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const head = b64urlText(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64urlText(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: uri, iat: now, exp: now + 3600 }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${body}`));
  const res = await fetch(uri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${body}.${b64url(sig)}` }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) { logEvent("beta_play_token_refused", { status: res.status }); return null; }
  const json = (await res.json().catch(() => ({}))) as { access_token?: string };
  return json.access_token ?? null;
}

/// Adds the email to the tester group. An email that is a member already
/// counts as added. Answers false when Google refused.
export async function addToPlayTesters(env: Env, email: string): Promise<boolean> {
  const token = await accessToken(env);
  if (!token) return false;
  const res = await fetch(`https://cloudidentity.googleapis.com/v1/${env.PLAY_GROUP_NAME}/memberships`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ preferredMemberKey: { id: email }, roles: [{ name: "MEMBER" }] }),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.ok || res.status === 409) return true;
  logEvent("beta_play_refused", { status: res.status });
  return false;
}
