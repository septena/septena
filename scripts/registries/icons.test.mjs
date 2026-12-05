import { test } from "node:test";
import assert from "node:assert/strict";
import { validateIcons, swiftIcons } from "./icons.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("icons: the registry validates", () => {
  validateIcons(docs.icons);
});

test("icons: a broken document fails", () => {
  assert.throws(() => validateIcons({}));
});

test("icons: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftIcons).includes("enum RegistryIcons {"));
});
