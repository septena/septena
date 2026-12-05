import { test } from "node:test";
import assert from "node:assert/strict";
import { validateFirstRun, swiftFirstRun } from "./first-run.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("first-run: the registry validates", () => {
  validateFirstRun(docs.surfaces, docs.icons, docs.caps, docs.settings);
});

test("first-run: a broken document fails", () => {
  assert.throws(() => validateFirstRun({}, docs.icons, docs.caps, docs.settings));
});

test("first-run: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftFirstRun).includes("struct RegistryFirstRunButton: Sendable, Hashable {"));
});
