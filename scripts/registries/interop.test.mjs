import { test } from "node:test";
import assert from "node:assert/strict";
import { validateInterop } from "./interop.mjs";
import { docs } from "./lib/test-support.mjs";

test("interop: the registry validates", () => {
  validateInterop(docs.interop, docs.entities);
});

test("interop: a broken document fails", () => {
  assert.throws(() => validateInterop({}, docs.entities));
});
