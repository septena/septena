import { test } from "node:test";
import assert from "node:assert/strict";
import { validateRules, swiftRules } from "./rules.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("rules: the registry validates", () => {
  validateRules(docs.rules);
});

test("rules: a broken document fails", () => {
  assert.throws(() => validateRules({}));
});

test("rules: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftRules).includes("enum RegistryRules {"));
});
