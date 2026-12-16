import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestAccountStore, createTestTaskStore, ensureSession, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

const {
  REFRESH_AFTER_MS,
  SWEEP_CRON_RUNS_PER_HOUR,
  SWEEP_MAX_BATCH,
  SWEEP_MIN_BATCH,
  sweepAccounts,
  sweepBatchSize,
} = await import("../src/admin/accounts.ts");
const { SWEEP_CRON, runScheduled } = await import("../src/scheduled.ts");

function makeMemoryKvWithList(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  let listCalls = 0;
  return {
    map,
    get listCalls() { return listCalls; },
    async get(key: string) { return map.get(key) ?? null; },
    async put(key: string, value: string) { map.set(key, value); },
    async delete(key: string) { map.delete(key); },
    async list({ prefix, cursor }: { prefix?: string; cursor?: string } = {}) {
      listCalls += 1;
      void cursor;
      const keys = [...map.keys()]
        .filter((k) => !prefix || k.startsWith(prefix))
        .map((name) => ({ name }));
      return { keys, list_complete: true, cursor: undefined };
    },
  };
}

function wrapAccountStore(
  accountStore: Awaited<ReturnType<typeof createTestAccountStore>>["store"],
  calledMethods?: string[],
) {
  return {
    idFromName(name: string) { return name; },
    get(_id: string) {
      return new Proxy({}, {
        get(_t, prop: string) {
          return async (...args: unknown[]) => {
            calledMethods?.push(prop);
            return (accountStore as unknown as Record<string, (...a: unknown[]) => unknown>)[prop](...args);
          };
        },
      });
    },
  };
}

describe("Account sweep scaling (#1173)", () => {
  it("scales sweepBatchSize within [SWEEP_MIN_BATCH, SWEEP_MAX_BATCH] across account counts", () => {
    assert.equal(SWEEP_MIN_BATCH, 400);
    assert.equal(SWEEP_MAX_BATCH, 900);
    assert.equal(SWEEP_CRON_RUNS_PER_HOUR, 6);

    assert.equal(sweepBatchSize(0), 400);
    assert.equal(sweepBatchSize(100), 400);
    assert.equal(sweepBatchSize(10_000), 400);
    assert.equal(sweepBatchSize(48_000), 400);
    assert.equal(sweepBatchSize(48_120), 401);
    assert.equal(sweepBatchSize(100_000), 834);
    assert.equal(sweepBatchSize(500_000), 900);

    // Admin /refresh short window (60s -> 1 run) scales proportionally within Workers bounds.
    assert.equal(sweepBatchSize(10, 60_000), 400);
    assert.equal(sweepBatchSize(500, 60_000), 500);
    assert.equal(sweepBatchSize(2_000, 60_000), 900);
  });

  it("maintains account_index on identity creation/linking and removes full-table scans from accountsToRefresh", async () => {
    const { store, db } = await createTestAccountStore();
    const t1 = 1_700_000_000_000;

    // 1. resolveOrCreateIdentity auto-indexes new accounts.
    const a1 = await store.resolveOrCreateIdentity("email", "first@example.com", undefined, t1);
    assert.equal(store.hasAccount(a1.userId), true);
    assert.equal(store.accountCount(), 1);
    assert.deepEqual(store.accountsToRefresh(t1 + 1, 10), [a1.userId]);

    // Linking a second identity to the same user keeps accountCount at 1.
    const linkedSame = await store.linkIdentity("apple", "sub-1", a1.userId, t1 + 10);
    assert.equal(linkedSame.ok, true);
    assert.equal(store.accountCount(), 1);

    // 2. linkIdentity auto-indexes when a valid userId is linked before account_index has a row.
    const orphanUserId = `u_${"orphan".padEnd(20, "x")}`;
    const linkedNew = await store.linkIdentity("email", "orphan@example.com", orphanUserId, t1 + 20);
    assert.equal(linkedNew.ok, true);
    assert.equal(store.hasAccount(orphanUserId), true);
    assert.equal(store.accountCount(), 2);

    // 3. After initial migration sync, accountsToRefresh relies solely on account_index (no identities GROUP BY scan).
    const bypassedId = `u_${"bypass".padEnd(20, "y")}`;
    db.prepare(
      "INSERT INTO identities (key, provider, subject, userId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("email:bypass@example.com", "email", "bypass@example.com", bypassedId, t1 + 30, t1 + 30);
    assert.equal(store.accountsToRefresh(t1 + 100, 10).includes(bypassedId), false);
    assert.equal(store.accountCount(), 2);

    // 4. Deleting accountIndexSyncedV1 + reopening AccountStore triggers the one-time migrate() backfill.
    db.exec("DELETE FROM account_index; DELETE FROM store_meta WHERE key = 'accountIndexSyncedV1';");
    const { store: reopened } = await createTestAccountStore(db);
    assert.equal(reopened.accountCount(), 3);
    assert.deepEqual(
      new Set(reopened.accountsToRefresh(t1 + 100, 10)),
      new Set([a1.userId, orphanUserId, bypassedId]),
    );
  });

  it("sweeps 100,000 accounts within 20 hours with bounded batches and one-time KV seeding", async () => {
    const { store: realTs } = await createTestTaskStore();
    ensureSession(realTs, "sess-seed");
    const sampleSummary = realTs.accountSummary();
    assert.ok(sampleSummary, "TaskStore with session provides a non-null AccountSummary");

    const { store: accountStore } = await createTestAccountStore();
    const totalAccounts = 100_000;
    const allIds = Array.from({ length: totalAccounts }, (_, i) => `u_${String(i).padStart(20, "0")}`);
    const kvSeedId1 = allIds[0];
    const kvSeedId2 = allIds[1];
    accountStore.seedAccounts(allIds, 0);

    const tokens = makeMemoryKvWithList({
      [`trial-used:${kvSeedId1}`]: "1",
      "ent-aat:tok-2": kvSeedId2,
    });
    const { store: seedAccountStore } = await createTestAccountStore();
    const seedEnv = {
      TOKENS: tokens,
      ACCOUNT_STORE: wrapAccountStore(seedAccountStore),
      TASK_STORE: {
        idFromName(name: string) { return name; },
        get() { return { accountSummary: async () => sampleSummary }; },
      },
    } as never;

    const t0 = 1_700_100_000_000;
    assert.equal(await sweepAccounts(seedEnv, REFRESH_AFTER_MS, t0), 2);
    assert.equal(tokens.listCalls, 2, "tick 1 lists both KV prefixes once");
    assert.equal(await sweepAccounts(seedEnv, REFRESH_AFTER_MS, t0 + 10 * 60 * 1000), 0);
    assert.equal(tokens.listCalls, 2, "tick 2 skips KV.list once accountsSeeded is recorded");

    // Full 100,000-account 20-hour simulation (120 ten-minute ticks).
    let taskStoreCalls = 0;
    const tokens100k = makeMemoryKvWithList();
    const env100k = {
      TOKENS: tokens100k,
      ACCOUNT_STORE: wrapAccountStore(accountStore),
      TASK_STORE: {
        idFromName(name: string) { return name; },
        get() {
          return {
            accountSummary: async () => {
              taskStoreCalls += 1;
              return sampleSummary;
            },
          };
        },
      },
    } as never;

    assert.equal(accountStore.accountCount(), totalAccounts);
    const ticksIn20h = (REFRESH_AFTER_MS / (60 * 60 * 1000)) * SWEEP_CRON_RUNS_PER_HOUR;
    assert.equal(ticksIn20h, 120);

    let totalRefreshed = 0;
    for (let tick = 0; tick < ticksIn20h; tick += 1) {
      const now = t0 + tick * 10 * 60 * 1000;
      const count = await sweepAccounts(env100k, REFRESH_AFTER_MS, now);
      assert.ok(count > 0 && count <= SWEEP_MAX_BATCH, `tick ${tick} refreshed ${count} (max ${SWEEP_MAX_BATCH})`);
      if (tick < ticksIn20h - 1) assert.equal(count, 834);
      else assert.equal(count, totalAccounts - 119 * 834);
      totalRefreshed += count;
    }

    assert.equal(totalRefreshed, totalAccounts);
    assert.equal(taskStoreCalls, totalAccounts);
    assert.equal(tokens100k.listCalls, 0, "already-seeded store never calls KV.list during the 20h cycle");
    assert.deepEqual(
      accountStore.accountsToRefresh(t0, 10),
      [],
      "every one of the 100,000 accounts refreshed within 20 hours",
    );
  });

  it("dispatches the */10 cron exclusively to sweepAccounts and skips under MAINTENANCE", async () => {
    const { store: realTs } = await createTestTaskStore();
    ensureSession(realTs, "sess-cron");
    const sampleSummary = realTs.accountSummary();
    assert.ok(sampleSummary);

    const { store: accountStore } = await createTestAccountStore();
    const u1 = `u_${"cron1".padEnd(20, "1")}`;
    await accountStore.resolveOrCreateIdentity("email", "cron@example.com", u1, 1_000);

    const calledMethods: string[] = [];
    const tokens = makeMemoryKvWithList();
    let metricsPut = false;
    const env = {
      TOKENS: tokens,
      METRICS: {
        async put() { metricsPut = true; },
        async get() { return null; },
      },
      ACCOUNT_STORE: wrapAccountStore(accountStore, calledMethods),
      TASK_STORE: {
        idFromName(name: string) { return name; },
        get() { return { accountSummary: async () => sampleSummary }; },
      },
    } as never;

    await runScheduled(SWEEP_CRON, env);

    assert.deepEqual(calledMethods, ["needsSeed", "seedAccounts", "accountCount", "accountsToRefresh", "listIdentitiesForUser", "saveSummaries"]);
    assert.equal(metricsPut, false, "10-minute cron only runs sweepAccounts");

    calledMethods.length = 0;
    await runScheduled(SWEEP_CRON, { ...env, MAINTENANCE: "true" } as never);
    assert.deepEqual(calledMethods, [], "MAINTENANCE mode skips scheduled sweeps");
  });

  it("logs one account_sweep event with the lag signal", async () => {
    const { store: accountStore } = await createTestAccountStore();
    const logs: string[] = [];
    const orig = console.log;
    console.log = (m: unknown) => { logs.push(String(m)); };
    try {
      await sweepAccounts({
        TOKENS: makeMemoryKvWithList(),
        ACCOUNT_STORE: wrapAccountStore(accountStore),
        TASK_STORE: { idFromName(n: string) { return n; }, get() { return { accountSummary: async () => null }; } },
      } as never);
    } finally {
      console.log = orig;
    }
    const evt = logs.map((l) => JSON.parse(l)).find((e) => e.evt === "account_sweep");
    assert.ok(evt, "account_sweep logged");
    assert.equal(typeof evt.durationMs, "number");
    assert.ok(!Number.isNaN(Date.parse(evt.finishedAt)));
    assert.equal(evt.saturated, false);
    for (const k of ["accounts", "total", "limit"]) assert.equal(typeof evt[k], "number");
  });
});
