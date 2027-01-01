import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createTestHarness } from "wrangler";
import { installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();
const { issueSession, storeFor } = await import("../src/api/session.ts");
const { grantRow } = await import("../src/entitlement/entitlement.ts");

// The real Worker, from wrangler.toml, in the real Workers runtime. The other
// tests run in Node against a stand-in for the Durable Object stub, and a
// stand-in accepts what the runtime refuses: on 2026-12-19 every agent write
// and every /v1/tasks write failed in production while all of them passed.
//
// Every tool in tools/list needs a call here. A new tool without one fails.

const server = createTestHarness({
  root: fileURLToPath(new URL("..", import.meta.url)),
  workers: [{ configPath: "./wrangler.toml", secrets: { SESSION_SIGNING_KEY: Buffer.alloc(32, 7).toString("base64") } }],
});
const API = "https://api.septena.app";
const DAY = "2027-01-20";

type Json = Record<string, any>;
interface Agent { id: string; key: string; app: Record<string, string> }

before(async () => { await server.listen(); });
after(async () => { await server.close(); });

async function connect(userId: string): Promise<Agent> {
  const env = await server.getWorker().getEnv() as never;
  const session = await issueSession(env, userId);
  await storeFor(env, userId).putEntitlement(grantRow("grant:runtime-test", "plus", null, "test", Date.now()), "admin"); // files need Plus
  const app = { Authorization: `Bearer ${session.accessToken}`, "Content-Type": "application/json" };
  const res = await server.fetch(`${API}/v1/access/keys`, { method: "POST", headers: app, body: JSON.stringify({ name: "runtime test" }) });
  assert.equal(res.status, 201);
  const { id, key } = await res.json() as { id: string; key: string };
  return { id, key, app };
}

async function rpc(agent: Agent, method: string, params: Json): Promise<Json> {
  const res = await server.fetch(`${API}/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${agent.key}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return await res.json() as Json;
}

/// Calls every tool once, in an order that gives each one something to act on.
async function callEveryTool(agent: Agent, areaId: string): Promise<Set<string>> {
  const called = new Set<string>();
  const call = async (name: string, args: Json = {}): Promise<Json> => {
    called.add(name);
    const { result, error } = await rpc(agent, "tools/call", { name, arguments: args });
    assert.ok(result && !result.isError, `${name}: ${error?.message ?? result?.content?.[0]?.text}`);
    return JSON.parse(result.content[0].text) as Json;
  };
  const task = async (title: string) => (await call("tasks_create", { title, area: areaId, origin: "user_request" })).id as string;

  await call("tasks_orientation");
  const project = (await call("tasks_project_create", { title: "Runtime project", area: areaId })).id as string;
  await call("tasks_project_update", { id: project, title: "Runtime project 2" });
  await call("tasks_area_update", { id: areaId, title: "Runtime area 2" });
  await call("tasks_heading_create", { project, title: "Later" });
  const notes = { container: "project", id: project };
  await call("tasks_notes_log", { ...notes, baseNoteRev: (await call("tasks_project_get", { id: project })).noteRev ?? 0, text: "Logged." });
  await call("tasks_notes_propose", { ...notes, brief: "A brief.", why: "test" });
  await call("tasks_notes_history", notes);
  const area = { container: "area", id: areaId };
  await call("tasks_notes_write", { ...area, baseNoteRev: 0, body: "## Log\n- Written.", why: "test" });
  await call("tasks_personal_brief_write", { brief: "Focus: ship cleanly.", why: "test" });

  const id = await task("Runtime task");
  await call("tasks_update", { id, title: "Edited", notes_append: "A line.", tags: ["runtime"], refs: [{ key: "https://septena.app/help" }] });
  await call("tasks_defer", { id, until: DAY });
  const read = await call("tasks_get", { id });
  assert.deepEqual([read.title, read.scheduled, read.notes], ["Edited", DAY, "A line."], "the writes are stored");
  await call("tasks_move_to_today", { id });
  await call("tasks_set_waiting", { id, waiting_on: "a reply" });
  await call("tasks_checklist_add", { task_id: id, items: ["Step"] });
  const step = (await call("tasks_get", { id })).checklist[0].id as string;
  await call("tasks_checklist_update", { id: step, checked: true });
  await call("tasks_checklist_delete", { id: step });
  const att = await call("tasks_attachment_add", { task_id: id, filename: "a.txt", content_type: "text/plain", base64: "aGk=" });
  called.add("tasks_attachment_get");
  const attRead = await rpc(agent, "tools/call", { name: "tasks_attachment_get", arguments: { task_id: id, attachment_id: att.id } });
  assert.ok(attRead.result && !attRead.result.isError, `tasks_attachment_get: ${attRead.error?.message ?? attRead.result?.content?.[0]?.text}`);
  assert.equal(attRead.result.content[0].text, "hi");

  const worked = await task("Agent task");
  await call("tasks_set_assignee", { id: worked, assignee: "claude" });
  await call("tasks_claim", { id: worked, agent: "runtime" });
  await call("tasks_thread_append", { id: worked, turn: { role: "provider", step: "work", note: "Did it." } });
  await call("tasks_set_acceptance", { id: worked, acceptance: "It works." });
  await call("tasks_set_artifact", { id: worked, artifact: { title: "Result", body: "Done." } });
  await call("tasks_set_handoff", { id: worked, handoff: { instruction: "Check it." } });
  await call("tasks_release", { id: worked, agent: "runtime", why: "done" });
  await call("tasks_set_endstate", { id: worked, endState: "needs_verify", note: "Check it." });
  await call("tasks_thread_get", { id: worked });

  // verify:auto task set by human app session, then closed by independent verifier receipt
  const autoTask = await task("Auto-verified task");
  const markAuto = await server.fetch(`${API}/v1/sync/push`, {
    method: "POST",
    headers: agent.app,
    body: JSON.stringify({
      ops: [{ clientOpId: `auto-mode-${autoTask}`, op: "upsert", entity: "task", id: autoTask, fields: { verificationMode: "auto" } }],
    }),
  });
  assert.equal(markAuto.status, 200);
  const verified = await call("tasks_verify_receipt", {
    taskId: autoTask,
    producer: "author-agent",
    verifier: "verifier-agent",
    check: "pnpm test",
    evidence: "all tests passed",
    rollback: "git revert HEAD",
  });
  assert.equal(verified.endState, "agent_verified_done");

  await call("tasks_complete", { id: await task("To complete") });
  await call("tasks_delete", { id: await task("To delete") });

  for (const name of ["tasks_list", "tasks_list_projects", "tasks_list_areas", "tasks_list_tags", "tasks_pending_reasoning", "tasks_agent_events", "tasks_activity"]) await call(name);
  await call("tasks_search", { query: "Edited" });
  await call("tasks_find_by_ref", { key: "https://septena.app/help" });
  await call("tasks_history", { id });
  return called;
}

async function newArea(agent: Agent): Promise<string> {
  const { result } = await rpc(agent, "tools/call", { name: "tasks_area_create", arguments: { title: "Runtime area" } });
  assert.ok(!result.isError, `tasks_area_create: ${result.content[0].text}`);
  return JSON.parse(result.content[0].text).id as string;
}

async function setAccess(agent: Agent, access: Json): Promise<void> {
  const res = await server.fetch(`${API}/v1/access/connections/${agent.id}`, { method: "PATCH", headers: agent.app, body: JSON.stringify(access) });
  assert.ok(res.ok, `set access: ${res.status} ${await res.text()}`);
}

describe("the Worker in the Workers runtime", () => {
  it("reports ok and a non-empty commit on GET /health (#1843)", async () => {
    const res = await server.fetch(`${API}/health`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
    const body = await res.json() as { ok?: unknown; commit?: unknown };
    assert.equal(body.ok, true);
    assert.equal(typeof body.commit, "string");
    assert.ok((body.commit as string).length > 0);
  });

  it("runs every connector tool for an agent that sees every list", async () => {
    const agent = await connect("u_runtime_full_1234567890");
    await setAccess(agent, { level: "full" });
    const called = await callEveryTool(agent, await newArea(agent)).then((s) => s.add("tasks_area_create"));
    const listed = (await rpc(agent, "tools/list", {})).result.tools.map((t: { name: string }) => t.name) as string[];
    assert.deepEqual(listed.filter((n) => !called.has(n)), [], "a tool has no call in this test");
  });

  it("runs them for an agent that sees one list", async () => {
    const agent = await connect("u_runtime_scoped_1234567890");
    await setAccess(agent, { level: "full" });
    const area = await newArea(agent);
    await setAccess(agent, { areas: [area] });
    await callEveryTool(agent, area);
  });

  // The counts sit in a savepoint inside the write's transaction, and a
  // failure there is only logged: this proves that the runtime takes it.
  it("counts agent outcomes (ADR 0099)", async () => {
    const userId = "u_runtime_outcomes_1234567890";
    const agent = await connect(userId);
    const { result } = await rpc(agent, "tools/call", { name: "tasks_create", arguments: { title: "Work", origin: "user_request" } });
    const id = JSON.parse(result.content[0].text).id as string;
    await rpc(agent, "tools/call", { name: "tasks_set_endstate", arguments: { id, endState: "needs_verify", note: "Check it." } });
    const store = storeFor(await server.getWorker().getEnv() as never, userId);
    const human = async (entity: "convo" | "task", fields: Json) => store.push([{ clientOpId: `runtime-${entity}-${Object.keys(fields)}-${fields.endState ?? ""}`, op: "upsert", entity, id, fields }], "app:test");
    await human("convo", { endState: "open" });
    await human("convo", { endState: "needs_verify" });
    await human("task", { status: "done" });
    const days = await store.workOutcomes(agent.id);
    const total = (k: "changed" | "accepted" | "sent_back") => days.reduce((n, d) => n + d[k], 0);
    assert.deepEqual([total("changed"), total("accepted"), total("sent_back")], [1, 1, 0]);

    // The connector's own fields, through the real RPC and the real crypto.
    const call = async (name: string, args: Json) => {
      const { result } = await rpc(agent, "tools/call", { name, arguments: args });
      assert.ok(!result.isError, `${name}: ${result.content[0].text}`);
      return JSON.parse(result.content[0].text) as Json;
    };
    const proposal_source = { source: "email", group: "example.org" };
    const proposal = await call("tasks_create", { title: "Proposed", proposal_source });
    await store.push([{ clientOpId: "runtime-dismiss", op: "delete", entity: "task", id: proposal.id }], "app:test");
    const { outcomes } = await call("tasks_find_by_ref", { key: "https://example.org/x", proposal_source });
    assert.deepEqual([outcomes.source.dismissed, outcomes.group.dismissedInARow], [1, 1]);
    const open = await call("tasks_create", { title: "Ask here", origin: "user_request" });
    await call("tasks_thread_append", { id: open.id, turn: { role: "provider", step: "decide", questions: [{ header: "File", question: "File it?", kind: "file-task", options: [{ label: "Yes" }, { label: "No" }] }] } });
    await call("tasks_update", { id: open.id, title: "Filed", ask_kind: "file-task" });
  });

  it("runs the task verbs of the watch, the widgets and the companion", async () => {
    const { app } = await connect("u_runtime_rest_1234567890");
    const post = async (path: string, body: Json = {}) => {
      const res = await server.fetch(`${API}/v1/tasks${path}`, { method: "POST", headers: app, body: JSON.stringify(body) });
      const text = await res.text();
      assert.ok(res.ok, `POST /v1/tasks${path}: ${res.status} ${text}`);
      return JSON.parse(text) as Json;
    };
    const { id } = await post("", { title: "From the watch" });
    for (const verb of ["today", "untoday", "tomorrow", "complete", "reopen", "cancel"]) await post(`/${id}/${verb}`);
    const again = await post("", { title: "Again", when: "today" });
    await post(`/${again.id}/defer`, { until: DAY });
    for (const path of ["", "/lists", "/widget?lists=smart:today"]) assert.equal((await server.fetch(`${API}/v1/tasks${path}`, { headers: app })).status, 200, path);
  });
});
