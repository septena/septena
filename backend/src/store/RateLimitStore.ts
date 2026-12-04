import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env.js";

// RateLimitStore — one of 64 shards of the IP rate-limit counters (ADR 0074
// §6, #1172). src/limits/ipLimits.ts is the only caller.
//
// A counter is one row per window key (`<prefix>:<ipHash>:<bucket>`, the same
// key the KV counters used). Every method reads and writes the row with no
// `await` between, and a Durable Object runs one call at a time, so parallel
// requests never read the same count: the count is exact.
//
// The rows are short-lived. A row is useless after its window ends, so the
// object is not in the daily backup (src/backups/run.ts). Each write deletes
// the rows whose window ended.

export const RATE_LIMIT_SHARD_COUNT = 64;

/// The Durable Object name of shard `n`.
export function rateLimitShardName(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n >= RATE_LIMIT_SHARD_COUNT) throw new Error(`invalid rate-limit shard: ${n}`);
  return `shard-${String(n).padStart(2, "0")}`;
}

/// The answer of `take`: `ok` false when the window was already full.
export interface TakeResult {
  ok: boolean;
  count: number;
}

export class RateLimitStore extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => this.migrate());
  }

  private migrate(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS counters (
        key       TEXT PRIMARY KEY,
        count     INTEGER NOT NULL,
        expiresAt INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_counters_expiresAt ON counters(expiresAt);
    `);
  }

  private read(key: string, now: number): number {
    const r = this.sql.exec<{ count: number; expiresAt: number }>(
      "SELECT count, expiresAt FROM counters WHERE key = ?", key,
    ).toArray()[0];
    if (!r || Number(r.expiresAt) <= now) return 0;
    return Number(r.count);
  }

  private write(key: string, count: number, expiresAt: number, now: number): void {
    this.sql.exec("DELETE FROM counters WHERE expiresAt <= ?", now);
    this.sql.exec(
      "INSERT INTO counters (key, count, expiresAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = excluded.count, expiresAt = excluded.expiresAt",
      key, count, expiresAt,
    );
  }

  /// The events counted in this window.
  count(key: string, now = Date.now()): number {
    return this.read(key, now);
  }

  /// Counts one event. Returns the new count.
  add(key: string, expiresAt: number, now = Date.now()): number {
    const next = this.read(key, now) + 1;
    this.write(key, next, expiresAt, now);
    return next;
  }

  /// Counts one event unless the window already holds `max`. One call, so a
  /// burst can never pass more than `max`.
  take(key: string, max: number, expiresAt: number, now = Date.now()): TakeResult {
    const count = this.read(key, now);
    if (count >= max) return { ok: false, count };
    this.write(key, count + 1, expiresAt, now);
    return { ok: true, count: count + 1 };
  }
}
