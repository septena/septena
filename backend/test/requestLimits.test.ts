import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// ADR 0074 §6 (#1172): IP limits count in RateLimitStore shards, so the count
// is exact under parallel requests; and a per-account request budget on /v1
// and /mcp, log-only unless REQUEST_BUDGET_ENFORCE is "true".

const { RateLimitStore, RATE_LIMIT_SHARD_COUNT, rateLimitShardName } = await import("../src/store/RateLimitStore.ts");
const { ipLimitAdd, ipLimitCount, ipLimitTake, rateLimitShardIndex } = await import("../src/limits/ipLimits.ts");
const budget = await import("../src/limits/requestBudget.ts");
const { api } = await import("../src/api/routes.ts");
const session = await import("../src/api/session.ts");
const { previewMcpHandler } = await import("../src/shadow/mcp.ts");
const { sha256Base64Url } = await import("../src/util.ts");

const KEY = Buffer.alloc(32, 9).toString("base64");
const USER = "u_request_budget_test_123456";
const IP = "203.0.113.7";

function makeSql(db: DatabaseSync) {
  return {
    exec(query: string, ...bindings: unknown[]) {
      const q = query.trim();
      if (bindings.length === 0 && q.includes(";") && q.indexOf(";") < q.length - 1) {
        db.exec(q);
        return { toArray: () => [] };
      }
      const stmt = db.prepare(q);
      if (/^SELECT\b/i.test(q)) {
        const rows = stmt.all(...(bindings as never[]));
        return { toArray: () => rows };
      }
      stmt.run(...(bindings as never[]));
      return { toArray: () => [] };
    },
  };
}

function rateLimitShard() {
  const db = new DatabaseSync(":memory:");
  const ctx = { storage: { sql: makeSql(db) }, blockConcurrencyWhile: <T>(fn: () => Promise<T>) => fn() };
  return { store: new RateLimitStore(ctx as never, {} as never), db };
}

/// An RPC-like stub: every call crosses an `await`, as a Durable Object call does.
const stub = (target: object) => new Proxy({}, {
  get: (_t, prop: string) => async (...args: unknown[]) => {
    await new Promise((r) => setImmediate(r));
    return (target as Record<string, (...a: unknown[]) => unknown>)[prop](...args);
  },
});

/// A KV mock whose get and put each cross an `await`, as Workers KV does.
function slowKv() {
  const map = new Map<string, string>();
  return {
    map,
    async get(k: string) { await new Promise((r) => setImmediate(r)); return map.get(k) ?? null; },
    async put(k: string, v: string) { await new Promise((r) => setImmediate(r)); map.set(k, v); },
    async delete(k: string) { map.delete(k); },
  };
}

function shardedEnv() {
  const shards = new Map<string, ReturnType<typeof rateLimitShard>>();
  const shard = (name: string) => {
    let s = shards.get(name);
    if (!s) { s = rateLimitShard(); shards.set(name, s); }
    return s;
  };
  const env = {
    STATE: slowKv(),
    RATE_LIMIT_STORE: { idFromName: (n: string) => n, get: (id: string) => stub(shard(id).store) },
  };
  return { env: env as never, shards };
}

function captureLogs() {
  const events: Record<string, unknown>[] = [];
  const original = console.log;
  console.log = (line: unknown) => {
    try { events.push(JSON.parse(String(line))); } catch { /* not an event */ }
  };
  return { events, restore: () => { console.log = original; } };
}

describe("IP limits in RateLimitStore (ADR 0074 §6)", () => {
  it("counts a burst of parallel events exactly", async () => {
    const { env } = shardedEnv();
    const now = 1_700_000_000_000;
    const results = await Promise.all(Array.from({ length: 200 }, () => ipLimitAdd(env, "rl:devpoll", IP, 600_000, now)));
    assert.equal(await ipLimitCount(env, "rl:devpoll", IP, 600_000, now), 200);
    assert.deepEqual([...results].sort((a, b) => a - b), Array.from({ length: 200 }, (_, i) => i + 1), "each call saw its own count");
  });

  it("passes exactly max of a parallel burst through take", async () => {
    const { env } = shardedEnv();
    const now = 1_700_000_000_000;
    const passed = await Promise.all(Array.from({ length: 100 }, () => ipLimitTake(env, "rl:devstart", IP, 20, 600_000, now)));
    assert.equal(passed.filter(Boolean).length, 20);
    assert.equal(await ipLimitCount(env, "rl:devstart", IP, 600_000, now), 20);
  });

  it("the KV path it replaces undercounts the same burst", async () => {
    const env = { STATE: slowKv() } as never;
    const now = 1_700_000_000_000;
    await Promise.all(Array.from({ length: 50 }, () => ipLimitAdd(env, "rl:devpoll", IP, 600_000, now)));
    assert.ok((await ipLimitCount(env, "rl:devpoll", IP, 600_000, now)) < 50, "parallel read-add-write loses counts");
  });

  it("starts a new window, and drops rows of ended windows", async () => {
    const { env, shards } = shardedEnv();
    const t0 = 1_700_000_000_000 - (1_700_000_000_000 % 600_000);
    await ipLimitAdd(env, "rl:devpoll", IP, 600_000, t0);
    await ipLimitAdd(env, "rl:devpoll", IP, 600_000, t0 + 1);
    assert.equal(await ipLimitCount(env, "rl:devpoll", IP, 600_000, t0 + 2), 2);
    assert.equal(await ipLimitCount(env, "rl:devpoll", IP, 600_000, t0 + 600_000), 0);
    await ipLimitAdd(env, "rl:devpoll", "198.51.100.1", 600_000, t0 + 600_000);
    await ipLimitAdd(env, "rl:devpoll", IP, 600_000, t0 + 600_000);
    const rows = [...shards.values()].reduce((n, s) => n + (s.db.prepare("SELECT COUNT(*) AS n FROM counters").get() as { n: number }).n, 0);
    assert.equal(rows, 2, "the ended window's row is gone");
  });

  it("keeps separate prefixes and IPs apart", async () => {
    const { env } = shardedEnv();
    const now = 1_700_000_000_000;
    await ipLimitAdd(env, "rl:devpoll", IP, 600_000, now);
    assert.equal(await ipLimitCount(env, "rl:devstart", IP, 600_000, now), 0);
    assert.equal(await ipLimitCount(env, "rl:devpoll", "198.51.100.1", 600_000, now), 0);
  });

  it("shards by the first 6 bits of the IP's SHA-256, over all 64 shards", async () => {
    const seen = new Set<number>();
    for (let i = 0; i < 3000; i++) {
      const ipHash = await sha256Base64Url(`10.0.${i >> 8}.${i & 255}`);
      const n = rateLimitShardIndex(ipHash);
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`10.0.${i >> 8}.${i & 255}`)));
      assert.equal(n, digest[0] >> 2);
      seen.add(n);
    }
    assert.equal(seen.size, RATE_LIMIT_SHARD_COUNT);
    assert.equal(rateLimitShardName(0), "shard-00");
    assert.throws(() => rateLimitShardName(64));
  });
});

describe("request budget counter", () => {
  it("counts one window and starts again in the next", () => {
    const w = new budget.RequestWindow();
    const t0 = 1_700_000_040_000;
    assert.equal(w.note(t0).count, 1);
    assert.equal(w.note(t0 + 1).count, 2);
    const next = w.note(t0 + budget.REQUEST_BUDGET_WINDOW_MS);
    assert.equal(next.count, 1);
    assert.equal(next.resetAt % budget.REQUEST_BUDGET_WINDOW_MS, 0);
  });

  it("names the route without ids", () => {
    assert.equal(budget.budgetRoute("post", "https://api.septena.app/v1/sync/push"), "POST /v1/sync/push");
    assert.equal(budget.budgetRoute("GET", "https://api.septena.app/v1/shares/sh_8f2kQ/members"), "GET /v1/shares/:id/members");
    assert.equal(budget.budgetRoute("POST", "https://api.septena.app/mcp"), "POST /mcp");
  });

  it("TaskStore counts a burst of parallel session checks exactly", async () => {
    const { store } = await createTestTaskStore();
    store.createSession("h-s1", Date.now() + 86_400_000, "s1");
    const rpc = stub(store) as { authorizeSession: (...a: unknown[]) => Promise<{ requests?: { count: number } }> };
    const now = 1_700_000_040_000;
    const out = await Promise.all(Array.from({ length: 300 }, () => rpc.authorizeSession("s1", null, now, true)));
    assert.deepEqual(out.map((r) => r.requests!.count).sort((a, b) => a - b), Array.from({ length: 300 }, (_, i) => i + 1));
    assert.equal(store.authorizeSession("s1", null, now).requests, undefined, "a check without countRequest counts nothing");
  });
});

// ---- the budget on /v1 and /mcp ----

function memoryKv() {
  const map = new Map<string, string>();
  return {
    async get(k: string) { return map.get(k) ?? null; },
    async getWithMetadata(k: string) { return { value: map.get(k) ?? null, metadata: null }; },
    async put(k: string, v: string) { map.set(k, v); },
    async delete(k: string) { map.delete(k); },
    async list() { return { keys: [], list_complete: true }; },
  };
}

async function harness(enforce: boolean) {
  // A test must not cross the end of a budget window: wait for the next one
  // when less than 3 seconds are left.
  const left = budget.REQUEST_BUDGET_WINDOW_MS - (Date.now() % budget.REQUEST_BUDGET_WINDOW_MS);
  if (left < 3_000) await new Promise((r) => setTimeout(r, left + 10));
  const made = await createTestTaskStore();
  const env = {
    API_PUBLIC_URL: "https://api.septena.app", APPLE_AUDIENCES: "com.septena.tasks", ENTITLEMENT_ENFORCE: "false",
    REQUEST_BUDGET_ENFORCE: enforce ? "true" : "false",
    APPLE_IAP_BUNDLE_IDS: "com.septena.tasks", APPLE_IAP_ENVIRONMENTS: "Production,Sandbox",
    SIGNED_SESSIONS: "true", SESSION_SIGNING_KEY: KEY,
    TOKENS: memoryKv(), STATE: memoryKv(), CLIENTS: memoryKv(), ATTACHMENTS: {},
    TASK_STORE: {
      idFromName: (n: string) => n,
      get: () => new Proxy({}, {
        get: (_t, prop: string) => async (...args: unknown[]) =>
          (made.store as unknown as Record<string, (...a: unknown[]) => unknown>)[prop](...args),
      }),
    },
  } as never;
  const pending: Promise<unknown>[] = [];
  const execCtx = { waitUntil: (p: Promise<unknown>) => { pending.push(p); }, passThroughOnException() {} };
  const app = new Hono();
  app.post("/mcp", previewMcpHandler);
  app.route("/v1", api);
  const fetch = (path: string, init: RequestInit) => app.fetch(new Request(`https://api.septena.app${path}`, init), env, execCtx as never);
  const flush = async () => { while (pending.length) await Promise.allSettled(pending.splice(0)); };
  const s = await session.issueSession(env, USER);
  /// Fills the account's window up to the budget, as earlier requests would.
  /// The next request is the first one over budget.
  const fill = () => {
    let n = made.store.noteRequest().count;
    while (n < budget.REQUEST_BUDGET_MAX) n = made.store.noteRequest().count;
  };
  return { store: made.store, env, fetch, flush, fill, accessToken: s.accessToken };
}

const getAccess = (h: Awaited<ReturnType<typeof harness>>) =>
  h.fetch("/v1/access", { headers: { Authorization: `Bearer ${h.accessToken}` } });

async function agentKey(h: Awaited<ReturnType<typeof harness>>): Promise<string> {
  const res = await h.fetch("/v1/access/keys", {
    method: "POST",
    headers: { Authorization: `Bearer ${h.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "budget test" }),
  });
  assert.equal(res.status, 201);
  return ((await res.json()) as { key: string }).key;
}

const mcpList = (h: Awaited<ReturnType<typeof harness>>, token: string) =>
  h.fetch("/mcp", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });

describe("request budget on /v1 and /mcp (log-only)", () => {
  it("refuses nothing over budget and logs limit_would_block once, with account id and route", async () => {
    const h = await harness(false);
    h.fill();
    const logs = captureLogs();
    let statuses: number[];
    try {
      statuses = [];
      for (let i = 0; i < 5; i++) statuses.push((await getAccess(h)).status);
      await h.flush();
    } finally {
      logs.restore();
    }
    assert.deepEqual(statuses, [200, 200, 200, 200, 200]);
    const blocks = logs.events.filter((e) => e.evt === "limit_would_block");
    assert.equal(blocks.length, 1, "one line per window");
    assert.equal(blocks[0].userId, USER);
    assert.equal(blocks[0].route, "GET /v1/access");
    assert.equal(blocks[0].limit, "requests");
    assert.equal(logs.events.filter((e) => e.evt === "limit_blocked").length, 0);
  });

  it("counts an /mcp call by agent key after the response, and logs its route", async () => {
    const h = await harness(false);
    const key = await agentKey(h);
    h.fill();
    const logs = captureLogs();
    let status: number;
    try {
      status = (await mcpList(h, key)).status;
      await h.flush();
    } finally {
      logs.restore();
    }
    assert.equal(status, 200);
    const blocks = logs.events.filter((e) => e.evt === "limit_would_block");
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].userId, USER);
    assert.equal(blocks[0].route, "POST /mcp");
  });

  it("an account under budget logs nothing", async () => {
    const h = await harness(false);
    const logs = captureLogs();
    try {
      for (let i = 0; i < 3; i++) assert.equal((await getAccess(h)).status, 200);
      await h.flush();
    } finally {
      logs.restore();
    }
    assert.equal(logs.events.filter((e) => String(e.evt).startsWith("limit_")).length, 0);
  });
});

describe("request budget on /v1 and /mcp (REQUEST_BUDGET_ENFORCE=true)", () => {
  it("answers 429 too_many_requests with Retry-After on /v1", async () => {
    const h = await harness(true);
    h.fill();
    const logs = captureLogs();
    let res: Response;
    try {
      res = await getAccess(h);
    } finally {
      logs.restore();
    }
    assert.equal(res.status, 429);
    const retry = Number(res.headers.get("Retry-After"));
    assert.ok(Number.isInteger(retry) && retry >= 1 && retry <= 60, `Retry-After ${retry}`);
    const body = (await res.json()) as { error: string; retryAfterSeconds: number };
    assert.equal(body.error, "too_many_requests");
    assert.equal(body.retryAfterSeconds, retry);
    const blocked = logs.events.filter((e) => e.evt === "limit_blocked");
    assert.equal(blocked.length, 1);
    assert.equal(blocked[0].userId, USER);
  });

  it("answers 429 with Retry-After on /mcp", async () => {
    const h = await harness(true);
    const key = await agentKey(h);
    h.fill();
    const logs = captureLogs();
    let res: Response;
    try {
      res = await mcpList(h, key);
    } finally {
      logs.restore();
    }
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get("Retry-After")) >= 1);
    assert.equal(((await res.json()) as { error: string }).error, "too_many_requests");
  });

  it("lets an account under budget through", async () => {
    const h = await harness(true);
    assert.equal((await getAccess(h)).status, 200);
  });
});
