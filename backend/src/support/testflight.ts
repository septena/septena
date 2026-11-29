// TestFlight feedback into the one support queue (docs/SUPPORT_SPEC.md
// §11.4). The hourly cron reads the screenshot and crash submissions of the
// app from the App Store Connect API, newest first, and stores each new one
// as an inbound message with source `testflight`. Apple's screenshot URLs
// expire, so the image is copied into R2. The beta key (ASC_*) reads it.
// Never log a comment, an email or a crash log.

import type { Env } from "../env.js";
import { asc, ascConfigured } from "../api/beta.js";
import { accountStoreFor } from "../store/AccountStore.js";
import { logEvent, sha256Base64Url } from "../util.js";
import { forward, type Diagnostics } from "./starlings.js";
import { supportStoreFor } from "./store.js";

const PAGE = 50;
const LOG_MAX = 16_000;
const SHOT_MAX_BYTES = 5 * 1024 * 1024;

type Kind = "screenshot" | "crash";
type Json = Record<string, any>;

const PATHS: Record<Kind, string> = { screenshot: "betaFeedbackScreenshotSubmissions", crash: "betaFeedbackCrashSubmissions" };

export const testflightMessageId = (ascId: string) => `tf-${ascId}`;

/// Apple's attributes as our diagnostics. Unknown values go in `extra`.
export function testflightDiagnostics(a: Json, buildVersion: string | null): Diagnostics {
  const family = String(a.deviceFamily ?? "");
  const platform: Diagnostics["platform"] = a.appPlatform === "MAC_OS" || a.devicePlatform === "MAC_OS" ? "macos" : family === "IPAD" ? "ipados" : "ios";
  const mb = (bytes: unknown) => (typeof bytes === "number" && bytes >= 0 ? Math.floor(bytes / 1_048_576) : undefined);
  const str = (v: unknown, max: number) => (typeof v === "string" && v ? v.slice(0, max) : undefined);
  const extra: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries({
    architecture: a.architecture, batteryPercentage: a.batteryPercentage, appUptimeMs: a.appUptimeInMilliseconds,
    pairedAppleWatch: a.pairedAppleWatch, buildBundleId: a.buildBundleId, deviceFamily: a.deviceFamily, diskTotalMB: mb(a.diskBytesTotal),
  })) if (typeof v === "string" ? v.length > 0 : typeof v === "number" || typeof v === "boolean") extra[k] = typeof v === "string" ? v.slice(0, 500) : v;
  const build = buildVersion && /^\d+$/.test(buildVersion) ? Number(buildVersion) : undefined;
  const w = a.screenWidthInPoints, h = a.screenHeightInPoints;
  const d: Diagnostics = {
    platform,
    osVersion: str(a.osVersion, 40),
    deviceModel: str(a.deviceModel, 60),
    build,
    locale: str(a.locale, 40),
    timeZone: str(a.timeZone, 60),
    network: str(a.connectionType, 40),
    freeDiskMB: mb(a.diskBytesAvailable),
    windowSize: typeof w === "number" && typeof h === "number" ? `${w}x${h}` : undefined,
    extra: Object.keys(extra).length ? extra : undefined,
  };
  for (const k of Object.keys(d) as (keyof Diagnostics)[]) if (d[k] === undefined) delete d[k];
  return d;
}

async function copyScreenshot(env: Env, id: string, a: Json): Promise<string | null> {
  const url = Array.isArray(a.screenshots) ? a.screenshots[0]?.url : null;
  if (typeof url !== "string" || !url.startsWith("https://")) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > SHOT_MAX_BYTES) return null;
    const png = bytes[0] === 0x89 && bytes[1] === 0x50;
    const jpg = bytes[0] === 0xff && bytes[1] === 0xd8;
    if (!png && !jpg) return null;
    const key = `support/${id}.${png ? "png" : "jpg"}`;
    await env.ATTACHMENTS.put(key, bytes, { httpMetadata: { contentType: png ? "image/png" : "image/jpeg" } });
    return key;
  } catch {
    return null;
  }
}

async function crashLog(env: Env, ascId: string): Promise<string | undefined> {
  const r = await asc(env, "GET", `/v1/betaFeedbackCrashSubmissions/${encodeURIComponent(ascId)}/crashLog?fields[betaCrashLogs]=logText`);
  const text = r.ok ? r.json?.data?.attributes?.logText : undefined;
  return typeof text === "string" ? text.slice(0, LOG_MAX) : undefined;
}

/// A beta tester's account gets `user:<id>`, so a reply shows in their app.
async function reporterFor(env: Env, email: string | null): Promise<string> {
  if (email) {
    const tester = await accountStoreFor(env)?.betaTester(email).catch(() => null);
    if (tester?.grantedUserId) return `user:${tester.grantedUserId}`;
    return `testflight:${await sha256Base64Url(email)}`;
  }
  return "testflight:unknown";
}

/** Cron: pulls new TestFlight feedback into the queue. Returns how many items it added. */
export async function sweepTestFlight(env: Env): Promise<number> {
  const stub = supportStoreFor(env);
  if (!stub || !ascConfigured(env)) return 0;
  let added = 0;
  for (const kind of ["screenshot", "crash"] as const) {
    const fields = kind === "screenshot"
      ? "createdDate,comment,email,deviceModel,osVersion,locale,timeZone,architecture,connectionType,pairedAppleWatch,appUptimeInMilliseconds,diskBytesAvailable,diskBytesTotal,batteryPercentage,screenWidthInPoints,screenHeightInPoints,appPlatform,devicePlatform,deviceFamily,buildBundleId,screenshots,build,tester"
      : "createdDate,deviceModel,osVersion,locale,timeZone,architecture,connectionType,pairedAppleWatch,appUptimeInMilliseconds,diskBytesAvailable,diskBytesTotal,batteryPercentage,screenWidthInPoints,screenHeightInPoints,appPlatform,devicePlatform,deviceFamily,buildBundleId,build,tester";
    const r = await asc(env, "GET", `/v1/apps/${encodeURIComponent(env.ASC_APP_ID!)}/${PATHS[kind]}?sort=-createdDate&limit=${PAGE}`
      + `&include=build,tester&fields[${PATHS[kind]}]=${fields}&fields[builds]=version&fields[betaTesters]=email,firstName,lastName`);
    if (!r.ok) {
      logEvent("testflight_feedback", { ok: false, kind, status: r.status });
      continue;
    }
    const included = new Map<string, Json>((r.json?.included ?? []).map((x: Json) => [`${x.type}:${x.id}`, x]));
    for (const item of (r.json?.data ?? []) as Json[]) {
      const id = testflightMessageId(String(item.id));
      // Newest first: the first one we have means the rest are older and stored.
      if (await stub.has(id)) break;
      const a: Json = item.attributes ?? {};
      const tester = included.get(`betaTesters:${item.relationships?.tester?.data?.id}`)?.attributes ?? {};
      const build = included.get(`builds:${item.relationships?.build?.data?.id}`)?.attributes?.version ?? null;
      const email = typeof (a.email ?? tester.email) === "string" ? String(a.email ?? tester.email).trim().toLowerCase() : null;
      const name = [tester.firstName, tester.lastName].filter((x) => typeof x === "string" && x).join(" ") || null;
      const diagnostics = testflightDiagnostics(a, build);
      if (kind === "crash") {
        const log = await crashLog(env, String(item.id));
        if (log) diagnostics.appLog = log;
      }
      const text = kind === "crash" ? "Crash report from TestFlight." : (typeof a.comment === "string" && a.comment.trim() ? a.comment.trim().slice(0, 4_000) : "Screenshot from TestFlight, no comment.");
      const screenshot = kind === "screenshot" ? await copyScreenshot(env, id, a) : null;
      const createdAt = Date.parse(String(a.createdDate ?? "")) || Date.now();
      const reporterRef = await reporterFor(env, email);
      const res = await stub.addInbound({
        id, reporterRef, text, email, name: name?.slice(0, 120) ?? null, diagnostics: JSON.stringify(diagnostics),
        source: "testflight", screenshot, now: createdAt,
      });
      if ("conflict" in res || !res.created) continue;
      added += 1;
      const pending = { id, reporterRef, text, email, name, diagnostics: JSON.stringify(diagnostics), source: "testflight" as const, screenshot };
      if (await forward(env, pending)) await stub.markSent(id);
    }
  }
  if (added) logEvent("testflight_feedback", { ok: true, added });
  return added;
}
