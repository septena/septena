import type { Env } from "../env.js";
import { sha256Base64Url } from "../util.js";
import { rateLimitShardName, type RateLimitStore } from "../store/RateLimitStore.js";

// IP rate limits (ADR 0074 §6, #1172). Every per-IP limit counts here: device
// sign-in, connector reviewer, email sign-in, OIDC start, agent signup and
// support intake.
//
// A counter lives in one of 64 RateLimitStore shards, so the count is exact
// under parallel requests. The KV counters before it read a count, added one
// and wrote it back, so two parallel requests read the same count.
//
// The window key is `<prefix>:<ipHash>:<bucket>`, with `ipHash` the base64url
// SHA-256 of the trimmed IP and `bucket` the fixed window number. The shard is
// the first 6 bits of that SHA-256: the first base64url character of
// `ipHash`. One IP always meets one shard; different IPs spread over 64.
//
// Without the RATE_LIMIT_STORE binding the counters stay in KV (`STATE`), as
// before. Unit tests and a server without the class use that path.

const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/// The shard of an IP hash: the first 6 bits of its SHA-256.
export function rateLimitShardIndex(ipHash: string): number {
  const n = B64URL.indexOf(ipHash[0] ?? "");
  if (n < 0) throw new Error("invalid ip hash");
  return n;
}

interface WindowKey {
  key: string;
  ipHash: string;
  expiresAt: number;
}

async function windowKey(prefix: string, ip: string, windowMs: number, now: number): Promise<WindowKey> {
  const bucket = Math.floor(now / windowMs);
  const ipHash = await sha256Base64Url(ip.trim());
  return { key: `${prefix}:${ipHash}:${bucket}`, ipHash, expiresAt: (bucket + 1) * windowMs };
}

/// The stub of the shard for one IP hash. Synchronous on purpose: an async
/// function that returns a stub makes `await` probe the stub for `then`.
function shardFor(env: Env, ipHash: string): DurableObjectStub<RateLimitStore> | null {
  const ns = env.RATE_LIMIT_STORE;
  if (!ns) return null;
  return ns.get(ns.idFromName(rateLimitShardName(rateLimitShardIndex(ipHash))));
}

async function kvCount(env: Env, key: string): Promise<number> {
  const raw = await env.STATE.get(key);
  const n = raw ? Number.parseInt(raw, 10) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

async function kvPut(env: Env, key: string, count: number, windowMs: number): Promise<void> {
  await env.STATE.put(key, String(count), { expirationTtl: Math.ceil(windowMs / 1000) });
}

/// The events this IP has in the current window under `prefix`.
export async function ipLimitCount(env: Env, prefix: string, ip: string, windowMs: number, now = Date.now()): Promise<number> {
  const w = await windowKey(prefix, ip, windowMs, now);
  const shard = shardFor(env, w.ipHash);
  if (shard) return shard.count(w.key, now);
  return kvCount(env, w.key);
}

/// Counts one event for this IP (a failed attempt). Returns the new count.
export async function ipLimitAdd(env: Env, prefix: string, ip: string, windowMs: number, now = Date.now()): Promise<number> {
  const w = await windowKey(prefix, ip, windowMs, now);
  const shard = shardFor(env, w.ipHash);
  if (shard) return shard.add(w.key, w.expiresAt, now);
  const next = (await kvCount(env, w.key)) + 1;
  await kvPut(env, w.key, next, windowMs);
  return next;
}

/// Counts one event unless the IP already has `max` in this window. False
/// means refuse. With the shards the check and the count are one call, so a
/// burst passes at most `max`.
export async function ipLimitTake(env: Env, prefix: string, ip: string, max: number, windowMs: number, now = Date.now()): Promise<boolean> {
  const w = await windowKey(prefix, ip, windowMs, now);
  const shard = shardFor(env, w.ipHash);
  if (shard) return (await shard.take(w.key, max, w.expiresAt, now)).ok;
  const count = await kvCount(env, w.key);
  if (count >= max) return false;
  await kvPut(env, w.key, count + 1, windowMs);
  return true;
}
