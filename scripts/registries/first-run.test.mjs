import { test } from "node:test";
import assert from "node:assert/strict";
import { validateFirstRun, swiftFirstRun, resolveTour } from "./first-run.mjs";
import { docs, castById, sectionLines } from "./lib/test-support.mjs";

test("first-run: the registry validates", () => {
  validateFirstRun(docs.surfaces, docs.icons, docs.caps, docs.settings, { castById, rules: docs.rules });
});

test("first-run: the tour resolves its cast samples", () => {
  const tour = resolveTour(docs.surfaces.firstRun, castById);
  assert.ok(tour.cards.length >= 1 && tour.cards.length <= 4);
  for (const card of tour.cards) assert.ok(card.scene && card.url.startsWith("https://septena.app/anatomy#"));
});

test("first-run: a tour card with an unknown cast task fails", () => {
  const broken = structuredClone(docs.surfaces.firstRun);
  broken.tour.cards[0].sample = { ...broken.tour.cards[0].sample, inbox: ["no-such-task"] };
  assert.throws(() => resolveTour(broken, castById));
});

test("first-run: a fifth tour card fails", () => {
  const broken = structuredClone(docs.surfaces);
  broken.firstRun.tour.cards.push({ ...broken.firstRun.tour.cards[0], id: "extra" });
  assert.throws(() => validateFirstRun(broken, docs.icons, docs.caps, docs.settings, { castById, rules: docs.rules }));
});

test("first-run: a tour card without its starter task fails", () => {
  const broken = structuredClone(docs.surfaces);
  broken.firstRun.starterProject.tasks = broken.firstRun.starterProject.tasks.filter((t) => t.practises !== "tourNotes");
  assert.throws(() => validateFirstRun(broken, docs.icons, docs.caps, docs.settings, { castById, rules: docs.rules }));
});

test("first-run: a broken document fails", () => {
  assert.throws(() => validateFirstRun({}, docs.icons, docs.caps, docs.settings));
});

test("first-run: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftFirstRun).includes("struct RegistryFirstRunButton: Sendable, Hashable {"));
});
