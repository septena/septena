import { test } from "node:test";
import assert from "node:assert/strict";
import { validateCodeMap } from "./code-map.mjs";
import { docs } from "./lib/test-support.mjs";
import { readJSON } from "./lib/common.mjs";

test("code-map: the registry validates", () => {
  validateCodeMap(readJSON("registry/code-map.json"), docs.caps);
});

test("code-map: a broken document fails", () => {
  assert.throws(() => validateCodeMap({}, docs.caps));
});
