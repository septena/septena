import { test } from "node:test";
import assert from "node:assert/strict";
import { validatePlans, swiftPlans } from "./plans.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("plans: the registry validates", () => {
  validatePlans(docs.plans, docs.icons, docs.caps, docs.importSources);
});

test("plans: a broken document fails", () => {
  assert.throws(() => validatePlans({}, docs.icons, docs.caps, docs.importSources));
});

test("plans: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftPlans).includes("enum RegistryPlanCell: Sendable, Hashable {"));
});
