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

describe("agent access: pause one agent (#1916)", () => {
  const FAM2 = "fam_access_test_2";
  const AGENT2 = "mcp:Codex";
  const EXEC_CTX = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
  const TEST_SIGNING_KEY = Buffer.alloc(32, 9).toString("base64");

  it("refuses the paused agent's claim, writes, attachment reads and queues with agent_paused while a second agent works", async () => {
    const { store } = await createTestTaskStore();
    const { REFUSALS } = await import("../src/errors.ts");
    const { runAgentTool } = await import("../src/shadow/agent.ts");
    const { getAttachment } = await import("../src/shadow/attachments.ts");
    const { orientation } = await import("../src/shadow/mcp.ts");

    upsert(store, "area", "a-work", { title: "Work" }, HUMAN, null);
    upsert(store, "task", "t1", { title: "Mine", status: "open", area: "a-work" }, HUMAN, null);
    upsert(store, "task", "t2", { title: "Second", status: "open", area: "a-work" }, HUMAN, null);
    connect(store, "full", ["a-work"]);
    store.recordConnection(FAM2, "client-2", "Codex", "tasks:read tasks:write");

    assert.equal(store.setConnectionPaused(FAM, true, HUMAN), true);
    const summary = store.accessSummary(null, null, Date.now());
    const c1 = summary.connections.find((c) => c.id === FAM);
    const c2 = summary.connections.find((c) => c.id === FAM2);
    assert.equal(c1?.paused, true);
    assert.equal(c1?.level, "full");
    assert.deepEqual(c1?.access.areas, ["a-work"]);
    assert.equal(c2?.paused, false);

    // Paused agent: claim and writes refused with agent_paused, retryable false, hint names this agent.
    assert.equal(REFUSALS.agent_paused.retryable, false);
    assert.match(REFUSALS.agent_paused.hint, /this agent/i);
    const claim1 = store.claim("t1", "Claude@client-1", 60_000, AGENT, null, FAM);
    assert.deepEqual(claim1, { ok: false, reason: "agent_paused" });
    const write1 = upsert(store, "task", "t1", { title: "Nope" }, AGENT, FAM);
    assert.equal(write1.status, "rejected");
    if (write1.status === "rejected") {
      assert.equal(write1.reason, "agent_paused");
      assert.equal(write1.rule, REFUSALS.agent_paused.hint);
    }

    // Scoped store: attachment read throws agent_paused; agent events reports paused; reads still work.
    const rpc = new Proxy(store, {
      get: (t, n: string) => (typeof (t as never)[n] === "function" ? (...a: unknown[]) => Promise.resolve((t as never as Record<string, (...x: unknown[]) => unknown>)[n](...a)) : (t as never)[n]),
    });
    const scoped1 = scopeStore(rpc as never, FAM, ["a-work"]);
    const scoped2 = scopeStore(rpc as never, FAM2, null);
    assert.equal(await scoped1.pauseRefusal(), "agent_paused");
    assert.equal(await scoped2.pauseRefusal(), null);
    assert.equal((await scoped1.readTasks("open", 100)).rows.length, 2, "reads stay allowed while paused");
    await assert.rejects(
      () => getAttachment({} as never, scoped1, "u1", { task_id: "t1", attachment_id: "att-1" }),
      (err: { code?: string }) => err.code === "agent_paused",
    );
    const events1 = await runAgentTool(scoped1, "client-1", "tasks_agent_events", {}, null, FAM) as { paused: boolean };
    assert.equal(events1.paused, true);
    const events2 = await runAgentTool(scoped2, "client-2", "tasks_agent_events", {}, null, FAM2) as { paused: boolean };
    assert.equal(events2.paused, false);
    const orient1 = orientation([], null, null, store.connectionAccess(FAM), true, [], (await scoped1.pauseRefusal()) !== null);
    assert.equal(orient1.access.paused, true);
    const orient2 = orientation([], null, null, store.connectionAccess(FAM2), true, [], (await scoped2.pauseRefusal()) !== null);
    assert.equal(orient2.access.paused, false);

    // Second agent claims and writes normally.
    const claim2 = store.claim("t1", "Codex@client-2", 60_000, AGENT2, null, FAM2);
    assert.equal(claim2.ok, true);
    const write2 = upsert(store, "task", "t2", { title: "Updated by Codex" }, AGENT2, FAM2);
    assert.equal(write2.status, "applied");

    // Resuming restores writes and keeps level & lists.
    assert.equal(store.setConnectionPaused(FAM, false, HUMAN), true);
    assert.equal(store.connectionAccess(FAM)?.paused, false);
    assert.equal(store.connectionAccess(FAM)?.level, "full");
    assert.deepEqual(store.connectionAccess(FAM)?.areas, ["a-work"]);
    assert.equal(upsert(store, "task", "t2", { title: "Updated by Claude" }, AGENT, FAM).status, "applied");
  });

  it("pausing releases active claims so another agent can take the task, and hides level offers until resumed", async () => {
    const { store, db } = await createTestTaskStore();
    upsert(store, "task", "t1", { title: "Work", status: "open" }, HUMAN, null);
    connect(store, "assistant");
    store.recordConnection(FAM2, "client-2", "Codex", "tasks:read tasks:write");

    // Agent 1 claims t1; Agent 2 sees it held.
    assert.equal(store.claim("t1", "Claude@client-1", 60_000, AGENT, null, FAM).ok, true);
    const held = store.claim("t1", "Codex@client-2", 60_000, AGENT2, null, FAM2);
    assert.equal(held.ok, false);
    if (!held.ok) assert.equal(held.reason, "held");

    // Give Agent 1 a level offer (20 changes).
    const today = new Date().toISOString().slice(0, 10);
    db.prepare("INSERT INTO agent_outcomes VALUES (?, ?, 'work', '', 'changed', 19)").run(FAM, today);
    upsert(store, "task", "t-offer", { title: "Offer trigger", status: "open" }, AGENT, FAM);
    const beforeOffers = store.pull(0, 500, true, true, true, true, true, true, false, true).levelOffers!;
    assert.equal(beforeOffers.length, 1);

    // Pause Agent 1: claim is released, Agent 2 can claim t1, offer disappears and Allow is refused.
    assert.equal(store.setConnectionPaused(FAM, true, HUMAN), true);
    assert.equal(store.readTask("t1")?.convo?.claimedBy ?? null, null);
    assert.equal(store.claim("t1", "Codex@client-2", 60_000, AGENT2, null, FAM2).ok, true);
    assert.deepEqual(store.pull(0, 500, true, true, true, true, true, true, false, true).levelOffers, []);
    assert.equal(store.answerLevelOffer(FAM, beforeOffers[0].id, "allow").status, "paused");

    // Resume Agent 1: level offer returns.
    assert.equal(store.setConnectionPaused(FAM, false, HUMAN), true);
    const afterOffers = store.pull(0, 500, true, true, true, true, true, true, false, true).levelOffers!;
    assert.equal(afterOffers.length, 1);
    assert.equal(afterOffers[0].id, beforeOffers[0].id);
  });

  it("re-pairing preserves pause alongside level and lists", async () => {
    const { store } = await createTestTaskStore();
    upsert(store, "area", "a-work", { title: "Work" }, HUMAN, null);
    upsert(store, "task", "t1", { title: "Mine", status: "open", area: "a-work" }, HUMAN, null);
    connect(store, "full", ["a-work"]);
    store.setConnectionPaused(FAM, true, HUMAN);

    store.recordConnection("fam_repaired", "client-1", "Claude", "tasks:read tasks:write");
    assert.equal(store.connectionAccess("fam_repaired")?.paused, false);
    store.inheritAccess("fam_repaired", [FAM]);
    assert.equal(store.connectionAccess("fam_repaired")?.paused, true);
    assert.equal(store.connectionAccess("fam_repaired")?.level, "full");
    assert.deepEqual(store.connectionAccess("fam_repaired")?.areas, ["a-work"]);
    const denied = upsert(store, "task", "t1", { title: "Sneak" }, AGENT, "fam_repaired");
    assert.equal(denied.status === "rejected" && denied.reason, "agent_paused");
    const claim = store.claim("t1", "Claude@client-1", 60_000, AGENT, null, "fam_repaired");
    assert.deepEqual(claim, { ok: false, reason: "agent_paused" });
  });

  it("Resume all does not unpause an agent paused individually, and Pause all wins while active", async () => {
    const { store } = await createTestTaskStore();
    upsert(store, "task", "t1", { title: "Mine", status: "open" }, HUMAN, null);
    connect(store, "assistant");
    store.recordConnection(FAM2, "client-2", "Codex", "tasks:read tasks:write");

    store.setConnectionPaused(FAM, true, HUMAN);
    // Pause all agents: both agents get `paused` (all-agents state shows first).
    store.push([{ clientOpId: opId(), op: "upsert", entity: "setting", id: "agentsPaused", fields: { value: true } } as never], HUMAN);
    assert.equal(store.pauseRefusal(FAM), "paused");
    assert.equal(store.pauseRefusal(FAM2), "paused");
    assert.deepEqual(store.claim("t1", "Claude@c1", 60_000, AGENT, null, FAM), { ok: false, reason: "paused" });
    assert.deepEqual(store.claim("t1", "Codex@c2", 60_000, AGENT2, null, FAM2), { ok: false, reason: "paused" });

    // Resume all agents: Agent 2 works again; Agent 1 stays paused alone.
    store.push([{ clientOpId: opId(), op: "upsert", entity: "setting", id: "agentsPaused", fields: { value: false } } as never], HUMAN);
    assert.equal(store.pauseRefusal(FAM), "agent_paused");
    assert.equal(store.pauseRefusal(FAM2), null);
    assert.equal(store.connectionAccess(FAM)?.paused, true);
    assert.deepEqual(store.claim("t1", "Claude@c1", 60_000, AGENT, null, FAM), { ok: false, reason: "agent_paused" });
    assert.equal(store.claim("t1", "Codex@c2", 60_000, AGENT2, null, FAM2).ok, true);
  });

  it("PATCH /v1/access/connections/:id pauses and resumes for an app session, and an agent cannot unpause itself", async () => {
    const { store } = await createTestTaskStore();
    const { ensureSession } = await import("./taskStoreHarness.ts");
    const { api } = await import("../src/api/routes.ts");
    const { signAccessToken } = await import("../src/api/session.ts");
    const { sha256Base64Url } = await import("../src/util.ts");

    const tokens = new Map<string, string>();
    const env = {
      API_PUBLIC_URL: "https://api.septena.app",
      ENTITLEMENT_ENFORCE: "false",
      SESSION_SIGNING_KEY: TEST_SIGNING_KEY,
      TOKENS: {
        async get(k: string) { return tokens.get(k) ?? null; },
        async put(k: string, v: string) { tokens.set(k, v); },
        async delete(k: string) { tokens.delete(k); },
      },
      STATE: { async get() { return null; }, async put() {}, async delete() {} },
      CLIENTS: { async get() { return null; }, async put() {}, async delete() {} },
      TASK_STORE: {
        idFromName(name: string) { return name; },
        get() {
          return new Proxy({}, {
            get(_t, prop: string) {
              return async (...args: unknown[]) => (store as unknown as Record<string, (...a: unknown[]) => unknown>)[prop](...args);
            },
          });
        },
      },
    } as never;

    connect(store, "assistant");
    ensureSession(store, "sid-1");
    const appAuth = `Bearer ${await signAccessToken(env, "u1", "sid-1")}`;
    const agentToken = "sm1.agent_cannot_unpause_itself";
    tokens.set(`v2:access:${await sha256Base64Url(agentToken)}`, JSON.stringify({
      userId: "u1", clientId: "client-1", familyId: FAM, scope: "tasks:read tasks:write", expiresAt: Date.now() + 3600_000,
    }));

    // App session pauses the agent.
    const pauseRes = await api.fetch(new Request(`https://api.septena.app/access/connections/${FAM}`, {
      method: "PATCH",
      headers: { Authorization: appAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ paused: true }),
    }), env, EXEC_CTX);
    assert.equal(pauseRes.status, 204);
    assert.equal(store.connectionAccess(FAM)?.paused, true);

    // Agent token cannot call PATCH /v1/access/connections/:id to unpause itself.
    const agentRes = await api.fetch(new Request(`https://api.septena.app/access/connections/${FAM}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${agentToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ paused: false }),
    }), env, EXEC_CTX);
    assert.equal(agentRes.status, 401);
    assert.equal(store.connectionAccess(FAM)?.paused, true);

    // Agent also cannot clear agentsPaused via push.
    const pushRes = store.push(
      [{ clientOpId: opId(), op: "upsert", entity: "setting", id: "agentsPaused", fields: { value: false } } as never],
      AGENT, null, FAM,
    ).result.results[0];
    assert.equal(pushRes.status === "rejected" && pushRes.reason, "human_only:agentsPaused");

    // App session resumes the agent.
    const resumeRes = await api.fetch(new Request(`https://api.septena.app/access/connections/${FAM}`, {
      method: "PATCH",
      headers: { Authorization: appAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ paused: false }),
    }), env, EXEC_CTX);
    assert.equal(resumeRes.status, 204);
    assert.equal(store.connectionAccess(FAM)?.paused, false);
  });
});
