// The one Review row (docs/REVIEW_SPEC.md §2, #854, #924): the context line and the
// meta line every Review group but Faded draws. Copy is `surfaces.json`
// `reviewRow`; the row component is `ReviewRow.tsx`.

import { SURFACES_CATALOG, registryText } from "./generated/registries.ts";
import { agentRunReasonText } from "./agentRuns.ts";
import type { AgentRun, ConvoRow, ProjectShareInfo, TaskRow, TurnRow } from "./types";
import { effectiveWaitingSince, sharedWaitingTarget, waitingDays, waitingName, WAITING_SURFACE } from "./waiting.ts";

export const REVIEW_ROW = SURFACES_CATALOG.reviewRow;

const CONVERSATION_BLOCK = SURFACES_CATALOG.taskPage.blocks.find((b) => b.kind === "conversation") as
  | { reviewFallback?: string }
  | undefined;
const REVIEW_FALLBACK = CONVERSATION_BLOCK?.reviewFallback ?? "Ready for review";

type AgeGroup = keyof typeof REVIEW_ROW.age;
const isAgeGroup = (id: string): id is AgeGroup => id in REVIEW_ROW.age;

const trimmed = (s: string | null | undefined): string | null => {
  const t = typeof s === "string" ? s.trim() : "";
  return t ? t : null;
};

const newest = (turns: TurnRow[], role?: string): TurnRow | null => {
  let best: TurnRow | null = null;
  for (const t of turns) if ((!role || t.role === role) && (!best || t.seq > best.seq)) best = t;
  return best;
};

/** The context line of a Review row, or null when there is no text. */
export function reviewContext(
  groupId: string,
  task: TaskRow,
  convo: ConvoRow | null,
  turns: TurnRow[],
  lang: string,
  share?: ProjectShareInfo | null,
  failedRun?: AgentRun | null,
): string | null {
  switch (groupId) {
    case "questions": {
      const q = newest(turns, "provider");
      return trimmed(q?.question) ?? trimmed(q?.note);
    }
    case "finished":
      return trimmed(convo?.endStateNote) ?? registryText(REVIEW_FALLBACK, lang);
    case "failed":
      return failedRun ? agentRunReasonText(failedRun, lang) : null;
    case "tracked":
      return trimmed(convo?.endStateNote);
    case "waiting": {
      const name = waitingName(task) ?? sharedWaitingTarget(task, share)?.name ?? null;
      return name ? registryText(WAITING_SURFACE.label.format, lang, { name }) : null;
    }
    case "working":
    case "queued":
    case "stopped": {
      const t = newest(turns, "provider");
      return trimmed(t?.note) ?? trimmed(t?.question);
    }
    default:
      return null;
  }
}

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ["year", 365 * 86_400],
  ["month", 30 * 86_400],
  ["week", 7 * 86_400],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
  ["second", 1],
];

/** "4 hours ago", "yesterday": the full relative format, never "4 hr.". */
export function relativeAgo(iso: string | null | undefined, nowMs: number, lang: string): string | null {
  const at = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(at)) return null;
  const seconds = Math.round((at - nowMs) / 1000);
  const fmt = new Intl.RelativeTimeFormat(lang, { numeric: "auto", style: "long" });
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size || unit === "second") return fmt.format(Math.round(seconds / size), unit);
  }
  return null;
}

/** "today", "yesterday", "5 days ago": a wait counts in whole days. */
export function relativeDays(days: number, lang: string): string {
  return new Intl.RelativeTimeFormat(lang, { numeric: "auto", style: "long" }).format(-days, "day");
}

/** The age on the meta line ("asked 4 hours ago"), or null when the stamp is missing. */
export function reviewAge(
  groupId: string,
  task: TaskRow,
  convo: ConvoRow | null,
  turns: TurnRow[],
  todayYMD: string,
  nowMs: number,
  lang: string,
  share?: ProjectShareInfo | null,
  failedRun?: AgentRun | null,
): string | null {
  if (!isAgeGroup(groupId)) return null;
  let ago: string | null = null;
  switch (groupId) {
    case "questions":
      ago = relativeAgo(newest(turns, "provider")?.ts, nowMs, lang);
      break;
    case "finished":
    case "tracked":
      ago = relativeAgo(convo?.endStateAt, nowMs, lang);
      break;
    case "failed":
      ago = relativeAgo(failedRun?.endedAt ?? failedRun?.startedAt, nowMs, lang);
      break;
    case "waiting": {
      const days = waitingDays(effectiveWaitingSince(task, share), todayYMD);
      ago = days === null ? null : relativeDays(days, lang);
      break;
    }
    default:
      ago = relativeAgo(newest(turns, "provider")?.ts, nowMs, lang);
  }
  return ago ? registryText(REVIEW_ROW.age[groupId].format, lang, { ago }) : null;
}

/** The meta line: "Area › Project · asked 4 hours ago". */
export function reviewMeta(listLabel: string, age: string | null): string {
  return age ? `${listLabel} · ${age}` : listLabel;
}
