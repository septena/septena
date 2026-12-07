// Task page conformance (#952, docs/TASK_PAGE_SPEC.md §1): the web editor
// renders the registry's blocks and attributes, in the registry's order, and
// nothing the registry does not list.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SURFACES_CATALOG } from "../src/lib/generated/registries.ts";
import {
  WEB_TASK_ATTRIBUTE_IDS,
  WEB_TASK_PAGE_KINDS,
  orderTaskRefs,
  referencePlaceholder,
  taskPageAttributes,
  taskPageBlocks,
  taskPageDepth,
  type TaskPageDepth,
} from "../src/lib/taskPage.ts";
import { trackedLink } from "../src/lib/tracked.ts";
import type { TaskRefRow } from "../src/lib/types.ts";

const registryBlocks = SURFACES_CATALOG.taskPage.blocks;
const registryAttributes = SURFACES_CATALOG.taskAttributes.map((a) => a.id as string);
const editorSource = readFileSync(new URL("../src/components/TaskRowItem.tsx", import.meta.url), "utf8");

/** The `case "x":` labels of the switch that starts at `marker`, up to its `default:`. */
function switchCases(marker: string): string[] {
  const start = editorSource.indexOf(marker);
  assert.ok(start >= 0, `TaskRowItem.tsx has no ${marker}`);
  const end = editorSource.indexOf("default:", start);
  return [...editorSource.slice(start, end).matchAll(/case "([a-z]+)":/g)].map((m) => m[1]);
}

function isInRegistryOrder(ids: readonly string[], registry: readonly string[]): boolean {
  const idx = ids.map((id) => registry.indexOf(id));
  return idx.every((i, n) => i >= 0 && (n === 0 || i > idx[n - 1]));
}

test("every block the web editor renders is a registry block kind", () => {
  const kinds = new Set<string>(registryBlocks.map((b) => b.kind));
  for (const kind of WEB_TASK_PAGE_KINDS) assert.ok(kinds.has(kind), `web renders "${kind}", which taskPage.blocks does not list`);
  assert.deepEqual(new Set(switchCases("switch (block.kind)")), new Set(WEB_TASK_PAGE_KINDS));
});

test("every attribute the web editor renders is a registry attribute", () => {
  for (const id of WEB_TASK_ATTRIBUTE_IDS) assert.ok(registryAttributes.includes(id), `web renders "${id}", which taskAttributes does not list`);
  assert.deepEqual(new Set(switchCases("switch (attribute.id)")), new Set(WEB_TASK_ATTRIBUTE_IDS));
});

test("the editor draws its sections only from the registry lists", () => {
  assert.match(editorSource, /taskPageBlocks\(depth, lang,/);
  assert.match(editorSource, /blocks\.map\(\(block\) =>/);
  assert.match(editorSource, /attributes\.map\(\(attribute\) =>/);
});

test("each depth shows the registry's blocks in the registry's order", () => {
  for (const depth of ["inline", "page", "review"] as TaskPageDepth[]) {
    const expected = registryBlocks
      .filter((b) => (b.depths as readonly string[]).includes(depth))
      .filter((b) => depth !== "inline" || !("inlineWhenStarted" in b && b.inlineWhenStarted === true))
      .map((b) => b.id);
    // `leadsAt` moves a block up, so compare as sets here; the order checks follow.
    assert.deepEqual(new Set(taskPageBlocks(depth).map((b) => b.id)), new Set(expected), `${depth} blocks`);
  }
  assert.deepEqual(taskPageBlocks("inline").map((b) => b.kind), [
    "header", "notes", "attributes", "checklist", "attachments", "references",
  ]);
  // At the review depth the conversation `leadsAt`: it comes right after the header (AGENT_QUESTIONS_SPEC §2).
  assert.deepEqual(taskPageBlocks("review").map((b) => b.kind), ["header", "conversation", "notes", "provenance"]);
  assert.deepEqual(taskPageBlocks("page").map((b) => b.kind).slice(0, 2), ["header", "notes"]);
  // The conversation joins the quick view once it has started.
  assert.deepEqual(taskPageBlocks("inline", "en", undefined, undefined, true).map((b) => b.kind), [
    "header", "notes", "attributes", "checklist", "attachments", "references", "conversation",
  ]);
});

test("a block web has no renderer for is left out, the rest keep their order", () => {
  const ids = taskPageBlocks("page", "en", ["history", "header", "references"]).map((b) => b.kind);
  assert.deepEqual(ids, ["header", "references", "history"]);
});

test("the attribute row is in registry order with registry labels", () => {
  const row = taskPageAttributes();
  assert.ok(isInRegistryOrder(row.map((a) => a.id), registryAttributes));
  assert.deepEqual(row.map((a) => a.id), registryAttributes.filter((id) => (WEB_TASK_ATTRIBUTE_IDS as readonly string[]).includes(id)));
  for (const a of row) {
    assert.equal(a.label, SURFACES_CATALOG.taskAttributes.find((r) => r.id === a.id)?.label);
  }
});

test("the page shows the review depth while the task waits for review", () => {
  assert.equal(taskPageDepth(false, true), "inline");
  assert.equal(taskPageDepth(true, false), "page");
  assert.equal(taskPageDepth(true, true), "review");
});

test("an open question opens the Answer page; Edit Task goes on to the page depth (ADR 0071)", () => {
  assert.equal(taskPageDepth(true, false, true), "review");
  assert.equal(taskPageDepth(false, false, true), "inline");
  assert.equal(taskPageDepth(true, false, true, true), "page");
  assert.equal(taskPageDepth(true, true, false, true), "page");
  assert.equal(taskPageDepth(true, false, false, false), "page");
});

test("the reference field placeholder is the registry's", () => {
  assert.equal(referencePlaceholder(), SURFACES_CATALOG.taskReferences.add.placeholder);
  assert.ok(!/Paste a link or GitHub issue/.test(editorSource));
});

const ref = (fields: Partial<TaskRefRow>): TaskRefRow => ({ id: "r", taskId: "t", key: "url:https://x.test", ...fields });

test("references render in position order", () => {
  const refs = [
    ref({ id: "today", position: 2, createdAt: "2026-11-01T00:00:00Z" }),
    ref({ id: "none", position: null, createdAt: "2026-10-01T00:00:00Z" }),
    ref({ id: "inbox", position: 1, createdAt: "2026-11-02T00:00:00Z" }),
    ref({ id: "tie-b", position: 3, createdAt: "2026-11-05T00:00:00Z" }),
    ref({ id: "tie-a", position: 3, createdAt: "2026-11-04T00:00:00Z" }),
  ];
  assert.deepEqual(orderTaskRefs(refs).map((r) => r.id), ["inbox", "today", "tie-a", "tie-b", "none"]);
  assert.match(editorSource, /orderedRefs\.map\(/);
});

test("a tracked row without an issue links the first reference in position order", () => {
  const link = trackedLink([
    ref({ id: "b", position: 2, key: "url:https://two.test" }),
    ref({ id: "a", position: 1, key: "url:https://one.test" }),
  ]);
  assert.equal(link?.url, "https://one.test");
});

// Discuss (#552): the line under a provider turn and the task detail controls.
test("turnProviderLine names the model that wrote a turn", async () => {
  const { turnProviderLine } = await import("../src/lib/taskPage.ts");
  assert.equal(turnProviderLine("onDevice"), "From the on-device model");
  assert.equal(turnProviderLine("claude"), "From your Claude");
  assert.equal(turnProviderLine("applePCC"), "From Private Cloud Compute");
  assert.equal(turnProviderLine("some-agent"), "");
  assert.equal(turnProviderLine(null), "");
  assert.equal(turnProviderLine(undefined), "");
});

test("taskDetailControl reads the connect-first and check-failed lines", async () => {
  const { taskDetailControl } = await import("../src/lib/taskPage.ts");
  assert.equal(taskDetailControl("conversationConnectFirst"), "Connect Claude in Settings first, then tap Discuss.");
  assert.match(taskDetailControl("conversationCheckFailed"), /Could not reach your account/);
  assert.equal(taskDetailControl("noSuchControl"), "");
});

test("claudeConnected counts connections, not the 30-day agent count", async () => {
  const { claudeConnected } = await import("../src/lib/taskPage.ts");
  assert.equal(claudeConnected({ connections: [] }), false);
  assert.equal(claudeConnected({ connections: [{ id: "a" }] }), true);
});
