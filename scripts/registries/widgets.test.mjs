import { test } from "node:test";
import assert from "node:assert/strict";
import { validateWidgets, swiftWidgets } from "./widgets.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("widgets: the registry validates", () => {
  validateWidgets(docs.widgets, docs);
});

test("widgets: a broken document fails", () => {
  assert.throws(() => validateWidgets({}, docs));
});

test("widgets: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftWidgets).includes("enum RegistryWidgetKindID: String, CaseIterable, Sendable { case tasks; case todayProgress; case quickAdd; case `do` }"));
});
