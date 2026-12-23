import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// The record of agent outcomes (ADR 0099, docs/AGENT_SURFACE_SPEC.md
// "Outcomes"): counts only, in the transaction of the write they count.

const HUMAN = "app:mac-test";
const AGENT = "mcp:Claude";
const FAM = "fam_outcomes_1";
const NEW = "fam_outcomes_2";
const HASH = "0123456789abcdef0123456789abcdef";
const DAY_MS = 86_400_000;
const today = () => new Date().toISOString().slice(0, 10);
const ago = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
let seq = 0;
const opId = () => `outcome_${++seq}`;

type H = Awaited<ReturnType<typeof createTestTaskStore>>;
type Store = H["store"];

async function open(level = "full", existing?: H["db"]) {
  const h = await createTestTaskStore(existing);
  h.store.recordConnection(FAM, "client-1", "Claude", "tasks:read tasks:write");
  h.store.setConnectionAccess(FAM, { level });
  return h;
}
const push = (store: Store, ops: unknown[], actor = HUMAN, family: string | null = null, askKind: string | null = null) =>
  store.push(ops.map((op) => ({ clientOpId: opId(), ...(op as object) })) as never, actor, null, family, askKind).result.results;
const write = (store: Store, entity: string, id: string, fields: object, actor = HUMAN, family: string | null = null) => {
  const [r] = push(store, [{ op: "upsert", entity, id, fields }], actor, family);
  assert.ok(r.status === "applied" || r.status === "held", JSON.stringify(r));
  return r;
};
const agent = (store: Store, entity: string, id: string, fields: object) => write(store, entity, id, fields, AGENT, FAM);
const totals = (store: Store, family = FAM) => {
  const out: Record<string, number> = {};
  for (const { day, ...counts } of store.workOutcomes(family)) {
    assert.match(day, /^\d{4}-\d\d-\d\d$/);
    for (const [k, n] of Object.entries(counts)) if (n) out[k] = (out[k] ?? 0) + n;
  }
  return out;
};
const rows = (h: H, table: string) => h.db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
const handOff = (store: Store, id: string) => agent(store, "convo", id, { endState: "needs_verify", endStateNote: "Check it" });
const lastChange = (store: Store, id: string) => {
  const c = store.connectionActivity(FAM, 50).find((x) => x.kind === "change" && x.id === id);
  assert.ok(c && c.kind === "change");
  return c.rev;
};

describe("agent outcomes: work", () => {
  it("counts a change Activity can undo, once per client op", async () => {
    const { store } = await open();
    const op = { clientOpId: opId(), op: "upsert", entity: "task", id: "t1", fields: { title: "A", status: "open", source: "mcp" } };
    store.push([op] as never, AGENT, null, FAM);
    store.push([op] as never, AGENT, null, FAM);
    assert.deepEqual(totals(store), { changed: 1 });
    agent(store, "area", "a1", { title: "Area" });
    agent(store, "checklistItem", "c1", { taskId: "t1", title: "Step", checked: false, position: 1 });
    assert.deepEqual(totals(store), { changed: 3 });
    // No change, a turn, a hand-off, and a write with no connection.
    agent(store, "task", "t1", { title: "A" });
    push(store, [{ op: "appendTurn", taskId: "t1", turn: { role: "provider", step: "work", note: "Hi", ts: ago(0) } }], AGENT, FAM);
    handOff(store, "t1");
    push(store, [{ op: "upsert", entity: "task", id: "t2", fields: { title: "Old token", status: "open" } }], AGENT, null);
    write(store, "task", "t3", { title: "Mine", status: "open" });
    assert.deepEqual(totals(store), { changed: 3 });
  });

  it("counts an undo for the connection that made the change", async () => {
    const { store } = await open();
    write(store, "task", "t1", { title: "Mine", status: "open" });
    agent(store, "task", "t1", { title: "Theirs" });
    const rev = lastChange(store, "t1");
    assert.equal(store.undoAgentChange(FAM, rev, HUMAN).status, "undone");
    assert.equal(store.undoAgentChange(FAM, rev, HUMAN).status, "changed");
    push(store, [{ op: "delete", entity: "task", id: "t1" }], AGENT, FAM);
    assert.equal(store.undoAgentChange(FAM, lastChange(store, "t1"), HUMAN).status, "undone");
    assert.deepEqual(totals(store), { changed: 2, undone: 2 });
  });

  it("counts an accept once, by the convo write and by the done task", async () => {
    const { store } = await open();
    for (const id of ["t1", "t2"]) { agent(store, "task", id, { title: "Work", status: "open" }); handOff(store, id); }
    push(store, [
      { op: "upsert", entity: "convo", id: "t1", fields: { endState: "agent_assisted_done" } },
      { op: "upsert", entity: "task", id: "t1", fields: { status: "done" } },
      { op: "upsert", entity: "task", id: "t2", fields: { status: "done" } },
    ]);
    assert.deepEqual(totals(store), { changed: 2, accepted: 2 });
  });

  it("takes an accept and a send-back off their own day, and counts the next answer", async () => {
    const h = await open();
    const { store, db } = h;
    agent(store, "task", "t1", { title: "Work", status: "open" });
    handOff(store, "t1");
    write(store, "convo", "t1", { endState: "open", endStateNote: null, assignee: "claude" });
    assert.deepEqual(totals(store), { changed: 1, sent_back: 1 });
    // The send-back was two days ago.
    db.prepare("UPDATE agent_outcomes SET day = ? WHERE outcome = 'sent_back'").run(ago(2).slice(0, 10));
    db.prepare("UPDATE changes SET at = ? WHERE rev = (SELECT MAX(rev) FROM changes WHERE entity = 'convo')").run(ago(2));
    write(store, "convo", "t1", { endState: "needs_verify", endStateNote: "Check it" });
    assert.deepEqual(totals(store), { changed: 1 });
    write(store, "task", "t1", { status: "done" });
    assert.deepEqual(totals(store), { changed: 1, accepted: 1 });
    write(store, "task", "t1", { status: "open" });
    write(store, "convo", "t1", { endState: "needs_verify" });
    assert.deepEqual(totals(store), { changed: 1 });
  });

  it("counts no answer for a hand-off with no connection, nor for another member's done", async () => {
    const { store } = await open();
    for (const id of ["t1", "t2"]) write(store, "task", id, { title: "Work", status: "open" });
    handOff(store, "t1");
    write(store, "convo", "t1", { endState: "open" });
    write(store, "convo", "t1", { endState: "needs_verify", endStateNote: "x" }, AGENT, null);
    write(store, "convo", "t1", { endState: "open" });
    assert.deepEqual(totals(store), { sent_back: 1 });
    handOff(store, "t2");
    (store as never as { endReview(id: string, actor: string, now: string): void }).endReview("t2", "member:u2", ago(0));
    assert.deepEqual(totals(store), { sent_back: 1 });
  });

  it("counts the answer to a held change, not an expired one", async () => {
    const { store } = await open("suggester");
    const answer = (id: string, inReplyTo: number, chosen: string) =>
      push(store, [{ op: "appendTurn", taskId: id, turn: { role: "user", step: "decide", inReplyTo, answers: [{ chosen: [chosen] }], ts: ago(0) } }]);
    for (const id of ["t1", "t2", "t3"]) write(store, "task", id, { title: "Mine", status: "open" });
    const ask = (id: string) => { const r = agent(store, "task", id, { title: "Theirs" }); assert.equal(r.status, "held"); return (r as { seq: number }).seq; };
    answer("t1", ask("t1"), "Apply");
    assert.equal(store.readTask("t1")!.task.title, "Theirs");
    answer("t2", ask("t2"), "Dismiss");
    assert.deepEqual(totals(store), { changed: 1, held_applied: 1, held_dismissed: 1 });
    const asked = ask("t3");
    const say = (extra: object) => push(store, [{ op: "appendTurn", taskId: "t3", turn: { role: "user", step: "work", note: "Later", ts: ago(0), ...extra } }]);
    say({});
    say({ inReplyTo: asked });
    assert.deepEqual(totals(store), { changed: 1, held_applied: 1, held_dismissed: 1 });
  });
});

describe("agent outcomes: questions", () => {
  const question = (n: number) => ({ header: `Q${n}`, question: "Which one?", options: [{ label: "A", recommended: true }, { label: "B" }] });
  const ask = (store: Store, id: string, kinds: (string | null)[], family: string | null = FAM) => {
    const [r] = push(store, [{ op: "appendTurn", taskId: id, askKinds: kinds, turn: { role: "provider", step: "decide", questions: kinds.map((_, i) => question(i)), ts: ago(0) } }], AGENT, family);
    assert.equal(r.status, "applied");
    return (r as { seq: number }).seq;
  };
  const reply = (store: Store, id: string, inReplyTo: number, fields: object) =>
    push(store, [{ op: "appendTurn", taskId: id, turn: { role: "user", step: "decide", inReplyTo, ts: ago(0), ...fields } }])[0].status;
  const counts = (h: H) => Object.fromEntries(rows(h, "agent_outcomes").filter((r) => r.scope === "question").map((r) => [`${r.key}.${r.outcome}`, r.count]));

  it("counts each question with a kind on its own, and the first answer only", async () => {
    const h = await open();
    write(h.store, "task", "t1", { title: "Mine", status: "open" });
    const at = ask(h.store, "t1", ["file-task", "book-venue", "pick", null]);
    const answers = [{ chosen: ["A"] }, { chosen: ["B"] }, { chosen: ["A"], otherText: "Neither" }, { chosen: ["A"] }];
    assert.equal(reply(h.store, "t1", at, { answers }), "applied");
    assert.equal(reply(h.store, "t1", at, { answers }), "rejected");
    assert.deepEqual(counts(h), {
      "file-task.asked": 1, "book-venue.asked": 1, "pick.asked": 1,
      "file-task.recommended": 1, "book-venue.other_option": 1, "pick.other_typed": 1,
    });
    // An older client answers with the legacy field.
    assert.equal(reply(h.store, "t1", ask(h.store, "t1", ["file-task"]), { chosen: "A" }), "applied");
    assert.equal(counts(h)["file-task.recommended"], 2);
    // No connection, or not a kind: nothing.
    const before = counts(h);
    reply(h.store, "t1", ask(h.store, "t1", ["file-task"], null), { answers: [{ chosen: ["A"] }] });
    ask(h.store, "t1", ["Ask Dr. Jones"]);
    assert.deepEqual(counts(h), before);
    // The kind never leaves the store with the turn.
    assert.doesNotMatch(JSON.stringify([h.store.pull(0, 500), h.store.readTask("t1")]), /askKinds|file-task/);
  });

  it("has a streak after 5, and an undo of a change with that kind ends it", async () => {
    const h = await open();
    const { store } = h;
    write(store, "task", "t1", { title: "Mine", status: "open" });
    for (let i = 0; i < 5; i++) {
      assert.deepEqual(store.askStreaks(FAM), []);
      reply(store, "t1", ask(store, "t1", ["file-task"]), { answers: [{ chosen: ["A"] }] });
    }
    assert.deepEqual(store.askStreaks(FAM), ["file-task"]);
    push(store, [{ op: "upsert", entity: "task", id: "t1", fields: { title: "Theirs" } }], AGENT, FAM, "file-task");
    assert.doesNotMatch(JSON.stringify([store.history(null, null, null, 50), store.connectionActivity(FAM, 50, true)]), /askKind/);
    assert.equal(store.undoAgentChange(FAM, lastChange(store, "t1"), HUMAN).status, "undone");
    assert.deepEqual(store.askStreaks(FAM), []);
    assert.equal(counts(h)["file-task.undone"], 1);
    assert.equal(totals(store).undone, 1);
  });
});

describe("agent outcomes: proposals", () => {
  const propose = (store: Store, id: string, extra: object = {}, fields: object = {}) =>
    store.captureTask([{ clientOpId: opId(), op: "upsert", entity: "task", id, fields: { title: `Secret ${id}`, status: "open", source: "mcp", ...fields } }] as never, AGENT,
      { taskId: id, fromKeys: [], allowDuplicate: false, suggestion: true, proposalSource: { source: "email", groupHash: HASH }, ...extra } as never, FAM);
  const group = (store: Store) => store.proposalOutcomes({ source: "email", groupHash: HASH })!.group;
  const drop = (store: Store, id: string) => push(store, [{ op: "delete", entity: "task", id }]);
  const cancel = (store: Store, id: string) => write(store, "task", id, { status: "cancelled", dropReason: "user" });

  it("counts dismissals in a row, an accept, a first retitle, for source and group", async () => {
    const { store } = await open();
    for (const id of ["p1", "p2", "p3", "p4"]) propose(store, id);
    cancel(store, "p1"); drop(store, "p2"); drop(store, "p3");
    assert.deepEqual(group(store), { accepted: 0, dismissed: 3, retitled: 0, dismissedInARow: 3 });
    write(store, "task", "p4", { acknowledgedAt: ago(0) });
    write(store, "task", "p4", { title: "My words" });
    write(store, "task", "p4", { title: "My words again" });
    assert.deepEqual(store.proposalOutcomes({ source: "email", groupHash: HASH }), {
      windowDays: 90, source: { accepted: 1, dismissed: 3, retitled: 1 },
      group: { accepted: 1, dismissed: 3, retitled: 1, dismissedInARow: 0 },
    });
    assert.deepEqual(store.proposalOutcomes({ source: "email" }), { windowDays: 90, source: { accepted: 1, dismissed: 3, retitled: 1 } });
    assert.deepEqual(store.proposalOutcomes({ source: "chat" })!.source, { accepted: 0, dismissed: 0, retitled: 0 });
  });

  it("counts no late retitle, no title an Undo puts back, and no expired proposal", async () => {
    const h = await open();
    const { store } = h;
    for (const id of ["p1", "p2", "p3"]) propose(store, id);
    write(store, "task", "p1", { acknowledgedAt: ago(0) });
    h.db.prepare("UPDATE proposal_sources SET outcomeDay = ? WHERE taskId = 'p1'").run(ago(8).slice(0, 10));
    write(store, "task", "p1", { title: "Late" });
    write(store, "task", "p2", { acknowledgedAt: ago(0) });
    agent(store, "task", "p2", { title: "Agent's second try" });
    store.undoAgentChange(FAM, lastChange(store, "p2"), HUMAN);
    write(store, "task", "p3", { fadedAt: ago(0) });
    write(store, "task", "p3", { status: "cancelled", dropReason: "faded" });
    assert.deepEqual(group(store), { accepted: 2, dismissed: 0, retitled: 0, dismissedInARow: 0 });
  });

  it("takes a dismissal and an accept back, and counts the next answer", async () => {
    const h = await open();
    const { store } = h;
    for (const id of ["p1", "p2", "p3"]) propose(store, id);
    cancel(store, "p1"); drop(store, "p2");
    h.db.prepare("UPDATE proposal_sources SET outcomeDay = ? WHERE taskId = 'p1'").run(ago(3).slice(0, 10));
    h.db.prepare("INSERT INTO agent_outcomes SELECT holder, ?, scope, key, outcome, 1 FROM agent_outcomes WHERE scope = 'proposal'").run(ago(3).slice(0, 10));
    write(store, "task", "p1", { status: "open", dropReason: null });
    assert.deepEqual(rows(h, "agent_outcomes").filter((r) => r.scope === "proposal" && r.day !== today()), []);
    assert.equal(group(store)!.dismissedInARow, 0);
    push(store, [{ op: "upsert", entity: "task", id: "p2", fields: { touchedAt: ago(0) }, restore: true }]);
    write(store, "task", "p3", { status: "done", acknowledgedAt: ago(0) });
    assert.equal(group(store)!.accepted, 1);
    write(store, "task", "p3", { status: "open", acknowledgedAt: null });
    assert.equal(group(store)!.accepted, 0);
    drop(store, "p2");
    assert.equal(group(store)!.dismissedInARow, 1);
  });

  it("links only an uncommitted suggestion, and never a plain group", async () => {
    const h = await open();
    propose(h.store, "p1", { suggestion: false });
    propose(h.store, "p2", {}, { acknowledgedAt: ago(0) });
    propose(h.store, "p3", { proposalSource: { source: "email", groupHash: "clinic.example" } });
    propose(h.store, "p4", { proposalSource: { source: "clinic.example" } });
    assert.deepEqual(rows(h, "proposal_sources"), []);
    assert.equal(h.store.readTasks("open", 10).total, 4);
    assert.equal(h.store.proposalOutcomes({ source: "email", groupHash: "clinic.example" }), null);
  });

  it("holds no title and no task id, and shows nothing in sync or the summary", async () => {
    const h = await open();
    const { store, db } = h;
    propose(store, "p1");
    drop(store, "p1");
    propose(store, "p2");
    write(store, "task", "p2", { acknowledgedAt: ago(0) });
    agent(store, "task", "p2", { notes: "Secret notes" });
    for (const table of ["agent_outcomes", "agent_runs"]) {
      assert.ok(rows(h, table).length > 0);
      assert.doesNotMatch(JSON.stringify(rows(h, table)), /Secret|p1|p2/);
    }
    assert.deepEqual(Object.keys(rows(h, "agent_outcomes")[0]), ["holder", "day", "scope", "key", "outcome", "count"]);
    for (const r of rows(h, "proposal_sources")) {
      assert.deepEqual(Object.keys(r), ["taskId", "source", "groupHash", "at", "outcome", "outcomeDay", "retitled"]);
      assert.doesNotMatch(JSON.stringify(r), /Secret/);
    }
    const now = Date.now();
    const seen = () => JSON.stringify([store.pull(0, 500, true, true, true, true, true, true, true), store.accountSummary(now), store.readStatDays(), store.accessSummary(null, null, now)]);
    const before = seen();
    assert.doesNotMatch(before, new RegExp(`${HASH}|groupHash|askKind`));
    for (const table of ["agent_outcomes", "agent_runs", "proposal_sources"]) db.exec(`DELETE FROM ${table}`);
    assert.equal(seen(), before);
  });
});

describe("agent outcomes: the connection and the clock", () => {
  const seed = (h: H, holder: string, run: number, at: string) => {
    h.db.prepare("INSERT INTO agent_outcomes VALUES (?, ?, 'question', 'file-task', 'recommended', ?)").run(holder, at.slice(0, 10), run);
    h.db.prepare("INSERT INTO agent_runs VALUES (?, 'question', 'file-task', ?, ?)").run(holder, run, at);
  };

  it("moves the rows when a client pairs again, once, and deletes them on disconnect", async () => {
    const h = await open();
    const { store } = h;
    agent(store, "task", "t1", { title: "A", status: "open" });
    seed(h, FAM, 6, ago(0));
    store.recordConnection(NEW, "client-1", "Claude", "tasks:read tasks:write");
    push(store, [{ op: "upsert", entity: "task", id: "t2", fields: { title: "B", status: "open" } }], AGENT, NEW);
    store.inheritAccess(NEW, [FAM]);
    store.inheritAccess(NEW, [FAM]);
    assert.deepEqual(totals(store, NEW), { changed: 2 });
    assert.deepEqual(store.askStreaks(NEW), ["file-task"]);
    assert.deepEqual(store.workOutcomes(FAM), []);
    store.endSession(FAM);
    assert.deepEqual(totals(store, NEW), { changed: 2 });
    assert.equal(store.endAgent(NEW), true);
    assert.deepEqual([...rows(h, "agent_outcomes"), ...rows(h, "agent_runs")], []);
    // A late write of a connection that ended brings nothing back.
    push(store, [{ op: "upsert", entity: "task", id: "t3", fields: { title: "C", status: "open" } }], AGENT, NEW);
    assert.deepEqual(rows(h, "agent_outcomes"), []);
  });

  it("deletes after 90 days, and the rows of an expired connection", async () => {
    const h = await open();
    seed(h, FAM, 6, ago(91));
    h.db.prepare("INSERT INTO agent_outcomes VALUES ('', ?, 'proposal', 'email', 'dismissed', 1)").run(ago(89).slice(0, 10));
    h.db.prepare("INSERT INTO proposal_sources (taskId, source, at) VALUES ('old', 'email', ?), ('new', 'email', ?)").run(ago(91), ago(89));
    seed(h, "fam_gone", 6, ago(1));
    assert.deepEqual(h.store.askStreaks(FAM), []);
    await h.store.alarm();
    assert.deepEqual(rows(h, "agent_outcomes").map((r) => r.outcome), ["dismissed"]);
    assert.deepEqual(rows(h, "agent_runs"), []);
    assert.deepEqual(rows(h, "proposal_sources").map((r) => r.taskId), ["new"]);
  });

  it("loses the count, never the write, when counting fails", async () => {
    const h = await open();
    h.db.exec("DROP TABLE agent_outcomes; DROP TABLE agent_runs; DROP TABLE proposal_sources");
    agent(h.store, "task", "t1", { title: "A", status: "open" });
    handOff(h.store, "t1");
    write(h.store, "task", "t1", { status: "done" });
    assert.equal(h.store.readTask("t1")!.task.status, "done");
    assert.equal(h.store.readTask("t1")!.convo!.endState, "agent_assisted_done");
  });

  it("rolls back a count that fails halfway", async () => {
    const h = await open();
    h.store.captureTask([{ clientOpId: opId(), op: "upsert", entity: "task", id: "p1", fields: { title: "P", status: "open", source: "mcp" } }] as never, AGENT,
      { taskId: "p1", fromKeys: [], allowDuplicate: false, suggestion: true, proposalSource: { source: "email" } }, FAM);
    h.db.exec("DROP TABLE agent_runs");
    push(h.store, [{ op: "delete", entity: "task", id: "p1" }]);
    assert.equal(h.store.readTask("p1"), null);
    assert.deepEqual(rows(h, "agent_outcomes").filter((r) => r.scope === "proposal"), []);
  });
});

describe("agent outcomes: the one-time fill", () => {
  /// A store with history, as it was before the counters.
  async function legacy() {
    const h = await open();
    const { store, db } = h;
    write(store, "task", "t1", { title: "Mine", status: "open" });
    agent(store, "task", "t1", { title: "Theirs" });
    store.undoAgentChange(FAM, lastChange(store, "t1"), HUMAN);
    push(store, [{ op: "delete", entity: "task", id: "t1" }], AGENT, FAM);
    store.undoAgentChange(FAM, lastChange(store, "t1"), HUMAN);
    agent(store, "task", "t2", { title: "Work", status: "open" });
    handOff(store, "t2");
    store.setConnectionAccess(FAM, { level: "suggester" });
    const held = agent(store, "task", "t1", { title: "Again" }) as { seq: number };
    push(store, [{ op: "appendTurn", taskId: "t1", turn: { role: "user", step: "decide", inReplyTo: held.seq, answers: [{ chosen: ["Apply"] }], ts: ago(0) } }]);
    const live = totals(store);
    assert.deepEqual(live, { changed: 4, undone: 2, held_applied: 1 });
    db.exec("DROP TABLE agent_outcomes; DROP TABLE agent_runs; DROP TABLE proposal_sources; DELETE FROM meta WHERE key = 'agentOutcomesV1'; ALTER TABLE changes DROP COLUMN askKind; ALTER TABLE turns DROP COLUMN askKinds");
    return { ...h, live };
  }

  it("counts what the live rules count, once", async () => {
    const { db, live } = await legacy();
    const { store } = await createTestTaskStore(db);
    assert.deepEqual(totals(store), live);
    agent(store, "task", "t3", { title: "New", status: "open" });
    const again = await createTestTaskStore(db);
    assert.deepEqual(totals(again.store), { ...live, changed: 5 });
    // A restored backup has no guard key: the fill replaces, it never adds.
    db.exec("DELETE FROM meta WHERE key = 'agentOutcomesV1'");
    assert.deepEqual(totals((await createTestTaskStore(db)).store), { ...live, changed: 5 });
  });

  it("skips old rows and connections that are gone", async () => {
    const { db } = await legacy();
    db.prepare("UPDATE changes SET at = ?").run(ago(91));
    db.prepare("UPDATE pending_changes SET settledAt = ?").run(ago(91));
    assert.deepEqual(totals((await createTestTaskStore(db)).store), {});
    db.prepare("UPDATE changes SET at = ?").run(ago(1));
    db.exec("DELETE FROM connections; DELETE FROM meta WHERE key = 'agentOutcomesV1'");
    const h = await createTestTaskStore(db);
    assert.deepEqual(rows(h, "agent_outcomes"), []);
  });

  it("a failed fill opens the store, and is not tried again", async () => {
    const { db } = await legacy();
    db.exec("UPDATE changes SET fields = 'not json'");
    const { store } = await createTestTaskStore(db);
    assert.deepEqual(store.workOutcomes(FAM), []);
    assert.equal((db.prepare("SELECT value FROM meta WHERE key = 'agentOutcomesV1'").get() as { value: number }).value, 2);
    write(store, "task", "t9", { title: "Still works", status: "open" });
  });
});
