import assert from "node:assert/strict";
import test from "node:test";
import { DESIGN_TOKENS } from "../src/lib/generated/registries.ts";
import { attachmentsAllowed, fileSyncInPlan, parseApiUpsell, planBrandHex, trialEnded } from "../src/lib/plans.ts";
import { zChangesResponse, type Entitlement } from "../src/lib/types.ts";

const baseEntitlement = (overrides: Partial<Entitlement> = {}): Entitlement => ({
  active: false,
  plan: "free",
  trialEndsAt: null,
  enforced: true,
  limits: {
    devices: 1,
    sharePeople: 0,
    attachmentsGB: 0,
    memoryDays: 30,
  },
  device: { syncing: true, syncingDevices: 1, knownDevices: 1 },
  entitlements: [],
  ...overrides,
});

test("fileSyncInPlan and attachmentsAllowed distinguish loading, free, and active plans", () => {
  assert.equal(fileSyncInPlan(null, false), null);
  assert.equal(fileSyncInPlan(null, true), null);

  const free = baseEntitlement();
  assert.equal(fileSyncInPlan(free, true), false);
  assert.equal(attachmentsAllowed(free), false);

  const logOnlyFree = baseEntitlement({ enforced: false });
  assert.equal(fileSyncInPlan(logOnlyFree, true), false);
  assert.equal(attachmentsAllowed(logOnlyFree), true);

  const plus = baseEntitlement({
    active: true,
    plan: "plus",
    limits: { devices: null, sharePeople: 1, attachmentsGB: 10, memoryDays: 365 },
  });
  assert.equal(fileSyncInPlan(plus, true), true);
  assert.equal(attachmentsAllowed(plus), true);
});

test("trialEnded is true only after a lapsed trial with no paid rows", () => {
  assert.equal(
    trialEnded(
      baseEntitlement({
        entitlements: [{ source: "trial", active: false, expiresAt: Date.now() - 1_000 }],
      }),
    ),
    true,
  );
  assert.equal(
    trialEnded(
      baseEntitlement({
        entitlements: [
          { source: "trial", active: false, expiresAt: Date.now() - 1_000 },
          { source: "stripe", active: false, expiresAt: Date.now() - 500 },
        ],
      }),
    ),
    false,
  );
});

test("parseApiUpsell and zChangesResponse parse backend limit metadata", () => {
  assert.equal(parseApiUpsell(JSON.stringify({ error: "attachments_not_in_plan", upsell: "file_elsewhere" })), "file_elsewhere");
  assert.equal(parseApiUpsell("not-json"), null);

  const parsed = zChangesResponse.parse({
    changes: [],
    windowDays: 30,
    hiddenOlder: 4,
    upsell: "history_edge",
  });
  assert.equal(parsed.hiddenOlder, 4);
  assert.equal(parsed.upsell, "history_edge");
});

test("planBrandHex uses Persimmon under Colorful and chosen fruit otherwise", () => {
  const colorful = DESIGN_TOKENS.fruitAccents.find((f) => f.id === "colorful")!;
  const persimmon = DESIGN_TOKENS.fruitAccents.find((f) => f.id === "persimmon")!;
  const yuzu = DESIGN_TOKENS.fruitAccents.find((f) => f.id === "yuzu")!;

  assert.equal(planBrandHex(colorful, false), persimmon.light);
  assert.equal(planBrandHex(colorful, true), persimmon.dark);
  assert.equal(planBrandHex(yuzu, false), yuzu.light);
  assert.equal(planBrandHex(yuzu, true), yuzu.dark);
});
