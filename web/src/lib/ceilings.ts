// Ceilings on every plan (ADR 0092). The values come from the registry
// (`registry/entities.json` `limits`); the words from `registry/surfaces.json`
// prompts `taskLimit` and `ceilingReached`.
import { ENTITY_LIMITS, SURFACES_CATALOG, registryText } from "./generated/registries.ts";

/** Entities whose `title` the wire schema caps at `titleMax`. */
const TITLED = new Set(["task", "project", "area", "checklistItem"]);
/** Entities whose `notes` the wire schema caps at `notesMax`. */
const NOTED = new Set(["task", "project", "area"]);

/**
 * Cuts `text` to at most `max` UTF-16 units, the unit the server's schema counts.
 * A cut never leaves half of a surrogate pair.
 */
export function clampText(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

/**
 * Clamps `title` and `notes` in a row or an op's fields to the registry
 * ceilings, so a person never meets the server's refusal. Returns the same
 * object when nothing changes.
 */
export function clampCeilingFields<T extends Record<string, unknown>>(entity: string, fields: T): T {
  let out = fields;
  if (TITLED.has(entity) && typeof fields.title === "string" && fields.title.length > ENTITY_LIMITS.titleMax) {
    out = { ...out, title: clampText(fields.title, ENTITY_LIMITS.titleMax) };
  }
  if (NOTED.has(entity) && typeof fields.notes === "string" && fields.notes.length > ENTITY_LIMITS.notesMax) {
    out = { ...out, notes: clampText(fields.notes, ENTITY_LIMITS.notesMax) };
  }
  return out;
}

/** The task ceiling: shows prompt `taskLimit` with the op's number. */
export const TASK_LIMIT_REASON = "task_limit_exceeded";

/** The other ceilings: each shows prompt `ceilingReached`. */
export const CEILING_REASONS: readonly string[] = [
  "project_limit_exceeded",
  "area_limit_exceeded",
  "account_tag_limit_exceeded",
  "turn_limit_exceeded",
  "attachment_limit_exceeded",
  "checklist_limit_exceeded",
  "ref_limit_exceeded",
  "tag_limit_exceeded",
];

/**
 * A free account adds no files (ADR 0092 §1). The upload path shows the plan
 * upsell; a rejected op with this reason raises no notice.
 */
export const ATTACHMENTS_NOT_IN_PLAN = "attachments_not_in_plan";

/** Refusals that raise no notice: the plan upsell already speaks for them. */
export function isQuietRejection(reason: string): boolean {
  return reason === ATTACHMENTS_NOT_IN_PLAN;
}

export interface CeilingNotice {
  title: string;
  message: string;
}

/**
 * The registry words for a ceiling refusal, or null when `reason` is not a
 * ceiling. `limit` is the number the refused op carries.
 */
export function ceilingNotice(reason: string, limit: number | null | undefined, lang = "en"): CeilingNotice | null {
  const promptId = reason === TASK_LIMIT_REASON ? "taskLimit" : CEILING_REASONS.includes(reason) ? "ceilingReached" : null;
  if (!promptId) return null;
  const found = SURFACES_CATALOG.prompts.items.find((p) => p.id === promptId);
  if (!found || !("message" in found) || typeof found.title !== "string") return null;
  const prompt = { title: found.title, message: found.message as string };
  const vars: Record<string, string> =
    typeof limit === "number" ? { limit: new Intl.NumberFormat(lang).format(limit) } : {};
  return { title: registryText(prompt.title, lang, vars), message: registryText(prompt.message, lang, vars) };
}
