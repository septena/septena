import { test } from "node:test";
import assert from "node:assert/strict";
import { validateSurfaces, validateTaskPageRenderers, swiftSurfaces } from "./surfaces.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("surfaces: the registry validates", () => {
  validateSurfaces(docs.surfaces, docs.icons, docs.caps, docs.plans);
});

test("surfaces: a broken document fails", () => {
  assert.throws(() => validateSurfaces({}, docs.icons, docs.caps, docs.plans));
});

test("surfaces: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftSurfaces).includes("struct RegistryNotice: Sendable, Hashable, Identifiable {"));
});

test("surfaces: the conversation block names who wrote a turn (#552)", () => {
  const block = docs.surfaces.taskPage.blocks.find((b) => b.kind === "conversation");
  for (const k of ["turnFromOnDevice", "turnFromClaude", "turnFromCloud"]) {
    assert.ok(typeof block[k] === "string" && block[k].length > 0, `missing ${k}`);
  }
  const broken = structuredClone(docs.surfaces);
  delete broken.taskPage.blocks.find((b) => b.kind === "conversation").turnFromClaude;
  assert.throws(() => validateSurfaces(broken, docs.icons, docs.caps, docs.plans), /turnFromClaude/);
});

test("surfaces: Swift emits the turn lines and the connect-first line (#552)", () => {
  const swift = sectionLines(swiftSurfaces).join("\n");
  assert.match(swift, /agentPromptTurnFromOnDevice/);
  assert.match(swift, /agentPromptTurnFromClaude/);
  assert.match(swift, /agentPromptTurnFromCloud/);
  assert.match(swift, /conversationConnectFirst/);
  assert.match(swift, /conversationCheckFailed/);
  assert.match(swift, /conversationWaiting/);
  assert.match(swift, /conversationWorking/);
  assert.match(swift, /conversationStopped/);
});

test("surfaces: shipping task.page fails when a platform omits a block kind renderer (#1558)", () => {
  validateTaskPageRenderers(docs.surfaces.taskPage, docs.caps);
  assert.throws(
    () => validateTaskPageRenderers(docs.surfaces.taskPage, docs.caps, { macos: ["header", "notes"] }),
    /macos claims task\.page ships, but has no renderer for taskPage block kind/,
  );
});
