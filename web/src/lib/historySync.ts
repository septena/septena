// Pure sequencing decisions for browser history in the web app (no React, no window).
// `SeptenaApp` reads the refs and the location, calls these, and applies the result.

import { hasPendingAuthOrShareParams, parseWebRoute, type LogbookTab, type ParsedWebRoute } from "./routes.ts";
import type { ActiveDestination } from "./types";

export interface UrlSyncFlags {
  /** A popstate was applied and its follow-up sync has not run yet. */
  applyingPopState: boolean;
  /** The first URL sync has happened. */
  hasSyncedInitialUrl: boolean;
  /** The initial URL was an alias that should be replaced, not pushed over. */
  initialRouteCanonicalize: boolean;
}

export interface UrlSyncInput {
  routeReady: boolean;
  systemPreview: boolean;
  appOpen: boolean;
  /** `window.location.search` */
  search: string;
  joinShareOpen: boolean;
  pendingJoinToken: unknown;
  /** URL built from the app state. */
  nextUrl: string;
  /** `pathname + search` of the browser right now. */
  currentUrl: string;
  flags: UrlSyncFlags;
}

export interface UrlSyncResult {
  action: "push" | "replace" | "none";
  url: string | null;
  flags: UrlSyncFlags;
}

/** Decide whether the URL effect writes to history, and the new flag values. */
export function decideUrlSync(input: UrlSyncInput): UrlSyncResult {
  const { flags } = input;
  const none: UrlSyncResult = { action: "none", url: null, flags };
  if (!input.routeReady) return none;
  if (!input.systemPreview && !input.appOpen) return none;
  if (hasPendingAuthOrShareParams(input.search)) return none;
  if (input.joinShareOpen && input.pendingJoinToken) return none;

  const { nextUrl, currentUrl } = input;
  if (flags.applyingPopState) {
    const after = { ...flags, applyingPopState: false };
    return nextUrl !== currentUrl
      ? { action: "replace", url: nextUrl, flags: after }
      : { action: "none", url: null, flags: after };
  }
  if (nextUrl === currentUrl) {
    return {
      action: "none",
      url: null,
      flags: { ...flags, hasSyncedInitialUrl: true, initialRouteCanonicalize: false },
    };
  }
  const after = { ...flags, hasSyncedInitialUrl: true, initialRouteCanonicalize: false };
  if (!flags.hasSyncedInitialUrl || flags.initialRouteCanonicalize) {
    return { action: "replace", url: nextUrl, flags: after };
  }
  return { action: "push", url: nextUrl, flags: after };
}

export interface DeepLinkTaskFacts {
  deletedAt?: string | null;
  status: string;
  project?: string | null;
  area?: string | null;
}

export interface DeepLinkHome {
  destination: ActiveDestination;
  /** Set only when the home is the Logbook. */
  logbookTab?: LogbookTab;
}

export type DeepLinkResolution =
  /** Nothing pending, or the open task is not the deep-linked one. */
  | { kind: "idle" }
  /** The snapshot has no such task yet: keep waiting. */
  | { kind: "waiting" }
  | ({ kind: "resolved" } & DeepLinkHome);

/** Resolve the home list of a task opened by `/task/:id`, once the snapshot has it. */
export function resolveDeepLinkHome(input: {
  deepLinkTaskId: string | null;
  taskPageId: string | null;
  task: DeepLinkTaskFacts | undefined;
  hasProject: (id: string) => boolean;
  hasArea: (id: string) => boolean;
}): DeepLinkResolution {
  const { deepLinkTaskId: deepId, taskPageId, task } = input;
  if (!deepId || taskPageId !== deepId) return { kind: "idle" };
  if (!task) return { kind: "waiting" };
  if (task.deletedAt) {
    return { kind: "resolved", destination: { kind: "smart", id: "logbook" }, logbookTab: "deleted" };
  }
  if (task.status === "done" || task.status === "cancelled") {
    return { kind: "resolved", destination: { kind: "smart", id: "logbook" }, logbookTab: "completed" };
  }
  if (task.project && input.hasProject(task.project)) {
    return { kind: "resolved", destination: { kind: "project", id: task.project } };
  }
  if (task.area && input.hasArea(task.area)) {
    return { kind: "resolved", destination: { kind: "area", id: task.area } };
  }
  return { kind: "resolved", destination: { kind: "smart", id: "today" } };
}

export interface RouteApplyInput {
  /** `mount` reads the initial URL; `popstate` follows Back/Forward. */
  trigger: "mount" | "popstate";
  /** `window.location.pathname` and `window.location.search` */
  pathname: string;
  search: string;
  flags: UrlSyncFlags;
}

export interface RouteApplyResult {
  /** The route the component applies to its state. */
  route: ParsedWebRoute;
  flags: UrlSyncFlags;
}

/** Decide the route to apply on mount or popstate, and the new flag values. */
export function decideRouteApply(input: RouteApplyInput): RouteApplyResult {
  const route = parseWebRoute(input.pathname, input.search);
  const flags =
    input.trigger === "mount"
      ? { ...input.flags, initialRouteCanonicalize: route.canonicalize }
      : { ...input.flags, applyingPopState: true };
  return { route, flags };
}
