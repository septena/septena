import assert from "node:assert/strict";
import test from "node:test";
import { starterActionForTitle } from "../src/lib/starterAction.ts";

// The starter task's button (#938): found by the seeded title, in English or a translation.

test("the agent starter task opens Settings, Agents", () => {
  assert.deepEqual(starterActionForTitle("Connect your agent"), { settingsPage: "agents", label: "Open Agents settings" });
  assert.equal(starterActionForTitle("  Connect your agent ")?.settingsPage, "agents");
});

test("a title seeded in another language finds the same action, labelled in the app language", () => {
  assert.deepEqual(starterActionForTitle("Agent verbinden", "de"), { settingsPage: "agents", label: "Agenten-Einstellungen öffnen" });
});

test("other tasks have no action", () => {
  assert.equal(starterActionForTitle("Let this task fade"), null);
  assert.equal(starterActionForTitle("Buy milk"), null);
  assert.equal(starterActionForTitle(""), null);
});
