import { test } from "node:test";
import assert from "node:assert/strict";
import { validateClients } from "./clients.mjs";
import { docs } from "./lib/test-support.mjs";
import { readJSON } from "./lib/common.mjs";

test("clients: the registry validates", () => {
  validateClients(readJSON("registry/clients.json"), docs.caps, docs.icons);
});

test("clients: a broken document fails", () => {
  assert.throws(() => validateClients({}, docs.caps, docs.icons));
});
