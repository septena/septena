import assert from "node:assert/strict";
import test from "node:test";
import { relativeAgo, relativeDays, reviewAge, reviewContext, reviewMeta } from "../src/lib/reviewRow.ts";
import type { ConvoRow, TaskRow, TurnRow } from "../src/lib/types.ts";

const task = (fields: Partial<TaskRow> = {}): TaskRow => ({ id: "t", title: "Task", status: "open", ...fields });
const turn = (fields: Partial<TurnRow>): TurnRow => ({
  id: "t:1", taskId: "t", seq: 1, role: "provider", step: "decide", ts: "2026-11-28T08:00:00Z", ...fields,
});
const NOW = Date.parse("2026-11-28T12:00:00Z");

test("the age uses the full relative format", () => {
  assert.equal(relativeAgo("2026-11-28T08:00:00Z", NOW, "en"), "4 hours ago");
  assert.equal(relativeAgo("2026-11-27T12:00:00Z", NOW, "en"), "yesterday");
  assert.equal(relativeDays(0, "en"), "today");
  assert.equal(relativeDays(5, "en"), "5 days ago");
});

test("each group has its context line and its age", () => {
  const q = [turn({ question: "Which venue?", options: ["A", "B"] })];
  assert.equal(reviewContext("questions", task(), null, q, "en"), "Which venue?");
  assert.equal(reviewAge("questions", task(), null, q, "2026-11-28", NOW, "en"), "asked 4 hours ago");

  const convo = { id: "t", endState: "needs_verify", endStateNote: " Check the draft ", endStateAt: "2026-11-28T08:00:00Z" } as ConvoRow;
  assert.equal(reviewContext("finished", task(), convo, [], "en"), "Check the draft");
  assert.equal(reviewContext("finished", task(), { ...convo, endStateNote: null }, [], "en"), "Ready for review");
  assert.equal(reviewAge("finished", task(), convo, [], "2026-11-28", NOW, "en"), "handed over 4 hours ago");

  assert.equal(reviewContext("tracked", task(), convo, [], "en"), "Check the draft");
  assert.equal(reviewContext("tracked", task(), { ...convo, endStateNote: null }, [], "en"), null);
  assert.equal(reviewAge("tracked", task(), convo, [], "2026-11-28", NOW, "en"), "tracked 4 hours ago");

  const waiting = task({ waitingOn: "Anna", waitingSince: "2026-11-23" });
  assert.equal(reviewContext("waiting", waiting, null, [], "en"), "Waiting on Anna");
  assert.equal(reviewAge("waiting", waiting, null, [], "2026-11-28", NOW, "en"), "started waiting 5 days ago");

  assert.equal(reviewAge("faded", task(), null, [], "2026-11-28", NOW, "en"), null);
  assert.equal(reviewMeta("Home › Garden", "asked 4 hours ago"), "Home › Garden · asked 4 hours ago");
  assert.equal(reviewMeta("Inbox", null), "Inbox");
});
