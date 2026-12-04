#!/usr/bin/env node
// Load script for the backend capacity targets (ADR 0074 section 7,
// docs/BACKEND_CAPACITY.md). Plain Node ESM, no dependencies.
//
//   node scripts/load-test.mjs --target http://localhost:8787 --phase signin
//   node scripts/load-test.mjs --target http://localhost:8787 --phase push --tokens-file tokens.json
//   node scripts/load-test.mjs --target https://septena-load.example.workers.dev --phase all --tokens-file tokens.json
//
// NEVER run it against production. The script refuses api.septena.app and
// every *.septena.app host, with no override. The target is a required flag
// (--target) or the LOAD_TARGET variable. There is no default, so a person
// always names the server.
//
// Phases:
//   signin  A burst of POST /v1/auth/email/start, one distinct address per
//           request, --rate per second for --seconds. It measures the sign-in
//           start path (IP limit in RateLimitStore, code in IdentityStore
//           shard). The code is mailed, so this script cannot verify it.
//   push    One account: --rate pushes per second (one task upsert each) and
//           --pull-rate pulls per second on GET /v1/sync/pull.
//   many    --accounts accounts in parallel, each at --rate pushes and
//           --pull-rate pulls per second.
//   all     signin, then push, then many.
//
// push and many need session tokens: --tokens-file, a JSON array of access
// tokens (strings) or of { "accessToken": "..." } objects. One token is one
// account. An access token lives 1 hour (ACCESS_TTL_S).
//
// Output: one JSON line per phase, with latency percentiles, the status
// counts and the first failure. The first failure names the route and the
// Durable Object that route touches, so a run reports the first object that
// fails.

import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const USAGE = `usage: node scripts/load-test.mjs --target <url> [--phase signin|push|many|all]
  [--rate N] [--pull-rate N] [--seconds N] [--accounts N]
  [--tokens-file path] [--spread-ips] [--timeout-ms N]
defaults: --phase all, --seconds 10; --rate 100 (signin) or 10 (push, many);
  --pull-rate 10 (push) or 1 (many); --accounts 20
--spread-ips sets a distinct CF-Connecting-IP per sign-in. Only wrangler dev
honours it: the Cloudflare edge overwrites that header.`;

// ---- the production guard ----

/// Returns the reason a target is refused, or null when it is allowed.
export function refuseTarget(raw) {
  let url;
  try { url = new URL(raw); } catch { return `not a URL: ${raw}`; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return `not an http or https URL: ${raw}`;
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (host === "septena.app" || host.endsWith(".septena.app")) {
    return `${host} is production. This script never runs against septena.app or any *.septena.app host.`;
  }
  return null;
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--spread-ips") { out.spreadIps = true; continue; }
    if (a === "--help" || a === "-h") { out.help = true; continue; }
    if (a.startsWith("--")) {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      out[a.slice(2)] = v;
    } else out._.push(a);
  }
  return out;
}

const num = (v, d) => {
  if (v === undefined) return d;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`bad number: ${v}`);
  return n;
};

// ---- measuring ----

const OBJECTS = {
  signin: "RateLimitStore shard (IP limit) and IdentityStore shard (email code) for the address",
  push: "TaskStore of the account (one object per account)",
  pull: "TaskStore of the account (one object per account)",
};

class Run {
  constructor(name) {
    this.name = name;
    this.started = Date.now();
    this.latencies = [];
    this.statuses = {};
    this.firstFailure = null;
    this.firstRefusal = null;
    this.sent = 0;
  }
  record(kind, status, ms, body) {
    this.latencies.push(ms);
    this.statuses[status] = (this.statuses[status] ?? 0) + 1;
    const at = Date.now() - this.started;
    // 429 is the backend refusing on purpose (a limit). 5xx, 4xx other than
    // the expected ones and a network error are failures.
    if (status === 429 && !this.firstRefusal) this.firstRefusal = { kind, status, atMs: at, object: OBJECTS[kind], body };
    const failed = status === "error" || (typeof status === "number" && status >= 500);
    if (failed && !this.firstFailure) {
      const overloaded = /durable object/i.test(String(body)) ? "Durable Object overloaded or reset. " : "";
      this.firstFailure = { kind, status, atMs: at, object: OBJECTS[kind], note: overloaded + String(body).slice(0, 200) };
    }
  }
  summary(extra = {}) {
    const l = [...this.latencies].sort((a, b) => a - b);
    const q = (p) => (l.length ? Math.round(l[Math.min(l.length - 1, Math.floor(l.length * p))]) : null);
    const seconds = (Date.now() - this.started) / 1000;
    return {
      phase: this.name,
      date: new Date().toISOString().slice(0, 10),
      sent: this.sent,
      seconds: Math.round(seconds * 10) / 10,
      achievedPerSecond: Math.round((this.sent / seconds) * 10) / 10,
      latencyMs: { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: l.length ? Math.round(l[l.length - 1]) : null },
      statuses: this.statuses,
      firstRefusal: this.firstRefusal,
      firstFailure: this.firstFailure ?? "none",
      ...extra,
    };
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/// Open loop: starts `rate` calls a second for `seconds`, in 100 ms ticks, and
/// does not wait for answers, so a slow server shows as queued latency. The
/// requests in flight at the end are awaited.
async function drive(rate, seconds, fire) {
  const pending = new Set();
  const tick = 100;
  const total = Math.round(rate * seconds);
  const t0 = Date.now();
  let started = 0;
  while (started < total) {
    const due = Math.min(total, Math.floor(((Date.now() - t0) / 1000) * rate) + 1);
    while (started < due) {
      const p = fire(started++).finally(() => pending.delete(p));
      pending.add(p);
    }
    await sleep(tick);
  }
  await Promise.all(pending);
}

function makeCaller(opts) {
  return async function call(run, kind, path, init) {
    run.sent++;
    const t = performance.now();
    try {
      const res = await fetch(opts.target + path, { ...init, signal: AbortSignal.timeout(opts.timeoutMs) });
      const text = res.ok ? "" : await res.text().catch(() => "");
      if (res.ok) await res.arrayBuffer().catch(() => {});
      run.record(kind, res.status, performance.now() - t, text);
      return res;
    } catch (e) {
      run.record(kind, "error", performance.now() - t, String(e?.name ?? e));
      return null;
    }
  };
}

const runId = randomBytes(4).toString("hex");
const opId = () => `lt${randomBytes(9).toString("base64url")}`;

// ---- phases ----

async function signin(opts, call) {
  const run = new Run("signin");
  await drive(opts.rate ?? 100, opts.seconds, (i) => {
    const headers = { "content-type": "application/json" };
    if (opts.spreadIps) headers["CF-Connecting-IP"] = `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
    return call(run, "signin", "/v1/auth/email/start", {
      method: "POST",
      headers,
      body: JSON.stringify({ email: `load-${runId}-${i}@example.test` }),
    });
  });
  return run.summary({ target: { signInsPerSecond: 100 }, rate: opts.rate ?? 100, spreadIps: !!opts.spreadIps });
}

function auth(token) {
  return { authorization: `Bearer ${token}`, "x-septena-client": "mac" };
}

async function syncOne(opts, call, run, token, pushRate, pullRate, seconds) {
  const headers = { ...auth(token), "content-type": "application/json" };
  const pushes = drive(pushRate, seconds, (i) =>
    call(run, "push", "/v1/sync/push", {
      method: "POST",
      headers,
      body: JSON.stringify({
        ops: [{ clientOpId: opId(), op: "upsert", entity: "task", id: `lt-${runId}-${i}`, fields: { title: `load ${i}`, status: "open" } }],
      }),
    }));
  const pulls = drive(pullRate, seconds, () =>
    call(run, "pull", "/v1/sync/pull?since=0&limit=50", { headers }));
  await Promise.all([pushes, pulls]);
}

async function push(opts, call, tokens) {
  const run = new Run("push");
  const rate = opts.rate ?? 10;
  const pullRate = opts.pullRate ?? 10;
  await syncOne(opts, call, run, tokens[0], rate, pullRate, opts.seconds);
  return run.summary({ target: { pushesPerSecondOnOneAccount: 10 }, rate, pullRate, accounts: 1 });
}

async function many(opts, call, tokens) {
  const run = new Run("many");
  const rate = opts.rate ?? 10;
  const pullRate = opts.pullRate ?? 1;
  const n = Math.min(opts.accounts, tokens.length);
  await Promise.all(tokens.slice(0, n).map((t) => syncOne(opts, call, run, t, rate, pullRate, opts.seconds)));
  return run.summary({ target: { accounts: 100000 }, rate, pullRate, accounts: n, note: n < opts.accounts ? `only ${n} tokens in the file` : undefined });
}

function readTokens(path) {
  const data = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(data)) throw new Error("--tokens-file must hold a JSON array");
  const tokens = data.map((t) => (typeof t === "string" ? t : t?.accessToken)).filter(Boolean);
  if (!tokens.length) throw new Error("--tokens-file holds no tokens");
  return tokens;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(USAGE); return; }
  const target = args.target ?? process.env.LOAD_TARGET;
  if (!target) { console.error(`refused: no target. Pass --target or set LOAD_TARGET.\n${USAGE}`); process.exit(2); }
  const refusal = refuseTarget(target);
  if (refusal) { console.error(`refused: ${refusal}`); process.exit(2); }

  const phase = args.phase ?? "all";
  if (!["signin", "push", "many", "all"].includes(phase)) { console.error(USAGE); process.exit(2); }
  const opts = {
    target: new URL(target).origin,
    seconds: num(args.seconds, 10),
    rate: args.rate === undefined ? undefined : num(args.rate),
    pullRate: args["pull-rate"] === undefined ? undefined : num(args["pull-rate"]),
    accounts: num(args.accounts, 20),
    spreadIps: !!args.spreadIps,
    timeoutMs: num(args["timeout-ms"], 15000),
  };
  const call = makeCaller(opts);
  const needsTokens = phase !== "signin";
  let tokens = [];
  if (needsTokens) {
    if (!args["tokens-file"]) { console.error("refused: push and many need --tokens-file (a JSON array of access tokens)."); process.exit(2); }
    tokens = readTokens(args["tokens-file"]);
  }
  console.error(`load-test target ${opts.target}, phase ${phase}, ${opts.seconds}s`);
  const phases = phase === "all" ? ["signin", "push", "many"] : [phase];
  for (const p of phases) {
    const result = p === "signin" ? await signin(opts, call) : p === "push" ? await push(opts, call, tokens) : await many(opts, call, tokens);
    console.log(JSON.stringify(result));
  }
}

import { fileURLToPath } from "node:url";
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1); });
}
