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

test("tokens: the Move picker row never undercuts the touch target on a touch screen", () => {
  const picker = docs.tokens.movePicker;
  assert.ok(picker.rowHeight <= picker.touchTarget);
  const broken = structuredClone(docs.tokens);
  broken.movePicker.rowHeight = broken.movePicker.touchTarget + 1;
  assert.throws(() => validateTokens(broken, docs.icons), /rowHeight/);
  const gapped = structuredClone(docs.tokens);
  gapped.movePicker.rowGap = -1;
  assert.throws(() => validateTokens(gapped, docs.icons), /rowGap/);
});

test("tokens: the Swift section holds the Move picker constants", () => {
  assert.ok(sectionLines(swiftTokens).some((l) => l.includes("enum MovePicker")));
});
