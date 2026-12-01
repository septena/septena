import assert from "node:assert/strict";
import test from "node:test";
import {
  agentRepliedIds,
  handedBackIds,
  latestProviderSeq,
  remoteMomentCssVars,
  type MomentRow,
} from "../src/lib/remoteMoments.ts";

const row = (id: string, providerSeq: number, dot: boolean, finished = false): MomentRow => ({ id, providerSeq, dot, finished });
const map = (rows: MomentRow[]) => new Map(rows.map((r) => [r.id, r]));

test("latestProviderSeq reads provider turns only", () => {
  assert.equal(latestProviderSeq([]), 0);
  assert.equal(latestProviderSeq([{ seq: 1, role: "provider" }, { seq: 4, role: "user" }, { seq: 3, role: "provider" }]), 3);
});

test("a new provider turn on a drawn row with a dot pops the dot", () => {
  const prev = map([row("a", 2, true), row("b", 2, false), row("c", 5, true)]);
  const next = [row("a", 3, true), row("b", 4, false), row("c", 5, true), row("d", 9, true)];
  // b has no dot, c has no new turn, d was not drawn before (an arrival).
  assert.deepEqual(agentRepliedIds(prev, next), ["a"]);
});

test("a row new in Finished work slides in, from another group or from nowhere", () => {
  const prev = map([row("a", 1, true, false), row("b", 1, true, true)]);
  const next = [row("a", 2, true, true), row("b", 1, true, true), row("c", 1, true, true), row("d", 1, true, false)];
  assert.deepEqual(handedBackIds(prev, next), ["a", "c"]);
});

test("the CSS variables carry units", () => {
  const vars = remoteMomentCssVars();
  assert.match(vars["--septena-dot-pop-ms"], /^\d+ms$/);
  assert.match(vars["--septena-hand-back-distance"], /^\d+px$/);
});
