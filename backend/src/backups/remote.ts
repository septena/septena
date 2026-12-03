// The off-site copy of each complete backup day (docs/backups.md, "Second
// account"). It goes to an R2 bucket in another Cloudflare account through
// the S3-compatible API, signed with AWS Signature Version 4 in Web Crypto,
// with no dependency. The files are already encrypted (crypto.ts).
//
// Secrets (set by mz, docs/backups.md): BACKUP_REMOTE_ACCOUNT_ID,
// BACKUP_REMOTE_ACCESS_KEY_ID, BACKUP_REMOTE_SECRET_ACCESS_KEY. The bucket
// name is the var BACKUP_REMOTE_BUCKET (default septena-backups-offsite).

import type { Env } from "../env.js";
import { sha256Hex, type Bytes } from "./crypto.js";

export const DEFAULT_REMOTE_BUCKET = "septena-backups-offsite";

export interface RemoteConfig {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

/// The off-site target, or null while any of the three secrets is unset.
export function remoteConfig(env: Env): RemoteConfig | null {
  const accountId = env.BACKUP_REMOTE_ACCOUNT_ID?.trim();
  const accessKeyId = env.BACKUP_REMOTE_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.BACKUP_REMOTE_SECRET_ACCESS_KEY?.trim();
  if (!accountId || !accessKeyId || !secretAccessKey) return null;
  if (!/^[a-f0-9]{32}$/u.test(accountId)) throw new Error("BACKUP_REMOTE_ACCOUNT_ID is not a Cloudflare account id.");
  return { accountId, accessKeyId, secretAccessKey, bucket: env.BACKUP_REMOTE_BUCKET?.trim() || DEFAULT_REMOTE_BUCKET };
}

const enc = new TextEncoder();

async function hmac(key: Bytes, data: string): Promise<Bytes> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}

const hex = (bytes: Bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

/// The SigV4 signing key: HMAC chain over date, region, service.
export async function signingKey(secret: string, date: string, region: string, service: string): Promise<Bytes> {
  const kDate = await hmac(enc.encode(`AWS4${secret}`), date);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, service);
  return hmac(kService, "aws4_request");
}

/// S3 URI path: each segment percent-encoded per RFC 3986, slashes kept.
export function encodeKeyPath(key: string): string {
  return key.split("/").map((part) =>
    encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join("/");
}

/// A signed PUT request for one object.
export async function signedPut(cfg: RemoteConfig, key: string, body: Bytes, now = new Date()): Promise<Request> {
  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const path = `/${cfg.bucket}/${encodeKeyPath(key)}`;
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const date = amzDate.slice(0, 8);
  const payloadHash = await sha256Hex(body);
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonical = [
    "PUT", path, "",
    `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`,
    signedHeaders, payloadHash,
  ].join("\n");
  const scope = `${date}/auto/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256Hex(canonical)].join("\n");
  const signature = hex(await hmac(await signingKey(cfg.secretAccessKey, date, "auto", "s3"), toSign));
  return new Request(`https://${host}${path}`, {
    method: "PUT",
    body,
    headers: {
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  });
}

export async function putRemote(cfg: RemoteConfig, key: string, body: Bytes): Promise<void> {
  const res = await fetch(await signedPut(cfg, key, body));
  if (!res.ok) throw new Error(`off-site PUT ${key} -> ${res.status} ${(await res.text()).slice(0, 200)}`);
}
