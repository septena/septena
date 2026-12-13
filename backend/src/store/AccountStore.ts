import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env.js";
import { discardRestoreTest, restoreBackup, writeBackup, type BackupResult, type RestoreResult } from "../backups/snapshot.js";
import { randomId, sha256Base64Url } from "../util.js";
import type { AccountSummary } from "./TaskStore.js";
import { PlusLinks, type PlusLink, type PlusLinkClaim, type PlusLinkInput, type PlusLinkUse } from "./plusLinks.js";
import { BetaInvites, parseUsage, type BetaAnswer, type BetaCode, type BetaOpen, type BetaCodeInput, type BetaJoinStart, type BetaStory, type BetaStoryInput, type BetaStoryStatus, type BetaTester, type BetaUsage, type PublicQuote } from "./betaInvites.js";
import { defaultAvatar, type StoredAvatar } from "./avatar.js";
import type { AgentSignupLimitRow, EmailCodeRow, LegacyEmailState } from "./IdentityStore.js";
import { NO_REF, SIGNUP_REF_RE, funnelUpdate, type FunnelCount } from "./funnel.js";
import { retentionCandidate } from "./retentionRules.js";

// AccountStore — global Durable Object (SQLite) holding the identity table
// (ADR 0016, issue #168). Maps `provider:subject` (e.g. `apple:<sub>`,
// `email:<normalized>`) to the account's `userId` (`u_…`).
//
// ADR 0074 (#1170) moves identities, email codes and agent-signup limits to
// 64 `IdentityStore` shards. During the move this table is the fallback the
// shards read through, and a mirror of every new identity row. Callers use
// `identityDirectoryFor` (src/store/identityDirectory.ts), never the identity
// methods here directly.
//
// Existing Apple accounts keep their derived `u_` id (`userIdForAppleSub`);
// `/v1/auth/apple` records `apple:<sub>` here on sign-in. Accounts created
// from non-Apple providers get a random `u_` id minted by `newUserId()`.
// Deleting an account wipes all of its rows here (`deleteIdentitiesForUser`).
//
// It also holds what the admin page reads (ADR 0043, src/admin/): the index of
// accounts with a daily summary of counts, and the Plus links.

/// Canonical backend user id shape — shared with the `/v1/admin/*` validators.
export const USER_ID_RE = /^u_[A-Za-z0-9_-]{20,64}$/;

const PROVIDER_RE = /^[a-z][a-z0-9_-]{0,31}$/;

/// Single global instance name for the identity table DO.
export const GLOBAL_ACCOUNT_STORE_NAME = "global";

/// The day-11 mail goes from three days before the trial ends (ADR 0076).
export const LIFECYCLE_ENDING_LEAD_MS = 3 * 86_400_000;
/// The day-14 mail goes within three days after the end, never later: an
/// account whose trial ended long ago gets nothing.
export const LIFECYCLE_ENDED_GRACE_MS = 3 * 86_400_000;

export type IdentityProvider = "apple" | "email" | (string & {});

/// The subject as stored. An id from a sign-in provider (Apple, and any added
/// later) is opaque, so a hash finds the account as well as the id does and
/// the id itself is never kept. An email address stays readable: ADR 0016
/// sends codes and recovery mail to it.
export async function storedSubject(provider: string, subject: string): Promise<string> {
  const p = normalizeProvider(provider);
  const s = normalizeSubject(p, subject);
  return p === "email" ? s : `h_${await sha256Base64Url(`${p}:${s}`)}`;
}

/// One account on the admin page.
export interface AccountIndexRow {
  userId: string;
  createdAt: number;
  refreshedAt: number;
  providers: string[];
  summary: AccountSummary | null;
  plusLinks: { id: string; label: string }[];
}

export interface IdentityRow {
  key: string;
  provider: string;
  subject: string;
  userId: string;
  createdAt: number;
  updatedAt: number;
}

export interface ResolveIdentityResult {
  userId: string;
  created: boolean;
  row: IdentityRow;
}

export type LinkIdentityResult =
  | { ok: true; created: boolean; row: IdentityRow }
  | { ok: false; reason: "already_linked" };

export type UnlinkIdentityResult =
  | { ok: true; remaining: IdentityRow[] }
  | { ok: false; reason: "not_found" | "last_identity" };

/// Email sign-in codes (ADR 0016 decision 2, issue #169).
export const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
export const EMAIL_CODE_WINDOW_MS = 10 * 60 * 1000;
export const EMAIL_CODE_MAX_SENDS = 3;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;

export type IssueEmailCodeResult =
  | { ok: true; expiresAt: number }
  | { ok: false; reason: "locked" | "rate_limited"; retryAfterMs: number };

export type CheckEmailCodeResult =
  | { status: "ok" }
  | { status: "invalid"; attemptsLeft: number }
  | { status: "expired" }
  | { status: "locked" };

/// Mints a random `u_` user id for a new account from a non-Apple provider.
/// 32 random bytes base64url-encoded = 43 chars, matching `USER_ID_RE`.
export function newUserId(): string {
  return `u_${randomId(32)}`;
}

export function normalizeProvider(provider: string): string {
  const normalized = provider.trim().toLowerCase();
  if (!PROVIDER_RE.test(normalized)) {
    throw new Error(`invalid identity provider: ${provider}`);
  }
  return normalized;
}

export function normalizeSubject(provider: string, subject: string): string {
  const trimmed = subject.trim();
  if (!trimmed) throw new Error("empty identity subject");
  return provider === "email" ? trimmed.toLowerCase() : trimmed;
}

/// One tester as the Beta card counts it: no full email, no task text.
/// `mask` (first letter and the domain) tells rows apart; `ref` opens the
/// one-tester view without putting the address in the page.
export interface BetaTesterStats {
  mask: string;
  ref: string;
  codeId: string;
  joinedAt: number;
  grantedAt: number | null;
  usage: BetaUsage | null;
  answer: BetaAnswer | null;
  answeredAt: number | null;
}

/// "a•••@example.com": enough to tell testers apart on the card.
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  return at > 0 ? `${email[0]}•••${email.slice(at)}` : "•••";
}

/// A stable, opaque handle for one tester (FNV-1a of the address).
export function testerRef(email: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < email.length; i++) { h ^= email.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `t${h.toString(36)}`;
}

export function testerStats(t: BetaTester): BetaTesterStats {
  const usage = parseUsage(t.usage);
  return {
    mask: maskEmail(t.email), ref: testerRef(t.email),
    codeId: t.codeId, joinedAt: t.joinedAt, grantedAt: t.grantedUserId ? t.grantedAt : null, usage, answer: t.answer, answeredAt: t.answeredAt,
  };
}

/// Returns the global `AccountStore` stub, or null when the binding is absent
/// (e.g. in unit tests that exercise unrelated routes without binding it).
export function accountStoreFor(env: Env): DurableObjectStub<AccountStore> | null {
  if (!env.ACCOUNT_STORE) return null;
  return env.ACCOUNT_STORE.get(env.ACCOUNT_STORE.idFromName(GLOBAL_ACCOUNT_STORE_NAME));
}

export class AccountStore extends DurableObject<Env> {
  private sql: SqlStorage;
  private links: PlusLinks;
  private beta: BetaInvites;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.links = new PlusLinks(this.sql);
    this.beta = new BetaInvites(this.sql);
    ctx.blockConcurrencyWhile(async () => {
      this.migrate();
      await this.hashSubjects();
    });
  }

  private migrate(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS identities (
        key       TEXT PRIMARY KEY,
        provider  TEXT NOT NULL,
        subject   TEXT NOT NULL,
        userId    TEXT NOT NULL,
        createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_identities_userId ON identities(userId);
      CREATE TABLE IF NOT EXISTS account_index (
        userId      TEXT PRIMARY KEY,
        createdAt   INTEGER NOT NULL,
        refreshedAt INTEGER NOT NULL DEFAULT 0,
        summary     TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_account_index_refreshed ON account_index(refreshedAt, userId);
      CREATE TABLE IF NOT EXISTS store_meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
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
      CREATE TABLE IF NOT EXISTS metric_days (
        day  TEXT PRIMARY KEY,
        data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS lifecycle_due (
        userId      TEXT PRIMARY KEY,
        trialEndsAt INTEGER NOT NULL,
        stage       INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_lifecycle_due ON lifecycle_due(stage, trialEndsAt);
      CREATE TABLE IF NOT EXISTS lifecycle_sent (
        day  TEXT NOT NULL,
        kind TEXT NOT NULL,
        n    INTEGER NOT NULL,
        PRIMARY KEY (day, kind)
      );
      CREATE TABLE IF NOT EXISTS funnel_days (
        day  TEXT NOT NULL,
        ref  TEXT NOT NULL,
        step TEXT NOT NULL,
        n    INTEGER NOT NULL,
        PRIMARY KEY (day, ref, step)
      );
      CREATE TABLE IF NOT EXISTS avatars (
        userId    TEXT PRIMARY KEY,
        data      TEXT NOT NULL,
        updatedAt INTEGER NOT NULL
      );
    `);
    if (this.sql.exec("SELECT 1 FROM store_meta WHERE key = 'accountIndexSyncedV1'").toArray().length === 0) {
      this.ctx.storage.transactionSync(() => {
        this.sql.exec(
          "INSERT OR IGNORE INTO account_index (userId, createdAt) SELECT userId, MIN(createdAt) FROM identities GROUP BY userId",
        );
        this.sql.exec("INSERT OR REPLACE INTO store_meta (key, value) VALUES ('accountIndexSyncedV1', 1)");
      });
    }
    // The funnel (src/store/funnel.ts, #1234): the account's sign-up ref and
    // its step bits. NULL bits: a row from before the funnel.
    const cols = new Set(this.sql.exec<{ name: string }>("PRAGMA table_info(account_index)").toArray().map((r) => r.name));
    if (!cols.has("ref")) this.sql.exec("ALTER TABLE account_index ADD COLUMN ref TEXT");
    if (!cols.has("funnel")) this.sql.exec("ALTER TABLE account_index ADD COLUMN funnel INTEGER");
    this.links.migrate();
    this.beta.migrate();
  }

  /// Rows written before subjects were hashed (2026-11-24 to 25).
  private async hashSubjects(): Promise<void> {
    const raw = this.sql.exec<{ key: string; provider: string; subject: string }>(
      "SELECT key, provider, subject FROM identities WHERE provider != 'email' AND subject NOT LIKE 'h\\_%' ESCAPE '\\'",
    ).toArray();
    for (const r of raw) {
      const subject = await storedSubject(r.provider, r.subject);
      this.sql.exec("UPDATE identities SET key = ?, subject = ? WHERE key = ?", `${r.provider}:${subject}`, subject, r.key);
    }
  }

  private selectByKey(key: string): IdentityRow | null {
    const rows = this.sql.exec(
      "SELECT key, provider, subject, userId, createdAt, updatedAt FROM identities WHERE key = ?",
      key,
    ).toArray();
    if (!rows.length) return null;
    const r = rows[0];
    return {
      key: String(r.key),
      provider: String(r.provider),
      subject: String(r.subject),
      userId: String(r.userId),
      createdAt: Number(r.createdAt),
      updatedAt: Number(r.updatedAt),
    };
  }

  /// Read-only lookup for `provider:subject`.
  async resolveIdentity(provider: string, subject: string): Promise<IdentityRow | null> {
    return this.selectByKey(`${normalizeProvider(provider)}:${await storedSubject(provider, subject)}`);
  }

  /// Resolves `provider:subject` to its `userId`, inserting a row on first
  /// sign-in. Pass `preferredUserId` when an existing deterministic id must be
  /// preserved (Apple's derived `u_` id); omit it for non-Apple providers so a
  /// fresh random `u_` id is minted on creation.
  async resolveOrCreateIdentity(
    provider: string,
    subject: string,
    preferredUserId?: string,
    now = Date.now(),
  ): Promise<ResolveIdentityResult> {
    const p = normalizeProvider(provider);
    const s = await storedSubject(p, subject);
    const key = `${p}:${s}`;
    if (preferredUserId !== undefined && !USER_ID_RE.test(preferredUserId)) {
      throw new Error("invalid userId");
    }

    return this.ctx.storage.transactionSync(() => {
      const existing = this.selectByKey(key);
      if (existing) {
        this.sql.exec("UPDATE identities SET updatedAt = ? WHERE key = ?", now, key);
        const row: IdentityRow = { ...existing, updatedAt: now };
        return { userId: existing.userId, created: false, row };
      }

      const userId = preferredUserId ?? newUserId();
      this.sql.exec(
        "INSERT INTO identities (key, provider, subject, userId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
        key,
        p,
        s,
        userId,
        now,
        now,
      );
      this.sql.exec("INSERT OR IGNORE INTO account_index (userId, createdAt, funnel) VALUES (?, ?, 0)", userId, now);
      const row: IdentityRow = { key, provider: p, subject: s, userId, createdAt: now, updatedAt: now };
      return { userId, created: true, row };
    });
  }

  /// Attaches `provider:subject` to an existing signed-in `userId` (e.g.
  /// adding an email recovery identity to an Apple account). Refuses if the
  /// identity already belongs to a different account.
  async linkIdentity(provider: string, subject: string, userId: string, now = Date.now()): Promise<LinkIdentityResult> {
    if (!USER_ID_RE.test(userId)) {
      throw new Error("invalid userId");
    }
    const p = normalizeProvider(provider);
    const s = await storedSubject(p, subject);
    const key = `${p}:${s}`;

    return this.ctx.storage.transactionSync(() => {
      const existing = this.selectByKey(key);
      if (existing) {
        if (existing.userId !== userId) {
          return { ok: false as const, reason: "already_linked" as const };
        }
        this.sql.exec("UPDATE identities SET updatedAt = ? WHERE key = ?", now, key);
        return { ok: true as const, created: false, row: { ...existing, updatedAt: now } };
      }

      this.sql.exec(
        "INSERT INTO identities (key, provider, subject, userId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
        key,
        p,
        s,
        userId,
        now,
        now,
      );
      this.sql.exec("INSERT OR IGNORE INTO account_index (userId, createdAt) VALUES (?, ?)", userId, now);
      const row: IdentityRow = { key, provider: p, subject: s, userId, createdAt: now, updatedAt: now };
      return { ok: true as const, created: true, row };
    });
  }

  /// Removes one sign-in identity from `userId` (ADR 0047 decision 6, #643).
  /// Refuses to remove the account's last sign-in method.
  unlinkIdentity(userId: string, key: string): UnlinkIdentityResult {
    if (!USER_ID_RE.test(userId)) {
      throw new Error("invalid userId");
    }
    return this.ctx.storage.transactionSync(() => {
      const rows = this.listIdentitiesForUser(userId);
      const target = rows.find((r) => r.key === key);
      if (!target) return { ok: false as const, reason: "not_found" as const };
      if (rows.length <= 1) return { ok: false as const, reason: "last_identity" as const };
      this.sql.exec("DELETE FROM identities WHERE key = ? AND userId = ?", key, userId);
      if (target.provider === "email") {
        this.sql.exec("DELETE FROM email_codes WHERE email = ?", target.subject);
        this.sql.exec("DELETE FROM agent_signup_limits WHERE email = ?", target.subject);
      }
      return { ok: true as const, remaining: rows.filter((r) => r.key !== key) };
    });
  }

  /// Stores a new sign-in code for `email` (ADR 0016, issue #169), replacing
  /// any earlier one. Refuses while the address is locked after too many wrong
  /// codes, or when it has had `EMAIL_CODE_MAX_SENDS` codes in this window.
  issueEmailCode(email: string, codeHash: string, now = Date.now()): IssueEmailCodeResult {
    const e = normalizeSubject("email", email);
    return this.ctx.storage.transactionSync(() => {
      const row = this.sql.exec<{ sends: number; windowStart: number; lockedUntil: number }>(
        "SELECT sends, windowStart, lockedUntil FROM email_codes WHERE email = ?", e,
      ).toArray()[0];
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
        e, codeHash, now + EMAIL_CODE_TTL_MS, sends + 1, windowStart,
      );
      return { ok: true as const, expiresAt: now + EMAIL_CODE_TTL_MS };
    });
  }

  /// Checks a code. A right code is spent at once. Five wrong codes lock the
  /// address until the send window ends, and a new code does not unlock it.
  checkEmailCode(email: string, codeHash: string, now = Date.now()): CheckEmailCodeResult {
    const e = normalizeSubject("email", email);
    return this.ctx.storage.transactionSync(() => {
      const row = this.sql.exec<{ codeHash: string; expiresAt: number; attempts: number; windowStart: number; lockedUntil: number }>(
        "SELECT codeHash, expiresAt, attempts, windowStart, lockedUntil FROM email_codes WHERE email = ?", e,
      ).toArray()[0];
      if (!row) return { status: "expired" as const };
      if (row.lockedUntil > now) return { status: "locked" as const };
      if (row.expiresAt <= now || row.codeHash === "") return { status: "expired" as const };
      if (row.codeHash === codeHash) {
        // Keep the row for its send count; blank the code so it cannot be used twice.
        this.sql.exec("UPDATE email_codes SET codeHash = '', attempts = 0 WHERE email = ?", e);
        return { status: "ok" as const };
      }
      const attempts = row.attempts + 1;
      if (attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
        const lockedUntil = Math.max(row.windowStart + EMAIL_CODE_WINDOW_MS, now + EMAIL_CODE_TTL_MS);
        this.sql.exec("UPDATE email_codes SET codeHash = '', attempts = ?, lockedUntil = ? WHERE email = ?", attempts, lockedUntil, e);
        return { status: "locked" as const };
      }
      this.sql.exec("UPDATE email_codes SET attempts = ? WHERE email = ?", attempts, e);
      return { status: "invalid" as const, attemptsLeft: EMAIL_CODE_MAX_ATTEMPTS - attempts };
    });
  }

  /// Per-address rate limit for headless agent signup emails (ADR 0056).
  /// Shares the 3-per-10-minute window and respects locks on `email_codes`
  /// without disturbing any in-flight 6-digit sign-in code.
  noteAgentSignupSend(email: string, now = Date.now()): IssueEmailCodeResult {
    const e = normalizeSubject("email", email);
    return this.ctx.storage.transactionSync(() => {
      const codeRow = this.sql.exec<{ lockedUntil: number }>(
        "SELECT lockedUntil FROM email_codes WHERE email = ?", e,
      ).toArray()[0];
      if (codeRow && codeRow.lockedUntil > now) {
        return { ok: false as const, reason: "locked" as const, retryAfterMs: codeRow.lockedUntil - now };
      }
      const row = this.sql.exec<{ sends: number; windowStart: number }>(
        "SELECT sends, windowStart FROM agent_signup_limits WHERE email = ?", e,
      ).toArray()[0];
      const inWindow = row && now - row.windowStart < EMAIL_CODE_WINDOW_MS;
      const sends = inWindow ? row.sends : 0;
      const windowStart = inWindow ? row.windowStart : now;
      if (sends >= EMAIL_CODE_MAX_SENDS) {
        return { ok: false as const, reason: "rate_limited" as const, retryAfterMs: windowStart + EMAIL_CODE_WINDOW_MS - now };
      }
      this.sql.exec(
        `INSERT INTO agent_signup_limits (email, sends, windowStart) VALUES (?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET sends = excluded.sends, windowStart = excluded.windowStart`,
        e, sends + 1, windowStart,
      );
      return { ok: true as const, expiresAt: now + EMAIL_CODE_TTL_MS };
    });
  }

  // ---- the move to IdentityStore shards (ADR 0074 §5, #1170) ----
  // src/store/identityDirectory.ts reads the shard first and falls back here.
  // New identity rows are mirrored here until the fallback is removed, so a
  // rollback to the code before the shards finds every account.

  /// The email code and agent-signup limit rows of one address, as stored.
  emailState(email: string): LegacyEmailState {
    const e = normalizeSubject("email", email);
    const code = this.sql.exec<EmailCodeRow>(
      "SELECT email, codeHash, expiresAt, attempts, sends, windowStart, lockedUntil FROM email_codes WHERE email = ?", e,
    ).toArray()[0] ?? null;
    const limit = this.sql.exec<AgentSignupLimitRow>(
      "SELECT email, sends, windowStart FROM agent_signup_limits WHERE email = ?", e,
    ).toArray()[0] ?? null;
    return { code: code && { ...code }, limit: limit && { ...limit } };
  }

  /// Writes a copy of a row the shard holds, with its account index entry.
  /// An existing row wins. `ok` is false when the key here names another user.
  mirrorIdentity(row: IdentityRow): { ok: boolean; userId: string } {
    if (!USER_ID_RE.test(row.userId)) throw new Error("invalid userId");
    return this.ctx.storage.transactionSync(() => {
      const existing = this.selectByKey(row.key);
      if (existing) return { ok: existing.userId === row.userId, userId: existing.userId };
      this.sql.exec(
        "INSERT INTO identities (key, provider, subject, userId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
        row.key, row.provider, row.subject, row.userId, row.createdAt, row.updatedAt,
      );
      this.sql.exec("INSERT OR IGNORE INTO account_index (userId, createdAt, funnel) VALUES (?, ?, 0)", row.userId, row.createdAt);
      return { ok: true, userId: row.userId };
    });
  }

  /// Removes one identity of `userId` with its email state, without the
  /// last-method check (the caller made it over every store).
  forgetIdentity(userId: string, key: string): number {
    return this.ctx.storage.transactionSync(() => {
      const target = this.selectByKey(key);
      if (!target || target.userId !== userId) return 0;
      this.sql.exec("DELETE FROM identities WHERE key = ? AND userId = ?", key, userId);
      if (target.provider === "email") {
        this.sql.exec("DELETE FROM email_codes WHERE email = ?", target.subject);
        this.sql.exec("DELETE FROM agent_signup_limits WHERE email = ?", target.subject);
      }
      return 1;
    });
  }

  /// Removes the email state of one address (an identity row the shard held).
  forgetEmailState(email: string): void {
    const e = normalizeSubject("email", email);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM email_codes WHERE email = ?", e);
      this.sql.exec("DELETE FROM agent_signup_limits WHERE email = ?", e);
    });
  }

  /// Identity rows in key order, for the backfill.
  listIdentityRows(afterKey = "", limit = 200): IdentityRow[] {
    const capped = Math.max(1, Math.min(1000, Math.floor(limit)));
    return this.sql.exec(
      "SELECT key, provider, subject, userId, createdAt, updatedAt FROM identities WHERE key > ? ORDER BY key ASC LIMIT ?",
      afterKey, capped,
    ).toArray().map((r) => ({
      key: String(r.key),
      provider: String(r.provider),
      subject: String(r.subject),
      userId: String(r.userId),
      createdAt: Number(r.createdAt),
      updatedAt: Number(r.updatedAt),
    }));
  }

  /// Addresses with a code or an agent-signup limit row, in order, for the backfill.
  listEmailStateAddresses(afterEmail = "", limit = 200): string[] {
    const capped = Math.max(1, Math.min(1000, Math.floor(limit)));
    return this.sql.exec<{ email: string }>(
      "SELECT email FROM email_codes WHERE email > ? UNION SELECT email FROM agent_signup_limits WHERE email > ? ORDER BY 1 LIMIT ?",
      afterEmail, afterEmail, capped,
    ).toArray().map((r) => String(r.email));
  }

  /// All identities currently mapped to `userId`.
  listIdentitiesForUser(userId: string): IdentityRow[] {
    return this.sql.exec(
      "SELECT key, provider, subject, userId, createdAt, updatedAt FROM identities WHERE userId = ? ORDER BY createdAt ASC, key ASC",
      userId,
    ).toArray().map((r) => ({
      key: String(r.key),
      provider: String(r.provider),
      subject: String(r.subject),
      userId: String(r.userId),
      createdAt: Number(r.createdAt),
      updatedAt: Number(r.updatedAt),
    }));
  }

  /// Removes everything this store holds about `userId` (called by `DELETE
  /// /v1/account`). Returns how many identity rows went.
  deleteIdentitiesForUser(userId: string): number {
    return this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM account_index WHERE userId = ?", userId);
      this.sql.exec("DELETE FROM lifecycle_due WHERE userId = ?", userId);
      this.sql.exec("DELETE FROM avatars WHERE userId = ?", userId);
      this.links.forgetUser(userId);
      this.beta.forgetUser(userId);
      this.sql.exec(
        "DELETE FROM email_codes WHERE email IN (SELECT subject FROM identities WHERE userId = ? AND provider = 'email')",
        userId,
      );
      return this.sql.exec("DELETE FROM identities WHERE userId = ?", userId).rowsWritten;
    });
  }

  // ---- the avatar (#857, legacy fallback for ADR 0074 §3 / #1171) ----

  /// Legacy stored avatar row for `userId`, or null when none was written here.
  getStoredAvatar(userId: string): StoredAvatar | null {
    const row = this.sql.exec<{ data: string }>("SELECT data FROM avatars WHERE userId = ?", userId).toArray()[0];
    return row ? (JSON.parse(row.data) as StoredAvatar) : null;
  }

  /// The account's avatar, or the default one when it never set one.
  getAvatar(userId: string): StoredAvatar {
    return this.getStoredAvatar(userId) ?? defaultAvatar();
  }

  /// Lists legacy avatar rows in userId order for backfill (#1171).
  listAvatarRows(afterUserId = "", limit = 500): { userId: string; avatar: StoredAvatar }[] {
    const capped = Math.max(1, Math.min(1000, Math.floor(limit)));
    return this.sql.exec<{ userId: string; data: string }>(
      "SELECT userId, data FROM avatars WHERE userId > ? ORDER BY userId ASC LIMIT ?",
      afterUserId,
      capped,
    ).toArray().map((r) => ({ userId: String(r.userId), avatar: JSON.parse(r.data) as StoredAvatar }));
  }

  /// Removes a legacy avatar row after migration (#1171).
  deleteAvatarRow(userId: string): void {
    this.sql.exec("DELETE FROM avatars WHERE userId = ?", userId);
  }

  /// Writes the avatar unless a newer one is stored (an edit made offline
  /// that arrives late). `replacedPhotoKey` is the photo the write let go,
  /// for the caller to delete from R2; it is never the photo now in use.
  setAvatar(userId: string, next: StoredAvatar): { avatar: StoredAvatar; applied: boolean; replacedPhotoKey: string | null } {
    if (!USER_ID_RE.test(userId)) throw new Error("invalid userId");
    return this.ctx.storage.transactionSync(() => {
      const current = this.getAvatar(userId);
      if (next.updatedAt < current.updatedAt) {
        // A photo that lost the race is not in use either.
        const lost = next.photoKey && next.photoKey !== current.photoKey ? next.photoKey : null;
        return { avatar: current, applied: false, replacedPhotoKey: lost };
      }
      this.sql.exec(
        "INSERT INTO avatars (userId, data, updatedAt) VALUES (?, ?, ?) ON CONFLICT(userId) DO UPDATE SET data = excluded.data, updatedAt = excluded.updatedAt",
        userId, JSON.stringify(next), next.updatedAt,
      );
      const replaced = current.photoKey && current.photoKey !== next.photoKey ? current.photoKey : null;
      return { avatar: next, applied: true, replacedPhotoKey: replaced };
    });
  }

  // ---- account index (ADR 0043, src/admin/accounts.ts) ----

  /// True until the accounts from before the identity table are in the index.
  needsSeed(): boolean {
    return this.sql.exec("SELECT 1 FROM store_meta WHERE key = 'accountsSeeded'").toArray().length === 0;
  }

  seedAccounts(userIds: string[], now = Date.now()): void {
    this.ctx.storage.transactionSync(() => {
      for (const id of userIds) {
        if (USER_ID_RE.test(id)) this.sql.exec("INSERT OR IGNORE INTO account_index (userId, createdAt) VALUES (?, ?)", id, now);
      }
      this.sql.exec("INSERT OR REPLACE INTO store_meta (key, value) VALUES ('accountsSeeded', ?)", now);
    });
  }

  accountCount(): number {
    return this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM account_index").one().n;
  }

  /// The accounts whose summary is older than `before`, oldest first.
  accountsToRefresh(before: number, limit: number): string[] {
    return this.sql.exec<{ userId: string }>(
      "SELECT userId FROM account_index WHERE refreshedAt < ? ORDER BY refreshedAt, userId LIMIT ?", before, limit,
    ).toArray().map((r) => r.userId);
  }

  /// An update only: an account deleted while its summary was on the way stays
  /// deleted. A null summary is an empty store; without an identity it is not
  /// an account (any more).
  /// `excluded`: accounts left out of the admin counts (mz's own); their
  /// funnel steps are marked, never counted.
  saveSummaries(rows: { userId: string; summary: AccountSummary | null }[], now = Date.now(), excluded: string[] = []): void {
    const skip = new Set(excluded);
    this.ctx.storage.transactionSync(() => {
      for (const { userId, summary } of rows) {
        this.sql.exec(
          "UPDATE account_index SET summary = ?, refreshedAt = ? WHERE userId = ?",
          summary === null ? null : JSON.stringify(summary), now, userId,
        );
        if (summary === null) {
          this.sql.exec("DELETE FROM account_index WHERE userId = ? AND userId NOT IN (SELECT userId FROM identities)", userId);
          this.sql.exec("DELETE FROM lifecycle_due WHERE userId = ?", userId);
        }
        const trialEndsAt = summary?.entitlements.find((e) => e.source === "trial")?.expiresAt ?? null;
        if (trialEndsAt !== null) this.scheduleLifecycle(userId, trialEndsAt, now);
        this.countFunnel(userId, summary, now, !skip.has(userId));
      }
    });
  }

  // ---- the funnel past the click (ADR 0076 decision 7, src/store/funnel.ts) ----

  /// Keeps the ref the account signed up from. The first value wins: a later
  /// ref never replaces it. False when the ref is malformed, the account is
  /// not in the index or it has a ref already.
  setSignupRef(userId: string, ref: string): boolean {
    if (!USER_ID_RE.test(userId) || !SIGNUP_REF_RE.test(ref)) return false;
    return this.sql.exec("UPDATE account_index SET ref = ? WHERE userId = ? AND ref IS NULL", ref, userId).rowsWritten > 0;
  }

  /// Counts the funnel steps the account reached since the last sweep.
  private countFunnel(userId: string, summary: AccountSummary | null, now: number, counted: boolean): void {
    const row = this.sql.exec<{ createdAt: number; ref: string | null; funnel: number | null }>(
      "SELECT createdAt, ref, funnel FROM account_index WHERE userId = ?", userId,
    ).toArray()[0];
    if (!row) return;
    const next = funnelUpdate({ createdAt: row.createdAt, bits: row.funnel }, summary, now, counted);
    if (next.bits !== row.funnel) this.sql.exec("UPDATE account_index SET funnel = ? WHERE userId = ?", next.bits, userId);
    for (const c of next.counts) {
      this.sql.exec(
        "INSERT INTO funnel_days (day, ref, step, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, ref, step) DO UPDATE SET n = n + 1",
        c.day, row.ref ?? NO_REF, c.step,
      );
    }
  }

  /// Funnel counts per day, ref and step, on and after `since`, oldest first.
  funnelCounts(since: string): FunnelCount[] {
    return this.sql.exec<{ day: string; ref: string; step: string; n: number }>(
      "SELECT day, ref, step, n FROM funnel_days WHERE day >= ? ORDER BY day, ref, step", since,
    ).toArray().map((r) => ({ ...r }));
  }

  // ---- lifecycle mails (ADR 0076 decision 6, src/api/lifecycleMails.ts) ----
  // A schedule only: which accounts to open when. The sent-at stamps live in
  // each account's TaskStore. Stage 0: the day-11 mail is next; 1: the day-14
  // mail is next; 2: done.

  /// Puts the account's trial end in the schedule. The summary sweep calls it
  /// for every account with a trial, so a moved end follows within a day. A
  /// new row whose day-14 window has passed starts done, so old accounts get
  /// nothing.
  scheduleLifecycle(userId: string, trialEndsAt: number, now = Date.now()): void {
    const stage = trialEndsAt + LIFECYCLE_ENDED_GRACE_MS <= now ? 2 : trialEndsAt <= now ? 1 : 0;
    this.sql.exec(
      `INSERT INTO lifecycle_due (userId, trialEndsAt, stage) VALUES (?, ?, ?)
       ON CONFLICT(userId) DO UPDATE SET trialEndsAt = excluded.trialEndsAt WHERE lifecycle_due.stage < 2`,
      userId, trialEndsAt, stage,
    );
  }

  /// Sets the account's trial end and starts its schedule again at stage 0.
  /// Only the admin test hook calls it (`moveTrialForTest`): the sent-at
  /// stamps in the TaskStore still keep each mail to once.
  resetLifecycle(userId: string, trialEndsAt: number): void {
    this.sql.exec(
      `INSERT INTO lifecycle_due (userId, trialEndsAt, stage) VALUES (?, ?, 0)
       ON CONFLICT(userId) DO UPDATE SET trialEndsAt = excluded.trialEndsAt, stage = 0`,
      userId, trialEndsAt,
    );
  }

  /// The accounts with a trial mail due: the day-11 mail from three days
  /// before the end, the day-14 mail from the end. Soonest end first.
  lifecycleDue(now: number, limit: number): { userId: string; trialEndsAt: number; stage: number }[] {
    return this.sql.exec<{ userId: string; trialEndsAt: number; stage: number }>(
      `SELECT userId, trialEndsAt, stage FROM lifecycle_due
       WHERE (stage = 0 AND trialEndsAt <= ?) OR (stage = 1 AND trialEndsAt <= ?)
       ORDER BY trialEndsAt, userId LIMIT ?`,
      now + LIFECYCLE_ENDING_LEAD_MS, now, limit,
    ).toArray().map((r) => ({ ...r }));
  }

  /// Moves the account on in the schedule; never back. `trialEndsAt` corrects
  /// a stale end the account itself reported.
  advanceLifecycle(userId: string, stage: number, trialEndsAt?: number): void {
    this.sql.exec("UPDATE lifecycle_due SET stage = MAX(stage, ?) WHERE userId = ?", stage, userId);
    if (trialEndsAt !== undefined) this.sql.exec("UPDATE lifecycle_due SET trialEndsAt = ? WHERE userId = ?", trialEndsAt, userId);
  }

  lifecycleStage(userId: string): { trialEndsAt: number; stage: number } | null {
    const r = this.sql.exec<{ trialEndsAt: number; stage: number }>("SELECT trialEndsAt, stage FROM lifecycle_due WHERE userId = ?", userId).toArray()[0];
    return r ? { trialEndsAt: r.trialEndsAt, stage: r.stage } : null;
  }

  /// One sent mail on the admin count of its UTC day (`YYYY-MM-DD`).
  countLifecycleMail(day: string, kind: string): void {
    this.sql.exec("INSERT INTO lifecycle_sent (day, kind, n) VALUES (?, ?, 1) ON CONFLICT(day, kind) DO UPDATE SET n = n + 1", day, kind);
  }

  /// Sent mails per day and kind, on and after `since`, oldest first.
  lifecycleCounts(since: string): { day: string; kind: string; n: number }[] {
    return this.sql.exec<{ day: string; kind: string; n: number }>(
      "SELECT day, kind, n FROM lifecycle_sent WHERE day >= ? ORDER BY day, kind", since,
    ).toArray().map((r) => ({ ...r }));
  }

  /// The accounts that may need a retention warning or deletion (#263), from
  /// the index summaries. The sweep decides again on fresh data. Oldest
  /// account first.
  retentionCandidates(now: number, limit: number): { userId: string; createdAt: number }[] {
    const out: { userId: string; createdAt: number }[] = [];
    for (const r of this.sql.exec<{ userId: string; createdAt: number; summary: string | null }>(
      "SELECT userId, createdAt, summary FROM account_index WHERE summary IS NOT NULL ORDER BY createdAt, userId",
    )) {
      if (out.length >= limit) break;
      if (retentionCandidate(r.createdAt, JSON.parse(r.summary!) as AccountSummary, now)) out.push({ userId: r.userId, createdAt: r.createdAt });
    }
    return out;
  }

  createdAtOf(userId: string): number | null {
    return this.sql.exec<{ createdAt: number }>("SELECT createdAt FROM account_index WHERE userId = ?", userId).toArray()[0]?.createdAt ?? null;
  }

  hasAccount(userId: string): boolean {
    return this.sql.exec("SELECT 1 FROM account_index WHERE userId = ?", userId).toArray().length > 0;
  }

  listAccounts(): AccountIndexRow[] {
    const providers = new Map<string, Set<string>>();
    for (const r of this.sql.exec<{ userId: string; provider: string }>("SELECT userId, provider FROM identities ORDER BY createdAt").toArray()) {
      providers.set(r.userId, (providers.get(r.userId) ?? new Set()).add(r.provider));
    }
    const labels = new Map(this.links.list().map((l) => [l.id, l.label]));
    const links = new Map<string, { id: string; label: string }[]>();
    for (const u of this.links.uses()) {
      if (u.revokedAt !== null) continue;
      links.set(u.userId, [...(links.get(u.userId) ?? []), { id: u.linkId, label: labels.get(u.linkId) ?? u.linkId }]);
    }
    return this.sql.exec<{ userId: string; createdAt: number; refreshedAt: number; summary: string | null }>(
      "SELECT userId, createdAt, refreshedAt, summary FROM account_index ORDER BY createdAt DESC, userId",
    ).toArray().map((r) => {
      const summary = r.summary === null ? null : JSON.parse(r.summary) as AccountSummary;
      return {
        userId: r.userId,
        createdAt: summary?.firstSeen ? Math.min(r.createdAt, summary.firstSeen) : r.createdAt,
        refreshedAt: r.refreshedAt,
        providers: [...(providers.get(r.userId) ?? [])],
        summary,
        plusLinks: links.get(r.userId) ?? [],
      };
    });
  }

  // ---- daily metrics (ADR 0048, src/admin/metrics.ts) ----

  /// One row per UTC day (`YYYY-MM-DD`), counts only. The hourly cron
  /// rewrites today's row, so a day keeps its last count.
  saveMetricDay(day: string, data: Record<string, number>): void {
    this.sql.exec("INSERT OR REPLACE INTO metric_days (day, data) VALUES (?, ?)", day, JSON.stringify(data));
  }

  /// The days on and after `since`, oldest first.
  listMetricDays(since: string): { day: string; data: Record<string, number> }[] {
    return this.sql.exec<{ day: string; data: string }>("SELECT day, data FROM metric_days WHERE day >= ? ORDER BY day", since)
      .toArray().map((r) => ({ day: r.day, data: JSON.parse(r.data) as Record<string, number> }));
  }

  // ---- Plus links (src/store/plusLinks.ts) ----

  createPlusLink(tokenHash: string, input: PlusLinkInput, now = Date.now()): PlusLink {
    return this.links.create(tokenHash, input, now);
  }

  listPlusLinks(): { links: PlusLink[]; uses: PlusLinkUse[] } {
    return { links: this.links.list(), uses: this.links.uses() };
  }

  openPlusLink(tokenHash: string): PlusLink | null {
    return this.links.open(tokenHash);
  }

  claimPlusLink(tokenHash: string, userId: string, now = Date.now()): PlusLinkClaim {
    return this.ctx.storage.transactionSync(() => this.links.claim(tokenHash, userId, now));
  }

  plusLinkIsLive(linkId: string, userId: string): boolean {
    return this.links.isLive(linkId, userId);
  }

  closePlusLink(id: string, now = Date.now()): boolean {
    return this.links.close(id, now);
  }

  revokePlusLink(id: string, userId: string | null, now = Date.now()): string[] | null {
    return this.ctx.storage.transactionSync(() => this.links.revoke(id, userId, now));
  }

  // ---- The beta by invite code (src/store/betaInvites.ts, ADR 0064) ----

  createBetaCode(input: BetaCodeInput, now = Date.now()): BetaCode | null {
    return this.beta.createCode(input, now);
  }

  /// The Beta card: codes, counts per code, the launch day and every invited
  /// tester's measured rows without the email (counts are made from them).
  listBetaCodes(): { codes: BetaCode[]; counts: Record<string, { joined: number; granted: number }>; launchAt: number | null; testers: BetaTesterStats[] } {
    return {
      codes: this.beta.listCodes(), counts: Object.fromEntries(this.beta.codeCounts()), launchAt: this.beta.launchAt(),
      testers: this.beta.invited().map(testerStats),
    };
  }

  closeBetaCode(id: string, now = Date.now()): boolean {
    return this.beta.closeCode(id, now);
  }

  betaStartJoin(email: string, code: string, now = Date.now()): BetaJoinStart {
    return this.beta.startJoin(email, code, now);
  }

  betaFinishJoin(email: string, codeId: string, ascState: "invited" | "failed", ascTesterId: string | null, platform: "apple" | "android" = "apple", now = Date.now()): BetaTester {
    return this.ctx.storage.transactionSync(() => this.beta.finishJoin(email, codeId, ascState, ascTesterId, now, platform));
  }

  betaAddPlatform(email: string, platform: "apple" | "android", ascTesterId: string | null): BetaTester | null {
    return this.beta.addPlatform(email, platform, ascTesterId);
  }

  betaTester(email: string): BetaTester | null {
    return this.beta.tester(email);
  }

  /// The tester behind a `ref` from the Beta card's table.
  betaTesterByRef(ref: string): BetaTester | null {
    return this.beta.invited().find((t) => testerRef(t.email) === ref) ?? null;
  }

  betaSetPlanLink(email: string, linkId: string, linkHash: string): void {
    this.beta.setPlanLink(email, linkId, linkHash);
  }

  betaNoteWelcome(email: string, now = Date.now()): void {
    this.beta.noteWelcome(email, now);
  }

  /// A plan link was claimed. When it is a tester's link, notes the account
  /// and answers the launch date (null before launch). Answers undefined for
  /// any other link.
  betaLinkClaimed(linkId: string, userId: string, now = Date.now()): { launchAt: number | null } | undefined {
    const tester = this.beta.testerForLink(linkId);
    if (!tester) return undefined;
    this.beta.noteGranted(tester.email, userId, now);
    return { launchAt: this.beta.launchAt() };
  }

  betaTakeCheckinsDue(joinedBefore: number, now = Date.now()): BetaTester[] {
    return this.ctx.storage.transactionSync(() => this.beta.takeCheckinsDue(joinedBefore, now));
  }

  /// The beta state of one account, or null when it is not a tester's.
  betaForUser(userId: string): BetaTester | null {
    return this.beta.testerForUser(userId);
  }

  /// False when the account is not a tester's.
  betaDismissCard(userId: string, now = Date.now()): boolean {
    return this.beta.dismissCard(userId, now);
  }

  /// Brings the Today card back (Settings ▸ Beta ▸ Show on Today).
  betaRestoreCard(userId: string): boolean {
    return this.beta.restoreCard(userId);
  }

  /// The Beta page's hand ticks (ADR 0079): item id to ticked.
  betaTicks(userId: string): Record<string, boolean> {
    return this.beta.ticks(userId);
  }

  /// False when the account is in neither beta.
  betaSetTick(userId: string, item: string, ticked: boolean, now = Date.now()): boolean {
    return this.beta.setTick(userId, item, ticked, now);
  }

  betaTakeSeed(userId: string, now = Date.now()): BetaTester | null {
    return this.ctx.storage.transactionSync(() => this.beta.takeSeed(userId, now));
  }

  // ---- the open beta (ADR 0078) ----

  betaOpenForUser(userId: string): BetaOpen | null {
    return this.beta.openForUser(userId);
  }

  /// True when the account may join the open beta: it was made on or after
  /// `since` and before `until` (null: no end, `BETA_OPEN_UNTIL`), it is no
  /// code tester's and it holds no open-beta row yet. The caller also checks
  /// that the account's first run has not finished.
  betaOpenEligible(userId: string, since: number, until: number | null = null): boolean {
    const r = this.sql.exec<{ createdAt: number }>("SELECT createdAt FROM account_index WHERE userId = ?", userId).toArray()[0];
    if (!r || r.createdAt < since) return false;
    if (until !== null && r.createdAt >= until) return false;
    return !this.beta.testerForUser(userId) && !this.beta.openForUser(userId);
  }

  betaOpenTake(userId: string, since: number, now = Date.now(), until: number | null = null): BetaOpen | null {
    return this.ctx.storage.transactionSync(() => (this.betaOpenEligible(userId, since, until) ? this.beta.takeOpen(userId, now) : null));
  }

  betaOpenFinishSeed(userId: string, projectId: string, taskIds: Record<string, string>): void {
    this.beta.finishOpenSeed(userId, projectId, taskIds);
  }

  betaOpenDrop(userId: string): void {
    this.beta.dropOpen(userId);
  }

  betaFinishSeed(email: string, projectId: string, taskIds: Record<string, string>): void {
    this.beta.finishSeed(email, projectId, taskIds);
  }

  /// The tester's day-14 answers, or null.
  betaStory(email: string): BetaStory | null {
    return this.beta.story(email);
  }

  betaDropSeed(email: string): void {
    this.beta.dropSeed(email);
  }

  betaUnseeded(limit = 20): BetaTester[] {
    return this.beta.unseeded(limit);
  }

  betaSaveUsage(email: string, usage: BetaUsage, now = Date.now()): BetaUsage {
    return this.ctx.storage.transactionSync(() => this.beta.saveUsage(email, usage, now));
  }

  betaStaleUsage(before: number, limit = 25): BetaTester[] {
    return this.beta.staleUsage(before, limit);
  }

  betaQuestionsDue(joinedBefore: number): BetaTester[] {
    return this.beta.questionsDue(joinedBefore);
  }

  betaTakeQuestion(email: string, tokenHash: string, now = Date.now()): boolean {
    return this.beta.takeQuestion(email, tokenHash, now);
  }

  betaHasAnswerToken(tokenHash: string): boolean {
    return this.beta.hasAnswerToken(tokenHash);
  }

  betaAnswer(tokenHash: string, answer: BetaAnswer, now = Date.now()): boolean {
    return this.beta.answer(tokenHash, answer, now);
  }

  betaStoriesDue(joinedBefore: number): BetaTester[] {
    return this.beta.storiesDue(joinedBefore);
  }

  betaTakeStory(email: string, tokenHash: string, now = Date.now()): boolean {
    return this.beta.takeStory(email, tokenHash, now);
  }

  /// The tester behind a day-14 link, with their answers so far.
  betaStoryForToken(tokenHash: string): { tester: BetaTester; story: BetaStory | null } | null {
    const tester = this.beta.testerForStoryToken(tokenHash);
    return tester ? { tester, story: this.beta.story(tester.email) } : null;
  }

  /// Null for an unknown token.
  betaSaveStory(tokenHash: string, input: BetaStoryInput, now = Date.now()): BetaStory | null {
    return this.ctx.storage.transactionSync(() => {
      const tester = this.beta.testerForStoryToken(tokenHash);
      if (!tester) return null;
      const u = parseUsage(tester.usage);
      return this.beta.saveStory(tester.email, input, u ? u.activeDays.w1 + u.activeDays.w2 : null, now);
    });
  }

  /// The admin card: every story with a masked address and the day-7 answer.
  betaStories(): (BetaStory & { mask: string; answer: BetaAnswer | null })[] {
    return this.beta.stories().map((s) => ({ ...s, email: "", mask: maskEmail(s.email), answer: this.beta.tester(s.email)?.answer ?? null }));
  }

  betaModerateStory(id: string, change: { shown?: string | null; status?: BetaStoryStatus; featured?: boolean }, now = Date.now()): boolean {
    return this.beta.moderateStory(id, change, now) !== null;
  }

  betaPublicQuotes(): PublicQuote[] {
    return this.beta.publicQuotes();
  }

  betaInvited(): BetaTester[] {
    return this.beta.invited();
  }

  /// Sets the launch date once. False when it was set before. The grants
  /// and mails follow per tester (`betaLaunchGrantsDue`, `betaLaunchMailsDue`).
  betaSetLaunch(at: number): boolean {
    return this.ctx.storage.transactionSync(() => {
      if (this.beta.launchAt() !== null) return false;
      this.beta.setLaunchAt(at);
      return true;
    });
  }

  betaLaunchAt(): number | null {
    return this.beta.launchAt();
  }

  /// The grants that still need the launch end date: the tester and the
  /// account that holds the tester's link (null when no account claimed it
  /// yet; the claim writes the end date itself).
  betaLaunchGrantsDue(limit = 100): { email: string; linkId: string; userId: string | null }[] {
    const uses = new Map(this.links.uses().filter((u) => u.revokedAt === null).map((u) => [u.linkId, u.userId]));
    return this.beta.launchGrantsDue(limit).map((t) => ({ email: t.email, linkId: t.planLinkId!, userId: uses.get(t.planLinkId!) ?? null }));
  }

  betaLaunchMailsDue(limit = 100): BetaTester[] {
    return this.beta.launchMailsDue(limit);
  }

  betaNoteLaunch(email: string, field: "launchGrantAt" | "launchMailAt", now = Date.now()): void {
    this.beta.noteLaunch(email, field, now);
  }

  /// The beta unsubscribe (#1569). False when the address is no tester's.
  betaOptOut(email: string, now = Date.now()): boolean {
    return this.beta.optOut(email, now);
  }

  // ---- backup and restore (#1197, docs/backups.md, src/backups/) ----

  /// Writes this object's tables as JSON to `key` in the backup bucket.
  async backupTo(key: string): Promise<BackupResult> {
    return writeBackup(this.ctx.storage, this.env.BACKUPS, key, this.env.BACKUP_PUBLIC_KEY);
  }

  /// Replaces this object's tables with a backup. `throwaway` marks it as a
  /// restore test target first; only such an object can be discarded.
  /// `secretKey` decrypts the file for this call only; it is never stored.
  async restoreFrom(key: string, throwaway: boolean, secretKey?: string): Promise<RestoreResult> {
    return restoreBackup(this.ctx.storage, this.env.BACKUPS, key, throwaway, secretKey);
  }

  /// Wipes a restore test target. Refuses any other object.
  async discardRestoreTest(): Promise<boolean> {
    return discardRestoreTest(this.ctx.storage);
  }

  /// Every account the daily backup covers: the index and the identity table.
  backupUserIds(): string[] {
    return this.sql.exec<{ userId: string }>(
      "SELECT userId FROM account_index UNION SELECT userId FROM identities ORDER BY 1",
    ).toArray().map((r) => r.userId);
  }
}
