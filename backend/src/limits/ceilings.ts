import { ENTITY_LIMITS, PLAN_UPSELLS, SURFACES_CATALOG } from "../generated/registries.js";

// Abuse ceilings (ADR 0092). High caps on what a person or an agent can grow
// without end: tasks (per plan, registry/plans.json `limits.tasks`), projects,
// areas, tags, conversation turns and files on a task (registry/entities.json
// `limits`). The TaskStore enforces them on every plan, always: they do not
// wait for ENTITLEMENT_ENFORCE. A refused op carries the reason, the number
// (`limit`) and one sentence (`rule`) for an agent. The apps show the
// registry prompts `taskLimit` and `ceilingReached`.

export type CeilingReason =
  | "task_limit_exceeded"
  | "project_limit_exceeded"
  | "area_limit_exceeded"
  | "account_tag_limit_exceeded"
  | "turn_limit_exceeded"
  | "attachment_limit_exceeded";

/// The per-account and per-task ceilings that do not depend on the plan.
export const CEILINGS = {
  projects: ENTITY_LIMITS.maxProjectsPerAccount,
  areas: ENTITY_LIMITS.maxAreasPerAccount,
  tags: ENTITY_LIMITS.maxTagsPerAccount,
  turnsPerTask: ENTITY_LIMITS.maxTurnsPerTask,
  attachmentsPerTask: ENTITY_LIMITS.maxAttachmentsPerTask,
} as const;

const count = (n: number): string => n.toLocaleString("en-US");

function promptMessage(id: string): string {
  const prompt = (SURFACES_CATALOG.prompts.items as readonly { id: string; message?: unknown }[]).find((p) => p.id === id);
  if (!prompt || typeof prompt.message !== "string") throw new Error(`registry prompt ${id} is missing`);
  return prompt.message;
}

/// One sentence for the refusal, with the number. The task ceiling uses the
/// words the apps show (prompt `taskLimit`).
export function ceilingRule(reason: CeilingReason, limit: number): string {
  switch (reason) {
    case "task_limit_exceeded": return promptMessage("taskLimit").replace("{limit}", count(limit));
    case "project_limit_exceeded": return `An account holds up to ${count(limit)} projects. Delete one you no longer need, then try again.`;
    case "area_limit_exceeded": return `An account holds up to ${count(limit)} areas. Delete one you no longer need, then try again.`;
    case "account_tag_limit_exceeded": return `An account holds up to ${count(limit)} tags. Use a tag that exists, or delete one first.`;
    case "turn_limit_exceeded": return `A task holds up to ${count(limit)} conversation turns. Make a new task to go on.`;
    case "attachment_limit_exceeded": return `A task holds up to ${count(limit)} files. Remove one first.`;
  }
}

/// The refusal for a new attachment on a plan with no file room (ADR 0092).
export function noFilesRule(): string {
  const u = PLAN_UPSELLS.file_sync;
  return `${u.title}. ${u.detail} Files the account already has stay readable.`;
}
