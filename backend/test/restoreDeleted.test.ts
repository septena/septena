import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// Restore from Recently Deleted (ADR 0084): a task upsert with `restore: true`
// from a person revives a deleted task; every other write to it stays dropped.

const HUMAN = "app:ios-test";
const AGENT = "mcp:Claude Code";

let seq = 0;
const opId = () => `restore_${++seq}_${Date.now()}`;

async function harness() {
  const { store } = await createTestTaskStore();
  const push = (actor: string, op: Record<string, unknown>) =>
    store.push([{ clientOpId: opId(), ...op } as never], actor).result.results[0] as { status: string; reason?: string };
  const task = (id: string, fields: Record<string, unknown> = {}) =>
    push(HUMAN, { op: "upsert", entity: "task", id, fields: { title: id, status: "open", ...fields } });
  return { store, push, task };
}

describe("restore a deleted task (ADR 0084)", () => {
  it("a late write stays dropped; a restore brings the task back", async () => {
    const h = await harness();
    assert.equal(h.task("t1", { recurrenceUnit: "day", recurrenceInterval: 1, scheduled: "2026-12-05" }).status, "applied");
    assert.equal(h.push(HUMAN, { op: "delete", entity: "task", id: "t1" }).status, "applied");
    assert.equal(h.task("t1").status, "dropped");
    assert.equal(h.store.readTask("t1"), null);

    assert.equal(h.push(HUMAN, { op: "upsert", entity: "task", id: "t1", restore: true, fields: { title: "t1", status: "open" } }).status, "applied");
    const back = h.store.readTask("t1");
    assert.ok(back);
    assert.equal(back.task.recurrenceUnit, "day");
    assert.equal(back.task.deletedAt, undefined);
  });

  it("brings back the checklist the delete took along", async () => {
    const h = await harness();
    h.task("t2");
    assert.equal(h.push(HUMAN, { op: "upsert", entity: "checklistItem", id: "c1", fields: { taskId: "t2", title: "one", checked: false } }).status, "applied");
    h.push(HUMAN, { op: "delete", entity: "task", id: "t2" });
    assert.equal(h.store.readChecklistItems("t2").length, 0);
    h.push(HUMAN, { op: "upsert", entity: "task", id: "t2", restore: true, fields: { status: "open" } });
    assert.deepEqual(h.store.readChecklistItems("t2").map((c) => c.id), ["c1"]);
  });

  it("a restore of a live task is an ordinary write", async () => {
    const h = await harness();
    h.task("t3");
    assert.equal(h.push(HUMAN, { op: "upsert", entity: "task", id: "t3", restore: true, fields: { title: "renamed" } }).status, "applied");
    assert.equal(h.store.readTask("t3")?.task.title, "renamed");
  });

  it("an agent cannot restore", async () => {
    const h = await harness();
    h.task("t4");
    h.push(HUMAN, { op: "delete", entity: "task", id: "t4" });
    const r = h.push(AGENT, { op: "upsert", entity: "task", id: "t4", restore: true, fields: { status: "open" } });
    assert.equal(r.status, "rejected");
    assert.equal(r.reason, "human_only:restore");
    assert.equal(h.store.readTask("t4"), null);
  });

  it("the pull carries the revived row", async () => {
    const h = await harness();
    h.task("t5");
    h.push(HUMAN, { op: "delete", entity: "task", id: "t5" });
    const since = h.store.pull(0, 1000).nextSince;
    h.push(HUMAN, { op: "upsert", entity: "task", id: "t5", restore: true, fields: {} });
    const rows = h.store.pull(since, 1000).changes.filter((c) => c.entity === "task" && c.row.id === "t5");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].row.deletedAt, undefined);
  });
});
