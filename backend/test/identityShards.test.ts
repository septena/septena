import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestAccountStore, createTestIdentityStore, createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// ADR 0074 §1, §2, §5 (#1170): identities, email codes and agent-signup limits
// in 64 IdentityStore shards, read shard first with a fallback to AccountStore.

const { IDENTITY_SHARD_COUNT, identityShardIndex, identityShardName, identityShardNames } = await import("../src/store/IdentityStore.ts");
const { identityDirectoryFor, backfillIdentityShards } = await import("../src/store/identityDirectory.ts");
const { storedSubject } = await import("../src/store/AccountStore.ts");

type Account = Awaited<ReturnType<typeof createTestAccountStore>>["store"];
type Shard = Awaited<ReturnType<typeof createTestIdentityStore>>["store"];
type Task = Awaited<ReturnType<typeof createTestTaskStore>>["store"];

const USER_A = "u_shardTestUserAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const USER_B = "u_shardTestUserBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

const proxy = (target: () => Promise<unknown>) => new Proxy({}, {
  get(_t, prop: string) {
    return async (...args: unknown[]) =>
      ((await target()) as Record<string, (...a: unknown[]) => unknown>)[prop](...args);
  },
});

async function makeEnv(opts: { sharded?: boolean } = {}) {
  const { store: accounts } = await createTestAccountStore();
  const shards = new Map<string, Shard>();
  const tasks = new Map<string, Task>();
  const shard = async (name: string) => {
    let s = shards.get(name);
    if (!s) { s = (await createTestIdentityStore()).store; shards.set(name, s); }
    return s;
  };
  const task = async (userId: string) => {
    let s = tasks.get(userId);
    if (!s) { s = (await createTestTaskStore()).store; tasks.set(userId, s); }
    return s;
  };
  const env = {
    TASK_STORE: { idFromName: (n: string) => n, get: (id: string) => proxy(() => task(id)) },
    ACCOUNT_STORE: { idFromName: (n: string) => n, get: () => proxy(async () => accounts) },
    ...(opts.sharded === false ? {} : { IDENTITY_STORE: { idFromName: (n: string) => n, get: (id: string) => proxy(() => shard(id)) } }),
  } as never;
  /// The shard object a lookup key lands in.
  const shardOf = async (lookupKey: string) => shard(identityShardName(await identityShardIndex(lookupKey)));
  const keyOf = async (provider: string, subject: string) => `${provider}:${await storedSubject(provider, subject)}`;
  return { env, accounts, shards, task, shardOf, keyOf, dir: identityDirectoryFor(env)! };
}

/// A legacy row: written by the code before the shards, so only AccountStore has it.
async function legacyIdentity(accounts: Account, provider: string, subject: string, userId?: string, now = 1_000) {
  return accounts.resolveOrCreateIdentity(provider, subject, userId, now);
}

describe("identity shard function (ADR 0074 §1)", () => {
  it("is stable and lands in 0..63, using all 64 shards", async () => {
    const seen = new Set<number>();
    for (let i = 0; i < 4000; i++) {
      const key = `email:person${i}@example.com`;
      const n = await identityShardIndex(key);
      assert.ok(Number.isInteger(n) && n >= 0 && n < IDENTITY_SHARD_COUNT, `shard ${n}`);
      assert.equal(await identityShardIndex(key), n);
      seen.add(n);
    }
    assert.equal(seen.size, 64);
    assert.equal(IDENTITY_SHARD_COUNT, 64);
  });

  it("takes the first 6 bits of SHA-256 over the key", async () => {
    // SHA-256("abc") starts with 0xba: 0xba >> 2 = 46.
    assert.equal(await identityShardIndex("abc"), 46);
    // SHA-256("") starts with 0xe3: 0xe3 >> 2 = 56.
    assert.equal(await identityShardIndex(""), 56);
  });

  it("names the shards shard-00 to shard-63", () => {
    const names = identityShardNames();
    assert.equal(names.length, 64);
    assert.equal(names[0], "shard-00");
    assert.equal(names[63], "shard-63");
    assert.throws(() => identityShardName(64));
    assert.throws(() => identityShardName(-1));
  });
});

describe("identity directory dual-read (ADR 0074 §5)", () => {
  it("uses AccountStore alone without the IDENTITY_STORE binding", async () => {
    const h = await makeEnv({ sharded: false });
    assert.equal(h.dir.sharded, false);
    const made = await h.dir.resolveOrCreateIdentity("email", "solo@example.com");
    assert.equal(made.created, true);
    assert.equal((await h.accounts.resolveIdentity("email", "solo@example.com"))?.userId, made.userId);
  });

  it("finds a row that only AccountStore holds, and does not create a second account", async () => {
    const h = await makeEnv();
    assert.equal(h.dir.sharded, true);
    const legacy = await legacyIdentity(h.accounts, "apple", "apple-sub-1", USER_A);

    assert.equal((await h.dir.resolveIdentity("apple", "apple-sub-1"))?.userId, USER_A);
    const signIn = await h.dir.resolveOrCreateIdentity("apple", "apple-sub-1", USER_A);
    assert.deepEqual([signIn.userId, signIn.created], [USER_A, false]);
    const emailLegacy = await legacyIdentity(h.accounts, "email", "old@example.com");
    const emailSignIn = await h.dir.resolveOrCreateIdentity("email", "Old@Example.com");
    assert.deepEqual([emailSignIn.userId, emailSignIn.created], [emailLegacy.userId, false]);

    // The fallback read writes nothing into the shard.
    const key = await h.keyOf("apple", "apple-sub-1");
    assert.equal(legacy.row.key, key);
    assert.equal((await h.shardOf(key)).getIdentity(key), null);
  });

  it("lets the shard row win over an AccountStore row for the same key", async () => {
    const h = await makeEnv();
    await legacyIdentity(h.accounts, "google", "g-1", USER_A);
    const key = await h.keyOf("google", "g-1");
    (await h.shardOf(key)).createIdentity(key, "google", key.slice("google:".length), USER_B, 2_000);

    assert.equal((await h.dir.resolveIdentity("google", "g-1"))?.userId, USER_B);
    assert.equal((await h.dir.resolveOrCreateIdentity("google", "g-1")).userId, USER_B);
    const linked = await h.dir.linkIdentity("google", "g-1", USER_A);
    assert.deepEqual(linked, { ok: false, reason: "already_linked" });
  });

  it("writes a new identity to its shard, the owner's TaskStore and the AccountStore copy", async () => {
    const h = await makeEnv();
    const made = await h.dir.resolveOrCreateIdentity("email", "new@example.com");
    assert.equal(made.created, true);
    const key = "email:new@example.com";
    const inShard = (await h.shardOf(key)).getIdentity(key);
    assert.equal(inShard?.row.userId, made.userId);
    assert.equal(inShard?.settled, true);
    assert.deepEqual((await h.task(made.userId)).listIdentityKeys(), [key]);
    assert.equal((await h.accounts.resolveIdentity("email", "new@example.com"))?.userId, made.userId);
    assert.equal(h.accounts.hasAccount(made.userId), true);

    const again = await h.dir.resolveOrCreateIdentity("email", "new@example.com");
    assert.deepEqual([again.userId, again.created], [made.userId, false]);
  });

  it("settles an unsettled shard row at the next sign-in", async () => {
    const h = await makeEnv();
    const key = await h.keyOf("apple", "apple-unsettled");
    const shard = await h.shardOf(key);
    shard.importIdentity({ key, provider: "apple", subject: key.slice("apple:".length), userId: USER_A, createdAt: 5, updatedAt: 5 });
    assert.equal(shard.getIdentity(key)?.settled, false);

    const signIn = await h.dir.resolveOrCreateIdentity("apple", "apple-unsettled", USER_A);
    assert.equal(signIn.userId, USER_A);
    assert.equal(shard.getIdentity(key)?.settled, true);
    assert.deepEqual((await h.task(USER_A)).listIdentityKeys(), [key]);
  });

  it("lists a user's identities across shards and AccountStore", async () => {
    const h = await makeEnv();
    const legacy = await legacyIdentity(h.accounts, "microsoft", "ms-1", USER_A, 10);
    const apple = await h.dir.resolveOrCreateIdentity("apple", "apple-list", USER_A, 20);
    const email = await h.dir.linkIdentity("email", "list@example.com", USER_A, 30);
    assert.ok(email.ok);
    // Drop the AccountStore copies of the two new rows: the list must still find them.
    h.accounts.forgetIdentity(USER_A, apple.row.key);
    h.accounts.forgetIdentity(USER_A, "email:list@example.com");
    const shardsUsed = new Set([await identityShardIndex(apple.row.key), await identityShardIndex("email:list@example.com")]);
    assert.equal(shardsUsed.size, 2, "the test keys land in two shards");

    const rows = await h.dir.listIdentitiesForUser(USER_A);
    assert.deepEqual(rows.map((r) => r.key), [legacy.row.key, apple.row.key, "email:list@example.com"]);
    assert.deepEqual(await h.dir.listIdentitiesForUser(USER_B), []);
  });

  it("unlinks from the shard, AccountStore and the TaskStore list", async () => {
    const h = await makeEnv();
    await legacyIdentity(h.accounts, "apple", "apple-unlink", USER_A, 10);
    await h.dir.linkIdentity("email", "unlink@example.com", USER_A, 20);
    await h.dir.issueEmailCode("unlink@example.com", "hash-1", 25);
    const key = "email:unlink@example.com";

    assert.deepEqual(await h.dir.unlinkIdentity(USER_A, "email:missing@example.com"), { ok: false, reason: "not_found" });
    const res = await h.dir.unlinkIdentity(USER_A, key);
    assert.equal(res.ok, true);
    assert.equal((await h.shardOf(key)).getIdentity(key), null);
    assert.equal(await h.accounts.resolveIdentity("email", "unlink@example.com"), null);
    assert.deepEqual((await h.task(USER_A)).listIdentityKeys(), []);
    // The code went with the identity: a check finds nothing in either store.
    assert.deepEqual(await h.dir.checkEmailCode("unlink@example.com", "hash-1", 26), { status: "expired" });

    const last = await h.dir.unlinkIdentity(USER_A, await h.keyOf("apple", "apple-unlink"));
    assert.deepEqual(last, { ok: false, reason: "last_identity" });
  });

  it("deletes an account's identities from every shard and from AccountStore", async () => {
    const h = await makeEnv();
    await legacyIdentity(h.accounts, "google", "g-del", USER_A, 10);
    await h.dir.resolveOrCreateIdentity("apple", "apple-del", USER_A, 20);
    await h.dir.linkIdentity("email", "del@example.com", USER_A, 30);
    await h.dir.resolveOrCreateIdentity("email", "other@example.com", USER_B, 40);

    const removed = await h.dir.deleteIdentitiesForUser(USER_A);
    assert.equal(removed, 3);
    assert.deepEqual(await h.dir.listIdentitiesForUser(USER_A), []);
    for (const [p, s] of [["google", "g-del"], ["apple", "apple-del"], ["email", "del@example.com"]] as const) {
      const key = await h.keyOf(p, s);
      assert.equal((await h.shardOf(key)).getIdentity(key), null, key);
      assert.equal(await h.accounts.resolveIdentity(p, s), null, key);
      assert.equal(await h.dir.resolveIdentity(p, s), null, key);
    }
    assert.equal(h.accounts.hasAccount(USER_A), false);
    assert.equal((await h.dir.resolveIdentity("email", "other@example.com"))?.userId, USER_B);
  });
});

describe("email codes and agent-signup limits in the shards", () => {
  it("checks a code AccountStore issued before the shards", async () => {
    const h = await makeEnv();
    const now = 100_000;
    h.accounts.issueEmailCode("before@example.com", "hash-old", now);
    assert.deepEqual(await h.dir.checkEmailCode("before@example.com", "nope", now + 1), { status: "invalid", attemptsLeft: 4 });
    assert.deepEqual(await h.dir.checkEmailCode("before@example.com", "hash-old", now + 2), { status: "ok" });
  });

  it("keeps the AccountStore send count and lock when the shard takes over", async () => {
    const h = await makeEnv();
    const now = 200_000;
    for (let i = 0; i < 3; i++) h.accounts.issueEmailCode("busy@example.com", `h${i}`, now + i);
    const limited = await h.dir.issueEmailCode("busy@example.com", "h3", now + 10);
    assert.equal(limited.ok, false);
    assert.equal(!limited.ok && limited.reason, "rate_limited");

    h.accounts.issueEmailCode("locked@example.com", "right", now);
    for (let i = 0; i < 5; i++) h.accounts.checkEmailCode("locked@example.com", "wrong", now + i);
    const locked = await h.dir.issueEmailCode("locked@example.com", "fresh", now + 10);
    assert.equal(!locked.ok && locked.reason, "locked");
    const agent = await h.dir.noteAgentSignupSend("locked@example.com", now + 11);
    assert.equal(!agent.ok && agent.reason, "locked");
  });

  it("issues and checks new codes in the shard only", async () => {
    const h = await makeEnv();
    const now = 300_000;
    const issued = await h.dir.issueEmailCode("Fresh@Example.com", "hash-new", now);
    assert.equal(issued.ok, true);
    assert.equal(h.accounts.emailState("fresh@example.com").code, null);
    assert.deepEqual(await h.dir.checkEmailCode("fresh@example.com", "hash-new", now + 1), { status: "ok" });
    assert.deepEqual(await h.dir.checkEmailCode("fresh@example.com", "hash-new", now + 2), { status: "expired" });

    for (let i = 0; i < 3; i++) assert.equal((await h.dir.noteAgentSignupSend("agent@example.com", now + i)).ok, true);
    const fourth = await h.dir.noteAgentSignupSend("agent@example.com", now + 3);
    assert.equal(!fourth.ok && fourth.reason, "rate_limited");
    assert.equal(h.accounts.emailState("agent@example.com").limit, null);
  });
});

describe("identity shard backfill (ADR 0074 §5)", () => {
  it("copies AccountStore rows into the shards and the TaskStore lists, and repeats safely", async () => {
    const h = await makeEnv();
    const a = await legacyIdentity(h.accounts, "apple", "apple-bf", USER_A, 10);
    const b = await legacyIdentity(h.accounts, "email", "bf@example.com", USER_B, 20);
    h.accounts.issueEmailCode("bf@example.com", "hash-bf", Date.now());
    h.accounts.noteAgentSignupSend("limit@example.com", Date.now());

    const first = await backfillIdentityShards(h.env, { limit: 1 });
    assert.equal(first.identities, 1);
    assert.notEqual(first.nextKey, null);
    const second = await backfillIdentityShards(h.env, { afterKey: first.nextKey!, limit: 1 });
    assert.equal(second.identities, 1);
    let page = await backfillIdentityShards(h.env, { afterKey: second.nextKey ?? undefined, limit: 1 });
    let emails = page.emails;
    while (page.nextEmail !== null) {
      page = await backfillIdentityShards(h.env, { afterEmail: page.nextEmail, limit: 1 });
      emails += page.emails;
    }
    assert.equal(first.imported + second.imported + page.imported, 2);
    assert.equal(emails, 2);

    for (const r of [a.row, b.row]) {
      const held = (await h.shardOf(r.key)).getIdentity(r.key);
      assert.equal(held?.row.userId, r.userId);
      assert.equal(held?.settled, true);
      assert.deepEqual((await h.task(r.userId)).listIdentityKeys(), [r.key]);
    }
    // The copied code works in the shard, and AccountStore is not asked.
    assert.deepEqual(await h.dir.checkEmailCode("bf@example.com", "hash-bf"), { status: "ok" });
    assert.deepEqual(h.accounts.emailState("bf@example.com").code?.codeHash, "hash-bf");

    const again = await backfillIdentityShards(h.env, { limit: 500 });
    assert.deepEqual([again.identities, again.imported, again.conflicts, again.nextKey, again.nextEmail], [2, 0, 0, null, null]);
  });

  it("keeps a newer shard row and counts the conflict", async () => {
    const h = await makeEnv();
    await legacyIdentity(h.accounts, "google", "g-bf", USER_A, 10);
    const key = await h.keyOf("google", "g-bf");
    (await h.shardOf(key)).createIdentity(key, "google", key.slice("google:".length), USER_B, 20);
    const page = await backfillIdentityShards(h.env, {});
    assert.equal(page.conflicts, 1);
    assert.equal((await h.shardOf(key)).getIdentity(key)?.row.userId, USER_B);
  });

  it("refuses to run without the shard binding", async () => {
    const h = await makeEnv({ sharded: false });
    await assert.rejects(() => backfillIdentityShards(h.env, {}));
  });
});
