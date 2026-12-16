import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";
installWorkerTestHooks();

// Abuse ceilings and the free account's files (ADR 0092). They hold on every
// plan, always: these stores run with no ENTITLEMENT_ENFORCE at all.

const { PLAN_LIMITS, ENTITY_LIMITS } = await import("../src/generated/registries.ts");
const { grantRow } = await import("../src/entitlement/entitlement.ts");
const { zPushBody } = await import("../src/store/ops.ts");

const ACTOR = "app:test";
let seq = 0;
const op = (entity: string, id: string, fields: Record<string, unknown>) =>
  ({ clientOpId: `ceil_${++seq}_op`, op: "upsert", entity, id, fields }) as never;

/// Fills a table with `n` live rows straight in SQL, so a test reaches a
/// ceiling without 10,000 pushes.
function fill(db: DatabaseSync, table: string, n: number, extra = "") {
  db.exec(`WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ${n})
    INSERT INTO ${table} (id, title, ${extra ? `${extra}, ` : ""}rev, updatedAt)
    SELECT '${table}-' || i, 'x', ${extra ? "'open', " : ""}0, '2026-12-13T00:00:00Z' FROM c`);
}

describe("abuse ceilings (ADR 0092)", () => {
  it("refuses a new task past the free account's ceiling and says the number", async () => {
    const db = new DatabaseSync(":memory:");
    const { store } = await createTestTaskStore(db);
    fill(db, "tasks", PLAN_LIMITS.account.tasks, "status");
    const r = store.push([op("task", "one-more", { title: "One more", status: "open" })], ACTOR);
    const res = r.result.results[0] as { status: string; reason: string; limit: number; rule: string };
    assert.equal(res.status, "rejected");
    assert.equal(res.reason, "task_limit_exceeded");
    assert.equal(res.limit, PLAN_LIMITS.account.tasks);
    assert.match(res.rule, /10,000 tasks/);
    // An edit of a task that exists still goes through.
    const edit = store.push([op("task", "tasks-1", { title: "Renamed" })], ACTOR);
    assert.equal(edit.result.results[0].status, "applied");
  });

  it("deleted tasks do not count, and Plus holds more", async () => {
    const db = new DatabaseSync(":memory:");
    const { store } = await createTestTaskStore(db);
    fill(db, "tasks", PLAN_LIMITS.account.tasks, "status");
    db.exec("UPDATE tasks SET deletedAt = '2026-12-13T00:00:00Z' WHERE id = 'tasks-1'");
    const freed = store.push([op("task", "fits", { title: "Fits", status: "open" })], ACTOR);
    assert.equal(freed.result.results[0].status, "applied");
    const full = store.push([op("task", "full", { title: "Full", status: "open" })], ACTOR);
    assert.equal(full.result.results[0].status, "rejected");
    store.putEntitlement(grantRow("grant:test", "plus", null, null), "admin");
    const plus = store.push([op("task", "plus", { title: "On Plus", status: "open" })], ACTOR);
    assert.equal(plus.result.results[0].status, "applied");
  });

  it("counts the rows a push adds, so one big push cannot pass the ceiling", async () => {
    const db = new DatabaseSync(":memory:");
    const { store } = await createTestTaskStore(db);
    fill(db, "projects", ENTITY_LIMITS.maxProjectsPerAccount - 1, "status");
    const r = store.push([
      op("project", "p-a", { title: "A", status: "active" }),
      op("project", "p-b", { title: "B", status: "active" }),
    ], ACTOR);
    assert.deepEqual(r.result.results.map((x) => x.status), ["applied", "rejected"]);
    assert.equal((r.result.results[1] as { reason: string }).reason, "project_limit_exceeded");
  });

  it("refuses an area and a tag past their ceilings", async () => {
    const db = new DatabaseSync(":memory:");
    const { store } = await createTestTaskStore(db);
    fill(db, "areas", ENTITY_LIMITS.maxAreasPerAccount);
    db.exec(`WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ${ENTITY_LIMITS.maxTagsPerAccount})
      INSERT INTO tags (id, name, rev, updatedAt) SELECT 'tag-' || i, 'tag ' || i, 0, '2026-12-13T00:00:00Z' FROM c`);
    const r = store.push([op("area", "a-new", { title: "New" }), op("tag", "t-new", { name: "new" })], ACTOR);
    assert.deepEqual(r.result.results.map((x) => (x as { reason?: string }).reason), ["area_limit_exceeded", "account_tag_limit_exceeded"]);
  });

  it("refuses a title over the ceiling at the wire", () => {
    const long = "x".repeat(ENTITY_LIMITS.titleMax + 1);
    const parsed = zPushBody.safeParse({ ops: [{ clientOpId: "ceil_title_op", op: "upsert", entity: "task", id: "t", fields: { title: long } }] });
    assert.equal(parsed.success, false);
    const ok = zPushBody.safeParse({ ops: [{ clientOpId: "ceil_title_op", op: "upsert", entity: "task", id: "t", fields: { title: long.slice(1) } }] });
    assert.equal(ok.success, true);
  });

  it("a free account adds no file row; files it has stay", async () => {
    const { store } = await createTestTaskStore();
    store.push([op("task", "t1", { title: "Task", status: "open" })], ACTOR);
    const file = { taskId: "t1", filename: "a.txt", contentType: "text/plain", byteCount: 1, createdAt: "2026-12-13T00:00:00Z" };
    const free = store.push([op("attachment", "f1", file)], ACTOR);
    assert.equal((free.result.results[0] as { reason: string }).reason, "attachments_not_in_plan");
    store.putEntitlement(grantRow("grant:test", "plus", null, null), "admin");
    assert.equal(store.push([op("attachment", "f2", file)], ACTOR).result.results[0].status, "applied");
    store.putEntitlement({ ...grantRow("grant:test", "plus", Date.now() - 1, null) }, "admin");
    assert.equal(store.readAttachments("t1").length, 1);
    assert.equal(store.push([op("attachment", "f2", { filename: "b.txt" })], ACTOR).result.results[0].status, "applied");
  });

  it("refuses a conversation turn past the ceiling", async () => {
    const db = new DatabaseSync(":memory:");
    const { store } = await createTestTaskStore(db);
    store.push([op("task", "t1", { title: "Task", status: "open" })], ACTOR);
    db.exec(`WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ${ENTITY_LIMITS.maxTurnsPerTask})
      INSERT INTO turns (taskId, seq, role, step, ts, rev, updatedAt) SELECT 't1', i, 'user', 'discuss', '2026-12-13T00:00:00Z', 0, '2026-12-13T00:00:00Z' FROM c`);
    const r = store.push([{ clientOpId: "ceil_turn_op", op: "appendTurn", taskId: "t1", turn: { role: "user", step: "discuss", note: "hi", ts: "2026-12-13T00:00:00Z" } } as never], ACTOR);
    assert.equal((r.result.results[0] as { reason: string }).reason, "turn_limit_exceeded");
  });
});
