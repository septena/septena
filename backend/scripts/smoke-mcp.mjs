#!/usr/bin/env node
// Writes through the public MCP endpoint after a deploy (#1926): create, read,
// update and delete one task in a dedicated smoke account. /health and reads
// can answer while every write fails (#1832).
//
//   SMOKE_AGENT_KEY=sk1.... node scripts/smoke-mcp.mjs
//   API=https://... overrides https://api.septena.app
//
// SMOKE_AGENT_KEY is an agent key of the smoke account (README, "Deploy smoke
// check"). It is never printed. Without it the script warns and skips.
// SMOKE_FORCE_FAIL=true fails after a good run, to test the alert mail.

import { randomUUID } from "node:crypto";

const API = process.env.API ?? "https://api.septena.app";
const KEY = process.env.SMOKE_AGENT_KEY ?? "";
const TRIES = 3;
const RETRY_MS = Number(process.env.SMOKE_RETRY_MS ?? 5000);

let rpcId = 0;

// Retries only a network error or a 5xx. The same arguments, so the same
// idempotency_key, go out each time. `code: internal` fails at once.
async function tool(name, args) {
  for (let attempt = 1; ; attempt++) {
    let status;
    let text = "";
    try {
      const res = await fetch(`${API}/mcp`, {
        method: "POST",
        headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }),
        signal: AbortSignal.timeout(30_000),
      });
      status = res.status;
      text = await res.text();
    } catch (e) {
      status = 0;
      text = String(e?.cause?.code ?? e?.name ?? "network error");
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    const result = body?.result;
    if (status >= 200 && status < 300 && result && !result.isError) return JSON.parse(result.content[0].text);

    const code = result?.structuredContent?.error?.code ?? body?.error?.code;
    const failure = new Error(`${name} -> ${status} ${text.slice(0, 300)}`);
    if (code === "internal" || (status !== 0 && status < 500) || attempt >= TRIES) throw failure;
    console.log(`${name}: try ${attempt} of ${TRIES} failed (${status || text}). Retrying.`);
    await new Promise((resolve) => setTimeout(resolve, attempt * RETRY_MS));
  }
}

async function smoke() {
  const title = `Deploy smoke check ${new Date().toISOString()} ${randomUUID().slice(0, 8)}`;
  const task = await tool("tasks_create", { title, origin: "user_request", idempotency_key: randomUUID() });
  if (!task?.id) throw new Error("tasks_create returned no task id");
  let failure;
  try {
    await tool("tasks_get", { id: task.id });
    await tool("tasks_update", { id: task.id, title: `${title} (updated)`, idempotency_key: randomUUID() });
  } catch (e) {
    failure = e;
  }
  try {
    await tool("tasks_delete", { id: task.id, idempotency_key: randomUUID() });
  } catch (e) {
    // The first fault is the one to report.
    if (failure) console.error(redact(`Also failed: ${e.message}`));
    failure ??= e;
  }
  if (failure) throw failure;
}

const redact = (text) => (KEY ? text.replaceAll(KEY, "[key]") : text);

if (!KEY) {
  console.log("::warning::Secret SMOKE_AGENT_KEY is missing. The MCP smoke check was skipped.");
} else {
  try {
    await smoke();
    if (process.env.SMOKE_FORCE_FAIL === "true") throw new Error("SMOKE_FORCE_FAIL is set: forced failure after a good run");
    console.log("MCP smoke check passed: create, get, update, delete.");
  } catch (e) {
    console.error(`::error::MCP smoke check failed: ${redact(e.message).replaceAll("\n", " ")}`);
    process.exitCode = 1;
  }
}
