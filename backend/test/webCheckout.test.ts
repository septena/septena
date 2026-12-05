import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { installWorkerTestHooks } from "./taskStoreHarness.ts";
import type { EntitlementRow } from "../src/entitlement/entitlement.ts";

installWorkerTestHooks();

const { webCheckoutLink, webManagementUrl, webPrices } = await import("../src/entitlement/webCheckout.ts");

const USER = `u_${"a".repeat(43)}`;
const LINK = "https://pay.rev.cat/abc123token";
const NOW = Date.UTC(2026, 11, 5);
const env = { REVENUECAT_WEB_PURCHASE_URL: LINK };

function row(over: Partial<EntitlementRow>): EntitlementRow {
  return {
    id: "x",
    source: "apple",
    productId: "com.septena.tasks.sync.annual",
    expiresAt: NOW + 86_400_000,
    originalTransactionId: null,
    status: "active",
    plan: "plus",
    environment: "Production",
    note: null,
    signedAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

describe("web checkout link (#43)", () => {
  it("sells every registry price, each with its own package", () => {
    const ids = webPrices().map((p) => p.id).sort();
    assert.deepEqual(ids, ["annual", "monthly", "plus_7year", "pro_annual", "pro_monthly"]);
    assert.equal(new Set(webPrices().map((p) => p.webPackage)).size, 5);
  });

  it("builds the link with the account id and the package", () => {
    const res = webCheckoutLink(env, USER, "annual", [], NOW, true);
    assert.deepEqual(res, { url: `${LINK}/${USER}?package_id=%24rc_annual` });
  });

  it("refuses while checkout is closed", () => {
    assert.deepEqual(webCheckoutLink(env, USER, "annual", [], NOW, false), { error: "checkout_closed" });
  });

  it("refuses without a production link", () => {
    assert.deepEqual(webCheckoutLink({}, USER, "annual", [], NOW, true), { error: "checkout_not_configured" });
    assert.deepEqual(webCheckoutLink({ REVENUECAT_WEB_PURCHASE_URL: "https://evil.example/x" }, USER, "annual", [], NOW, true), { error: "checkout_not_configured" });
  });

  it("refuses an unknown price", () => {
    assert.deepEqual(webCheckoutLink(env, USER, "lifetime", [], NOW, true), { error: "unknown_price" });
  });

  it("sends a store subscriber back to the store, a web subscriber to the portal", () => {
    assert.deepEqual(webCheckoutLink(env, USER, "pro_annual", [row({ source: "apple" })], NOW, true), { error: "owned_elsewhere" });
    assert.deepEqual(webCheckoutLink(env, USER, "pro_annual", [row({ source: "stripe" })], NOW, true), { error: "owned_web" });
  });

  it("lets a trial, a grant, a pass or a lapsed row buy", () => {
    const rows = [
      row({ source: "trial", productId: null }),
      row({ source: "grant", productId: null, expiresAt: null }),
      row({ source: "apple", productId: "com.septena.tasks.sync.plus.7year" }),
      row({ source: "stripe", status: "expired", expiresAt: NOW - 10 * 86_400_000 }),
    ];
    assert.ok("url" in webCheckoutLink(env, USER, "pro_monthly", rows, NOW, true));
  });

  it("sells the pass on top of a subscription (ADR 0061 stacking)", () => {
    assert.ok("url" in webCheckoutLink(env, USER, "plus_7year", [row({ source: "apple" })], NOW, true));
  });
});

describe("web management link (#43)", () => {
  const fetchWith = (body: unknown, status = 200) =>
    (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("returns the web portal link", async () => {
    const url = await webManagementUrl({ REVENUECAT_SECRET_KEY: "sk_x" }, USER, fetchWith({ subscriber: { management_url: "https://billing.revenuecat.com/manage/x" } }));
    assert.equal(url, "https://billing.revenuecat.com/manage/x");
  });

  it("returns null for a store page or no key", async () => {
    assert.equal(await webManagementUrl({ REVENUECAT_SECRET_KEY: "sk_x" }, USER, fetchWith({ subscriber: { management_url: "https://apps.apple.com/account/subscriptions" } })), null);
    assert.equal(await webManagementUrl({}, USER, fetchWith({})), null);
  });

  it("throws on a RevenueCat error", async () => {
    await assert.rejects(webManagementUrl({ REVENUECAT_SECRET_KEY: "sk_x" }, USER, fetchWith({}, 500)));
  });
});
