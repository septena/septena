import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env.js";
import { discardRestoreTest, restoreBackup, writeBackup, type BackupResult, type RestoreResult } from "../backups/snapshot.js";
import {
  EMAIL_CODE_MAX_ATTEMPTS,
  EMAIL_CODE_MAX_SENDS,
  EMAIL_CODE_TTL_MS,
  EMAIL_CODE_WINDOW_MS,
  USER_ID_RE,
  type CheckEmailCodeResult,
  type IdentityRow,
  type IssueEmailCodeResult,
  type LinkIdentityResult,
} from "./AccountStore.js";

// IdentityStore — one of 64 shards of the identity path (ADR 0074 §1, #1170).
// Each shard holds the identities, email sign-in codes and agent-signup limits
// whose lookup key hashes to it. A shard is a pure key-to-user map: the keys of
// one user are recorded in that user's TaskStore (ADR 0074 §2).
//
// The shard is the first 6 bits of SHA-256 over the lookup key:
// - an identity: its stored key `provider:subject` (the subject as
//   `storedSubject` keeps it, so `apple:h_…` or `email:<normalized>`);
// - an email code or an agent-signup limit: the normalized email address.
//
// 64 is fixed. Changing it needs a new ADR, because every key moves.
//
// The migration is dual-read (ADR 0074 §5): src/store/identityDirectory.ts
// reads the shard first and falls back to the global AccountStore. This class
// knows nothing about the fallback except the `legacy` rows a caller hands in.

export const IDENTITY_SHARD_COUNT = 64;

/// The Durable Object name of shard `n` (also its backup id).
export function identityShardName(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n >= IDENTITY_SHARD_COUNT) throw new Error(`invalid identity shard: ${n}`);
  return `shard-${String(n).padStart(2, "0")}`;
}

/// Every shard name, in order.
export function identityShardNames(): string[] {
  return Array.from({ length: IDENTITY_SHARD_COUNT }, (_, n) => identityShardName(n));
}

/// The shard of a lookup key: the first 6 bits of SHA-256 over its UTF-8 bytes.
export async function identityShardIndex(lookupKey: string): Promise<number> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(lookupKey)));
  return digest[0] >> 2;
}

/// One email sign-in code row as both stores keep it.
export type EmailCodeRow = {
  email: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  sends: number;
  windowStart: number;
  lockedUntil: number;
};

/// One agent-signup limit row as both stores keep it.
export type AgentSignupLimitRow = {
  email: string;
  sends: number;
  windowStart: number;
};

/// The email state the global AccountStore still holds for one address. The
/// shard imports it once, the first time it sees the address.
export interface LegacyEmailState {
  code: EmailCodeRow | null;
  limit: AgentSignupLimitRow | null;
}

/// The shard has no state for this address yet: the caller must read the
/// legacy state from AccountStore and call again with it.
export interface NeedsLegacy {
  needLegacy: true;
}

/// An identity row and whether its owner's TaskStore and the AccountStore
/// mirror have been written. A row is unsettled from its insert until the
/// caller confirms both; a sign-in that finds it unsettled writes them again.
export interface ShardIdentity {
  row: IdentityRow;
  settled: boolean;
}

export class IdentityStore extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => this.migrate());
  }

  private migrate(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS identities (
        key       TEXT PRIMARY KEY,
        provider  TEXT NOT NULL,
        subject   TEXT NOT NULL,
        userId    TEXT NOT NULL,
        createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL,
        settled   INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_identities_userId ON identities(userId);
      CREATE TABLE IF NOT EXISTS email_codes (
        email       TEXT PRIMARY KEY,
        codeHash    TEXT NOT NULL,
        expiresAt   INTEGER NOT NULL,
        attempts    INTEGER NOT NULL DEFAULT 0,
        sends       INTEGER NOT NULL DEFAULT 0,
        windowStart INTEGER NOT NULL,
        lockedUntil INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS agent_signup_limits (
        email       TEXT PRIMARY KEY,
        sends       INTEGER NOT NULL DEFAULT 0,
        windowStart INTEGER NOT NULL
      );
    `);
  }

  // ---- identities ----

  private select(key: string): ShardIdentity | null {
    const r = this.sql.exec<{ key: string; provider: string; subject: string; userId: string; createdAt: number; updatedAt: number; settled: number }>(
      "SELECT key, provider, subject, userId, createdAt, updatedAt, settled FROM identities WHERE key = ?", key,
    ).toArray()[0];
    if (!r) return null;
    return {
      row: {
        key: String(r.key), provider: String(r.provider), subject: String(r.subject), userId: String(r.userId),
        createdAt: Number(r.createdAt), updatedAt: Number(r.updatedAt),
      },
      settled: Number(r.settled) === 1,
    };
  }

  /// Read-only lookup.
  getIdentity(key: string): ShardIdentity | null {
    return this.select(key);
  }

  /// A sign-in with an identity this shard holds: notes the time.
  touchIdentity(key: string, now = Date.now()): ShardIdentity | null {
    return this.ctx.storage.transactionSync(() => {
      const found = this.select(key);
      if (!found) return null;
      this.sql.exec("UPDATE identities SET updatedAt = ? WHERE key = ?", now, key);
      return { row: { ...found.row, updatedAt: now }, settled: found.settled };
    });
  }

  /// Inserts the identity for `userId` unless the key exists. An existing row
  /// wins (two first sign-ins at the same time get the same account).
  createIdentity(key: string, provider: string, subject: string, userId: string, now = Date.now()): ShardIdentity & { created: boolean } {
    if (!USER_ID_RE.test(userId)) throw new Error("invalid userId");
    return this.ctx.storage.transactionSync(() => {
      const found = this.select(key);
      if (found) {
        this.sql.exec("UPDATE identities SET updatedAt = ? WHERE key = ?", now, key);
        return { row: { ...found.row, updatedAt: now }, settled: found.settled, created: false };
      }
      this.sql.exec(
        "INSERT INTO identities (key, provider, subject, userId, createdAt, updatedAt, settled) VALUES (?, ?, ?, ?, ?, ?, 0)",
        key, provider, subject, userId, now, now,
      );
      return { row: { key, provider, subject, userId, createdAt: now, updatedAt: now }, settled: false, created: true };
    });
  }

  /// Attaches the key to `userId`. Refuses a key that belongs to another account.
  linkIdentity(key: string, provider: string, subject: string, userId: string, now = Date.now()): LinkIdentityResult & { settled?: boolean } {
    if (!USER_ID_RE.test(userId)) throw new Error("invalid userId");
    return this.ctx.storage.transactionSync(() => {
      const found = this.select(key);
      if (found) {
        if (found.row.userId !== userId) return { ok: false as const, reason: "already_linked" as const };
        this.sql.exec("UPDATE identities SET updatedAt = ? WHERE key = ?", now, key);
        return { ok: true as const, created: false, row: { ...found.row, updatedAt: now }, settled: found.settled };
      }
      this.sql.exec(
        "INSERT INTO identities (key, provider, subject, userId, createdAt, updatedAt, settled) VALUES (?, ?, ?, ?, ?, ?, 0)",
        key, provider, subject, userId, now, now,
      );
      return { ok: true as const, created: true, row: { key, provider, subject, userId, createdAt: now, updatedAt: now }, settled: false };
    });
  }

  /// The owner's TaskStore and the AccountStore mirror have the row.
  markSettled(key: string): void {
    this.sql.exec("UPDATE identities SET settled = 1 WHERE key = ?", key);
  }

  /// Copies a row from AccountStore (the backfill). An existing row wins.
  /// Answers the row the shard holds after the call.
  importIdentity(row: IdentityRow): ShardIdentity & { imported: boolean } {
    if (!USER_ID_RE.test(row.userId)) throw new Error("invalid userId");
    return this.ctx.storage.transactionSync(() => {
      const found = this.select(row.key);
      if (found) return { ...found, imported: false };
      this.sql.exec(
        "INSERT INTO identities (key, provider, subject, userId, createdAt, updatedAt, settled) VALUES (?, ?, ?, ?, ?, ?, 0)",
        row.key, row.provider, row.subject, row.userId, row.createdAt, row.updatedAt,
      );
      return { row, settled: false, imported: true };
    });
  }

  /// Removes the key when it belongs to `userId`. Answers the rows removed.
  deleteIdentity(key: string, userId: string): number {
    return this.sql.exec("DELETE FROM identities WHERE key = ? AND userId = ?", key, userId).rowsWritten;
  }

  // ---- email codes and agent-signup limits ----

  private codeRow(email: string): EmailCodeRow | undefined {
    return this.sql.exec<EmailCodeRow>(
      "SELECT email, codeHash, expiresAt, attempts, sends, windowStart, lockedUntil FROM email_codes WHERE email = ?", email,
    ).toArray()[0];
  }

  private limitRow(email: string): AgentSignupLimitRow | undefined {
    return this.sql.exec<AgentSignupLimitRow>(
      "SELECT email, sends, windowStart FROM agent_signup_limits WHERE email = ?", email,
    ).toArray()[0];
  }

  /// True when the shard holds no state for the address. The global store may
  /// still hold some from before the shards: the caller must hand it in.
  private unseen(email: string): boolean {
    return !this.codeRow(email) && !this.limitRow(email);
  }

  /// Copies the legacy rows in. Existing rows win.
  private importLegacy(email: string, legacy: LegacyEmailState | null): void {
    const c = legacy?.code;
    if (c && c.email === email) {
      this.sql.exec(
        `INSERT OR IGNORE INTO email_codes (email, codeHash, expiresAt, attempts, sends, windowStart, lockedUntil)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        email, c.codeHash, c.expiresAt, c.attempts, c.sends, c.windowStart, c.lockedUntil,
      );
    }
    const l = legacy?.limit;
    if (l && l.email === email) {
      this.sql.exec("INSERT OR IGNORE INTO agent_signup_limits (email, sends, windowStart) VALUES (?, ?, ?)", email, l.sends, l.windowStart);
    }
  }

  /// Copies one address's rows from AccountStore (the backfill). Existing rows win.
  importEmailState(email: string, legacy: LegacyEmailState): void {
    this.ctx.storage.transactionSync(() => this.importLegacy(email, legacy));
  }

  /// Same rules as `AccountStore.issueEmailCode`. `email` is normalized.
  issueEmailCode(email: string, codeHash: string, now = Date.now(), legacy?: LegacyEmailState | null): IssueEmailCodeResult | NeedsLegacy {
    return this.ctx.storage.transactionSync(() => {
      if (legacy === undefined && this.unseen(email)) return { needLegacy: true as const };
      if (legacy !== undefined) this.importLegacy(email, legacy);
      const row = this.codeRow(email);
      if (row && row.lockedUntil > now) {
        return { ok: false as const, reason: "locked" as const, retryAfterMs: row.lockedUntil - now };
      }
      const inWindow = row && now - row.windowStart < EMAIL_CODE_WINDOW_MS;
      const sends = inWindow ? row.sends : 0;
      const windowStart = inWindow ? row.windowStart : now;
      if (sends >= EMAIL_CODE_MAX_SENDS) {
        return { ok: false as const, reason: "rate_limited" as const, retryAfterMs: windowStart + EMAIL_CODE_WINDOW_MS - now };
      }
      this.sql.exec(
        `INSERT INTO email_codes (email, codeHash, expiresAt, attempts, sends, windowStart, lockedUntil)
         VALUES (?, ?, ?, 0, ?, ?, 0)
         ON CONFLICT(email) DO UPDATE SET codeHash = excluded.codeHash, expiresAt = excluded.expiresAt,
           attempts = 0, sends = excluded.sends, windowStart = excluded.windowStart, lockedUntil = 0`,
        email, codeHash, now + EMAIL_CODE_TTL_MS, sends + 1, windowStart,
      );
      return { ok: true as const, expiresAt: now + EMAIL_CODE_TTL_MS };
    });
  }

  /// Same rules as `AccountStore.checkEmailCode`. Null when the shard has no
  /// code row: the caller checks the code in AccountStore.
  checkEmailCode(email: string, codeHash: string, now = Date.now()): CheckEmailCodeResult | null {
    return this.ctx.storage.transactionSync(() => {
      const row = this.codeRow(email);
      if (!row) return null;
      if (row.lockedUntil > now) return { status: "locked" as const };
      if (row.expiresAt <= now || row.codeHash === "") return { status: "expired" as const };
      if (row.codeHash === codeHash) {
        this.sql.exec("UPDATE email_codes SET codeHash = '', attempts = 0 WHERE email = ?", email);
        return { status: "ok" as const };
      }
      const attempts = row.attempts + 1;
      if (attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
        const lockedUntil = Math.max(row.windowStart + EMAIL_CODE_WINDOW_MS, now + EMAIL_CODE_TTL_MS);
        this.sql.exec("UPDATE email_codes SET codeHash = '', attempts = ?, lockedUntil = ? WHERE email = ?", attempts, lockedUntil, email);
        return { status: "locked" as const };
      }
      this.sql.exec("UPDATE email_codes SET attempts = ? WHERE email = ?", attempts, email);
      return { status: "invalid" as const, attemptsLeft: EMAIL_CODE_MAX_ATTEMPTS - attempts };
    });
  }

  /// Same rules as `AccountStore.noteAgentSignupSend`. `email` is normalized.
  noteAgentSignupSend(email: string, now = Date.now(), legacy?: LegacyEmailState | null): IssueEmailCodeResult | NeedsLegacy {
    return this.ctx.storage.transactionSync(() => {
      if (legacy === undefined && this.unseen(email)) return { needLegacy: true as const };
      if (legacy !== undefined) this.importLegacy(email, legacy);
      const codeRow = this.codeRow(email);
      if (codeRow && codeRow.lockedUntil > now) {
        return { ok: false as const, reason: "locked" as const, retryAfterMs: codeRow.lockedUntil - now };
      }
      const row = this.limitRow(email);
      const inWindow = row && now - row.windowStart < EMAIL_CODE_WINDOW_MS;
      const sends = inWindow ? row.sends : 0;
      const windowStart = inWindow ? row.windowStart : now;
      if (sends >= EMAIL_CODE_MAX_SENDS) {
        return { ok: false as const, reason: "rate_limited" as const, retryAfterMs: windowStart + EMAIL_CODE_WINDOW_MS - now };
      }
      this.sql.exec(
        `INSERT INTO agent_signup_limits (email, sends, windowStart) VALUES (?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET sends = excluded.sends, windowStart = excluded.windowStart`,
        email, sends + 1, windowStart,
      );
      return { ok: true as const, expiresAt: now + EMAIL_CODE_TTL_MS };
    });
  }

  /// Removes the code and the agent-signup limit of one address.
  deleteEmailState(email: string): void {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM email_codes WHERE email = ?", email);
      this.sql.exec("DELETE FROM agent_signup_limits WHERE email = ?", email);
    });
  }

  // ---- backup and restore (#1197, docs/backups.md, src/backups/) ----

  async backupTo(key: string): Promise<BackupResult> {
    return writeBackup(this.ctx.storage, this.env.BACKUPS, key, this.env.BACKUP_PUBLIC_KEY);
  }

  async restoreFrom(key: string, throwaway: boolean, secretKey?: string): Promise<RestoreResult> {
    return restoreBackup(this.ctx.storage, this.env.BACKUPS, key, throwaway, secretKey);
  }

  async discardRestoreTest(): Promise<boolean> {
    return discardRestoreTest(this.ctx.storage);
  }
}
