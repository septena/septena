import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { installWorkerTestHooks } from "./taskStoreHarness.ts";
import type { EntitlementRow } from "../src/entitlement/entitlement.ts";
import type { JwsTransaction } from "../src/entitlement/appleJws.ts";

installWorkerTestHooks();

// A sandbox purchase (TestFlight, App Review) never becomes a real permanent
// plan: every sandbox row ends SANDBOX_MAX_MS after the purchase.

const { appleRow } = await import("../src/entitlement/apple.ts");
const { revenueCatRow } = await import("../src/entitlement/revenuecat.ts");
const { SANDBOX_MAX_MS, isRowActive, isSandboxRow, resolvePlan } = await import("../src/entitlement/entitlement.ts");

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 9);
const ONCE = "com.septena.tasks.sync.plus.once";

function passTx(environment: "Production" | "Sandbox", purchaseDate = now): JwsTransaction {
  return {
    productId: ONCE, bundleId: "com.septena.tasks", environment,
    originalTransactionId: `otx-${environment}`, transactionId: `otx-${environment}`,
    purchaseDate, signedDate: purchaseDate,
  } as unknown as JwsTransaction;
}

const withUpdated = (r: Omit<EntitlementRow, "updatedAt">): EntitlementRow => ({ ...r, updatedAt: r.signedAt });

describe("sandbox entitlement cap", () => {
  it("caps an Apple Sandbox one-time pass to 7 days from purchase", () => {
    const row = withUpdated(appleRow(passTx("Sandbox"), { now }));
    assert.equal(row.environment, "Sandbox");
    assert.equal(isSandboxRow(row), true);
    assert.equal(row.expiresAt, now + SANDBOX_MAX_MS);
    assert.equal(row.status, "active");
    assert.equal(resolvePlan([row], now + 6 * DAY), "plus");
    assert.equal(resolvePlan([row], now + 7 * DAY), "free");
    assert.equal(resolvePlan([row], now + 8 * DAY), "free");
  });

  it("leaves an Apple Production one-time pass permanent", () => {
    const row = withUpdated(appleRow(passTx("Production"), { now }));
    assert.equal(isSandboxRow(row), false);
    assert.equal(row.expiresAt, null);
    assert.equal(resolvePlan([row], now + 20 * 365 * DAY), "plus");
  });

  it("expires an old Sandbox pass that a restore posts again", () => {
    const row = withUpdated(appleRow(passTx("Sandbox", now - 30 * DAY), { now }));
    assert.equal(row.expiresAt, now - 30 * DAY + SANDBOX_MAX_MS);
    assert.equal(row.status, "expired");
    assert.equal(isRowActive(row, now), false);
  });

  it("keeps a short Sandbox subscription expiry", () => {
    const tx = { ...passTx("Sandbox"), productId: "com.septena.tasks.sync.monthly", expiresDate: now + 5 * 60_000 } as JwsTransaction;
    const row = withUpdated(appleRow(tx, { now }));
    assert.equal(row.expiresAt, now + 5 * 60_000);
  });

  it("ends a legacy Sandbox row with no expiry 7 days after its signedAt", () => {
    const legacy: EntitlementRow = {
      id: "apple:legacy", source: "apple", productId: ONCE, plan: null, expiresAt: null,
      originalTransactionId: "legacy", status: "active", environment: "Sandbox", note: "app",
      signedAt: now, updatedAt: now,
    };
    assert.equal(isRowActive(legacy, now + 6 * DAY), true);
    assert.equal(isRowActive(legacy, now + 7 * DAY), false);
    // Grants and Production rows with no expiry stay active.
    assert.equal(isRowActive({ ...legacy, environment: "Production" }, now + 365 * DAY), true);
    assert.equal(isRowActive({ ...legacy, source: "grant", environment: null }, now + 365 * DAY), true);
  });

  it("caps a RevenueCat SANDBOX non-renewing purchase and leaves PRODUCTION permanent", () => {
    const event = {
      id: "evt-1", type: "NON_RENEWING_PURCHASE", product_id: ONCE, purchased_at_ms: now,
      event_timestamp_ms: now, transaction_id: "rc-tx-1", original_transaction_id: "rc-tx-1", store: "APP_STORE",
    };
    const pass = { plan: "plus" as const, years: null };
    const sandbox = revenueCatRow({ ...event, environment: "SANDBOX" }, { source: "apple", environment: "Sandbox", plan: "plus", pass, now });
    assert.ok(sandbox);
    assert.equal(sandbox.expiresAt, now + SANDBOX_MAX_MS);
    assert.equal(sandbox.environment, "Sandbox");
    assert.equal(isRowActive(withUpdated(sandbox), now + 8 * DAY), false);

    const prod = revenueCatRow({ ...event, environment: "PRODUCTION" }, { source: "apple", environment: "Production", plan: "plus", pass, now });
    assert.ok(prod);
    assert.equal(prod.expiresAt, null);
    assert.equal(isRowActive(withUpdated(prod), now + 20 * 365 * DAY), true);
  });
});
