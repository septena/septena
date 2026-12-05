import { test } from "node:test";
import assert from "node:assert/strict";
import { validateSignIn, swiftSignIn } from "./sign-in.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("sign-in: the registry validates", () => {
  validateSignIn(docs.signIn, docs.icons, docs.caps, docs.plans);
});

test("sign-in: a broken document fails", () => {
  assert.throws(() => validateSignIn({}, docs.icons, docs.caps, docs.plans));
});

test("sign-in: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftSignIn).includes("enum RegistrySignInFlow: String, Sendable {"));
});
