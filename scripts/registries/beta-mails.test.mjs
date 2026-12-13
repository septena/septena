import { test } from "node:test";
import assert from "node:assert/strict";
import { validateBetaMails } from "./beta-mails.mjs";
import { docs } from "./lib/test-support.mjs";

test("beta mails: the registry validates", () => {
  validateBetaMails(docs.betaMails);
});

test("beta mails: a broken document fails", () => {
  assert.throws(() => validateBetaMails({}));
  const bad = structuredClone(docs.betaMails);
  bad.mails.checkin.blocks.push({ slot: "nope" });
  assert.throws(() => validateBetaMails(bad));
});
