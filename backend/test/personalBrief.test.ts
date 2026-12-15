import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

// Personal Brief ("Compass") synced setting and MCP orientation payload (ADR 0094, #1751).

installWorkerTestHooks();

const { orientation } = await import("../src/shadow/mcp.ts");
const { SETTING_VALUES } = await import("../src/store/columns.ts");

const HUMAN = "app:ios";

describe("Personal Brief (Compass)", () => {
  it("returns personalBrief: null when unset or whitespace-only", async () => {
    const { store } = await createTestTaskStore();
    const resUnset = orientation([], null, store.readSetting("personalBrief"));
    assert.equal(resUnset.personalBrief, null);

    const pushBlank = store.push([
      { clientOpId: "pb_blank", op: "upsert", entity: "setting", id: "personalBrief", fields: { value: "   \n  " } },
    ], HUMAN);
    assert.equal(pushBlank.result.results[0].status, "applied");
    const resBlank = orientation([], null, store.readSetting("personalBrief"));
    assert.equal(resBlank.personalBrief, null);
  });

  it("syncs personalBrief and serves it trimmed in tasks_orientation", async () => {
    const { store } = await createTestTaskStore();
    const brief = "Focus: launch Septena.\nRule: ask before sending anything external.";
    const push = store.push([
      { clientOpId: "pb_set", op: "upsert", entity: "setting", id: "personalBrief", fields: { value: `  ${brief}  ` } },
    ], HUMAN);
    assert.equal(push.result.results[0].status, "applied");

    const res = orientation([], null, store.readSetting("personalBrief"));
    assert.equal(res.personalBrief, brief);
  });

  it("enforces the 8,000-character ceiling", () => {
    assert.equal(SETTING_VALUES.personalBrief.safeParse("a".repeat(8000)).success, true);
    assert.equal(SETTING_VALUES.personalBrief.safeParse("a".repeat(8001)).success, false);
  });
});
