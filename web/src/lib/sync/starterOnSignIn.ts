import type { OutboxOp, StoreSnapshot } from "../types";

// The starter project on the first sign-in from local mode (#943, ADR 0077 §2).
//
// Local mode seeds the "Welcome to Septena" project on the device, before the
// device knows an account. Signing in sends every local row to the account.
// When that account already finished its first run (the synced `onboardedAt`
// is set), it already had its welcome: an untouched starter project is noise
// there. The device drops it before the outbox drains. A starter project the
// person used (a task completed, edited, answered or added; the project
// renamed or filed) is their data and goes to the account like every other row.
//
// The device remembers the seeded project in a mark next to the local-mode
// flag. The mark exists only between a local-mode seed and the first sync
// after sign-in; that sync settles it (drop or keep) and removes it.
//
// Tasks that need an account (connect an agent, open a second device) stay out
// of local mode. The mark holds their text, and a new account gets them then.

export const STARTER_MARK_KEY = "septena-starter-project";

/** A starter task that needs an account, in the language of the seed. */
export interface StarterLaterTask {
  title: string;
  notes?: string;
}

/** What local mode seeded: the project, its tasks, and the time the seed finished. */
export interface StarterMark {
  projectId: string;
  taskIds: string[];
  title: string;
  notes: string | null;
  /** The tasks that wait for an account. Absent in a mark from an older version. */
  later?: StarterLaterTask[];
  /** ISO time after the last seed write. A user gesture stamps `touchedAt` later than this. */
  seededAt: string;
}

type MarkStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): MarkStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readStarterMark(storage: MarkStorage | null = defaultStorage()): StarterMark | null {
  try {
    const raw = storage?.getItem(STARTER_MARK_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<StarterMark>;
    if (
      typeof v.projectId !== "string" ||
      !Array.isArray(v.taskIds) ||
      !v.taskIds.every((id) => typeof id === "string") ||
      typeof v.title !== "string" ||
      typeof v.seededAt !== "string" ||
      Number.isNaN(Date.parse(v.seededAt))
    ) {
      return null;
    }
    return {
      projectId: v.projectId,
      taskIds: v.taskIds,
      title: v.title,
      notes: typeof v.notes === "string" ? v.notes : null,
      ...(Array.isArray(v.later) ? { later: v.later.filter((t) => typeof t?.title === "string") } : {}),
      seededAt: v.seededAt,
    };
  } catch {
    return null;
  }
}

export function writeStarterMark(mark: StarterMark, storage: MarkStorage | null = defaultStorage()): void {
  try {
    storage?.setItem(STARTER_MARK_KEY, JSON.stringify(mark));
  } catch {
    // Storage blocked: no mark, so sign-in keeps the starter project (the old behavior).
  }
}

export function clearStarterMark(storage: MarkStorage | null = defaultStorage()): void {
  try {
    storage?.removeItem(STARTER_MARK_KEY);
  } catch {
    // Nothing to clear.
  }
}

/**
 * The starter tasks a new account still has to get. An account that finished its first run already had
 * them, and a project the person deleted or closed gets nothing back.
 */
export function starterTasksToAdd(
  snap: Pick<StoreSnapshot, "projects">,
  mark: StarterMark,
  accountOnboarded: boolean,
): StarterLaterTask[] {
  if (accountOnboarded) return [];
  const project = snap.projects.find((p) => p.id === mark.projectId);
  if (!project || project.deletedAt || project.status !== "active") return [];
  return mark.later ?? [];
}

/** The starter rows to drop and the queued changes that would send them. */
export interface StarterDrop {
  projectId: string;
  taskIds: string[];
  turnIds: string[];
  clientOpIds: string[];
}

type StarterInput = Pick<
  StoreSnapshot,
  "tasks" | "projects" | "turns" | "checklistItems" | "taskRefs" | "attachments" | "convos" | "outbox"
>;

/**
 * The starter project to drop on sign-in, or null to keep it. Drop only when
 * the account already finished its first run and the person never touched
 * the project. Any doubt keeps it: a kept starter project is the old
 * behavior, a dropped one the person used would be lost work.
 */
export function starterToDrop(snapshot: StarterInput, mark: StarterMark, accountOnboarded: boolean): StarterDrop | null {
  if (!accountOnboarded) return null;
  const seededAt = Date.parse(mark.seededAt);
  if (Number.isNaN(seededAt)) return null;

  const project = snapshot.projects.find((p) => p.id === mark.projectId);
  if (!project || project.deletedAt) return null;
  if (project.status !== "active") return null;
  if (project.title !== mark.title || (project.notes ?? null) !== mark.notes) return null;
  if ((project.area ?? null) !== null) return null;

  const seeded = new Set(mark.taskIds);
  const tasks = snapshot.tasks.filter((t) => seeded.has(t.id) || t.project === mark.projectId);
  if (tasks.length !== seeded.size) return null; // a seeded task is gone, or one was added
  for (const t of tasks) {
    if (!seeded.has(t.id)) return null;
    // A seeded task sits in the project, or in the Inbox (the starter Inbox task, ADR 0087).
    const inPlace = t.project === mark.projectId || (!t.project && !t.area);
    if (t.deletedAt || t.status !== "open" || !inPlace) return null;
    const touched = t.touchedAt ? Date.parse(t.touchedAt) : NaN;
    if (Number.isNaN(touched) || touched > seededAt) return null;
  }

  // Seeding writes only provider turns. A user turn, a checklist item, a
  // link, a file or a conversation state on a starter task is a touch.
  const turns = snapshot.turns.filter((t) => seeded.has(t.taskId));
  if (turns.some((t) => t.role !== "provider")) return null;
  if (snapshot.checklistItems.some((c) => seeded.has(c.taskId))) return null;
  if (snapshot.taskRefs.some((r) => seeded.has(r.taskId))) return null;
  if (snapshot.attachments.some((a) => seeded.has(a.taskId))) return null;
  if (snapshot.convos.some((c) => seeded.has(c.id))) return null;

  const clientOpIds = snapshot.outbox.filter((op) => opTouchesStarter(op, mark.projectId, seeded)).map((op) => op.clientOpId);
  return { projectId: mark.projectId, taskIds: [...seeded], turnIds: turns.map((t) => t.id), clientOpIds };
}

function opTouchesStarter(op: OutboxOp, projectId: string, taskIds: Set<string>): boolean {
  if (op.op === "appendTurn") return taskIds.has(op.taskId);
  if (op.entity === "project") return op.id === projectId;
  if (op.entity === "task") return taskIds.has(op.id);
  return false;
}
