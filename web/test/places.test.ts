import assert from "node:assert/strict";
import test from "node:test";

import { allFiledIn, isFiledIn, isPageOf } from "../src/lib/places.ts";

const inbox = { area: null, project: null };
const inArea = { area: "a1", project: null };
const inProject = { area: null, project: "p1" };

test("a task is filed in one place", () => {
  assert.equal(isFiledIn(inbox, null, null), true);
  assert.equal(isFiledIn(inArea, null, null), false);
  assert.equal(isFiledIn(inArea, "a1", null), true);
  assert.equal(isFiledIn({ area: "a1", project: "p1" }, "a1", null), false);
  assert.equal(isFiledIn(inProject, null, "p1"), true);
});

test("Move leaves a place out only when every task is there", () => {
  assert.equal(allFiledIn([inbox, inbox], null, null), true);
  assert.equal(allFiledIn([inbox, inArea], null, null), false);
  assert.equal(allFiledIn([], null, null), false);
});

test("the list pill hides on the page of the same list only", () => {
  assert.equal(isPageOf({ kind: "project", id: "p1" }, inProject), true);
  assert.equal(isPageOf({ kind: "project", id: "p2" }, inProject), false);
  assert.equal(isPageOf({ kind: "area", id: "a1" }, inArea), true);
  assert.equal(isPageOf({ kind: "area", id: "a1" }, inProject), false);
  assert.equal(isPageOf({ kind: "smart", id: "today" }, inProject), false);
});
