import { test } from "node:test";
import assert from "node:assert/strict";
import { validateEntities, swiftEntities } from "./entities.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("entities: the registry validates", () => {
  validateEntities(docs.entities);
});

test("entities: a broken document fails", () => {
  assert.throws(() => validateEntities({}));
});

test("entities: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftEntities).includes("enum RegistryEntityLimits {"));
});
