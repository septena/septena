import assert from "node:assert/strict";
import test from "node:test";
import {
  areaProjectPick,
  buildFilingModel,
  filingPick,
  loadFilingRejections,
  rankFiling,
  showsFilingPill,
  tokenize,
  withFilingRejection,
} from "../src/lib/filingSuggestions.ts";
import type { AreaRow, ProjectRow, TaskRow } from "../src/lib/types.ts";

const task = (id: string, title: string, fields: Partial<TaskRow> = {}): TaskRow =>
  ({ id, title, status: "open", ...fields }) as TaskRow;
const areas: AreaRow[] = [
  { id: "home", title: "Home" } as AreaRow,
  { id: "work", title: "Work" } as AreaRow,
];
const projects: ProjectRow[] = [{ id: "garden", title: "Garden", status: "active" } as ProjectRow];
const corpus: TaskRow[] = [
  task("t1", "Water the tomatoes", { project: "garden" }),
  task("t2", "Prune the roses", { project: "garden" }),
  task("t3", "Send invoice to client", { area: "work" }),
  task("t4", "Prepare client deck", { area: "work" }),
  task("t5", "Pay the client invoice twice", { area: "work", status: "cancelled" }),
];

test("tokenize drops stopwords, one-letter words and punctuation", () => {
  assert.deepEqual(tokenize("Call the vet, re: Max's shots!"), ["call", "vet", "re", "max", "shots"]);
});

test("a clear lexical match names the list", () => {
  const model = buildFilingModel(corpus, areas, projects);
  const [top] = rankFiling(model, "Invoice for the client");
  assert.equal(top?.kind, "area");
  assert.equal(top?.id, "work");
  assert.equal(rankFiling(model, "Water the roses")[0]?.id, "garden");
});

test("no shared word, no pick", () => {
  const model = buildFilingModel(corpus, areas, projects);
  assert.deepEqual(rankFiling(model, "Zebra xylophone"), []);
  assert.deepEqual(rankFiling(model, "the a to"), []);
});

test("an inactive target is never named", () => {
  const model = buildFilingModel(corpus, areas, []);
  assert.ok(rankFiling(model, "Water the tomatoes").every((s) => s.id !== "garden"));
});

test("a rejection pushes a list down", () => {
  const before = buildFilingModel(corpus, areas, projects);
  assert.equal(rankFiling(before, "Client invoice")[0]?.id, "work");
  let memory = {};
  for (let i = 0; i < 3; i++) memory = withFilingRejection(memory, "Client invoice", { kind: "area", id: "work" });
  const after = buildFilingModel(corpus, areas, projects, memory);
  assert.notEqual(rankFiling(after, "Client invoice")[0]?.id, "work");
});

test("the pick is never the list the task is in", () => {
  const model = buildFilingModel(corpus, areas, projects);
  assert.equal(filingPick(model, task("x", "Client invoice", { area: "work" })), null);
  assert.equal(filingPick(model, task("y", "Client invoice"))?.id, "work");
});

test("the pill shows only on Inbox rows of Today", () => {
  const unfiled = { inTriageBand: false, isUnfiled: true };
  assert.equal(showsFilingPill(task("a", "x", { today: true }), unfiled, true), true);
  assert.equal(showsFilingPill(task("a", "x", { today: true }), unfiled, false), false);
  assert.equal(showsFilingPill(task("a", "x", { today: true, deadline: "2026-12-02" }), unfiled, true), false);
  assert.equal(showsFilingPill(task("a", "x"), { inTriageBand: true, isUnfiled: true }, true), true);
  assert.equal(showsFilingPill(task("a", "x", { status: "done" }), { inTriageBand: true, isUnfiled: true }, true), false);
});

test("an area page picks only that area's projects", () => {
  const scoped: ProjectRow[] = [
    { id: "garden", title: "Garden", status: "active", area: "home" } as ProjectRow,
    { id: "deck", title: "Client deck", status: "active", area: "work" } as ProjectRow,
  ];
  const model = buildFilingModel(corpus, areas, scoped);
  assert.equal(areaProjectPick(model, task("x", "Water the tomatoes", { area: "home" }), "home", scoped)?.id, "garden");
  assert.equal(areaProjectPick(model, task("y", "Client deck notes", { area: "home" }), "home", scoped), null);
  assert.equal(areaProjectPick(model, task("z", "Water the tomatoes", { area: "work" }), "home", scoped), null);
});

test("the rejection memory survives bad storage", () => {
  assert.deepEqual(loadFilingRejections(null), {});
  assert.deepEqual(loadFilingRejections({ getItem: () => "{nope" }), {});
  assert.deepEqual(loadFilingRejections({ getItem: () => JSON.stringify({ "a:w": ["x", 2], bad: ["y"] }) }), { "a:w": ["x"] });
  const capped = Array.from({ length: 60 }, (_, i) => `t${i}`).reduce(
    (m, t) => withFilingRejection(m, t, { kind: "project", id: "p" }),
    {} as Record<string, string[]>,
  );
  assert.equal(capped["p:p"].length, 50);
  assert.equal(capped["p:p"][49], "t59");
});
