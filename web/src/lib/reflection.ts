// The Weekly Reflection header (docs/USER_STATS_SPEC.md §6, #56): Done and
// Let go for this week, then at most one quiet note. The week math and the
// note choice live in the shared core (`summarizeStats`); this file only
// picks the newest week and fills the registry template.

import { summarizeStats } from "./core/index.ts";
import { SURFACES_CATALOG, registryText } from "./generated/registries.ts";
import type { StatRow } from "./types.ts";

export interface WeeklyReflection {
  done: number;
  letGo: number;
  /** The rendered note line, or null: no note means no line. */
  note: string | null;
}

/** Weeks end on Sunday (ISO weekday 7) until the review day (ADR 0070) lands. */
const WEEK_ENDS_ON = 7;

/** `showReflectionStats` (synced, default on). Off hides the header; the rows stay. */
export function reflectionShown(settings: Record<string, unknown>): boolean {
  return settings.showReflectionStats !== false;
}

export function weeklyReflection(rows: StatRow[], today: string, lang: string): WeeklyReflection {
  const summary = summarizeStats({ rows, today, weekEndsOn: WEEK_ENDS_ON, weeks: 1, months: 1 });
  const totals = summary.weeks[0]?.totals ?? {};
  const surface = SURFACES_CATALOG.weeklyReflection;
  const template = summary.note
    ? surface.notes.find((n) => n.id === summary.note?.id)?.text ?? null
    : null;
  return {
    done: totals.done ?? 0,
    letGo: totals.let_go ?? 0,
    note: template && summary.note ? registryText(template, lang, summary.note.params) : null,
  };
}
