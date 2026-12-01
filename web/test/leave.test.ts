import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  LEAVE_MOTION,
  LeaveController,
  leaveCause,
  leaveExitOf,
  type LeaveTask,
} from "../src/lib/leave.ts";
import type { TaskRow } from "../src/lib/types.ts";

interface Vector {
  name: string;
  before: LeaveTask;
  after: LeaveTask | null;
  expected: { cause: string; destination?: Record<string, unknown> };
}

const fixture = JSON.parse(
  readFileSync(new URL("../../registry/shell-conformance/leave-cause.json", import.meta.url), "utf8"),
) as { today: string; cases: Vector[] };

for (const c of fixture.cases) {
  test(`leave-cause vector: ${c.name}`, () => {
    const got = leaveCause(c.before, c.after, fixture.today);
    assert.equal(got.cause, c.expected.cause);
    assert.deepEqual(got.destination, c.expected.destination);
  });
}

test("leave tokens match the registry", () => {
  assert.equal(LEAVE_MOTION.holdMs, 700);
  assert.equal(LEAVE_MOTION.batchCap, 4);
});

test("each cause has its exit shape", () => {
  assert.equal(leaveExitOf("later"), "forward");
  assert.equal(leaveExitOf("anytime"), "forward");
  assert.equal(leaveExitOf("today"), "back");
  assert.equal(leaveExitOf("moved"), "lift");
  assert.equal(leaveExitOf("deleted"), "delete");
  assert.equal(leaveExitOf("faded"), "dissolve");
  assert.equal(leaveExitOf("dismissed"), "dissolve");
});

test("restore from Deleted is a move to the task's list", () => {
  const base: LeaveTask = {
    status: "open", today: false, scheduled: null, areaId: "a1", projectId: null,
    deleted: true, fadedAt: null, dropReason: null,
  };
  assert.equal(leaveCause(base, { ...base, deleted: false }, "2026-12-01").cause, "moved");
});

const row = (id: string, extra: Partial<TaskRow> = {}): TaskRow =>
  ({ id, title: id, status: "open", today: true, ...extra }) as TaskRow;

const timings = { markInMs: 10, holdMs: 20, exitMs: () => 15, batchCap: 2, gestureTtlMs: 1000 };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a marked leave holds, exits, then clears", async () => {
  const c = new LeaveController(timings);
  c.start([{ id: "t", before: row("t"), cause: "later", destination: { kind: "day", date: "2026-12-02" }, remote: false }]);
  assert.equal(c.getSnapshot().entries.get("t")?.phase, "mark");
  assert.equal(c.getSnapshot().entries.get("t")?.marked, true);
  await wait(40);
  assert.equal(c.getSnapshot().entries.get("t")?.phase, "exit");
  await wait(20);
  assert.equal(c.isLeaving("t"), false);
});

test("over the batch cap no row is marked or held", () => {
  const c = new LeaveController(timings);
  c.start(
    ["a", "b", "c"].map((id) => ({ id, before: row(id), cause: "later" as const, remote: false })),
  );
  for (const e of c.getSnapshot().entries.values()) {
    assert.equal(e.marked, false);
    assert.equal(e.phase, "exit");
  }
  c.clearAll();
});

test("a gesture's count sets the batch size", () => {
  const c = new LeaveController(timings);
  c.noteGesture(["a", "b", "c"]);
  assert.equal(c.batchSize(["a"]), 3);
  assert.equal(c.isGestured("a"), true);
  assert.equal(c.isGestured("z"), false);
});

test("unmarked causes take their exit at once", () => {
  const c = new LeaveController(timings);
  c.start([{ id: "d", before: row("d"), cause: "deleted", remote: false }]);
  assert.equal(c.getSnapshot().entries.get("d")?.phase, "exit");
  assert.equal(c.getSnapshot().entries.get("d")?.marked, false);
  c.clearAll();
});

test("undo during the hold retracts the chip, then the row stays", async () => {
  const c = new LeaveController(timings);
  const before = row("t");
  c.start([{ id: "t", before, cause: "anytime", destination: { kind: "anytime" }, remote: false }]);
  c.reconcile(() => before, "2026-12-01");
  assert.equal(c.getSnapshot().entries.get("t")?.phase, "retract");
  await wait(20);
  assert.equal(c.isLeaving("t"), false);
});

test("reconcile keeps a leave whose change still stands", () => {
  const c = new LeaveController(timings);
  c.start([{ id: "t", before: row("t"), cause: "anytime", destination: { kind: "anytime" }, remote: false }]);
  c.reconcile(() => row("t", { today: false }), "2026-12-01");
  assert.equal(c.getSnapshot().entries.get("t")?.phase, "mark");
  c.clearAll();
  assert.equal(c.isLeaving("t"), false);
});
