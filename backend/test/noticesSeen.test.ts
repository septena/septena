import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

// Synced explainer notice dismissals (#93).

installWorkerTestHooks();

const { zPushBody } = await import("../src/store/ops.ts");
const { SETTING_VALUES } = await import("../src/store/columns.ts");

const ACTOR = "app:ios";

describe("noticesSeen synced setting (#93)", () => {
  it("accepts a push of noticesSeen and returns it via readSetting and pull", async () => {
    const { store } = await createTestTaskStore();
    assert.equal(store.readSetting("noticesSeen"), null);

    const body = {
      ops: [{
        clientOpId: "ns_set_1",
        op: "upsert",
        entity: "setting",
        id: "noticesSeen",
        fields: { value: ["fadeIntro"] },
      }],
    };
    const parsed = zPushBody.safeParse(body);
    assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));

    const pushed = store.push(parsed.data.ops as never, ACTOR);
    assert.equal(pushed.result.results[0].status, "applied");
    assert.deepEqual(store.readSetting("noticesSeen"), ["fadeIntro"]);

    const pulled = store.pull(0, 100, true);
    const row = pulled.changes.find((c) => c.entity === "setting" && c.row.id === "noticesSeen");
    assert.ok(row, "expected noticesSeen setting in pull changes");
    assert.deepEqual(row.row.value, ["fadeIntro"]);

    // Clearing with null resets the setting without deleting the row.
    const clearParsed = zPushBody.safeParse({
      ops: [{
        clientOpId: "ns_clear_1",
        op: "upsert",
        entity: "setting",
        id: "noticesSeen",
        fields: { value: null },
      }],
    });
    assert.ok(clearParsed.success);
    const cleared = store.push(clearParsed.data.ops as never, ACTOR);
    assert.equal(cleared.result.results[0].status, "applied");
    assert.equal(store.readSetting("noticesSeen"), null);
  });

  it("enforces max 32 items and max 64 chars per id", () => {
    assert.equal(SETTING_VALUES.noticesSeen.safeParse([]).success, true);
    assert.equal(SETTING_VALUES.noticesSeen.safeParse(["a".repeat(64)]).success, true);
    assert.equal(SETTING_VALUES.noticesSeen.safeParse(["a".repeat(65)]).success, false);
    assert.equal(SETTING_VALUES.noticesSeen.safeParse(Array.from({ length: 32 }, (_, i) => `n${i}`)).success, true);
    assert.equal(SETTING_VALUES.noticesSeen.safeParse(Array.from({ length: 33 }, (_, i) => `n${i}`)).success, false);
    assert.equal(SETTING_VALUES.noticesSeen.safeParse([123]).success, false);
    assert.equal(SETTING_VALUES.noticesSeen.safeParse("fadeIntro").success, false);
  });
});
