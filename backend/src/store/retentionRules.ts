import { isRowActive, type EntitlementRow } from "../entitlement/entitlement.js";
import { lastSeen } from "./funnel.js";
import type { AccountSummary } from "./TaskStore.js";

// Lapse retention and inactive-account deletion (#263,
// docs/SYNC_SUBSCRIPTION_SPEC.md §6.4 finding 3). Pure: the sweep
// (src/api/retention.ts), AccountStore's candidate filter and the tests share
// these rules.
//
// - Lapse: a paid plan (any row but the trial) ended 12 months ago and the
//   account still has synced files. The server deletes the file bytes in R2
//   (ADR 0091: Free keeps files on the device). Tasks and history stay.
// - Inactive: no device, agent or change for 24 months. The server deletes
//   the account. An account with an active paid row is never inactive: it
//   pays for the hosting.
// - A deletion needs a warning mail that went out (`sent`) at least
//   WARN_LEAD_MS before it. Activity after the warning, or a new plan, takes
//   the warning back.

const DAY_MS = 86_400_000;
export const LAPSE_AFTER_MS = 365 * DAY_MS;
export const INACTIVE_AFTER_MS = 730 * DAY_MS;
export const WARN_LEAD_MS = 30 * DAY_MS;

/// The `meta` keys in the account's TaskStore, in ms.
export const RETENTION_META = {
  inactiveWarnedAt: "retention.inactiveWarnedAt",
  inactiveDeleteOn: "retention.inactiveDeleteOn",
  lapseWarnedAt: "retention.lapseWarnedAt",
  lapseDeleteOn: "retention.lapseDeleteOn",
  /// The plan end whose files were deleted: the same lapse never runs twice.
  lapseDoneFor: "retention.lapseDoneFor",
} as const;
export type RetentionStamps = Record<keyof typeof RETENTION_META, number | null>;
export const NO_RETENTION_STAMPS: RetentionStamps = {
  inactiveWarnedAt: null, inactiveDeleteOn: null, lapseWarnedAt: null, lapseDeleteOn: null, lapseDoneFor: null,
};

export type RetentionAction =
  | { do: "none" }
  | { do: "clear"; kind: "inactive" | "lapse" }
  | { do: "warn"; kind: "inactiveWarning" | "lapseWarning"; deleteOn: number }
  | { do: "deleteAccount" }
  | { do: "deleteFiles"; planEnd: number };

type Row = AccountSummary["entitlements"][number];
const paidRows = (s: AccountSummary) => s.entitlements.filter((r) => r.source !== "trial");
const active = (r: Row, now: number) => isRowActive(r as EntitlementRow, now);

/// The last sign of life: account creation, a device, an agent, a change.
export function lastActivity(createdAt: number, s: AccountSummary): number {
  return Math.max(createdAt, s.firstSeen ?? 0, s.lastChangeAt ?? 0, lastSeen(s) ?? 0);
}

/// The end of the last paid plan, when the account had one and none is
/// active now. Null otherwise.
export function lapsedPlanEnd(s: AccountSummary, now: number): number | null {
  const rows = paidRows(s);
  if (rows.length === 0 || rows.some((r) => active(r, now))) return null;
  const ends = rows.map((r) => r.expiresAt ?? r.signedAt);
  return Math.max(...ends);
}

/// Cheap first pass on the admin index summary (may be a day old): could
/// this account need a warning or a deletion? The sweep decides again on
/// fresh data with `retentionAction`.
export function retentionCandidate(createdAt: number, s: AccountSummary | null, now: number): boolean {
  if (!s) return false;
  const paidActive = paidRows(s).some((r) => active(r, now));
  if (!paidActive && now >= lastActivity(createdAt, s) + INACTIVE_AFTER_MS - WARN_LEAD_MS) return true;
  const end = lapsedPlanEnd(s, now);
  return end !== null && s.fileBytes > 0 && now >= end + LAPSE_AFTER_MS - WARN_LEAD_MS;
}

/// The one step the sweep takes for an account now. Inactivity first: a
/// deleted account needs no lapse step.
export function retentionAction(createdAt: number, s: AccountSummary, stamps: RetentionStamps, now: number): RetentionAction {
  const activity = lastActivity(createdAt, s);
  const paidActive = paidRows(s).some((r) => active(r, now));

  // Inactive account.
  if (stamps.inactiveWarnedAt !== null) {
    if (paidActive || activity > stamps.inactiveWarnedAt || stamps.inactiveDeleteOn === null) return { do: "clear", kind: "inactive" };
    if (now >= stamps.inactiveDeleteOn) return { do: "deleteAccount" };
    return { do: "none" };
  }
  if (!paidActive && now >= activity + INACTIVE_AFTER_MS - WARN_LEAD_MS) {
    return { do: "warn", kind: "inactiveWarning", deleteOn: Math.max(activity + INACTIVE_AFTER_MS, now + WARN_LEAD_MS) };
  }

  // Lapsed plan with files.
  const end = lapsedPlanEnd(s, now);
  if (stamps.lapseWarnedAt !== null) {
    if (end === null || end > stamps.lapseWarnedAt || stamps.lapseDeleteOn === null) return { do: "clear", kind: "lapse" };
    if (now >= stamps.lapseDeleteOn) return { do: "deleteFiles", planEnd: end };
    return { do: "none" };
  }
  if (end !== null && s.fileBytes > 0 && stamps.lapseDoneFor !== end && now >= end + LAPSE_AFTER_MS - WARN_LEAD_MS) {
    return { do: "warn", kind: "lapseWarning", deleteOn: Math.max(end + LAPSE_AFTER_MS, now + WARN_LEAD_MS) };
  }
  return { do: "none" };
}
