import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestAccountStore, createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// Lapse retention and inactive-account deletion (#263).

const { retentionAction, retentionCandidate, NO_RETENTION_STAMPS, LAPSE_AFTER_MS, INACTIVE_AFTER_MS, WARN_LEAD_MS } = await import("../src/store/retentionRules.ts");
const { sweepRetention } = await import("../src/api/retention.ts");

const DAY = 86_400_000;
const NOW = Date.UTC(2029, 0, 15);
const SIGNING_KEY = Buffer.alloc(32, 9).toString("base64");

type Summary = Parameters<typeof retentionAction>[1];
function summary(over: Partial<Summary> = {}): Summary {
  return {
    firstSeen: null, lastChangeAt: null, signedIn: true, openTasks: 1, closedTasks: 0, projects: 0, areas: 0,
    sharedProjects: 0, files: 0, fileBytes: 0, devices: [], agents: [], agentChangesWeek: 0, webhooks: 0,
    failingWebhooks: 0, entitlements: [], ...over,
  };
}
const paid = (expiresAt: number | null, status = "active") => ({
  id: "apple:1", source: "apple" as const, productId: "com.septena.tasks.sync.annual", expiresAt, status: status as "active",
  plan: "plus" as const, environment: "Production", signedAt: (expiresAt ?? NOW) - 365 * DAY,
});
const device = (lastSeen: number) => ({ client: "ios", version: "0.9.9", firstSeen: lastSeen - DAY, lastSeen });

describe("retention rules", () => {
  it("warns an inactive account 30 days ahead, then deletes after the date", () => {
    const seen = NOW - INACTIVE_AFTER_MS + WARN_LEAD_MS;
    const s = summary({ devices: [device(seen)] });
    assert.deepEqual(retentionAction(0, s, NO_RETENTION_STAMPS, NOW), { do: "warn", kind: "inactiveWarning", deleteOn: NOW + WARN_LEAD_MS });
    assert.deepEqual(retentionAction(0, s, NO_RETENTION_STAMPS, NOW - DAY), { do: "none" });
    const warned = { ...NO_RETENTION_STAMPS, inactiveWarnedAt: NOW, inactiveDeleteOn: NOW + WARN_LEAD_MS };
    assert.deepEqual(retentionAction(0, s, warned, NOW + WARN_LEAD_MS - 1), { do: "none" });
    assert.deepEqual(retentionAction(0, s, warned, NOW + WARN_LEAD_MS), { do: "deleteAccount" });
  });

  it("never deletes without a sign of life older than 24 months", () => {
    const recent = NOW - 30 * DAY;
    for (const s of [summary({ devices: [device(recent)] }), summary({ lastChangeAt: recent }), summary({ agents: [{ client: "claude", since: 0, lastUsed: recent }] })]) {
      assert.deepEqual(retentionAction(0, s, NO_RETENTION_STAMPS, NOW), { do: "none" });
    }
    // A new account with no device yet counts from its creation.
    assert.deepEqual(retentionAction(NOW - DAY, summary(), NO_RETENTION_STAMPS, NOW), { do: "none" });
  });

  it("takes the inactive warning back on activity after it, or a paid plan", () => {
    const warned = { ...NO_RETENTION_STAMPS, inactiveWarnedAt: NOW - DAY, inactiveDeleteOn: NOW };
    assert.deepEqual(retentionAction(0, summary({ devices: [device(NOW - 1)] }), warned, NOW), { do: "clear", kind: "inactive" });
    assert.deepEqual(retentionAction(0, summary({ entitlements: [paid(NOW + 100 * DAY)] }), warned, NOW), { do: "clear", kind: "inactive" });
  });

  it("never treats an account with an active paid plan as inactive", () => {
    assert.deepEqual(retentionAction(0, summary({ entitlements: [paid(null)] }), NO_RETENTION_STAMPS, NOW), { do: "none" });
  });

  it("warns, then deletes the files of a plan that ended 12 months ago", () => {
    const end = NOW - LAPSE_AFTER_MS + WARN_LEAD_MS;
    const s = summary({ devices: [device(NOW)], files: 2, fileBytes: 10, entitlements: [paid(end)] });
    assert.deepEqual(retentionAction(0, s, NO_RETENTION_STAMPS, NOW), { do: "warn", kind: "lapseWarning", deleteOn: NOW + WARN_LEAD_MS });
    const warned = { ...NO_RETENTION_STAMPS, lapseWarnedAt: NOW, lapseDeleteOn: NOW + WARN_LEAD_MS };
    assert.deepEqual(retentionAction(0, s, warned, NOW + WARN_LEAD_MS), { do: "deleteFiles", planEnd: end });
    // Done once: the same lapse never warns again.
    assert.deepEqual(retentionAction(0, s, { ...NO_RETENTION_STAMPS, lapseDoneFor: end }, NOW + 60 * DAY), { do: "none" });
  });

  it("leaves a lapse alone without files, with a trial only, or after a resubscribe", () => {
    const end = NOW - LAPSE_AFTER_MS;
    assert.deepEqual(retentionAction(0, summary({ devices: [device(NOW)], entitlements: [paid(end)] }), NO_RETENTION_STAMPS, NOW), { do: "none" });
    const trial = { ...paid(end), id: "trial", source: "trial" as const };
    assert.deepEqual(retentionAction(0, summary({ devices: [device(NOW)], fileBytes: 5, entitlements: [trial] }), NO_RETENTION_STAMPS, NOW), { do: "none" });
    const warned = { ...NO_RETENTION_STAMPS, lapseWarnedAt: NOW - DAY, lapseDeleteOn: NOW };
    const back = summary({ devices: [device(NOW)], fileBytes: 5, entitlements: [paid(end), { ...paid(NOW + 300 * DAY), id: "apple:2" }] });
    assert.deepEqual(retentionAction(0, back, warned, NOW), { do: "clear", kind: "lapse" });
  });

  it("filters candidates from the index summary", () => {
    assert.equal(retentionCandidate(0, null, NOW), false);
    assert.equal(retentionCandidate(0, summary({ devices: [device(NOW)] }), NOW), false);
    assert.equal(retentionCandidate(0, summary({ devices: [device(NOW - INACTIVE_AFTER_MS)] }), NOW), true);
    assert.equal(retentionCandidate(0, summary({ devices: [device(NOW)], fileBytes: 1, entitlements: [paid(NOW - LAPSE_AFTER_MS)] }), NOW), true);
  });
});

async function harness(mode: string) {
  const { store: accounts } = await createTestAccountStore();
  const tasks = new Map<string, Awaited<ReturnType<typeof createTestTaskStore>>["store"]>();
  const summaries = new Map<string, Summary>();
  const map = new Map<string, string>();
  const kv = { async get(k: string) { return map.get(k) ?? null; }, async put(k: string, v: string) { map.set(k, v); }, async delete(k: string) { map.delete(k); }, async list() { return { keys: [], list_complete: true }; } };
  const taskStore = async (id: string) => {
    if (!tasks.has(id)) tasks.set(id, (await createTestTaskStore()).store);
    return tasks.get(id)!;
  };
  const ns = (make: (id: string) => Promise<object>) => ({
    idFromName: (name: string) => name,
    get: (id: string) => new Proxy({}, {
      get: (_t, prop: string) => async (...args: unknown[]) => {
        if (prop === "accountSummary" && summaries.has(id)) return summaries.get(id);
        return ((await make(id)) as Record<string, (...a: unknown[]) => unknown>)[prop](...args);
      },
    }),
  });
  const objects = new Set<string>();
  const mails: { to: string; subject: string }[] = [];
  const env = {
    API_PUBLIC_URL: "https://api.septena.app", STATE: kv, TOKENS: kv, CLIENTS: kv, SESSION_SIGNING_KEY: SIGNING_KEY,
    LIFECYCLE_MAILS: "true", RETENTION: mode,
    TASK_STORE: ns(taskStore), ACCOUNT_STORE: ns(async () => accounts),
    EMAIL: { async send(m: (typeof mails)[number]) { mails.push(m); } },
    ATTACHMENTS: {
      async list({ prefix }: { prefix: string }) { return { objects: [...objects].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; },
      async delete(keys: string | string[]) { for (const k of [keys].flat()) objects.delete(k); },
    },
  } as never;
  /// An email-code account whose index and fresh summary are `s`.
  const account = async (email: string, s: Summary) => {
    const { userId } = await accounts.resolveOrCreateIdentity("email", email);
    summaries.set(userId, s);
    accounts.saveSummaries([{ userId, summary: s }], NOW);
    return userId;
  };
  return { env, accounts, taskStore, mails, objects, account, summaries };
}

describe("retention sweep", () => {
  const lapsed = () => summary({ devices: [device(NOW)], files: 1, fileBytes: 10, entitlements: [paid(NOW - LAPSE_AFTER_MS)] });

  it("does nothing when off, and only logs when dry", async () => {
    for (const mode of ["off", "dry"]) {
      const h = await harness(mode);
      const id = await h.account(`${mode}@example.com`, lapsed());
      h.objects.add(`u/${id}/att/a`);
      const steps = await sweepRetention(h.env, NOW);
      assert.equal(steps.length, mode === "dry" ? 1 : 0);
      assert.equal(h.mails.length, 0);
      assert.ok(h.objects.has(`u/${id}/att/a`));
      assert.deepEqual((await h.taskStore(id)).retentionStamps(), NO_RETENTION_STAMPS);
    }
  });

  it("warns, waits 30 days, deletes only the attached files", async () => {
    const h = await harness("on");
    const id = await h.account("lapsed@example.com", lapsed());
    h.objects.add(`u/${id}/att/a`);
    h.objects.add(`u/${id}/avatar`);
    await sweepRetention(h.env, NOW);
    assert.equal(h.mails.length, 1);
    assert.match(h.mails[0].subject, /2029-02-14/);
    assert.equal((await h.taskStore(id)).retentionStamps().lapseDeleteOn, NOW + WARN_LEAD_MS);
    await sweepRetention(h.env, NOW + DAY);
    assert.equal(h.mails.length, 1, "one warning");
    assert.ok(h.objects.has(`u/${id}/att/a`));
    await sweepRetention(h.env, NOW + WARN_LEAD_MS);
    assert.ok(!h.objects.has(`u/${id}/att/a`));
    assert.ok(h.objects.has(`u/${id}/avatar`));
    assert.equal((await h.taskStore(id)).retentionStamps().lapseDoneFor, NOW - LAPSE_AFTER_MS);
  });

  it("warns an inactive account, then deletes it after the date", async () => {
    const h = await harness("on");
    const id = await h.account("gone@example.com", summary({ devices: [device(NOW - INACTIVE_AFTER_MS)] }));
    h.objects.add(`u/${id}/att/a`);
    await sweepRetention(h.env, NOW);
    assert.equal(h.mails.length, 1);
    assert.match(h.mails[0].subject, /account will be deleted on 2029-02-14/);
    await sweepRetention(h.env, NOW + WARN_LEAD_MS);
    assert.equal(h.objects.size, 0);
    assert.equal(await h.accounts.resolveIdentity("email", "gone@example.com"), null);
  });

  it("never deletes an account it could not warn", async () => {
    const h = await harness("on");
    const { userId } = await h.accounts.resolveOrCreateIdentity("apple", "sub-1");
    const s = summary({ devices: [device(NOW - INACTIVE_AFTER_MS - 100 * DAY)] });
    h.summaries.set(userId, s);
    h.accounts.saveSummaries([{ userId, summary: s }], NOW);
    for (const t of [NOW, NOW + WARN_LEAD_MS, NOW + 90 * DAY]) await sweepRetention(h.env, t);
    assert.equal(h.mails.length, 0);
    assert.deepEqual((await h.taskStore(userId)).retentionStamps(), NO_RETENTION_STAMPS);
    assert.equal(await h.accounts.hasAccount(userId), true);
  });
});
