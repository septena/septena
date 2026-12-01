// The proposal box and its accept motion (docs/TASK_ROW_LANGUAGE_SPEC.md §3.1.1).
// A row draws as an agent proposal, a dashed box, when it is in the Inbox band
// and an agent added it. When the user accepts it, the dashes close into a solid
// line over `checkbox.acceptCloseMs`, then the row goes on as a normal task.
// The flip comes from the data (a gesture here, another device, an agent), and
// a row can mount again in a new section when it crosses from the Inbox band
// into Today, so the state is kept per task id here, not in one component. The
// same rule as Swift `ProposalAcceptMotion` and Kotlin `ProposalAcceptMotion`.

import { DESIGN_TOKENS } from "./generated/registries.ts";
import type { TaskRow } from "./types";

export const PROPOSAL_ACCEPT = {
  closeMs: DESIGN_TOKENS.checkbox.acceptCloseMs,
  curve: `cubic-bezier(${DESIGN_TOKENS.checkbox.acceptCloseCurve.join(", ")})`,
} as const;

/**
 * The row draws as an agent proposal: in the Inbox band (core membership
 * `inTriageBand`) and added by an agent. The same rule as Swift
 * `SeptenaTask.isProposalBox` and Kotlin `TaskProvenance.isInboxProposal`.
 */
export function isProposalBox(task: Pick<TaskRow, "source">, membership: { inTriageBand: boolean }): boolean {
  return membership.inTriageBand && task.source === "mcp";
}

const dashed = new Set<string>();
const closing = new Map<string, number>();

/**
 * Records the box form of task `id` and returns when its close started (ms,
 * `now`'s clock) while the close plays, else null. `isOpen` is false for a done
 * or cancelled task: those have their own motion and never close.
 */
export function observeProposalBox(
  id: string,
  isDashed: boolean,
  isOpen: boolean,
  now: number = Date.now(),
  durationMs: number = PROPOSAL_ACCEPT.closeMs,
): number | null {
  if (isDashed) {
    dashed.add(id);
    closing.delete(id);
    return null;
  }
  if (dashed.delete(id) && isOpen) closing.set(id, now);
  const start = closing.get(id);
  if (start === undefined) return null;
  if (now - start >= durationMs) {
    closing.delete(id);
    return null;
  }
  return start;
}

/** Forget every recorded box (tests). */
export function resetProposalBoxes(): void {
  dashed.clear();
  closing.clear();
}
