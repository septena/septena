import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// Admin "Closing the loop" (ADR 0058 amendment): closers, the loop series,
// the device and agent totals, and the one exclusion filter.

const { closersSeries, connectedTotals, isCloser, isRegular, lastDays, loopSeries, loopSnapshot, regularsSeries } = await import("../src/admin/metrics.ts");
const { atMemoryEdge, excludedAccountIds, pastFreeDevices, splitAccounts } = await import("../src/admin/accounts.ts");
const { renderAdmin } = await import("../src/admin/page.ts");
const { STORE_REVIEWER_ACCOUNT_ID } = await import("../src/api/storeReviewer.ts");

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 4, 12);
const userId = (n: number) => `u_${String(n).repeat(43)}`;
const day = (back: number) => new Date(NOW - back * DAY).toISOString().slice(0, 10);
const loop = (back: number, over: Record<string, number>) => ({ day: day(back), done: 0, doneAgent: 0, created: 0, createdAgent: 0, ...over });

const summary = (over: Record<string, unknown> = {}) => ({
  firstSeen: null, lastChangeAt: null, signedIn: true, openTasks: 1, closedTasks: 0, projects: 0, areas: 0, sharedProjects: 0,
  files: 0, fileBytes: 0, devices: [], agents: [], agentChangesWeek: 0, webhooks: 0, failingWebhooks: 0, entitlements: [], ...over,
});
const row = (n: number, s: Record<string, unknown> | null = summary()) => ({
  userId: userId(n), createdAt: NOW - 40 * DAY, refreshedAt: NOW, providers: ["apple"], plusLinks: [], summary: s as never,
});

describe("admin Free limits (ADR 0075, ADR 0091)", () => {
  const dev = { client: "septena-ios", version: "1", firstSeen: NOW, lastSeen: NOW };
  it("counts no account past a device limit: Free syncs every device (ADR 0091 §1)", () => {
    assert.equal(pastFreeDevices(summary({ devices: [dev, dev, dev] }) as never), false);
  });
  it("puts no account at a memory edge: no plan has a memory window (ADR 0091 §1)", () => {
    assert.equal(atMemoryEdge(row(1, summary({ closedTasks: 3, firstSeen: NOW - 400 * DAY })), NOW), false);
  });
});

describe("admin closing the loop", () => {
  it("a closer created a task and accepted agent work in the last 7 days", () => {
    const today = day(0);
    assert.equal(isCloser([loop(0, { created: 1 }), loop(6, { done: 1, doneAgent: 1 })], today), true, "on different days");
    assert.equal(isCloser([loop(3, { done: 1, doneAgent: 1 })], today), false, "accepted, created nothing");
    assert.equal(isCloser([loop(3, { createdAgent: 2, done: 1, doneAgent: 1 })], today), false, "only the agent created");
    assert.equal(isCloser([loop(0, { created: 1 }), loop(7, { doneAgent: 1 })], today), false, "agent work too old");
    assert.equal(isCloser([loop(7, { created: 1 }), loop(0, { doneAgent: 1 })], today), false, "created too long ago");
    assert.equal(isCloser([0, 1, 2, 3].map((n) => loop(n, { created: 1, done: 1 })), today), false, "no agent");
    assert.equal(isCloser(undefined, today), false);
  });

  it("a regular finisher finished tasks on 3 different days in the last 7 days", () => {
    const today = day(0);
    assert.equal(isRegular([loop(0, { done: 1 }), loop(2, { done: 4 }), loop(6, { done: 1 })], today), true, "3 days");
    assert.equal(isRegular([loop(0, { done: 5 }), loop(2, { done: 4 })], today), false, "2 days, many tasks");
    assert.equal(isRegular([loop(0, { done: 1 }), loop(2, { done: 1 }), loop(7, { done: 1 })], today), false, "third day is outside the window");
    assert.equal(isRegular([loop(3, { created: 1, done: 1, doneAgent: 1 })], today), false, "one agent task is not regular use");
    assert.equal(isRegular(undefined, today), false);
  });

  it("sums created per day and counts accounts that finished a task each day", () => {
    const rows = [
      row(1, summary({ loopDays: [loop(0, { created: 2, createdAgent: 1, done: 1 }), loop(1, { created: 1 })] })),
      row(2, summary({ loopDays: [loop(0, { createdAgent: 3, done: 2 })] })),
      row(3, null),
    ];
    const s = loopSeries(rows as never, lastDays(2, NOW));
    assert.deepEqual(s.created, [1, 2]);
    assert.deepEqual(s.createdAgent, [0, 4]);
    assert.deepEqual(s.closersDay, [0, 2]);
  });

  it("rebuilds the weekly closers and regular finishers for each day from the rows", () => {
    const rows = [
      row(1, summary({ loopDays: [loop(0, { done: 1 }), loop(1, { done: 1 }), loop(2, { done: 1 })] })),
      row(2, summary({ loopDays: [loop(1, { done: 1, doneAgent: 1 }), loop(2, { created: 1 })] })),
    ];
    assert.deepEqual(closersSeries(rows as never, lastDays(3, NOW)), [0, 1, 1]);
    assert.deepEqual(regularsSeries(rows as never, lastDays(3, NOW)), [0, 0, 1]);
    assert.equal(loopSnapshot(rows as never, NOW).agentClosersWeek, 1);
    assert.equal(loopSnapshot(rows as never, NOW).regularsWeek, 1);
  });

  it("counts every device and agent, and the recent ones", () => {
    const dev = (back: number) => ({ client: "septask-mac", version: null, firstSeen: NOW - 90 * DAY, lastSeen: NOW - back * DAY });
    const agent = (back: number) => ({ client: "Claude", since: NOW - 90 * DAY, lastUsed: NOW - back * DAY });
    const rows = [
      row(1, summary({ devices: [dev(0), dev(31)], agents: [agent(1), agent(8)] })),
      row(2, summary({ devices: [dev(29)], agents: [agent(6)] })),
      row(3, null),
    ];
    assert.deepEqual(connectedTotals(rows as never, NOW), { devices: 3, devicesSeen30d: 2, agents: 3, agentsUsed7d: 2 });
  });

  it("leaves the excluded account out of the counts and keeps it in the table, marked", () => {
    const env = { ADMIN_EXCLUDED_ACCOUNTS: ` ${userId(1)}, not-an-id ,` };
    // The store reviewer demo account (ADR 0055) is always left out.
    assert.deepEqual([...excludedAccountIds(env)], [userId(1), STORE_REVIEWER_ACCOUNT_ID]);
    assert.deepEqual([...excludedAccountIds({})], [STORE_REVIEWER_ACCOUNT_ID]);
    assert.deepEqual([...excludedAccountIds({ ...env, REVIEWER_ACCOUNT_ID: userId(3) })].sort(), [userId(1), userId(3), STORE_REVIEWER_ACCOUNT_ID].sort());
    assert.deepEqual([...excludedAccountIds({ SMOKE_ACCOUNT_ID: userId(4) })], [userId(4), STORE_REVIEWER_ACCOUNT_ID]);
    const rows = [row(1, summary({ loopDays: [loop(0, { created: 5 })] })), row(2)];
    const split = splitAccounts(env, rows as never);
    assert.deepEqual(split.counted.map((r) => r.userId), [userId(2)]);
    assert.equal(split.all.length, 2);
    assert.equal(loopSnapshot(split.counted, NOW).created7d, 0);
    const view = {
      admin: "admin", accounts: split.counted, allAccounts: split.all, excluded: split.excluded, links: [], uses: [], signups: null, query: "",
      emailSignups: [], emailUserId: null, history: [], traffic: { state: "off" as const }, releases: [], now: NOW,
    };
    const table = renderAdmin("accounts", view as never);
    assert.equal((table.match(/Excluded from counts/g) ?? []).length, 0);
    assert.match(table, /1 of 1/);
    const found = renderAdmin("accounts", { ...view, query: userId(1).slice(0, 8) } as never);
    assert.equal((found.match(/Excluded from counts/g) ?? []).length, 1);
    assert.match(found, /1 of 2/);
    const shownAll = renderAdmin("accounts", { ...view, showExcluded: true } as never);
    assert.equal((shownAll.match(/Excluded from counts/g) ?? []).length, 1);
    assert.match(shownAll, /Hide excluded accounts/);
    assert.match(table, /Show excluded accounts \(\d+\)/);
    const overview = renderAdmin("overview", view as never);
    assert.match(overview, /Closing the loop/);
    assert.match(overview, /created a task and accepted agent work in Review\. Regular finisher: finished tasks on 3 or more different days/);
  });

  it("shows each account's email and finds it by part of the address", () => {
    const rows = [row(1, summary({ email: "ada@example.org" })), row(2, summary({}))];
    const view = (query: string) => ({
      admin: "admin", accounts: rows, allAccounts: rows, excluded: new Set(), links: [], uses: [], signups: null, query,
      emailSignups: [], emailUserId: null, history: [], traffic: { state: "off" as const }, releases: [], now: NOW,
    });
    const all = renderAdmin("accounts", view("") as never);
    assert.match(all, /ada@example\.org/);
    assert.match(all, /no email/);
    const found = renderAdmin("accounts", view("ada@") as never);
    assert.match(found, /ada@example\.org/);
    assert.doesNotMatch(found, /no email/);
  });

  it("puts the loop counts of the last days into the account summary, counts only", async () => {
    const { store } = await createTestTaskStore();
    const today = day(0);
    store.push([{ clientOpId: "l1", op: "upsert", entity: "task", id: "a", fields: { title: "A", status: "open", created: today, source: "app" } } as never], "app:mac");
    store.push([{ clientOpId: "l2", op: "upsert", entity: "task", id: "a", fields: { status: "done", completedAt: `${today}T10:00:00Z` } } as never], "app:mac");
    const days = store.accountSummary(NOW)!.loopDays!;
    assert.deepEqual(days, [{ day: today, done: 1, doneAgent: 0, created: 1, createdAgent: 0 }]);
  });
});
