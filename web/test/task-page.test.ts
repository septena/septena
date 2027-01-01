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
  WIDE_TASK_PANE_MEDIA_QUERY,
  WIDE_TASK_PANE_MIN_WIDTH,
  clampRepeatInterval,
  combineLocalDateTime,
  conversationInAttributesCard,
  escapePagePicker,
  escapeTaskPage,
  followTaskPageSelection,
  formatReminderValue,
  localDateTimeParts,
  orderTaskRefs,
  referencePlaceholder,
  reminderPresets,
  repeatSummaryLabel,
  taskPageAttributes,
  taskPageBlocks,
  taskPageDepth,
  taskPageHostMode,
  togglePagePicker,
  toggleTaskPageInfo,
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

// Embedded page pickers & Discuss card placement (#1556, docs/TASK_PAGE_SPEC.md §3).
test("togglePagePicker keeps at most one embedded picker open at a time", () => {
  assert.equal(togglePagePicker(null, "when"), "when");
  assert.equal(togglePagePicker("when", "deadline"), "deadline");
  assert.equal(togglePagePicker("deadline", "reminder"), "reminder");
  assert.equal(togglePagePicker("reminder", "repeat"), "repeat");
  assert.equal(togglePagePicker("repeat", "repeat"), null);
});

test("escapePagePicker closes sub-calendar first, then the open picker, before the page", () => {
  const step1 = escapePagePicker({ openPicker: "when", calendarOpen: true });
  assert.deepEqual(step1, { openPicker: "when", calendarOpen: false, handled: true });

  const step2 = escapePagePicker(step1);
  assert.deepEqual(step2, { openPicker: null, calendarOpen: false, handled: true });

  const step3 = escapePagePicker(step2);
  assert.deepEqual(step3, { openPicker: null, calendarOpen: false, handled: false });
});

test("conversationInAttributesCard places conversation inside Discuss card on page depth only", () => {
  const pageBlocks = taskPageBlocks("page");
  const inlineBlocks = taskPageBlocks("inline", "en", undefined, undefined, true);
  const reviewBlocks = taskPageBlocks("review");

  assert.equal(conversationInAttributesCard("page", pageBlocks), true);
  assert.equal(conversationInAttributesCard("inline", inlineBlocks), false);
  assert.equal(conversationInAttributesCard("review", reviewBlocks), false);
  // Subset without attributes (e.g. Do screen details) keeps conversation standalone.
  assert.equal(conversationInAttributesCard("page", [{ kind: "notes" }, { kind: "conversation" }]), false);
  assert.equal(conversationInAttributesCard("page", [{ kind: "attributes" }]), false);
});

test("reminderPresets builds 1h, tonight (when >15m away), and tomorrow 09:00", () => {
  const morning = new Date(2027, 0, 10, 10, 30, 45);
  const morningPresets = reminderPresets(morning);
  assert.deepEqual(morningPresets.map((p) => p.id), ["reminderInOneHour", "reminderTonight", "reminderTomorrow"]);
  assert.equal(morningPresets[0].date.getHours(), 11);
  assert.equal(morningPresets[0].date.getMinutes(), 30);
  assert.equal(morningPresets[1].date.getHours(), 18);
  assert.equal(morningPresets[1].date.getMinutes(), 0);
  assert.equal(morningPresets[2].date.getDate(), 11);
  assert.equal(morningPresets[2].date.getHours(), 9);

  // At 17:50, tonight 18:00 is <= 15 minutes away, so it omits Tonight.
  const evening = new Date(2027, 0, 10, 17, 50, 0);
  assert.deepEqual(reminderPresets(evening).map((p) => p.id), ["reminderInOneHour", "reminderTomorrow"]);
});

test("localDateTimeParts and combineLocalDateTime round-trip local date and time", () => {
  const iso = combineLocalDateTime("2027-01-15", "14:25");
  assert.ok(iso);
  const parts = localDateTimeParts(iso, new Date(2027, 0, 1, 9, 0));
  assert.deepEqual(parts, { day: "2027-01-15", time: "14:25" });

  assert.equal(combineLocalDateTime("2027-02-30", "10:00"), null);
  assert.equal(combineLocalDateTime("2027-01-15", "25:00"), null);
  assert.equal(formatReminderValue(null, null, "2027-01-15"), "No reminder");
});

test("repeatSummaryLabel and clampRepeatInterval format recurrence cleanly", () => {
  assert.equal(clampRepeatInterval(0), 1);
  assert.equal(clampRepeatInterval(150), 99);
  assert.equal(clampRepeatInterval(3.9), 3);
  assert.equal(repeatSummaryLabel({ recurrenceUnit: null, recurrenceInterval: null, recurrencePaused: false }), "No repeat");
  assert.equal(repeatSummaryLabel({ recurrenceUnit: "week", recurrenceInterval: 1, recurrencePaused: false }), "Weekly");
  assert.equal(repeatSummaryLabel({ recurrenceUnit: "week", recurrenceInterval: 2, recurrencePaused: false }), "2 × Week");
  assert.equal(repeatSummaryLabel({ recurrenceUnit: "day", recurrenceInterval: 1, recurrencePaused: true }), "Daily · Paused");
});

test("web task page embeds When, Deadline, Reminder and Repeat pickers without native select or datetime-local", () => {
  const pagePickersSource = readFileSync(new URL("../src/components/PagePickers.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(pagePickersSource, /<select\b/);
  assert.doesNotMatch(pagePickersSource, /datetime-local/);
  assert.match(editorSource, /DateBoardInline/);
  assert.match(editorSource, /EmbeddedReminderPicker/);
  assert.match(editorSource, /EmbeddedRepeatPicker/);
  assert.match(editorSource, /useEscapeToClose\(isPageMode && openPagePicker !== null/);
  assert.match(editorSource, /conversationInAttributesCard\(depth, blocks\)/);
  assert.match(editorSource, /data-discuss-card="attributes"/);
});

// Wide-window trailing pane (#1557, docs/TASK_PAGE_SPEC.md §2).
test("taskPageHostMode docks as a trailing pane at wide widths and keeps the drawer below", () => {
  assert.equal(WIDE_TASK_PANE_MIN_WIDTH, 1024);
  assert.equal(WIDE_TASK_PANE_MEDIA_QUERY, "(min-width: 1024px)");
  assert.equal(taskPageHostMode(390), "drawer");
  assert.equal(taskPageHostMode(768), "drawer");
  assert.equal(taskPageHostMode(1023), "drawer");
  assert.equal(taskPageHostMode(1024), "pane");
  assert.equal(taskPageHostMode(1440), "pane");
});

test("followTaskPageSelection swaps the wide pane on single-row selection and leaves closed or drawer states untouched", () => {
  // Open pane on wide window follows single-row selection.
  assert.equal(
    followTaskPageSelection({ mode: "pane", openTaskPageId: "t1", selectedTaskId: "t2", selectedCount: 1 }),
    "t2",
  );
  // Clicking a row while the pane is closed never opens it.
  assert.equal(
    followTaskPageSelection({ mode: "pane", openTaskPageId: null, selectedTaskId: "t2", selectedCount: 1 }),
    null,
  );
  // Multi-select or empty selection keeps the current task in the pane.
  assert.equal(
    followTaskPageSelection({ mode: "pane", openTaskPageId: "t1", selectedTaskId: "t2", selectedCount: 2 }),
    "t1",
  );
  assert.equal(
    followTaskPageSelection({ mode: "pane", openTaskPageId: "t1", selectedTaskId: null, selectedCount: 0 }),
    "t1",
  );
  // Narrow modal drawer does not swap on background selection changes.
  assert.equal(
    followTaskPageSelection({ mode: "drawer", openTaskPageId: "t1", selectedTaskId: "t2", selectedCount: 1 }),
    "t1",
  );
});

test("toggleTaskPageInfo (⌥⌘I) opens the selected task and hides an open page cleanly", () => {
  assert.equal(toggleTaskPageInfo({ openTaskPageId: null, selectedTaskId: "t1" }), "t1");
  assert.equal(toggleTaskPageInfo({ openTaskPageId: "t1", selectedTaskId: "t1" }), null);
  assert.equal(toggleTaskPageInfo({ openTaskPageId: "t1", selectedTaskId: "t2" }), null);
  assert.equal(toggleTaskPageInfo({ openTaskPageId: "t1", selectedTaskId: null }), null);
  assert.equal(toggleTaskPageInfo({ openTaskPageId: null, selectedTaskId: null }), null);
});

test("escapeTaskPage closes sub-calendar, then embedded picker, then the task page pane/drawer", () => {
  const s1 = escapeTaskPage({ openTaskPageId: "t1", openPicker: "when", calendarOpen: true });
  assert.deepEqual(s1, { openTaskPageId: "t1", openPicker: "when", calendarOpen: false, handled: true });

  const s2 = escapeTaskPage(s1);
  assert.deepEqual(s2, { openTaskPageId: "t1", openPicker: null, calendarOpen: false, handled: true });

  const s3 = escapeTaskPage(s2);
  assert.deepEqual(s3, { openTaskPageId: null, openPicker: null, calendarOpen: false, handled: true });

  const s4 = escapeTaskPage(s3);
  assert.deepEqual(s4, { openTaskPageId: null, openPicker: null, calendarOpen: false, handled: false });
});

test("TaskPageDrawer and SeptenaApp wire wide trailing pane beside the list with no backdrop and keep narrow drawer", () => {
  const drawerSource = readFileSync(new URL("../src/components/TaskPageDrawer.tsx", import.meta.url), "utf8");
  const appSource = readFileSync(new URL("../src/components/SeptenaApp.tsx", import.meta.url), "utf8");

  assert.match(drawerSource, /mode === "pane"/);
  assert.match(drawerSource, /data-task-page-host="pane"/);
  assert.match(drawerSource, /data-task-page-host="drawer"/);
  assert.match(drawerSource, /bg-black\/25/);
  assert.match(drawerSource, /useEscapeToClose\(open, handleClose\)/);
  assert.match(drawerSource, /<TaskDetailEditor key=\{itemProps\.task\.id\}/);

  assert.match(appSource, /WIDE_TASK_PANE_MEDIA_QUERY/);
  assert.match(appSource, /followTaskPageSelection\(/);
  assert.match(appSource, /toggleTaskPageInfo\(/);
  assert.match(appSource, /e\.code === "KeyI"/);
  assert.match(appSource, /<\/main>\s*<TaskPageDrawer/);
});
