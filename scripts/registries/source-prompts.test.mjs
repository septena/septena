import { test } from "node:test";
import assert from "node:assert/strict";
import { validateSourcePrompts } from "./source-prompts.mjs";
import { docs } from "./lib/test-support.mjs";
import { readJSON } from "./lib/common.mjs";

test("source-prompts: the registry validates", () => {
  validateSourcePrompts(readJSON("registry/source-prompts.json"));
});

test("source-prompts: a broken document fails", () => {
  assert.throws(() => validateSourcePrompts({}));
});
