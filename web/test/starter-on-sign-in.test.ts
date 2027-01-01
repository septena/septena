import assert from "node:assert/strict";
import test from "node:test";
import {
  STARTER_MARK_KEY,
  clearStarterMark,
  readStarterMark,
  starterTasksToAdd,
  starterToDrop,
  writeStarterMark,
  type StarterMark,
} from "../src/lib/sync/starterOnSignIn.ts";
import type { OutboxOp, ProjectRow, StoreSnapshot, TaskRow, TurnRow } from "../src/lib/types.ts";

// #943: on a sign-in from local mode, an untouched starter project never
// reaches an account that already finished its first run.

const SEED = "2026-12-04T10:00:01.000Z";
const BEFORE = "2026-12-04T10:00:00.500Z";
const AFTER = "2026-12-04T11:00:00.000Z";

const mark: StarterMark = {
  projectId: "p1",
  taskIds: ["t1", "t2"],
  title: "Welcome to Septena",
  notes: "Start here.",
  seededAt: SEED,
};

function snapshot(patch: Partial<StoreSnapshot> = {}): StoreSnapshot {
  const project: ProjectRow = { id: "p1", title: "Welcome to Septena", status: "active", area: null, notes: "Start here." };
  const task = (id: string): TaskRow => ({
    id,
    title: id,
    status: "open",
    project: "p1",
    createdAt: BEFORE,
    touchedAt: BEFORE,
  });
  const turn: TurnRow = { id: "t2:1", taskId: "t2", seq: 1, role: "provider", step: "confirm", ts: BEFORE };
  const op = (clientOpId: string, fields: Partial<OutboxOp>): OutboxOp =>
    ({ clientOpId, op: "upsert", fields: {}, queuedAt: 1, ...fields }) as OutboxOp;
  return {
    tasks: [task("t1"), task("t2"), { id: "mine", title: "Mine", status: "open", touchedAt: AFTER }],
    areas: [],
    projects: [project],
    checklistItems: [],
    tags: [],
    taskRefs: [],
    convos: [],
    turns: [turn],
    attachments: [],
    doSessions: [],
    settings: {},
    statDays: [], levelOffers: [], agentRuns: [],
    outbox: [
      op("o-p", { entity: "project", id: "p1" }),
      op("o-t1", { entity: "task", id: "t1" }),
      op("o-t2", { entity: "task", id: "t2" }),
      { clientOpId: "o-turn", op: "appendTurn", taskId: "t2", turn: { role: "provider", step: "confirm", ts: BEFORE }, queuedAt: 1 },
      op("o-set", { entity: "setting", id: "onboardedAt" }),
      op("o-mine", { entity: "task", id: "mine" }),
    ],
    cursor: 0,
    userId: "u1",
    lastSyncedAt: null,
    ...patch,
  };
}

test("an untouched starter project is dropped from an onboarded account, with only its own queued changes", () => {
  const drop = starterToDrop(snapshot(), mark, true);
  assert.ok(drop);
  assert.equal(drop.projectId, "p1");
  assert.deepEqual(drop.taskIds.sort(), ["t1", "t2"]);
  assert.deepEqual(drop.turnIds, ["t2:1"]);
  assert.deepEqual(drop.clientOpIds.sort(), ["o-p", "o-t1", "o-t2", "o-turn"]);
});

test("a new account keeps the starter project", () => {
  assert.equal(starterToDrop(snapshot(), mark, false), null);
});

test("a touched starter project is kept", () => {
  const base = snapshot();
  const withTask = (id: string, patch: Partial<TaskRow>) =>
    snapshot({ tasks: base.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  const cases: Array<[string, StoreSnapshot]> = [
    ["a task completed", withTask("t1", { status: "done", touchedAt: AFTER })],
    ["a task edited", withTask("t1", { touchedAt: AFTER })],
    ["a task deleted", withTask("t1", { deletedAt: AFTER })],
    ["a task moved out", withTask("t1", { project: null, touchedAt: AFTER })],
    ["a task added", snapshot({ tasks: [...base.tasks, { id: "t3", title: "New", status: "open", project: "p1", touchedAt: AFTER }] })],
    ["the project renamed", snapshot({ projects: [{ ...base.projects[0], title: "Mine now" }] })],
    ["the project notes edited", snapshot({ projects: [{ ...base.projects[0], notes: "My notes" }] })],
    ["the project filed in an area", snapshot({ projects: [{ ...base.projects[0], area: "a1" }] })],
    ["the project completed", snapshot({ projects: [{ ...base.projects[0], status: "done" }] })],
    ["the project deleted", snapshot({ projects: [{ ...base.projects[0], deletedAt: AFTER }] })],
    ["the question answered", snapshot({ turns: [...base.turns, { id: "t2:2", taskId: "t2", seq: 2, role: "user", step: "decide", ts: AFTER }] })],
    ["a checklist item added", snapshot({ checklistItems: [{ id: "c1", taskId: "t1" } as StoreSnapshot["checklistItems"][number]] })],
  ];
  for (const [name, snap] of cases) assert.equal(starterToDrop(snap, mark, true), null, name);
});

test("the mark round-trips, rejects a malformed value and clears", () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
  assert.equal(readStarterMark(storage), null);
  writeStarterMark(mark, storage);
  assert.deepEqual(readStarterMark(storage), mark);
  map.set(STARTER_MARK_KEY, JSON.stringify({ projectId: "p1" }));
  assert.equal(readStarterMark(storage), null);
  map.set(STARTER_MARK_KEY, "not json");
  assert.equal(readStarterMark(storage), null);
  clearStarterMark(storage);
  assert.equal(map.has(STARTER_MARK_KEY), false);
  assert.equal(readStarterMark(null), null, "blocked storage reads as no mark");
});

test("the untouched starter Inbox task drops with its project (ADR 0087)", () => {
  const base = snapshot();
  const inInbox = snapshot({ tasks: base.tasks.map((t) => (t.id === "t1" ? { ...t, project: null } : t)) });
  const drop = starterToDrop(inInbox, mark, true);
  assert.ok(drop);
  assert.deepEqual(drop.taskIds.sort(), ["t1", "t2"]);
});

test("a starter Inbox task filed in an area is kept", () => {
  const base = snapshot();
  const filed = snapshot({ tasks: base.tasks.map((t) => (t.id === "t1" ? { ...t, project: null, area: "a1" } : t)) });
  assert.equal(starterToDrop(filed, mark, true), null);
});

test("a new account gets the starter tasks that waited for it, once", () => {
  const later = [{ title: "Connect your agent", notes: "Open Settings." }, { title: "Open Septena on a second device" }];
  const waiting: StarterMark = { ...mark, later };
  assert.deepEqual(starterTasksToAdd(snapshot(), waiting, false), later);
  assert.deepEqual(starterTasksToAdd(snapshot(), waiting, true), [], "an onboarded account already had them");
  assert.deepEqual(starterTasksToAdd(snapshot(), mark, false), [], "a mark from an older version");
  const base = snapshot();
  const gone = snapshot({ projects: [{ ...base.projects[0], deletedAt: AFTER }] });
  assert.deepEqual(starterTasksToAdd(gone, waiting, false), [], "a deleted project gets nothing back");
});

test("the waiting tasks survive the stored mark", () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
  const waiting: StarterMark = { ...mark, later: [{ title: "Connect your agent" }] };
  writeStarterMark(waiting, storage);
  assert.deepEqual(readStarterMark(storage), waiting);
});
