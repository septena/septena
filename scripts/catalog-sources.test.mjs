import assert from "node:assert/strict";
import { test } from "node:test";
import { HOLE, literalForms, swiftLiterals } from "./catalog-sources.mjs";

test("plain literals and escapes", () => {
  assert.deepEqual(swiftLiterals(String.raw`Text("Say \"hi\"\n\u{2026}"); let a = ""`), ['Say "hi"\n…', ""]);
});

test("comments hold no literals", () => {
  const source = '/// "Add Section"\nlet a = 1 // "b"\n/* "c" */\nlet d = "https://septena.app"';
  assert.deepEqual(swiftLiterals(source), ["https://septena.app"]);
});

test("an interpolation is a hole, and its own literals count too", () => {
  assert.deepEqual(swiftLiterals(String.raw`"Hi \(name ?? "you") (\(f(a, b)))"`), ["you", `Hi ${HOLE} (${HOLE})`]);
});

test("raw strings keep backslashes and interpolate with the hashes", () => {
  assert.deepEqual(swiftLiterals('#"a \\n "b" \\#(c)"#'), [`a \\n "b" ${HOLE}`]);
});

test("a multi-line literal loses its indentation", () => {
  assert.deepEqual(swiftLiterals('  x = """\n    One\n      two\n    """'), ["One\n  two"]);
});

test("a line continuation joins the lines without the indentation", () => {
  assert.deepEqual(swiftLiterals('  x = """\n    One \\\n    two \\  \n    three \\(n) \\\n    four\n    """'), [
    `One two three ${HOLE} four`,
  ]);
});

test("a key is a format string or an interpolation", () => {
  assert.deepEqual([...literalForms("%lld of %2$@: 5%%")], ["%lld of %2$@: 5%%", `${HOLE} of ${HOLE}: 5%`]);
  assert.deepEqual([...literalForms("Today")], ["Today"]);
});
