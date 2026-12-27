// Task leave motion (docs/TASK_LEAVE_MOTION_SPEC.md). A task never vanishes:
// when a row leaves a visible list, the list shows where it went. This file
// holds the pure cause rule (§3, golden vectors in
// registry/shell-conformance/leave-cause.json), the motion tokens as CSS
// custom properties (§7), and the timer controller that pins leaving rows at
// their slot (§5.5), beside the completion settle in settle.ts.

import { COMPLETION_MOTION } from "./settle.ts";
import { DESIGN_TOKENS } from "./generated/registries.ts";
import type { TaskRow } from "./types";

export const LEAVE_MOTION = DESIGN_TOKENS.motion.leave;

export type LeaveCause =
  | "dismissed"
  | "deleted"
  | "done"
  | "cancelled"
  | "faded"
  | "today"
  | "later"
  | "anytime"
  | "moved"
  | "none";

export type LeaveDestination =
  | { kind: "today" }
  | { kind: "anytime" }
  | { kind: "day"; date: string }
  | { kind: "place"; areaId: string | null; projectId: string | null };

export interface LeaveResult {
  cause: LeaveCause;
  destination?: LeaveDestination;
}

/** The fields the cause rule reads, in the shape of the golden vectors. */
export interface LeaveTask {
  status: string;
  today: boolean;
  scheduled: string | null;
  areaId: string | null;
  projectId: string | null;
  deleted: boolean;
  fadedAt: string | null;
  dropReason: string | null;
  /** The list drew the row as an agent proposal (a dashed box). Read from `before` only. */
  proposal?: boolean;
  /**
   * An arrived deadline holds the task on Today, unless the user planned past
   * it (`deferredDeadline`) or another member has the task.
   */
  deadline?: string | null;
  deferredDeadline?: string | null;
  assignedToOther?: boolean;
}

/** `proposal`: whether the list drew the row as a dashed proposal box (`isProposalBox`). */
export function leaveTaskOf(row: TaskRow, proposal = false): LeaveTask {
  return {
    status: String(row.status),
    today: Boolean(row.today),
    scheduled: row.scheduled ?? null,
    areaId: row.area ?? null,
    projectId: row.project ?? null,
    deleted: Boolean(row.deletedAt),
    fadedAt: row.fadedAt ?? null,
    dropReason: row.dropReason ?? null,
    proposal,
    deadline: row.deadline ?? null,
    deferredDeadline: row.deferredDeadline ?? null,
    assignedToOther: Boolean(row.assignedToOther),
  };
}

function heldByDeadline(t: LeaveTask, today: string): boolean {
  const deadline = t.deadline ? t.deadline.slice(0, 10) : null;
  if (deadline === null || deadline > today || t.assignedToOther) return false;
  return !(t.scheduled && t.deferredDeadline?.slice(0, 10) === deadline);
}

/** "The day" of a task (§3): today for the pin, a date on or before today or an arrived deadline that holds it there, else the earlier of the future date and the future deadline (the day Upcoming files it under), else none. */
function dayOf(t: LeaveTask, today: string): string | null {
  const scheduled = t.scheduled ? t.scheduled.slice(0, 10) : null;
  if (t.today || (scheduled !== null && scheduled <= today) || heldByDeadline(t, today)) return today;
  const deadline = t.deadline ? t.deadline.slice(0, 10) : null;
  const future = deadline !== null && deadline > today && !t.assignedToOther ? deadline : null;
  if (scheduled !== null && future !== null) return scheduled < future ? scheduled : future;
  return scheduled ?? future;
}

/**
 * Why a row left a visible list (§3). `before` is the row as the list drew it,
 * `after` the task in the store after the change (null when gone), `today` the
 * device's calendar day (YYYY-MM-DD). The first match wins.
 */
export function leaveCause(before: LeaveTask, after: LeaveTask | null, today: string): LeaveResult {
  // Rule 0: a proposal the user turned down (dropped or deleted) dissolves. One let go by the fade stays faded.
  if (before.proposal) {
    if (!after || after.deleted) return { cause: "dismissed" };
    if (after.status === "cancelled" && after.dropReason !== "faded") return { cause: "dismissed" };
  }
  if (!after || after.deleted) return { cause: "deleted" };
  if (after.status === "done") return { cause: "done" };
  if (after.status === "cancelled") return { cause: after.dropReason === "faded" ? "faded" : "cancelled" };
  if (after.fadedAt && !before.fadedAt) return { cause: "faded" };
  const dayBefore = dayOf(before, today);
  const dayAfter = dayOf(after, today);
  if (dayBefore !== dayAfter) {
    if (dayAfter === today) return { cause: "today", destination: { kind: "today" } };
    if (dayAfter !== null) return { cause: "later", destination: { kind: "day", date: dayAfter } };
    return { cause: "anytime", destination: { kind: "anytime" } };
  }
  // Rule 9, with §5.8: Keep from Faded, and Restore from Deleted or the
  // Logbook, are `moved` to the task's list.
  const placeChanged = before.areaId !== after.areaId || before.projectId !== after.projectId;
  const kept = Boolean(before.fadedAt) && !after.fadedAt;
  const restored = before.deleted || (before.status !== "open" && after.status === "open");
  if (placeChanged || kept || restored) {
    return { cause: "moved", destination: { kind: "place", areaId: after.areaId, projectId: after.projectId } };
  }
  return { cause: "none" };
}

/** Causes that mark the row with a destination chip and hold (§4). */
export const MARKED_CAUSES: ReadonlySet<LeaveCause> = new Set(["later", "anytime", "today", "moved"]);

/** The exit shape of a cause (§4): the CSS reads it from `data-leave-exit`. */
export type LeaveExit = "forward" | "back" | "lift" | "delete" | "dissolve" | "fade" | "none";

export function leaveExitOf(cause: LeaveCause): LeaveExit {
  switch (cause) {
    case "later":
    case "anytime":
      return "forward";
    case "today":
      return "back";
    case "moved":
      return "lift";
    case "deleted":
      return "delete";
    case "faded":
    case "dismissed":
      return "dissolve";
    case "done":
    case "cancelled":
      return "fade";
    case "none":
      return "none";
  }
}

/** How long the exit beat runs, in ms. Reduce Motion is a plain fade over `exitMs` (§5.6). */
export function leaveExitMs(cause: LeaveCause, reducedMotion = false): number {
  if (reducedMotion) return LEAVE_MOTION.exitMs;
  switch (cause) {
    case "deleted":
      return LEAVE_MOTION.deleteExitMs;
    case "faded":
    case "dismissed":
      return LEAVE_MOTION.dissolveMs + LEAVE_MOTION.exitMs;
    case "done":
    case "cancelled":
      return COMPLETION_MOTION.fadeOutMs;
    default:
      return LEAVE_MOTION.exitMs;
  }
}

/** The leave tokens as CSS custom properties on the document root; globals.css reads them. */
export function leaveMotionCssVars(): Record<string, string> {
  const m = LEAVE_MOTION;
  return {
    "--septena-leave-mark-in-ms": `${m.markInMs}ms`,
    "--septena-leave-hold-ms": `${m.holdMs}ms`,
    "--septena-leave-exit-ms": `${m.exitMs}ms`,
    "--septena-leave-slide-distance": `${m.slideDistance}px`,
    "--septena-leave-lift-scale": String(m.liftScale),
    "--septena-leave-delete-exit-ms": `${m.deleteExitMs}ms`,
    "--septena-leave-dissolve-ms": `${m.dissolveMs}ms`,
  };
}

// ---- Controller ----

/** mark: the chip shows and holds. exit: the row leaves. retract: an undo took the chip back out. */
export type LeavePhase = "mark" | "exit" | "retract";

export interface LeaveEntry {
  /** The row as the list drew it: the list keeps drawing this until the exit ends. */
  before: TaskRow;
  cause: LeaveCause;
  destination?: LeaveDestination;
  /** False over the batch cap and for unmarked causes: no chip, no hold. */
  marked: boolean;
  phase: LeavePhase;
  /** A change from another device or an agent, not a gesture here. */
  remote: boolean;
}

export interface LeaveSnapshot {
  entries: ReadonlyMap<string, LeaveEntry>;
}

export interface LeaveStart {
  id: string;
  before: TaskRow;
  cause: LeaveCause;
  destination?: LeaveDestination;
  remote: boolean;
}

export interface LeaveTimings {
  markInMs: number;
  holdMs: number;
  exitMs: (cause: LeaveCause, reducedMotion: boolean) => number;
  batchCap: number;
  /** How long a gesture tag waits for its change to land. */
  gestureTtlMs: number;
}

const DEFAULT_TIMINGS: LeaveTimings = {
  markInMs: LEAVE_MOTION.markInMs,
  holdMs: LEAVE_MOTION.holdMs,
  exitMs: leaveExitMs,
  batchCap: LEAVE_MOTION.batchCap,
  gestureTtlMs: 5000,
};

/**
 * Pins leaving rows at their slot for the mark, hold and exit beats, the same
 * way CompletionSettleController keeps a completed row in the list. React
 * reads it through subscribe/getSnapshot; unit tests drive it directly.
 */
export class LeaveController {
  private entries = new Map<string, LeaveEntry>();
  private timers = new Map<string, ReturnType<typeof setTimeout>[]>();
  private gestures = new Map<string, { size: number; at: number }>();
  private listeners = new Set<() => void>();
  private snapshot: LeaveSnapshot = { entries: new Map() };
  private readonly t: LeaveTimings;
  private readonly now: () => number;

  constructor(timings: Partial<LeaveTimings> = {}, now: () => number = () => Date.now()) {
    this.t = { ...DEFAULT_TIMINGS, ...timings };
    this.now = now;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getSnapshot(): LeaveSnapshot {
    return this.snapshot;
  }

  isLeaving(id: string): boolean {
    return this.entries.has(id);
  }

  /**
   * A local gesture is about to change these rows (§6: a row a gesture marked is
   * never treated as remote). The count is the size of the change for the
   * batch cap (§5.1), so a multi-select defer that lands over several writes
   * still counts as one change.
   */
  noteGesture(ids: readonly string[]): void {
    const at = this.now();
    for (const id of ids) this.gestures.set(id, { size: ids.length, at });
  }

  /** Whether a gesture here tagged the id and its tag is still fresh. */
  isGestured(id: string): boolean {
    const g = this.gestures.get(id);
    if (!g) return false;
    if (this.now() - g.at > this.t.gestureTtlMs) {
      this.gestures.delete(id);
      return false;
    }
    return true;
  }

  /** The size of the change that made these rows leave: the larger of the rows seen and the gesture's own count. */
  batchSize(ids: readonly string[]): number {
    let size = ids.length;
    for (const id of ids) {
      if (this.isGestured(id)) size = Math.max(size, this.gestures.get(id)!.size);
    }
    return size;
  }

  /** Whether one change of this size marks its rows (§5.1). */
  marksBatch(size: number): boolean {
    return size <= this.t.batchCap;
  }

  /**
   * Starts the leave of each row. `batch` is the size of the change; over
   * `batchCap` no row is marked and no row holds.
   */
  start(items: readonly LeaveStart[], opts: { batch?: number; reducedMotion?: boolean } = {}): void {
    if (items.length === 0) return;
    const batch = opts.batch ?? items.length;
    const reduced = opts.reducedMotion === true;
    for (const item of items) {
      this.clearTimers(item.id);
      this.gestures.delete(item.id);
      const marked = MARKED_CAUSES.has(item.cause) && this.marksBatch(batch);
      const entry: LeaveEntry = {
        before: item.before,
        cause: item.cause,
        destination: item.destination,
        marked,
        phase: marked ? "mark" : "exit",
        remote: item.remote,
      };
      this.entries.set(item.id, entry);
      const exitMs = this.t.exitMs(item.cause, reduced);
      const timers: ReturnType<typeof setTimeout>[] = [];
      const holdMs = marked ? this.t.markInMs + this.t.holdMs : 0;
      if (marked) {
        timers.push(
          setTimeout(() => {
            const current = this.entries.get(item.id);
            if (!current || current.phase !== "mark") return;
            this.entries.set(item.id, { ...current, phase: "exit" });
            this.emit();
          }, holdMs),
        );
      }
      timers.push(
        setTimeout(() => {
          this.timers.delete(item.id);
          if (this.entries.delete(item.id)) this.emit();
        }, holdMs + exitMs),
      );
      this.timers.set(item.id, timers);
    }
    this.emit();
  }

  /**
   * Ends a leave because the change was taken back (§5.2). During the hold the
   * chip goes back out the way it came over `markInMs`; later, the row returns at once.
   */
  cancel(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.clearTimers(id);
    if (entry.phase === "mark") {
      this.entries.set(id, { ...entry, phase: "retract" });
      this.timers.set(id, [
        setTimeout(() => {
          this.timers.delete(id);
          if (this.entries.delete(id)) this.emit();
        }, this.t.markInMs),
      ]);
    } else {
      this.entries.delete(id);
    }
    this.emit();
  }

  /**
   * Cancels each leave whose task is back where the list drew it: an undo, or
   * another device that put it back. `current` reads the store row.
   */
  reconcile(current: (id: string) => TaskRow | null, today: string): void {
    for (const [id, entry] of [...this.entries]) {
      if (entry.cause === "none" || entry.phase === "retract") continue;
      const row = current(id);
      if (!row) continue;
      if (leaveCause(leaveTaskOf(entry.before), leaveTaskOf(row), today).cause === "none") this.cancel(id);
    }
  }

  /** Ends every leave at once: a list switch (§5.4). */
  clearAll(): void {
    this.gestures.clear();
    if (this.entries.size === 0 && this.timers.size === 0) return;
    for (const list of this.timers.values()) for (const timer of list) clearTimeout(timer);
    this.timers.clear();
    this.entries.clear();
    this.emit();
  }

  private clearTimers(id: string): void {
    const list = this.timers.get(id);
    if (!list) return;
    for (const timer of list) clearTimeout(timer);
    this.timers.delete(id);
  }

  private emit(): void {
    this.snapshot = { entries: new Map(this.entries) };
    for (const fn of this.listeners) fn();
  }
}
