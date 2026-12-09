import assert from "node:assert/strict";
import test from "node:test";
import { ensureCoreReady } from "../src/lib/core/index.ts";
import {
  listSortFor,
  listSortKey,
  listSortOptions,
  listSortPatch,
  nextListSortMap,
  readListSortMap,
  sortListItems,
  bandListItems,
} from "../src/lib/listSort.ts";
import { coalesceOutboxOp } from "../src/lib/store/db.ts";
import type { TaskRow } from "../src/lib/types.ts";

const task = (id: string, title: string, scheduled: string | null = null): TaskRow =>
  ({ id, title, status: "open", scheduled }) as TaskRow;

const items = [
  { task: task("t1", "Charlie", "2026-12-03") },
  { task: task("t2", "alpha") },
  { task: task("t3", "Bravo", "2026-12-01") },
];

test("Manual returns the input order without the core", () => {
  assert.deepEqual(
    sortListItems(items, "manual", (i) => i.task).map((i) => i.task.id),
    ["t1", "t2", "t3"],
  );
});

test("a core error returns the manual order", async () => {
  await ensureCoreReady();
  // A sort value the core rejects, and (on a core without sortTasks) the unknown function.
  const out = sortListItems(items, "bogus" as never, (i) => i.task);
  assert.deepEqual(out.map((i) => i.task.id), ["t1", "t2", "t3"]);
});

test("a sorted list keeps pinned rows and each group's slots", async () => {
  await ensureCoreReady();
  const out = sortListItems(items, "title", (i) => i.task, () => "", (i) => i.task.id === "t1");
  // t1 stays first whatever the core does; t2 and t3 are either sorted or left in manual order.
  assert.equal(out[0].task.id, "t1");
  assert.deepEqual(new Set(out.map((i) => i.task.id)), new Set(["t1", "t2", "t3"]));
});

test("Last touched shows only when the linked core sorts by it (#908)", async () => {
  await ensureCoreReady();
  const touched = (id: string, touchedAt: string | null, createdAt: string): TaskRow =>
    ({ id, title: id, status: "open", touchedAt, createdAt }) as TaskRow;
  const rows = [
    { task: touched("old", "2026-11-01T08:00:00Z", "2026-10-01T08:00:00Z") },
    { task: touched("never", null, "2026-11-25T08:00:00Z") },
    { task: touched("new", "2026-12-07T08:00:00Z", "2026-10-01T08:00:00Z") },
  ];
  const offered = listSortOptions().some((o) => o.value === "touched");
  const out = sortListItems(rows, "touched", (i) => i.task).map((i) => i.task.id);
  if (offered) {
    // The core knows the sort: newest touch first, no touch reads as the creation time.
    assert.deepEqual(out, ["new", "never", "old"]);
    assert.equal(listSortFor({ anytime: "touched" }, "anytime"), "touched");
  } else {
    // A pinned core older than the sort: the menu leaves it out and a stored choice shows Manual.
    assert.deepEqual(out, ["old", "never", "new"]);
    assert.equal(listSortFor({ anytime: "touched" }, "anytime"), "manual");
  }
  // Every choice the core already knew stays in the menu, in registry order.
  assert.deepEqual(
    listSortOptions().map((o) => o.value).filter((v) => v !== "touched"),
    ["manual", "when", "deadline", "title", "created"],
  );
});

test("list keys follow the registry and the spec", () => {
  assert.equal(listSortKey({ kind: "smart", id: "today" }), null);
  assert.equal(listSortKey({ kind: "smart", id: "anytime" }), "anytime");
  assert.equal(listSortKey({ kind: "smart", id: "upcoming" }), null);
  assert.equal(listSortKey({ kind: "smart", id: "logbook" }), null);
  assert.equal(listSortKey({ kind: "project", id: "p1" }), "project:p1");
  assert.equal(listSortKey({ kind: "area", id: "a1" }), "area:a1");
});

test("the stored record drops invalid values, Manual removes the key, stale lists drop", () => {
  const map = readListSortMap({ today: "when", anytime: "manual", "project:p1": "nope", "project:p2": "title", "area:a9": "created" });
  assert.deepEqual(map, { today: "when", "project:p2": "title", "area:a9": "created" });
  assert.equal(listSortFor(map, "anytime"), "manual");
  const live = { projectIds: new Set(["p2"]), areaIds: new Set<string>() };
  assert.deepEqual(nextListSortMap(map, "today", "manual", live), { "project:p2": "title" });
  assert.deepEqual(nextListSortMap(map, "anytime", "deadline", live), {
    today: "when",
    "project:p2": "title",
    anytime: "deadline",
  });
});

test("the patch holds only the changed lists, and null for a removed one (#827)", () => {
  const before = { today: "when", "project:p2": "title" } as const;
  assert.deepEqual(listSortPatch(before, { today: "title", "project:p2": "title" }), { today: "title" });
  assert.deepEqual(listSortPatch(before, { "project:p2": "title" }), { today: null });
  assert.deepEqual(listSortPatch({}, { anytime: "when" }), { anytime: "when" });
  assert.deepEqual(listSortPatch(before, before), {});
});

test("two queued Sort By writes merge their patches; a whole-value write drops the patch (#827)", () => {
  const op = (fields: Record<string, unknown>, n: number) =>
    ({ clientOpId: `c${n}`, op: "upsert", entity: "setting", id: "listSort", fields, queuedAt: n }) as const;
  const first = coalesceOutboxOp([], op({ value: { today: "title" }, patch: { today: "title" } }, 1));
  const both = coalesceOutboxOp(first, op({ value: { today: "title", anytime: "when" }, patch: { anytime: "when" } }, 2));
  assert.equal(both.length, 1);
  assert.deepEqual(both[0].op === "upsert" && both[0].fields, {
    value: { today: "title", anytime: "when" },
    patch: { today: "title", anytime: "when" },
  });
  const replaced = coalesceOutboxOp(both, op({ value: { anytime: "when" } }, 3));
  assert.deepEqual(replaced[0].op === "upsert" && replaced[0].fields, { value: { anytime: "when" } });
});

test("bands put Today first and faded last inside each group (ADR 0069)", async () => {
  await ensureCoreReady();
  const rows = [
    { id: "f", onToday: false, faded: true, g: "a" },
    { id: "r", onToday: false, faded: false, g: "a" },
    { id: "x", onToday: false, faded: false, g: "b" },
    { id: "t", onToday: true, faded: false, g: "a" },
    { id: "y", onToday: true, faded: false, g: "b" },
  ];
  const out = bandListItems(rows, (r) => ({ id: r.id, onToday: r.onToday, faded: r.faded }), (r) => r.g);
  assert.deepEqual(out.map((r) => r.id), ["t", "r", "y", "f", "x"]);
});
