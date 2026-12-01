import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PLAN_PREVIEW_PRESETS,
  parsePlanPreviewPreset,
  previewAccess,
  previewEntitlement,
  previewSyncUpsell,
} from "../src/lib/planPreview.ts";
import {
  accountPlan,
  attachmentsAllowed,
  currentTier,
  fileSyncInPlan,
  isDeviceNotSyncing,
  tiersAbove,
  trialEnded,
} from "../src/lib/plans.ts";
import { zAccessSummary, zEntitlement } from "../src/lib/types.ts";

describe("web plan preview presets", () => {
  const fixedNow = Date.UTC(2026, 11, 1, 12, 0, 0);

  it("parses known preset ids and rejects unknown values", () => {
    for (const preset of PLAN_PREVIEW_PRESETS) {
      assert.equal(parsePlanPreviewPreset(preset.id), preset.id);
      assert.equal(parsePlanPreviewPreset(`  ${preset.id}  `), preset.id);
    }
    assert.equal(parsePlanPreviewPreset(null), null);
    assert.equal(parsePlanPreviewPreset(undefined), null);
    assert.equal(parsePlanPreviewPreset(""), null);
    assert.equal(parsePlanPreviewPreset("enterprise"), null);
  });

  it("passes through real state unchanged when no preset is active", () => {
    const realEntitlement = zEntitlement.parse({
      active: true,
      plan: "plus",
      entitlements: [{ source: "stripe", plan: "plus", active: true }],
    });
    const realAccess = zAccessSummary.parse({
      devices: [{ sid: "real-1", client: "web", current: true, syncing: true }],
      deviceLimit: null,
      connections: [],
      agents: { count: 0, limit: 3 },
    });

    assert.equal(previewEntitlement(null, realEntitlement, fixedNow), realEntitlement);
    assert.equal(previewAccess(null, realAccess, fixedNow), realAccess);
    assert.equal(previewSyncUpsell(null), null);
  });

  it("produces schema-valid entitlement and access payloads for every preset", () => {
    for (const preset of PLAN_PREVIEW_PRESETS) {
      const ent = zEntitlement.parse(previewEntitlement(preset.id, null, fixedNow));
      const access = zAccessSummary.parse(previewAccess(preset.id, null, fixedNow));
      assert.ok(access.devices.length >= 1, `${preset.id} has devices`);
      assert.ok(access.connections.length >= 1, `${preset.id} has connections`);
      assert.equal(ent.enforced, true, `${preset.id} marks preview enforced`);
    }
  });

  it("models each plan and limit state accurately", () => {
    const freeEnt = previewEntitlement("free", null, fixedNow)!;
    const freePlan = accountPlan(freeEnt, true);
    assert.equal(freePlan?.kind, "free");
    assert.equal(currentTier(freePlan), null);
    assert.equal(isDeviceNotSyncing(freeEnt), false);
    assert.equal(trialEnded(freeEnt), false);
    assert.equal(fileSyncInPlan(freeEnt, true), false);
    assert.equal(attachmentsAllowed(freeEnt), false);
    assert.deepEqual(tiersAbove(freePlan), ["plus", "pro"]);
    assert.equal(previewSyncUpsell("free"), null);

    const blockedEnt = previewEntitlement("free_blocked", null, fixedNow)!;
    const blockedAccess = previewAccess("free_blocked", null, fixedNow)!;
    assert.equal(isDeviceNotSyncing(blockedEnt), true);
    assert.equal(previewSyncUpsell("free_blocked"), "second_device");
    assert.equal(blockedAccess.devices.length, 2);
    assert.equal(blockedAccess.devices.find((d) => d.current)?.syncing, false);

    const trialEnt = previewEntitlement("trial", null, fixedNow)!;
    const trialPlan = accountPlan(trialEnt, true);
    assert.equal(trialPlan?.kind, "trial");
    assert.equal(currentTier(trialPlan), "plus");
    assert.equal(trialEnded(trialEnt), false);
    assert.equal(fileSyncInPlan(trialEnt, true), true);
    assert.equal(attachmentsAllowed(trialEnt), true);
    assert.deepEqual(tiersAbove(trialPlan), ["plus", "pro"]);

    const endedEnt = previewEntitlement("trial_ended", null, fixedNow)!;
    const endedPlan = accountPlan(endedEnt, true);
    assert.equal(endedPlan?.kind, "free");
    assert.equal(trialEnded(endedEnt), true);
    assert.equal(fileSyncInPlan(endedEnt, true), false);
    assert.equal(attachmentsAllowed(endedEnt), false);
    assert.equal(isDeviceNotSyncing(endedEnt), false);

    const plusEnt = previewEntitlement("plus", null, fixedNow)!;
    const plusPlan = accountPlan(plusEnt, true);
    assert.deepEqual(plusPlan && plusPlan.kind === "plus" ? plusPlan.pro : null, false);
    assert.deepEqual(tiersAbove(plusPlan), ["pro"]);

    const agentsFullAccess = previewAccess("plus_agents_full", null, fixedNow)!;
    assert.equal(agentsFullAccess.agents?.count, 3);
    assert.equal(agentsFullAccess.agents?.limit, 3);

    const proEnt = previewEntitlement("pro", null, fixedNow)!;
    const proPlan = accountPlan(proEnt, true);
    const proAccess = previewAccess("pro", null, fixedNow)!;
    assert.deepEqual(proPlan && proPlan.kind === "plus" ? proPlan.pro : null, true);
    assert.deepEqual(tiersAbove(proPlan), []);
    assert.equal(proAccess.agents?.limit, null);
  });
});
