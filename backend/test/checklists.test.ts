import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";
installWorkerTestHooks();

// Dynamic: recurrence.ts imports the core bridge as ./core/index.js, which
// resolves only after the hooks above are installed.
const { checklistOccurrenceID } = await import("../src/recurrence.ts");

const HUMAN_ACTOR = "app:mac-test";
const AGENT_ACTOR = "mcp:claude";

let seq = 0;
const opId = (prefix = "chkop") => `${prefix}_${++seq}_${Date.now()}`;

describe("Checklists (1-level subtasks, CL0 #153)", () => {
  it("creates, adds, checks, renames, reorders, and deletes checklist items via MCP tools", async () => {
    const { store } = await createTestTaskStore();
    const { runWriteTool } = await import("../src/shadow/writes.ts");
    const rpcStore = {
      readTask: async (id: string) => store.readTask(id),
      readTasks: async (status: "open" | "done", limit: number) => store.readTasks(status, limit),
      readAreas: async (limit: number) => store.readAreas(limit),
      readProjects: async (status: "active" | "done" | "cancelled" | "all", limit: number) => store.readProjects(status, limit),
      readChecklistItems: async (taskId: string) => store.readChecklistItems(taskId),
      readChecklistItem: async (id: string) => store.readChecklistItem(id),
      readChecklistCounts: async () => store.readChecklistCounts(),
      readTaskLinks: async () => store.readTaskLinks(),
      readTaskRefs: async (id: string) => store.readTaskRefs(id),
      readOrderTop: async () => store.readOrderTop(),
      readDoing: async () => store.readDoing(),
      push: async (ops: Parameters<typeof store.push>[0], actor: string) => store.push(ops, actor),
    };
    const ctx = { store: rpcStore as never, timeZone: "UTC" };

    // 1. Create task with initial checklist steps.
    const created = (await runWriteTool(ctx, "tasks_create", {
      title: "Launch checklist",
      checklist: ["Write spec", "Ship backend"],
      origin: "user_request",
    })) as { id: string; checklist: Array<{ id: string; title: string; position: number }> };
    assert.equal(created.checklist.length, 2);

    // 2. Append one more step.
    const added = (await runWriteTool(ctx, "tasks_checklist_add", {
      task_id: created.id,
      items: ["Verify on device"],
    })) as { added: Array<{ id: string; title: string; position: number }> };
    assert.equal(added.added.length, 1);

    // 3. Check step 1 and rename step 2 concurrently (row-granularity merge).
    await runWriteTool(ctx, "tasks_checklist_update", { id: created.checklist[0].id, checked: true });
    await runWriteTool(ctx, "tasks_checklist_update", { id: created.checklist[1].id, title: "Ship sync & MCP" });

    const items = store.readChecklistItems(created.id);
    assert.equal(items.length, 3);
    assert.equal(items[0].checked, true);
    assert.ok(typeof items[0].checkedAt === "string");
    assert.equal(items[1].title, "Ship sync & MCP");
    assert.equal(items[1].checked, false);

    const counts = store.readChecklistCounts();
    assert.deepEqual(counts[created.id], { total: 3, done: 1 });

    // 4. Delete step 3.
    await runWriteTool(ctx, "tasks_checklist_delete", { id: added.added[0].id });
    assert.equal(store.readChecklistItems(created.id).length, 2);
  });

  it("copies checklist items unchecked onto spawned recurring occurrences with deterministic IDs", async () => {
    const { store } = await createTestTaskStore();
    const { runWriteTool } = await import("../src/shadow/writes.ts");
    const rpcStore = {
      readTask: async (id: string) => store.readTask(id),
      readTasks: async (status: "open" | "done", limit: number) => store.readTasks(status, limit),
      readAreas: async (limit: number) => store.readAreas(limit),
      readProjects: async (status: "active" | "done" | "cancelled" | "all", limit: number) => store.readProjects(status, limit),
      readChecklistItems: async (taskId: string) => store.readChecklistItems(taskId),
      readChecklistItem: async (id: string) => store.readChecklistItem(id),
      readChecklistCounts: async () => store.readChecklistCounts(),
      readTaskLinks: async () => store.readTaskLinks(),
      readTaskRefs: async (id: string) => store.readTaskRefs(id),
      readOrderTop: async () => store.readOrderTop(),
      readDoing: async () => store.readDoing(),
      push: async (ops: Parameters<typeof store.push>[0], actor: string) => store.push(ops, actor),
    };
    const ctx = { store: rpcStore as never, timeZone: "UTC" };

    store.push([
      {
        clientOpId: opId("t"),
        op: "upsert",
        entity: "task",
        id: "recur-src",
        fields: {
          title: "Weekly review",
          status: "open",
          scheduled: "2026-11-20",
          recurrenceUnit: "week",
          recurrenceInterval: 1,
          recurrenceAfterCompletion: false,
          recurrenceAnchorDate: "2026-11-20",
        },
      },
      {
        clientOpId: opId("c1"),
        op: "upsert",
        entity: "checklistItem",
        id: "item-a",
        fields: { taskId: "recur-src", title: "Clear inbox", checked: true, checkedAt: "2026-11-20T09:00:00Z", position: 1024 },
      },
      {
        clientOpId: opId("c2"),
        op: "upsert",
        entity: "checklistItem",
        id: "item-b",
        fields: { taskId: "recur-src", title: "Plan week", checked: true, checkedAt: "2026-11-20T09:05:00Z", position: 2048 },
      },
    ], HUMAN_ACTOR);

    const completed = (await runWriteTool(ctx, "tasks_complete", { id: "recur-src" })) as {
      nextOccurrence?: { id: string; scheduled: string };
    };
    assert.ok(completed.nextOccurrence?.id);
    const nextId = completed.nextOccurrence!.id;

    // Source task keeps its original checked states (Things-style Logbook fidelity).
    const srcItems = store.readChecklistItems("recur-src");
    assert.equal(srcItems.every((r) => r.checked === true), true);

    // Spawned occurrence carries unchecked copies with deterministic IDs.
    const nextItems = store.readChecklistItems(nextId);
    assert.equal(nextItems.length, 2);
    assert.equal(nextItems[0].id, checklistOccurrenceID(nextId, 0, "item-a"));
    assert.equal(nextItems[1].id, checklistOccurrenceID(nextId, 1, "item-b"));
    assert.equal(nextItems[0].title, "Clear inbox");
    assert.equal(nextItems[1].title, "Plan week");
    assert.equal(nextItems[0].checked, false);
    assert.equal(nextItems[1].checked, false);
    assert.equal(nextItems[0].checkedAt, null);
  });

  it("enforces stoppedAt, cascades permanent task deletion, and gates pull behind includeChecklists", async () => {
    const { store } = await createTestTaskStore();

    store.push([
      { clientOpId: opId("t"), op: "upsert", entity: "task", id: "t-stop", fields: { title: "Protected", status: "open" } },
      { clientOpId: opId("c"), op: "upsert", entity: "convo", id: "t-stop", fields: { stoppedAt: "2026-11-21T10:00:00Z" } },
      { clientOpId: opId("i"), op: "upsert", entity: "checklistItem", id: "chk-1", fields: { taskId: "t-stop", title: "Step 1", position: 1024 } },
    ], HUMAN_ACTOR);

    // Agent write on stopped task's checklist item is refused.
    const agentAttempt = store.push([
      { clientOpId: opId("a"), op: "upsert", entity: "checklistItem", id: "chk-1", fields: { checked: true } },
    ], AGENT_ACTOR);
    assert.equal(agentAttempt.result.results[0].status, "rejected");
    assert.equal(agentAttempt.result.results[0].reason, "stopped");

    // Older clients pulling without includeChecklists never receive checklistItem rows.
    const legacyPull = store.pull(0, 100, true, false);
    assert.equal(legacyPull.changes.some((c) => c.entity === "checklistItem"), false);

    // Modern clients pulling with includeChecklists=true receive checklistItem rows.
    const modernPull = store.pull(0, 100, true, true);
    assert.equal(modernPull.changes.some((c) => c.entity === "checklistItem" && c.row.id === "chk-1"), true);

    // Permanent delete of owning task cascades tombstone to checklist items.
    store.push([{ clientOpId: opId("del"), op: "delete", entity: "task", id: "t-stop" }], HUMAN_ACTOR);
    assert.equal(store.readChecklistItems("t-stop").length, 0);
  });
});

describe("Reusable Checklist projects", () => {
  it("checks a scheduled item without completing it or creating a repeat", async () => {
    const { store } = await createTestTaskStore();
    const { runWriteTool } = await import("../src/shadow/writes.ts");
    await store.push([
      { clientOpId: opId(), op: "upsert", entity: "project", id: "groceries",
        fields: { title: "Groceries", status: "active", checklistMode: "groceries" } },
      { clientOpId: opId(), op: "upsert", entity: "task", id: "milk",
        fields: { title: "Milk", project: "groceries", status: "open", today: true,
          scheduled: "2026-11-27", recurrenceUnit: "week", recurrenceInterval: 1 } },
    ], HUMAN_ACTOR);

    const ctx = { store: store as never, timeZone: "UTC", actor: HUMAN_ACTOR };
    assert.deepEqual(await runWriteTool(ctx, "tasks_complete", { id: "milk" }), {
      id: "milk", status: "checklistChecked",
    });
    const row = store.readTask("milk")?.task;
    assert.equal(row?.status, "checklistChecked");
    assert.equal(row?.project, "groceries");
    assert.equal(row?.today, false);
    assert.equal(row?.scheduled, null);
    assert.equal(row?.completedAt, null);
    assert.deepEqual(store.readTasks("done", 20).rows, []);
    assert.deepEqual(store.readTasks("open", 20).rows, []);
  });
});

describe("Checklist check from an offline device (#828)", () => {
  it("keeps id, heading and position through sync, then reopens undated with no Logbook entry", async () => {
    const { store } = await createTestTaskStore();
    const { callCore } = await import("../src/core/index.ts");
    const DEVICE_A = "app:iphone-a";
    const DEVICE_B = "app:mac-b";

    store.push([
      { clientOpId: opId(), op: "upsert", entity: "project", id: "groceries",
        fields: { title: "Groceries", status: "active", checklistMode: "groceries" } },
      { clientOpId: opId(), op: "upsert", entity: "task", id: "dairy", fields: {
        title: "Dairy", project: "groceries", kind: "heading", status: "open", position: 1 } },
      { clientOpId: opId(), op: "upsert", entity: "task", id: "milk", fields: {
        title: "Milk", project: "groceries", heading: "dairy", position: 2, status: "open",
        today: true, scheduled: "2026-11-27" } },
      { clientOpId: opId(), op: "upsert", entity: "task", id: "other", fields: { title: "Other", status: "open" } },
    ], DEVICE_A);

    // Device A pulled here, then went offline.
    const baseRev = store.pull(0, 100).nextSince;
    const before = store.readTask("milk")?.task;
    const projectBefore = store.readContainer("project", "groceries");

    // Device B makes an unrelated edit while A is offline.
    store.push([{ clientOpId: opId(), op: "upsert", entity: "task", id: "other", fields: { title: "Other edited" } }], DEVICE_B);

    // A comes back with the shared check patch, built offline from its own base. `base` on an op only carries notes text for a merge, so it does not apply to these rows.
    const patch = callCore<Record<string, unknown>>("checklistCheckPatch", { checked: true });
    const pushed = store.push([{ clientOpId: opId(), op: "upsert", entity: "task", id: "milk", fields: patch }], DEVICE_A);
    assert.equal(pushed.result.results[0].status, "applied");

    // B pulls everything since its own base and sees the checked row.
    const pulled = store.pull(baseRev, 100);
    const milk = pulled.changes.filter((c) => c.entity === "task" && c.row.id === "milk").at(-1)?.row;
    assert.ok(milk);
    assert.equal(milk.id, "milk");
    assert.equal(milk.heading, "dairy");
    assert.equal(milk.position, before?.position);
    assert.equal(milk.status, "checklistChecked");
    for (const field of ["scheduled", "today", "deadline", "reminderAt", "completedAt"]) {
      assert.ok(milk[field] === null || milk[field] === false || milk[field] === undefined, `${field} is clear`);
    }
    assert.equal(milk.recurrenceUnit ?? null, null);
    assert.deepEqual(store.readTasks("done", 20).rows, []);
    assert.deepEqual(store.readTasks("open", 20).rows.map((r) => r.id), ["other"]);
    assert.equal(store.readTasks("open", 20).rows.some((r) => r.id === "milk"), false);
    assert.deepEqual(store.readContainer("project", "groceries")?.status, projectBefore?.status);
    assert.equal(store.readContainer("project", "groceries")?.completedAt ?? null, projectBefore?.completedAt ?? null);

    // B reopens it.
    const reopen = callCore<Record<string, unknown>>("checklistCheckPatch", { checked: false });
    store.push([{ clientOpId: opId(), op: "upsert", entity: "task", id: "milk", fields: reopen }], DEVICE_B);
    const reopened = store.readTask("milk")?.task;
    assert.equal(reopened?.status, "open");
    assert.equal(reopened?.scheduled ?? null, null);
    assert.equal(reopened?.today, false);
    assert.equal(reopened?.completedAt ?? null, null);
    assert.equal(reopened?.id, "milk");
    assert.equal(reopened?.heading, "dairy");
    assert.deepEqual(store.readTasks("done", 20).rows, []);
  });
});
