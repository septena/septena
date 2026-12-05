import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSwift } from "./emit/swift.mjs";
import { generateTS } from "./emit/ts.mjs";
import { generateKotlinCore } from "./emit/kotlin.mjs";
import { generateRustCore } from "./emit/rust.mjs";
import { generateFeatureMap, generateInkCSS, logoAssets } from "./emit/assets.mjs";
import { bundle } from "./lib/test-support.mjs";

const linesOf = (text) => text.split("\n");

test("swift: the file opens with the generated banner and the rules section follows", () => {
  const lines = linesOf(generateSwift(bundle));
  assert.equal(lines[0], "// GENERATED FILE — DO NOT EDIT BY HAND.");
  assert.ok(lines.includes("enum RegistryRules {"));
  assert.ok(lines.indexOf("enum RegistryRules {") < lines.indexOf("enum RegistryCapabilities {"));
});

test("typescript: the entity limits constant", () => {
  assert.ok(linesOf(generateTS(bundle)).includes("export const ENTITY_LIMITS = {"));
});

test("kotlin: the rules object", () => {
  assert.ok(linesOf(generateKotlinCore(bundle)).includes("object RegistryRules {"));
});

test("rust: the rules module", () => {
  assert.ok(linesOf(generateRustCore(bundle)).includes("pub mod rules {"));
});

test("feature map: the heading", () => {
  assert.equal(linesOf(generateFeatureMap(bundle))[0], "# Feature map: status per platform");
});

test("ink css: the light tokens come first", () => {
  assert.equal(linesOf(generateInkCSS(bundle))[2], ":root,");
});

test("logo assets: an asset catalog Contents.json comes first", () => {
  const [first] = logoAssets(bundle.icons.agentLogos, "AgentLogos");
  assert.equal(first[0], "Septask/Assets.xcassets/AgentLogos/Contents.json");
});
