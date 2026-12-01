import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ensureCoreReady } from "../src/lib/core/index.ts";
import { reflectionShown, weeklyReflection } from "../src/lib/reflection.ts";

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
