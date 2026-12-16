import type { Env } from "../env.js";
import { logEvent } from "../util.js";
import { accountStoreFor } from "../store/AccountStore.js";
import { excludedAccountIds } from "../admin/accounts.js";
import { retentionAction, type RetentionAction } from "../store/retentionRules.js";
import { storeFor } from "./session.js";
import { sendRetentionWarning } from "./lifecycleMails.js";
import { deleteAccountData, emptyAttachmentPrefix } from "./routes.js";

// The retention sweep (#263, docs/SYNC_SUBSCRIPTION_SPEC.md §6.4 finding 3).
// The rules are pure, in src/store/retentionRules.ts. Once a day it reads the
// candidates from the admin index, decides again on each account's fresh
// summary and stamps, and takes one step: warn, delete, or take a warning
// back. A deletion comes only after a warning that went out (`sent`).
//
// `RETENTION` in wrangler.toml: "on" acts, "dry" logs each step it would take
// and changes nothing, anything else skips the sweep.

/// The UTC hour of the daily run, on the hourly cron.
export const RETENTION_HOUR_UTC = 4;
/// At most this many accounts read, and this many steps taken, per day.
const DAILY_READS = 500;
const DAILY_STEPS = 50;

export type RetentionMode = "on" | "dry" | "off";
export const retentionMode = (env: Env): RetentionMode =>
  env.RETENTION === "on" ? "on" : env.RETENTION === "dry" ? "dry" : "off";

export interface RetentionStep { userId: string; action: RetentionAction["do"]; result: string }

/// One account: decide on fresh data and take the step. Returns what it did.
export async function retainAccount(env: Env, userId: string, createdAt: number, mode: "on" | "dry", now = Date.now()): Promise<RetentionStep> {
  const store = storeFor(env, userId);
  const summary = await store.accountSummary(now);
  if (!summary) return { userId, action: "none", result: "empty" };
  const action = retentionAction(createdAt, summary, await store.retentionStamps(), now);
  if (action.do === "none" || mode === "dry") return { userId, action: action.do, result: mode === "dry" ? "dry" : "none" };
  switch (action.do) {
    case "clear":
      await store.setRetentionStamps(action.kind === "inactive"
        ? { inactiveWarnedAt: null, inactiveDeleteOn: null }
        : { lapseWarnedAt: null, lapseDeleteOn: null });
      return { userId, action: "clear", result: action.kind };
    case "warn": {
      const result = await sendRetentionWarning(env, userId, action.kind, action.deleteOn);
      // Only a sent warning starts the clock. No address, or a failure: the
      // account stays as it is and the next run tries again.
      if (result === "sent") {
        await store.setRetentionStamps(action.kind === "inactiveWarning"
          ? { inactiveWarnedAt: now, inactiveDeleteOn: action.deleteOn }
          : { lapseWarnedAt: now, lapseDeleteOn: action.deleteOn });
      }
      return { userId, action: "warn", result: `${action.kind}:${result}` };
    }
    case "deleteFiles":
      await emptyAttachmentPrefix(env, `u/${userId}/att/`);
      await store.setRetentionStamps({ lapseWarnedAt: null, lapseDeleteOn: null, lapseDoneFor: action.planEnd });
      return { userId, action: "deleteFiles", result: "deleted" };
    case "deleteAccount":
      await deleteAccountData(env, userId);
      return { userId, action: "deleteAccount", result: "deleted" };
  }
}

/// Daily: the retention steps that are due. Returns the steps it took.
export async function sweepRetention(env: Env, now = Date.now()): Promise<RetentionStep[]> {
  const mode = retentionMode(env);
  if (mode === "off") return [];
  const accounts = accountStoreFor(env);
  if (!accounts) return [];
  const skip = excludedAccountIds(env);
  const steps: RetentionStep[] = [];
  for (const { userId, createdAt } of await accounts.retentionCandidates(now, DAILY_READS)) {
    if (steps.filter((s) => s.action !== "none").length >= DAILY_STEPS) break;
    if (skip.has(userId)) continue;
    try {
      const step = await retainAccount(env, userId, createdAt, mode, now);
      steps.push(step);
      logEvent("retention_step", { ...step, mode });
    } catch (e) {
      logEvent("retention_failed", { userId, error: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  }
  logEvent("retention_sweep", { mode, steps: steps.length });
  return steps;
}
