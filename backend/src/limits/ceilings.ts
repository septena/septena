import { ENTITY_LIMITS } from "../generated/registries.js";

// Abuse ceilings (ADR 0092). High caps on what a person or an agent can grow
// without end: projects, areas, tags, conversation turns and files on a task
// (registry/entities.json `limits`). The TaskStore enforces them on every
// plan, always: they do not wait for ENTITLEMENT_ENFORCE. A refused op
// carries the reason, the number (`limit`) and one sentence (`rule`) for an
// agent. The apps show the registry prompt `ceilingReached`.

export type CeilingReason =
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

/// One sentence for the refusal, with the number.
export function ceilingRule(reason: CeilingReason, limit: number): string {
  switch (reason) {
    case "project_limit_exceeded": return `An account holds up to ${count(limit)} projects. Delete one you no longer need, then try again.`;
    case "area_limit_exceeded": return `An account holds up to ${count(limit)} areas. Delete one you no longer need, then try again.`;
    case "account_tag_limit_exceeded": return `An account holds up to ${count(limit)} tags. Use a tag that exists, or delete one first.`;
    case "turn_limit_exceeded": return `A task holds up to ${count(limit)} conversation turns. Make a new task to go on.`;
    case "attachment_limit_exceeded": return `A task holds up to ${count(limit)} files. Remove one first.`;
  }
}
