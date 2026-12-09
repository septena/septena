import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { surfaceAnatomies } from "./task-surfaces.mjs";
import { REPO } from "./lib/common.mjs";
import { docs } from "./lib/test-support.mjs";

// Surface anatomy (#1503): the registry lists each screen's parts, and
// scripts/lint-surface-anatomy.mjs checks every platform tags them.

test("surface-anatomy: the registry lists the Do parts", () => {
  const ids = surfaceAnatomies(docs.surfaces).doing;
  for (const id of ["title", "details", "detailsBlocks", "firstStep", "time", "lengths", "capture", "done", "stop", "later", "showList", "afterDone", "needsYou"]) {
    assert.ok(ids.includes(id), `doing.anatomy lists ${id}`);
  }
});

test("surface-anatomy: a duplicate or badly named part fails", () => {
  const part = (id) => ({ part: id, what: "A part" });
  assert.throws(() => surfaceAnatomies({ s: { anatomy: { parts: [part("a"), part("a")] } } }));
  assert.throws(() => surfaceAnatomies({ s: { anatomy: { parts: [part("Bad-id")] } } }));
  assert.throws(() => surfaceAnatomies({ s: { anatomy: { parts: [] } } }));
});

const LINT = path.join(REPO, "scripts/lint-surface-anatomy.mjs");

/** Runs the lint on a tiny repo: one surface with parts a and b, platforms one and two. */
function lint(files, gaps = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "surface-anatomy-"));
  const registry = { s: { anatomy: { parts: [{ part: "a", what: "Part a" }, { part: "b", what: "Part b" }] } } };
  const config = { surfaces: { s: { renderers: { one: ["one.ts"], two: ["two.kt"] }, gaps } } };
  fs.writeFileSync(path.join(dir, "registry.json"), JSON.stringify(registry));
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify(config));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  try {
    execFileSync("node", [LINT, "--root", dir, "--config", path.join(dir, "config.json"), "--registry", path.join(dir, "registry.json")], { stdio: "pipe" });
    return "";
  } catch (e) {
    return String(e.stderr) || "failed";
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("surface-anatomy lint: every part tagged passes", () => {
  assert.equal(lint({ "one.ts": "// surface-part: s.a s.b\n", "two.kt": "// surface-part: s.a\n// surface-part: s.b (a note)\n" }), "");
});

test("surface-anatomy lint: a missing part fails, a gap with an issue passes", () => {
  const files = { "one.ts": "// surface-part: s.a s.b\n", "two.kt": "// surface-part: s.a\n" };
  assert.match(lint(files), /two: no draw site tagged "surface-part: s.b"/);
  assert.equal(lint(files, [{ platform: "two", ids: ["s.b"], issue: "https://github.com/o/r/issues/1" }]), "");
  assert.equal(lint(files, [{ platform: "two", ids: ["s.b"], notApplicable: "No such control here." }]), "");
  assert.match(lint(files, [{ platform: "two", ids: ["s.b"] }]), /needs an issue URL or a notApplicable reason/);
});

test("surface-anatomy lint: a part the registry does not list fails", () => {
  assert.match(lint({ "one.ts": "// surface-part: s.a s.b s.extra\n", "two.kt": "// surface-part: s.a s.b\n" }), /names "s\.extra"/);
});

test("surface-anatomy lint: a stale gap fails", () => {
  const files = { "one.ts": "// surface-part: s.a s.b\n", "two.kt": "// surface-part: s.a s.b\n" };
  assert.match(lint(files, [{ platform: "two", ids: ["s.b"], issue: "https://github.com/o/r/issues/1" }]), /is tagged now; remove its gap/);
});

test("surface-anatomy lint: a missing renderer file fails", () => {
  assert.match(lint({ "one.ts": "// surface-part: s.a s.b\n" }), /renderer two\.kt does not exist/);
});
