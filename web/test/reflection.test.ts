import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ensureCoreReady } from "../src/lib/core/index.ts";
import { RHYTHM_WEEKS, logbookRhythm, reflectionShown, rhythmStartLabel, weeklyReflection } from "../src/lib/reflection.ts";

before(async () => {
  await ensureCoreReady();
});

describe("weekly reflection", () => {
  it("reads this week's done and let go and fills the note template", () => {
    const r = weeklyReflection(
      [
        { day: "2026-11-24", metric: "done", count: 3 },
        { day: "2026-11-25", metric: "let_go", count: 2 },
        { day: "2026-11-16", metric: "done", count: 9 },
      ],
      "2026-11-29",
      "en",
    );
    assert.equal(r.done, 3);
    assert.equal(r.letGo, 2);
    assert.equal(r.note, "You finished 3 and let go of 2.");
  });

  it("renders a quiet week calmly with zeros", () => {
    const r = weeklyReflection([{ day: "2026-11-27", metric: "done", count: 1 }], "2026-11-29", "en");
    assert.deepEqual(r, { done: 1, letGo: 0, note: "A quiet week on your list." });
  });

  it("has no note before any activity", () => {
    const r = weeklyReflection([], "2026-11-29", "en");
    assert.deepEqual(r, { done: 0, letGo: 0, note: null });
  });

  it("is shown unless the setting is off", () => {
    assert.equal(reflectionShown({}), true);
    assert.equal(reflectionShown({ showReflectionStats: true }), true);
    assert.equal(reflectionShown({ showReflectionStats: false }), false);
  });
});

describe("logbook rhythm", () => {
  const rows = [
    { day: "2026-11-24", metric: "done", count: 3 },
    { day: "2026-11-25", metric: "let_go", count: 2 },
    { day: "2026-11-26", metric: "created", count: 5 },
    { day: "2026-11-26", metric: "created_agent", count: 4 },
    { day: "2026-11-27", metric: "deferred", count: 1 },
    { day: "2026-11-03", metric: "deferred", count: 2 },
    { day: "2026-11-16", metric: "done", count: 9 },
    { day: "2026-11-16", metric: "sweep", count: 1 },
    { day: "2026-09-01", metric: "done", count: 40 },
  ];

  it("lists 12 Mon to Sun weeks, oldest first, newest on the right", () => {
    const r = logbookRhythm(rows, "2026-11-29", "en");
    assert.equal(r.weeks.length, RHYTHM_WEEKS);
    const last = r.weeks[r.weeks.length - 1];
    assert.equal(last.start, "2026-11-23");
    assert.equal(last.end, "2026-11-29");
    assert.deepEqual([last.done, last.letGo], [3, 2]);
    assert.equal(r.weeks[r.weeks.length - 2].done, 9);
    assert.equal(last.label, "Week of Nov 23: 3 done, 2 let go");
    assert.equal(rhythmStartLabel(r, "en"), "Sep 7");
  });

  it("keeps empty weeks as zero weeks, never drops them", () => {
    const r = logbookRhythm(rows, "2026-11-29", "en");
    assert.equal(r.weeks.filter((w) => w.done === 0 && w.letGo === 0).length, RHYTHM_WEEKS - 2);
    assert.equal(r.scaleMax, 9);
  });

  it("foundations count all time, outside the 12 weeks too", () => {
    const r = logbookRhythm(rows, "2026-11-29", "en");
    assert.equal(r.foundations.done, 52);
    assert.equal(r.foundations.letGo, 2);
    assert.equal(r.foundations.sweeps, 1);
    assert.equal(r.foundations.wrapUps, 0);
    assert.deepEqual(r.foundations.recentSweeps, { weeks: 4, count: 1 });
  });

  it("details split captures and moves for this week and this month", () => {
    const r = logbookRhythm(rows, "2026-11-29", "en");
    assert.deepEqual(r.details.week, { capturedByYou: 5, capturedByAgents: 4, moved: 1 });
    assert.deepEqual(r.details.month, { capturedByYou: 5, capturedByAgents: 4, moved: 3 });
  });

  it("an empty account has a flat chart and zero foundations", () => {
    const r = logbookRhythm([], "2026-11-29", "en");
    assert.equal(r.weeks.length, RHYTHM_WEEKS);
    assert.equal(r.scaleMax, 0);
    assert.deepEqual(r.foundations, { done: 0, letGo: 0, sweeps: 0, wrapUps: 0, recentSweeps: { weeks: 4, count: 0 } });
  });
});
