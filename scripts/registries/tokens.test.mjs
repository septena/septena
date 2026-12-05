import { test } from "node:test";
import assert from "node:assert/strict";
import { validateTokens, swiftTokens } from "./tokens.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("tokens: the registry validates", () => {
  validateTokens(docs.tokens, docs.icons);
});

test("tokens: a broken document fails", () => {
  assert.throws(() => validateTokens({}, docs.icons));
});

test("tokens: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftTokens).includes("struct RegistryFruitAccent: Sendable, Hashable, Identifiable {"));
});
