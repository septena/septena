import { test } from "node:test";
import assert from "node:assert/strict";
import { validateStats, swiftStats } from "./stats.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("stats: the registry validates", () => {
  validateStats(docs.stats);
});

test("stats: a broken document fails", () => {
  assert.throws(() => validateStats({}));
});

test("stats: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftStats).includes("enum RegistryStats {"));
});
