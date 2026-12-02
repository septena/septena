import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestProjectStore, createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// The memory window (ADR 0075): agent reads hide finished items older than
// the plan remembers, count them, and never delete them.

const ent = await import("../src/entitlement/entitlement.ts");
const mem = await import("../src/entitlement/memory.ts");
const { listTasks, searchTasks } = await import("../src/shadow/mcp.ts");

const enforcing = { ENTITLEMENT_ENFORCE: "true" } as never;
const logOnly = { ENTITLEMENT_ENFORCE: "false" } as never;
const NOW = Date.parse("2026-12-02T12:00:00Z");
const state = (plan: "free" | "plus" | "pro") => ({ plan, limits: ent.PLAN_TABLE[plan], rows: [], usage: {} });
const memory = (env: never, plan: "free" | "plus" | "pro") => {
  const s = state(plan);
  return { state: s, cutoff: ent.memoryCutoff(env, s.limits, NOW), edge: ent.memoryEdge(s.limits, NOW) };
};

let seq = 0;
async function storeWithHistory() {
  const { store, db } = await createTestTaskStore();
  const rpc = new Proxy({}, {
    get: (_t, name) => async (...a: unknown[]) => (store as unknown as Record<string, (...x: unknown[]) => unknown>)[name as string](...a),
  }) as never;
  const add = (id: string, fields: Record<string, unknown>) =>
    store.push([{ clientOpId: `m_${++seq}_${Date.now()}`, op: "upsert", entity: "task", id, fields: { title: `Paint ${id}`, ...fields } }] as never, "app:test");
  add("open-old", { status: "open" });
  add("done-new", { status: "done" });
  add("done-old", { status: "done" });
  db.prepare("UPDATE tasks SET completedAt = ? WHERE id = ?").run("2026-11-20T10:00:00.000Z", "done-new");
  db.prepare("UPDATE tasks SET completedAt = ? WHERE id = ?").run("2026-01-05T10:00:00.000Z", "done-old");
  db.prepare("UPDATE tasks SET created = ? WHERE id = ?").run("2025-01-01", "open-old");
  return { store, rpc };
}

describe("memory window", () => {
  it("sets the edge from memoryDays: 30, 365, everything", () => {
    assert.equal(ent.memoryEdge(ent.PLAN_TABLE.free, NOW), "2026-11-02T12:00:00.000Z");
    assert.equal(ent.memoryEdge(ent.PLAN_TABLE.plus, NOW), "2025-12-02T12:00:00.000Z");
    assert.equal(ent.memoryEdge(ent.PLAN_TABLE.pro, NOW), null);
    assert.equal(ent.memoryCutoff(logOnly, ent.PLAN_TABLE.free, NOW), null, "log-only hides nothing");
    assert.equal(ent.memoryCutoff(enforcing, ent.PLAN_TABLE.free, NOW), "2026-11-02T12:00:00.000Z");
  });

  it("hides finished tasks older than the window and says how many", async () => {
    const { rpc } = await storeWithHistory();
    const read = { env: enforcing, userId: "u_mem", memory: memory(enforcing, "free") };
    const list = await listTasks(rpc, "UTC", "completed", 50, undefined, read) as Record<string, unknown> & { tasks: { id: string }[] };
    assert.deepEqual(list.tasks.map((t) => t.id), ["done-new"]);
    assert.equal(list.hiddenOlder, 1);
    assert.equal(list.memoryDays, 30);
    assert.equal(list.memory, ent.upsellLine("history_edge"));
  });

  it("never hides open tasks, however old", async () => {
    const { rpc } = await storeWithHistory();
    const read = { env: enforcing, userId: "u_mem", memory: memory(enforcing, "free") };
    const found = await searchTasks(rpc, "UTC", { query: "Paint", status: "all", limit: 20 }, read) as Record<string, unknown> & { tasks: { id: string }[] };
    assert.deepEqual(found.tasks.map((t) => t.id).sort(), ["done-new", "open-old"]);
    assert.equal(found.hiddenOlder, 1);
  });

  it("keeps everything on Pro and in log-only mode", async () => {
    const { rpc } = await storeWithHistory();
    for (const read of [
      { env: enforcing, userId: "u_mem", memory: memory(enforcing, "pro") },
      { env: logOnly, userId: "u_mem", memory: memory(logOnly, "free") },
    ]) {
      const list = await listTasks(rpc, "UTC", "completed", 50, undefined, read) as Record<string, unknown> & { tasks: { id: string }[] };
      assert.deepEqual(list.tasks.map((t) => t.id).sort(), ["done-new", "done-old"]);
      assert.equal(list.hiddenOlder, undefined);
    }
  });

  it("offers the upsell on Free and Plus, never on Pro", () => {
    assert.equal(ent.historyEdgeUpsell(state("free"), 2), "history_edge");
    assert.equal(ent.historyEdgeUpsell(state("plus"), 2), "history_edge");
    assert.equal(ent.historyEdgeUpsell(state("pro"), 2), null);
    assert.equal(ent.historyEdgeUpsell(state("free"), 0), null);
    assert.deepEqual(mem.memoryNote(memory(enforcing, "pro"), 0), {});
  });

  it("marks a finished task outside the window as forgotten, an open one never", () => {
    const m = memory(enforcing, "free");
    assert.equal(mem.isForgotten(m, "2026-01-05T10:00:00.000Z"), true);
    assert.equal(mem.isForgotten(m, "2026-11-20T10:00:00.000Z"), false);
    assert.equal(mem.isForgotten(m, null), false);
  });
});

describe("people you share with", () => {
  it("counts different people across owned projects, plus open invites", async () => {
    const env: Record<string, unknown> = {};
    const a = await createTestProjectStore(env);
    const b = await createTestProjectStore(env);
    const SA = `sp_${"a".repeat(32)}`;
    const SB = `sp_${"b".repeat(32)}`;
    a.store.create(SA, "ann", "Ann");
    b.store.create(SB, "ann", "Ann");
    const ia = await a.store.invite("ann");
    assert.ok(ia.ok);
    assert.ok((await a.store.join(ia.token, "ben", "Ben")).ok);
    const ib = await b.store.invite("ann");
    assert.ok(ib.ok);
    assert.ok((await b.store.join(ib.token, "ben", "Ben")).ok);
    assert.ok((await b.store.invite("ann")).ok, "one open invite");

    assert.deepEqual(a.store.people("ann"), { userIds: ["ben"], openInvites: 0 });
    assert.deepEqual(b.store.people("ann"), { userIds: ["ben"], openInvites: 1 });
    assert.equal(a.store.people("ben"), null, "only the owner asks");

    env.TASK_STORE = { idFromName: (n: string) => n, get: () => ({
      listShares: async () => [{ id: SA, role: "owner" }, { id: SB, role: "owner" }],
    }) };
    env.PROJECT_STORE = { idFromName: (n: string) => n, get: (n: string) => (n === SA ? a.store : b.store) };
    const { sharePeopleCount } = await import("../src/api/shares.ts");
    assert.equal(await sharePeopleCount(env as never, "ann"), 2, "Ben once, plus one open invite");
  });

  it("gives Free no sharing, Plus one person and Pro ten", () => {
    assert.equal(ent.PLAN_TABLE.free.sharePeople, 0);
    assert.equal(ent.PLAN_TABLE.plus.sharePeople, 1);
    assert.equal(ent.PLAN_TABLE.pro.sharePeople, 10);
  });
});
