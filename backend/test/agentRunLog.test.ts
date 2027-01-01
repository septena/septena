import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, ensureSession, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

const { api } = await import("../src/api/routes.ts");
const { signAccessToken } = await import("../src/api/session.ts");
const { issueMcpTokens, MCP_GRANT_SCOPE } = await import("../src/shadow/tokens.ts");
const { AGENT_RUN_CLAIM_TIMEOUT_MS, AGENT_RUN_MAX_PER_TASK } = await import("../src/store/agentRunLog.ts");

const HUMAN = "app:ios";
const HOLDER = "runner:mini@client-r";
const AGENT = `mcp:${HOLDER}`;
const SECRET = "whsec_runlog_test_1234567890abcdef";
const TEST_SIGNING_KEY = Buffer.alloc(32, 9).toString("base64");
const EXEC_CTX = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const DAY_MS = 24 * 60 * 60 * 1000;

let seq = 0;
const opId = () => `runop_${++seq}`;

type Store = Awaited<ReturnType<typeof createTestTaskStore>>["store"];

function mockFetch(answer: (n: number) => Promise<Response> | Response) {
  const prev = globalThis.fetch;
  const calls: Array<{ url: string; event: string; body: string }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    calls.push({
      url: String(input),
      event: headers["X-Septena-Event"],
      body: String(init?.body ?? ""),
    });
    return answer(calls.length);
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = prev; } };
}

function noRetryWaits(store: Store) {
  (store as unknown as { webhookRetryDelaysMs: number[] }).webhookRetryDelaysMs = [0, 0];
}

function assignTask(store: Store, id: string, title = "Investigate logs") {
  const r = store.push([
    { clientOpId: opId(), op: "upsert", entity: "task", id, fields: { title, status: "open" } },
    { clientOpId: opId(), op: "upsert", entity: "convo", id, fields: { assignee: "claude" } },
  ], HUMAN);
  assert.ok(r.result.results.every((x) => x.status === "applied"));
}

function pullRuns(store: Store) {
  return store.pull(0, 500, true, true, true, true, true, true, false, false, true).agentRuns!;
}

function makeKv() {
  const map = new Map<string, string>();
  return {
    async get(key: string) { return map.get(key) ?? null; },
    async put(key: string, value: string) { map.set(key, value); },
    async delete(key: string) { map.delete(key); },
  };
}

async function makeRouteHarness() {
  const tokens = makeKv();
  const clients = makeKv();
  const entry = await createTestTaskStore();
  const env = {
    API_PUBLIC_URL: "https://api.septena.app",
    APPLE_AUDIENCES: "com.septena.tasks",
    ENTITLEMENT_ENFORCE: "false",
    APPLE_IAP_BUNDLE_IDS: "com.septena.tasks",
    APPLE_IAP_ENVIRONMENTS: "Production,Sandbox",
    SESSION_SIGNING_KEY: TEST_SIGNING_KEY,
    STATE: makeKv(),
    TOKENS: tokens,
    CLIENTS: clients,
    ATTACHMENTS: { list: async () => ({ objects: [], truncated: false }), delete: async () => {} },
    TASK_STORE: {
      idFromName: () => "u1",
      get: () => new Proxy({}, {
        get(_t, prop: string) {
          return async (...args: unknown[]) => {
            const fn = (entry.store as unknown as Record<string, (...a: unknown[]) => unknown>)[prop];
            return fn.apply(entry.store, args);
          };
        },
      }),
    },
  } as never;

  const sid = "11111111-1111-4111-8111-111111111111";
  ensureSession(entry.store, sid);
  const appBearer = `Bearer ${await signAccessToken(env, "u1", sid)}`;
  const mcp = await issueMcpTokens(env, "u1", "client-mcp", MCP_GRANT_SCOPE, "Claude Code");
  const mcpBearer = `Bearer ${mcp.access_token}`;

  return { ...entry, env, appBearer, mcpBearer };
}

describe("agent_run_log lifecycle (#1914)", () => {
  it("records failed run with webhook_failed and HTTP status after the last failed delivery", async () => {
    const hook = mockFetch(() => new Response("server down", { status: 503 }));
    try {
      const { store, flushWaitUntil } = await createTestTaskStore();
      noRetryWaits(store);
      store.createAgentWebhook("https://hooks.example.com/fail", SECRET, true);
      assignTask(store, "t_fail_503");
      await flushWaitUntil();

      assert.equal(hook.calls.length, 3, "exhausts all retry attempts");
      const runs = pullRuns(store).filter((r) => r.taskId === "t_fail_503");
      assert.equal(runs.length, 1);
      assert.equal(runs[0].state, "failed");
      assert.equal(runs[0].reason, "webhook_failed");
      assert.equal(runs[0].httpStatus, 503);
      assert.ok(runs[0].causeRev !== null);
      assert.ok(runs[0].startedAt);
      assert.ok(runs[0].endedAt);

      // Watch decisions include the failed start and count it in total.
      const decisions = store.readDecisions(50);
      assert.equal(decisions.total, 1);
      assert.equal(decisions.items[0].task.id, "t_fail_503");
      assert.equal((decisions.items[0].detail as { failedRun?: { id: string } }).failedRun?.id, runs[0].id);
    } finally {
      hook.restore();
    }
  });

  it("records failed run with webhook_disabled when every registered webhook is off", async () => {
    const hook = mockFetch(() => new Response("gone", { status: 410 }));
    try {
      const { store, flushWaitUntil } = await createTestTaskStore();
      (store as unknown as { webhookDisableAfterFailures: number }).webhookDisableAfterFailures = 1;
      store.createAgentWebhook("https://hooks.example.com/off", SECRET, true);

      // First task hits 410 -> auto-disables webhook, fails with webhook_failed (410).
      assignTask(store, "t_410");
      await flushWaitUntil();
      assert.equal(store.listAgentWebhooks()[0].enabled, false);
      const run1 = pullRuns(store).find((r) => r.taskId === "t_410")!;
      assert.equal(run1.state, "failed");
      assert.equal(run1.reason, "webhook_failed");
      assert.equal(run1.httpStatus, 410);

      // Second task wakes while every webhook is off -> fails immediately with webhook_disabled.
      assignTask(store, "t_off");
      await flushWaitUntil();
      const run2 = pullRuns(store).find((r) => r.taskId === "t_off")!;
      assert.equal(run2.state, "failed");
      assert.equal(run2.reason, "webhook_disabled");
      assert.equal(run2.httpStatus, null);
    } finally {
      hook.restore();
    }
  });

  it("records failed run with claim_timeout when no agent claims within 30 minutes of delivery", async () => {
    const realNow = Date.now;
    let clock = 1_770_200_000_000;
    Date.now = () => clock;
    const hook = mockFetch(() => new Response(null, { status: 204 }));
    try {
      const { store, flushWaitUntil, alarmAt } = await createTestTaskStore();
      store.createAgentWebhook("https://hooks.example.com/slow", SECRET, true);
      assignTask(store, "t_timeout");
      await flushWaitUntil();

      assert.equal(hook.calls.length, 1);
      let run = pullRuns(store).find((r) => r.taskId === "t_timeout")!;
      assert.equal(run.state, "starting");
      assert.ok(alarmAt() !== null && alarmAt()! <= clock + AGENT_RUN_CLAIM_TIMEOUT_MS + 1000);

      // At 29 minutes, still starting.
      clock += 29 * 60 * 1000;
      await store.alarm();
      run = pullRuns(store).find((r) => r.taskId === "t_timeout")!;
      assert.equal(run.state, "starting");

      // At 30 minutes, transitions to failed (claim_timeout).
      clock += 60 * 1000;
      await store.alarm();
      run = pullRuns(store).find((r) => r.taskId === "t_timeout")!;
      assert.equal(run.state, "failed");
      assert.equal(run.reason, "claim_timeout");
      assert.equal(run.httpStatus, null);
      assert.ok(run.endedAt !== null);

      // A later claim turns the failed start into started.
      const claimed = store.claim("t_timeout", HOLDER, 30 * 60_000, AGENT, "picking up late");
      assert.equal(claimed.ok, true);
      run = pullRuns(store).find((r) => r.taskId === "t_timeout")!;
      assert.equal(run.state, "started");
      assert.equal(run.reason, null);
      assert.equal(run.endedAt, null);
      assert.equal(run.agentName, "runner:mini");
      assert.equal(store.readDecisions(50).total, 0);
    } finally {
      Date.now = realNow;
      hook.restore();
    }
  });

  it("creates no failed run when account has no webhooks; unprompted claim starts and finishes on release/question/handoff", async () => {
    const { store, flushWaitUntil } = await createTestTaskStore();
    assignTask(store, "t_poll");
    await flushWaitUntil();
    assert.deepEqual(pullRuns(store), [], "account with no webhook gets no starting or failed run");

    // Unprompted claim -> started; release -> finished.
    assert.equal(store.claim("t_poll", HOLDER, 30 * 60_000, AGENT, "work").ok, true);
    let runs = pullRuns(store).filter((r) => r.taskId === "t_poll");
    assert.equal(runs.length, 1);
    assert.equal(runs[0].state, "started");
    assert.equal(runs[0].causeRev, null);

    assert.equal(store.release("t_poll", HOLDER, AGENT, "done for now"), true);
    runs = pullRuns(store).filter((r) => r.taskId === "t_poll");
    assert.equal(runs.length, 1);
    assert.equal(runs[0].state, "finished");
    assert.ok(runs[0].endedAt !== null);

    // Second claim -> question finishes it.
    assert.equal(store.claim("t_poll", HOLDER, 30 * 60_000, AGENT, "ask").ok, true);
    const ask = store.push([{
      clientOpId: opId(), op: "appendTurn", taskId: "t_poll",
      turn: { role: "provider", step: "decide", question: "Ship?", options: ["Yes", "No"], ts: new Date().toISOString() },
    }], AGENT);
    assert.equal(ask.result.results[0].status, "applied");
    runs = pullRuns(store).filter((r) => r.taskId === "t_poll");
    assert.equal(runs.length, 2);
    assert.equal(runs[0].state, "finished");

    // Reply, third claim -> hand-off finishes it.
    store.push([{
      clientOpId: opId(), op: "appendTurn", taskId: "t_poll",
      turn: { role: "user", step: "decide", chosen: "Yes", inReplyTo: 1, ts: new Date().toISOString() },
    }], HUMAN);
    assert.equal(store.claim("t_poll", HOLDER, 30 * 60_000, AGENT, "handoff").ok, true);
    const handoff = store.push([{
      clientOpId: opId(), op: "upsert", entity: "convo", id: "t_poll",
      fields: { endState: "needs_verify", endStateNote: "Ready to verify", endStateAt: new Date().toISOString() },
    }], AGENT);
    assert.equal(handoff.result.results[0].status, "applied");
    runs = pullRuns(store).filter((r) => r.taskId === "t_poll");
    assert.equal(runs.length, 3);
    assert.equal(runs[0].state, "finished");
  });

  it("retry route is app-only, idempotent, and refuses paused agents or stopped tasks", async () => {
    let failMode = true;
    const hook = mockFetch(() => failMode ? new Response("err", { status: 500 }) : new Response(null, { status: 204 }));
    try {
      const h = await makeRouteHarness();
      noRetryWaits(h.store);
      h.store.createAgentWebhook("https://hooks.example.com/retry", SECRET, true);
      assignTask(h.store, "t_retry");
      await h.flushWaitUntil();

      const failedRun = pullRuns(h.store).find((r) => r.taskId === "t_retry")!;
      assert.equal(failedRun.state, "failed");

      // MCP agent token is refused (app session only).
      const mcpRes = await api.request(`https://api.septena.app/tasks/t_retry/runs/${failedRun.id}/retry`, {
        method: "POST",
        headers: { Authorization: h.mcpBearer },
      }, h.env, EXEC_CTX);
      assert.equal(mcpRes.status, 401);

      // Refused while agents are paused.
      h.store.push([{ clientOpId: opId(), op: "upsert", entity: "setting", id: "agentsPaused", fields: { value: true } }], HUMAN);
      const pausedRes = await api.request(`https://api.septena.app/tasks/t_retry/runs/${failedRun.id}/retry`, {
        method: "POST",
        headers: { Authorization: h.appBearer },
      }, h.env, EXEC_CTX);
      assert.equal(pausedRes.status, 409);
      assert.equal((await pausedRes.json() as { reason: string }).reason, "paused");
      h.store.push([{ clientOpId: opId(), op: "upsert", entity: "setting", id: "agentsPaused", fields: { value: false } }], HUMAN);

      // Refused while task is stopped.
      h.store.push([{ clientOpId: opId(), op: "upsert", entity: "convo", id: "t_retry", fields: { stoppedAt: new Date().toISOString() } }], HUMAN);
      const stoppedRes = await api.request(`https://api.septena.app/tasks/t_retry/runs/${failedRun.id}/retry`, {
        method: "POST",
        headers: { Authorization: h.appBearer },
      }, h.env, EXEC_CTX);
      assert.equal(stoppedRes.status, 409);
      assert.equal((await stoppedRes.json() as { reason: string }).reason, "stopped");
      h.store.push([{ clientOpId: opId(), op: "upsert", entity: "convo", id: "t_retry", fields: { stoppedAt: null } }], HUMAN);
      await h.flushWaitUntil();

      // Fix webhook and retry twice -> makes ONE start.
      failMode = false;
      const callsBefore = hook.calls.length;
      const failedRunForRetry = pullRuns(h.store).find((r) => r.taskId === "t_retry" && r.state === "failed")!;
      const retry1 = await api.request(`https://api.septena.app/tasks/t_retry/runs/${failedRunForRetry.id}/retry`, {
        method: "POST",
        headers: { Authorization: h.appBearer },
      }, h.env, EXEC_CTX);
      assert.equal(retry1.status, 200);
      const body1 = await retry1.json() as { ok: boolean; run: { id: string; state: string }; alreadyRetried?: boolean };
      assert.equal(body1.ok, true);
      assert.equal(body1.run.state, "starting");
      assert.notEqual(body1.run.id, failedRunForRetry.id);
      assert.equal(body1.alreadyRetried, undefined);
      await h.flushWaitUntil();

      const retry2 = await api.request(`https://api.septena.app/tasks/t_retry/runs/${failedRunForRetry.id}/retry`, {
        method: "POST",
        headers: { Authorization: h.appBearer },
      }, h.env, EXEC_CTX);
      assert.equal(retry2.status, 200);
      const body2 = await retry2.json() as { ok: boolean; run: { id: string }; alreadyRetried?: boolean };
      assert.equal(body2.run.id, body1.run.id);
      assert.equal(body2.alreadyRetried, true);
      await h.flushWaitUntil();

      // Only one new webhook delivery for the retry (plus the resumed event earlier).
      const retryDeliveries = hook.calls.slice(callsBefore);
      assert.equal(retryDeliveries.length, 1, "repeating retry makes one start");
    } finally {
      hook.restore();
    }
  });

  it("gates sync on agentRuns=1, caps at newest 20 per task, and deletes on task delete, account delete, and after 90 days", async () => {
    const realNow = Date.now;
    let clock = 1_770_300_000_000;
    Date.now = () => clock;
    try {
      const h = await makeRouteHarness();
      assignTask(h.store, "t_sync");

      // Create 25 runs on one task via claim + release.
      for (let i = 0; i < 25; i++) {
        clock += 1000;
        assert.equal(h.store.claim("t_sync", HOLDER, 30 * 60_000, AGENT, `run ${i}`).ok, true);
        assert.equal(h.store.release("t_sync", HOLDER, AGENT, `done ${i}`), true);
        // Reset run budget via human turn every 5 runs.
        if ((i + 1) % 5 === 0) {
          h.store.push([{
            clientOpId: opId(), op: "appendTurn", taskId: "t_sync",
            turn: { role: "user", step: "work", note: "continue", ts: new Date(clock).toISOString() },
          }], HUMAN);
        }
      }

      // Without agentRuns=1, older apps see no agentRuns key.
      const oldRes = await api.request("https://api.septena.app/sync/pull?since=0", {
        headers: { Authorization: h.appBearer },
      }, h.env, EXEC_CTX);
      assert.equal(oldRes.status, 200);
      const oldBody = await oldRes.json() as Record<string, unknown>;
      assert.equal("agentRuns" in oldBody, false);

      // With agentRuns=1, newest 20 runs are returned.
      const newRes = await api.request("https://api.septena.app/sync/pull?since=0&agentRuns=1", {
        headers: { Authorization: h.appBearer },
      }, h.env, EXEC_CTX);
      assert.equal(newRes.status, 200);
      const newBody = await newRes.json() as { agentRuns: Array<{ id: string; startedAt: string }> };
      assert.equal(newBody.agentRuns.length, AGENT_RUN_MAX_PER_TASK);
      // Newest first.
      assert.ok(newBody.agentRuns[0].startedAt > newBody.agentRuns[1].startedAt);

      // After 90 days, housekeeping purges old runs.
      clock += 91 * DAY_MS;
      await h.store.alarm();
      assert.equal(pullRuns(h.store).length, 0);
      assert.equal((h.db.prepare("SELECT COUNT(*) AS n FROM agent_run_log").get() as { n: number }).n, 0);

      // Delete task deletes its runs immediately.
      assignTask(h.store, "t_del");
      assert.equal(h.store.claim("t_del", HOLDER, 30 * 60_000, AGENT, "work").ok, true);
      assert.equal(pullRuns(h.store).filter((r) => r.taskId === "t_del").length, 1);
      h.store.push([{ clientOpId: opId(), op: "delete", entity: "task", id: "t_del" }], HUMAN);
      assert.equal((h.db.prepare("SELECT COUNT(*) AS n FROM agent_run_log WHERE taskId = 't_del'").get() as { n: number }).n, 0);

      // Delete account wipes agent_run_log.
      assignTask(h.store, "t_acct");
      assert.equal(h.store.claim("t_acct", HOLDER, 30 * 60_000, AGENT, "work").ok, true);
      assert.equal((h.db.prepare("SELECT COUNT(*) AS n FROM agent_run_log").get() as { n: number }).n, 1);
      await h.store.deleteAccount();
      assert.equal((h.db.prepare("SELECT COUNT(*) AS n FROM agent_run_log").get() as { n: number }).n, 0);
    } finally {
      Date.now = realNow;
    }
  });
});
