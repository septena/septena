import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestAccountStore, createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// The lifecycle mails of a new account (ADR 0076 decision 6, #1232).

const { resolveProviderLogin } = await import("../src/api/authLink.ts");
const { sendWelcomeMail, providerMailAddress, sweepLifecycleMails, moveTrialForTest, trialMailDue, lifecycleMail, unsubscribeUrl, unsubscribePage, unsubscribeSave, sendRetentionWarning } = await import("../src/api/lifecycleMails.ts");
const { trialRow, grantRow } = await import("../src/entitlement/entitlement.ts");
const { LIFECYCLE_MAILS, PLAN_LIMITS, PLAN_UI } = await import("../src/generated/registries.ts");
const { lifecycleMailsSection } = await import("../src/admin/page.ts");
const { Hono } = await import("hono");
const { api } = await import("../src/api/routes.ts");

const ORIGIN = "https://api.septena.app";
const DAY = 86_400_000;
const HOUR = 3_600_000;
const NO_STAMPS = { welcome: null, trialEnding: null, trialEnded: null, optOut: null };
const SIGNING_KEY = Buffer.alloc(32, 9).toString("base64");

async function harness(opts: { on?: string; excluded?: string; adminToken?: string } = {}) {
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
    LIFECYCLE_MAILS: opts.on ?? "true", ADMIN_EXCLUDED_ACCOUNTS: opts.excluded, ADMIN_TOKEN: opts.adminToken,
    TASK_STORE: ns(taskStore), ACCOUNT_STORE: ns(async () => accounts),
    EMAIL: { async send(m: (typeof mails)[number]) { mails.push(m); } },
  } as never;
  /// An email-code account whose trial started at `startedAt`.
  const account = async (email: string, startedAt: number) => {
    const { userId } = await accounts.resolveOrCreateIdentity("email", email);
    (await taskStore(userId)).startTrialOnce(trialRow(startedAt));
    return userId;
  };
  return { env, accounts, taskStore, mails, account };
}

describe("lifecycle mail text", () => {
  it("fills the plan limits from the registry and writes no dashes", () => {
    const ending = lifecycleMail("trialEnding", { trialEndsAt: Date.UTC(2026, 11, 18), unsubscribeUrl: `${ORIGIN}/mail/unsubscribe/x` });
    assert.match(ending.text, new RegExp(`${PLAN_LIMITS.account.memoryDays} days of memory`));
    assert.match(ending.text, PLAN_LIMITS.account.devices === 1 ? /one device/ : new RegExp(`${PLAN_LIMITS.account.devices} devices`));
    assert.match(ending.text, /18 December/);
    assert.match(ending.text, /unsubscribe \(https:\/\/api\.septena\.app\/mail\/unsubscribe\/x\)/);
    for (const kind of ["welcome", "trialEnding", "trialEnded"] as const) {
      const m = lifecycleMail(kind, { trialEndsAt: Date.now(), unsubscribeUrl: "https://x" });
      assert.doesNotMatch(m.text + m.subject, /[–—]|\{\w+\}|@/, kind);
    }
  });

  it("puts the checkout notice in the day-14 mail while checkout is closed", () => {
    const ended = lifecycleMail("trialEnded", { unsubscribeUrl: "https://x" });
    assert.equal(ended.text.includes(PLAN_UI.checkout.notice), !PLAN_UI.checkout.open);
    assert.match(ended.text, /septena\.app\/pricing/);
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

describe("trialMailDue", () => {
  const now = Date.UTC(2026, 11, 20, 12);
  const trialEndingAt = (end: number) => [{ ...trialRow(end - 14 * DAY), updatedAt: 0 }];

  it("picks the day-11 mail from three days before the end, and the day-14 mail after it", () => {
    assert.deepEqual(trialMailDue(trialEndingAt(now + 4 * DAY), NO_STAMPS, now).kind, null);
    assert.equal(trialMailDue(trialEndingAt(now + 4 * DAY), NO_STAMPS, now).stage, 0);
    assert.equal(trialMailDue(trialEndingAt(now + 2 * DAY), NO_STAMPS, now).kind, "trialEnding");
    assert.equal(trialMailDue(trialEndingAt(now - HOUR), NO_STAMPS, now).kind, "trialEnded");
    assert.equal(trialMailDue(trialEndingAt(now - 4 * DAY), NO_STAMPS, now).kind, null, "too late for the day-14 mail");
  });

  it("follows a moved trialEndsAt and skips a stamped mail", () => {
    const moved = trialEndingAt(now - HOUR);
    assert.equal(trialMailDue(moved, { ...NO_STAMPS, trialEnded: now - 1 }, now).kind, null);
    assert.equal(trialMailDue(moved, { ...NO_STAMPS, trialEnding: null }, now).kind, "trialEnded", "a missed day-11 mail is not sent late");
  });

  it("sends nothing to an account with another active plan or an opt-out", () => {
    const rows = [...trialEndingAt(now + DAY), { ...grantRow("grant:x", "pro", null, "beta", now), updatedAt: 0 }];
    assert.deepEqual(trialMailDue(rows, NO_STAMPS, now), { kind: null, stage: 2, trialEndsAt: now + DAY });
    assert.equal(trialMailDue(trialEndingAt(now + DAY), { ...NO_STAMPS, optOut: 1 }, now).kind, null);
  });
});

describe("the welcome", () => {
  it("goes once per account", async () => {
    const h = await harness();
    const id = await h.account("new@x.io", Date.now());
    assert.equal(await sendWelcomeMail(h.env, id, "new@x.io"), true);
    assert.equal(await sendWelcomeMail(h.env, id, "new@x.io"), false);
    assert.equal(h.mails.length, 1);
    assert.equal(h.mails[0].to, "new@x.io");
    assert.equal(h.mails[0].subject, LIFECYCLE_MAILS.mails.welcome.subject);
    assert.equal(h.mails[0].headers, undefined, "no unsubscribe header on the welcome");
  });

  it("says what the account has: the trial line only with a trial (#1585)", async () => {
    const h = await harness();
    const trial = await h.account("trial@x.io", Date.now());
    await sendWelcomeMail(h.env, trial, "trial@x.io");
    assert.match(h.mails[0].text, /Pro for the next 14 days/);
    // A re-made account whose trial was used: no trial row, so Free.
    const { userId: remade } = await h.accounts.resolveOrCreateIdentity("email", "remade@x.io");
    await sendWelcomeMail(h.env, remade, "remade@x.io");
    assert.doesNotMatch(h.mails[1].text, /Pro|trial/);
    assert.match(h.mails[1].text, /on Free/);
    // An expired trial is Free too.
    const expired = await h.account("old@x.io", Date.now() - 30 * DAY);
    await sendWelcomeMail(h.env, expired, "old@x.io");
    assert.doesNotMatch(h.mails[2].text, /Pro for the next/);
    assert.match(h.mails[2].text, /on Free/);
  });

  it("goes to no beta-code member", async () => {
    const h = await harness();
    const id = await h.account("tester@x.io", Date.now());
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
    const id = await h.account("off@x.io", Date.now());
    assert.equal(await sendWelcomeMail(h.env, id, "off@x.io"), false);
    assert.equal(h.mails.length, 0);
  });

  it("counts per day for /admin, without the owner's account", async () => {
    const h = await harness();
    const a = await h.account("a@x.io", Date.now());
    const owner = await h.account("owner@x.io", Date.now());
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

  it("an older account keeps its address at the next sign-in and gets the trial mails, no welcome", async () => {
    const h = await harness();
    const now = Date.now();
    const userId = (await h.accounts.resolveOrCreateIdentity("apple", "a-old", "u_" + "b".repeat(43))).userId;
    (await h.taskStore(userId)).startTrialOnce(trialRow(now - 12 * DAY));
    h.accounts.scheduleLifecycle(userId, now + 2 * DAY, now);

    await resolveProviderLogin(h.env, { provider: "apple", subject: "a-old", preferredUserId: "u_" + "b".repeat(43), email: "old@x.io", emailVerified: true });
    assert.equal(h.mails.length, 0, "no welcome for an older account");
    assert.equal(await sweepLifecycleMails(h.env, now), 1);
    assert.equal(h.mails[0].to, "old@x.io");
    assert.equal(h.mails[0].subject, LIFECYCLE_MAILS.mails.trialEnding.subject);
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

describe("the trial mails on the hourly cron", () => {
  it("sends day 11 and day 14 once each as trialEndsAt moves back", async () => {
    const h = await harness();
    const now = Date.now();
    const id = await h.account("trial@x.io", now - 12 * DAY);
    h.accounts.scheduleLifecycle(id, now + 2 * DAY, now);
    assert.equal(await sweepLifecycleMails(h.env, now), 1);
    assert.equal(h.mails[0].subject, LIFECYCLE_MAILS.mails.trialEnding.subject);
    assert.match(String(h.mails[0].headers?.["List-Unsubscribe"]), /^<https:\/\/api\.septena\.app\/mail\/unsubscribe\/lm1\./);
    assert.equal(await sweepLifecycleMails(h.env, now + HOUR), 0, "once only");

    // The test account's trial is moved back past its end.
    (await h.taskStore(id)).putEntitlement({ ...trialRow(now - 14 * DAY - HOUR) }, "admin");
    h.accounts.scheduleLifecycle(id, now - HOUR, now);
    assert.equal(await sweepLifecycleMails(h.env, now), 1);
    assert.equal(h.mails[1].subject, LIFECYCLE_MAILS.mails.trialEnded.subject);
    assert.equal(await sweepLifecycleMails(h.env, now + HOUR), 0, "once only");
    assert.equal(h.accounts.lifecycleStage(id)?.stage, 2);
  });

  it("finds a moved trialEndsAt through the account summary sweep", async () => {
    const h = await harness();
    const now = Date.now();
    const id = await h.account("summary@x.io", now - 12 * DAY);
    const summary = (await h.taskStore(id)).accountSummary(now);
    h.accounts.saveSummaries([{ userId: id, summary }], now);
    assert.equal(h.accounts.lifecycleStage(id)?.stage, 0);
    assert.equal(await sweepLifecycleMails(h.env, now), 1);
  });

  it("skips accounts whose trial ended long ago, beta members and accounts with no address", async () => {
    const h = await harness();
    const now = Date.now();
    const old = await h.account("old@x.io", now - 60 * DAY);
    h.accounts.scheduleLifecycle(old, now - 46 * DAY, now);
    assert.equal(h.accounts.lifecycleStage(old)?.stage, 2);

    const tester = await h.account("tester@x.io", now - 12 * DAY);
    const code = h.accounts.createBetaCode({ code: "FIRSTWAVE", label: "x", maxUses: 9, endsAt: null })!;
    h.accounts.betaStartJoin("tester@x.io", "FIRSTWAVE");
    h.accounts.betaFinishJoin("tester@x.io", code.id, "invited", "t1");
    h.accounts.betaSetPlanLink("tester@x.io", "link-1", "hash-1");
    h.accounts.betaLinkClaimed("link-1", tester);
    h.accounts.scheduleLifecycle(tester, now + 2 * DAY, now);

    const apple = (await h.accounts.resolveOrCreateIdentity("apple", "sub-1", "u_" + "a".repeat(43))).userId;
    (await h.taskStore(apple)).startTrialOnce(trialRow(now - 12 * DAY));
    h.accounts.scheduleLifecycle(apple, now + 2 * DAY, now);

    assert.equal(await sweepLifecycleMails(h.env, now), 0);
    assert.equal(h.mails.length, 0);
  });

  it("an account deleted before day 11 gets nothing", async () => {
    const h = await harness();
    const now = Date.now();
    const id = await h.account("gone@x.io", now - 12 * DAY);
    h.accounts.scheduleLifecycle(id, now + 2 * DAY, now);
    h.accounts.deleteIdentitiesForUser(id);
    assert.equal(h.accounts.lifecycleStage(id), null);
    assert.equal(await sweepLifecycleMails(h.env, now), 0);
  });
});

describe("the one-line unsubscribe", () => {
  it("shows a button on GET, stores the opt-out on POST, and stops the trial mails", async () => {
    const h = await harness();
    const now = Date.now();
    const id = await h.account("bye@x.io", now - 12 * DAY);
    const url = await unsubscribeUrl(h.env, id, now);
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

    h.accounts.scheduleLifecycle(id, now + 2 * DAY, now);
    assert.equal(await sweepLifecycleMails(h.env, now), 0);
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
    const id = await h.account("quiet@x.io", Date.now() - 400 * DAY);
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

    const id = await h.account("fail@x.io", Date.now());
    const broken = { ...(h.env as object), EMAIL: { async send() { throw new Error("down"); } } } as never;
    assert.equal(await sendRetentionWarning(broken, id, "lapseWarning", deleteOn), "failed");
    assert.equal(await sendRetentionWarning(h.env, id, "lapseWarning", Number.NaN), "failed");
    const off = await harness({ on: "false" });
    assert.equal(await sendRetentionWarning(off.env, id, "lapseWarning", deleteOn), "failed");
    assert.equal(h.mails.length, 0);
  });
});

describe("the admin test hook (#1570)", () => {
  const TOKEN = "test-admin-token-0123456789abcdef";
  const call = (env: unknown, userId: string, body: unknown, token: string | null = TOKEN) =>
    api.fetch(new Request(`${ORIGIN}/admin/lifecycle/${userId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { "X-Admin-Token": token } : {}) },
      body: JSON.stringify(body),
    }), env as never);

  it("moves the trial end, then sends day 11 and day 14 on run, once each", async () => {
    const h = await harness({ adminToken: TOKEN });
    const now = Date.now();
    const id = await h.account("walkthrough@x.io", now - DAY);

    const ending = await moveTrialForTest(h.env, id, { trialEndsAt: now + 2 * DAY, run: true }, now);
    assert.deepEqual(ending, { ok: true, trialEndsAt: now + 2 * DAY, stage: 1, ran: true, mailsOn: true, sent: "trialEnding" });
    assert.equal(h.mails[0].subject, LIFECYCLE_MAILS.mails.trialEnding.subject);
    const trial = (await h.taskStore(id)).entitlements().find((r) => r.source === "trial")!;
    assert.equal(trial.expiresAt, now + 2 * DAY);

    const ended = await moveTrialForTest(h.env, id, { trialEndsAt: now - HOUR, run: true }, now);
    assert.equal(ended.ok && ended.sent, "trialEnded");
    assert.equal(h.mails[1].subject, LIFECYCLE_MAILS.mails.trialEnded.subject);

    const again = await moveTrialForTest(h.env, id, { trialEndsAt: now - HOUR, run: true }, now);
    assert.equal(again.ok && again.sent, null, "the stamps keep each mail to once");
    assert.equal(h.mails.length, 2);
  });

  it("moves without sending when run is off, and the hourly sweep picks it up", async () => {
    const h = await harness();
    const now = Date.now();
    const id = await h.account("later@x.io", now - DAY);
    const moved = await moveTrialForTest(h.env, id, { trialEndsAt: now + 2 * DAY, run: false }, now);
    assert.equal(moved.ok && moved.stage, 0);
    assert.equal(h.mails.length, 0);
    assert.equal(await sweepLifecycleMails(h.env, now), 1);
  });

  it("refuses the owner account, a store purchase, an unknown account and one with no trial", async () => {
    const h = await harness();
    const now = Date.now();
    const owner = await h.account("owner@x.io", now - DAY);
    const ownerEnv = { ...(h.env as object), ADMIN_EXCLUDED_ACCOUNTS: owner } as never;
    assert.deepEqual(await moveTrialForTest(ownerEnv, owner, { trialEndsAt: now, run: true }, now), { ok: false, error: "owner_account" });

    const paid = await h.account("paid@x.io", now - DAY);
    (await h.taskStore(paid)).putEntitlement({
      id: "apple:1", source: "apple", productId: "p", expiresAt: now - DAY, originalTransactionId: "1",
      status: "expired", plan: "plus", environment: "Production", note: null, signedAt: now,
    }, "webhook");
    assert.deepEqual(await moveTrialForTest(h.env, paid, { trialEndsAt: now, run: true }, now), { ok: false, error: "store_purchase" });

    assert.deepEqual(await moveTrialForTest(h.env, "u_" + "z".repeat(43), { run: true }, now), { ok: false, error: "not_found" });

    const { userId: bare } = await h.accounts.resolveOrCreateIdentity("email", "bare@x.io");
    assert.deepEqual(await moveTrialForTest(h.env, bare, { run: true }, now), { ok: false, error: "no_trial" });
    assert.equal(h.mails.length, 0);
  });

  it("answers only the admin token, and checks the body", async () => {
    const h = await harness({ adminToken: TOKEN });
    const now = Date.now();
    const id = await h.account("route@x.io", now - DAY);
    const at = new Date(now + 2 * DAY).toISOString();

    assert.equal((await call(h.env, id, { trial_ends_at: at, run: true }, null)).status, 403);
    assert.equal((await call(h.env, id, { trial_ends_at: at, run: true }, "wrong")).status, 403);
    const off = await harness();
    assert.equal((await call(off.env, id, { run: true })).status, 404, "no ADMIN_TOKEN: no route");
    assert.equal((await call(h.env, id, {})).status, 400, "nothing to do");
    assert.equal((await call(h.env, id, { trial_ends_at: new Date(now + 90 * DAY).toISOString() })).status, 400, "outside the window");
    assert.equal((await call(h.env, "u_bad", { run: true })).status, 400);
    assert.equal(h.mails.length, 0);

    const res = await call(h.env, id, { trial_ends_at: at, run: true });
    assert.equal(res.status, 200);
    const body = await res.json() as { sent: string; trial_ends_at: string; ran: boolean };
    assert.equal(body.sent, "trialEnding");
    assert.equal(body.ran, true);
    assert.equal(Date.parse(body.trial_ends_at), Date.parse(at));
  });
});
