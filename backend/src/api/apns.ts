import type { Env } from "../env.js";
import { logEvent } from "../util.js";
import { SURFACES_CATALOG } from "../generated/registries.js";
import { es256Jwt } from "../vendor/factory/service-jwt.js";

// APNs HTTP/2 push sender for agent question notifications (F1b #213,
// docs/TASK_FACTORY_SPEC.md §8).
//
// Zero npm dependencies: signs ES256 provider JWTs with Web Crypto
// (`crypto.subtle`) and delivers alert pushes via Workers `fetch` (HTTP/2).
// When APNs secrets are unset, every send no-ops cleanly with a structured
// warning so task writes and local dev never fail.

/// Alert tokens (agent pushes) carry `ios` or `watchos`.
export type PushPlatform = "ios" | "watchos";
/// Widget tokens (WidgetKit push, FCM) carry one of these (docs/WIDGETS_V2_SPEC.md §5.3).
export type WidgetPlatform = "ios-widgets" | "macos-widgets" | "watchos-widgets" | "android";
export type PushKind = "alert" | "widget";

export interface PushTokenRow {
  token: string;
  deviceId: string | null;
  platform: PushPlatform | WidgetPlatform;
  kind: PushKind;
  sandbox: boolean;
  updatedAt: string;
}

export interface AgentQuestionPush {
  taskId: string;
  taskTitle: string;
  turnSeq: number;
  step: string;
  question: string | null;
  note: string | null;
  options: string[];
  requiresForm?: boolean;
}

/// An agent handed work over to Review. `note` says what to check.
export interface AgentReviewPush {
  taskId: string;
  taskTitle: string;
  note: string;
}

/// A plain agent comment note (sent when the user chooses "Every comment", #743).
export interface AgentNotePush {
  kind: "note";
  taskId: string;
  taskTitle: string;
  note: string;
  actorName?: string | null;
}

/// One daily digest summarizing queued agent comments (#743).
export interface AgentDigestPush {
  kind: "digest";
  taskId: string | null;
  count: number;
  taskCount: number;
  summary: string;
}

/// Support replied to a signed-in sender (docs/SUPPORT_SPEC.md §5). It names no task and carries no reply text.
export interface SupportReplyPush {
  kind: "support_reply";
  taskId: null;
}

/// A question carries `turnSeq`; note, digest and support reply carry `kind`; otherwise it is a Review hand-off.
export type AgentPush = AgentQuestionPush | AgentReviewPush | AgentNotePush | AgentDigestPush | SupportReplyPush;

const isQuestion = (push: AgentPush): push is AgentQuestionPush => "turnSeq" in push;
const isNote = (push: AgentPush): push is AgentNotePush => "kind" in push && push.kind === "note";
const isDigest = (push: AgentPush): push is AgentDigestPush => "kind" in push && push.kind === "digest";
const isSupportReply = (push: AgentPush): push is SupportReplyPush => "kind" in push && push.kind === "support_reply";

export interface ApnsConfig {
  keyPem: string;
  keyId: string;
  teamId: string;
  bundleId: string;
  /// Explicit override from `APNS_SANDBOX` ("true" / "false"); null = use each token's flag.
  sandboxOverride: boolean | null;
}

export interface ApnsBatchResult {
  attempted: number;
  delivered: number;
  pruned: string[];
  skipped?: "missing_secrets" | "no_tokens";
}

export interface ApnsSendOptions {
  fetchFn?: typeof fetch;
  nowMs?: number;
}

export const APNS_PROD_HOST = "https://api.push.apple.com";
export const APNS_SANDBOX_HOST = "https://api.sandbox.push.apple.com";
export const APNS_DEFAULT_BUNDLE_ID = "com.septena.tasks";
export const AGENT_QUESTION_CATEGORY = "AGENT_QUESTION";
/// No buttons: a hand-off is accepted after a look, not from the lock screen.
export const AGENT_REVIEW_CATEGORY = "AGENT_REVIEW";
export const AGENT_COMMENT_CATEGORY = "AGENT_COMMENT";
export const AGENT_DIGEST_CATEGORY = "AGENT_DIGEST";
export const SUPPORT_REPLY_CATEGORY = "SUPPORT_REPLY";
/// `surfaces.json` `support.copy.replyPush`.
export const SUPPORT_REPLY_TITLE: string =
  SURFACES_CATALOG.support.copy.find((c) => c.id === "replyPush")?.label ?? "Support replied";
export const MAX_NOTIFICATION_OPTIONS = 3;

/// APNs requires provider JWTs to be rotated before 60 minutes (and not more
/// often than every 20 minutes). Refresh after 45 minutes (<50 min).
const JWT_CACHE_TTL_MS = 45 * 60 * 1000;

interface CachedJwt {
  cacheKey: string;
  token: string;
  issuedAtMs: number;
}

let cachedJwt: CachedJwt | null = null;
let testFetchOverride: typeof fetch | null = null;

/// Clears the in-memory ES256 provider JWT cache (for unit tests).
export function clearApnsJwtCache(): void {
  cachedJwt = null;
}

/// Installs a custom `fetch` implementation for tests, or restores default `fetch` when null.
export function setApnsFetchForTests(fn: typeof fetch | null): void {
  testFetchOverride = fn;
}

/// Reads APNs configuration from Worker env. Returns null if any required
/// secret (`APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`) is missing.
export function readApnsConfig(env: Partial<Env>): ApnsConfig | null {
  const keyPem = env.APNS_KEY?.trim();
  const keyId = env.APNS_KEY_ID?.trim();
  const teamId = env.APNS_TEAM_ID?.trim();
  if (!keyPem || !keyId || !teamId) return null;

  const bundleId = env.APNS_BUNDLE_ID?.trim() || APNS_DEFAULT_BUNDLE_ID;
  const rawSandbox = env.APNS_SANDBOX?.trim().toLowerCase();
  const sandboxOverride = rawSandbox === "true" ? true : rawSandbox === "false" ? false : null;

  return { keyPem, keyId, teamId, bundleId, sandboxOverride };
}

/// Mints (or returns a cached <50 min) APNs provider JWT signed with ES256
/// using Web Crypto (`crypto.subtle`).
export async function mintApnsJwt(config: ApnsConfig, nowMs = Date.now()): Promise<string> {
  const cacheKey = `${config.teamId}:${config.keyId}:${config.keyPem.length}:${config.keyPem.slice(-24)}`;
  if (
    cachedJwt &&
    cachedJwt.cacheKey === cacheKey &&
    nowMs - cachedJwt.issuedAtMs >= 0 &&
    nowMs - cachedJwt.issuedAtMs < JWT_CACHE_TTL_MS
  ) {
    return cachedJwt.token;
  }

  const token = await es256Jwt({
    pem: config.keyPem,
    keyId: config.keyId,
    claims: { iss: config.teamId, iat: Math.floor(nowMs / 1000) },
  });
  cachedJwt = { cacheKey, token, issuedAtMs: nowMs };
  return token;
}

function clip(text: string, max: number): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

export interface AgentQuestionApnsPayload {
  aps: {
    alert: {
      title: string;
      body: string;
    };
    sound: "default";
    category: typeof AGENT_QUESTION_CATEGORY | typeof AGENT_REVIEW_CATEGORY;
    "thread-id": string;
    "mutable-content": 1;
    "interruption-level": "time-sensitive";
  };
  taskId: string;
  turnSeq: number;
  step: string;
  options: string[];
}

/// Builds the APNs JSON payload for an agent question turn. Keeps up to 3
/// options in `userInfo.options` and summarizes them in the alert body so
/// lock-screen Option 1/2/3 buttons are unambiguous even without a service extension.
export function buildAgentQuestionPayload(q: AgentQuestionPush): AgentQuestionApnsPayload {
  const title = clip(q.taskTitle || "Septena", 120) || "Septena";
  const options = (q.requiresForm ? [] : q.options)
    .map((o) => o.trim())
    .filter((o) => o.length > 0)
    .slice(0, MAX_NOTIFICATION_OPTIONS)
    .map((o) => clip(o, 200));

  const promptText = clip(q.question?.trim() || q.note?.trim() || "Needs your input", 300);
  const optionLine = options.length > 0
    ? options.map((o, i) => `${i + 1}. ${clip(o, 64)}`).join(" · ")
    : "";
  const body = optionLine ? `${promptText}\n${optionLine}` : promptText;

  return {
    aps: {
      alert: { title, body },
      sound: "default",
      // The Review category opens the task without offering a partial answer.
      category: q.requiresForm ? AGENT_REVIEW_CATEGORY : AGENT_QUESTION_CATEGORY,
      "thread-id": `agent-question:${q.taskId}`,
      "mutable-content": 1,
      "interruption-level": "time-sensitive",
    },
    taskId: q.taskId,
    turnSeq: q.turnSeq,
    step: q.step,
    options,
  };
}

export interface AgentReviewApnsPayload {
  aps: {
    alert: { title: string; body: string };
    sound: "default";
    category: typeof AGENT_REVIEW_CATEGORY;
    "thread-id": string;
  };
  taskId: string;
}

export function buildAgentReviewPayload(r: AgentReviewPush): AgentReviewApnsPayload {
  return {
    aps: {
      alert: { title: clip(r.taskTitle || "Septena", 120) || "Septena", body: clip(r.note, 300) },
      sound: "default",
      category: AGENT_REVIEW_CATEGORY,
      "thread-id": `agent-review:${r.taskId}`,
    },
    taskId: r.taskId,
  };
}

export interface AgentNoteApnsPayload {
  aps: {
    alert: { title: string; body: string };
    sound: "default";
    category: typeof AGENT_COMMENT_CATEGORY;
    "thread-id": string;
  };
  taskId: string;
}

export function buildAgentNotePayload(n: AgentNotePush): AgentNoteApnsPayload {
  const title = clip(n.taskTitle || "Septena", 120) || "Septena";
  const prefix = n.actorName?.trim() ? `${clip(n.actorName, 40)}: ` : "";
  return {
    aps: {
      alert: { title, body: clip(`${prefix}${n.note}`, 300) },
      sound: "default",
      category: AGENT_COMMENT_CATEGORY,
      "thread-id": `agent-comment:${n.taskId}`,
    },
    taskId: n.taskId,
  };
}

export interface AgentDigestApnsPayload {
  aps: {
    alert: { title: string; body: string };
    sound: "default";
    category: typeof AGENT_DIGEST_CATEGORY;
    "thread-id": string;
  };
  count: number;
  taskCount: number;
  taskId?: string;
}

export function buildAgentDigestPayload(d: AgentDigestPush): AgentDigestApnsPayload {
  const title = d.count === 1
    ? "1 agent update"
    : d.taskCount === 1
      ? `${d.count} agent updates`
      : `${d.count} agent updates across ${d.taskCount} tasks`;
  return {
    aps: {
      alert: { title, body: clip(d.summary, 300) },
      sound: "default",
      category: AGENT_DIGEST_CATEGORY,
      "thread-id": "agent-digest",
    },
    count: d.count,
    taskCount: d.taskCount,
    ...(d.taskId ? { taskId: d.taskId } : {}),
  };
}

export interface SupportReplyApnsPayload {
  aps: {
    alert: { title: string };
    sound: "default";
    category: typeof SUPPORT_REPLY_CATEGORY;
    "thread-id": "support-reply";
  };
  septena: "support";
}

/// "Support replied" (registry `support.copy.replyPush`). No reply text: the
/// person reads it in Contact Support, which a tap opens.
export function buildSupportReplyPayload(): SupportReplyApnsPayload {
  return {
    aps: {
      alert: { title: SUPPORT_REPLY_TITLE },
      sound: "default",
      category: SUPPORT_REPLY_CATEGORY,
      "thread-id": "support-reply",
    },
    septena: "support",
  };
}

export function topicForPlatform(bundleId: string, platform: PushPlatform | WidgetPlatform): string {
  return platform === "watchos" ? `${bundleId}.watchkitapp` : bundleId;
}

export function hostForToken(token: Pick<PushTokenRow, "sandbox">, config: ApnsConfig): string {
  const useSandbox = config.sandboxOverride !== null ? config.sandboxOverride : token.sandbox;
  return useSandbox ? APNS_SANDBOX_HOST : APNS_PROD_HOST;
}

function shouldPruneResponse(status: number, reason: string | null): boolean {
  if (status === 410) return true;
  if (status === 400 && (reason === "BadDeviceToken" || reason === "Unregistered")) return true;
  return false;
}

/// Sends an agent question or hand-off notification to all registered device tokens.
/// Returns tokens that APNs rejected as dead (`410 Unregistered` or
/// `BadDeviceToken`) so the caller can prune them. Never throws on missing
/// secrets or network errors.
export async function sendAgentPushes(
  env: Partial<Env>,
  push: AgentPush,
  tokens: PushTokenRow[],
  opts: ApnsSendOptions = {},
): Promise<ApnsBatchResult> {
  if (tokens.length === 0) {
    return { attempted: 0, delivered: 0, pruned: [], skipped: "no_tokens" };
  }

  const config = readApnsConfig(env);
  if (!config) {
    logEvent("apns_skipped", {
      reason: "missing_secrets",
      taskId: push.taskId,
      turnSeq: isQuestion(push) ? push.turnSeq : null,
      tokenCount: tokens.length,
    });
    return { attempted: 0, delivered: 0, pruned: [], skipped: "missing_secrets" };
  }

  let jwt: string;
  try {
    jwt = await mintApnsJwt(config, opts.nowMs);
  } catch (err) {
    logEvent("apns_jwt_failed", {
      taskId: push.taskId,
      error: err instanceof Error ? err.message.slice(0, 120) : "unknown",
    });
    return { attempted: 0, delivered: 0, pruned: [] };
  }

  const payloadStr = JSON.stringify(
    isQuestion(push)
      ? buildAgentQuestionPayload(push)
      : isNote(push)
        ? buildAgentNotePayload(push)
        : isDigest(push)
          ? buildAgentDigestPayload(push)
          : isSupportReply(push)
            ? buildSupportReplyPayload()
            : buildAgentReviewPayload(push),
  );
  const collapseId = isDigest(push)
    ? "agent-digest"
    : isSupportReply(push)
      ? "support-reply"
      : `agent-${isQuestion(push) ? "q" : isNote(push) ? "n" : "r"}-${push.taskId}`.slice(0, 64);
  const doFetch = opts.fetchFn ?? testFetchOverride ?? fetch;
  const pruned: string[] = [];
  let delivered = 0;

  await Promise.all(
    tokens.map(async (row) => {
      const url = `${hostForToken(row, config)}/3/device/${row.token}`;
      const topic = topicForPlatform(config.bundleId, row.platform);
      try {
        const res = await doFetch(url, {
          method: "POST",
          headers: {
            authorization: `bearer ${jwt}`,
            "apns-topic": topic,
            "apns-push-type": "alert",
            "apns-priority": "10",
            "apns-collapse-id": collapseId,
            "content-type": "application/json",
          },
          body: payloadStr,
        });
        if (res.status === 200) {
          delivered++;
          return;
        }
        let reason: string | null = null;
        try {
          const errBody = (await res.json()) as { reason?: unknown };
          if (typeof errBody?.reason === "string") reason = errBody.reason;
        } catch {
          // non-JSON error body
        }
        if (shouldPruneResponse(res.status, reason)) {
          pruned.push(row.token);
        }
        logEvent("apns_send_failed", {
          status: res.status,
          reason,
          platform: row.platform,
          sandbox: config.sandboxOverride !== null ? config.sandboxOverride : row.sandbox,
          pruned: shouldPruneResponse(res.status, reason),
          taskId: push.taskId,
        });
      } catch (err) {
        logEvent("apns_send_error", {
          platform: row.platform,
          taskId: push.taskId,
          error: err instanceof Error ? err.message.slice(0, 120) : "network_error",
        });
      }
    }),
  );

  logEvent("apns_push_batch", {
    taskId: push.taskId,
    turnSeq: isQuestion(push) ? push.turnSeq : null,
    attempted: tokens.length,
    delivered,
    pruned: pruned.length,
  });

  return { attempted: tokens.length, delivered, pruned };
}

// ---- WidgetKit push (docs/WIDGETS_V2_SPEC.md §5.3, ADR 0073 §4) ----

/// Apple, "Updating widgets with WidgetKit push notifications":
/// https://developer.apple.com/documentation/widgetkit/updating-widgets-with-widgetkit-push-notifications
/// Header `apns-push-type: widgets`, topic `<bundle id>.push-type.widgets`,
/// payload `{"aps":{"content-changed":true}}`. The page did not load for the
/// agent that wrote this (JavaScript only): priority 5 (a widget reload is not
/// time-critical, and Apple budgets widget pushes) and expiration 0 (no store
/// and forward; the fallback refresh covers a lost push) are the choices to
/// check by hand against that page.
export const WIDGET_PUSH_PAYLOAD = JSON.stringify({ aps: { "content-changed": true } });

/// The `apns-topic` of a widget push. The watch widget uses the watch app's bundle id.
export function widgetTopicForPlatform(bundleId: string, platform: WidgetPlatform): string {
  const app = platform === "watchos-widgets" ? `${bundleId}.watchkitapp` : bundleId;
  return `${app}.push-type.widgets`;
}

/// Sends the data-free "content changed" push to every Apple widget token.
/// Returns tokens that APNs rejected as dead. Never throws.
export function sendWidgetPushes(
  env: Partial<Env>,
  tokens: PushTokenRow[],
  opts: ApnsSendOptions = {},
): Promise<ApnsBatchResult> {
  return sendDataFreePushes(env, tokens, {
    kind: "widget",
    pushType: "widgets",
    payload: WIDGET_PUSH_PAYLOAD,
    topic: (bundleId, row) => widgetTopicForPlatform(bundleId, row.platform as WidgetPlatform),
  }, opts);
}

// ---- Silent sync push (M1.6, docs/SEPTENA_BACKEND.md §6.3) ----

/// A background push wakes the iPhone app to pull once. Apple, "Pushing
/// background updates to your App": `apns-push-type: background`, priority 5,
/// `content-available: 1` and no alert. `septena: "sync"` tells the app it is
/// a sync push. No task data leaves the Worker.
export const SYNC_PUSH_PAYLOAD = JSON.stringify({ aps: { "content-available": 1 }, septena: "sync" });

/// Sends the silent sync push to the iPhone app tokens (`kind = alert`,
/// `platform = ios`). Returns tokens that APNs rejected as dead. Never throws.
export function sendSyncPushes(
  env: Partial<Env>,
  tokens: PushTokenRow[],
  opts: ApnsSendOptions = {},
): Promise<ApnsBatchResult> {
  return sendDataFreePushes(env, tokens, {
    kind: "sync",
    pushType: "background",
    payload: SYNC_PUSH_PAYLOAD,
    topic: (bundleId, row) => topicForPlatform(bundleId, row.platform),
    collapseId: "septena-sync",
  }, opts);
}

interface DataFreePush {
  kind: "widget" | "sync";
  pushType: "widgets" | "background";
  payload: string;
  topic: (bundleId: string, row: PushTokenRow) => string;
  collapseId?: string;
}

/// One data-free push to each token: priority 5, expiration 0 (no store and
/// forward; the app's poll and the widget fallback refresh cover a lost push).
async function sendDataFreePushes(
  env: Partial<Env>,
  tokens: PushTokenRow[],
  push: DataFreePush,
  opts: ApnsSendOptions,
): Promise<ApnsBatchResult> {
  if (tokens.length === 0) return { attempted: 0, delivered: 0, pruned: [], skipped: "no_tokens" };
  const config = readApnsConfig(env);
  if (!config) {
    logEvent("apns_skipped", { reason: "missing_secrets", kind: push.kind, tokenCount: tokens.length });
    return { attempted: 0, delivered: 0, pruned: [], skipped: "missing_secrets" };
  }
  let jwt: string;
  try {
    jwt = await mintApnsJwt(config, opts.nowMs);
  } catch (err) {
    logEvent("apns_jwt_failed", { kind: push.kind, error: err instanceof Error ? err.message.slice(0, 120) : "unknown" });
    return { attempted: 0, delivered: 0, pruned: [] };
  }
  const doFetch = opts.fetchFn ?? testFetchOverride ?? fetch;
  const pruned: string[] = [];
  let delivered = 0;
  await Promise.all(
    tokens.map(async (row) => {
      const url = `${hostForToken(row, config)}/3/device/${row.token}`;
      const headers: Record<string, string> = {
        authorization: `bearer ${jwt}`,
        "apns-topic": push.topic(config.bundleId, row),
        "apns-push-type": push.pushType,
        "apns-priority": "5",
        "apns-expiration": "0",
        "content-type": "application/json",
      };
      if (push.collapseId) headers["apns-collapse-id"] = push.collapseId;
      try {
        const res = await doFetch(url, { method: "POST", headers, body: push.payload });
        if (res.status === 200) {
          delivered++;
          return;
        }
        let reason: string | null = null;
        try {
          const errBody = (await res.json()) as { reason?: unknown };
          if (typeof errBody?.reason === "string") reason = errBody.reason;
        } catch {
          // non-JSON error body
        }
        const dead = shouldPruneResponse(res.status, reason);
        if (dead) pruned.push(row.token);
        logEvent(`apns_${push.kind}_send_failed`, { status: res.status, reason, platform: row.platform, pruned: dead });
      } catch (err) {
        logEvent(`apns_${push.kind}_send_error`, {
          platform: row.platform,
          error: err instanceof Error ? err.message.slice(0, 120) : "network_error",
        });
      }
    }),
  );
  return { attempted: tokens.length, delivered, pruned };
}
