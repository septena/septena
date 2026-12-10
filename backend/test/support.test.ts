import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createTestSupportStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// Contact Support (ADR 0054, docs/SUPPORT_SPEC.md §5).

const { support, sweepSupport, MAX_PER_MINUTE, replyMail } = await import("../src/support/routes.ts");
const { buildSupportReplyPayload } = await import("../src/api/apns.ts");
const { intakeBody } = await import("../src/support/starlings.ts");
const { appIntakeKey, appIntakeSign: sign, appIntakeVerify: verify } = await import("../src/vendor/factory/app-intake.ts");
const { Hono } = await import("hono");

const KEY_HEX = "0123456789abcdef".repeat(4);
const KEY = appIntakeKey(KEY_HEX)!;
const supportKey = (n: number) => String.fromCharCode(65 + n).repeat(43);

async function harness(opts: { starlings?: (req: Request) => Promise<Response> } = {}) {
  const { store } = await createTestSupportStore();
  const kv = new Map<string, string>();
  const mails: { to: string; subject: string; text: string }[] = [];
  const sent: { headers: Headers; body: string }[] = [];
  const r2 = new Map<string, { bytes: Uint8Array; type?: string }>();
  const pushes: string[] = [];
  const env = {
    APP_INTAKE_KEY: KEY_HEX,
    API_PUBLIC_URL: "https://api.septena.app",
    ATTACHMENTS: {
      async put(k: string, v: Uint8Array, o?: { httpMetadata?: { contentType?: string } }) { r2.set(k, { bytes: v, type: o?.httpMetadata?.contentType }); },
      async delete(keys: string | string[]) { for (const k of [keys].flat()) r2.delete(k); },
    },
    STARLINGS_INTAKE_URL: "https://starlings.test/api/support/app-intake",
    STATE: {
      async get(k: string) { return kv.get(k) ?? null; },
      async put(k: string, v: string) { kv.set(k, v); },
    },
    SUPPORT_STORE: { idFromName: (n: string) => n, get: () => store },
    TASK_STORE: { idFromName: (n: string) => n, get: (id: string) => ({ async pushSupportReply() { pushes.push(id); } }) },
    EMAIL: { async send(m: { to: string; subject: string; text: string }) { mails.push(m); } },
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    sent.push({ headers: req.headers, body: await req.clone().text() });
    return opts.starlings ? opts.starlings(req) : new Response(JSON.stringify({ ok: true, thread_id: "gst_x" }), { status: 200 });
  }) as typeof fetch;
  const app = new Hono();
  app.route("/v1/support", support);
  const waits: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => waits.push(p), passThroughOnException() {}, props: {} };
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await app.fetch(new Request(`https://api.septena.app${path}`, init), env as never, ctx as never);
    await Promise.all(waits.splice(0));
    return res;
  };
  return { env, store, r2, call, mails, sent, pushes, restore: () => { globalThis.fetch = realFetch; } };
}

function post(body: unknown, key = supportKey(0)) {
  return {
    method: "POST",
    headers: { "content-type": "application/json", "X-Septena-Support-Key": key, "CF-Connecting-IP": "203.0.113.9" },
    body: JSON.stringify(body),
  };
}

async function signedReply(body: unknown, opts: { key?: ArrayBuffer; direction?: "reply" | "intake"; at?: number } = {}) {
  const raw = JSON.stringify(body);
  const ts = String(opts.at ?? Date.now());
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-starlings-timestamp": ts,
      "x-starlings-signature": await sign(opts.key ?? KEY, opts.direction ?? "reply", ts, raw),
    },
    body: raw,
  };
}

describe("support signatures", () => {
  it("match Starlings: hex HMAC-SHA256 of direction.timestamp.body, keyed with the decoded 32 bytes", async () => {
    const expected = createHmac("sha256", Buffer.from(KEY_HEX, "hex")).update("intake.1700000000000.{\"a\":1}").digest("hex");
    assert.equal(await sign(KEY, "intake", "1700000000000", "{\"a\":1}"), expected);
    const now = Date.now();
    const sig = await sign(KEY, "reply", String(now), "x");
    assert.equal(await verify(KEY, "reply", { timestamp: String(now), signature: sig, rawBody: "x", now }), true);
    assert.equal(await verify(KEY, "intake", { timestamp: String(now), signature: sig, rawBody: "x", now }), false);
    assert.equal(await verify(KEY, "reply", { timestamp: String(now - 6 * 60_000), signature: sig, rawBody: "x", now }), false);
  });

  it("send a report with platform, version and build when diagnostics are on, a message otherwise", () => {
    const base = { id: "m1", reporterRef: "install:abc", text: "Help", email: "a@example.com", name: null, source: "app" as const, screenshot: null };
    assert.deepEqual(intakeBody({ ...base, diagnostics: null }), {
      message_id: "m1", kind: "message", reporter: { ref: "install:abc", email: "a@example.com" }, text: "Help",
    });
    const report = intakeBody({ ...base, diagnostics: JSON.stringify({ platform: "macos", appVersion: "0.9.4", build: 2310, osVersion: "26.1", signedIn: false }) });
    assert.equal(report.kind, "report");
    assert.deepEqual(report.report, { platform: "macos", app_version: "0.9.4", build: 2310 });
    assert.equal(report.text, "Help\n\nOS 26.1 · signed out");
  });
});

describe("POST /v1/support/messages", () => {
  it("stores a signed-out message, forwards it signed, and a repeat adds nothing", async () => {
    const h = await harness();
    try {
      const id = crypto.randomUUID();
      const res = await h.call("/v1/support/messages", post({ message_id: id, text: "Sync stopped", email: "Sam@Example.com" }));
      assert.equal(res.status, 202);
      assert.equal(h.sent.length, 1);
      const sent = JSON.parse(h.sent[0]!.body);
      assert.equal(sent.message_id, id);
      assert.match(sent.reporter.ref, /^install:/);
      assert.equal(sent.reporter.email, "sam@example.com");
      const ts = h.sent[0]!.headers.get("x-starlings-timestamp")!;
      assert.equal(h.sent[0]!.headers.get("x-starlings-signature"), await sign(KEY, "intake", ts, h.sent[0]!.body));
      assert.equal((await h.store.conversation(sent.reporter.ref)).messages[0]!.state, "sent");

      assert.equal((await h.call("/v1/support/messages", post({ message_id: id, text: "Sync stopped", email: "sam@example.com" }))).status, 202);
      assert.equal(h.sent.length, 1);
    } finally { h.restore(); }
  });

  it("needs an email when signed out, a valid key, and a sender", async () => {
    const h = await harness();
    try {
      assert.equal((await h.call("/v1/support/messages", post({ message_id: crypto.randomUUID(), text: "Hi" }))).status, 400);
      assert.equal((await h.call("/v1/support/messages", post({ message_id: crypto.randomUUID(), text: "Hi", email: "a@b.co" }, "short"))).status, 400);
      const none = await h.call("/v1/support/messages", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      assert.equal(none.status, 401);
      assert.equal(h.sent.length, 0);
    } finally { h.restore(); }
  });

  it("refuses another sender's message id instead of returning their message", async () => {
    const h = await harness();
    try {
      const id = crypto.randomUUID();
      await h.call("/v1/support/messages", post({ message_id: id, text: "Mine", email: "a@b.co" }, supportKey(0)));
      const other = await h.call("/v1/support/messages", post({ message_id: id, text: "Theirs", email: "c@d.co" }, supportKey(1)));
      assert.equal(other.status, 409);
    } finally { h.restore(); }
  });

  it("rate limits a sender per minute", async () => {
    const h = await harness();
    try {
      for (let i = 0; i < MAX_PER_MINUTE; i++) {
        assert.equal((await h.call("/v1/support/messages", post({ message_id: crypto.randomUUID(), text: `m${i}`, email: "a@b.co" }))).status, 202);
      }
      assert.equal((await h.call("/v1/support/messages", post({ message_id: crypto.randomUUID(), text: "again", email: "a@b.co" }))).status, 429);
    } finally { h.restore(); }
  });

  it("keeps a message pending when Starlings is down, and the sweep sends it later", async () => {
    let up = false;
    const h = await harness({ starlings: async () => new Response("", { status: up ? 200 : 503 }) });
    try {
      await h.call("/v1/support/messages", post({ message_id: crypto.randomUUID(), text: "Queued", email: "a@b.co" }));
      assert.equal((await h.store.pending(10)).length, 1);
      up = true;
      assert.deepEqual(await sweepSupport(h.env as never), { sent: 1, purged: 0 });
      assert.equal((await h.store.pending(10)).length, 0);
    } finally { h.restore(); }
  });
});

describe("support reply push payload", () => {
  it("has the registry title and no reply text", () => {
    const payload = buildSupportReplyPayload();
    assert.equal(payload.aps.alert.title, "Support replied");
    assert.deepEqual(Object.keys(payload.aps.alert), ["title"]);
    assert.equal(payload.septena, "support");
  });
});

describe("POST /v1/support/replies", () => {
  it("stores a signed reply once, mails the sender, and shows it unread until read", async () => {
    const h = await harness();
    try {
      await h.call("/v1/support/messages", post({ message_id: crypto.randomUUID(), text: "Help", email: "a@b.co" }));
      const ref = JSON.parse(h.sent[0]!.body).reporter.ref as string;
      const reply = { message_id: "msg_1", reporter_ref: ref, text: "Try signing in again.", author: { name: "mz" } };
      assert.equal((await h.call("/v1/support/replies", await signedReply(reply))).status, 204);
      assert.equal((await h.call("/v1/support/replies", await signedReply(reply))).status, 204);
      assert.equal(h.mails.length, 1);
      assert.equal(h.mails[0]!.to, "a@b.co");
      assert.equal(h.mails[0]!.text, replyMail("Try signing in again.").text);

      const list = await h.call("/v1/support/messages", { headers: { "X-Septena-Support-Key": supportKey(0) } });
      const body = await list.json() as { messages: { direction: string }[]; unread: number };
      assert.deepEqual(body.messages.map((m) => m.direction), ["in", "out"]);
      assert.equal(body.unread, 1);
      assert.equal((await h.call("/v1/support/read", { method: "POST", headers: { "X-Septena-Support-Key": supportKey(0) } })).status, 204);
      assert.equal((await h.store.conversation(ref)).unread, 0);
    } finally { h.restore(); }
  });

  it("pushes once for a signed-in sender and not for a signed-out one", async () => {
    const h = await harness();
    try {
      // Signed out: the reply is mailed, never pushed.
      await h.call("/v1/support/messages", post({ message_id: crypto.randomUUID(), text: "Help", email: "a@b.co" }));
      const outRef = JSON.parse(h.sent[0]!.body).reporter.ref as string;
      assert.equal((await h.call("/v1/support/replies", await signedReply({ message_id: "msg_a", reporter_ref: outRef, text: "Hi", author: { name: "mz" } }))).status, 204);
      assert.deepEqual(h.pushes, []);
      assert.equal(h.mails.length, 1);

      // Signed in: one push to that account, and a repeat of the same reply sends none.
      await h.store.addInbound({ id: crypto.randomUUID(), reporterRef: "user:u_1", text: "Help", email: null, name: null, diagnostics: null, source: "app", screenshot: null, requestId: null, now: Date.now() });
      const reply = { message_id: "msg_b", reporter_ref: "user:u_1", text: "Try again.", author: { name: "mz" } };
      assert.equal((await h.call("/v1/support/replies", await signedReply(reply))).status, 204);
      assert.equal((await h.call("/v1/support/replies", await signedReply(reply))).status, 204);
      assert.deepEqual(h.pushes, ["u_1"]);
    } finally { h.restore(); }
  });

  it("refuses a wrong key, the intake direction and an old timestamp", async () => {
    const h = await harness();
    try {
      const reply = { message_id: "msg_2", reporter_ref: "install:x", text: "Hi", author: { name: "mz" } };
      const wrong = Uint8Array.from(new Uint8Array(KEY), (b) => b ^ 1).buffer;
      assert.equal((await h.call("/v1/support/replies", await signedReply(reply, { key: wrong }))).status, 401);
      assert.equal((await h.call("/v1/support/replies", await signedReply(reply, { direction: "intake" }))).status, 401);
      assert.equal((await h.call("/v1/support/replies", await signedReply(reply, { at: Date.now() - 6 * 60_000 }))).status, 401);
      assert.equal((await h.store.conversation("install:x")).messages.length, 0);
    } finally { h.restore(); }
  });
});

describe("screenshots, beta and the queue (spec §11)", () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64");

  it("stores a screenshot in R2 and links it for Starlings", async () => {
    const h = await harness();
    try {
      const id = crypto.randomUUID();
      const res = await h.call("/v1/support/messages", post({ message_id: id, text: "Look", email: "a@b.co", screenshot: { type: "image/png", data: PNG },
        diagnostics: { platform: "ios", screen: "Today", locale: "en_NL", appLog: "line", extra: { theme: "colorful" } } }));
      assert.equal(res.status, 202);
      assert.equal(h.r2.get(`support/${id}.png`)?.type, "image/png");
      const sent = JSON.parse(h.sent[0]!.body);
      assert.match(sent.text, new RegExp(`Screenshot: https://api.septena.app/admin/feedback/${id}/screenshot`));
      assert.match(sent.text, /screen Today/);
      assert.equal(await h.store.screenshotKey(id), `support/${id}.png`);
    } finally { h.restore(); }
  });

  it("refuses an image that is not what its type says", async () => {
    const h = await harness();
    try {
      const res = await h.call("/v1/support/messages", post({ message_id: crypto.randomUUID(), text: "x", email: "a@b.co",
        screenshot: { type: "image/jpeg", data: PNG } }));
      assert.equal(res.status, 400);
      assert.equal(h.r2.size, 0);
    } finally { h.restore(); }
  });

  it("lists the queue newest first, counts it and sets a status", async () => {
    const { store } = await createTestSupportStore();
    store.addInbound({ id: "a", reporterRef: "user:u", text: "A", email: null, name: null, diagnostics: null, source: "beta", now: 1 });
    store.addInbound({ id: "b", reporterRef: "testflight:x", text: "B", email: null, name: null, diagnostics: null, source: "testflight", screenshot: "support/b.jpg", now: 2 });
    assert.deepEqual(store.queue({ limit: 10 }).map((m) => [m.id, m.source, m.status]), [["b", "testflight", "new"], ["a", "beta", "new"]]);
    assert.equal(store.setStatus("a", "working"), true);
    assert.equal(store.setStatus("nope", "done"), false);
    assert.deepEqual(store.queueCounts(), { new: 1, working: 1, done: 0, closed: 0 });
    assert.deepEqual(store.queue({ status: "working", limit: 10 }).map((m) => m.id), ["a"]);
    assert.equal(store.firstInboundAt("user:u"), 1);
    assert.deepEqual(store.purgeBefore(3), { purged: 2, screenshots: ["support/b.jpg"] });
  });

  it("maps TestFlight attributes to diagnostics", async () => {
    const { testflightDiagnostics } = await import("../src/support/testflight.ts");
    const d = testflightDiagnostics({ appPlatform: "IOS", deviceFamily: "IPAD", deviceModel: "iPad16,3", osVersion: "26.1", locale: "en-NL",
      timeZone: "Europe/Amsterdam", connectionType: "WIFI", diskBytesAvailable: 2 * 1_048_576, screenWidthInPoints: 1024, screenHeightInPoints: 1366,
      batteryPercentage: 80, architecture: "arm64e" }, "2310");
    assert.deepEqual(d, { platform: "ipados", osVersion: "26.1", deviceModel: "iPad16,3", build: 2310, locale: "en-NL", timeZone: "Europe/Amsterdam",
      network: "WIFI", freeDiskMB: 2, windowSize: "1024x1366", extra: { architecture: "arm64e", batteryPercentage: 80, deviceFamily: "IPAD" } });
  });
});

describe("SupportStore", () => {
  it("moves a signed-out conversation to the account, and a later reply to the old ref lands there", async () => {
    const { store } = await createTestSupportStore();
    store.addInbound({ id: "a", reporterRef: "install:k", text: "Hi", email: "a@b.co", name: null, diagnostics: null, now: 1 });
    assert.equal(store.moveConversation("install:k", "user:u1"), 1);
    store.addReply({ id: "r", reporterRef: "install:k", text: "Hello", authorName: "mz", now: 2 });
    assert.deepEqual(store.conversation("user:u1").messages.map((m) => m.id), ["a", "r"]);
    assert.equal(store.conversation("install:k").messages.length, 0);
  });

  it("purges rows past retention", async () => {
    const { store } = await createTestSupportStore();
    store.addInbound({ id: "old", reporterRef: "install:k", text: "Hi", email: null, name: null, diagnostics: null, now: 1 });
    assert.equal(store.purgeBefore(2).purged, 1);
  });
});

describe("request id and linked issue (feedback standard §2 and §7)", () => {
  it("forwards the request id, and rejects a malformed one", async () => {
    const h = await harness();
    try {
      const id = crypto.randomUUID();
      const body = { message_id: id, text: "Sync stopped", email: "sam@example.com" };
      assert.equal((await h.call("/v1/support/messages", post({ ...body, request_id: "not an id" }))).status, 400);
      assert.equal((await h.call("/v1/support/messages", post({ ...body, request_id: "req_abcdEFGH12345678" }))).status, 202);
      assert.match(JSON.parse(h.sent[0]!.body).text, /Request id: req_abcdEFGH12345678/);
    } finally {
      h.restore();
    }
  });

  it("drafts a fix notice when the linked issue closes as completed, and none when not planned", async () => {
    const { completedIssueTitle, fixNoticeDraft, ISSUE_PATTERN } = await import("../src/support/fixNotice.ts");
    assert.equal(ISSUE_PATTERN.test("septena/septena#1190"), true);
    assert.equal(ISSUE_PATTERN.test("septena/septena/1190"), false);
    const answer = (state: string, reason: string | null) =>
      (async () => new Response(JSON.stringify({ state, state_reason: reason, title: "Sync stops after sign-in" }))) as typeof fetch;
    assert.equal(await completedIssueTitle({}, "septena/septena#1", answer("closed", "completed")), "Sync stops after sign-in");
    assert.equal(await completedIssueTitle({}, "septena/septena#1", answer("closed", "not_planned")), null);
    assert.equal(await completedIssueTitle({}, "septena/septena#1", answer("open", null)), null);
    assert.match(fixNoticeDraft("Sync stops after sign-in", "septena/septena#1"), /https:\/\/github\.com\/septena\/septena\/issues\/1/);
  });

  it("keeps the draft when the same issue is saved again, and drops it when the link changes", async () => {
    const h = await harness();
    try {
      const id = crypto.randomUUID();
      await h.call("/v1/support/messages", post({ message_id: id, text: "Sync stopped", email: "sam@example.com" }));
      await h.store.setIssue(id, "septena/septena#7");
      assert.equal((await h.store.awaitingFix(10)).length, 1);
      await h.store.setFixDraft(id, "Fixed.");
      assert.equal((await h.store.awaitingFix(10)).length, 0);
      await h.store.setIssue(id, "septena/septena#7");
      assert.equal((await h.store.queue({ limit: 5 }))[0]!.fixDraft, "Fixed.");
      await h.store.setIssue(id, "septena/septena#8");
      assert.equal((await h.store.queue({ limit: 5 }))[0]!.fixDraft, null);
    } finally {
      h.restore();
    }
  });
});
