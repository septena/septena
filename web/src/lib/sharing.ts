import { ApiError } from "./api/client.ts";
import type { ProjectRow, ProjectShareInfo, ShareMember } from "./types.ts";
import { projectShareOf, sharingCopy } from "./waiting.ts";

// Shared projects helpers (docs/PROJECT_SHARING_SPEC.md).

export const SHARE_TOKEN_RE = /^sp_[A-Za-z0-9_-]{32}\.[A-Za-z0-9_-]{32}$/;
export const SHARE_NAME_MAX = 80;

/**
 * Extracts a share invite token from a pasted link or bare token:
 * - `https://api.septena.app/join/<token>` (or any http/https origin `/join/<token>`)
 * - `septask://join/<token>` or `septena://join/<token>`
 * - `/join/<token>`
 * - `<token>`
 */
export function parseShareInviteToken(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (SHARE_TOKEN_RE.test(trimmed)) return trimmed;

  if (trimmed.startsWith("/")) {
    const [pathOnly] = trimmed.split(/[?#]/, 1);
    const segments = pathOnly.split("/").filter(Boolean);
    if (segments.length === 2 && segments[0].toLowerCase() === "join" && SHARE_TOKEN_RE.test(segments[1])) {
      return segments[1];
    }
    return null;
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  const scheme = url.protocol.toLowerCase();
  const path = url.pathname.split("/").filter(Boolean);
  if (scheme === "https:" || scheme === "http:") {
    if (path.length === 2 && path[0].toLowerCase() === "join" && SHARE_TOKEN_RE.test(path[1])) {
      return path[1];
    }
    return null;
  }
  if (scheme === "septask:" || scheme === "septena:") {
    if (url.hostname.toLowerCase() === "join" && path.length === 1 && SHARE_TOKEN_RE.test(path[0])) {
      return path[0];
    }
    return null;
  }
  return null;
}

/** Orders members with the current user first (for filters and assignee menus). */
export function orderedShareMembers(share: ProjectShareInfo, meFirst = true): ShareMember[] {
  if (!meFirst) return [...share.members];
  return [
    ...share.members.filter((m) => m.id === share.me),
    ...share.members.filter((m) => m.id !== share.me),
  ];
}

/** Finds the active local replica project matching a server `shareId`. */
export function findProjectByShareId(projects: readonly ProjectRow[], shareId: string): ProjectRow | null {
  for (const project of projects) {
    if (project.deletedAt) continue;
    const share = projectShareOf(project);
    if (share?.id === shareId) return project;
  }
  return null;
}

/** Localized expiry label for an open invite (`Expires Dec 13, 2026`). */
export function formatShareInviteExpiry(expiresAtMs: number, lang: string): string {
  const prefix = sharingCopy("expires", lang);
  if (!Number.isFinite(expiresAtMs)) return prefix;
  try {
    const formatted = new Intl.DateTimeFormat(lang || "en", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(expiresAtMs));
    return `${prefix} ${formatted}`;
  } catch {
    return `${prefix} ${new Date(expiresAtMs).toISOString().slice(0, 10)}`;
  }
}

/** Maps a `/v1/shares/*` API error to localized copy and an optional plan upsell id. */
export function parseShareError(err: unknown, lang: string): { message: string; upsellId: string | null } {
  if (!(err instanceof ApiError)) {
    return { message: sharingCopy("failed", lang), upsellId: null };
  }
  if (err.status === 402) {
    let upsellId: string | null = "share_create";
    let message = "";
    try {
      const parsed = JSON.parse(err.rawBody || "{}") as { upsell?: unknown; message?: unknown };
      if (parsed.upsell === null) upsellId = null;
      else if (typeof parsed.upsell === "string" && parsed.upsell) upsellId = parsed.upsell;
      if (typeof parsed.message === "string" && parsed.message) message = parsed.message;
    } catch {
      // Keep defaults when rawBody is not JSON.
    }
    return {
      message: message || (upsellId === null ? sharingCopy("full", lang) : sharingCopy("failed", lang)),
      upsellId,
    };
  }
  if (err.status === 401) {
    return { message: sharingCopy("signInFirst", lang), upsellId: null };
  }
  if (err.code === "share_full") {
    return { message: sharingCopy("full", lang), upsellId: null };
  }
  if (err.status === 404) {
    return { message: sharingCopy("invalid", lang), upsellId: null };
  }
  return { message: sharingCopy("failed", lang), upsellId: null };
}
