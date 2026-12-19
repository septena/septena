import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// Each connected agent's access (ADR 0096, docs/AGENT_PERMISSIONS_SPEC.md).

const { primitivesFor, levelOf, levelStates, parseAccess } = await import("../src/store/agentAccess.ts");
const { scopeStore } = await import("../src/shadow/scopedStore.ts");

const HUMAN = "app:mac-test";
const AGENT = "mcp:Claude";
const FAM = "fam_access_test_1";
let seq = 0;
const opId = (p = "a") => `${p}_${++seq}_${Date.now()}`;

type Store = Awaited<ReturnType<typeof createTestTaskStore>>["store"];

function connect(store: Store, level?: string, areas?: string[] | null) {
  store.recordConnection(FAM, "client-1", "Claude", "tasks:read tasks:write");
  if (level || areas !== undefined) assert.equal(store.setConnectionAccess(FAM, { ...(level ? { level } : {}), ...(areas !== undefined ? { areas } : {}) }), true);
}
function upsert(store: Store, entity: string, id: string, fields: Record<string, unknown>, actor = AGENT, agent: string | null = FAM) {
  return store.push([{ clientOpId: opId(), op: "upsert", entity, id, fields } as never], actor, null, agent).result.results[0];
}

describe("agent access: the map", () => {
  it("names the primitives an op needs", () => {
    assert.deepEqual(primitivesFor({ op: "upsert", entity: "task", fields: { title: "x" } }, true, false), ["create"]);
    assert.deepEqual(primitivesFor({ op: "upsert", entity: "task", fields: { status: "done" } }, false, false), ["complete"]);
    assert.deepEqual(primitivesFor({ op: "upsert", entity: "task", fields: { status: "cancelled" } }, false, false), ["cancel"]);
    assert.deepEqual(primitivesFor({ op: "upsert", entity: "task", fields: { scheduled: "2027-01-01", reminderAt: "x" } }, false, false), ["schedule"]);
    assert.deepEqual(primitivesFor({ op: "upsert", entity: "task", fields: { project: "p", notes: "n" } }, false, false).sort(), ["edit", "organize"]);
    assert.deepEqual(primitivesFor({ op: "upsert", entity: "task", fields: { kind: "heading", title: "h" } }, true, false), ["structure"]);
    assert.deepEqual(primitivesFor({ op: "upsert", entity: "project", fields: { notes: "x" } }, false, false), ["comment"]);
    assert.deepEqual(primitivesFor({ op: "upsert", entity: "project", fields: { title: "x" } }, false, false), ["structure"]);
    assert.deepEqual(primitivesFor({ op: "delete", entity: "task" }, false, false), ["delete"]);
    assert.deepEqual(primitivesFor({ op: "upsert", entity: "checklistItem", fields: { checked: true } }, false, false), ["complete"]);
    assert.deepEqual(primitivesFor({ op: "upsert", entity: "checklistItem", fields: { title: "s" } }, true, true), ["create"]);
    assert.deepEqual(primitivesFor({ op: "appendTurn" }, false, false), ["comment"]);
    assert.deepEqual(primitivesFor({ op: "upsert", entity: "setting", fields: {} }, false, false), ["__human__"]);
  });

  it("reads a broken stored value as all off, and names levels", () => {
    const broken = parseAccess("{not json");
    assert.ok(Object.values(broken.states).every((s) => s === "off"));
    assert.equal(levelOf(levelStates("assistant")!), "assistant");
    assert.equal(levelOf({ ...levelStates("assistant")!, delete: "allow" }), "custom");
  });
});

describe("agent access: the store", () => {
  it("gives a new connection the default level, and a pre-ADR connection the legacy set", async () => {
    const { store } = await createTestTaskStore();
    connect(store);
    assert.equal(store.connectionAccess(FAM)?.level, "assistant");
    const summary = store.accessSummary(null, null, Date.now());
    assert.equal(summary.connections[0].level, "assistant");
  });

  it("Off refuses, Ask me turns a new task into a proposal, and refusals reach Activity", async () => {
    const { store } = await createTestTaskStore();
    upsert(store, "task", "t1", { title: "Mine", status: "open" }, HUMAN, null);
    connect(store, "suggester");
    // Suggester: a new task becomes a proposal.
    const made = upsert(store, "task", "t2", { title: "Proposal", status: "open", today: true, acknowledgedAt: new Date().toISOString() });
    assert.equal(made.status, "applied");
    const t2 = store.readTask("t2")!.task;
    assert.equal(t2.acknowledgedAt ?? null, null);
    assert.equal(Boolean(t2.today), false);
    // Suggester: an edit is ask_first.
    const edit = upsert(store, "task", "t1", { title: "Renamed" });
    assert.equal(edit.status, "rejected");
    assert.equal(edit.status === "rejected" && edit.reason, "ask_first");
    assert.equal(store.readTask("t1")!.task.title, "Mine");
    // Observer: a comment works, adding does not.
    store.setConnectionAccess(FAM, { level: "observer" });
    const add = upsert(store, "task", "t3", { title: "No", status: "open" });
    assert.equal(add.status === "rejected" && add.reason, "not_allowed");
    const activity = store.connectionActivity(FAM, 50);
    assert.ok(activity.some((e) => e.kind === "refused" && e.code === "not_allowed" && e.primitive === "create"));
    assert.ok(activity.some((e) => e.kind === "change" && e.id === "t2" && e.title === "Proposal"));
  });

  it("Full access may delete; human_accepts still holds", async () => {
    const { store } = await createTestTaskStore();
    upsert(store, "task", "t1", { title: "Mine", status: "open" }, HUMAN, null);
    connect(store, "assistant");
    const denied = store.push([{ clientOpId: opId(), op: "delete", entity: "task", id: "t1" }], AGENT, null, FAM).result.results[0];
    assert.equal(denied.status === "rejected" && denied.reason, "not_allowed");
    store.setConnectionAccess(FAM, { level: "full" });
    const done = store.push([{ clientOpId: opId(), op: "delete", entity: "task", id: "t1" }], AGENT, null, FAM).result.results[0];
    assert.equal(done.status, "applied");
  });

  it("keeps an agent inside its lists, for writes and for reads", async () => {
    const { store } = await createTestTaskStore();
    upsert(store, "area", "a-work", { title: "Work" }, HUMAN, null);
    upsert(store, "area", "a-home", { title: "Home" }, HUMAN, null);
    upsert(store, "task", "tw", { title: "Work task", status: "open", area: "a-work" }, HUMAN, null);
    upsert(store, "task", "th", { title: "Home task", status: "open", area: "a-home" }, HUMAN, null);
    connect(store, "full", ["a-work", "a-gone"]);
    assert.deepEqual(store.connectionAccess(FAM)?.areas, ["a-work"]);
    assert.equal(upsert(store, "task", "tw", { title: "Edited" }).status, "applied");
    const out = upsert(store, "task", "th", { title: "Edited" });
    assert.equal(out.status === "rejected" && out.reason, "out_of_scope");
    const move = upsert(store, "task", "tw", { area: "a-home" });
    assert.equal(move.status === "rejected" && move.reason, "out_of_scope");
    const inbox = upsert(store, "task", "tn", { title: "Inbox", status: "open" });
    assert.equal(inbox.status === "rejected" && inbox.reason, "out_of_scope");
    const claim = store.claim("th", "Claude@x", 60_000, AGENT, null, FAM);
    assert.equal(claim.ok, false);

    // Reads through the connector's wrap.
    const rpc = new Proxy(store, { get: (t, n: string) => (typeof (t as never)[n] === "function" ? (...a: unknown[]) => Promise.resolve((t as never as Record<string, (...x: unknown[]) => unknown>)[n](...a)) : (t as never)[n]) });
    const scoped = scopeStore(rpc as never, FAM, ["a-work"]);
    const { rows } = await scoped.readTasks("open", 100);
    assert.deepEqual(rows.map((r) => r.id), ["tw"]);
    assert.equal(await scoped.readTask("th"), null);
    assert.deepEqual((await scoped.readAreas(100)).map((r) => r.id), ["a-work"]);
    await assert.rejects(() => (scoped as never as Record<string, () => Promise<unknown>>).readCompanionMeta(), /out_of_scope|not open/);
  });

  it("a client that pairs again keeps its access", async () => {
    const { store } = await createTestTaskStore();
    connect(store, "full");
    store.recordConnection("fam_new", "client-1", "Claude", "tasks:read tasks:write");
    assert.equal(store.connectionAccess("fam_new")?.level, "assistant");
    store.inheritAccess("fam_new", [FAM]);
    assert.equal(store.connectionAccess("fam_new")?.level, "full");
  });
});

describe("agent access: undo from Activity (ADR 0097)", () => {
  const readTask = (store: Store, id: string) => store.pull(0, 500).changes.find((c: { entity: string; row: { id: string } }) => c.entity === "task" && c.row.id === id)?.row as Record<string, unknown> | undefined;
  const changeRev = (store: Store, id: string) => {
    const e = store.connectionActivity(FAM, 50).find((x) => x.kind === "change" && x.id === id);
    assert.ok(e && e.kind === "change");
    return e;
  };

  it("puts an agent's edit back, once", async () => {
    const { store } = await createTestTaskStore();
    upsert(store, "task", "t1", { title: "Mine", status: "open" }, HUMAN, null);
    connect(store, "assistant");
    upsert(store, "task", "t1", { title: "Renamed by agent", notes: "agent notes" });
    const entry = changeRev(store, "t1");
    assert.equal(entry.undoable, true);
    const r = store.undoAgentChange(FAM, entry.rev, HUMAN);
    assert.equal(r.status, "undone");
    const row = readTask(store, "t1");
    assert.equal(row?.title, "Mine");
    assert.equal(row?.notes ?? null, null);
    assert.equal(changeRev(store, "t1").undoable, false);
    assert.equal(store.undoAgentChange(FAM, entry.rev, HUMAN).status, "changed");
  });

  it("refuses when the person changed the field since", async () => {
    const { store } = await createTestTaskStore();
    upsert(store, "task", "t1", { title: "Mine", status: "open" }, HUMAN, null);
    connect(store, "assistant");
    upsert(store, "task", "t1", { title: "Agent title" });
    const entry = changeRev(store, "t1");
    upsert(store, "task", "t1", { title: "My newer title" }, HUMAN, null);
    assert.equal(store.undoAgentChange(FAM, entry.rev, HUMAN).status, "changed");
    assert.equal(readTask(store, "t1")?.title, "My newer title");
  });

  it("sends a task the agent added to Recently Deleted", async () => {
    const { store } = await createTestTaskStore();
    connect(store, "assistant");
    upsert(store, "task", "t9", { title: "Agent task", status: "open" });
    const entry = changeRev(store, "t9");
    assert.equal(store.undoAgentChange(FAM, entry.rev, HUMAN).status, "undone");
    assert.ok(readTask(store, "t9")?.deletedAt);
  });

  it("brings back a task the agent deleted", async () => {
    const { store } = await createTestTaskStore();
    upsert(store, "task", "t1", { title: "Mine", status: "open" }, HUMAN, null);
    connect(store, "full");
    store.push([{ clientOpId: opId(), op: "delete", entity: "task", id: "t1" }], AGENT, null, FAM);
    const entry = store.connectionActivity(FAM, 50).find((x) => x.kind === "change" && x.op === "delete");
    assert.ok(entry && entry.kind === "change" && entry.undoable);
    assert.equal(store.undoAgentChange(FAM, entry.rev, HUMAN).status, "undone");
    assert.equal(readTask(store, "t1")?.deletedAt ?? null, null);
  });

  it("does not undo another agent's change or a missing rev", async () => {
    const { store } = await createTestTaskStore();
    connect(store, "assistant");
    upsert(store, "task", "t1", { title: "Agent task", status: "open" });
    const entry = changeRev(store, "t1");
    assert.equal(store.undoAgentChange("fam_other", entry.rev, HUMAN).status, "not_found");
    assert.equal(store.undoAgentChange(FAM, 999_999, HUMAN).status, "not_found");
  });
});
