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

  it("ignores stale head-derived fixed catch-up creations on done and deleted occurrences (#1378)", async () => {
    const { store } = await createTestTaskStore();
    const seriesId = "series-fixed";
    const headId = occurrenceId(seriesId, "2026-11-19");
    const doneId = occurrenceId(headId, "2026-11-20");

    // Seed the series root and an intermediate head from an earlier completion.
    store.push([
      {
        clientOpId: "seed_root", op: "upsert", entity: "task", id: seriesId,
        fields: {
          title: "Daily check", status: "done", scheduled: "2026-11-18",
          completedAt: "2026-11-18T10:00:00",
          recurrenceUnit: "day", recurrenceInterval: 1, recurrenceAfterCompletion: false,
          recurrenceSeriesID: seriesId, recurrenceAnchorDate: "2026-11-18",
          createdAt: "2026-11-18T08:00:00Z",
        },
      },
      {
        clientOpId: "seed_head", op: "upsert", entity: "task", id: headId,
        fields: {
          title: "Daily check", status: "done", scheduled: "2026-11-19",
          completedAt: "2026-11-19T10:00:00",
          recurrenceUnit: "day", recurrenceInterval: 1, recurrenceAfterCompletion: false,
          recurrenceSeriesID: seriesId, recurrenceAnchorDate: "2026-11-19",
          createdAt: "2026-11-19T08:00:00Z",
        },
      },
      {
        clientOpId: "seed_done_occ", op: "upsert", entity: "task", id: doneId,
        fields: {
          title: "Daily check", status: "done", scheduled: "2026-11-20",
          completedAt: "2026-11-20T10:00:00",
          recurrenceUnit: "day", recurrenceInterval: 1, recurrenceAfterCompletion: false,
          recurrenceSeriesID: seriesId, recurrenceAnchorDate: "2026-11-20",
          createdAt: "2026-11-20T08:00:00Z",
        },
      },
    ], "app:deviceA");

    const revBefore = Number(store.readTask(doneId)?.task.rev);
    assert.ok(doneId.startsWith("recur-"));

    // 1) Stale catch-up creation (createdAt present, status: "open", recur-* head-derived id)
    // against an existing done occurrence returns noop, preserves done, and bumps rev.
    const staleCreate = store.push([{
      clientOpId: "stale_catchup_done", op: "upsert", entity: "task", id: doneId,
      fields: {
        title: "Daily check", status: "open", scheduled: "2026-11-20",
        createdAt: "2026-11-21T00:01:00Z",
        recurrenceUnit: "day", recurrenceInterval: 1, recurrenceAfterCompletion: false,
        recurrenceSeriesID: seriesId, recurrenceAnchorDate: "2026-11-20",
      },
    }], "app:deviceB");
    assert.equal(staleCreate.result.results[0].status, "noop");
    assert.equal(store.readTask(doneId)?.task.status, "done");
    assert.ok(Number(store.readTask(doneId)?.task.rev) > revBefore);

    // 2) Explicit user reopen (no createdAt) on that done occurrence succeeds and sets status: "open".
    const reopen = store.push([{
      clientOpId: "user_reopen_occ", op: "upsert", entity: "task", id: doneId,
      fields: { status: "open", completedAt: null },
    }], "app:deviceA");
    assert.equal(reopen.result.results[0].status, "applied");
    assert.equal(store.readTask(doneId)?.task.status, "open");

    // 3) Stale catch-up creation against a deleted recur-* occurrence (head-derived or series-derived)
    // does NOT resurrect it.
    const seriesDeletedId = occurrenceId(seriesId, "2026-11-21");
    store.push([{
      clientOpId: "seed_series_occ", op: "upsert", entity: "task", id: seriesDeletedId,
      fields: {
        title: "Daily check", status: "open", scheduled: "2026-11-21",
        createdAt: "2026-11-21T08:00:00Z",
        recurrenceUnit: "day", recurrenceInterval: 1, recurrenceAfterCompletion: false,
        recurrenceSeriesID: seriesId, recurrenceAnchorDate: "2026-11-21",
      },
    }], "app:deviceA");
    store.push([
      { clientOpId: "delete_head_occ", op: "delete", entity: "task", id: doneId },
      { clientOpId: "delete_series_occ", op: "delete", entity: "task", id: seriesDeletedId },
    ], "app:deviceA");

    const staleDeletedHead = store.push([{
      clientOpId: "stale_catchup_deleted_head", op: "upsert", entity: "task", id: doneId,
      fields: {
        title: "Daily check", status: "open", scheduled: "2026-11-20",
        createdAt: "2026-11-22T00:01:00Z",
        recurrenceUnit: "day", recurrenceInterval: 1, recurrenceAfterCompletion: false,
        recurrenceSeriesID: seriesId, recurrenceAnchorDate: "2026-11-20",
      },
    }], "app:deviceB");
    assert.equal(staleDeletedHead.result.results[0].status, "dropped");
    assert.equal(store.readTask(doneId), null);

    const staleDeletedSeries = store.push([{
      clientOpId: "stale_catchup_deleted_series", op: "upsert", entity: "task", id: seriesDeletedId,
      fields: {
        title: "Daily check", status: "open", scheduled: "2026-11-21",
        createdAt: "2026-11-22T00:01:00Z",
        recurrenceUnit: "day", recurrenceInterval: 1, recurrenceAfterCompletion: false,
        recurrenceSeriesID: seriesId, recurrenceAnchorDate: "2026-11-21",
      },
    }], "app:deviceB");
    assert.equal(staleDeletedSeries.result.results[0].status, "dropped");
    assert.equal(store.readTask(seriesDeletedId), null);
  });
});
