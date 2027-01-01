import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  copyableFencedBlocks,
  inlineCodes,
  parseCodeBlocks,
  parseInlineCode,
  type CodeBlockSegment,
  type CodeInlineSegment,
  type FencedCodeBlock,
} from "../src/lib/codeBlocks.ts";

interface FixtureCase {
  name: string;
  input: string;
  blocks: CodeBlockSegment[];
  copyableFenced: FencedCodeBlock[];
  inlineCodes: string[];
  inlineSegments?: CodeInlineSegment[];
}

interface Fixture {
  version: number;
  cases: FixtureCase[];
}

const fixture: Fixture = JSON.parse(
  readFileSync(new URL("../../registry/shell-conformance/code-blocks.json", import.meta.url), "utf8"),
);

test("parseCodeBlocks and parseInlineCode pass every golden vector in registry/shell-conformance/code-blocks.json", () => {
  assert.equal(fixture.version, 1);
  assert.ok(fixture.cases.length > 0);

  for (const c of fixture.cases) {
    assert.deepEqual(parseCodeBlocks(c.input), c.blocks, `${c.name}: blocks`);
    assert.deepEqual(copyableFencedBlocks(c.input), c.copyableFenced, `${c.name}: copyableFenced`);
    assert.deepEqual(inlineCodes(c.input), c.inlineCodes, `${c.name}: inlineCodes`);
    if (c.inlineSegments) {
      assert.deepEqual(parseInlineCode(c.input), c.inlineSegments, `${c.name}: inlineSegments`);
    }
  }
});
