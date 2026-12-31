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
  const lines = sectionLines(swiftEntities);
  assert.ok(lines.includes("enum RegistryEntityLimits {"));
  assert.ok(lines.includes("struct RegistryCalendarEvent: Codable, Hashable, Identifiable, Sendable {"));
  assert.ok(lines.includes("enum RegistryCalendarEventFields {"));
});
