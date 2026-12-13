import type { Env } from "../env.js";
import { attachmentQuotaBytes, decide, type LimitBreach, type PlanState } from "../entitlement/entitlement.js";
import { logEvent } from "../util.js";

// What an app upload (`PUT /v1/attachments/:id`) and an agent upload
// (src/shadow/attachments.ts) share: where the bytes live, and the plan gate.

export function attachmentKey(userId: string, id: string): string {
  return `u/${userId}/att/${id}`;
}

export interface AttachmentRefusal {
  error: "attachments_not_in_plan" | "attachment_quota";
  breach: LimitBreach;
}

/// Server attachments are a plan limit. A plan with no file room (the free
/// account) adds no file, always, like sharing (ADR 0092): this does not wait
/// for ENTITLEMENT_ENFORCE. Files the account already has stay readable. A
/// full quota on a paid plan goes through `decide`. null = the bytes fit.
export async function attachmentRefusal(
  env: Env, userId: string, plan: PlanState | null, length: number, storedBytes: () => Promise<number>,
): Promise<AttachmentRefusal | null> {
  const quota = plan ? attachmentQuotaBytes(plan.limits) : null;
  if (!plan || quota === null) return null;
  if (quota === 0) {
    logEvent("entitlement_blocked", { surface: "attachment_upload", userId, plan: plan.plan, limit: "attachmentsGB" });
    return { error: "attachments_not_in_plan", breach: { limit: "attachmentsGB", upsell: "file_sync" } };
  }
  if ((await storedBytes()) + length <= quota) return null;
  const breach: LimitBreach = { limit: "attachmentsGB", upsell: "file_elsewhere" };
  if (decide(env, userId, "attachment_upload", plan, breach) !== "block") return null;
  return { error: "attachment_quota", breach };
}
