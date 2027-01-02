import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";
installWorkerTestHooks();

const { occurrenceId } = await import("../src/core/index.ts");

describe("Missed recurrence windows", () => {
  it("keeps one chore, refreshes one habit, and keeps every owed task", async () => {
    const { store } = await createTestTaskStore();
    const first = "2026-11-06";
    const mode = { laundry: "keepOneOpen", stretch: "startFresh", timesheet: "keepEach" };
    for (const [id, missed] of Object.entries(mode)) {
      store.push([{
        clientOpId: `create_test_${id}`, op: "upsert", entity: "task", id,
        fields: {
          title: id, status: "open", scheduled: first, recurrenceUnit: "week",
          recurrenceInterval: 1, recurrenceAfterCompletion: false, recurrenceSeriesID: id,
          recurrenceAnchorDate: first, recurrenceMissed: missed, recurrenceMissedFrom: first,
          startTime: "09:00", timeZone: "Europe/Amsterdam",
        },
      }], "app:test");
    }

    store.reconcileRepeats(Date.parse("2026-11-27T07:59:00Z"));
    const currentHabit = occurrenceId("stretch", "2026-11-20");
    const nextHabit = occurrenceId("stretch", "2026-11-27");
    assert.equal(store.readTask(currentHabit)?.task.status, "open");
    assert.equal(store.readTask(nextHabit), null);

    const onTime = Date.parse("2026-11-27T08:00:00Z");
    store.reconcileRepeats(onTime);
    store.reconcileRepeats(onTime);
    assert.equal(store.readTask("stretch")?.task.status, "repeatExpired");
    assert.equal(store.readTask(currentHabit)?.task.status, "repeatExpired");
    assert.equal(store.readTask(nextHabit)?.task.status, "open");
    const open = store.readTasks("open", 100).rows;
    assert.equal(open.filter((row) => row.recurrenceSeriesID === "laundry").length, 1);
    assert.equal(open.filter((row) => row.recurrenceSeriesID === "timesheet").length, 4);
    assert.equal(open.filter((row) => row.recurrenceSeriesID === "stretch").length, 1);
    assert.equal(store.readTasks("done", 100).total, 0);
    const legacyPull = store.pull(0, 100, false, false, false, false, false, false);
    const expiredLegacy = legacyPull.changes.find((change) => change.entity === "task" && change.row.id === currentHabit);
    assert.equal(expiredLegacy?.row.status, "cancelled");

    store.push([{
      clientOpId: "late_manual_completion", op: "upsert", entity: "task", id: currentHabit,
      fields: { status: "done", completedAt: "2026-11-20T09:01:00" },
    }], "app:test");
    store.push([{
      clientOpId: "late_device_expiry", op: "upsert", entity: "task", id: currentHabit,
      fields: { status: "repeatExpired" },
    }], "app:test");
    assert.equal(store.readTask(currentHabit)?.task.status, "done");

    store.push([{
      clientOpId: "late_device_creation", op: "upsert", entity: "task", id: currentHabit,
      fields: {
        title: "stretch", status: "open", createdAt: "2026-11-20T08:00:00Z",
        recurrenceMissed: "startFresh", recurrenceSeriesID: "stretch", recurrenceAnchorDate: "2026-11-20",
      },
    }], "app:test");
    assert.equal(store.readTask(currentHabit)?.task.status, "done");
    store.push([{
      clientOpId: "explicit_reopen", op: "upsert", entity: "task", id: currentHabit,
      fields: { status: "open" },
    }], "app:test");
    assert.equal(store.readTask(currentHabit)?.task.status, "open");
  });

  it("keeps a done occurrence closed when a device that has not pulled creates it from the head id", async () => {
    const { store } = await createTestTaskStore();
    // The Apple catch-up derives the id from the head occurrence, not the series.
    const headId = occurrenceId("water-plants", "2026-12-01");
    const slotId = occurrenceId(headId, "2026-12-08");
    const creation = (clientOpId: string) => ({
      clientOpId, op: "upsert" as const, entity: "task" as const, id: slotId,
      fields: {
        title: "water plants", status: "open", scheduled: "2026-12-08", createdAt: "2026-12-09T08:00:00Z",
        recurrenceUnit: "week", recurrenceInterval: 1, recurrenceAfterCompletion: false,
        recurrenceSeriesID: "water-plants", recurrenceAnchorDate: "2026-12-08",
      },
    });
    store.push([{ ...creation("first_creation"), fields: { ...creation("x").fields, createdAt: "2026-12-01T08:00:00Z" } }], "app:test");
    store.push([{
      clientOpId: "complete_slot", op: "upsert", entity: "task", id: slotId,
      fields: { status: "done", completedAt: "2026-12-08T09:00:00" },
    }], "app:test");
    const before = store.readTask(slotId)?.task;
    assert.equal(before?.status, "done");

    store.push([creation("late_catch_up")], "app:test");
    const after = store.readTask(slotId)?.task;
    assert.equal(after?.status, "done");
    assert.equal(after?.createdAt, before?.createdAt);

    // An explicit reopen (no createdAt) still works.
    store.push([{ clientOpId: "reopen", op: "upsert", entity: "task", id: slotId, fields: { status: "open" } }], "app:test");
    assert.equal(store.readTask(slotId)?.task.status, "open");
  });

  it("finds each series by index, never by reading the task history (every pull runs it)", async () => {
    const { store, db } = await createTestTaskStore();
    const prepare = db.prepare.bind(db);
    const queries: string[] = [];
    db.prepare = (query: string) => { queries.push(query); return prepare(query); };
    store.push([{
      clientOpId: "create_indexed_series", op: "upsert", entity: "task", id: "indexed",
      fields: {
        title: "indexed", status: "open", scheduled: "2026-11-06", recurrenceUnit: "week",
        recurrenceSeriesID: "indexed", recurrenceAnchorDate: "2026-11-06",
        recurrenceMissed: "startFresh", recurrenceMissedFrom: "2026-11-06",
      },
    }], "app:test");
    queries.length = 0;
    store.reconcileRepeats(Date.parse("2026-11-20T12:00:00Z"));
    const reads = queries.filter((query) => query.includes("p.checklistMode IS NULL"));
    assert.equal(reads.length, 2); // the series templates, then one series' stale rows
    for (const query of reads) {
      const args = Array<string>(query.split("?").length - 1).fill("");
      const plan = prepare(`EXPLAIN QUERY PLAN ${query}`).all(...args).map((row) => String(row.detail));
      assert.ok(plan.some((step) => step.includes("tasks_repeat_")), plan.join("\n"));
      assert.deepEqual(plan.filter((step) => /^SCAN (t|tasks)\b/.test(step)), []);
    }
  });
});
