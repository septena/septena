// Do: one task now (docs/DO_SPEC.md, ADR 0041). The rules live in the shared
// core (`resolveDoSessions`). This file reads the rows of the local store for
// the core and for the Do screen and the notice. It holds no Do rule.

import {
  resolveDoSessions,
  type CoreConversationState,
  type CoreDoResolution,
  type CoreDoSessionInput,
} from "./core/index.ts";
import type { ChecklistItemRow, ConvoRow, DoSessionRow, StoreSnapshot, TaskRow, TurnRow } from "./types.ts";

/** The open Do, as a surface draws it. The title is a copy, so the notice needs no other read. */
export interface DoState {
  sessionId: string;
  taskId: string;
  title: string;
  startedMs: number;
  plannedMinutes: number | null;
  plannedEndMs: number | null;
  staleAtMs: number;
  isStale: boolean;
}

/** A Do that just ended here: `startedMs` is the cutoff for agent requests that came in during it (§4). */
export interface DoEnded {
  startedMs: number;
  endedMs: number;
}

function liveRows(rows: readonly DoSessionRow[]): DoSessionRow[] {
  return rows.filter((row) => !row.deletedAt);
}

function isOpen(row: DoSessionRow): boolean {
  return !row.endedAt;
}

/**
 * The status the core reads for a row's task. A task that is not here may
 * still be on its way in a pull: it counts as open, and the store ends the Do
 * when the task is really gone. Null means deleted or faded (§2.1 rule 5).
 */
function taskStatusOf(tasks: ReadonlyMap<string, TaskRow>, taskId: string): string | null {
  const task = tasks.get(taskId);
  if (!task) return "open";
  if (task.deletedAt || task.fadedAt) return null;
  return task.status;
}

/** Every open row, and every row that started after the oldest open one: what the core needs. */
export function doRulesInput(rows: readonly DoSessionRow[], tasks: readonly TaskRow[]): CoreDoSessionInput[] {
  const live = liveRows(rows);
  const opens = live.filter(isOpen).map((row) => Date.parse(row.startedAt)).filter(Number.isFinite);
  if (opens.length === 0) return [];
  const oldest = Math.min(...opens);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  return live
    .filter((row) => Date.parse(row.startedAt) >= oldest)
    .map((row) => ({
      id: row.id,
      startedAt: row.startedAt,
      plannedMinutes: typeof row.plannedMinutes === "number" ? row.plannedMinutes : null,
      confirmedAt: row.confirmedAt ?? null,
      endedAt: row.endedAt ?? null,
      taskStatus: taskStatusOf(byId, row.taskId),
    }));
}

/** The core's answer over these rows, or null when the core refuses them. Never writes. */
export function resolveDo(rows: readonly DoSessionRow[], tasks: readonly TaskRow[], now: Date): CoreDoResolution | null {
  const input = doRulesInput(rows, tasks);
  if (input.length === 0) return { ends: [], current: null };
  try {
    return resolveDoSessions(input, now.toISOString());
  } catch {
    return null;
  }
}

/** The open Do of this account, or null. A stale Do is here too: its notice asks (§2.2). */
export function currentDo(snapshot: Pick<StoreSnapshot, "doSessions" | "tasks">, now: Date): DoState | null {
  const current = resolveDo(snapshot.doSessions, snapshot.tasks, now)?.current;
  if (!current) return null;
  const row = snapshot.doSessions.find((r) => r.id === current.id);
  if (!row) return null;
  const task = snapshot.tasks.find((t) => t.id === row.taskId);
  return {
    sessionId: row.id,
    taskId: row.taskId,
    title: task?.title ?? "",
    startedMs: current.startedMs,
    plannedMinutes: typeof row.plannedMinutes === "number" ? row.plannedMinutes : null,
    plannedEndMs: current.plannedEndMs,
    staleAtMs: current.staleAtMs,
    isStale: current.isStale,
  };
}

/**
 * The minutes a surface shows: down to the planned end, then up from the
 * start again past it. Whole minutes (§4).
 */
export function doMinutes(state: DoState, nowMs: number): number {
  if (state.plannedEndMs !== null && nowMs < state.plannedEndMs) {
    return Math.ceil((state.plannedEndMs - nowMs) / 60_000);
  }
  return Math.max(0, Math.floor((nowMs - state.startedMs) / 60_000));
}

/** How far the ring is drawn, 0 to 1: it empties over a planned length, or fills once an hour (§7.1). */
export function doRingFill(state: DoState, nowMs: number): number {
  if (state.plannedEndMs !== null && nowMs < state.plannedEndMs) {
    const total = state.plannedEndMs - state.startedMs;
    return total > 0 ? Math.max(0, Math.min(1, (state.plannedEndMs - nowMs) / total)) : 0;
  }
  const hour = 60 * 60_000;
  return ((nowMs - state.startedMs) % hour) / hour;
}

/** `12 min` or `1 hr, 5 min`, in the user's language. Whole minutes only. */
export function formatDoLength(minutes: number, lang: string): string {
  const unit = (value: number, name: "hour" | "minute") =>
    new Intl.NumberFormat(lang, { style: "unit", unit: name, unitDisplay: "short" }).format(value);
  if (minutes < 60) return unit(minutes, "minute");
  const rest = minutes % 60;
  const hours = unit(Math.floor(minutes / 60), "hour");
  return rest === 0 ? hours : `${hours} ${unit(rest, "minute")}`;
}

/**
 * Which Do of this task this is, the open one included. The core has no
 * count, so this reads the task's rows (issue #522 item 6).
 */
export function doCountForTask(rows: readonly DoSessionRow[], taskId: string): number {
  return liveRows(rows).filter((row) => row.taskId === taskId).length;
}

/** "Where you stopped": the note of the task's latest row that has one. */
export function lastDoNote(rows: readonly DoSessionRow[], taskId: string): string | null {
  const withNote = liveRows(rows)
    .filter((row) => row.taskId === taskId && typeof row.note === "string" && row.note.trim() !== "")
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return withNote[0]?.note?.trim() ?? null;
}

/** True when the task has a checklist, open steps or not. */
export function hasChecklist(items: readonly ChecklistItemRow[], taskId: string): boolean {
  return items.some((item) => item.taskId === taskId && !item.deletedAt);
}

const FULL_KEY = "septena.do.fullSession";

/** The Do this tab shows in full. Local state, never synced (§4). */
export function readFullSession(): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(FULL_KEY);
  } catch {
    return null;
  }
}

export function writeFullSession(sessionId: string | null): void {
  try {
    if (typeof window === "undefined") return;
    if (sessionId) window.localStorage.setItem(FULL_KEY, sessionId);
    else window.localStorage.removeItem(FULL_KEY);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
}

/**
 * Updates the post-Do-exit window across transitions of the open Do (docs/DO_SPEC.md §4).
 * Any open Do clears it; an active Do transitioning to none records its start and end
 * unless an explicit exit already did. A stale Do lapsing silently does not raise the notice.
 */
export function nextDoEnded(
  previous: DoState | null,
  current: DoState | null,
  existing: DoEnded | null,
  nowMs: number,
): DoEnded | null {
  if (current !== null) return null;
  if (previous !== null && !previous.isStale) {
    return existing ?? { startedMs: previous.startedMs, endedMs: nowMs };
  }
  return existing;
}

/**
 * Timestamp (epoch ms) when an open task's agent request arrived, or null if it is not
 * waiting on a human decision in Review. Matches Android `TaskHomeViewModel.agentRequestTimes`.
 */
export function agentRequestTimeMs(
  task: Pick<TaskRow, "status" | "deletedAt" | "kind">,
  convoState: Pick<CoreConversationState, "needsHumanReview" | "awaitsHuman"> | null,
  convo: Pick<ConvoRow, "endStateAt"> | null,
  turns: readonly Pick<TurnRow, "seq" | "ts">[],
): number | null {
  if (task.deletedAt || task.kind === "heading" || task.status !== "open" || !convoState) return null;
  let stamp: string | null | undefined = null;
  if (convoState.needsHumanReview) {
    stamp = convo?.endStateAt;
  } else if (convoState.awaitsHuman) {
    let latest: Pick<TurnRow, "seq" | "ts"> | null = null;
    for (const turn of turns) {
      if (!latest || turn.seq > latest.seq) latest = turn;
    }
    stamp = latest?.ts;
  }
  if (!stamp) return null;
  const ms = Date.parse(stamp);
  return Number.isFinite(ms) ? ms : null;
}

/** Counts open agent requests that arrived at or after `ended.startedMs`. */
export function countAgentRequestsSince(requestTimesMs: readonly number[], ended: DoEnded | null): number {
  if (!ended) return 0;
  let count = 0;
  for (const ms of requestTimesMs) {
    if (ms >= ended.startedMs) count++;
  }
  return count;
}
