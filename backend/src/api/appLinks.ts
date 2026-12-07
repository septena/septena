// App links for invite URLs (issue #560, docs/PROJECT_SHARING_SPEC.md §9 S1b).
// A tap on https://api.septena.app/join/<token> opens the installed app:
// iOS, iPadOS and macOS read the apple-app-site-association file, Android
// verifies assetlinks.json. A device without the app opens the join page.
//
// Apple fetches the file through its CDN at install and on updates: it must
// answer 200 with application/json and no redirect (backend/LEARNINGS.md).

import type { Context } from "hono";
import type { Env } from "../env.js";

/// The URL paths that open the app instead of the browser.
export const APP_LINK_PATHS = ["/join/*"] as const;

/// The App ID of every Apple target: iPhone, iPad and both Mac builds share it.
export const APPLE_BUNDLE_ID = "com.septena.tasks";
/// The Android application id (android/app/build.gradle.kts).
export const ANDROID_PACKAGE = "app.septena.android";

const TEAM_ID = /^[A-Z0-9]{10}$/;
const SHA256 = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "public, max-age=3600",
};

/// The AASA body, or null when APPLE_TEAM_ID is unset or malformed.
export function appleAppSiteAssociation(teamId: string | undefined) {
  const team = teamId?.trim() ?? "";
  if (!TEAM_ID.test(team)) return null;
  return {
    applinks: {
      details: [
        {
          appIDs: [`${team}.${APPLE_BUNDLE_ID}`],
          components: APP_LINK_PATHS.map((path) => ({ "/": path })),
        },
      ],
    },
  };
}

/// The SHA-256 certificate fingerprints in a comma separated list, in the
/// `AA:BB:…` form assetlinks.json uses. Malformed entries are dropped.
export function parseFingerprints(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((value) => value.trim().toUpperCase())
    .filter((value) => SHA256.test(value));
}

/// The Digital Asset Links statement list, or null when no fingerprint is set.
export function assetLinks(fingerprints: string | undefined) {
  const certs = parseFingerprints(fingerprints);
  if (certs.length === 0) return null;
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: ANDROID_PACKAGE,
        sha256_cert_fingerprints: certs,
      },
    },
  ];
}

export function appleAppSiteAssociationRoute(c: Context<{ Bindings: Env }>) {
  const body = appleAppSiteAssociation(c.env.APPLE_TEAM_ID);
  return body ? c.json(body, 200, JSON_HEADERS) : c.json({ error: "not_found" }, 404);
}

export function assetLinksRoute(c: Context<{ Bindings: Env }>) {
  const body = assetLinks(c.env.ANDROID_CERT_SHA256);
  return body ? c.json(body, 200, JSON_HEADERS) : c.json({ error: "not_found" }, 404);
}
