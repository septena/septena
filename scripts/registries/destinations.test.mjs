import { test } from "node:test";
import assert from "node:assert/strict";
import { validateDestinations, swiftDestinations } from "./destinations.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("destinations: the registry validates", () => {
  validateDestinations(docs.dests, docs.icons, docs.caps);
});

test("destinations: a broken document fails", () => {
  assert.throws(() => validateDestinations({}, docs.icons, docs.caps));
});

test("destinations: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftDestinations).includes("enum RegistryDestinationID: String, CaseIterable, Hashable, Sendable {"));
});
