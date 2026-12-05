import { test } from "node:test";
import assert from "node:assert/strict";
import { validateMails } from "./mails.mjs";
import { docs } from "./lib/test-support.mjs";

test("mails: the registry validates", () => {
  validateMails(docs.mails);
});

test("mails: a broken document fails", () => {
  assert.throws(() => validateMails({}));
});
