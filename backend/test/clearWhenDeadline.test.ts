import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

function makeRpcStore(store: Awaited<ReturnType<typeof createTestTaskStore>>["store"]) {
  return {
    readTask: async (id: string) => store.readTask(id),
    readTasks: async (status: "open" | "done", limit: number) => store.readTasks(status, limit),
    readAreas: async (limit: number) => store.readAreas(limit),
    readProjects: async (status: "active" | "done" | "cancelled" | "all", limit: number) => store.readProjects(status, limit),
    readChecklistItems: async (taskId: string) => store.readChecklistItems(taskId),
    readChecklistItem: async (id: string) => store.readChecklistItem(id),
    readChecklistCounts: async () => store.readChecklistCounts(),
    readTaskLinks: async () => store.readTaskLinks(),
    readTaskRefs: async (id: string) => store.readTaskRefs(id),
    readTags: async () => store.readTags(),
    readTagByName: async (name: string) => store.readTagByName(name),
    readOrderTop: async () => store.readOrderTop(),
    readDoing: async () => store.readDoing(),
    readSetting: async (key: string) => store.readSetting(key),
    push: async (ops: Parameters<typeof store.push>[0], actor: string) => store.push(ops, actor),
  };
}

describe("tasks_update scheduled: null names every field it cleared (#1862)", () => {
  async function setup() {
    const { store } = await createTestTaskStore();
    const { runWriteTool } = await import("../src/shadow/writes.ts");
    const ctx = { store: makeRpcStore(store) as never, timeZone: "UTC" };
    return { store, runWriteTool, ctx };
  }

  it("lists scheduled and deadline when an arrived deadline went with the When date", async () => {
    const { store, runWriteTool, ctx } = await setup();
    const created = (await runWriteTool(ctx, "tasks_create", {
      title: "Overdue by deadline",
      scheduled: "2020-01-01",
      deadline: "2020-01-02",
      origin: "user_request",
    })) as { id: string };
    const res = (await runWriteTool(ctx, "tasks_update", { id: created.id, scheduled: null })) as { updated: string[] };
    assert.deepEqual([...res.updated].sort(), ["deadline", "scheduled"]);
    assert.equal(store.readTask(created.id)?.task.deadline, null);
  });

  it("lists only scheduled when a later deadline stays", async () => {
    const { store, runWriteTool, ctx } = await setup();
    const created = (await runWriteTool(ctx, "tasks_create", {
      title: "Due later",
      scheduled: "2020-01-01",
      deadline: "2999-01-01",
      origin: "user_request",
    })) as { id: string };
    const res = (await runWriteTool(ctx, "tasks_update", { id: created.id, scheduled: null })) as { updated: string[] };
    assert.deepEqual(res.updated, ["scheduled"]);
    assert.equal(store.readTask(created.id)?.task.deadline, "2999-01-01");
  });
});
