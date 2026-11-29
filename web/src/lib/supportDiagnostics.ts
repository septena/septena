// What Contact Support sends as diagnostics on the web (docs/SUPPORT_SPEC.md
// §4 and §11.3). Only what the browser gives without a permission prompt.
// Never task, project or area content: ids and counts only. The web client
// keeps no in-app log buffer, so `appLog` is not sent.

import { CLIENT_VERSION, type SupportDiagnostics } from "@/lib/api/client";

/** What the app knows at send time. SeptenaApp fills it. */
export interface SupportContext {
  /** The task open on a task page or inline, by id. */
  openTaskId?: string | null;
  /** "system", "light" or "dark", the appearance setting. */
  appearanceMode?: string;
  isDark?: boolean;
  /** Writes still in the sync outbox. */
  pendingWrites?: number;
  lastSyncError?: string | null;
  liveConnected?: boolean;
}

interface NetworkInformationLike {
  effectiveType?: string;
  type?: string;
  saveData?: boolean;
}

const cut = (value: string | undefined | null, max: number): string | undefined => {
  const v = value?.trim();
  return v ? v.slice(0, max) : undefined;
};

export function supportDiagnostics(signedIn: boolean, context: SupportContext = {}): SupportDiagnostics {
  const hasWindow = typeof window !== "undefined";
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const ua = nav?.userAgent ?? "";
  const os = /\(([^)]+)\)/.exec(ua)?.[1] ?? "";
  const connection = (nav as (Navigator & { connection?: NetworkInformationLike }) | undefined)?.connection;
  const online = nav ? nav.onLine : true;
  const network = !online
    ? "offline"
    : cut([connection?.type, connection?.effectiveType].filter(Boolean).join(" "), 40) ?? "online";
  let timeZone: string | undefined;
  try {
    timeZone = cut(Intl.DateTimeFormat().resolvedOptions().timeZone, 60);
  } catch {
    timeZone = undefined;
  }
  const uaPlatform =
    (nav as (Navigator & { userAgentData?: { platform?: string } }) | undefined)?.userAgentData?.platform ??
    nav?.platform ??
    "";

  const extra: Record<string, string | number | boolean> = {};
  if (ua) extra.userAgent = ua.slice(0, 500);
  if (uaPlatform) extra.platform = uaPlatform.slice(0, 500);
  if (hasWindow) extra.devicePixelRatio = window.devicePixelRatio;
  if (connection?.saveData !== undefined) extra.saveData = connection.saveData;
  if (context.liveConnected !== undefined) extra.liveConnected = context.liveConnected;

  return {
    platform: "web",
    osVersion: cut(os, 40),
    deviceModel: cut(ua, 60),
    appVersion: cut(CLIENT_VERSION, 40),
    signedIn,
    lastSyncError: cut(context.lastSyncError, 80),
    locale: cut(nav?.language, 40),
    timeZone,
    screen: hasWindow ? cut(window.location.pathname, 120) : undefined,
    openTaskId: cut(context.openTaskId, 80),
    network,
    appearance:
      context.appearanceMode !== undefined
        ? cut(`${context.appearanceMode} (${context.isDark ? "dark" : "light"})`, 40)
        : undefined,
    windowSize: hasWindow ? `${window.innerWidth}x${window.innerHeight}` : undefined,
    pendingWrites: context.pendingWrites,
    extra,
  };
}
