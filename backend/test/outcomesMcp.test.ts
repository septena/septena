import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// The MCP fields of the outcome record (ADR 0099, docs/AGENT_SURFACE_SPEC.md
// "Outcomes"): `proposal_source`, `outcomes`, `kind`, `askStreaks`, `ask_kind`.

const { previewMcpHandler } = await import("../src/shadow/mcp.ts");
const { sha256Base64Url } = await import("../src/util.ts");
const { sealProposalSource } = await import("../src/shadow/proposalSource.ts");

const KEY = Buffer.alloc(32, 7).toString("base64");
const HUMAN = "app:ios";
const FAM = "fam-1";
const GROUP = "clinic-example.org";
const ZERO = { accepted: 0, dismissed: 0, retitled: 0 };
type Json = Record<string, any>;

async function harness(opts: { areas?: string[]; key?: string } = {}) {
  const h = await createTestTaskStore();
  const { store, db } = h;
  store.recordConnection(FAM, "client-1", "Claude", "tasks:read tasks:write");
  store.push([{ clientOpId: "area_1", op: "upsert", entity: "area", id: "a-work", fields: { title: "Work" } }] as never, HUMAN);
  store.setConnectionAccess(FAM, { level: "full", ...(opts.areas ? { areas: opts.areas } : {}) } as never);
  const kv = () => {
    const map = new Map<string, string>();
    return { async get(k: string) { return map.get(k) ?? null; }, async put(k: string, v: string) { map.set(k, v); }, async delete(k: string) { map.delete(k); } };
  };
  const tokens = kv();
  const sent: string[] = []; // everything the Worker gives the store
  const env = {
    API_PUBLIC_URL: "https://api.septena.app", ENTITLEMENT_ENFORCE: "false", SESSION_SIGNING_KEY: "key" in opts ? opts.key : KEY,
    TOKENS: tokens, STATE: kv(), CLIENTS: kv(),
    TASK_STORE: {
      idFromName: (name: string) => name,
      get: () => new Proxy({}, {
        get: (_t, prop: string) => async (...args: unknown[]) => {
          sent.push(JSON.stringify([prop, args]));
          return (store as unknown as Record<string, (...a: unknown[]) => unknown>)[prop](...args);
        },
      }),
    },
  } as never;
  const token = "sm1.outcomes_mcp_test_token";
  await tokens.put(`v2:access:${await sha256Base64Url(token)}`, JSON.stringify({
    userId: "u1", clientId: "client-1", familyId: FAM, scope: "tasks:read tasks:write", expiresAt: Date.now() + 3600_000,
  }));
  const raw = async (name: string, args: Json = {}) => {
    const req = new Request("https://api.septena.app/mcp", {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: name === "tools/list" ? name : "tools/call", params: { name, arguments: args } }),
    });
    const c = { req: { header: (k: string) => req.headers.get(k) ?? undefined, raw: req, json: () => req.json() }, env };
    return (await (await previewMcpHandler(c as never)).json() as Json).result as Json;
  };
  const call = async (name: string, args: Json = {}): Promise<Json> => {
    const r = await raw(name, args);
    assert.ok(!r.isError, `${name}: ${r.content?.[0]?.text}`);
    return JSON.parse(r.content[0].text) as Json;
  };
  const human = (ops: object[]) => {
    for (const r of store.push(ops.map((op, i) => ({ clientOpId: `h_${Date.now()}_${i}_${Math.random().toString(36).slice(2)}`, ...op })) as never, HUMAN).result.results) {
      assert.equal(r.status, "applied", JSON.stringify(r));
    }
  };
  /// Every value in every table.
  const dump = () => JSON.stringify((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
    .map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]), (_k, v) => (typeof v === "bigint" ? String(v) : v));
  return { ...h, env, raw, call, human, dump, sent };
}

const question = (kind?: string) => ({
  header: "File", question: "File it?", options: [{ label: "Yes", recommended: true }, { label: "No" }], ...(kind ? { kind } : {}),
});
const ask = (id: string, ...questions: object[]) => ({ id, turn: { role: "provider", step: "decide", questions } });

async function captureLogs<T>(run: () => Promise<T>): Promise<{ value: T; logs: string }> {
  const lines: unknown[] = [];
  const kept = { log: console.log, warn: console.warn, error: console.error };
  for (const k of ["log", "warn", "error"] as const) console[k] = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
  try { return { value: await run(), logs: lines.join("\n") }; } finally { Object.assign(console, kept); }
}

describe("proposal_source and outcomes", () => {
  it("returns how the user answered, for the source and for the group", async () => {
    const { call, human } = await harness();
    const source = { source: "email", group: GROUP };
    for (let i = 0; i < 3; i++) {
      const made = await call("tasks_create", { title: `Proposal ${i}`, proposal_source: source });
      assert.deepEqual(Object.keys(made).sort(), Object.keys(await call("tasks_create", { title: `Plain ${i}` })).sort(), "the result is the plain one");
      human([{ op: "delete", entity: "task", id: made.id }]);
    }
    const kept = await call("tasks_create", { title: "Kept", proposal_source: source, refs: [{ key: "email:<kept@x.org>", role: "from" }] });
    const key = "email:<new@x.org>";
    // Another spelling is the same group.
    const both = await call("tasks_find_by_ref", { key, proposal_source: { source: "email", group: "  Clinic-Example.ORG " } });
    assert.deepEqual(both.outcomes, {
      windowDays: 90, source: { ...ZERO, dismissed: 3 }, group: { ...ZERO, dismissed: 3, dismissedInARow: 3 },
    });
    human([{ op: "upsert", entity: "task", id: kept.id, fields: { acknowledgedAt: new Date().toISOString() } }]);
    const sourceOnly = await call("tasks_find_by_ref", { key, proposal_source: { source: "email" } });
    assert.deepEqual(sourceOnly.outcomes, { windowDays: 90, source: { accepted: 1, dismissed: 3, retitled: 0 } });
  });

  it("changes nothing for a call without it, and counts no user request", async () => {
    const { call, human } = await harness();
    const found = await call("tasks_find_by_ref", { key: "email:<a@x.org>" });
    assert.deepEqual(Object.keys(found), ["key", "kind", "tasks", "total"]);
    const own = await call("tasks_create", { title: "Asked for", origin: "user_request", proposal_source: { source: "chat" } });
    human([{ op: "delete", entity: "task", id: own.id }]);
    assert.deepEqual((await call("tasks_find_by_ref", { key: "email:<a@x.org>", proposal_source: { source: "chat" } })).outcomes, { windowDays: 90, source: ZERO });
  });

  it("gives an agent without the Inbox no outcomes, and one with it the outcomes", async () => {
    const args = { key: "email:<a@x.org>", proposal_source: { source: "email", group: GROUP } };
    assert.equal("outcomes" in await (await harness({ areas: ["a-work"] })).call("tasks_find_by_ref", args), false);
    const { NO_AREA } = await import("../src/store/agentAccess.ts");
    assert.ok((await (await harness({ areas: ["a-work", NO_AREA] })).call("tasks_find_by_ref", args)).outcomes);
  });

  it("refuses a bad source without repeating it", async () => {
    const { raw, store, dump, sent } = await harness();
    const secret = "anna@clinic-example.org";
    const bad = [
      { source: "email", group: secret }, { source: secret }, { source: "chat", group: secret.padEnd(201, "x") },
      { source: "chat", group: "  " }, { source: "issues", group: [secret] }, secret, { group: secret },
    ];
    for (const proposal_source of bad) {
      for (const [name, args] of [["tasks_create", { title: "T", idempotency_key: "k-bad" }], ["tasks_find_by_ref", { key: "email:<a@x.org>" }]] as const) {
        const { value, logs } = await captureLogs(() => raw(name, { ...args, proposal_source }));
        assert.equal(value.isError, true);
        assert.equal(value.structuredContent.error.code, "invalid_arguments");
        assert.match(value.content[0].text, /proposal_source/);
        assert.doesNotMatch(JSON.stringify(value) + logs, /anna|clinic/);
      }
    }
    assert.match((await raw("tasks_create", { title: "T", proposal_source: bad[0] })).content[0].text, /never an address/);
    assert.equal(store.readTasks("open", 10).rows.length, 0);
    assert.doesNotMatch(dump() + sent.join(), /anna|clinic/);
  });

  it("keeps the plain group out of every table, store call, log line and result", async () => {
    const { raw, call, dump, sent, db } = await harness();
    const args = { title: "Call back", idempotency_key: "k-1", proposal_source: { source: "email", group: GROUP } };
    const { value, logs } = await captureLogs(async () => [
      await raw("tasks_create", args),
      await raw("tasks_create", args), // a replay
      await raw("tasks_create", { ...args, title: "Other body" }), // a conflict
      await raw("tasks_update", { id: "missing", title: "x", idempotency_key: "k-2", proposal_source: args.proposal_source }),
      await raw("tasks_find_by_ref", { key: "email:<a@x.org>", proposal_source: args.proposal_source }),
      await raw("tasks_find_by_ref", { key: "not a key", proposal_source: args.proposal_source }),
    ]);
    assert.deepEqual(value[0], value[1]);
    assert.equal(value[2].structuredContent.error.code, "idempotency_conflict");
    assert.match(logs, /preview_tool_call/);
    for (const text of [dump(), sent.join("\n"), logs, JSON.stringify(value)]) {
      assert.doesNotMatch(text, /clinic-example/i);
    }
    assert.match((db.prepare("SELECT groupHash FROM proposal_sources").get() as { groupHash: string }).groupHash, /^[0-9a-f]{32}$/);
    // The hash kept under the key is not a plain hash of the body: who holds
    // the store alone cannot test a guess.
    const { bodyHash } = await import("../src/idempotency.ts");
    const plain = await bodyHash("mcp:tasks_create", { title: args.title, proposal_source: args.proposal_source });
    assert.notEqual((db.prepare("SELECT hash FROM idempotency_keys WHERE key = 'k-1'").get() as { hash: string }).hash, plain);
    assert.ok((await call("tasks_find_by_ref", { key: "email:<a@x.org>", proposal_source: args.proposal_source })).outcomes.group);
  });

  it("binds the hash to the account, the source and the signing key", async () => {
    const env = (key: string) => ({ SESSION_SIGNING_KEY: key }) as never;
    const p = { source: "email" as const, group: GROUP };
    const hashes = await Promise.all([
      sealProposalSource(env(KEY), "u1", p), sealProposalSource(env(KEY), "u2", p), sealProposalSource(env(KEY), "u1", { ...p, source: "chat" }),
      sealProposalSource(env(Buffer.alloc(32, 8).toString("base64")), "u1", p),
    ]);
    assert.equal(new Set(hashes.map((h) => h!.groupHash)).size, 4);
    assert.deepEqual(await sealProposalSource(env(KEY), "u1", p), hashes[0]);
  });

  it("still creates and finds with no usable signing key, without outcomes", async () => {
    for (const key of [undefined, "", "%%%", "c2hvcnQ="]) {
      const { call, db, dump } = await harness({ key });
      const proposal_source = { source: "email", group: GROUP };
      assert.ok((await call("tasks_create", { title: "Made", proposal_source, idempotency_key: "k" })).id);
      assert.equal("outcomes" in await call("tasks_find_by_ref", { key: "email:<a@x.org>", proposal_source }), false);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM proposal_sources").get()!.n, 0);
      assert.doesNotMatch(dump(), /clinic-example/);
    }
  });
});

describe("question kinds and ask streaks", () => {
  it("takes a question with and without a kind, and no reader gets the kind", async () => {
    const { call, raw, store } = await harness();
    const { id } = await call("tasks_create", { title: "Work", origin: "user_request" });
    await call("tasks_thread_append", ask(id, question("file-task"), question()));
    const { conversation } = await call("tasks_thread_get", { id });
    assert.deepEqual(conversation.thread[0].questions, [question(), question()]);
    assert.doesNotMatch(JSON.stringify([conversation, store.pull(0, 500)]), /file-task|askKind/);
    for (const kind of ["File Task", "x".repeat(41), ""]) {
      const r = await raw("tasks_thread_append", ask(id, { ...question(), kind }));
      assert.equal(r.structuredContent.error.code, "invalid_arguments", kind);
    }
  });

  it("returns askStreaks after 5, to the asking connection only, and an undo of an ask_kind change ends it", async () => {
    const { call, raw, human, store } = await harness();
    const { id } = await call("tasks_create", { title: "Work", origin: "user_request" });
    for (let i = 0; i < 5; i++) {
      assert.equal("askStreaks" in await call("tasks_orientation"), false);
      const { seq } = await call("tasks_thread_append", ask(id, question("file-task")));
      human([{ op: "appendTurn", taskId: id, turn: { role: "user", step: "decide", answers: [{ chosen: ["Yes"] }], inReplyTo: seq, ts: new Date().toISOString() } }]);
    }
    const guide = await call("tasks_orientation");
    assert.deepEqual(guide.askStreaks, ["file-task"]);
    const claim = await call("tasks_claim", { id, agent: "claude" });
    assert.deepEqual(claim.askStreaks, ["file-task"]);
    // No counts, and never the `work` record.
    assert.doesNotMatch(JSON.stringify([guide, claim]), /sent_back|held_applied|"changed"|other_option/);
    assert.deepEqual(store.askStreaks("fam-other"), []);

    assert.equal((await raw("tasks_update", { id, title: "x", ask_kind: "Not a kind" })).structuredContent.error.code, "invalid_arguments");
    await call("tasks_update", { id, title: "Filed", ask_kind: "file-task" });
    const change = store.connectionActivity(FAM, 50).find((c) => c.kind === "change" && c.id === id) as { rev: number };
    assert.equal(store.undoAgentChange(FAM, change.rev, HUMAN).status, "undone");
    assert.equal("askStreaks" in await call("tasks_claim", { id, agent: "claude" }), false);
  });

  it("lists the fields on the tools that take them", async () => {
    const { raw } = await harness();
    const props = Object.fromEntries((await raw("tools/list")).tools.map((t: Json) => [t.name, Object.keys(t.inputSchema.properties ?? {})])) as Record<string, string[]>;
    const having = (field: string) => Object.keys(props).filter((n) => props[n].includes(field)).sort();
    assert.deepEqual(having("proposal_source"), ["tasks_create", "tasks_find_by_ref"]);
    const without = having("idempotency_key").filter((n) => !props[n].includes("ask_kind"));
    assert.deepEqual(without, ["tasks_checklist_delete", "tasks_claim", "tasks_delete", "tasks_release", "tasks_thread_append", "tasks_verify_receipt"]);
    assert.deepEqual(having("ask_kind").filter((n) => !props[n].includes("idempotency_key")), []);
  });
});
