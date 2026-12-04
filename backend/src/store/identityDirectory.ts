import type { Env } from "../env.js";
import { logEvent } from "../util.js";
import {
  USER_ID_RE,
  accountStoreFor,
  newUserId,
  normalizeProvider,
  normalizeSubject,
  storedSubject,
  type AccountStore,
  type CheckEmailCodeResult,
  type IdentityRow,
  type IssueEmailCodeResult,
  type LinkIdentityResult,
  type ResolveIdentityResult,
  type UnlinkIdentityResult,
} from "./AccountStore.js";
import {
  identityShardIndex,
  identityShardName,
  type IdentityStore,
  type LegacyEmailState,
  type NeedsLegacy,
  type ShardIdentity,
} from "./IdentityStore.js";

// The identity path during the move to IdentityStore shards (ADR 0074 §1, §2,
// §5, #1170). Every caller that resolves, links, unlinks or deletes a sign-in
// identity, or issues or checks an email code, goes through this object.
//
// Phase 1 (this code), while the fallback lives:
// - Reads try the shard first and fall back to the global AccountStore.
// - A new identity row goes to its shard, then to the owner's TaskStore key
//   list, then to AccountStore as a mirror. The mirror keeps a rollback to the
//   code before the shards working, and keeps the admin account index whole.
// - Email codes and agent-signup limits live in the shard only. The first time
//   a shard sees an address, it imports the address's rows from AccountStore.
// - Unlink and account delete remove from the shards and from AccountStore.
//
// Without the IDENTITY_STORE binding (or without TASK_STORE, which holds the
// key lists) every call goes to AccountStore as before the shards.
//
// The backfill (`backfillIdentityShards`, scripts/identity-backfill.mjs)
// copies the rows written before the shards. A later phase removes the
// fallback and the mirror.

type AccountStub = DurableObjectStub<AccountStore>;
type ShardStub = DurableObjectStub<IdentityStore>;

/// The stub of shard `n`. Synchronous on purpose: an async function that
/// returns a stub makes `await` probe the stub for `then`.
export function identityShardAt(env: Env, n: number): ShardStub {
  const ns = env.IDENTITY_STORE!;
  return ns.get(ns.idFromName(identityShardName(n)));
}

function taskStoreFor(env: Env, userId: string) {
  return env.TASK_STORE.get(env.TASK_STORE.idFromName(userId));
}

async function storedKey(provider: string, subject: string): Promise<{ key: string; provider: string; subject: string }> {
  const p = normalizeProvider(provider);
  const s = await storedSubject(p, subject);
  return { key: `${p}:${s}`, provider: p, subject: s };
}

function isNeedsLegacy<T>(r: T | NeedsLegacy): r is NeedsLegacy {
  return typeof r === "object" && r !== null && (r as NeedsLegacy).needLegacy === true;
}

function byCreated(a: IdentityRow, b: IdentityRow): number {
  return a.createdAt - b.createdAt || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

/// The identity methods AccountStore had, over the shards and the fallback.
export interface IdentityDirectory {
  readonly sharded: boolean;
  resolveIdentity(provider: string, subject: string): Promise<IdentityRow | null>;
  resolveOrCreateIdentity(provider: string, subject: string, preferredUserId?: string, now?: number): Promise<ResolveIdentityResult>;
  linkIdentity(provider: string, subject: string, userId: string, now?: number): Promise<LinkIdentityResult>;
  unlinkIdentity(userId: string, key: string): Promise<UnlinkIdentityResult>;
  listIdentitiesForUser(userId: string): Promise<IdentityRow[]>;
  deleteIdentitiesForUser(userId: string): Promise<number>;
  issueEmailCode(email: string, codeHash: string, now?: number): Promise<IssueEmailCodeResult>;
  checkEmailCode(email: string, codeHash: string, now?: number): Promise<CheckEmailCodeResult>;
  noteAgentSignupSend(email: string, now?: number): Promise<IssueEmailCodeResult>;
}

/// Null when ACCOUNT_STORE is unbound, as `accountStoreFor` is: the callers
/// keep their behavior for a server without the identity table.
export function identityDirectoryFor(env: Env): IdentityDirectory | null {
  const accounts = accountStoreFor(env);
  if (!accounts) return null;
  if (!env.IDENTITY_STORE || !env.TASK_STORE) return legacyDirectory(accounts);
  return shardedDirectory(env, accounts);
}

/// AccountStore alone: the code path before the shards.
function legacyDirectory(accounts: AccountStub): IdentityDirectory {
  return {
    sharded: false,
    resolveIdentity: (p, s) => accounts.resolveIdentity(p, s),
    resolveOrCreateIdentity: (p, s, preferred, now) => accounts.resolveOrCreateIdentity(p, s, preferred, now),
    linkIdentity: (p, s, userId, now) => accounts.linkIdentity(p, s, userId, now),
    unlinkIdentity: (userId, key) => accounts.unlinkIdentity(userId, key),
    listIdentitiesForUser: (userId) => accounts.listIdentitiesForUser(userId),
    deleteIdentitiesForUser: (userId) => accounts.deleteIdentitiesForUser(userId),
    issueEmailCode: (e, h, now) => accounts.issueEmailCode(e, h, now),
    checkEmailCode: (e, h, now) => accounts.checkEmailCode(e, h, now),
    noteAgentSignupSend: (e, now) => accounts.noteAgentSignupSend(e, now),
  };
}

function shardedDirectory(env: Env, accounts: AccountStub): IdentityDirectory {
  /// Writes the owner's key list and the AccountStore mirror, then marks the
  /// shard row settled. Each step repeats safely; a failure leaves the row
  /// unsettled and the next sign-in with it writes them again.
  async function settle(shard: ShardStub, found: ShardIdentity): Promise<void> {
    if (found.settled) return;
    const { row } = found;
    await taskStoreFor(env, row.userId).recordIdentityKey(row.key, row.createdAt);
    const mirrored = await accounts.mirrorIdentity(row);
    if (!mirrored.ok) logEvent("identity_mirror_conflict", { provider: row.provider });
    await shard.markSettled(row.key);
  }

  async function shardRowsForUser(userId: string): Promise<IdentityRow[]> {
    const keys = await taskStoreFor(env, userId).listIdentityKeys();
    const rows = await Promise.all(keys.map(async (key) => identityShardAt(env, await identityShardIndex(key)).getIdentity(key)));
    return rows.filter((r): r is ShardIdentity => r !== null && r.row.userId === userId).map((r) => r.row);
  }

  async function listIdentitiesForUser(userId: string): Promise<IdentityRow[]> {
    const [sharded, legacy] = await Promise.all([shardRowsForUser(userId), accounts.listIdentitiesForUser(userId)]);
    const merged = new Map<string, IdentityRow>();
    for (const r of legacy) merged.set(r.key, r);
    // The shard wins for a key both stores hold.
    for (const r of sharded) merged.set(r.key, r);
    return [...merged.values()].sort(byCreated);
  }

  /// Removes one identity row from its shard and from AccountStore, with the
  /// email state of an email identity.
  async function removeIdentity(row: IdentityRow): Promise<void> {
    await identityShardAt(env, await identityShardIndex(row.key)).deleteIdentity(row.key, row.userId);
    await accounts.forgetIdentity(row.userId, row.key);
    if (row.provider === "email") {
      await identityShardAt(env, await identityShardIndex(row.subject)).deleteEmailState(row.subject);
      await accounts.forgetEmailState(row.subject);
    }
  }

  /// Runs an email-state call on the shard, handing in the AccountStore rows
  /// the first time the shard sees the address.
  async function withLegacy<T>(email: string, call: (shard: ShardStub, legacy?: LegacyEmailState | null) => Promise<T | NeedsLegacy>): Promise<T> {
    const shard = identityShardAt(env, await identityShardIndex(email));
    const first = await call(shard);
    if (!isNeedsLegacy(first)) return first;
    const legacy = await accounts.emailState(email);
    const second = await call(shard, legacy);
    if (isNeedsLegacy(second)) throw new Error("identity shard asked for legacy state twice");
    return second;
  }

  return {
    sharded: true,

    async resolveIdentity(provider, subject) {
      const k = await storedKey(provider, subject);
      const found = await identityShardAt(env, await identityShardIndex(k.key)).getIdentity(k.key);
      if (found) return found.row;
      return accounts.resolveIdentity(provider, subject);
    },

    async resolveOrCreateIdentity(provider, subject, preferredUserId, now = Date.now()) {
      if (preferredUserId !== undefined && !USER_ID_RE.test(preferredUserId)) throw new Error("invalid userId");
      const k = await storedKey(provider, subject);
      const shard = identityShardAt(env, await identityShardIndex(k.key));
      const touched = await shard.touchIdentity(k.key, now);
      if (touched) {
        await settle(shard, touched);
        return { userId: touched.row.userId, created: false, row: touched.row };
      }
      // Fallback: a row written before the shards.
      const legacy = await accounts.resolveIdentity(provider, subject);
      if (legacy) return { userId: legacy.userId, created: false, row: legacy };
      const made = await shard.createIdentity(k.key, k.provider, k.subject, preferredUserId ?? newUserId(), now);
      await settle(shard, made);
      return { userId: made.row.userId, created: made.created, row: made.row };
    },

    async linkIdentity(provider, subject, userId, now = Date.now()) {
      if (!USER_ID_RE.test(userId)) throw new Error("invalid userId");
      const k = await storedKey(provider, subject);
      const shard = identityShardAt(env, await identityShardIndex(k.key));
      if (!(await shard.getIdentity(k.key))) {
        const legacy = await accounts.resolveIdentity(provider, subject);
        if (legacy) {
          return legacy.userId === userId
            ? { ok: true as const, created: false, row: legacy }
            : { ok: false as const, reason: "already_linked" as const };
        }
      }
      const res = await shard.linkIdentity(k.key, k.provider, k.subject, userId, now);
      if (!res.ok) return { ok: false as const, reason: res.reason };
      await settle(shard, { row: res.row, settled: res.settled ?? true });
      return { ok: true as const, created: res.created, row: res.row };
    },

    async unlinkIdentity(userId, key) {
      if (!USER_ID_RE.test(userId)) throw new Error("invalid userId");
      const rows = await listIdentitiesForUser(userId);
      const target = rows.find((r) => r.key === key);
      if (!target) return { ok: false as const, reason: "not_found" as const };
      if (rows.length <= 1) return { ok: false as const, reason: "last_identity" as const };
      await removeIdentity(target);
      await taskStoreFor(env, userId).forgetIdentityKey(key);
      return { ok: true as const, remaining: rows.filter((r) => r.key !== key) };
    },

    listIdentitiesForUser,

    async deleteIdentitiesForUser(userId) {
      const rows = await listIdentitiesForUser(userId);
      for (const row of rows) {
        await identityShardAt(env, await identityShardIndex(row.key)).deleteIdentity(row.key, row.userId);
        if (row.provider === "email") await identityShardAt(env, await identityShardIndex(row.subject)).deleteEmailState(row.subject);
      }
      const store = taskStoreFor(env, userId);
      for (const key of await store.listIdentityKeys()) await store.forgetIdentityKey(key);
      // The rest of the account: index, avatar, Plus links, beta, legacy rows.
      const legacyCount = await accounts.deleteIdentitiesForUser(userId);
      return Math.max(rows.length, legacyCount);
    },

    async issueEmailCode(email, codeHash, now = Date.now()) {
      const e = normalizeSubject("email", email);
      return withLegacy<IssueEmailCodeResult>(e, async (shard, legacy) => (await shard.issueEmailCode(e, codeHash, now, legacy)) as IssueEmailCodeResult | NeedsLegacy);
    },

    async checkEmailCode(email, codeHash, now = Date.now()) {
      const e = normalizeSubject("email", email);
      const checked = await identityShardAt(env, await identityShardIndex(e)).checkEmailCode(e, codeHash, now);
      // No row in the shard: a code issued before the shards.
      return checked ?? accounts.checkEmailCode(e, codeHash, now);
    },

    async noteAgentSignupSend(email, now = Date.now()) {
      const e = normalizeSubject("email", email);
      return withLegacy<IssueEmailCodeResult>(e, async (shard, legacy) => (await shard.noteAgentSignupSend(e, now, legacy)) as IssueEmailCodeResult | NeedsLegacy);
    },
  };
}

// ---- the backfill (ADR 0074 §5, scripts/identity-backfill.mjs) ----

export interface IdentityBackfillPage {
  /// Identity rows read from AccountStore in this page.
  identities: number;
  /// Of those, rows the shards did not hold yet.
  imported: number;
  /// Rows a shard holds for another user (the shard row stays; logged).
  conflicts: number;
  /// Addresses whose email state was copied.
  emails: number;
  /// Pass back to get the next page; null when the table is done.
  nextKey: string | null;
  nextEmail: string | null;
}

/// Copies one page of AccountStore rows into the shards. Existing shard rows
/// win, so a run repeats safely and never undoes a newer write. Each copied
/// identity is also recorded in its owner's TaskStore. A row that AccountStore
/// lost while the page ran (an unlink, an account delete) is taken out of the
/// shard again.
export async function backfillIdentityShards(
  env: Env,
  opts: { afterKey?: string; afterEmail?: string; limit?: number } = {},
): Promise<IdentityBackfillPage> {
  const accounts = accountStoreFor(env);
  if (!accounts || !env.IDENTITY_STORE || !env.TASK_STORE) throw new Error("IDENTITY_STORE, TASK_STORE or ACCOUNT_STORE binding missing");
  const limit = Math.max(1, Math.min(500, Math.floor(opts.limit ?? 200)));
  const page: IdentityBackfillPage = { identities: 0, imported: 0, conflicts: 0, emails: 0, nextKey: null, nextEmail: null };

  if (opts.afterEmail === undefined) {
    const rows = await accounts.listIdentityRows(opts.afterKey ?? "", limit);
    for (const row of rows) {
      page.identities += 1;
      const shard = identityShardAt(env, await identityShardIndex(row.key));
      const held = await shard.importIdentity(row);
      if (held.row.userId !== row.userId) {
        page.conflicts += 1;
        logEvent("identity_backfill_conflict", { provider: row.provider });
        continue;
      }
      if (!held.settled) {
        await taskStoreFor(env, row.userId).recordIdentityKey(row.key, row.createdAt);
        await shard.markSettled(row.key);
      }
      if (!held.imported) continue;
      // An unlink or account delete may have run between the read and the copy.
      const still = await accounts.listIdentitiesForUser(row.userId);
      if (!still.some((r) => r.key === row.key)) {
        await shard.deleteIdentity(row.key, row.userId);
        await taskStoreFor(env, row.userId).forgetIdentityKey(row.key);
        continue;
      }
      page.imported += 1;
    }
    if (rows.length === limit) {
      page.nextKey = rows[rows.length - 1].key;
      return page;
    }
  }

  const emails = await accounts.listEmailStateAddresses(opts.afterEmail ?? "", limit);
  for (const email of emails) {
    const legacy = await accounts.emailState(email);
    await identityShardAt(env, await identityShardIndex(email)).importEmailState(email, legacy);
    page.emails += 1;
  }
  page.nextEmail = emails.length === limit ? emails[emails.length - 1] : null;
  return page;
}
