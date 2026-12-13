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

test("capabilities: a shipping capability names its mini, and a pending entry carries its day (septena#926)", () => {
  const id = Object.keys(docs.caps.capabilities)[0];
  const withEntry = (patch) => {
    const entry = { ...docs.caps.capabilities[id], ...patch };
    for (const [key, value] of Object.entries(patch)) if (value === undefined) delete entry[key];
    return { ...docs.caps, capabilities: { [id]: entry } };
  };
  const pending = { pending: "https://github.com/septena/site/issues/1", since: "2026-12-12" };
  validateCapabilities(withEntry({ mini: "none" }), mcpTools);
  validateCapabilities(withEntry({ mini: pending, docs: pending }), mcpTools);
  assert.throws(() => validateCapabilities(withEntry({ mini: undefined }), mcpTools), /needs "mini"/);
  assert.throws(() => validateCapabilities(withEntry({ mini: "Not a scene" }), mcpTools), /not a scene id/);
  assert.throws(() => validateCapabilities(withEntry({ mini: { pending: pending.pending } }), mcpTools), /mini must be/);
  assert.throws(() => validateCapabilities(withEntry({ docs: { pending: pending.pending } }), mcpTools), /docs must be/);
});

test("capabilities: a gap cell needs its issue in gaps, and refs matches gaps", () => {
  const caps = { platforms: ["web", "windows"] };
  const ok = { web: "ships", windows: "planned", gaps: { windows: ["septena#1"] }, refs: ["septena#1"] };
  validateGaps(caps, "x", ok);
  assert.throws(() => validateGaps(caps, "x", { web: "ships", windows: "planned", refs: ["septena#1"] }), /gaps.windows/);
  assert.throws(() => validateGaps(caps, "x", { ...ok, gaps: { windows: ["septena#1"], web: ["septena#2"] }, refs: ["septena#1", "septena#2"] }), /remove it/);
  assert.throws(() => validateGaps(caps, "x", { ...ok, refs: ["septena#1", "septena#9"] }), /exactly/);
});
