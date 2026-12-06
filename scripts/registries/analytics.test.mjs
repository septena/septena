import { test } from "node:test";
import assert from "node:assert/strict";
import { validateAnalytics } from "./analytics.mjs";
import { docs } from "./lib/test-support.mjs";

test("analytics: the registry validates", () => {
  validateAnalytics(docs.analytics);
});

test("analytics: a broken document fails", () => {
  assert.throws(() => validateAnalytics({}));
});

test("analytics: an unknown name, six properties, free text and a repeat all fail", () => {
  const doc = structuredClone(docs.analytics);
  const base = doc.events[0];
  const bad = (change) => {
    const copy = structuredClone(doc);
    change(copy);
    assert.throws(() => validateAnalytics(copy));
  };
  bad((d) => { d.events[0].props = ["a", "b", "c", "d", "e", "f"].map((name) => ({ name, kind: "label" })); });
  bad((d) => { d.events[0].props = [{ name: "note", kind: "text" }]; });
  bad((d) => { d.events.push({ ...base }); });
  bad((d) => { d.events[0].name = "signup@example"; });
});
