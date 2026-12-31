import assert from "node:assert/strict";
import test from "node:test";

import {
  diffNotesLines,
  hasLog,
  proposalDisplayAgent,
  replacingBrief,
  splitNotes,
} from "../src/lib/containerNotes.ts";

test("splitNotes handles null, empty, no log, log, trailing spaces, trailing heading, and non-matching headings", () => {
  assert.deepEqual(splitNotes(null), { brief: "", log: null });
  assert.deepEqual(splitNotes(undefined), { brief: "", log: null });
  assert.deepEqual(splitNotes(""), { brief: "", log: null });
  assert.deepEqual(splitNotes("Goal only"), { brief: "Goal only", log: null });
  assert.deepEqual(splitNotes("## Logbook\nx"), { brief: "## Logbook\nx", log: null });
  assert.deepEqual(splitNotes("Goal\n\n## Log\n### 2026-12-01 · Claude\nNote"), {
    brief: "Goal\n\n",
    log: "\n### 2026-12-01 · Claude\nNote",
  });
  assert.deepEqual(splitNotes("Goal\n## Log  \t\nentry"), {
    brief: "Goal\n",
    log: "\nentry",
  });
  assert.deepEqual(splitNotes("Goal\n\n## Log"), {
    brief: "Goal\n\n",
    log: "",
  });
  assert.deepEqual(splitNotes("Goal\n## Log\nfirst\n## Log\nsecond"), {
    brief: "Goal\n",
    log: "\nfirst\n## Log\nsecond",
  });
  assert.equal(hasLog("Goal only"), false);
  assert.equal(hasLog("Goal\n## Log"), true);
});

test("replacingBrief replaces brief with no ## Log", () => {
  assert.equal(replacingBrief(null, "New brief"), "New brief");
  assert.equal(replacingBrief("", "New brief\n\n"), "New brief");
  assert.equal(replacingBrief("Old brief", "New brief   \n"), "New brief");
  assert.equal(replacingBrief("## Logbook\nOld", "New brief"), "New brief");
  assert.equal(replacingBrief("Old brief", "   \n"), "");
});

test("replacingBrief preserves ## Log and entries verbatim", () => {
  const current = "Old goal\n\n## Log\n### 2026-12-01 · Claude\nDecided X.\n";
  assert.equal(
    replacingBrief(current, "Updated goal\r\nLine 2\r\n"),
    "Updated goal\nLine 2\n\n## Log\n### 2026-12-01 · Claude\nDecided X.\n",
  );
});

test("replacingBrief preserves a trailing ## Log heading with nothing after it", () => {
  assert.equal(replacingBrief("Old goal\n\n## Log", "New goal"), "New goal\n\n## Log");
  assert.equal(replacingBrief("Old goal\n## Log  \t", "New goal"), "New goal\n\n## Log");
  assert.equal(replacingBrief("Old goal\n\n## Log\nEntry", "   \n"), "## Log\nEntry");
  assert.equal(replacingBrief("Old goal\n\n## Log", ""), "## Log");
});

test("replacingBrief preserves CRLF log content while splitting on ## Log", () => {
  assert.equal(
    replacingBrief("Old\r\n## Log\r\n- item", "New"),
    "New\n\n## Log\r\n- item",
  );
});

test("diffNotesLines compares only the brief above ## Log and collapses long unchanged runs", () => {
  assert.deepEqual(diffNotesLines("Same\n\n## Log\nEntry", "Same"), []);
  const diff = diffNotesLines(
    "L1\nL2\nL3\nL4\nL5\nL6\n\n## Log\nUntouched",
    "L1 changed\nL2\nL3\nL4\nL5\nL6 changed",
  );
  assert.deepEqual(
    diff.map((d) => [d.kind, d.text]),
    [
      ["removed", "L1"],
      ["added", "L1 changed"],
      ["context", "L2"],
      ["separator", "…"],
      ["context", "L5"],
      ["removed", "L6"],
      ["added", "L6 changed"],
    ],
  );
});

test("proposalDisplayAgent maps empty and claude to fallback and preserves named agents", () => {
  assert.equal(proposalDisplayAgent(""), "Claude");
  assert.equal(proposalDisplayAgent("  claude  "), "Claude");
  assert.equal(proposalDisplayAgent("Claude Code"), "Claude Code");
});
