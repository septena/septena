import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSwift } from "./emit/swift.mjs";
import { generateTS } from "./emit/ts.mjs";
import { generateKotlinCore } from "./emit/kotlin.mjs";
import { generateRustCore } from "./emit/rust.mjs";
import { generateInkCSS, logoAssets } from "./emit/assets.mjs";
import { featureId, generateFeaturesJson, validateFeaturesSource } from "./emit/features.mjs";
import { bundle } from "./lib/test-support.mjs";

const linesOf = (text) => text.split("\n");

test("swift: the file opens with the generated banner and the rules section follows", () => {
  const lines = linesOf(generateSwift(bundle));
  assert.equal(lines[0], "// GENERATED FILE — DO NOT EDIT BY HAND.");
  assert.ok(lines.includes("enum RegistryRules {"));
  assert.ok(lines.indexOf("enum RegistryRules {") < lines.indexOf("enum RegistryCapabilities {"));
});

test("typescript: the entity limits constant", () => {
  const ts = linesOf(generateTS(bundle));
  assert.ok(ts.includes("export const ENTITY_LIMITS = {"));
  assert.ok(ts.includes("export interface CalendarEvent {"));
});

test("kotlin: the rules object", () => {
  const kt = linesOf(generateKotlinCore(bundle));
  assert.ok(kt.includes("object RegistryRules {"));
  assert.ok(kt.includes("data class RegistryCalendarEvent("));
  assert.ok(kt.includes("object RegistryCalendarEventFields {"));
});

test("community and source URLs: Swift, TypeScript and Kotlin carry both constants", () => {
  const { communityURL, sourceURL } = bundle.settings;
  const swift = linesOf(generateSwift(bundle));
  assert.ok(swift.includes(`  static let communityURL = URL(string: ${JSON.stringify(communityURL)})!`));
  assert.ok(swift.includes(`  static let sourceURL = URL(string: ${JSON.stringify(sourceURL)})!`));
  const ts = linesOf(generateTS(bundle));
  assert.ok(ts.includes(`export const COMMUNITY_URL = ${JSON.stringify(communityURL)};`));
  assert.ok(ts.includes(`export const SOURCE_URL = ${JSON.stringify(sourceURL)};`));
  const kotlin = linesOf(generateKotlinCore(bundle));
  assert.ok(kotlin.includes(`    const val COMMUNITY: String = ${JSON.stringify(communityURL)}`));
  assert.ok(kotlin.includes(`    const val SOURCE: String = ${JSON.stringify(sourceURL)}`));
});

test("rust: the rules module", () => {
  assert.ok(linesOf(generateRustCore(bundle)).includes("pub mod rules {"));
});

test("features.json: one row per capability, kebab ids, a status for every surface", () => {
  const map = JSON.parse(generateFeaturesJson(bundle));
  assert.equal(map.features.length, Object.keys(bundle.caps.capabilities).length);
  assert.equal(featureId("widgets.quickAdd"), "widgets-quick-add");
  for (const f of map.features) assert.deepEqual(Object.keys(f.surfaces), map.surfaces.map((s) => s.id));
});

test("features.json: emits owner on capabilities", () => {
  const custom = {
    ...bundle,
    caps: {
      ...bundle.caps,
      capabilities: {
        "lists.today": { ...bundle.caps.capabilities["lists.today"], owner: "core/crates/septena-core, registry/destinations.json" },
      },
    },
  };
  const map = JSON.parse(generateFeaturesJson(custom));
  assert.equal(map.features[0].owner, "core/crates/septena-core, registry/destinations.json");
});

test("validateFeaturesSource: rejects surface paths matching shared directories", () => {
  const badGlobs = [
    ["android", "android/*/src/**"],
    ["android", "android/core/**"],
    ["android", "android/store/**"],
    ["android", "android/transport/**"],
    ["android", "android/ui/**"],
    ["ios", "SeptenaCore/**"],
    ["web", "core/**"],
    ["web", "registry/**"],
    ["web", "backend/**"],
  ];
  for (const [platform, badGlob] of badGlobs) {
    const broken = structuredClone(bundle.caps);
    broken.surfaces[platform].paths = [badGlob];
    assert.throws(
      () => validateFeaturesSource(broken, (cond, msg) => { if (!cond) throw new Error(msg); }),
      /must not match shared directory/,
      `expected ${platform} glob "${badGlob}" to be rejected`,
    );
  }
});

test("ink css: the light tokens come first", () => {
  assert.equal(linesOf(generateInkCSS(bundle))[2], ":root,");
});

test("logo assets: an asset catalog Contents.json comes first", () => {
  const [first] = logoAssets(bundle.icons.agentLogos, "AgentLogos");
  assert.equal(first[0], "Septena/App/Assets.xcassets/AgentLogos/Contents.json");
});
