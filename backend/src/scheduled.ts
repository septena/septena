import type { Env } from "./env.js";
import { logEvent } from "./util.js";
import { sweepAccounts } from "./admin/accounts.js";
import { recordMetrics } from "./admin/metrics.js";
import { sweepSupport } from "./support/routes.js";
import { sweepTestFlight } from "./support/testflight.js";
import { sweepBeta } from "./api/beta.js";
import { sweepLifecycleMails } from "./api/lifecycleMails.js";
import { backupTick } from "./backups/run.js";
import { RETENTION_HOUR_UTC, sweepRetention } from "./api/retention.js";

export const SWEEP_CRON = "*/10 * * * *";

export async function runScheduled(cron: string, env: Env): Promise<void> {
  // The daily backup (#1197, docs/backups.md) on the hourly cron: from 03:00
  // UTC each tick goes on with the day's objects, then the 36-hour age check.
  // It runs in maintenance too: it only reads production data.
  if (cron !== SWEEP_CRON) await backupTick(env);
  if (env.MAINTENANCE === "true") return;
  if (cron === SWEEP_CRON) {
    await sweepAccounts(env);
    return;
  }
  await recordMetrics(env);
  await sweepTestFlight(env).catch((e) => logEvent("testflight_feedback", { ok: false, error: String(e) }));
  await sweepSupport(env);
  await sweepBeta(env);
  await sweepLifecycleMails(env).catch((e) => logEvent("lifecycle_mail_failed", { error: String(e) }));
  if (new Date().getUTCHours() === RETENTION_HOUR_UTC) {
    await sweepRetention(env).catch((e) => logEvent("retention_failed", { error: String(e) }));
  }
}
