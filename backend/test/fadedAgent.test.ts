import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// What an agent sees of a fade (docs/TASK_FADE_SPEC.md §9.2).

const APP = "app:mac-test";
const AGENT = "mcp:claude";
const FADED = "2026-11-21T18:47:47Z";
let n = 0;

async function setup() {
  const { store } = await createTestTaskStore();
  const write = (id: string, fields: object, actor = APP) =>
    store.push([{ clientOpId: `fadedagent_${++n}`, op: "upsert", entity: "task", id, fields } as never], actor).result.results[0];
  const kinds = (since: number) => store.agentEvents(since, 100).events.map((e) => [e.kind, e.taskId]);
  return { store, write, kinds };
}

describe("faded, for agents", () => {
  it("a fade from the app is one event; ending or moving it is none", async () => {
    const { store, write, kinds } = await setup();
    write("a", { title: "Passport", status: "open" });
    const since = store.head();
    write("a", { fadedAt: FADED });
    assert.deepEqual(kinds(since), [["faded", "a"]]);
    const after = store.head();
    write("a", { fadedAt: "2026-11-22T18:47:47Z" });
    write("a", { fadedAt: null });
    assert.deepEqual(kinds(after), []);
  });

  it("the agent's ground note is accepted and leaves the task faded", async () => {
    const { store, write, kinds } = await setup();
    write("a", { title: "Passport", status: "open", fadedAt: FADED });
    const since = store.head();
    const res = store.push([{
      clientOpId: "fadedagent_note", op: "appendTurn", taskId: "a",
      turn: { role: "provider", step: "ground", note: "Waiting on dates.", ts: "2026-11-22T09:00:00Z" },
    } as never], AGENT).result.results[0];
    assert.equal(res.status, "applied");
    assert.equal(store.readTask("a")!.task.fadedAt, FADED);
    assert.deepEqual(kinds(since), []);
  });

  it("search status faded returns faded and let-go tasks only", async () => {
    const { store, write } = await setup();
    const { searchTasks } = await import("../src/shadow/mcp.ts");
    write("faded", { title: "House paint", status: "open", fadedAt: FADED });
    write("dropped", { title: "House gutter", status: "cancelled", dropReason: "faded" });
    write("manual", { title: "House roof", status: "cancelled", dropReason: "user" });
    write("cancelled", { title: "House door", status: "cancelled" });
    write("open", { title: "House lamp", status: "open" });
    write("done", { title: "House key", status: "done" });
    const rpc = {
      readTags: async () => [],
      readTaskLinks: async () => store.readTaskLinks(),
      readTasks: async (status: "open" | "done" | "dropped", limit: number) => store.readTasks(status, limit),
    };
    const found = await searchTasks(rpc as never, "UTC", { query: "house", status: "faded" });
    assert.deepEqual(found.tasks.map((t) => t.id).sort(), ["dropped", "faded", "manual"]);
    const all = await searchTasks(rpc as never, "UTC", { query: "house", status: "all" });
    assert.deepEqual(all.tasks.map((t) => t.id).sort(), ["done", "faded", "open"]);
  });
});
