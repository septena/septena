// Contact Support (ADR 0054, docs/SUPPORT_SPEC.md §5), mounted at /v1/support.
//
// Sender: a bearer session → `user:<userId>`. Signed out, the app sends its
// support key in X-Septena-Support-Key (32 random bytes, base64url) →
// `install:<sha256>`; only the hash is kept, and the message needs an email.
// A request with both moves the signed-out conversation to the account.
// Never log a message body, an email or a support key.

import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Env } from "../env.js";
import { authenticate } from "../api/session.js";
import { logEvent, REQUEST_ID_PATTERN, sha256Base64Url } from "../util.js";
import { ipLimitTake } from "../limits/ipLimits.js";
import { accountStoreFor } from "../store/AccountStore.js";
import { supportStoreFor, SUPPORT_RETENTION_MS, type SupportStore } from "./store.js";
import { APP_INTAKE_SIGNATURE_HEADER, APP_INTAKE_TIMESTAMP_HEADER, appIntakeKey, appIntakeVerify, checkAppIntakeReply } from "../vendor/factory/app-intake.js";
import { draftFixNotices } from "./fixNotice.js";
import { forward, zDiagnostics, type SupportSource } from "./starlings.js";

export const SUPPORT_KEY_HEADER = "X-Septena-Support-Key";
export const MAX_PER_MINUTE = 5;
export const MAX_PER_DAY = 30;
/** Signed-out sends per IP per day, across support keys. */
export const MAX_PER_IP_DAY = 30;
export const MESSAGE_MAX_CHARS = 4_000;
/** One screenshot per message, at most this many bytes (spec §11.1). */
export const SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024;
export const SCREENSHOT_TYPES = { "image/png": "png", "image/jpeg": "jpg" } as const;
const RETRY_BATCH = 50;
/** No-reply: the person answers in the app (the mail says so). */
const FROM = { email: "noreply@septena.app", name: "Septena" };

export const zSupportMessageBody = z.object({
  message_id: z.string().uuid(),
  text: z.string().trim().min(1).max(MESSAGE_MAX_CHARS),
  email: z.string().trim().toLowerCase().email().max(320).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  diagnostics: zDiagnostics.optional(),
  /// The id of the last failed request in the past 10 minutes (the X-Request-Id of its answer). Always sent, no switch.
  request_id: z.string().regex(REQUEST_ID_PATTERN).optional(),
  /// One image, base64. The app offers a picture of its own window.
  screenshot: z.object({
    type: z.enum(Object.keys(SCREENSHOT_TYPES) as [keyof typeof SCREENSHOT_TYPES]),
    data: z.string().max(Math.ceil(SCREENSHOT_MAX_BYTES / 3) * 4 + 4).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }).strict().optional(),
}).strict();

/** Decodes a base64 image and checks its magic bytes. Null when it is not the type it says. */
export function decodeScreenshot(shot: { type: keyof typeof SCREENSHOT_TYPES; data: string }): Uint8Array | null {
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(shot.data), (ch) => ch.charCodeAt(0));
  } catch {
    return null;
  }
  if (bytes.length === 0 || bytes.length > SCREENSHOT_MAX_BYTES) return null;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const jpg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return (shot.type === "image/png" ? png : jpg) ? bytes : null;
}

export const screenshotKey = (id: string, type: keyof typeof SCREENSHOT_TYPES) => `support/${id}.${SCREENSHOT_TYPES[type]}`;

/** `beta` when the account is in the beta, by code (ADR 0064) or open (ADR 0078): the backend decides, never the app. */
async function sourceFor(env: Env, userId: string | null): Promise<SupportSource> {
  if (!userId) return "app";
  try {
    const accounts = accountStoreFor(env);
    if (!accounts) return "app";
    return (await accounts.betaForUser(userId)) || (await accounts.betaOpenForUser(userId)) ? "beta" : "app";
  } catch {
    return "app";
  }
}

type Ctx = Context<{ Bindings: Env }>;
type Sender = { ref: string; userId: string | null; installRef: string | null };

const zSupportKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** Who is asking, or a 401 Response. */
async function sender(c: Ctx): Promise<Sender | Response> {
  const header = c.req.header("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const keyHeader = c.req.header(SUPPORT_KEY_HEADER);
  let installRef: string | null = null;
  if (keyHeader !== undefined) {
    if (!zSupportKey.safeParse(keyHeader).success) return c.json({ error: "invalid_support_key" }, 400);
    installRef = `install:${await sha256Base64Url(keyHeader)}`;
  }
  if (token) {
    const claims = await authenticate(c.env, token);
    if (!claims) return c.json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
    return { ref: `user:${claims.userId}`, userId: claims.userId, installRef };
  }
  if (installRef) return { ref: installRef, userId: null, installRef };
  return c.json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
}

function store(c: Ctx): DurableObjectStub<SupportStore> | Response {
  return supportStoreFor(c.env) ?? c.json({ error: "not_configured" }, 503);
}

async function ipOverLimit(env: Env, ip: string | undefined): Promise<boolean> {
  if (!ip) return false;
  return !(await ipLimitTake(env, "rl:support", ip, MAX_PER_IP_DAY, 86_400_000));
}

function background(c: Ctx, work: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    void work;
  }
}

export const support = new Hono<{ Bindings: Env }>();

support.post("/messages", async (c) => {
  if (!appIntakeKey(c.env.APP_INTAKE_KEY)) return c.json({ error: "not_configured" }, 503);
  const who = await sender(c);
  if (who instanceof Response) return who;
  const stub = store(c);
  if (stub instanceof Response) return stub;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const parsed = zSupportMessageBody.safeParse(body);
  if (!parsed.success) return c.json({ error: "invalid_request", issues: parsed.error.issues.slice(0, 20) }, 400);
  const msg = parsed.data;
  if (!who.userId && !msg.email) return c.json({ error: "email_required" }, 400);
  const shot = msg.screenshot ? decodeScreenshot(msg.screenshot) : null;
  if (msg.screenshot && !shot) return c.json({ error: "invalid_screenshot" }, 400);

  if (who.userId && who.installRef) await stub.moveConversation(who.installRef, who.ref);

  const now = Date.now();
  if ((await stub.countInboundSince(who.ref, now - 60_000)) >= MAX_PER_MINUTE
    || (await stub.countInboundSince(who.ref, now - 86_400_000)) >= MAX_PER_DAY) {
    logEvent("support_message", { ok: false, reason: "rate_limited" });
    return c.json({ error: "too_many_requests" }, 429, { "Retry-After": "60" });
  }
  if (!who.userId && (await ipOverLimit(c.env, c.req.header("CF-Connecting-IP")))) {
    logEvent("support_message", { ok: false, reason: "ip_limited" });
    return c.json({ error: "too_many_requests" }, 429, { "Retry-After": "3600" });
  }

  const source = await sourceFor(c.env, who.userId);
  // The bytes go to R2 before the row, so a row never points at nothing.
  // A repeat of the same message id writes the same key again.
  let shotKey: string | null = null;
  if (shot && msg.screenshot && !(await stub.has(msg.message_id))) {
    shotKey = screenshotKey(msg.message_id, msg.screenshot.type);
    try {
      await c.env.ATTACHMENTS.put(shotKey, shot, { httpMetadata: { contentType: msg.screenshot.type } });
    } catch {
      logEvent("support_message", { ok: false, reason: "screenshot_store" });
      return c.json({ error: "screenshot_failed" }, 503);
    }
  }
  const diagnostics = msg.diagnostics ? JSON.stringify(msg.diagnostics) : null;
  const added = await stub.addInbound({
    id: msg.message_id,
    reporterRef: who.ref,
    text: msg.text,
    email: msg.email ?? null,
    name: msg.name ?? null,
    diagnostics,
    source,
    screenshot: shotKey,
    requestId: msg.request_id ?? null,
    now,
  });
  if ("conflict" in added) return c.json({ error: "message_id_taken" }, 409);
  const { message, created } = added;
  if (created) {
    background(c, (async () => {
      const pending = { id: message.id, reporterRef: who.ref, text: msg.text, email: msg.email ?? null, name: msg.name ?? null,
        diagnostics, source, screenshot: shotKey, requestId: msg.request_id ?? null };
      if (await forward(c.env, pending)) await stub.markSent(message.id);
    })());
  }
  logEvent("support_message", { ok: true, created, signedIn: !!who.userId, diagnostics: !!msg.diagnostics, screenshot: !!shotKey, source });
  return c.json({ message }, 202, { "Cache-Control": "no-store" });
});

support.get("/messages", async (c) => {
  const who = await sender(c);
  if (who instanceof Response) return who;
  const stub = store(c);
  if (stub instanceof Response) return stub;
  if (who.userId && who.installRef) await stub.moveConversation(who.installRef, who.ref);
  return c.json(await stub.conversation(who.ref), 200, { "Cache-Control": "no-store" });
});

support.post("/read", async (c) => {
  const who = await sender(c);
  if (who instanceof Response) return who;
  const stub = store(c);
  if (stub instanceof Response) return stub;
  await stub.markRead(who.ref, Date.now());
  return c.body(null, 204);
});

support.post("/replies", async (c) => {
  const key = appIntakeKey(c.env.APP_INTAKE_KEY);
  if (!key) return c.json({ error: "not_configured" }, 503);
  const rawBody = await c.req.text();
  if (rawBody.length > 64_000) return c.json({ error: "too_large" }, 413);
  const ok = await appIntakeVerify(key, "reply", {
    timestamp: c.req.header(APP_INTAKE_TIMESTAMP_HEADER) ?? null,
    signature: c.req.header(APP_INTAKE_SIGNATURE_HEADER) ?? null,
    rawBody,
  });
  if (!ok) {
    logEvent("support_reply", { ok: false, reason: "bad_signature" });
    return c.json({ error: "unauthorized" }, 401);
  }
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const parsed = checkAppIntakeReply(json);
  if (!parsed.ok) return c.json({ error: "invalid_request" }, 400);
  const reply = parsed.value;
  const stub = store(c);
  if (stub instanceof Response) return stub;
  const saved = await stub.addReply({
    id: reply.message_id, reporterRef: reply.reporter_ref, text: reply.text, authorName: reply.author.name, now: Date.now(),
  });
  if (saved.created && saved.email) background(c, mailReply(c.env, saved.email, reply.text));
  // A signed-in sender also gets a push on their Apple devices. A signed-out one gets the mail only.
  const userId = saved.ref.startsWith("user:") ? saved.ref.slice(5) : null;
  if (saved.created && userId) background(c, pushReply(c.env, userId));
  logEvent("support_reply", { ok: true, created: saved.created, mailed: saved.created && !!saved.email, pushed: saved.created && !!userId });
  return c.body(null, 204);
});

export function replyMail(text: string): { subject: string; text: string } {
  return {
    subject: "Septena support replied",
    text: `${text}\n\nTo answer, open Septena, then Settings, About, Contact Support.\n\nSeptena`,
  };
}

async function mailReply(env: Env, to: string, text: string): Promise<void> {
  if (!env.EMAIL) return;
  const mail = replyMail(text);
  try {
    await env.EMAIL.send({ from: FROM, to, subject: mail.subject, text: mail.text });
    logEvent("support_reply_mail", { ok: true });
  } catch (e) {
    logEvent("support_reply_mail", { ok: false, error: String((e as Error)?.message ?? e).slice(0, 200) });
  }
}

/** "Support replied" push to the account's devices. The text stays in the app. */
async function pushReply(env: Env, userId: string): Promise<void> {
  try {
    await env.TASK_STORE.get(env.TASK_STORE.idFromName(userId)).pushSupportReply();
  } catch (e) {
    logEvent("support_reply_push", { ok: false, error: String((e as Error)?.message ?? e).slice(0, 200) });
  }
}

/** Cron: send pending messages again, oldest first, and drop rows past retention. */
export async function sweepSupport(env: Env): Promise<{ sent: number; purged: number }> {
  const stub = supportStoreFor(env);
  if (!stub) return { sent: 0, purged: 0 };
  let sent = 0;
  if (appIntakeKey(env.APP_INTAKE_KEY)) {
    for (const message of await stub.pending(RETRY_BATCH)) {
      if (!(await forward(env, message))) break;
      await stub.markSent(message.id);
      sent += 1;
    }
  }
  const { purged, screenshots } = await stub.purgeBefore(Date.now() - SUPPORT_RETENTION_MS);
  if (screenshots.length) await env.ATTACHMENTS.delete(screenshots).catch(() => undefined);
  await draftFixNotices(env);
  if (sent || purged) logEvent("support_sweep", { sent, purged });
  return { sent, purged };
}
