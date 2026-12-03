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

// ---- Logbook Rhythm (docs/USER_STATS_SPEC.md §6.2, ST3 #818) ----
// The expanded Logbook card: Foundations, Recent weeks and Details. Every
// number comes from `summarizeStats`; this file only reorders and labels.

/** Recent weeks shows this many Mon to Sun weeks (spec §6.2: 8 to 12). */
export const RHYTHM_WEEKS = 12;

export interface RhythmWeek {
  start: string;
  end: string;
  done: number;
  letGo: number;
  /** "Week of Nov 24: 12 done, 3 let go": tooltip and screen reader line. */
  label: string;
}

export interface RhythmCounts {
  capturedByYou: number;
  capturedByAgents: number;
  moved: number;
}

export interface LogbookRhythm {
  foundations: {
    done: number;
    letGo: number;
    sweeps: number;
    /** Shown only above 0: nothing counts wrap-ups until Daily Review ships. */
    wrapUps: number;
    recentSweeps: { count: number; weeks: number };
  };
  /** Oldest first, so the newest week sits on the right. */
  weeks: RhythmWeek[];
  /** The largest Done or Let go in `weeks`: the one shared scale, 0 when all are empty. */
  scaleMax: number;
  details: { week: RhythmCounts; month: RhythmCounts };
}

function shortDate(ymd: string, lang: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat(lang, { month: "short", day: "numeric" }).format(new Date(y, m - 1, d));
}

function counts(totals: Record<string, number> | undefined): RhythmCounts {
  return {
    capturedByYou: totals?.created ?? 0,
    capturedByAgents: totals?.created_agent ?? 0,
    moved: totals?.deferred ?? 0,
  };
}

export function logbookRhythm(rows: StatRow[], today: string, lang: string): LogbookRhythm {
  const summary = summarizeStats({ rows, today, weekEndsOn: WEEK_ENDS_ON, weeks: RHYTHM_WEEKS, months: 1 });
  const surface = SURFACES_CATALOG.logbookRhythm;
  const weeks = [...summary.weeks].reverse().map((w): RhythmWeek => {
    const done = w.totals.done ?? 0;
    const letGo = w.totals.let_go ?? 0;
    return {
      start: w.start,
      end: w.end,
      done,
      letGo,
      label: registryText(surface.recentWeeks.weekLabel, lang, { date: shortDate(w.start, lang), done, letGo }),
    };
  });
  return {
    foundations: {
      done: summary.foundations.done,
      letGo: summary.foundations.let_go,
      sweeps: summary.foundations.sweep,
      wrapUps: summary.foundations.wrap_up,
      recentSweeps: summary.recentSweeps,
    },
    weeks,
    scaleMax: weeks.reduce((max, w) => Math.max(max, w.done, w.letGo), 0),
    details: { week: counts(summary.weeks[0]?.totals), month: counts(summary.months[0]?.totals) },
  };
}

/** The first label under the chart: the start of the oldest week. */
export function rhythmStartLabel(rhythm: LogbookRhythm, lang: string): string {
  const first = rhythm.weeks[0];
  return first ? shortDate(first.start, lang) : "";
}
