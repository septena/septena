import { test } from "node:test";
import assert from "node:assert/strict";
import { validateBeta } from "./beta.mjs";
import { docs } from "./lib/test-support.mjs";

test("beta: the registry validates", () => {
  validateBeta(docs.beta, docs.caps);
});

test("beta: a broken document fails", () => {
  assert.throws(() => validateBeta({}, docs.caps));
});
