import { test } from "node:test";
import assert from "node:assert/strict";
import { validateCapabilities, swiftCapabilities } from "./capabilities.mjs";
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
