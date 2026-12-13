import assert from "node:assert/strict";
import test from "node:test";
import { ENTITY_LIMITS } from "../src/lib/generated/registries.ts";
import { ceilingNotice, clampCeilingFields, clampText, isQuietRejection } from "../src/lib/ceilings.ts";
import { addsNoFiles } from "../src/lib/plans.ts";
import type { Entitlement } from "../src/lib/types.ts";

test("clampText keeps short text and never splits a surrogate pair", () => {
  assert.equal(clampText("abc", 5), "abc");
  assert.equal(clampText("abcdef", 3), "abc");
  // "a😀" is 3 UTF-16 units; a cut at 2 would leave half the emoji.
  assert.equal(clampText("a😀b", 2), "a");
});

test("clampCeilingFields clamps titles and notes to the registry ceilings", () => {
  const long = "x".repeat(ENTITY_LIMITS.titleMax + 5);
  const notes = "n".repeat(ENTITY_LIMITS.notesMax + 5);
  const task = clampCeilingFields("task", { title: long, notes });
  assert.equal(task.title.length, ENTITY_LIMITS.titleMax);
  assert.equal(task.notes.length, ENTITY_LIMITS.notesMax);
  const item = clampCeilingFields("checklistItem", { title: long });
  assert.equal(item.title.length, ENTITY_LIMITS.titleMax);
  // Entities without a title ceiling pass through unchanged.
  const tag = { title: long };
  assert.equal(clampCeilingFields("tag", tag), tag);
  const short = { title: "ok", notes: null };
  assert.equal(clampCeilingFields("project", short), short);
});

test("ceilingNotice picks taskLimit with the number, ceilingReached for the rest", () => {
  const task = ceilingNotice("task_limit_exceeded", 10000, "en");
  assert.ok(task);
  assert.match(task.message, /10,000/);
  const project = ceilingNotice("project_limit_exceeded", 5000, "en");
  assert.ok(project);
  assert.notEqual(project.title, task.title);
  assert.equal(ceilingNotice("checklist_limit_exceeded", undefined, "en")?.title, project.title);
  assert.equal(ceilingNotice("validation_failed", null, "en"), null);
});

test("a file refusal for the plan is quiet", () => {
  assert.equal(isQuietRejection("attachments_not_in_plan"), true);
  assert.equal(isQuietRejection("task_limit_exceeded"), false);
});

test("addsNoFiles reads attachmentsGB 0 on a signed-in account", () => {
  const free = { active: false, plan: "free", limits: { attachmentsGB: 0 }, entitlements: [] } as Entitlement;
  const plus = { active: true, plan: "plus", limits: { attachmentsGB: 10 }, entitlements: [] } as Entitlement;
  assert.equal(addsNoFiles(free, true), true);
  assert.equal(addsNoFiles(free, false), false);
  assert.equal(addsNoFiles(plus, true), false);
  assert.equal(addsNoFiles(null, true), false);
});
