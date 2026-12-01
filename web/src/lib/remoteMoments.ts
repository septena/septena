// Remote moments (docs/HAPTICS_SPEC.md §3.1, registry/tokens.json
// motion.remoteMoment): two changes another actor makes while the list is on
// screen. An agent reply pops the row's unread corner dot; a hand-back slides
// the row into Finished work on Review. The web has no haptics, so only the
// motion plays. This file holds the pure diff and the tokens as CSS custom
// properties; SeptenaApp runs the diff after a sync, never on a list's first
// read and never for a local write.

import { DESIGN_TOKENS } from "./generated/registries.ts";
import type { TurnRow } from "./types";

export const REMOTE_MOMENT_MOTION = DESIGN_TOKENS.motion.remoteMoment;

/** What the diff needs to know about one drawn row. */
export interface MomentRow {
  id: string;
  /** The highest seq of the conversation's provider turns, 0 when none. */
  providerSeq: number;
  /** The row draws the unread corner dot. */
  dot: boolean;
  /** The row is in the Finished work group of Review. */
  finished: boolean;
}

/** The highest seq of a provider turn, or 0. */
export function latestProviderSeq(turns: readonly Pick<TurnRow, "seq" | "role">[]): number {
  let max = 0;
  for (const t of turns) if (t.role === "provider" && t.seq > max) max = t.seq;
  return max;
}

/**
 * Rows the list drew before that got a new provider turn and draw the corner
 * dot now: their dot pops. A row that was not drawn before is an arrival, not
 * a reply.
 */
export function agentRepliedIds(prev: ReadonlyMap<string, MomentRow>, next: Iterable<MomentRow>): string[] {
  const ids: string[] = [];
  for (const row of next) {
    const before = prev.get(row.id);
    if (before && row.dot && row.providerSeq > before.providerSeq) ids.push(row.id);
  }
  return ids;
}

/**
 * Rows in Finished work now that were not in it before: they came from
 * another group (often Working) or were not on the list. They slide in.
 */
export function handedBackIds(prev: ReadonlyMap<string, MomentRow>, next: Iterable<MomentRow>): string[] {
  const ids: string[] = [];
  for (const row of next) {
    if (row.finished && !prev.get(row.id)?.finished) ids.push(row.id);
  }
  return ids;
}

/** How long a moment's class stays on its row: the longer of the two motions. */
export function remoteMomentHoldMs(): number {
  return Math.max(REMOTE_MOMENT_MOTION.dotPopMs, REMOTE_MOMENT_MOTION.handBackMs) + 60;
}

/** The remote moment tokens as CSS custom properties on the document root; globals.css reads them. */
export function remoteMomentCssVars(): Record<string, string> {
  const m = REMOTE_MOMENT_MOTION;
  return {
    "--septena-dot-pop-ms": `${m.dotPopMs}ms`,
    "--septena-dot-from-scale": String(m.dotFromScale),
    "--septena-dot-peak-scale": String(m.dotPeakScale),
    "--septena-hand-back-ms": `${m.handBackMs}ms`,
    "--septena-hand-back-distance": `${m.handBackDistance}px`,
  };
}
