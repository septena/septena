import type { Env } from "./env.js";
import { logEvent } from "./util.js";
import { sweepAccounts } from "./admin/accounts.js";
import { recordMetrics } from "./admin/metrics.js";
import { sweepSupport } from "./support/routes.js";
import { sweepTestFlight } from "./support/testflight.js";
import { sweepBeta } from "./api/beta.js";

export const SWEEP_CRON = "*/10 * * * *";

export async function runScheduled(cron: string, env: Env): Promise<void> {
  if (env.MAINTENANCE === "true") return;
  if (cron === SWEEP_CRON) {
    await sweepAccounts(env);
    return;
  }
  await recordMetrics(env);
  await sweepTestFlight(env).catch((e) => logEvent("testflight_feedback", { ok: false, error: String(e) }));
  await sweepSupport(env);
  await sweepBeta(env);
}
