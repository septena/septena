import assert from "node:assert/strict";
import test from "node:test";
import { SIGNUP_REF_KEY, captureSignupRef, signupRef, validSignupRef } from "../src/lib/signupRef.ts";

// ADR 0076 decision 7: the site's ref travels through sign-up.

function memoryStorage() {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), map };
}

test("a valid ref is kept and taken off the address", () => {
  const s = memoryStorage();
  assert.equal(captureSignupRef("?start=create&ref=get%3Aredirect", s), "?start=create");
  assert.equal(s.map.get(SIGNUP_REF_KEY), "get:redirect");
  assert.equal(signupRef(s), "get:redirect");
  assert.equal(captureSignupRef("?ref=home:hero", s), "");
  assert.equal(signupRef(s), "home:hero");
});

test("a malformed ref is dropped", () => {
  const s = memoryStorage();
  for (const bad of ["Home:Hero", "home hero", "<x>", "x".repeat(65), ""]) {
    assert.equal(validSignupRef(bad), null, bad);
    assert.equal(captureSignupRef(`?start=create&ref=${encodeURIComponent(bad)}`, s), "?start=create");
  }
  assert.equal(signupRef(s), null);
});

test("a link without a ref keeps the stored one, and blocked storage reads as none", () => {
  const s = memoryStorage();
  captureSignupRef("?ref=home:hero", s);
  assert.equal(captureSignupRef("?start=signin", s), "?start=signin");
  assert.equal(signupRef(s), "home:hero");
  assert.equal(signupRef(null), null);
});
