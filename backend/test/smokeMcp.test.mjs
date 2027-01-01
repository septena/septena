import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/smoke-mcp.mjs", import.meta.url));
const KEY = "sk1.test.smoke.secret";

// Runs the script against a stub MCP server; `answer` gives [status, result].
async function run(answer) {
  const calls = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const { id, params } = JSON.parse(raw);
      calls.push(params);
      const [status, result] = answer(params.name, calls.length);
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const env = { ...process.env, API: `http://127.0.0.1:${server.address().port}`, SMOKE_AGENT_KEY: KEY, SMOKE_RETRY_MS: "1", SMOKE_FORCE_FAIL: "" };
  const out = await new Promise((resolve) =>
    execFile(process.execPath, [SCRIPT], { env }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, text: stdout + stderr })),
  );
  server.close();
  assert.ok(!out.text.includes(KEY), "the key is never printed");
  return { ...out, calls };
}

const ok = [200, { content: [{ type: "text", text: JSON.stringify({ id: "t1" }) }] }];
const refused = (code) => [200, { isError: true, content: [{ type: "text", text: code }], structuredContent: { error: { code } } }];
const names = (calls) => calls.map((c) => c.name);

test("a good run creates, reads, updates and deletes one task", async () => {
  const r = await run(() => ok);
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(names(r.calls), ["tasks_create", "tasks_get", "tasks_update", "tasks_delete"]);
});

test("200 with isError and code internal fails at once", async () => {
  const r = await run(() => refused("internal"));
  assert.equal(r.code, 1, r.text);
  assert.deepEqual(names(r.calls), ["tasks_create"]);
});

test("the task is deleted when a middle step fails", async () => {
  const r = await run((name) => (name === "tasks_update" ? refused("internal") : ok));
  assert.equal(r.code, 1, r.text);
  assert.deepEqual(names(r.calls), ["tasks_create", "tasks_get", "tasks_update", "tasks_delete"]);
});

test("a 5xx is tried 3 times with the same idempotency_key", async () => {
  const r = await run(() => [503, {}]);
  assert.equal(r.code, 1, r.text);
  assert.equal(r.calls.length, 3);
  assert.equal(new Set(r.calls.map((c) => c.arguments.idempotency_key)).size, 1);
});
