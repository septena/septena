import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestAccountStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// The funnel past the click (ADR 0076 decision 7, #1234).

const { SIGNUP_REF_RE, zSignupRef, funnelUpdate, funnelByRef, FUNNEL_ALL } = await import("../src/store/funnel.ts");
const { zEmailVerifyBody } = await import("../src/api/emailSignIn.ts");
const { zOidcRedeemBody } = await import("../src/api/oidc.ts");
const { signupsBySourceSection } = await import("../src/admin/page.ts");

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 1, 10);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type Summary = Parameters<typeof funnelUpdate>[1];
function summary(o: { agents?: number[]; devices?: number[]; trialEnds?: number; lastSeen?: number; paid?: { source?: string; environment?: string | null; signedAt: number }[] } = {}): Summary {
  return {
    firstSeen: T0, lastChangeAt: null, signedIn: true, openTasks: 0, closedTasks: 0, projects: 0, areas: 0, sharedProjects: 0,
    files: 0, fileBytes: 0,
    devices: (o.devices ?? []).map((t) => ({ client: "septask-ios", version: null, firstSeen: t, lastSeen: o.lastSeen ?? t })),
    agents: (o.agents ?? []).map((t) => ({ client: "claude", since: t, lastUsed: o.lastSeen ?? t })),
    agentChangesWeek: 0, webhooks: 0, failingWebhooks: 0,
    entitlements: [
      ...(o.trialEnds === undefined ? [] : [{ id: "trial", source: "trial", productId: null, expiresAt: o.trialEnds, status: "active", plan: "pro", environment: null, signedAt: T0 }]),
      ...(o.paid ?? []).map((p, i) => ({ id: `paid${i}`, source: p.source ?? "apple", productId: "plus", expiresAt: T0 + 400 * DAY, status: "active", plan: "plus", environment: p.environment === undefined ? "Production" : p.environment, signedAt: p.signedAt })),
    ],
  } as never;
}

describe("signup ref validation", () => {
  it("takes the site's page:placement refs", () => {
    for (const ref of ["home:hero", "get:redirect", "pricing/plus:cta_2", "a"]) assert.ok(SIGNUP_REF_RE.test(ref), ref);
  });
  it("refuses anything else", () => {
    for (const ref of ["", "Home:Hero", "home hero", "home:<b>", "x".repeat(65), "home:hero?x=1", "é"]) {
      assert.equal(zSignupRef.safeParse(ref).success, false, ref);
    }
  });
  it("is optional on the create calls and checked there", () => {
    const base = { email: "a@example.com", code: "123456" };
    assert.ok(zEmailVerifyBody.safeParse(base).success);
    assert.equal(zEmailVerifyBody.parse({ ...base, ref: "home:hero" }).ref, "home:hero");
    assert.equal(zEmailVerifyBody.safeParse({ ...base, ref: "Bad Ref" }).success, false);
    const code = "c".repeat(32);
    assert.equal(zOidcRedeemBody.parse({ code, ref: "get:redirect" }).ref, "get:redirect");
    assert.equal(zOidcRedeemBody.safeParse({ code, ref: "x".repeat(65) }).success, false);
  });
});

describe("funnel steps", () => {
  it("counts each step once, on the day it happened", () => {
    const fresh = { createdAt: T0, bits: 0 };
    const a = funnelUpdate(fresh, summary({ devices: [T0] }), T0 + 3_600_000, true);
    assert.deepEqual(a.counts, [{ day: day(T0), step: "created" }]);
    const b = funnelUpdate({ createdAt: T0, bits: a.bits }, summary({ devices: [T0, T0 + DAY], agents: [T0 + 2 * DAY] }), T0 + 3 * DAY, true);
    assert.deepEqual(b.counts, [{ day: day(T0 + 2 * DAY), step: "agent" }, { day: day(T0 + DAY), step: "secondDevice" }]);
    const again = funnelUpdate({ createdAt: T0, bits: b.bits }, summary({ devices: [T0, T0 + DAY], agents: [T0 + 2 * DAY] }), T0 + 4 * DAY, true);
    assert.deepEqual(again.counts, []);
  });

  it("counts the trial end and day 7 only when the account was seen a week in", () => {
    const s = summary({ devices: [T0], trialEnds: T0 + 14 * DAY, lastSeen: T0 + 13 * DAY });
    const before = funnelUpdate({ createdAt: T0, bits: 1 }, s, T0 + 8 * DAY, true);
    assert.deepEqual(before.counts, [{ day: day(T0 + 7 * DAY), step: "activeDay7" }]);
    const after = funnelUpdate({ createdAt: T0, bits: before.bits }, s, T0 + 15 * DAY, true);
    assert.deepEqual(after.counts, [{ day: day(T0 + 14 * DAY), step: "trialEnded" }]);
    const gone = funnelUpdate({ createdAt: T0, bits: 1 }, summary({ devices: [T0], lastSeen: T0 + DAY }), T0 + 8 * DAY, true);
    assert.deepEqual(gone.counts, []);
    assert.ok(gone.bits & 16, "day 7 is decided, not counted again later");
  });

  it("counts an upgrade once, on the day of the first production purchase", () => {
    const buy = T0 + 2 * DAY;
    const s = summary({ devices: [T0], paid: [{ signedAt: buy + DAY }, { signedAt: buy }] });
    const a = funnelUpdate({ createdAt: T0, bits: 1 }, s, T0 + 3 * DAY, true);
    assert.deepEqual(a.counts, [{ day: day(buy), step: "paid" }]);
    assert.ok(a.bits & 32);
    assert.deepEqual(funnelUpdate({ createdAt: T0, bits: a.bits }, s, T0 + 4 * DAY, true).counts, [], "the bit stops a second count");
  });

  it("does not count sandbox purchases, admin grants or trials as an upgrade", () => {
    const sandbox = summary({ devices: [T0], paid: [{ environment: "Sandbox", signedAt: T0 + DAY }] });
    const grant = summary({ devices: [T0], paid: [{ source: "grant", environment: null, signedAt: T0 + DAY }] });
    const trial = summary({ devices: [T0], trialEnds: T0 + 14 * DAY });
    for (const s of [sandbox, grant, trial]) {
      const r = funnelUpdate({ createdAt: T0, bits: 1 }, s, T0 + 3 * DAY, true);
      assert.deepEqual(r.counts, []);
      assert.equal(r.bits & 32, 0);
    }
  });

  it("gives old rows and excluded accounts their bits without a count", () => {
    const s = summary({ devices: [T0, T0 + 1], agents: [T0] });
    const old = funnelUpdate({ createdAt: T0, bits: null }, s, T0 + DAY, true);
    assert.deepEqual(old.counts, []);
    assert.equal(old.bits, 1 | 2 | 4);
    const late = funnelUpdate({ createdAt: T0, bits: 0 }, s, T0 + 30 * DAY, true);
    assert.deepEqual(late.counts, []);
    assert.equal(late.bits, FUNNEL_ALL & ~8 & ~32, "no trial row and no purchase, so neither bit");
    assert.deepEqual(funnelUpdate({ createdAt: T0, bits: 0 }, s, T0 + 1, false).counts, []);
  });

  it("sums per ref", () => {
    const rows = [
      { day: "2026-12-01", ref: "home:hero", step: "created", n: 2 },
      { day: "2026-12-02", ref: "home:hero", step: "created", n: 1 },
      { day: "2026-12-02", ref: "home:hero", step: "agent", n: 1 },
      { day: "2026-12-02", ref: "", step: "created", n: 1 },
    ];
    const by = funnelByRef(rows);
    assert.deepEqual(by.map((r) => [r.ref, r.counts.created, r.counts.agent]), [["home:hero", 3, 1], ["", 1, 0]]);
    const html = signupsBySourceSection(rows);
    assert.match(html, /<code>home:hero<\/code>/);
    assert.match(html, /direct \/ app/);
  });
});

describe("AccountStore funnel", () => {
  it("keeps the first ref and counts the sweep's steps per ref", async () => {
    const { store } = await createTestAccountStore();
    const { userId: a } = await store.resolveOrCreateIdentity("email", "a@example.com", undefined, T0);
    const { userId: b } = await store.resolveOrCreateIdentity("email", "b@example.com", undefined, T0);
    const { userId: owner } = await store.resolveOrCreateIdentity("email", "owner@example.com", undefined, T0);
    assert.equal(store.setSignupRef(a, "home:hero"), true);
    assert.equal(store.setSignupRef(a, "get:redirect"), false, "first value wins");
    assert.equal(store.setSignupRef(b, "Bad Ref"), false);
    store.setSignupRef(owner, "home:hero");

    const s = summary({ devices: [T0, T0 + 3_600_000], agents: [T0 + 1_800_000] });
    store.saveSummaries([{ userId: a, summary: s }, { userId: b, summary: summary({ devices: [T0] }) }, { userId: owner, summary: s }], T0 + 2 * 3_600_000, [owner]);
    store.saveSummaries([{ userId: a, summary: s }], T0 + 3 * 3_600_000, [owner]);

    const counts = store.funnelCounts("2026-11-01");
    assert.deepEqual(
      counts.map((c) => `${c.ref || "-"} ${c.step} ${c.n}`).sort(),
      ["- created 1", "home:hero agent 1", "home:hero created 1", "home:hero secondDevice 1"],
    );
  });

  it("does not count accounts from before the funnel", async () => {
    const { store } = await createTestAccountStore();
    store.seedAccounts(["u_" + "x".repeat(30)], T0);
    store.saveSummaries([{ userId: "u_" + "x".repeat(30), summary: summary({ devices: [T0, T0 + 1] }) }], T0 + 1000);
    assert.deepEqual(store.funnelCounts("2026-01-01"), []);
  });
});
