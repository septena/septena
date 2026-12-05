import { test } from "node:test";
import assert from "node:assert/strict";
import { validateActions, swiftActions } from "./actions.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("actions: the registry validates", () => {
  validateActions(docs.actions, docs.icons, docs.caps, new Set(docs.dests.destinations.map((d) => d.id)));
});

test("actions: a broken document fails", () => {
  assert.throws(() => validateActions({}, docs.icons, docs.caps, new Set()));
});

test("actions: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftActions).includes("struct RegistryShortcutEntry: Sendable, Hashable, Identifiable {"));
});
