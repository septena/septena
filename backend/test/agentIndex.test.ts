import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

const {
  AGENT_INDEX_ALLOWED_COLUMNS,
  AGENT_INDEX_ANY_CLIENT,
  AGENT_INDEX_API_KEY_CLIENT,
  AGENT_INDEX_UNKNOWN_CLIENT,
  AGENT_INDEX_UPSERT_SQL,
  answerTimeBucket,
  assertAgentIndexSchemaColumns,
  isExcludedAgentIndexStore,
  normalizeAgentClient,
  writeAgentIndexIncrements,
} = await import("../src/store/agentIndex.ts");
const { AGENT_KEY_CLIENT } = await import("../src/store/sessions.ts");
const { STORE_REVIEWER_ACCOUNT_ID } = await import("../src/api/storeReviewer.ts");
const { SETTING_VALUES } = await import("../src/store/columns.ts");
const {
  AGENT_INDEX_ANSWER_BUCKETS,
  agentClientLabel,
  agentIndexView,
  summarizeAgentIndex,
} = await import("../src/admin/agentIndex.ts");
const { PAGE_HEADERS, agentIndexSection, renderAdmin } = await import("../src/admin/page.ts");

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(HERE, "../migrations/agent-index");

const MAC = "app:mac-test";
const USER_ID = "u_aaaaaaaaaaaaaaaaaaaa1111";
const EXCLUDED_USER_ID = "u_bbbbbbbbbbbbbbbbbbbb2222";
const REVIEWER_USER_ID = "u_cccccccccccccccccccc3333";

let opCounter = 0;
const nextOpId = () => `ai_${++opCounter}`;

function applyMigrations(db: DatabaseSync): string[] {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  assert.ok(files.length > 0, "expected at least one migration in backend/migrations/agent-index/");
  for (const file of files) {
    db.exec(readFileSync(resolve(MIGRATIONS_DIR, file), "utf8"));
  }
  return files;
}

/// Minimal D1 mock backed by real SQLite with the actual migration applied.
function createMockAgentIndexD1() {
  const db = new DatabaseSync(":memory:");
  applyMigrations(db);

  function makePrepared(query: string, bindings: unknown[] = []) {
    return {
      bind(...args: unknown[]) {
        return makePrepared(query, args);
      },
      async run() {
        const info = db.prepare(query).run(...(bindings as SQLInputValue[]));
        return { success: true, meta: { changes: Number(info.changes) } };
      },
      async all<T = Record<string, unknown>>() {
        const results = db.prepare(query).all(...(bindings as SQLInputValue[])) as T[];
        return { success: true, results };
      },
    };
  }

  const d1 = {
    prepare(query: string) {
      return makePrepared(query);
    },
    async batch(stmts: Array<{ run(): Promise<unknown> }>) {
      const results = [];
      for (const s of stmts) results.push(await s.run());
      return results;
    },
  };

  function rows() {
    return db
      .prepare("SELECT day, metric, agent_client, count FROM agent_index_days ORDER BY day, metric, agent_client")
      .all() as Array<{ day: string; metric: string; agent_client: string; count: number }>;
  }

  function countMap() {
    return Object.fromEntries(rows().map((r) => [`${r.metric}@${r.agent_client}`, r.count]));
  }

  return { db, d1: d1 as unknown as D1Database, rows, countMap };
}

type Store = Awaited<ReturnType<typeof createTestTaskStore>>["store"];

function pushOp(
  store: Store,
  entity: string,
  id: string,
  fields: Record<string, unknown>,
  actor = MAC,
  agent: string | null = null,
) {
  return store.push(
    [{ clientOpId: nextOpId(), op: "upsert", entity, id, fields } as never],
    actor,
    null,
    agent,
  ).result.results[0];
}

function sqlOf(store: Store) {
  return (store as unknown as { sql: { exec(q: string, ...a: unknown[]): unknown } }).sql;
}

describe("agent index: D1 schema allowlist guard", () => {
  it("migrations create agent_index_days with ONLY {day, metric, agent_client, count}", () => {
    const db = new DatabaseSync(":memory:");
    const files = applyMigrations(db);
    assert.ok(files.includes("0001_init.sql"));

    const info = db.prepare("PRAGMA table_info(agent_index_days)").all() as Array<{
      name: string;
      type: string;
      notnull: number;
      pk: number;
    }>;
    const cols = info.map((c) => c.name);
    assertAgentIndexSchemaColumns(cols);
    assert.deepEqual(new Set(cols), AGENT_INDEX_ALLOWED_COLUMNS);
    assert.equal(cols.length, 4);

    // Primary key is (day, metric, agent_client).
    const pkCols = info.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
    assert.deepEqual(pkCols, ["day", "metric", "agent_client"]);

    // Negative counts are rejected by CHECK constraint.
    assert.throws(() => {
      db.prepare("INSERT INTO agent_index_days (day, metric, agent_client, count) VALUES (?, ?, ?, ?)").run(
        "2026-12-31", "agent_claimed", "claude", -1,
      );
    });

    // Upsert statement inserts then increments cleanly.
    db.prepare(AGENT_INDEX_UPSERT_SQL).run("2026-12-31", "agent_claimed", "claude");
    db.prepare(AGENT_INDEX_UPSERT_SQL).run("2026-12-31", "agent_claimed", "claude");
    const row = db.prepare("SELECT count FROM agent_index_days WHERE day = ? AND metric = ? AND agent_client = ?").get(
      "2026-12-31", "agent_claimed", "claude",
    ) as { count: number };
    assert.equal(row.count, 2);
  });

  it("schema guard fails if any extra column (user_id, account_id, task_id, device_id) is present", () => {
    for (const forbidden of ["user_id", "account_id", "task_id", "device_id", "family_id", "ip"]) {
      assert.throws(
        () => assertAgentIndexSchemaColumns(["day", "metric", "agent_client", "count", forbidden]),
        /disallowed columns/,
      );
    }
    assert.throws(
      () => assertAgentIndexSchemaColumns(["day", "metric", "agent_client"]),
      /missing required columns/,
    );
  });
});

describe("agent index: client normalisation", () => {
  it("matches canonical agentLogos for OAuth connections using clientName only (never label)", () => {
    assert.equal(
      normalizeAgentClient({
        connection: { clientId: "oauth-1", clientName: "Claude Code", label: "Michell's MacBook" },
      }),
      "claude-code",
    );
    assert.equal(
      normalizeAgentClient({
        connection: { clientId: "oauth-2", clientName: "Claude Desktop", label: "Cursor" },
      }),
      "claude",
    );
    assert.equal(
      normalizeAgentClient({
        connection: { clientId: "oauth-3", clientName: "OpenAI Codex CLI", label: null },
      }),
      "codex",
    );
    assert.equal(
      normalizeAgentClient({
        connection: { clientId: "oauth-4", clientName: "ChatGPT", label: null },
      }),
      "openai",
    );
    assert.equal(
      normalizeAgentClient({
        connection: { clientId: "oauth-5", clientName: "Visual Studio Code", label: null },
      }),
      "github-copilot",
    );
    assert.equal(
      normalizeAgentClient({
        connection: { clientId: "oauth-6", clientName: "Claude\u0007\nCode", label: "Secret" },
      }),
      "claude-code",
    );
  });

  it("slugifies unmatched OAuth clientName (max 40 chars, empty -> unknown) and never leaks label", () => {
    assert.equal(
      normalizeAgentClient({
        connection: { clientId: "oauth-x", clientName: "Acme MCP Runner v2!", label: "Alice's Private Label" },
      }),
      "acme-mcp-runner-v2",
    );
    const longSlug = normalizeAgentClient({
      connection: { clientId: "oauth-y", clientName: `${"a".repeat(39)} bbbbb`, label: null },
    });
    assert.ok(longSlug.length <= 40);
    assert.ok(!longSlug.endsWith("-"));
    assert.equal(
      normalizeAgentClient({
        connection: { clientId: "oauth-z", clientName: "   !!!   ", label: "Claude Code" },
      }),
      AGENT_INDEX_UNKNOWN_CLIENT,
    );
  });

  it("matches canonical logos for API keys and collapses unmatched names to agent-key", () => {
    assert.equal(
      normalizeAgentClient({
        connection: { clientId: AGENT_KEY_CLIENT, clientName: "Agent key", label: "Claude Code CI" },
      }),
      "claude-code",
    );
    assert.equal(
      normalizeAgentClient({
        connection: { clientId: AGENT_KEY_CLIENT, clientName: "Agent key", label: "Gemini helper" },
      }),
      "gemini",
    );
    assert.equal(
      normalizeAgentClient({
        connection: { clientId: AGENT_KEY_CLIENT, clientName: "Agent key", label: "Michell's MacBook Pro" },
      }),
      AGENT_INDEX_API_KEY_CLIENT,
    );
    assert.equal(
      normalizeAgentClient({
        connection: { clientId: AGENT_KEY_CLIENT, clientName: "Agent key", label: null },
      }),
      AGENT_INDEX_API_KEY_CLIENT,
    );
  });

  it("handles disconnected actor fallback safely", () => {
    assert.equal(normalizeAgentClient({ connection: null, actor: "mcp:Claude Code" }), "claude-code");
    assert.equal(normalizeAgentClient({ connection: null, actor: "mcp:claude" }), "claude");
    assert.equal(normalizeAgentClient({ connection: null, actor: "mcp:Codex@my-mac" }), "codex");
    assert.equal(normalizeAgentClient({ connection: null, actor: "mcp:MyPrivateScript" }), AGENT_INDEX_API_KEY_CLIENT);
    assert.equal(normalizeAgentClient({ connection: null, actor: "mcp:" }), AGENT_INDEX_API_KEY_CLIENT);
    assert.equal(normalizeAgentClient({ connection: null, actor: null }), AGENT_INDEX_API_KEY_CLIENT);
  });
});

describe("agent index: answer-time bucketing", () => {
  const base = Date.parse("2026-12-31T12:00:00Z");
  const at = (deltaSec: number) => new Date(base + deltaSec * 1000).toISOString();
  const start = new Date(base).toISOString();

  it("maps elapsed durations into the five half-open buckets", () => {
    assert.equal(answerTimeBucket(start, at(0)), "agent_answer_under_5m");
    assert.equal(answerTimeBucket(start, at(299)), "agent_answer_under_5m");
    assert.equal(answerTimeBucket(start, at(300)), "agent_answer_5m_to_1h");
    assert.equal(answerTimeBucket(start, at(3599)), "agent_answer_5m_to_1h");
    assert.equal(answerTimeBucket(start, at(3600)), "agent_answer_1h_to_24h");
    assert.equal(answerTimeBucket(start, at(86399)), "agent_answer_1h_to_24h");
    assert.equal(answerTimeBucket(start, at(86400)), "agent_answer_1d_to_7d");
    assert.equal(answerTimeBucket(start, at(604799)), "agent_answer_1d_to_7d");
    assert.equal(answerTimeBucket(start, at(604800)), "agent_answer_over_7d");
    assert.equal(answerTimeBucket(start, at(30 * 86400)), "agent_answer_over_7d");
  });

  it("returns null on missing, unparseable, or negative deltas", () => {
    assert.equal(answerTimeBucket(null, start), null);
    assert.equal(answerTimeBucket(undefined, start), null);
    assert.equal(answerTimeBucket("not-a-date", start), null);
    assert.equal(answerTimeBucket(start, at(-1)), null);
  });
});

describe("agent index: setting validation & exclusion helper", () => {
  it("validates agentIndexOptIn as a boolean synced setting", () => {
    assert.equal(SETTING_VALUES.agentIndexOptIn.safeParse(true).success, true);
    assert.equal(SETTING_VALUES.agentIndexOptIn.safeParse(false).success, true);
    assert.equal(SETTING_VALUES.agentIndexOptIn.safeParse("true").success, false);
    assert.equal(SETTING_VALUES.agentIndexOptIn.safeParse(1).success, false);
  });

  it("detects excluded accounts via ctx.id.name and via TASK_STORE.idFromName fallback", () => {
    const env = {
      ADMIN_EXCLUDED_ACCOUNTS: EXCLUDED_USER_ID,
      REVIEWER_ACCOUNT_ID: REVIEWER_USER_ID,
      TASK_STORE: {
        idFromName(name: string) {
          const hex = `do:${name}`;
          return {
            toString: () => hex,
            equals: (other: { toString(): string }) => other.toString() === hex,
          } as unknown as DurableObjectId;
        },
      },
    };
    assert.equal(isExcludedAgentIndexStore({ id: { name: USER_ID } }, env), false);
    assert.equal(isExcludedAgentIndexStore({ id: { name: EXCLUDED_USER_ID } }, env), true);
    assert.equal(isExcludedAgentIndexStore({ id: { name: REVIEWER_USER_ID } }, env), true);
    assert.equal(isExcludedAgentIndexStore({ id: { name: STORE_REVIEWER_ACCOUNT_ID } }, env), true);

    // When Cloudflare omits ctx.id.name inside the DO, idFromName comparison matches.
    const opaqueExcluded = env.TASK_STORE.idFromName(EXCLUDED_USER_ID);
    const opaqueNormal = env.TASK_STORE.idFromName(USER_ID);
    assert.equal(isExcludedAgentIndexStore({ id: opaqueExcluded }, env), true);
    assert.equal(isExcludedAgentIndexStore({ id: opaqueNormal }, env), false);
  });
});

describe("agent index: TaskStore gates & write points", () => {
  it("writes nothing when AGENT_INDEX_COLLECT is false or agentIndexOptIn is off", async () => {
    // 1. Kill switch off, even when user opted in.
    const mock1 = createMockAgentIndexD1();
    const { store: store1, flushWaitUntil: flush1 } = await createTestTaskStore(
      undefined,
      { AGENT_INDEX: mock1.d1, AGENT_INDEX_COLLECT: "false" },
      { accountId: USER_ID },
    );
    pushOp(store1, "setting", "agentIndexOptIn", { value: true });
    pushOp(store1, "task", "t1", { title: "Work", status: "open" });
    pushOp(store1, "convo", "t1", { assignee: "claude" });
    await flush1();
    assert.deepEqual(mock1.rows(), []);

    // 2. Kill switch on, but user has not opted in (default false).
    const mock2 = createMockAgentIndexD1();
    const { store: store2, flushWaitUntil: flush2 } = await createTestTaskStore(
      undefined,
      { AGENT_INDEX: mock2.d1, AGENT_INDEX_COLLECT: "true" },
      { accountId: USER_ID },
    );
    pushOp(store2, "task", "t1", { title: "Work", status: "open" });
    pushOp(store2, "convo", "t1", { assignee: "claude" });
    await flush2();
    assert.deepEqual(mock2.rows(), []);
  });

  it("stops collecting immediately when agentIndexOptIn is turned off, and blocks agents from setting it", async () => {
    const mock = createMockAgentIndexD1();
    const { store, flushWaitUntil } = await createTestTaskStore(
      undefined,
      { AGENT_INDEX: mock.d1, AGENT_INDEX_COLLECT: "true" },
      { accountId: USER_ID },
    );
    // An agent cannot turn on agentIndexOptIn.
    const denied = pushOp(store, "setting", "agentIndexOptIn", { value: true }, "mcp:Claude Code", "fam-1");
    assert.equal(denied.status, "rejected");

    // Person opts in -> counts.
    pushOp(store, "setting", "agentIndexOptIn", { value: true });
    pushOp(store, "task", "t1", { title: "One", status: "open" });
    pushOp(store, "convo", "t1", { assignee: "claude" });
    await flushWaitUntil();
    assert.equal(mock.countMap()[`agent_assigned@${AGENT_INDEX_ANY_CLIENT}`], 1);

    // Person opts out -> next assignment does not count.
    pushOp(store, "setting", "agentIndexOptIn", { value: false });
    pushOp(store, "task", "t2", { title: "Two", status: "open" });
    pushOp(store, "convo", "t2", { assignee: "claude" });
    await flushWaitUntil();
    assert.equal(mock.countMap()[`agent_assigned@${AGENT_INDEX_ANY_CLIENT}`], 1);
  });

  it("writes nothing for excluded accounts (admin, reviewer, store reviewer)", async () => {
    for (const excludedId of [EXCLUDED_USER_ID, REVIEWER_USER_ID, STORE_REVIEWER_ACCOUNT_ID]) {
      const mock = createMockAgentIndexD1();
      const { store, flushWaitUntil } = await createTestTaskStore(
        undefined,
        {
          AGENT_INDEX: mock.d1,
          AGENT_INDEX_COLLECT: "true",
          ADMIN_EXCLUDED_ACCOUNTS: EXCLUDED_USER_ID,
          REVIEWER_ACCOUNT_ID: REVIEWER_USER_ID,
        },
        { accountId: excludedId },
      );
      pushOp(store, "setting", "agentIndexOptIn", { value: true });
      pushOp(store, "task", "t1", { title: "Work", status: "open" });
      pushOp(store, "convo", "t1", { assignee: "claude" });
      await flushWaitUntil();
      assert.deepEqual(mock.rows(), [], `expected no rows for excluded account ${excludedId}`);
    }
  });

  it("counts assigned, claimed (non-renewed only), handed_off (transition only), accepted, sent_back, and answer buckets", async () => {
    const mock = createMockAgentIndexD1();
    const { store, flushWaitUntil } = await createTestTaskStore(
      undefined,
      { AGENT_INDEX: mock.d1, AGENT_INDEX_COLLECT: "true" },
      { accountId: USER_ID },
    );
    pushOp(store, "setting", "agentIndexOptIn", { value: true });

    // Register an OAuth connection (with custom personal label that MUST be ignored)
    // and an API key connection (with unmatched personal name that MUST collapse to agent-key).
    store.noteAgent("fam-oauth", "oauth-client-1", "Claude Code", "tasks:read tasks:write", Date.now(), "Michell's Mac");
    store.createAgentKey("fam-key", "hash-1", "My Home Server", "tasks:read tasks:write", Date.now());
    store.setConnectionAccess("fam-oauth", {
      states: { create: "allow", edit: "allow", schedule: "allow", organize: "allow", complete: "allow", cancel: "allow", delete: "allow", structure: "allow", comment: "allow", work: "allow" },
      areas: null,
    });
    store.setConnectionAccess("fam-key", {
      states: { create: "allow", edit: "allow", schedule: "allow", organize: "allow", complete: "allow", cancel: "allow", delete: "allow", structure: "allow", comment: "allow", work: "allow" },
      areas: null,
    });

    // 1. Assigned to agent (counts once; repeated assignment does not double-count).
    pushOp(store, "task", "t1", { title: "Task 1", status: "open" });
    pushOp(store, "convo", "t1", { assignee: "claude" });
    pushOp(store, "convo", "t1", { assignee: "claude" });
    await flushWaitUntil();
    assert.equal(mock.countMap()["agent_assigned@any"], 1);

    // 2. Claim: fresh claim counts; lease renewal does not; refused claim does not.
    const c1 = store.claim("t1", "holder-1", 600_000, "mcp:Claude Code", null, "fam-oauth");
    assert.equal(c1.ok && !c1.renewed, true);
    const c2 = store.claim("t1", "holder-1", 600_000, "mcp:Claude Code", null, "fam-oauth");
    assert.equal(c2.ok && c2.renewed, true);
    const c3 = store.claim("t1", "holder-2", 600_000, "mcp:Codex", null, "fam-key");
    assert.equal(c3.ok, false);
    await flushWaitUntil();
    assert.equal(mock.countMap()["agent_claimed@claude-code"], 1);
    assert.equal(mock.countMap()["agent_claimed@agent-key"], undefined);

    // 3. Hand-off to Review: transition counts once; revising note in needs_verify does not recount.
    const h1 = pushOp(store, "convo", "t1", { endState: "needs_verify", endStateNote: "Draft ready" }, "mcp:Claude Code", "fam-oauth");
    assert.equal(h1.status, "applied");
    const h2 = pushOp(store, "convo", "t1", { endState: "needs_verify", endStateNote: "Draft v2" }, "mcp:Claude Code", "fam-oauth");
    assert.equal(h2.status, "applied");
    await flushWaitUntil();
    assert.equal(mock.countMap()["agent_handed_off@claude-code"], 1);

    // 4. Backdate convos.endStateAt by 20 minutes to test the 5m–1h bucket, then send back.
    const twentyMinAgo = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    sqlOf(store).exec("UPDATE convos SET endStateAt = ? WHERE id = ?", twentyMinAgo, "t1");
    pushOp(store, "convo", "t1", { endState: "open" });
    await flushWaitUntil();
    assert.equal(mock.countMap()["agent_sent_back@claude-code"], 1);
    assert.equal(mock.countMap()["agent_answer_5m_to_1h@claude-code"], 1);

    // 5. Undoing back to needs_verify by human does not decrement D1 or count as agent_handed_off.
    pushOp(store, "convo", "t1", { endState: "needs_verify" });
    await flushWaitUntil();
    assert.equal(mock.countMap()["agent_handed_off@claude-code"], 1);
    assert.equal(mock.countMap()["agent_sent_back@claude-code"], 1);

    // 6. Accept via task completion (`endReview`) after 2 days -> counts agent_accepted + 1d_to_7d.
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400 * 1000).toISOString();
    sqlOf(store).exec("UPDATE convos SET endStateAt = ? WHERE id = ?", twoDaysAgo, "t1");
    pushOp(store, "task", "t1", { status: "done", completedAt: new Date().toISOString() });
    await flushWaitUntil();
    assert.equal(mock.countMap()["agent_accepted@claude-code"], 1);
    assert.equal(mock.countMap()["agent_answer_1d_to_7d@claude-code"], 1);

    // 7. API key task: claim + hand-off + accept via convo edit (`agent_assisted_done`) with same-push task done counts ONCE.
    pushOp(store, "task", "t2", { title: "Task 2", status: "open" });
    const kc = store.claim("t2", "key-runner", 600_000, "mcp:My Home Server", null, "fam-key");
    assert.equal(kc.ok && !kc.renewed, true);
    const kh = pushOp(store, "convo", "t2", { endState: "needs_verify", endStateNote: "Done" }, "mcp:My Home Server", "fam-key");
    assert.equal(kh.status, "applied");
    store.push(
      [
        { clientOpId: nextOpId(), op: "upsert", entity: "convo", id: "t2", fields: { endState: "agent_assisted_done" } },
        { clientOpId: nextOpId(), op: "upsert", entity: "task", id: "t2", fields: { status: "done", completedAt: new Date().toISOString() } },
      ],
      MAC,
    );
    await flushWaitUntil();
    assert.equal(mock.countMap()["agent_claimed@agent-key"], 1);
    assert.equal(mock.countMap()["agent_handed_off@agent-key"], 1);
    assert.equal(mock.countMap()["agent_accepted@agent-key"], 1);
    assert.equal(mock.countMap()["agent_answer_under_5m@agent-key"], 1);

    // 8. Disconnected connection fallback on Review answer + missing endStateAt (still counts accept, skips bucket).
    pushOp(store, "task", "t3", { title: "Task 3", status: "open" });
    store.noteAgent("fam-disc", "oauth-client-2", "Cursor", "tasks:read tasks:write", Date.now(), null);
    store.setConnectionAccess("fam-disc", {
      states: { create: "allow", edit: "allow", schedule: "allow", organize: "allow", complete: "allow", cancel: "allow", delete: "allow", structure: "allow", comment: "allow", work: "allow" },
      areas: null,
    });
    pushOp(store, "convo", "t3", { endState: "needs_verify", endStateNote: "Check" }, "mcp:Cursor", "fam-disc");
    store.endAgent("fam-disc");
    sqlOf(store).exec("UPDATE convos SET endStateAt = NULL WHERE id = ?", "t3");
    pushOp(store, "convo", "t3", { endState: "human_done" });
    await flushWaitUntil();
    assert.equal(mock.countMap()["agent_handed_off@cursor"], 1);
    assert.equal(mock.countMap()["agent_accepted@cursor"], 1);
    assert.equal(mock.rows().some((r) => r.agent_client === "cursor" && r.metric.startsWith("agent_answer_")), false);
  });

  it("swallows D1 write errors and logs only content-free agent_index_write_failed", async () => {
    const logged: string[] = [];
    const origLog = console.log;
    console.log = (msg?: unknown) => { logged.push(String(msg ?? "")); };
    try {
      const brokenDb = {
        prepare() {
          return {
            bind() {
              return {
                async run() {
                  const err = new Error("D1_INTERNAL_SECRET_DETAIL user=u_secret task=SecretTitle");
                  (err as Error & { code: string }).code = "D1_ERROR";
                  throw err;
                },
              };
            },
          };
        },
      } as unknown as D1Database;

      await writeAgentIndexIncrements(brokenDb, [
        { day: "2026-12-31", metric: "agent_claimed", agentClient: "claude-code" },
      ]);
    } finally {
      console.log = origLog;
    }

    assert.equal(logged.length, 1);
    const parsed = JSON.parse(logged[0]) as Record<string, unknown>;
    assert.equal(parsed.evt, "agent_index_write_failed");
    assert.equal(parsed.code, "D1_ERROR");
    assert.ok(!logged[0].includes("u_secret"));
    assert.ok(!logged[0].includes("SecretTitle"));
    assert.ok(!logged[0].includes("claude-code"));
  });
});

describe("agent index: admin counts view (AI3)", () => {
  const NOW = Date.UTC(2027, 0, 1, 12, 0, 0); // 2027-01-01T12:00:00Z -> trailing 30d: 2026-12-03..2027-01-01

  function insertCount(
    db: DatabaseSync,
    day: string,
    metric: string,
    agentClient: string,
    count: number,
  ) {
    db.prepare("INSERT INTO agent_index_days (day, metric, agent_client, count) VALUES (?, ?, ?, ?)").run(
      day,
      metric,
      agentClient,
      count,
    );
  }

  it("returns unbound / off / error / empty states cleanly without throwing", async () => {
    // 1. Unbound D1.
    const unbound = await agentIndexView({ AGENT_INDEX: undefined, AGENT_INDEX_COLLECT: "true" }, NOW);
    assert.deepEqual(unbound, { state: "unbound" });

    // 2. Collection paused (`AGENT_INDEX_COLLECT` false or unset).
    const mock = createMockAgentIndexD1();
    insertCount(mock.db, "2027-01-01", "agent_claimed", "claude-code", 200);
    assert.deepEqual(
      await agentIndexView({ AGENT_INDEX: mock.d1, AGENT_INDEX_COLLECT: "false" }, NOW),
      { state: "off" },
    );
    assert.deepEqual(
      await agentIndexView({ AGENT_INDEX: mock.d1, AGENT_INDEX_COLLECT: undefined }, NOW),
      { state: "off" },
    );

    // 3. Bound and collecting, but zero rows in the 30-day window.
    const emptyMock = createMockAgentIndexD1();
    const emptyRes = await agentIndexView({ AGENT_INDEX: emptyMock.d1, AGENT_INDEX_COLLECT: "true" }, NOW);
    assert.equal(emptyRes.state, "ok");
    if (emptyRes.state === "ok") {
      assert.equal(emptyRes.view.since, "2026-12-03");
      assert.equal(emptyRes.view.until, "2027-01-01");
      assert.equal(emptyRes.view.totals.totalEvents, 0);
      assert.equal(emptyRes.view.totals.assigned, 0);
      assert.equal(emptyRes.view.totals.acceptanceRate, null);
      assert.deepEqual(emptyRes.view.clients, []);
    }

    // 4. D1 read failure is swallowed cleanly and logs content-free error code only.
    const logged: string[] = [];
    const origLog = console.log;
    console.log = (msg?: unknown) => { logged.push(String(msg ?? "")); };
    let errRes;
    try {
      const brokenDb = {
        prepare() {
          return {
            bind() {
              return {
                async all() {
                  const err = new Error("D1_READ_FAILED secret_detail=xyz");
                  (err as Error & { code: string }).code = "D1_READ_ERR";
                  throw err;
                },
              };
            },
          };
        },
      } as unknown as D1Database;
      errRes = await agentIndexView({ AGENT_INDEX: brokenDb, AGENT_INDEX_COLLECT: "true" }, NOW);
    } finally {
      console.log = origLog;
    }
    assert.deepEqual(errRes, { state: "error" });
    assert.equal(logged.length, 1);
    const parsed = JSON.parse(logged[0]) as Record<string, unknown>;
    assert.equal(parsed.evt, "agent_index_read_failed");
    assert.equal(parsed.code, "D1_READ_ERR");
    assert.ok(!logged[0].includes("secret_detail"));
  });

  it("queries only the trailing 30 UTC days, separates 'any', applies minClientCount roll-up, and aggregates answer buckets", async () => {
    const mock = createMockAgentIndexD1();

    // Outside trailing 30-day window (must be excluded):
    insertCount(mock.db, "2026-12-02", "agent_assigned", AGENT_INDEX_ANY_CLIENT, 999);
    insertCount(mock.db, "2026-12-02", "agent_claimed", "claude-code", 500);
    insertCount(mock.db, "2027-01-02", "agent_claimed", "claude-code", 500);

    // Generic assignment sentinel `"any"` (below 100, yet MUST stay separate from per-client rows and `"other"`):
    insertCount(mock.db, "2026-12-03", "agent_assigned", AGENT_INDEX_ANY_CLIENT, 15);
    insertCount(mock.db, "2027-01-01", "agent_assigned", AGENT_INDEX_ANY_CLIENT, 27);

    // Named client above threshold: claude-code (totalEvents = 100 + 80 + 60 + 20 = 260 >= 100).
    insertCount(mock.db, "2026-12-03", "agent_claimed", "claude-code", 40);
    insertCount(mock.db, "2026-12-20", "agent_claimed", "claude-code", 60);
    insertCount(mock.db, "2026-12-20", "agent_handed_off", "claude-code", 80);
    insertCount(mock.db, "2026-12-25", "agent_accepted", "claude-code", 60);
    insertCount(mock.db, "2026-12-25", "agent_sent_back", "claude-code", 20);
    insertCount(mock.db, "2026-12-25", "agent_answer_under_5m", "claude-code", 30);
    insertCount(mock.db, "2026-12-25", "agent_answer_5m_to_1h", "claude-code", 25);
    insertCount(mock.db, "2026-12-25", "agent_answer_1h_to_24h", "claude-code", 15);
    insertCount(mock.db, "2026-12-25", "agent_answer_1d_to_7d", "claude-code", 7);
    insertCount(mock.db, "2026-12-25", "agent_answer_over_7d", "claude-code", 3);

    // Exact threshold boundary: codex (totalEvents = 50 + 30 + 15 + 5 = 100 === minClientCount -> kept).
    insertCount(mock.db, "2026-12-28", "agent_claimed", "codex", 50);
    insertCount(mock.db, "2026-12-28", "agent_handed_off", "codex", 30);
    insertCount(mock.db, "2026-12-28", "agent_accepted", "codex", 15);
    insertCount(mock.db, "2026-12-28", "agent_sent_back", "codex", 5);
    insertCount(mock.db, "2026-12-28", "agent_answer_under_5m", "codex", 12);
    insertCount(mock.db, "2026-12-28", "agent_answer_1h_to_24h", "codex", 8);

    // Just below threshold: cursor (totalEvents = 40 + 30 + 20 + 9 = 99 < 100 -> rolled into "other",
    // even though adding its 29 answer-bucket rows would exceed 100).
    insertCount(mock.db, "2026-12-29", "agent_claimed", "cursor", 40);
    insertCount(mock.db, "2026-12-29", "agent_handed_off", "cursor", 30);
    insertCount(mock.db, "2026-12-29", "agent_accepted", "cursor", 20);
    insertCount(mock.db, "2026-12-29", "agent_sent_back", "cursor", 9);
    insertCount(mock.db, "2026-12-29", "agent_answer_5m_to_1h", "cursor", 19);
    insertCount(mock.db, "2026-12-29", "agent_answer_over_7d", "cursor", 10);

    // Small client: windsurf (totalEvents = 10 + 5 + 4 + 1 = 20 < 100 -> rolled into "other").
    insertCount(mock.db, "2026-12-30", "agent_claimed", "windsurf", 10);
    insertCount(mock.db, "2026-12-30", "agent_handed_off", "windsurf", 5);
    insertCount(mock.db, "2026-12-30", "agent_accepted", "windsurf", 4);
    insertCount(mock.db, "2026-12-30", "agent_sent_back", "windsurf", 1);
    insertCount(mock.db, "2026-12-30", "agent_answer_1d_to_7d", "windsurf", 5);

    const res = await agentIndexView({ AGENT_INDEX: mock.d1, AGENT_INDEX_COLLECT: "true" }, NOW);
    assert.equal(res.state, "ok");
    if (res.state !== "ok") return;
    const { view } = res;

    assert.equal(view.since, "2026-12-03");
    assert.equal(view.until, "2027-01-01");
    assert.equal(view.minClientCount, 100);
    assert.equal(view.rolledUpClients, 2);

    // Clients: claude-code (260), codex (100), other (99 + 20 = 119, always last).
    // Neither "any", "cursor", nor "windsurf" appears as a client row.
    assert.deepEqual(view.clients.map((c) => c.client), ["claude-code", "codex", "other"]);

    const claude = view.clients[0];
    assert.equal(claude.claimed, 100);
    assert.equal(claude.handedOff, 80);
    assert.equal(claude.accepted, 60);
    assert.equal(claude.sentBack, 20);
    assert.equal(claude.totalEvents, 260);
    assert.equal(claude.acceptanceRate, 0.75);
    assert.equal(claude.isOther, false);

    const codex = view.clients[1];
    assert.equal(codex.totalEvents, 100);
    assert.equal(codex.acceptanceRate, 0.75);
    assert.equal(codex.isOther, false);

    const other = view.clients[2];
    assert.equal(other.isOther, true);
    assert.equal(other.claimed, 50);
    assert.equal(other.handedOff, 35);
    assert.equal(other.accepted, 24);
    assert.equal(other.sentBack, 10);
    assert.equal(other.totalEvents, 119);
    assert.equal(other.acceptanceRate, 24 / 34);
    assert.deepEqual(other.answerBuckets, {
      agent_answer_under_5m: 0,
      agent_answer_5m_to_1h: 19,
      agent_answer_1h_to_24h: 0,
      agent_answer_1d_to_7d: 5,
      agent_answer_over_7d: 10,
    });

    // Overall window totals:
    assert.equal(view.totals.assigned, 42);
    assert.equal(view.totals.claimed, 200);
    assert.equal(view.totals.handedOff, 145);
    assert.equal(view.totals.accepted, 99);
    assert.equal(view.totals.sentBack, 35);
    assert.equal(view.totals.answers, 134);
    assert.equal(view.totals.acceptanceRate, 99 / 134);
    assert.deepEqual(view.totals.answerBuckets, {
      agent_answer_under_5m: 42,
      agent_answer_5m_to_1h: 44,
      agent_answer_1h_to_24h: 23,
      agent_answer_1d_to_7d: 12,
      agent_answer_over_7d: 13,
    });
    assert.equal(view.totals.answerBucketTotal, 134);
  });

  it("keeps 'any' out of 'other' even when no per-client rows exist", () => {
    const view = summarizeAgentIndex(
      [{ agent_client: AGENT_INDEX_ANY_CLIENT, metric: "agent_assigned", total: 12 }],
      { since: "2026-12-03", until: "2027-01-01" },
    );
    assert.equal(view.totals.assigned, 12);
    assert.equal(view.totals.totalEvents, 12);
    assert.deepEqual(view.clients, []);
    assert.equal(view.rolledUpClients, 0);
  });

  it("renders the Agent index card on /admin/product with empty states, SVG chart, escaped slugs, and zero JS", () => {
    const baseView = {
      admin: "mz@example.com",
      accounts: [],
      links: [],
      uses: [],
      signups: null,
      query: "",
      emailSignups: [],
      emailUserId: null,
      history: [],
      traffic: { state: "off" as const },
      releases: [],
      now: NOW,
    };

    // Unbound state.
    const unboundHtml = renderAdmin("product", { ...baseView, agentIndex: { state: "unbound" } });
    assert.match(unboundHtml, /<h2>Agent index<\/h2>/);
    assert.match(unboundHtml, /AGENT_INDEX/);
    assert.match(unboundHtml, /not bound/);
    assert.doesNotMatch(unboundHtml, /<script/i);

    // Paused (AGENT_INDEX_COLLECT off) state.
    const offHtml = renderAdmin("product", { ...baseView, agentIndex: { state: "off" } });
    assert.match(offHtml, /AGENT_INDEX_COLLECT/);
    assert.match(offHtml, /paused/);
    assert.doesNotMatch(offHtml, /<script/i);

    // Error state renders warning note without breaking /admin/product.
    const errHtml = renderAdmin("product", { ...baseView, agentIndex: { state: "error" } });
    assert.match(errHtml, /class="note warn"/);
    assert.match(errHtml, /does not answer/);
    assert.match(errHtml, /<h2>Appearance<\/h2>/);

    // Empty ok state.
    const emptyView = summarizeAgentIndex([], { since: "2026-12-03", until: "2027-01-01" });
    const emptyHtml = renderAdmin("product", { ...baseView, agentIndex: { state: "ok", view: emptyView } });
    assert.match(emptyHtml, /No opt-in agent index counts in the last 30 days/);

    // Populated view with a hostile client slug above threshold and a small client rolled into Other.
    const populated = summarizeAgentIndex(
      [
        { agent_client: AGENT_INDEX_ANY_CLIENT, metric: "agent_assigned", total: 320 },
        { agent_client: "claude-code", metric: "agent_claimed", total: 120 },
        { agent_client: "claude-code", metric: "agent_handed_off", total: 90 },
        { agent_client: "claude-code", metric: "agent_accepted", total: 60 },
        { agent_client: "claude-code", metric: "agent_sent_back", total: 20 },
        { agent_client: "claude-code", metric: "agent_answer_under_5m", total: 35 },
        { agent_client: "claude-code", metric: "agent_answer_5m_to_1h", total: 20 },
        { agent_client: "claude-code", metric: "agent_answer_1h_to_24h", total: 15 },
        { agent_client: "claude-code", metric: "agent_answer_1d_to_7d", total: 6 },
        { agent_client: "claude-code", metric: "agent_answer_over_7d", total: 4 },
        { agent_client: "<script>alert(1)</script>", metric: "agent_claimed", total: 150 },
        { agent_client: "tiny-private-client", metric: "agent_claimed", total: 12 },
      ],
      { since: "2026-12-03", until: "2027-01-01" },
    );

    const html = renderAdmin("product", { ...baseView, agentIndex: { state: "ok", view: populated } });
    assert.match(html, /<h2>Agent index<\/h2>/);
    assert.match(html, /320.*assigned to an agent, 30 days/s);
    assert.match(html, /Claude Code/);
    assert.match(html, />Other<\/td>/);
    assert.ok(!html.includes("tiny-private-client"), "below-threshold client slug must never appear in rendered HTML");
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "client slugs must be HTML-escaped");
    assert.doesNotMatch(html, /<script/i, "admin page must remain strictly script-free");
    assert.match(PAGE_HEADERS["Content-Security-Policy"], /default-src 'none'/);

    // Inline SVG chart with <title> tooltips and all 5 bucket labels.
    const sectionHtml = agentIndexSection({ state: "ok", view: populated });
    assert.match(sectionHtml, /<svg[^>]+role="img"/);
    assert.match(sectionHtml, /<title>&lt;5m: 35 \(44%\)<\/title>/);
    for (const bucket of AGENT_INDEX_ANSWER_BUCKETS) {
      assert.ok(sectionHtml.includes(bucket.label.replace("<", "&lt;")), `expected bucket label ${bucket.label}`);
    }

    // Label helper maps canonical logos and sentinels.
    assert.equal(agentClientLabel("claude-code"), "Claude Code");
    assert.equal(agentClientLabel("openai"), "ChatGPT");
    assert.equal(agentClientLabel("agent-key"), "Agent key");
    assert.equal(agentClientLabel("other"), "Other");
    assert.equal(agentClientLabel("unknown"), "Unknown");
    assert.equal(agentClientLabel("custom-mcp"), "custom-mcp");
  });
});
