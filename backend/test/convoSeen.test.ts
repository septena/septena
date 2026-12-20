import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// The corner dot's synced marker (#1676, part of #1633): `convoSeenSeq` is
// the highest conversation turn `seq` the person has seen on a task.

const HUMAN = "app:mac-test";
const OTHER_DEVICE = "app:ios-test";
const AGENT = "mcp:claude";
let n = 0;
const opId = (p = "s") => `${p}_${++n}_${Date.now()}`;

type Store = Awaited<ReturnType<typeof createTestTaskStore>>["store"];

function task(store: Store, id: string, fields: Record<string, unknown> = {}, actor = HUMAN) {
  return store.push([{ clientOpId: opId("t"), op: "upsert", entity: "task", id, fields: { title: id, status: "open", ...fields } }], actor).result.results[0];
}
function write(store: Store, id: string, fields: Record<string, unknown>, actor = HUMAN) {
  return store.push([{ clientOpId: opId("u"), op: "upsert", entity: "task", id, fields }], actor).result.results[0];
}
const seen = (store: Store, id: string) => store.readTask(id)!.task.convoSeenSeq;

describe("convoSeenSeq", () => {
  it("is null on a task that was never opened", async () => {
    const { store } = await createTestTaskStore();
    task(store, "t1");
    assert.equal(seen(store, "t1"), null);
  });

  it("an app writes it and every device reads it back on pull", async () => {
    const { store } = await createTestTaskStore();
    task(store, "t1");
    const since = store.pull(0, 1000).nextSince;
    assert.equal(write(store, "t1", { convoSeenSeq: 3 }).status, "applied");
    assert.equal(seen(store, "t1"), 3);
    const rows = store.pull(since, 1000).changes.filter((c) => c.entity === "task" && c.row.id === "t1");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].row.convoSeenSeq, 3);
  });

  it("never goes back: a lower or null value from a stale device is dropped", async () => {
    const { store } = await createTestTaskStore();
    task(store, "t1", { convoSeenSeq: 5 });
    assert.equal(write(store, "t1", { convoSeenSeq: 2 }, OTHER_DEVICE).status, "noop");
    assert.equal(write(store, "t1", { convoSeenSeq: null }, OTHER_DEVICE).status, "noop");
    assert.equal(seen(store, "t1"), 5);
    assert.equal(write(store, "t1", { convoSeenSeq: 1, title: "renamed" }, OTHER_DEVICE).status, "applied");
    assert.equal(store.readTask("t1")!.task.title, "renamed", "the other fields of the write still land");
    assert.equal(seen(store, "t1"), 5);
    write(store, "t1", { convoSeenSeq: 7 }, OTHER_DEVICE);
    assert.equal(seen(store, "t1"), 7);
  });

  it("an agent can never write it, and an agent turn does not move it", async () => {
    const { store } = await createTestTaskStore();
    task(store, "t1", { convoSeenSeq: 1 });
    const r = write(store, "t1", { convoSeenSeq: 9 }, AGENT);
    assert.equal(r.status, "rejected");
    assert.equal(r.reason, "app_only:convoSeenSeq");
    store.push([{
      clientOpId: opId("turn"), op: "appendTurn", taskId: "t1",
      turn: { seq: 2, role: "provider", step: "confirm", question: "Which one?", options: ["A", "B"], ts: "2026-12-14T09:00:00Z" },
    }], AGENT);
    assert.equal(seen(store, "t1"), 1);
  });

  it("the push validator takes a non-negative integer or null only", async () => {
    const { zPushBody } = await import("../src/store/ops.ts");
    const op = (convoSeenSeq: unknown) => ({ ops: [{ clientOpId: "seen-0001", op: "upsert", entity: "task", id: "t1", fields: { convoSeenSeq } }] });
    for (const v of [0, 1, 1000, null]) assert.ok(zPushBody.safeParse(op(v)).success, String(v));
    for (const v of [-1, 1.5, "3"]) assert.equal(zPushBody.safeParse(op(v)).success, false, String(v));
  });

  it("is personal in a shared project", async () => {
    const { SHARED_FIELDS } = await import("../src/store/shares.ts");
    assert.equal(SHARED_FIELDS.task.includes("convoSeenSeq"), false);
  });
});
