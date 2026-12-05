import { test } from "node:test";
import assert from "node:assert/strict";
import { validateSurfaces, swiftSurfaces } from "./surfaces.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("surfaces: the registry validates", () => {
  validateSurfaces(docs.surfaces, docs.icons, docs.caps, docs.plans);
});

test("surfaces: a broken document fails", () => {
  assert.throws(() => validateSurfaces({}, docs.icons, docs.caps, docs.plans));
});

test("surfaces: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftSurfaces).includes("struct RegistryNotice: Sendable, Hashable, Identifiable {"));
});
