import { test } from "node:test";
import assert from "node:assert/strict";
import { GENERATED_COMMENT_PREFIX, mergeCatalog, swiftUsesKey } from "./l10n.mjs";

const generated = (path) => ({ comment: `${GENERATED_COMMENT_PREFIX} ${path}. Edit registry/*.json or registry/l10n; Xcode edits are overwritten.`, extractionState: "manual" });

test("mergeCatalog removes a generated key that neither the registry nor Swift uses", () => {
  const catalog = { sourceLanguage: "en", version: "1.0", strings: {
    "Gone from the registry": generated("plans.trial.title"),
    "Try Again": generated("surfaces.retry.title"),
    "Deferred to %@": generated("actions.defer.toast"),
    "Hand-added key": {},
  } };
  const swift = 'Button("Try Again") {}\nToast("Deferred to \\(day)")';
  const out = mergeCatalog(catalog, new Map(), {}, swift);
  assert.deepEqual(Object.keys(out.strings), ["Try Again", "Deferred to %@", "Hand-added key"]);
});

test("mergeCatalog removes nothing without the Swift source", () => {
  const catalog = { sourceLanguage: "en", version: "1.0", strings: { "Gone from the registry": generated("plans.trial.title") } };
  assert.deepEqual(Object.keys(mergeCatalog(catalog, new Map(), {}).strings), ["Gone from the registry"]);
});

test("swiftUsesKey matches literals and interpolations", () => {
  assert.equal(swiftUsesKey('Text("Plus is on until \\(date).")', "Plus is on until %@."), true);
  assert.equal(swiftUsesKey('Text("Plus is on")', "Plus is on until %@."), false);
  assert.equal(swiftUsesKey('Text("\\(n) tasks")', "%lld tasks"), true);
});
