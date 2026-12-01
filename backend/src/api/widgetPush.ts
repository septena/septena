import type { Env } from "../env.js";
import { logEvent } from "../util.js";
import { REGISTRY_WIDGETS } from "../generated/registries.js";
import {
  sendWidgetPushes,
  type PushPlatform,
  type PushTokenRow,
  type WidgetPlatform,
} from "./apns.js";
import { sendFcmWidgetPushes } from "./fcm.js";

// The widget push dispatcher (docs/WIDGETS_V2_SPEC.md §5.3, ADR 0073 §4).
// One call per coalesced alarm: it splits the account's widget tokens by
// platform and sends the data-free "content changed" push. No task data
// leaves the Worker.

export const ALERT_PLATFORMS = ["ios", "watchos"] as const satisfies readonly PushPlatform[];
export const WIDGET_PLATFORMS = [
  "ios-widgets",
  "macos-widgets",
  "watchos-widgets",
  "android",
] as const satisfies readonly WidgetPlatform[];

/// Seconds between two widget pushes of one account.
/// From registry/widgets.json `push.coalesceSeconds`.
export const WIDGET_PUSH_COALESCE_SECONDS: number = REGISTRY_WIDGETS.push.coalesceSeconds;

const APPLE_TOKEN_RE = /^[0-9a-fA-F]{32,256}$/;
const FCM_TOKEN_RE = /^[A-Za-z0-9_:\-]{20,4096}$/;

export const isWidgetPlatform = (p: string): p is WidgetPlatform =>
  (WIDGET_PLATFORMS as readonly string[]).includes(p);

/// Apple platforms take a hex APNs token; `android` takes an FCM token.
export function isValidPushTokenFor(platform: string, token: string): boolean {
  return platform === "android" ? FCM_TOKEN_RE.test(token) : APPLE_TOKEN_RE.test(token);
}

/// A token as it is stored: Apple hex is case-folded, an FCM token is case-sensitive.
export const normalizePushToken = (platform: string, token: string): string =>
  platform === "android" ? token.trim() : token.trim().toLowerCase();

export interface WidgetPushResult {
  apns: { attempted: number; delivered: number };
  fcm: { attempted: number; delivered: number };
  /// Dead tokens, for the caller to delete.
  pruned: string[];
}

export async function dispatchWidgetPush(
  env: Partial<Env>,
  tokens: PushTokenRow[],
  rev: number,
  opts: { fetchFn?: typeof fetch; nowMs?: number } = {},
): Promise<WidgetPushResult> {
  const apple = tokens.filter((t) => t.kind === "widget" && t.platform !== "android");
  const android = tokens.filter((t) => t.kind === "widget" && t.platform === "android");
  const [a, f] = await Promise.all([
    sendWidgetPushes(env, apple, opts),
    sendFcmWidgetPushes(env, android.map((t) => t.token), rev, opts),
  ]);
  const result: WidgetPushResult = {
    apns: { attempted: a.attempted, delivered: a.delivered },
    fcm: { attempted: f.attempted, delivered: f.delivered },
    pruned: [...a.pruned, ...f.pruned],
  };
  logEvent("widget_push_batch", {
    apnsAttempted: a.attempted,
    apnsDelivered: a.delivered,
    fcmAttempted: f.attempted,
    fcmDelivered: f.delivered,
    pruned: result.pruned.length,
  });
  return result;
}
