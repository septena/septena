import { test } from "node:test";
import assert from "node:assert/strict";
import { validateStats, swiftStats } from "./stats.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("stats: the registry validates", () => {
  validateStats(docs.stats);
});

test("stats: a broken document fails", () => {
  assert.throws(() => validateStats({}));
});

test("stats: agentIndex rejects missing required metric", () => {
  const broken = structuredClone(docs.stats);
  broken.agentIndex.metrics = broken.agentIndex.metrics.filter((m) => m.id !== "agent_claimed");
  assert.throws(() => validateStats(broken), /agent_claimed/);
});

test("stats: agentIndex rejects non-contiguous answer buckets", () => {
  const broken = structuredClone(docs.stats);
  const bucket = broken.agentIndex.metrics.find((m) => m.id === "agent_answer_5m_to_1h");
  bucket.minSeconds = 301;
  assert.throws(() => validateStats(broken), /contiguous/);
});

test("stats: agentIndex rejects non-positive minClientCount", () => {
  const broken = structuredClone(docs.stats);
  broken.agentIndex.rules.minClientCount = 0;
  assert.throws(() => validateStats(broken), /minClientCount/);
});

test("stats: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftStats).includes("enum RegistryStats {"));
});
