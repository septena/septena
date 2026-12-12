import { test } from "node:test";
import assert from "node:assert/strict";
import { validateSettings, swiftSettings } from "./settings.mjs";
import { docs, sectionLines } from "./lib/test-support.mjs";

test("settings: the registry validates", () => {
  validateSettings(docs.settings, docs.entities, docs.icons, docs.caps);
});

test("settings: a broken document fails", () => {
  assert.throws(() => validateSettings({}, docs.entities, docs.icons, docs.caps));
});

test("settings: the Swift section starts with its type", () => {
  assert.ok(sectionLines(swiftSettings).includes("struct RegistrySettingsTab: Sendable, Hashable, Identifiable {"));
});

for (const key of ["communityURL", "sourceURL"]) {
  test(`settings: a missing ${key} fails`, () => {
    const { [key]: _, ...rest } = docs.settings;
    assert.throws(() => validateSettings(rest, docs.entities, docs.icons, docs.caps), new RegExp(key));
  });

  test(`settings: a ${key} with a trailing slash fails`, () => {
    const settings = { ...docs.settings, [key]: `${docs.settings[key]}/` };
    assert.throws(() => validateSettings(settings, docs.entities, docs.icons, docs.caps), new RegExp(key));
  });
}
