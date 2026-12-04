// Task disclosure (docs/TASK_DISCLOSURE_SPEC.md): the quick editor shows set
// values, at most four icons and a ⋯ menu; the row menu keeps few top items.

import assert from "node:assert/strict";
import test from "node:test";
import { ACTIONS_CATALOG, SURFACES_CATALOG } from "../src/lib/generated/registries.ts";
import { foldedAttributes, inlineAttributes, inlineTier, taskPageBlocks } from "../src/lib/taskPage.ts";

test("the quick editor shows at most four icons, in registry order", () => {
  const icons = inlineAttributes("icon").map((a) => a.id);
  assert.ok(icons.length <= 4);
  assert.deepEqual(icons, ["when", "tags", "checklist", "discuss"]);
});

test("Deadline, Remind and Repeat fold into When; the picker adds rows only for those without one", () => {
  assert.deepEqual(foldedAttributes("when").map((a) => a.id), ["deadline", "reminder", "repeat"]);
  assert.deepEqual(foldedAttributes("when", "en", true).map((a) => a.id), ["deadline", "reminder"]);
});

test("History is on the page only; every attribute has a tier", () => {
  assert.equal(inlineTier("history"), "page");
  for (const a of SURFACES_CATALOG.taskAttributes) assert.ok("inline" in a, `${a.id} has no inline tier`);
});

test("inline, checklist, attachments and references show only when set or opened", () => {
  const none = taskPageBlocks("inline", "en", undefined, undefined, false, new Set()).map((b) => b.kind);
  assert.deepEqual(none, ["header", "notes", "attributes"]);
  const some = taskPageBlocks("inline", "en", undefined, undefined, false, new Set(["checklist", "conversation"])).map((b) => b.kind);
  assert.deepEqual(some, ["header", "notes", "attributes", "checklist", "conversation"]);
  // The page always shows them.
  const page = taskPageBlocks("page", "en", undefined, undefined, false, new Set()).map((b) => b.kind);
  for (const kind of ["checklist", "attachments", "references"]) assert.ok(page.includes(kind as never), kind);
});

test("the grouped row menu has few top items and nests setters and rare actions", () => {
  const tree = ACTIONS_CATALOG.contextMenus["task.rowGrouped"];
  const top = tree.filter((i) => i.kind !== "divider" && i.kind !== "slot");
  // Review rows (Accept, Send Back, Got It Back) are conditional; the rest is the menu.
  const always = top.filter((i) => !("id" in i) || !["task.acceptReview", "task.sendBackReview", "task.gotItBack"].includes(i.id));
  assert.ok(always.length <= 10, `${always.length} top items`);
  const sub = (id: string) => tree.find((i) => i.kind === "submenu" && i.id === id);
  assert.ok(sub("set") && sub("more") && sub("move"));
});
