import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// Sort By per list (docs/LIST_SORT_SPEC.md §5, #827): a patch changes only
// the lists it names, so two devices that read the same old record and sort
// different lists both keep their choice, in either write order.

const { zPushBody } = await import("../src/store/ops.ts");
const { mergeListSort } = await import("../src/store/columns.ts");

let seq = 0;
const opId = () => `ls_${++seq}_${Date.now()}`;
const ACTOR = "app:test";

type Store = Awaited<ReturnType<typeof createTestTaskStore>>["store"];

function write(store: Store, fields: Record<string, unknown>) {
  const body = { ops: [{ clientOpId: opId(), op: "upsert", entity: "setting", id: "listSort", fields }] };
  const parsed = zPushBody.safeParse(body);
  assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
  const result = store.push(parsed.data.ops as never, ACTOR);
  assert.equal(result.result.results[0].status, "applied");
}

describe("listSort patch (#827)", () => {
  for (const order of ["A then B", "B then A"]) {
    it(`keeps both lists when two stale devices sort different lists (${order})`, async () => {
      const { store } = await createTestTaskStore();
      // Device A sets Today to Title, device B sets Anytime to When. Both
      // read the empty record, so each full `value` holds only its own key.
      const a = { value: { today: "title" }, patch: { today: "title" } };
      const b = { value: { anytime: "when" }, patch: { anytime: "when" } };
      for (const fields of order === "A then B" ? [a, b] : [b, a]) write(store, fields);
      assert.deepEqual(store.readSetting("listSort"), order === "A then B"
        ? { today: "title", anytime: "when" }
        : { anytime: "when", today: "title" });
    });
  }

  it("Manual (null) removes only that list's key", async () => {
    const { store } = await createTestTaskStore();
    write(store, { patch: { today: "title", anytime: "when", "project:p1": "deadline" } });
    // A stale device that still sees only Today switches it to Manual.
    write(store, { value: {}, patch: { today: null } });
    assert.deepEqual(store.readSetting("listSort"), { anytime: "when", "project:p1": "deadline" });
  });

  it("the same list: the write the backend applies last wins", async () => {
    const { store } = await createTestTaskStore();
    write(store, { value: { today: "title" }, patch: { today: "title" } });
    write(store, { value: { today: "created" }, patch: { today: "created" } });
    assert.deepEqual(store.readSetting("listSort"), { today: "created" });
  });

  it("an older client's full value still replaces the record", async () => {
    const { store } = await createTestTaskStore();
    write(store, { patch: { today: "title", anytime: "when" } });
    write(store, { value: { anytime: "deadline" } });
    assert.deepEqual(store.readSetting("listSort"), { anytime: "deadline" });
  });

  it("validates the patch and needs value or patch", () => {
    const body = (fields: unknown) => ({ ops: [{ clientOpId: opId(), op: "upsert", entity: "setting", id: "listSort", fields }] });
    assert.equal(zPushBody.safeParse(body({})).success, false);
    assert.equal(zPushBody.safeParse(body({ patch: { today: "manual" } })).success, false);
    assert.equal(zPushBody.safeParse(body({ patch: { today: "sideways" } })).success, false);
    assert.equal(zPushBody.safeParse(body({ patch: { "": "title" } })).success, false);
    assert.equal(zPushBody.safeParse(body({ patch: { today: null } })).success, true);
    // Only listSort takes a patch.
    const other = { ops: [{ clientOpId: opId(), op: "upsert", entity: "setting", id: "smartListPlacement", fields: { patch: {} } }] };
    assert.equal(zPushBody.safeParse(other).success, false);
  });

  it("keeps at most 256 entries and drops the oldest unnamed keys first", () => {
    const current: Record<string, string> = {};
    for (let i = 0; i < 256; i++) current[`project:p${i}`] = "title";
    const merged = mergeListSort(current, { today: "when", "project:p0": "deadline" });
    assert.equal(Object.keys(merged).length, 256);
    assert.equal(merged.today, "when");
    assert.equal(merged["project:p0"], "deadline");
    assert.equal(merged["project:p1"], undefined, "the oldest key the patch does not name goes");
    assert.deepEqual(mergeListSort(null, { today: null }), {});
  });
});
