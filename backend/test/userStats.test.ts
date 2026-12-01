import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// User stats ST1 (docs/USER_STATS_SPEC.md §5, #820): `stat_days` counted in
// the store, pulled read-only, backfilled once, seeded once, cleared, copied
// and wiped with the account.

const MAC = "app:mac-test";
const PHONE = "app:ios-test";
const DONE_AT = "2026-11-20T10:00:00Z";
let n = 0;

type Store = Awaited<ReturnType<typeof createTestTaskStore>>["store"];

function writer(store: Store) {
  return (entity: string, id: string, fields: object, actor = MAC) =>
    store.push([{ clientOpId: `stats_${++n}`, op: "upsert", entity, id, fields } as never], actor).result.results[0];
}

const counts = (store: Store) =>
  Object.fromEntries(store.readStatDays().map((r) => [`${r.day} ${r.metric}`, r.count]));

const sql = (store: Store) => (store as unknown as { sql: { exec(q: string, ...a: unknown[]): unknown } }).sql;

describe("user stats: live counts", () => {
  it("counts a capture and a finish on their own days", async () => {
    const { store } = await createTestTaskStore();
    const write = writer(store);
    write("task", "a", { title: "A", status: "open", created: "2026-11-19", source: "app" });
    write("task", "a", { status: "done", completedAt: DONE_AT });
    assert.deepEqual(counts(store), { "2026-11-19 created": 1, "2026-11-20 done": 1 });
  });

  it("two devices pushing the same finish count it once", async () => {
    const { store } = await createTestTaskStore();
    const write = writer(store);
    write("task", "a", { title: "A", status: "open", created: "2026-11-19" });
    write("task", "a", { status: "done", completedAt: DONE_AT }, MAC);
    write("task", "a", { status: "done", completedAt: DONE_AT }, PHONE);
    assert.equal(counts(store)["2026-11-20 done"], 1);
  });

  it("a reopen takes the finish back on its day", async () => {
    const { store } = await createTestTaskStore();
    const write = writer(store);
    write("task", "a", { title: "A", status: "open", created: "2026-11-19" });
    write("task", "a", { status: "done", completedAt: DONE_AT });
    write("task", "a", { status: "open", completedAt: null });
    assert.equal(counts(store)["2026-11-20 done"], undefined);
    write("task", "a", { status: "cancelled", dropReason: "user", completedAt: DONE_AT });
    write("task", "a", { status: "open", dropReason: null, completedAt: null });
    assert.equal(counts(store)["2026-11-20 let_go"], undefined);
  });

  it("a repeated fadedAt push counts the fade once", async () => {
    const { store } = await createTestTaskStore();
    const write = writer(store);
    write("task", "a", { title: "A", status: "open", created: "2026-11-01" });
    write("task", "a", { fadedAt: "2026-11-15T03:00:00Z" });
    write("task", "a", { fadedAt: "2026-11-15T03:00:00Z" }, PHONE);
    write("task", "a", { fadedAt: "2026-11-15T03:00:00Z" });
    assert.equal(counts(store)["2026-11-15 faded"], 1);
  });

  it("another member's and the system's writes count nothing", async () => {
    const { store } = await createTestTaskStore();
    const write = writer(store);
    write("task", "m", { title: "M", status: "open", created: "2026-11-19" }, "member:bob");
    write("task", "m", { status: "done", completedAt: DONE_AT }, "member:bob");
    write("task", "s", { title: "S", status: "done", created: "2026-11-19", completedAt: DONE_AT }, "system:repeat");
    assert.deepEqual(counts(store), {});
  });

  it("accepting an agent's hand-off counts done with an agent", async () => {
    const { store } = await createTestTaskStore();
    const write = writer(store);
    write("task", "a", { title: "A", status: "open", created: "2026-11-19", source: "mcp" });
    write("convo", "a", { endState: "needs_verify", endStateNote: "Check the draft" }, "mcp:claude");
    write("task", "a", { status: "done", completedAt: DONE_AT });
    const c = counts(store);
    assert.equal(c["2026-11-20 done"], 1);
    assert.equal(c["2026-11-20 done_agent"], 1);
    assert.equal(c["2026-11-19 created_agent"], 1);
  });

  it("a sweep counts once a day", async () => {
    const { store } = await createTestTaskStore();
    const write = writer(store);
    write("setting", "fadeSweptAt", { value: "2026-11-22T09:00:00Z" });
    write("setting", "fadeSweptAt", { value: "2026-11-22T09:00:00Z" }, PHONE);
    write("setting", "fadeSweptAt", { value: "2026-11-22T18:00:00Z" });
    assert.equal(counts(store)["2026-11-22 sweep"], 1);
  });
});

describe("user stats: pull", () => {
  it("sends every row with statDays=1, only when they changed", async () => {
    const { store } = await createTestTaskStore();
    const write = writer(store);
    write("task", "a", { title: "A", status: "open", created: "2026-11-19" });
    assert.equal(store.pull(0, 500).statDays, undefined);
    const first = store.pull(0, 500, true, true, true, true, true, true, true);
    assert.deepEqual(first.statDays, [{ day: "2026-11-19", metric: "created", count: 1 }]);
    const quiet = store.pull(first.nextSince, 500, true, true, true, true, true, true, true);
    assert.equal(quiet.statDays, undefined);
    write("task", "a", { status: "done", completedAt: DONE_AT });
    const next = store.pull(quiet.nextSince, 500, true, true, true, true, true, true, true);
    assert.deepEqual(next.statDays, [
      { day: "2026-11-19", metric: "created", count: 1 },
      { day: "2026-11-20", metric: "done", count: 1 },
    ]);
  });

  it("an empty account sends an empty list on a full pull", async () => {
    const { store } = await createTestTaskStore();
    assert.deepEqual(store.pull(0, 500, true, true, true, true, true, true, true).statDays, []);
  });
});

describe("user stats: backfill", () => {
  it("counts the history once, without other members' tasks", async () => {
    const { store, db } = await createTestTaskStore();
    const write = writer(store);
    write("task", "a", { title: "A", status: "open", created: "2026-11-18", source: "app" });
    write("task", "b", { title: "B", status: "done", created: "2026-11-18", completedAt: DONE_AT, source: "mcp" });
    write("convo", "b", { endState: "agent_assisted_done" });
    write("task", "c", { title: "C", status: "cancelled", dropReason: "faded", created: "2026-11-01", fadedAt: "2026-11-15T03:00:00Z", completedAt: "2026-11-21T03:00:00Z" });
    write("task", "h", { title: "H", kind: "heading", status: "open", created: "2026-11-18" });
    write("task", "m", { title: "M", status: "done", created: "2026-11-18", completedAt: DONE_AT }, "member:bob");
    // As a store from before stats: no rows, no backfill yet.
    sql(store).exec("DELETE FROM stat_days");
    sql(store).exec("DELETE FROM meta WHERE key = 'statsBackfillV1'");
    const { store: woken } = await createTestTaskStore(db);
    assert.deepEqual(counts(woken), {
      "2026-11-01 created": 1,
      "2026-11-15 faded": 1,
      "2026-11-18 created": 1,
      "2026-11-18 created_agent": 1,
      "2026-11-20 done": 1,
      "2026-11-20 done_agent": 1,
      "2026-11-21 let_go": 1,
    });
    // A second wake does not count it again.
    const { store: again } = await createTestTaskStore(db);
    assert.equal(again.readStatDays().length, 7);
    // An account with history takes no seed.
    assert.equal(again.seedStatDays([{ day: "2026-11-01", metric: "done", count: 5 }]), false);
  });
});

describe("user stats: seed, clear, copy, wipe", () => {
  it("a new account takes one seed, which replaces its upload's counts", async () => {
    const { store } = await createTestTaskStore();
    const write = writer(store);
    // The device uploads its local tasks first, then seeds.
    write("task", "a", { title: "A", status: "done", created: "2026-11-19", completedAt: DONE_AT });
    const local = [
      { day: "2026-11-19", metric: "created", count: 1 },
      { day: "2026-11-20", metric: "done", count: 1 },
      { day: "2026-11-22", metric: "sweep", count: 1 },
      { day: "2026-11-23", metric: "deferred", count: 2 },
    ];
    assert.equal(store.seedStatDays(local), true);
    assert.deepEqual(store.readStatDays(), local);
    assert.equal(store.seedStatDays([{ day: "2026-11-24", metric: "done", count: 1 }]), false);
    assert.deepEqual(store.readStatDays(), local);
  });

  it("a seed holds the clamps of the core", async () => {
    const { store } = await createTestTaskStore();
    assert.equal(store.seedStatDays([{ day: "2026-11-22", metric: "sweep", count: 3 }]), true);
    assert.deepEqual(store.readStatDays(), [{ day: "2026-11-22", metric: "sweep", count: 1 }]);
  });

  it("clear removes every row, keeps tasks, and nothing fills it again", async () => {
    const { store, db } = await createTestTaskStore();
    const write = writer(store);
    write("task", "a", { title: "A", status: "done", created: "2026-11-19", completedAt: DONE_AT });
    const before = store.pull(0, 500, true, true, true, true, true, true, true);
    assert.equal(store.clearStatDays(), 2);
    assert.deepEqual(store.readStatDays(), []);
    assert.ok(store.readTask("a"));
    const after = store.pull(before.nextSince, 500, true, true, true, true, true, true, true);
    assert.deepEqual(after.statDays, []);
    assert.equal(store.seedStatDays([{ day: "2026-11-19", metric: "created", count: 1 }]), false);
    const { store: woken } = await createTestTaskStore(db);
    assert.deepEqual(woken.readStatDays(), []);
    // New activity counts again.
    writer(woken)("task", "b", { title: "B", status: "open", created: "2026-11-25" });
    assert.deepEqual(counts(woken), { "2026-11-25 created": 1 });
  });

  it("the account copy carries stat_days row for row", async () => {
    const { store } = await createTestTaskStore();
    const write = writer(store);
    write("task", "a", { title: "A", status: "done", created: "2026-11-19", completedAt: DONE_AT });
    write("setting", "fadeSweptAt", { value: "2026-11-22T09:00:00Z" });
    const { store: target } = await createTestTaskStore();
    assert.deepEqual(target.copyImportBegin(), { ok: true });
    for (const table of Object.keys(store.copySnapshot())) {
      let after = 0;
      for (;;) {
        const page = store.copyExport(table, after, 500);
        if (page.rows.length) target.copyImport(table, page.rows);
        if (page.next === null) break;
        after = page.next;
      }
    }
    target.copyImportEnd();
    assert.deepEqual(target.readStatDays(), store.readStatDays());
    assert.equal(store.readStatDays().length, 3);
  });

  it("deleting the account deletes stat_days", async () => {
    const { store } = await createTestTaskStore();
    writer(store)("task", "a", { title: "A", status: "done", created: "2026-11-19", completedAt: DONE_AT });
    assert.equal(store.readStatDays().length, 2);
    await store.deleteAccount();
    assert.deepEqual(store.readStatDays(), []);
  });
});
