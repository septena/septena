import { test } from "node:test";
import assert from "node:assert/strict";
import { validateCapabilities, validateGaps, swiftCapabilities } from "./capabilities.mjs";
import { docs, sectionLines, mcpTools } from "./lib/test-support.mjs";

test("capabilities: the registry validates", () => {
  validateCapabilities(docs.caps, mcpTools);
});

test("capabilities: a broken document fails", () => {
  assert.throws(() => validateCapabilities({}, mcpTools));
});

test("capabilities: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftCapabilities).includes("enum RegistryCapabilities {"));
});

test("capabilities: a gap cell needs its issue in gaps, and refs matches gaps", () => {
  const caps = { platforms: ["web", "windows"] };
  const ok = { web: "ships", windows: "planned", gaps: { windows: ["septena#1"] }, refs: ["septena#1"] };
  validateGaps(caps, "x", ok);
  assert.throws(() => validateGaps(caps, "x", { web: "ships", windows: "planned", refs: ["septena#1"] }), /gaps.windows/);
  assert.throws(() => validateGaps(caps, "x", { ...ok, gaps: { windows: ["septena#1"], web: ["septena#2"] }, refs: ["septena#1", "septena#2"] }), /remove it/);
  assert.throws(() => validateGaps(caps, "x", { ...ok, refs: ["septena#1", "septena#9"] }), /exactly/);
});
