import { test } from "node:test";
import assert from "node:assert/strict";
import { validateAppIntents, validateTaskReferences, swiftTaskSurfaces } from "./task-surfaces.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("task-surfaces: the registry validates", () => {
  validateTaskReferences(docs.surfaces, docs.icons, docs.caps, docs.entities);
  validateAppIntents(docs.surfaces, docs.icons);
});

test("task-surfaces: a broken document fails", () => {
  assert.throws(() => validateTaskReferences({}, docs.icons, docs.caps, docs.entities));
  assert.throws(() => validateAppIntents({}, docs.icons));
});

test("task-surfaces: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftTaskSurfaces).includes("struct RegistryTaskReferenceKind: Sendable, Hashable {"));
});
