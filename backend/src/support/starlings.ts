// The Starlings app channel. The wire (headers, signature, key, reply check)
// is the factory's lib/app-intake.ts, vendored in ../vendor/factory. This file
// holds what is Septena's own: the diagnostics, the body of a stored message,
// and the forward with its retry.

import { z } from "zod";
import type { Env } from "../env.js";
import { logEvent } from "../util.js";
import { APP_INTAKE_PATH, APP_INTAKE_PLATFORMS, appIntakeHeaders, appIntakeKey } from "../vendor/factory/app-intake.js";
import type { PendingMessage } from "./store.js";

export const DEFAULT_INTAKE_URL = `https://septena.starlings.work${APP_INTAKE_PATH}`;
const FORWARD_TIMEOUT_MS = 10_000;

export const SUPPORT_PLATFORMS = ["ios", "ipados", "macos", "android", "web", "windows", "linux"] as const;
export const SUPPORT_SOURCES = ["app", "beta", "testflight"] as const;
export type SupportSource = (typeof SUPPORT_SOURCES)[number];

const zExtraValue = z.union([z.string().max(500), z.number().finite(), z.boolean()]);

/// What the app sends as diagnostics (spec §4 and §11.3). Device, app and
/// account metadata, never task content. A beta tester's app always sends it.
export const zDiagnostics = z.object({
  platform: z.enum(SUPPORT_PLATFORMS),
  osVersion: z.string().trim().max(40).optional(),
  deviceModel: z.string().trim().max(60).optional(),
  appVersion: z.string().trim().max(40).optional(),
  build: z.number().int().nonnegative().optional(),
  signedIn: z.boolean().optional(),
  plan: z.string().trim().max(20).optional(),
  lastSyncAt: z.string().trim().max(40).optional(),
  lastSyncError: z.string().trim().max(80).optional(),
  lastSyncRequestId: z.string().trim().max(80).optional(),
  storeFailures: z.number().int().nonnegative().max(1_000_000).optional(),
  locale: z.string().trim().max(40).optional(),
  timeZone: z.string().trim().max(60).optional(),
  screen: z.string().trim().max(120).optional(),
  openTaskId: z.string().trim().max(80).optional(),
  network: z.string().trim().max(40).optional(),
  freeDiskMB: z.number().int().nonnegative().optional(),
  appearance: z.string().trim().max(40).optional(),
  windowSize: z.string().trim().max(40).optional(),
  pendingWrites: z.number().int().nonnegative().max(10_000_000).optional(),
  /// Log lines of the session. The apps never log task text.
  appLog: z.string().max(16_000).optional(),
  /// Up to 40 more platform keys.
  extra: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,59}$/), zExtraValue)
    .refine((r) => Object.keys(r).length <= 40, "at most 40 extra keys").optional(),
}).strict();
export type Diagnostics = z.infer<typeof zDiagnostics>;

/** The admin link to a message's screenshot (spec §11.1): behind Access. */
export function screenshotLink(env: Pick<Env, "API_PUBLIC_URL">, id: string): string {
  return `${new URL(env.API_PUBLIC_URL || "https://api.septena.app").origin}/admin/feedback/${encodeURIComponent(id)}/screenshot`;
}

/** The appIntakeSubmissionSchema body for one stored message. */
export function intakeBody(message: PendingMessage, env: Pick<Env, "API_PUBLIC_URL"> = { API_PUBLIC_URL: "" }): Record<string, unknown> {
  let diagnostics: Diagnostics | null = null;
  if (message.diagnostics) {
    const parsed = zDiagnostics.safeParse(JSON.parse(message.diagnostics));
    diagnostics = parsed.success ? parsed.data : null;
  }
  const reporter: Record<string, string> = { ref: message.reporterRef };
  if (message.name) reporter.name = message.name;
  if (message.email) reporter.email = message.email;
  const lines = [message.text];
  const tag = message.source === "testflight" ? "TestFlight feedback" : message.source === "beta" ? "Beta feedback" : null;
  if (tag) lines.push(tag);
  if (message.screenshot) lines.push(`Screenshot: ${screenshotLink(env, message.id)}`);
  if (message.requestId) lines.push(`Request id: ${message.requestId}`);
  if (diagnostics) lines.push(diagnosticsLine(diagnostics));
  const body: Record<string, unknown> = { message_id: message.id, kind: diagnostics ? "report" : "message", reporter, text: lines.join("\n\n") };
  if (diagnostics && (APP_INTAKE_PLATFORMS as readonly string[]).includes(diagnostics.platform)) {
    body.report = {
      platform: diagnostics.platform,
      ...(diagnostics.appVersion ? { app_version: diagnostics.appVersion } : {}),
      ...(diagnostics.build !== undefined ? { build: diagnostics.build } : {}),
    };
  } else if (diagnostics) {
    body.kind = "message";
  }
  return body;
}

/**
 * The diagnostics Starlings' own metadata line does not carry, as one line
 * under the text. Platform, version and build travel in `report`.
 */
export function diagnosticsLine(d: Diagnostics): string {
  return [
    d.osVersion ? `OS ${d.osVersion}` : null,
    d.deviceModel ?? null,
    d.signedIn === undefined ? null : d.signedIn ? "signed in" : "signed out",
    d.plan ? `plan ${d.plan}` : null,
    d.lastSyncAt ? `last sync ${d.lastSyncAt}` : null,
    d.lastSyncError ? `sync error ${d.lastSyncError}` : null,
    d.lastSyncRequestId ? `request ${d.lastSyncRequestId}` : null,
    d.storeFailures ? `${d.storeFailures} failed saves` : null,
    d.locale ?? null,
    d.timeZone ?? null,
    d.screen ? `screen ${d.screen}` : null,
    d.openTaskId ? `task ${d.openTaskId}` : null,
    d.network ? `network ${d.network}` : null,
    d.pendingWrites ? `${d.pendingWrites} pending writes` : null,
  ].filter(Boolean).join(" · ") || "diagnostics: none";
}

/** Sends one stored message to Starlings. True when Starlings took it. */
export async function forward(env: Env, message: PendingMessage, fetcher: typeof fetch = fetch): Promise<boolean> {
  const key = appIntakeKey(env.APP_INTAKE_KEY);
  if (!key) {
    logEvent("support_forward", { ok: false, reason: "not_configured" });
    return false;
  }
  const raw = JSON.stringify(intakeBody(message, env));
  try {
    const res = await fetcher(env.STARLINGS_INTAKE_URL || DEFAULT_INTAKE_URL, {
      method: "POST",
      headers: await appIntakeHeaders(key, "intake", raw),
      body: raw,
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    });
    await res.body?.cancel().catch(() => undefined);
    logEvent("support_forward", { ok: res.ok, status: res.status });
    return res.ok;
  } catch (e) {
    logEvent("support_forward", { ok: false, reason: "network", error: String((e as Error)?.name ?? "error") });
    return false;
  }
}
