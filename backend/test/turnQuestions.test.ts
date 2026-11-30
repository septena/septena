import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// Structured agent questions and answers on conversation turns (ADR 0071,
// docs/AGENT_QUESTIONS_SPEC.md §1): the shape rules, the alignment of answers
// with the questions they answer, and the legacy fields the server writes.

const { zTurn } = await import("../src/store/ops.ts");
const { zWriteArgs, runWriteTool } = await import("../src/shadow/writes.ts");

const HUMAN = "app:ios";
const AGENT = "mcp:Claude Code";
type Store = Awaited<ReturnType<typeof createTestTaskStore>>["store"];

let n = 0;
const opId = () => `qop_${++n}`;
const ts = () => new Date().toISOString();

function rpcFor(store: Store) {
  return new Proxy({}, {
    get: (_t, name) => async (...a: unknown[]) => (store as unknown as Record<string, (...x: unknown[]) => unknown>)[name as string](...a),
  }) as never;
}

const venue = {
  header: "Venue",
  question: "Where should the offsite be?",
  options: [
    { label: "Lisbon", description: "Direct flights for everyone.", recommended: true },
    { label: "Berlin", description: "Hotels cost more." },
  ],
};
const days = {
  header: "Days",
  question: "Which days work?",
  multiSelect: true,
  options: [{ label: "Monday" }, { label: "Tuesday" }, { label: "Wednesday" }],
};

async function harness() {
  const { store } = await createTestTaskStore();
  const run = (actor: string, args: Record<string, unknown>) =>
    runWriteTool({ store: rpcFor(store), timeZone: "UTC", actor } as never, "tasks_thread_append", args) as Promise<{ seq?: number }>;
  const push = (actor: string, turn: Record<string, unknown>) =>
    store.push([{ clientOpId: opId(), op: "appendTurn", taskId: "t1", turn: { ts: ts(), ...turn } } as never], actor).result.results[0] as
      { status: string; reason?: string; rule?: string; seq?: number };
  const r = store.push([{ clientOpId: opId(), op: "upsert", entity: "task", id: "t1", fields: { title: "Plan the offsite", status: "open" } } as never], HUMAN);
  assert.equal(r.result.results[0].status, "applied");
  const turns = () => store.readTask("t1")!.turns as Array<Record<string, unknown>>;
  return { store, run, push, turns };
}

describe("turn questions: shape", () => {
  const base = { role: "provider", step: "decide", ts: ts() };

  it("accepts 1 to 4 questions with 2 to 4 options", () => {
    assert.ok(zTurn.safeParse({ ...base, questions: [venue, days] }).success);
  });

  const refused: Array<[string, Record<string, unknown>]> = [
    ["no questions", { ...base, questions: [] }],
    ["five questions", { ...base, questions: [venue, venue, venue, venue, venue] }],
    ["one option", { ...base, questions: [{ ...venue, options: [venue.options[0]] }] }],
    ["five options", { ...base, questions: [{ ...venue, options: ["a", "b", "c", "d", "e"].map((label) => ({ label })) }] }],
    ["a long header", { ...base, questions: [{ ...venue, header: "Thirteen char" }] }],
    ["a long label", { ...base, questions: [{ ...venue, options: [{ label: "x".repeat(81) }, { label: "y" }] }] }],
    ["a long description", { ...base, questions: [{ ...venue, options: [{ label: "x", description: "d".repeat(301) }, { label: "y" }] }] }],
    ["a label twice", { ...base, questions: [{ ...venue, options: [{ label: "Lisbon" }, { label: "lisbon" }] }] }],
    ["two recommended", { ...base, questions: [{ ...venue, options: [{ label: "a", recommended: true }, { label: "b", recommended: true }] }] }],
    ["an Other option", { ...base, questions: [{ ...venue, options: [{ label: "Lisbon" }, { label: "other" }] }] }],
    ["an Other… option", { ...base, questions: [{ ...venue, options: [{ label: "Lisbon" }, { label: "Other…" }] }] }],
    ["both shapes", { ...base, questions: [venue], question: "Where?", options: ["Lisbon", "Berlin"] }],
    ["questions on a user turn", { ...base, role: "user", questions: [venue] }],
    ["answers on a provider turn", { ...base, answers: [{ chosen: ["Lisbon"] }], inReplyTo: 1 }],
    ["answers without inReplyTo", { ...base, role: "user", answers: [{ chosen: ["Lisbon"] }] }],
    ["an empty answer", { ...base, role: "user", inReplyTo: 1, answers: [{ chosen: [] }] }],
    ["an unknown field", { ...base, questions: [{ ...venue, kind: "x" }] }],
  ];
  for (const [name, turn] of refused) {
    it(`refuses ${name}`, () => assert.equal(zTurn.safeParse(turn).success, false));
  }

  it("the MCP arguments name the field", () => {
    const r = zWriteArgs.tasks_thread_append.safeParse({ id: "t1", turn: { role: "provider", step: "decide", questions: [{ ...venue, header: "Thirteen char" }] } });
    assert.equal(r.success, false);
    assert.match(JSON.stringify(r.error!.issues.map((i) => i.path)), /header/);
  });
});

describe("turn questions: store", () => {
  it("writes the legacy question and options from the questions", async () => {
    const h = await harness();
    await h.run(AGENT, { id: "t1", turn: { role: "provider", step: "decide", questions: [venue, days] } });
    const [t] = h.turns();
    assert.equal(t.question, "Where should the offsite be? (+1 more)");
    assert.deepEqual(t.options, ["Lisbon", "Berlin"]);
    assert.deepEqual((t.questions as unknown[]).length, 2);
    assert.equal((t.questions as Array<{ options: Array<{ recommended?: boolean }> }>)[0].options[0].recommended, true);
  });

  it("one question keeps its text", async () => {
    const h = await harness();
    await h.run(AGENT, { id: "t1", turn: { role: "provider", step: "decide", questions: [venue] } });
    assert.equal(h.turns()[0].question, "Where should the offsite be?");
  });

  it("pull carries questions and answers as JSON and omits them when absent", async () => {
    const h = await harness();
    await h.run(AGENT, { id: "t1", turn: { role: "provider", step: "decide", questions: [venue] } });
    h.push(HUMAN, { role: "user", step: "decide", inReplyTo: 1, answers: [{ chosen: ["Berlin"] }] });
    h.push(HUMAN, { role: "user", step: "work", note: "thanks" });
    const rows = h.store.pull(0, 1000).changes.filter((c: { entity: string }) => c.entity === "turn").map((c: { row: Record<string, unknown> }) => c.row);
    assert.ok(Array.isArray(rows[0].questions));
    assert.deepEqual(rows[1].answers, [{ chosen: ["Berlin"] }]);
    assert.equal("questions" in rows[2], false);
    assert.equal("answers" in rows[2], false);
  });

  it("writes the legacy chosen and otherText from the first answer", async () => {
    const h = await harness();
    await h.run(AGENT, { id: "t1", turn: { role: "provider", step: "decide", questions: [days, venue] } });
    const r = h.push(HUMAN, {
      role: "user", step: "decide", inReplyTo: 1,
      answers: [{ chosen: ["Monday", "Wednesday"], otherText: "not before 10" }, { chosen: ["Lisbon"] }],
    });
    assert.equal(r.status, "applied");
    const t = h.turns()[1];
    assert.equal(t.chosen, "Monday, Wednesday");
    assert.equal(t.otherText, "not before 10");
  });

  it("an Other answer has no chosen label", async () => {
    const h = await harness();
    await h.run(AGENT, { id: "t1", turn: { role: "provider", step: "decide", questions: [venue] } });
    assert.equal(h.push(HUMAN, { role: "user", step: "decide", inReplyTo: 1, answers: [{ otherText: "Porto" }] }).status, "applied");
    const t = h.turns()[1];
    assert.equal(t.otherText, "Porto");
    assert.equal("chosen" in t, false);
  });

  it("a legacy answer to a questions turn stays valid", async () => {
    const h = await harness();
    await h.run(AGENT, { id: "t1", turn: { role: "provider", step: "decide", questions: [venue, days] } });
    assert.equal(h.push(HUMAN, { role: "user", step: "decide", inReplyTo: 1, chosen: "Lisbon" }).status, "applied");
  });

  it("answers to a legacy turn read it as one single-select question", async () => {
    const h = await harness();
    await h.run(AGENT, { id: "t1", turn: { role: "provider", step: "decide", question: "Which week?", options: ["Week 1", "Week 2"] } });
    assert.equal(h.push(HUMAN, { role: "user", step: "decide", inReplyTo: 1, answers: [{ chosen: ["Week 1", "Week 2"] }] }).status, "rejected");
    assert.equal(h.push(HUMAN, { role: "user", step: "decide", inReplyTo: 1, answers: [{ chosen: ["Week 2"] }] }).status, "applied");
    assert.equal(h.turns()[1].chosen, "Week 2");
  });

  const misaligned: Array<[string, unknown[], RegExp]> = [
    ["too few answers", [{ chosen: ["Monday"] }], /1 answer\(s\) for 2 question/],
    ["an unknown label", [{ chosen: ["Friday"] }, { chosen: ["Lisbon"] }], /"Friday" is not an option/],
    ["two labels on a single-select question", [{ chosen: ["Monday"] }, { chosen: ["Lisbon", "Berlin"] }], /single-select/],
    ["a label chosen twice", [{ chosen: ["Monday", "Monday"] }, { chosen: ["Lisbon"] }], /chosen twice/],
  ];
  for (const [name, answers, message] of misaligned) {
    it(`refuses ${name}`, async () => {
      const h = await harness();
      await h.run(AGENT, { id: "t1", turn: { role: "provider", step: "decide", questions: [days, venue] } });
      const r = h.push(HUMAN, { role: "user", step: "decide", inReplyTo: 1, answers });
      assert.equal(r.status, "rejected");
      assert.equal(r.reason, "invalid_arguments");
      assert.match(r.rule ?? "", message);
      assert.equal(h.turns().length, 1);
    });
  }

  it("refuses answers to a turn that asks nothing, with a clear MCP refusal", async () => {
    const h = await harness();
    await h.run(AGENT, { id: "t1", turn: { role: "provider", step: "work", note: "Started." } });
    await assert.rejects(
      h.run(AGENT, { id: "t1", turn: { role: "user", step: "decide", inReplyTo: 1, answers: [{ chosen: ["x"] }] } }),
      (e: Error & { code?: string }) => e.code === "invalid_arguments" && /asks no question/.test(e.message),
    );
  });

  it("the store refuses a bad shape that skipped the schema", async () => {
    const h = await harness();
    const r = h.push(AGENT, { role: "provider", step: "decide", questions: [{ ...venue, options: [{ label: "Other" }, { label: "Lisbon" }] }] });
    assert.equal(r.status, "rejected");
    assert.match(r.rule ?? "", /Other/);
  });

  it("a questions turn is an open question that ends the claim", async () => {
    const h = await harness();
    await h.run(AGENT, { id: "t1", turn: { role: "provider", step: "decide", questions: [venue] } });
    assert.equal(h.store.readOpenQuestions(10).rows.length, 1);
    h.push(HUMAN, { role: "user", step: "decide", inReplyTo: 1, answers: [{ chosen: ["Lisbon"] }] });
    assert.equal(h.store.readOpenQuestions(10).rows.length, 0);
  });
});

describe("turn questions: migration", () => {
  it("an existing turns table gains the questions and answers columns", async () => {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE turns (
      taskId TEXT NOT NULL, seq INTEGER NOT NULL,
      role TEXT NOT NULL, step TEXT NOT NULL, provider TEXT, confidence REAL,
      question TEXT, options TEXT, chosen TEXT, otherText TEXT,
      inReplyTo INTEGER, note TEXT, ts TEXT NOT NULL,
      rev INTEGER NOT NULL, updatedAt TEXT NOT NULL,
      PRIMARY KEY (taskId, seq)
    )`);
    await createTestTaskStore(db);
    const cols = (db.prepare("PRAGMA table_info(turns)").all() as Array<{ name: string }>).map((r) => r.name);
    assert.ok(cols.includes("questions"));
    assert.ok(cols.includes("answers"));
  });
});
