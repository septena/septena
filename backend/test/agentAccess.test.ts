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
    // Suggester: an edit waits as a question (#1817).
    const edit = upsert(store, "task", "t1", { title: "Renamed" });
    assert.equal(edit.status, "held");
    assert.equal(store.readTask("t1")!.task.title, "Mine");
    // Suggester: a new area has no task to ask on, so it is ask_first.
    const area = upsert(store, "area", "a1", { title: "New area" });
    assert.equal(area.status === "rejected" && area.reason, "ask_first");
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

function answer(store: Store, taskId: string, inReplyTo: number, label: string) {
  return store.push([{
    clientOpId: opId("ans"), op: "appendTurn", taskId,
    turn: { role: "user", step: "decide", inReplyTo, answers: [{ chosen: [label] }], ts: new Date().toISOString() },
  } as never], HUMAN).result.results[0];
}

describe("agent access: held changes (#1817)", () => {
  it("holds an Ask me edit as a question, and Apply makes it the agent's change", async () => {
    const { store } = await createTestTaskStore();
    upsert(store, "task", "t1", { title: "Mine", status: "open" }, HUMAN, null);
    connect(store, "suggester");
    const ops = [
      { clientOpId: opId(), op: "upsert", entity: "task", id: "t1", fields: { title: "Renamed" } },
      { clientOpId: opId(), op: "upsert", entity: "task", id: "t1", fields: { deadline: "2027-01-05" } },
    ];
    const results = store.push(ops as never, AGENT, null, FAM).result.results;
    assert.deepEqual(results.map((r) => r.status), ["held", "held"]);
    const seq = results[0].status === "held" ? results[0].seq : 0;
    assert.equal(results[1].status === "held" && results[1].seq, seq, "one question for the push");
    const read = store.readTask("t1")!;
    assert.equal(read.task.title, "Mine");
    const turn = read.turns.find((t) => t.seq === seq)!;
    assert.equal(turn.role, "provider");
    assert.match(String(turn.question), /Claude/);
    assert.match(String(turn.note), /Title: Renamed/);
    assert.match(String(turn.note), /Deadline: 2027-01-05/);
    assert.ok(store.connectionActivity(FAM, 50, true).some((e) => e.kind === "held" && e.state === "pending"));

    assert.equal(answer(store, "t1", seq, "Apply").status, "applied");
    const after = store.readTask("t1")!.task;
    assert.equal(after.title, "Renamed");
    assert.equal(after.deadline, "2027-01-05");
    assert.ok(!store.connectionActivity(FAM, 50).some((e) => e.kind === "held"), "an older client gets no held entries");
    const activity = store.connectionActivity(FAM, 50, true);
    assert.ok(activity.some((e) => e.kind === "held" && e.state === "applied"));
    assert.ok(activity.some((e) => e.kind === "change" && e.id === "t1" && e.fields?.includes("title")), "the applied change is the agent's");
    const applied = activity.find((e) => e.kind === "change" && e.id === "t1" && e.fields?.includes("title"));
    assert.equal(applied?.kind === "change" && applied.undoable, true, "Undo can take an applied change back");
  });

  it("an MCP write tool reports a held change, not a failure", async () => {
    const { store } = await createTestTaskStore();
    upsert(store, "task", "t1", { title: "Mine", status: "open" }, HUMAN, null);
    connect(store, "suggester");
    const { runWriteTool, HELD_MESSAGE } = await import("../src/shadow/writes.ts");
    const rpc = new Proxy(store, { get: (t, n: string) => (typeof (t as never)[n] === "function" ? (...a: unknown[]) => Promise.resolve((t as never as Record<string, (...x: unknown[]) => unknown>)[n](...a)) : (t as never)[n]) });
    const scoped = scopeStore(rpc as never, FAM, null);
    const out = await runWriteTool({ store: scoped as never, timeZone: "UTC", actor: AGENT }, "tasks_update", { id: "t1", title: "Renamed" }) as { held?: { taskId: string; message: string } };
    assert.equal(out.held?.taskId, "t1");
    assert.equal(out.held?.message, HELD_MESSAGE);
    assert.equal(store.readTask("t1")!.task.title, "Mine");
  });

  it("Dismiss leaves the task, and a newer turn expires the question", async () => {
    const { store } = await createTestTaskStore();
    upsert(store, "task", "t1", { title: "Mine", status: "open" }, HUMAN, null);
    upsert(store, "task", "t2", { title: "Other", status: "open" }, HUMAN, null);
    connect(store, "suggester");
    const one = upsert(store, "task", "t1", { title: "No" });
    assert.equal(answer(store, "t1", one.status === "held" ? one.seq : 0, "Dismiss").status, "applied");
    assert.equal(store.readTask("t1")!.task.title, "Mine");
    assert.ok(store.connectionActivity(FAM, 50, true).some((e) => e.kind === "held" && e.state === "dismissed"));

    const two = upsert(store, "task", "t2", { title: "Later" });
    store.push([{ clientOpId: opId(), op: "appendTurn", taskId: "t2", turn: { role: "user", step: "decide", note: "hm", ts: new Date().toISOString() } } as never], HUMAN);
    assert.ok(store.connectionActivity(FAM, 50, true).some((e) => e.kind === "held" && e.id === "t2" && e.state === "expired"));
    const late = answer(store, "t2", two.status === "held" ? two.seq : 0, "Apply");
    assert.equal(late.status === "rejected" && late.reason, "stale");
    assert.equal(store.readTask("t2")!.task.title, "Other");
  });

  it("the daily purge drops old answered and expired held changes, and those of a purged task (#1850)", async () => {
    const { store, db } = await createTestTaskStore();
    connect(store, "suggester");
    const held = (id: string) => {
      upsert(store, "task", id, { title: "Mine", status: "open" }, HUMAN, null);
      const r = upsert(store, "task", id, { title: `Proposed ${id}` });
      assert.equal(r.status, "held");
      return r.status === "held" ? r.seq : 0;
    };
    const rows = () => db.prepare("SELECT taskId FROM pending_changes ORDER BY taskId").all().map((r) => r.taskId);
    answer(store, "oldAnswered", held("oldAnswered"), "Dismiss");
    answer(store, "newAnswered", held("newAnswered"), "Dismiss");
    held("oldWaiting");
    held("oldExpired");
    store.push([{ clientOpId: opId(), op: "appendTurn", taskId: "oldExpired", turn: { role: "user", step: "decide", note: "hm", ts: new Date().toISOString() } } as never], HUMAN);
    held("purged");
    db.exec(`UPDATE pending_changes SET at = '2020-01-01T00:00:00Z' WHERE taskId != 'purged';
      UPDATE pending_changes SET settledAt = '2020-01-01T00:00:00Z' WHERE taskId = 'oldAnswered';
      UPDATE tasks SET deletedAt = '2020-01-01T00:00:00Z' WHERE id = 'purged'`);
    await store.alarm();
    assert.deepEqual(rows(), ["newAnswered", "oldWaiting"]);
  });
});
