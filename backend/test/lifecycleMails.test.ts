import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestAccountStore, createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// The lifecycle mails of a new account (ADR 0076 decision 6, #1232).

const { resolveProviderLogin } = await import("../src/api/authLink.ts");
const { sendWelcomeMail, providerMailAddress, lifecycleMail, unsubscribePage, unsubscribeSave, sendRetentionWarning } = await import("../src/api/lifecycleMails.ts");
const { grantRow } = await import("../src/entitlement/entitlement.ts");
const { signClaims } = await import("../src/api/session.ts");
const { LIFECYCLE_MAILS, PLAN_LIMITS, PLAN_UI } = await import("../src/generated/registries.ts");
const { lifecycleMailsSection } = await import("../src/admin/page.ts");
const { Hono } = await import("hono");

const ORIGIN = "https://api.septena.app";
const DAY = 86_400_000;
const SIGNING_KEY = Buffer.alloc(32, 9).toString("base64");

async function harness(opts: { on?: string; excluded?: string } = {}) {
  const { store: accounts } = await createTestAccountStore();
  const tasks = new Map<string, Awaited<ReturnType<typeof createTestTaskStore>>["store"]>();
  const map = new Map<string, string>();
  const kv = { async get(k: string) { return map.get(k) ?? null; }, async put(k: string, v: string) { map.set(k, v); }, async delete(k: string) { map.delete(k); } };
  const ns = (make: (id: string) => Promise<object>) => ({
    idFromName: (name: string) => name,
    get: (id: string) => new Proxy({}, {
      get: (_t, prop: string) => async (...args: unknown[]) =>
        ((await make(id)) as Record<string, (...a: unknown[]) => unknown>)[prop](...args),
    }),
  });
  const taskStore = async (id: string) => {
    if (!tasks.has(id)) tasks.set(id, (await createTestTaskStore()).store);
    return tasks.get(id)!;
  };
  const mails: { to: string; subject: string; text: string; html: string; headers?: Record<string, string> }[] = [];
  const env = {
    API_PUBLIC_URL: ORIGIN, STATE: kv, TOKENS: kv, CLIENTS: kv, SESSION_SIGNING_KEY: SIGNING_KEY,
    LIFECYCLE_MAILS: opts.on ?? "true", ADMIN_EXCLUDED_ACCOUNTS: opts.excluded,
    TASK_STORE: ns(taskStore), ACCOUNT_STORE: ns(async () => accounts),
    EMAIL: { async send(m: (typeof mails)[number]) { mails.push(m); } },
  } as never;
  /// An email-code account. It is a free account: no reverse trial (ADR 0091 §4).
  const account = async (email: string) => (await accounts.resolveOrCreateIdentity("email", email)).userId;
  return { env, accounts, taskStore, mails, account };
}

describe("lifecycle mail text", () => {
  it("fills the plan limits from the registry and writes no dashes", () => {
    const free = lifecycleMail("welcome", { plan: "free" });
    assert.match(free.text, new RegExp(`last ${PLAN_LIMITS.account.memoryDays} days`));
    assert.match(free.text, PLAN_LIMITS.account.devices === 1 ? /one device/ : new RegExp(`${PLAN_LIMITS.account.devices} devices`));
    for (const plan of ["free", "paid"] as const) {
      const m = lifecycleMail("welcome", { plan });
      assert.doesNotMatch(m.text + m.subject, /[–—]|\{\w+\}|@|trial/i, plan);
    }
  });

  it("has only the welcome and the two warnings: no trial mails (ADR 0091 §4)", () => {
    assert.deepEqual(Object.keys(LIFECYCLE_MAILS.mails), ["welcome", "lapseWarning", "inactiveWarning"]);
  });

  it("gives the welcome no unsubscribe line: it is transactional", () => {
    assert.equal(LIFECYCLE_MAILS.mails.welcome.transactional, true);
    const w = lifecycleMail("welcome");
    assert.match(w.text, /septena\.app\/get/);
    assert.match(w.text, /septena\.app\/agents/);
    assert.match(w.text, /septena\.app\/help/);
    assert.doesNotMatch(w.text, /unsubscribe/);
  });
});

describe("the welcome", () => {
  it("goes once per account", async () => {
    const h = await harness();
    const id = await h.account("new@x.io");
    assert.equal(await sendWelcomeMail(h.env, id, "new@x.io"), true);
    assert.equal(await sendWelcomeMail(h.env, id, "new@x.io"), false);
    assert.equal(h.mails.length, 1);
    assert.equal(h.mails[0].to, "new@x.io");
    assert.equal(h.mails[0].subject, LIFECYCLE_MAILS.mails.welcome.subject);
    assert.equal(h.mails[0].headers, undefined, "no unsubscribe header on the welcome");
  });

  it("says what the account has (#1585); a new account is on Free with no trial", async () => {
    const h = await harness();
    const fresh = await h.account("fresh@x.io");
    await sendWelcomeMail(h.env, fresh, "fresh@x.io");
    assert.match(h.mails[0].text, /on Free/);
    assert.doesNotMatch(h.mails[0].text, /trial/i);
    const granted = await h.account("granted@x.io");
    (await h.taskStore(granted)).putEntitlement(grantRow("grant:x", "pro", null, "press"), "admin");
    await sendWelcomeMail(h.env, granted, "granted@x.io");
    assert.doesNotMatch(h.mails[1].text, /on Free/);
  });

  it("goes to no beta-code member", async () => {
    const h = await harness();
    const id = await h.account("tester@x.io");
    const code = h.accounts.createBetaCode({ code: "FIRSTWAVE", label: "x", maxUses: 9, endsAt: null })!;
    h.accounts.betaStartJoin("tester@x.io", "FIRSTWAVE");
    h.accounts.betaFinishJoin("tester@x.io", code.id, "invited", "t1");
    h.accounts.betaSetPlanLink("tester@x.io", "link-1", "hash-1");
    h.accounts.betaLinkClaimed("link-1", id);
    assert.equal(await sendWelcomeMail(h.env, id, "tester@x.io"), false);
    assert.equal(h.mails.length, 0);
  });

  it("goes nowhere with the kill switch off", async () => {
    const h = await harness({ on: "false" });
    const id = await h.account("off@x.io");
    assert.equal(await sendWelcomeMail(h.env, id, "off@x.io"), false);
    assert.equal(h.mails.length, 0);
  });

  it("counts per day for /admin, without the owner's account", async () => {
    const h = await harness();
    const a = await h.account("a@x.io");
    const owner = await h.account("owner@x.io");
    const h2 = { ...h, env: { ...(h.env as object), ADMIN_EXCLUDED_ACCOUNTS: owner } as never };
    await sendWelcomeMail(h2.env, a, "a@x.io");
    await sendWelcomeMail(h2.env, owner, "owner@x.io");
    assert.equal(h.mails.length, 2);
    const counts = h.accounts.lifecycleCounts("2000-01-01");
    assert.deepEqual(counts.map((c) => [c.kind, c.n]), [["welcome", 1]]);
    assert.match(lifecycleMailsSection(counts), /<td>1<\/td>/);
    assert.doesNotMatch(lifecycleMailsSection(counts), /@/);
  });
});

describe("provider sign-in (ADR 0043 amendment, 2026-12-09)", () => {
  it("keeps only a verified address; Apple's always counts", () => {
    assert.equal(providerMailAddress("google", " A@X.io ", true), "a@x.io");
    assert.equal(providerMailAddress("google", "a@x.io", false), null);
    assert.equal(providerMailAddress("microsoft", "a@x.io", undefined), null);
    assert.equal(providerMailAddress("apple", "r1@privaterelay.appleid.com", false), "r1@privaterelay.appleid.com");
    assert.equal(providerMailAddress("apple", undefined, true), null);
  });

  it("welcomes a new Google account once and keeps its address", async () => {
    const h = await harness();
    const first = await resolveProviderLogin(h.env, { provider: "google", subject: "g-1", email: "G@x.io", emailVerified: true });
    assert.equal(first.outcome, "signed_in");
    const userId = (first as { userId: string }).userId;
    assert.equal(h.mails.length, 1);
    assert.equal(h.mails[0].to, "g@x.io");
    assert.equal(h.mails[0].subject, LIFECYCLE_MAILS.mails.welcome.subject);
    assert.equal((await h.taskStore(userId)).mailAddress(), "g@x.io");
    assert.deepEqual((await h.taskStore(userId)).entitlements(), [], "a new account gets no reverse trial (ADR 0091 §4)");
    await resolveProviderLogin(h.env, { provider: "google", subject: "g-1", email: "g@x.io", emailVerified: true });
    assert.equal(h.mails.length, 1, "the welcome goes once");
  });

  it("welcomes a new Apple account at its relay address", async () => {
    const h = await harness();
    await resolveProviderLogin(h.env, { provider: "apple", subject: "a-1", email: "r1@privaterelay.appleid.com", emailVerified: false });
    assert.deepEqual(h.mails.map((m) => m.to), ["r1@privaterelay.appleid.com"]);
  });

  it("keeps and sends nothing for an unverified address", async () => {
    const h = await harness();
    const login = await resolveProviderLogin(h.env, { provider: "microsoft", subject: "m-1", email: "m@x.io", emailVerified: false });
    assert.equal(h.mails.length, 0);
    assert.equal((await h.taskStore((login as { userId: string }).userId)).mailAddress(), null);
  });

  it("an older account keeps its address at the next sign-in and gets no welcome", async () => {
    const h = await harness();
    const userId = (await h.accounts.resolveOrCreateIdentity("apple", "a-old", "u_" + "b".repeat(43))).userId;
    await resolveProviderLogin(h.env, { provider: "apple", subject: "a-old", preferredUserId: "u_" + "b".repeat(43), email: "old@x.io", emailVerified: true });
    assert.equal(h.mails.length, 0, "no welcome for an older account");
    assert.equal((await h.taskStore(userId)).mailAddress(), "old@x.io");
  });

  it("goes with the account", async () => {
    const h = await harness();
    const login = await resolveProviderLogin(h.env, { provider: "google", subject: "g-del", email: "del@x.io", emailVerified: true });
    const store = await h.taskStore((login as { userId: string }).userId);
    assert.equal(store.mailAddress(), "del@x.io");
    await store.deleteAccount();
    assert.equal(store.mailAddress(), null);
  });
});

describe("the one-line unsubscribe", () => {
  it("shows a button on GET and stores the opt-out on POST, for links in older mails", async () => {
    const h = await harness();
    const now = Date.now();
    const id = await h.account("bye@x.io");
    const token = await signClaims(h.env, "lm1", { sub: id, exp: Math.floor(now / 1000) + 86_400 });
    const url = `${ORIGIN}/mail/unsubscribe/${token}`;
    const app = new Hono();
    app.get("/mail/unsubscribe/:token", unsubscribePage as never);
    app.post("/mail/unsubscribe/:token", unsubscribeSave as never);

    const page = await app.fetch(new Request(url), h.env);
    assert.equal(page.status, 200);
    assert.match(await page.text(), new RegExp(LIFECYCLE_MAILS.unsubscribe.askButton));
    assert.equal((await h.taskStore(id)).lifecycleState().stamps.optOut, null, "GET changes nothing");

    const done = await app.fetch(new Request(url, { method: "POST", body: "List-Unsubscribe=One-Click", headers: { "Content-Type": "application/x-www-form-urlencoded" } }), h.env);
    assert.equal(done.status, 200);
    assert.notEqual((await h.taskStore(id)).lifecycleState().stamps.optOut, null);

    assert.deepEqual(h.accounts.lifecycleCounts("2000-01-01").map((c) => c.kind), ["unsubscribed"]);

    const bad = await app.fetch(new Request(`${ORIGIN}/mail/unsubscribe/lm1.forged.sig`), h.env);
    assert.equal(bad.status, 404);
  });
});

describe("the warnings before a deletion (#734)", () => {
  const deleteOn = Date.UTC(2027, 0, 5, 12);

  it("renders both mails with the date in ISO 8601 and no unsubscribe line", () => {
    for (const kind of ["lapseWarning", "inactiveWarning"] as const) {
      const m = lifecycleMail(kind, { deleteOn });
      assert.match(m.subject, /2027-01-05/, kind);
      assert.match(m.text, /2027-01-05/, kind);
      assert.doesNotMatch(m.text + m.subject, /[–—]|\{\w+\}|@|unsubscribe/, kind);
      assert.throws(() => lifecycleMail(kind), /needs a date/);
    }
    assert.equal(lifecycleMail("lapseWarning", { deleteOn }).text.includes(PLAN_UI.checkout.notice), !PLAN_UI.checkout.open);
  });

  it("sends each kind to the account's address, also after an unsubscribe", async () => {
    const h = await harness();
    const id = await h.account("quiet@x.io");
    (await h.taskStore(id)).optOutOfLifecycleMails(Date.now());
    assert.equal(await sendRetentionWarning(h.env, id, "lapseWarning", deleteOn), "sent");
    assert.equal(await sendRetentionWarning(h.env, id, "inactiveWarning", deleteOn), "sent");
    assert.deepEqual(h.mails.map((m) => m.to), ["quiet@x.io", "quiet@x.io"]);
    assert.equal(h.mails[0].headers, undefined);
  });

  it("says no address, or failed, and never throws", async () => {
    const h = await harness();
    const apple = (await h.accounts.resolveOrCreateIdentity("apple", "a-none", "u_" + "c".repeat(43))).userId;
    assert.equal(await sendRetentionWarning(h.env, apple, "inactiveWarning", deleteOn), "no_address");

    const id = await h.account("fail@x.io");
    const broken = { ...(h.env as object), EMAIL: { async send() { throw new Error("down"); } } } as never;
    assert.equal(await sendRetentionWarning(broken, id, "lapseWarning", deleteOn), "failed");
    assert.equal(await sendRetentionWarning(h.env, id, "lapseWarning", Number.NaN), "failed");
    const off = await harness({ on: "false" });
    assert.equal(await sendRetentionWarning(off.env, id, "lapseWarning", deleteOn), "failed");
    assert.equal(h.mails.length, 0);
  });
});
