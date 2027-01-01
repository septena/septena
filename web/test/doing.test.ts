import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { ensureCoreReady } from "../src/lib/core/index.ts";
import {
  agentRequestTimeMs,
  countAgentRequestsSince,
  currentDo,
  doCountForTask,
  doMinutes,
  doRingFill,
  doRulesInput,
  hasChecklist,
  lastDoNote,
  nextDoEnded,
  type DoEnded,
  type DoState,
} from "../src/lib/doing.ts";
import { SURFACES_CATALOG, registryText } from "../src/lib/generated/registries.ts";
import type { LocalMutation } from "../src/lib/store/db.ts";
import { WebSyncEngine } from "../src/lib/sync/engine.ts";
import type { SeptenaApiClient } from "../src/lib/api/client.ts";
import type { LocalStore } from "../src/lib/store/db.ts";
import type { ChecklistItemRow, DoSessionRow, OutboxOp, PullResponse, StoreSnapshot, TaskRow } from "../src/lib/types.ts";

// Do on web (docs/DO_SPEC.md, issue #522). The rules are the core's; these
// tests check what the web reads for the core and what its gestures write.

const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ms: number) => new Date(ms).toISOString();

function task(id: string, fields: Partial<TaskRow> = {}): TaskRow {
  return { id, title: `Task ${id}`, status: "open", ...fields };
}

function session(id: string, taskId: string, startedMs: number, fields: Partial<DoSessionRow> = {}): DoSessionRow {
  return { id, taskId, startedAt: iso(startedMs), ...fields };
}

before(async () => {
  await ensureCoreReady();
});

describe("doRulesInput", () => {
  it("is empty when no Do is open", () => {
    const rows = [session("d1", "t1", 0, { endedAt: iso(MIN), exit: "done" })];
    assert.deepEqual(doRulesInput(rows, [task("t1")]), []);
  });

  it("takes every open row and every row that started after the oldest open one", () => {
    const rows = [
      session("old", "t1", 0, { endedAt: iso(MIN), exit: "stopped" }),
      session("open", "t1", 10 * MIN),
      session("later", "t2", 20 * MIN, { endedAt: iso(30 * MIN), exit: "done" }),
      session("gone", "t2", 25 * MIN, { deletedAt: iso(26 * MIN) }),
    ];
    const input = doRulesInput(rows, [task("t1"), task("t2")]);
    assert.deepEqual(input.map((r) => r.id), ["open", "later"]);
    assert.equal(input[1].endedAt, iso(30 * MIN));
  });

  it("reads a missing task as open and a deleted or faded task as gone", () => {
    const rows = [session("a", "missing", 0), session("b", "deleted", MIN), session("c", "faded", 2 * MIN), session("d", "done", 3 * MIN)];
    const tasks = [task("deleted", { deletedAt: iso(0) }), task("faded", { fadedAt: iso(0) }), task("done", { status: "done" })];
    const status = Object.fromEntries(doRulesInput(rows, tasks).map((r) => [r.id, r.taskStatus]));
    assert.deepEqual(status, { a: "open", b: null, c: null, d: "done" });
  });
});

describe("the time a Do shows", () => {
  const counting: DoState = {
    sessionId: "d", taskId: "t", title: "T", startedMs: 0, plannedMinutes: null, plannedEndMs: null, staleAtMs: 4 * HOUR, isStale: false,
  };
  const planned: DoState = { ...counting, plannedMinutes: 25, plannedEndMs: 25 * MIN };

  it("counts up in whole minutes without a length", () => {
    assert.equal(doMinutes(counting, 0), 0);
    assert.equal(doMinutes(counting, 12 * MIN + 59_000), 12);
  });

  it("counts down to a planned end, then up from the start", () => {
    assert.equal(doMinutes(planned, 0), 25);
    assert.equal(doMinutes(planned, 10 * MIN + 1), 15);
    assert.equal(doMinutes(planned, 30 * MIN), 30);
  });

  it("empties the ring over a planned length and fills it once an hour without one", () => {
    assert.equal(doRingFill(planned, 0), 1);
    assert.equal(doRingFill(planned, 12.5 * MIN), 0.5);
    assert.equal(doRingFill(counting, 15 * MIN), 0.25);
    assert.equal(doRingFill(counting, HOUR + 30 * MIN), 0.5);
  });
});

describe("task reads", () => {
  it("counts the task's Do rows, the open one included", () => {
    const rows = [
      session("a", "t1", 0, { endedAt: iso(MIN), exit: "stopped" }),
      session("b", "t1", 2 * MIN),
      session("c", "t2", 3 * MIN),
      session("d", "t1", 4 * MIN, { deletedAt: iso(5 * MIN) }),
    ];
    assert.equal(doCountForTask(rows, "t1"), 2);
    assert.equal(doCountForTask(rows, "t3"), 0);
  });

  it("finds the latest note of the task", () => {
    const rows = [
      session("a", "t1", 0, { note: "older" }),
      session("b", "t1", 2 * MIN, { note: "  newest  " }),
      session("c", "t1", 3 * MIN, { note: "   " }),
      session("d", "t2", 4 * MIN, { note: "other task" }),
    ];
    assert.equal(lastDoNote(rows, "t1"), "newest");
    assert.equal(lastDoNote(rows, "t3"), null);
  });

  it("knows a task has a checklist, open steps or not, deleted steps aside", () => {
    const items: ChecklistItemRow[] = [
      { id: "s3", taskId: "t1", title: "Third", position: 3 },
      { id: "s1", taskId: "t1", title: "First", position: 1, checked: true },
      { id: "s2", taskId: "t1", title: "Second", position: 2 },
      { id: "s0", taskId: "t1", title: "Deleted", position: 0, deletedAt: iso(0) },
      { id: "x", taskId: "t2", title: "Other", position: 0 },
    ];
    assert.equal(hasChecklist(items, "t1"), true);
    assert.equal(hasChecklist(items.filter((i) => i.id !== "s1" && i.id !== "s2" && i.id !== "s3"), "t1"), false);
    assert.equal(hasChecklist(items, "t3"), false);
  });
});

describe("post-Do needsYou notice", () => {
  const active: DoState = {
    sessionId: "s1",
    taskId: "t1",
    title: "Draft",
    startedMs: 10 * MIN,
    plannedMinutes: null,
    plannedEndMs: null,
    staleAtMs: 10 * MIN + 4 * HOUR,
    isStale: false,
  };
  const stale: DoState = { ...active, isStale: true };
  const other: DoState = { ...active, sessionId: "s2", taskId: "t2", startedMs: 20 * MIN };

  it("records start and end on exit, clears on new Do, and ignores silent stale lapse", () => {
    assert.equal(nextDoEnded(null, null, null, 30 * MIN), null);
    assert.deepEqual(nextDoEnded(active, null, null, 30 * MIN), { startedMs: 10 * MIN, endedMs: 30 * MIN });

    const explicit: DoEnded = { startedMs: 10 * MIN, endedMs: 25 * MIN };
    assert.deepEqual(nextDoEnded(active, null, explicit, 30 * MIN), explicit);
    assert.deepEqual(nextDoEnded(stale, null, explicit, 30 * MIN), explicit);
    assert.equal(nextDoEnded(stale, null, null, 30 * MIN), null);
    assert.equal(nextDoEnded(null, active, explicit, 30 * MIN), null);
    assert.equal(nextDoEnded(active, other, explicit, 30 * MIN), null);
  });

  it("counts open agent requests that arrived at or after the Do started", () => {
    const before = iso(5 * MIN);
    const atStart = iso(10 * MIN);
    const during = iso(15 * MIN);

    // Finished work uses convo.endStateAt; open questions use the latest turn's ts by seq.
    const finished = agentRequestTimeMs(
      task("t1"),
      { needsHumanReview: true, awaitsHuman: true },
      { endStateAt: during },
      [],
    );
    const question = agentRequestTimeMs(
      task("t2"),
      { needsHumanReview: false, awaitsHuman: true },
      { endStateAt: null },
      [
        { seq: 2, ts: atStart },
        { seq: 1, ts: before },
      ],
    );
    const earlier = agentRequestTimeMs(
      task("t3"),
      { needsHumanReview: true, awaitsHuman: true },
      { endStateAt: before },
      [],
    );
    const closed = agentRequestTimeMs(
      task("t4", { status: "done" }),
      { needsHumanReview: true, awaitsHuman: true },
      { endStateAt: during },
      [],
    );
    const deleted = agentRequestTimeMs(
      task("t5", { deletedAt: during }),
      { needsHumanReview: true, awaitsHuman: true },
      { endStateAt: during },
      [],
    );
    const working = agentRequestTimeMs(
      task("t6"),
      { needsHumanReview: false, awaitsHuman: false },
      { endStateAt: during },
      [{ seq: 1, ts: during }],
    );

    assert.equal(closed, null);
    assert.equal(deleted, null);
    assert.equal(working, null);

    const times = [finished, question, earlier].filter((t): t is number => t !== null);
    const ended: DoEnded = { startedMs: 10 * MIN, endedMs: 20 * MIN };
    assert.equal(countAgentRequestsSince(times, null), 0);
    assert.equal(countAgentRequestsSince(times, ended), 2);
  });

  it("formats doing.needsYou copy from the registry", () => {
    assert.equal(registryText(SURFACES_CATALOG.doing.needsYou.format.other, "en", { count: 1 }), "1 thing needs you");
    assert.equal(registryText(SURFACES_CATALOG.doing.needsYou.format.other, "en", { count: 3 }), "3 things need you");
  });
});

// ---- The engine's Do gestures, over an in-memory store ----

function emptySnapshot(partial: Partial<StoreSnapshot> = {}): StoreSnapshot {
  return {
    tasks: [], areas: [], projects: [], checklistItems: [], tags: [], taskRefs: [], convos: [], turns: [],
    attachments: [], doSessions: [], settings: {}, statDays: [], levelOffers: [], agentRuns: [], outbox: [], cursor: 0, userId: "u1", lastSyncedAt: null,
    ...partial,
  };
}

const LIST_OF: Record<string, keyof StoreSnapshot> = { task: "tasks", doSession: "doSessions", checklistItem: "checklistItems" };

/** The parts of LocalStore the engine's Do paths and pull use. */
class MemoryStore {
  snap: StoreSnapshot;
  meta = new Map<string, unknown>([["statDaysPulled", true]]);
  constructor(snap: StoreSnapshot) {
    this.snap = snap;
  }
  private apply(mutations: LocalMutation[]) {
    for (const m of mutations) {
      const key = LIST_OF[m.entity];
      if (!key) continue;
      const list = (this.snap[key] as Array<{ id: string }>).filter((r) => r.id !== m.id);
      if (m.action === "put" && m.row) list.push(m.row as { id: string });
      (this.snap as unknown as Record<string, unknown>)[key] = list;
    }
  }
  async loadSnapshot() {
    return structuredClone(this.snap);
  }
  async commitLocalAndQueue(mutations: LocalMutation[], ops: OutboxOp[]) {
    this.apply(mutations);
    this.snap.outbox.push(...ops);
  }
  async applyPulledBatch(mutations: LocalMutation[], nextSince: number) {
    this.apply(mutations);
    this.snap.cursor = nextSince;
  }
  async doSessionsPulled() {
    return this.meta.get("doSessionsPulled") === true;
  }
  async markDoSessionsPulled() {
    this.meta.set("doSessionsPulled", true);
  }
  async statDaysPulled() {
    return true;
  }
}

async function engineWith(snap: StoreSnapshot, api: Partial<SeptenaApiClient> = {}) {
  const store = new MemoryStore(snap);
  const engine = new WebSyncEngine(api as SeptenaApiClient, store as unknown as LocalStore);
  await engine.loadFromDisk();
  return { engine, store };
}

function doOps(store: MemoryStore) {
  return store.snap.outbox.filter((o): o is Extract<OutboxOp, { op: "upsert" }> => o.op === "upsert" && o.entity === "doSession");
}

describe("engine Do gestures", () => {
  it("startDo writes an open row and touches the task", async () => {
    const { engine, store } = await engineWith(emptySnapshot({ tasks: [task("t1", { deferCount: 3, fadedAt: iso(0) })] }));
    engine.stop();
    const id = await engine.startDo("t1", 25);
    assert.ok(id?.startsWith("do-"));
    const row = store.snap.doSessions.find((r) => r.id === id)!;
    assert.equal(row.taskId, "t1");
    assert.equal(row.endedAt, undefined);
    assert.equal(row.plannedMinutes, 25);
    assert.equal(row.sourceClient, "web");
    const t1 = store.snap.tasks.find((t) => t.id === "t1")!;
    assert.equal(t1.deferCount, 0);
    assert.equal(t1.fadedAt, null);
    assert.equal(currentDo(engine.getState().snapshot, new Date())?.sessionId, id);
  });

  it("startDo refuses a closed task and a heading", async () => {
    const { engine, store } = await engineWith(emptySnapshot({ tasks: [task("done", { status: "done" }), task("h", { kind: "heading" })] }));
    engine.stop();
    assert.equal(await engine.startDo("done"), null);
    assert.equal(await engine.startDo("h"), null);
    assert.equal(store.snap.outbox.length, 0);
  });

  it("starting a new Do ends the old one as replaced", async () => {
    const startedMs = Date.now() - 10 * MIN;
    const { engine, store } = await engineWith(
      emptySnapshot({ tasks: [task("t1"), task("t2")], doSessions: [session("old", "t1", startedMs)] }),
    );
    engine.stop();
    const id = await engine.startDo("t2");
    const newRow = store.snap.doSessions.find((r) => r.id === id)!;
    const old = store.snap.doSessions.find((r) => r.id === "old")!;
    assert.equal(old.exit, "replaced");
    assert.equal(old.endedAt, newRow.startedAt);
    assert.equal(old.lapsed, false);
    assert.deepEqual(doOps(store).find((o) => o.id === "old")?.fields, { endedAt: newRow.startedAt, exit: "replaced", lapsed: false });
  });

  it("a new Do ends a stale one as replaced and lapsed", async () => {
    const { engine, store } = await engineWith(
      emptySnapshot({ tasks: [task("t1"), task("t2")], doSessions: [session("old", "t1", Date.now() - 5 * HOUR)] }),
    );
    engine.stop();
    await engine.startDo("t2");
    const old = store.snap.doSessions.find((r) => r.id === "old")!;
    assert.equal(old.exit, "replaced");
    assert.equal(old.lapsed, true);
  });

  it("endDo ends one Do by its id, once", async () => {
    const { engine, store } = await engineWith(
      emptySnapshot({ tasks: [task("t1")], doSessions: [session("d1", "t1", Date.now() - 10 * MIN)] }),
    );
    engine.stop();
    assert.equal(await engine.endDo("d1", "stopped"), true);
    const row = store.snap.doSessions.find((r) => r.id === "d1")!;
    assert.equal(row.exit, "stopped");
    assert.equal(row.lapsed, false);
    assert.ok(row.endedAt);
    assert.equal(await engine.endDo("d1", "done"), false, "a closed row never ends again");
    assert.equal(store.snap.doSessions.find((r) => r.id === "d1")!.exit, "stopped");
    assert.equal(await engine.endDo("missing", "done"), false);
  });

  it("a stale Do ends with the lapsed flag", async () => {
    const { engine, store } = await engineWith(
      emptySnapshot({ tasks: [task("t1")], doSessions: [session("d1", "t1", Date.now() - 5 * HOUR)] }),
    );
    engine.stop();
    assert.equal(await engine.endDo("d1", "stopped"), true);
    const row = store.snap.doSessions.find((r) => r.id === "d1")!;
    assert.equal(row.exit, "stopped");
    assert.equal(row.lapsed, true);
    assert.deepEqual(doOps(store).at(-1)?.fields.lapsed, true);
  });

  it("setDoNote writes a trimmed note on a closed row and skips an empty one", async () => {
    const { engine, store } = await engineWith(
      emptySnapshot({ tasks: [task("t1")], doSessions: [session("d1", "t1", 0, { endedAt: iso(MIN), exit: "stopped" })] }),
    );
    engine.stop();
    assert.equal(await engine.setDoNote("d1", "   "), false);
    assert.equal(store.snap.outbox.length, 0);
    assert.equal(await engine.setDoNote("d1", `  ${"x".repeat(600)}  `), true);
    const note = store.snap.doSessions.find((r) => r.id === "d1")!.note!;
    assert.equal(note.length, 500);
    assert.deepEqual(Object.keys(doOps(store)[0].fields), ["note"]);
  });
});

describe("the one-time pull of Do rows", () => {
  function api(calls: number[], rows: DoSessionRow[]) {
    return {
      pull: async (since: number): Promise<PullResponse> => {
        calls.push(since);
        return {
          changes: rows.map((row) => ({ entity: "doSession", row: { ...row, rev: 7 } })),
          nextSince: 42,
          hasMore: false,
        };
      },
    };
  }

  it("pulls from 0 once on a store that synced before Do, then from its cursor", async () => {
    const calls: number[] = [];
    const open = session("phone", "t1", Date.now() - 5 * MIN, { sourceClient: "android" });
    const { engine, store } = await engineWith(emptySnapshot({ tasks: [task("t1")], cursor: 40 }), api(calls, [open]));
    await (engine as unknown as { pullAllPages(): Promise<unknown> }).pullAllPages();
    assert.deepEqual(calls, [0]);
    assert.equal(store.meta.get("doSessionsPulled"), true);
    assert.equal(store.snap.cursor, 42);
    assert.equal(store.snap.doSessions.find((r) => r.id === "phone")?.taskId, "t1");
    assert.equal(currentDo(store.snap, new Date())?.sessionId, "phone");

    await (engine as unknown as { pullAllPages(): Promise<unknown> }).pullAllPages();
    assert.deepEqual(calls, [0, 42], "the second pull starts at the cursor");
    engine.stop();
  });
});
