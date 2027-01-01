import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { REPO, readJSON } from "./lib/common.mjs";
import { swiftDemoCast, validateCast } from "./cast.mjs";
import { bundle } from "./lib/test-support.mjs";

const CAST = fs.readdirSync(path.join(REPO, "registry/cast"))
  .filter((name) => name.endsWith(".json"))
  .sort()
  .map((file) => ({ file, person: readJSON(`registry/cast/${file}`) }));

test("cast: every person in registry/cast validates", () => {
  const inboxTitle = bundle.dests.destinations.find((d) => d.id === "inbox").title;
  validateCast(CAST, { tokens: bundle.tokens, caps: bundle.caps, inboxTitle }, (cond, msg) => {
    assert.ok(cond, msg);
  });
});

test("cast: swiftDemoCast emits DEBUG-gated JSON fixtures for every cast person", () => {
  const swift = swiftDemoCast(CAST);
  assert.ok(swift.startsWith("// GENERATED FILE — DO NOT EDIT BY HAND."));
  assert.ok(swift.includes("\n#if DEBUG\n"));
  assert.ok(swift.trimEnd().endsWith("#endif"));
  assert.ok(swift.includes('static let defaultPersonID: String = "founder"'));
  for (const { person } of CAST) {
    assert.ok(swift.includes(`${JSON.stringify(person.id)}:`), `missing fixture for ${person.id}`);
  }
});
