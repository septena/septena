import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, ensureSession, installWorkerTestHooks, legacyTrialRow } from "./taskStoreHarness.ts";
import type { JwsTransaction } from "../src/entitlement/appleJws.ts";

installWorkerTestHooks();

const { api } = await import("../src/api/routes.ts");
const { signAccessToken } = await import("../src/api/session.ts");
const { overview, planView } = await import("../src/admin/accounts.ts");
const { appleRow } = await import("../src/entitlement/apple.ts");
const {
  isRevenueCatEnvironmentAllowed,
  revenueCatEnvironment,
  revenueCatSource,
  syncRevenueCatSubscriber,
} = await import("../src/entitlement/revenuecat.ts");

const TEST_SIGNING_KEY = Buffer.alloc(32, 9).toString("base64");
const WEBHOOK_AUTH = "Bearer rc-test-secret-token";
const RC_SECRET = "sk_test_revenuecat_key";
const USER_ID = `u_${"a".repeat(43)}`;
const EXEC_CTX = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
// The entitlement read uses the real clock, so a fixed date here expires.
const NOW = Date.now();

function makeMemoryKv() {
  const map = new Map<string, string>();
  return {
    map,
    async get(key: string) { return map.get(key) ?? null; },
    async put(key: string, value: string) { map.set(key, value); },
    async delete(key: string) { map.delete(key); },
  };
}

async function makeHarness(overrides: Record<string, unknown> = {}) {
  const tokens = makeMemoryKv();
  const stores = new Map<string, Awaited<ReturnType<typeof createTestTaskStore>>["store"]>();
  const ensureStore = async (userId: string) => {
    let s = stores.get(userId);
    if (!s) {
      s = (await createTestTaskStore()).store;
      stores.set(userId, s);
    }
    return s;
  };
  const env = {
    API_PUBLIC_URL: "https://api.septena.app",
    APPLE_AUDIENCES: "com.septena.tasks",
    ENTITLEMENT_ENFORCE: "true",
    APPLE_IAP_BUNDLE_IDS: "com.septena.tasks",
    APPLE_IAP_ENVIRONMENTS: "Production,Sandbox",
    REVENUECAT_ENVIRONMENTS: "PRODUCTION,SANDBOX",
    REVENUECAT_WEBHOOK_AUTH: WEBHOOK_AUTH,
    REVENUECAT_SECRET_KEY: RC_SECRET,
    SESSION_SIGNING_KEY: TEST_SIGNING_KEY,
    TOKENS: tokens,
    STATE: makeMemoryKv(),
    CLIENTS: makeMemoryKv(),
    TASK_STORE: {
      idFromName(name: string) { return name; },
      get(id: string) {
        return new Proxy({}, {
          get(_t, prop: string) {
            return async (...args: unknown[]) => {
              const s = await ensureStore(id);
              return (s as unknown as Record<string, (...a: unknown[]) => unknown>)[prop](...args);
            };
          },
        });
      },
    },
    ...overrides,
  } as never;

  async function postWebhook(event: Record<string, unknown>, auth: string | null = WEBHOOK_AUTH) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (auth !== null) headers.Authorization = auth;
    return api.fetch(
      new Request("https://api.septena.app/webhooks/revenuecat", {
        method: "POST",
        headers,
        body: JSON.stringify({ api_version: "1.0", event }),
      }),
      env,
      EXEC_CTX,
    );
  }

  async function authHeader(userId = USER_ID, sid = "sid-rc-1") {
    ensureSession(await ensureStore(userId), sid);
    return `Bearer ${await signAccessToken(env, userId, sid)}`;
  }

  async function getEntitlement(userId = USER_ID, sid = "sid-rc-1") {
    const res = await api.fetch(
      new Request("https://api.septena.app/entitlement", {
        headers: { Authorization: await authHeader(userId, sid) },
      }),
      env,
      EXEC_CTX,
    );
    assert.equal(res.status, 200);
    return res.json() as Promise<{
      userId?: string;
      appAccountToken?: string;
      active: boolean;
      plan: string;
      trialEndsAt?: number | null;
      entitlements: Array<{
        id: string;
        source: string;
        productId: string | null;
        expiresAt: number | null;
        status: string;
        plan?: string | null;
        environment: string | null;
        active: boolean;
      }>;
    }>;
  }

  return { env, ensureStore, postWebhook, authHeader, getEntitlement };
}

describe("RevenueCat webhook and subscriber sync (#726)", () => {
  it("enforces webhook secret configuration and Authorization header", async () => {
    const off = await makeHarness({ REVENUECAT_WEBHOOK_AUTH: undefined });
    const resOff = await off.postWebhook({ id: "evt-1", type: "TEST" });
    assert.equal(resOff.status, 404);

    const on = await makeHarness();
    assert.equal((await on.postWebhook({ id: "evt-1", type: "TEST" }, null)).status, 401);
    assert.equal((await on.postWebhook({ id: "evt-1", type: "TEST" }, "Bearer wrong")).status, 401);

    const ok = await on.postWebhook({ id: "evt-1", type: "TEST" });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true });
  });

  it("maps RevenueCat stores and environments case-insensitively onto server sources and filters", () => {
    assert.equal(revenueCatSource("APP_STORE"), "apple");
    assert.equal(revenueCatSource("app_store"), "apple");
    assert.equal(revenueCatSource("MAC_APP_STORE"), "apple");
    assert.equal(revenueCatSource("mac_app_store"), "apple");
    assert.equal(revenueCatSource("PLAY_STORE"), "google");
    assert.equal(revenueCatSource("play_store"), "google");
    assert.equal(revenueCatSource("STRIPE"), "stripe");
    assert.equal(revenueCatSource("RC_BILLING"), "stripe");
    assert.equal(revenueCatSource("rc_billing"), "stripe");
    assert.equal(revenueCatSource("PROMOTIONAL"), null);

    assert.equal(revenueCatEnvironment("PRODUCTION"), "Production");
    assert.equal(revenueCatEnvironment("SANDBOX"), "Sandbox");
    assert.equal(revenueCatEnvironment("UNKNOWN"), null);

    const prodOnly = { REVENUECAT_ENVIRONMENTS: "PRODUCTION", APPLE_IAP_ENVIRONMENTS: "Production,Sandbox" } as never;
    assert.equal(isRevenueCatEnvironmentAllowed(prodOnly, "PRODUCTION"), true);
    assert.equal(isRevenueCatEnvironmentAllowed(prodOnly, "SANDBOX"), false);
  });

  it("records Plus and Pro subscriptions across stores and handles downgrade, billing issues, cancellation, and expiry", async () => {
    const h = await makeHarness();
    const t0 = Date.now();
    const future = t0 + 30 * 86_400_000;

    // 1. Plus annual on Apple
    await h.postWebhook({
      id: "evt-plus",
      type: "INITIAL_PURCHASE",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.annual",
      entitlement_ids: ["plus"],
      store: "APP_STORE",
      environment: "SANDBOX",
      purchased_at_ms: t0,
      expiration_at_ms: future,
      event_timestamp_ms: t0,
      transaction_id: "tx-1",
      original_transaction_id: "otx-1",
    });
    let ent = await h.getEntitlement();
    assert.equal(ent.active, true);
    assert.equal(ent.plan, "plus");
    assert.equal(ent.entitlements[0].id, "apple:otx-1");
    assert.equal(ent.entitlements[0].source, "apple");
    assert.equal(ent.entitlements[0].environment, "Sandbox");

    // 2. Pro monthly on Google Play upgrades plan to pro; PRODUCT_CHANGE downgrade keeps Pro until renewal
    await h.postWebhook({
      id: "evt-pro",
      type: "INITIAL_PURCHASE",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.pro.monthly",
      entitlement_ids: ["pro"],
      store: "PLAY_STORE",
      environment: "PRODUCTION",
      purchased_at_ms: t0 + 1000,
      expiration_at_ms: future,
      event_timestamp_ms: t0 + 1000,
      transaction_id: "gp-1",
      original_transaction_id: "gp-otx-1",
    });
    ent = await h.getEntitlement();
    assert.equal(ent.plan, "pro");
    assert.equal(ent.entitlements.find((r) => r.id === "google:gp-otx-1")?.environment, "Production");

    // Out-of-order older event must not overwrite newer row
    await h.postWebhook({
      id: "evt-stale",
      type: "EXPIRATION",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.pro.monthly",
      entitlement_ids: ["pro"],
      store: "PLAY_STORE",
      environment: "PRODUCTION",
      expiration_at_ms: t0,
      event_timestamp_ms: t0,
      transaction_id: "gp-1",
      original_transaction_id: "gp-otx-1",
    });
    assert.equal((await h.getEntitlement()).plan, "pro");

    // PRODUCT_CHANGE Pro -> Plus keeps current product_id (Pro) until renewal
    await h.postWebhook({
      id: "evt-change",
      type: "PRODUCT_CHANGE",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.pro.monthly",
      new_product_id: "com.septena.tasks.sync.monthly",
      entitlement_ids: ["pro"],
      store: "PLAY_STORE",
      environment: "PRODUCTION",
      expiration_at_ms: future,
      event_timestamp_ms: t0 + 2000,
      transaction_id: "gp-1",
      original_transaction_id: "gp-otx-1",
    });
    assert.equal((await h.getEntitlement()).plan, "pro");

    // Billing issue with active grace period keeps active grace status
    await h.postWebhook({
      id: "evt-grace",
      type: "BILLING_ISSUE",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.pro.monthly",
      entitlement_ids: ["pro"],
      store: "PLAY_STORE",
      environment: "PRODUCTION",
      expiration_at_ms: future,
      grace_period_expiration_at_ms: t0 + 5 * 86_400_000,
      event_timestamp_ms: t0 + 3000,
      transaction_id: "gp-1",
      original_transaction_id: "gp-otx-1",
    });
    assert.equal((await h.getEntitlement()).entitlements.find((r) => r.id === "google:gp-otx-1")?.status, "grace");

    // Voluntary cancellation stays active until expiration_at_ms, then EXPIRATION ends it
    await h.postWebhook({
      id: "evt-cancel",
      type: "CANCELLATION",
      cancel_reason: "UNSUBSCRIBE",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.pro.monthly",
      entitlement_ids: ["pro"],
      store: "PLAY_STORE",
      environment: "PRODUCTION",
      expiration_at_ms: future,
      event_timestamp_ms: t0 + 4000,
      transaction_id: "gp-1",
      original_transaction_id: "gp-otx-1",
    });
    assert.equal((await h.getEntitlement()).plan, "pro");

    await h.postWebhook({
      id: "evt-exp-pro",
      type: "EXPIRATION",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.pro.monthly",
      entitlement_ids: ["pro"],
      store: "PLAY_STORE",
      environment: "PRODUCTION",
      expiration_at_ms: t0 + 5000,
      event_timestamp_ms: t0 + 5000,
      transaction_id: "gp-1",
      original_transaction_id: "gp-otx-1",
    });
    // Pro expired -> falls back to active Plus subscription
    assert.equal((await h.getEntitlement()).plan, "plus");
  });

  it("grants non-expiring Plus (expiresAt: null) for one-time Plus purchase, preserves on replay, supports Pro fallback, revokes on refund, and supports RC_BILLING", async () => {
    const h = await makeHarness();
    const t0 = Date.now();

    // 1. Initial one-time Plus via RC_BILLING (Stripe/Web Billing product id mapped via entitlement_ids)
    await h.postWebhook({
      id: "evt-pass-1",
      type: "NON_RENEWING_PURCHASE",
      period_type: "NON_RENEWING",
      app_user_id: USER_ID,
      product_id: "rcb_plus_once_eur",
      entitlement_ids: ["plus"],
      store: "RC_BILLING",
      environment: "PRODUCTION",
      purchased_at_ms: t0,
      expiration_at_ms: null,
      event_timestamp_ms: t0,
      transaction_id: "pi_pass_1",
      original_transaction_id: "pi_pass_1",
    });
    let ent = await h.getEntitlement();
    assert.equal(ent.plan, "plus");
    assert.equal(ent.entitlements[0].source, "stripe");
    assert.equal(ent.entitlements[0].expiresAt, null);

    // 2. Duplicate/replay preserves non-expiring state
    await h.postWebhook({
      id: "evt-pass-1-replay",
      type: "NON_RENEWING_PURCHASE",
      period_type: "NON_RENEWING",
      app_user_id: USER_ID,
      product_id: "rcb_plus_once_eur",
      entitlement_ids: ["plus"],
      store: "RC_BILLING",
      environment: "PRODUCTION",
      purchased_at_ms: t0 + 5000,
      expiration_at_ms: null,
      event_timestamp_ms: t0 + 5000,
      transaction_id: "pi_pass_1",
      original_transaction_id: "pi_pass_1",
    });
    ent = await h.getEntitlement();
    assert.equal(ent.entitlements[0].expiresAt, null);

    // 3. Canonical App Store one-time Plus product also grants non-expiring Plus (expiresAt: null)
    await h.postWebhook({
      id: "evt-pass-2",
      type: "NON_RENEWING_PURCHASE",
      period_type: "NON_RENEWING",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.plus.once",
      entitlement_ids: ["plus"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      purchased_at_ms: t0 + 10_000,
      expiration_at_ms: null,
      event_timestamp_ms: t0 + 10_000,
      transaction_id: "otx-pass-2",
      original_transaction_id: "otx-pass-2",
    });
    ent = await h.getEntitlement();
    assert.equal(ent.entitlements.find((r) => r.id === "apple:otx-pass-2")?.expiresAt, null);

    // 4. Pro subscription on top wins while active, then cancelling/expiring Pro falls back to one-time Plus
    await h.postWebhook({
      id: "evt-pro-on-top",
      type: "INITIAL_PURCHASE",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.pro.monthly",
      entitlement_ids: ["pro"],
      store: "MAC_APP_STORE",
      environment: "PRODUCTION",
      purchased_at_ms: t0 + 20_000,
      expiration_at_ms: t0 + 30 * 86_400_000,
      event_timestamp_ms: t0 + 20_000,
      transaction_id: "mac-pro-1",
      original_transaction_id: "mac-pro-1",
    });
    assert.equal((await h.getEntitlement()).plan, "pro");

    await h.postWebhook({
      id: "evt-pro-end",
      type: "EXPIRATION",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.pro.monthly",
      entitlement_ids: ["pro"],
      store: "MAC_APP_STORE",
      environment: "PRODUCTION",
      expiration_at_ms: t0 + 30_000,
      event_timestamp_ms: t0 + 30_000,
      transaction_id: "mac-pro-1",
      original_transaction_id: "mac-pro-1",
    });
    assert.equal((await h.getEntitlement()).plan, "plus");

    // 5. Refund (`CUSTOMER_SUPPORT`) revokes immediately
    await h.postWebhook({
      id: "evt-pass-1-refund",
      type: "CANCELLATION",
      cancel_reason: "CUSTOMER_SUPPORT",
      app_user_id: USER_ID,
      product_id: "rcb_plus_once_eur",
      entitlement_ids: ["plus"],
      store: "RC_BILLING",
      environment: "PRODUCTION",
      event_timestamp_ms: t0 + 40_000,
      transaction_id: "pi_pass_1",
      original_transaction_id: "pi_pass_1",
    });
    await h.postWebhook({
      id: "evt-pass-2-refund",
      type: "CANCELLATION",
      cancel_reason: "CUSTOMER_SUPPORT",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.plus.once",
      entitlement_ids: ["plus"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      event_timestamp_ms: t0 + 40_000,
      transaction_id: "otx-pass-2",
      original_transaction_id: "otx-pass-2",
    });
    ent = await h.getEntitlement();
    assert.equal(ent.active, false);
    assert.equal(ent.plan, "free");
    assert.equal(ent.entitlements.find((r) => r.id === "stripe:pi_pass_1")?.status, "revoked");
  });

  it("counts Production RevenueCat rows as paid customers on /admin and excludes Sandbox", async () => {
    const h = await makeHarness();
    const prodUser = `u_${"b".repeat(43)}`;
    const sandboxUser = `u_${"c".repeat(43)}`;
    const t0 = Date.now();
    const future = t0 + 365 * 86_400_000;

    // Seed legacy trial rows (from before ADR 0091 §4) so trialsConverted is tested too
    for (const uid of [prodUser, sandboxUser]) {
      const store = await h.ensureStore(uid);
      store.putEntitlement({
        id: "trial",
        source: "trial",
        productId: null,
        expiresAt: t0 + 14 * 86_400_000,
        originalTransactionId: null,
        status: "active",
        environment: null,
        note: "reverse trial",
        signedAt: t0,
      }, "admin");
    }

    await h.postWebhook({
      id: "evt-admin-prod",
      type: "INITIAL_PURCHASE",
      app_user_id: prodUser,
      product_id: "com.septena.tasks.sync.annual",
      entitlement_ids: ["plus"],
      store: "STRIPE",
      environment: "PRODUCTION",
      purchased_at_ms: t0,
      expiration_at_ms: future,
      event_timestamp_ms: t0,
      transaction_id: "sub_prod_1",
      original_transaction_id: "sub_prod_1",
    });

    await h.postWebhook({
      id: "evt-admin-sandbox",
      type: "INITIAL_PURCHASE",
      app_user_id: sandboxUser,
      product_id: "com.septena.tasks.sync.pro.monthly",
      entitlement_ids: ["pro"],
      store: "APP_STORE",
      environment: "SANDBOX",
      purchased_at_ms: t0,
      expiration_at_ms: future,
      event_timestamp_ms: t0,
      transaction_id: "sbx_1",
      original_transaction_id: "sbx_1",
    });

    const prodSummary = (await h.ensureStore(prodUser)).accountSummary(t0);
    const sandboxSummary = (await h.ensureStore(sandboxUser)).accountSummary(t0);

    const prodView = planView(prodSummary, t0);
    assert.equal(prodView.word, "paid");
    assert.equal(prodView.plan, "plus");
    assert.equal(prodView.period, "year");
    assert.equal(prodView.customer, true);

    const sandboxView = planView(sandboxSummary, t0);
    assert.equal(sandboxView.word, "paid");
    assert.equal(sandboxView.customer, false, "Sandbox purchases must not count as paying customers");

    const metrics = overview([
      { userId: prodUser, createdAt: t0, refreshedAt: t0, providers: ["apple"], plusLinks: [], summary: prodSummary },
      { userId: sandboxUser, createdAt: t0, refreshedAt: t0, providers: ["apple"], plusLinks: [], summary: sandboxSummary },
    ], t0);
    assert.equal(metrics.paid, 2);
    assert.equal(metrics.paidYear, 1);
    assert.equal(metrics.trialsStarted, 2);
    assert.equal(metrics.trialsConverted, 1);
  });

  it("measures who bought Plus without the accounts that got it as a gift", () => {
    const now = Date.UTC(2026, 11, 22);
    const DAY = 86_400_000;
    const account = (id: string, seenDaysAgo: number, ...entitlements: object[]) => ({
      userId: id, createdAt: now - 60 * DAY, refreshedAt: now, providers: ["apple"], plusLinks: [],
      summary: { devices: [{ lastSeen: now - seenDaysAgo * DAY }], agents: [], entitlements },
    });
    const row = (source: string, environment: string | null, plan: string | null = null) =>
      ({ id: `${source}:x`, source, productId: "com.septena.tasks.sync.annual", environment, plan, status: "active", signedAt: now - DAY, expiresAt: now + 30 * DAY, revokedAt: null });
    const metrics = overview([
      account("free", 1),
      account("bought", 1, row("apple", "Production")),
      account("gift", 1, row("grant", null, "pro")),
      account("gift-and-bought", 1, row("grant", null, "pro"), row("stripe", "Production")),
      account("sandbox", 1, row("apple", "Sandbox")),
      account("bought-but-gone", 40, row("apple", "Production")),
      account("free-but-gone", 40),
    ] as never, now);
    assert.equal(metrics.granted, 1);
    assert.equal(metrics.buyerBase, 4, "free, bought, gift-and-bought and sandbox; no gift, nobody gone");
    assert.equal(metrics.buyers, 2, "a sandbox purchase is a test");
  });

  it("reconciles RevenueCat subscriber state via REST API helper, deduplicates against webhooks, handles TRANSFER revocations, and guards unconfigured endpoint", async () => {
    const h = await makeHarness();
    const futureIso = new Date(NOW + 30 * 86_400_000).toISOString();
    const purchaseIso = new Date(NOW).toISOString();
    // REST API v1 returns lowercase store values ("app_store", "rc_billing")
    const syncRes = await syncRevenueCatSubscriber(
      h.env,
      USER_ID,
      async () =>
        new Response(
          JSON.stringify({
            subscriber: {
              subscriptions: {
                "com.septena.tasks.sync.pro.annual": {
                  store: "app_store",
                  is_sandbox: false,
                  expires_date: futureIso,
                  purchase_date: purchaseIso,
                  store_transaction_id: "rc-sync-tx-1",
                },
              },
              non_subscriptions: {
                rcb_plus_once_usd: [
                  {
                    id: "rc-non-sub-1",
                    store: "rc_billing",
                    is_sandbox: false,
                    purchase_date: purchaseIso,
                    store_transaction_id: "pi_rc_sync_pass",
                  },
                ],
              },
              entitlements: {
                pro: { product_identifier: "com.septena.tasks.sync.pro.annual" },
                plus: { product_identifier: "rcb_plus_once_usd" },
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      NOW,
    );
    assert.equal(syncRes.synced, 2);
    let ent = await h.getEntitlement();
    assert.equal(ent.plan, "pro");
    assert.equal(ent.entitlements.some((r) => r.id === "rcsub:apple:com.septena.tasks.sync.pro.annual" && r.plan === "pro"), true);
    assert.equal(ent.entitlements.some((r) => r.id === "stripe:pi_rc_sync_pass" && r.source === "stripe"), true);

    // Canonical webhook for the same Apple subscription replaces the provisional rcsub row cleanly (no duplicates)
    await h.postWebhook({
      id: "evt-canon-1",
      type: "INITIAL_PURCHASE",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.pro.annual",
      entitlement_ids: ["pro"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      purchased_at_ms: NOW,
      expiration_at_ms: NOW + 60 * 86_400_000,
      event_timestamp_ms: NOW + 1000,
      transaction_id: "rc-sync-tx-2",
      original_transaction_id: "rc-orig-1",
    });
    ent = await h.getEntitlement();
    assert.equal(ent.entitlements.filter((r) => r.source === "apple").length, 1);
    assert.equal(ent.entitlements.find((r) => r.source === "apple")?.id, "apple:rc-orig-1");

    // Subsequent REST sync with rotated store_transaction_id updates the canonical row in place
    await syncRevenueCatSubscriber(
      h.env,
      USER_ID,
      async () =>
        new Response(
          JSON.stringify({
            subscriber: {
              subscriptions: {
                "com.septena.tasks.sync.pro.annual": {
                  store: "app_store",
                  is_sandbox: false,
                  expires_date: new Date(NOW + 90 * 86_400_000).toISOString(),
                  purchase_date: new Date(NOW + 2000).toISOString(),
                  store_transaction_id: "rc-sync-tx-3-rotated",
                },
              },
              entitlements: {
                pro: { product_identifier: "com.septena.tasks.sync.pro.annual" },
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      NOW + 2000,
    );
    ent = await h.getEntitlement();
    assert.equal(ent.entitlements.filter((r) => r.source === "apple").length, 1);
    assert.equal(ent.entitlements.find((r) => r.source === "apple")?.id, "apple:rc-orig-1");

    // TRANSFER reconciliation with revokeMissing expires entitlements transferred away from old user
    const targetUser = `u_${"d".repeat(43)}`;
    await syncRevenueCatSubscriber(
      h.env,
      USER_ID,
      async () => new Response(JSON.stringify({ subscriber: { subscriptions: {}, non_subscriptions: {}, entitlements: {} } }), { status: 200 }),
      NOW + 3000,
      { revokeMissing: true },
    );
    ent = await h.getEntitlement();
    assert.equal(ent.active, false);
    assert.equal(ent.plan, "free");

    await syncRevenueCatSubscriber(
      h.env,
      targetUser,
      async () =>
        new Response(
          JSON.stringify({
            subscriber: {
              subscriptions: {
                "com.septena.tasks.sync.pro.annual": {
                  store: "app_store",
                  is_sandbox: false,
                  expires_date: new Date(NOW + 90 * 86_400_000).toISOString(),
                  purchase_date: new Date(NOW + 2000).toISOString(),
                  store_transaction_id: "rc-sync-tx-3-rotated",
                },
              },
            },
          }),
          { status: 200 },
        ),
      NOW + 3000,
    );
    assert.equal((await h.getEntitlement(targetUser)).plan, "pro");

    // Endpoint returns 503 cleanly when REVENUECAT_SECRET_KEY is not configured
    const unconfigured = await makeHarness({ REVENUECAT_SECRET_KEY: undefined });
    const res503 = await api.fetch(
      new Request("https://api.septena.app/entitlement/revenuecat/sync", {
        method: "POST",
        headers: { Authorization: await unconfigured.authHeader() },
      }),
      unconfigured.env,
      EXEC_CTX,
    );
    assert.equal(res503.status, 503);
  });

  it("handles reverse trial -> Plus Monthly -> Pro Yearly upgrade without PRODUCT_CHANGE clobbering or spurious Restore rows", async () => {
    const h = await makeHarness();
    const t0 = Date.now();
    const DAY = 86_400_000;
    const store = await h.ensureStore(USER_ID);

    // Scenario 1a: reverse trial active
    store.putEntitlement(legacyTrialRow(t0), "admin");
    let ent = await h.getEntitlement();
    assert.equal(ent.userId, USER_ID);
    assert.match(ent.appAccountToken ?? "", /^[0-9a-f-]{36}$/);
    assert.equal(ent.active, true);
    assert.equal(ent.plan, "pro", "the reverse trial gives Pro (ADR 0075)");
    assert.equal(typeof ent.trialEndsAt, "number");

    // Scenario 1b: Apple Production Plus Monthly purchase posted by app + matching RevenueCat INITIAL_PURCHASE webhook (deduped)
    const plusExpires = t0 + 30 * DAY;
    store.putEntitlement(
      appleRow(
        {
          productId: "com.septena.tasks.sync.monthly",
          bundleId: "com.septena.tasks",
          environment: "Production",
          originalTransactionId: "orig-upgrade-1",
          transactionId: "tx-upgrade-1",
          purchaseDate: t0,
          expiresDate: plusExpires,
          signedDate: t0 + 100,
        } as unknown as JwsTransaction,
        { now: t0 + 100 },
      ),
      "app",
    );
    await h.postWebhook({
      id: "evt-upg-init",
      type: "INITIAL_PURCHASE",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.monthly",
      entitlement_ids: ["plus"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      purchased_at_ms: t0,
      expiration_at_ms: plusExpires,
      event_timestamp_ms: t0 + 200,
      transaction_id: "tx-upgrade-1",
      original_transaction_id: "orig-upgrade-1",
    });
    ent = await h.getEntitlement();
    assert.equal(ent.plan, "plus");
    assert.equal(ent.trialEndsAt, null);
    assert.equal(ent.entitlements.filter((r) => r.source === "apple").length, 1);
    assert.equal(ent.entitlements.find((r) => r.source === "apple")?.id, "apple:orig-upgrade-1");
    assert.equal(ent.entitlements.find((r) => r.source === "apple")?.environment, "Production");

    // Scenario 2: Immediate Plus Monthly -> Pro Yearly upgrade via app, followed by newer PRODUCT_CHANGE carrying old product_id
    const proExpires = t0 + 365 * DAY;
    store.putEntitlement(
      appleRow(
        {
          productId: "com.septena.tasks.sync.pro.annual",
          bundleId: "com.septena.tasks",
          environment: "Production",
          originalTransactionId: "orig-upgrade-1",
          transactionId: "tx-upgrade-2",
          purchaseDate: t0 + 1000,
          expiresDate: proExpires,
          signedDate: t0 + 1000,
        } as unknown as JwsTransaction,
        { now: t0 + 1000 },
      ),
      "app",
    );
    await h.postWebhook({
      id: "evt-upg-change-early",
      type: "PRODUCT_CHANGE",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.monthly",
      new_product_id: "com.septena.tasks.sync.pro.annual",
      entitlement_ids: ["pro"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      purchased_at_ms: t0,
      expiration_at_ms: plusExpires,
      event_timestamp_ms: t0 + 1500,
      transaction_id: "tx-upgrade-1",
      original_transaction_id: "orig-upgrade-1",
    });
    ent = await h.getEntitlement();
    assert.equal(ent.plan, "pro", "PRODUCT_CHANGE must not downgrade an active immediate upgrade");
    assert.equal(ent.entitlements.find((r) => r.id === "apple:orig-upgrade-1")?.productId, "com.septena.tasks.sync.pro.annual");
    assert.equal(ent.entitlements.find((r) => r.id === "apple:orig-upgrade-1")?.expiresAt, proExpires);

    // Concurrent RENEWAL + late out-of-order PRODUCT_CHANGE
    await h.postWebhook({
      id: "evt-upg-renewal",
      type: "RENEWAL",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.pro.annual",
      entitlement_ids: ["pro"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      purchased_at_ms: t0 + 1800,
      expiration_at_ms: proExpires,
      event_timestamp_ms: t0 + 1800,
      transaction_id: "tx-upgrade-2",
      original_transaction_id: "orig-upgrade-1",
    });
    await h.postWebhook({
      id: "evt-upg-change-late",
      type: "PRODUCT_CHANGE",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.monthly",
      new_product_id: "com.septena.tasks.sync.pro.annual",
      entitlement_ids: ["plus"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      expiration_at_ms: plusExpires,
      event_timestamp_ms: t0 + 2200,
      transaction_id: "tx-upgrade-1",
      original_transaction_id: "orig-upgrade-1",
    });
    ent = await h.getEntitlement();
    assert.equal(ent.plan, "pro");
    assert.equal(ent.entitlements.find((r) => r.id === "apple:orig-upgrade-1")?.productId, "com.septena.tasks.sync.pro.annual");

    // Scenario 4a: Restore Purchases with old expired Plus + active Pro skips spurious synthetic expired rcsub row
    await syncRevenueCatSubscriber(
      h.env,
      USER_ID,
      async () =>
        new Response(
          JSON.stringify({
            subscriber: {
              subscriptions: {
                "com.septena.tasks.sync.monthly": {
                  store: "app_store",
                  is_sandbox: false,
                  expires_date: new Date(t0 - 1000).toISOString(),
                  purchase_date: new Date(t0 - 5000).toISOString(),
                  store_transaction_id: "tx-upgrade-1",
                },
                "com.septena.tasks.sync.pro.annual": {
                  store: "app_store",
                  is_sandbox: false,
                  expires_date: new Date(proExpires).toISOString(),
                  purchase_date: new Date(t0 + 1000).toISOString(),
                  store_transaction_id: "tx-upgrade-2",
                },
              },
              entitlements: {
                pro: { product_identifier: "com.septena.tasks.sync.pro.annual" },
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      t0 + 2500,
    );
    ent = await h.getEntitlement();
    assert.equal(ent.plan, "pro");
    assert.equal(ent.entitlements.filter((r) => r.source === "apple").length, 1);

    // Scenario 4b: Voluntary cancel stays active until expiry, then EXPIRATION lapses cleanly (once 14d trial has ended); CUSTOMER_SUPPORT revokes immediately
    const lapsedUser = `u_${"k".repeat(43)}`;
    (await h.ensureStore(lapsedUser)).putEntitlement(legacyTrialRow(t0 - 15 * DAY), "admin");
    await h.postWebhook({
      id: "evt-lapsed-init",
      type: "INITIAL_PURCHASE",
      app_user_id: lapsedUser,
      product_id: "com.septena.tasks.sync.pro.annual",
      entitlement_ids: ["pro"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      purchased_at_ms: t0,
      expiration_at_ms: proExpires,
      event_timestamp_ms: t0,
      transaction_id: "tx-lapsed-1",
      original_transaction_id: "otx-lapsed-1",
    });
    await h.postWebhook({
      id: "evt-upg-cancel",
      type: "CANCELLATION",
      cancel_reason: "UNSUBSCRIBE",
      app_user_id: lapsedUser,
      product_id: "com.septena.tasks.sync.pro.annual",
      entitlement_ids: ["pro"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      expiration_at_ms: proExpires,
      event_timestamp_ms: t0 + 3000,
      transaction_id: "tx-lapsed-1",
      original_transaction_id: "otx-lapsed-1",
    });
    assert.equal((await h.getEntitlement(lapsedUser)).plan, "pro");

    await h.postWebhook({
      id: "evt-upg-expire",
      type: "EXPIRATION",
      app_user_id: lapsedUser,
      product_id: "com.septena.tasks.sync.pro.annual",
      entitlement_ids: ["pro"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      expiration_at_ms: t0 + 4000,
      event_timestamp_ms: t0 + 4000,
      transaction_id: "tx-lapsed-1",
      original_transaction_id: "otx-lapsed-1",
    });
    ent = await h.getEntitlement(lapsedUser);
    assert.equal(ent.active, false);
    assert.equal(ent.plan, "free");

    // Immediate refund revocation on another transaction
    const refundUser = `u_${"e".repeat(43)}`;
    await h.postWebhook({
      id: "evt-ref-init",
      type: "INITIAL_PURCHASE",
      app_user_id: refundUser,
      product_id: "com.septena.tasks.sync.monthly",
      entitlement_ids: ["plus"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      purchased_at_ms: t0,
      expiration_at_ms: plusExpires,
      event_timestamp_ms: t0,
      transaction_id: "tx-ref-1",
      original_transaction_id: "otx-ref-1",
    });
    assert.equal((await h.getEntitlement(refundUser)).plan, "plus");
    await h.postWebhook({
      id: "evt-ref-cancel",
      type: "CANCELLATION",
      cancel_reason: "CUSTOMER_SUPPORT",
      app_user_id: refundUser,
      product_id: "com.septena.tasks.sync.monthly",
      entitlement_ids: ["plus"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      expiration_at_ms: plusExpires,
      event_timestamp_ms: t0 + 1000,
      transaction_id: "tx-ref-1",
      original_transaction_id: "otx-ref-1",
    });
    const refEnt = await h.getEntitlement(refundUser);
    assert.equal(refEnt.active, false);
    assert.equal(refEnt.plan, "free");
    assert.equal(refEnt.entitlements.find((r) => r.id === "apple:otx-ref-1")?.status, "revoked");
  });

  it("grants cross-device access via GET /v1/entitlement across MAC_APP_STORE and RC_BILLING web purchases", async () => {
    const h = await makeHarness();
    const webUser = `u_${"f".repeat(43)}`;
    const macUser = `u_${"g".repeat(43)}`;
    const t0 = Date.now();
    const future = t0 + 30 * 86_400_000;

    await h.postWebhook({
      id: "evt-web-plus",
      type: "INITIAL_PURCHASE",
      app_user_id: webUser,
      product_id: "com.septena.tasks.sync.monthly",
      entitlement_ids: ["plus"],
      store: "RC_BILLING",
      environment: "PRODUCTION",
      purchased_at_ms: t0,
      expiration_at_ms: future,
      event_timestamp_ms: t0,
      transaction_id: "rcb_tx_1",
      original_transaction_id: "rcb_otx_1",
    });

    const dev1 = await h.getEntitlement(webUser, "sid-web-iphone");
    const dev2 = await h.getEntitlement(webUser, "sid-web-mac");
    for (const ent of [dev1, dev2]) {
      assert.equal(ent.userId, webUser);
      assert.equal(ent.active, true);
      assert.equal(ent.plan, "plus");
      assert.equal(ent.entitlements[0].source, "stripe");
      assert.equal(ent.entitlements[0].environment, "Production");
    }

    await h.postWebhook({
      id: "evt-mac-pro",
      type: "INITIAL_PURCHASE",
      app_user_id: macUser,
      product_id: "com.septena.tasks.sync.pro.annual",
      entitlement_ids: ["pro"],
      store: "MAC_APP_STORE",
      environment: "SANDBOX",
      purchased_at_ms: t0,
      expiration_at_ms: t0 + 365 * 86_400_000,
      event_timestamp_ms: t0,
      transaction_id: "mac_tx_1",
      original_transaction_id: "mac_otx_1",
    });
    const macEnt = await h.getEntitlement(macUser, "sid-mac-ios");
    assert.equal(macEnt.active, true);
    assert.equal(macEnt.plan, "pro");
    assert.equal(macEnt.entitlements[0].source, "apple");
    assert.equal(macEnt.entitlements[0].environment, "Sandbox");
  });

  it("reconciles one-time Plus purchase without store_transaction_id cleanly across Restore, provisional adoption, Pro fallback, and refund", async () => {
    const h = await makeHarness();
    const t0 = Date.now();

    // Part A: Canonical Apple one-time Plus purchase followed by REST v1 Restore WITHOUT store_transaction_id
    await h.postWebhook({
      id: "evt-pass-once-1",
      type: "NON_RENEWING_PURCHASE",
      period_type: "NON_RENEWING",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.plus.once",
      entitlement_ids: ["plus"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      purchased_at_ms: t0,
      expiration_at_ms: null,
      event_timestamp_ms: t0,
      transaction_id: "tx-pass-once-1",
      original_transaction_id: "otx-pass-once-1",
    });

    await syncRevenueCatSubscriber(
      h.env,
      USER_ID,
      async () =>
        new Response(
          JSON.stringify({
            subscriber: {
              subscriptions: {},
              non_subscriptions: {
                "com.septena.tasks.sync.plus.once": [
                  {
                    id: "cadba0c81b",
                    store: "app_store",
                    is_sandbox: false,
                    purchase_date: new Date(t0).toISOString(),
                  },
                ],
              },
              entitlements: {
                plus: { product_identifier: "com.septena.tasks.sync.plus.once" },
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      t0 + 2000,
    );
    let ent = await h.getEntitlement();
    assert.equal(ent.plan, "plus");
    assert.equal(ent.entitlements.length, 1, "Restore without store_transaction_id must not create a duplicate row");
    assert.equal(ent.entitlements[0].id, "apple:otx-pass-once-1");
    assert.equal(ent.entitlements[0].expiresAt, null);

    // Part B: Reverse order — REST v1 Restore without store_transaction_id arrives BEFORE webhook
    const raceUser = `u_${"h".repeat(43)}`;
    await syncRevenueCatSubscriber(
      h.env,
      raceUser,
      async () =>
        new Response(
          JSON.stringify({
            subscriber: {
              subscriptions: {},
              non_subscriptions: {
                "com.septena.tasks.sync.plus.once": [
                  {
                    id: "rc-non-first",
                    store: "app_store",
                    is_sandbox: false,
                    purchase_date: new Date(t0).toISOString(),
                  },
                ],
              },
              entitlements: {
                plus: { product_identifier: "com.septena.tasks.sync.plus.once" },
              },
            },
          }),
          { status: 200 },
        ),
      t0 + 1000,
    );
    let raceEnt = await h.getEntitlement(raceUser);
    assert.equal(raceEnt.plan, "plus");
    assert.equal(raceEnt.entitlements[0].id, "rcnon:apple:rc-non-first");
    assert.equal(raceEnt.entitlements[0].expiresAt, null);

    await h.postWebhook({
      id: "evt-pass-once-late",
      type: "NON_RENEWING_PURCHASE",
      period_type: "NON_RENEWING",
      app_user_id: raceUser,
      product_id: "com.septena.tasks.sync.plus.once",
      entitlement_ids: ["plus"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      purchased_at_ms: t0 + 2000,
      expiration_at_ms: null,
      event_timestamp_ms: t0 + 2000,
      transaction_id: "otx-pass-once-late",
      original_transaction_id: "otx-pass-once-late",
    });
    raceEnt = await h.getEntitlement(raceUser);
    assert.equal(raceEnt.entitlements.length, 1, "Canonical webhook replaces provisional rcnon row");
    assert.equal(raceEnt.entitlements[0].id, "apple:otx-pass-once-late");
    assert.equal(raceEnt.entitlements[0].expiresAt, null);

    // Part C: Repeated REST v1 Restore stays idempotent
    await syncRevenueCatSubscriber(
      h.env,
      USER_ID,
      async () =>
        new Response(
          JSON.stringify({
            subscriber: {
              subscriptions: {},
              non_subscriptions: {
                "com.septena.tasks.sync.plus.once": [
                  { id: "cadba0c81b", store: "app_store", is_sandbox: false, purchase_date: new Date(t0).toISOString() },
                ],
              },
            },
          }),
          { status: 200 },
        ),
      t0 + 6000,
    );
    ent = await h.getEntitlement();
    assert.equal(ent.entitlements.length, 1);
    assert.equal(ent.entitlements[0].expiresAt, null);

    // Part D: Pro Monthly on top wins, expiring Pro falls back to active one-time Plus, then refund revokes
    await h.postWebhook({
      id: "evt-pass-once-pro",
      type: "INITIAL_PURCHASE",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.pro.monthly",
      entitlement_ids: ["pro"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      purchased_at_ms: t0 + 7000,
      expiration_at_ms: t0 + 30 * 86_400_000,
      event_timestamp_ms: t0 + 7000,
      transaction_id: "tx-pass-once-pro",
      original_transaction_id: "otx-pass-once-pro",
    });
    assert.equal((await h.getEntitlement()).plan, "pro");

    await h.postWebhook({
      id: "evt-pass-once-pro-exp",
      type: "EXPIRATION",
      app_user_id: USER_ID,
      product_id: "com.septena.tasks.sync.pro.monthly",
      entitlement_ids: ["pro"],
      store: "APP_STORE",
      environment: "PRODUCTION",
      expiration_at_ms: t0 + 8000,
      event_timestamp_ms: t0 + 8000,
      transaction_id: "tx-pass-once-pro",
      original_transaction_id: "otx-pass-once-pro",
    });
    assert.equal((await h.getEntitlement()).plan, "plus");

    // Refund on raceUser's single pass via REST sync
    await syncRevenueCatSubscriber(
      h.env,
      raceUser,
      async () =>
        new Response(
          JSON.stringify({
            subscriber: {
              subscriptions: {},
              non_subscriptions: {
                "com.septena.tasks.sync.plus.once": [
                  {
                    id: "rc-non-first",
                    store: "app_store",
                    is_sandbox: false,
                    purchase_date: new Date(t0).toISOString(),
                    refunded_at: new Date(t0 + 9000).toISOString(),
                  },
                ],
              },
            },
          }),
          { status: 200 },
        ),
      t0 + 9000,
    );
    raceEnt = await h.getEntitlement(raceUser);
    assert.equal(raceEnt.active, false);
    assert.equal(raceEnt.plan, "free");
    assert.equal(raceEnt.entitlements.length, 1);
    assert.equal(raceEnt.entitlements[0].status, "revoked");
  });
});
